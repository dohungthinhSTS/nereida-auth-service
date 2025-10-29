# User Synchronization Documentation

## Overview

The Authorization Service maintains a **user projection table** that mirrors user data from your backend. This is NOT an authentication source - it's a read-only projection used for:

1. **Storing user metadata** (email, name) for reference
2. **Linking users to roles and permissions**
3. **Querying user information** without calling the backend

**Passwords are NOT synced** - authentication stays in your backend system.

## Architecture

```
Backend (source of truth)
    ├─ User credentials + passwords
    ├─ User validation
    └─ User authentication

    ↓ (webhook)
    
Auth Service (projection)
    ├─ User metadata (email, name)
    ├─ User-to-role mappings
    └─ Permission lookups
    
    ↓ (gRPC)
    
Microservices
    ├─ Check user permissions
    └─ Authorize actions
```

**Key Point:** User sync is one-way from backend → Auth Service. No passwords are involved.

## User Sync Methods

### Method 1: Single User Sync

Sync a single user projection to the Authorization Service.

**Endpoint:**
```
POST /api/sync/user
```

**Security:** Requires `X-API-Token` header (API token authentication)

**Request Body:**
```json
{
  "userId": "1",
  "email": "user@example.com",
  "firstName": "John",
  "lastName": "Doe",
  "roles": ["1", "2"]
}
```

**Response:**
```json
{
  "success": true,
  "message": "User projection synced: 1",
  "type": "projection"
}
```

**Usage Example:**
```bash
curl -X POST http://auth-service:3000/api/sync/user \
  -H "X-API-Token: your-api-token" \
  -H "X-Tenant-Id: sch_acme" \
  -H "Content-Type: application/json" \
  -d '{
    "userId": "1",
    "email": "user@example.com",
    "firstName": "John",
    "lastName": "Doe",
    "roles": ["1", "2"]
  }'
```

### Method 2: Bulk User Sync

Sync multiple user projections at once.

**Endpoint:**
```
POST /api/sync/users/bulk
```

**Security:** Requires `X-API-Token` header

**Request Body:**
```json
{
  "users": [
    {
      "userId": "1",
      "email": "user1@example.com",
      "firstName": "John",
      "lastName": "Doe",
      "roles": ["1", "2"]
    },
    {
      "userId": "2",
      "email": "user2@example.com",
      "firstName": "Jane",
      "lastName": "Smith",
      "roles": ["1"]
    }
  ]
}
```

**Response:**
```json
{
  "success": true,
  "message": "Bulk sync completed",
  "created": 1,
  "updated": 1,
  "type": "projection"
}
```

### Method 3: Webhook Events (Recommended)

Event-driven sync from your backend when users are created, updated, or deleted.

**Webhook Endpoint:**
```
POST /api/webhooks/backend/user-sync
```

**Security:** HMAC-SHA256 signature verification

**Supported Events:**
- `user.created` - New user created in backend
- `user.updated` - User metadata updated in backend
- `user.deleted` - User deleted from backend
- `users.bulk_sync` - Bulk user sync

**Request Body Structure:**
```json
{
  "event": "user.created",
  "data": {
    "userId": "1",
    "tenantId": "sch_acme",
    "email": "user@example.com",
    "firstName": "John",
    "lastName": "Doe",
    "roles": ["1", "2"]
  },
  "timestamp": "2025-10-28T10:00:00Z"
}
```

**HMAC Signature:**
```javascript
// Backend webhook sender code
const crypto = require('crypto');

const payload = JSON.stringify({
  event: 'user.created',
  data: {...},
  timestamp: new Date().toISOString()
});

const signature = crypto
  .createHmac('sha256', process.env.WEBHOOK_SECRET)
  .update(payload)
  .digest('hex');

// Send with headers:
// X-Webhook-Signature: {signature}
// X-Webhook-Timestamp: {timestamp}
```

**Example Webhook Implementation (Rails):**

```ruby
# app/services/webhooks/user_sync_service.rb
class Webhooks::UserSyncService
  def self.notify_user_created(user)
    payload = {
      event: 'user.created',
      data: {
        userId: user.id.to_s,
        tenantId: user.tenant_schema,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        # NOTE: NO password field!
        roles: user.roles.map(&:id)
      },
      timestamp: Time.current.to_iso8601
    }
    
    send_webhook(payload)
  end
  
  def self.notify_user_updated(user)
    payload = {
      event: 'user.updated',
      data: {
        userId: user.id.to_s,
        tenantId: user.tenant_schema,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        roles: user.roles.map(&:id)
      }
    }
    
    send_webhook(payload)
  end
  
  def self.notify_user_deleted(user)
    payload = {
      event: 'user.deleted',
      data: { 
        userId: user.id.to_s, 
        tenantId: user.tenant_schema 
      }
    }
    
    send_webhook(payload)
  end
  
  private
  
  def self.send_webhook(payload)
    url = ENV['AUTH_SERVICE_WEBHOOK_URL']
    signature = OpenSSL::HMAC.hexdigest(
      'sha256',
      ENV['WEBHOOK_SECRET'],
      payload.to_json
    )
    
    HTTParty.post(
      url,
      body: payload.to_json,
      headers: {
        'Content-Type' => 'application/json',
        'X-Webhook-Signature' => signature,
        'X-Webhook-Timestamp' => Time.current.to_i.to_s
      }
    )
  end
end

# app/controllers/users_controller.rb
class UsersController < ApplicationController
  def create
    @user = User.create!(user_params)
    Webhooks::UserSyncService.notify_user_created(@user)
    # ...
  end
  
  def update
    @user = User.find(params[:id])
    @user.update!(user_params)
    Webhooks::UserSyncService.notify_user_updated(@user)
    # ...
  end
  
  def destroy
    @user = User.find(params[:id])
    Webhooks::UserSyncService.notify_user_deleted(@user)
    @user.destroy!
    # ...
  end
end
```

## User Endpoints

### Get User Projection

Retrieve user projection details and roles.

**Endpoint:**
```
GET /api/users/:userId
```

**Security:** Requires JWT token

**Response:**
```json
{
  "success": true,
  "user": {
    "id": "1",
    "email": "user@example.com",
    "first_name": "John",
    "last_name": "Doe",
    "created_at": "2025-10-28T10:00:00Z",
    "updated_at": "2025-10-28T11:00:00Z",
    "roles": [
      { "id": "1", "name": "admin" },
      { "id": "2", "name": "editor" }
    ]
  },
  "note": "This is a user projection. Authentication is handled by backend."
}
```

### Delete User Projection

Remove user projection from Authorization Service.

**Endpoint:**
```
DELETE /api/users/:userId
```

**Security:** Requires `X-API-Token` header

**Response:**
```json
{
  "success": true,
  "message": "User projection deleted: 1"
}
```

## Synchronization Flow

### Event-Driven Sync (Recommended)

```
┌────────────────────────────┐
│    Backend User Event      │
│  (create/update/delete)    │
└────────────┬───────────────┘
             ↓
┌────────────────────────────┐
│  Generate Webhook Payload  │
│  (NO passwords)            │
│  Sign with HMAC-SHA256     │
└────────────┬───────────────┘
             ↓
┌────────────────────────────┐
│ POST to Auth Service       │
│ /api/webhooks/backend/..   │
└────────────┬───────────────┘
             ↓
┌────────────────────────────┐
│ Auth Service verifies      │
│ signature + timestamp      │
└────────────┬───────────────┘
             ↓
┌────────────────────────────┐
│ Auth Service updates       │
│ user projection table      │
│ + assigns roles            │
│ + caches permissions       │
└────────────┬───────────────┘
             ↓
┌────────────────────────────┐
│ Next permission check      │
│ gets fresh data from Redis │
└────────────────────────────┘
```

### Periodic Sync (Fallback)

Run periodically to ensure consistency:

```bash
#!/bin/bash
# sync-users.sh - Run daily at 2 AM

curl -X POST http://auth-service:3000/api/sync/users/bulk \
  -H "X-API-Token: ${API_TOKEN}" \
  -H "X-Tenant-Id: sch_acme" \
  -H "Content-Type: application/json" \
  -d @users-to-sync.json
```

## Configuration

### Environment Variables

```bash
# Auth Service
AUTH_SERVICE_URL=http://auth-service:3000

# Webhook Security
WEBHOOK_SECRET=your-webhook-secret-key
WEBHOOK_SIGNATURE_HEADER=X-Webhook-Signature
WEBHOOK_TIMESTAMP_HEADER=X-Webhook-Timestamp

# API Token
API_TOKEN=your-api-token-for-backend

# Database (for user projection storage)
DB_HOST=postgres
DB_PORT=5432
DB_USER=app_user
DB_PASSWORD=secure_password
DB_NAME=nereida_auth_service

# Redis (for permission caching)
REDIS_URL=redis://:password@redis:6379/0
```

### Backend Configuration

```yaml
# config/auth_service.yml
development:
  url: http://localhost:3000
  api_token: dev-token
  webhook_secret: dev-webhook-secret

production:
  url: https://auth-service.example.com
  api_token: <%= ENV['AUTH_SERVICE_API_TOKEN'] %>
  webhook_secret: <%= ENV['AUTH_SERVICE_WEBHOOK_SECRET'] %>
```

## Database Schema

User projection table (no passwords):

```sql
CREATE TABLE users (
  id VARCHAR(36) PRIMARY KEY,           -- Backend user ID
  email VARCHAR(255) NOT NULL,          -- User email
  first_name VARCHAR(255),              -- First name
  last_name VARCHAR(255),               -- Last name
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);
```

## Troubleshooting

### Webhook Not Received

1. Check Auth Service logs:
   ```bash
   docker logs auth-service | grep webhook
   ```

2. Verify webhook signature:
   ```javascript
   const crypto = require('crypto');
   const payload = JSON.stringify({...});
   const secret = 'your-webhook-secret';
   const signature = crypto
     .createHmac('sha256', secret)
     .update(payload)
     .digest('hex');
   console.log(signature);
   ```

3. Check Auth Service is running:
   ```bash
   curl http://auth-service:3000/health
   ```

### User Projection Not Synced

1. Check if user projection exists:
   ```sql
   SELECT * FROM users WHERE id = '1';
   ```

2. Verify tenant schema exists:
   ```sql
   SELECT schema_name FROM information_schema.schemata;
   ```

3. Check Auth Service logs:
   ```bash
   docker logs auth-service | grep "User sync"
   ```

### Permission Cache Not Updated

1. Check Redis cache:
   ```bash
   redis-cli GET "perms:user:1:sch_acme"
   ```

2. Check permission assignments:
   ```sql
   SELECT ur.user_id, ur.role_id, p.resource, p.action 
   FROM user_roles ur
   LEFT JOIN permissions p ON ur.role_id = p.role_id
   WHERE ur.user_id = '1';
   ```

## API Reference

### Sync User Projection
- **Method:** POST
- **Path:** `/api/sync/user`
- **Auth:** API_TOKEN
- **Body:** userId, email, firstName, lastName, roles

### Bulk Sync Users
- **Method:** POST
- **Path:** `/api/sync/users/bulk`
- **Auth:** API_TOKEN
- **Body:** users array

### Get User Projection
- **Method:** GET
- **Path:** `/api/users/:userId`
- **Auth:** JWT

### Delete User Projection
- **Method:** DELETE
- **Path:** `/api/users/:userId`
- **Auth:** API_TOKEN

### Webhook Endpoint
- **Method:** POST
- **Path:** `/api/webhooks/backend/user-sync`
- **Auth:** HMAC Signature
- **Events:** user.created, user.updated, user.deleted, users.bulk_sync

## Security Best Practices

✅ **NEVER sync passwords** - keep them in backend only  
✅ **Always use HTTPS** in production  
✅ **Rotate API tokens** regularly  
✅ **Rotate webhook secrets** regularly  
✅ **Validate webhook timestamps** (within 5 minutes)  
✅ **Use strong API tokens** (32+ random characters)  
✅ **Monitor webhook failures** and retry  
✅ **Encrypt database credentials** in environment variables  
✅ **Update user projections** only on backend changes  

## Important Notes

⚠️ **This is a projection table** - it reflects backend state only
⚠️ **Passwords are NOT synced** - Auth Service is NOT an auth source
⚠️ **Readonly in production** - don't edit projections directly
✅ **Automatic cleanup** - deleted users remove projections and permissions
✅ **Automatic caching** - permission lookups are cached in Redis

## References

- [HMAC Documentation](https://en.wikipedia.org/wiki/HMAC)
- [Webhook Security Best Practices](https://github.com/lockmedown/webhook-security-best-practices)
