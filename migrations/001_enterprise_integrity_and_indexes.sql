-- =====================================================================
-- Migration 001: Enterprise Integrity, Missing Tables & Indexes (UP)
-- Safe, non-destructive, idempotent. No DROP DATABASE / DROP TABLE.
-- =====================================================================

CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(64) PRIMARY KEY,
  description VARCHAR(255),
  appliedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Standardize infographics engine and collation for full Thai UTF-8 support
ALTER TABLE infographics
  ENGINE=InnoDB,
  CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Ensure missing runtime tables exist
CREATE TABLE IF NOT EXISTS role_permissions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  role VARCHAR(50) NOT NULL,
  permission_key VARCHAR(100) NOT NULL,
  is_allowed TINYINT(1) DEFAULT 0,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY unique_role_perm (role, permission_key)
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
  userId VARCHAR(255) NOT NULL,
  docId VARCHAR(255) NOT NULL,
  docType VARCHAR(50),
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY unique_user_fav (userId, docId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS document_reads (
  id INT AUTO_INCREMENT PRIMARY KEY,
  docId VARCHAR(255) NOT NULL,
  userId VARCHAR(255) NOT NULL,
  readAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY unique_doc_read (docId, userId)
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
  title VARCHAR(500) NOT NULL,
  description TEXT,
  category VARCHAR(100),
  status VARCHAR(50) DEFAULT 'published',
  department VARCHAR(255),
  settings LONGTEXT,
  questions LONGTEXT,
  view_count INT DEFAULT 0,
  response_count INT DEFAULT 0,
  createdBy VARCHAR(255),
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_surveys_status_cat (status, category)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS survey_responses (
  id VARCHAR(100) PRIMARY KEY,
  survey_id VARCHAR(100) NOT NULL,
  answers LONGTEXT NOT NULL,
  respondent_name VARCHAR(255),
  respondent_email VARCHAR(255),
  ip_address VARCHAR(100),
  submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_survey_resp_sid (survey_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workflow_templates (
  id VARCHAR(100) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  description TEXT,
  steps LONGTEXT,
  isActive TINYINT(1) DEFAULT 1,
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workflow_instances (
  id VARCHAR(100) PRIMARY KEY,
  templateId VARCHAR(100),
  docId VARCHAR(255) NOT NULL,
  docType VARCHAR(50),
  currentStep INT DEFAULT 0,
  status VARCHAR(50) DEFAULT 'in_progress',
  history LONGTEXT,
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_wf_doc (docId, docType),
  INDEX idx_wf_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Add targeted query-path indexes on document lookup columns
CREATE INDEX idx_inbox_folder ON inbox_documents(folderId);
CREATE INDEX idx_inbox_docnum ON inbox_documents(docNumber);
CREATE INDEX idx_outbox_folder ON outbox_documents(folderId);
CREATE INDEX idx_outbox_docnum ON outbox_documents(docNumber);
CREATE INDEX idx_internal_folder ON internal_documents(folderId);
CREATE INDEX idx_internal_docnum ON internal_documents(docNumber);
CREATE INDEX idx_circular_folder ON circular_documents(folderId);
CREATE INDEX idx_admin_dept ON admin_documents(department);
CREATE INDEX idx_admin_folder ON admin_documents(folderId);
CREATE INDEX idx_admin_docnum ON admin_documents(docNumber);
CREATE INDEX idx_reserved_status_year ON reserved_numbers(status, year);

INSERT INTO schema_migrations (version, description)
VALUES ('001', 'Enterprise integrity tables, utf8mb4 normalization, and query indexes')
ON DUPLICATE KEY UPDATE description = VALUES(description);
