# Database Integrity Report

## 1. Engine & Environment Overview
- **Primary DBMS**: MySQL (`disaster_saraban70`, connected via `mysql2/promise` on host `45.136.236.154:3306` during live verification).
- **Resilient Fallback Store**: `uploads/db_store.json` (used only when no MySQL credentials/env vars are configured or connection fails).
- **Schema Files**:
  - `database.sql` (canonical schema, synchronized with runtime tables)
  - `disaster_office69.sql` (legacy archive dump, 32,769 lines — preserved untouched)
  - `migrations/001_enterprise_integrity_and_indexes.sql` (safe, idempotent forward migration)
  - `migrations/001_rollback.sql` (non-destructive rollback)

## 2. Schema Gaps Identified & Fixed
1. **Engine & Charset Consistency**: `infographics` table lacked explicit `ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`. Fixed in both `database.sql` and forward migration `001` to guarantee full Thai Unicode (`utf8mb4`) and transactional support.
2. **Duplicate Index Declarations**: `user_activity` contained duplicate standalone `CREATE INDEX idx_ua_username` and `CREATE INDEX idx_ua_action` statements in `database.sql` (already defined inline). Removed duplicates.
3. **15 Missing Runtime Table Definitions**: Added `CREATE TABLE IF NOT EXISTS` definitions in both `database.sql` and `migrations/001_enterprise_integrity_and_indexes.sql` for:
   - `role_permissions`
   - `organizations`
   - `digital_signatures`
   - `recycle_bin`
   - `user_favorites`
   - `document_reads`
   - `site_visitors`
   - `surveys`
   - `survey_responses`
   - `workflow_templates`
   - `workflow_instances`
   - `enterprise_dynamic_qrs`
   - `enterprise_qr_scans`
   - `enterprise_qr_templates`
   - `schema_migrations`

## 3. Performance Indexes Added (Migration 001)
Added targeted non-destructive lookup indexes for frequent filter/join columns (`folderId`, `docNumber`, `admin_documents.department`, `reserved_numbers(status, year)`, etc.) — 11 new indexes in total, tracked inside `schema_migrations` as version `'001'`.

## 4. Dynamic Query Safety
- `PUT /api/numbering-rules/:id`: Enforced `ALLOWED_NUMBERING_RULE_COLUMNS` allowlist and backtick escaping so arbitrary column names cannot be injected.
- `restoreTableData()`: Enforced `/^[a-zA-Z0-9_]+$/` validation on dynamic column/table keys prior to SQL construction.

## 5. Outstanding Data Hygiene Items
- **Seed Credentials**: Default seed user rows in `database.sql` contain plaintext legacy passwords (`'admin'`, `'password'`). While `POST /api/login` automatically verifies and upgrades plaintext passwords to Argon2id on first login, production deployments should immediately rotate all seeded credentials.
- **Referential Integrity**: Foreign keys were intentionally not force-added to legacy populated tables inside Migration 001 to avoid breaking historical records containing orphan references; run orphan-check queries during maintenance windows before adding strict FK constraints.
