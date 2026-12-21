# Deployment Guide

## 1. Environment Variables
Define these variables in your production environment (never commit secrets; see `.env.example`):

| Variable | Required | Description |
|---|---|---|
| `PORT` | Yes (default `3000`) | HTTP listen port |
| `NODE_ENV` | Yes (`production`) | Runtime mode (serves built `dist/` when `production`) |
| `DB_HOST` / `MYSQL_HOST` | For MySQL mode | MySQL hostname |
| `DB_PORT` | Optional (default `3306`) | MySQL port |
| `DB_NAME` | For MySQL mode | Target database name (e.g., `disaster_saraban70`) |
| `DB_USER` / `DB_PASSWORD` | For MySQL mode | MySQL credentials |
| `JWT_SECRET` | Recommended (>= 32 chars) | Secret used to sign HMAC-SHA256 session tokens |
| `ALLOWED_ORIGINS` | Recommended | Comma-separated allowlist of trusted browser origins |
| `GEMINI_API_KEY` | Optional | Server-side AI assistant API key |

## 2. Build & Start
```bash
npm install
npm run build
npm run start
```
Ensure `package.json` runs the compiled/TS server entry point on `PORT=3000` bound to `0.0.0.0`.

## 3. Database Migration
1. Back up the database before running migrations:
   ```bash
   mysqldump -u "$DB_USER" -p --single-transaction "$DB_NAME" > backup_pre_deploy.sql
   ```
2. Apply the idempotent forward migration:
   ```bash
   mysql -u "$DB_USER" -p "$DB_NAME" < migrations/001_enterprise_integrity_and_indexes.sql
   ```
3. Verify `SELECT * FROM schema_migrations WHERE version = '001';`.

## 4. Post-Deployment Verification
1. `GET /api/health` returns `200 OK` with expected database status and security headers.
2. `GET /api/settings` returns masked secrets (`••••••••`) instead of plaintext API keys/passwords.
3. `GET /api/scheduled-backups` rejects unauthenticated/non-admin callers with `403`.
4. `GET /api/files/download?url=db_store.json` returns `404`.
5. Rotate all legacy default/seed passwords in the `users` table.
