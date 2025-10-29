# System Architecture - Complete Overview

This document describes the complete architecture of the Authorization Service ecosystem, including all interactions between the Backend API, Auth Service, and Microservices.

## Table of Contents

1. [High-Level Architecture](#high-level-architecture)
2. [Data Models](#data-models)
3. [Synchronization Flows](#synchronization-flows)
4. [Webhook Events](#webhook-events)
5. [Microservice Integration](#microservice-integration)
6. [Permission Check Flow](#permission-check-flow)
7. [Deployment Architecture](#deployment-architecture)
8. [Error Handling & Resilience](#error-handling--resilience)

## High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                                                                     │
│  FRONTEND / ADMIN PANEL                                            │
│  (Web UI for managing users, roles, permissions)                   │
│                                                                     │
└────────────────┬────────────────────────────────────────────────────┘
                 │
                 ↓ (HTTP REST API)
┌─────────────────────────────────────────────────────────────────────┐
│                                                                     │
│  BACKEND API (Rails) - SOURCE OF TRUTH                             │
│  ├─ Authentication (Devise JWT)                                   │
│  ├─ User Management                                               │
│  ├─ Role Management                                               │
│  ├─ Permission Management                                         │
│  └─ Business Logic (Tasks, Appointments, etc.)                    │
│                                                                     │
└────────────────┬────────────────────────────────────────────────────┘
                 │
     ┌───────────┼───────────┐
     │           │           │
     ↓(webhook) ↓(webhook) ↓(webhook)
┌──────────────────────────────────────────────────────────────────────┐
│                                                                      │
│  NEREIDA AUTH SERVICE (Node.js)                                     │
│  ├─ REST API (/api/sync/*)      ← Backend syncs users/roles/perms  │
│  ├─ Webhooks (/api/webhooks/*) ← Backend sends events             │
│  ├─ gRPC API (port 5000)        ← Microservices check permissions  │
│  ├─ PostgreSQL (multi-tenant)   ← Stores projections              │
│  └─ Redis Cache                 ← Caches permissions               │
│                                                                      │
└────────────────┬─────────────────────────────────────────────────────┘
                 │
     ┌───────────┼───────────┬────────────────┐
     │           │           │                │
     ↓(gRPC)    ↓(gRPC)    ↓(gRPC)          ↓(gRPC)
┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────────┐
│          │ │          │ │          │ │              │
│ SSE      │ │ Task     │ │ Appt     │ │ Other        │
│ Server   │ │ Service  │ │ Service  │ │ Microservices│
│          │ │          │ │          │ │              │
└──────────┘ └──────────┘ └──────────┘ └──────────────┘

Microservices:
├─ Real-time events to clients
├─ Business logic
├─ Check permissions before actions
└─ No authentication (Backend handles it)
```

## Data Models

### Backend API (Source of Truth)

```
Users Table
├─ id
├─ email
├─ first_name, last_name
├─ encrypted_password
├─ created_at, updated_at
└─ tenant_schema (multi-tenant)

Roles Table
├─ id
├─ name
├─ description
└─ tenant_schema

Permissions Table (direct)
├─ id
├─ user_id
├─ resource
├─ action
└─ tenant_schema

Role_Permissions Table (via role)
├─ role_id
├─ resource
├─ action
└─ tenant_schema

User_Roles Table
├─ user_id
├─ role_id
└─ tenant_schema
```

### Auth Service (Read-Only Projection)

```
Users Table (projection from Backend)
├─ id (VARCHAR 36 - Backend user ID)
├─ email
├─ first_name, last_name
├─ created_at, updated_at
└─ tenant_schema

Roles Table (projection from Backend)
├─ id (VARCHAR 36 - Backend role ID)
├─ name
├─ description
└─ tenant_schema

Permissions Table
├─ id (UUID)
├─ role_id (VARCHAR 36 - links to Backend role)
├─ user_id (VARCHAR 36 - direct user permission)
├─ resource
├─ action
└─ tenant_schema

User_Roles Table
├─ user_id (VARCHAR 36)
├─ role_id (VARCHAR 36)
├─ assigned_at
└─ tenant_schema

Redis Cache (permission caching)
├─ Key: perms:user:{userId}:{tenantId}
├─ Value: [{ resource, action }, ...]
├─ TTL: 1 hour
└─ Set on: permission lookups, user/role changes
```

## Synchronization Flows

### Flow 1: User Creation/Update/Delete

```
┌─────────────────────────────────────────────────────────────────┐
│ Backend Admin creates user "john@example.com"                   │
│ Assigns to role "Editor"                                        │
└────────────────┬────────────────────────────────────────────────┘
                 │
                 ↓ Backend generates webhook payload
         ┌───────────────────────────────────┐
         │ event: "user.created"             │
         │ data: {                           │
         │   userId: "123"                   │
         │   email: "john@example.com"       │
         │   firstName: "John"               │
         │   lastName: "Doe"                 │
         │   roles: ["role_1"]               │
         │   tenantId: "sch_acme"            │
         │ }                                 │
         └───────────────────────────────────┘
                 │
                 ↓ Backend signs with HMAC-SHA256
         ┌───────────────────────────────────┐
         │ X-Webhook-Signature: abc123...    │
         │ X-Webhook-Timestamp: 1729...      │
         └───────────────────────────────────┘
                 │
                 ↓ POST /api/webhooks/backend/user-sync
┌────────────────────────────────────────────────────────────────┐
│ Auth Service receives webhook                                  │
├────────────────────────────────────────────────────────────────┤
│ 1. Verify HMAC signature ✓                                     │
│ 2. Check timestamp (within 5 min) ✓                            │
│ 3. Create user projection in DB                                │
│    INSERT INTO users (id, email, first_name, last_name)       │
│ 4. Assign roles to user                                        │
│    INSERT INTO user_roles (user_id, role_id)                   │
│ 5. Query permissions for user (fresh from DB)                  │
│    SELECT permissions WHERE user_id=123 OR role.id in [1]     │
│ 6. Cache to Redis                                              │
│    SET perms:user:123:sch_acme = [                             │
│      {resource: "Task", action: "read"},                       │
│      {resource: "Task", action: "create"},                     │
│      {resource: "Task", action: "update"}                      │
│    ] with TTL 3600s                                            │
│ 7. Return success to Backend                                   │
└────────────────────────────────────────────────────────────────┘
                 │
                 ↓ User projection synced! Ready for permission checks
         ┌───────────────────────────────────┐
         │ Auth Service ready                │
         │ User can now use microservices    │
         └───────────────────────────────────┘
```

### Flow 2: Role Creation

```
┌─────────────────────────────────────────────────────────────────┐
│ Backend Admin creates role "Editor"                             │
│ Assigns permissions: Task.read, Task.create, Task.update        │
└────────────────┬────────────────────────────────────────────────┘
                 │
                 ↓ Backend generates webhook payload
         ┌───────────────────────────────────┐
         │ event: "role.created"             │
         │ data: {                           │
         │   roleId: "role_1"                │
         │   name: "Editor"                  │
         │   description: "Can edit"         │
         │   permissions: [                  │
         │     {resource: "Task",            │
         │      action: "read"},             │
         │     {resource: "Task",            │
         │      action: "create"},           │
         │     {resource: "Task",            │
         │      action: "update"}            │
         │   ]                               │
         │   tenantId: "sch_acme"            │
         │ }                                 │
         └───────────────────────────────────┘
                 │
                 ↓ POST /api/webhooks/backend/role-sync
┌────────────────────────────────────────────────────────────────┐
│ Auth Service receives webhook                                  │
├────────────────────────────────────────────────────────────────┤
│ 1. Verify HMAC signature ✓                                     │
│ 2. Create role in DB                                           │
│    INSERT INTO roles (id, name, description)                   │
│ 3. Create permissions for role                                 │
│    INSERT INTO permissions (role_id, resource, action) ×3      │
│ 4. Return success to Backend                                   │
└────────────────────────────────────────────────────────────────┘
                 │
                 ↓ Role created in Auth Service
         ┌───────────────────────────────────┐
         │ Ready for user assignments        │
         └───────────────────────────────────┘
```

### Flow 3: Permission Change for Role

```
┌─────────────────────────────────────────────────────────────────┐
│ Backend Admin updates role "Editor" permissions                 │
│ ADD: Task.delete | REMOVE: Task.create                          │
│ Result: Task.read, Task.update, Task.delete                     │
└────────────────┬────────────────────────────────────────────────┘
                 │
                 ↓ Backend generates webhook payload
         ┌───────────────────────────────────┐
         │ event: "role.updated"             │
         │ data: {                           │
         │   roleId: "role_1"                │
         │   permissions: [                  │
         │     {resource: "Task",            │
         │      action: "read"},             │
         │     {resource: "Task",            │
         │      action: "update"},           │
         │     {resource: "Task",            │
         │      action: "delete"}            │
         │   ]                               │
         │   tenantId: "sch_acme"            │
         │ }                                 │
         └───────────────────────────────────┘
                 │
                 ↓ POST /api/webhooks/backend/role-sync
┌────────────────────────────────────────────────────────────────┐
│ Auth Service receives webhook (role.updated)                   │
├────────────────────────────────────────────────────────────────┤
│ 1. Verify HMAC signature ✓                                     │
│ 2. Update permissions for role in DB                           │
│    DELETE FROM permissions WHERE role_id = role_1              │
│    INSERT INTO permissions (role_id, resource, action) ×3      │
│ 3. Find ALL users with this role                               │
│    SELECT user_id FROM user_roles WHERE role_id = role_1       │
│    Result: [user_123, user_456, user_789]                      │
│ 4. For each user:                                              │
│    - Query fresh permissions from DB                           │
│    - Cache to Redis                                            │
│    - Invalidate old cache (SET new value overwrites)           │
│ 5. Return success to Backend                                   │
└────────────────────────────────────────────────────────────────┘
                 │
         ┌───────┴───────┬───────────┬───────────┐
         │               │           │           │
         ↓               ↓           ↓           ↓
    ┌─────────┐    ┌─────────┐ ┌─────────┐ ┌─────────┐
    │ User123 │    │ User456 │ │ User789 │ │ Others  │
    │ Cache   │    │ Cache   │ │ Cache   │ │ Not     │
    │ Updated │    │ Updated │ │ Updated │ │ Affected│
    │ (New)   │    │ (New)   │ │ (New)   │ │         │
    └─────────┘    └─────────┘ └─────────┘ └─────────┘
         │               │           │           │
         ↓               ↓           ↓           ↓
    Next gRPC for these users gets FRESH permissions!
```

### Flow 4: Microservice Permission Check

```
┌──────────────────────────────────────────────────────────────────┐
│ Microservice (e.g., SSE Server) receives client request         │
│ "Check if user 123 can create Task"                             │
└────────────────┬─────────────────────────────────────────────────┘
                 │
                 ↓ Microservice calls gRPC
         ┌──────────────────────────────────────┐
         │ GetPermissions(                       │
         │   userId: "123",                      │
         │   tenantId: "sch_acme"                │
         │ )                                     │
         └──────────────────────────────────────┘
                 │
                 ↓ Auth Service (gRPC endpoint)
         ┌──────────────────────────────────────┐
         │ Step 1: Check Redis cache            │
         │ GET perms:user:123:sch_acme          │
         └──────────────────────────────────────┘
                 │
        ┌────────┴────────┐
        │                 │
        ↓ HIT (90%)       ↓ MISS (10%)
   ┌─────────────┐   ┌──────────────────────────┐
   │ Return      │   │ Query database           │
   │ cached data │   │ SELECT permissions      │
   │ (5-10ms)    │   │ WHERE user OR role       │
   │             │   │ Cache to Redis (1h TTL) │
   │             │   │ Return data (100-200ms) │
   └─────────────┘   └──────────────────────────┘
        │                   │
        └───────────┬───────┘
                    ↓
         ┌──────────────────────────────────────┐
         │ Return GetPermissionsResponse         │
         │ permissions: [                        │
         │   {resource: "Task", action: "read"} │
         │   {resource: "Task", action: "create"}│
         │   ...                                 │
         │ ]                                     │
         └──────────────────────────────────────┘
                    │
                    ↓ Microservice checks
         ┌──────────────────────────────────────┐
         │ Check if (Task, create) in list?     │
         │ YES ✓ → Allow action                │
         │ NO ✗ → Deny action (403)             │
         └──────────────────────────────────────┘
```

## Webhook Events

All webhook events from Backend → Auth Service use:
- **Path:** `/api/webhooks/backend/{event-type}`
- **Security:** HMAC-SHA256 signature verification
- **Headers:**
  - `X-Webhook-Signature`: HMAC-SHA256 hex digest
  - `X-Webhook-Timestamp`: Unix timestamp (must be within 5 minutes)

### User Events

**user.created / user.updated**

```json
{
  "event": "user.created",
  "data": {
    "userId": "123",
    "email": "user@example.com",
    "firstName": "John",
    "lastName": "Doe",
    "roles": ["role_1", "role_2"],
    "tenantId": "sch_acme"
  },
  "timestamp": "2025-10-28T10:00:00Z"
}
```

**user.deleted**

```json
{
  "event": "user.deleted",
  "data": {
    "userId": "123",
    "tenantId": "sch_acme"
  },
  "timestamp": "2025-10-28T10:00:00Z"
}
```

### Role Events

**role.created**

```json
{
  "event": "role.created",
  "data": {
    "roleId": "role_1",
    "name": "Editor",
    "description": "Can edit content",
    "permissions": [
      {"resource": "Task", "action": "read"},
      {"resource": "Task", "action": "create"},
      {"resource": "Task", "action": "update"}
    ],
    "tenantId": "sch_acme"
  },
  "timestamp": "2025-10-28T10:00:00Z"
}
```

**role.updated**

```json
{
  "event": "role.updated",
  "data": {
    "roleId": "role_1",
    "permissions": [
      {"resource": "Task", "action": "read"},
      {"resource": "Task", "action": "update"},
      {"resource": "Task", "action": "delete"}
    ],
    "tenantId": "sch_acme"
  },
  "timestamp": "2025-10-28T10:00:00Z"
}
```

**role.deleted**

```json
{
  "event": "role.deleted",
  "data": {
    "roleId": "role_1",
    "tenantId": "sch_acme"
  },
  "timestamp": "2025-10-28T10:00:00Z"
}
```

## Microservice Integration

### SSE Server Example

```javascript
// src/middleware/auth.js - Check user permissions

import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import redis from 'redis';
import logger from './logger.js';

const PROTO_PATH = './auth.proto';
const AUTH_SERVICE_URL = process.env.AUTH_SERVICE_URL || 'auth-service:5000';

const packageDef = protoLoader.loadSync(PROTO_PATH, {
  keepCase: true,
  defaults: true
});

const authProto = grpc.loadPackageDefinition(packageDef);
const authClient = new authProto.nereida.auth.v1.AuthService(
  AUTH_SERVICE_URL,
  grpc.credentials.createInsecure()
);

const redisClient = redis.createClient(process.env.REDIS_URL);

export const requirePermission = (resource, action) => {
  return async (req, res, next) => {
    const { id: userId, tenant: tenantId } = req.user;
    
    try {
      // Level 1: Try Redis cache first
      const cacheKey = `perms:user:${userId}:${tenantId}`;
      let permissions = null;
      
      try {
        const cached = await redisClient.get(cacheKey);
        if (cached) {
          permissions = JSON.parse(cached);
          logger.debug(`Permission cache HIT for user ${userId}`);
        }
      } catch (error) {
        logger.warn(`Redis error (non-critical): ${error.message}`);
      }
      
      // Level 2: Call gRPC if not in cache
      if (!permissions) {
        logger.info(`Permission cache MISS - calling gRPC for user ${userId}`);
        
        permissions = await new Promise((resolve, reject) => {
          authClient.GetPermissions(
            { user_id: userId, tenant_id: tenantId },
            (error, response) => {
              if (error) reject(error);
              else resolve(response.permissions || []);
            }
          );
        });
      }
      
      // Check if user has required permission
      const allowed = permissions.some(
        p => p.resource === resource && p.action === action
      );
      
      if (!allowed) {
        logger.warn(`Permission DENIED: ${userId} tried ${resource}:${action}`);
        return res.status(403).json({ 
          error: 'Forbidden',
          message: `You don't have ${action} permission on ${resource}`
        });
      }
      
      logger.debug(`Permission ALLOWED: ${userId} can ${action} on ${resource}`);
      next();
      
    } catch (error) {
      logger.error(`Permission check failed: ${error.message}`);
      
      // Fail-safe: deny access if check fails
      return res.status(503).json({ 
        error: 'Service Unavailable',
        message: 'Authorization service is temporarily unavailable'
      });
    }
  };
};

// Usage in route
app.post('/api/tasks', requirePermission('Task', 'create'), (req, res) => {
  // Create task - user has permission
});
```

## Permission Check Flow

```
Request comes in with JWT token
    ↓
[JWT Middleware] - Extract user info from token
    ├─ user_id: "123"
    ├─ tenant: "sch_acme"
    └─ Verified by Backend public key
    ↓
[Permission Middleware] - Check permission
    ├─ Level 1: Redis cache (5-10ms) → HIT?
    │   ├─ YES → Use cached permissions
    │   └─ NO → Continue to Level 2
    │
    ├─ Level 2: gRPC GetPermissions (100-200ms)
    │   ├─ Auth Service queries database
    │   ├─ Auth Service caches to Redis
    │   └─ Return permissions
    │
    └─ Compare required permission
        ├─ Found → Allow (next middleware)
        └─ Not found → Deny (403 Forbidden)
    ↓
[Business Logic] - Process request
    ├─ Create resource
    ├─ Update resource
    └─ Delete resource
    ↓
Return response to client
```

## Deployment Architecture

```
┌──────────────────────────────────────────────────────────────┐
│                    Kubernetes Cluster                        │
├──────────────────────────────────────────────────────────────┤
│                                                              │
│  Backend API Pod                                            │
│  ├─ Rails App                                              │
│  ├─ PostgreSQL Client                                      │
│  └─ Webhook Sender                                         │
│                                                              │
│  ┌──────────────────────────────────────────────────────┐  │
│  │ Auth Service Pod (Replicated × 2-5)                 │  │
│  ├─ Node.js Express (REST API)                         │  │
│  ├─ gRPC Server (5000)                                 │  │
│  ├─ Webhook Handler                                    │  │
│  └─ PostgreSQL Client                                  │  │
│  └─ Redis Client                                       │  │
│  └─ Winston Logger                                     │  │
│                                                         │  │
│  ┌──────────────────────────────────────────────────┐  │  │
│  │ Microservices (Various Pods)                    │  │  │
│  ├─ SSE Server (gRPC client)                      │  │  │
│  ├─ Task Service (gRPC client)                    │  │  │
│  ├─ Appointment Service (gRPC client)             │  │  │
│  └─ Others (gRPC clients)                         │  │  │
│  └─ Redis Client (for caching)                    │  │  │
│                                                     │  │  │
│  ┌─────────────────────────────────────────────┐  │  │  │
│  │ Shared Infrastructure                       │  │  │  │
│  ├─ PostgreSQL (Multi-tenant)                  │  │  │  │
│  ├─ Redis (Permission cache + Pub/Sub)        │  │  │  │
│  ├─ Ingress (Traefik)                         │  │  │  │
│  └─ ConfigMaps & Secrets                       │  │  │  │
│                                                  │  │  │  │
└──────────────────────────────────────────────────┘──┴──┘  │
└──────────────────────────────────────────────────────────────┘

Network Paths:
├─ Backend ← HTTP/REST → Auth Service (sync endpoints)
├─ Backend ← HTTP/Webhook → Auth Service (webhooks)
├─ Microservices ← gRPC → Auth Service
└─ All ← PostgreSQL → Database
└─ All ← Redis → Cache
```

## Error Handling & Resilience

### Webhook Retry Strategy

```
Backend sends webhook
    ↓
Auth Service receives (or timeout after 30s)
    ├─ Success (2xx) → Done
    ├─ Temporary error (5xx) → Retry
    │   ├─ Wait 5s → Retry (exponential backoff)
    │   ├─ Wait 10s → Retry
    │   ├─ Wait 20s → Retry
    │   └─ After 3 retries: Alert Admin
    └─ Permanent error (4xx) → Log & Alert Admin
```

### Permission Cache Failure Modes

```
User requests permission check
    ↓
Try Redis
    ├─ Available → Use cache
    └─ Down → Continue to gRPC
    ↓
Try gRPC
    ├─ Available → Query Auth Service DB, cache result
    └─ Down → DENY (fail-safe)

Result: Even if Redis is down, system still works via gRPC!
```

### Data Consistency

```
Scenario: Webhook received but not processed

Before: Backend has change, Auth Service doesn't

Recovery Options:
├─ Periodic sync job (runs hourly)
│   └─ Queries Backend for all users/roles/permissions
│   └─ Compares with Auth Service DB
│   └─ Fixes any inconsistencies
│
├─ Permission cache invalidation
│   └─ TTL: 1 hour
│   └─ After 1 hour, cache expires
│   └─ Next request queries fresh from DB
│
└─ Manual resync
    └─ Admin can trigger via API
    └─ POST /api/sync/users/bulk (full resync)
```

## Sequence Diagrams

### New User Signup

```
User Signs Up
    │
    ├─ Backend: Create user
    │ Backend: Create user_roles (assign default role)
    │ Backend: Send webhook "user.created"
    │
    ├─ Auth Service: Create user projection
    │ Auth Service: Assign roles
    │ Auth Service: Query permissions
    │ Auth Service: Cache to Redis
    │
    ├─ User logs in → Gets JWT token
    │ User connects to SSE Server
    │
    ├─ SSE Server: Call gRPC GetPermissions(user, tenant)
    │ Auth Service: Check Redis → HIT
    │ Auth Service: Return cached permissions
    │
    ├─ SSE Server: Check if user can subscribe to events
    │ SSE Server: Allow → Send events
    │
    └─ User receives real-time events
```

### Admin Updates Role Permissions

```
Admin clicks "Edit Role"
    │
    ├─ Backend: Update permissions in DB
    │ Backend: Send webhook "role.updated"
    │
    ├─ Auth Service: Update permissions in DB
    │ Auth Service: Find 50 users with this role
    │ Auth Service: For each user:
    │   ├─ Query fresh permissions
    │   ├─ Cache to Redis
    │   └─ Invalidate old cache
    │
    ├─ Affected users' next request:
    │ Microservice: Call gRPC GetPermissions
    │ Auth Service: Check Redis → MISS (invalidated)
    │ Auth Service: Query DB → Fresh data
    │ Auth Service: Cache to Redis
    │ Auth Service: Return NEW permissions
    │
    └─ User can now access/restricted based on new permissions
```

## Summary

**Key Principles:**

1. ✅ **Backend = Source of Truth** - All data created/updated here first
2. ✅ **Auth Service = Projection Cache** - Read-only mirror of roles/permissions
3. ✅ **Webhooks = Sync Mechanism** - Backend pushes changes to Auth Service
4. ✅ **gRPC = High-Performance API** - Microservices check permissions via gRPC
5. ✅ **Redis = Speed Layer** - Permissions cached for 90% cache hit rate
6. ✅ **Multi-Tenancy = Isolated Schemas** - Each tenant's data separate

**Data Flow Priority:**

```
User Action
  ↓
Backend processes (source of truth)
  ↓
Backend sends webhook (one-way)
  ↓
Auth Service receives & updates
  ↓
Auth Service caches to Redis
  ↓
Microservice calls gRPC
  ↓
Microservice reads from Redis (90% HIT)
  ↓
Microservice authorizes action
  ↓
Business logic executes
```
