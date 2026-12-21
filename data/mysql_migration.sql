-- ============================================================================
-- สคริปต์ปรับปรุงโครงสร้างฐานข้อมูล MySQL / MariaDB (dpmpry_edms — EDMS Unified Database)
-- รองรับ:
--   1. แยกข้อมูลบุคลากร (responsible_persons) ออกจากสถานะการปฏิบัติราชการ
--   2. แยกย่อยสถานะการปฏิบัติราชการระหว่าง "การลา" (person_leaves) และ "ไปราชการ" (official_travels)
--   3. รองรับการบันทึกไปราชการแบบเลือกบุคลากรหลายคนพร้อมกัน (official_travel_members)
--   4. รองรับคิวตั้งเวลาส่งสรุป LINE 24 ชั่วโมง (line_schedules), Flex (line_flex_config), LINE Reply (line_reply_config)
--   5. รองรับการบันทึกความเคลื่อนไหวการซิงค์ Google Calendar ↔ MySQL (sync_activity_logs), ประวัติส่ง LINE (line_logs),
--      Target ID จาก Webhook (line_discovered_targets), ประวัติการใช้งานระบบ (audit_logs) และสิทธิ์/ตั้งค่า (app_settings)
-- ใช้ได้กับ MariaDB 10.2+ และ Oracle MySQL 5.7 / 8.0+ (สคริปต์ออกแบบให้รันซ้ำได้อย่างปลอดภัย)
-- ============================================================================

-- 0. Helper Stored Procedure สำหรับเพิ่มคอลัมน์ / ดัชนีแบบ Idempotent ทั้ง MySQL และ MariaDB
DROP PROCEDURE IF EXISTS `__dpm_add_col_if_missing`;
DELIMITER $$
CREATE PROCEDURE `__dpm_add_col_if_missing`(
  IN p_table VARCHAR(64),
  IN p_column VARCHAR(64),
  IN p_definition TEXT
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table AND COLUMN_NAME = p_column
  ) THEN
    SET @ddl = CONCAT('ALTER TABLE `', p_table, '` ADD COLUMN `', p_column, '` ', p_definition);
    PREPARE stmt FROM @ddl;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END IF;
END$$
DELIMITER ;

DROP PROCEDURE IF EXISTS `__dpm_add_idx_if_missing`;
DELIMITER $$
CREATE PROCEDURE `__dpm_add_idx_if_missing`(
  IN p_table VARCHAR(64),
  IN p_index VARCHAR(64),
  IN p_cols VARCHAR(255)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_table AND INDEX_NAME = p_index
  ) THEN
    SET @ddl = CONCAT('CREATE INDEX `', p_index, '` ON `', p_table, '` (', p_cols, ')');
    PREPARE stmt FROM @ddl;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END IF;
END$$
DELIMITER ;

-- 1. ปรับปรุงตารางข้อมูลบุคลากร (responsible_persons) และผู้ใช้งาน (users)
CALL `__dpm_add_col_if_missing`('responsible_persons', 'first_name', 'VARCHAR(150) NULL DEFAULT NULL AFTER `name`');
CALL `__dpm_add_col_if_missing`('responsible_persons', 'last_name', 'VARCHAR(150) NULL DEFAULT NULL AFTER `first_name`');
CALL `__dpm_add_col_if_missing`('responsible_persons', 'full_name', 'VARCHAR(255) NULL DEFAULT NULL AFTER `last_name`');
CALL `__dpm_add_col_if_missing`('responsible_persons', 'nickname', 'VARCHAR(120) NULL DEFAULT NULL AFTER `full_name`');
CALL `__dpm_add_col_if_missing`('responsible_persons', 'position', 'VARCHAR(255) NULL DEFAULT NULL AFTER `nickname`');
CALL `__dpm_add_col_if_missing`('responsible_persons', 'acting_position', 'VARCHAR(255) NULL DEFAULT NULL AFTER `position`');
CALL `__dpm_add_col_if_missing`('responsible_persons', 'acting_group', 'INT(11) NULL DEFAULT NULL AFTER `acting_position`');
CALL `__dpm_add_col_if_missing`('responsible_persons', 'is_transferred', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER `acting_group`');
CALL `__dpm_add_col_if_missing`('responsible_persons', 'transfer_date', 'DATE NULL DEFAULT NULL AFTER `is_transferred`');
CALL `__dpm_add_col_if_missing`('responsible_persons', 'transfer_location', 'VARCHAR(255) NULL DEFAULT NULL AFTER `transfer_date`');
CALL `__dpm_add_col_if_missing`('responsible_persons', 'transfer_note', 'TEXT NULL AFTER `transfer_location`');
CALL `__dpm_add_col_if_missing`('responsible_persons', 'transfer_file_name', 'VARCHAR(255) NULL DEFAULT NULL AFTER `transfer_note`');
CALL `__dpm_add_col_if_missing`('responsible_persons', 'phone', 'VARCHAR(50) NULL DEFAULT NULL AFTER `email`');
CALL `__dpm_add_col_if_missing`('responsible_persons', 'profile_image', 'LONGTEXT NULL AFTER `phone`');
CALL `__dpm_add_col_if_missing`('responsible_persons', 'line_target_id', 'VARCHAR(255) NULL DEFAULT NULL AFTER `profile_image`');
CALL `__dpm_add_col_if_missing`('responsible_persons', 'status_category', "ENUM('normal', 'leave', 'travel') NOT NULL DEFAULT 'normal' AFTER `observance`");

ALTER TABLE `responsible_persons`
  MODIFY COLUMN `leave_type` VARCHAR(120) NULL DEFAULT NULL;

ALTER TABLE `users`
  MODIFY COLUMN `role` ENUM('admin', 'editor', 'user') NOT NULL DEFAULT 'user';

CALL `__dpm_add_col_if_missing`('users', 'nickname', 'VARCHAR(120) NULL DEFAULT NULL');
CALL `__dpm_add_col_if_missing`('users', 'profile_image', 'LONGTEXT NULL');
CALL `__dpm_add_col_if_missing`('users', 'person_id', 'INT(11) NULL DEFAULT NULL');
CALL `__dpm_add_col_if_missing`('users', 'department', 'VARCHAR(255) NULL DEFAULT NULL');
CALL `__dpm_add_col_if_missing`('users', 'ceremonial_team', 'VARCHAR(255) NULL DEFAULT NULL');
CALL `__dpm_add_col_if_missing`('users', 'remember_token', 'VARCHAR(255) NULL DEFAULT NULL');
CALL `__dpm_add_col_if_missing`('users', 'remember_token_expires', 'DATETIME NULL DEFAULT NULL');
CALL `__dpm_add_col_if_missing`('users', 'reset_token', 'VARCHAR(255) NULL DEFAULT NULL');
CALL `__dpm_add_col_if_missing`('users', 'reset_token_expires', 'DATETIME NULL DEFAULT NULL');
CALL `__dpm_add_col_if_missing`('users', 'reset_otp_attempts', 'INT(11) NOT NULL DEFAULT 0');
CALL `__dpm_add_col_if_missing`('users', 'reset_otp_last_sent_at', 'DATETIME NULL DEFAULT NULL');
CALL `__dpm_add_col_if_missing`('users', 'report_compact_only', 'TINYINT(1) NOT NULL DEFAULT 0');
CALL `__dpm_add_col_if_missing`('users', 'totp_enabled', 'TINYINT(1) NOT NULL DEFAULT 0');
CALL `__dpm_add_col_if_missing`('users', 'totp_secret', 'TEXT NULL DEFAULT NULL');
CALL `__dpm_add_col_if_missing`('users', 'totp_verified_at', 'DATETIME NULL DEFAULT NULL');
CALL `__dpm_add_col_if_missing`('users', 'totp_backup_codes', 'LONGTEXT NULL DEFAULT NULL');
CALL `__dpm_add_col_if_missing`('users', 'totp_last_used_step', 'BIGINT NULL DEFAULT NULL');

-- ปรับปรุงข้อมูล status_category ย้อนหลังจากข้อมูล leave_type เดิม
UPDATE `responsible_persons`
SET `status_category` = CASE
  WHEN `leave_type` IS NULL OR TRIM(`leave_type`) = '' THEN 'normal'
  WHEN `leave_type` LIKE '%ราชการ%' OR `leave_type` LIKE '%อบรม%' OR `leave_type` LIKE '%สัมมนา%' OR `leave_type` LIKE '%ดูงาน%' OR `leave_type` LIKE '%นอกสถานที่%' THEN 'travel'
  ELSE 'leave'
END;

-- 2. ตารางข้อมูลการลา (แยกจากทะเบียนบุคลากรและไปราชการ)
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

-- 3. ตารางข้อมูลไปราชการ (รองรับการบันทึก 1 ภารกิจต่อบุคลากรหลายคน)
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
CALL `__dpm_add_col_if_missing`('official_travels', 'source_event_id', 'INT(11) NULL DEFAULT NULL');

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

-- 4. ย้ายข้อมูลการลาและไปราชการที่มีอยู่เดิมใน responsible_persons เข้าสู่ตารางแยก (ถ้ายังไม่มีในตารางใหม่)
INSERT INTO `person_leaves` (`person_id`, `leave_type`, `location`, `start_datetime`, `end_datetime`, `details`)
SELECT p.`id`, p.`leave_type`, p.`location`, p.`start_datetime`, p.`end_datetime`, p.`details`
FROM `responsible_persons` p
WHERE p.`status_category` = 'leave'
  AND p.`leave_type` IS NOT NULL
  AND p.`start_datetime` IS NOT NULL
  AND p.`end_datetime` IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM `person_leaves` pl
    WHERE pl.`person_id` = p.`id`
      AND pl.`start_datetime` = p.`start_datetime`
      AND pl.`end_datetime` = p.`end_datetime`
  );

-- 5. ตารางคิวตั้งเวลาส่งสรุปงาน LINE OA อัตโนมัติ (24 ชั่วโมง)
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

-- 6. ตารางตั้งค่ารูปแบบ LINE Flex Message (ปรับแต่งอิสระ)
CREATE TABLE IF NOT EXISTS `line_flex_config` (
  `id` INT(11) NOT NULL PRIMARY KEY DEFAULT 1,
  `config_json` LONGTEXT NOT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. ตารางตัวเลือกตำแหน่งบุคลากร (position_options)
CREATE TABLE IF NOT EXISTS `position_options` (
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  `sort_order` INT(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_position_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO `position_options` (`name`, `sort_order`) VALUES
  ('หัวหน้าสำนักงานป้องกันและบรรเทาสาธารณภัย', 1),
  ('หัวหน้ากลุ่มงานยุทธศาสตร์และการจัดการ', 2),
  ('หัวหน้าฝ่ายป้องกันและปฏิบัติการ', 3),
  ('หัวหน้าฝ่ายสงเคราะห์ผู้ประสบภัย', 4),
  ('นักวิเคราะห์นโยบายและแผนชำนาญการ', 5),
  ('นักวิเคราะห์นโยบายและแผนปฏิบัติการ', 6),
  ('พนักงานป้องกันและบรรเทาสาธารณภัย', 7),
  ('พนักงานวิเคราะห์นโยบายและแผน', 8),
  ('พนักงานประจำสำนักงาน', 9);

-- ป้องกัน MySQL AUTO_INCREMENT แปลง id=0 เป็นแถวใหม่ซ้ำทุกครั้งที่รันสคริปต์
SET @__dpm_prev_sql_mode = @@SESSION.sql_mode;
SET SESSION sql_mode = CONCAT_WS(',', NULLIF(@@SESSION.sql_mode, ''), 'NO_AUTO_VALUE_ON_ZERO');
INSERT IGNORE INTO `group_options` (`id`, `group_name`)
SELECT 0, 'ผู้บริหาร'
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `group_options` WHERE `id` = 0);
SET SESSION sql_mode = @__dpm_prev_sql_mode;
DELETE FROM `group_options`
WHERE `group_name` = 'ผู้บริหาร'
  AND `id` <> 0
  AND `id` NOT IN (SELECT DISTINCT `group` FROM `responsible_persons` WHERE `group` IS NOT NULL)
  AND `id` NOT IN (SELECT DISTINCT `acting_group` FROM `responsible_persons` WHERE `acting_group` IS NOT NULL);

-- 8. ตารางชุดพิธี (ceremonial_teams)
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

-- 9. ตารางตั้งค่าตอบกลับข้อความอัตโนมัติ LINE Reply (line_reply_config)
CREATE TABLE IF NOT EXISTS `line_reply_config` (
  `id` INT(11) NOT NULL PRIMARY KEY DEFAULT 1,
  `config_json` LONGTEXT NOT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. ตารางตั้งค่าการเชื่อมต่อ Google Calendar & LINE OA (integration_settings)
CREATE TABLE IF NOT EXISTS `integration_settings` (
  `id` INT(11) NOT NULL PRIMARY KEY DEFAULT 1,
  `settings_json` LONGTEXT NOT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. ตารางประวัติความเคลื่อนไหวการซิงค์ Google Calendar ↔ MySQL (sync_activity_logs)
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

-- 12. ตารางประวัติการส่งข้อความ LINE (line_logs)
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

-- 13. ตาราง Target ID (ห้อง/กลุ่ม/ผู้ใช้) ที่ตรวจพบจาก LINE Webhook (line_discovered_targets)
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

-- 14. ตารางบันทึกประวัติการใช้งานระบบ (audit_logs)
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

-- 15. ตารางตั้งค่าระบบและสิทธิ์บทบาท (app_settings)
CREATE TABLE IF NOT EXISTS `app_settings` (
  `config_key` VARCHAR(100) NOT NULL,
  `config_json` LONGTEXT NOT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`config_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 16. ตารางคิวตั้งเวลาสำรองข้อมูล 24 ชั่วโมง (backup_schedules)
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

-- 17. ตารางประวัติการสำรองและกู้คืนข้อมูล .tar (backup_logs)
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

-- 18. ตารางประวัติตรวจสอบและลบไฟล์ซ้ำในเซิร์ฟเวอร์ (server_file_maintenance_logs)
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

-- ค่าตั้งต้นระบบสำรองข้อมูล (.tar)
INSERT IGNORE INTO `app_settings` (`config_key`, `config_json`) VALUES (
  'backup_settings',
  '{"auto_backup_enabled":true,"default_retention_count":7,"include_uploads":true,"include_web_code":true,"include_sql_dump":true}'
);

INSERT INTO `backup_schedules` (`id`, `name`, `scope`, `frequency`, `weekday`, `time`, `retention_count`, `description`, `enabled`)
SELECT 1, 'สำรองข้อมูลระบบเต็มรูปแบบอัตโนมัติ (รายวัน)', 'full', 'daily', 0, '02:00', 7, 'สำรองไฟล์เว็บและระบบทั้งหมด (ยกเว้น node_modules) ไฟล์อัปโหลด และฐานข้อมูล MySQL (.sql) เป็นไฟล์ .tar อัตโนมัติเวลา 02:00 น. ทุกวัน', 1
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `backup_schedules`);

INSERT INTO `backup_schedules` (`id`, `name`, `scope`, `frequency`, `weekday`, `time`, `retention_count`, `description`, `enabled`)
SELECT 2, 'สำรองฐานข้อมูล MySQL (.sql) รายสัปดาห์', 'database_only', 'weekends', 0, '03:30', 10, 'สำรองไฟล์ .tar เฉพาะฐานข้อมูล MySQL (.sql) และข้อมูลตั้งค่าในวันหยุดสุดสัปดาห์', 0
FROM DUAL
WHERE (SELECT COUNT(*) FROM `backup_schedules`) < 2;

-- 19. ตารางวันหยุดนักขัตฤกษ์และวันหยุดราชการ (thai_holidays)
CREATE TABLE IF NOT EXISTS `thai_holidays` (
  `holiday_date` DATE NOT NULL,
  `holiday_name` VARCHAR(255) NOT NULL,
  `holiday_type` VARCHAR(50) NOT NULL DEFAULT 'public',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`holiday_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 20. รองรับถังขยะวาระงาน (Soft Delete) และข้อมูลใหม่เมื่อเลื่อนงาน ในตาราง events
CALL `__dpm_add_col_if_missing`('events', 'is_deleted', 'TINYINT(1) NOT NULL DEFAULT 0');
CALL `__dpm_add_col_if_missing`('events', 'deleted_at', 'DATETIME NULL DEFAULT NULL');
CALL `__dpm_add_col_if_missing`('events', 'postpone_location', 'VARCHAR(500) NULL DEFAULT NULL AFTER `postpone_file_name`');
CALL `__dpm_add_col_if_missing`('events', 'postpone_description', 'TEXT NULL AFTER `postpone_location`');
CALL `__dpm_add_col_if_missing`('events', 'postpone_chairman', 'VARCHAR(255) NULL DEFAULT NULL AFTER `postpone_description`');
CALL `__dpm_add_col_if_missing`('events', 'file_names', 'LONGTEXT NULL AFTER `file_name`');
CALL `__dpm_add_col_if_missing`('events', 'file_sizes', 'LONGTEXT NULL AFTER `file_size`');
CALL `__dpm_add_col_if_missing`('events', 'notified_1hour', 'TINYINT(1) NOT NULL DEFAULT 0');
CALL `__dpm_add_col_if_missing`('events', 'notified_tomorrow', 'TINYINT(1) NOT NULL DEFAULT 0');
CALL `__dpm_add_col_if_missing`('events', 'is_private', 'TINYINT(1) NOT NULL DEFAULT 0');
CALL `__dpm_add_col_if_missing`('events', 'cancelled_by', 'VARCHAR(120) NULL DEFAULT NULL');
CALL `__dpm_add_col_if_missing`('events', 'cancelled_at', 'DATETIME NULL DEFAULT NULL');

-- 21. ดัชนีเพิ่มประสิทธิภาพการคิวรีตาราง events (ลด Full Table Scan)
CALL `__dpm_add_idx_if_missing`('events', 'idx_events_deleted_date', '`is_deleted`, `date`');
CALL `__dpm_add_idx_if_missing`('events', 'idx_events_status_date', '`status`, `date`');
CALL `__dpm_add_idx_if_missing`('events', 'idx_events_updated', '`updated`');
CALL `__dpm_add_idx_if_missing`('events', 'idx_events_gcal_id', '`google_calendar_event_id`');

-- 22. ตารางวาระงานแบบย่อเพิ่มเติม (compact_custom_tasks / compact_event_additions) และเอกสารกฎหมาย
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

-- 23. ตารางบันทึกสถานะการอ่าน/ซ่อน และการตั้งค่าแจ้งเตือนรายผู้ใช้ (user_notification_states)
CREATE TABLE IF NOT EXISTS `user_notification_states` (
  `username` VARCHAR(120) NOT NULL,
  `read_ids_json` LONGTEXT NOT NULL,
  `dismissed_ids_json` LONGTEXT NOT NULL,
  `prefs_json` TEXT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 24. ตารางระบบจัดการ Enterprise API & Webhooks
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

DROP PROCEDURE IF EXISTS `__dpm_add_col_if_missing`;
DROP PROCEDURE IF EXISTS `__dpm_add_idx_if_missing`;
