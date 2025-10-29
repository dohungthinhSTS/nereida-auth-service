import logger from '../utils/logger.js';
import {
  assignRoleToUser as assignRoleToUserFromPermissionSync,
  removeRoleFromUser as removeRoleFromUserFromPermissionSync,
  getUserPermissions
} from './permission-sync.js';

/**
 * Assign user to role (wrapper around permission-sync)
 */
export async function assignUserToRole(userId, roleId, tenantId, db) {
  try {
    const result = await assignRoleToUserFromPermissionSync(userId, roleId, tenantId, db);
    return {
      success: true,
      message: `Role ${roleId} assigned to user ${userId}`,
      userId,
      roleId,
      permissionCount: result.permissionCount,
      cached: result.cached
    };
  } catch (error) {
    logger.error(`Error assigning role to user: ${error.message}`);
    throw error;
  }
}

/**
 * Remove user from role (wrapper around permission-sync)
 */
export async function removeUserFromRole(userId, roleId, tenantId, db) {
  try {
    const result = await removeRoleFromUserFromPermissionSync(userId, roleId, tenantId, db);
    return {
      success: true,
      message: `Role ${roleId} removed from user ${userId}`,
      userId,
      roleId,
      permissionCount: result.permissionCount,
      cached: result.cached
    };
  } catch (error) {
    logger.error(`Error removing role from user: ${error.message}`);
    throw error;
  }
}

/**
 * Get all roles assigned to a user
 */
export async function getUserRoles(userId, tenantId, db) {
  try {
    const roles = await db.task(async t => {
      return t.many(
        `SET search_path = $[tenant], public;
         
         SELECT r.id, r.name, r.description, ur.assigned_at
         FROM roles r
         JOIN user_roles ur ON r.id = ur.role_id
         WHERE ur.user_id = $[userId]
         ORDER BY r.name`,
        { tenant: tenantId, userId }
      );
    });
    
    logger.debug(`Retrieved ${roles.length} roles for user ${userId}`);
    return roles;
  } catch (error) {
    logger.error(`Error getting user roles: ${error.message}`);
    throw error;
  }
}

/**
 * Get all permissions for a user (through all their roles)
 * Wrapper around getUserPermissions from permission-sync
 */
export async function getUserPermissionsWrapper(userId, tenantId, db) {
  try {
    const permissions = await getUserPermissions(userId, tenantId, db);
    return permissions;
  } catch (error) {
    logger.error(`Error getting user permissions: ${error.message}`);
    throw error;
  }
}

/**
 * Check if user has a specific permission
 */
export async function userHasPermission(userId, tenantId, resource, action, db) {
  try {
    const permissions = await getUserPermissions(userId, tenantId, db);
    const hasPermission = permissions.some(
      p => p.resource === resource && p.action === action
    );
    return hasPermission;
  } catch (error) {
    logger.error(`Error checking user permission: ${error.message}`);
    throw error;
  }
}

export default {
  assignUserToRole,
  removeUserFromRole,
  getUserRoles,
  getUserPermissionsWrapper,
  userHasPermission
};
