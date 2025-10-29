import express from 'express';
import logger from '../utils/logger.js';
import { verifyJWT, requireAdmin, validateRequest } from '../middleware/auth.js';
import { getDb } from '../utils/database.js';
import {
  assignUserToRole,
  removeUserFromRole,
  getUserRoles,
  getUserPermissionsWrapper,
  userHasPermission
} from '../services/user-role-service.js';

const router = express.Router();
const db = getDb();

/**
 * POST /api/user-roles/assign
 * Assign user to role (admin only)
 */
router.post('/assign', verifyJWT, requireAdmin, validateRequest, async (req, res) => {
  try {
    const { userId, roleId } = req.body;
    const { tenantId } = req.auth;

    if (!userId || !roleId) {
      return res.status(400).json({
        error: 'userId and roleId are required',
        code: 'INVALID_INPUT'
      });
    }

    const result = await assignUserToRole(userId, roleId, tenantId, db);

    logger.info(`✓ Admin ${req.auth.userId} assigned role ${roleId} to user ${userId}`);
    res.status(200).json({
      success: true,
      ...result
    });
  } catch (error) {
    logger.error(`Error assigning user to role: ${error.message}`);
    res.status(500).json({
      error: 'Failed to assign user to role',
      code: 'ASSIGNMENT_FAILED'
    });
  }
});

/**
 * DELETE /api/user-roles/:userId/roles/:roleId
 * Remove user from role (admin only)
 */
router.delete('/:userId/roles/:roleId', verifyJWT, requireAdmin, validateRequest, async (req, res) => {
  try {
    const { userId, roleId } = req.params;
    const { tenantId } = req.auth;

    const result = await removeUserFromRole(userId, roleId, tenantId, db);

    logger.info(`✓ Admin ${req.auth.userId} removed role ${roleId} from user ${userId}`);
    res.status(200).json({
      success: true,
      ...result
    });
  } catch (error) {
    logger.error(`Error removing user from role: ${error.message}`);
    res.status(500).json({
      error: 'Failed to remove user from role',
      code: 'REMOVAL_FAILED'
    });
  }
});

/**
 * GET /api/user-roles/:userId/roles
 * Get all roles assigned to user
 */
router.get('/:userId/roles', verifyJWT, validateRequest, async (req, res) => {
  try {
    const { userId } = req.params;
    const { tenantId, userId: requestingUserId } = req.auth;

    // Users can only see their own roles (unless admin)
    if (userId !== requestingUserId && req.auth.role !== 'admin') {
      return res.status(403).json({
        error: 'Forbidden',
        code: 'FORBIDDEN'
      });
    }

    const roles = await getUserRoles(userId, tenantId, db);

    res.status(200).json({
      success: true,
      userId,
      roles,
      count: roles.length
    });
  } catch (error) {
    logger.error(`Error getting user roles: ${error.message}`);
    res.status(500).json({
      error: 'Failed to get user roles',
      code: 'FETCH_FAILED'
    });
  }
});

/**
 * GET /api/user-roles/:userId/permissions
 * Get all permissions for user
 */
router.get('/:userId/permissions', verifyJWT, validateRequest, async (req, res) => {
  try {
    const { userId } = req.params;
    const { tenantId, userId: requestingUserId } = req.auth;

    // Users can only see their own permissions (unless admin)
    if (userId !== requestingUserId && req.auth.role !== 'admin') {
      return res.status(403).json({
        error: 'Forbidden',
        code: 'FORBIDDEN'
      });
    }

    const permissions = await getUserPermissionsWrapper(userId, tenantId, db);

    res.status(200).json({
      success: true,
      userId,
      permissions,
      count: permissions.length
    });
  } catch (error) {
    logger.error(`Error getting user permissions: ${error.message}`);
    res.status(500).json({
      error: 'Failed to get user permissions',
      code: 'FETCH_FAILED'
    });
  }
});

/**
 * POST /api/user-roles/:userId/check-permission
 * Check if user has a specific permission
 */
router.post('/:userId/check-permission', verifyJWT, validateRequest, async (req, res) => {
  try {
    const { userId } = req.params;
    const { resource, action } = req.body;
    const { tenantId, userId: requestingUserId } = req.auth;

    if (!resource || !action) {
      return res.status(400).json({
        error: 'resource and action are required',
        code: 'INVALID_INPUT'
      });
    }

    // Users can only check their own permissions (unless admin)
    if (userId !== requestingUserId && req.auth.role !== 'admin') {
      return res.status(403).json({
        error: 'Forbidden',
        code: 'FORBIDDEN'
      });
    }

    const hasPermission = await userHasPermission(userId, tenantId, resource, action, db);

    res.status(200).json({
      success: true,
      userId,
      resource,
      action,
      hasPermission
    });
  } catch (error) {
    logger.error(`Error checking user permission: ${error.message}`);
    res.status(500).json({
      error: 'Failed to check user permission',
      code: 'CHECK_FAILED'
    });
  }
});

export default router;
