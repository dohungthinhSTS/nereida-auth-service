# Implementation Plan - Multi-Tenant Authorization Architecture

## Overview

This document outlines the complete refactoring needed to implement the new multi-tenant authorization architecture where:

- **Permissions are GLOBAL** (in `public` schema, registered by microservices)
- **Roles are TENANT-SPECIFIC** (in each tenant schema, managed by admins)
- **No permission duplication** (references, not copies)
- **Auth Service owns all authorization logic** (Backend only syncs users)

## Implementation Phases

### Phase 1: Database Schema Refactoring ✅ (DONE)

**File:** `scripts/migrate.js`

Changes made:
- ✅ Create `public.permissions` table (global, registered by microservices)
- ✅ Create `public.tenants` table (for reference)
- ✅ Each tenant schema gets:
  - `users` table (projection from Backend)
  - `roles` table (admin creates)
  - `role_permissions` table (references global permissions)
  - `user_roles` table (admin assigns)
- ✅ Remove direct `permissions` table from tenant schemas
- ✅ Seed default roles (admin, editor, viewer)
- ✅ Seed default permissions from microservices
- ✅ Assign default permissions to default roles

**Migration Steps:**
```bash
# Back up existing data (if any)
npm run migrate

# This will:
# 1. Create public.permissions
# 2. Create public.tenants
# 3. Create tenant schemas with new structure
# 4. Seed default roles and permissions
```

---

### Phase 2: Permission Registration Service

**Files to Create:**
- `src/services/permission-registry.js`
- `src/routes/permissions.js` (update/rewrite)

**Functionality:**

`POST /api/permissions/register` - Microservice registers permissions

```javascript
// Microservice calls at startup:
POST /api/permissions/register
{
  "service": "task-service",
  "permissions": [
    {resource: "Task", action: "create"},
    {resource: "Task", action: "read"},
    {resource: "Task", action: "update"},
    {resource: "Task", action: "delete"}
  ]
}

// Auth Service:
// 1. Validate permissions format
// 2. INSERT INTO public.permissions (unique constraint handles duplicates)
// 3. Return permission IDs
// 4. Log that service registered its permissions
```

**Implementation Steps:**
1. Create permission registry service
2. Add validation (resource and action required)
3. Handle permission registration in public schema
4. Return permission IDs to microservice
5. Log all registrations
6. Add error handling

---

### Phase 3: Role Management APIs

**Files to Update:**
- `src/services/role-service.js` (create new)
- `src/routes/roles.js` (create new)

**APIs Needed:**

```
GET    /api/roles                       - List all roles in tenant
POST   /api/roles                       - Create new role
GET    /api/roles/{roleId}              - Get role details
PUT    /api/roles/{roleId}              - Update role
DELETE /api/roles/{roleId}              - Delete role
```

**Implementation:**

```javascript
// POST /api/roles - Create role
{
  "name": "Doctor",
  "description": "Medical staff role"
}

// PUT /api/roles/{roleId}/permissions - Assign permissions to role
{
  "permissions": [
    {permission_id: 1},  // Task.create
    {permission_id: 2},  // Task.read
    {permission_id: 5}   // Sse::Handler.index
  ]
}

// Backend logic:
// 1. Validate role doesn't exist (unique by name in tenant schema)
// 2. Create in tenant schema (SET search_path = tenant_schema, public)
// 3. INSERT INTO tenant_schema.roles
// 4. Return role details
```

---

### Phase 4: User-Role Assignment

**Files to Update:**
- `src/services/user-role-service.js` (update)
- `src/routes/user-roles.js` (update)

**APIs Needed:**

```
POST   /api/users/{userId}/roles        - Assign user to role
DELETE /api/users/{userId}/roles/{roleId} - Remove user from role
GET    /api/users/{userId}/roles        - Get user's roles
```

**Implementation:**

```javascript
// POST /api/users/{userId}/roles - Assign user to role
{
  "roleId": "doctor_1"
}

// Backend logic:
// 1. Verify user exists (in tenant schema)
// 2. Verify role exists (in tenant schema)
// 3. INSERT INTO tenant_schema.user_roles (user_id, role_id)
// 4. Invalidate Redis cache: perms:user:{userId}:{tenantId}
// 5. Return success

// When permission check is made:
// 1. Check Redis cache
// 2. If miss, query user → role → role_permissions → public.permissions
// 3. Cache result in Redis
```

---

### Phase 5: Permission Check Query Update

**File:** `src/grpc/auth-service.js`

**Current Query (WRONG):**
```sql
SELECT permissions WHERE user_id=123 OR role.id in (roles)
```

**New Query (CORRECT):**
```sql
SET search_path = {tenantId}, public;

SELECT DISTINCT p.id, p.resource, p.action
FROM public.permissions p
WHERE p.id IN (
  SELECT rp.permission_id
  FROM {tenantSchema}.role_permissions rp
  JOIN {tenantSchema}.user_roles ur ON rp.role_id = ur.role_id
  WHERE ur.user_id = {userId}
);
```

**Implementation Steps:**
1. Update `GetPermissions()` gRPC method
2. Update SQL query to join across schemas
3. Ensure `SET search_path` is called in `db.task()`
4. Test with multiple tenants

---

### Phase 6: User Sync Simplification

**File:** `src/services/user-sync.js`

**Changes:**
- ✅ Users only (no roles)
- ✅ Remove role assignment from user sync
- ✅ Tenants only (no roles, no permissions)
- ✅ Create user projection only

**Webhook Events from Backend:**
```
user.created     - Sync user data only
user.updated     - Update user data only
user.deleted     - Delete user projection
tenant.created   - Create tenant projection
tenant.updated   - Update tenant info
```

**Remove these from Backend webhooks:**
- ❌ role.created
- ❌ role.updated
- ❌ role.deleted
- ❌ user_roles assignments
- ❌ permission syncs

---

### Phase 7: Update SYSTEM_ARCHITECTURE.md

**Changes:**
- Update architecture diagram to show:
  - Global permissions in public schema
  - Tenant-specific roles
  - No permission duplication
  - References instead of FKs
- Update all data flow examples
- Update microservice registration flow
- Update permission check flow
- Remove old permission sync concepts

---

### Phase 8: Testing & Validation

**Test Cases:**

1. **Microservice Registration:**
   - Task Service registers permissions
   - Verify in `public.permissions`
   - Verify global IDs returned

2. **Tenant Creation:**
   - New tenant created
   - Verify schema created
   - Verify default roles created
   - Verify permission references work

3. **Role Management:**
   - Create role
   - Assign permissions to role
   - Verify role_permissions stored correctly

4. **User Assignment:**
   - Assign user to role
   - Query user permissions
   - Verify permission lookup works

5. **Multi-Tenant Isolation:**
   - Tenant A and Tenant B
   - Same permission IDs but different role assignments
   - Verify queries return correct results

---

## Implementation Order

1. ✅ **Phase 1** - Database migration (already done)
2. **Phase 2** - Permission registration service (START HERE)
3. **Phase 3** - Role management APIs
4. **Phase 4** - User-role assignment
5. **Phase 5** - Update permission check queries
6. **Phase 6** - Simplify user sync
7. **Phase 7** - Update documentation
8. **Phase 8** - Test everything

---

## Key Files to Create/Update

### New Files:
- `src/services/permission-registry.js` - Permission registration logic
- `src/services/role-service.js` - Role CRUD operations
- `src/services/user-role-service.js` - User-role assignment
- `docs/IMPLEMENTATION_DETAILS.md` - Detailed implementation guide

### Update Files:
- `src/grpc/auth-service.js` - Update permission query
- `src/services/user-sync.js` - Remove role sync
- `src/routes/permissions.js` - Rewrite for new schema
- `src/routes/user-sync.js` - Remove role handling
- `src/index.js` - No changes (routes will be updated)
- `docs/SYSTEM_ARCHITECTURE.md` - Update for new architecture

---

## Database Migration for Existing Data

If you have existing data:

1. **Backup:**
   ```sql
   pg_dump nereida_auth_service > backup.sql
   ```

2. **Migrate Data:**
   - Extract existing permissions → public schema
   - Extract existing roles → tenant schemas
   - Map old role_permissions → new structure

3. **Validate:**
   - Verify permission lookups work
   - Verify Redis cache works
   - Verify gRPC returns correct permissions

---

## Expected Outcomes

After completing all phases:

✅ **Permissions are GLOBAL** - Registered once by microservices
✅ **Roles are TENANT-SPECIFIC** - Each tenant has their own roles
✅ **No Duplication** - References, not copies
✅ **Clean Separation** - Backend sync vs Auth Service management
✅ **Scalable** - Works for thousands of tenants
✅ **Maintainable** - Clear data ownership
✅ **Production Ready** - Ready for multi-tenant deployment

---

## Estimated Timeline

- **Phase 1:** ✅ Complete
- **Phase 2:** 2-3 hours
- **Phase 3:** 2-3 hours
- **Phase 4:** 1-2 hours
- **Phase 5:** 1 hour
- **Phase 6:** 1 hour
- **Phase 7:** 1-2 hours
- **Phase 8:** 2-4 hours

**Total:** ~12-18 hours of development work

---

## Success Criteria

- [ ] All unit tests pass
- [ ] All integration tests pass
- [ ] Microservice permission registration works
- [ ] Role management APIs work
- [ ] User-role assignment works
- [ ] Permission checks return correct results
- [ ] Multi-tenant queries return correct results
- [ ] Redis caching works
- [ ] gRPC endpoints work correctly
- [ ] Documentation is complete and accurate
