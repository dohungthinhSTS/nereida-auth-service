import { getTenantDb } from '../utils/database.js';
import redis from 'redis';
import logger from '../utils/logger.js';

const redisClient = redis.createClient(process.env.REDIS_URL);

// ========================================
// USER SYNC - User Projection Table
// Syncs user data from backend (no passwords)
// ========================================

/**
 * Sync user from backend to Authorization Service
 * User is synced as a projection table to reflect main user table
 * Does NOT sync passwords - authentication stays in backend
 * 
 * Called when:
 * 1. User created in backend
 * 2. User updated in backend
 * 3. Periodic sync
 * 4. Webhook from backend
 */
export const syncUserAPI = async (req, res) => {
  const { userId, email, firstName, lastName, roles } = req.body;
  const tenantId = req.user.tenant;

  if (!userId || !email) {
    return res.status(400).json({ error: 'userId and email required' });
  }

  try {
    const tenantDb = getTenantDb(tenantId);

    // Step 1: Check if user exists
    const existingUser = await tenantDb.oneOrNone(
      `SELECT id FROM users WHERE id = $1`,
      [userId]
    );

    if (existingUser) {
      // Update existing user (projection table update)
      await tenantDb.none(
        `UPDATE users 
         SET email = $1, first_name = $2, last_name = $3, updated_at = NOW()
         WHERE id = $4`,
        [email, firstName, lastName, userId]
      );
      logger.info(`✓ Updated user projection: ${userId} in tenant ${tenantId}`);
    } else {
      // Create new user (projection table entry)
      await tenantDb.none(
        `INSERT INTO users (id, email, first_name, last_name, created_at, updated_at)
         VALUES ($1, $2, $3, $4, NOW(), NOW())`,
        [userId, email, firstName, lastName]
      );
      logger.info(`✓ Created user projection: ${userId} in tenant ${tenantId}`);
    }

    // Step 2: Sync roles (if provided)
    if (roles && Array.isArray(roles) && roles.length > 0) {
      await assignRolesToUser(tenantId, userId, roles);
    }

    // Step 3: Invalidate user permissions cache so it's refreshed on next check
    const cacheKey = `perms:user:${userId}:${tenantId}`;
    await redisClient.del(cacheKey);
    logger.debug(`Invalidated permission cache for user ${userId}`);

    res.json({
      success: true,
      message: `User projection synced: ${userId}`,
      type: 'projection'  // Indicates this is a projection table, not auth source
    });
  } catch (error) {
    logger.error('User sync failed:', error);
    res.status(500).json({ error: error.message });
  }
};

/**
 * Bulk sync users from backend
 * Syncs multiple user projections at once
 */
export const bulkSyncUsersAPI = async (req, res) => {
  const { users } = req.body;
  const tenantId = req.user.tenant;

  if (!users || !Array.isArray(users) || users.length === 0) {
    return res.status(400).json({ error: 'users array required' });
  }

  try {
    const tenantDb = getTenantDb(tenantId);
    let createdCount = 0;
    let updatedCount = 0;
    const errors = [];

    // Process each user projection
    for (const user of users) {
      try {
        const { userId, email, firstName, lastName, roles } = user;

        if (!userId || !email) {
          errors.push(`User missing userId or email: ${JSON.stringify(user)}`);
          continue;
        }

        // Check if user exists
        const existingUser = await tenantDb.oneOrNone(
          `SELECT id FROM users WHERE id = $1`,
          [userId]
        );

        if (existingUser) {
          await tenantDb.none(
            `UPDATE users 
             SET email = $1, first_name = $2, last_name = $3, updated_at = NOW()
             WHERE id = $4`,
            [email, firstName, lastName, userId]
          );
          updatedCount++;
        } else {
          await tenantDb.none(
            `INSERT INTO users (id, email, first_name, last_name, created_at, updated_at)
             VALUES ($1, $2, $3, $4, NOW(), NOW())`,
            [userId, email, firstName, lastName]
          );
          createdCount++;
        }

        // Sync roles if provided
        if (roles && Array.isArray(roles) && roles.length > 0) {
          await assignRolesToUser(tenantId, userId, roles);
        }

        // Invalidate cache
        const cacheKey = `perms:user:${userId}:${tenantId}`;
        await redisClient.del(cacheKey);
      } catch (error) {
        logger.warn(`Error syncing user: ${error.message}`);
        errors.push(error.message);
      }
    }

    logger.info(`Bulk user projection sync completed: ${createdCount} created, ${updatedCount} updated`);

    res.json({
      success: true,
      message: `Bulk sync completed`,
      created: createdCount,
      updated: updatedCount,
      errors: errors.length > 0 ? errors : undefined,
      type: 'projection'
    });
  } catch (error) {
    logger.error('Bulk user sync failed:', error);
    res.status(500).json({ error: error.message });
  }
};

// ========================================
// ASSIGN ROLES TO USER
// Helper to assign multiple roles to a user and update cache
// ========================================
const assignRolesToUser = async (tenantId, userId, roleIds) => {
  const tenantDb = getTenantDb(tenantId);

  try {
    // Delete existing roles
    await tenantDb.none(
      `DELETE FROM user_roles WHERE user_id = $1`,
      [userId]
    );

    // Insert new roles
    for (const roleId of roleIds) {
      await tenantDb.none(
        `INSERT INTO user_roles (user_id, role_id, assigned_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (user_id, role_id) DO UPDATE SET assigned_at = NOW()`,
        [userId, roleId]
      );
    }

    logger.debug(`✓ Assigned ${roleIds.length} roles to user ${userId}`);

    // Update permission cache for this user
    const permissions = await getUserPermissionsForCache(tenantId, userId);
    const cacheKey = `perms:user:${userId}:${tenantId}`;
    await redisClient.setEx(
      cacheKey,
      3600,  // 1 hour TTL
      JSON.stringify(permissions)
    );
    logger.debug(`✓ Cached permissions for user ${userId}`);
  } catch (error) {
    logger.error(`Error assigning roles: ${error.message}`);
    throw error;
  }
};

// ========================================
// GET USER PERMISSIONS FOR CACHE
// Helper to query permissions for caching
// ========================================
const getUserPermissionsForCache = async (tenantId, userId) => {
  const tenantDb = getTenantDb(tenantId);

  try {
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

    return permissions;
  } catch (error) {
    logger.error(`Error getting permissions for user ${userId}: ${error.message}`);
    return [];
  }
};

// ========================================
// DELETE USER
// Cascade delete user projection, roles, and invalidate cache
// ========================================
export const deleteUserAPI = async (req, res) => {
  const { userId } = req.params;
  const tenantId = req.user.tenant;

  if (!userId) {
    return res.status(400).json({ error: 'userId required' });
  }

  try {
    const tenantDb = getTenantDb(tenantId);

    // Step 1: Delete user roles
    await tenantDb.none(
      `DELETE FROM user_roles WHERE user_id = $1`,
      [userId]
    );

    // Step 2: Delete user projection
    await tenantDb.none(
      `DELETE FROM users WHERE id = $1`,
      [userId]
    );

    // Step 3: Invalidate cache
    const cacheKey = `perms:user:${userId}:${tenantId}`;
    await redisClient.del(cacheKey);

    logger.info(`✓ Deleted user projection: ${userId} from tenant ${tenantId}`);

    res.json({
      success: true,
      message: `User projection deleted: ${userId}`
    });
  } catch (error) {
    logger.error('User deletion failed:', error);
    res.status(500).json({ error: error.message });
  }
};

// ========================================
// GET USER INFO
// Retrieve user projection details (email, name, roles)
// NOTE: Does NOT include passwords - those stay in backend
// ========================================
export const getUserAPI = async (req, res) => {
  const { userId } = req.params;
  const tenantId = req.user.tenant;

  if (!userId) {
    return res.status(400).json({ error: 'userId required' });
  }

  try {
    const tenantDb = getTenantDb(tenantId);

    // Get user projection (no passwords)
    const user = await tenantDb.oneOrNone(
      `SELECT id, email, first_name, last_name, created_at, updated_at
       FROM users WHERE id = $1`,
      [userId]
    );

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Get user roles
    const roles = await tenantDb.many(
      `SELECT r.id, r.name FROM roles r
       JOIN user_roles ur ON r.id = ur.role_id
       WHERE ur.user_id = $1`,
      [userId]
    );

    res.json({
      success: true,
      user: {
        ...user,
        roles: roles
      },
      note: 'This is a user projection. Authentication is handled by backend.'
    });
  } catch (error) {
    logger.error('Failed to get user:', error);
    res.status(500).json({ error: error.message });
  }
};

export default {
  syncUserAPI,
  bulkSyncUsersAPI,
  deleteUserAPI,
  getUserAPI
};
