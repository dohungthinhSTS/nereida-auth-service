import express from 'express';
import { verifyJWT } from '../middleware/auth.js';
import logger from '../utils/logger.js';
import {
  syncPermissions,
  getAllActivePermissions,
  verifyDataIntegrity
} from '../services/permission-registry.js';

const router = express.Router();

/**
 * POST /api/permissions/sync
 * Microservice syncs all their permissions
 * 
 * Body:
 * {
 *   "service": "task-service",
 *   "permissions": [
 *     {
 *       "resource": "Task",
 *       "action": "create",
 *       "description": "Create new task",
 *       "active": true
 *     },
 *     {
 *       "resource": "Task",
 *       "action": "delete",
 *       "description": "Delete task",
 *       "active": false,
 *       "reason": "Deprecated in v2.0"
 *     }
 *   ]
 * }
 * 
 * Response:
 * {
 *   "service": "task-service",
 *   "synced": [...],
 *   "stats": {
 *     "created": 2,
 *     "updated": 1,
 *     "activated": 0,
 *     "deactivated": 1,
 *     "total": 4
 *   }
 * }
 */
router.post('/sync', async (req, res) => {
  try {
    const { service, permissions } = req.body;

    // Validate input
    if (!service) {
      return res.status(400).json({
        error: 'Service name is required',
        code: 'INVALID_REQUEST'
      });
    }

    if (!Array.isArray(permissions) || permissions.length === 0) {
      return res.status(400).json({
        error: 'Permissions array is required and must not be empty',
        code: 'INVALID_REQUEST'
      });
    }

    // Check for invalid permissions
    const invalidPerms = permissions.filter(p => !p.resource || !p.action);
    if (invalidPerms.length > 0) {
      return res.status(400).json({
        error: 'Each permission must have resource and action',
        code: 'INVALID_PERMISSION',
        count: invalidPerms.length
      });
    }

    // Sync permissions
    const result = await syncPermissions(req.db, service, permissions);

    logger.info(`Service '${service}' synced ${result.stats.total} permissions`);

    return res.status(201).json(result);
  } catch (error) {
    logger.error('Error in POST /permissions/sync:', error);
    return res.status(500).json({
      error: 'Failed to sync permissions',
      code: 'INTERNAL_ERROR',
      message: error.message
    });
  }
});

/**
 * GET /api/permissions
 * Get all active permissions (admin only)
 */
router.get('/', verifyJWT, async (req, res) => {
  try {
    // Check if user is admin
    const isAdmin = req.user.permissions?.some(p => p.subject_class === 'all' && p.action === 'manage');
    
    if (!isAdmin) {
      return res.status(403).json({
        error: 'Only admins can view all permissions',
        code: 'FORBIDDEN'
      });
    }

    const permissions = await getAllActivePermissions(req.db);

    return res.json({
      count: permissions.length,
      permissions
    });
  } catch (error) {
    logger.error('Error in GET /permissions:', error);
    return res.status(500).json({
      error: 'Failed to fetch permissions',
      code: 'INTERNAL_ERROR'
    });
  }
});

/**
 * POST /api/permissions/verify-integrity/:tenantId
 * Verify data integrity for a tenant (admin only)
 * Check for orphaned permission references
 */
router.post('/verify-integrity/:tenantId', verifyJWT, async (req, res) => {
  try {
    const { tenantId } = req.params;

    // Check if user is admin
    const isAdmin = req.user.permissions?.some(p => p.subject_class === 'all' && p.action === 'manage');
    
    if (!isAdmin) {
      return res.status(403).json({
        error: 'Only admins can verify data integrity',
        code: 'FORBIDDEN'
      });
    }

    if (!tenantId) {
      return res.status(400).json({
        error: 'Tenant ID is required',
        code: 'INVALID_REQUEST'
      });
    }

    const result = await verifyDataIntegrity(req.db, tenantId);

    if (!result.healthy) {
      return res.status(409).json({
        status: 'INTEGRITY_ERROR',
        message: `Found ${result.orphanedCount} orphaned permission references`,
        ...result
      });
    }

    return res.json({
      status: 'HEALTHY',
      message: 'No data integrity issues found',
      ...result
    });
  } catch (error) {
    logger.error('Error in POST /permissions/verify-integrity/:tenantId:', error);
    return res.status(500).json({
      error: 'Failed to verify data integrity',
      code: 'INTERNAL_ERROR'
    });
  }
});

export default router;
