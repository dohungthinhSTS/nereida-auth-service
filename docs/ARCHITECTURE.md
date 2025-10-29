# Authorization Service Architecture

## System Overview

The Authorization Service is a centralized permission management system for the Nereida microservices ecosystem. It provides:

1. **Permission Storage**: Multi-tenant database with PostgreSQL schemas
2. **Permission Lookup**: Fast in-memory and Redis caching
3. **Permission Sync**: Event-driven updates from backend API
4. **Authentication**: Supports JWT (current + future Keycloak)
5. **Multi-Tenant Isolation**: Complete data separation per tenant

## Component Architecture

```
┌─────────────────────────────────────────────────────────┐
│                  External Clients                       │
├─────────────────────────────────────────────────────────┤
│  • Microservices (with JWT)                             │
│  • Backend API (with API_TOKEN)                         │
│  • Webhooks (with HMAC signature)                       │
└────────────────────┬────────────────────────────────────┘
                     │
                     ↓
        ┌────────────────────────┐
        │  Express.js Router     │
        ├────────────────────────┤
        │ • Route handlers       │
        │ • Error handling       │
        │ • Request logging      │
        └────────────┬───────────┘
                     │
                     ↓
        ┌────────────────────────┐
        │  Authentication        │
        ├────────────────────────┤
        │ • JWT verification     │
        │ • API token auth       │
        │ • Webhook signatures   │
        │ • Request validation   │
        └────────────┬───────────┘
                     │
                     ↓
        ┌────────────────────────┐
        │  Business Logic        │
        ├────────────────────────┤
        │ • Permission lookup    │
        │ • Permission sync      │
        │ • Role assignment      │
        │ • Cache management     │
        └────────────┬───────────┘
                     │
     ┌───────────────┼───────────────┐
     ↓               ↓               ↓
 ┌────────┐    ┌─────────┐    ┌──────────┐
 │Database│    │  Redis  │    │ Message  │
 │(PG)    │    │ (Cache) │    │ Queue    │
 └────────┘    └─────────┘    └──────────┘
```

## Data Flow

### Permission Lookup Flow

```
1. Microservice Request
   GET /api/permissions/:userId
   Header: Authorization: Bearer <jwt>
   
2. Authentication Layer
   • Parse JWT
   • Verify signature
   • Extract user/tenant info
   
3. Permission Resolution (3-level fallback)
   Level 1: Local cache (fastest)
   Level 2: Redis cache
   Level 3: Database query
   
4. Response
   { allowed: true, permissions: [...] }
```

### Permission Update Flow

```
1. Backend API Update
   POST /api/sync/permissions (with API_TOKEN)
   
2. Authorization Service
   • Verify API token
   • Update database (tenant schema)
   • Invalidate Redis cache
   
3. Publish Event
   Channel: permissions:{tenantId}:changed
   Message: { userId, action, permissions }
   
4. Microservices Listen
   Subscribe to channel
   Invalidate local cache
   Ready to re-fetch permissions
```

## Multi-Tenant Architecture

### Schema Isolation

```
PostgreSQL Database: nereida_auth_service
│
├── public schema (shared)
│   └── migrations tracking
│
├── tenant_a schema
│   ├── users
│   ├── roles
│   ├── permissions
│   └── user_roles
│
├── tenant_b schema
│   ├── users
│   ├── roles
│   ├── permissions
│   └── user_roles
│
└── tenant_c schema
    ├── users
    ├── roles
    ├── permissions
    └── user_roles
```

### Connection Management

```javascript
// Each request:
1. getDb() → Gets singleton connection pool
2. getTenantDb(tenant) → Wraps db with tenant context
3. db.task() → Executes operations with SET search_path
4. Automatic cleanup → Returns connection to pool
```

### Benefits

- ✅ **Isolation**: Each tenant's data is separate
- ✅ **Performance**: Indexes per tenant, query optimization
- ✅ **Scalability**: Tenants scale independently
- ✅ **Backup**: Can backup individual tenants
- ✅ **Simplicity**: Single database, no complex routing

## Authentication Strategies

### 1. JWT (Current: Devise)

```
Flow:
1. User logs in via backend API → receives JWT
2. JWT contains: user_id, email, tenant, permissions
3. Microservice receives JWT → sends to Auth Service
4. Auth Service verifies using JWT_SECRET_KEY
5. Returns permissions or checks allowed

Secret: JWT_SECRET_KEY (HS256 - symmetric)
Header: Authorization: Bearer <token>
```

### 2. JWT (Future: Keycloak)

```
Flow:
1. User logs in via Keycloak → receives JWT
2. JWT contains: sub (user_id), email, custom_tenant
3. Same as above, but...
4. Auth Service verifies using KEYCLOAK_PUBLIC_KEY
5. Automatically falls back if KEYCLOAK_PUBLIC_KEY set

Secret: KEYCLOAK_PUBLIC_KEY (RS256 - asymmetric)
Header: Authorization: Bearer <token>
```

### 3. API Token (Admin Operations)

```
Flow:
1. Backend/Admin sends request with API token
2. Token and tenant in headers
3. Auth Service looks up token in environment
4. Checks token is valid for that tenant
5. Grants admin access

Headers:
  X-API-Token: <token>
  X-Tenant-Id: <tenant>
```

### 4. Webhook Signature (Async Events)

```
Flow:
1. Backend publishes event to webhook
2. Includes HMAC-SHA256 signature
3. Includes Unix timestamp
4. Auth Service verifies signature
5. Checks timestamp is recent (< 5 min)

Headers:
  X-Webhook-Signature: sha256=<hmac>
  X-Webhook-Timestamp: <unix_ms>
```

## Caching Strategy

### Cache Hierarchy (CORRECTED)

```
Microservices Primary Path (99% of requests)
├─ Level 1: Local In-Memory Cache (per request, ultra-fast)
├─ Level 2: Redis Cache (distributed, 5-10ms)
│   └─ Key format: perms:user:{userId}:{tenantId}
│   └─ TTL: 1 hour
│   └─ Pre-populated during permission sync
│   └─ THIS IS THE PRIMARY SOURCE FOR MICROSERVICES
└─ Cache Hit! Return permissions immediately

Fallback Path (Only on Redis miss/failure)
├─ Level 3: Call Auth Service gRPC/REST
│   ├─ Auth Service queries database
│   ├─ Auth Service returns permissions
│   └─ Microservice caches result in Redis
└─ Permission check completes

Authorization Service Path (Internal)
├─ When permission changes:
│   ├─ 1. Update own database
│   ├─ 2. Update Redis cache immediately
│   └─ 3. Publish event to Redis Pub/Sub
└─ Microservices get notification
   └─ Invalidate local cache
   └─ Next request fetches fresh from Redis
```

### How It Works in Practice

**Normal Operation (99% of time):**
```
1. Permission sync happens (Backend or Admin API)
   ↓
2. Auth Service updates database
   ↓
3. Auth Service immediately saves to Redis cache
   └─ Key: perms:user:{userId}:{tenantId}
   └─ Value: [{"resource":"Task","action":"read"}, ...]
   └─ TTL: 3600 seconds (1 hour)
   ↓
4. Auth Service publishes event: permissions:{tenantId}:changed
   ↓
5. Microservice receives event
   └─ Invalidates its local cache
   └─ Next request will hit Redis (cache miss)
   └─ Gets fresh permissions from Redis
   └─ Microservice caches locally
   ↓
6. User requests action in microservice
   ↓
7. Microservice checks local cache first (< 1ms)
   └─ Hit! Return cached permissions
   └─ Decision made immediately
   └─ Request proceeds
```

**Fallback Path (if Redis is down):**
```
1. Microservice tries to get from Redis
   ↓
2. Redis connection fails
   ↓
3. Microservice calls Auth Service API/gRPC
   ├─ Includes JWT token
   ├─ Auth Service verifies JWT
   └─ Auth Service queries database
   ↓
4. Auth Service returns permissions
   ↓
5. Microservice uses permissions
   ↓
6. (Optional) Tries to cache in Redis again for next time
```

### Cache Invalidation

```
Permission Change Event
├─ Who triggers: Backend API, Admin, Auth Service
├─ What happens:
│  ├─ 1. Database updated
│  ├─ 2. Redis cache updated IMMEDIATELY
│  │     Key: perms:user:{userId}:{tenantId}
│  │     New TTL: 3600 seconds
│  ├─ 3. Event published: permissions:{tenantId}:changed
│  ├─ 4. Message includes: userId, tenantId, action
│  │
├─ Microservice receives event
│  ├─ Parses message
│  ├─ Gets userId from message
│  ├─ Invalidates local cache for that user
│  ├─ (Optional) Pre-clears Redis key too
│  │
└─ Next permission check
   ├─ Tries local cache → MISS (we invalidated it)
   ├─ Tries Redis → Gets fresh data
   ├─ Caches in memory for speed
   └─ Returns result
```

### Redis Cache Key Format

```
perms:user:{userId}:{tenantId}

Example:
  perms:user:550e8400-e29b-41d4-a716-446655440000:tenant_a
  
Value (JSON):
  [
    {"resource":"Task","action":"read"},
    {"resource":"Task","action":"create"},
    {"resource":"Sse::Handler","action":"manage"}
  ]
```

### Benefits of This Design

✅ **Microservices are fast**
   - Primary path: Redis cache (5-10ms)
   - Local cache hit: < 1ms

✅ **Resilient to failures**
   - Redis down? Fall back to Auth Service
   - Auth Service down? Use cached data
   - Both down? Deny access (secure default)

✅ **Real-time updates**
   - Permission changes sync to Redis immediately
   - Pub/Sub notifications keep caches fresh
   - No stale data in normal operation

✅ **Efficient**
   - Pre-populated cache (no on-demand fetch)
   - Event-based invalidation (not TTL-based)
   - Microservices don't hammer Auth Service

✅ **Scalable**
   - Microservices can scale independently
   - Redis is single source of truth (after DB)
   - Auth Service is only fallback

## API Design

### RESTful Endpoints

```
```

# Architecture

The Authorization Service is designed as a centralized, multi-tenant permission management system with high-performance gRPC endpoints for microservices.

## Core Components

### 1. REST API (HTTP)
- **Purpose:** Admin operations and configuration
- **Endpoints:**
  - `POST /api/sync/permissions` - Bulk permission sync
  - `POST /api/user-roles/assign` - Assign role to user
  - `GET /api/permissions/:userId` - Get user permissions (fallback)
  - `POST /api/permissions/check` - Check specific permission
- **Security:** JWT token verification + admin role check
- **Usage:** Admins, CI/CD, internal tools

### 2. gRPC API (TCP)
- **Purpose:** High-performance permission checks for microservices
- **Endpoints:**
  - `GetPermissions(userId, tenantId)` - Get all permissions
  - `CheckPermission(userId, tenantId, resource, action)` - Check specific permission
- **Performance:** 50-100ms per call (with caching)
- **Security:** JWT token in metadata
- **Usage:** Microservices (SSE Server, Task Service, etc.)

### 3. PostgreSQL Database
- **Multi-tenant:** Schema-per-tenant via `search_path`
- **Tables:**
  - `users` - User accounts
  - `roles` - Role definitions
  - `permissions` - Permission definitions
  - `user_roles` - User-to-role mappings
- **Connection Pooling:** 20-50 connections
- **Performance:** 100-200ms for permission queries

### 4. Redis Cache
- **Purpose:** High-speed permission caching
- **Key Format:** `perms:user:{userId}:{tenantId}`
- **TTL:** 1 hour
- **Hit Rate:** ~90% typical
- **Performance:** 5-10ms per hit

## Data Flow

### Permission Sync Flow

```
Admin updates permissions
       ↓
REST API: POST /api/sync/permissions
       ↓
Auth Service updates database
       ↓
Auth Service queries affected users
       ↓
For each user:
  ├─ Query permissions from database
  └─ Cache to Redis (perms:user:{userId}:{tenantId})
       ↓
Response to admin
       ↓
Done! Redis is populated with fresh data
```

### Microservice Permission Check Flow

```
Microservice needs to check permission
       ↓
Microservice makes gRPC call: CheckPermission(userId, tenantId, resource, action)
       ↓
Auth Service receives gRPC request
       ↓
Step 1: Check Redis cache
       ├─ If HIT → Return immediately (5-10ms)
       └─ If MISS → Continue to Step 2
       ↓
Step 2: Query database
       ├─ Execute: SELECT permissions WHERE user_id = ? (direct + via roles)
       └─ Auto-cache to Redis (perms:user:{userId}:{tenantId}, TTL: 1h)
       ↓
Step 3: Check if permission exists
       ├─ If exists → Return allowed=true
       └─ If not exists → Return allowed=false
       ↓
Response to microservice
       ↓
Microservice can use permission decision
```

### Permission Update Flow

```
Permissions changed (created/updated/deleted)
       ↓
Auth Service database updated
       ↓
Find all affected users for the role
       ↓
For each user:
  ├─ Query new permissions from database
  └─ Update Redis cache immediately
       ↓
Next gRPC request from microservice
       ├─ Hits Redis with fresh data
       └─ Microservice gets updated permissions
```

## Caching Strategy

### Two-Level Cache Architecture

```
┌─────────────────────────────────────────┐
│      Microservice Permission Check      │
└─────────────────────────────────────────┘
           ↓
┌─────────────────────────────────────────┐
│    Level 1: Redis Cache (Primary)       │
│  • Key: perms:user:{userId}:{tenantId}  │
│  • TTL: 1 hour                          │
│  • Speed: 5-10ms                        │
│  • Hit Rate: ~90%                       │
└─────────────────────────────────────────┘
           ↓ MISS
┌─────────────────────────────────────────┐
│    Level 2: gRPC Database Fallback      │
│  • Query database for permissions       │
│  • Auto-cache to Redis                  │
│  • Speed: 100-200ms                     │
└─────────────────────────────────────────┘
           ↓
┌─────────────────────────────────────────┐
│         Return Permission Result        │
└─────────────────────────────────────────┘
```

### Why Two Levels?

✅ **Performance:** 90% of requests served in 5-10ms from Redis  
✅ **Resilience:** If Redis dies, database fallback still works  
✅ **Eventual Consistency:** 1-hour TTL is acceptable for most use cases  
✅ **Simplicity:** No complex invalidation logic needed  
✅ **Scalability:** Redis handles high concurrency, DB handles fallback  

### Why No Pub/Sub Events?

With two-level caching (Redis primary + DB fallback):

```
BEFORE (with Pub/Sub - Unnecessary):
├─ Permission updated
├─ Auth Service updates DB
├─ Auth Service caches to Redis
├─ Auth Service publishes event to Pub/Sub ← UNNECESSARY!
├─ Microservice receives event
├─ Microservice invalidates local cache ← NO LOCAL CACHE!
└─ Next request hits Redis anyway

AFTER (without Pub/Sub - Simpler):
├─ Permission updated
├─ Auth Service updates DB
├─ Auth Service caches to Redis immediately
└─ Done!
   └─ Next microservice request gets fresh data from Redis
```

**Key insight:** Since Redis is the primary cache and Auth Service populates it immediately after DB updates, there's no need for:
- Local in-memory caches in microservices
- Pub/Sub events for cache invalidation
- Coordination between services

Just Redis cache + database query on miss = simple, effective, production-ready!

## Multi-Tenancy

Each tenant has isolated data using PostgreSQL schema separation:

```
User Request with tenant_id=sch_acme
       ↓
Auth Service identifies tenant
       ↓
Database connection: SET search_path = sch_acme, public;
       ↓
Query executes in sch_acme schema only
       ↓
Redis cache key includes tenant: perms:user:123:sch_acme
       ↓
Result is tenant-isolated
```

### Tenant Identification

- **Source 1:** JWT token `tenant` claim
- **Source 2:** `X-Tenant-Id` header (for service-to-service calls)
- **Isolation:** `search_path` at connection level
- **Verification:** Microservice must verify JWT tenant matches requested tenant

## Security

### Authentication Mechanisms

1. **User Requests:** JWT token (Devise/current system, compatible with future Keycloak)
2. **Admin/Service Operations:** API_TOKEN header (for bulk sync, etc.)
3. **Webhook Events:** HMAC-SHA256 signature verification

### Permission Checks

- ✅ All gRPC calls verified with JWT
- ✅ All REST endpoints require appropriate auth
- ✅ Users can only access their own tenant data
- ✅ Admin operations protected with API_TOKEN

### Data Protection

- ✅ Multi-schema isolation (PostgreSQL `search_path`)
- ✅ Database credentials from environment (never in code)
- ✅ Redis authentication enabled
- ✅ SSL/TLS for inter-service communication (in production)

## Performance Characteristics

### Response Times

| Operation | Time | Scenario |
|-----------|------|----------|
| Redis HIT | 5-10ms | Cached permission check |
| Database Query | 100-200ms | Cache miss |
| gRPC Overhead | 50-100ms | Network + marshaling |
| Total (with cache) | 55-110ms | Typical microservice call |

### Throughput

- **Single Instance:** 1,000+ permissions/second
- **With 2 Replicas:** 2,000+ permissions/second
- **With Redis Cache:** 5,000+ permissions/second

### Scalability

- **Horizontal:** Add replicas behind load balancer
- **Vertical:** Increase database connection pool, Redis memory
- **Auto-scaling:** HPA based on CPU/memory metrics

## Deployment

### Docker
- Image: `auth-service:latest`
- Ports: 3000 (REST), 5000 (gRPC)
- Health checks: `/health`, `/readiness`, `/healthz`

### Kubernetes
- Deployment with HPA (2-5 replicas)
- Service exposing both HTTP and gRPC ports
- ConfigMaps for environment variables
- Secrets for sensitive credentials

### Database Migration
- Run `npm run migrate` before deployment
- Creates schemas, tables, default roles
- Idempotent - safe to run multiple times

## Extension Points

### Custom Permission Sources

Extend `getUserPermissions()` to include:
- LDAP/Active Directory
- External permission APIs
- Custom business logic

### Custom Event Handlers

Extend `syncPermissionsAPI()` to:
- Notify external systems
- Trigger auditing
- Update related data

### Custom Authentication

Modify `verifyJWT()` to support:
- Keycloak tokens
- OAuth2/OIDC
- Custom auth schemes

## Monitoring & Observability

### Key Metrics
- gRPC request count and latency (P50, P95, P99)
- Cache hit rate (target: >90%)
- Database query count and latency
- Error rates

### Logging
- Structured logs with context (userId, tenantId)
- Log levels: debug, info, warn, error
- Log output: console + file

### Alerts
- gRPC error rate > 1%
- Cache hit rate < 80%
- Response time P99 > 500ms
- Database connection pool exhausted

## Future Roadmap

- [ ] Keycloak integration for authentication
- [ ] GraphQL endpoint for complex queries
- [ ] Audit logging for permission changes
- [ ] Permission versioning
- [ ] Role-based access control (RBAC) UI
- [ ] API rate limiting per client
- [ ] Permission inheritance chains

---

**Last Updated:** 2025-10-28  
**Status:** Production Ready with gRPC + Two-Level Caching