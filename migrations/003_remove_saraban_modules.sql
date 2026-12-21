-- Migration 003: Remove obsolete Saraban modules (Draft Docs, Digital Signatures/ETDA,
-- QR Generator/Analytics, Urgent Incident Reports, Disaster Announcements)
-- Note: Safe and idempotent to run multiple times.

DROP TABLE IF EXISTS `draft_documents`;
DROP TABLE IF EXISTS `digital_signatures`;
DROP TABLE IF EXISTS `enterprise_dynamic_qrs`;
DROP TABLE IF EXISTS `enterprise_qr_scans`;
DROP TABLE IF EXISTS `enterprise_qr_templates`;
DROP TABLE IF EXISTS `urgent_incidents`;
DROP TABLE IF EXISTS `disaster_announcements`;

DELETE FROM `role_permissions`
WHERE `permission_key` IN ('draft_docs', 'digital_signatures', 'qr_generator', 'urgent_incidents');
