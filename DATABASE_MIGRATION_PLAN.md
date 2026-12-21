# Database Migration Plan

## Guiding Principles
- **Zero Destructive Operations**: No `DROP DATABASE`, `DROP TABLE`, or `TRUNCATE TABLE` statements.
- **Idempotent Execution**: All forward changes use `IF NOT EXISTS` / guarded DDL where supported.
- **Full Reversibility**: `migrations/001_rollback.sql` removes only the 11 newly added indexes and the `'001'` entry from `schema_migrations`, leaving all existing rows and tables intact.

---

## Migration Inventory
| Version | Forward File | Rollback File | Scope |
|---|---|---|---|
| `001` | `migrations/001_enterprise_integrity_and_indexes.sql` | `migrations/001_rollback.sql` | Engine/charset alignment (`infographics` → `InnoDB`/`utf8mb4`), 15 missing runtime tables, 11 targeted lookup indexes, migration version tracking |

---

## Pre-Migration Checklist
1. Take a full logical backup:
   ```bash
   mysqldump -u "$DB_USER" -p --single-transaction --routines --triggers "$DB_NAME" > "backup_pre_001_$(date +%Y%m%d_%H%M%S).sql"
   ```
2. Verify MySQL version (`8.0+` or MariaDB `10.5+` recommended) and confirm disk free space >= 2× database size.
3. Confirm application health endpoint responds `200 OK`: `GET /api/health`.

## Forward Execution Steps
1. Apply the forward migration against the target database:
   ```bash
   mysql -u "$DB_USER" -p "$DB_NAME" < migrations/001_enterprise_integrity_and_indexes.sql
   ```
2. Verify the migration record exists:
   ```sql
   SELECT * FROM schema_migrations WHERE version = '001';
   ```
3. Verify `infographics` engine and collation:
   ```sql
   SELECT TABLE_NAME, ENGINE, TABLE_COLLATION
   FROM information_schema.TABLES
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'infographics';
   ```
4. Smoke-test application endpoints (`/api/health`, `/api/settings`, `/api/visitors`, `/api/surveys`).

## Rollback Execution Steps
If unexpected query plan regressions or lock contention occur:
```bash
mysql -u "$DB_USER" -p "$DB_NAME" < migrations/001_rollback.sql
```
See `ROLLBACK_GUIDE.md` for full application + database rollback procedures.
