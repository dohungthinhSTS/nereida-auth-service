import express from 'express';
import * as userSync from '../services/user-sync.js';
import { verifyJWT, verifyAPIToken, verifyWebhookSignature } from '../middleware/auth.js';
import logger from '../utils/logger.js';

const router = express.Router();

// ========================================
// POST /api/sync/user
// Sync single user projection from backend
// User is a projection table, NOT an auth source
// Does NOT include passwords (those stay in backend)
// Security: API_TOKEN
// ========================================
router.post('/sync/user', verifyAPIToken, async (req, res) => {
  try {
    logger.info(`POST /api/sync/user - Syncing user projection from backend`);
    await userSync.syncUserAPI(req, res);
  } catch (error) {
    logger.error('Error in sync/user route:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ========================================
// POST /api/sync/users/bulk
// Bulk sync multiple user projections from backend
// Security: API_TOKEN (for service-to-service calls)
// ========================================
router.post('/sync/users/bulk', verifyAPIToken, async (req, res) => {
  try {
    logger.info(`POST /api/sync/users/bulk - Bulk syncing user projections from backend`);
    await userSync.bulkSyncUsersAPI(req, res);
  } catch (error) {
    logger.error('Error in sync/users/bulk route:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ========================================
// DELETE /api/users/:userId
// Delete user projection from Authorization Service
// Security: API_TOKEN (for admin/service operations)
// ========================================
router.delete('/users/:userId', verifyAPIToken, async (req, res) => {
  try {
    logger.info(`DELETE /api/users/:userId - Deleting user projection`);
    await userSync.deleteUserAPI(req, res);
  } catch (error) {
    logger.error('Error in delete user route:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ========================================
// GET /api/users/:userId
// Get user projection info and roles
// Security: JWT token
// ========================================
router.get('/users/:userId', verifyJWT, async (req, res) => {
  try {
    logger.debug(`GET /api/users/:userId - Getting user projection info`);
    await userSync.getUserAPI(req, res);
  } catch (error) {
    logger.error('Error in get user route:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ========================================
// POST /api/webhooks/backend/user-sync
// Webhook from backend for user projection sync events
// User projections are synced when users are created/updated/deleted
// No passwords are synced - authentication happens in backend
// Security: HMAC-SHA256 signature verification
// ========================================
router.post('/webhooks/backend/user-sync', verifyWebhookSignature, async (req, res) => {
  try {
    const { event, data } = req.body;
    
    logger.info(`POST /api/webhooks/backend/user-sync - Event: ${event}`);

    if (event === 'user.created' || event === 'user.updated') {
      // Sync single user projection
      req.body = {
        userId: data.userId,
        email: data.email,
        firstName: data.firstName,
        lastName: data.lastName,
        // NOTE: NO password field - passwords stay in backend!
        roles: data.roles
      };
      // Extract tenant from webhook data
      req.user = { tenant: data.tenantId };
      await userSync.syncUserAPI(req, res);
    } else if (event === 'user.deleted') {
      // Delete user projection
      req.params = { userId: data.userId };
      req.user = { tenant: data.tenantId };
      await userSync.deleteUserAPI(req, res);
    } else if (event === 'users.bulk_sync') {
      // Bulk sync user projections
      req.body = { users: data.users };
      req.user = { tenant: data.tenantId };
      await userSync.bulkSyncUsersAPI(req, res);
    } else {
      logger.warn(`Unknown webhook event: ${event}`);
      res.status(400).json({ error: 'Unknown event type' });
    }
  } catch (error) {
    logger.error('Error in webhook route:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
