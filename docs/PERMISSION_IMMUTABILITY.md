# Permission Immutability & Data Integrity

## The Problem

When permissions are deleted and recreated, existing role-permission links break silently:

```
Scenario 1: Permission Deleted and Recreated with New ID

BEFORE:
  public.permissions:
    id=1, resource='Task', action='create'
  
  hospital_xyz.role_permissions:
    role_id='doctor', permission_id=1  ✅ Valid

AFTER someone deletes and recreates:
  public.permissions:
    id=1 DELETED
    id=2 CREATED (same Task.create)
  
  hospital_xyz.role_permissions:
    role_id='doctor', permission_id=1  ❌ BROKEN!

RESULT:
  Doctor role loses Task.create permission
  No error, no warning
  Users silently lose access
```

## The Solution: NEVER DELETE PERMISSIONS

### Rule 1: Permissions are IMMUTABLE

Once created, a permission's ID is permanent:

```
CREATE TABLE public.permissions (
  id SERIAL PRIMARY KEY,
  resource VARCHAR(255) NOT NULL,
  action VARCHAR(50) NOT NULL,
  description TEXT,
  active BOOLEAN NOT NULL DEFAULT true,      -- NEW
  archived_at TIMESTAMP,                      -- NEW
  archived_reason TEXT,                       -- NEW
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(resource, action)
);
```

Key properties:
- ✅ Once created, `id` is FOREVER
- ✅ `resource` and `action` are immutable
- ✅ Permission `id=1` always means the same thing
- ❌ NEVER physically delete permissions

### Rule 2: Archive, Don't Delete

Instead of deletion, mark as inactive:

```javascript
// WRONG - Never do this:
DELETE FROM public.permissions WHERE id=1;

// RIGHT - Do this:
UPDATE public.permissions 
SET active=false, archived_at=NOW(), archived_reason='Deprecated' 
WHERE id=1;
```

Benefits:
- ✅ `role_permissions` still references valid `permission_id=1`
- ✅ Existing role-permission links remain intact
- ✅ Can reactivate if needed
- ✅ Audit trail of when it was archived and why
- ✅ Zero data corruption

### Rule 3: Check Active Flag During Authorization

When checking user permissions, only return active ones:

```sql
SELECT DISTINCT p.id, p.resource, p.action
FROM public.permissions p
WHERE p.active = true  -- ← Only active permissions!
AND p.id IN (
  SELECT rp.permission_id
  FROM role_permissions rp
  JOIN user_roles ur ON rp.role_id = ur.role_id
  WHERE ur.user_id = $1
);
```

Results:
- ✅ Users with archived permissions lose access gracefully
- ✅ No errors, no orphaned data
- ✅ Clean permission revocation
- ✅ All role_permissions remain valid

---

## Permission Lifecycle

### State 1: CREATED
```
INSERT INTO public.permissions (resource, action, description)
VALUES ('Task', 'create', 'Create new task');

Result:
  id=1, resource='Task', action='create', active=true
```

### State 2: ACTIVE (Normal)
```
Permissions are used normally:
├─ Microservices reference permission_id=1
├─ Roles can link to permission_id=1
├─ Users get permissions through roles
└─ Authorization checks use this ID
```

### State 3: ARCHIVED (No Delete)
```
UPDATE public.permissions 
SET active=false, archived_at=NOW(), archived_reason='Feature deprecated'
WHERE id=1;

Result:
  id=1, resource='Task', action='create', active=false, archived_at=2025-10-28
  
Consequences:
├─ role_permissions still points to id=1 (valid)
├─ Authorization checks filter out (active=false)
├─ Users lose access gracefully
└─ Data remains consistent
```

### State 4: REACTIVATED (Optional)
```
UPDATE public.permissions 
SET active=true, archived_at=NULL
WHERE id=1;

Result:
├─ Permission becomes active again
├─ All existing role_permissions immediately valid
├─ Users regain permissions
└─ No data migration needed
```

---

## Data Integrity Protection

### Audit Trail

Track all permission changes:

```sql
CREATE TABLE public.permissions_audit (
  id SERIAL PRIMARY KEY,
  permission_id INTEGER NOT NULL,
  action VARCHAR(50) NOT NULL,  -- 'created', 'archived', 'reactivated'
  reason TEXT,
  changed_by VARCHAR(255),
  changed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
);
```

Example queries:

```sql
-- See when Task.create was archived
SELECT * FROM public.permissions_audit
WHERE permission_id=1 AND action='archived';

-- Audit trail for all changes
SELECT * FROM public.permissions_audit
ORDER BY changed_at DESC;
```

### Verification Queries

Check for orphaned permissions:

```sql
-- Should return 0 rows (no orphans!)
SELECT 
  rp.role_id,
  rp.permission_id,
  'ORPHANED' as status
FROM {tenant_schema}.role_permissions rp
LEFT JOIN public.permissions p ON rp.permission_id = p.id
WHERE p.id IS NULL;
```

Check for inactive permissions in use:

```sql
-- Shows roles using archived permissions
SELECT 
  rp.role_id,
  p.resource,
  p.action,
  p.archived_at,
  'INACTIVE' as status
FROM {tenant_schema}.role_permissions rp
JOIN public.permissions p ON rp.permission_id = p.id
WHERE p.active = false;
```

---

## syncPermissionAPI Flow

When microservices register permissions:

```javascript
async function syncPermissionsAPI(service, permissions) {
  const registered = [];
  
  for (const perm of permissions) {
    // Try to insert, but if already exists, do nothing
    const result = await db.oneOrNone(
      `INSERT INTO public.permissions (resource, action, description) 
       VALUES ($1, $2, $3)
       ON CONFLICT (resource, action) DO UPDATE SET updated_at=NOW()
       RETURNING *`,
      [perm.resource, perm.action, perm.description]
    );
    
    // If it already exists and was archived, reactivate it
    if (!result) {
      const existing = await db.one(
        'SELECT * FROM public.permissions WHERE resource=$1 AND action=$2',
        [perm.resource, perm.action]
      );
      
      if (!existing.active) {
        // Reactivate archived permission
        await db.none(
          'UPDATE public.permissions SET active=true, archived_at=NULL WHERE id=$1',
          [existing.id]
        );
        
        // Log in audit table
        await db.none(
          'INSERT INTO permissions_audit (permission_id, action, reason) VALUES ($1, $2, $3)',
          [existing.id, 'reactivated', `Re-registered by ${service}`]
        );
        
        registered.push({id: existing.id, reactivated: true});
      } else {
        registered.push({id: existing.id, existed: true});
      }
    } else {
      registered.push({id: result.id, created: true});
    }
  }
  
  return registered;
}
```

Results:
- ✅ If permission doesn't exist → Create it
- ✅ If permission exists and active → Return existing
- ✅ If permission exists but archived → Reactivate it
- ✅ All existing role_permissions remain valid
- ✅ Zero data loss

---

## Real-World Example

### Scenario: Task Service Updates Permissions

**Step 1: Initial Registration**
```
Task Service startup
  POST /api/permissions/register
  {
    "service": "task-service",
    "permissions": [
      {resource: "Task", action: "create"},
      {resource: "Task", action: "read"}
    ]
  }

Result:
  public.permissions:
    id=1, resource='Task', action='create', active=true
    id=2, resource='Task', action='read', active=true
  
  hospital_xyz.role_permissions:
    role_id='doctor', permission_id=1  ✅
    role_id='nurse', permission_id=2   ✅
```

**Step 2: One Year Later - Service Adds Permission**
```
Task Service updated code
  POST /api/permissions/register
  {
    "service": "task-service",
    "permissions": [
      {resource: "Task", action: "create"},
      {resource: "Task", action: "read"},
      {resource: "Task", action: "execute"}  -- NEW
    ]
  }

Result:
  public.permissions:
    id=1, resource='Task', action='create', active=true
    id=2, resource='Task', action='read', active=true
    id=3, resource='Task', action='execute', active=true  -- NEW ID!
  
  hospital_xyz.role_permissions:
    role_id='doctor', permission_id=1  ✅ Still valid!
    role_id='nurse', permission_id=2   ✅ Still valid!
    role_id='admin', permission_id=3   ✅ New permission!
```

**Step 3: Two Years Later - Service Deprecates "create"**
```
Task Service updated code (removes Task.create)
  POST /api/permissions/register
  {
    "service": "task-service",
    "permissions": [
      {resource: "Task", action: "read"},
      {resource: "Task", action: "execute"}
    ]
  }

What does NOT happen:
  ❌ DELETE FROM permissions WHERE id=1  (WRONG!)
  ❌ Task.create would be gone forever!

What SHOULD happen:
  ✅ Application logic archives it:
     UPDATE permissions SET active=false WHERE id=1
  
Result:
  public.permissions:
    id=1, resource='Task', action='create', active=false, archived_at=2027-10-28
    id=2, resource='Task', action='read', active=true
    id=3, resource='Task', action='execute', active=true
  
  hospital_xyz.role_permissions:
    role_id='doctor', permission_id=1  ✅ Link still valid!
    role_id='nurse', permission_id=2   ✅ Link still valid!
    role_id='admin', permission_id=3   ✅ Link still valid!
  
  Authorization results:
    doctor user queries permissions
    └─ Gets permission_id=2 only (id=1 filtered out, active=false)
    └─ Doctor loses "create" access (as intended)
    └─ No errors, no orphaned data!
```

---

## Key Takeaways

1. **Permissions are Immutable**
   - Once created, never change `resource`, `action`, or `id`
   - Permission IDs are forever references

2. **Archive, Never Delete**
   - Set `active=false` instead of deleting
   - Keeps all `role_permissions` valid
   - Maintains audit trail

3. **Active Flag is Key**
   - Authorization checks only return `active=true`
   - Users gracefully lose archived permissions
   - No silent failures

4. **Data Always Consistent**
   - No orphaned rows
   - No broken links
   - Complete audit trail
   - Can verify and debug any time

---

## Implementation Checklist

- [ ] Add `active` field to permissions table
- [ ] Add `archived_at` and `archived_reason` fields
- [ ] Create `permissions_audit` table
- [ ] Update `syncPermissionsAPI` to handle reactivation
- [ ] Update authorization queries to check `active=true`
- [ ] Add archiving endpoint (not deletion!)
- [ ] Create verification queries for data integrity
- [ ] Document permission lifecycle for team
