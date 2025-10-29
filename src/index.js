import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import logger from './utils/logger.js';
import { closeDb } from './utils/database.js';
import permissionsRouter from './routes/permissions.js';
import userSyncRouter from './routes/user-sync.js';
import rolesRouter from './routes/roles.js';
import userRolesRouter from './routes/user-roles.js';
import { verifyWebhookSignature } from './middleware/auth.js';
import * as permSync from './services/permission-sync.js';
import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import path from 'path';
import { fileURLToPath } from 'url';
import createAuthServiceGrpc from './grpc/auth-service.js';

const app = express();
const PORT = process.env.PORT || 3000;
let isShuttingDown = false;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ========================================
// Middleware
// ========================================
app.use(express.json());
app.use(cors());

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,  // 15 minutes
  max: 100,  // limit each IP to 100 requests per windowMs
  message: 'Too many requests from this IP, please try again later.'
});

app.use(limiter);

// ========================================
// Logging middleware
// ========================================
app.use((req, res, next) => {
  logger.info(`${req.method} ${req.path}`);
  next();
});

// ========================================
// Health Check Endpoints
// ========================================

// Kubernetes readiness check
app.get('/readiness', (req, res) => {
  if (isShuttingDown) {
    res.status(503).json({ status: 'shutting_down' });
  } else {
    res.json({ 
      status: 'ready',
      service: 'authorization-service'
    });
  }
});

// Kubernetes liveness check
app.get('/healthz', (req, res) => {
  res.json({
    status: 'alive',
    service: 'authorization-service',
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
  });
});

// Legacy health check
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    service: 'authorization-service',
    version: '1.0.0',
    environment: process.env.NODE_ENV,
    timestamp: new Date().toISOString()
  });
});

// ========================================
// Routes
// ========================================

// Permission management routes (require JWT or API_TOKEN)
app.use('/api/permissions', permissionsRouter);

// User sync routes (require JWT or API_TOKEN)
app.use('/api/users', userSyncRouter);

// Role management routes (require JWT, admin only for modifications)
app.use('/api/roles', rolesRouter);

// User-role assignment routes (require JWT, admin only for modifications)
app.use('/api/user-roles', userRolesRouter);

// Webhook endpoint (from backend service)
app.post('/webhooks/backend/user-sync',
  verifyWebhookSignature,
  async (req, res) => {
    try {
      const { event, user, tenantId } = req.body;
      
      logger.info(`Webhook received: ${event} for user ${user.id} in tenant ${tenantId}`);
      
      // Process event (implement user sync logic)
      // For now, just acknowledge receipt
      
      res.json({ success: true, message: 'Event processed' });
    } catch (error) {
      logger.error('Webhook processing error:', error);
      res.status(500).json({ error: error.message });
    }
  }
);

// ========================================
// Error Handler
// ========================================
app.use((err, req, res, next) => {
  logger.error(`Unhandled error: ${err.message}`, err);
  res.status(500).json({ 
    error: 'Internal Server Error',
    message: err.message 
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Not Found' });
});

// ========================================
// Initialize gRPC Server
// ========================================
const initGrpcServer = async () => {
  try {
    const PROTO_PATH = path.join(__dirname, 'proto', 'auth.proto');
    
    const packageDef = protoLoader.loadSync(PROTO_PATH, {
      keepCase: true,
      defaults: true
    });
    
    const authProto = grpc.loadPackageDefinition(packageDef);
    const AuthService = authProto.nereida.auth.v1.AuthService;
    
    grpcServer = new grpc.Server();
    
    // Register gRPC service implementation
    const serviceImpl = createAuthServiceGrpc();
    grpcServer.addService(AuthService.service, serviceImpl);
    
    // Bind to gRPC port
    const GRPC_PORT = process.env.GRPC_PORT || 5000;
    grpcServer.bindAsync(
      `0.0.0.0:${GRPC_PORT}`,
      grpc.ServerCredentials.createInsecure(),
      (err, port) => {
        if (err) {
          logger.error('❌ Failed to bind gRPC server:', err);
          process.exit(1);
        }
        logger.info(`✓ gRPC Server running on port ${port}`);
      }
    );
  } catch (error) {
    logger.error('Failed to initialize gRPC server:', error);
    throw error;
  }
};

// ========================================
// START SERVER
// ========================================
const startServer = async () => {
  try {
    // Initialize gRPC Server
    await initGrpcServer();
    
    // Start HTTP server
    httpServer = app.listen(PORT, () => {
      logger.info(`🚀 Authorization Service running on http://0.0.0.0:${PORT}`);
      logger.info(`   Environment: ${process.env.NODE_ENV}`);
      logger.info(`   Health check: http://localhost:${PORT}/health`);
      logger.info(`   Readiness: http://localhost:${PORT}/readiness`);
      logger.info(`   Liveness: http://localhost:${PORT}/healthz`);
    });
  } catch (error) {
    logger.error('❌ Failed to start server:', error);
    process.exit(1);
  }
};

// ========================================
// GRACEFUL SHUTDOWN
// ========================================
const gracefulShutdown = async () => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  
  logger.info('🛑 Graceful shutdown initiated...');
  
  // Close HTTP server
  if (httpServer) {
    httpServer.close(async () => {
      logger.info('✓ HTTP server closed');
      
      // Close gRPC server
      if (grpcServer) {
        grpcServer.forceShutdown();
        logger.info('✓ gRPC server closed');
      }
      
      // Close database connections
      await closeDb();
      logger.info('✓ Database connections closed');
      
      process.exit(0);
    });
    
    // Force shutdown after 10 seconds
    setTimeout(() => {
      logger.error('⚠ Force shutdown timeout - terminating');
      process.exit(1);
    }, 10000);
  }
};

process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception:', error);
  process.exit(1);
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

startServer();

export default app;
