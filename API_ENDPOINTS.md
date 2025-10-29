# Authorization Service - Complete API Reference

## Overview

The Authorization Service provides a complete role-based access control (RBAC) system with the following API groups:

- **Phase 2**: Permission Management (Permission registration and verification)
- **Phase 3**: Role Management (CRUD operations and permission assignment)
- **Phase 4**: User-Role Assignment (User role and permission management)
- **Admin**: User sync and webhook handling

---

## Base URL

```
http://localhost:3000
```

## Authentication

Most endpoints require JWT authentication via Bearer token in Authorization header:

```
Authorization: Bearer <JWT_TOKEN>
```

Special endpoints use:
- `X-API-Token`: For service-to-service authentication
- `X-Webhook-Signature`: For webhook verification

---

## Phase 2: Permission Management

### POST /api/permissions/sync

Register or update permissions for a microservice.

**Authentication**: JWT (requires admin role)

**Request**:
```json
{
  "service": "task-service",
  "permissions": [
    {
      "resource": "Task",
      "action": "create",
      "description": "Create a new task",
      "active": true
    },
    {
      "resource": "Task",
      "action": "delete",
      "description": "Delete task",
      "active": false,
      "reason": "Deprecated in v2.0"
    }
  ]
}
```

**Response (201)**:
```json
{
  "service": "task-service",
  "synced": [
    {
      "id": 1,
      "resource": "Task",
      "action": "create",
      "created": true,
      "archivedAt": null
    },
    {
      "id": 2,
      "resource": "Task",
      "action": "delete",
      "created": false,
      "deactivated": true,
      "archivedAt": "2025-10-28T10:00:00Z"
    }
  ],
  "stats": {
    "created": 1,
    "updated": 0,
    "activated": 0,
    "deactivated": 1,
    "total": 2
  }
}
```

---

### GET /api/permissions

List all active permissions (admin only).

**Authentication**: JWT (requires admin role)

**Response (200)**:
```json
{
  "permissions": [
    {
      "id": 1,
      "resource": "Task",
      "action": "create",
      "description": "Create a new task",
      "active": true,
      "service": "task-service",
      "createdAt": "2025-10-28T10:00:00Z"
    }
  ],
  "count": 1
}
```

---

### POST /api/permissions/verify-integrity/:tenantId

Verify data integrity for permissions (admin only).

**Authentication**: JWT (requires admin role)

**Response (200)**:
```json
{
  "tenantId": "hospital_xyz",
  "status": "ok",
  "checks": {
    "orphaned_permissions": 0,
    "inactive_roles": 2,
    "unassigned_users": 1
  },
  "warnings": []
}
```

---

## Phase 3: Role Management

### POST /api/roles

Create a new role (admin only).

**Authentication**: JWT (requires admin role)

**Request**:
```json
{
  "name": "Doctor",
  "description": "Medical practitioner with full access"
}
```

**Response (201)**:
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

---

### GET /api/roles

List all roles for tenant.

**Authentication**: JWT

**Response (200)**:
```json
{
  "success": true,
  "roles": [
    {
      "id": "doctor",
      "name": "Doctor",
      "description": "Medical practitioner",
      "createdAt": "2025-10-28T10:00:00Z"
    }
  ],
  "count": 1
}
```

---

### GET /api/roles/:roleId

Get single role by ID.

**Authentication**: JWT

**Response (200)**:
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

---

### PUT /api/roles/:roleId

Update role (admin only).

**Authentication**: JWT (requires admin role)

**Request**:
```json
{
  "name": "Senior Doctor",
  "description": "Senior medical practitioner with supervisory duties"
}
```

**Response (200)**:
```json
{
  "success": true,
  "role": {
    "id": "doctor",
    "name": "Senior Doctor",
    "description": "Senior medical practitioner with supervisory duties",
    "createdAt": "2025-10-28T10:00:00Z"
  }
}
```

---

### DELETE /api/roles/:roleId

Delete role (admin only). Cascades to all user-role and role-permission assignments.

**Authentication**: JWT (requires admin role)

**Response (200)**:
```json
{
  "success": true,
  "message": "Role deleted successfully",
  "roleId": "doctor"
}
```

---

### POST /api/roles/:roleId/permissions

Assign permissions to role (admin only). Can assign multiple permissions in one call.

**Authentication**: JWT (requires admin role)

**Request**:
```json
{
  "permissions": [
    {"permission_id": 1},
    {"permission_id": 2},
    {"permission_id": 5}
  ]
}
```

**Response (200)**:
```json
{
  "success": true,
  "roleId": "doctor",
  "assignedCount": 3,
  "permissions": [
    {"id": 1, "resource": "Task", "action": "create"},
    {"id": 2, "resource": "Task", "action": "update"},
    {"id": 5, "resource": "Sse::Handler", "action": "index"}
  ]
}
```

---

### GET /api/roles/:roleId/permissions

Get all permissions assigned to role.

**Authentication**: JWT

**Response (200)**:
```json
{
  "success": true,
  "roleId": "doctor",
  "permissions": [
    {"id": 1, "resource": "Task", "action": "create"},
    {"id": 2, "resource": "Task", "action": "update"},
    {"id": 5, "resource": "Sse::Handler", "action": "index"}
  ],
  "count": 3
}
```

---

### DELETE /api/roles/:roleId/permissions/:permissionId

Remove permission from role (admin only).

**Authentication**: JWT (requires admin role)

**Response (200)**:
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

### POST /api/user-roles/assign

Assign user to role (admin only). Automatically caches user permissions in Redis.

**Authentication**: JWT (requires admin role)

**Request**:
```json
{
  "userId": "user_123",
  "roleId": "doctor"
}
```

**Response (200)**:
```json
{
  "success": true,
  "message": "Role doctor assigned to user user_123",
  "userId": "user_123",
  "roleId": "doctor",
  "permissionCount": 3,
  "cached": true
}
```

---

### DELETE /api/user-roles/:userId/roles/:roleId

Remove user from role (admin only). Invalidates Redis cache and recalculates permissions.

**Authentication**: JWT (requires admin role)

**Response (200)**:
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

---

### GET /api/user-roles/:userId/roles

Get all roles assigned to user. Users can only see their own roles (unless admin).

**Authentication**: JWT

**Response (200)**:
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

---

### GET /api/user-roles/:userId/permissions

Get all permissions for user (through all assigned roles). Users can only see their own permissions (unless admin).

**Authentication**: JWT

**Response (200)**:
```json
{
  "success": true,
  "userId": "user_123",
  "permissions": [
    {"id": 1, "resource": "Task", "action": "create"},
    {"id": 2, "resource": "Task", "action": "update"},
    {"id": 5, "resource": "Sse::Handler", "action": "index"}
  ],
  "count": 3
}
```

---

### POST /api/user-roles/:userId/check-permission

Check if user has a specific permission. Users can only check their own permissions (unless admin).

**Authentication**: JWT

**Request**:
```json
{
  "resource": "Task",
  "action": "create"
}
```

**Response (200)**:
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

## User Sync Endpoints

### POST /api/users/sync

Sync single user data.

**Authentication**: JWT or API_TOKEN

**Request**:
```json
{
  "userId": "user_123",
  "email": "doctor@hospital.com",
  "firstName": "John",
  "lastName": "Doe",
  "roles": ["doctor"]
}
```

---

### POST /api/users/sync/bulk

Sync multiple users at once.

**Authentication**: JWT or API_TOKEN

**Request**:
```json
{
  "users": [
    {
      "userId": "user_123",
      "email": "doctor@hospital.com",
      "firstName": "John",
      "lastName": "Doe",
      "roles": ["doctor"]
    }
  ]
}
```

---

### GET /api/users/:userId

Get user by ID.

**Authentication**: JWT

---

### DELETE /api/users/:userId

Delete user.

**Authentication**: JWT or API_TOKEN

---

## Webhook Endpoints

### POST /webhooks/backend/user-sync

Receive webhook events from backend for user sync.

**Authentication**: HMAC Signature verification

**Request Headers**:
```
X-Webhook-Signature: sha256=<hmac_signature>
X-Webhook-Timestamp: <unix_timestamp>
```

---

## Health Check Endpoints

### GET /health

Legacy health check endpoint.

**Response (200)**:
```json
{
  "status": "healthy",
  "service": "authorization-service",
  "version": "1.0.0",
  "environment": "development",
  "timestamp": "2025-10-28T10:00:00Z"
}
```

---

### GET /healthz

Kubernetes liveness probe.

**Response (200)**:
```json
{
  "status": "alive",
  "service": "authorization-service",
  "uptime": 3600,
  "timestamp": "2025-10-28T10:00:00Z"
}
```

---

### GET /readiness

Kubernetes readiness probe.

**Response (200)** (when ready):
```json
{
  "status": "ready",
  "service": "authorization-service"
}
```

**Response (503)** (when shutting down):
```json
{
  "status": "shutting_down"
}
```

---

## Error Responses

### 400 - Bad Request

```json
{
  "error": "Role name is required",
  "code": "INVALID_INPUT"
}
```

### 403 - Forbidden

```json
{
  "error": "Forbidden",
  "code": "FORBIDDEN"
}
```

### 404 - Not Found

```json
{
  "error": "Role not found",
  "code": "NOT_FOUND"
}
```

### 500 - Internal Server Error

```json
{
  "error": "Failed to create role",
  "code": "CREATION_FAILED"
}
```

---

## Error Codes

| Code | Status | Meaning |
|------|--------|---------|
| INVALID_INPUT | 400 | Missing or invalid required fields |
| FORBIDDEN | 403 | User doesn't have permission |
| NOT_FOUND | 404 | Resource not found |
| CREATION_FAILED | 500 | Database error during creation |
| UPDATE_FAILED | 500 | Database error during update |
| DELETE_FAILED | 500 | Database error during deletion |
| ASSIGNMENT_FAILED | 500 | Database error during assignment |
| REMOVAL_FAILED | 500 | Database error during removal |
| FETCH_FAILED | 500 | Database error during fetch |
| CHECK_FAILED | 500 | Error during permission check |

---

## Rate Limiting

All endpoints are rate limited to **100 requests per 15 minutes** per IP address.

**Response when rate limited (429)**:
```json
{
  "error": "Too many requests from this IP, please try again later."
}
```

---

## CORS

CORS is enabled for all origins by default. Configure via environment variables if needed.

---

## Complete Endpoint Summary

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| **Phase 2** | | | |
| POST | /api/permissions/sync | JWT | Register permissions |
| GET | /api/permissions | JWT | List permissions |
| POST | /api/permissions/verify-integrity/:tenantId | JWT | Verify integrity |
| **Phase 3** | | | |
| POST | /api/roles | JWT | Create role |
| GET | /api/roles | JWT | List roles |
| GET | /api/roles/:roleId | JWT | Get role |
| PUT | /api/roles/:roleId | JWT | Update role |
| DELETE | /api/roles/:roleId | JWT | Delete role |
| POST | /api/roles/:roleId/permissions | JWT | Assign permissions |
| GET | /api/roles/:roleId/permissions | JWT | Get role permissions |
| DELETE | /api/roles/:roleId/permissions/:permId | JWT | Remove permission |
| **Phase 4** | | | |
| POST | /api/user-roles/assign | JWT | Assign user to role |
| DELETE | /api/user-roles/:userId/roles/:roleId | JWT | Remove user from role |
| GET | /api/user-roles/:userId/roles | JWT | Get user roles |
| GET | /api/user-roles/:userId/permissions | JWT | Get user permissions |
| POST | /api/user-roles/:userId/check-permission | JWT | Check permission |
| **User Sync** | | | |
| POST | /api/users/sync | JWT/Token | Sync user |
| POST | /api/users/sync/bulk | JWT/Token | Bulk sync users |
| GET | /api/users/:userId | JWT | Get user |
| DELETE | /api/users/:userId | JWT/Token | Delete user |
| **Health** | | | |
| GET | /health | None | Legacy health |
| GET | /healthz | None | Liveness probe |
| GET | /readiness | None | Readiness probe |
