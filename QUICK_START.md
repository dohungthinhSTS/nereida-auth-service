# Quick Start Guide - Authorization Service

## 📋 5-Minute Setup

### 1. Install Dependencies
```bash
cd /Users/thinhdo/Projects/nereida-auth-service
npm install
```

### 2. Configure Environment
```bash
cp .env.example .env
# Edit .env - at minimum set:
# - JWT_SECRET_KEY (same as backend)
# - DATABASE_PASSWORD
# - REDIS_URL
```

### 3. Create Database
```bash
createdb nereida_auth_service
npm run migrate
```

### 4. Start Server
```bash
npm run dev
```

### 5. Test It
```bash
curl http://localhost:3000/health
```

---

## 🔌 API Quick Reference

### Get User Permissions
```bash
curl http://localhost:3000/api/permissions/user-123 \
  -H "Authorization: Bearer <jwt_token>"
```

### Check Permission
```bash
curl -X POST http://localhost:3000/api/permissions/check \
  -H "Authorization: Bearer <jwt_token>" \
  -H "Content-Type: application/json" \
  -d '{
    "userId": "user-123",
    "resource": "Sse::Handler",
    "action": "create"
  }'
```

### Sync Permissions (Admin Only)
```bash
curl -X POST http://localhost:3000/api/sync/permissions \
  -H "X-API-Token: admin-token" \
  -H "X-Tenant-Id: tenant_a" \
  -H "Content-Type: application/json" \
  -d '{
    "roleId": "role-123",
    "permissions": [
      {"resource": "Task", "action": "read"},
      {"resource": "Task", "action": "create"}
    ]
  }'
```

### Health Checks
```bash
# Kubernetes readiness
curl http://localhost:3000/readiness

# Kubernetes liveness
curl http://localhost:3000/healthz

# General health
curl http://localhost:3000/health
```

---

## 🐳 Docker

### Build
```bash
docker build -t nereida-auth-service:latest .
```

### Run
```bash
docker run -it \
  -e NODE_ENV=development \
  -e JWT_SECRET_KEY=dev-key \
  -e DATABASE_HOST=host.docker.internal \
  -e DATABASE_PASSWORD=postgres \
  -p 3000:3000 \
  nereida-auth-service:latest
```

### Docker Compose
```bash
docker-compose up
```

---

## 🔍 Debugging

### Enable Debug Logging
```bash
LOG_LEVEL=debug npm run dev
```

### Check Database
```bash
psql -U postgres -d nereida_auth_service
# In psql:
\dn                    # List schemas
SET search_path TO tenant_a, public;
SELECT * FROM roles;
SELECT * FROM permissions;
```

### Test Redis Connection
```bash
redis-cli -h localhost ping
# Should return: PONG
```

### View Logs
```bash
tail -f logs/combined.log
tail -f logs/error.log
```

---

## 📚 Documentation Files

| File | Purpose |
|------|---------|
| README.md | Complete API & features |
| docs/ARCHITECTURE.md | System design & flows |
| docs/SETUP.md | Detailed setup guide |
| PROJECT_SUMMARY.md | Project overview |
| QUICK_START.md | This file |

---

## 🚀 Deployment

### Kubernetes
```bash
# Development
helm install nereida-auth-service ./helm-chart \
  -f helm-chart/values.yaml \
  -f helm-chart/values-dev.yaml \
  -n dev --create-namespace

# Check status
kubectl get pods -n dev
kubectl logs -f deployment/nereida-auth-service -n dev
```

### Production
```bash
# Create secrets first
kubectl create secret generic nereida-auth-service-prod-variables \
  -n production \
  --from-literal=JWT_SECRET_KEY=<secret> \
  --from-literal=DATABASE_HOST=<host> \
  --from-literal=DATABASE_PASSWORD=<password> \
  --from-literal=REDIS_URL=<redis-url>

# Then deploy
helm install nereida-auth-service ./helm-chart \
  -f helm-chart/values.yaml \
  -f helm-chart/values-prod.yaml \
  -n production --create-namespace
```

---

## ⚡ Performance Tips

1. **Cache Strategy**: Uses 3-level fallback (local → Redis → DB)
2. **Connection Pool**: Max 50 connections to database
3. **JWT Verification**: < 1ms local verification
4. **Redis Cache**: 5-10ms for cache hits
5. **Rate Limiting**: 100 requests per 15 minutes per IP

---

## 🔐 Security Checklist

- [ ] JWT_SECRET_KEY matches backend
- [ ] WEBHOOK_SECRET configured
- [ ] API_TOKEN tokens are strong
- [ ] Running with non-root user
- [ ] HTTPS enabled in production
- [ ] CORS properly configured
- [ ] Rate limiting enabled
- [ ] Database backups setup

---

## 🆘 Common Issues

### "JWT_SECRET_KEY not found"
```bash
# Check .env file
echo $JWT_SECRET_KEY
# Should not be empty
```

### "Connection refused: localhost:5432"
```bash
# Database not running
psql -U postgres -c "SELECT 1"
# Should return: 1
```

### "Redis connection failed"
```bash
# Redis not running
redis-cli ping
# Should return: PONG
```

### "Table not found in tenant_a"
```bash
# Run migrations
npm run migrate
```

---

## 📞 Need Help?

1. Check logs: `LOG_LEVEL=debug npm run dev`
2. Read docs: See `docs/` folder
3. Test connection: `curl http://localhost:3000/health`
4. Review code: `src/` folder has well-commented code

---

## 🎯 Next Steps

1. ✅ Run locally
2. ✅ Test endpoints with curl
3. ✅ Setup Docker
4. ✅ Deploy to Kubernetes
5. ✅ Integrate with backend
6. ✅ Integrate with microservices
7. ✅ Add Keycloak (future)

---

**Happy coding! 🚀**
