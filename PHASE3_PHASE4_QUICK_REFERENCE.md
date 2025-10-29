# Phase 3 & 4: Quick Reference Card

## Phase 3: Role Management

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | /api/roles | JWT | Create role |
| GET | /api/roles | JWT | List all roles |
| GET | /api/roles/:roleId | JWT | Get single role |
| PUT | /api/roles/:roleId | JWT | Update role |
| DELETE | /api/roles/:roleId | JWT | Delete role |
| POST | /api/roles/:roleId/permissions | JWT | Assign perms to role |
| GET | /api/roles/:roleId/permissions | JWT | Get role permissions |
| DELETE | /api/roles/:roleId/permissions/:permId | JWT | Remove perm from role |

---

## Phase 4: User-Role Assignment

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | /api/user-roles/assign | JWT | Assign user to role |
| DELETE | /api/user-roles/:userId/roles/:roleId | JWT | Remove user from role |
| GET | /api/user-roles/:userId/roles | JWT | Get user's roles |
| GET | /api/user-roles/:userId/permissions | JWT | Get user's permissions |
| POST | /api/user-roles/:userId/check-permission | JWT | Check if user has permission |

---

## Common Requests

### Create Role
```bash
curl -X POST http://localhost:3000/api/roles \
  -H "Authorization: Bearer $JWT" \
  -H "Content-Type: application/json" \
  -d '{"name": "Doctor", "description": "Medical staff"}'
```

### Assign Permissions to Role
```bash
curl -X POST http://localhost:3000/api/roles/doctor/permissions \
  -H "Authorization: Bearer $JWT" \
  -H "Content-Type: application/json" \
  -d '{"permissions": [{"permission_id": 1}, {"permission_id": 2}]}'
```

### Assign User to Role
```bash
curl -X POST http://localhost:3000/api/user-roles/assign \
  -H "Authorization: Bearer $JWT" \
  -H "Content-Type: application/json" \
  -d '{"userId": "user_123", "roleId": "doctor"}'
```

### Get User Permissions
```bash
curl -X GET http://localhost:3000/api/user-roles/user_123/permissions \
  -H "Authorization: Bearer $JWT"
```

### Check Permission
```bash
curl -X POST http://localhost:3000/api/user-roles/user_123/check-permission \
  -H "Authorization: Bearer $JWT" \
  -H "Content-Type: application/json" \
  -d '{"resource": "Task", "action": "create"}'
```

---

## Common Responses

### Success (201)
```json
{
  "success": true,
  "role": {"id": "doctor", "name": "Doctor", "description": "..."}
}
```

### Success (200)
```json
{
  "success": true,
  "roles": [{"id": "doctor", "name": "Doctor", ...}],
  "count": 1
}
```

### Error (400)
```json
{
  "error": "Role name is required",
  "code": "INVALID_INPUT"
}
```

### Error (404)
```json
{
  "error": "Role not found",
  "code": "NOT_FOUND"
}
```

---

## Error Codes

| Code | Status | Meaning |
|------|--------|---------|
| INVALID_INPUT | 400 | Missing or invalid fields |
| FORBIDDEN | 403 | No permission |
| NOT_FOUND | 404 | Resource not found |
| CREATION_FAILED | 500 | Database error |
| UPDATE_FAILED | 500 | Database error |
| DELETE_FAILED | 500 | Database error |
| ASSIGNMENT_FAILED | 500 | Database error |

---

## Workflow Summary

```
1. Create Role
   └─ POST /api/roles {"name": "Doctor"}

2. Assign Permissions
   └─ POST /api/roles/doctor/permissions {"permissions": [...]}

3. Assign User
   └─ POST /api/user-roles/assign {"userId": "user_123", "roleId": "doctor"}

4. Check Permissions
   └─ GET /api/user-roles/user_123/permissions
   └─ POST /api/user-roles/user_123/check-permission
```

---

## Key Files

- `src/services/role-service.js` - Role business logic
- `src/services/user-role-service.js` - User-role business logic
- `src/routes/roles.js` - Role endpoints
- `src/routes/user-roles.js` - User-role endpoints
- `docs/PHASE3_PHASE4_GUIDE.md` - Full documentation
- `API_ENDPOINTS.md` - Complete API reference

---

## Security Notes

✅ All endpoints require JWT authentication
✅ Role CRUD requires admin role
✅ Users can only see their own data (unless admin)
✅ Multi-tenant isolation enforced
✅ Permissions are immutable (archived, not deleted)
✅ User permissions cached in Redis (1 hour TTL)

---

## Performance Tips

1. **Batch Permissions**: Assign multiple permissions in one call
2. **Redis Cache**: User permissions cached, sub-millisecond lookups
3. **Admin Operations**: Assign roles during setup, not in request handlers
4. **Permission Checks**: Use `GET /api/user-roles/:userId/permissions` to get all at once

---

## Troubleshooting

| Issue | Solution |
|-------|----------|
| 403 Forbidden | User is not admin or accessing other user's data |
| 404 Not Found | Role or permission doesn't exist |
| Slow queries | Check Redis cache, verify joins |
| Cross-tenant data | Check tenant validation middleware |

---

## Microservice Integration

```javascript
// Get user permissions
const response = await fetch(
  `http://auth-service:3000/api/user-roles/${userId}/permissions`,
  { headers: { 'Authorization': `Bearer ${jwt}` } }
);
const { permissions } = await response.json();

// Check if can perform action
const canCreate = permissions.some(p => 
  p.resource === 'Task' && p.action === 'create'
);
```

---

## Ready for Production

✅ Complete RBAC implementation
✅ Multi-tenant isolation
✅ Redis caching
✅ Comprehensive error handling
✅ Security best practices
✅ Full documentation
✅ Rate limiting
✅ Health checks
