import logger from '../utils/logger.js';

/**
 * Create a new role
 */
export async function createRole(db, tenantId, name, description = '') {
  try {
    const roleId = name.toLowerCase().replace(/\s+/g, '_');
    
    const role = await db.task(async t => {
      return t.one(
        `SET search_path = $[tenant], public;
         
         INSERT INTO roles (id, name, description, created_at)
         VALUES ($[roleId], $[name], $[description], NOW())
         RETURNING id, name, description, created_at`,
        { tenant: tenantId, roleId, name, description }
      );
    });
    
    logger.info(`✓ Created role: ${name} (${roleId}) in tenant ${tenantId}`);
    return role;
  } catch (error) {
    logger.error(`Error creating role: ${error.message}`);
    throw error;
  }
}

/**
 * Get all roles in a tenant
 */
export async function getRoles(db, tenantId) {
  try {
    const roles = await db.task(async t => {
      return t.many(
        `SET search_path = $[tenant], public;
         
         SELECT id, name, description, created_at
         FROM roles
         ORDER BY name`,
        { tenant: tenantId }
      );
    });
    
    logger.debug(`Retrieved ${roles.length} roles from tenant ${tenantId}`);
    return roles;
  } catch (error) {
    logger.error(`Error getting roles: ${error.message}`);
    throw error;
  }
}

/**
 * Get single role by ID
 */
export async function getRoleById(db, tenantId, roleId) {
  try {
    const role = await db.task(async t => {
      return t.oneOrNone(
        `SET search_path = $[tenant], public;
         
         SELECT id, name, description, created_at
         FROM roles
         WHERE id = $[roleId]`,
        { tenant: tenantId, roleId }
      );
    });
    
    return role;
  } catch (error) {
    logger.error(`Error getting role ${roleId}: ${error.message}`);
    throw error;
  }
}

/**
 * Update a role
 */
export async function updateRole(db, tenantId, roleId, name, description) {
  try {
    const role = await db.task(async t => {
      return t.oneOrNone(
        `SET search_path = $[tenant], public;
         
         UPDATE roles
         SET name = $[name], description = $[description]
         WHERE id = $[roleId]
         RETURNING id, name, description, created_at`,
        { tenant: tenantId, roleId, name, description }
      );
    });
    
    if (!role) {
      throw new Error(`Role ${roleId} not found`);
    }
    
    logger.info(`✓ Updated role: ${roleId}`);
    return role;
  } catch (error) {
    logger.error(`Error updating role: ${error.message}`);
    throw error;
  }
}

/**
 * Delete a role (and all its assignments)
 */
export async function deleteRole(db, tenantId, roleId) {
  try {
    const result = await db.task(async t => {
      // First check if role exists
      const role = await t.oneOrNone(
        `SET search_path = $[tenant], public;
         
         SELECT id FROM roles WHERE id = $[roleId]`,
        { tenant: tenantId, roleId }
      );
      
      if (!role) {
        throw new Error(`Role ${roleId} not found`);
      }
      
      // Delete role_permissions
      await t.none(
        `SET search_path = $[tenant], public;
         
         DELETE FROM role_permissions WHERE role_id = $[roleId]`,
        { tenant: tenantId, roleId }
      );
      
      // Delete user_roles
      await t.none(
        `SET search_path = $[tenant], public;
         
         DELETE FROM user_roles WHERE role_id = $[roleId]`,
        { tenant: tenantId, roleId }
      );
      
      // Delete role
      return t.none(
        `SET search_path = $[tenant], public;
         
         DELETE FROM roles WHERE id = $[roleId]`,
        { tenant: tenantId, roleId }
      );
    });
    
    logger.info(`✓ Deleted role: ${roleId} from tenant ${tenantId}`);
    return { success: true, roleId };
  } catch (error) {
    logger.error(`Error deleting role: ${error.message}`);
    throw error;
  }
}

/**
 * Assign permissions to a role
 */
export async function assignPermissionsToRole(db, tenantId, roleId, permissionIds) {
  try {
    const result = await db.task(async t => {
      // Verify role exists
      const role = await t.oneOrNone(
        `SET search_path = $[tenant], public;
         
         SELECT id FROM roles WHERE id = $[roleId]`,
        { tenant: tenantId, roleId }
      );
      
      if (!role) {
        throw new Error(`Role ${roleId} not found`);
      }
      
      let assignedCount = 0;
      const assigned = [];
      
      for (const permissionId of permissionIds) {
        // Verify permission exists in public schema
        const permission = await t.oneOrNone(
          `SELECT id, resource, action FROM public.permissions WHERE id = $[permissionId]`,
          { permissionId }
        );
        
        if (!permission) {
          logger.warn(`Permission ${permissionId} not found, skipping`);
          continue;
        }
        
        // Insert role_permission
        await t.none(
          `SET search_path = $[tenant], public;
           
           INSERT INTO role_permissions (role_id, permission_id, created_at)
           VALUES ($[roleId], $[permissionId], NOW())
           ON CONFLICT (role_id, permission_id) DO NOTHING`,
          { tenant: tenantId, roleId, permissionId }
        );
        
        assignedCount++;
        assigned.push(permission);
      }
      
      return { roleId, assigned, assignedCount };
    });
    
    logger.info(`✓ Assigned ${result.assignedCount} permissions to role ${roleId}`);
    return result;
  } catch (error) {
    logger.error(`Error assigning permissions: ${error.message}`);
    throw error;
  }
}

/**
 * Remove permission from a role
 */
export async function removePermissionFromRole(db, tenantId, roleId, permissionId) {
  try {
    const result = await db.task(async t => {
      return t.none(
        `SET search_path = $[tenant], public;
         
         DELETE FROM role_permissions
         WHERE role_id = $[roleId] AND permission_id = $[permissionId]`,
        { tenant: tenantId, roleId, permissionId }
      );
    });
    
    logger.info(`✓ Removed permission ${permissionId} from role ${roleId}`);
    return { success: true, roleId, permissionId };
  } catch (error) {
    logger.error(`Error removing permission: ${error.message}`);
    throw error;
  }
}

/**
 * Get all permissions assigned to a role
 */
export async function getRolePermissions(db, tenantId, roleId) {
  try {
    const permissions = await db.task(async t => {
      return t.many(
        `SET search_path = $[tenant], public;
         
         SELECT p.id, p.resource, p.action, p.description
         FROM public.permissions p
         WHERE p.id IN (
           SELECT permission_id FROM role_permissions WHERE role_id = $[roleId]
         )
         ORDER BY p.resource, p.action`,
        { tenant: tenantId, roleId }
      );
    });
    
    return permissions;
  } catch (error) {
    logger.error(`Error getting role permissions: ${error.message}`);
    throw error;
  }
}

export default {
  createRole,
  getRoles,
  getRoleById,
  updateRole,
  deleteRole,
  assignPermissionsToRole,
  removePermissionFromRole,
  getRolePermissions
};
