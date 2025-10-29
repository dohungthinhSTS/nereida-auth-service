# gRPC Endpoints Documentation

## Overview

The Authorization Service exposes two high-performance gRPC endpoints for microservices to check user permissions:

1. **GetPermissions** - Get all permissions for a user
2. **CheckPermission** - Check if a user has a specific permission

These endpoints are the primary interface for microservices to interact with the Authorization Service for permission checks.

## Architecture

```
Microservice Request
    ↓
Level 1: Try Redis Cache (5-10ms)
    ↓ MISS
Level 2: Call gRPC GetPermissions (100-200ms)
    ↓
Auth Service queries database
    ↓
Returns permissions + caches to Redis
    ↓
Microservice uses permissions
```

## Endpoints

### 1. GetPermissions

Get all permissions for a user.

**Request:**
```protobuf
message GetPermissionsRequest {
  string user_id = 1;      // User ID
  string tenant_id = 2;    // Tenant/Schema ID
}
```

**Response:**
```protobuf
message GetPermissionsResponse {
  repeated Permission permissions = 1;
}

message Permission {
  string resource = 1;     // Resource name (e.g., "Task", "Appointment")
  string action = 2;       // Action (e.g., "read", "create", "update", "manage")
}
```

**Example:**

```javascript
const response = await authClient.GetPermissions({
  user_id: '123',
  tenant_id: 'sch_acme'
});

console.log(response.permissions);
// [
//   { resource: 'Task', action: 'read' },
//   { resource: 'Task', action: 'create' },
//   { resource: 'Appointment', action: 'read' },
//   { resource: 'all', action: 'manage' }  // Admin
// ]
```

### 2. CheckPermission

Check if a user has a specific permission.

**Request:**
```protobuf
message CheckPermissionRequest {
  string user_id = 1;      // User ID
  string tenant_id = 2;    // Tenant/Schema ID
  string resource = 3;     // Resource name
  string action = 4;       // Action to check
}
```

**Response:**
```protobuf
message CheckPermissionResponse {
  bool allowed = 1;        // true if user has permission, false otherwise
}
```

**Example:**

```javascript
const response = await authClient.CheckPermission({
  user_id: '123',
  tenant_id: 'sch_acme',
  resource: 'Task',
  action: 'create'
});

if (response.allowed) {
  // User can create tasks
} else {
  // Access denied
}
```

## Caching Strategy

The gRPC endpoints use a **two-level caching strategy**:

### Level 1: Redis Cache (Primary)
- **TTL:** 1 hour
- **Key Format:** `perms:user:{userId}:{tenantId}`
- **Hit Rate:** ~90% for typical usage
- **Performance:** 5-10ms

### Level 2: Database Query (Fallback)
- **Triggered:** When Redis cache miss or Redis unavailable
- **Performance:** 100-200ms
- **Side Effect:** Automatically repopulates Redis cache

### Example Cache Flow

```
Request 1: GetPermissions(userId=123, tenantId=sch_acme)
  ├─ Check Redis: perms:user:123:sch_acme
  ├─ MISS (first request)
  ├─ Query database
  └─ Cache to Redis → Response

Request 2: GetPermissions(userId=123, tenantId=sch_acme)
  ├─ Check Redis: perms:user:123:sch_acme
  ├─ HIT (5-10ms)
  └─ Response

Request 3: Permissions updated
  ├─ Auth Service updates database
  ├─ Auth Service caches to Redis immediately
  └─ Next request gets fresh data from Redis

Request 4: GetPermissions(userId=123, tenantId=sch_acme)
  ├─ Check Redis: perms:user:123:sch_acme
  ├─ HIT with fresh data (5-10ms)
  └─ Response
```

## Configuration

### Environment Variables

```bash
# gRPC Server
GRPC_PORT=5000                          # Default: 5000

# Database
DB_HOST=postgres-master
DB_PORT=5432
DB_USER=app_user
DB_PASSWORD=secure_password
DB_NAME=nereida_db

# Redis
REDIS_HOST=redis-master
REDIS_PORT=6379
REDIS_PASSWORD=secure_password
REDIS_USERNAME=default
REDIS_DB=0

# Authentication
JWT_SECRET_KEY=your-jwt-secret
```

### Docker Configuration

```yaml
# docker-compose.yml
services:
  auth-service:
    ports:
      - "3000:3000"    # REST API
      - "5000:5000"    # gRPC
    environment:
      GRPC_PORT: 5000
      PORT: 3000
```

### Kubernetes Configuration

```yaml
# deployment.yaml
ports:
  - name: http
    containerPort: 3000    # REST API
  - name: grpc
    containerPort: 5000    # gRPC
```

## Client Implementation

### Node.js Client

```javascript
import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PROTO_PATH = path.join(__dirname, './auth.proto');
const AUTH_SERVICE_URL = process.env.AUTH_SERVICE_URL || 'localhost:5000';

const packageDef = protoLoader.loadSync(PROTO_PATH, {
  keepCase: true,
  defaults: true
});

const authProto = grpc.loadPackageDefinition(packageDef);
const AuthService = authProto.nereida.auth.v1.AuthService;

export const authClient = new AuthService(
  AUTH_SERVICE_URL,
  grpc.credentials.createInsecure()
);

// Usage
export const checkPermission = async (userId, tenantId, resource, action) => {
  return new Promise((resolve, reject) => {
    authClient.CheckPermission(
      { user_id: userId, tenant_id: tenantId, resource, action },
      (error, response) => {
        if (error) reject(error);
        else resolve(response.allowed);
      }
    );
  });
};

export const getPermissions = async (userId, tenantId) => {
  return new Promise((resolve, reject) => {
    authClient.GetPermissions(
      { user_id: userId, tenant_id: tenantId },
      (error, response) => {
        if (error) reject(error);
        else resolve(response.permissions);
      }
    );
  });
};
```

### Middleware Example

```javascript
import redis from 'redis';
import { checkPermission } from './grpc-client.js';

const redisClient = redis.createClient(process.env.REDIS_URL);

export const requirePermission = (resource, action) => {
  return async (req, res, next) => {
    const { id: userId, tenant: tenantId } = req.user;
    
    try {
      // Try Redis cache first
      const cacheKey = `perms:${userId}:${tenantId}`;
      const cached = await redisClient.get(cacheKey);
      
      if (cached) {
        const permissions = JSON.parse(cached);
        const allowed = permissions.some(
          p => p.resource === resource && p.action === action
        );
        if (allowed) return next();
        return res.status(403).json({ error: 'Forbidden' });
      }
      
      // Fall back to gRPC
      const allowed = await checkPermission(userId, tenantId, resource, action);
      if (!allowed) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      
      next();
    } catch (error) {
      logger.error('Permission check failed:', error);
      res.status(503).json({ error: 'Authorization unavailable' });
    }
  };
};
```

## Performance Characteristics

### Response Times

| Scenario | Time | Notes |
|----------|------|-------|
| Redis HIT | 5-10ms | Cached permissions |
| Database Query | 100-200ms | First request, cache miss |
| gRPC Call | 50-100ms | Network + deserialization |
| Total with gRPC HIT | 55-110ms | Network + Redis + gRPC overhead |

### Throughput

- **Single Instance:** 1,000+ requests/second
- **With 2 Replicas:** 2,000+ requests/second
- **With Redis Cache:** 5,000+ requests/second

### Connection Pooling

- **Default Pool Size:** 20 connections
- **Max Pool Size:** Configurable via `DB_MAX_POOL`
- **gRPC Connections:** Persistent, reused for all requests

## Error Handling

### Common Errors

```javascript
// User not found (permissions = empty array)
const perms = await getPermissions('invalid_user', 'sch_acme');
console.log(perms.permissions.length); // 0

// Tenant not found
try {
  await getPermissions('123', 'invalid_tenant');
} catch (error) {
  console.error(error.code); // 13 (INTERNAL)
}

// gRPC service unavailable
try {
  await checkPermission('123', 'sch_acme', 'Task', 'read');
} catch (error) {
  console.error(error.code); // 14 (UNAVAILABLE)
  // Fallback: Deny access
}
```

### Retry Strategy

```javascript
const retryAsync = async (fn, maxRetries = 3, delay = 100) => {
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await fn();
    } catch (error) {
      if (i === maxRetries - 1) throw error;
      await new Promise(resolve => setTimeout(resolve, delay * (i + 1)));
    }
  }
};

const allowed = await retryAsync(
  () => checkPermission(userId, tenantId, resource, action),
  3
);
```

## Monitoring

### Metrics to Track

1. **gRPC Request Count**
   - Total requests
   - Requests per endpoint (GetPermissions, CheckPermission)

2. **gRPC Response Times**
   - P50, P95, P99 latency
   - Max response time

3. **Cache Hit Rate**
   - Redis hits vs. database queries
   - Target: >90%

4. **Error Rates**
   - Failed gRPC calls
   - Unavailable service responses

### Logging

```javascript
// Success
logger.debug(`gRPC GetPermissions cache HIT for user 123`);
logger.info(`gRPC GetPermissions cache MISS - querying DB for user 123`);
logger.debug(`Cached 5 permissions for user 123`);

// Error
logger.error(`gRPC GetPermissions error: Connection refused`);
logger.warn(`Could not cache permissions: Redis unavailable`);
```

## Testing

### Unit Tests

```javascript
import { createAuthServiceGrpc } from '../src/grpc/auth-service.js';

describe('GetPermissions', () => {
  it('should return permissions from Redis cache', async () => {
    const service = createAuthServiceGrpc();
    const response = await service.GetPermissions({
      request: { user_id: '123', tenant_id: 'sch_acme' }
    });
    expect(response.permissions).toBeDefined();
  });
});
```

### Integration Tests

```bash
# Test gRPC endpoint
grpcurl -d '{"user_id": "123", "tenant_id": "sch_acme"}' \
  -plaintext \
  localhost:5000 nereida.auth.v1.AuthService/GetPermissions
```

## Troubleshooting

### gRPC Service Not Responding

1. Check if service is running: `netstat -an | grep 5000`
2. Check logs: `docker logs auth-service`
3. Verify configuration: `echo $GRPC_PORT`

### Cache Not Working

1. Check Redis connection: `redis-cli ping`
2. Check cache keys: `redis-cli KEYS "perms:*"`
3. Monitor cache TTL: `redis-cli TTL perms:user:123:sch_acme`

### Slow Responses

1. Check database query time: Enable slow query log
2. Check network latency: `ping auth-service`
3. Check connection pool: Monitor active connections
4. Check Redis: `redis-cli INFO stats`

## References

- [Protocol Buffers Documentation](https://developers.google.com/protocol-buffers)
- [gRPC Node.js Guide](https://grpc.io/docs/languages/node/)
- [Proto Loader Documentation](https://github.com/grpc/grpc-node/tree/master/packages/proto-loader)
