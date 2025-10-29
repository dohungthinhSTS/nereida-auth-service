import pgPromise from 'pg-promise';
import dotenv from 'dotenv';
import logger from '../src/utils/logger.js';

dotenv.config();

const pgp = pgPromise();

const db = pgp({
  host: process.env.DATABASE_HOST || 'localhost',
  port: parseInt(process.env.DATABASE_PORT) || 5432,
  database: process.env.DATABASE_NAME || 'nereida_auth_service',
  user: process.env.DATABASE_USER || 'postgres',
  password: process.env.DATABASE_PASSWORD || 'postgres'
});

// List of tenant schemas to create
const TENANTS = (process.env.TENANTS || 'tenant_a,tenant_b,tenant_c').split(',').map(t => t.trim());

async function migrate() {
  try {
    logger.info('Starting database migration...');
    
    // ========================================
    // STEP 1: Create PUBLIC schema tables
    // ========================================
    
    logger.info('Creating PUBLIC schema tables...');
    
    // Global permissions table (used by all tenants)
    await db.none(`
      CREATE TABLE IF NOT EXISTS public.permissions (
        id SERIAL PRIMARY KEY,
        resource VARCHAR(255) NOT NULL,
        action VARCHAR(50) NOT NULL,
        description TEXT,
        active BOOLEAN NOT NULL DEFAULT true,
        archived_at TIMESTAMP,
        archived_reason TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(resource, action)
      );
    `);
    logger.info('✓ Created public.permissions table');
    
    // Permissions audit table (track all changes)
    await db.none(`
      CREATE TABLE IF NOT EXISTS public.permissions_audit (
        id SERIAL PRIMARY KEY,
        permission_id INTEGER NOT NULL,
        action VARCHAR(50) NOT NULL,
        reason TEXT,
        changed_by VARCHAR(255),
        changed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (permission_id) REFERENCES public.permissions(id) ON DELETE CASCADE
      );
    `);
    logger.info('✓ Created public.permissions_audit table');
    
    // Tenants table (for reference)
    await db.none(`
      CREATE TABLE IF NOT EXISTS public.tenants (
        id VARCHAR(36) PRIMARY KEY,
        schema_name VARCHAR(100) NOT NULL UNIQUE,
        name VARCHAR(255) NOT NULL,
        domain VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    logger.info('✓ Created public.tenants table');
    
    // ========================================
    // STEP 2: Create TENANT schemas and tables
    // ========================================
    
    for (const tenant of TENANTS) {
      logger.info(`Creating schema for tenant: ${tenant}`);
      
      // Create tenant schema
      await db.none(`CREATE SCHEMA IF NOT EXISTS ${pgp.as.name(tenant)}`);
      
      // Create tables in tenant schema
      await db.none(`
        SET search_path TO ${pgp.as.name(tenant)}, public;
        
        -- Users table (projection from Backend)
        -- Does NOT include passwords - auth stays in Backend
        CREATE TABLE IF NOT EXISTS users (
          id VARCHAR(36) PRIMARY KEY,
          email VARCHAR(255) NOT NULL,
          first_name VARCHAR(255),
          last_name VARCHAR(255),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        
        -- Roles table (tenant-specific)
        CREATE TABLE IF NOT EXISTS roles (
          id VARCHAR(36) PRIMARY KEY,
          name VARCHAR(100) NOT NULL,
          description TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(name)
        );
        
        -- Role-Permissions mapping
        -- Links to global public.permissions by ID
        -- NO foreign key (cross-schema refs), just store the ID
        CREATE TABLE IF NOT EXISTS role_permissions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          role_id VARCHAR(36) NOT NULL,
          permission_id INTEGER NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
          UNIQUE(role_id, permission_id)
        );
        
        -- User-Roles mapping (tenant-specific)
        CREATE TABLE IF NOT EXISTS user_roles (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id VARCHAR(36) NOT NULL,
          role_id VARCHAR(36) NOT NULL,
          assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
          FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
          UNIQUE(user_id, role_id)
        );
        
        -- Create indexes for performance
        CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
        CREATE INDEX IF NOT EXISTS idx_roles_name ON roles(name);
        CREATE INDEX IF NOT EXISTS idx_role_permissions_role_id ON role_permissions(role_id);
        CREATE INDEX IF NOT EXISTS idx_role_permissions_permission_id ON role_permissions(permission_id);
        CREATE INDEX IF NOT EXISTS idx_user_roles_user_id ON user_roles(user_id);
        CREATE INDEX IF NOT EXISTS idx_user_roles_role_id ON user_roles(role_id);
      `);
      
      logger.info(`✓ Schema ${tenant} created successfully`);
    }
    
    // ========================================
    // STEP 3: Create default roles in each tenant
    // ========================================
    
    for (const tenant of TENANTS) {
      logger.info(`Creating default roles for tenant: ${tenant}`);
      
      const defaultRoles = [
        { id: 'admin', name: 'admin', description: 'Administrator with full access' },
        { id: 'editor', name: 'editor', description: 'Editor with create and update access' },
        { id: 'viewer', name: 'viewer', description: 'Viewer with read-only access' }
      ];
      
      for (const role of defaultRoles) {
        await db.none(
          `SET search_path TO ${pgp.as.name(tenant)}, public;
           INSERT INTO roles (id, name, description) VALUES ($1, $2, $3)
           ON CONFLICT (name) DO NOTHING`,
          [role.id, role.name, role.description]
        );
      }
      
      logger.info(`✓ Default roles created for ${tenant}`);
    }
    
    // ========================================
    // STEP 4: Register default microservice permissions
    // ========================================
    
    logger.info('Registering default microservice permissions...');
    
    const defaultPermissions = [
      // Task Service
      { resource: 'Task', action: 'create', description: 'Create new task' },
      { resource: 'Task', action: 'read', description: 'View tasks' },
      { resource: 'Task', action: 'update', description: 'Edit task' },
      { resource: 'Task', action: 'delete', description: 'Delete task' },
      
      // SSE Handler
      { resource: 'Sse::Handler', action: 'index', description: 'Subscribe to SSE events' },
      { resource: 'Sse::Handler', action: 'create', description: 'Send SSE events' },
      
      // Appointment Service
      { resource: 'Appointment', action: 'read', description: 'View appointments' },
      { resource: 'Appointment', action: 'create', description: 'Create appointment' },
      { resource: 'Appointment', action: 'update', description: 'Update appointment' },
      { resource: 'Appointment', action: 'delete', description: 'Cancel appointment' }
    ];
    
    for (const perm of defaultPermissions) {
      await db.none(
        `INSERT INTO public.permissions (resource, action, description) 
         VALUES ($1, $2, $3)
         ON CONFLICT (resource, action) DO NOTHING`,
        [perm.resource, perm.action, perm.description]
      );
    }
    
    logger.info(`✓ Registered ${defaultPermissions.length} default permissions`);
    
    // ========================================
    // STEP 5: Assign default permissions to roles
    // ========================================
    
    for (const tenant of TENANTS) {
      logger.info(`Assigning default permissions to roles in ${tenant}...`);
      
      // Admin role gets ALL permissions
      await db.none(`
        SET search_path TO ${pgp.as.name(tenant)}, public;
        
        INSERT INTO role_permissions (role_id, permission_id)
        SELECT 'admin', id FROM public.permissions
        ON CONFLICT (role_id, permission_id) DO NOTHING
      `);
      
      // Editor role gets create, read, update (but not delete)
      await db.none(`
        SET search_path TO ${pgp.as.name(tenant)}, public;
        
        INSERT INTO role_permissions (role_id, permission_id)
        SELECT 'editor', id FROM public.permissions
        WHERE action IN ('create', 'read', 'update')
        ON CONFLICT (role_id, permission_id) DO NOTHING
      `);
      
      // Viewer role gets only read permissions
      await db.none(`
        SET search_path TO ${pgp.as.name(tenant)}, public;
        
        INSERT INTO role_permissions (role_id, permission_id)
        SELECT 'viewer', id FROM public.permissions
        WHERE action = 'read'
        ON CONFLICT (role_id, permission_id) DO NOTHING
      `);
      
      logger.info(`✓ Default permissions assigned for ${tenant}`);
    }
    
    logger.info('✅ Migration completed successfully!');
    
  } catch (error) {
    logger.error('Migration failed:', error);
    process.exit(1);
  } finally {
    await db.$pool.end();
  }
}

migrate();
