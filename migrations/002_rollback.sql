-- =====================================================================
-- Migration 002 Rollback (DOWN)
-- Safely unregisters migration 002 and drops only auxiliary indexes
-- without deleting Smart Update config, logs, or manifest records.
-- =====================================================================

DROP INDEX idx_su_logs_cat_created ON smart_update_logs;
DROP INDEX idx_su_manifests_created ON smart_update_manifests;
DROP INDEX idx_su_backups_created ON smart_update_backups;

DELETE FROM schema_migrations WHERE version = '002';
