# Microservice Integration Guide

## Permission Check Flow in Microservices

### Simplified Two-Level Cache Strategy

```
Level 1: Redis Cache (PRIMARY, 5-10ms)
    ↓ Miss (Redis down or key expired)
Level 2: Auth Service API (FALLBACK, 100-200ms)
    ↓ (After Auth Service returns, cache back to Redis)
DONE
```

## Implementation Example

### Step 1: Setup Permission Checking Middleware

```javascript
import axios from 'axios';
import redis from 'redis';

const redisClient = redis.createClient(process.env.REDIS_URL);

export const requirePermission = (resource, action) => {
  return async (req, res, next) => {
    const { id: userId, tenant: tenantId } = req.user;
    
    try {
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

### Step 2: Simple Permission Checking Logic

```javascript
async function checkPermission(userId, tenantId, resource, action) {
  const cacheKey = `perms:user:${userId}:${tenantId}`;
  
  // ========================================
  // LEVEL 1: TRY REDIS CACHE (PRIMARY)
  // ========================================
  try {
    const cached = await redisClient.get(cacheKey);
    
    if (cached) {
      const permissions = JSON.parse(cached);
      logger.debug(`✓ Redis cache hit for user ${userId}`);
      return permissions.some(p => p.resource === resource && p.action === action);
    }
    
    logger.debug(`✗ Redis cache miss for user ${userId}`);
  } catch (redisError) {
    logger.warn(`Redis error: ${redisError.message}`);
  }
  
  // ========================================
  // LEVEL 2: FALLBACK TO AUTH SERVICE
  // ========================================
  try {
    logger.info(`Calling Auth Service for user ${userId}`);
    
    const response = await axios.post(
      `${process.env.AUTH_SERVICE_URL}/api/permissions/check`,
      {
        userId,
        resource,
        action
      },
      {
        headers: {
          'Authorization': `Bearer ${req.user.jwt}`
        }
      }
    );
    
    const permissions = response.data.permissions;
    
    // CRITICAL: Cache the response back to Redis
    // So next request doesn't need Auth Service call
    try {
      await redisClient.setEx(
        cacheKey,
        3600,  // 1 hour TTL
        JSON.stringify(permissions)
      );
      logger.debug(`✓ Cached permissions in Redis for user ${userId}`);
    } catch (cacheError) {
      logger.warn(`Could not cache in Redis: ${cacheError.message}`);
      // Continue anyway - permissions are valid, just not cached
    }
    
    return response.data.allowed;
  } catch (authError) {
    logger.error(`Auth Service error: ${authError.message}`);
    throw new Error('Authorization unavailable');
  }
}
```

### Step 3: Subscribe to Permission Updates

```javascript
import redis from 'redis';

const redisSubscriber = redis.createClient(process.env.REDIS_URL);

export const setupPermissionSubscriber = async (tenantId) => {
  const channelName = `permissions:${tenantId}:changed`;
  
  await redisSubscriber.subscribe(channelName, async (message) => {
    try {
      const data = JSON.parse(message);
      const { userId, tenantId } = data;
      
      logger.info(`Permission update received: ${data.action} for user ${userId}`);
      
      // INVALIDATE REDIS CACHE
      // Force next check to call Auth Service for fresh data
      const cacheKey = `perms:user:${userId}:${tenantId}`;
      
      try {
        const deleted = await redisClient.del(cacheKey);
        logger.debug(`✓ Cleared Redis cache for user ${userId}`);
      } catch (e) {
        logger.warn(`Could not clear Redis: ${e.message}`);
      }
    } catch (error) {
      logger.error(`Error processing permission update: ${error.message}`);
    }
  });
  
  logger.info(`Subscribed to permission updates: ${channelName}`);
};
```

### Step 4: Usage in Express Routes

```javascript
import { requirePermission } from './middleware/permissions.js';
import { setupPermissionSubscriber } from './services/permission-subscriber.js';

// Initialize on startup
app.on('startup', async () => {
  await setupPermissionSubscriber(process.env.TENANT_ID);
});

// Use in routes - permission check happens automatically
app.post('/api/tasks', requirePermission('Task', 'create'), async (req, res) => {
  // Permission already checked by middleware
  res.json({ success: true });
});

app.get('/api/tasks', requirePermission('Task', 'read'), async (req, res) => {
  // Permission already checked by middleware
  res.json(tasks);
});
```

## The Complete Flows

### Normal Operation (Redis Cache Hit)

```
1. User makes request
   ↓
2. Middleware: checkPermission()
   ↓
3. Try Redis cache → HIT (key exists)
   ↓
4. Return cached permissions (5-10ms)
   ↓
5. Grant/deny access
   ↓
DONE (Fast!)
```

### After Permission Change (Cache Invalidation)

```
1. Admin updates permission
   ↓
2. Auth Service updates DB + Redis + publishes event
   ↓
3. Microservice receives Pub/Sub event
   ↓
4. Microservice deletes Redis cache key
   ↓
5. User makes request
   ↓
6. Middleware: checkPermission()
   ↓
7. Try Redis cache → MISS (we deleted it)
   ↓
8. Call Auth Service (fallback)
   ↓
9. Auth Service queries DB, returns fresh permissions
   ↓
10. Microservice CACHES in Redis
    ↓
11. Grant/deny access (first time slow 100-200ms, then cached)
    ↓
DONE
```

### Redis Down (Fallback to Auth Service)

```
1. User makes request
   ↓
2. Middleware: checkPermission()
   ↓
3. Try Redis cache → ERROR (connection refused)
   ↓
4. Catch error, fallback to Auth Service
   ↓
5. Call Auth Service API
   ↓
6. Auth Service queries DB, returns permissions
   ↓
7. Try to cache in Redis (will fail since it's down)
   ↓
8. Continue anyway with returned data (100-200ms)
   ↓
9. Next request: Try Redis again → Still down → Auth Service again
   ↓
DONE (slower, but works)
```

## Benefits of Two-Level Approach

✅ **Simple** - Just Redis or Auth Service, no in-memory cache complexity

✅ **Fast** - Redis hits are 5-10ms (good enough for most cases)

✅ **Reliable** - Auth Service fallback always available

✅ **Efficient** - No duplicate caching logic

✅ **Easy to debug** - Clear two paths, not three

✅ **Scalable** - Shared Redis cache across all microservice instances

## Key Implementation Points

### DO:

✅ Check Redis first (fastest option)

✅ Fall back to Auth Service (always available)

✅ Cache Auth Service response in Redis (repopulate for next time)

✅ Subscribe to permission updates (invalidate cache)

✅ Handle Redis connection errors gracefully

### DON'T:

❌ Don't cache locally in memory (adds complexity)

❌ Don't skip Redis and go straight to Auth Service

❌ Don't forget to cache Auth Service responses

❌ Don't ignore permission update events

❌ Don't retry Redis multiple times (just fail fast and use fallback)

## Performance Expectations

| Scenario | Time | Cache Status |
|----------|------|--------------|
| Redis hit | 5-10ms | ✓ Cached |
| Auth Service fallback | 100-200ms | ✗ Not cached yet, then cached |
| After cache invalidation | 100-200ms (first), then 5-10ms | Event invalidates, then repopulates |

## Error Handling

```javascript
async function checkPermission(userId, tenantId, resource, action) {
  try {
    // Try Redis
    const cached = await redisClient.get(cacheKey);
    if (cached) {
      const permissions = JSON.parse(cached);
      return permissions.some(p => p.resource === resource && p.action === action);
    }
    
    // Try Auth Service
    const response = await axios.post(authServiceUrl, {...});
    
    // Cache and return
    await redisClient.setEx(cacheKey, 3600, JSON.stringify(response.data.permissions));
    return response.data.allowed;
  } catch (error) {
    logger.error('Permission check failed:', error);
    
    // Secure default: DENY
    return false;
  }
}
```

## Testing

```bash
# Test permission check via Redis
curl -X POST http://localhost:3002/api/permissions/check \
  -H "Authorization: Bearer <jwt>" \
  -H "Content-Type: application/json" \
  -d '{
    "userId": "user-123",
    "resource": "Task",
    "action": "read"
  }'

# Test with Redis down
# Kill Redis, make request → should fallback to Auth Service

# Test with permission change
# Admin changes permission → Pub/Sub event received → cache cleared
# Next request should call Auth Service (slower), then cache in Redis
```

## Monitoring & Observability

```javascript
let redisHits = 0;
let authServiceCalls = 0;

// In checkPermission, track these:
if (cached) {
  redisHits++;  // Redis cache hit
} else {
  authServiceCalls++;  // Fell back to Auth Service
}

// Expose metrics
app.get('/metrics', (req, res) => {
  const total = redisHits + authServiceCalls;
  res.json({
    cacheHitRate: (redisHits / total * 100).toFixed(2) + '%',
    fallbackRate: (authServiceCalls / total * 100).toFixed(2) + '%',
    totalChecks: total
  });
});
```
