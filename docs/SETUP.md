# Authorization Service Setup Guide

## Quick Start (Development)

### 1. Prerequisites

```bash
# Check versions
node --version  # >= 18.0.0
npm --version   # >= 9.0.0
postgres --version  # >= 12

# Required services
- PostgreSQL database
- Redis server
- Backend API (for testing)
```

### 2. Installation

```bash
# Clone repository
git clone https://github.com/collumino/nereida-auth-service.git
cd nereida-auth-service

# Install dependencies
npm install

# Copy environment file
cp .env.example .env

# Edit with your configuration
nano .env
```

### 3. Database Setup

```bash
# Create database
createdb nereida_auth_service

# Run migrations
npm run migrate

# Verify schemas were created
psql nereida_auth_service << EOF
\dn  -- List all schemas
SELECT * FROM tenant_a.roles;
SELECT * FROM tenant_b.roles;
EOF
```

### 4. Start Development Server

```bash
# With debugging
LOG_LEVEL=debug npm run dev

# Basic start
npm start

# Check health
curl http://localhost:3000/health
```

## Docker Deployment

### Build Image

```bash
docker build -t nereida-auth-service:dev .

docker run -it \
  --name auth-service \
  -e NODE_ENV=development \
  -e PORT=3000 \
  -e JWT_SECRET_KEY=dev-secret-key \
  -e DATABASE_HOST=host.docker.internal \
  -e DATABASE_PASSWORD=postgres \
  -e REDIS_URL=redis://host.docker.internal:6379/0 \
  -p 3000:3000 \
  nereida-auth-service:dev
```

### Docker Compose

```yaml
# docker-compose.yml
version: '3.8'

services:
  auth-service:
    build: .
    ports:
      - "3000:3000"
    environment:
      NODE_ENV: development
      DATABASE_HOST: postgres
      DATABASE_PASSWORD: postgres
      REDIS_URL: redis://redis:6379/0
    depends_on:
      - postgres
      - redis

  postgres:
    image: postgres:15
    environment:
      POSTGRES_DB: nereida_auth_service
      POSTGRES_PASSWORD: postgres
    volumes:
      - postgres_data:/var/lib/postgresql/data
    ports:
      - "5432:5432"

  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"

volumes:
  postgres_data:
```

Start with:
```bash
docker-compose up
```

## Kubernetes Deployment

### Prerequisites

```bash
# Helm 3.x
helm version

# kubectl configured
kubectl get nodes

# Image registry access
kubectl create secret docker-registry nereida-prod-regcred \
  --docker-server=registry.collumino.com \
  --docker-username=<username> \
  --docker-password=<password>
```

### Create Secrets

```bash
# Create secret for environment variables
kubectl create secret generic nereida-auth-service-dev-variables \
  -n dev \
  --from-literal=JWT_SECRET_KEY=<secret> \
  --from-literal=DATABASE_HOST=postgres \
  --from-literal=DATABASE_PORT=5432 \
  --from-literal=DATABASE_NAME=nereida_auth_service \
  --from-literal=DATABASE_USER=postgres \
  --from-literal=DATABASE_PASSWORD=<password> \
  --from-literal=REDIS_URL=redis://redis-master:6379/0 \
  --from-literal=WEBHOOK_SECRET=<webhook-secret> \
  --from-literal=API_TOKEN_ADMIN_A=<token-a> \
  --from-literal=API_TOKEN_ADMIN_B=<token-b> \
  --from-literal=API_TOKEN_ADMIN_C=<token-c>
```

### Deploy with Helm

```bash
# Development
helm install nereida-auth-service ./helm-chart \
  -f helm-chart/values.yaml \
  -f helm-chart/values-dev.yaml \
  -n dev \
  --create-namespace

# Staging
helm install nereida-auth-service ./helm-chart \
  -f helm-chart/values.yaml \
  -f helm-chart/values-stage.yaml \
  -n staging \
  --create-namespace

# Production
helm install nereida-auth-service ./helm-chart \
  -f helm-chart/values.yaml \
  -f helm-chart/values-prod.yaml \
  -n production \
  --create-namespace
```

### Verify Deployment

```bash
# Check pod status
kubectl get pods -n dev
kubectl describe pod <pod-name> -n dev

# Check logs
kubectl logs -f deployment/nereida-auth-service -n dev

# Port forward for testing
kubectl port-forward svc/nereida-auth-service 3000:80 -n dev

# Test health
curl http://localhost:3000/health
```

## Environment Configuration

### Development

```env
NODE_ENV=development
PORT=3000
LOG_LEVEL=debug

DATABASE_HOST=localhost
DATABASE_PORT=5432
DATABASE_NAME=nereida_auth_service
DATABASE_USER=postgres
DATABASE_PASSWORD=postgres

JWT_SECRET_KEY=dev-secret-key-12345
WEBHOOK_SECRET=dev-webhook-secret

REDIS_URL=redis://localhost:6379/0

API_TOKEN_ADMIN_A=dev-token-a
API_TOKEN_ADMIN_B=dev-token-b
API_TOKEN_ADMIN_C=dev-token-c

TENANTS=tenant_a,tenant_b,tenant_c
```

### Production

```env
NODE_ENV=production
PORT=3000
LOG_LEVEL=info

DATABASE_HOST=<prod-postgres-host>
DATABASE_PORT=5432
DATABASE_NAME=nereida_auth_service
DATABASE_USER=<prod-user>
DATABASE_PASSWORD=<strong-password>

JWT_SECRET_KEY=<strong-secret-key-from-backend>
WEBHOOK_SECRET=<strong-webhook-secret>

REDIS_URL=redis://:password@<redis-host>:6379/0

API_TOKEN_ADMIN_A=<strong-token-a>
API_TOKEN_ADMIN_B=<strong-token-b>
API_TOKEN_ADMIN_C=<strong-token-c>

TENANTS=tenant_a,tenant_b,tenant_c
```

## Backend API Integration

### 1. Permission Sync Endpoint

In backend API (`medicalcloud_backend_api`), add to routes:

```ruby
# config/routes.rb
namespace :api do
  namespace :v1 do
    namespace :admin do
      resources :auth_service, only: [] do
        post :sync_permissions, on: :collection
        post :assign_role, on: :collection
      end
    end
  end
end
```

Controller:

```ruby
# app/controllers/api/v1/admin/auth_service_controller.rb
class Api::V1::Admin::AuthServiceController < ApplicationController
  def sync_permissions
    role_id = params[:role_id]
    permissions = Permission.where(role_id: role_id)
                             .map { |p| { resource: p.subject_class, action: p.action } }
    
    # Call Authorization Service
    response = HTTParty.post(
      "#{ENV['AUTH_SERVICE_URL']}/api/sync/permissions",
      headers: {
        'X-API-Token' => ENV['AUTH_SERVICE_API_TOKEN'],
        'X-Tenant-Id' => Apartment::Tenant.current,
        'Content-Type' => 'application/json'
      },
      body: {
        roleId: role_id,
        permissions: permissions
      }.to_json
    )
    
    render json: response.parsed_response
  end
end
```

### 2. Webhook for Permission Changes

The SSE server and other microservices already listen to Redis Pub/Sub events. To complete the flow:

Backend publishes permission changes:
```ruby
# app/jobs/publish_permission_change_job.rb
Redis.current.publish("permissions:#{tenant_id}:changed", {
  userId: user_id,
  action: 'updated',
  permission: { resource, action_name }
}.to_json)
```

Authorization Service receives and re-publishes:
```javascript
// src/services/permission-sync.js
await publishPermissionUpdate(tenantId, userId, permissionData)
```

Microservices listen:
```javascript
// In microservices
redisClient.subscribe(`permissions:${tenantId}:changed`, (msg) => {
  const data = JSON.parse(msg)
  // Invalidate cache
})
```

## Integration with Microservices

### SSE Server Integration

In `nereida-sse-server/src/middleware/auth.js`:

```javascript
import axios from 'axios';

export const checkPermission = async (req, res, next) => {
  try {
    const response = await axios.post(
      `${process.env.AUTH_SERVICE_URL}/api/permissions/check`,
      {
        userId: req.user.id,
        resource: 'Sse::Handler',
        action: 'create'  // or 'manage', 'read'
      },
      {
        headers: {
          'Authorization': `Bearer ${req.user.token}`
        }
      }
    );
    
    if (!response.data.allowed) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    
    next();
  } catch (error) {
    logger.error('Permission check failed:', error);
    res.status(503).json({ error: 'Authorization service unavailable' });
  }
};
```

### Multi-Service Authorization

For consistent authorization across all services:

```javascript
// middleware/require-permission.js
export const requirePermission = (resource, action) => {
  return async (req, res, next) => {
    const { allowed } = await checkAuthService(
      req.user.id,
      req.user.tenant,
      resource,
      action,
      req.user.token
    );
    
    if (!allowed) {
      return res.status(403).json({ 
        error: 'Forbidden',
        resource,
        action 
      });
    }
    
    next();
  };
};

// Usage
app.get('/api/tasks', requirePermission('Task', 'read'), taskHandler);
app.post('/api/tasks', requirePermission('Task', 'create'), createHandler);
```

## Testing

### Manual Testing

```bash
# 1. Get valid JWT from backend
curl -X POST http://localhost:3000/auth/login \
  -d '{"email":"user@example.com","password":"password"}' \
  -H "Content-Type: application/json"

# Copy the JWT token

# 2. Test permission check
curl -X POST http://localhost:3000/api/permissions/check \
  -H "Authorization: Bearer <jwt>" \
  -H "Content-Type: application/json" \
  -d '{
    "userId": "user-id",
    "resource": "Sse::Handler",
    "action": "create"
  }'

# 3. Test admin sync (with API_TOKEN)
curl -X POST http://localhost:3000/api/sync/permissions \
  -H "X-API-Token: dev-token-a" \
  -H "X-Tenant-Id: tenant_a" \
  -H "Content-Type: application/json" \
  -d '{
    "roleId": "role-id",
    "permissions": [
      {"resource": "Task", "action": "read"},
      {"resource": "Task", "action": "create"}
    ]
  }'
```

### Unit Tests

```bash
npm test

# With coverage
npm test -- --coverage

# Watch mode
npm test -- --watch
```

### Load Testing

```bash
# Using Apache Bench
ab -n 1000 -c 10 -H "Authorization: Bearer <jwt>" \
  http://localhost:3000/api/permissions/user-123

# Using autocannon
npx autocannon -c 100 -d 30 -a 1000 \
  -H "Authorization: Bearer <jwt>" \
  http://localhost:3000/api/permissions/user-123
```

## Troubleshooting

### Connection Issues

```bash
# Check database connection
psql -h localhost -U postgres -d nereida_auth_service -c "SELECT 1"

# Check Redis connection
redis-cli -h localhost ping

# Check logs
tail -f logs/combined.log
```

### Permission Not Found

```sql
-- Debug permission lookup
SET search_path TO tenant_a, public;

-- Check if user exists
SELECT * FROM users WHERE id = '<user-id>';

-- Check if user has roles
SELECT * FROM user_roles WHERE user_id = '<user-id>';

-- Check role permissions
SELECT * FROM permissions WHERE role_id = '<role-id>';
```

### JWT Verification Failed

```bash
# Verify JWT secret matches backend
echo "Backend secret:" $JWT_SECRET_KEY
echo "Auth service env:" $JWT_SECRET_KEY

# Check token expiration
node -e "console.log(new Date(parseInt(<iat>) * 1000))"
```

## Migration Path

### From Single Service to Authorization Service

```
Phase 1: Parallel Operation
├─ Deploy Authorization Service
├─ Keep existing permission checks
└─ Sync permissions to new service

Phase 2: Gradual Rollout
├─ Update critical microservices
├─ Use Authorization Service as primary
└─ Keep local logic as fallback

Phase 3: Full Migration
├─ All microservices use Authorization Service
├─ Decommission local authorization
└─ Remove legacy permission checks

Phase 4: Keycloak Integration
├─ Add Keycloak support to Authorization Service
├─ Migrate user authentication
└─ Update JWT validation
```

## Support & Resources

- 📖 [Architecture Documentation](./ARCHITECTURE.md)
- 🔐 [Security Guide](./SECURITY.md)
- 📊 [Monitoring & Observability](./MONITORING.md)
- 🐛 [Troubleshooting](./TROUBLESHOOTING.md)
