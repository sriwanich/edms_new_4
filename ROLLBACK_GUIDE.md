# Rollback Guide

Use this guide if a deployment or migration causes unexpected issues.

## 1. Application Rollback
1. Revert to the previous release commit or build artifact (keep `uploads/` intact so uploaded files and local fallback state are preserved).
2. Reinstall dependencies if `package.json` changed and rebuild:
   ```bash
   npm install
   npm run build
   ```
3. Restart the process manager (e.g., `pm2 reload ecosystem.config.cjs` or platform restart).
4. Confirm `GET /api/health` returns `200 OK`.

## 2. Database Migration Rollback (Migration `001`)
`migrations/001_rollback.sql` is **non-destructive**: it only drops the 11 newly created indexes and removes version `'001'` from `schema_migrations`. No tables or user records are deleted.

```bash
mysql -u "$DB_USER" -p "$DB_NAME" < migrations/001_rollback.sql
```

If a full point-in-time restore is required (rare):
```bash
mysql -u "$DB_USER" -p "$DB_NAME" < backup_pre_deploy.sql
```

## 3. Existing Repository Script
A legacy script is also available at `scripts/rollback.sh` — review its target paths before running on a new host.
