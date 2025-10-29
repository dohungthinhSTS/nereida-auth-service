import { getTenantDb } from '../utils/database.js';
import redis from 'redis';
import logger from '../utils/logger.js';

const redisClient = redis.createClient(process.env.REDIS_URL);

export const createAuthServiceGrpc = () => {
  return {
    // ========================================
    // GetPermissions - gRPC endpoint
    // Called by microservices to get user permissions
    // Returns: List of permissions (resource, action)
    // ========================================
    async GetPermissions(call) {
      const { user_id: userId, tenant_id: tenantId } = call.request;
      const cacheKey = `perms:user:${userId}:${tenantId}`;
      
      try {
        // Level 1: Try Redis cache first
        const cached = await redisClient.get(cacheKey);
        if (cached) {
          logger.debug(`✓ gRPC GetPermissions cache HIT for user ${userId}`);
          return {
            permissions: JSON.parse(cached)
          };
        }
        
        // Level 2: Cache miss - query database
        logger.info(`gRPC GetPermissions cache MISS - querying DB for user ${userId}`);
        const tenantDb = getTenantDb(tenantId);
        
        // Query permissions (direct + via roles)
        const permissions = await tenantDb.many(
          `SELECT DISTINCT p.resource, p.action
           FROM permissions p
           WHERE p.user_id = $1
           UNION
           SELECT DISTINCT p.resource, p.action
           FROM permissions p
           JOIN user_roles ur ON p.role_id = ur.role_id
           WHERE ur.user_id = $1`,
          [userId]
        );
        
        // Cache to Redis for future requests
        try {
          await redisClient.setEx(
            cacheKey,
            3600,  // 1 hour TTL
            JSON.stringify(permissions)
          );
          logger.debug(`✓ Cached ${permissions.length} permissions for user ${userId}`);
        } catch (cacheError) {
          logger.warn(`Could not cache permissions: ${cacheError.message}`);
        }
        
        return {
          permissions: permissions
        };
      } catch (error) {
        logger.error(`gRPC GetPermissions error: ${error.message}`);
        throw {
          code: 13,  // INTERNAL error code
          message: `Failed to get permissions: ${error.message}`
        };
      }
    },
    
    // ========================================
    // CheckPermission - gRPC endpoint
    // Called by microservices to check specific permission
    // Returns: boolean (allowed/denied)
    // ========================================
    async CheckPermission(call) {
      const { user_id: userId, tenant_id: tenantId, resource, action } = call.request;
      
      try {
        // Call GetPermissions to leverage caching
        const permResponse = await this.GetPermissions({
          request: { user_id: userId, tenant_id: tenantId }
        });
        
        // Check if permission exists
        const allowed = permResponse.permissions.some(
          p => p.resource === resource && p.action === action
        );
        
        logger.debug(`gRPC CheckPermission: ${allowed ? 'ALLOWED' : 'DENIED'} for ${userId} on ${resource}:${action}`);
        
        return {
          allowed: allowed
        };
      } catch (error) {
        logger.error(`gRPC CheckPermission error: ${error.message}`);
        throw {
          code: 13,  // INTERNAL error code
          message: `Failed to check permission: ${error.message}`
        };
      }
    }
  };
};

export default createAuthServiceGrpc;
