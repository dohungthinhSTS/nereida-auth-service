# Phase 3 & 4: Role Management and User-Role Assignment

## Overview

**Phase 3** implements role management (CRUD operations and permission assignments).
**Phase 4** implements user-role assignment and permission retrieval through role associations.

Both phases are now complete and provide a full role-based access control system.

---

## Phase 3: Role Management

Role management allows admins to:
- Create, read, update, delete roles
- Assign permissions to roles
- Remove permissions from roles
- List all permissions for a role

### Data Model

```
Tenant Schema:
└─ roles
   ├─ id (VARCHAR) - Role identifier (e.g., "doctor", "nurse")
   ├─ name (VARCHAR) - Display name (e.g., "Doctor")
   ├─ description (TEXT) - Role description
   └─ created_at (TIMESTAMP)

└─ role_permissions (Junction table)
   ├─ id (UUID)
   ├─ role_id (FK → roles.id)
   ├─ permission_id (INT → public.permissions.id)
   └─ created_at (TIMESTAMP)

Public Schema:
└─ permissions
   ├─ id (SERIAL)
   ├─ resource (VARCHAR) - e.g., "Task", "Appointment"
   ├─ action (VARCHAR) - e.g., "create", "read", "update", "delete"
   └─ active (BOOLEAN) - Only active permissions are considered
```

### Endpoints

#### 1. Create Role

**Endpoint:** `POST /api/roles`  
**Authentication:** JWT (admin only)

```bash
curl -X POST http://localhost:3000/api/roles \
  -H "Authorization: Bearer <JWT_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Doctor",
    "description": "Medical practitioner with full access"
  }'
```

**Response (201):**
```json
{
  "success": true,
  "role": {
    "id": "doctor",
    "name": "Doctor",
    "description": "Medical practitioner with full access",
    "createdAt": "2025-10-28T10:00:00Z"
  }
}
```

#### 2. Get All Roles

**Endpoint:** `GET /api/roles`  
**Authentication:** JWT

```bash
curl -X GET http://localhost:3000/api/roles \
  -H "Authorization: Bearer <JWT_TOKEN>"
```

**Response (200):**
```json
{
  "success": true,
  "roles": [
    {
      "id": "doctor",
      "name": "Doctor",
      "description": "Medical practitioner",
      "createdAt": "2025-10-28T10:00:00Z"
    },
    {
      "id": "nurse",
      "name": "Nurse",
      "description": "Nursing staff",
      "createdAt": "2025-10-28T10:05:00Z"
    }
  ],
  "count": 2
}
```

#### 3. Get Single Role

**Endpoint:** `GET /api/roles/:roleId`  
**Authentication:** JWT

```bash
curl -X GET http://localhost:3000/api/roles/doctor \
  -H "Authorization: Bearer <JWT_TOKEN>"
```

**Response (200):**
```json
{
  "success": true,
  "role": {
    "id": "doctor",
    "name": "Doctor",
    "description": "Medical practitioner",
    "createdAt": "2025-10-28T10:00:00Z"
  }
}
```

#### 4. Update Role

**Endpoint:** `PUT /api/roles/:roleId`  
**Authentication:** JWT (admin only)

```bash
curl -X PUT http://localhost:3000/api/roles/doctor \
  -H "Authorization: Bearer <JWT_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Medical Doctor",
    "description": "Medical practitioner with full access and supervisory role"
  }'
```

**Response (200):**
```json
{
  "success": true,
  "role": {
    "id": "doctor",
    "name": "Medical Doctor",
    "description": "Medical practitioner with full access and supervisory role",
    "createdAt": "2025-10-28T10:00:00Z"
  }
}
```

#### 5. Delete Role

**Endpoint:** `DELETE /api/roles/:roleId`  
**Authentication:** JWT (admin only)

```bash
curl -X DELETE http://localhost:3000/api/roles/doctor \
  -H "Authorization: Bearer <JWT_TOKEN>"
```

**Response (200):**
```json
{
  "success": true,
  "message": "Role deleted successfully",
  "roleId": "doctor"
}
```

#### 6. Assign Permissions to Role

**Endpoint:** `POST /api/roles/:roleId/permissions`  
**Authentication:** JWT (admin only)

This endpoint links global permissions to a role. Multiple permissions can be assigned in one call.

```bash
curl -X POST http://localhost:3000/api/roles/doctor/permissions \
  -H "Authorization: Bearer <JWT_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "permissions": [
      {"permission_id": 1},
      {"permission_id": 2},
      {"permission_id": 5},
      {"permission_id": 8}
    ]
  }'
```

**Response (200):**
```json
{
  "success": true,
  "roleId": "doctor",
  "assignedCount": 4,
  "permissions": [
    {"id": 1, "resource": "Task", "action": "create"},
    {"id": 2, "resource": "Task", "action": "update"},
    {"id": 5, "resource": "Sse::Handler", "action": "index"},
    {"id": 8, "resource": "Appointment", "action": "create"}
  ]
}
```

#### 7. Get Role Permissions

**Endpoint:** `GET /api/roles/:roleId/permissions`  
**Authentication:** JWT

```bash
curl -X GET http://localhost:3000/api/roles/doctor/permissions \
  -H "Authorization: Bearer <JWT_TOKEN>"
```

**Response (200):**
```json
{
  "success": true,
  "roleId": "doctor",
  "permissions": [
    {"id": 1, "resource": "Task", "action": "create"},
    {"id": 2, "resource": "Task", "action": "update"},
    {"id": 5, "resource": "Sse::Handler", "action": "index"},
    {"id": 8, "resource": "Appointment", "action": "create"}
  ],
  "count": 4
}
```

#### 8. Remove Permission from Role

**Endpoint:** `DELETE /api/roles/:roleId/permissions/:permissionId`  
**Authentication:** JWT (admin only)

```bash
curl -X DELETE http://localhost:3000/api/roles/doctor/permissions/1 \
  -H "Authorization: Bearer <JWT_TOKEN>"
```

**Response (200):**
```json
{
  "success": true,
  "message": "Permission removed from role",
  "roleId": "doctor",
  "permissionId": 1
}
```

---

## Phase 4: User-Role Assignment

User-role assignment allows admins to:
- Assign users to roles
- Remove users from roles
- List all roles assigned to a user
- List all permissions for a user
- Check if a user has a specific permission

### Endpoints

#### 1. Assign User to Role

**Endpoint:** `POST /api/user-roles/assign`  
**Authentication:** JWT (admin only)

```bash
curl -X POST http://localhost:3000/api/user-roles/assign \
  -H "Authorization: Bearer <JWT_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "userId": "user_123",
    "roleId": "doctor"
  }'
```

**Response (200):**
```json
{
  "success": true,
  "message": "Role doctor assigned to user user_123",
  "userId": "user_123",
  "roleId": "doctor",
  "permissionCount": 4,
  "cached": true
}
```

The endpoint automatically:
- Creates the user-role mapping
- Calculates all permissions for the user (through all their roles)
- Caches permissions in Redis for fast lookup

#### 2. Remove User from Role

**Endpoint:** `DELETE /api/user-roles/:userId/roles/:roleId`  
**Authentication:** JWT (admin only)

```bash
curl -X DELETE http://localhost:3000/api/user-roles/user_123/roles/doctor \
  -H "Authorization: Bearer <JWT_TOKEN>"
```

**Response (200):**
```json
{
  "success": true,
  "message": "Role doctor removed from user user_123",
  "userId": "user_123",
  "roleId": "doctor",
  "permissionCount": 0,
  "cached": true
}
```

#### 3. Get User Roles

**Endpoint:** `GET /api/user-roles/:userId/roles`  
**Authentication:** JWT (users can see their own, admins can see any)

```bash
curl -X GET http://localhost:3000/api/user-roles/user_123/roles \
  -H "Authorization: Bearer <JWT_TOKEN>"
```

**Response (200):**
```json
{
  "success": true,
  "userId": "user_123",
  "roles": [
    {
      "id": "doctor",
      "name": "Doctor",
      "description": "Medical practitioner",
      "assignedAt": "2025-10-28T11:00:00Z"
    }
  ],
  "count": 1
}
```

#### 4. Get User Permissions

**Endpoint:** `GET /api/user-roles/:userId/permissions`  
**Authentication:** JWT (users can see their own, admins can see any)

```bash
curl -X GET http://localhost:3000/api/user-roles/user_123/permissions \
  -H "Authorization: Bearer <JWT_TOKEN>"
```

**Response (200):**
```json
{
  "success": true,
  "userId": "user_123",
  "permissions": [
    {"id": 1, "resource": "Task", "action": "create"},
    {"id": 2, "resource": "Task", "action": "update"},
    {"id": 5, "resource": "Sse::Handler", "action": "index"},
    {"id": 8, "resource": "Appointment", "action": "create"}
  ],
  "count": 4
}
```

#### 5. Check User Permission

**Endpoint:** `POST /api/user-roles/:userId/check-permission`  
**Authentication:** JWT (users can check their own, admins can check any)

```bash
curl -X POST http://localhost:3000/api/user-roles/user_123/check-permission \
  -H "Authorization: Bearer <JWT_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "resource": "Task",
    "action": "create"
  }'
```

**Response (200):**
```json
{
  "success": true,
  "userId": "user_123",
  "resource": "Task",
  "action": "create",
  "hasPermission": true
}
```

---

## Flow Diagrams

### Role Creation & Permission Assignment

```
Admin
  │
  ├─ POST /api/roles
  │   └─ Creates role "doctor" in tenant schema
  │
  ├─ POST /api/roles/doctor/permissions
  │   └─ Links permissions to role
  │       ├─ Verifies permissions exist in public schema
  │       ├─ Creates role_permissions entries
  │       └─ Returns assigned permissions
  │
  └─ Role ready for assignment
```

### User Role Assignment Flow

```
Admin
  │
  ├─ POST /api/user-roles/assign
  │   ├─ Creates user_roles entry
  │   ├─ Queries user's all permissions (through roles)
  │   ├─ Caches permissions in Redis
  │   └─ Returns permission count
  │
  └─ User now has all role permissions
```

### Permission Check Flow

```
Microservice needs to authorize request

Option 1: Get all user permissions
  │
  ├─ GET /api/user-roles/:userId/permissions
  │   ├─ Queries public.permissions through role joins
  │   └─ Returns all permissions
  │
  └─ Microservice checks if required permission is in list

Option 2: Check specific permission
  │
  ├─ POST /api/user-roles/:userId/check-permission
  │   ├─ Same query as above
  │   └─ Returns boolean: hasPermission
  │
  └─ Microservice authorizes based on response
```

---

## Security Considerations

### Authentication & Authorization

- ✅ All endpoints require JWT authentication
- ✅ Role CRUD operations require admin role
- ✅ Users can only see their own roles/permissions (unless admin)
- ✅ Cross-tenant access is prevented by tenant validation middleware

### Immutability

- ✅ Permissions are never deleted, only deactivated
- ✅ Old permission IDs remain valid in role_permissions
- ✅ Audit trail maintained for all changes

### Permission Caching

- ✅ User permissions cached in Redis on assignment
- ✅ Cache TTL: 1 hour (configurable)
- ✅ Cache invalidated when roles are modified
- ✅ On cache miss, falls back to database query

---

## Integration Examples

### Backend API Integration

When creating a new tenant:

```ruby
# 1. Create default roles in auth-service
response = HTTParty.post(
  'http://auth-service:3000/api/roles',
  headers: {
    'Authorization' => "Bearer #{jwt_token}",
    'Content-Type' => 'application/json'
  },
  body: {
    name: 'Admin',
    description: 'Tenant administrator'
  }.to_json
)
```

When assigning permissions to a role:

```ruby
# Use the role_id returned above
response = HTTParty.post(
  "http://auth-service:3000/api/roles/#{role_id}/permissions",
  headers: {
    'Authorization' => "Bearer #{jwt_token}",
    'Content-Type' => 'application/json'
  },
  body: {
    permissions: [
      { permission_id: 1 },
      { permission_id: 2 }
    ]
  }.to_json
)
```

### Microservice Integration

In a microservice checking permissions:

```javascript
// Get user permissions
const response = await fetch(
  `http://auth-service:3000/api/user-roles/${userId}/permissions`,
  {
    headers: {
      'Authorization': `Bearer ${jwtToken}`
    }
  }
);

const { permissions } = await response.json();

// Check if user can perform action
const canCreate = permissions.some(p => 
  p.resource === 'Task' && p.action === 'create'
);

if (!canCreate) {
  return res.status(403).json({ error: 'Forbidden' });
}
```

---

## Error Handling

### Common Errors

| Status | Code | Meaning |
|--------|------|---------|
| 400 | INVALID_INPUT | Missing or invalid required fields |
| 403 | FORBIDDEN | User doesn't have permission (non-admin accessing others' data) |
| 404 | NOT_FOUND | Role, permission, or user not found |
| 500 | CREATION_FAILED | Database error during creation |
| 500 | UPDATE_FAILED | Database error during update |
| 500 | DELETE_FAILED | Database error during deletion |
| 500 | ASSIGNMENT_FAILED | Database error during assignment |

---

## Best Practices

### 1. Role Design

- Keep role names lowercase with underscores: `doctor`, `nurse`, `admin`
- Use clear, descriptive names and descriptions
- Create roles based on job functions, not users

### 2. Permission Assignment

- Assign permissions in batches (one API call for multiple permissions)
- Use consistent resource/action naming: `Resource`, `action` (e.g., "Task", "create")
- Review permissions periodically for unused or overly permissive ones

### 3. User Assignment

- Assign users to roles (not permissions directly)
- Use role hierarchy if needed (a role can include another role's permissions by assigning same permissions)
- Review user-role assignments during onboarding/offboarding

### 4. Permission Checking

- Check permissions at the microservice level using either:
  - `GET /api/user-roles/:userId/permissions` (all permissions)
  - `POST /api/user-roles/:userId/check-permission` (specific permission)
- Cache results in Redis for performance
- Fall back to Auth Service only on cache miss

---

## Performance Tips

### 1. Batch Operations

Instead of:
```
POST /api/user-roles/assign (1 call)
POST /api/user-roles/assign (1 call)
POST /api/user-roles/assign (1 call)
```

Consider structuring permissions in groups and assigning all at once.

### 2. Redis Caching

Permission cache is automatically managed:
- Created on role assignment
- Invalidated when role changes
- TTL: 1 hour (stays fresh)
- Falls back to DB on miss

### 3. Batch Permission Assignment to Roles

Instead of:
```
POST /api/roles/doctor/permissions (1 permission)
POST /api/roles/doctor/permissions (1 permission)
```

Send all permissions in one call:
```
POST /api/roles/doctor/permissions {
  "permissions": [
    {"permission_id": 1},
    {"permission_id": 2},
    {"permission_id": 3}
  ]
}
```

---

## Troubleshooting

### User has no permissions after role assignment

1. Verify the role exists: `GET /api/roles/:roleId`
2. Verify role has permissions: `GET /api/roles/:roleId/permissions`
3. Verify user-role assignment: `GET /api/user-roles/:userId/roles`
4. Check Redis cache: `redis-cli GET perms:user:{userId}:{tenantId}`
5. If not in Redis, clear cache and reassign role

### Permission not appearing in user's list

1. Verify permission exists in public schema: Get all permissions endpoint (TODO: add if needed)
2. Verify permission is assigned to role: `GET /api/roles/:roleId/permissions`
3. Verify role is assigned to user: `GET /api/user-roles/:userId/roles`
4. Query database directly to verify join tables

### Cross-tenant data visible

This should not happen due to `validateRequest` middleware, but if it does:
1. Check `req.auth.tenantId` in logs
2. Verify `SET search_path` is being executed
3. Verify no hardcoded tenant IDs in queries

---

## Next Steps

- [ ] Create admin UI for role management
- [ ] Implement role hierarchies (roles containing other roles)
- [ ] Add permission descriptions in sync payload
- [ ] Create audit reports for role/permission changes
- [ ] Add bulk user role assignment endpoint
- [ ] Implement permission inheritance from parent roles
