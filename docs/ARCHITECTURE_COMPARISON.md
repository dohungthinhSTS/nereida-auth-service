# Architecture Comparison: Old vs New

## Visual Overview

### OLD ARCHITECTURE ❌ (Duplication & Complexity)

```
┌────────────────────────────────────────────────────────────────┐
│ PUBLIC SCHEMA                                                  │
├────────────────────────────────────────────────────────────────┤
│ users (projected)  |  tenants (reference)                      │
└────────────────────────────────────────────────────────────────┘

┌────────────────────────────┐    ┌────────────────────────────┐
│ TENANT A SCHEMA            │    │ TENANT B SCHEMA            │
├────────────────────────────┤    ├────────────────────────────┤
│ users                      │    │ users                      │
│ roles                      │    │ roles                      │
│ permissions ❌ DUPLICATED  │    │ permissions ❌ DUPLICATED  │
│ ├─ Task.create             │    │ ├─ Task.create             │
│ ├─ Task.read               │    │ ├─ Task.read               │
│ └─ ...                     │    │ └─ ...                     │
│ role_permissions           │    │ role_permissions           │
│ user_roles                 │    │ user_roles                 │
└────────────────────────────┘    └────────────────────────────┘

PROBLEMS:
  ❌ Permissions duplicated in every tenant
  ❌ New tenant created = Copy all permissions
  ❌ New permission added = Update all tenants
  ❌ Backend syncs permissions to every tenant
  ❌ Complex FK constraints across schemas
  ❌ Data consistency nightmare
```

### NEW ARCHITECTURE ✅ (Clean & Scalable)

```
┌────────────────────────────────────────────────────────────────┐
│ PUBLIC SCHEMA (SHARED)                                         │
├────────────────────────────────────────────────────────────────┤
│ permissions (GLOBAL)  ✅ ONCE FOR ALL TENANTS                  │
│ ├─ (1, 'Task', 'create')                                       │
│ ├─ (2, 'Task', 'read')                                         │
│ ├─ (3, 'Task', 'update')                                       │
│ ├─ (4, 'Task', 'delete')                                       │
│ ├─ (5, 'Sse::Handler', 'index')                                │
│ └─ ...                                                         │
│                                                                │
│ tenants (REFERENCE)                                            │
│ ├─ (id: 'tenant_a', schema: 'tenant_a')                        │
│ └─ (id: 'tenant_b', schema: 'tenant_b')                        │
└────────────────────────────────────────────────────────────────┘
        ↑ (Shared by all tenants)

┌────────────────────────────┐    ┌────────────────────────────┐
│ TENANT A SCHEMA            │    │ TENANT B SCHEMA            │
├────────────────────────────┤    ├────────────────────────────┤
│ users                      │    │ users                      │
│ roles                      │    │ roles                      │
│ role_permissions ✅        │    │ role_permissions ✅        │
│ ├─ (role: 'doctor',        │    │ ├─ (role: 'nurse',         │
│ │  perm_id: 1,3,5)         │    │ │  perm_id: 2,3)           │
│ └─ (role: 'admin',         │    │ └─ (role: 'admin',         │
│    perm_id: 1-5)           │    │    perm_id: 1-5)           │
│ user_roles                 │    │ user_roles                 │
│ ├─ (user: 'john',          │    │ ├─ (user: 'jane',          │
│ │  role: 'doctor')         │    │ │  role: 'nurse')          │
│ └─ ...                     │    │ └─ ...                     │
└────────────────────────────┘    └────────────────────────────┘

BENEFITS:
  ✅ Permissions defined ONCE in public schema
  ✅ New tenant created = Just reference existing permissions
  ✅ New permission added = Available immediately to all tenants
  ✅ Backend only syncs users (not permissions!)
  ✅ Simple integer references (no complex FKs)
  ✅ Easy to maintain and audit
```

---

## Detailed Comparison

### Permissions Storage

**OLD:**
```sql
-- REPEATED IN EACH TENANT SCHEMA!
CREATE TABLE tenant_a.permissions (
  id SERIAL PRIMARY KEY,
  role_id VARCHAR(36),
  resource VARCHAR(255),
  action VARCHAR(50),
  FOREIGN KEY(role_id) REFERENCES roles(id)
);

CREATE TABLE tenant_b.permissions (
  id SERIAL PRIMARY KEY,
  role_id VARCHAR(36),
  resource VARCHAR(255),
  action VARCHAR(50),
  FOREIGN KEY(role_id) REFERENCES roles(id)
);
```

**NEW:**
```sql
-- ONCE IN PUBLIC SCHEMA!
CREATE TABLE public.permissions (
  id SERIAL PRIMARY KEY,
  resource VARCHAR(255),
  action VARCHAR(50),
  UNIQUE(resource, action)
);

-- IN EACH TENANT SCHEMA - JUST REFERENCE!
CREATE TABLE tenant_a.role_permissions (
  id UUID PRIMARY KEY,
  role_id VARCHAR(36),
  permission_id INTEGER,  -- Just a reference!
  FOREIGN KEY(role_id) REFERENCES roles(id)
);

CREATE TABLE tenant_b.role_permissions (
  id UUID PRIMARY KEY,
  role_id VARCHAR(36),
  permission_id INTEGER,  -- Same IDs as tenant_a!
  FOREIGN KEY(role_id) REFERENCES roles(id)
);
```

### Permission Registration

**OLD:**
```javascript
// Task Service startup
POST /api/permissions/sync
{
  "tenantId": "tenant_a",
  "permissions": [...]  // Repeat for each tenant!
}

// Must do this for EVERY tenant
```

**NEW:**
```javascript
// Task Service startup (ONCE FOR ALL)
POST /api/permissions/register
{
  "service": "task-service",
  "permissions": [...]  // Done! Available to all tenants!
}
```

### Adding New Permission

**OLD:**
```javascript
// When new permission added:
// 1. Add to tenant_a
// 2. Add to tenant_b
// 3. Add to tenant_c
// ... repeat for all 1000 tenants!
// = N migrations, N queries, high risk of mistakes
```

**NEW:**
```javascript
// When new permission added:
// 1. INSERT INTO public.permissions
// 2. Done! Available to all tenants immediately!
// = 1 query, zero risk
```

### Permission Lookup Query

**OLD:**
```sql
-- Multiple queries, one per tenant schema
SET search_path = tenant_a, public;
SELECT * FROM tenant_a.permissions
WHERE role_id IN (
  SELECT role_id FROM user_roles WHERE user_id = '123'
);
```

**NEW:**
```sql
-- Single, efficient query
SET search_path = tenant_a, public;
SELECT DISTINCT p.id, p.resource, p.action
FROM public.permissions p
WHERE p.id IN (
  SELECT rp.permission_id FROM role_permissions rp
  JOIN user_roles ur ON rp.role_id = ur.role_id
  WHERE ur.user_id = '123'
);
```

---

## Data Model Comparison

### OLD: Direct Permission Storage (per tenant)

```
Tenant Schema:
├─ permissions (id, role_id, resource, action)
├─ role_permissions (role_id, permission_id) ❌ WRONG
└─ user_roles (user_id, role_id)
```

### NEW: Referenced Permissions (global)

```
Public Schema:
├─ permissions (id, resource, action) ✅ ONCE

Tenant Schema:
├─ role_permissions (role_id, permission_id) ✅ REFERENCES public
├─ user_roles (user_id, role_id)
└─ roles (id, name)
```

---

## Migration Path (If You Have Old Data)

### Step 1: Backup
```sql
pg_dump nereida_auth_service > backup.sql
```

### Step 2: Extract Unique Permissions
```sql
-- Get all unique permissions from all tenants
INSERT INTO public.permissions (resource, action)
SELECT DISTINCT resource, action
FROM tenant_a.permissions
UNION
SELECT DISTINCT resource, action
FROM tenant_b.permissions;
```

### Step 3: Map Old to New
```sql
-- Create mapping table
CREATE TABLE migration_map (
  old_id INT,
  tenant VARCHAR(50),
  new_id INT
);

-- For each tenant
SET search_path = tenant_a, public;
INSERT INTO migration_map
SELECT id, 'tenant_a', (SELECT id FROM public.permissions p WHERE p.resource = old.resource AND p.action = old.action)
FROM tenant_a.permissions old;
```

### Step 4: Migrate role_permissions
```sql
SET search_path = tenant_a, public;
INSERT INTO role_permissions (role_id, permission_id)
SELECT op.role_id, m.new_id
FROM tenant_a.permissions op
JOIN migration_map m ON op.id = m.old_id AND m.tenant = 'tenant_a';
```

### Step 5: Verify
```sql
-- Check all permissions are accessible from all tenants
SET search_path = tenant_a, public;
SELECT COUNT(*) FROM public.permissions;  -- Should be same for all tenants

SET search_path = tenant_b, public;
SELECT COUNT(*) FROM public.permissions;  -- Should be same
```

---

## Key Advantages

| Aspect | OLD ❌ | NEW ✅ |
|--------|--------|--------|
| **Permission Duplication** | Yes (N tenants) | No (1 copy) |
| **New Tenant Creation** | Copy permissions | Reference permissions |
| **New Permission Add** | Update N tenants | Add to public |
| **Backend Responsibility** | Sync permissions | Only sync users |
| **Maintenance Complexity** | High | Low |
| **Scaling** | O(N) with tenants | O(1) constant |
| **Data Consistency** | Risk of drift | Always consistent |
| **Query Performance** | Per-tenant queries | Single cross-schema query |
| **Audit Trail** | Fragmented | Centralized |

---

## Implementation Checklist

- [ ] **Phase 1:** Database migration complete ✅
- [ ] **Phase 2:** Permission registration service
  - [ ] Create permission-registry.js
  - [ ] Create permissions routes
  - [ ] Endpoint: POST /api/permissions/register
  - [ ] Test microservice registration
  
- [ ] **Phase 3:** Role management APIs
  - [ ] CRUD for roles
  - [ ] Assign permissions to roles
  - [ ] Test role creation
  
- [ ] **Phase 4:** User-role assignment
  - [ ] Assign users to roles
  - [ ] Test assignments
  
- [ ] **Phase 5:** Update permission queries
  - [ ] Fix permission lookup
  - [ ] Test multi-tenant isolation
  
- [ ] **Phase 6:** User sync simplification
  - [ ] Remove role sync from Backend
  - [ ] Update webhooks
  
- [ ] **Phase 7:** Documentation
  - [ ] Update architecture docs
  - [ ] Update diagrams
  
- [ ] **Phase 8:** Full system testing
  - [ ] Integration tests
  - [ ] Performance tests

---

## Example: New Tenant Creation Flow

### With NEW Architecture

```
1. Admin creates tenant "hospital_xyz"
   ├─ Backend: CREATE SCHEMA hospital_xyz
   └─ Backend webhook: tenant.created

2. Auth Service receives tenant.created
   ├─ Create tenant projection in public
   └─ Tenant ready to use

3. Admin creates role "Doctor" in hospital_xyz
   ├─ POST /api/roles {name: "Doctor"}
   └─ Role created in hospital_xyz schema

4. Admin assigns permissions to Doctor role
   ├─ POST /api/roles/doctor/permissions
   │  {permissions: [{permission_id: 1}, {permission_id: 5}]}
   └─ Doctor can access Task.create and Sse::Handler.index

5. Backend syncs user
   ├─ user.created event
   ├─ Auth Service creates user projection in hospital_xyz
   └─ User ready to use

6. Admin assigns user to Doctor role
   ├─ POST /api/users/john/roles {roleId: "doctor"}
   └─ John can now perform Doctor actions

NO PERMISSION SYNC NEEDED!
All permissions already in public, just referenced!
```

---

## Summary

**✅ The new architecture is:**
- **Simpler:** One permission registry, not N copies
- **Cleaner:** Backend only syncs users, Auth Service owns authorization
- **Faster:** No permission duplication or sync overhead
- **Scalable:** Same complexity whether 1 or 1000 tenants
- **Maintainable:** Clear ownership and data flow
