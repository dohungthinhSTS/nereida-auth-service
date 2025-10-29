# Redis Caching Strategy - Deep Dive

## 🎯 The Key Principle

**Microservices read permissions from Redis cache first, then fall back to Auth Service if needed.**

The Authorization Service database is the **source of truth**, Redis is the **working cache**, and Auth Service is the **fallback** for when Redis is down.

---

## 📊 Two-Level Architecture

### Level 1: Redis Cache (PRIMARY)
```
Redis Server
│
└─ perms:user:{userId}:{tenantId}
   ├─ Value: JSON array of permissions
   ├─ TTL: 1 hour (3600 seconds)
   ├─ Speed: 5-10ms (network call)
   ├─ Pre-populated: YES (when syncing permissions)
   ├─ Shared: All microservices read from this
   └─ Updated by: Authorization Service
```

### Level 2: Authorization Service (FALLBACK)
```
PostgreSQL Database (via Auth Service API)
│
├─ Source of truth
├─ When to use: Only when Redis is down/missing
├─ Speed: 100-200ms
├─ Result is cached back to Redis
└─ Ensures system works even if Redis fails
```

---

## 🔄 Complete Flow Diagram

### Permission Sync Flow

```
┌─────────────────────┐
│  Backend API        │
│ (or Admin UI)       │
└──────────┬──────────┘
           │
           ├─ Creates/updates permission
           │
           ↓
┌─────────────────────────────────────┐
│  Authorization Service              │
└──────────┬────────────────────────┬─┘
           │                        │
    Step 1: DB Update         Step 2: Populate Redis
           │                        │
           ↓                        ↓
    UPDATE/INSERT            perms:user:{id}:{tenant}
    permissions table         = JSON.stringify([...])
                             TTL: 3600 seconds
                             
           │                        │
           └────────────┬───────────┘
                        │
              Step 3: Publish Event
                        │
                        ↓
           permissions:{tenant}:changed
           (Redis Pub/Sub channel)
                        │
                        ├─────────────────────────────┐
                        │                             │
                        ↓                             ↓
           ┌──────────────────────┐     ┌──────────────────────┐
           │  Microservice 1      │     │  Microservice 2      │
           │  (SSE Server)        │     │  (Task Service)      │
           └──────────┬───────────┘     └──────────┬───────────┘
                      │                            │
           Receives pub/sub event    Receives pub/sub event
                      │                            │
                      ↓                            ↓
           Clears Redis cache        Clears Redis cache
           for that user              for that user
```

### Permission Check Flow

```
┌──────────────────────┐
│  Microservice        │
│                      │
│  User makes request  │
└──────────┬───────────┘
           │
           ├─ Need to check: Can user access this resource?
           │  JWT already verified locally
           │
           ↓
    LEVEL 1: Check Redis Cache
           │
        ┌──┴──┐
        │     │
      HIT    MISS
        │     │
        │     ├─ Cache key expired
        │     ├─ Redis error
        │     └─ First time requesting
        │
        ↓     ↓
    Return   LEVEL 2: Fallback to Auth Service
    (5-10ms)     │
        │        ├─ Call Auth Service API
        │        ├─ Include JWT token
        │        ├─ Auth Service verifies & queries DB
        │        │
        ↓        ├─ Auth Service returns permissions
        └────────┤
                 ├─ SAVE to Redis immediately
                 │  (so next request is fast)
                 │
                 ├─ Return permission result (100-200ms)
                 │
                 ↓
            Grant/Deny Access
```

---

## 💾 Redis Cache Format

### Key Format
```
perms:user:{userId}:{tenantId}

Examples:
  perms:user:123:tenant_a
  perms:user:550e8400-e29b-41d4-a716-446655440000:tenant_b
```

### Value Format
```json
[
  {
    "resource": "Task",
    "action": "read"
  },
  {
    "resource": "Task",
    "action": "create"
  },
  {
    "resource": "Sse::Handler",
    "action": "manage"
  }
]
```

### TTL
- **Default**: 3600 seconds (1 hour)
- **Invalidation**: Happens immediately when permissions change (Pub/Sub event)

---

## 🎯 When Redis Cache is Populated

### Scenario 1: Permission Sync (Bulk Update)
```
Admin calls: POST /api/sync/permissions
│
├─ Body: {roleId, permissions: [...]}
├─ Headers: X-API-Token, X-Tenant-Id
│
↓ Auth Service receives
│
├─ 1. Update database
├─ 2. Get all users with this role
├─ 3. For each user, POPULATE Redis:
│    ├─ Query user's updated permissions
│    └─ Save to: perms:user:{userId}:{tenantId}
├─ 4. Publish event: permissions:{tenant}:changed
│
↓ Microservices receive event
│
└─ Invalidate Redis cache (forces next check to call Auth Service for fresh data)
```

### Scenario 2: Permission Created/Updated/Deleted
```
Backend API publishes event
│
↓ Auth Service listens
│
├─ 1. Update database
├─ 2. If specific user, INVALIDATE Redis
├─ 3. Publish event: permissions:{tenant}:changed
│
↓ Microservices receive event
│
└─ Invalidate Redis cache (clears the key)
   └─ Next check: Call Auth Service for fresh data
   └─ Auth Service returns + caches back to Redis
```

### Scenario 3: Fallback from Auth Service
```
Microservice permission check:
│
├─ 1. Try Redis → MISS or ERROR
├─ 2. Fallback: Call Auth Service
├─ 3. Auth Service returns permissions
├─ 4. Microservice CACHES in Redis
│    └─ setEx(cacheKey, 3600, JSON.stringify(permissions))
│
└─ Next check → Redis HIT (5-10ms)
```

---

## ⚡ Performance Characteristics

### Cache Hit Rates

| Scenario | Hit Rate | Latency |
|----------|----------|---------|
| Redis cache hit | ~95% | 5-10ms |
| Auth Service fallback | ~5% | 100-200ms |

### Expected Latencies

```
Normal operation (Redis hit):
  User request → Permission check → Redis HIT → Result (5-10ms)

After permission change (first request):
  Event received → Cache cleared
  Next request → Redis MISS → Auth Service (100-200ms)
  Subsequent requests → Redis HIT (5-10ms)

Redis down:
  First request → Redis ERROR → Auth Service (100-200ms)
  Cache result in Redis (even if it's down, just skip)
  Next request → Try Redis again → Still down → Auth Service
```

---

## 🛡️ Failure Scenarios

### Scenario A: Redis is Down
```
Permission check happens:
│
├─ 1. Try Redis → CONNECTION ERROR
├─ 2. Catch error, fallback to Auth Service
├─ 3. Call Auth Service API
├─ 4. Auth Service queries database
├─ 5. Auth Service returns permissions
├─ 6. Try to cache in Redis (will fail silently)
├─ 7. Make decision anyway (SLOWER but WORKS)
│
Result: Permission check still works! Just slower (100-200ms)
```

### Scenario B: Auth Service is Down
```
Permission check happens:
│
├─ 1. Try Redis → MISS (cache expired)
├─ 2. Call Auth Service → ERROR
├─ 3. Can't get permissions → DENY ACCESS (secure default)
│
Result: No access granted (SAFE)
```

### Scenario C: Both Redis AND Auth Service Down
```
Permission check happens:
│
├─ 1. Try Redis → ERROR
├─ 2. Call Auth Service → ERROR
├─ 3. DENY ACCESS (secure default)
│
Result: No access granted (SAFE)
```

---

## 📋 Implementation Checklist

### Auth Service Must:
- ✅ Update database first
- ✅ Immediately populate Redis cache
- ✅ Publish Pub/Sub event
- ✅ Handle Redis failures gracefully

### Microservices Must:
- ✅ Try Redis first (fastest option)
- ✅ Fall back to Auth Service on Redis miss/error
- ✅ Cache Auth Service responses in Redis (critical!)
- ✅ Subscribe to Pub/Sub events
- ✅ Invalidate Redis cache on events
- ✅ Handle all failures gracefully

### Redis Must:
- ✅ Store permissions with TTL (1 hour)
- ✅ Support Pub/Sub for events
- ✅ Be monitored for uptime
- ✅ Have backups configured

---

## 🎯 Key Takeaways

1. **Two-level caching keeps things simple**
   - Redis: Fast (5-10ms)
   - Auth Service: Fallback (100-200ms)
   - No local memory cache complexity

2. **Redis is pre-populated, not lazy-loaded**
   - Auth Service populates it immediately
   - Microservices expect fresh data there

3. **Fallback caching prevents Auth Service overload**
   - When Redis fails, first call is slow
   - Result is cached back to Redis
   - Next requests are fast again

4. **Pub/Sub events drive invalidation**
   - Event-driven, not TTL-based
   - Immediate updates
   - Clear separation of concerns

5. **Secure by default**
   - If all systems fail, deny access
   - Better safe than leak permissions

---

## 📚 Related Documents

- [ARCHITECTURE.md](./ARCHITECTURE.md) - System design
- [SETUP.md](./SETUP.md) - Installation guide
- [MICROSERVICE_INTEGRATION.md](./MICROSERVICE_INTEGRATION.md) - Implementation guide
