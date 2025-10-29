import logger from '../utils/logger.js';

/**
 * Sync permissions for a microservice
 * 
 * Rules:
 * 1. Microservice sends ALL their permissions in one call
 * 2. Each permission has: resource, action, description, active, reason
 * 3. We handle create, update (including active/inactive), no deletes
 * 4. All changes logged to audit table
 * 
 * @param {Object} db - Database instance
 * @param {string} service - Service name (e.g., 'task-service')
 * @param {Array} permissions - Array of {resource, action, description, active, reason}
 * @returns {Object} { service, synced: [...], stats }
 */
export async function syncPermissions(db, service, permissions) {
  if (!service) {
    throw new Error('Service name is required');
  }

  if (!Array.isArray(permissions) || permissions.length === 0) {
    throw new Error('Permissions array is required and must not be empty');
  }

  // Validate all permissions before processing
  for (const perm of permissions) {
    if (!perm.resource || !perm.action) {
      throw new Error('Each permission must have resource and action');
    }
  }

  const synced = [];
  let created = 0;
  let updated = 0;
  let activated = 0;
  let deactivated = 0;

  try {
    for (const perm of permissions) {
      const result = await syncSinglePermission(db, service, perm);
      synced.push(result);

      if (result.created) created++;
      else if (result.activated) activated++;
      else if (result.deactivated) deactivated++;
      else if (result.updated) updated++;
    }

    logger.info(
      `Service '${service}' synced: ${created} created, ${updated} updated, ${activated} activated, ${deactivated} deactivated`
    );

    return {
      service,
      synced,
      stats: {
        created,
        updated,
        activated,
        deactivated,
        total: permissions.length
      }
    };
  } catch (error) {
    logger.error(`Error syncing permissions for service '${service}':`, error);
    throw error;
  }
}

/**
 * Sync a single permission
 */
async function syncSinglePermission(db, service, permission) {
  const { resource, action, description, active = true, reason = '' } = permission;

  try {
    // Check if permission exists
    const existing = await db.oneOrNone(
      `SELECT id, resource, action, active, archived_at, archived_reason
       FROM public.permissions
       WHERE resource = $1 AND action = $2`,
      [resource, action]
    );

    if (!existing) {
      // CREATE new permission
      const created = await db.one(
        `INSERT INTO public.permissions (resource, action, description, active, archived_reason)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, resource, action, active`,
        [resource, action, description || null, active, reason || null]
      );

      await logAudit(db, created.id, 'created', `Registered by ${service}`, service);

      logger.debug(`Created permission: ${resource}.${action} (id=${created.id})`);
      return {
        id: created.id,
        resource,
        action,
        active,
        created: true,
        updated: false,
        activated: false,
        deactivated: false
      };
    }

    // UPDATE existing permission
    let statusChange = null;
    let needsUpdate = false;

    // Check if active status changed
    if (existing.active && !active) {
      // DEACTIVATING
      statusChange = 'deactivated';
      needsUpdate = true;
    } else if (!existing.active && active) {
      // ACTIVATING
      statusChange = 'activated';
      needsUpdate = true;
    }

    if (needsUpdate) {
      await db.none(
        `UPDATE public.permissions
         SET active = $1, archived_at = $2, archived_reason = $3, updated_at = NOW()
         WHERE id = $4`,
        [active, active ? null : new Date(), reason || null, existing.id]
      );

      const actionName = statusChange === 'activated' ? 'activated' : 'deactivated';
      await logAudit(db, existing.id, actionName, reason, service);

      logger.info(
        `${statusChange.charAt(0).toUpperCase() + statusChange.slice(1)} permission: ${resource}.${action}`
      );

      return {
        id: existing.id,
        resource,
        action,
        active,
        created: false,
        updated: false,
        activated: statusChange === 'activated',
        deactivated: statusChange === 'deactivated'
      };
    }

    // No change needed
    logger.debug(`Permission unchanged: ${resource}.${action}`);
    return {
      id: existing.id,
      resource,
      action,
      active: existing.active,
      created: false,
      updated: false,
      activated: false,
      deactivated: false
    };
  } catch (error) {
    logger.error(`Error syncing permission ${resource}.${action}:`, error);
    throw error;
  }
}

/**
 * Log audit entry
 */
async function logAudit(db, permissionId, action, reason, changedBy) {
  try {
    await db.none(
      `INSERT INTO public.permissions_audit (permission_id, action, reason, changed_by)
       VALUES ($1, $2, $3, $4)`,
      [permissionId, action, reason, changedBy]
    );
  } catch (error) {
    logger.warn(`Failed to log audit for permission ${permissionId}:`, error);
  }
}

/**
 * Get all active permissions
 */
export async function getAllActivePermissions(db) {
  try {
    return await db.many(
      `SELECT id, resource, action, description
       FROM public.permissions
       WHERE active = true
       ORDER BY resource, action`
    );
  } catch (error) {
    logger.error('Error fetching permissions:', error);
    throw error;
  }
}

/**
 * Verify data integrity - check for orphaned permissions
 */
export async function verifyDataIntegrity(db, tenantSchema) {
  try {
    const orphaned = await db.many(
      `SET search_path = $1, public;
       SELECT rp.role_id, rp.permission_id
       FROM role_permissions rp
       LEFT JOIN public.permissions p ON rp.permission_id = p.id
       WHERE p.id IS NULL`,
      [tenantSchema]
    );

    if (orphaned.length > 0) {
      logger.warn(`Data integrity issue: ${orphaned.length} orphaned permission references in ${tenantSchema}`);
      return {
        healthy: false,
        orphanedCount: orphaned.length
      };
    }

    logger.debug(`Data integrity check passed for ${tenantSchema}`);
    return {
      healthy: true,
      orphanedCount: 0
    };
  } catch (error) {
    logger.error(`Error verifying data integrity for ${tenantSchema}:`, error);
    throw error;
  }
}
