-- ============================================================================
-- Electronic Document Management System (EDMS) — Unified MySQL Schema
-- ระบบบริหารจัดการเอกสารอิเล็กทรอนิกส์ (สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง)
-- Target Database: dpmpry_edms (configure via MYSQL_* environment variables)
-- Subsystems:
--   1. EDMS Core & ระบบปฏิทินและนัดหมาย (Schedule Subsystem)
--      - Authoritative `users` table (auth, RBAC, 2FA TOTP, passkeys, OAuth)
--   2. ระบบสารบรรณ (Saraban Subsystem)
--      - Preference overlay table renamed to `saraban_users` (zero collision)
-- Safe to re-run (idempotent CREATE TABLE IF NOT EXISTS).
-- ============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ============================================================================
-- SECTION A: EDMS Core & Schedule Subsystem Base Tables
-- ============================================================================

CREATE TABLE IF NOT EXISTS `users` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `username` VARCHAR(150) NOT NULL,
  `password` VARCHAR(255) NOT NULL,
  `first_name` VARCHAR(150) NULL DEFAULT NULL,
  `last_name` VARCHAR(150) NULL DEFAULT NULL,
  `nickname` VARCHAR(120) NULL DEFAULT NULL,
  `email` VARCHAR(255) NULL DEFAULT NULL,
  `position` VARCHAR(255) NULL DEFAULT NULL,
  `department` VARCHAR(255) NULL DEFAULT NULL,
  `ceremonial_team` VARCHAR(255) NULL DEFAULT NULL,
  `profile_image` LONGTEXT NULL,
  `person_id` INT(11) NULL DEFAULT NULL,
  `role` ENUM('admin', 'editor', 'user') NOT NULL DEFAULT 'user',
  `report_compact_only` TINYINT(1) NOT NULL DEFAULT 0,
  `remember_token` VARCHAR(255) NULL DEFAULT NULL,
  `remember_token_expires` DATETIME NULL DEFAULT NULL,
  `reset_token` VARCHAR(255) NULL DEFAULT NULL,
  `reset_token_expires` DATETIME NULL DEFAULT NULL,
  `reset_otp_attempts` INT(11) NOT NULL DEFAULT 0,
  `reset_otp_last_sent_at` DATETIME NULL DEFAULT NULL,
  `totp_enabled` TINYINT(1) NOT NULL DEFAULT 0,
  `totp_secret` TEXT NULL DEFAULT NULL,
  `totp_verified_at` DATETIME NULL DEFAULT NULL,
  `totp_backup_codes` LONGTEXT NULL DEFAULT NULL,
  `totp_last_used_step` BIGINT NULL DEFAULT NULL,
  `passkeys` LONGTEXT NULL DEFAULT NULL,
  `oauth_line_id` VARCHAR(255) NULL DEFAULT NULL,
  `oauth_facebook_id` VARCHAR(255) NULL DEFAULT NULL,
  `oauth_github_id` VARCHAR(255) NULL DEFAULT NULL,
  `oauth_google_id` VARCHAR(255) NULL DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_edms_users_username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `group_options` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `group_name` VARCHAR(255) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `responsible_persons` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  `first_name` VARCHAR(150) NULL DEFAULT NULL,
  `last_name` VARCHAR(150) NULL DEFAULT NULL,
  `full_name` VARCHAR(255) NULL DEFAULT NULL,
  `nickname` VARCHAR(120) NULL DEFAULT NULL,
  `position` VARCHAR(255) NULL DEFAULT NULL,
  `acting_position` VARCHAR(255) NULL DEFAULT NULL,
  `acting_group` INT(11) NULL DEFAULT NULL,
  `is_transferred` TINYINT(1) NOT NULL DEFAULT 0,
  `transfer_date` DATE NULL DEFAULT NULL,
  `transfer_location` VARCHAR(255) NULL DEFAULT NULL,
  `transfer_note` TEXT NULL,
  `transfer_file_name` VARCHAR(255) NULL DEFAULT NULL,
  `email` VARCHAR(255) NULL DEFAULT NULL,
  `phone` VARCHAR(50) NULL DEFAULT NULL,
  `profile_image` LONGTEXT NULL,
  `line_target_id` VARCHAR(255) NULL DEFAULT NULL,
  `observance` VARCHAR(255) NULL DEFAULT NULL,
  `status_category` ENUM('normal', 'leave', 'travel') NOT NULL DEFAULT 'normal',
  `leave_type` VARCHAR(120) NULL DEFAULT NULL,
  `location` VARCHAR(255) NULL DEFAULT NULL,
  `start_datetime` DATETIME NULL DEFAULT NULL,
  `end_datetime` DATETIME NULL DEFAULT NULL,
  `details` TEXT NULL,
  `is_office_staff` TINYINT(1) NOT NULL DEFAULT 1,
  `group` INT(11) NULL DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `event_categories` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  `color` VARCHAR(50) NULL DEFAULT '#000000',
  `icon` VARCHAR(100) NULL DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `events` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `title` TEXT NOT NULL,
  `date` VARCHAR(20) NOT NULL,
  `time_from` VARCHAR(20) NULL DEFAULT NULL,
  `time_to` VARCHAR(20) NULL DEFAULT NULL,
  `location` VARCHAR(500) NULL DEFAULT NULL,
  `description` LONGTEXT NULL,
  `Dress` VARCHAR(255) NULL DEFAULT NULL,
  `department` VARCHAR(255) NULL DEFAULT NULL,
  `file_name` VARCHAR(500) NULL DEFAULT NULL,
  `file_names` LONGTEXT NULL,
  `file_size` BIGINT NULL DEFAULT NULL,
  `file_sizes` LONGTEXT NULL,
  `chairman` VARCHAR(255) NULL DEFAULT NULL,
  `coordinator_name` VARCHAR(255) NULL DEFAULT NULL,
  `coordinator_phone` VARCHAR(100) NULL DEFAULT NULL,
  `attendees` LONGTEXT NULL,
  `category_id` INT(11) NULL DEFAULT NULL,
  `status` VARCHAR(50) NOT NULL DEFAULT 'active',
  `original_event_id` INT(11) NULL DEFAULT NULL,
  `cancel_reason` TEXT NULL,
  `cancel_file_name` VARCHAR(500) NULL DEFAULT NULL,
  `cancelled_by` VARCHAR(150) NULL DEFAULT NULL,
  `cancelled_at` DATETIME NULL DEFAULT NULL,
  `postpone_date` VARCHAR(20) NULL DEFAULT NULL,
  `postpone_time_from` VARCHAR(20) NULL DEFAULT NULL,
  `postpone_time_to` VARCHAR(20) NULL DEFAULT NULL,
  `postpone_reason` TEXT NULL,
  `postpone_file_name` VARCHAR(500) NULL DEFAULT NULL,
  `postpone_location` VARCHAR(500) NULL DEFAULT NULL,
  `postpone_description` LONGTEXT NULL,
  `postpone_chairman` VARCHAR(255) NULL DEFAULT NULL,
  `is_private` TINYINT(1) NOT NULL DEFAULT 0,
  `created_by` VARCHAR(150) NULL DEFAULT NULL,
  `updated_by` VARCHAR(150) NULL DEFAULT NULL,
  `created_at` DATETIME NULL DEFAULT CURRENT_TIMESTAMP,
  `updated` DATETIME NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `notified` TINYINT(1) NOT NULL DEFAULT 0,
  `notified_1hour` TINYINT(1) NOT NULL DEFAULT 0,
  `notified_tomorrow` TINYINT(1) NOT NULL DEFAULT 0,
  `google_calendar_event_id` VARCHAR(255) NULL DEFAULT NULL,
  `synced` TINYINT(1) NOT NULL DEFAULT 0,
  `is_deleted` TINYINT(1) NOT NULL DEFAULT 0,
  `deleted_at` DATETIME NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  INDEX `idx_events_date` (`date`),
  INDEX `idx_events_status_deleted` (`status`, `is_deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `dress_options` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `chairman_options` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `department_options` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `changelog` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `version` VARCHAR(100) NOT NULL,
  `release_date` VARCHAR(30) NULL DEFAULT NULL,
  `changes` LONGTEXT NULL,
  `change_type` VARCHAR(50) NULL DEFAULT 'feature',
  `author` VARCHAR(150) NULL DEFAULT NULL,
  `source` VARCHAR(100) NULL DEFAULT NULL,
  `created_at` DATETIME NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `app_sessions` (
  `session_id` VARCHAR(128) NOT NULL,
  `user_id` INT(11) NULL DEFAULT NULL,
  `payload_json` LONGTEXT NOT NULL,
  `expires_at` BIGINT NOT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`session_id`),
  INDEX `idx_app_sessions_expires` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- SECTION B: EDMS Core & Schedule Subsystem Extended Tables
-- ============================================================================

CREATE TABLE IF NOT EXISTS `person_leaves` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `person_id` INT(11) NOT NULL,
  `leave_type` VARCHAR(120) NOT NULL COMMENT 'เช่น ลาพักผ่อน, ลากิจส่วนตัว, ลาป่วย, ลาคลอดบุตร',
  `location` VARCHAR(255) NULL DEFAULT NULL COMMENT 'สถานที่ติดต่อระหว่างลา',
  `start_datetime` DATETIME NOT NULL,
  `end_datetime` DATETIME NOT NULL,
  `details` TEXT NULL,
  `created_by` VARCHAR(100) NULL DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_person_leaves_person_date` (`person_id`, `start_datetime`, `end_datetime`),
  CONSTRAINT `fk_person_leaves_person`
    FOREIGN KEY (`person_id`) REFERENCES `responsible_persons` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `official_travels` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `travel_type` VARCHAR(120) NOT NULL COMMENT 'เช่น ไปราชการต่างจังหวัด, ไปราชการในจังหวัด, อบรม / สัมมนา / ดูงาน',
  `location` VARCHAR(255) NULL DEFAULT NULL COMMENT 'สถานที่ไปราชการ',
  `start_datetime` DATETIME NOT NULL,
  `end_datetime` DATETIME NOT NULL,
  `details` TEXT NULL COMMENT 'รายละเอียดภารกิจ / เลขที่คำสั่ง',
  `source_event_id` INT(11) NULL DEFAULT NULL,
  `created_by` VARCHAR(100) NULL DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_official_travels_dates` (`start_datetime`, `end_datetime`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `official_travel_members` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `travel_id` INT(11) NOT NULL,
  `person_id` INT(11) NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_travel_member` (`travel_id`, `person_id`),
  INDEX `idx_travel_member_person` (`person_id`),
  CONSTRAINT `fk_otm_travel`
    FOREIGN KEY (`travel_id`) REFERENCES `official_travels` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_otm_person`
    FOREIGN KEY (`person_id`) REFERENCES `responsible_persons` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `line_schedules` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  `scope` ENUM('today', 'tomorrow', 'both', 'week') NOT NULL DEFAULT 'today',
  `frequency` ENUM('daily', 'weekdays', 'weekends') NOT NULL DEFAULT 'daily',
  `time` CHAR(5) NOT NULL DEFAULT '08:00' COMMENT 'รูปแบบ 24 ชม. HH:mm',
  `target_id` VARCHAR(255) NULL DEFAULT '',
  `description` TEXT NULL,
  `enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `last_run_at` VARCHAR(30) NULL DEFAULT NULL,
  `last_run_status` VARCHAR(255) NULL DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `line_flex_config` (
  `id` INT(11) NOT NULL PRIMARY KEY DEFAULT 1,
  `config_json` LONGTEXT NOT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `position_options` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  `sort_order` INT(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_position_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ceremonial_teams` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  `description` VARCHAR(500) NULL DEFAULT NULL,
  `leader_id` INT(11) NULL DEFAULT NULL,
  `member_ids` TEXT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `sort_order` INT(11) NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `line_reply_config` (
  `id` INT(11) NOT NULL PRIMARY KEY DEFAULT 1,
  `config_json` LONGTEXT NOT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `integration_settings` (
  `id` INT(11) NOT NULL PRIMARY KEY DEFAULT 1,
  `settings_json` LONGTEXT NOT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `sync_activity_logs` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `channel` VARCHAR(32) NOT NULL DEFAULT 'mysql',
  `operation` VARCHAR(32) NOT NULL DEFAULT 'sync',
  `status` VARCHAR(32) NOT NULL DEFAULT 'success',
  `entity_type` VARCHAR(32) NOT NULL DEFAULT 'event',
  `entity_id` VARCHAR(64) NULL DEFAULT NULL,
  `title` VARCHAR(500) NOT NULL DEFAULT '',
  `detail` TEXT NULL,
  `google_event_id` VARCHAR(255) NULL DEFAULT NULL,
  `actor_name` VARCHAR(255) NULL DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_sync_activity_created` (`created_at`),
  INDEX `idx_sync_activity_channel` (`channel`, `operation`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `line_logs` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `event_id` INT(11) NULL DEFAULT NULL,
  `event_title` VARCHAR(500) NOT NULL DEFAULT '',
  `mode` VARCHAR(32) NOT NULL DEFAULT 'daily',
  `target_id` VARCHAR(255) NOT NULL DEFAULT '',
  `status` VARCHAR(32) NOT NULL DEFAULT 'sent',
  `message_preview` TEXT NULL,
  `detail` TEXT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_line_logs_created` (`created_at`),
  INDEX `idx_line_logs_mode_status` (`mode`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `line_discovered_targets` (
  `target_id` VARCHAR(128) NOT NULL,
  `source_type` VARCHAR(24) NOT NULL DEFAULT 'user',
  `display_name` VARCHAR(255) NOT NULL DEFAULT '',
  `last_event_type` VARCHAR(64) NOT NULL DEFAULT 'webhook',
  `last_seen_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `event_count` INT(11) NOT NULL DEFAULT 1,
  PRIMARY KEY (`target_id`),
  INDEX `idx_line_targets_seen` (`last_seen_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `audit_logs` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `username` VARCHAR(120) NOT NULL DEFAULT '',
  `actor_name` VARCHAR(255) NOT NULL DEFAULT '',
  `action` VARCHAR(100) NOT NULL DEFAULT '',
  `target_type` VARCHAR(64) NOT NULL DEFAULT '',
  `target_id` VARCHAR(64) NULL DEFAULT NULL,
  `detail` TEXT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_audit_logs_created` (`created_at`),
  INDEX `idx_audit_logs_action` (`action`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `app_settings` (
  `config_key` VARCHAR(100) NOT NULL,
  `config_json` LONGTEXT NOT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`config_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `backup_schedules` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  `scope` ENUM('full', 'database_only', 'web_only') NOT NULL DEFAULT 'full',
  `frequency` ENUM('daily', 'weekdays', 'weekends', 'weekly') NOT NULL DEFAULT 'daily',
  `weekday` TINYINT(1) NOT NULL DEFAULT 0 COMMENT '0=อาทิตย์ .. 6=เสาร์',
  `time` CHAR(5) NOT NULL DEFAULT '02:00' COMMENT 'รูปแบบ 24 ชม. HH:mm',
  `retention_count` INT(11) NOT NULL DEFAULT 7,
  `description` TEXT NULL,
  `enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `last_run_at` VARCHAR(30) NULL DEFAULT NULL,
  `last_run_status` VARCHAR(255) NULL DEFAULT NULL,
  `last_archive_name` VARCHAR(255) NULL DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `backup_logs` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `operation` ENUM('backup', 'restore') NOT NULL DEFAULT 'backup',
  `trigger_type` ENUM('manual', 'scheduled') NOT NULL DEFAULT 'manual',
  `status` ENUM('success', 'failed') NOT NULL DEFAULT 'success',
  `archive_name` VARCHAR(255) NOT NULL DEFAULT '',
  `archive_size` BIGINT(20) NOT NULL DEFAULT 0,
  `web_files_count` INT(11) NOT NULL DEFAULT 0,
  `sql_tables_count` INT(11) NOT NULL DEFAULT 0,
  `sql_source` VARCHAR(32) NOT NULL DEFAULT 'mysql',
  `actor_name` VARCHAR(255) NULL DEFAULT NULL,
  `detail` TEXT NULL,
  `created_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `idx_backup_logs_created` (`created_at`, `id`),
  INDEX `idx_backup_logs_op_status` (`operation`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `server_file_maintenance_logs` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `action_type` ENUM('scan', 'deduplicate', 'delete_unused') NOT NULL DEFAULT 'scan',
  `scope` VARCHAR(32) NOT NULL DEFAULT 'uploads',
  `scanned_files` INT(11) NOT NULL DEFAULT 0,
  `duplicate_groups` INT(11) NOT NULL DEFAULT 0,
  `duplicate_extra_files` INT(11) NOT NULL DEFAULT 0,
  `unused_uploads` INT(11) NOT NULL DEFAULT 0,
  `deleted_count` INT(11) NOT NULL DEFAULT 0,
  `reclaimed_bytes` BIGINT(20) NOT NULL DEFAULT 0,
  `relinked_refs` INT(11) NOT NULL DEFAULT 0,
  `actor_username` VARCHAR(120) NULL DEFAULT NULL,
  `actor_name` VARCHAR(255) NULL DEFAULT NULL,
  `detail` TEXT NULL,
  `created_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `idx_sfm_logs_created` (`created_at`, `id`),
  INDEX `idx_sfm_logs_action` (`action_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `thai_holidays` (
  `holiday_date` DATE NOT NULL,
  `holiday_name` VARCHAR(255) NOT NULL,
  `holiday_type` VARCHAR(50) NOT NULL DEFAULT 'public',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`holiday_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `compact_custom_tasks` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `date` VARCHAR(20) NOT NULL,
  `time_display` VARCHAR(50) NOT NULL DEFAULT '',
  `title` TEXT NOT NULL,
  `operator` VARCHAR(255) NULL DEFAULT NULL,
  `location` VARCHAR(255) NULL DEFAULT NULL,
  `action` TEXT NULL,
  `note` TEXT NULL,
  `created_by` VARCHAR(150) NULL DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_compact_custom_tasks_date` (`date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `compact_event_additions` (
  `event_id` INT(11) NOT NULL,
  `sub_items_json` LONGTEXT NOT NULL,
  `operator_override` VARCHAR(500) NULL DEFAULT NULL,
  `note_override` TEXT NULL,
  `updated_by` VARCHAR(150) NULL DEFAULT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`event_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `legal_documents` (
  `doc_key` VARCHAR(32) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `subtitle` VARCHAR(255) NULL DEFAULT NULL,
  `version` VARCHAR(32) NOT NULL DEFAULT '1.0',
  `effective_date` VARCHAR(20) NOT NULL,
  `summary` TEXT NULL,
  `contact_org` VARCHAR(255) NULL DEFAULT NULL,
  `contact_email` VARCHAR(255) NULL DEFAULT NULL,
  `contact_phone` VARCHAR(120) NULL DEFAULT NULL,
  `contact_address` VARCHAR(500) NULL DEFAULT NULL,
  `sections_json` LONGTEXT NOT NULL,
  `updated_by` VARCHAR(150) NULL DEFAULT NULL,
  `updated_at` VARCHAR(30) NULL DEFAULT NULL,
  PRIMARY KEY (`doc_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_notification_states` (
  `username` VARCHAR(120) NOT NULL,
  `read_ids_json` LONGTEXT NOT NULL,
  `dismissed_ids_json` LONGTEXT NOT NULL,
  `prefs_json` TEXT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `api_clients` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  `description` TEXT NULL,
  `contact_email` VARCHAR(255) NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` VARCHAR(30) NULL,
  `updated_at` VARCHAR(30) NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `api_keys` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `client_id` INT(11) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `key_prefix` VARCHAR(50) NOT NULL,
  `key_hash` VARCHAR(64) NOT NULL,
  `key_encrypted` TEXT NULL,
  `scopes_json` LONGTEXT NOT NULL,
  `ip_allowlist_json` TEXT NULL,
  `rate_limit_rpm` INT(11) NOT NULL DEFAULT 60,
  `expires_at` VARCHAR(30) NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `last_used_at` VARCHAR(30) NULL,
  `created_at` VARCHAR(30) NULL,
  `updated_at` VARCHAR(30) NULL,
  PRIMARY KEY (`id`),
  INDEX `idx_api_keys_hash` (`key_hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `api_usage_logs` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `api_key_id` INT(11) NULL,
  `client_id` INT(11) NULL,
  `api_app_name` VARCHAR(255) NULL,
  `timestamp` VARCHAR(30) NOT NULL,
  `endpoint` VARCHAR(255) NOT NULL,
  `method` VARCHAR(10) NOT NULL,
  `status_code` INT(11) NOT NULL,
  `response_time_ms` INT(11) NOT NULL,
  `ip_address` VARCHAR(50) NOT NULL,
  `error_details` TEXT NULL,
  PRIMARY KEY (`id`),
  INDEX `idx_api_usage_timestamp` (`timestamp`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `api_webhooks` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  `url` TEXT NOT NULL,
  `secret` VARCHAR(128) NOT NULL,
  `events_json` TEXT NOT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `retry_count` INT(11) NOT NULL DEFAULT 3,
  `created_at` VARCHAR(30) NULL,
  `updated_at` VARCHAR(30) NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `api_webhook_logs` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `webhook_id` INT(11) NOT NULL,
  `event_type` VARCHAR(100) NOT NULL,
  `payload` LONGTEXT NOT NULL,
  `status_code` INT(11) NOT NULL,
  `response_body` TEXT NULL,
  `duration_ms` INT(11) NOT NULL,
  `success` TINYINT(1) NOT NULL,
  `attempt` INT(11) NOT NULL,
  `created_at` VARCHAR(30) NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- SECTION C: Saraban Subsystem Tables (saraban_users avoids users collision)
-- ============================================================================

CREATE TABLE IF NOT EXISTS saraban_users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(255) UNIQUE NOT NULL,
  password VARCHAR(255) NOT NULL,
  firstName VARCHAR(255),
  lastName VARCHAR(255),
  position VARCHAR(255),
  department VARCHAR(255),
  role VARCHAR(50) DEFAULT 'user',
  avatar VARCHAR(1000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS settings (
  id INT AUTO_INCREMENT PRIMARY KEY,
  currentYear INT DEFAULT 2569,
  startSequence INT DEFAULT 1,
  orgName VARCHAR(255),
  headerOrgName VARCHAR(255),
  logoUrl TEXT,
  garuda15Url TEXT,
  garuda30Url TEXT,
  faviconUrl TEXT,
  footerText VARCHAR(255),
  geminiApiKey TEXT,
  smtpHost VARCHAR(255),
  smtpPort INT,
  smtpUser VARCHAR(255),
  smtpPassword VARCHAR(255),
  smtpFrom VARCHAR(255)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS departments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  description TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS positions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  description TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS folders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(500) NOT NULL,
  description TEXT,
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inbox_documents (
  id VARCHAR(255) PRIMARY KEY,
  receiveNumber VARCHAR(255),
  year VARCHAR(50),
  docNumber VARCHAR(255),
  date VARCHAR(255),
  priority VARCHAR(50),
  title TEXT,
  fromDept TEXT,
  toDept TEXT,
  department VARCHAR(255),
  assignee VARCHAR(255),
  note LONGTEXT,
  content LONGTEXT,
  registerDate VARCHAR(255),
  folderId INT,
  status VARCHAR(50) DEFAULT 'ลงทะเบียน',
  attachments LONGTEXT,
  forwardedTo TEXT,
  forwardedBy VARCHAR(255),
  forwardedAt VARCHAR(255),
  forwardNote TEXT,
  isCentral INT DEFAULT 1,
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS circular_documents (
  id VARCHAR(255) PRIMARY KEY,
  receiveNumber VARCHAR(255),
  year VARCHAR(50),
  docNumber VARCHAR(255),
  date VARCHAR(255),
  priority VARCHAR(50),
  secrecy VARCHAR(50) DEFAULT "ปกติ",
  title TEXT,
  fromDept TEXT,
  toDept TEXT,
  department VARCHAR(255),
  assignee VARCHAR(255),
  note LONGTEXT,
  content LONGTEXT,
  registerDate VARCHAR(255),
  folderId INT,
  status VARCHAR(50) DEFAULT "ลงทะเบียน",
  attachments LONGTEXT,
  forwardedTo TEXT,
  forwardedBy VARCHAR(255),
  forwardedAt VARCHAR(255),
  forwardNote TEXT,
  isCentral INT DEFAULT 1,
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS outbox_documents (
  id VARCHAR(255) PRIMARY KEY,
  receiveNumber VARCHAR(255),
  year VARCHAR(50),
  docNumber VARCHAR(255),
  date VARCHAR(255),
  priority VARCHAR(50),
  title TEXT,
  fromDept TEXT,
  toDept TEXT,
  department VARCHAR(255),
  assignee VARCHAR(255),
  note LONGTEXT,
  content LONGTEXT,
  registerDate VARCHAR(255),
  folderId INT,
  status VARCHAR(50) DEFAULT 'ลงทะเบียน',
  attachments LONGTEXT,
  forwardedTo TEXT,
  forwardedBy VARCHAR(255),
  forwardedAt VARCHAR(255),
  forwardNote TEXT,
  isCentral INT DEFAULT 1,
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS internal_documents (
  id VARCHAR(255) PRIMARY KEY,
  receiveNumber VARCHAR(255),
  year VARCHAR(50),
  docNumber VARCHAR(255),
  date VARCHAR(255),
  priority VARCHAR(50),
  title TEXT,
  fromDept TEXT,
  toDept TEXT,
  department VARCHAR(255),
  assignee VARCHAR(255),
  note LONGTEXT,
  content LONGTEXT,
  registerDate VARCHAR(255),
  folderId INT,
  status VARCHAR(50) DEFAULT 'ลงทะเบียน',
  attachments LONGTEXT,
  forwardedTo TEXT,
  forwardedBy VARCHAR(255),
  forwardedAt VARCHAR(255),
  forwardNote TEXT,
  isCentral INT DEFAULT 1,
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_documents (
  id VARCHAR(255) PRIMARY KEY,
  category VARCHAR(50), -- 'order' (คำสั่ง), 'announcement' (ประกาศ), 'circular' (หนังสือเวียน)
  docNumber VARCHAR(255),
  year VARCHAR(50),
  date VARCHAR(255),
  title TEXT,
  department VARCHAR(255),
  assignee VARCHAR(255),
  note LONGTEXT,
  content LONGTEXT,
  registerDate VARCHAR(255),
  folderId INT,
  status VARCHAR(50) DEFAULT 'ลงทะเบียน',
  attachments LONGTEXT,
  forwardedTo TEXT,
  forwardedBy VARCHAR(255),
  forwardedAt VARCHAR(255),
  forwardNote TEXT,
  isCentral INT DEFAULT 1,
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS numbering_rules (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ruleName VARCHAR(255) NOT NULL,
  department VARCHAR(255),
  divisionCode VARCHAR(50),
  docType VARCHAR(100),
  prefixPattern VARCHAR(100),
  suffixPattern VARCHAR(100),
  numberFormat VARCHAR(100),
  runningScope VARCHAR(50),
  currentSeq INT DEFAULT 1,
  startSeq INT DEFAULT 1,
  resetFrequency VARCHAR(50),
  isActive TINYINT(1) DEFAULT 1,
  description TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS file_codes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(50) NOT NULL,
  name VARCHAR(255) NOT NULL,
  department VARCHAR(255),
  description TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS reserved_numbers (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ruleId INT,
  docType VARCHAR(100),
  department VARCHAR(255),
  numberString VARCHAR(100),
  seqNumber INT,
  year VARCHAR(20),
  type VARCHAR(50),
  status VARCHAR(50),
  reservedBy VARCHAR(255),
  reservedFor TEXT,
  expiresAt VARCHAR(50),
  usedAt VARCHAR(50),
  usedForDocId VARCHAR(100),
  createdAt VARCHAR(50)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS scheduled_reservations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  department VARCHAR(255),
  docType VARCHAR(100),
  prefix VARCHAR(100),
  count INT DEFAULT 1,
  scheduleType VARCHAR(50) DEFAULT 'daily',
  scheduledTime VARCHAR(20) DEFAULT '18:00',
  reservedFor TEXT,
  reservedBy VARCHAR(255),
  isActive TINYINT(1) DEFAULT 1,
  lastRunAt VARCHAR(50),
  nextRunAt VARCHAR(50),
  createdAt VARCHAR(50)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS department_receives (
  id INT AUTO_INCREMENT PRIMARY KEY,
  docId VARCHAR(255) NOT NULL,
  department VARCHAR(255) NOT NULL,
  receiveNumber INT NOT NULL,
  year VARCHAR(50) NOT NULL,
  receivedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  receivedBy VARCHAR(255),
  UNIQUE KEY unique_doc_dept (docId, department)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS document_tracking (
  id INT AUTO_INCREMENT PRIMARY KEY,
  docId VARCHAR(255) NOT NULL,
  docType VARCHAR(50) NOT NULL, -- 'inbox', 'outbox', 'internal', 'admin', 'memo', 'certificate'
  status VARCHAR(100) NOT NULL,
  comments TEXT,
  updatedBy VARCHAR(255),
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS system_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  action VARCHAR(100) NOT NULL,
  details TEXT,
  username VARCHAR(255) DEFAULT 'System',
  ipAddress VARCHAR(100),
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS project_summaries (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(500) NOT NULL,
  year VARCHAR(50),
  type VARCHAR(100),
  owner VARCHAR(255),
  dateStart VARCHAR(100),
  dateEnd VARCHAR(100),
  venue VARCHAR(255),
  budget DECIMAL(15,2) DEFAULT 0,
  budgetPlan DECIMAL(15,2) DEFAULT 0,
  target VARCHAR(255),
  participants INT DEFAULT 0,
  grade VARCHAR(255),
  speaker VARCHAR(255),
  objectives TEXT,
  activities TEXT,
  resultQty TEXT,
  resultQl TEXT,
  problems TEXT,
  suggestions TEXT,
  success VARCHAR(100),
  satisfaction VARCHAR(100),
  policy VARCHAR(255),
  html LONGTEXT,
  createdBy VARCHAR(255),
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS infographics (
  id VARCHAR(36) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  data LONGTEXT,
  thumbnail LONGTEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS changelogs (
  id VARCHAR(100) PRIMARY KEY,
  version VARCHAR(50) NOT NULL,
  title VARCHAR(255) NOT NULL,
  releaseDate VARCHAR(50) NOT NULL,
  type VARCHAR(50) DEFAULT 'minor',
  summary TEXT,
  changes LONGTEXT,
  images LONGTEXT,
  author VARCHAR(255),
  isLatest TINYINT(1) DEFAULT 0,
  isPublished TINYINT(1) DEFAULT 1,
  createdAt VARCHAR(50),
  updatedAt VARCHAR(50)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS document_versions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  docId VARCHAR(255) NOT NULL,
  versionNumber INT NOT NULL,
  content LONGTEXT,
  changeSummary TEXT,
  modifiedBy VARCHAR(255),
  modifiedAt VARCHAR(100),
  isCurrent TINYINT(1) DEFAULT 0,
  INDEX idx_dv_docId (docId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS announcements (
  id INT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(500) NOT NULL,
  content LONGTEXT,
  author VARCHAR(255),
  priority VARCHAR(50) DEFAULT 'normal',
  isActive TINYINT(1) DEFAULT 1,
  createdAt VARCHAR(100),
  updatedAt VARCHAR(100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_activity (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(255) NOT NULL,
  action VARCHAR(255) NOT NULL,
  details TEXT,
  module VARCHAR(100),
  ipAddress VARCHAR(100),
  createdAt VARCHAR(100),
  INDEX idx_ua_username (username),
  INDEX idx_ua_action (action)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS custom_doc_numbers (
  id INT AUTO_INCREMENT PRIMARY KEY,
  docId VARCHAR(255) NOT NULL,
  customNumber VARCHAR(255),
  year VARCHAR(50),
  department VARCHAR(255),
  createdAt VARCHAR(100),
  UNIQUE KEY unique_custom_doc (docId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS system_backups (
  id INT AUTO_INCREMENT PRIMARY KEY,
  fileName VARCHAR(255) NOT NULL,
  fileSize BIGINT NOT NULL,
  backupType VARCHAR(50) NOT NULL,
  createdAt VARCHAR(50) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS scheduled_backups (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  scheduleType VARCHAR(50) DEFAULT 'daily',
  scheduledTime VARCHAR(20) DEFAULT '00:00',
  weeklyDay VARCHAR(20) DEFAULT 'monday',
  intervalHours INT DEFAULT 24,
  backupScope VARCHAR(50) DEFAULT 'full',
  retentionDays INT DEFAULT 7,
  isActive TINYINT(1) DEFAULT 1,
  lastRunAt VARCHAR(50),
  lastStatus VARCHAR(50) DEFAULT 'idle',
  lastFilename VARCHAR(255),
  lastFileSize BIGINT DEFAULT 0,
  description TEXT,
  createdBy VARCHAR(255) DEFAULT 'ผู้ดูแลระบบ',
  createdAt VARCHAR(50),
  nextRunAt VARCHAR(50)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS role_permissions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  role VARCHAR(50) NOT NULL,
  permission_key VARCHAR(100) NOT NULL,
  is_allowed TINYINT(1) DEFAULT 0,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY unique_role_perm (role, permission_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS organizations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  code VARCHAR(100),
  address TEXT,
  phone VARCHAR(100),
  email VARCHAR(255),
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS recycle_bin (
  id INT AUTO_INCREMENT PRIMARY KEY,
  docId VARCHAR(255) NOT NULL,
  docType VARCHAR(100) NOT NULL,
  title VARCHAR(500) NOT NULL,
  docNumber VARCHAR(255),
  deletedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  deletedBy VARCHAR(255),
  originalData LONGTEXT NOT NULL,
  INDEX idx_recycle_doc_id (docId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_favorites (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(255) NOT NULL,
  docId VARCHAR(255) NOT NULL,
  docType VARCHAR(100) NOT NULL,
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY unique_user_fav (username, docId),
  INDEX idx_fav_user (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS document_reads (
  id INT AUTO_INCREMENT PRIMARY KEY,
  docId VARCHAR(255) NOT NULL,
  docType VARCHAR(100) NOT NULL,
  username VARCHAR(255) NOT NULL,
  fullName VARCHAR(255) NOT NULL,
  status VARCHAR(50) NOT NULL,
  readAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY unique_doc_user (docId, username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS site_visitors (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ipAddress VARCHAR(100),
  userAgent TEXT,
  visitedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_visitors_ip_time (ipAddress, visitedAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS surveys (
  id VARCHAR(100) PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  description TEXT DEFAULT NULL,
  category VARCHAR(100) DEFAULT 'satisfaction',
  category_label VARCHAR(100) DEFAULT 'ความพึงพอใจ',
  department VARCHAR(255) DEFAULT '',
  creator_id VARCHAR(100) DEFAULT 'admin',
  creator_name VARCHAR(255) DEFAULT 'ผู้ดูแลระบบ',
  status VARCHAR(50) DEFAULT 'published',
  settings LONGTEXT,
  questions LONGTEXT,
  view_count INT DEFAULT 0,
  response_count INT DEFAULT 0,
  created_at VARCHAR(50),
  updated_at VARCHAR(50),
  INDEX idx_category (category),
  INDEX idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS survey_responses (
  id VARCHAR(100) PRIMARY KEY,
  survey_id VARCHAR(100) NOT NULL,
  survey_title VARCHAR(255) DEFAULT NULL,
  respondent_name VARCHAR(255) DEFAULT NULL,
  respondent_department VARCHAR(255) DEFAULT NULL,
  respondent_position VARCHAR(255) DEFAULT NULL,
  respondent_phone VARCHAR(50) DEFAULT NULL,
  respondent_email VARCHAR(255) DEFAULT NULL,
  respondent_ip VARCHAR(100) DEFAULT NULL,
  device_info VARCHAR(255) DEFAULT NULL,
  time_spent_seconds INT DEFAULT 0,
  total_score DECIMAL(10,2) DEFAULT NULL,
  answers LONGTEXT,
  submitted_at VARCHAR(50),
  INDEX idx_survey_id (survey_id),
  INDEX idx_submitted_at (submitted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workflow_templates (
  id VARCHAR(255) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  description TEXT,
  category VARCHAR(100),
  defaultPriority VARCHAR(50),
  steps JSON,
  createdAt VARCHAR(100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workflow_instances (
  id VARCHAR(255) PRIMARY KEY,
  docId VARCHAR(255),
  docTitle TEXT,
  docNumber VARCHAR(255),
  docType VARCHAR(100),
  templateId VARCHAR(255),
  templateName VARCHAR(255),
  currentStepIndex INT DEFAULT 0,
  status VARCHAR(50) DEFAULT 'active',
  startedAt VARCHAR(100),
  dueAt VARCHAR(100),
  completedAt VARCHAR(100),
  department VARCHAR(255),
  assignee VARCHAR(255),
  priority VARCHAR(50),
  steps JSON,
  slaStatus VARCHAR(50) DEFAULT 'NORMAL',
  lastEscalatedAt VARCHAR(100),
  escalationsCount INT DEFAULT 0,
  INDEX idx_wf_status (status),
  INDEX idx_wf_docId (docId),
  INDEX idx_wf_dept (department)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS smart_update_config (
  config_key VARCHAR(64) PRIMARY KEY,
  config_json LONGTEXT NOT NULL,
  updated_by VARCHAR(100) DEFAULT 'system',
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS smart_update_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  category VARCHAR(32) NOT NULL DEFAULT 'update',
  level VARCHAR(16) NOT NULL DEFAULT 'info',
  action VARCHAR(100) NOT NULL,
  actor VARCHAR(100) NOT NULL DEFAULT 'system',
  release_id VARCHAR(120) NULL,
  version VARCHAR(64) NULL,
  detail TEXT NOT NULL,
  meta_json LONGTEXT NULL,
  created_at_text VARCHAR(64) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_su_logs_cat_created (category, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS smart_update_manifests (
  release_id VARCHAR(120) PRIMARY KEY,
  version VARCHAR(64) NOT NULL,
  scope VARCHAR(32) NOT NULL DEFAULT 'all',
  description TEXT NULL,
  files_count INT NOT NULL DEFAULT 0,
  signature VARCHAR(255) NULL,
  manifest_json LONGTEXT NOT NULL,
  created_at_text VARCHAR(64) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_su_manifests_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS smart_update_backups (
  backup_id VARCHAR(120) PRIMARY KEY,
  file_name VARCHAR(255) NOT NULL,
  scope_tag VARCHAR(64) NOT NULL,
  size_bytes BIGINT NOT NULL DEFAULT 0,
  files_count INT NOT NULL DEFAULT 0,
  sha256 VARCHAR(128) NOT NULL DEFAULT '',
  note TEXT NULL,
  created_at_text VARCHAR(64) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_su_backups_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(64) PRIMARY KEY,
  description VARCHAR(255),
  appliedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
