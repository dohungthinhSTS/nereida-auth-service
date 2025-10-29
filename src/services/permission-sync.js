import redis from 'redis';
import logger from '../utils/logger.js';

const redisClient = redis.createClient(process.env.REDIS_URL);

/**
 * Update user permissions cache in Redis
 * Saves permissions with 1-hour TTL
 */
export const updateUserPermissionsCache = async (userId, tenantId, permissions) => {
  const cacheKey = `perms:user:${userId}:${tenantId}`;
  try {
    await redisClient.setEx(
      cacheKey,
      3600,  // 1 hour TTL
      JSON.stringify(permissions)
    );
    logger.debug(`✓ Cached ${permissions.length} permissions for user ${userId}`);
    return true;
  } catch (error) {
    logger.warn(`Could not cache permissions for user ${userId}: ${error.message}`);
    return false;
  }
};

/**
 * Get user permissions from database
 * Query permissions assigned via roles
 * 
 * New schema:
 * - public.permissions: global permission registry
 * - tenant_schema.role_permissions: links roles to global permissions
 * - tenant_schema.user_roles: links users to roles
 */
export const getUserPermissions = async (userId, tenantId, db) => {
  try {
    const permissions = await db.task(async t => {
      return t.many(
        `SET search_path = $[tenant], public;
         
         SELECT DISTINCT p.id, p.resource, p.action
         FROM public.permissions p
         WHERE p.active = true
         AND p.id IN (
           SELECT rp.permission_id
           FROM role_permissions rp
           JOIN user_roles ur ON rp.role_id = ur.role_id
           WHERE ur.user_id = $[userId]
         )
         ORDER BY p.resource, p.action`,
        { tenant: tenantId, userId }
      );
    });
    
    logger.debug(`Retrieved ${permissions.length} permissions for user ${userId}`);
    return permissions;
  } catch (error) {
    logger.error(`Error getting permissions for user ${userId}: ${error.message}`);
    throw error;
  }
};

/**
 * Assign role to user
 * Creates user-role mapping and caches permissions
 * 
 * Called from Phase 4: User-Role Assignment
 */
export const assignRoleToUser = async (userId, roleId, tenantId, db) => {
  try {
    // Step 1: Insert user-role mapping
    await db.task(async t => {
      return t.none(
        `SET search_path = $[tenant], public;
         
         INSERT INTO user_roles (user_id, role_id, assigned_at)
         VALUES ($[userId], $[roleId], NOW())
         ON CONFLICT (user_id, role_id) DO UPDATE SET assigned_at = NOW()`,
        { tenant: tenantId, userId, roleId }
      );
    });
    
    logger.info(`✓ Role ${roleId} assigned to user ${userId}`);

    // Step 2: Get updated permissions for the user
    const userPermissions = await getUserPermissions(userId, tenantId, db);

    // Step 3: Cache to Redis immediately
    await updateUserPermissionsCache(userId, tenantId, userPermissions);
    
    logger.info(`✓ Cached ${userPermissions.length} permissions for user ${userId}`);

    return {
      success: true,
      message: `Role ${roleId} assigned to user ${userId}`,
      permissionCount: userPermissions.length,
      cached: true
    };
  } catch (error) {
    logger.error('Role assignment error:', error);
    throw error;
  }
};

/**
 * Remove role from user
 * Removes user-role mapping and invalidates cache
 */
export const removeRoleFromUser = async (userId, roleId, tenantId, db) => {
  try {
    // Step 1: Remove user-role mapping
    await db.task(async t => {
      return t.none(
        `SET search_path = $[tenant], public;
         
         DELETE FROM user_roles
         WHERE user_id = $[userId] AND role_id = $[roleId]`,
        { tenant: tenantId, userId, roleId }
      );
    });
    
    logger.info(`✓ Role ${roleId} removed from user ${userId}`);

    // Step 2: Get updated permissions
    const userPermissions = await getUserPermissions(userId, tenantId, db);

    // Step 3: Update cache
    await updateUserPermissionsCache(userId, tenantId, userPermissions);
    
    logger.info(`✓ Updated cache for user ${userId}`);

    return {
      success: true,
      message: `Role ${roleId} removed from user ${userId}`,
      permissionCount: userPermissions.length,
      cached: true
    };
  } catch (error) {
    logger.error('Role removal error:', error);
    throw error;
  }
};

export default {
  updateUserPermissionsCache,
  getUserPermissions,
  assignRoleToUser,
  removeRoleFromUser
};
