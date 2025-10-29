import express from 'express';
import logger from '../utils/logger.js';
import { verifyJWT, requireAdmin, validateRequest } from '../middleware/auth.js';
import { getDb } from '../utils/database.js';
import {
  createRole,
  getRoles,
  getRoleById,
  updateRole,
  deleteRole,
  assignPermissionsToRole,
  removePermissionFromRole,
  getRolePermissions
} from '../services/role-service.js';

const router = express.Router();
const db = getDb();

/**
 * POST /api/roles
 * Create a new role (admin only)
 */
router.post('/', verifyJWT, requireAdmin, validateRequest, async (req, res) => {
  try {
    const { name, description } = req.body;
    const { tenantId } = req.auth;

    if (!name || name.trim().length === 0) {
      return res.status(400).json({
        error: 'Role name is required',
        code: 'INVALID_INPUT'
      });
    }

    const role = await createRole(db, tenantId, name, description || '');

    logger.info(`✓ Admin ${req.auth.userId} created role: ${name}`);
    res.status(201).json({
      success: true,
      role
    });
  } catch (error) {
    logger.error(`Error creating role: ${error.message}`);
    res.status(500).json({
      error: 'Failed to create role',
      code: 'CREATION_FAILED'
    });
  }
});

/**
 * GET /api/roles
 * Get all roles in tenant
 */
router.get('/', verifyJWT, validateRequest, async (req, res) => {
  try {
    const { tenantId } = req.auth;

    const roles = await getRoles(db, tenantId);

    res.status(200).json({
      success: true,
      roles,
      count: roles.length
    });
  } catch (error) {
    logger.error(`Error getting roles: ${error.message}`);
    res.status(500).json({
      error: 'Failed to get roles',
      code: 'FETCH_FAILED'
    });
  }
});

/**
 * GET /api/roles/:roleId
 * Get single role
 */
router.get('/:roleId', verifyJWT, validateRequest, async (req, res) => {
  try {
    const { roleId } = req.params;
    const { tenantId } = req.auth;

    const role = await getRoleById(db, tenantId, roleId);

    if (!role) {
      return res.status(404).json({
        error: 'Role not found',
        code: 'NOT_FOUND'
      });
    }

    res.status(200).json({
      success: true,
      role
    });
  } catch (error) {
    logger.error(`Error getting role: ${error.message}`);
    res.status(500).json({
      error: 'Failed to get role',
      code: 'FETCH_FAILED'
    });
  }
});

/**
 * PUT /api/roles/:roleId
 * Update role (admin only)
 */
router.put('/:roleId', verifyJWT, requireAdmin, validateRequest, async (req, res) => {
  try {
    const { roleId } = req.params;
    const { name, description } = req.body;
    const { tenantId } = req.auth;

    if (!name || name.trim().length === 0) {
      return res.status(400).json({
        error: 'Role name is required',
        code: 'INVALID_INPUT'
      });
    }

    const role = await updateRole(db, tenantId, roleId, name, description || '');

    logger.info(`✓ Admin ${req.auth.userId} updated role: ${roleId}`);
    res.status(200).json({
      success: true,
      role
    });
  } catch (error) {
    if (error.message.includes('not found')) {
      return res.status(404).json({
        error: 'Role not found',
        code: 'NOT_FOUND'
      });
    }
    logger.error(`Error updating role: ${error.message}`);
    res.status(500).json({
      error: 'Failed to update role',
      code: 'UPDATE_FAILED'
    });
  }
});

/**
 * DELETE /api/roles/:roleId
 * Delete role (admin only)
 */
router.delete('/:roleId', verifyJWT, requireAdmin, validateRequest, async (req, res) => {
  try {
    const { roleId } = req.params;
    const { tenantId } = req.auth;

    const result = await deleteRole(db, tenantId, roleId);

    logger.info(`✓ Admin ${req.auth.userId} deleted role: ${roleId}`);
    res.status(200).json({
      success: true,
      message: 'Role deleted successfully',
      roleId
    });
  } catch (error) {
    if (error.message.includes('not found')) {
      return res.status(404).json({
        error: 'Role not found',
        code: 'NOT_FOUND'
      });
    }
    logger.error(`Error deleting role: ${error.message}`);
    res.status(500).json({
      error: 'Failed to delete role',
      code: 'DELETE_FAILED'
    });
  }
});

/**
 * POST /api/roles/:roleId/permissions
 * Assign permissions to role (admin only)
 */
router.post('/:roleId/permissions', verifyJWT, requireAdmin, validateRequest, async (req, res) => {
  try {
    const { roleId } = req.params;
    const { permissions } = req.body;
    const { tenantId } = req.auth;

    if (!Array.isArray(permissions) || permissions.length === 0) {
      return res.status(400).json({
        error: 'Permissions array is required',
        code: 'INVALID_INPUT'
      });
    }

    const permissionIds = permissions.map(p => p.permission_id);
    const result = await assignPermissionsToRole(db, tenantId, roleId, permissionIds);

    logger.info(`✓ Admin ${req.auth.userId} assigned ${result.assignedCount} permissions to role ${roleId}`);
    res.status(200).json({
      success: true,
      roleId: result.roleId,
      assignedCount: result.assignedCount,
      permissions: result.assigned
    });
  } catch (error) {
    if (error.message.includes('not found')) {
      return res.status(404).json({
        error: 'Role not found',
        code: 'NOT_FOUND'
      });
    }
    logger.error(`Error assigning permissions: ${error.message}`);
    res.status(500).json({
      error: 'Failed to assign permissions',
      code: 'ASSIGNMENT_FAILED'
    });
  }
});

/**
 * GET /api/roles/:roleId/permissions
 * Get permissions assigned to role
 */
router.get('/:roleId/permissions', verifyJWT, validateRequest, async (req, res) => {
  try {
    const { roleId } = req.params;
    const { tenantId } = req.auth;

    const permissions = await getRolePermissions(db, tenantId, roleId);

    res.status(200).json({
      success: true,
      roleId,
      permissions,
      count: permissions.length
    });
  } catch (error) {
    logger.error(`Error getting role permissions: ${error.message}`);
    res.status(500).json({
      error: 'Failed to get role permissions',
      code: 'FETCH_FAILED'
    });
  }
});

/**
 * DELETE /api/roles/:roleId/permissions/:permissionId
 * Remove permission from role (admin only)
 */
router.delete('/:roleId/permissions/:permissionId', verifyJWT, requireAdmin, validateRequest, async (req, res) => {
  try {
    const { roleId, permissionId } = req.params;
    const { tenantId } = req.auth;

    const result = await removePermissionFromRole(db, tenantId, roleId, parseInt(permissionId));

    logger.info(`✓ Admin ${req.auth.userId} removed permission ${permissionId} from role ${roleId}`);
    res.status(200).json({
      success: true,
      message: 'Permission removed from role',
      roleId,
      permissionId: parseInt(permissionId)
    });
  } catch (error) {
    logger.error(`Error removing permission: ${error.message}`);
    res.status(500).json({
      error: 'Failed to remove permission',
      code: 'REMOVAL_FAILED'
    });
  }
});

export default router;
