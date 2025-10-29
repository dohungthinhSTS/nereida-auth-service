# Nereida Authorization Service

Multi-tenant authorization service for Nereida microservices ecosystem. Manages permissions, roles, and user access control with support for both current Devise JWT and future Keycloak integration.

## Overview

The Authorization Service provides centralized permission management across all microservices. It features:

- **Multi-Tenant Support**: Isolated user permissions per tenant using PostgreSQL schemas
- **Dual Authentication**: Supports current Devise JWT tokens and future Keycloak JWT
- **API Token Auth**: Separate authentication for admin sync operations
- **Webhook Integration**: Receives permission updates from backend via HMAC-signed webhooks
- **Redis Caching**: Fast permission lookups with automatic cache invalidation
- **Message Queue**: Real-time permission updates via AMQP/RabbitMQ
- **Kubernetes Ready**: Health checks, graceful shutdown, and security best practices

## Architecture

```
┌─────────────────────┐
│ Microservices       │
│ (with JWT)          │
└────────┬────────────┘
         │ gRPC/REST request with JWT
         ↓
┌──────────────────────────────┐
│ Authorization Service        │
│                              │
│ - Verify JWT                 │
│ - Check permissions          │
│ - Return allowed/denied      │
└──────────────────────────────┘
         ↑
         │ Admin API (with API_TOKEN)
┌────────┴──────────┐
│ Backend API       │
│ (Permission sync) │
└───────────────────┘
```

## Database Schema

Multi-tenant design using PostgreSQL schemas:

```sql
-- Each tenant has its own schema (tenant_a, tenant_b, etc.)
CREATE SCHEMA tenant_a;

-- Within each schema:
CREATE TABLE users (
  id UUID PRIMARY KEY,
  email VARCHAR(255),
  -- ... other fields
);

CREATE TABLE roles (
  id UUID PRIMARY KEY,
  name VARCHAR(100),  -- 'admin', 'editor', 'viewer'
);

CREATE TABLE permissions (
  id UUID PRIMARY KEY,
  role_id UUID REFERENCES roles(id),
  user_id UUID,  -- Direct assignment or via role
  resource VARCHAR(255),  -- 'Sse::Handler', 'Task'
  action VARCHAR(50)  -- 'manage', 'create', 'read'
);

CREATE TABLE user_roles (
  user_id UUID REFERENCES users(id),
  role_id UUID REFERENCES roles(id),
  PRIMARY KEY(user_id, role_id)
);
```

## Authentication Methods

### 1. JWT Authentication (for microservices)
```
Header: Authorization: Bearer <jwt_token>

Supports:
- Current Devise JWT: Uses JWT_SECRET_KEY (HS256)
- Future Keycloak JWT: Uses KEYCLOAK_PUBLIC_KEY (RS256)
```

### 2. API Token (for admin operations)
```
Headers:
  X-API-Token: <admin_token>
  X-Tenant-Id: tenant_a

Used for:
- Manual permission sync
- Role assignments
- Admin operations
```

### 3. Webhook Signature (from backend)
```
Headers:
  X-Webhook-Signature: sha256=<hmac_signature>
  X-Webhook-Timestamp: <unix_timestamp>

Used for:
- Real-time permission updates from backend
- User sync events
```

## Endpoints

### Permission Queries (JWT required)

```bash
# Get all permissions for a user
GET /api/permissions/:userId
Authorization: Bearer <jwt>

# Check if user has permission
POST /api/permissions/check
Authorization: Bearer <jwt>
Body: {
  "userId": "user-id",
  "resource": "Sse::Handler",
  "action": "manage"
}
```

### Admin Operations (API_TOKEN required)

```bash
# Sync permissions for a role
POST /api/sync/permissions
X-API-Token: <token>
X-Tenant-Id: tenant_a
Body: {
  "roleId": "role-id",
  "permissions": [
    { "resource": "Task", "action": "read" },
    { "resource": "Task", "action": "create" }
  ]
}

# Assign role to user
POST /api/user-roles/assign
X-API-Token: <token>
X-Tenant-Id: tenant_a
Body: {
  "userId": "user-id",
  "roleId": "role-id"
}
```

### Health Checks

```bash
# Kubernetes readiness (503 if shutting down)
GET /readiness

# Kubernetes liveness (always 200 if running)
GET /healthz

# Legacy health check
GET /health
```

## Environment Variables

```bash
# Server
NODE_ENV=development
PORT=3000
LOG_LEVEL=debug

# Database
DATABASE_HOST=localhost
DATABASE_PORT=5432
DATABASE_NAME=nereida_auth_service
DATABASE_USER=postgres
DATABASE_PASSWORD=postgres

# JWT (Current Backend)
JWT_SECRET_KEY=your-jwt-secret-key-here
JWT_ISSUER=nereida-keycloak

# JWT (Future Keycloak)
KEYCLOAK_PUBLIC_KEY=your-keycloak-public-key

# Webhooks
WEBHOOK_SECRET=your-webhook-secret-here

# Redis
REDIS_URL=redis://localhost:6379/0

# Message Queue
AMQP_URL=amqp://guest:guest@localhost:5672

# API Tokens (Admin)
API_TOKEN_ADMIN_A=admin_token_for_tenant_a
API_TOKEN_ADMIN_B=admin_token_for_tenant_b
API_TOKEN_ADMIN_C=admin_token_for_tenant_c

# Tenants
TENANTS=tenant_a,tenant_b,tenant_c
```

## Installation

1. **Clone and Install**
```bash
git clone https://github.com/collumino/nereida-auth-service.git
cd nereida-auth-service
npm install
```

2. **Setup Environment**
```bash
cp .env.example .env
# Edit .env with your configuration
```

3. **Create Database Schemas**
```bash
# Create tenant schemas in PostgreSQL
psql -U postgres -d nereida_auth_service << EOF
CREATE SCHEMA IF NOT EXISTS tenant_a;
CREATE SCHEMA IF NOT EXISTS tenant_b;
CREATE SCHEMA IF NOT EXISTS tenant_c;
EOF

# Run migrations (if applicable)
npm run migrate
```

4. **Start Development Server**
```bash
npm run dev
```

5. **Production Build**
```bash
npm start
```

## Docker Deployment

```bash
# Build image
docker build -t nereida-auth-service:latest .

# Run container
docker run -it \
  -e NODE_ENV=production \
  -e PORT=3000 \
  -e JWT_SECRET_KEY=<secret> \
  -e DATABASE_HOST=postgres \
  -p 3000:3000 \
  nereida-auth-service:latest
```

## Kubernetes Deployment

```bash
# Using Helm
helm install nereida-auth-service ./helm-chart \
  -f helm-chart/values.yaml \
  -f helm-chart/values-dev.yaml \
  -n dev

# Check rollout
kubectl rollout status deployment/nereida-auth-service -n dev
```

## Integration with Microservices

### 1. Permission Check in gRPC

```javascript
// In microservice
import { authClient } from '@/grpc/auth-client.js';

const permissions = await authClient.GetPermissions({
  userId: user.id,
  tenantId: user.tenant
}, {
  metadata: {
    authorization: `Bearer ${jwt_token}`
  }
});

const allowed = permissions.some(
  p => p.resource === 'Sse::Handler' && p.action === 'manage'
);
```

### 2. Permission Check via REST

```javascript
// In microservice
const response = await axios.post(
  'http://auth-service:3000/api/permissions/check',
  {
    userId: user.id,
    resource: 'Task',
    action: 'create'
  },
  {
    headers: {
      'Authorization': `Bearer ${jwt_token}`
    }
  }
);

if (response.data.allowed) {
  // Allow action
}
```

### 3. Listen to Permission Changes

```javascript
// In microservice
import redis from 'redis';

const redisClient = redis.createClient(process.env.REDIS_URL);

redisClient.subscribe(`permissions:${tenantId}:changed`, (err) => {
  if (err) {
    logger.error('Failed to subscribe:', err);
  }
});

redisClient.on('message', (channel, message) => {
  const data = JSON.parse(message);
  logger.info(`Permission changed for user ${data.userId}`);
  
  // Invalidate local cache
  localCache.del(`perms:user:${data.userId}:${tenantId}`);
});
```

## Development

### Testing

```bash
npm test
```

### Linting

```bash
npm run lint
```

### Debug Mode

```bash
LOG_LEVEL=debug npm run dev
```

## Architecture Decisions

### Multi-Schema vs Multi-Database
- **Chosen**: Multi-schema per PostgreSQL database
- **Benefit**: Simpler connection management, easier backup/restore
- **Trade-off**: Lower isolation than separate databases

### JWT vs OAuth2
- **Chosen**: JWT with option for OAuth2 (Keycloak) migration
- **Benefit**: Stateless, better for microservices
- **Trade-off**: Requires careful secret management

### REST + gRPC
- **Chosen**: REST for admin/webhook, gRPC for microservices
- **Benefit**: Flexibility for different client needs
- **Trade-off**: Slight operational complexity

### Redis Caching
- **Chosen**: Cache with event-based invalidation
- **Benefit**: Fast lookups, real-time updates
- **Trade-off**: Additional Redis dependency

## Monitoring

### Logs Location
```
logs/
├── error.log      # Only errors
└── combined.log   # All logs
```

### Key Metrics
- Request latency (target: < 100ms for cache hits)
- Cache hit ratio (target: > 80%)
- Permission sync lag (target: < 5s)
- Error rate (target: < 0.1%)

## Troubleshooting

### JWT Verification Failed
- Check `JWT_SECRET_KEY` matches backend
- Verify token hasn't expired (`iat` timestamp)
- Ensure token type is correct (Devise vs Keycloak)

### Permission Not Found
- Check user exists in tenant schema
- Verify role assignment in `user_roles` table
- Confirm permission exists in `permissions` table

### Redis Cache Miss
- Verify Redis connection (`REDIS_URL`)
- Check cache key format: `perms:user:{userId}:{tenantId}`
- Monitor permission update events in logs

### Multi-Tenant Issues
- Verify `search_path` is set correctly for tenant
- Check table ownership and permissions
- Ensure migrations run for all tenant schemas

## Security

- ✅ JWT signature verification
- ✅ HMAC webhook signature validation
- ✅ API token rate limiting
- ✅ Non-root Docker user
- ✅ Secure headers (CORS)
- ✅ Graceful shutdown handling
- ✅ Timestamp-based replay attack prevention

## Future Roadmap

- [ ] Keycloak full integration
- [ ] gRPC server implementation
- [ ] Distributed tracing (OpenTelemetry)
- [ ] Audit logging
- [ ] Role hierarchy/inheritance
- [ ] Fine-grained permissions (field-level)
- [ ] Permission policies language (Cedar/OPA)

## License

MIT - See LICENSE file

## Support

For issues or questions:
1. Check logs: `tail -f logs/combined.log`
2. Enable debug: `LOG_LEVEL=debug`
3. Review documentation in `docs/` folder
