import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  AuditLogEntry,
  LastAuditClearRecord,
  BackupLogItem,
  BackupScheduledQueueItem,
  BackupSettings,
  CacheConsentChoice,
  CacheConsentRecord,
  CacheConsentStats,
  CeremonialTeam,
  ChangelogEntry,
  CompactCustomTaskItem,
  CompactEventAddition,
  CompactEventSubItem,
  EventCategory,
  EventItem,
  Fail2BanState,
  GitHubPersistedState,
  IntegrationSettings,
  LegalDocumentRecord,
  LegalDocumentsConfig,
  LegalDocumentType,
  LineDeliveryLog,
  LineDiscoveredTarget,
  LineFlexTemplateConfig,
  LineReplyConfig,
  LineScheduledQueueItem,
  OptionItem,
  PersonLeaveRecord,
  ResponsiblePerson,
  RolePermissionsMap,
  ServerFileMaintenanceLogItem,
  StoreData,
  SyncActivityFieldChange,
  SyncActivityLog,
  SystemSettings,
  User,
  UserManualConfig,
  UserNotificationPrefs,
  UserNotificationState,
  ApiClientRecord,
  ApiKeyRecord,
  ApiUsageLogRecord,
  ApiWebhookRecord,
  ApiWebhookLogRecord,
} from '../types.ts';
import {
  fetchMysqlSnapshot,
  isMysqlConfigured,
  MysqlConfig,
  mysqlClearAuditLogsAndRecord,
  mysqlClearPersonDuty,
  mysqlDeactivatePushSubscription,
  mysqlInsertAuditLog,
  mysqlDeleteBackupSchedule,
  mysqlDeleteCategory,
  mysqlDeleteCeremonialTeam,
  mysqlDeleteChangelog,
  mysqlDeleteCompactCustomTask,
  mysqlDeleteEvents,
  mysqlDeleteEventsByOriginal,
  mysqlDeleteLeaveRecord,
  mysqlDeleteLineSchedule,
  mysqlDeletePerson,
  mysqlDeleteSimpleOption,
  mysqlDeleteTravelRecord,
  mysqlDeleteUser,
  mysqlEmptyTrash,
  mysqlExpireCompletedDutyStatuses,
  mysqlFetchPersonnelAndLookups,
  mysqlGetAppSetting,
  mysqlGetEventsSignature,
  mysqlMarkEventNotified,
  mysqlMarkEventsNotified,
  mysqlPatchAppSettingStrict,
  mysqlRestoreEvents,
  mysqlSaveAppSettingStrict,
  mysqlSaveBackupSchedule,
  mysqlSaveCategory,
  mysqlSaveCeremonialTeam,
  mysqlSaveChangelog,
  mysqlSaveCompactCustomTask,
  mysqlSaveCompactCustomTasksBatch,
  mysqlSaveCompactEventAddition,
  mysqlSaveEvent,
  mysqlSaveIntegrationSettings,
  mysqlSaveLeaveRecord,
  mysqlSaveLegalDocument,
  mysqlSaveLineFlexConfig,
  mysqlSaveLineReplyConfig,
  mysqlSaveLineSchedule,
  mysqlSavePerson,
  mysqlSaveSimpleOption,
  mysqlSaveTravelRecord,
  mysqlSaveUser,
  mysqlSaveUserNotificationState,
  mysqlSetAppSetting,
  mysqlTrashEvent,
  mysqlUpdateEventGcalLink,
  mysqlUpgradeSchema,
  mysqlSaveApiClient,
  mysqlSaveApiKey,
  mysqlToggleApiKey,
  mysqlDeleteApiKey,
  mysqlSaveApiUsageLog,
  mysqlSaveApiWebhook,
  mysqlToggleApiWebhook,
  mysqlDeleteApiWebhook,
  mysqlSaveApiWebhookLog,
  mysqlTryClaimBackupSlot,
  mysqlLoadActiveSessions,
  mysqlUpsertSession,
  mysqlDeleteSession,
  mysqlSaveSessionsBulk,
  PersistedSessionRow,
} from './mysqlSync.ts';
import { APP_VERSION_RELEASES, normalizeVersionKey } from './appVersions.ts';
import { addDays, formatDateTimeSQL, formatYMD, getBangkokNow, parseTimestampMs } from '../utils/thai.ts';
import { cloneDefaultRolePermissions, normalizeRolePermissions } from '../utils/permissions.ts';
import { createDefaultFail2BanState, normalizeFail2BanState } from '../utils/fail2banDefaults.ts';
import {
  createDefaultLegalDocuments,
  createDefaultCookieDocument,
  normalizeLegalDocumentRecord,
  normalizeLegalDocumentsConfig,
} from '../utils/legalDefaults.ts';
import { createDefaultUserManual, normalizeUserManualConfig } from '../utils/manualDefaults.ts';

function normalizeDutyDateTimeBoundary(raw: unknown, fallbackTime: '00:00:00' | '23:59:59'): string {
  const s = String(raw || '').trim().replace('T', ' ');
  if (!s) return '';
  if (s.length === 10) return `${s} ${fallbackTime}`;
  if (s.length === 16) return `${s}:00`;
  return s.slice(0, 19);
}

function addDaysToYMD(ymd: string, days: number): string {
  const parts = String(ymd || '').slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return ymd;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return addDays(d, days);
}

function resolveLatestChangelogVersion(changelog?: ChangelogEntry[]): string {
  if (Array.isArray(changelog) && changelog.length > 0) {
    const sorted = [...changelog]
      .filter((c) => Boolean(c && c.version))
      .sort((a, b) => {
        const rd = String(b.release_date || '').localeCompare(String(a.release_date || ''));
        if (rd !== 0) return rd;
        return (Number(b.id) || 0) - (Number(a.id) || 0);
      });
    if (sorted[0]?.version) {
      return sorted[0].version;
    }
  }
  if (APP_VERSION_RELEASES.length > 0) {
    return APP_VERSION_RELEASES[APP_VERSION_RELEASES.length - 1].version;
  }
  return '3.8.1';
}
const __storeDirname = (() => {
  try {
    if (typeof __dirname === 'string' && __dirname) return __dirname;
  } catch {}
  try {
    const metaUrl = import.meta?.url;
    if (metaUrl) return path.dirname(fileURLToPath(metaUrl));
  } catch {}
  return process.cwd();
})();
const APP_ROOT = fs.existsSync(path.join(process.cwd(), 'views'))
  ? process.cwd()
  : fs.existsSync(path.join(__storeDirname, 'views'))
    ? __storeDirname
    : fs.existsSync(path.resolve(__storeDirname, '..', 'views'))
      ? path.resolve(__storeDirname, '..')
      : path.resolve(__storeDirname, '..', '..');

const PERSIST_PATH = path.resolve(APP_ROOT, 'data', 'schedule_store.json');

export function getPersistPath(): string {
  return PERSIST_PATH;
}

export function createDefaultFlexConfig(): LineFlexTemplateConfig {
  return {
    header_bg: '#00478f',
    header_text_color: '#ffffff',
    section_title_color: '#00478f',
    time_color: '#00478f',
    body_text_color: '#1e293b',
    title_text_color: '#0f172a',
    card_bg_color: '#ffffff',
    separator_color: '#e2e8f0',
    button_bg: '#00478f',
    button_text_color: '#ffffff',
    header_title_prefix: 'วาระงาน สนง.ปภ.จ.ระยอง',
    section_heading: 'กำหนดการและภารกิจ',
    mission_prefix: 'ภารกิจ: ',
    button_label: 'เปิดดูปฏิทินและรายละเอียด',
    button_url: '',
    footer_note: 'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง',
    bubble_size: 'mega',
    header_align: 'start',
    header_padding: 'normal',
    body_spacing: 'md',
    show_separator: true,
    button_style: 'primary',
    show_footer_button: true,
    max_events: 8,
    show_time: true,
    show_location: true,
    show_chairman: true,
    show_dress: true,
    show_description: true,
    show_creator: false,
    show_department: true,
    show_coordinator: true,
    use_custom_json: false,
    custom_json: '',
    templates: {},
  };
}

export function createDefaultReplyConfig(): LineReplyConfig {
  return {
    enabled: true,
    reply_in_private: true,
    reply_in_groups: true,
    reply_format: 'flex',
    header_prefix: 'วาระงาน สนง.ปภ.จ.ระยอง',
    footer_note: 'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง',
    fallback_enabled: true,
    fallback_message: 'พิมพ์ "วันนี้" เพื่อดูวาระงานวันนี้ หรือ "พรุ่งนี้" เพื่อดูวาระงานวันพรุ่งนี้',
    rules: [
      { id: '1', label: 'วาระงานวันนี้', keywords: ['วันนี้', 'today', 'งานวันนี้'], action: 'agenda_today', enabled: true },
      { id: '2', label: 'วาระงานวันพรุ่งนี้', keywords: ['พรุ่งนี้', 'tomorrow', 'งานพรุ่งนี้'], action: 'agenda_tomorrow', enabled: true },
      { id: '3', label: 'วาระงานสัปดาห์นี้', keywords: ['สัปดาห์นี้', 'อาทิตย์นี้', 'week'], action: 'agenda_week', enabled: true },
    ],
  };
}

export function mergeLineFlexConfig(saved?: Partial<LineFlexTemplateConfig>): LineFlexTemplateConfig {
  return { ...createDefaultFlexConfig(), ...(saved || {}) };
}

function createDefaultIntegrationSettings(): IntegrationSettings {
  return {
    line_auto_notify: false,
    line_notify_on_create: true,
    line_notify_on_update: true,
    line_notify_on_cancel: true,
    line_reply_enabled: true,
    line_default_target: '',
    gcal_feed_enabled: true,
    gcal_mandatory_attendee: 'natthawut.dpmpry@gmail.com',
    gcal_calendar_id: '',
    line_scheduled_notify_enabled: false,
    line_scheduled_time: '08:00',
    line_notify_today: true,
    line_notify_tomorrow: false,
  };
}

function createDefaultSystemSettings(): SystemSettings {
  return {
    site_title: 'ระบบบริหารจัดการเอกสารอิเล็กทรอนิกส์ (EDMS)',
    site_subtitle: 'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง',
    site_short_subtitle: 'สนง.ปภ.จังหวัดระยอง',
    site_logo: '/images/logo.webp',
    footer_text: '© {YEAR} สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง',
    google_calendar_id: '',
    google_client_id: '',
    google_client_secret: '',
    google_refresh_token: '',
    google_drive_refresh_token: '',
    google_drive_folder_id: '',
    google_oauth_app_mode: 'testing_7d',
    google_auto_renew_enabled: true,
    google_token_issued_at: '',
    google_token_last_refreshed_at: '',
    google_token_renew_count: 0,
    mysql_host: '',
    mysql_port: '3306',
    mysql_database: '',
    mysql_user: '',
    mysql_password: '',
    line_target_id: '',
    line_channel_access_token: '',
    line_channel_secret: '',
    vapid_public_key: '',
    vapid_private_key: '',
    vapid_subject: '',
    smtp_host: '',
    smtp_port: '587',
    smtp_secure: 'auto',
    smtp_user: '',
    smtp_password: '',
    smtp_from_name: '',
    smtp_from_email: '',
    session_idle_timeout_minutes: 120,
    cache_consent_text:
      'เว็บไซต์นี้มีการจัดเก็บแคชและคุกกี้เพื่อเพิ่มประสิทธิภาพการใช้งานและความรวดเร็วในการแสดงผล คุณสามารถเลือกกด ยอมรับ เพื่อเปิดใช้งานแคช หรือ ไม่ยอมรับ เพื่อปิดการจัดเก็บแคชได้',
    totp_system_enabled: true,
    totp_enforce_mode: 'optional',
    totp_issuer_name: '',
    totp_allow_backup_codes: true,
    totp_window_steps: 1,
    social_login_line_enabled: false,
    social_login_line_client_id: '',
    social_login_line_client_secret_enc: '',
    social_login_facebook_enabled: false,
    social_login_facebook_client_id: '',
    social_login_facebook_client_secret_enc: '',
    social_login_github_enabled: false,
    social_login_github_client_id: '',
    social_login_github_client_secret_enc: '',
    social_login_google_enabled: false,
    social_login_google_client_id: '',
    social_login_google_client_secret_enc: '',
    social_login_auto_register: false,
  };
}

function createDefaultBackupSettings(): BackupSettings {
  return {
    auto_backup_enabled: false,
    default_retention_count: 7,
    include_uploads: true,
    include_web_code: true,
    include_sql_dump: true,
    auto_upload_drive: true,
    drive_retention_count: 7,
  };
}

function createDefaultCacheConsentStats(): CacheConsentStats {
  return {
    accepted_count: 0,
    declined_count: 0,
    revoked_count: 0,
    total_interactions: 0,
  };
}

export type AwayRecordItem = ResponsiblePerson & {
  status_category: 'leave' | 'normal' | 'travel';
  leave_id?: number;
  travel_id?: number;
  avatar?: string | null;
  is_upcoming?: boolean;
  start_datetime?: string;
  end_datetime?: string;
  location?: string | null;
  details?: string | null;
};

export class ScheduleStore {
  private data: StoreData;
  private contentVersion = 1;
  private saveTimer: NodeJS.Timeout | null = null;
  private dirty = false;
  private lastMysqlSyncTime = 0;
  private lastMysqlAttemptTime = 0;
  private lastMysqlWriteTime = 0;
  private mysqlConnected = false;
  private mysqlLastError: string | null = null;
  private pendingAuxWrites: Set<Promise<void>> = new Set();
  private systemSettingsWriteSeq = 0;
  private lastSystemSettingsRefreshTime = 0;
  private userManualWriteSeq = 0;
  private legalDocsWriteSeq = 0;

  constructor() {
    this.data = this.loadFromDisk();
    if (this.repairConsistency()) {
      this.flushPendingSave(true);
    }
  }

  private loadFromDisk(): StoreData {
    try {
      if (fs.existsSync(PERSIST_PATH)) {
        const raw = fs.readFileSync(PERSIST_PATH, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return this.normalizeStoreData(parsed as Partial<StoreData>);
        }
      }
    } catch (err) {
      console.warn('Could not read schedule_store.json, creating fallback defaults:', err);
    }
    return this.normalizeStoreData({});
  }

  private normalizeStoreData(d: Partial<StoreData>): StoreData {
    const sys = { ...createDefaultSystemSettings(), ...(d.system_settings || {}) };
    const brandingSeed = {
      siteTitle: sys.site_title,
      siteSubtitle: sys.site_subtitle,
      shortSubtitle: sys.site_short_subtitle,
      version:
        Array.isArray(d.changelog) && d.changelog.length > 0
          ? resolveLatestChangelogVersion(d.changelog)
          : undefined,
    };

    const nextIds: StoreData['nextIds'] = {
      users: 10,
      events: 100,
      departments: 10,
      chairmans: 10,
      locations: 10,
      coordinators: 10,
      dresses: 10,
      positions: 10,
      categories: 10,
      persons: 20,
      person_leaves: 1,
      person_travels: 1,
      ceremonial_teams: 1,
      changelog: 10,
      push: 10,
      audit: 100,
      line: 10,
      line_schedule: 10,
      sync_activity: 1,
      backup_schedule: 1,
      backup_log: 1,
      file_maintenance_log: 1,
      ...(d.nextIds || {}),
    };

    return {
      users: Array.isArray(d.users) ? d.users : [],
      events: Array.isArray(d.events) ? d.events : [],
      department_options: Array.isArray(d.department_options) ? d.department_options : [],
      chairman_options: Array.isArray(d.chairman_options) ? d.chairman_options : [],
      location_options: Array.isArray(d.location_options) ? d.location_options : [],
      coordinator_options: Array.isArray(d.coordinator_options) ? d.coordinator_options : [],
      dress_options: Array.isArray(d.dress_options) ? d.dress_options : [],
      position_options: Array.isArray(d.position_options) ? d.position_options : [],
      group_options: Array.isArray(d.group_options) ? d.group_options : [],
      event_categories: Array.isArray(d.event_categories) ? d.event_categories : [],
      observance_options: Array.isArray(d.observance_options) ? d.observance_options : [],
      responsible_persons: Array.isArray(d.responsible_persons) ? d.responsible_persons : [],
      person_leaves: Array.isArray(d.person_leaves) ? d.person_leaves : [],
      person_travels: Array.isArray(d.person_travels) ? d.person_travels : [],
      ceremonial_teams: Array.isArray(d.ceremonial_teams) ? d.ceremonial_teams : [],
      changelog: Array.isArray(d.changelog) ? d.changelog : [],
      push_subscriptions: Array.isArray(d.push_subscriptions) ? d.push_subscriptions : [],
      thai_holidays: d.thai_holidays && typeof d.thai_holidays === 'object' ? d.thai_holidays : {},
      audit_logs: Array.isArray(d.audit_logs) ? d.audit_logs : [],
      last_audit_clear:
        d.last_audit_clear && typeof d.last_audit_clear === 'object'
          ? (d.last_audit_clear as LastAuditClearRecord)
          : undefined,
      line_logs: Array.isArray(d.line_logs) ? d.line_logs : [],
      line_schedules: Array.isArray(d.line_schedules) ? d.line_schedules : [],
      line_discovered_targets: Array.isArray(d.line_discovered_targets) ? d.line_discovered_targets : [],
      sync_activity_logs: Array.isArray(d.sync_activity_logs) ? d.sync_activity_logs : [],
      line_flex_config: d.line_flex_config ? mergeLineFlexConfig(d.line_flex_config) : createDefaultFlexConfig(),
      line_reply_config: d.line_reply_config ? { ...createDefaultReplyConfig(), ...d.line_reply_config } : createDefaultReplyConfig(),
      integration_settings: { ...createDefaultIntegrationSettings(), ...(d.integration_settings || {}) },
      system_settings: sys,
      fail2ban_state: d.fail2ban_state ? normalizeFail2BanState(d.fail2ban_state) : createDefaultFail2BanState(),
      github_sync_config: d.github_sync_config,
      backup_schedules: Array.isArray(d.backup_schedules) ? d.backup_schedules : [],
      backup_settings: { ...createDefaultBackupSettings(), ...(d.backup_settings || {}) },
      backup_logs: Array.isArray(d.backup_logs) ? d.backup_logs : [],
      server_file_maintenance_logs: Array.isArray(d.server_file_maintenance_logs) ? d.server_file_maintenance_logs : [],
      dismissed_app_versions: Array.isArray(d.dismissed_app_versions) ? d.dismissed_app_versions : [],
      last_tomorrow_digest_date:
        typeof d.last_tomorrow_digest_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.last_tomorrow_digest_date)
          ? d.last_tomorrow_digest_date
          : undefined,
      user_notification_states: d.user_notification_states || {},
      role_permissions: d.role_permissions
        ? normalizeRolePermissions(d.role_permissions)
        : cloneDefaultRolePermissions(),
      legal_documents: normalizeLegalDocumentsConfig(d.legal_documents, brandingSeed),
      compact_custom_tasks: Array.isArray(d.compact_custom_tasks) ? d.compact_custom_tasks : [],
      compact_event_additions:
        d.compact_event_additions && typeof d.compact_event_additions === 'object' && !Array.isArray(d.compact_event_additions)
          ? d.compact_event_additions
          : {},
      user_manual: d.user_manual
        ? normalizeUserManualConfig(d.user_manual, brandingSeed)
        : createDefaultUserManual(brandingSeed),
      active_sessions: d.active_sessions || {},
      cache_consent_records: Array.isArray(d.cache_consent_records) ? d.cache_consent_records : [],
      cache_consent_stats: { ...createDefaultCacheConsentStats(), ...(d.cache_consent_stats || {}) },
      api_clients: Array.isArray(d.api_clients) ? d.api_clients : [],
      api_keys: Array.isArray(d.api_keys) ? d.api_keys : [],
      api_usage_logs: Array.isArray(d.api_usage_logs) ? d.api_usage_logs : [],
      api_webhooks: Array.isArray(d.api_webhooks) ? d.api_webhooks : [],
      api_webhook_logs: Array.isArray(d.api_webhook_logs) ? d.api_webhook_logs : [],
      nextIds,
    };
  }

  public getData(): StoreData {
    return this.data;
  }

  public getLatestVersion(): string {
    return resolveLatestChangelogVersion(this.data.changelog);
  }

  public getContentVersion(): number {
    return this.contentVersion;
  }

  public bumpDataVersion(): void {
    this.contentVersion++;
  }

  public save(_syncMysql = false, bumpVersion = true): void {
    this.dirty = true;
    if (bumpVersion) {
      this.bumpDataVersion();
    }
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.flushPendingSave(false);
    }, 250);
  }

  public flushPendingSave(force = true): void {
    const hadTimer = Boolean(this.saveTimer);
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!force && !this.dirty && !hadTimer) {
      return;
    }
    try {
      const dir = path.dirname(PERSIST_PATH);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const tmp = `${PERSIST_PATH}.tmp.${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, PERSIST_PATH);
      this.dirty = false;
    } catch (err) {
      console.error('Failed to write schedule_store.json:', err);
    }
  }

  public reloadFromDisk(..._args: unknown[]): void {
    this.data = this.loadFromDisk();
    this.bumpDataVersion();
  }

  private clampNextIds(): boolean {
    if (!this.data.nextIds) return false;
    const pairs: Array<[keyof StoreData['nextIds'], Array<{ id?: unknown }> | undefined]> = [
      ['users', this.data.users],
      ['events', this.data.events],
      ['departments', this.data.department_options],
      ['chairmans', this.data.chairman_options],
      ['locations', this.data.location_options],
      ['coordinators', this.data.coordinator_options],
      ['dresses', this.data.dress_options],
      ['positions', this.data.position_options],
      ['categories', this.data.event_categories],
      ['persons', this.data.responsible_persons],
      ['person_leaves', this.data.person_leaves],
      ['person_travels', this.data.person_travels],
      ['ceremonial_teams', this.data.ceremonial_teams],
      ['changelog', this.data.changelog],
      ['push', this.data.push_subscriptions],
      ['audit', this.data.audit_logs],
      ['line', this.data.line_logs],
      ['line_schedule', this.data.line_schedules],
      ['sync_activity', this.data.sync_activity_logs],
      ['backup_schedule', this.data.backup_schedules],
      ['backup_log', this.data.backup_logs],
      ['file_maintenance_log', this.data.server_file_maintenance_logs],
    ];
    let changed = false;
    for (const [key, arr] of pairs) {
      const list = Array.isArray(arr) ? arr : [];
      let maxId = 0;
      for (const item of list) {
        const n = Number(item?.id);
        if (Number.isFinite(n) && n > maxId) maxId = n;
      }
      const cur = Number(this.data.nextIds[key] || 0);
      if (!Number.isFinite(cur) || cur <= maxId) {
        this.data.nextIds[key] = maxId + 1;
        changed = true;
      }
    }
    return changed;
  }

  private deduplicateAndFixGroupOptions(): boolean {
    if (!Array.isArray(this.data.group_options)) this.data.group_options = [];
    const referenced = new Set<number>();
    for (const p of this.data.responsible_persons || []) {
      const g = (p as unknown as Record<string, unknown>).group;
      if (g !== null && g !== undefined && g !== '' && Number.isFinite(Number(g))) {
        referenced.add(Number(g));
      }
      const ag = (p as unknown as Record<string, unknown>).acting_group;
      if (ag !== null && ag !== undefined && ag !== '' && Number.isFinite(Number(ag))) {
        referenced.add(Number(ag));
      }
    }
    const existing = [...this.data.group_options];
    const hasZero = existing.some((g) => Number(g?.id) === 0);
    const shouldHaveZero = hasZero || referenced.has(0) || existing.some((g) => {
      const label = String(g?.name ?? (g as OptionItem & { group_name?: string })?.group_name ?? '').trim();
      return label === 'ผู้บริหาร';
    });
    const candidates: Array<OptionItem & { group_name?: string }> = existing.map((g) => {
      const label = String(g?.name ?? (g as OptionItem & { group_name?: string })?.group_name ?? '').trim();
      return { ...g, id: Number(g.id), name: label, group_name: label };
    });
    if (!hasZero && shouldHaveZero) {
      candidates.push({ id: 0, name: 'ผู้บริหาร', group_name: 'ผู้บริหาร' });
    }
    candidates.sort((a, b) => a.id - b.id);
    const seenIds = new Set<number>();
    const seenNames = new Set<string>();
    const kept: Array<OptionItem & { group_name?: string }> = [];
    for (const item of candidates) {
      if (!Number.isFinite(item.id) || seenIds.has(item.id)) continue;
      const nameKey = item.name.toLowerCase();
      if (nameKey && seenNames.has(nameKey) && !referenced.has(item.id)) {
        continue;
      }
      seenIds.add(item.id);
      if (nameKey) seenNames.add(nameKey);
      kept.push(item);
    }
    const prevKey = existing.map((g) => `${Number(g?.id)}:${String(g?.name ?? '').trim()}`).join('|');
    const nextKey = kept.map((g) => `${g.id}:${g.name}`).join('|');
    if (prevKey !== nextKey) {
      this.data.group_options = kept;
      return true;
    }
    return false;
  }

  private repairConsistency(): boolean {
    let changed = false;
    if (this.deduplicateAndFixGroupOptions()) {
      changed = true;
    }

    const cats = this.data.event_categories || [];
    if (cats.length > 0 && Array.isArray(this.data.events)) {
      const validCatIds = new Set(cats.map((c) => Number(c.id)).filter((n) => Number.isFinite(n)));
      const findCatId = (re: RegExp): number | null => {
        const hit = cats.find((c) => re.test(String(c.name || '')));
        return hit ? Number(hit.id) : null;
      };
      for (const ev of this.data.events) {
        if (ev.category_id === null || ev.category_id === undefined) continue;
        if (validCatIds.has(Number(ev.category_id))) continue;
        const title = String(ev.title || '');
        const mapped =
          (/พิธี/.test(title) ? findCatId(/พีธีการ|พิธีการ/) : null) ??
          (/ประชุม|หารือ|เสวนา/.test(title) ? findCatId(/ประชุม/) : null) ??
          (/อบรม|สัมมนา/.test(title) ? findCatId(/อบรม/) : null) ??
          (/เวร/.test(title) ? findCatId(/เวร/) : null) ??
          findCatId(/อื่นๆ|อื่น ๆ/);
        if (mapped !== null) {
          ev.category_id = mapped;
          changed = true;
        }
      }
    }

    for (const u of this.data.users || []) {
      if (u.reset_token && !u.reset_token_expires) {
        u.reset_token = null;
        if (u.reset_otp_attempts) u.reset_otp_attempts = 0;
        changed = true;
      }
    }

    const personById = new Map<number, ResponsiblePerson>();
    for (const p of this.data.responsible_persons || []) {
      personById.set(Number(p.id), p);
    }
    for (const u of this.data.users || []) {
      if (!u.person_id) continue;
      const p = personById.get(Number(u.person_id));
      if (p && !p.user_id) {
        p.user_id = u.id;
        changed = true;
      }
    }

    const nowSQL = formatDateTimeSQL(getBangkokNow());
    for (const p of this.data.responsible_persons || []) {
      if (this.reconcilePersonDutyState(p.id, nowSQL)) {
        changed = true;
      }
    }

    if (this.clampNextIds()) {
      changed = true;
    }

    return changed;
  }

  private getMysqlCustomConfig(): Partial<MysqlConfig> | undefined {
    const s = this.data.system_settings;
    const envHost = String(process.env.MYSQL_HOST || '').trim();
    const envUser = String(process.env.MYSQL_USER || '').trim();
    const envDatabase = String(process.env.MYSQL_DATABASE || '').trim();
    const envPassword = process.env.MYSQL_PASSWORD;
    const envPort = Number(process.env.MYSQL_PORT || 0);

    const host = envHost || String(s?.mysql_host || '').trim();
    const user = envUser || String(s?.mysql_user || '').trim();
    const database = envDatabase || String(s?.mysql_database || '').trim();
    const password =
      envPassword !== undefined && envPassword !== ''
        ? envPassword
        : s?.mysql_password || '';
    const port = envPort > 0 ? envPort : Number(s?.mysql_port || 3306);
    if (!host || !user || !database) return undefined;
    return {
      host,
      port: Number.isNaN(port) || port <= 0 ? 3306 : port,
      user,
      password,
      database,
      connectTimeout: 2500,
    };
  }

  private trackMysqlAux(op: (cfg: Partial<MysqlConfig> | undefined) => Promise<void>, label: string): void {
    const cfg = this.getMysqlCustomConfig();
    if (!isMysqlConfigured(cfg)) return;
    const promise = op(cfg)
      .then(() => {
        this.mysqlConnected = true;
        this.mysqlLastError = null;
        this.lastMysqlWriteTime = Date.now();
      })
      .catch((err: unknown) => {
        this.mysqlLastError = err instanceof Error ? err.message : String(err);
        console.warn(`[MySQL] ${label} failed:`, this.mysqlLastError);
      })
      .finally(() => {
        this.pendingAuxWrites.delete(promise);
      });
    this.pendingAuxWrites.add(promise);
  }

  private async saveSettingToMysqlStrict(
    key: string,
    value: unknown
  ): Promise<{ mysqlSaved: boolean; mysqlError?: string; mysqlConfigured: boolean }> {
    const cfg = this.getMysqlCustomConfig();
    if (!isMysqlConfigured(cfg)) {
      return { mysqlSaved: false, mysqlConfigured: false };
    }
    try {
      await mysqlSaveAppSettingStrict(key, value, {
        ...cfg,
        connectTimeout: Math.max(cfg?.connectTimeout || 0, 8000),
        bypassCircuitBreaker: true,
      });
      this.mysqlConnected = true;
      this.mysqlLastError = null;
      this.lastMysqlWriteTime = Date.now();
      return { mysqlSaved: true, mysqlConfigured: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.mysqlLastError = msg;
      console.warn(`[MySQL] Failed to save app_settings.${key}:`, msg);
      return { mysqlSaved: false, mysqlError: msg, mysqlConfigured: true };
    }
  }

  public async tryClaimDistributedBackupSlot(
    slotKey: string,
    meta: Record<string, unknown>,
    cooldownMs = 110_000
  ): Promise<boolean> {
    const cfg = this.getMysqlCustomConfig();
    if (!isMysqlConfigured(cfg)) return true;
    return mysqlTryClaimBackupSlot(slotKey, meta, cooldownMs, cfg);
  }

  public async ensureSynced(): Promise<void> {
    if (!isMysqlConfigured(this.getMysqlCustomConfig())) return;
    const now = Date.now();
    if (now - Math.max(this.lastMysqlSyncTime, this.lastMysqlAttemptTime) > 15_000) {
      this.lastMysqlAttemptTime = now;
      await this.syncFromMysql();
    }
  }

  public isMysqlRecentlySynced(maxAgeMs = 60_000): boolean {
    if (this.lastMysqlSyncTime <= 0) return false;
    return Date.now() - this.lastMysqlSyncTime < maxAgeMs;
  }

  public getMysqlStatus(): {
    configured: boolean;
    connected: boolean;
    host: string;
    database: string;
    lastSyncedAt: string | null;
    lastWriteAt: string | null;
    lastError: string | null;
    counts: {
      events: number;
      persons: number;
      users: number;
      categories: number;
    };
    error?: string;
  } {
    const cfg = this.getMysqlCustomConfig();
    const configured = isMysqlConfigured(cfg);
    const eff = this.getEffectiveEnvConfig();
    return {
      configured,
      connected: this.mysqlConnected,
      host: eff.mysqlHost || process.env.MYSQL_HOST || '',
      database: eff.mysqlDatabase || process.env.MYSQL_DATABASE || '',
      lastSyncedAt: this.lastMysqlSyncTime ? new Date(this.lastMysqlSyncTime).toISOString() : null,
      lastWriteAt: this.lastMysqlWriteTime ? new Date(this.lastMysqlWriteTime).toISOString() : null,
      lastError: this.mysqlLastError,
      counts: {
        events: (this.data.events || []).filter((e) => !e.is_deleted).length,
        persons: (this.data.responsible_persons || []).length,
        users: (this.data.users || []).length,
        categories: (this.data.event_categories || []).length,
      },
      error: this.mysqlLastError || undefined,
    };
  }

  public getEffectiveEnvConfig() {
    const s = this.getSystemSettings();
    const bk = this.getBackupSettings();
    const mode: 'production' | 'testing_7d' =
      s.google_oauth_app_mode === 'production' ? 'production' : 'testing_7d';
    const dedicatedDriveToken =
      s.google_drive_refresh_token || process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '';
    const sharedRefreshToken = s.google_refresh_token || process.env.GOOGLE_REFRESH_TOKEN || '';
    return {
      googleClientId: s.google_client_id || process.env.GOOGLE_CLIENT_ID || '',
      googleClientSecret: s.google_client_secret || process.env.GOOGLE_CLIENT_SECRET || '',
      googleRefreshToken: sharedRefreshToken,
      googleCalendarId: s.google_calendar_id || process.env.GOOGLE_CALENDAR_ID || '',
      googleAutoRenewEnabled: Boolean(s.google_auto_renew_enabled ?? true),
      googleOAuthAppMode: mode,
      googleTokenLastRefreshedAt: s.google_token_last_refreshed_at || '',
      googleTokenIssuedAt: s.google_token_issued_at || '',
      googleTokenRenewCount: Number(s.google_token_renew_count) || 0,
      googleDriveFolderId: s.google_drive_folder_id || process.env.GOOGLE_DRIVE_FOLDER_ID || '',
      googleDriveRefreshToken: dedicatedDriveToken || sharedRefreshToken,
      googleDriveHasDedicatedToken: Boolean(String(dedicatedDriveToken).trim()),
      googleDriveAutoBackupEnabled: Boolean(bk.auto_upload_drive),
      googleDriveNotifyOnSuccess: false,
      googleDriveNotifyOnFailure: false,
      mysqlHost: String(process.env.MYSQL_HOST || s.mysql_host || '').trim(),
      mysqlPort: String(process.env.MYSQL_PORT || s.mysql_port || '3306').trim(),
      mysqlUser: String(process.env.MYSQL_USER || s.mysql_user || '').trim(),
      mysqlPassword:
        process.env.MYSQL_PASSWORD !== undefined && process.env.MYSQL_PASSWORD !== ''
          ? process.env.MYSQL_PASSWORD
          : s.mysql_password || '',
      mysqlDatabase: String(process.env.MYSQL_DATABASE || s.mysql_database || '').trim(),
      lineChannelAccessToken: s.line_channel_access_token || process.env.LINE_CHANNEL_ACCESS_TOKEN || '',
      lineChannelSecret: s.line_channel_secret || process.env.LINE_CHANNEL_SECRET || '',
      lineTargetId: s.line_target_id || process.env.LINE_TARGET_ID || '',
      vapidPublicKey: s.vapid_public_key || process.env.VAPID_PUBLIC_KEY || '',
      vapidPrivateKey: s.vapid_private_key || process.env.VAPID_PRIVATE_KEY || '',
      vapidSubject: s.vapid_subject || process.env.VAPID_SUBJECT || '',
      smtpHost: s.smtp_host || process.env.SMTP_HOST || '',
      smtpPort: String(s.smtp_port || process.env.SMTP_PORT || '587'),
      smtpSecure: String(s.smtp_secure || process.env.SMTP_SECURE || 'auto'),
      smtpUser: s.smtp_user || process.env.SMTP_USER || '',
      smtpPassword: s.smtp_password || process.env.SMTP_PASSWORD || '',
      smtpFromName: s.smtp_from_name || process.env.SMTP_FROM_NAME || '',
      smtpFromEmail: s.smtp_from_email || process.env.SMTP_FROM_EMAIL || '',
      siteUrl: process.env.SITE_URL || '',
      publicUrl: process.env.PUBLIC_URL || '',
    };
  }

  public getResolvedBranding(yearBE?: number) {
    const s = this.getSystemSettings();
    const resolvedYear = yearBE ?? getBangkokNow().getFullYear() + 543;
    const rawTitle = s.site_title || 'ระบบบริหารจัดการเอกสารอิเล็กทรอนิกส์ (EDMS)';
    const rawSubtitle = s.site_subtitle || 'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง';
    const shortSubtitle = s.site_short_subtitle || 'สนง.ปภ.จังหวัดระยอง';
    const rawLogo = String(s.site_logo || '').trim();
    const isDefaultLogo =
      !rawLogo ||
      rawLogo === '/images/logo.png' ||
      rawLogo === '/images/logo.webp' ||
      rawLogo === '/images/logo-header.webp' ||
      rawLogo === '/images/logo-splash.webp';
    const logoUrl = isDefaultLogo ? '/images/logo.webp' : rawLogo;
    const splashLogoUrl = isDefaultLogo ? '/images/logo.webp' : rawLogo;
    const rawFooter = s.footer_text || '© {YEAR} สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง';
    const footerText = rawFooter.replace(/\{YEAR\}/g, String(resolvedYear));
    return {
      title: rawTitle,
      subtitle: rawSubtitle,
      shortSubtitle,
      logoUrl,
      splashLogoUrl,
      siteTitle: rawTitle,
      siteSubtitle: rawSubtitle,
      headerBannerBg: '#00478f',
      footerText,
    };
  }

  public getRolePermissions(): RolePermissionsMap {
    return normalizeRolePermissions(this.data.role_permissions);
  }

  public updateRolePermissions(map: RolePermissionsMap): void {
    this.data.role_permissions = normalizeRolePermissions(map);
    this.save(true);
    this.trackMysqlAux(
      (cfg) => mysqlSaveAppSettingStrict('role_permissions', this.data.role_permissions, cfg),
      'role_permissions'
    );
  }

  public getSystemSettings(): SystemSettings {
    if (!this.data.system_settings) {
      this.data.system_settings = createDefaultSystemSettings();
    }
    return this.data.system_settings;
  }

  private mergeRemoteSystemSettings(remoteSys: Partial<SystemSettings>): void {
    const localSys = this.getSystemSettings();
    const merged: SystemSettings = { ...createDefaultSystemSettings(), ...localSys, ...remoteSys };
    const mergedRec = merged as unknown as Record<string, unknown>;
    const localRec = localSys as unknown as Record<string, unknown>;
    const remoteRec = remoteSys as unknown as Record<string, unknown>;
    for (const key of Object.keys(mergedRec)) {
      if (!/(secret|password|token|private_key)/i.test(key)) continue;
      const rv = remoteRec[key];
      const lv = localRec[key];
      const remoteEmpty = rv === undefined || rv === null || (typeof rv === 'string' && rv.trim() === '');
      const localNonEmpty = typeof lv === 'string' && lv.trim() !== '';
      if (remoteEmpty && localNonEmpty) {
        mergedRec[key] = lv;
      }
    }
    // When MYSQL_* env is explicitly configured, keep env authoritative instead of importing stale MySQL credentials from app_settings
    if (String(process.env.MYSQL_HOST || '').trim() && String(process.env.MYSQL_DATABASE || '').trim()) {
      merged.mysql_host = '';
      merged.mysql_port = String(process.env.MYSQL_PORT || '3306');
      merged.mysql_database = '';
      merged.mysql_user = '';
      merged.mysql_password = '';
    }
    this.data.system_settings = merged;
  }

  public async refreshSystemSettingsFromMysql(maxAgeMs = 0): Promise<boolean> {
    const cfg = this.getMysqlCustomConfig();
    if (!isMysqlConfigured(cfg)) return false;
    if (maxAgeMs > 0 && Date.now() - this.lastSystemSettingsRefreshTime < maxAgeMs) {
      return false;
    }
    const seqBefore = this.systemSettingsWriteSeq;
    try {
      const remote = await mysqlGetAppSetting<Partial<SystemSettings>>('system_settings', cfg);
      if (!remote || typeof remote !== 'object' || Array.isArray(remote)) return false;
      this.lastSystemSettingsRefreshTime = Date.now();
      if (this.systemSettingsWriteSeq !== seqBefore) return false;
      this.mergeRemoteSystemSettings(remote);
      this.save(false);
      return true;
    } catch (err) {
      console.warn(
        '[MySQL] Failed to refresh system_settings:',
        err instanceof Error ? err.message : err
      );
      return false;
    }
  }

  public updateSystemSettings(patch: Partial<SystemSettings>): void {
    const cleanPatch: Partial<SystemSettings> = {
      ...patch,
      updated_at: formatDateTimeSQL(getBangkokNow()),
    };
    const localBase: SystemSettings = { ...this.getSystemSettings() };
    this.data.system_settings = {
      ...localBase,
      ...cleanPatch,
    };
    const seq = ++this.systemSettingsWriteSeq;
    this.save(true);
    this.trackMysqlAux(async (cfg) => {
      const merged = await mysqlPatchAppSettingStrict<SystemSettings>(
        'system_settings',
        cleanPatch,
        localBase,
        cfg
      );
      if (merged && typeof merged === 'object' && this.systemSettingsWriteSeq === seq) {
        this.data.system_settings = { ...createDefaultSystemSettings(), ...merged };
        this.lastSystemSettingsRefreshTime = Date.now();
        this.save(false);
      }
    }, 'system_settings');
  }

  public async saveSystemSettingsImmediate(
    patch: Partial<SystemSettings>
  ): Promise<{ saved: boolean; mysqlSaved: boolean; mysqlError?: string; settings: SystemSettings }> {
    const cleanPatch: Partial<SystemSettings> = {
      ...patch,
      updated_at: formatDateTimeSQL(getBangkokNow()),
    };
    const localBase: SystemSettings = { ...this.getSystemSettings() };
    const seq = ++this.systemSettingsWriteSeq;
    const cfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(cfg)) {
      try {
        const merged = await mysqlPatchAppSettingStrict<SystemSettings>(
          'system_settings',
          cleanPatch,
          localBase,
          cfg
        );
        const authoritative: SystemSettings =
          merged && typeof merged === 'object'
            ? { ...createDefaultSystemSettings(), ...merged }
            : { ...localBase, ...cleanPatch };
        if (this.systemSettingsWriteSeq === seq) {
          this.data.system_settings = authoritative;
          this.lastSystemSettingsRefreshTime = Date.now();
        }
        this.mysqlConnected = true;
        this.mysqlLastError = null;
        this.lastMysqlWriteTime = Date.now();
        this.flushPendingSave();
        this.bumpDataVersion();
        return {
          saved: true,
          mysqlSaved: true,
          settings: this.getSystemSettings(),
        };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        this.mysqlLastError = msg;
        console.warn('[MySQL] Failed to patch app_settings.system_settings:', msg);
        this.data.system_settings = { ...this.getSystemSettings(), ...cleanPatch };
        this.flushPendingSave();
        this.bumpDataVersion();
        return {
          saved: true,
          mysqlSaved: false,
          mysqlError: msg,
          settings: this.data.system_settings,
        };
      }
    }
    this.data.system_settings = { ...localBase, ...cleanPatch };
    this.flushPendingSave();
    this.bumpDataVersion();
    return {
      saved: true,
      mysqlSaved: false,
      settings: this.data.system_settings,
    };
  }

  public getFail2BanState(): Fail2BanState {
    if (!this.data.fail2ban_state) {
      this.data.fail2ban_state = createDefaultFail2BanState();
    }
    return this.data.fail2ban_state;
  }

  public saveFail2BanState(state: Fail2BanState): void {
    this.data.fail2ban_state = normalizeFail2BanState(state);
    this.save(false);
  }

  public async saveFail2BanStateImmediate(
    state: Fail2BanState
  ): Promise<{ saved: boolean; mysqlSaved: boolean; mysqlError?: string }> {
    this.data.fail2ban_state = normalizeFail2BanState(state);
    this.flushPendingSave();
    this.bumpDataVersion();
    const res = await this.saveSettingToMysqlStrict('fail2ban_state', this.data.fail2ban_state);
    return { saved: true, mysqlSaved: res.mysqlSaved, mysqlError: res.mysqlError };
  }

  public getGithubSyncConfig(): GitHubPersistedState | undefined {
    return this.data.github_sync_config;
  }

  public setGithubSyncConfig(cfg: GitHubPersistedState): void {
    this.data.github_sync_config = cfg;
    this.save(true);
    this.trackMysqlAux(
      (mysqlCfg) => mysqlSaveAppSettingStrict('github_sync_config', cfg, mysqlCfg),
      'github_sync_config'
    );
  }

  public async saveGithubSyncConfigImmediate(
    cfg: GitHubPersistedState,
    ..._args: unknown[]
  ): Promise<{ saved: GitHubPersistedState; mysqlSaved: boolean; mysqlError?: string }> {
    this.data.github_sync_config = cfg;
    this.flushPendingSave();
    this.bumpDataVersion();
    const res = await this.saveSettingToMysqlStrict('github_sync_config', cfg);
    return { saved: this.data.github_sync_config, mysqlSaved: res.mysqlSaved, mysqlError: res.mysqlError };
  }

  private shouldReplaceGithubConfig(
    local: GitHubPersistedState | undefined,
    remote: GitHubPersistedState | null | undefined
  ): remote is GitHubPersistedState {
    if (!remote || typeof remote !== 'object') return false;
    if (!local || typeof local !== 'object') return true;
    const toMs = (isoOrSql: string | null | undefined, tz: 'utc' | 'bangkok'): number => {
      const ms = parseTimestampMs(isoOrSql, tz);
      return Number.isFinite(ms) ? ms : 0;
    };
    const remoteUpd = toMs(remote.updatedAt, 'utc');
    const localUpd = toMs(local.updatedAt, 'utc');
    const sameRepo =
      Boolean(local.repo && remote.repo && local.repo.toLowerCase() === remote.repo.toLowerCase());
    if (sameRepo && local.lastSyncedCommitSha) {
      const localSyncMs = toMs(local.lastSyncedAt, 'bangkok');
      const remoteSyncMs = toMs(remote.lastSyncedAt, 'bangkok');
      if (!remote.lastSyncedCommitSha && localSyncMs > 0) {
        return false;
      }
      if (
        remote.lastSyncedCommitSha &&
        remote.lastSyncedCommitSha.toLowerCase() !== local.lastSyncedCommitSha.toLowerCase() &&
        localSyncMs > remoteSyncMs &&
        localSyncMs > 0
      ) {
        return false;
      }
    }
    if (remoteUpd > 0 && localUpd > 0) {
      return remoteUpd >= localUpd;
    }
    if (localUpd > 0 && remoteUpd === 0) {
      return false;
    }
    if (remoteUpd > 0 && localUpd === 0) {
      return true;
    }
    const remoteActivity = Math.max(toMs(remote.lastSyncedAt, 'bangkok'), toMs(remote.lastCheckedAt, 'bangkok'));
    const localActivity = Math.max(toMs(local.lastSyncedAt, 'bangkok'), toMs(local.lastCheckedAt, 'bangkok'));
    if (remoteActivity !== localActivity) {
      return remoteActivity > localActivity;
    }
    if (local.lastSyncedCommitSha && !remote.lastSyncedCommitSha) {
      return false;
    }
    return true;
  }

  public async refreshGithubSyncConfigFromMysql(): Promise<void> {
    const cfg = this.getMysqlCustomConfig();
    if (!isMysqlConfigured(cfg)) return;
    try {
      const remote = await mysqlGetAppSetting<GitHubPersistedState>('github_sync_config', {
        ...cfg,
        connectTimeout: Math.max(cfg?.connectTimeout || 0, 8000),
        bypassCircuitBreaker: true,
      });
      if (this.shouldReplaceGithubConfig(this.data.github_sync_config, remote)) {
        this.data.github_sync_config = remote;
        this.save(false);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/ETIMEDOUT|ECONNREFUSED|ENOTFOUND/i.test(msg)) {
        console.warn('Failed to refresh github_sync_config from MySQL:', msg);
      }
    }
  }

  public getLegalDocuments(): LegalDocumentsConfig {
    const b = this.getResolvedBranding();
    if (!this.data.legal_documents) {
      this.data.legal_documents = createDefaultLegalDocuments({
        siteTitle: b.title,
        siteSubtitle: b.subtitle,
        shortSubtitle: b.shortSubtitle,
      });
    } else {
      if (!this.data.legal_documents.cookie) {
        this.data.legal_documents.cookie = createDefaultCookieDocument({
          siteTitle: b.title,
          siteSubtitle: b.subtitle,
          shortSubtitle: b.shortSubtitle,
        });
      }
    }
    return this.data.legal_documents;
  }

  public getLegalDocument(type: LegalDocumentType): LegalDocumentRecord {
    const docs = this.getLegalDocuments();
    return docs[type];
  }

  public async saveLegalDocumentImmediate(
    type: LegalDocumentType,
    patch: Partial<LegalDocumentRecord>,
    actorName = 'admin'
  ): Promise<{
    document: LegalDocumentRecord;
    mysqlSaved: boolean;
    mysqlConfigured: boolean;
    mysqlError?: string;
  }> {
    const docs = this.getLegalDocuments();
    const b = this.getResolvedBranding();
    const existing = docs[type];
    const nowStr = formatDateTimeSQL(getBangkokNow());
    const merged = normalizeLegalDocumentRecord(
      type,
      {
        ...existing,
        ...patch,
        type,
        updated_at: nowStr,
        updated_by: actorName,
      },
      {
        siteTitle: b.title,
        siteSubtitle: b.subtitle,
        shortSubtitle: b.shortSubtitle,
      }
    );

    const seq = ++this.legalDocsWriteSeq;
    const cfg = this.getMysqlCustomConfig();
    const mysqlConfigured = isMysqlConfigured(cfg);
    if (mysqlConfigured) {
      try {
        await mysqlSaveLegalDocument(merged, {
          ...cfg,
          connectTimeout: Math.max(cfg?.connectTimeout || 0, 8000),
          bypassCircuitBreaker: true,
        });
        this.mysqlConnected = true;
        this.mysqlLastError = null;
        this.lastMysqlWriteTime = Date.now();
      } catch (err: unknown) {
        const mysqlError = err instanceof Error ? err.message : String(err);
        this.mysqlLastError = mysqlError;
        console.warn(`[MySQL] Failed to save legal_documents.${type}:`, mysqlError);
        return {
          document: existing,
          mysqlSaved: false,
          mysqlConfigured: true,
          mysqlError,
        };
      }
    }

    if (this.legalDocsWriteSeq === seq) {
      this.data.legal_documents = { ...docs, [type]: merged };
      this.flushPendingSave();
      this.bumpDataVersion();
    }
    return {
      document: merged,
      mysqlSaved: mysqlConfigured,
      mysqlConfigured,
    };
  }

  public async resetLegalDocumentToDefaultsImmediate(
    target: LegalDocumentType | 'all',
    actorName = 'admin'
  ): Promise<{
    documents: LegalDocumentsConfig;
    mysqlSaved: boolean;
    mysqlConfigured: boolean;
    mysqlError?: string;
  }> {
    const b = this.getResolvedBranding();
    const fresh = createDefaultLegalDocuments({
      siteTitle: b.title,
      siteSubtitle: b.subtitle,
      shortSubtitle: b.shortSubtitle,
    });
    const docs = this.getLegalDocuments();
    const nextDocs: LegalDocumentsConfig = { ...docs };
    const nowStr = formatDateTimeSQL(getBangkokNow());
    if (target === 'all' || target === 'privacy') {
      nextDocs.privacy = { ...fresh.privacy, updated_at: nowStr, updated_by: actorName };
    }
    if (target === 'all' || target === 'terms') {
      nextDocs.terms = { ...fresh.terms, updated_at: nowStr, updated_by: actorName };
    }
    if (target === 'all' || target === 'cookie') {
      if (fresh.cookie) {
        nextDocs.cookie = { ...fresh.cookie, updated_at: nowStr, updated_by: actorName };
      }
    }

    const seq = ++this.legalDocsWriteSeq;
    const cfg = this.getMysqlCustomConfig();
    const mysqlConfigured = isMysqlConfigured(cfg);
    if (mysqlConfigured) {
      const writeCfg: Partial<MysqlConfig> = {
        ...cfg,
        connectTimeout: Math.max(cfg?.connectTimeout || 0, 8000),
        bypassCircuitBreaker: true,
      };
      try {
        if (target === 'all' || target === 'privacy') await mysqlSaveLegalDocument(nextDocs.privacy, writeCfg);
        if (target === 'all' || target === 'terms') await mysqlSaveLegalDocument(nextDocs.terms, writeCfg);
        if ((target === 'all' || target === 'cookie') && nextDocs.cookie) {
          await mysqlSaveLegalDocument(nextDocs.cookie, writeCfg);
        }
        this.mysqlConnected = true;
        this.mysqlLastError = null;
        this.lastMysqlWriteTime = Date.now();
      } catch (err: unknown) {
        const mysqlError = err instanceof Error ? err.message : String(err);
        this.mysqlLastError = mysqlError;
        console.warn(`[MySQL] Failed to reset legal_documents.${target}:`, mysqlError);
        return {
          documents: docs,
          mysqlSaved: false,
          mysqlConfigured: true,
          mysqlError,
        };
      }
    }

    if (this.legalDocsWriteSeq === seq) {
      this.data.legal_documents = nextDocs;
      this.flushPendingSave();
      this.bumpDataVersion();
    }
    return {
      documents: nextDocs,
      mysqlSaved: mysqlConfigured,
      mysqlConfigured,
    };
  }

  public getUserManualConfig(): UserManualConfig {
    if (!this.data.user_manual) {
      const b = this.getResolvedBranding();
      this.data.user_manual = createDefaultUserManual({
        siteTitle: b.title,
        siteSubtitle: b.subtitle,
        shortSubtitle: b.shortSubtitle,
        version: this.getLatestVersion(),
      });
    }
    return this.data.user_manual;
  }

  public async saveUserManualImmediate(
    patch: Partial<UserManualConfig>,
    actorName = 'admin'
  ): Promise<{
    manual: UserManualConfig;
    mysqlSaved: boolean;
    mysqlConfigured: boolean;
    mysqlError?: string;
  }> {
    const current = this.getUserManualConfig();
    const b = this.getResolvedBranding();
    const normalized = normalizeUserManualConfig(
      {
        ...current,
        ...patch,
        updated_at: formatDateTimeSQL(getBangkokNow()),
        updated_by: actorName,
      },
      {
        siteTitle: b.title,
        siteSubtitle: b.subtitle,
        shortSubtitle: b.shortSubtitle,
        version: this.getLatestVersion(),
      }
    );
    const seq = ++this.userManualWriteSeq;
    const res = await this.saveSettingToMysqlStrict('user_manual', normalized);
    if (res.mysqlConfigured && !res.mysqlSaved) {
      return {
        manual: current,
        mysqlSaved: false,
        mysqlConfigured: true,
        mysqlError: res.mysqlError,
      };
    }
    if (this.userManualWriteSeq === seq) {
      this.data.user_manual = normalized;
      this.flushPendingSave();
      this.bumpDataVersion();
    }
    return {
      manual: normalized,
      mysqlSaved: res.mysqlSaved,
      mysqlConfigured: res.mysqlConfigured,
      mysqlError: res.mysqlError,
    };
  }

  public async resetUserManualToDefaultsImmediate(
    actorName = 'admin'
  ): Promise<{
    manual: UserManualConfig;
    mysqlSaved: boolean;
    mysqlConfigured: boolean;
    mysqlError?: string;
  }> {
    const current = this.getUserManualConfig();
    const b = this.getResolvedBranding();
    const fresh = createDefaultUserManual({
      siteTitle: b.title,
      siteSubtitle: b.subtitle,
      shortSubtitle: b.shortSubtitle,
      version: this.getLatestVersion(),
    });
    fresh.updated_by = actorName;
    const seq = ++this.userManualWriteSeq;
    const res = await this.saveSettingToMysqlStrict('user_manual', fresh);
    if (res.mysqlConfigured && !res.mysqlSaved) {
      return {
        manual: current,
        mysqlSaved: false,
        mysqlConfigured: true,
        mysqlError: res.mysqlError,
      };
    }
    if (this.userManualWriteSeq === seq) {
      this.data.user_manual = fresh;
      this.flushPendingSave();
      this.bumpDataVersion();
    }
    return {
      manual: fresh,
      mysqlSaved: res.mysqlSaved,
      mysqlConfigured: res.mysqlConfigured,
      mysqlError: res.mysqlError,
    };
  }

  public getCompactCustomTasks(): CompactCustomTaskItem[] {
    if (!Array.isArray(this.data.compact_custom_tasks)) {
      this.data.compact_custom_tasks = [];
    }
    return this.data.compact_custom_tasks;
  }

  public async addCompactCustomTask(
    item: Omit<CompactCustomTaskItem, 'id'>
  ): Promise<{ task: CompactCustomTaskItem; mysqlSaved: boolean; mysqlError?: string }> {
    const list = this.getCompactCustomTasks();
    const nextId = Math.max(0, ...list.map((t) => Number(t.id) || 0)) + 1;
    const nowStr = formatDateTimeSQL(getBangkokNow());
    const saved: CompactCustomTaskItem = {
      id: nextId,
      date: String(item.date || '').trim(),
      time_display: String(item.time_display || '').trim() || '09.30 น.',
      title: String(item.title || '').trim(),
      operator: String(item.operator || '').trim() || 'ฝ่ายป้องกันฯ',
      location: String(item.location || '').trim() || '-',
      action: String(item.action || '').trim() || '-',
      note: String(item.note || '').trim() || '-',
      created_by: String(item.created_by || '').trim() || 'admin',
      created_at: nowStr,
    };
    list.push(saved);
    this.data.compact_custom_tasks = list;
    this.flushPendingSave();
    this.bumpDataVersion();

    let mysqlSaved = false;
    let mysqlError: string | undefined;
    const cfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(cfg)) {
      try {
        await mysqlSaveCompactCustomTask(saved, cfg);
        mysqlSaved = true;
      } catch (err) {
        mysqlError = err instanceof Error ? err.message : String(err);
        console.warn('Failed to save compact custom task to MySQL:', err);
      }
    }
    return { task: saved, mysqlSaved, mysqlError };
  }

  public async saveCompactCustomTasksBatch(
    items: Array<Partial<CompactCustomTaskItem>>,
    actorName = 'admin'
  ): Promise<{ tasks: CompactCustomTaskItem[]; mysqlSaved: boolean; mysqlError?: string }> {
    const existingList = this.getCompactCustomTasks();
    const existingById = new Map(existingList.map((t) => [Number(t.id), t]));
    const nowStr = formatDateTimeSQL(getBangkokNow());
    let nextId = Math.max(0, ...existingList.map((t) => Number(t.id) || 0)) + 1;
    const usedIds = new Set<number>();

    const normalized: CompactCustomTaskItem[] = [];
    for (const raw of items) {
      const dateStr = String(raw.date || '').trim();
      const titleStr = String(raw.title || '').trim();
      if (!dateStr || !titleStr) continue;
      let id = Number(raw.id);
      if (!Number.isFinite(id) || id <= 0 || usedIds.has(id)) {
        id = nextId++;
      }
      usedIds.add(id);
      const prev = existingById.get(id);
      normalized.push({
        id,
        date: dateStr,
        time_display: String(raw.time_display || '').trim() || '09.30 น.',
        title: titleStr,
        operator: String(raw.operator || '').trim() || 'ฝ่ายป้องกันฯ',
        location: String(raw.location || '').trim() || '-',
        action: String(raw.action || '').trim() || '-',
        note: String(raw.note || '').trim() || '-',
        created_by: prev?.created_by || String(raw.created_by || '').trim() || actorName || 'admin',
        created_at: prev?.created_at || nowStr,
      });
    }

    this.data.compact_custom_tasks = normalized;
    this.flushPendingSave();
    this.bumpDataVersion();

    let mysqlSaved = false;
    let mysqlError: string | undefined;
    const cfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(cfg)) {
      try {
        await mysqlSaveCompactCustomTasksBatch(normalized, cfg);
        mysqlSaved = true;
      } catch (err) {
        mysqlError = err instanceof Error ? err.message : String(err);
        console.warn('Failed to batch save compact custom tasks to MySQL:', err);
      }
    }
    return { tasks: normalized, mysqlSaved, mysqlError };
  }

  public async deleteCompactCustomTask(taskId: number): Promise<{ mysqlSaved: boolean; mysqlError?: string }> {
    const list = this.getCompactCustomTasks();
    this.data.compact_custom_tasks = list.filter((t) => Number(t.id) !== Number(taskId));
    this.flushPendingSave();
    this.bumpDataVersion();

    let mysqlSaved = false;
    let mysqlError: string | undefined;
    const cfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(cfg)) {
      try {
        await mysqlDeleteCompactCustomTask(taskId, cfg);
        mysqlSaved = true;
      } catch (err) {
        mysqlError = err instanceof Error ? err.message : String(err);
        console.warn('Failed to delete compact custom task from MySQL:', err);
      }
    }
    return { mysqlSaved, mysqlError };
  }

  public getCompactEventAdditions(): Record<string, CompactEventAddition> {
    if (!this.data.compact_event_additions || typeof this.data.compact_event_additions !== 'object') {
      this.data.compact_event_additions = {};
    }
    return this.data.compact_event_additions;
  }

  public async saveCompactEventAddition(
    eventId: number,
    payload: {
      sub_items: CompactEventSubItem[];
      operator_override?: string;
      note_override?: string;
    },
    actorName = 'admin'
  ): Promise<{ addition: CompactEventAddition; mysqlSaved: boolean; mysqlError?: string }> {
    const map = this.getCompactEventAdditions();
    const nowStr = formatDateTimeSQL(getBangkokNow());
    const cleanItems: CompactEventSubItem[] = (Array.isArray(payload.sub_items) ? payload.sub_items : [])
      .map((item) => ({
        time_display: String(item.time_display || '').trim(),
        title: String(item.title || '').trim(),
        placement: (item.placement === 'after' ? 'after' : 'before') as 'before' | 'after',
      }))
      .filter((item) => item.title.length > 0);

    const operatorOverride = String(payload.operator_override || '').trim();
    const noteOverride = String(payload.note_override || '').trim();

    const record: CompactEventAddition = {
      event_id: eventId,
      sub_items: cleanItems,
      operator_override: operatorOverride || undefined,
      note_override: noteOverride || undefined,
      updated_at: nowStr,
      updated_by: actorName,
    };

    if (cleanItems.length === 0 && !operatorOverride && !noteOverride) {
      delete map[String(eventId)];
    } else {
      map[String(eventId)] = record;
    }

    this.data.compact_event_additions = map;
    this.flushPendingSave();
    this.bumpDataVersion();

    let mysqlSaved = false;
    let mysqlError: string | undefined;
    const cfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(cfg)) {
      try {
        await mysqlSaveCompactEventAddition(record, cfg);
        mysqlSaved = true;
      } catch (err) {
        mysqlError = err instanceof Error ? err.message : String(err);
        console.warn('Failed to save compact event addition to MySQL:', err);
      }
    }

    return { addition: record, mysqlSaved, mysqlError };
  }

  public logAudit(
    username: string,
    actorName: string,
    action: string,
    targetType: string,
    targetId: string | number | null,
    detail: string
  ): void {
    const entry: AuditLogEntry = {
      id: Math.max(0, ...(this.data.audit_logs || []).map((x) => x.id)) + 1,
      username,
      actor_name: actorName,
      action,
      target_type: targetType,
      target_id: targetId !== null && targetId !== undefined && String(targetId).trim() !== '' ? String(targetId) : null,
      detail,
      created_at: formatDateTimeSQL(getBangkokNow()),
    };
    if (!Array.isArray(this.data.audit_logs)) this.data.audit_logs = [];
    this.data.audit_logs.unshift(entry);
    if (this.data.audit_logs.length > 500) this.data.audit_logs = this.data.audit_logs.slice(0, 500);
    this.save(false);
    this.trackMysqlAux((cfg) => mysqlInsertAuditLog(entry, cfg), 'audit_logs');
  }

  public getLastAuditClear(): LastAuditClearRecord | null {
    return this.data.last_audit_clear || null;
  }

  private applyClearAuditLogsLocal(username?: string, actorName?: string): {
    clearedCount: number;
    entry: AuditLogEntry;
    lastClear: LastAuditClearRecord;
  } {
    const prevLogs = this.data.audit_logs || [];
    const clearedCount = prevLogs.length;
    const cleanUser = String(username || 'system').trim() || 'system';
    const cleanActor = String(actorName || cleanUser).trim() || cleanUser;
    const nowSQL = formatDateTimeSQL(getBangkokNow());
    const entry: AuditLogEntry = {
      id: 1,
      username: cleanUser,
      actor_name: cleanActor,
      action: 'CLEAR_AUDIT_LOGS',
      target_type: 'audit',
      target_id: null,
      detail: `ล้างประวัติการใช้งานระบบทั้งหมด (${clearedCount.toLocaleString('th-TH')} รายการ) โดย ${cleanActor} (@${cleanUser}) เมื่อ ${nowSQL}`,
      created_at: nowSQL,
    };
    const lastClear: LastAuditClearRecord = {
      username: cleanUser,
      actor_name: cleanActor,
      cleared_count: clearedCount,
      cleared_at: nowSQL,
    };
    this.data.audit_logs = [entry];
    this.data.last_audit_clear = lastClear;
    this.flushPendingSave();
    this.bumpDataVersion();
    return { clearedCount, entry, lastClear };
  }

  public clearAuditLogs(username?: string, actorName?: string): number {
    const { clearedCount, entry, lastClear } = this.applyClearAuditLogsLocal(username, actorName);
    this.trackMysqlAux((cfg) => mysqlClearAuditLogsAndRecord(entry, lastClear, cfg), 'audit_logs_clear');
    return clearedCount;
  }

  public async clearAuditLogsImmediate(
    username?: string,
    actorName?: string
  ): Promise<{
    clearedCount: number;
    mysqlSaved: boolean;
    mysqlError?: string;
    entry: AuditLogEntry;
    lastClear: LastAuditClearRecord;
  }> {
    const { clearedCount, entry, lastClear } = this.applyClearAuditLogsLocal(username, actorName);
    const cfg = this.getMysqlCustomConfig();
    if (!isMysqlConfigured(cfg)) {
      return { clearedCount, mysqlSaved: false, entry, lastClear };
    }
    try {
      await mysqlClearAuditLogsAndRecord(entry, lastClear, cfg);
      this.mysqlConnected = true;
      this.mysqlLastError = null;
      this.lastMysqlWriteTime = Date.now();
      const savedMeta: LastAuditClearRecord = { ...lastClear, mysql_saved: true };
      this.data.last_audit_clear = savedMeta;
      this.save(false);
      return { clearedCount, mysqlSaved: true, entry, lastClear: savedMeta };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.mysqlLastError = msg;
      console.warn('[MySQL] Failed to clear & record audit_logs:', msg);
      return { clearedCount, mysqlSaved: false, mysqlError: msg, entry, lastClear };
    }
  }

  public logLineDelivery(log: Omit<LineDeliveryLog, 'id' | 'created_at'>): void {
    const item: LineDeliveryLog = {
      id: Math.max(0, ...(this.data.line_logs || []).map((x) => x.id)) + 1,
      created_at: formatDateTimeSQL(getBangkokNow()),
      ...log,
    };
    if (!Array.isArray(this.data.line_logs)) this.data.line_logs = [];
    this.data.line_logs.unshift(item);
    if (this.data.line_logs.length > 300) this.data.line_logs = this.data.line_logs.slice(0, 300);
    this.save(false);
  }

  public clearLineLogs(): number {
    const count = (this.data.line_logs || []).length;
    this.data.line_logs = [];
    this.save(true);
    return count;
  }

  public clearLineDiscoveredTargets(): number {
    const count = (this.data.line_discovered_targets || []).length;
    this.data.line_discovered_targets = [];
    this.save(true);
    return count;
  }

  public recordLineDiscoveredTarget(target: Partial<LineDiscoveredTarget>): LineDiscoveredTarget | null {
    const tid = String(target.target_id || '').trim();
    if (!tid) return null;
    if (!Array.isArray(this.data.line_discovered_targets)) this.data.line_discovered_targets = [];
    const idx = this.data.line_discovered_targets.findIndex((t) => t.target_id === tid);
    const prev = idx >= 0 ? this.data.line_discovered_targets[idx] : null;
    const fullTarget: LineDiscoveredTarget = {
      target_id: tid,
      source_type: target.source_type || prev?.source_type || 'user',
      display_name: target.display_name || prev?.display_name || tid,
      last_event_type: target.last_event_type || 'webhook',
      last_seen_at: target.last_seen_at || formatDateTimeSQL(getBangkokNow()),
      event_count: target.event_count ?? (prev ? prev.event_count + 1 : 1),
    };
    if (idx >= 0) {
      this.data.line_discovered_targets[idx] = fullTarget;
    } else {
      this.data.line_discovered_targets.unshift(fullTarget);
    }
    this.save(false);
    return fullTarget;
  }

  public recordSyncActivity(log: Omit<SyncActivityLog, 'id' | 'created_at'>): void {
    const maxExisting = Math.max(0, ...(this.data.sync_activity_logs || []).map((x) => Number(x.id) || 0));
    const nextId = Math.max(Number(this.data.nextIds?.sync_activity || 1), maxExisting + 1);
    if (this.data.nextIds) this.data.nextIds.sync_activity = nextId + 1;
    const item: SyncActivityLog = {
      id: nextId,
      created_at: formatDateTimeSQL(getBangkokNow()),
      ...log,
    };
    if (!Array.isArray(this.data.sync_activity_logs)) this.data.sync_activity_logs = [];
    this.data.sync_activity_logs.unshift(item);
    if (this.data.sync_activity_logs.length > 400) this.data.sync_activity_logs = this.data.sync_activity_logs.slice(0, 400);
    this.save(false);
  }

  public getSyncActivityLogs(limit = 100): SyncActivityLog[] {
    return (this.data.sync_activity_logs || []).slice(0, limit);
  }

  public getSyncActivitySummary() {
    const logs = this.data.sync_activity_logs || [];
    const gcalLogs = logs.filter((l) => l.channel === 'google_calendar');
    const mysqlLogs = logs.filter((l) => l.channel === 'mysql');
    return {
      total: logs.length,
      successCount: logs.filter((l) => l.status === 'success').length,
      failedCount: logs.filter((l) => l.status === 'failed').length,
      gcalCount: gcalLogs.length,
      mysqlCount: mysqlLogs.length,
      lastGcalAt: gcalLogs[0]?.created_at || null,
      lastMysqlAt: mysqlLogs[0]?.created_at || null,
    };
  }

  public clearSyncActivityLogs(): number {
    const count = (this.data.sync_activity_logs || []).length;
    this.data.sync_activity_logs = [];
    this.save(true);
    return count;
  }

  public recordBackupLog(log: Omit<BackupLogItem, 'id' | 'created_at'>): BackupLogItem {
    const item: BackupLogItem = {
      id: Math.max(0, ...(this.data.backup_logs || []).map((x) => x.id)) + 1,
      created_at: formatDateTimeSQL(getBangkokNow()),
      ...log,
    };
    if (!Array.isArray(this.data.backup_logs)) this.data.backup_logs = [];
    this.data.backup_logs.unshift(item);
    this.save(false);
    return item;
  }

  public getBackupLogs(limit = 50): BackupLogItem[] {
    return (this.data.backup_logs || []).slice(0, limit);
  }

  public clearBackupLogs(): number {
    const count = (this.data.backup_logs || []).length;
    this.data.backup_logs = [];
    this.save(true);
    return count;
  }

  public getBackupSchedules(): BackupScheduledQueueItem[] {
    return this.data.backup_schedules || [];
  }

  public saveBackupSchedule(item: Partial<BackupScheduledQueueItem>): BackupScheduledQueueItem {
    if (!Array.isArray(this.data.backup_schedules)) this.data.backup_schedules = [];
    const nowStr = formatDateTimeSQL(getBangkokNow());
    let saved: BackupScheduledQueueItem;
    if (item.id) {
      const idx = this.data.backup_schedules.findIndex((s) => s.id === item.id);
      if (idx >= 0) {
        saved = {
          ...this.data.backup_schedules[idx],
          ...item,
          description: String(item.description ?? this.data.backup_schedules[idx].description ?? ''),
        };
        this.data.backup_schedules[idx] = saved;
      } else {
        saved = {
          id: item.id,
          name: item.name || 'สำรองข้อมูล',
          scope: item.scope || 'full',
          frequency: item.frequency || 'daily',
          weekday: item.weekday ?? 0,
          time: item.time || '02:00',
          retention_count: item.retention_count || 7,
          description: String(item.description || ''),
          enabled: item.enabled ?? true,
          last_run_at: item.last_run_at || null,
          last_run_status: item.last_run_status || null,
          last_archive_name: item.last_archive_name || null,
          created_at: item.created_at || nowStr,
        };
        this.data.backup_schedules.push(saved);
      }
    } else {
      const nextId = Math.max(0, ...this.data.backup_schedules.map((x) => x.id)) + 1;
      saved = {
        id: nextId,
        name: item.name || 'สำรองข้อมูล',
        scope: item.scope || 'full',
        frequency: item.frequency || 'daily',
        weekday: item.weekday ?? 0,
        time: item.time || '02:00',
        retention_count: item.retention_count || 7,
        description: String(item.description || ''),
        enabled: item.enabled ?? true,
        last_run_at: item.last_run_at || null,
        last_run_status: item.last_run_status || null,
        last_archive_name: item.last_archive_name || null,
        created_at: nowStr,
      };
      this.data.backup_schedules.push(saved);
    }
    if (this.data.nextIds && saved.id >= Number(this.data.nextIds.backup_schedule || 1)) {
      this.data.nextIds.backup_schedule = saved.id + 1;
    }
    this.save(true);
    const toSync = saved;
    this.trackMysqlAux((cfg) => mysqlSaveBackupSchedule(toSync, cfg), 'backup_schedules');
    return saved;
  }

  public deleteBackupSchedule(id: number): boolean {
    if (!Array.isArray(this.data.backup_schedules)) return false;
    const initialLen = this.data.backup_schedules.length;
    this.data.backup_schedules = this.data.backup_schedules.filter((x) => x.id !== id);
    const deleted = this.data.backup_schedules.length < initialLen;
    if (deleted) {
      this.save(true);
      this.trackMysqlAux((cfg) => mysqlDeleteBackupSchedule(id, cfg), 'delete_backup_schedule');
    }
    return deleted;
  }

  public getBackupSettings(): BackupSettings {
    if (!this.data.backup_settings) {
      this.data.backup_settings = createDefaultBackupSettings();
    }
    return this.data.backup_settings;
  }

  public updateBackupSettings(patch: Partial<BackupSettings>): BackupSettings {
    this.data.backup_settings = { ...this.getBackupSettings(), ...patch };
    this.save(true);
    const snapshot = this.data.backup_settings;
    this.trackMysqlAux(
      (cfg) => mysqlSaveAppSettingStrict('backup_settings', snapshot, cfg),
      'backup_settings'
    );
    return this.data.backup_settings;
  }

  public recordFileMaintenanceLog(log: Omit<ServerFileMaintenanceLogItem, 'id' | 'created_at'>): void {
    const item: ServerFileMaintenanceLogItem = {
      id: Math.max(0, ...(this.data.server_file_maintenance_logs || []).map((x) => x.id)) + 1,
      created_at: formatDateTimeSQL(getBangkokNow()),
      ...log,
    };
    if (!Array.isArray(this.data.server_file_maintenance_logs)) this.data.server_file_maintenance_logs = [];
    this.data.server_file_maintenance_logs.unshift(item);
    this.save(false);
  }

  public getFileMaintenanceLogs(limit = 50): ServerFileMaintenanceLogItem[] {
    return (this.data.server_file_maintenance_logs || []).slice(0, limit);
  }

  public clearFileMaintenanceLogs(): number {
    const count = (this.data.server_file_maintenance_logs || []).length;
    this.data.server_file_maintenance_logs = [];
    this.save(true);
    return count;
  }

  public getCeremonialTeams(): CeremonialTeam[] {
    return this.data.ceremonial_teams || [];
  }

  public async saveCeremonialTeam(
    team: Partial<CeremonialTeam> & { name: string; member_ids: number[] }
  ): Promise<CeremonialTeam> {
    if (!Array.isArray(this.data.ceremonial_teams)) this.data.ceremonial_teams = [];
    const nowStr = formatDateTimeSQL(getBangkokNow());
    const idx = team.id ? this.data.ceremonial_teams.findIndex((t) => t.id === team.id) : -1;
    let saved: CeremonialTeam;
    if (idx >= 0) {
      const prev = this.data.ceremonial_teams[idx];
      saved = {
        ...prev,
        ...team,
        id: prev.id,
        updated_at: nowStr,
      };
      this.data.ceremonial_teams[idx] = saved;
    } else {
      const nextId =
        this.data.nextIds.ceremonial_teams ||
        Math.max(0, ...this.data.ceremonial_teams.map((t) => t.id || 0)) + 1;
      this.data.nextIds.ceremonial_teams = nextId + 1;
      saved = {
        id: team.id || nextId,
        name: team.name,
        description: team.description || '',
        leader_id: team.leader_id ?? null,
        member_ids: Array.isArray(team.member_ids) ? team.member_ids : [],
        is_active: team.is_active !== false,
        sort_order: team.sort_order ?? this.data.ceremonial_teams.length + 1,
        created_at: nowStr,
        updated_at: nowStr,
      };
      this.data.ceremonial_teams.push(saved);
    }
    this.save(true);
    const toSync = saved;
    this.trackMysqlAux((cfg) => mysqlSaveCeremonialTeam(toSync, cfg), 'ceremonial_teams');
    return saved;
  }

  public async deleteCeremonialTeam(id: number): Promise<CeremonialTeam | null> {
    if (!Array.isArray(this.data.ceremonial_teams)) return null;
    const target = this.data.ceremonial_teams.find((t) => t.id === id) || null;
    if (!target) return null;
    this.data.ceremonial_teams = this.data.ceremonial_teams.filter((t) => t.id !== id);
    this.save(true);
    this.trackMysqlAux((cfg) => mysqlDeleteCeremonialTeam(id, cfg), 'delete_ceremonial_team');
    return target;
  }

  public getPersonLeaves(personId?: number): PersonLeaveRecord[] {
    const leaves = this.data.person_leaves || [];
    return personId ? leaves.filter((l) => l.person_id === personId) : leaves;
  }

  private applyPersonDutyState(
    personId: number,
    category: 'leave' | 'travel' | 'normal',
    record?: Pick<PersonLeaveRecord, 'leave_type' | 'location' | 'start_datetime' | 'end_datetime' | 'details'>
  ): boolean {
    const person = (this.data.responsible_persons || []).find((p) => p.id === personId);
    if (!person) return false;
    const nextCat = category === 'normal' || !record ? 'normal' : category;
    const nextLeaveType = nextCat === 'normal' ? null : (record?.leave_type ?? null);
    const nextLocation = nextCat === 'normal' ? null : (record?.location ?? null);
    const nextStart = nextCat === 'normal' ? null : (record?.start_datetime ?? null);
    const nextEnd = nextCat === 'normal' ? null : (record?.end_datetime ?? null);
    const nextDetails = nextCat === 'normal' ? null : (record?.details ?? null);
    const changed =
      (person.status_category || 'normal') !== nextCat ||
      (person.leave_type ?? null) !== nextLeaveType ||
      (person.location ?? null) !== nextLocation ||
      (person.start_datetime ?? null) !== nextStart ||
      (person.end_datetime ?? null) !== nextEnd ||
      (person.details ?? null) !== nextDetails;
    if (!changed) return false;
    person.status_category = nextCat;
    person.leave_type = nextLeaveType;
    person.location = nextLocation;
    person.start_datetime = nextStart;
    person.end_datetime = nextEnd;
    person.details = nextDetails;
    return true;
  }

  private reconcilePersonDutyState(personId: number, nowSQL?: string): boolean {
    const refNow = nowSQL || formatDateTimeSQL(getBangkokNow());
    type Candidate = {
      category: 'leave' | 'travel';
      record: PersonLeaveRecord;
      startNorm: string;
      endNorm: string;
    };
    const candidates: Candidate[] = [];
    for (const l of this.data.person_leaves || []) {
      if (Number(l.person_id) !== Number(personId)) continue;
      const startNorm = normalizeDutyDateTimeBoundary(l.start_datetime, '00:00:00');
      const endNorm = normalizeDutyDateTimeBoundary(l.end_datetime, '23:59:59');
      if (endNorm && endNorm >= refNow) {
        candidates.push({ category: 'leave', record: l, startNorm, endNorm });
      }
    }
    for (const t of this.data.person_travels || []) {
      if (Number(t.person_id) !== Number(personId)) continue;
      const startNorm = normalizeDutyDateTimeBoundary(t.start_datetime, '00:00:00');
      const endNorm = normalizeDutyDateTimeBoundary(t.end_datetime, '23:59:59');
      if (endNorm && endNorm >= refNow) {
        candidates.push({ category: 'travel', record: t, startNorm, endNorm });
      }
    }
    if (candidates.length === 0) {
      return this.applyPersonDutyState(personId, 'normal');
    }
    const sortCand = (a: Candidate, b: Candidate) => {
      const cmp = a.startNorm.localeCompare(b.startNorm);
      if (cmp !== 0) return cmp;
      if (a.category !== b.category) return a.category === 'leave' ? -1 : 1;
      return (Number(a.record.id) || 0) - (Number(b.record.id) || 0);
    };
    const active = candidates.filter((c) => !c.startNorm || c.startNorm <= refNow).sort(sortCand);
    const chosen = active[0] || candidates.sort(sortCand)[0];
    return this.applyPersonDutyState(personId, chosen.category, chosen.record);
  }

  public async saveLeaveRecord(
    record: Partial<PersonLeaveRecord> & {
      person_id: number;
      leave_type: string;
      start_datetime: string;
      end_datetime: string;
    },
    actorName = 'admin'
  ): Promise<PersonLeaveRecord> {
    if (!Array.isArray(this.data.person_leaves)) this.data.person_leaves = [];
    const nowStr = formatDateTimeSQL(getBangkokNow());
    const idx = record.id ? this.data.person_leaves.findIndex((l) => l.id === record.id) : -1;
    let saved: PersonLeaveRecord;
    if (idx >= 0) {
      const prev = this.data.person_leaves[idx];
      saved = {
        ...prev,
        ...record,
        id: prev.id,
        status_category: 'leave',
        location: record.location ?? null,
        details: record.details ?? null,
      };
      this.data.person_leaves[idx] = saved;
    } else {
      const nextId =
        this.data.nextIds.person_leaves ||
        Math.max(0, ...this.data.person_leaves.map((l) => l.id || 0)) + 1;
      this.data.nextIds.person_leaves = nextId + 1;
      saved = {
        id: record.id || nextId,
        person_id: record.person_id,
        status_category: 'leave',
        leave_type: record.leave_type,
        location: record.location ?? null,
        start_datetime: record.start_datetime,
        end_datetime: record.end_datetime,
        details: record.details ?? null,
        created_by: record.created_by || actorName,
        created_at: record.created_at || nowStr,
        mysql_leave_id: record.mysql_leave_id ?? null,
        source_event_id: record.source_event_id ?? null,
      };
      this.data.person_leaves.push(saved);
    }
    this.reconcilePersonDutyState(saved.person_id);
    this.save(true);
    const updatedPerson = (this.data.responsible_persons || []).find((p) => p.id === saved.person_id);
    this.trackMysqlAux(async (cfg) => {
      await mysqlSaveLeaveRecord(saved, cfg);
      if (updatedPerson) await mysqlSavePerson(updatedPerson, cfg);
    }, 'saveLeaveRecord');
    return saved;
  }

  public async saveLeaveRecordsBatch(
    personIds: number[],
    payload: {
      leave_type: string;
      location?: string | null;
      start_datetime: string;
      end_datetime: string;
      details?: string | null;
    },
    actorName = 'admin'
  ): Promise<PersonLeaveRecord[]> {
    const results: PersonLeaveRecord[] = [];
    for (const pid of personIds) {
      const saved = await this.saveLeaveRecord(
        {
          person_id: pid,
          leave_type: payload.leave_type,
          location: payload.location ?? null,
          start_datetime: payload.start_datetime,
          end_datetime: payload.end_datetime,
          details: payload.details ?? null,
        },
        actorName
      );
      results.push(saved);
    }
    return results;
  }

  public async deleteLeaveRecord(id: number, _actorName?: string): Promise<void> {
    if (!Array.isArray(this.data.person_leaves)) return;
    const removed = this.data.person_leaves.find((l) => l.id === id);
    this.data.person_leaves = this.data.person_leaves.filter((l) => l.id !== id);
    if (removed) {
      this.reconcilePersonDutyState(removed.person_id);
    }
    this.save(true);
    const updatedPerson = removed
      ? (this.data.responsible_persons || []).find((p) => p.id === removed.person_id)
      : undefined;
    const remoteLeaveId = Number(removed?.mysql_leave_id || id);
    this.trackMysqlAux(async (cfg) => {
      await mysqlDeleteLeaveRecord(remoteLeaveId, cfg);
      if (updatedPerson) await mysqlSavePerson(updatedPerson, cfg);
    }, 'deleteLeaveRecord');
  }

  public getPersonTravels(personId?: number): PersonLeaveRecord[] {
    const travels = this.data.person_travels || [];
    return personId ? travels.filter((t) => t.person_id === personId) : travels;
  }

  public async saveTravelRecord(
    record: Partial<PersonLeaveRecord> & {
      person_id: number;
      leave_type: string;
      start_datetime: string;
      end_datetime: string;
    },
    actorName = 'admin'
  ): Promise<PersonLeaveRecord> {
    if (!Array.isArray(this.data.person_travels)) this.data.person_travels = [];
    const nowStr = formatDateTimeSQL(getBangkokNow());
    const idx = record.id ? this.data.person_travels.findIndex((t) => t.id === record.id) : -1;
    let saved: PersonLeaveRecord;
    if (idx >= 0) {
      const prev = this.data.person_travels[idx];
      saved = {
        ...prev,
        ...record,
        id: prev.id,
        status_category: 'travel',
        location: record.location ?? null,
        details: record.details ?? null,
      };
      this.data.person_travels[idx] = saved;
    } else {
      const nextId =
        this.data.nextIds.person_travels ||
        Math.max(0, ...this.data.person_travels.map((t) => t.id || 0)) + 1;
      this.data.nextIds.person_travels = nextId + 1;
      saved = {
        id: record.id || nextId,
        person_id: record.person_id,
        status_category: 'travel',
        leave_type: record.leave_type,
        location: record.location ?? null,
        start_datetime: record.start_datetime,
        end_datetime: record.end_datetime,
        details: record.details ?? null,
        created_by: record.created_by || actorName,
        created_at: record.created_at || nowStr,
        mysql_travel_id: record.mysql_travel_id ?? null,
        source_event_id: record.source_event_id ?? null,
      };
      this.data.person_travels.push(saved);
    }
    this.reconcilePersonDutyState(saved.person_id);
    this.save(true);
    const updatedPerson = (this.data.responsible_persons || []).find((p) => p.id === saved.person_id);
    this.trackMysqlAux(async (cfg) => {
      await mysqlSaveTravelRecord(saved, cfg);
      if (updatedPerson) await mysqlSavePerson(updatedPerson, cfg);
    }, 'saveTravelRecord');
    return saved;
  }

  public async saveTravelRecordsBatch(
    persons: ResponsiblePerson[],
    payload: {
      travel_type?: string;
      leave_type?: string;
      location?: string | null;
      start_datetime: string;
      end_datetime: string;
      details?: string | null;
    },
    actorName = 'admin'
  ): Promise<PersonLeaveRecord[]> {
    const travelType = String(payload.travel_type || payload.leave_type || 'ไปราชการ').trim() || 'ไปราชการ';
    const existingMaxRemote = Math.max(
      0,
      ...(this.data.person_travels || []).map((t) => Math.max(Number(t.mysql_travel_id) || 0, Number(t.id) || 0))
    );
    const sharedMysqlTravelId = existingMaxRemote + 1;
    const results: PersonLeaveRecord[] = [];
    for (const p of persons) {
      const saved = await this.saveTravelRecord(
        {
          person_id: p.id,
          leave_type: travelType,
          location: payload.location ?? null,
          start_datetime: payload.start_datetime,
          end_datetime: payload.end_datetime,
          details: payload.details ?? null,
          mysql_travel_id: sharedMysqlTravelId,
        },
        actorName
      );
      results.push(saved);
    }
    return results;
  }

  public async deleteTravelRecord(id: number, _actorName?: string): Promise<void> {
    if (!Array.isArray(this.data.person_travels)) return;
    const removed = this.data.person_travels.find((t) => t.id === id);
    this.data.person_travels = this.data.person_travels.filter((t) => t.id !== id);
    if (removed) {
      this.reconcilePersonDutyState(removed.person_id);
    }
    this.save(true);
    const updatedPerson = removed
      ? (this.data.responsible_persons || []).find((p) => p.id === removed.person_id)
      : undefined;
    const remoteTravelId = Number(removed?.mysql_travel_id || id);
    const removedPersonId = removed?.person_id;
    this.trackMysqlAux(async (cfg) => {
      await mysqlDeleteTravelRecord(remoteTravelId, cfg, removedPersonId);
      if (updatedPerson) await mysqlSavePerson(updatedPerson, cfg);
    }, 'deleteTravelRecord');
  }

  public getAwayRecords(
    opts?:
      | string
      | {
          nowSQL?: string;
          dateYMD?: string;
          includeUpcoming?: boolean;
          alertMode?: boolean;
          upcomingLeadDays?: number;
        }
  ): AwayRecordItem[] {
    let targetDate = formatYMD(getBangkokNow());
    let nowSQLNorm = '';
    let includeUpcoming = false;
    let upcomingLeadDays = 1;
    if (typeof opts === 'string') {
      targetDate = opts.slice(0, 10);
    } else if (opts && typeof opts === 'object') {
      if (opts.dateYMD) targetDate = opts.dateYMD.slice(0, 10);
      else if (opts.nowSQL) targetDate = opts.nowSQL.slice(0, 10);
      if (opts.nowSQL) {
        nowSQLNorm = normalizeDutyDateTimeBoundary(opts.nowSQL, '00:00:00');
      }
      if (opts.includeUpcoming || opts.alertMode) includeUpcoming = true;
      if (typeof opts.upcomingLeadDays === 'number' && Number.isFinite(opts.upcomingLeadDays)) {
        upcomingLeadDays = Math.max(0, Math.floor(opts.upcomingLeadDays));
      }
    }

    const maxUpcomingStartDate = includeUpcoming ? addDaysToYMD(targetDate, upcomingLeadDays) : targetDate;
    const isRecordVisible = (startRaw: unknown, endRaw: unknown): { visible: boolean; isUpcoming: boolean } => {
      const startYMD = String(startRaw || '').trim().slice(0, 10);
      const endYMD = String(endRaw || '').trim().slice(0, 10);
      if (!startYMD || !endYMD) return { visible: false, isUpcoming: false };

      const startNorm = normalizeDutyDateTimeBoundary(startRaw, '00:00:00');
      const endNorm = normalizeDutyDateTimeBoundary(endRaw, '23:59:59');

      // Check end boundary: once past end_datetime (or end date if no nowSQL), hide immediately
      if (nowSQLNorm) {
        if (endNorm < nowSQLNorm) return { visible: false, isUpcoming: false };
      } else if (endYMD < targetDate) {
        return { visible: false, isUpcoming: false };
      }

      // Check start boundary: show starting upcomingLeadDays before start date through end date
      if (includeUpcoming) {
        if (startYMD > maxUpcomingStartDate) return { visible: false, isUpcoming: false };
        const isUpcoming = nowSQLNorm ? startNorm > nowSQLNorm : startYMD > targetDate;
        return { visible: true, isUpcoming };
      }

      const activeOnTarget = startYMD <= targetDate && targetDate <= endYMD;
      return {
        visible: activeOnTarget,
        isUpcoming: nowSQLNorm ? startNorm > nowSQLNorm : false,
      };
    };

    const personMap = new Map((this.data.responsible_persons || []).map((p) => [p.id, p]));

    const results: AwayRecordItem[] = [];
    for (const l of this.data.person_leaves || []) {
      const check = isRecordVisible(l.start_datetime, l.end_datetime);
      if (!check.visible) continue;
      const existingPerson = personMap.get(l.person_id);
      if (existingPerson?.is_transferred) continue;
      const p = existingPerson || {
        id: l.person_id,
        name: 'เจ้าหน้าที่',
        nickname: null,
        position: '',
        email: '',
        phone: '',
        observance: '',
        status_category: 'leave' as const,
        group: 1,
        is_office_staff: 1,
      };
      results.push({
        ...p,
        status_category: 'leave',
        leave_type: l.leave_type,
        location: l.location,
        start_datetime: l.start_datetime,
        end_datetime: l.end_datetime,
        details: l.details,
        leave_id: l.id,
        is_upcoming: check.isUpcoming,
      });
    }
    for (const t of this.data.person_travels || []) {
      const check = isRecordVisible(t.start_datetime, t.end_datetime);
      if (!check.visible) continue;
      const existingPerson = personMap.get(t.person_id);
      if (existingPerson?.is_transferred) continue;
      const p = existingPerson || {
        id: t.person_id,
        name: 'เจ้าหน้าที่',
        nickname: null,
        position: '',
        email: '',
        phone: '',
        observance: '',
        status_category: 'travel' as const,
        group: 1,
        is_office_staff: 1,
      };
      results.push({
        ...p,
        status_category: 'travel',
        leave_type: t.leave_type,
        location: t.location,
        start_datetime: t.start_datetime,
        end_datetime: t.end_datetime,
        details: t.details,
        travel_id: t.id,
        is_upcoming: check.isUpcoming,
      });
    }
    return results;
  }

  public expireCompletedDutyStatusesSync(): number {
    const nowSQL = formatDateTimeSQL(getBangkokNow());
    let expired = 0;
    for (const p of this.data.responsible_persons || []) {
      if (this.reconcilePersonDutyState(p.id, nowSQL)) {
        expired++;
      }
    }
    if (expired > 0) this.save(true);
    return expired;
  }

  public async expireCompletedDutyStatuses(): Promise<number> {
    const expired = this.expireCompletedDutyStatusesSync();
    if (expired > 0) {
      const cfg = this.getMysqlCustomConfig();
      if (isMysqlConfigured(cfg)) {
        const nowSQL = formatDateTimeSQL(getBangkokNow());
        await mysqlExpireCompletedDutyStatuses(nowSQL, cfg).catch(() => undefined);
      }
    }
    return expired;
  }

  public async expireCompletedDutyStatusesMySql(): Promise<number> {
    const expired = this.expireCompletedDutyStatusesSync();
    const cfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(cfg)) {
      const nowSQL = formatDateTimeSQL(getBangkokNow());
      await mysqlExpireCompletedDutyStatuses(nowSQL, cfg).catch(() => undefined);
    }
    return expired;
  }

  public async refreshPersonnelLookupsFromMysql(): Promise<StoreData> {
    const cfg = this.getMysqlCustomConfig();
    if (!isMysqlConfigured(cfg)) return this.data;
    try {
      const fetched = await mysqlFetchPersonnelAndLookups(cfg);
      let changed = false;
      if (fetched.responsible_persons && fetched.responsible_persons.length > 0) {
        this.data.responsible_persons = fetched.responsible_persons;
        changed = true;
      }
      if (fetched.position_options && fetched.position_options.length > 0) {
        this.data.position_options = fetched.position_options;
        changed = true;
      }
      if (fetched.group_options && fetched.group_options.length > 0) {
        this.data.group_options = fetched.group_options;
        changed = true;
      }
      if (fetched.department_options && fetched.department_options.length > 0) {
        this.data.department_options = fetched.department_options;
        changed = true;
      }
      if (fetched.chairman_options && fetched.chairman_options.length > 0) {
        this.data.chairman_options = fetched.chairman_options;
        changed = true;
      }
      if (fetched.dress_options && fetched.dress_options.length > 0) {
        this.data.dress_options = fetched.dress_options;
        changed = true;
      }
      if (fetched.observance_options && fetched.observance_options.length > 0) {
        this.data.observance_options = fetched.observance_options;
        changed = true;
      }
      if (this.deduplicateAndFixGroupOptions()) {
        changed = true;
      }
      if (this.clampNextIds()) {
        changed = true;
      }
      this.mysqlConnected = true;
      this.mysqlLastError = null;
      if (changed) {
        this.flushPendingSave();
        this.bumpDataVersion();
      }
    } catch (err: unknown) {
      this.mysqlLastError = err instanceof Error ? err.message : String(err);
    }
    return this.data;
  }

  public getCacheConsentRecords(limit = 50): CacheConsentRecord[] {
    return (this.data.cache_consent_records || []).slice(0, limit);
  }

  public getCacheConsentStats(): CacheConsentStats {
    if (!this.data.cache_consent_stats) {
      this.data.cache_consent_stats = createDefaultCacheConsentStats();
    }
    return this.data.cache_consent_stats;
  }

  public recordCacheConsent(entry: {
    client_id: string;
    status: CacheConsentChoice;
    user_id?: number | null;
    username?: string | null;
    display_name?: string | null;
    ip?: string | null;
    user_agent?: string | null;
  }): CacheConsentStats {
    if (!Array.isArray(this.data.cache_consent_records)) this.data.cache_consent_records = [];
    const stats = this.getCacheConsentStats();
    const nowStr = formatDateTimeSQL(getBangkokNow());

    if (entry.status === 'accepted') stats.accepted_count = (stats.accepted_count || 0) + 1;
    else if (entry.status === 'declined') stats.declined_count = (stats.declined_count || 0) + 1;
    else if (entry.status === 'revoked') stats.revoked_count = (stats.revoked_count || 0) + 1;
    stats.total_interactions = (stats.total_interactions || 0) + 1;
    stats.last_updated_at = nowStr;

    const existingIdx = this.data.cache_consent_records.findIndex((r) => r.client_id === entry.client_id);
    if (existingIdx >= 0) {
      const existing = this.data.cache_consent_records[existingIdx];
      this.data.cache_consent_records.splice(existingIdx, 1);
      this.data.cache_consent_records.unshift({
        ...existing,
        ...entry,
        updated_at: nowStr,
      });
    } else {
      this.data.cache_consent_records.unshift({
        ...entry,
        created_at: nowStr,
        updated_at: nowStr,
      });
    }
    if (this.data.cache_consent_records.length > 200) {
      this.data.cache_consent_records = this.data.cache_consent_records.slice(0, 200);
    }
    this.save(false);
    return stats;
  }

  public resetCacheConsentStats(): CacheConsentStats {
    this.data.cache_consent_records = [];
    this.data.cache_consent_stats = createDefaultCacheConsentStats();
    this.save(false);
    return this.data.cache_consent_stats;
  }

  public getUserNotificationState(username: string): UserNotificationState {
    const cleanU = String(username || '').trim();
    if (!this.data.user_notification_states) this.data.user_notification_states = {};
    const existing = this.data.user_notification_states[cleanU];
    if (existing) return existing;
    return {
      username: cleanU,
      read_ids: [],
      dismissed_ids: [],
      prefs: {
        before1h: true,
        before15m: true,
        ongoing: true,
        changes: true,
      },
    };
  }

  public saveUserNotificationState(
    username: string,
    patch: Partial<{ read_ids: string[]; dismissed_ids: string[]; prefs: UserNotificationPrefs }>
  ): UserNotificationState {
    const cleanU = String(username || '').trim();
    if (!this.data.user_notification_states) this.data.user_notification_states = {};
    const current = this.getUserNotificationState(cleanU);
    const dedupeKeepTail = (arr: string[]) => Array.from(new Set(arr.map(String).filter(Boolean))).slice(-500);
    const updated: UserNotificationState = {
      username: cleanU,
      read_ids: patch.read_ids !== undefined ? dedupeKeepTail(patch.read_ids) : dedupeKeepTail(current.read_ids || []),
      dismissed_ids: patch.dismissed_ids !== undefined ? dedupeKeepTail(patch.dismissed_ids) : dedupeKeepTail(current.dismissed_ids || []),
      prefs: patch.prefs !== undefined ? patch.prefs : current.prefs,
      updated_at: formatDateTimeSQL(getBangkokNow()),
    };
    this.data.user_notification_states[cleanU] = updated;
    this.flushPendingSave();
    this.trackMysqlAux((cfg) => mysqlSaveUserNotificationState(updated, cfg), 'user_notification_states');
    return updated;
  }

  public dismissAppVersion(version: string): void {
    if (!Array.isArray(this.data.dismissed_app_versions)) this.data.dismissed_app_versions = [];
    if (!this.data.dismissed_app_versions.includes(version)) {
      this.data.dismissed_app_versions.push(version);
      this.save(false);
    }
  }

  public saveSessionsSnapshot(sessions: Record<string, { data: Record<string, unknown>; expiresAt: number }>): void {
    this.data.active_sessions = sessions;
    this.save(false, false);
  }

  public async loadSessionsFromMysql(): Promise<Record<string, PersistedSessionRow>> {
    const cfg = this.getMysqlCustomConfig();
    if (!isMysqlConfigured(cfg)) return {};
    try {
      return await mysqlLoadActiveSessions(cfg);
    } catch {
      return {};
    }
  }

  public persistSessionToMysql(sid: string, entry: PersistedSessionRow): void {
    const cfg = this.getMysqlCustomConfig();
    if (!isMysqlConfigured(cfg)) return;
    this.trackMysqlAux(() => mysqlUpsertSession(sid, entry, cfg), `session_upsert_${sid.slice(0, 8)}`);
  }

  public deleteSessionFromMysql(sid: string): void {
    const cfg = this.getMysqlCustomConfig();
    if (!isMysqlConfigured(cfg)) return;
    this.trackMysqlAux(() => mysqlDeleteSession(sid, cfg), `session_del_${sid.slice(0, 8)}`);
  }

  public async syncSessionsBulkToMysql(
    sessions: Record<string, PersistedSessionRow>
  ): Promise<void> {
    const cfg = this.getMysqlCustomConfig();
    if (!isMysqlConfigured(cfg)) return;
    try {
      await mysqlSaveSessionsBulk(sessions, cfg);
    } catch {
      // Non-fatal
    }
  }

  public async syncEventWrite(
    ev: EventItem,
    syncMysql = true,
    _options?: {
      skipSyncLog?: boolean;
      previousStatus?: string;
      changedBy?: string;
      reason?: string;
      changes?: SyncActivityFieldChange[];
    }
  ): Promise<boolean> {
    if (!Array.isArray(this.data.events)) this.data.events = [];
    const idx = this.data.events.findIndex((e) => e.id === ev.id);
    if (idx >= 0) this.data.events[idx] = ev;
    else this.data.events.push(ev);
    if (this.data.nextIds && Number(ev.id) >= Number(this.data.nextIds.events || 1)) {
      this.data.nextIds.events = Number(ev.id) + 1;
    }
    this.flushPendingSave();
    this.bumpDataVersion();

    if (syncMysql) {
      const customCfg = this.getMysqlCustomConfig();
      if (isMysqlConfigured(customCfg)) {
        try {
          await mysqlSaveEvent(ev, customCfg);
          this.mysqlConnected = true;
          this.mysqlLastError = null;
          this.lastMysqlWriteTime = Date.now();
          return true;
        } catch (err: unknown) {
          this.mysqlLastError = err instanceof Error ? err.message : String(err);
          console.error('Failed to save event to MySQL:', this.mysqlLastError);
          return false;
        }
      }
    }
    return true;
  }

  public async syncEventDelete(id: number, _title?: string, _actorName?: string): Promise<boolean> {
    if (!Array.isArray(this.data.events)) return false;
    this.data.events = this.data.events.filter((e) => e.id !== id);
    this.flushPendingSave();
    this.bumpDataVersion();
    const customCfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(customCfg)) {
      try {
        await mysqlDeleteEvents([id], customCfg);
        this.mysqlConnected = true;
        this.mysqlLastError = null;
        this.lastMysqlWriteTime = Date.now();
      } catch (err: unknown) {
        this.mysqlLastError = err instanceof Error ? err.message : String(err);
        console.error('Failed to delete event from MySQL:', this.mysqlLastError);
        return false;
      }
    }
    return true;
  }

  public async syncEventTrash(id: number, _title?: string, _actorName?: string): Promise<boolean> {
    const ev = (this.data.events || []).find((e) => e.id === id);
    if (ev) {
      const deletedAt = formatDateTimeSQL(getBangkokNow());
      ev.is_deleted = 1;
      ev.deleted_at = deletedAt;
      this.flushPendingSave();
      this.bumpDataVersion();
      const customCfg = this.getMysqlCustomConfig();
      if (isMysqlConfigured(customCfg)) {
        try {
          await mysqlTrashEvent(id, deletedAt, customCfg);
          this.mysqlConnected = true;
          this.mysqlLastError = null;
          this.lastMysqlWriteTime = Date.now();
        } catch (err: unknown) {
          this.mysqlLastError = err instanceof Error ? err.message : String(err);
          console.error('Failed to trash event in MySQL:', this.mysqlLastError);
          return false;
        }
      }
      return true;
    }
    return false;
  }

  public async syncEventRestore(id: number, _title?: string, _actorName?: string): Promise<boolean> {
    const ev = (this.data.events || []).find((e) => e.id === id);
    if (ev) {
      ev.is_deleted = 0;
      ev.deleted_at = null;
      this.flushPendingSave();
      this.bumpDataVersion();
      const customCfg = this.getMysqlCustomConfig();
      if (isMysqlConfigured(customCfg)) {
        try {
          await mysqlRestoreEvents([id], customCfg);
          this.mysqlConnected = true;
          this.mysqlLastError = null;
          this.lastMysqlWriteTime = Date.now();
        } catch (err: unknown) {
          this.mysqlLastError = err instanceof Error ? err.message : String(err);
          console.error('Failed to restore event in MySQL:', this.mysqlLastError);
          return false;
        }
      }
      return true;
    }
    return false;
  }

  public async syncEventGoogleCalendarLink(
    eventOrId: EventItem | number,
    gcalId?: string | null
  ): Promise<boolean> {
    const targetId = typeof eventOrId === 'number' ? eventOrId : eventOrId.id;
    const finalGcalId = typeof eventOrId === 'number' ? gcalId : eventOrId.google_calendar_event_id;
    const ev = (this.data.events || []).find((e) => e.id === targetId);
    if (ev) {
      ev.google_calendar_event_id = finalGcalId || null;
      ev.synced = finalGcalId ? 1 : 0;
      this.flushPendingSave();
      this.bumpDataVersion();
      const customCfg = this.getMysqlCustomConfig();
      if (isMysqlConfigured(customCfg)) {
        try {
          await mysqlUpdateEventGcalLink(targetId, finalGcalId, customCfg);
          this.mysqlConnected = true;
          this.mysqlLastError = null;
          this.lastMysqlWriteTime = Date.now();
        } catch (err: unknown) {
          this.mysqlLastError = err instanceof Error ? err.message : String(err);
          console.error('Failed to update event GCal link in MySQL:', this.mysqlLastError);
          return false;
        }
      }
      return true;
    }
    return false;
  }

  public async syncEmptyTrash(_count?: number, _actorName?: string): Promise<void> {
    if (!Array.isArray(this.data.events)) return;
    this.data.events = this.data.events.filter((e) => !e.is_deleted);
    this.flushPendingSave();
    this.bumpDataVersion();
    const customCfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(customCfg)) {
      try {
        await mysqlEmptyTrash(customCfg);
        this.mysqlConnected = true;
        this.mysqlLastError = null;
        this.lastMysqlWriteTime = Date.now();
      } catch (err: unknown) {
        this.mysqlLastError = err instanceof Error ? err.message : String(err);
        console.error('Failed to empty trash in MySQL:', this.mysqlLastError);
      }
    }
  }

  public async syncEventsDeleteByOriginal(originalId: number): Promise<void> {
    if (!Array.isArray(this.data.events)) return;
    this.data.events = this.data.events.filter((e) => e.original_event_id !== originalId);
    this.flushPendingSave();
    this.bumpDataVersion();
    const customCfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(customCfg)) {
      try {
        await mysqlDeleteEventsByOriginal(originalId, customCfg);
        this.mysqlConnected = true;
        this.mysqlLastError = null;
        this.lastMysqlWriteTime = Date.now();
      } catch (err: unknown) {
        this.mysqlLastError = err instanceof Error ? err.message : String(err);
        console.error('Failed to delete cloned events in MySQL:', this.mysqlLastError);
      }
    }
  }

  public async syncEventsPermanentDelete(ids: number[], _actorName?: string): Promise<void> {
    const set = new Set(ids);
    this.data.events = (this.data.events || []).filter((e) => !set.has(e.id));
    this.flushPendingSave();
    this.bumpDataVersion();
    const customCfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(customCfg) && ids.length > 0) {
      try {
        await mysqlDeleteEvents(ids, customCfg);
        this.mysqlConnected = true;
        this.mysqlLastError = null;
        this.lastMysqlWriteTime = Date.now();
      } catch (err: unknown) {
        this.mysqlLastError = err instanceof Error ? err.message : String(err);
        console.error('Failed to permanently delete events in MySQL:', this.mysqlLastError);
      }
    }
  }

  public async syncEventsRestore(ids: number[], _actorName?: string): Promise<void> {
    const set = new Set(ids);
    for (const ev of this.data.events || []) {
      if (set.has(ev.id)) {
        ev.is_deleted = 0;
        ev.deleted_at = null;
      }
    }
    this.flushPendingSave();
    this.bumpDataVersion();
    const customCfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(customCfg) && ids.length > 0) {
      try {
        await mysqlRestoreEvents(ids, customCfg);
        this.mysqlConnected = true;
        this.mysqlLastError = null;
        this.lastMysqlWriteTime = Date.now();
      } catch (err: unknown) {
        this.mysqlLastError = err instanceof Error ? err.message : String(err);
        console.error('Failed to restore events in MySQL:', this.mysqlLastError);
      }
    }
  }

  public async getMysqlEventsSignature(): Promise<string | null> {
    const customCfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(customCfg)) {
      return await mysqlGetEventsSignature(customCfg);
    }
    return `local_${(this.data.events || []).length}`;
  }

  public getLastTomorrowDigestDate(): string {
    return typeof this.data.last_tomorrow_digest_date === 'string' ? this.data.last_tomorrow_digest_date : '';
  }

  public async setLastTomorrowDigestDate(dateYmd: string): Promise<void> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateYmd)) return;
    if (this.data.last_tomorrow_digest_date && this.data.last_tomorrow_digest_date >= dateYmd) return;
    this.data.last_tomorrow_digest_date = dateYmd;
    this.flushPendingSave();
    const customCfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(customCfg)) {
      await mysqlSetAppSetting('webpush_tomorrow_digest_date', dateYmd, customCfg).catch(() => undefined);
    }
  }

  public async markEventNotified(eventId: number, type: '1hour' | 'tomorrow' | 'general'): Promise<void> {
    await this.markEventsNotified([eventId], type);
  }

  public async markEventsNotified(eventIds: number[], type: '1hour' | 'tomorrow' | 'general'): Promise<void> {
    const idSet = new Set(eventIds.map(Number).filter((n) => Number.isFinite(n) && n > 0));
    if (idSet.size === 0) return;
    let changed = false;
    for (const ev of this.data.events || []) {
      if (!idSet.has(Number(ev.id))) continue;
      if (type === '1hour') {
        if (!ev.notified_1hour) { ev.notified_1hour = 1; changed = true; }
      } else if (type === 'tomorrow') {
        if (!ev.notified_tomorrow) { ev.notified_tomorrow = 1; changed = true; }
      } else {
        if (!ev.notified) { ev.notified = 1; changed = true; }
      }
    }
    if (changed) {
      this.flushPendingSave();
    }
    const customCfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(customCfg)) {
      await mysqlMarkEventsNotified(Array.from(idSet), type, customCfg).catch(() => undefined);
    }
  }

  public syncUserWrite(user: User, ..._args: unknown[]): void {
    if (!Array.isArray(this.data.users)) this.data.users = [];
    const idx = this.data.users.findIndex((u) => u.id === user.id);
    if (idx >= 0) this.data.users[idx] = user;
    else this.data.users.push(user);
    this.save(true);
    this.trackMysqlAux((cfg) => mysqlSaveUser(user, cfg), 'syncUserWrite');
  }

  public async saveUserImmediate(
    user: User
  ): Promise<{ saved: boolean; mysqlSaved: boolean; mysqlError?: string }> {
    if (!Array.isArray(this.data.users)) this.data.users = [];
    const idx = this.data.users.findIndex((u) => Number(u.id) === Number(user.id));
    if (idx >= 0) this.data.users[idx] = user;
    else this.data.users.push(user);
    this.flushPendingSave();
    this.bumpDataVersion();

    const cfg = this.getMysqlCustomConfig();
    if (!isMysqlConfigured(cfg)) {
      return { saved: true, mysqlSaved: false };
    }
    try {
      await mysqlSaveUser(user, cfg);
      this.mysqlConnected = true;
      this.mysqlLastError = null;
      this.lastMysqlWriteTime = Date.now();
      return { saved: true, mysqlSaved: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.mysqlLastError = msg;
      console.warn('[MySQL] Failed to save user immediately:', msg);
      return { saved: true, mysqlSaved: false, mysqlError: msg };
    }
  }

  public syncUserDelete(id: number): void {
    this.data.users = (this.data.users || []).filter((u) => u.id !== id);
    this.save(true);
    this.trackMysqlAux((cfg) => mysqlDeleteUser(id, cfg), 'syncUserDelete');
  }

  public syncPersonProfileWrite(person: ResponsiblePerson, ..._args: unknown[]): void {
    if (!Array.isArray(this.data.responsible_persons)) this.data.responsible_persons = [];
    const idx = this.data.responsible_persons.findIndex((p) => p.id === person.id);
    if (idx >= 0) this.data.responsible_persons[idx] = person;
    else this.data.responsible_persons.push(person);
    this.save(true);
    this.trackMysqlAux((cfg) => mysqlSavePerson(person, cfg), 'syncPersonProfileWrite');
  }

  public syncPersonDelete(id: number): void {
    this.data.responsible_persons = (this.data.responsible_persons || []).filter((p) => p.id !== id);
    this.save(true);
    this.trackMysqlAux((cfg) => mysqlDeletePerson(id, cfg), 'syncPersonDelete');
  }

  public async syncPersonDutyClear(id: number, _dateYmd?: string): Promise<void> {
    this.applyPersonDutyState(id, 'normal');
    this.save(true);
    const cfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(cfg)) {
      await mysqlClearPersonDuty(id, cfg).catch((err) => {
        this.mysqlLastError = err instanceof Error ? err.message : String(err);
      });
    }
  }

  public async syncCategoryWrite(cat: EventCategory, _isNew?: boolean): Promise<void> {
    if (!Array.isArray(this.data.event_categories)) this.data.event_categories = [];
    const idx = this.data.event_categories.findIndex((c) => c.id === cat.id);
    if (idx >= 0) this.data.event_categories[idx] = cat;
    else this.data.event_categories.push(cat);
    this.save(true);
    const cfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(cfg)) {
      await mysqlSaveCategory(cat, cfg).catch((err) => {
        this.mysqlLastError = err instanceof Error ? err.message : String(err);
      });
    }
  }

  public async syncCategoryDelete(id: number): Promise<void> {
    this.data.event_categories = (this.data.event_categories || []).filter((c) => c.id !== id);
    this.save(true);
    const cfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(cfg)) {
      await mysqlDeleteCategory(id, cfg).catch((err) => {
        this.mysqlLastError = err instanceof Error ? err.message : String(err);
      });
    }
  }

  public async syncSimpleOptionWrite(type: string, item: OptionItem, _isNew?: boolean): Promise<void> {
    const fieldName = type.endsWith('_options') ? type : `${type}_options`;
    const key = fieldName as keyof StoreData;
    const arr = this.data[key] as OptionItem[] | undefined;
    if (Array.isArray(arr)) {
      const idx = arr.findIndex((x) => x.id === item.id);
      if (idx >= 0) arr[idx] = item;
      else arr.push(item);
      this.save(true);
      const cfg = this.getMysqlCustomConfig();
      if (isMysqlConfigured(cfg)) {
        await mysqlSaveSimpleOption(fieldName, item, cfg).catch((err) => {
          this.mysqlLastError = err instanceof Error ? err.message : String(err);
        });
      }
    }
  }

  public async syncSimpleOptionDelete(type: string, id: number): Promise<void> {
    const fieldName = type.endsWith('_options') ? type : `${type}_options`;
    const key = fieldName as keyof StoreData;
    const arr = this.data[key] as OptionItem[] | undefined;
    if (Array.isArray(arr)) {
      (this.data as unknown as Record<string, unknown>)[key] = arr.filter((x) => x.id !== id);
      this.save(true);
      const cfg = this.getMysqlCustomConfig();
      if (isMysqlConfigured(cfg)) {
        await mysqlDeleteSimpleOption(fieldName, id, cfg).catch((err) => {
          this.mysqlLastError = err instanceof Error ? err.message : String(err);
        });
      }
    }
  }

  public async syncChangelogWrite(entry: ChangelogEntry, _isNew?: boolean): Promise<void> {
    if (!Array.isArray(this.data.changelog)) this.data.changelog = [];
    const idx = this.data.changelog.findIndex((c) => c.id === entry.id);
    if (idx >= 0) this.data.changelog[idx] = entry;
    else this.data.changelog.unshift(entry);
    this.save(true);
    const cfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(cfg)) {
      await mysqlSaveChangelog(entry, cfg).catch((err) => {
        this.mysqlLastError = err instanceof Error ? err.message : String(err);
      });
    }
  }

  public async syncChangelogDelete(id: number): Promise<void> {
    this.data.changelog = (this.data.changelog || []).filter((c) => c.id !== id);
    this.save(true);
    const cfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(cfg)) {
      await mysqlDeleteChangelog(id, cfg).catch((err) => {
        this.mysqlLastError = err instanceof Error ? err.message : String(err);
      });
    }
  }

  public async syncPushSubscriptionDeactivate(endpoint: string): Promise<void> {
    for (const sub of this.data.push_subscriptions || []) {
      if (sub.endpoint === endpoint) sub.is_active = 0;
    }
    this.save(false);
    const cfg = this.getMysqlCustomConfig();
    if (isMysqlConfigured(cfg)) {
      await mysqlDeactivatePushSubscription(endpoint, cfg).catch(() => undefined);
    }
  }

  public syncIntegrationSettingsWrite(settings: IntegrationSettings): void {
    this.data.integration_settings = settings;
    this.save(true);
    this.trackMysqlAux((cfg) => mysqlSaveIntegrationSettings(settings, cfg), 'integration_settings');
  }

  public syncLineScheduleWrite(sched: LineScheduledQueueItem, ..._args: unknown[]): void {
    if (!Array.isArray(this.data.line_schedules)) this.data.line_schedules = [];
    const idx = this.data.line_schedules.findIndex((s) => s.id === sched.id);
    if (idx >= 0) this.data.line_schedules[idx] = sched;
    else this.data.line_schedules.push(sched);
    this.save(true);
    this.trackMysqlAux((cfg) => mysqlSaveLineSchedule(sched, cfg), 'line_schedules');
  }

  public syncLineScheduleDelete(id: number): void {
    this.data.line_schedules = (this.data.line_schedules || []).filter((s) => s.id !== id);
    this.save(true);
    this.trackMysqlAux((cfg) => mysqlDeleteLineSchedule(id, cfg), 'delete_line_schedule');
  }

  public syncLineFlexConfigWrite(cfg: LineFlexTemplateConfig): void {
    this.data.line_flex_config = cfg;
    this.save(true);
    this.trackMysqlAux((mysqlCfg) => mysqlSaveLineFlexConfig(cfg, mysqlCfg), 'line_flex_config');
  }

  public syncLineReplyConfigWrite(cfg: LineReplyConfig): void {
    this.data.line_reply_config = cfg;
    this.save(true);
    this.trackMysqlAux((mysqlCfg) => mysqlSaveLineReplyConfig(cfg, mysqlCfg), 'line_reply_config');
  }

  public async syncMissingAppVersionsToMysql(): Promise<{ ok: boolean; message: string }> {
    if (!Array.isArray(this.data.changelog)) this.data.changelog = [];
    const existingKeys = new Set(this.data.changelog.map((c) => normalizeVersionKey(c.version)));
    let added = 0;
    const newlyAdded: ChangelogEntry[] = [];
    for (const rel of APP_VERSION_RELEASES) {
      const k = normalizeVersionKey(rel.version);
      if (!existingKeys.has(k)) {
        existingKeys.add(k);
        const item: ChangelogEntry = {
          id: this.data.nextIds.changelog++,
          ...rel,
        };
        this.data.changelog.push(item);
        newlyAdded.push(item);
        added++;
      }
    }
    if (added > 0) {
      this.save(false);
      const cfg = this.getMysqlCustomConfig();
      if (isMysqlConfigured(cfg)) {
        for (const entry of newlyAdded) {
          await mysqlSaveChangelog(entry, cfg).catch(() => undefined);
        }
      }
    }
    return {
      ok: true,
      message:
        added > 0
          ? `ซิงค์ข้อมูลเวอร์ชันแอปพลิเคชันเพิ่มเติม ${added} รายการเรียบร้อยแล้ว`
          : 'ข้อมูลเวอร์ชันแอปพลิเคชันครบถ้วนอยู่แล้ว',
    };
  }

  public async flushMysqlAuxWrites(): Promise<void> {
    this.flushPendingSave();
    if (this.pendingAuxWrites.size > 0) {
      await Promise.allSettled(Array.from(this.pendingAuxWrites));
    }
  }

  public async syncFromMysql(opts?: { recordActivity?: boolean; actorName?: string }): Promise<{
    ok: boolean;
    message: string;
    status: ReturnType<ScheduleStore['getMysqlStatus']>;
  }> {
    this.lastMysqlAttemptTime = Date.now();
    const customCfg = this.getMysqlCustomConfig();
    if (!isMysqlConfigured(customCfg)) {
      return {
        ok: false,
        message: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ MySQL (ใช้ข้อมูลภายในระบบ JSON Store)',
        status: this.getMysqlStatus(),
      };
    }
    try {
      const manualSeqBefore = this.userManualWriteSeq;
      const legalSeqBefore = this.legalDocsWriteSeq;
      const snap = await fetchMysqlSnapshot(customCfg);
      if (Array.isArray(snap.users) && snap.users.length > 0) {
        this.data.users = snap.users;
      }
      if (Array.isArray(snap.responsible_persons) && snap.responsible_persons.length > 0) {
        this.data.responsible_persons = snap.responsible_persons;
      }
      if (Array.isArray(snap.event_categories) && snap.event_categories.length > 0) {
        this.data.event_categories = snap.event_categories;
      }
      if (Array.isArray(snap.position_options) && snap.position_options.length > 0) {
        this.data.position_options = snap.position_options;
      }
      if (Array.isArray(snap.group_options) && snap.group_options.length > 0) {
        this.data.group_options = snap.group_options;
      }
      if (Array.isArray(snap.department_options) && snap.department_options.length > 0) {
        this.data.department_options = snap.department_options;
      }
      if (Array.isArray(snap.chairman_options) && snap.chairman_options.length > 0) {
        this.data.chairman_options = snap.chairman_options;
      }
      if (Array.isArray(snap.dress_options) && snap.dress_options.length > 0) {
        this.data.dress_options = snap.dress_options;
      }
      if (Array.isArray(snap.observance_options) && snap.observance_options.length > 0) {
        this.data.observance_options = snap.observance_options;
      }
      if (Array.isArray(snap.changelog) && snap.changelog.length > 0) {
        this.data.changelog = snap.changelog;
      }
      if (Array.isArray(snap.person_leaves)) {
        this.data.person_leaves = snap.person_leaves;
      }
      if (Array.isArray(snap.person_travels)) {
        this.data.person_travels = snap.person_travels;
      }
      if (Array.isArray(snap.ceremonial_teams)) {
        this.data.ceremonial_teams = snap.ceremonial_teams;
      }
      if (Array.isArray(snap.line_schedules)) {
        this.data.line_schedules = snap.line_schedules;
      }
      if (Array.isArray(snap.backup_schedules)) {
        this.data.backup_schedules = snap.backup_schedules;
      }
      if (Array.isArray(snap.compact_custom_tasks)) {
        this.data.compact_custom_tasks = snap.compact_custom_tasks;
      }
      if (snap.compact_event_additions) {
        this.data.compact_event_additions = snap.compact_event_additions;
      }
      if (Array.isArray(snap.events) && snap.events.length > 0) {
        const localNotifMap = new Map<number, { notified: number; notified_1hour: number; notified_tomorrow: number }>();
        for (const e of this.data.events || []) {
          localNotifMap.set(e.id, {
            notified: e.notified || 0,
            notified_1hour: e.notified_1hour || 0,
            notified_tomorrow: e.notified_tomorrow || 0,
          });
        }
        for (const e of snap.events) {
          const prev = localNotifMap.get(e.id);
          if (prev) {
            if (prev.notified && !e.notified) e.notified = prev.notified;
            if (prev.notified_1hour && !e.notified_1hour) e.notified_1hour = prev.notified_1hour;
            if (prev.notified_tomorrow && !e.notified_tomorrow) e.notified_tomorrow = prev.notified_tomorrow;
          }
        }
        this.data.events = snap.events;
      }
      if (
        snap.last_tomorrow_digest_date &&
        (!this.data.last_tomorrow_digest_date || snap.last_tomorrow_digest_date > this.data.last_tomorrow_digest_date)
      ) {
        this.data.last_tomorrow_digest_date = snap.last_tomorrow_digest_date;
      }
      if (Array.isArray(snap.api_clients)) {
        this.data.api_clients = snap.api_clients;
      }
      if (Array.isArray(snap.api_keys)) {
        this.data.api_keys = snap.api_keys;
      }
      if (Array.isArray(snap.api_usage_logs)) {
        this.data.api_usage_logs = snap.api_usage_logs;
      }
      if (Array.isArray(snap.api_webhooks)) {
        this.data.api_webhooks = snap.api_webhooks;
      }
      if (Array.isArray(snap.api_webhook_logs)) {
        this.data.api_webhook_logs = snap.api_webhook_logs;
      }
      if (snap.system_settings && typeof snap.system_settings === 'object') {
        this.mergeRemoteSystemSettings(snap.system_settings as Partial<SystemSettings>);
        this.lastSystemSettingsRefreshTime = Date.now();
      }
      const brandingSeed = {
        siteTitle: this.data.system_settings?.site_title || 'ระบบบริหารจัดการเอกสารอิเล็กทรอนิกส์ (EDMS)',
        siteSubtitle: this.data.system_settings?.site_subtitle || 'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง',
        shortSubtitle: this.data.system_settings?.site_short_subtitle || 'สนง.ปภ.จังหวัดระยอง',
      };
      if (snap.fail2ban_state) {
        this.data.fail2ban_state = normalizeFail2BanState(snap.fail2ban_state);
      }
      if (Array.isArray(snap.audit_logs) && snap.audit_logs.length > 0) {
        this.data.audit_logs = snap.audit_logs;
      }
      if (snap.last_audit_clear && typeof snap.last_audit_clear === 'object') {
        this.data.last_audit_clear = snap.last_audit_clear;
      }
      if (this.shouldReplaceGithubConfig(this.data.github_sync_config, snap.github_sync_config)) {
        this.data.github_sync_config = snap.github_sync_config;
      }
      if (this.userManualWriteSeq === manualSeqBefore) {
        if (snap.user_manual) {
          const prevUpdatedBy = String((snap.user_manual as { updated_by?: unknown }).updated_by || '').trim();
          const upgradedManual = normalizeUserManualConfig(snap.user_manual, brandingSeed);
          this.data.user_manual = upgradedManual;
          if (upgradedManual.updated_by !== prevUpdatedBy && prevUpdatedBy.startsWith('ระบบอัตโนมัติ')) {
            this.trackMysqlAux(
              (cfg) => mysqlSaveAppSettingStrict('user_manual', upgradedManual, cfg),
              'user_manual_auto_upgrade'
            );
          }
        } else {
          const seedManual = this.getUserManualConfig();
          this.trackMysqlAux(
            (cfg) => mysqlSaveAppSettingStrict('user_manual', seedManual, cfg),
            'user_manual_backfill'
          );
        }
      }
      if (snap.backup_settings) {
        this.data.backup_settings = {
          ...createDefaultBackupSettings(),
          ...(this.data.backup_settings || {}),
          ...snap.backup_settings,
        };
      }
      if (snap.line_flex_config) {
        this.data.line_flex_config = mergeLineFlexConfig(snap.line_flex_config);
      }
      if (snap.line_reply_config) {
        this.data.line_reply_config = { ...createDefaultReplyConfig(), ...snap.line_reply_config };
      }
      if (snap.integration_settings) {
        this.data.integration_settings = {
          ...createDefaultIntegrationSettings(),
          ...(this.data.integration_settings || {}),
          ...snap.integration_settings,
        };
      }
      if (this.legalDocsWriteSeq === legalSeqBefore) {
        if (snap.legal_documents) {
          const rawDocs = snap.legal_documents as Partial<Record<'privacy' | 'terms' | 'cookie', { updated_by?: unknown }>>;
          const upgradedDocs = normalizeLegalDocumentsConfig(snap.legal_documents, brandingSeed);
          this.data.legal_documents = upgradedDocs;
          for (const docKey of ['privacy', 'terms', 'cookie'] as const) {
            const rawDoc = rawDocs[docKey];
            const prevBy = String(rawDoc?.updated_by || '').trim();
            const nextDoc = upgradedDocs[docKey];
            if (!rawDoc && nextDoc) {
              this.trackMysqlAux((cfg) => mysqlSaveLegalDocument(nextDoc, cfg), `legal_${docKey}_backfill`);
            } else if (nextDoc && prevBy.startsWith('ระบบอัตโนมัติ') && nextDoc.updated_by !== prevBy) {
              this.trackMysqlAux((cfg) => mysqlSaveLegalDocument(nextDoc, cfg), `legal_${docKey}_auto_upgrade`);
            }
          }
        } else {
          const seedDocs = this.getLegalDocuments();
          for (const docKey of ['privacy', 'terms', 'cookie'] as const) {
            const seedDoc = seedDocs[docKey];
            if (seedDoc) {
              this.trackMysqlAux((cfg) => mysqlSaveLegalDocument(seedDoc, cfg), `legal_${docKey}_backfill`);
            }
          }
        }
      }
      if (snap.thai_holidays && typeof snap.thai_holidays === 'object') {
        this.data.thai_holidays = {
          ...(this.data.thai_holidays || {}),
          ...snap.thai_holidays,
        };
      }
      if (snap.role_permissions) {
        this.data.role_permissions = normalizeRolePermissions(snap.role_permissions);
      } else {
        this.trackMysqlAux(
          (cfg) => mysqlSaveAppSettingStrict('role_permissions', normalizeRolePermissions(this.data.role_permissions), cfg),
          'role_permissions_backfill'
        );
      }
      if (!this.data.user_notification_states) this.data.user_notification_states = {};
      const mysqlNotifMap = snap.user_notification_states || {};
      for (const [uname, mysqlSt] of Object.entries(mysqlNotifMap)) {
        const localSt = this.data.user_notification_states[uname];
        if (!localSt) {
          this.data.user_notification_states[uname] = mysqlSt;
        } else {
          const localTs = String(localSt.updated_at || '');
          const mysqlTs = String(mysqlSt.updated_at || '');
          if (localTs && (!mysqlTs || localTs > mysqlTs)) {
            this.trackMysqlAux(
              (cfg) => mysqlSaveUserNotificationState(localSt, cfg),
              `user_notification_states_backfill_${uname}`
            );
          } else {
            this.data.user_notification_states[uname] = mysqlSt;
          }
        }
      }
      for (const [uname, localSt] of Object.entries(this.data.user_notification_states)) {
        if (!mysqlNotifMap[uname]) {
          this.trackMysqlAux(
            (cfg) => mysqlSaveUserNotificationState(localSt, cfg),
            `user_notification_states_backfill_${uname}`
          );
        }
      }
      this.repairConsistency();
      this.mysqlConnected = true;
      this.mysqlLastError = null;
      this.lastMysqlSyncTime = Date.now();
      if (opts?.recordActivity) {
        this.recordSyncActivity({
          channel: 'mysql',
          operation: 'sync',
          status: 'success',
          entity_type: 'database',
          entity_id: null,
          title: 'ซิงค์ข้อมูลจาก MySQL',
          detail: `ดึงข้อมูลสำเร็จ (กิจกรรม ${(this.data.events || []).length} รายการ)`,
          actor_name: opts.actorName || 'MySQL Sync',
        });
      }
      this.flushPendingSave(true);
      this.bumpDataVersion();
      return {
        ok: true,
        message: 'ซิงค์ข้อมูลจากฐานข้อมูล MySQL สำเร็จ',
        status: this.getMysqlStatus(),
      };
    } catch (err: unknown) {
      this.mysqlConnected = false;
      this.mysqlLastError = err instanceof Error ? err.message : String(err);
      console.warn('MySQL sync error:', this.mysqlLastError);
      return {
        ok: false,
        message: `ไม่สามารถเชื่อมต่อ MySQL ได้ (${this.mysqlLastError}) — ใช้ข้อมูลในเครื่องแทน`,
        status: this.getMysqlStatus(),
      };
    }
  }

  public async upgradeMysql(
    ..._args: unknown[]
  ): Promise<{ ok: boolean; message: string; applied?: number; status?: string }> {
    const cfg = this.getMysqlCustomConfig();
    if (!isMysqlConfigured(cfg)) {
      return {
        ok: false,
        message: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ MySQL',
        applied: 0,
        status: 'unconfigured',
      };
    }
    try {
      const res = await mysqlUpgradeSchema(cfg);
      this.mysqlConnected = res.ok;
      this.mysqlLastError = res.ok ? null : res.message;
      return res;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.mysqlConnected = false;
      this.mysqlLastError = msg;
      return {
        ok: false,
        message: `ไม่สามารถอัปเกรด Schema MySQL ได้ (${msg})`,
        applied: 0,
        status: 'error',
      };
    }
  }

  public syncApiClientWrite(client: ApiClientRecord): void {
    this.trackMysqlAux((cfg) => mysqlSaveApiClient(client, cfg), 'api_clients');
  }

  public syncApiKeyWrite(key: ApiKeyRecord): void {
    this.trackMysqlAux((cfg) => mysqlSaveApiKey(key, cfg), 'api_keys');
  }

  public syncApiKeyToggle(keyId: number, isActive: boolean, updatedAt: string): void {
    this.trackMysqlAux((cfg) => mysqlToggleApiKey(keyId, isActive, updatedAt, cfg), 'api_keys_toggle');
  }

  public syncApiKeyDelete(keyId: number): void {
    this.trackMysqlAux((cfg) => mysqlDeleteApiKey(keyId, cfg), 'api_keys_delete');
  }

  public syncApiUsageLogWrite(log: ApiUsageLogRecord): void {
    this.trackMysqlAux((cfg) => mysqlSaveApiUsageLog(log, cfg), 'api_usage_logs');
  }

  public syncApiWebhookWrite(hook: ApiWebhookRecord): void {
    this.trackMysqlAux((cfg) => mysqlSaveApiWebhook(hook, cfg), 'api_webhooks');
  }

  public syncApiWebhookToggle(hookId: number, isActive: boolean, updatedAt: string): void {
    this.trackMysqlAux((cfg) => mysqlToggleApiWebhook(hookId, isActive, updatedAt, cfg), 'api_webhooks_toggle');
  }

  public syncApiWebhookDelete(hookId: number): void {
    this.trackMysqlAux((cfg) => mysqlDeleteApiWebhook(hookId, cfg), 'api_webhooks_delete');
  }

  public syncApiWebhookLogWrite(log: ApiWebhookLogRecord): void {
    this.trackMysqlAux((cfg) => mysqlSaveApiWebhookLog(log, cfg), 'api_webhook_logs');
  }

  public get(key: string): unknown {
    return (this.data as unknown as Record<string, unknown>)[key];
  }

  public set(key: string, value: unknown): void {
    (this.data as unknown as Record<string, unknown>)[key] = value;
    this.save(false);
  }

  public has(key: string): boolean {
    return key in this.data;
  }

  public delete(key: string): void {
    delete (this.data as unknown as Record<string, unknown>)[key];
    this.save(false);
  }
}

export const store = new ScheduleStore();
