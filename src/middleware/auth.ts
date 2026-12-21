import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { store } from '../db/store.ts';
import { ResponsiblePerson, User, UserRole, PermissionKey } from '../types.ts';
import { clearIframeCookie } from './session.ts';
import { getBangkokNow, formatYMD, formatThaiDate, formatThaiDateTime, formatThaiShortDate, formatTimeHM, formatHMS, formatDateTimeSQL, parseTimestampMs } from '../utils/thai.ts';
import { isCollectivePersonName } from '../utils/personnelGroups.ts';
import { isArgon2idHash } from '../utils/argon2Helper.ts';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_DEFINITION_MAP,
  evaluateEffectivePermission,
  resolveEffectiveRolePermissions,
} from '../utils/permissions.ts';
import {
  createProfileLookup,
  findMatchedPersonForUser,
  resolvePersonFullName,
  resolvePersonProfileAvatar,
  resolveUserFullName,
} from '../utils/personProfile.ts';
import { getUploadUrl, getUploadDisplayName } from '../utils/uploads.ts';
import { appCache, CACHE_TAGS } from '../cache/index.ts';
import { getTotpSystemConfig, isTotpEnforcedForRole } from '../services/totpService.ts';
import { isModuleInstalled, listAllModules, listInstalledModules } from '../services/edmsModuleManager.ts';

export const REMEMBER_COOKIE_TOKEN = 'schedule_remember_token';
export const REMEMBER_COOKIE_USER = 'schedule_remember_user';

export function isMobileOrTablet(req: Request): boolean {
  const chMobile = String(req.headers['sec-ch-ua-mobile'] || '').trim();
  if (chMobile === '?1') return true;
  const ua = String(req.headers['user-agent'] || '').toLowerCase();
  return /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini|mobile|tablet/.test(ua);
}

export function getEffectiveDevice(req: Request): 'desktop' | 'mobile' {
  const capVp = String(req.query?.capture_vp || '').trim().toLowerCase();
  if (capVp === 'desktop') return 'desktop';
  if (capVp === 'mobile') return 'mobile';
  if (isMobileOrTablet(req)) return 'mobile';
  const qVp = String(req.query?.vp || '').trim().toLowerCase();
  const bVp = String((req.body as Record<string, unknown> | undefined)?.vp || '').trim().toLowerCase();
  if (qVp === 'mobile' || bVp === 'mobile') return 'mobile';
  return 'desktop';
}

export function isEffectiveMobile(req: Request): boolean {
  return getEffectiveDevice(req) === 'mobile';
}

const PAIRED_ROUTE_MAP: Array<{ desktop: string[]; mobile: string[]; dPath: string; mPath: string }> = [
  {
    desktop: ['/core', '/edms-core'],
    mobile: ['/m_core'],
    dPath: '/core',
    mPath: '/m_core',
  },
  {
    desktop: ['/schedule', '/desktop', '/index_desktop.php'],
    mobile: ['/m_schedule', '/mobile', '/index_mobile.php'],
    dPath: '/schedule',
    mPath: '/m_schedule',
  },
  {
    desktop: ['/dashboard', '/dashboard.php'],
    mobile: ['/m_dashboard', '/dashboard_mobile.php'],
    dPath: '/dashboard',
    mPath: '/m_dashboard',
  },
  {
    desktop: ['/manage', '/manage.php'],
    mobile: ['/m_manage', '/manage_mobile.php'],
    dPath: '/manage',
    mPath: '/m_manage',
  },
  {
    desktop: ['/old_events', '/old_events.php'],
    mobile: ['/m_old_events', '/m_old_events.php'],
    dPath: '/old_events',
    mPath: '/m_old_events',
  },
  {
    desktop: ['/system-settings', '/system_settings', '/system_setting'],
    mobile: ['/m_system_settings', '/m_system_setting'],
    dPath: '/system-settings',
    mPath: '/m_system_settings',
  },
  {
    desktop: ['/setting', '/settings', '/setting.php'],
    mobile: ['/m_setting', '/m_setting.php'],
    dPath: '/setting',
    mPath: '/m_setting',
  },
  {
    desktop: ['/permissions', '/permissions.php'],
    mobile: ['/m_permissions', '/m_permissions.php'],
    dPath: '/permissions',
    mPath: '/m_permissions',
  },
  {
    desktop: ['/audit', '/audit.php'],
    mobile: ['/m_audit', '/m_audit.php'],
    dPath: '/audit',
    mPath: '/m_audit',
  },
  {
    desktop: ['/edms', '/saraban-system'],
    mobile: ['/m_edms'],
    dPath: '/edms',
    mPath: '/m_edms',
  },
  {
    desktop: ['/modules'],
    mobile: ['/m_modules'],
    dPath: '/modules',
    mPath: '/m_modules',
  },
];

export function resolvePathForDevice(rawUrl: string, mobile: boolean): string {
  if (!rawUrl || !rawUrl.startsWith('/')) return rawUrl;
  const qIdx = rawUrl.indexOf('?');
  const pathPart = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
  const queryPart = qIdx >= 0 ? rawUrl.slice(qIdx) : '';
  const lowerPath = pathPart.toLowerCase();

  for (const pair of PAIRED_ROUTE_MAP) {
    if (pair.desktop.includes(lowerPath) || pair.mobile.includes(lowerPath)) {
      return `${mobile ? pair.mPath : pair.dPath}${queryPart}`;
    }
  }
  return rawUrl;
}

export function appendDeviceQuery(req: Request, targetUrl: string): string {
  const needsVpMobile = !isMobileOrTablet(req) && isEffectiveMobile(req);
  if (!needsVpMobile) return targetUrl;
  const [base, qs = ''] = targetUrl.split('?');
  const params = new URLSearchParams(qs);
  if (!params.has('vp')) params.set('vp', 'mobile');
  const queryStr = params.toString();
  return queryStr ? `${base}?${queryStr}` : base;
}

export function redirectIfWrongDevice(
  req: Request,
  res: Response,
  expectedMode: 'desktop' | 'mobile',
  pairedPath: string
): boolean {
  const effective = getEffectiveDevice(req);
  if (effective === expectedMode) return false;

  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(req.query || {})) {
    if (k === 'vp') continue;
    if (Array.isArray(v)) {
      for (const item of v) params.append(k, String(item));
    } else if (v !== undefined) {
      params.set(k, String(v));
    }
  }
  if (effective === 'mobile' && !isMobileOrTablet(req)) {
    params.set('vp', 'mobile');
  }
  const qs = params.toString();
  res.redirect(qs ? `${pairedPath}?${qs}` : pairedPath);
  return true;
}

export interface UserAccountDetails {
  nickname: string;
  position: string;
  groupName: string;
  ceremonialTeam: string;
  isArgon2id: boolean;
}

function inferGroupFromPosition(position: string): string {
  const pos = (position || '').trim();
  if (!pos) return '';
  if (pos.includes('ยุทธศาสตร์')) return 'กลุ่มงานยุทธศาสตร์ฯ';
  if (pos.includes('ป้องกันและปฏิบัติการ')) return 'ฝ่ายป้องกันและปฏิบัติการ';
  if (pos.includes('สงเคราะห์')) return 'ฝ่ายสงเคราะห์ฯ';
  if (pos.includes('หัวหน้าสำนักงาน')) return 'ผู้บริหาร';
  return '';
}

export function resolveUserAccountDetails(user: User | null): UserAccountDetails {
  if (!user) {
    return {
      nickname: '',
      position: '',
      groupName: '',
      ceremonialTeam: '',
      isArgon2id: false,
    };
  }

  const data = store.getData();
  const persons = data.responsible_persons || [];
  const groupOptions = data.group_options || [];
  const ceremonialTeams = data.ceremonial_teams || [];
  const matchedPerson = findMatchedPersonForUser(user, persons);
  const nickname = matchedPerson
    ? (matchedPerson.nickname && matchedPerson.nickname.trim()) || ''
    : (user.nickname && user.nickname.trim()) || '';

  const position =
    (user.position && user.position.trim()) ||
    (matchedPerson?.position && matchedPerson.position.trim()) ||
    'ไม่ระบุตำแหน่ง';

  let groupName = '';
  if (matchedPerson && matchedPerson.group !== undefined && matchedPerson.group !== null) {
    const gId = Number(matchedPerson.group);
    groupName =
      groupOptions.find((g) => Number(g.id) === gId)?.name ||
      (gId === 0 ? 'ผู้บริหาร' : `กลุ่ม ${gId}`);
  }
  if (!groupName) {
    groupName = inferGroupFromPosition(position) || 'ไม่ระบุกลุ่ม / ฝ่าย';
  }

  let ceremonialTeam = '';
  if (matchedPerson) {
    const matchedTeams = ceremonialTeams.filter(
      (t) =>
        Number(t.leader_id) === matchedPerson.id ||
        (Array.isArray(t.member_ids) && t.member_ids.map(Number).includes(matchedPerson.id))
    );
    if (matchedTeams.length > 0) {
      ceremonialTeam = matchedTeams
        .map((t) => (Number(t.leader_id) === matchedPerson.id ? `${t.name} (หัวหน้าชุด)` : t.name))
        .join(', ');
    } else if (
      matchedPerson.observance &&
      (matchedPerson.observance.includes('ชุดพิธี') || matchedPerson.observance.includes('ชุดเวร'))
    ) {
      ceremonialTeam = matchedPerson.observance;
    }
  }
  if (!ceremonialTeam) {
    ceremonialTeam = 'ไม่มีชุดเวรพิธี';
  }

  return {
    nickname,
    position,
    groupName,
    ceremonialTeam,
    isArgon2id: isArgon2idHash(user.password),
  };
}

export function resolveUserPosition(user: User | null): string {
  return resolveUserAccountDetails(user).position;
}

export function formatUserRoleThai(role?: string | null): string {
  if (role === 'admin') return 'ผู้ดูแลระบบ (Admin)';
  if (role === 'editor') return 'ผู้แก้ไขข้อมูล (Editor)';
  return 'ผู้ใช้งานทั่วไป (User)';
}

interface CachedProfileContext {
  key: string;
  profileLookup: ReturnType<typeof createProfileLookup>;
  personById: Map<number, ResponsiblePerson>;
  personByNameLower: Map<string, ResponsiblePerson>;
}

let cachedProfileContext: CachedProfileContext | null = null;

export function getCachedProfileContext(): CachedProfileContext {
  const allData = store.getData();
  const allUsers = allData.users || [];
  const allPersons = allData.responsible_persons || [];
  const key = `${store.getContentVersion()}:${allUsers.length}:${allPersons.length}`;
  if (cachedProfileContext && cachedProfileContext.key === key) {
    return cachedProfileContext;
  }
  const profileLookup = createProfileLookup(allUsers, allPersons);
  const personById = new Map<number, ResponsiblePerson>();
  const personByNameLower = new Map<string, ResponsiblePerson>();
  for (const p of allPersons) {
    if (p.id) personById.set(Number(p.id), p);
    const nl = (p.name || '').trim().toLowerCase();
    if (nl && !personByNameLower.has(nl)) personByNameLower.set(nl, p);
  }
  cachedProfileContext = {
    key,
    profileLookup,
    personById,
    personByNameLower,
  };
  return cachedProfileContext;
}

export function attachAuthUser(req: Request, res: Response, next: NextFunction): void {
  const totpCfg = getTotpSystemConfig();
  // Check remember me token if not logged in
  if (!req.session.logged_in && req.cookies?.[REMEMBER_COOKIE_TOKEN]) {
    const token = String(req.cookies[REMEMBER_COOKIE_TOKEN]);
    const tokenBuf = Buffer.from(token, 'utf8');
    const nowMs = Date.now();
    const user = store.getData().users.find((u) => {
      if (!u.remember_token || !u.remember_token_expires) return false;
      const storedBuf = Buffer.from(String(u.remember_token), 'utf8');
      if (storedBuf.length !== tokenBuf.length || !crypto.timingSafeEqual(storedBuf, tokenBuf)) return false;
      const expMs = parseTimestampMs(u.remember_token_expires, 'bangkok');
      return Number.isFinite(expMs) && expMs > nowMs;
    });
    if (user) {
      const missingEnforcedTotp =
        totpCfg.enabled && !user.totp_enabled && isTotpEnforcedForRole(user.role, totpCfg);
      if (missingEnforcedTotp) {
        clearIframeCookie(req, res, REMEMBER_COOKIE_TOKEN, true);
      } else {
        req.session.user_id = user.id;
        req.session.username = user.username;
        req.session.role = user.role;
        req.session.logged_in = true;
      }
    } else {
      clearIframeCookie(req, res, REMEMBER_COOKIE_TOKEN, true);
    }
  }

  let currentUser: User | null = null;
  if (req.session.logged_in) {
    const usersList = store.getData().users || [];
    if (req.session.username) {
      const sessUsernameLower = String(req.session.username).toLowerCase();
      currentUser = usersList.find((u) => (u.username || '').toLowerCase() === sessUsernameLower) || null;
    }
    if (!currentUser && req.session.user_id) {
      currentUser = usersList.find((u) => Number(u.id) === Number(req.session.user_id)) || null;
    }
    if (currentUser) {
      if (req.session.username !== currentUser.username) {
        req.session.username = currentUser.username;
      }
      if (req.session.role !== currentUser.role) {
        req.session.role = currentUser.role;
      }
      if (req.session.user_id !== currentUser.id) {
        req.session.user_id = currentUser.id;
      }
    } else {
      req.session.logged_in = false;
      delete req.session.user_id;
      delete req.session.username;
      delete req.session.role;
      clearIframeCookie(req, res, REMEMBER_COOKIE_TOKEN, true);
    }
  }
  const rolePermsMap = store.getRolePermissions();
  const activeRole: UserRole =
    currentUser?.role && ['admin', 'editor', 'user'].includes(currentUser.role)
      ? currentUser.role
      : 'user';
  const userPermissions: Record<PermissionKey, boolean> = currentUser
    ? resolveEffectiveRolePermissions(rolePermsMap[activeRole])
    : Object.keys(DEFAULT_ROLE_PERMISSIONS.user).reduce(
        (acc, k) => ({ ...acc, [k]: false }),
        {} as Record<PermissionKey, boolean>
      );

  const PAGE_KEY_ALIASES: Record<string, PermissionKey> = {
    page_trash: 'manage_trash',
    page_add_event: 'create_event',
    page_old_events: 'view_old_events',
    page_manage: 'view_manage_events',
    page_audit: 'view_audit_log',
    page_backup: 'backup_system',
    page_integrations: 'manage_integrations',
    page_smart_updates: 'manage_smart_updates',
  };

  res.locals.currentUser = currentUser;
  res.locals.userPermissions = userPermissions;
  res.locals.can = (perm: PermissionKey): boolean => {
    const resolvedKey = PAGE_KEY_ALIASES[perm] || perm;
    return Boolean(userPermissions[resolvedKey] ?? userPermissions[perm]);
  };
  res.locals.canPage = (perm: PermissionKey): boolean => {
    const resolvedKey = PAGE_KEY_ALIASES[perm] || perm;
    return Boolean(userPermissions[resolvedKey] && PERMISSION_DEFINITION_MAP[resolvedKey]?.type === 'page');
  };
  res.locals.canFeature = (perm: PermissionKey): boolean =>
    Boolean(userPermissions[perm] && PERMISSION_DEFINITION_MAP[perm]?.type === 'feature');
  res.locals.canAny = (...perms: PermissionKey[]): boolean =>
    perms.some((perm) => {
      const resolvedKey = PAGE_KEY_ALIASES[perm] || perm;
      return Boolean(userPermissions[resolvedKey] ?? userPermissions[perm]);
    });
  res.locals.totpSystemConfig = totpCfg;
  res.locals.currentUserTotpEnabled = Boolean(currentUser?.totp_enabled && currentUser?.totp_secret);
  res.locals.currentUserTotpEnforced = currentUser ? isTotpEnforcedForRole(currentUser.role, totpCfg) : false;
  const sysSettings = store.getSystemSettings();
  res.locals.cacheConsentText = sysSettings.cache_consent_text || 'เว็บไซต์นี้มีการจัดเก็บแคชและคุกกี้เพื่อเพิ่มประสิทธิภาพการใช้งานและความรวดเร็วในการแสดงผล คุณสามารถเลือกกด ยอมรับ เพื่อเปิดใช้งานแคช หรือ ไม่ยอมรับ เพื่อปิดการจัดเก็บแคชได้';

  const installedModules = listInstalledModules();
  res.locals.edmsModules = {
    sarabanInstalled: isModuleInstalled('saraban'),
    scheduleInstalled: isModuleInstalled('schedule'),
    surveysInstalled: isModuleInstalled('surveys'),
    installedList: installedModules,
    customInstalledList: installedModules.filter((m) => m.sourceType === 'zip'),
    allModules: listAllModules(),
  };

  // JSON/API endpoints don't render EJS templates — skip costly template helper setup and preserve session flashes
  if (req.path.startsWith('/api/') || req.path.startsWith('/saraban/api/')) {
    next();
    return;
  }

  const accountDetails = resolveUserAccountDetails(currentUser);
  const { profileLookup, personById, personByNameLower } = getCachedProfileContext();
  const findPersonFast = (id?: number | null, name?: string | null): ResponsiblePerson | undefined => {
    if (id) {
      const byId = personById.get(Number(id));
      if (byId) return byId;
    }
    const nl = String(name || '').trim().toLowerCase();
    return nl ? personByNameLower.get(nl) : undefined;
  };

  res.locals.getAvatarForUsername = (username?: string | null): string => {
    const key = String(username || '').trim();
    if (!key) return '';
    return profileLookup.resolveActor(key, key).avatar;
  };
  res.locals.getAvatarForPerson = (
    person?: { id?: number | null; user_id?: number | null; name?: string | null; email?: string | null; profile_image?: string | null; avatar?: string | null } | null
  ): string => {
    if (!person) return '';
    const fullPerson = findPersonFast(person.id, person.name);
    const merged = {
      id: Number(person.id || fullPerson?.id || 0),
      user_id: person.user_id ?? fullPerson?.user_id ?? null,
      name: String(person.name || fullPerson?.name || ''),
      email: String(person.email ?? fullPerson?.email ?? ''),
      profile_image: person.profile_image ?? fullPerson?.profile_image ?? null,
      avatar: person.avatar ?? fullPerson?.avatar ?? null,
    };
    return profileLookup.resolvePersonAvatar(merged).avatar;
  };
  res.locals.getAvatarForName = (name?: string | null): string => {
    const raw = String(name || '').trim();
    if (!raw) return '';
    return profileLookup.resolveActor(raw).avatar;
  };
  res.locals.getFullNameForPerson = (
    person?: { id?: number | null; user_id?: number | null; name?: string | null; email?: string | null } | null
  ): string => {
    if (!person) return '';
    const fullPerson = findPersonFast(person.id, person.name);
    const merged = {
      id: Number(person.id || fullPerson?.id || 0),
      user_id: person.user_id ?? fullPerson?.user_id ?? null,
      name: String(person.name || fullPerson?.name || ''),
      email: String(person.email ?? fullPerson?.email ?? ''),
    };
    return profileLookup.resolvePersonName(merged) || String(person.name || '').trim();
  };
  res.locals.getFullNameForName = (name?: string | null): string => {
    const raw = String(name || '').trim();
    if (!raw) return '';
    return profileLookup.resolveActor(raw).fullName || raw;
  };
  res.locals.getFullNameForUsername = (username?: string | null, fallbackName?: string | null): string => {
    const uKey = String(username || '').trim();
    const fb = String(fallbackName || '').trim();
    if (!uKey && !fb) return '';
    const resolved = profileLookup.resolveActor(fb || uKey, uKey || null);
    if (resolved.user) {
      return resolveUserFullName(resolved.user) || fb || uKey;
    }
    return resolved.fullName || fb || uKey;
  };

  res.locals.currentUserNickname = accountDetails.nickname;
  res.locals.currentUserPosition = accountDetails.position;
  res.locals.currentUserGroup = accountDetails.groupName;
  res.locals.currentUserCeremonialTeam = accountDetails.ceremonialTeam;
  res.locals.currentUserIsArgon2id = accountDetails.isArgon2id;
  res.locals.currentUserRoleLabel = currentUser ? formatUserRoleThai(currentUser.role) : '';
  const now = getBangkokNow();
  const yearBE = now.getFullYear() + 543;
  res.locals.currentVersion = store.getLatestVersion();
  res.locals.trashedEventsCount =
    currentUser && hasPermission(currentUser.role, 'manage_trash')
      ? (store.getData().events || []).filter((ev) => Boolean(ev.is_deleted)).length
      : 0;
  res.locals.currentDateThai = formatThaiDate(formatYMD(now), true, true);
  res.locals.currentYearBE = yearBE;
  res.locals.siteBrand = store.getResolvedBranding(yearBE);
  res.locals.isMobile = isEffectiveMobile(req);
  res.locals.isUaMobile = isMobileOrTablet(req);
  res.locals.uploadUrl = getUploadUrl;
  res.locals.uploadDisplayName = getUploadDisplayName;
  res.locals.formatThaiDateTime = formatThaiDateTime;
  res.locals.formatThaiDate = formatThaiDate;
  res.locals.formatThaiShortDate = formatThaiShortDate;
  res.locals.formatTimeHM = formatTimeHM;
  res.locals.formatHMS = formatHMS;
  res.locals.formatYMD = formatYMD;
  const normalizedPath = String(req.path || '/').toLowerCase();
  res.locals.isLoginPage = ['/login', '/login.php', '/forgot-password', '/forgot_password', '/forgot_password.php'].includes(normalizedPath);
  if (currentUser) {
    const canSeePrivateLeaves = hasPermission(currentUser.role, 'view_private_live_board');
    const bucket30s = Math.floor(Date.now() / 30_000);
    const dutyCacheKey = `locals:duty_summary:v${store.getContentVersion()}:${canSeePrivateLeaves ? 'priv' : 'pub'}:b${bucket30s}`;
    res.locals.globalDutySummary = appCache.getOrSetSync(
      dutyCacheKey,
      30_000,
      () => {
        const nowSQL = formatDateTimeSQL(now);
        const awayRecords = store.getAwayRecords({ nowSQL, alertMode: true });
        let leaveCount = 0;
        let travelCount = 0;
        for (const rec of awayRecords) {
          if (rec.status_category === 'travel') travelCount += 1;
          else if (canSeePrivateLeaves) leaveCount += 1;
        }
        return { leaveCount, travelCount, totalCount: leaveCount + travelCount };
      },
      { tags: [CACHE_TAGS.PERSONNEL] }
    );
  } else {
    res.locals.globalDutySummary = { leaveCount: 0, travelCount: 0, totalCount: 0 };
  }
  res.locals.flashSuccess = req.session.success || null;
  res.locals.flashError = req.session.error || null;
  delete req.session.success;
  delete req.session.error;
  next();
}

function isTrustedRequestHost(candidateHost: string, req: Request): boolean {
  const cleanHost = String(candidateHost || '').trim().toLowerCase();
  if (!cleanHost) return false;
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
  const hostHeader = String(req.headers.host || '').toLowerCase();
  const envHosts = [process.env.APP_URL, process.env.PUBLIC_URL, process.env.SITE_URL]
    .filter((v): v is string => Boolean(v && v.trim()))
    .map((v) => {
      try {
        return new URL(v.trim()).host.toLowerCase();
      } catch {
        return '';
      }
    })
    .filter(Boolean);

  return Boolean(
    (forwardedHost && cleanHost === forwardedHost) ||
    (hostHeader && cleanHost === hostHeader) ||
    envHosts.includes(cleanHost) ||
    cleanHost.endsWith('.cloudworkstations.dev') ||
    cleanHost.endsWith('.google.com') ||
    cleanHost.endsWith('.googleusercontent.com') ||
    cleanHost.endsWith('.aistudio.google') ||
    cleanHost.endsWith('.run.app') ||
    cleanHost === 'localhost' ||
    cleanHost.startsWith('localhost:') ||
    cleanHost === '127.0.0.1' ||
    cleanHost.startsWith('127.0.0.1:')
  );
}

export function checkRequestOriginSecurity(req: Request): { allowed: boolean; reason?: string } {
  // Always permit webhooks, API-key-authenticated v1 endpoints, and public auth operations
  const authHeader = String(req.headers.authorization || '');
  const hasApiKeyAuth = authHeader.startsWith('Bearer ') || Boolean(req.headers['x-api-key']);
  if (
    req.path === '/api/line/webhook' ||
    req.path.startsWith('/api/v1/') ||
    hasApiKeyAuth ||
    req.path === '/auth/callback' ||
    req.path === '/auth/callback/' ||
    req.path === '/login' ||
    req.path === '/login.php' ||
    req.path === '/login/verify-2fa' ||
    req.path === '/login/setup-2fa' ||
    req.path === '/login/cancel-2fa' ||
    req.path === '/logout' ||
    req.path === '/logout.php' ||
    req.path === '/forgot_password' ||
    req.path === '/forgot_password.php'
  ) {
    return { allowed: true };
  }
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    return { allowed: true };
  }

  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (origin.toLowerCase() === 'null') {
    return { allowed: false, reason: 'null_origin' };
  }

  const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    return { allowed: false, reason: 'cross_site_fetch_metadata' };
  }

  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (isTrustedRequestHost(originHost, req)) {
        return { allowed: true };
      }
      return { allowed: false, reason: 'untrusted_origin' };
    } catch {
      return { allowed: false, reason: 'malformed_origin' };
    }
  }

  const referer = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';
  if (referer) {
    try {
      const refererHost = new URL(referer).host.toLowerCase();
      if (isTrustedRequestHost(refererHost, req)) {
        return { allowed: true };
      }
      return { allowed: false, reason: 'untrusted_referer' };
    } catch {
      return { allowed: false, reason: 'malformed_referer' };
    }
  }

  return { allowed: true };
}

export function verifyRequestOrigin(req: Request, res: Response, next: NextFunction): void {
  const verdict = checkRequestOriginSecurity(req);
  if (verdict.allowed) {
    next();
    return;
  }
  if (req.path.startsWith('/api/') || req.path.startsWith('/saraban/api/') || String(req.headers.accept || '').includes('application/json')) {
    res.status(403).json({ success: false, message: 'Cross-origin request rejected' });
    return;
  }
  res.status(403).send('Forbidden: cross-origin request rejected');
}

export function hasPermission(role: UserRole | string | undefined | null, permKey: PermissionKey): boolean {
  const r = String(role || '').toLowerCase();
  const validRole: UserRole = r === 'admin' || r === 'super_admin' ? 'admin' : (r === 'editor' ? 'editor' : 'user');
  const perms = store.getRolePermissions();
  return evaluateEffectivePermission(perms[validRole], permKey);
}

export function getFirstAllowedRouteForRole(
  role: UserRole | string | undefined | null,
  mobile: boolean
): string | null {
  const candidates: Array<{ key: PermissionKey; path: string; extraCheck?: () => boolean }> = [
    { key: 'view_dashboard', path: mobile ? '/m_dashboard' : '/dashboard' },
    { key: 'page_home', path: mobile ? '/m_schedule' : '/schedule' },
    { key: 'view_manage_events', path: mobile ? '/m_manage' : '/manage' },
    { key: 'page_calendar', path: '/calendar' },
    { key: 'page_cards', path: '/cards' },
    { key: 'page_shows', path: '/shows' },
    { key: 'view_old_events', path: mobile ? '/m_old_events' : '/old_events' },
    { key: 'view_report', path: '/report' },
    { key: 'view_report_compact', path: '/report?format=compact' },
    { key: 'create_event', path: '/addEvent' },
    { key: 'page_persons', path: '/persons' },
    { key: 'page_positions', path: '/positions' },
    { key: 'page_duty_status', path: '/duty-status' },
    { key: 'page_ceremonial_teams', path: '/ceremonial-teams' },
    { key: 'page_departments', path: '/departments' },
    { key: 'page_chairman', path: '/chairman' },
    { key: 'page_dress', path: '/dress' },
    { key: 'page_categories', path: '/categories' },
    { key: 'page_manual', path: '/manual' },
    { key: 'page_changelogs', path: '/changelogs' },
    { key: 'manage_changelog', path: '/add_changelog' },
    { key: 'manage_integrations', path: '/integrations' },
    { key: 'manage_api_keys', path: mobile ? '/m_api_management' : '/api-management' },
    { key: 'page_users', path: mobile ? '/m_setting' : '/setting' },
    { key: 'page_permissions', path: mobile ? '/m_permissions' : '/permissions' },
    { key: 'view_online_users', path: '/online-users' },
    { key: 'view_audit_log', path: mobile ? '/m_audit' : '/audit' },
    { key: 'backup_system', path: '/backup' },
    { key: 'inspect_duplicate_files', path: '/duplicate-files' },
    {
      key: 'page_system_settings',
      path: mobile ? '/m_system_settings' : '/system-settings',
      extraCheck: () =>
        hasPermission(role, 'manage_system_settings') ||
        hasPermission(role, 'manage_legal_documents') ||
        hasPermission(role, 'manage_fail2ban') ||
        hasPermission(role, 'manage_system_totp'),
    },
    { key: 'manage_smart_updates', path: mobile ? '/m_smart_updates' : '/smart-updates' },
  ];

  const scheduleActive = isModuleInstalled('schedule');
  for (const item of candidates) {
    const isScheduleItem =
      item.key === 'view_dashboard' ||
      item.key === 'page_home' ||
      item.key === 'view_manage_events' ||
      item.key === 'page_calendar' ||
      item.key === 'page_cards' ||
      item.key === 'page_shows' ||
      item.key === 'view_old_events' ||
      item.key === 'view_report' ||
      item.key === 'view_report_compact' ||
      item.key === 'create_event' ||
      item.key === 'page_duty_status' ||
      item.key === 'page_ceremonial_teams' ||
      item.key === 'page_chairman' ||
      item.key === 'page_dress' ||
      item.key === 'page_categories';
    if (isScheduleItem && !scheduleActive) continue;
    if (hasPermission(role, item.key) && (!item.extraCheck || item.extraCheck())) {
      return item.path;
    }
  }
  return mobile ? '/m_core' : '/core';
}

function escapeHtmlBasic(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sendForbiddenResponse(req: Request, res: Response, role: UserRole, message: string): void {
  if (wantsJsonResponse(req)) {
    res.status(403).json({ success: false, ok: false, message });
    return;
  }
  const mobile = isEffectiveMobile(req);
  const fallback = getFirstAllowedRouteForRole(role, mobile);
  const currentPathLower = String(req.path || '/').toLowerCase();
  const fallbackBaseLower = fallback ? fallback.split('?')[0].toLowerCase() : '';
  if (fallback && fallbackBaseLower !== currentPathLower) {
    req.session.error = message;
    res.redirect(appendDeviceQuery(req, fallback));
    return;
  }
  const safeMsg = escapeHtmlBasic(message);
  const roleLabel = escapeHtmlBasic(formatUserRoleThai(role));
  res.status(403).send(`<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>ไม่มีสิทธิ์เข้าถึงหน้านี้</title>
<link href="https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.css" rel="stylesheet">
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;font-family:'Anuphan',system-ui,sans-serif;background:#0f172a;color:#e2e8f0;}
  .card{max-width:460px;width:100%;background:#1e293b;border:1px solid rgba(255,255,255,.12);border-radius:18px;padding:28px;text-align:center;box-shadow:0 24px 48px rgba(0,0,0,.35);}
  .icon{width:64px;height:64px;margin:0 auto 16px;border-radius:16px;background:rgba(239,68,68,.16);color:#f87171;display:flex;align-items:center;justify-content:center;font-size:1.8rem;}
  h1{margin:0 0 8px;font-size:1.25rem;color:#fff;}
  p{margin:0 0 18px;font-size:.92rem;color:#94a3b8;line-height:1.55;}
  .role{display:inline-block;padding:4px 12px;border-radius:999px;background:rgba(59,130,246,.16);color:#93c5fd;font-size:.78rem;font-weight:600;margin-bottom:18px;}
  .actions{display:flex;gap:10px;justify-content:center;flex-wrap:wrap;}
  a{display:inline-flex;align-items:center;gap:6px;padding:10px 18px;border-radius:10px;text-decoration:none;font-weight:600;font-size:.88rem;}
  .btn-out{background:#dc2626;color:#fff;}
</style>
</head>
<body>
  <div class="card">
    <div class="icon"><i class="bi bi-shield-lock-fill"></i></div>
    <h1>ไม่มีสิทธิ์เข้าถึงหน้านี้</h1>
    <div class="role">บทบาทปัจจุบัน: ${roleLabel}</div>
    <p>${safeMsg}<br>กรุณาติดต่อผู้ดูแลระบบเพื่อเปิดสิทธิ์ระดับหน้าหรือระดับฟังก์ชันที่ต้องการ</p>
    <div class="actions">
      <a href="/logout" class="btn-out"><i class="bi bi-box-arrow-right"></i> ออกจากระบบ</a>
    </div>
  </div>
</body>
</html>`);
}

function wantsJsonResponse(req: Request): boolean {
  const isAjaxMasterPost =
    req.method.toUpperCase() !== 'GET' &&
    (req.path === '/departments' ||
      req.path === '/departments.php' ||
      req.path === '/dress' ||
      req.path === '/dress.php');
  return (
    isAjaxMasterPost ||
    req.path.startsWith('/api/') ||
    String(req.originalUrl || '').startsWith('/api/') ||
    req.path === '/cancelEvent.php' ||
    req.path === '/postponeEvent.php' ||
    req.path === '/updateEventStatus.php' ||
    req.path === '/delete_expired_events.php' ||
    req.path === '/update_profile.php' ||
    req.path === '/update_profile_m.php' ||
    String(req.headers.accept || '').includes('application/json') ||
    req.headers['x-requested-with'] === 'XMLHttpRequest'
  );
}

function buildSafeRedirectTarget(originalUrl: string): string {
  const raw = String(originalUrl || '/');
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) {
    return '/';
  }
  const qIdx = raw.indexOf('?');
  if (qIdx < 0) return raw;
  const base = raw.slice(0, qIdx);
  const params = new URLSearchParams(raw.slice(qIdx + 1));
  params.delete('_sid');
  params.delete('sid');
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

export function requirePermission(permKey: PermissionKey) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const currentUser = res.locals.currentUser;
    if (!req.session.logged_in || !req.session.username || !currentUser) {
      if (wantsJsonResponse(req)) {
        res.status(401).json({ success: false, ok: false, message: 'กรุณาเข้าสู่ระบบก่อนใช้งาน' });
        return;
      }
      req.session.redirect_after_login = buildSafeRedirectTarget(req.originalUrl);
      res.redirect('/login');
      return;
    }
    const role = currentUser.role as UserRole;
    if (!hasPermission(role, permKey)) {
      sendForbiddenResponse(req, res, role, 'ไม่มีสิทธิ์ใช้งานหน้าหรือฟังก์ชันนี้ตามที่ผู้ดูแลระบบกำหนด');
      return;
    }
    next();
  };
}

export function requireAnyPermission(...permKeys: PermissionKey[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const currentUser = res.locals.currentUser;
    if (!req.session.logged_in || !req.session.username || !currentUser) {
      if (wantsJsonResponse(req)) {
        res.status(401).json({ success: false, ok: false, message: 'กรุณาเข้าสู่ระบบก่อนใช้งาน' });
        return;
      }
      req.session.redirect_after_login = buildSafeRedirectTarget(req.originalUrl);
      res.redirect('/login');
      return;
    }
    const role = currentUser.role as UserRole;
    if (!permKeys.some((permKey) => hasPermission(role, permKey))) {
      sendForbiddenResponse(req, res, role, 'ไม่มีสิทธิ์ใช้งานหน้าหรือฟังก์ชันนี้ตามที่ผู้ดูแลระบบกำหนด');
      return;
    }
    next();
  };
}

export function requireAllPermissions(...permKeys: PermissionKey[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const currentUser = res.locals.currentUser;
    if (!req.session.logged_in || !req.session.username || !currentUser) {
      if (wantsJsonResponse(req)) {
        res.status(401).json({ success: false, ok: false, message: 'กรุณาเข้าสู่ระบบก่อนใช้งาน' });
        return;
      }
      req.session.redirect_after_login = buildSafeRedirectTarget(req.originalUrl);
      res.redirect('/login');
      return;
    }
    const role = currentUser.role as UserRole;
    if (!permKeys.every((permKey) => hasPermission(role, permKey))) {
      sendForbiddenResponse(req, res, role, 'ไม่มีสิทธิ์ใช้งานหน้าหรือฟังก์ชันนี้ตามที่ผู้ดูแลระบบกำหนด');
      return;
    }
    next();
  };
}

/**
 * For public-accessible views/endpoints: allows unauthenticated guests,
 * but strictly enforces Role Page/Feature Permissions when a user IS logged in.
 */
export function enforceLoggedInPermission(permKey: PermissionKey) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const currentUser = res.locals.currentUser;
    if (!currentUser) {
      next();
      return;
    }
    const role = currentUser.role as UserRole;
    if (!hasPermission(role, permKey)) {
      sendForbiddenResponse(req, res, role, 'บทบาทของคุณไม่ได้รับสิทธิ์เข้าถึงหน้าหรือฟังก์ชันนี้');
      return;
    }
    next();
  };
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.session.logged_in || !req.session.username || !res.locals.currentUser) {
    if (wantsJsonResponse(req)) {
      res.status(401).json({ success: false, ok: false, message: 'กรุณาเข้าสู่ระบบก่อนใช้งาน' });
      return;
    }
    req.session.redirect_after_login = buildSafeRedirectTarget(req.originalUrl);
    res.redirect('/login');
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const currentUser = res.locals.currentUser;
  if (!req.session.logged_in || !req.session.username || !currentUser) {
    if (wantsJsonResponse(req)) {
      res.status(401).json({ success: false, ok: false, message: 'กรุณาเข้าสู่ระบบก่อนใช้งาน' });
      return;
    }
    req.session.redirect_after_login = buildSafeRedirectTarget(req.originalUrl);
    res.redirect('/login');
    return;
  }
  if (currentUser.role !== 'admin') {
    sendForbiddenResponse(req, res, currentUser.role as UserRole, 'ไม่มีสิทธิ์เข้าถึงหน้านี้ (ต้องเป็นผู้ดูแลระบบ)');
    return;
  }
  next();
}
