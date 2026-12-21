-- =====================================================================
-- Migration 001 Rollback (DOWN)
-- Removes only indexes introduced by migration 001 and unregisters version.
-- Preserves all tables and existing user data.
-- =====================================================================

DROP INDEX idx_inbox_folder ON inbox_documents;
DROP INDEX idx_inbox_docnum ON inbox_documents;
DROP INDEX idx_outbox_folder ON outbox_documents;
DROP INDEX idx_outbox_docnum ON outbox_documents;
DROP INDEX idx_internal_folder ON internal_documents;
DROP INDEX idx_internal_docnum ON internal_documents;
DROP INDEX idx_circular_folder ON circular_documents;
DROP INDEX idx_admin_dept ON admin_documents;
DROP INDEX idx_admin_folder ON admin_documents;
DROP INDEX idx_admin_docnum ON admin_documents;
DROP INDEX idx_reserved_status_year ON reserved_numbers;

DELETE FROM schema_migrations WHERE version = '001';
