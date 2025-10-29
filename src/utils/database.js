import pgPromise from 'pg-promise';
import logger from './logger.js';

const pgp = pgPromise();
let dbInstance = null;

const getDbConfig = () => {
  return {
    host: process.env.DATABASE_HOST || 'localhost',
    port: parseInt(process.env.DATABASE_PORT) || 5432,
    database: process.env.DATABASE_NAME || 'nereida_auth_service',
    user: process.env.DATABASE_USER || 'postgres',
    password: process.env.DATABASE_PASSWORD || 'postgres',
    max: 50,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 2000
  };
};

export const getDb = () => {
  if (!dbInstance) {
    const config = getDbConfig();
    dbInstance = pgp(config);
    logger.info('Database connection pool initialized');
  }
  return dbInstance;
};

// Get tenant-specific database with search_path
export const getTenantDb = (tenantSchema) => {
  const db = getDb();
  
  return {
    async query(text, values) {
      return db.task(async (t) => {
        await t.none(`SET search_path TO ${pgp.as.name(tenantSchema)}, public`);
        return t.query(text, values);
      });
    },

    async one(text, values) {
      return db.task(async (t) => {
        await t.none(`SET search_path TO ${pgp.as.name(tenantSchema)}, public`);
        return t.one(text, values);
      });
    },

    async oneOrNone(text, values) {
      return db.task(async (t) => {
        await t.none(`SET search_path TO ${pgp.as.name(tenantSchema)}, public`);
        return t.oneOrNone(text, values);
      });
    },

    async many(text, values) {
      return db.task(async (t) => {
        await t.none(`SET search_path TO ${pgp.as.name(tenantSchema)}, public`);
        return t.many(text, values);
      });
    },

    async none(text, values) {
      return db.task(async (t) => {
        await t.none(`SET search_path TO ${pgp.as.name(tenantSchema)}, public`);
        return t.none(text, values);
      });
    }
  };
};

export const closeDb = async () => {
  if (dbInstance) {
    await dbInstance.$pool.end();
    logger.info('Database connection pool closed');
  }
};

export default getDb;
