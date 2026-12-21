-- =====================================================================
-- Migration 002: Smart Update Engine MySQL Persistence Tables (UP)
-- Safe, non-destructive, idempotent. No DROP DATABASE / DROP TABLE.
-- =====================================================================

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

INSERT IGNORE INTO role_permissions (role, permission_key, is_allowed) VALUES
  ('admin', 'manage_smart_updates', 1),
  ('moderator', 'manage_smart_updates', 0),
  ('user', 'manage_smart_updates', 0);

INSERT INTO schema_migrations (version, description)
VALUES ('002', 'Smart Update Engine MySQL tables (config, logs, manifests, backups)')
ON DUPLICATE KEY UPDATE description = VALUES(description);
