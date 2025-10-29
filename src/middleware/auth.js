import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import logger from '../utils/logger.js';

// ========================================
// 1. JWT Verification (Devise JWT or Keycloak JWT)
// ========================================
export const verifyJWT = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  
  if (!authHeader) {
    logger.warn('Authorization header missing');
    return res.status(401).json({ error: 'Authorization header missing' });
  }
  
  const token = authHeader.split(' ')[1];
  
  if (!token) {
    logger.warn('Token missing from Authorization header');
    return res.status(401).json({ error: 'Token missing' });
  }
  
  try {
    // Try current backend JWT first (uses current secret)
    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET_KEY, {
        algorithms: ['HS256']
      });
    } catch (error) {
      // Later: Try Keycloak JWT with different algorithm/secret
      if (process.env.KEYCLOAK_PUBLIC_KEY) {
        decoded = jwt.verify(token, process.env.KEYCLOAK_PUBLIC_KEY, {
          algorithms: ['RS256']
        });
      } else {
        throw error;
      }
    }
    
    // Extract user info from either token type
    req.user = {
      id: decoded.user_id || decoded.sub,  // Backend: user_id, Keycloak: sub
      email: decoded.email,
      tenant: decoded.tenant || decoded.custom_tenant,
      roles: decoded.roles || [],
      permissions: decoded.permissions || [],
      type: 'jwt'
    };
    
    logger.debug(`JWT verified for user: ${req.user.id}, tenant: ${req.user.tenant}`);
    
    next();
  } catch (error) {
    logger.warn(`JWT verification failed: ${error.message}`);
    
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ 
        error: 'Token expired',
        message: 'Please re-authenticate'
      });
    }
    
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({ 
        error: 'Invalid token',
        message: 'Token verification failed'
      });
    }
    
    res.status(500).json({ error: 'Token verification failed' });
  }
};

// ========================================
// 2. API Token Authentication (for admin sync)
// ========================================
export const verifyAPIToken = (req, res, next) => {
  const apiToken = req.headers['x-api-token'];
  const tenantId = req.headers['x-tenant-id'];
  
  if (!apiToken || !tenantId) {
    logger.warn('API token or tenant ID missing');
    return res.status(401).json({ 
      error: 'API token and tenant ID required in headers' 
    });
  }
  
  // Validate API token from environment or database
  const validTokens = {
    [process.env.API_TOKEN_ADMIN_A]: { tenant: 'tenant_a', role: 'admin' },
    [process.env.API_TOKEN_ADMIN_B]: { tenant: 'tenant_b', role: 'admin' },
    [process.env.API_TOKEN_ADMIN_C]: { tenant: 'tenant_c', role: 'admin' }
  };
  
  const tokenInfo = validTokens[apiToken];
  
  if (!tokenInfo) {
    logger.warn(`Invalid API token attempted`);
    return res.status(401).json({ error: 'Invalid API token' });
  }
  
  if (tokenInfo.tenant !== tenantId) {
    logger.warn(`API token for ${tokenInfo.tenant} used with ${tenantId}`);
    return res.status(403).json({ error: 'Token not valid for this tenant' });
  }
  
  req.user = {
    id: 'admin-sync',
    tenant: tenantId,
    roles: [tokenInfo.role],
    type: 'api_token'
  };
  
  logger.debug(`API token authenticated for tenant: ${tenantId}`);
  
  next();
};

// ========================================
// 3. Webhook Signature Verification
// ========================================
export const verifyWebhookSignature = (req, res, next) => {
  const signature = req.headers['x-webhook-signature'];
  const timestamp = req.headers['x-webhook-timestamp'];
  
  if (!signature || !timestamp) {
    logger.warn('Webhook signature or timestamp missing');
    return res.status(401).json({ 
      error: 'Webhook signature or timestamp missing' 
    });
  }
  
  // Check timestamp is recent (prevent replay attacks)
  const now = Date.now();
  const requestTime = parseInt(timestamp);
  const maxAge = 5 * 60 * 1000;  // 5 minutes
  
  if (Math.abs(now - requestTime) > maxAge) {
    logger.warn(`Webhook timestamp too old: ${timestamp}`);
    return res.status(401).json({ error: 'Webhook timestamp expired' });
  }
  
  // Verify HMAC signature
  const payload = JSON.stringify(req.body) + timestamp;
  const expectedSignature = 'sha256=' + crypto
    .createHmac('sha256', process.env.WEBHOOK_SECRET)
    .update(payload)
    .digest('hex');
  
  if (!crypto.timingSafeEqual(signature, expectedSignature)) {
    logger.warn(`Invalid webhook signature`);
    return res.status(401).json({ error: 'Invalid signature' });
  }
  
  req.user = {
    id: 'backend-webhook',
    type: 'webhook'
  };
  
  logger.debug('Webhook signature verified');
  
  next();
};

// ========================================
// 4. Request Validation (check user owns data)
// ========================================
export const validateRequest = (req, res, next) => {
  const { userId, tenantId } = req.body;
  
  // Ensure user is requesting their own data (unless admin)
  if (userId && userId !== req.user.id && !req.user.roles?.includes('admin')) {
    logger.warn(`User ${req.user.id} tried to access data for user ${userId}`);
    return res.status(403).json({ 
      error: 'Forbidden',
      message: 'Cannot access other user data'
    });
  }
  
  // Ensure tenant matches
  if (tenantId && tenantId !== req.user.tenant) {
    logger.warn(`User ${req.user.id} tried to access tenant ${tenantId} from ${req.user.tenant}`);
    return res.status(403).json({ 
      error: 'Forbidden',
      message: 'Cannot access other tenant data'
    });
  }
  
  // Set defaults if not provided
  if (!userId) req.body.userId = req.user.id;
  if (!tenantId) req.body.tenantId = req.user.tenant;
  
  next();
};

// ========================================
// 5. Admin-Only Middleware
// ========================================
export const requireAdmin = (req, res, next) => {
  if (!req.user.roles?.includes('admin')) {
    logger.warn(`Non-admin user ${req.user.id} tried to perform admin action`);
    return res.status(403).json({ 
      error: 'Forbidden',
      message: 'Only admins can perform this action'
    });
  }
  
  next();
};

export default {
  verifyJWT,
  verifyAPIToken,
  verifyWebhookSignature,
  validateRequest,
  requireAdmin
};
