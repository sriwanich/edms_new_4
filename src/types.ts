export type UserRole = 'admin' | 'editor' | 'user';

export type PermissionLayerType = 'page' | 'feature';
export type PermissionRiskLevel = 'standard' | 'elevated' | 'critical';

export type PermissionKey =
  // Module 1: Home, Calendar, Cards & Live Board
  | 'page_home'
  | 'page_calendar'
  | 'export_calendar'
  | 'page_cards'
  | 'page_shows'
  | 'view_private_live_board'
  // Module 2: Dashboard, Stats & Reports
  | 'view_dashboard'
  | 'view_stats'
  | 'view_server_status'
  | 'clear_system_cache'
  | 'view_report'
  | 'view_report_compact'
  | 'edit_compact_report'
  | 'export_report'
  // Module 3: Events & Trash
  | 'view_manage_events'
  | 'create_event'
  | 'edit_event'
  | 'postpone_cancel_event'
  | 'delete_event'
  | 'send_line_event'
  | 'view_old_events'
  | 'manage_trash'
  | 'restore_trash_event'
  | 'purge_trash_event'
  // Module 4: Personnel & Duty Status
  | 'page_persons'
  | 'manage_persons'
  | 'page_positions'
  | 'manage_positions'
  | 'page_duty_status'
  | 'manage_duty_status'
  | 'page_ceremonial_teams'
  | 'manage_ceremonial_teams'
  // Module 5: Master Options, Changelog & Manual
  | 'page_departments'
  | 'page_chairman'
  | 'page_dress'
  | 'page_categories'
  | 'manage_master_options'
  | 'page_changelogs'
  | 'manage_changelog'
  | 'page_manual'
  | 'manage_manual'
  // Module 6: Integrations, Notifications & API
  | 'manage_integrations'
  | 'send_test_notification'
  | 'manage_api_keys'
  | 'manage_webhooks'
  // Module 7: Users, Profile & RBAC
  | 'edit_own_profile'
  | 'use_totp_2fa'
  | 'page_users'
  | 'manage_users_permissions'
  | 'manage_users_totp'
  | 'page_permissions'
  | 'manage_permissions'
  | 'view_online_users'
  | 'terminate_online_sessions'
  // Module 8: Audit, Backup, Maintenance & System Settings
  | 'view_audit_log'
  | 'clear_audit_log'
  | 'backup_system'
  | 'restore_backup'
  | 'inspect_duplicate_files'
  | 'cleanup_duplicate_files'
  | 'page_system_settings'
  | 'manage_system_settings'
  | 'manage_legal_documents'
  | 'manage_fail2ban'
  | 'manage_system_totp'
  | 'manage_smart_updates';

export type RolePermissionsMap = Record<UserRole, Record<PermissionKey, boolean>>;

export interface CompactCustomTaskItem {
  id: number;
  date: string; // YYYY-MM-DD
  time_display: string; // e.g. "09.30 น."
  title: string; // ภารกิจ
  operator: string; // ฝ่ายดำเนินการ
  location: string; // สถานที่
  action: string; // การดำเนินการ
  note: string; // หมายเหตุ
  created_by?: string;
  created_at?: string;
}

export interface CompactEventSubItem {
  time_display: string;
  title: string;
  placement?: 'before' | 'after';
}

export interface CompactEventAddition {
  event_id: number;
  sub_items: CompactEventSubItem[];
  operator_override?: string;
  note_override?: string;
  updated_at?: string;
  updated_by?: string;
}

export interface UserPasskeyCredential {
  id: string;
  publicKey: string;
  counter: number;
  transports?: string[];
  deviceType?: 'singleDevice' | 'multiDevice';
  backedUp?: boolean;
  name: string;
  rpId?: string;
  aaguid?: string;
  created_at: string;
  last_used_at?: string | null;
}

export interface User {
  id: number;
  username: string;
  password: string;
  first_name: string;
  last_name: string;
  nickname?: string | null;
  email: string;
  position?: string | null;
  department?: string | null;
  ceremonial_team?: string | null;
  avatar?: string | null;
  profile_image?: string | null;
  person_id?: number | null;
  role: UserRole;
  report_compact_only?: boolean;
  remember_token?: string | null;
  remember_token_expires?: string | null;
  reset_token?: string | null;
  reset_token_expires?: string | null;
  reset_otp_attempts?: number;
  reset_otp_last_sent_at?: string | null;
  totp_enabled?: boolean;
  totp_secret?: string | null;
  totp_verified_at?: string | null;
  totp_backup_codes?: string[] | null;
  totp_last_used_step?: number | null;
  passkeys?: UserPasskeyCredential[] | null;
  oauth_line_id?: string | null;
  oauth_facebook_id?: string | null;
  oauth_github_id?: string | null;
  oauth_google_id?: string | null;
  created_at: string;
  firstName?: string;
  lastName?: string;
  isArgon2?: boolean;
  emailNotifications?: boolean;
}

export type EventStatus = 'ปกติ' | 'เลื่อน' | 'ยกเลิก';

export interface EventItem {
  id: number;
  title: string;
  date: string | null;
  time_from: string | null;
  time_to: string | null;
  location: string;
  description: string;
  Dress: string;
  department: string;
  file_name: string | null;
  file_names?: string[];
  file_size: number | null;
  file_sizes?: number[];
  chairman: string;
  coordinator_name: string;
  coordinator_phone: string;
  attendees: string;
  category_id: number | null;
  status: EventStatus;
  is_private?: boolean | number;
  original_event_id?: number | null;
  postpone_date?: string | null;
  postpone_time_from?: string | null;
  postpone_time_to?: string | null;
  postpone_reason?: string | null;
  postpone_file_name?: string | null;
  postpone_location?: string | null;
  postpone_description?: string | null;
  postpone_chairman?: string | null;
  cancel_reason?: string | null;
  cancel_file_name?: string | null;
  cancelled_by?: string | null;
  cancelled_at?: string | null;
  created_by: string;
  updated_by?: string | null;
  updated: string;
  created_at: string;
  notified: number;
  notified_1hour: number;
  notified_tomorrow: number;
  google_calendar_event_id?: string | null;
  synced?: number;
  is_deleted?: number;
  deleted_at?: string | null;
}

export interface OptionItem {
  id: number;
  name: string;
}

export interface EventCategory {
  id: number;
  name: string;
  color: string;
  icon: string;
}

export interface ObservanceOption {
  id: number;
  Name: string;
}

export type DutyStatusCategory = 'normal' | 'leave' | 'travel';

export interface ResponsiblePerson {
  id: number;
  name: string; // Tag used in event description, Google Calendar, LINE, and main boards
  first_name?: string | null; // First name (ชื่อ)
  last_name?: string | null; // Last name (นามสกุล)
  full_name?: string | null; // Derived/legacy full official name (ชื่อ-นามสกุล)
  nickname?: string | null;
  position: string;
  acting_position?: string | null; // Acting head position (e.g., หัวหน้ากลุ่มงานยุทธศาสตร์และการจัดการ)
  acting_group?: number | null; // Acting group/division ID
  is_transferred?: boolean | number; // Transferred / vacated current role
  transfer_date?: string | null; // YYYY-MM-DD
  transfer_location?: string | null;
  transfer_note?: string | null;
  transfer_file_name?: string | null;
  email: string;
  phone: string;
  line_target_id?: string | null;
  observance: string;
  status_category?: DutyStatusCategory;
  leave_type: string | null;
  location: string | null;
  start_datetime: string | null;
  end_datetime: string | null;
  details: string | null;
  is_office_staff?: number;
  group?: number;
  user_id?: number | null;
  profile_image?: string | null;
  avatar?: string | null;
}

export interface PersonLeaveRecord {
  id: number;
  person_id: number;
  status_category: 'leave' | 'travel';
  leave_type: string;
  location: string | null;
  start_datetime: string;
  end_datetime: string;
  details: string | null;
  created_by?: string | null;
  created_at?: string;
  mysql_leave_id?: number | null;
  mysql_travel_id?: number | null;
  source_event_id?: number | null;
}

export interface CeremonialTeam {
  id: number;
  name: string;
  description?: string;
  leader_id?: number | null;
  member_ids: number[];
  is_active?: boolean;
  sort_order?: number;
  created_at?: string;
  updated_at?: string;
}

export type ChangeType = 'added' | 'fixed' | 'improved' | 'deprecated' | 'removed' | 'security';

export interface ChangelogEntry {
  id: number;
  version: string;
  release_date: string;
  changes: string;
  change_type: ChangeType;
  author: string;
  created_at: string;
  source?: 'database' | 'app';
}

export interface PushSubscriptionItem {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  is_active: number;
  created_at: string;
}

export interface HolidayInfo {
  holiday_date: string;
  holiday_name: string;
  holiday_type: string;
}

export interface AuditLogEntry {
  id: number;
  username: string;
  actor_name: string;
  action: string;
  target_type: string;
  target_id: string | number | null;
  detail: string;
  created_at: string;
}

export interface LastAuditClearRecord {
  username: string;
  actor_name: string;
  cleared_count: number;
  cleared_at: string;
  mysql_saved?: boolean;
}

export interface LineDeliveryLog {
  id: number;
  event_id: number | null;
  event_title: string;
  mode: 'push' | 'reply' | 'daily' | 'test';
  target_id: string;
  status: 'sent' | 'failed' | 'unconfigured';
  message_preview: string;
  detail: string;
  created_at: string;
}

export type LineDigestScope = 'today' | 'tomorrow' | 'both' | 'week';
export type LineScheduleFrequency = 'daily' | 'weekdays' | 'weekends';

export interface LineScheduledQueueItem {
  id: number;
  name: string;
  scope: LineDigestScope;
  frequency: LineScheduleFrequency;
  time: string;
  target_id: string;
  description: string;
  enabled: boolean;
  last_run_at: string | null;
  last_run_status?: string | null;
  created_at: string;
}

export type LineFlexTemplateKey =
  | 'agenda_today'
  | 'agenda_tomorrow'
  | 'agenda_week'
  | 'away_status'
  | 'source_id'
  | 'help_menu'
  | 'fallback'
  | 'single_event'
  | 'custom_text';

export interface LineFlexTemplateOverride {
  use_custom_colors?: boolean;
  header_bg?: string;
  header_text_color?: string;
  section_title_color?: string;
  time_color?: string;
  body_text_color?: string;
  title_text_color?: string;
  card_bg_color?: string;
  separator_color?: string;
  button_bg?: string;
  button_text_color?: string;
  bubble_size?: 'kilo' | 'mega' | 'giga';
  header_align?: 'center' | 'start' | 'end';
  header_padding?: 'compact' | 'normal' | 'spacious';
  body_spacing?: 'xs' | 'sm' | 'md';
  show_separator?: boolean;
  button_style?: 'primary' | 'secondary' | 'link';
  show_footer_button?: boolean;

  header_title?: string;
  header_subtitle?: string;
  section_heading?: string;
  item_prefix?: string;
  empty_message?: string;
  body_intro?: string;
  button_label?: string;
  button_url?: string;
  footer_note?: string;

  max_events?: number;
  show_time?: boolean;
  show_location?: boolean;
  show_chairman?: boolean;
  show_dress?: boolean;
  show_description?: boolean;
  show_creator?: boolean;
  show_department?: boolean;
  show_coordinator?: boolean;

  show_summary_boxes?: boolean;
  show_leave_section?: boolean;
  show_travel_section?: boolean;
  show_away_position?: boolean;
  show_away_location?: boolean;
  show_away_details?: boolean;
  show_away_upcoming?: boolean;
  leave_accent_color?: string;
  travel_accent_color?: string;

  show_id_box?: boolean;
  show_usage_guide?: boolean;
  guide_text?: string;

  show_rule_cards?: boolean;
  show_quick_buttons?: boolean;
  max_quick_buttons?: number;
  quick_section_title?: string;
  quick_keywords?: string;
  always_use_flex?: boolean;

  use_custom_json?: boolean;
  custom_json?: string;
}

export interface LineFlexTemplateConfig {
  header_bg: string;
  header_text_color: string;
  section_title_color: string;
  time_color: string;
  body_text_color: string;
  title_text_color?: string;
  card_bg_color?: string;
  separator_color?: string;
  button_bg: string;
  button_text_color: string;
  header_title_prefix: string;
  section_heading: string;
  mission_prefix: string;
  button_label: string;
  button_url: string;
  footer_note: string;
  bubble_size: 'kilo' | 'mega' | 'giga';
  header_align?: 'center' | 'start' | 'end';
  header_padding?: 'compact' | 'normal' | 'spacious';
  body_spacing?: 'xs' | 'sm' | 'md';
  show_separator?: boolean;
  button_style?: 'primary' | 'secondary' | 'link';
  show_footer_button?: boolean;
  max_events?: number;
  show_time: boolean;
  show_location: boolean;
  show_chairman: boolean;
  show_dress: boolean;
  show_description: boolean;
  show_creator: boolean;
  show_department?: boolean;
  show_coordinator?: boolean;
  use_custom_json: boolean;
  custom_json: string;
  templates?: Partial<Record<LineFlexTemplateKey, LineFlexTemplateOverride>>;
}

export type LineReplyAction =
  | 'agenda_today'
  | 'agenda_tomorrow'
  | 'agenda_week'
  | 'away_status'
  | 'source_id'
  | 'help_menu'
  | 'custom_text';

export interface LineReplyRule {
  id: string;
  label: string;
  enabled: boolean;
  keywords: string[];
  action: LineReplyAction;
  custom_response?: string;
}

export interface LineReplyConfig {
  enabled: boolean;
  reply_in_private: boolean;
  reply_in_groups: boolean;
  reply_format: 'text' | 'flex';
  header_prefix: string;
  footer_note: string;
  fallback_enabled: boolean;
  fallback_message: string;
  rules: LineReplyRule[];
}

export interface LineDiscoveredTarget {
  target_id: string;
  source_type: 'user' | 'group' | 'room';
  display_name: string;
  last_event_type: string;
  last_seen_at: string;
  event_count: number;
}

export type SyncChannel = 'google_calendar' | 'mysql';
export type SyncOperation = 'create' | 'update' | 'delete' | 'sync';
export type SyncResultStatus = 'success' | 'failed' | 'skipped';

export interface SyncActivityBatchStats {
  totalEvents?: number;
  syncedTotal?: number;
  created?: number;
  updated?: number;
  linked?: number;
  duplicateSkipped?: number;
  cancelledCount?: number;
  postponedCount?: number;
  deleted?: number;
  deduped?: number;
  skipped?: number;
  failed?: number;
  alreadySynced?: number;
  usersCount?: number;
  personsCount?: number;
}

export interface SyncActivityFieldChange {
  field: string;
  label: string;
  before: string;
  after: string;
}

export interface SyncActivityMeta {
  event_date?: string | null;
  thai_date?: string | null;
  time_range?: string | null;
  location?: string | null;
  department?: string | null;
  chairman?: string | null;
  dress?: string | null;
  assignees?: string | null;
  category_name?: string | null;
  category_color?: string | null;
  event_status?: string | null;
  event_owner?: string | null;
  event_exists?: boolean;
  trigger_label?: string | null;
  direction?: string | null;
  calendar_id?: string | null;
  mysql_host?: string | null;
  mysql_database?: string | null;
  duration_ms?: number | null;
  is_duplicate_skip?: boolean;
  duplicate_of_gcal_id?: string | null;
  duplicate_summary?: string | null;
  batch_stats?: SyncActivityBatchStats | null;
  changes?: SyncActivityFieldChange[];
}

export interface SyncActivityLog {
  id: number;
  channel: SyncChannel;
  operation: SyncOperation;
  status: SyncResultStatus;
  entity_type: 'event' | 'database' | 'person' | 'leave' | 'travel' | 'system';
  entity_id: string | number | null;
  title: string;
  detail: string;
  google_event_id?: string | null;
  actor_name?: string | null;
  created_at: string;
  meta?: SyncActivityMeta;
}

export interface IntegrationSettings {
  line_auto_notify: boolean;
  line_notify_on_create: boolean;
  line_notify_on_update: boolean;
  line_notify_on_cancel: boolean;
  line_reply_enabled?: boolean;
  line_default_target: string;
  gcal_feed_enabled: boolean;
  gcal_mandatory_attendee: string;
  gcal_calendar_id?: string;
  line_scheduled_notify_enabled: boolean;
  line_scheduled_time: string;
  line_notify_today: boolean;
  line_notify_tomorrow: boolean;
}

export interface SystemSettings {
  site_title: string;
  site_subtitle: string;
  site_short_subtitle: string;
  site_logo: string;
  footer_text: string;
  google_calendar_id: string;
  google_client_id: string;
  google_client_secret: string;
  google_refresh_token: string;
  google_drive_refresh_token?: string;
  google_drive_folder_id?: string;
  google_oauth_app_mode?: 'testing_7d' | 'production';
  google_auto_renew_enabled?: boolean;
  google_token_issued_at?: string;
  google_token_last_refreshed_at?: string;
  google_token_renew_count?: number;
  mysql_host: string;
  mysql_port: string;
  mysql_database: string;
  mysql_user: string;
  mysql_password: string;
  line_target_id: string;
  line_channel_access_token: string;
  line_channel_secret: string;
  vapid_public_key: string;
  vapid_private_key: string;
  vapid_subject: string;
  smtp_host: string;
  smtp_port: string;
  smtp_secure: string;
  smtp_user: string;
  smtp_password: string;
  smtp_from_name: string;
  smtp_from_email: string;
  session_idle_timeout_minutes?: number;
  cache_consent_text?: string;
  totp_system_enabled?: boolean;
  totp_enforce_mode?: 'optional' | 'admin' | 'admin_editor' | 'all';
  totp_issuer_name?: string;
  totp_allow_backup_codes?: boolean;
  totp_window_steps?: number;
  social_login_line_enabled?: boolean;
  social_login_line_client_id?: string;
  social_login_line_client_secret_enc?: string;
  social_login_facebook_enabled?: boolean;
  social_login_facebook_client_id?: string;
  social_login_facebook_client_secret_enc?: string;
  social_login_github_enabled?: boolean;
  social_login_github_client_id?: string;
  social_login_github_client_secret_enc?: string;
  social_login_google_enabled?: boolean;
  social_login_google_client_id?: string;
  social_login_google_client_secret_enc?: string;
  social_login_auto_register?: boolean;
  social_login_callback_url?: string;
  updated_at?: string;
}

export type BackupFrequency = 'daily' | 'weekdays' | 'weekends' | 'weekly';
export type BackupScope = 'full' | 'database_only' | 'web_only';

export interface BackupScheduledQueueItem {
  id: number;
  name: string;
  scope: BackupScope;
  frequency: BackupFrequency;
  weekday?: number;
  time: string;
  retention_count: number;
  description: string;
  enabled: boolean;
  last_run_at: string | null;
  last_run_status?: string | null;
  last_archive_name?: string | null;
  created_at: string;
}

export interface BackupSettings {
  auto_backup_enabled: boolean;
  default_retention_count: number;
  include_uploads: boolean;
  include_web_code: boolean;
  include_sql_dump: boolean;
  auto_upload_drive?: boolean;
  drive_retention_count?: number;
}

export interface BackupLogItem {
  id: number;
  operation: 'backup' | 'restore';
  trigger: 'manual' | 'scheduled';
  status: 'success' | 'failed';
  archive_name: string;
  archive_size: number;
  web_files_count: number;
  sql_tables_count: number;
  sql_source: 'mysql' | 'local_store' | 'none';
  actor_name: string;
  detail: string;
  created_at: string;
}

export interface ServerFileMaintenanceLogItem {
  id: number;
  action_type: 'scan' | 'deduplicate' | 'delete_unused';
  scope: string;
  scanned_files: number;
  duplicate_groups: number;
  duplicate_extra_files: number;
  unused_uploads: number;
  deleted_count: number;
  reclaimed_bytes: number;
  relinked_refs: number;
  actor_username: string;
  actor_name: string;
  detail: string;
  created_at: string;
}

export type LegalDocumentType = 'privacy' | 'terms' | 'cookie';

export interface LegalDocumentSection {
  id: string;
  heading: string;
  content: string;
}

export interface LegalDocumentRecord {
  type: LegalDocumentType;
  title: string;
  subtitle: string;
  version: string;
  effective_date: string;
  updated_at: string;
  updated_by: string;
  contact_org: string;
  contact_email: string;
  contact_phone: string;
  contact_address: string;
  summary: string;
  sections: LegalDocumentSection[];
}

export interface LegalDocumentsConfig {
  privacy: LegalDocumentRecord;
  terms: LegalDocumentRecord;
  cookie: LegalDocumentRecord;
}

export type ManualAudience = 'public' | 'authenticated' | 'permission';

export type ManualCategory =
  | 'getting_started'
  | 'schedule_ops'
  | 'reports_export'
  | 'personnel_master'
  | 'integrations'
  | 'admin_system';

export interface ManualStepItem {
  id: string;
  title: string;
  detail: string;
  tip?: string;
  warning?: string;
}

export interface ManualSymbolItem {
  id: string;
  icon_class: string;
  color: string;
  label: string;
  badge_text?: string;
  meaning: string;
}

export interface ManualAnnotationPin {
  id: string;
  num: number;
  x: number;
  y: number;
  title: string;
  detail: string;
}

export interface ManualScreenshotItem {
  id: string;
  title: string;
  caption: string;
  image_url: string;
  source_route: string;
  viewport: 'desktop' | 'mobile';
  diagram_key?: string;
  captured_at?: string;
  annotations: ManualAnnotationPin[];
}

export interface UserManualChapter {
  id: string;
  order: number;
  slug: string;
  title: string;
  subtitle: string;
  icon: string;
  category: ManualCategory;
  audience: ManualAudience;
  required_permissions: PermissionKey[];
  summary: string;
  route_link?: string;
  route_label?: string;
  enabled: boolean;
  steps: ManualStepItem[];
  ui_symbols: ManualSymbolItem[];
  screenshots: ManualScreenshotItem[];
  notes?: string;
  updated_at?: string;
  updated_by?: string;
}

export interface UserManualConfig {
  title: string;
  subtitle: string;
  version: string;
  intro: string;
  updated_at: string;
  updated_by: string;
  chapters: UserManualChapter[];
}

export interface UserNotificationPrefs {
  before1h: boolean;
  before15m: boolean;
  ongoing: boolean;
  changes: boolean;
}

export interface UserNotificationState {
  username: string;
  read_ids: string[];
  dismissed_ids: string[];
  prefs?: UserNotificationPrefs;
  updated_at?: string;
}

export interface GitHubEncryptedTokenRecord {
  alg: 'aes-256-gcm';
  iv: string;
  authTag: string;
  ciphertext: string;
  updatedAt: string;
}

export interface GitHubPersistedState {
  enabled: boolean;
  repo: string;
  owner: string;
  name: string;
  branch: string;
  sourceMode: 'branch' | 'release';
  releaseTag: string;
  subPath: string;
  includeCore: boolean;
  autoDeployOnCheck: boolean;
  lastCheckedAt: string | null;
  lastRemoteCommitSha: string | null;
  lastRemoteCommitMessage: string | null;
  lastRemoteCommitDate: string | null;
  lastRemoteAuthor: string | null;
  lastRemoteReleaseTag: string | null;
  lastSyncedCommitSha: string | null;
  lastSyncedReleaseTag: string | null;
  lastSyncedAt: string | null;
  lastRepoVisibility: 'public' | 'private' | 'unknown';
  lastError: string | null;
  lastNotifiedCommitSha?: string | null;
  lastIgnoredCommitSha?: string | null;
  lastCheckSkipReason?: string | null;
  encryptedToken?: GitHubEncryptedTokenRecord | null;
  updatedAt?: string;
}

export type CacheConsentChoice = 'accepted' | 'declined' | 'revoked';

export interface CacheConsentRecord {
  client_id: string;
  user_id?: number | null;
  username?: string | null;
  display_name?: string | null;
  ip?: string | null;
  user_agent?: string | null;
  status: CacheConsentChoice;
  created_at: string;
  updated_at: string;
}

export interface CacheConsentStats {
  accepted_count: number;
  declined_count: number;
  revoked_count: number;
  total_interactions: number;
  last_updated_at?: string;
}

export interface Fail2BanConfig {
  enabled: boolean;
  max_attempts: number;
  find_time_minutes: number;
  ban_duration_minutes: number;
  permanent_ban: boolean;
  whitelist_ips: string[];
  log_failed_attempts: boolean;
  updated_at?: string;
  updated_by?: string;
}

export interface Fail2BanAttemptRecord {
  ip: string;
  count: number;
  first_attempt_at: string;
  last_attempt_at: string;
  last_username?: string;
  user_agent?: string;
}

export interface Fail2BanBanRecord {
  id: string;
  ip: string;
  reason: string;
  failed_count: number;
  last_username?: string;
  user_agent?: string;
  banned_at: string;
  expires_at: string | null;
  banned_by?: string;
  is_manual?: boolean;
}

export interface Fail2BanState {
  config: Fail2BanConfig;
  attempts: Record<string, Fail2BanAttemptRecord>;
  bans: Fail2BanBanRecord[];
  total_bans_count?: number;
  last_updated_at?: string;
}


export interface ApiClientRecord {
  id: number;
  name: string;
  description?: string;
  contact_email?: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ApiKeyRecord {
  id: number;
  client_id: number;
  name: string;
  key_prefix: string;
  key_hash: string;
  key_encrypted?: string | null;
  scopes: string[];
  ip_allowlist?: string[];
  rate_limit_rpm: number;
  expires_at?: string | null;
  is_active: boolean;
  last_used_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ApiUsageLogRecord {
  id: number;
  api_key_id?: number;
  client_id?: number;
  api_app_name?: string;
  timestamp: string;
  endpoint: string;
  method: string;
  status_code: number;
  response_time_ms: number;
  ip_address: string;
  error_details?: string;
}

export interface ApiWebhookRecord {
  id: number;
  name: string;
  url: string;
  secret: string;
  events: string[];
  is_active: boolean;
  retry_count: number;
  created_at: string;
  updated_at: string;
}

export interface ApiWebhookLogRecord {
  id: number;
  webhook_id: number;
  event_type: string;
  payload: string;
  status_code: number;
  response_body?: string;
  duration_ms: number;
  success: boolean;
  attempt: number;
  created_at: string;
}

export interface StoreData {
  users: User[];
  events: EventItem[];
  department_options: OptionItem[];
  chairman_options: OptionItem[];
  location_options?: OptionItem[];
  coordinator_options?: Array<{ id: number; name: string; phone: string }>;
  dress_options: OptionItem[];
  position_options: OptionItem[];
  group_options: OptionItem[];
  event_categories: EventCategory[];
  observance_options: ObservanceOption[];
  responsible_persons: ResponsiblePerson[];
  person_leaves?: PersonLeaveRecord[];
  person_travels?: PersonLeaveRecord[];
  ceremonial_teams?: CeremonialTeam[];
  changelog: ChangelogEntry[];
  push_subscriptions: PushSubscriptionItem[];
  thai_holidays: Record<string, HolidayInfo>;
  audit_logs: AuditLogEntry[];
  last_audit_clear?: LastAuditClearRecord;
  line_logs: LineDeliveryLog[];
  line_schedules: LineScheduledQueueItem[];
  line_discovered_targets?: LineDiscoveredTarget[];
  sync_activity_logs?: SyncActivityLog[];
  line_flex_config: LineFlexTemplateConfig;
  line_reply_config?: LineReplyConfig;
  integration_settings: IntegrationSettings;
  system_settings?: SystemSettings;
  fail2ban_state?: Fail2BanState;
  github_sync_config?: GitHubPersistedState;
  backup_schedules?: BackupScheduledQueueItem[];
  backup_settings?: BackupSettings;
  backup_logs?: BackupLogItem[];
  server_file_maintenance_logs?: ServerFileMaintenanceLogItem[];
  dismissed_app_versions?: string[];
  last_tomorrow_digest_date?: string;
  user_notification_states?: Record<string, UserNotificationState>;
  role_permissions?: RolePermissionsMap;
  legal_documents?: LegalDocumentsConfig;
  compact_custom_tasks?: CompactCustomTaskItem[];
  compact_event_additions?: Record<string, CompactEventAddition>;
  user_manual?: UserManualConfig;
  active_sessions?: Record<string, { data: Record<string, unknown>; expiresAt: number }>;
  cache_consent_records?: CacheConsentRecord[];
  cache_consent_stats?: CacheConsentStats;
  api_clients?: ApiClientRecord[];
  api_keys?: ApiKeyRecord[];
  api_usage_logs?: ApiUsageLogRecord[];
  api_webhooks?: ApiWebhookRecord[];
  api_webhook_logs?: ApiWebhookLogRecord[];
  nextIds: {
    users: number;
    events: number;
    departments: number;
    chairmans: number;
    locations?: number;
    coordinators?: number;
    dresses: number;
    positions?: number;
    categories: number;
    persons: number;
    person_leaves?: number;
    person_travels?: number;
    ceremonial_teams?: number;
    changelog: number;
    push: number;
    audit: number;
    line: number;
    line_schedule: number;
    sync_activity?: number;
    backup_schedule?: number;
    backup_log?: number;
    file_maintenance_log?: number;
  };
}

export const TYPES_LOADED = true;

// ============================================================================
// SARABAN EDMS TYPES & THAI DATE UTILITIES (imported from saraban70_new_12)
// ============================================================================

export type DocType = 'inbox' | 'outbox' | 'admin' | 'internal';
export type DocCategory = 'order' | 'announcement' | 'circular' | 'certificate' | 'memo';
export type DocPriority = 'ปกติ' | 'ด่วน' | 'ด่วนมาก' | 'ด่วนที่สุด';
export type DocSecrecy = 'ปกติ' | 'ลับ' | 'ลับมาก' | 'ลับที่สุด';

export interface Folder {
  id: number;
  name: string;
  description?: string;
  departmentId?: number | null;
  departmentName?: string | null;
  fileCode?: string | null; // รหัสแฟ้มเอกสารสารบรรณ เช่น 0021, 0021.1
  createdAt?: string;
}

export interface SystemLog {
  id: number;
  action: string;
  details: string;
  username: string;
  ipAddress?: string;
  createdAt: string;
}

export interface TrackingLog {
  id: number;
  docId: string;
  docType: string;
  status: string;
  comments: string;
  updatedBy: string;
  updatedAt: string;
}

export interface DocumentItem {
  id: string;
  receiveNumber?: string; // เลขทะเบียนรับ (Optional for admin orders)
  year: string; // ปี
  docNumber: string; // ที่
  date: string; // ลงวันที่
  from: string; // จาก
  to: string; // ถึง
  title: string; // เรื่อง
  department: string; // กลุ่มปฏิบัติ
  assignee: string; // บุคคลปฏิบัติ
  fileCode?: string; // รหัสแฟ้มเอกสารสารบรรณ เช่น 0021, 0021.1
  fileCodeName?: string; // ชื่อหมวดแฟ้มเอกสาร
  note: string; // หมายเหตุ
  registerDate: string; // วันลงทะเบียน
  type: DocType;
  category?: DocCategory; // หมวดหมู่ระบบธุรการ (order/announcement/circular)
  priority: DocPriority;
  secrecy: DocSecrecy;
  content?: string;
  attachments?: string[];
  folderId?: number | null; // แฟ้มเอกสารดิจิทัล
  folderName?: string | null; // ชื่อแฟ้มเอกสารดิจิทัลจริง
  status?: string; // สถานะหนังสือ เช่น 'ลงทะเบียน', 'เสนอผู้บริหาร', 'ส่งต่อกลุ่มงาน', 'เสร็จสิ้น'
  forwardedTo?: string; // ฝ่ายที่ได้รับส่งต่อหนังสือ
  forwardedBy?: string; // ผู้ส่งต่อหนังสือ
  forwardedAt?: string; // วันเวลาส่งต่อ
  forwardNote?: string; // หมายเหตุ/คำสั่งการส่งต่อ
  isCentral?: number; // 1 = สารบรรณกลาง, 0 = สารบรรณฝ่าย
  isCircular?: boolean; // เป็นหนังสือเวียน (สำหรับหนังสือส่ง)
  readStatus?: 'read' | 'reading' | 'sent';
  isRead?: boolean;
  createdBy?: string;
  departmentReceives?: {
    id: number;
    docId: string;
    department: string;
    receiveNumber: number;
    year: string;
    receivedAt: string;
    receivedBy: string;
  }[];
}


export interface Department {
  id: number;
  name: string;
  description?: string;
}

export const THAI_MONTHS_FULL = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'
];

export const THAI_MONTHS_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
];

const parseDateParts = (dateString: string | undefined | null) => {
  if (!dateString) return null;
  const str = String(dateString).trim();
  if (!str) return null;

  // Match YYYY-MM-DD
  const ymdMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (ymdMatch) {
    let year = parseInt(ymdMatch[1], 10);
    const month = parseInt(ymdMatch[2], 10) - 1; // 0-indexed
    const day = parseInt(ymdMatch[3], 10);
    
    let hours = 0;
    let minutes = 0;
    const timeMatch = str.match(/T(\d{1,2}):(\d{1,2})/);
    if (timeMatch) {
      hours = parseInt(timeMatch[1], 10);
      minutes = parseInt(timeMatch[2], 10);
    }
    
    if (year < 2400) year += 543; // convert AD to BE if needed

    return { day, month, year, hours, minutes, hasTime: !!timeMatch };
  }

  // Fallback to JS Date object
  const d = new Date(str);
  if (isNaN(d.getTime())) return null;

  let year = d.getFullYear();
  if (year < 2400) year += 543;
  
  return {
    day: d.getDate(),
    month: d.getMonth(),
    year,
    hours: d.getHours(),
    minutes: d.getMinutes(),
    hasTime: true
  };
};

// Returns "15 กรกฎาคม 2569"
export const formatThaiDate = (dateString: string | undefined | null) => {
  const parts = parseDateParts(dateString);
  if (!parts) return dateString || '-';
  return `${parts.day} ${THAI_MONTHS_FULL[parts.month]} ${parts.year}`;
};

// Returns "15/07/2569"
export const formatThaiDateShort = (dateString: string | undefined | null) => {
  const parts = parseDateParts(dateString);
  if (!parts) return dateString || '-';
  const dayStr = String(parts.day).padStart(2, '0');
  const monthStr = String(parts.month + 1).padStart(2, '0');
  return `${dayStr}/${monthStr}/${parts.year}`;
};

// Returns "15 ก.ค. 2569"
export const formatThaiDateMedium = (dateString: string | undefined | null) => {
  const parts = parseDateParts(dateString);
  if (!parts) return dateString || '-';
  return `${parts.day} ${THAI_MONTHS_SHORT[parts.month]} ${parts.year}`;
};

// Returns "15/07/2569 14:30 น."
export const formatThaiDateTime = (dateString: string | undefined | null) => {
  const parts = parseDateParts(dateString);
  if (!parts) return dateString || '-';
  const dayStr = String(parts.day).padStart(2, '0');
  const monthStr = String(parts.month + 1).padStart(2, '0');
  const hh = String(parts.hours).padStart(2, '0');
  const mm = String(parts.minutes).padStart(2, '0');
  return `${dayStr}/${monthStr}/${parts.year} ${hh}:${mm} น.`;
};

// Returns "15 กรกฎาคม 2569 เวลา 14:30 น."
export const formatThaiDateFull = (dateString: string | undefined | null) => {
  const parts = parseDateParts(dateString);
  if (!parts) return dateString || '-';
  const hh = String(parts.hours).padStart(2, '0');
  const mm = String(parts.minutes).padStart(2, '0');
  return `${parts.day} ${THAI_MONTHS_FULL[parts.month]} ${parts.year} เวลา ${hh}:${mm} น.`;
};

export interface WorkflowStep {
  id?: string;
  stepNumber: number;
  title: string;
  assignedRole: string;
  department?: string;
  actionType: 'review' | 'approve' | 'sign' | 'action' | 'archive';
  slaHours: number;
}

export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  category: string;
  defaultPriority?: DocPriority;
  steps: WorkflowStep[];
  createdAt?: string;
}

export interface WorkflowStepInstance {
  stepNumber: number;
  title: string;
  assignedRole: string;
  department: string;
  assignee: string;
  slaHours: number;
  dueAt: string;
  status: 'pending' | 'in_progress' | 'approved' | 'rejected' | 'skipped';
  actionNote?: string;
  actionBy?: string;
  actionAt?: string;
}

export type SLAStatus = 'NORMAL' | 'WARNING' | 'OVERDUE' | 'COMPLETED_ON_TIME' | 'COMPLETED_LATE';

export interface WorkflowInstance {
  id: string;
  docId: string;
  docTitle: string;
  docNumber: string;
  docType: DocType;
  templateId?: string;
  templateName?: string;
  currentStepIndex: number;
  status: 'active' | 'completed' | 'rejected' | 'escalated';
  startedAt: string;
  dueAt: string;
  completedAt?: string;
  department: string;
  assignee: string;
  priority: DocPriority;
  steps: WorkflowStepInstance[];
  slaStatus: SLAStatus;
  lastEscalatedAt?: string;
  escalationsCount?: number;
}

export interface DocumentVersion {
  id: string;
  docId: string;
  docType?: DocType;
  versionNumber: number;
  title: string;
  docNumber: string;
  from?: string;
  to?: string;
  department?: string;
  assignee?: string;
  priority?: DocPriority;
  secrecy?: DocSecrecy;
  content?: string;
  note?: string;
  attachments?: string[];
  changeSummary: string;
  modifiedBy: string;
  modifiedAt: string;
  isCurrent?: boolean;
}

export interface ReservedNumber {
  id: number;
  ruleId?: number | null;
  docType: string;
  department: string;
  numberString: string;
  seqNumber?: number;
  year?: string;
  type: 'reserved' | 'reclaimed' | 'auto_scheduled';
  status: 'available' | 'used';
  reservedBy?: string;
  reservedFor?: string;
  reservedDate?: string; // วันที่จองเลข (เช่น 2026-08-20)
  expiresAt?: string;
  usedAt?: string;
  usedForDocId?: string;
  createdAt?: string;
}

export interface ScheduledReservation {
  id: number;
  name: string;
  department: string;
  docType: string;
  prefix: string;
  count: number;
  scheduleType: string; // 'daily' | 'workdays' | 'weekly'
  scheduledTime: string; // 'HH:mm'
  reservedFor?: string;
  reservedBy?: string;
  dateOption?: 'current_date' | 'next_workday' | 'next_day' | 'specific_date';
  specificDate?: string;
  isActive: boolean;
  lastRunAt?: string | null;
  nextRunAt?: string | null;
  createdAt?: string;
}

export type ChangelogType = 'major' | 'minor' | 'patch' | 'hotfix';
export type ChangelogCategory = 'feature' | 'improvement' | 'fix' | 'security' | 'other';

export interface ChangelogChangeItem {
  category: ChangelogCategory | string;
  categoryLabel: string;
  items: string[];
}

export interface ChangelogImage {
  url: string;
  caption?: string;
  name?: string;
}

export interface ChangelogItem {
  id: string;
  version: string;
  title: string;
  releaseDate: string;
  type: ChangelogType;
  summary: string;
  changes: ChangelogChangeItem[];
  images: (string | ChangelogImage)[];
  author?: string;
  isLatest?: boolean;
  isPublished?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export function formatThaiDateString(dateStr?: string): string {
  if (!dateStr) return '-';
  try {
    const cleanDate = dateStr.includes('T') ? dateStr.split('T')[0] : dateStr.split(' ')[0];
    const parts = cleanDate.split('-');
    if (parts.length === 3) {
      const day = parseInt(parts[2], 10);
      const monthIdx = parseInt(parts[1], 10) - 1;
      const rawYear = parseInt(parts[0], 10);
      const thaiYear = rawYear < 2500 ? rawYear + 543 : rawYear;
      const thaiMonths = [
        'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
        'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
      ];
      const monthName = thaiMonths[monthIdx] || parts[1];
      return `${day} ${monthName} ${thaiYear}`;
    }
    return dateStr;
  } catch (e) {
    return dateStr;
  }
}
