import { verifyPassword, hashPassword, needsPasswordRehash } from '../utils/argon2Helper.ts';
import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { store } from '../db/store.ts';
import {
  REMEMBER_COOKIE_TOKEN,
  REMEMBER_COOKIE_USER,
  getFirstAllowedRouteForRole,
  isEffectiveMobile,
  resolvePathForDevice,
  appendDeviceQuery,
  hasPermission,
  requireAuth,
  requirePermission,
  requireAnyPermission,
} from '../middleware/auth.ts';
import { User, UserRole } from '../types.ts';
import {
  setIframeCookie,
  clearIframeCookie,
  getActiveLoggedInUsersCount,
  isHttpsRequest,
  notifyPresenceChange,
} from '../middleware/session.ts';
import { formatDateTimeSQL, getBangkokNow, parseTimestampMs } from '../utils/thai.ts';
import {
  isSmtpConfigured,
  sendForgotPasswordOtpEmail,
  sendPasswordChangeStatusEmail,
} from '../services/emailService.ts';
import {
  checkIpBanned,
  clearFailedLoginAttempts,
  getNormalizedClientIp,
  recordFailedLoginAttempt,
} from '../services/fail2banService.ts';
import {
  buildOtpAuthUri,
  decryptTotpSecret,
  encryptTotpSecret,
  formatSecretForDisplay,
  generateBackupCodes,
  generateTotpQrDataUrl,
  generateTotpSecret,
  getTotpSystemConfig,
  hashBackupCodesList,
  isTotpEnforcedForRole,
  normalizeOtpTokenInput,
  verifyAndConsumeBackupCode,
  verifyTotpCode,
} from '../services/totpService.ts';
import {
  SOCIAL_OAUTH_PROVIDERS,
  SocialOAuthProvider,
  clearOAuthNonceCookie,
  consumeOAuthHandoff,
  consumeOAuthState,
  createOAuthHandoff,
  createOAuthState,
  exchangeCodeForProfile,
  findOrLinkOAuthUser,
  getEnabledSocialProviders,
  getProviderLabel,
  getSocialOAuthAdminStatus,
  getUserLinkedSocialProviders,
  getUserProviderIdField,
  isAllowedSameOriginMutation,
  isSocialOAuthProvider,
  linkOAuthProfileToUser,
  renderOAuthCallbackHtml,
  saveSocialOAuthSettings,
  setOAuthNonceCookie,
} from '../services/socialOAuthService.ts';
import {
  createAuthenticationChallengeOptions,
  createRegistrationChallengeOptions,
  getSanitizedUserPasskeys,
  resolveWebAuthnContext,
  sanitizePasskeyName,
  verifyAndSaveRegistration,
  verifyAuthenticationChallenge,
} from '../services/passkeyService.ts';

const router = Router();

const PENDING_2FA_TTL_MS = 10 * 60 * 1000;
const PENDING_2FA_MAX_ATTEMPTS = 5;

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_IP_WINDOW_MS = 10 * 60 * 1000;
const OTP_IP_MAX_REQUESTS = 8;

const otpRequestIpHistory = new Map<string, number[]>();

function checkOtpIpRateLimit(ip: string): { allowed: boolean; retryAfterSeconds: number } {
  const cleanIp = String(ip || '').trim() || '127.0.0.1';
  const now = Date.now();
  const prev = (otpRequestIpHistory.get(cleanIp) || []).filter((ts) => now - ts < OTP_IP_WINDOW_MS);
  if (prev.length >= OTP_IP_MAX_REQUESTS) {
    otpRequestIpHistory.set(cleanIp, prev);
    const oldest = prev[0] || now;
    const retryAfterSeconds = Math.max(1, Math.ceil((OTP_IP_WINDOW_MS - (now - oldest)) / 1000));
    return { allowed: false, retryAfterSeconds };
  }
  prev.push(now);
  otpRequestIpHistory.set(cleanIp, prev);
  if (otpRequestIpHistory.size > 1000) {
    for (const [k, list] of otpRequestIpHistory.entries()) {
      const fresh = list.filter((ts) => now - ts < OTP_IP_WINDOW_MS);
      if (fresh.length === 0) otpRequestIpHistory.delete(k);
      else otpRequestIpHistory.set(k, fresh);
    }
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

function maskEmailAddress(email: string): string {
  const clean = String(email || '').trim();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 1) return clean;
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(3, local.length - visible.length))}@${domain}`;
}

function hashResetOtp(otp: string, salt: string): string {
  return crypto.createHash('sha256').update(`${salt}:${otp}`).digest('hex');
}

function verifyResetOtp(otp: string, storedToken: string | null | undefined): boolean {
  if (!storedToken || !storedToken.includes(':')) return false;
  const [salt, expectedHex] = storedToken.split(':');
  if (!salt || !expectedHex) return false;
  const actualHex = hashResetOtp(otp, salt);
  const aBuf = Buffer.from(actualHex, 'hex');
  const bBuf = Buffer.from(expectedHex, 'hex');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function getClientIp(req: Request): string {
  return getNormalizedClientIp(req);
}

function getLandingRouteForRole(role: UserRole | undefined, mobile: boolean): string {
  return getFirstAllowedRouteForRole(role, mobile) || (mobile ? '/mobile' : '/desktop');
}

function sanitizeInternalRedirect(target: unknown): string | null {
  if (typeof target !== 'string') return null;
  const trimmed = target.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return null;
  }
  const qIdx = trimmed.indexOf('?');
  if (qIdx < 0) return trimmed;
  const base = trimmed.slice(0, qIdx);
  const params = new URLSearchParams(trimmed.slice(qIdx + 1));
  params.delete('_sid');
  params.delete('sid');
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

function detectClientOsFromHeaders(req: Request): { label: string; kind: 'apple' | 'windows' | 'android' | 'linux' | 'desktop' } {
  const ua = String(req.headers['user-agent'] || '');
  const chPlatform = String(req.headers['sec-ch-ua-platform'] || '').replace(/["']/g, '').trim();

  const iosMatch = ua.match(/(?:iPhone|CPU(?:\s+iPhone)?)\s+OS\s+(\d+)[_.](\d+)/i) || ua.match(/iPad;.*?OS\s+(\d+)[_.](\d+)/i);
  if (iosMatch) {
    return { label: `iOS ${iosMatch[1]}.${iosMatch[2]}`, kind: 'apple' };
  }
  if (/iPhone|iPad|iPod/i.test(ua)) {
    return { label: 'iOS', kind: 'apple' };
  }
  const androidMatch = ua.match(/Android\s+(\d+(?:\.\d+)?)/i);
  if (androidMatch) {
    return { label: `Android ${androidMatch[1]}`, kind: 'android' };
  }
  if (/Android/i.test(ua) || /android/i.test(chPlatform)) {
    return { label: 'Android', kind: 'android' };
  }
  const macMatch = ua.match(/Mac\s+OS\s+X\s+(\d+)[_.](\d+)/i);
  if (macMatch) {
    return { label: `macOS ${macMatch[1]}.${macMatch[2]}`, kind: 'apple' };
  }
  if (/Macintosh|Mac OS/i.test(ua) || /macOS/i.test(chPlatform)) {
    return { label: 'macOS', kind: 'apple' };
  }
  if (/Windows NT 10\.0/i.test(ua) || /^Windows$/i.test(chPlatform)) {
    return { label: 'Windows', kind: 'windows' };
  }
  if (/Windows/i.test(ua)) {
    return { label: 'Windows', kind: 'windows' };
  }
  if (/Linux/i.test(ua) || /Linux/i.test(chPlatform)) {
    return { label: 'Linux', kind: 'linux' };
  }
  return { label: chPlatform || 'Browser', kind: 'desktop' };
}

function buildLoginStatusPayload(req: Request) {
  const now = getBangkokNow();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const osInfo = detectClientOsFromHeaders(req);
  const onlineCount = getActiveLoggedInUsersCount();
  const secure = isHttpsRequest(req);
  return {
    timeHM: `${hh} : ${mm}`,
    serverEpochMs: Date.now(),
    secure,
    osLabel: osInfo.label,
    osKind: osInfo.kind,
    runtimeLabel: 'NodeJS',
    nodeVersion: process.version,
    onlineCount,
  };
}

router.get('/api/auth/login-status', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    ...buildLoginStatusPayload(req),
  });
});

router.get('/api/auth/session-status', (req: Request, res: Response) => {
  if (req.session.logged_in && req.session.username && res.locals.currentUser) {
    const target = sanitizeInternalRedirect(req.session.redirect_after_login);
    delete req.session.redirect_after_login;
    const finalSid = req.saveSession?.() || req.sessionId;
    const mobile = isEffectiveMobile(req);
    const rawRedirect = target
      ? resolvePathForDevice(target, mobile)
      : getLandingRouteForRole(res.locals.currentUser.role || req.session.role, mobile);
    const finalRedirect = appendDeviceQuery(req, rawRedirect);
    res.json({ loggedIn: true, redirect: finalRedirect, sessionId: finalSid });
    return;
  }
  res.json({ loggedIn: false });
});

function clearPending2faSession(req: Request): void {
  delete req.session.pending_2fa_user_id;
  delete req.session.pending_2fa_username;
  delete req.session.pending_2fa_remember_me;
  delete req.session.pending_2fa_created_at;
  delete req.session.pending_2fa_attempts;
  delete req.session.pending_2fa_mode;
  delete req.session.pending_2fa_enroll_secret;
}

async function completeUserLogin(
  req: Request,
  res: Response,
  user: User,
  options: {
    rememberMe: boolean;
    passwordUpgraded?: boolean;
    via2fa?: boolean;
    usedBackupCode?: boolean;
    socialProvider?: SocialOAuthProvider;
    viaPasskey?: boolean;
    passkeyName?: string;
  }
): Promise<{ redirect: string; sessionId: string | undefined }> {
  clearPending2faSession(req);
  clearFailedLoginAttempts(req);

  const loginNow = Date.now();
  req.session.user_id = user.id;
  req.session.username = user.username;
  req.session.role = user.role;
  req.session.logged_in = true;
  req.session.login_at = loginNow;
  req.session.last_active_at = loginNow;
  req.session.visibility_state = 'visible';
  req.session.ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
  req.session.user_agent = String(req.headers['user-agent'] || '');
  const activeSid = req.saveSession?.() || req.sessionId;

  if (options.rememberMe) {
    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    user.remember_token = token;
    user.remember_token_expires = expires;
    await store.syncUserWrite(user, false);
    store.save();
    setIframeCookie(req, res, REMEMBER_COOKIE_TOKEN, token, 7 * 24 * 3600, true);
    setIframeCookie(req, res, REMEMBER_COOKIE_USER, user.username, 7 * 24 * 3600, false);
  } else {
    user.remember_token = null;
    user.remember_token_expires = null;
    await store.syncUserWrite(user, false);
    store.save();
    clearIframeCookie(req, res, REMEMBER_COOKIE_TOKEN, true);
    clearIframeCookie(req, res, REMEMBER_COOKIE_USER, false);
  }

  const actorName = `${user.first_name} ${user.last_name}`.trim() || user.username;
  if (options.passwordUpgraded) {
    store.logAudit(user.username, actorName, 'UPGRADE_PASSWORD_HASH', 'auth', user.id, 'อัปเกรดการเข้ารหัสรหัสผ่านเป็น Argon2id อัตโนมัติ');
  }

  const twoFaNote = options.via2fa
    ? options.usedBackupCode
      ? ' · ยืนยันตัวตนด้วย Backup Code'
      : ' · ยืนยันตัวตนด้วย Google Authenticator'
    : '';
  const socialNote = options.socialProvider
    ? ` · ผ่าน ${getProviderLabel(options.socialProvider)}`
    : '';
  const passkeyNote = options.viaPasskey
    ? ` · ผ่าน Passkey${options.passkeyName ? ` (${options.passkeyName})` : ''}`
    : '';
  store.logAudit(user.username, actorName, 'LOGIN_SUCCESS', 'auth', user.id, `เข้าสู่ระบบสำเร็จ (${user.role})${socialNote}${passkeyNote}${twoFaNote}`);
  notifyPresenceChange();

  const target = sanitizeInternalRedirect(req.session.redirect_after_login);
  delete req.session.redirect_after_login;
  const finalSid = req.saveSession?.() || activeSid || req.sessionId;
  const mobile = isEffectiveMobile(req);
  const rawRedirect = target
    ? resolvePathForDevice(target, mobile)
    : getLandingRouteForRole(user.role, mobile);
  const finalRedirect = appendDeviceQuery(req, rawRedirect);
  return { redirect: finalRedirect, sessionId: finalSid };
}

router.get(['/login', '/login.php'], (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, private');
  const startMs = Date.now();
  if (req.session.logged_in && req.session.username && res.locals.currentUser) {
    const dest = appendDeviceQuery(req, getLandingRouteForRole(res.locals.currentUser.role, isEffectiveMobile(req)));
    res.redirect(dest);
    return;
  }
  clearPending2faSession(req);
  const rememberedUser = req.cookies?.[REMEMBER_COOKIE_USER] || '';
  const now = getBangkokNow();
  const latestVersion = store.getLatestVersion();
  const banCheck = checkIpBanned(req);
  const queryErrorRaw = typeof req.query.error === 'string' ? req.query.error.trim().slice(0, 300) : '';
  res.render('login', {
    error: res.locals.flashError || queryErrorRaw || (banCheck.banned ? banCheck.message : null),
    usernameValue: rememberedUser,
    rememberedUser: Boolean(rememberedUser),
    versionText: 'v' + latestVersion,
    currentVersion: latestVersion,
    currentYear: now.getFullYear(),
    currentYearBE: now.getFullYear() + 543,
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
    cookieBlockedHint: req.query.cookie_check === '1',
    loginStatus: buildLoginStatusPayload(req),
    pending2fa: null,
    socialProviders: getEnabledSocialProviders(),
  });
});

router.post(['/login', '/login.php'], async (req: Request, res: Response) => {
  const startMs = Date.now();
  const loginInput = String(req.body.username || '').trim();
  const loginLower = loginInput.toLowerCase();
  const password = String(req.body.password || '');
  const rememberMe = Boolean(req.body.remember_me);
  const wantsJson =
    String(req.headers.accept || '').includes('application/json') ||
    req.headers['x-requested-with'] === 'XMLHttpRequest';

  const renderLoginError = (msg: string, status = 401) => {
    if (wantsJson) {
      res.status(status).json({ success: false, message: msg });
      return;
    }
    const now = getBangkokNow();
    const latestVersion = store.getLatestVersion();
    res.status(status).render('login', {
      error: msg,
      usernameValue: loginInput,
      rememberedUser: rememberMe,
      versionText: 'v' + latestVersion,
      currentVersion: latestVersion,
      currentYear: now.getFullYear(),
      currentYearBE: now.getFullYear() + 543,
      generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
      cookieBlockedHint: false,
      loginStatus: buildLoginStatusPayload(req),
      pending2fa: null,
      socialProviders: getEnabledSocialProviders(),
    });
  };

  clearPending2faSession(req);

  try {
    if (!store.isMysqlRecentlySynced(10000)) {
      await Promise.race([
        store.ensureSynced(),
        new Promise<void>((resolve) => setTimeout(resolve, 750)),
      ]);
    }
  } catch {
    // Fall back to local store if offline
  }

  const banCheck = checkIpBanned(req);
  if (banCheck.banned) {
    if (banCheck.remainingSeconds) {
      res.setHeader('Retry-After', String(banCheck.remainingSeconds));
    }
    if (wantsJson) {
      res.status(429).json({
        success: false,
        banned: true,
        retryAfterSeconds: banCheck.remainingSeconds,
        message: banCheck.message,
      });
      return;
    }
    renderLoginError(banCheck.message, 429);
    return;
  }

  const data = store.getData();
  const user = data.users.find((u) => {
    const un = (u.username || '').toLowerCase();
    const em = (u.email || '').toLowerCase();
    const emLocal = em.split('@')[0] || '';
    const fn = (u.first_name || '').toLowerCase();
    const ln = (u.last_name || '').toLowerCase();
    const fullName = `${fn} ${ln}`.trim();
    return (
      un === loginLower ||
      em === loginLower ||
      (loginLower.length >= 3 &&
        (emLocal === loginLower || fn === loginLower || ln === loginLower || fullName === loginLower))
    );
  });

  let passwordValid = false;
  if (user && user.password) {
    try {
      passwordValid = await verifyPassword(password, user.password);
    } catch {
      passwordValid = false;
    }
  }

  if (!user || !passwordValid) {
    const attemptOutcome = recordFailedLoginAttempt(req, loginInput, 'เข้าสู่ระบบ');
    store.logAudit(
      loginInput || 'unknown',
      loginInput || 'ไม่ระบุตัวตน',
      'LOGIN_FAILED',
      'auth',
      null,
      `ความพยายามเข้าสู่ระบบไม่สำเร็จ (${loginInput || 'empty'}) · IP: ${attemptOutcome.ip}`
    );
    if (attemptOutcome.bannedNow) {
      if (attemptOutcome.remainingSeconds) {
        res.setHeader('Retry-After', String(attemptOutcome.remainingSeconds));
      }
      const bannedMsg = attemptOutcome.message || 'IP ของคุณถูกระงับชั่วคราวเนื่องจากกรอกรหัสผ่านผิดหลายครั้ง';
      if (wantsJson) {
        res.status(429).json({
          success: false,
          banned: true,
          retryAfterSeconds: attemptOutcome.remainingSeconds,
          message: bannedMsg,
        });
        return;
      }
      renderLoginError(bannedMsg, 429);
      return;
    }
    const failMsg =
      attemptOutcome.tracked && typeof attemptOutcome.remainingAttempts === 'number'
        ? `ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง (เหลือโอกาสอีก ${attemptOutcome.remainingAttempts} ครั้งก่อนระงับ IP)`
        : 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง';
    renderLoginError(failMsg, 401);
    return;
  }

  const role: 'admin' | 'editor' | 'user' =
    user.role || (['sriwanich', 'admin', 'sandy'].includes(user.username.toLowerCase()) ? 'admin' : 'user');
  user.role = role;

  let userPasswordUpgraded = false;
  if (needsPasswordRehash(user.password)) {
    try {
      user.password = await hashPassword(password);
      userPasswordUpgraded = true;
    } catch (err) {
      console.warn('[Argon2id] Failed upgrading password hash on login:', err);
    }
  }

  const totpCfg = getTotpSystemConfig();
  const userHasTotp = Boolean(user.totp_enabled && user.totp_secret);
  const roleEnforced = isTotpEnforcedForRole(user.role, totpCfg);

  if (totpCfg.enabled && (userHasTotp || roleEnforced)) {
    clearFailedLoginAttempts(req);
    if (userPasswordUpgraded) {
      await store.syncUserWrite(user, false);
      store.save();
      const actorName = `${user.first_name} ${user.last_name}`.trim() || user.username;
      store.logAudit(user.username, actorName, 'UPGRADE_PASSWORD_HASH', 'auth', user.id, 'อัปเกรดการเข้ารหัสรหัสผ่านเป็น Argon2id อัตโนมัติ');
    }

    const displayName = `${user.first_name} ${user.last_name}`.trim() || user.username;
    req.session.pending_2fa_user_id = user.id;
    req.session.pending_2fa_username = user.username;
    req.session.pending_2fa_remember_me = rememberMe;
    req.session.pending_2fa_created_at = Date.now();
    req.session.pending_2fa_attempts = 0;

    if (userHasTotp) {
      req.session.pending_2fa_mode = 'verify';
      delete req.session.pending_2fa_enroll_secret;
      const pendingSid = req.saveSession?.() || req.sessionId;
      const pendingPayload = {
        mode: 'verify' as const,
        username: user.username,
        displayName,
        issuerName: totpCfg.issuerName,
        allowBackupCodes: totpCfg.allowBackupCodes,
        backupCodesRemaining: Array.isArray(user.totp_backup_codes) ? user.totp_backup_codes.length : 0,
      };
      if (wantsJson) {
        res.json({
          success: true,
          requires2fa: true,
          sessionId: pendingSid,
          ...pendingPayload,
        });
        return;
      }
      const now = getBangkokNow();
      const latestVersion = store.getLatestVersion();
      res.render('login', {
        error: null,
        usernameValue: user.username,
        rememberedUser: rememberMe,
        versionText: 'v' + latestVersion,
        currentVersion: latestVersion,
        currentYear: now.getFullYear(),
        currentYearBE: now.getFullYear() + 543,
        generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
        cookieBlockedHint: false,
        loginStatus: buildLoginStatusPayload(req),
        pending2fa: pendingPayload,
        socialProviders: getEnabledSocialProviders(),
      });
      return;
    }

    // Mandatory first-time Google Authenticator enrollment for enforced role
    const enrollSecret = generateTotpSecret();
    const otpauthUri = buildOtpAuthUri({
      issuer: totpCfg.issuerName,
      accountLabel: user.username,
      secret: enrollSecret,
    });
    const qrDataUrl = await generateTotpQrDataUrl(otpauthUri);
    req.session.pending_2fa_mode = 'enroll';
    req.session.pending_2fa_enroll_secret = enrollSecret;
    const pendingSid = req.saveSession?.() || req.sessionId;
    const enrollPayload = {
      mode: 'enroll' as const,
      username: user.username,
      displayName,
      issuerName: totpCfg.issuerName,
      qrDataUrl,
      manualSecret: formatSecretForDisplay(enrollSecret),
      allowBackupCodes: totpCfg.allowBackupCodes,
    };
    if (wantsJson) {
      res.json({
        success: true,
        requires2fa: true,
        sessionId: pendingSid,
        ...enrollPayload,
      });
      return;
    }
    const now = getBangkokNow();
    const latestVersion = store.getLatestVersion();
    res.render('login', {
      error: null,
      usernameValue: user.username,
      rememberedUser: rememberMe,
      versionText: 'v' + latestVersion,
      currentVersion: latestVersion,
      currentYear: now.getFullYear(),
      currentYearBE: now.getFullYear() + 543,
      generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
      cookieBlockedHint: false,
      loginStatus: buildLoginStatusPayload(req),
      pending2fa: enrollPayload,
      socialProviders: getEnabledSocialProviders(),
    });
    return;
  }

  const { redirect, sessionId } = await completeUserLogin(req, res, user, {
    rememberMe,
    passwordUpgraded: userPasswordUpgraded,
    via2fa: false,
  });

  if (wantsJson) {
    res.json({ success: true, redirect, sessionId });
    return;
  }
  res.redirect(redirect);
});

router.post('/login/verify-2fa', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, private');
  const banCheck = checkIpBanned(req);
  if (banCheck.banned) {
    if (banCheck.remainingSeconds) {
      res.setHeader('Retry-After', String(banCheck.remainingSeconds));
    }
    res.status(429).json({
      success: false,
      banned: true,
      retryAfterSeconds: banCheck.remainingSeconds,
      message: banCheck.message,
    });
    return;
  }

  const pendingUserId = req.session.pending_2fa_user_id;
  const pendingCreated = Number(req.session.pending_2fa_created_at || 0);
  if (
    !pendingUserId ||
    req.session.pending_2fa_mode !== 'verify' ||
    !pendingCreated ||
    Date.now() - pendingCreated > PENDING_2FA_TTL_MS
  ) {
    clearPending2faSession(req);
    req.saveSession?.();
    res.status(401).json({
      success: false,
      expired: true,
      message: 'เซสชันยืนยันตัวตน 2 ขั้นตอนหมดอายุแล้ว กรุณากรอกชื่อผู้ใช้และรหัสผ่านใหม่อีกครั้ง',
    });
    return;
  }

  const user = store.getData().users.find((u) => Number(u.id) === Number(pendingUserId));
  if (!user) {
    clearPending2faSession(req);
    req.saveSession?.();
    res.status(401).json({
      success: false,
      expired: true,
      message: 'ไม่พบบัญชีผู้ใช้งาน กรุณาเข้าสู่ระบบใหม่อีกครั้ง',
    });
    return;
  }

  const totpCfg = getTotpSystemConfig();
  const rememberMe = Boolean(req.session.pending_2fa_remember_me);

  // If system-wide 2FA was disabled while user was on the challenge screen, complete login cleanly
  if (!totpCfg.enabled || !user.totp_enabled || !user.totp_secret) {
    const { redirect, sessionId } = await completeUserLogin(req, res, user, {
      rememberMe,
      via2fa: false,
    });
    res.json({ success: true, redirect, sessionId });
    return;
  }

  const rawCode = String(req.body?.code || '').trim();
  const useBackupFlag = req.body?.use_backup_code === true || req.body?.use_backup_code === '1' || req.body?.use_backup_code === 'true';
  const cleanedAlphaNum = rawCode.replace(/[^A-Za-z0-9]/g, '');
  const isLikelyBackup = useBackupFlag || (!/^\d{6}$/.test(normalizeOtpTokenInput(rawCode)) && cleanedAlphaNum.length === 8);

  if (isLikelyBackup) {
    if (!totpCfg.allowBackupCodes) {
      res.status(403).json({
        success: false,
        message: 'ผู้ดูแลระบบปิดการใช้งานรหัสสำรอง (Backup Codes) กรุณาใช้รหัส 6 หลักจากแอป Google Authenticator',
      });
      return;
    }
    const backupCheck = verifyAndConsumeBackupCode(rawCode, user.totp_backup_codes);
    if (backupCheck.valid) {
      user.totp_backup_codes = backupCheck.remainingHashes;
      await store.syncUserWrite(user, false);
      await store.flushMysqlAuxWrites();
      const { redirect, sessionId } = await completeUserLogin(req, res, user, {
        rememberMe,
        via2fa: true,
        usedBackupCode: true,
      });
      res.json({
        success: true,
        redirect,
        sessionId,
        usedBackupCode: true,
        backupCodesRemaining: backupCheck.remainingHashes.length,
      });
      return;
    }
  } else {
    let decryptedSecret = '';
    try {
      decryptedSecret = decryptTotpSecret(user.totp_secret);
    } catch {
      res.status(500).json({
        success: false,
        message: 'ไม่สามารถถอดรหัสคีย์ 2FA ของบัญชีนี้ได้ กรุณาติดต่อผู้ดูแลระบบเพื่อรีเซ็ต 2FA',
      });
      return;
    }
    const check = verifyTotpCode(decryptedSecret, rawCode, {
      windowSteps: totpCfg.windowSteps,
      lastUsedStep: user.totp_last_used_step ?? null,
    });
    if (check.replayed) {
      res.status(401).json({
        success: false,
        message: 'รหัสยืนยันนี้ถูกใช้งานไปแล้ว กรุณารอรหัสชุดใหม่จากแอป (เปลี่ยนทุก 30 วินาที)',
      });
      return;
    }
    if (check.valid && check.matchedStep !== null) {
      user.totp_last_used_step = check.matchedStep;
      await store.syncUserWrite(user, false);
      await store.flushMysqlAuxWrites();
      const { redirect, sessionId } = await completeUserLogin(req, res, user, {
        rememberMe,
        via2fa: true,
        usedBackupCode: false,
      });
      res.json({ success: true, redirect, sessionId });
      return;
    }
  }

  const attempts = Number(req.session.pending_2fa_attempts || 0) + 1;
  req.session.pending_2fa_attempts = attempts;
  const attemptOutcome = recordFailedLoginAttempt(req, user.username, 'ยืนยันตัวตน 2FA');
  const actorName = `${user.first_name} ${user.last_name}`.trim() || user.username;
  store.logAudit(
    user.username,
    actorName,
    'LOGIN_2FA_FAILED',
    'auth',
    user.id,
    `กรอกรหัส Google Authenticator ไม่ถูกต้องครั้งที่ ${attempts} · IP: ${attemptOutcome.ip}`
  );

  if (attemptOutcome.bannedNow) {
    clearPending2faSession(req);
    req.saveSession?.();
    if (attemptOutcome.remainingSeconds) {
      res.setHeader('Retry-After', String(attemptOutcome.remainingSeconds));
    }
    res.status(429).json({
      success: false,
      banned: true,
      expired: true,
      retryAfterSeconds: attemptOutcome.remainingSeconds,
      message: attemptOutcome.message || 'IP ของคุณถูกระงับชั่วคราวเนื่องจากกรอกรหัส 2FA ผิดหลายครั้ง',
    });
    return;
  }

  if (attempts >= PENDING_2FA_MAX_ATTEMPTS) {
    clearPending2faSession(req);
    req.saveSession?.();
    res.status(401).json({
      success: false,
      expired: true,
      message: 'กรอกรหัสยืนยันตัวตนผิดเกินจำนวนที่กำหนด กรุณาเข้าสู่ระบบใหม่อีกครั้ง',
    });
    return;
  }

  req.saveSession?.();
  res.status(401).json({
    success: false,
    remainingAttempts: PENDING_2FA_MAX_ATTEMPTS - attempts,
    message: `รหัสยืนยันไม่ถูกต้อง (ลองได้อีก ${PENDING_2FA_MAX_ATTEMPTS - attempts} ครั้ง)`,
  });
});

router.post('/login/setup-2fa', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, private');
  const banCheck = checkIpBanned(req);
  if (banCheck.banned) {
    if (banCheck.remainingSeconds) {
      res.setHeader('Retry-After', String(banCheck.remainingSeconds));
    }
    res.status(429).json({
      success: false,
      banned: true,
      retryAfterSeconds: banCheck.remainingSeconds,
      message: banCheck.message,
    });
    return;
  }

  const pendingUserId = req.session.pending_2fa_user_id;
  const pendingCreated = Number(req.session.pending_2fa_created_at || 0);
  const enrollSecret = String(req.session.pending_2fa_enroll_secret || '').trim();
  if (
    !pendingUserId ||
    req.session.pending_2fa_mode !== 'enroll' ||
    !enrollSecret ||
    !pendingCreated ||
    Date.now() - pendingCreated > PENDING_2FA_TTL_MS
  ) {
    clearPending2faSession(req);
    req.saveSession?.();
    res.status(401).json({
      success: false,
      expired: true,
      message: 'เซสชันตั้งค่า Google Authenticator หมดอายุแล้ว กรุณาเข้าสู่ระบบใหม่อีกครั้ง',
    });
    return;
  }

  const user = store.getData().users.find((u) => Number(u.id) === Number(pendingUserId));
  if (!user) {
    clearPending2faSession(req);
    req.saveSession?.();
    res.status(401).json({ success: false, expired: true, message: 'ไม่พบบัญชีผู้ใช้งาน' });
    return;
  }

  const totpCfg = getTotpSystemConfig();
  const rememberMe = Boolean(req.session.pending_2fa_remember_me);
  const rawCode = String(req.body?.code || '').trim();
  const check = verifyTotpCode(enrollSecret, rawCode, {
    windowSteps: totpCfg.windowSteps,
  });

  if (!check.valid || check.matchedStep === null) {
    const attempts = Number(req.session.pending_2fa_attempts || 0) + 1;
    req.session.pending_2fa_attempts = attempts;
    const attemptOutcome = recordFailedLoginAttempt(req, user.username, 'ตั้งค่า 2FA');
    if (attemptOutcome.bannedNow) {
      clearPending2faSession(req);
      req.saveSession?.();
      if (attemptOutcome.remainingSeconds) {
        res.setHeader('Retry-After', String(attemptOutcome.remainingSeconds));
      }
      res.status(429).json({
        success: false,
        banned: true,
        expired: true,
        retryAfterSeconds: attemptOutcome.remainingSeconds,
        message: attemptOutcome.message || 'IP ของคุณถูกระงับชั่วคราวเนื่องจากกรอกรหัส 2FA ผิดหลายครั้ง',
      });
      return;
    }
    if (attempts >= PENDING_2FA_MAX_ATTEMPTS) {
      clearPending2faSession(req);
      req.saveSession?.();
      res.status(401).json({
        success: false,
        expired: true,
        message: 'กรอกรหัสยืนยันตั้งค่า 2FA ผิดเกินจำนวนที่กำหนด กรุณาเข้าสู่ระบบใหม่อีกครั้ง',
      });
      return;
    }
    req.saveSession?.();
    res.status(400).json({
      success: false,
      remainingAttempts: PENDING_2FA_MAX_ATTEMPTS - attempts,
      message: 'รหัส 6 หลักไม่ถูกต้อง กรุณาตรวจสอบเวลาบนอุปกรณ์และกรอกรหัสล่าสุดจาก Google Authenticator',
    });
    return;
  }

  const plainCodes = totpCfg.allowBackupCodes ? generateBackupCodes(8) : [];
  const hashedCodes = hashBackupCodesList(plainCodes);
  user.totp_enabled = true;
  user.totp_secret = encryptTotpSecret(enrollSecret);
  user.totp_verified_at = formatDateTimeSQL(getBangkokNow());
  user.totp_backup_codes = hashedCodes;
  user.totp_last_used_step = check.matchedStep;
  await store.syncUserWrite(user, false);
  await store.flushMysqlAuxWrites();

  const actorName = `${user.first_name} ${user.last_name}`.trim() || user.username;
  store.logAudit(
    user.username,
    actorName,
    'ENABLE_2FA',
    'auth',
    user.id,
    'เปิดใช้งาน Google Authenticator (2FA) สำเร็จระหว่างเข้าสู่ระบบ'
  );

  const { redirect, sessionId } = await completeUserLogin(req, res, user, {
    rememberMe,
    via2fa: true,
    usedBackupCode: false,
  });

  res.json({
    success: true,
    redirect,
    sessionId,
    backupCodes: plainCodes,
  });
});

router.post('/login/cancel-2fa', (req: Request, res: Response) => {
  clearPending2faSession(req);
  req.saveSession?.();
  res.json({ success: true });
});

router.get('/api/2fa/status', requireAuth, (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, private');
  const user = res.locals.currentUser;
  if (!user) {
    res.status(401).json({ ok: false, message: 'กรุณาเข้าสู่ระบบ' });
    return;
  }
  const cfg = getTotpSystemConfig();
  res.json({
    ok: true,
    systemEnabled: cfg.enabled,
    enforceMode: cfg.enforceMode,
    allowBackupCodes: cfg.allowBackupCodes,
    issuerName: cfg.issuerName,
    canUse2fa: hasPermission(user.role, 'use_totp_2fa'),
    enforcedForUser: isTotpEnforcedForRole(user.role, cfg),
    enabled: Boolean(user.totp_enabled && user.totp_secret),
    verifiedAt: user.totp_verified_at || null,
    backupCodesRemaining: Array.isArray(user.totp_backup_codes) ? user.totp_backup_codes.length : 0,
  });
});

router.post('/api/2fa/setup/begin', requirePermission('use_totp_2fa'), async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, private');
  const user = res.locals.currentUser;
  if (!user) {
    res.status(401).json({ ok: false, message: 'กรุณาเข้าสู่ระบบ' });
    return;
  }
  const cfg = getTotpSystemConfig();
  if (!cfg.enabled) {
    res.status(403).json({
      ok: false,
      message: 'ระบบ Google Authenticator (2FA) ถูกปิดใช้งานอยู่โดยผู้ดูแลระบบ',
    });
    return;
  }
  const secret = generateTotpSecret();
  req.session.totp_setup_secret = secret;
  req.saveSession?.();
  const otpauthUri = buildOtpAuthUri({
    issuer: cfg.issuerName,
    accountLabel: user.username,
    secret,
  });
  const qrDataUrl = await generateTotpQrDataUrl(otpauthUri);
  res.json({
    ok: true,
    qrDataUrl,
    manualSecret: formatSecretForDisplay(secret),
    issuerName: cfg.issuerName,
    accountLabel: user.username,
  });
});

router.post('/api/2fa/setup/verify', requirePermission('use_totp_2fa'), async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, private');
  const banCheck = checkIpBanned(req);
  if (banCheck.banned) {
    if (banCheck.remainingSeconds) res.setHeader('Retry-After', String(banCheck.remainingSeconds));
    res.status(429).json({ ok: false, banned: true, message: banCheck.message });
    return;
  }
  const sessionUser = res.locals.currentUser;
  const user = sessionUser
    ? store.getData().users.find((u) => Number(u.id) === Number(sessionUser.id))
    : undefined;
  if (!user) {
    res.status(401).json({ ok: false, message: 'ไม่พบบัญชีผู้ใช้งาน' });
    return;
  }
  const cfg = getTotpSystemConfig();
  if (!cfg.enabled) {
    res.status(403).json({
      ok: false,
      message: 'ระบบ Google Authenticator (2FA) ถูกปิดใช้งานอยู่โดยผู้ดูแลระบบ',
    });
    return;
  }
  const pendingSecret = String(req.session.totp_setup_secret || '').trim();
  if (!pendingSecret) {
    res.status(400).json({
      ok: false,
      message: 'กรุณากดเริ่มตั้งค่าเพื่อสร้าง QR Code ก่อนกรอกรหัสยืนยัน',
    });
    return;
  }
  const code = String(req.body?.code || '').trim();
  const check = verifyTotpCode(pendingSecret, code, { windowSteps: cfg.windowSteps });
  if (!check.valid || check.matchedStep === null) {
    const attemptOutcome = recordFailedLoginAttempt(req, user.username, 'เปิดใช้งาน 2FA');
    if (attemptOutcome.bannedNow) {
      if (attemptOutcome.remainingSeconds) res.setHeader('Retry-After', String(attemptOutcome.remainingSeconds));
      res.status(429).json({ ok: false, banned: true, message: attemptOutcome.message || banCheck.message });
      return;
    }
    res.status(400).json({
      ok: false,
      message: 'รหัส 6 หลักไม่ถูกต้อง กรุณาตรวจสอบเวลาบนอุปกรณ์และกรอกรหัสล่าสุดอีกครั้ง',
    });
    return;
  }

  const plainCodes = cfg.allowBackupCodes ? generateBackupCodes(8) : [];
  const hashedCodes = hashBackupCodesList(plainCodes);
  user.totp_enabled = true;
  user.totp_secret = encryptTotpSecret(pendingSecret);
  user.totp_verified_at = formatDateTimeSQL(getBangkokNow());
  user.totp_backup_codes = hashedCodes;
  user.totp_last_used_step = check.matchedStep;
  user.remember_token = null;
  user.remember_token_expires = null;
  delete req.session.totp_setup_secret;
  req.saveSession?.();
  clearIframeCookie(req, res, REMEMBER_COOKIE_TOKEN, true);

  await store.syncUserWrite(user, false);
  await store.flushMysqlAuxWrites();

  const actorName = `${user.first_name} ${user.last_name}`.trim() || user.username;
  store.logAudit(user.username, actorName, 'ENABLE_2FA', 'auth', user.id, 'เปิดใช้งาน Google Authenticator (2FA) สำหรับบัญชีตนเอง');

  res.json({
    ok: true,
    enabled: true,
    verifiedAt: user.totp_verified_at,
    backupCodes: plainCodes,
    backupCodesRemaining: hashedCodes.length,
    message: 'เปิดใช้งาน Google Authenticator (2FA) เรียบร้อยแล้ว',
  });
});

router.post('/api/2fa/disable', requirePermission('use_totp_2fa'), async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, private');
  const banCheck = checkIpBanned(req);
  if (banCheck.banned) {
    if (banCheck.remainingSeconds) res.setHeader('Retry-After', String(banCheck.remainingSeconds));
    res.status(429).json({ ok: false, banned: true, message: banCheck.message });
    return;
  }
  const sessionUser = res.locals.currentUser;
  const user = sessionUser
    ? store.getData().users.find((u) => Number(u.id) === Number(sessionUser.id))
    : undefined;
  if (!user) {
    res.status(401).json({ ok: false, message: 'ไม่พบบัญชีผู้ใช้งาน' });
    return;
  }
  const cfg = getTotpSystemConfig();
  if (isTotpEnforcedForRole(user.role, cfg)) {
    res.status(403).json({
      ok: false,
      message: 'บทบาทของคุณถูกนโยบายระบบบังคับเปิดใช้งาน Google Authenticator (2FA) ไม่สามารถปิดด้วยตนเองได้',
    });
    return;
  }
  const currentPassword = String(req.body?.current_password || '');
  if (!currentPassword) {
    res.status(400).json({ ok: false, message: 'กรุณากรอกรหัสผ่านปัจจุบันเพื่อยืนยันการปิด 2FA' });
    return;
  }
  const pwOk = await verifyPassword(currentPassword, user.password);
  if (!pwOk) {
    const attemptOutcome = recordFailedLoginAttempt(req, user.username, 'ปิด 2FA');
    if (attemptOutcome.bannedNow) {
      if (attemptOutcome.remainingSeconds) res.setHeader('Retry-After', String(attemptOutcome.remainingSeconds));
      res.status(429).json({ ok: false, banned: true, message: attemptOutcome.message || banCheck.message });
      return;
    }
    res.status(401).json({ ok: false, message: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' });
    return;
  }

  user.totp_enabled = false;
  user.totp_secret = null;
  user.totp_verified_at = null;
  user.totp_backup_codes = null;
  user.totp_last_used_step = null;
  user.remember_token = null;
  user.remember_token_expires = null;
  delete req.session.totp_setup_secret;
  req.saveSession?.();
  clearIframeCookie(req, res, REMEMBER_COOKIE_TOKEN, true);

  await store.syncUserWrite(user, false);
  await store.flushMysqlAuxWrites();

  const actorName = `${user.first_name} ${user.last_name}`.trim() || user.username;
  store.logAudit(user.username, actorName, 'DISABLE_2FA', 'auth', user.id, 'ปิดใช้งาน Google Authenticator (2FA) ของบัญชีตนเอง');

  res.json({
    ok: true,
    enabled: false,
    message: 'ปิดใช้งาน Google Authenticator (2FA) เรียบร้อยแล้ว',
  });
});

router.post('/api/2fa/backup-codes/regenerate', requirePermission('use_totp_2fa'), async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, private');
  const banCheck = checkIpBanned(req);
  if (banCheck.banned) {
    if (banCheck.remainingSeconds) res.setHeader('Retry-After', String(banCheck.remainingSeconds));
    res.status(429).json({ ok: false, banned: true, message: banCheck.message });
    return;
  }
  const sessionUser = res.locals.currentUser;
  const user = sessionUser
    ? store.getData().users.find((u) => Number(u.id) === Number(sessionUser.id))
    : undefined;
  if (!user) {
    res.status(401).json({ ok: false, message: 'ไม่พบบัญชีผู้ใช้งาน' });
    return;
  }
  const cfg = getTotpSystemConfig();
  if (!cfg.enabled || !cfg.allowBackupCodes) {
    res.status(403).json({
      ok: false,
      message: 'ระบบรหัสสำรอง (Backup Codes) ถูกปิดใช้งานอยู่',
    });
    return;
  }
  if (!user.totp_enabled || !user.totp_secret) {
    res.status(400).json({ ok: false, message: 'กรุณาเปิดใช้งาน Google Authenticator (2FA) ก่อนสร้างรหัสสำรอง' });
    return;
  }
  const currentPassword = String(req.body?.current_password || '');
  if (!currentPassword) {
    res.status(400).json({ ok: false, message: 'กรุณากรอกรหัสผ่านปัจจุบันเพื่อสร้างชุดรหัสสำรองใหม่' });
    return;
  }
  const pwOk = await verifyPassword(currentPassword, user.password);
  if (!pwOk) {
    const attemptOutcome = recordFailedLoginAttempt(req, user.username, 'สร้างรหัสสำรอง 2FA');
    if (attemptOutcome.bannedNow) {
      if (attemptOutcome.remainingSeconds) res.setHeader('Retry-After', String(attemptOutcome.remainingSeconds));
      res.status(429).json({ ok: false, banned: true, message: attemptOutcome.message || banCheck.message });
      return;
    }
    res.status(401).json({ ok: false, message: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' });
    return;
  }

  const plainCodes = generateBackupCodes(8);
  const hashedCodes = hashBackupCodesList(plainCodes);
  user.totp_backup_codes = hashedCodes;
  await store.syncUserWrite(user, false);
  await store.flushMysqlAuxWrites();

  const actorName = `${user.first_name} ${user.last_name}`.trim() || user.username;
  store.logAudit(user.username, actorName, 'REGENERATE_2FA_BACKUP_CODES', 'auth', user.id, 'สร้างชุดรหัสสำรอง (Backup Codes) Google Authenticator ใหม่ 8 รหัส');

  res.json({
    ok: true,
    backupCodes: plainCodes,
    backupCodesRemaining: hashedCodes.length,
    message: 'สร้างชุดรหัสสำรองใหม่เรียบร้อยแล้ว (รหัสชุดเดิมถูกยกเลิกทั้งหมด)',
  });
});

router.get(['/logout', '/logout.php'], async (req: Request, res: Response) => {
  const username = req.session.username;
  if (username) {
    const user = store.getData().users.find((u) => u.username === username);
    if (user) {
      user.remember_token = null;
      user.remember_token_expires = null;
      await store.syncUserWrite(user, false);
      store.save();
      store.logAudit(
        user.username,
        `${user.first_name} ${user.last_name}`.trim() || user.username,
        'LOGOUT',
        'auth',
        user.id,
        'ออกจากระบบ'
      );
      await store.flushMysqlAuxWrites();
    }
  }
  clearIframeCookie(req, res, REMEMBER_COOKIE_TOKEN, true);
  clearIframeCookie(req, res, 'edms_session', true);
  req.session.destroy?.(() => {
    res.redirect('/login?logged_out=1');
  });
});

router.get(['/forgot_password', '/forgot_password.php'], (_req: Request, res: Response) => {
  const startMs = Date.now();
  res.render('forgot_password', {
    step: 'request',
    email: '',
    maskedEmail: '',
    cooldownSeconds: 0,
    smtpConfigured: isSmtpConfigured(),
    error: null,
    success: null,
    currentYear: new Date().getFullYear(),
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

router.post(['/forgot_password', '/forgot_password.php'], async (req: Request, res: Response) => {
  const startMs = Date.now();
  const action = String(req.body.action || 'request_otp').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const data = store.getData();
  const user = data.users.find((u) => (u.email || '').trim().toLowerCase() === email);
  const smtpConfigured = isSmtpConfigured();
  const clientIp = getClientIp(req);

  const renderPage = (opts: {
    step: 'request' | 'verify' | 'done';
    error?: string | null;
    success?: string | null;
    cooldownSeconds?: number;
  }) => {
    res.render('forgot_password', {
      step: opts.step,
      email,
      maskedEmail: maskEmailAddress(email),
      cooldownSeconds: opts.cooldownSeconds ?? 0,
      smtpConfigured,
      error: opts.error ?? null,
      success: opts.success ?? null,
      currentYear: new Date().getFullYear(),
      generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
    });
  };

  const banCheck = checkIpBanned(req);
  if (banCheck.banned) {
    res.status(429);
    renderPage({
      step: action === 'reset_password' ? 'verify' : 'request',
      error: banCheck.message,
    });
    return;
  }

  if (action === 'reset_password') {
    const rawOtp = String(req.body.otp || '').replace(/\s+/g, '').trim();
    const newPassword = String(req.body.new_password || '');
    const confirmPassword = String(req.body.confirm_password || '');

    if (!user) {
      renderPage({
        step: 'request',
        error: 'ไม่พบข้อมูลบัญชีผู้ใช้งานสำหรับอีเมลนี้ กรุณาลองใหม่อีกครั้ง',
      });
      return;
    }

    const actorName = `${user.first_name} ${user.last_name}`.trim() || user.username;
    const failReset = async (reason: string, nextStep: 'request' | 'verify') => {
      store.logAudit(
        user.username,
        actorName,
        'PASSWORD_RESET_FAILED',
        'auth',
        user.id,
        `เปลี่ยนรหัสผ่านผ่าน OTP ไม่สำเร็จ: ${reason}`
      );
      await sendPasswordChangeStatusEmail({
        user,
        success: false,
        reason,
        channel: 'กู้คืนรหัสผ่านด้วย OTP ทางอีเมล',
        ipAddress: clientIp,
      });
      await store.flushMysqlAuxWrites();
      renderPage({ step: nextStep, error: reason });
    };

    if (!user.reset_token || !user.reset_token_expires) {
      await failReset('ไม่พบรหัส OTP ที่รอการยืนยัน กรุณาขอรับรหัส OTP ใหม่', 'request');
      return;
    }

    const expiresAtMs = parseTimestampMs(user.reset_token_expires, 'bangkok');
    if (!Number.isFinite(expiresAtMs) || Date.now() > expiresAtMs) {
      user.reset_token = null;
      user.reset_token_expires = null;
      user.reset_otp_attempts = 0;
      await store.syncUserWrite(user, false);
      store.save();
      await failReset('รหัส OTP หมดอายุแล้ว กรุณาขอรับรหัส OTP ใหม่', 'request');
      return;
    }

    const currentAttempts = Number(user.reset_otp_attempts || 0);
    if (currentAttempts >= OTP_MAX_ATTEMPTS) {
      user.reset_token = null;
      user.reset_token_expires = null;
      user.reset_otp_attempts = 0;
      await store.syncUserWrite(user, false);
      store.save();
      await failReset('กรอกรหัส OTP ผิดเกินจำนวนครั้งที่กำหนด กรุณาขอรับรหัส OTP ใหม่', 'request');
      return;
    }

    if (!/^\d{6}$/.test(rawOtp) || !verifyResetOtp(rawOtp, user.reset_token)) {
      const attemptOutcome = recordFailedLoginAttempt(req, user.username || email, 'ยืนยัน OTP');
      const nextAttempts = currentAttempts + 1;
      user.reset_otp_attempts = nextAttempts;
      if (nextAttempts >= OTP_MAX_ATTEMPTS) {
        user.reset_token = null;
        user.reset_token_expires = null;
        user.reset_otp_attempts = 0;
        await store.syncUserWrite(user, false);
        store.save();
        await failReset(
          attemptOutcome.bannedNow && attemptOutcome.message
            ? attemptOutcome.message
            : 'รหัส OTP ไม่ถูกต้องครบ 5 ครั้ง ระบบได้ยกเลิก OTP นี้แล้ว กรุณาขอรหัสใหม่',
          'request'
        );
        return;
      }
      await store.syncUserWrite(user, false);
      store.save();
      await failReset(
        attemptOutcome.bannedNow && attemptOutcome.message
          ? attemptOutcome.message
          : `รหัส OTP ไม่ถูกต้อง (เหลือโอกาสอีก ${OTP_MAX_ATTEMPTS - nextAttempts} ครั้ง)`,
        'verify'
      );
      return;
    }

    if (newPassword.length < 6) {
      await failReset('รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร', 'verify');
      return;
    }

    if (newPassword !== confirmPassword) {
      await failReset('รหัสผ่านใหม่และยืนยันรหัสผ่านไม่ตรงกัน', 'verify');
      return;
    }

    user.password = await hashPassword(newPassword);
    user.reset_token = null;
    user.reset_token_expires = null;
    user.reset_otp_attempts = 0;
    user.reset_otp_last_sent_at = null;
    user.remember_token = null;
    user.remember_token_expires = null;
    await store.syncUserWrite(user, false);
    store.save();
    clearFailedLoginAttempts(req);

    store.logAudit(
      user.username,
      actorName,
      'PASSWORD_RESET_SUCCESS',
      'auth',
      user.id,
      'ยืนยัน OTP และเปลี่ยนรหัสผ่านสำเร็จผ่านหน้าลืมรหัสผ่าน'
    );

    const notifyRes = await sendPasswordChangeStatusEmail({
      user,
      success: true,
      channel: 'กู้คืนรหัสผ่านด้วย OTP ทางอีเมล',
      ipAddress: clientIp,
    });
    await store.flushMysqlAuxWrites();

    renderPage({
      step: 'done',
      success: notifyRes.ok
        ? 'เปลี่ยนรหัสผ่านสำเร็จเรียบร้อยแล้ว และระบบได้ส่งอีเมลยืนยันไปยังอีเมลของคุณแล้ว'
        : 'เปลี่ยนรหัสผ่านสำเร็จเรียบร้อยแล้ว สามารถเข้าสู่ระบบด้วยรหัสผ่านใหม่ได้ทันที',
    });
    return;
  }

  // action === 'request_otp' or 'resend_otp'
  const otpIpLimit = checkOtpIpRateLimit(clientIp);
  if (!otpIpLimit.allowed) {
    res.setHeader('Retry-After', String(otpIpLimit.retryAfterSeconds));
    res.status(429);
    renderPage({
      step: 'request',
      cooldownSeconds: otpIpLimit.retryAfterSeconds,
      error: `มีคำขอรหัส OTP จาก IP ของคุณถี่เกินกำหนด กรุณารออีก ${otpIpLimit.retryAfterSeconds} วินาที แล้วลองใหม่อีกครั้ง`,
    });
    return;
  }

  if (!user) {
    renderPage({
      step: 'request',
      error: 'ไม่พบอีเมลนี้ในระบบ กรุณาตรวจสอบอีกครั้ง',
    });
    return;
  }

  if (!smtpConfigured) {
    renderPage({
      step: 'request',
      error: 'ระบบยังไม่ได้ตั้งค่า SMTP Email สำหรับส่งรหัส OTP กรุณาแจ้งผู้ดูแลระบบตั้งค่า SMTP ในหน้าตั้งค่าระบบ',
    });
    return;
  }

  const lastSentMs = user.reset_otp_last_sent_at ? parseTimestampMs(user.reset_otp_last_sent_at, 'bangkok') : 0;
  const elapsedMs = Number.isFinite(lastSentMs) && lastSentMs > 0 ? Date.now() - lastSentMs : OTP_RESEND_COOLDOWN_MS + 1;
  const existingExpMs = parseTimestampMs(user.reset_token_expires, 'bangkok');
  if (user.reset_token && Number.isFinite(existingExpMs) && existingExpMs > Date.now() && elapsedMs < OTP_RESEND_COOLDOWN_MS) {
    const remainSec = Math.max(1, Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsedMs) / 1000));
    renderPage({
      step: 'verify',
      cooldownSeconds: remainSec,
      success: `รหัส OTP ถูกส่งไปยัง ${maskEmailAddress(email)} แล้ว (ขอรหัสใหม่ได้ในอีก ${remainSec} วินาที)`,
    });
    return;
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const salt = crypto.randomBytes(16).toString('hex');
  user.reset_token = `${salt}:${hashResetOtp(otp, salt)}`;
  user.reset_token_expires = new Date(Date.now() + OTP_TTL_MS).toISOString();
  user.reset_otp_attempts = 0;
  user.reset_otp_last_sent_at = new Date().toISOString();
  await store.syncUserWrite(user, false);
  store.save();

  const mailRes = await sendForgotPasswordOtpEmail({
    user,
    otp,
    ttlMinutes: 10,
  });

  const actorName = `${user.first_name} ${user.last_name}`.trim() || user.username;
  if (!mailRes.ok) {
    user.reset_token = null;
    user.reset_token_expires = null;
    user.reset_otp_attempts = 0;
    user.reset_otp_last_sent_at = null;
    await store.syncUserWrite(user, false);
    store.save();
    store.logAudit(
      user.username,
      actorName,
      'PASSWORD_RESET_OTP_FAILED',
      'auth',
      user.id,
      `ส่งอีเมล OTP ไม่สำเร็จ: ${mailRes.message}`
    );
    await store.flushMysqlAuxWrites();
    renderPage({
      step: 'request',
      error: mailRes.message,
    });
    return;
  }

  store.logAudit(
    user.username,
    actorName,
    'PASSWORD_RESET_OTP_SENT',
    'auth',
    user.id,
    `ส่งรหัส OTP สำหรับเปลี่ยนรหัสผ่านไปยัง ${user.email}`
  );
  await store.flushMysqlAuxWrites();

  renderPage({
    step: 'verify',
    cooldownSeconds: 60,
    success: `ส่งรหัส OTP 6 หลักไปยังอีเมล ${maskEmailAddress(email)} เรียบร้อยแล้ว กรุณาตรวจสอบกล่องจดหมาย (รวมถึงโฟลเดอร์ Spam/Junk)`,
  });
});

// ==================== Social OAuth 2.0 Login & Linking (LINE / Facebook / GitHub / Google) ====================

async function maybeStart2faChallengeForSocial(
  req: Request,
  user: User,
  rememberMe: boolean
): Promise<{
  required: false;
} | {
  required: true;
  sessionId: string | undefined;
  payload: Record<string, unknown>;
}> {
  const totpCfg = getTotpSystemConfig();
  const userHasTotp = Boolean(user.totp_enabled && user.totp_secret);
  const roleEnforced = isTotpEnforcedForRole(user.role, totpCfg);
  if (!totpCfg.enabled || (!userHasTotp && !roleEnforced)) {
    return { required: false };
  }

  const displayName = `${user.first_name} ${user.last_name}`.trim() || user.username;
  req.session.pending_2fa_user_id = user.id;
  req.session.pending_2fa_username = user.username;
  req.session.pending_2fa_remember_me = rememberMe;
  req.session.pending_2fa_created_at = Date.now();
  req.session.pending_2fa_attempts = 0;

  if (userHasTotp) {
    req.session.pending_2fa_mode = 'verify';
    delete req.session.pending_2fa_enroll_secret;
    const pendingSid = req.saveSession?.() || req.sessionId;
    return {
      required: true,
      sessionId: pendingSid,
      payload: {
        mode: 'verify' as const,
        username: user.username,
        displayName,
        issuerName: totpCfg.issuerName,
        allowBackupCodes: totpCfg.allowBackupCodes,
        backupCodesRemaining: Array.isArray(user.totp_backup_codes) ? user.totp_backup_codes.length : 0,
      },
    };
  }

  const enrollSecret = generateTotpSecret();
  const otpauthUri = buildOtpAuthUri({
    issuer: totpCfg.issuerName,
    accountLabel: user.username,
    secret: enrollSecret,
  });
  const qrDataUrl = await generateTotpQrDataUrl(otpauthUri);
  req.session.pending_2fa_mode = 'enroll';
  req.session.pending_2fa_enroll_secret = enrollSecret;
  const pendingSid = req.saveSession?.() || req.sessionId;
  return {
    required: true,
    sessionId: pendingSid,
    payload: {
      mode: 'enroll' as const,
      username: user.username,
      displayName,
      issuerName: totpCfg.issuerName,
      qrDataUrl,
      manualSecret: formatSecretForDisplay(enrollSecret),
      allowBackupCodes: totpCfg.allowBackupCodes,
    },
  };
}

router.get('/api/auth/social/providers', async (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  await store.refreshSystemSettingsFromMysql(10_000);
  res.json({
    ok: true,
    providers: getEnabledSocialProviders(),
  });
});

router.get('/api/auth/social/my-accounts', requireAuth, async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = res.locals.currentUser as User | undefined;
  if (!user) {
    res.status(401).json({ ok: false, message: 'กรุณาเข้าสู่ระบบ' });
    return;
  }
  await store.refreshSystemSettingsFromMysql(10_000);
  const status = getSocialOAuthAdminStatus(req);
  res.json({
    ok: true,
    linked: getUserLinkedSocialProviders(user),
    available: SOCIAL_OAUTH_PROVIDERS.reduce((acc, p) => {
      acc[p] = Boolean(status.providers[p].configured);
      return acc;
    }, {} as Record<SocialOAuthProvider, boolean>),
    enabledOnLogin: getEnabledSocialProviders(),
  });
});

router.get('/api/auth/social/:provider/link-url', requireAuth, (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = res.locals.currentUser as User | undefined;
  if (!user) {
    res.status(401).json({ ok: false, message: 'กรุณาเข้าสู่ระบบ' });
    return;
  }
  const provider = String(req.params.provider || '').toLowerCase();
  if (!isSocialOAuthProvider(provider)) {
    res.status(400).json({ ok: false, message: 'ไม่รองรับผู้ให้บริการนี้' });
    return;
  }
  const returnPath = typeof req.query.return === 'string' ? req.query.return : (isEffectiveMobile(req) ? '/m_setting' : '/setting');
  try {
    const { nonce, authorizeUrl, redirectUri } = createOAuthState(provider, false, req, {
      mode: 'link',
      linkUserId: user.id,
      returnPath,
    });
    setOAuthNonceCookie(res, nonce, isHttpsRequest(req));
    res.json({ ok: true, provider, url: authorizeUrl, redirectUri });
  } catch (err) {
    res.status(400).json({
      ok: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถเริ่มการเชื่อมโยงบัญชีได้',
    });
  }
});

router.post('/api/auth/social/:provider/unlink', requireAuth, async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isAllowedSameOriginMutation(req)) {
    res.status(403).json({ ok: false, message: 'Forbidden origin' });
    return;
  }
  const user = res.locals.currentUser as User | undefined;
  if (!user) {
    res.status(401).json({ ok: false, message: 'กรุณาเข้าสู่ระบบ' });
    return;
  }
  const provider = String(req.params.provider || '').toLowerCase();
  if (!isSocialOAuthProvider(provider)) {
    res.status(400).json({ ok: false, message: 'ไม่รองรับผู้ให้บริการนี้' });
    return;
  }
  const field = getUserProviderIdField(provider);
  const storeUser = store.getData().users.find((u) => Number(u.id) === Number(user.id));
  if (!storeUser) {
    res.status(404).json({ ok: false, message: 'ไม่พบบัญชีผู้ใช้งาน' });
    return;
  }
  storeUser[field] = null;
  await store.syncUserWrite(storeUser, false);
  store.save();

  const actorName = `${storeUser.first_name} ${storeUser.last_name}`.trim() || storeUser.username;
  store.logAudit(
    storeUser.username,
    actorName,
    'UNLINK_SOCIAL_ACCOUNT',
    'auth',
    storeUser.id,
    `ยกเลิกการเชื่อมโยงบัญชี ${getProviderLabel(provider)} ด้วยตนเอง`
  );

  res.json({
    ok: true,
    linked: getUserLinkedSocialProviders(storeUser),
    message: `ยกเลิกการเชื่อมโยงบัญชี ${getProviderLabel(provider)} เรียบร้อยแล้ว`,
  });
});

router.get('/api/auth/social/:provider/url', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const provider = String(req.params.provider || '').toLowerCase();
  if (!isSocialOAuthProvider(provider)) {
    res.status(400).json({ ok: false, message: 'ไม่รองรับผู้ให้บริการเข้าสู่ระบบนี้' });
    return;
  }

  const banCheck = checkIpBanned(req);
  if (banCheck.banned) {
    res.status(429).json({ ok: false, message: banCheck.message });
    return;
  }

  const rememberMe = req.query.remember === '1' || req.query.remember === 'true';
  try {
    const { nonce, authorizeUrl, redirectUri } = createOAuthState(provider, rememberMe, req, { mode: 'login' });
    setOAuthNonceCookie(res, nonce, isHttpsRequest(req));
    res.json({ ok: true, provider, url: authorizeUrl, redirectUri });
  } catch (err) {
    res.status(400).json({
      ok: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถเริ่มการเข้าสู่ระบบได้',
    });
  }
});

router.get(['/auth/callback', '/auth/callback/'], async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  const https = isHttpsRequest(req);
  clearOAuthNonceCookie(res, https);

  const providerErr = String(req.query.error || '').trim();
  if (providerErr) {
    const desc = String(req.query.error_description || '').trim();
    const message =
      providerErr === 'access_denied'
        ? 'คุณได้ยกเลิกการอนุญาตจากผู้ให้บริการ'
        : desc || 'การยืนยันตัวตนถูกปฏิเสธจากผู้ให้บริการ';
    res.status(400).send(renderOAuthCallbackHtml({ type: 'OAUTH_AUTH_ERROR', error: message }, req));
    return;
  }

  const stateParam = String(req.query.state || '').trim();
  const codeParam = String(req.query.code || '').trim();
  if (!stateParam || !codeParam) {
    res
      .status(400)
      .send(
        renderOAuthCallbackHtml(
          { type: 'OAUTH_AUTH_ERROR', error: 'ข้อมูลยืนยันตัวตนไม่ครบถ้วน (missing code/state)' },
          req
        )
      );
    return;
  }

  const pending = consumeOAuthState(req, stateParam);
  if (!pending) {
    res
      .status(400)
      .send(
        renderOAuthCallbackHtml(
          {
            type: 'OAUTH_AUTH_ERROR',
            error: 'ลิงก์ยืนยันตัวตนหมดอายุหรือไม่ถูกต้อง กรุณาเปิดหน้าต่างเข้าสู่ระบบใหม่อีกครั้ง (หากใช้โหมดไม่ระบุตัวตน กรุณาอนุญาตคุกกี้จากเว็บไซต์)',
          },
          req
        )
      );
    return;
  }

  try {
    const profile = await exchangeCodeForProfile(
      pending.provider,
      codeParam,
      pending.redirectUri,
      pending.idTokenNonce,
      pending.codeVerifier
    );

    if (pending.mode === 'link' && pending.linkUserId) {
      const linked = await linkOAuthProfileToUser(pending.linkUserId, profile);
      const returnPath = pending.returnPath || '/setting';
      if (!linked.ok) {
        res.status(400).send(
          renderOAuthCallbackHtml(
            {
              type: 'OAUTH_LINK_ERROR',
              provider: pending.provider,
              error: 'message' in linked ? linked.message : 'ไม่สามารถเชื่อมต่อบัญชีได้',
              returnPath,
            },
            req
          )
        );
        return;
      }
      res.status(200).send(
        renderOAuthCallbackHtml(
          {
            type: 'OAUTH_LINK_SUCCESS',
            provider: pending.provider,
            returnPath,
          },
          req
        )
      );
      return;
    }

    const matched = await findOrLinkOAuthUser(profile);
    if (!matched.ok) {
      const errorMsg = 'message' in matched ? matched.message : 'ไม่สามารถเข้าสู่ระบบได้';
      store.logAudit(
        profile.email || `${pending.provider}:${profile.providerUserId}`,
        profile.displayName || getProviderLabel(pending.provider),
        'LOGIN_FAILED',
        'auth',
        null,
        `เข้าสู่ระบบผ่าน ${getProviderLabel(pending.provider)} ไม่สำเร็จ: ${errorMsg}`
      );
      res.status(400).send(
        renderOAuthCallbackHtml(
          {
            type: 'OAUTH_AUTH_ERROR',
            provider: pending.provider,
            error: errorMsg,
          },
          req
        )
      );
      return;
    }

    const handoff = createOAuthHandoff(matched.user, pending.provider, pending.rememberMe);
    res.status(200).send(
      renderOAuthCallbackHtml(
        {
          type: 'OAUTH_AUTH_HANDOFF',
          provider: pending.provider,
          handoff,
        },
        req
      )
    );
  } catch (err) {
    console.error('[Social OAuth Callback Error]', pending.provider, err);
    const errMsg = err instanceof Error ? err.message : 'ไม่สามารถยืนยันตัวตนกับผู้ให้บริการได้ กรุณาลองใหม่';
    if (pending.mode === 'link') {
      res.status(500).send(
        renderOAuthCallbackHtml(
          {
            type: 'OAUTH_LINK_ERROR',
            provider: pending.provider,
            error: errMsg,
            returnPath: pending.returnPath || '/setting',
          },
          req
        )
      );
      return;
    }
    res.status(500).send(
      renderOAuthCallbackHtml(
        {
          type: 'OAUTH_AUTH_ERROR',
          provider: pending.provider,
          error: errMsg,
        },
        req
      )
    );
  }
});

router.post('/api/auth/social/complete', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, private');
  if (!isAllowedSameOriginMutation(req)) {
    res.status(403).json({ success: false, message: 'Forbidden origin' });
    return;
  }
  const banCheck = checkIpBanned(req);
  if (banCheck.banned) {
    res.status(429).json({ success: false, message: banCheck.message });
    return;
  }

  const handoffCode = String(req.body?.handoff || '').trim();
  const entry = consumeOAuthHandoff(handoffCode);
  if (!entry) {
    res.status(401).json({
      success: false,
      message: 'รหัสยืนยันการเข้าสู่ระบบหมดอายุหรือถูกใช้งานไปแล้ว กรุณาลองใหม่อีกครั้ง',
    });
    return;
  }

  const user = store.getData().users.find((u) => Number(u.id) === Number(entry.userId));
  if (!user) {
    res.status(401).json({
      success: false,
      message: 'ไม่พบบัญชีผู้ใช้งานในระบบ',
    });
    return;
  }

  const role: UserRole =
    user.role || (['sriwanich', 'admin', 'sandy'].includes(user.username.toLowerCase()) ? 'admin' : 'user');
  user.role = role;

  const twoFa = await maybeStart2faChallengeForSocial(req, user, entry.rememberMe);
  if (twoFa.required) {
    clearFailedLoginAttempts(req);
    res.json({
      success: true,
      requires2fa: true,
      sessionId: twoFa.sessionId,
      provider: entry.provider,
      ...twoFa.payload,
    });
    return;
  }

  const { redirect, sessionId } = await completeUserLogin(req, res, user, {
    rememberMe: entry.rememberMe,
    via2fa: false,
    socialProvider: entry.provider,
  });

  res.json({ success: true, redirect, sessionId, provider: entry.provider });
});

router.post('/auth/social/complete-form', async (req: Request, res: Response) => {
  const handoffCode = String(req.body?.handoff || '').trim();
  const entry = consumeOAuthHandoff(handoffCode);
  if (!entry) {
    res.redirect('/login?error=' + encodeURIComponent('รหัสยืนยันการเข้าสู่ระบบหมดอายุ กรุณาลองใหม่อีกครั้ง'));
    return;
  }
  const user = store.getData().users.find((u) => Number(u.id) === Number(entry.userId));
  if (!user) {
    res.redirect('/login?error=' + encodeURIComponent('ไม่พบบัญชีผู้ใช้งานในระบบ'));
    return;
  }
  const role: UserRole =
    user.role || (['sriwanich', 'admin', 'sandy'].includes(user.username.toLowerCase()) ? 'admin' : 'user');
  user.role = role;

  const twoFa = await maybeStart2faChallengeForSocial(req, user, entry.rememberMe);
  if (twoFa.required) {
    clearFailedLoginAttempts(req);
    const now = getBangkokNow();
    const latestVersion = store.getLatestVersion();
    res.render('login', {
      error: null,
      usernameValue: user.username,
      rememberedUser: entry.rememberMe,
      versionText: 'v' + latestVersion,
      currentVersion: latestVersion,
      currentYear: now.getFullYear(),
      currentYearBE: now.getFullYear() + 543,
      generationTime: '0.001',
      cookieBlockedHint: false,
      loginStatus: buildLoginStatusPayload(req),
      pending2fa: twoFa.payload,
      socialProviders: getEnabledSocialProviders(),
    });
    return;
  }

  const { redirect } = await completeUserLogin(req, res, user, {
    rememberMe: entry.rememberMe,
    via2fa: false,
    socialProvider: entry.provider,
  });
  res.redirect(redirect);
});

router.get(
  '/api/settings/social-login',
  requireAnyPermission('manage_users_permissions', 'manage_system_settings'),
  async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    await store.refreshSystemSettingsFromMysql();
    res.json({ ok: true, status: getSocialOAuthAdminStatus(req) });
  }
);

router.post(
  '/api/settings/social-login',
  requireAnyPermission('manage_users_permissions', 'manage_system_settings'),
  async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedSameOriginMutation(req)) {
      res.status(403).json({ ok: false, message: 'Forbidden origin' });
      return;
    }
    const body = (req.body && typeof req.body === 'object') ? req.body as Record<string, unknown> : {};
    const providersInput = (body.providers && typeof body.providers === 'object')
      ? body.providers as Record<string, Record<string, unknown>>
      : {};

    const patch: {
      autoRegister?: boolean;
      callbackUrl?: string;
      providers: Partial<Record<SocialOAuthProvider, {
        enabled?: boolean;
        clientId?: string;
        clientSecret?: string;
        clearSecret?: boolean;
      }>>;
    } = {
      providers: {},
    };

    if (typeof body.autoRegister === 'boolean') {
      patch.autoRegister = body.autoRegister;
    }
    if (typeof body.callbackUrl === 'string') {
      patch.callbackUrl = body.callbackUrl;
    }

    for (const p of SOCIAL_OAUTH_PROVIDERS) {
      const inp = providersInput[p];
      if (!inp || typeof inp !== 'object') continue;
      patch.providers[p] = {
        ...(typeof inp.enabled === 'boolean' ? { enabled: inp.enabled } : {}),
        ...(typeof inp.clientId === 'string' ? { clientId: inp.clientId } : {}),
        ...(typeof inp.clientSecret === 'string' ? { clientSecret: inp.clientSecret } : {}),
        ...(inp.clearSecret === true ? { clearSecret: true } : {}),
      };
    }

    try {
      const { status, mysqlSaved, mysqlError } = await saveSocialOAuthSettings(patch, req);
      const actor = res.locals.currentUser;
      const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() || actor.username : 'admin';
      const enabledNames = SOCIAL_OAUTH_PROVIDERS
        .filter((p) => status.providers[p].enabled)
        .map((p) => getProviderLabel(p))
        .join(', ') || 'ปิดทั้งหมด';
      store.logAudit(
        actor?.username || 'admin',
        actorName,
        'UPDATE_SOCIAL_LOGIN_SETTINGS',
        'settings',
        'social_login',
        `บันทึกการตั้งค่า Social Login (เปิดใช้: ${enabledNames} · สร้างบัญชีอัตโนมัติ: ${status.autoRegister ? 'เปิด' : 'ปิด'} · MySQL: ${mysqlSaved ? 'สำเร็จ' : (mysqlError ? 'ล้มเหลว: ' + mysqlError : 'ไม่ได้ตั้งค่า')})`
      );
      if (mysqlError) {
        res.status(500).json({
          ok: false,
          mysqlSaved: false,
          mysqlError,
          status,
          message: `บันทึกชั่วคราวแล้ว แต่บันทึกลง MySQL ไม่สำเร็จ: ${mysqlError}`,
        });
        return;
      }
      res.json({
        ok: true,
        mysqlSaved,
        message: mysqlSaved
          ? 'บันทึกการตั้งค่า LINE / Facebook / GitHub / Google ลงฐานข้อมูล MySQL เรียบร้อยแล้ว'
          : 'บันทึกการตั้งค่าการเข้าสู่ระบบด้วย LINE / Facebook / GitHub / Google เรียบร้อยแล้ว',
        status,
      });
    } catch (err) {
      console.error('[Social Login Settings Save Error]', err);
      res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'บันทึกการตั้งค่าไม่สำเร็จ',
      });
    }
  }
);

router.post(
  '/api/settings/social-login/unlink-user',
  requirePermission('manage_users_permissions'),
  async (req: Request, res: Response) => {
    if (!isAllowedSameOriginMutation(req)) {
      res.status(403).json({ ok: false, message: 'Forbidden origin' });
      return;
    }
    const userId = Number(req.body?.user_id);
    const provider = String(req.body?.provider || '').toLowerCase();
    if (!userId || !isSocialOAuthProvider(provider)) {
      res.status(400).json({ ok: false, message: 'ข้อมูลคำขอไม่ถูกต้อง' });
      return;
    }
    const user = store.getData().users.find((u) => Number(u.id) === userId);
    if (!user) {
      res.status(404).json({ ok: false, message: 'ไม่พบบัญชีผู้ใช้งาน' });
      return;
    }
    const field = getUserProviderIdField(provider);
    user[field] = null;
    await store.syncUserWrite(user, false);
    store.save();

    const actor = res.locals.currentUser;
    const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() || actor.username : 'admin';
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'UNLINK_SOCIAL_ACCOUNT',
      'user',
      user.id,
      `ยกเลิกการเชื่อมโยงบัญชี ${getProviderLabel(provider)} ของผู้ใช้ @${user.username}`
    );

    res.json({
      ok: true,
      message: `ยกเลิกการเชื่อมโยง ${getProviderLabel(provider)} ของ @${user.username} แล้ว`,
    });
  }
);

// ===== WebAuthn / FIDO2 Passkey Routes =====

router.post('/api/auth/passkey/login/options', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isAllowedSameOriginMutation(req)) {
    res.status(403).json({ ok: false, message: 'Forbidden origin' });
    return;
  }
  const banCheck = checkIpBanned(req);
  if (banCheck.banned) {
    res.status(429).json({ ok: false, message: banCheck.message });
    return;
  }
  try {
    const rememberMe = Boolean(req.body?.remember_me);
    const result = await createAuthenticationChallengeOptions(req, { rememberMe });
    res.json({
      ok: true,
      challengeId: result.challengeId,
      rpID: result.rpID,
      options: result.options,
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถเริ่มการยืนยันตัวตนด้วย Passkey ได้',
    });
  }
});

router.post('/api/auth/passkey/login/verify', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isAllowedSameOriginMutation(req)) {
    res.status(403).json({ ok: false, message: 'Forbidden origin' });
    return;
  }
  const banCheck = checkIpBanned(req);
  if (banCheck.banned) {
    res.status(429).json({ ok: false, message: banCheck.message });
    return;
  }

  const challengeId = String(req.body?.challengeId || '').trim();
  const credential = req.body?.credential;
  if (!challengeId || !credential || typeof credential !== 'object') {
    res.status(400).json({ ok: false, message: 'ข้อมูล Passkey ไม่ครบถ้วน' });
    return;
  }

  try {
    const verified = await verifyAuthenticationChallenge(challengeId, credential);
    const user = verified.user;
    user.role =
      user.role || (['sriwanich', 'admin', 'sandy'].includes(user.username.toLowerCase()) ? 'admin' : 'user');

    const rememberMe =
      typeof req.body?.remember_me === 'boolean' ? req.body.remember_me : verified.rememberMe;

    const { redirect, sessionId } = await completeUserLogin(req, res, user, {
      rememberMe,
      via2fa: false,
      viaPasskey: true,
      passkeyName: verified.passkey.name,
    });

    res.json({
      ok: true,
      success: true,
      redirect,
      sessionId,
      passkeyName: verified.passkey.name,
    });
  } catch (err) {
    const rec = recordFailedLoginAttempt(req, 'passkey');
    const msg = rec.bannedNow
      ? `ยืนยัน Passkey ไม่สำเร็จหลายครั้ง — ${rec.message}`
      : err instanceof Error
        ? err.message
        : 'การเข้าสู่ระบบด้วย Passkey ไม่สำเร็จ';
    res.status(rec.bannedNow ? 429 : 401).json({
      ok: false,
      success: false,
      message: msg,
    });
  }
});

router.get('/api/auth/passkey/list', requireAuth, (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const currentUser = res.locals.currentUser as User | undefined;
  const storeUser = currentUser
    ? store.getData().users.find((u) => Number(u.id) === Number(currentUser.id))
    : undefined;
  if (!storeUser) {
    res.status(401).json({ ok: false, message: 'กรุณาเข้าสู่ระบบ' });
    return;
  }
  const ctx = resolveWebAuthnContext(req);
  res.json({
    ok: true,
    rpID: ctx.rpID,
    passkeys: getSanitizedUserPasskeys(storeUser, ctx.rpID),
  });
});

router.post('/api/auth/passkey/register/options', requireAuth, async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isAllowedSameOriginMutation(req)) {
    res.status(403).json({ ok: false, message: 'Forbidden origin' });
    return;
  }
  const currentUser = res.locals.currentUser as User | undefined;
  const storeUser = currentUser
    ? store.getData().users.find((u) => Number(u.id) === Number(currentUser.id))
    : undefined;
  if (!storeUser) {
    res.status(401).json({ ok: false, message: 'กรุณาเข้าสู่ระบบ' });
    return;
  }
  try {
    const result = await createRegistrationChallengeOptions(req, storeUser, req.body?.name);
    res.json({
      ok: true,
      challengeId: result.challengeId,
      rpID: result.rpID,
      options: result.options,
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถสร้างคำขอลงทะเบียน Passkey ได้',
    });
  }
});

router.post('/api/auth/passkey/register/verify', requireAuth, async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isAllowedSameOriginMutation(req)) {
    res.status(403).json({ ok: false, message: 'Forbidden origin' });
    return;
  }
  const currentUser = res.locals.currentUser as User | undefined;
  const storeUser = currentUser
    ? store.getData().users.find((u) => Number(u.id) === Number(currentUser.id))
    : undefined;
  if (!storeUser) {
    res.status(401).json({ ok: false, message: 'กรุณาเข้าสู่ระบบ' });
    return;
  }
  const challengeId = String(req.body?.challengeId || '').trim();
  const credential = req.body?.credential;
  if (!challengeId || !credential || typeof credential !== 'object') {
    res.status(400).json({ ok: false, message: 'ข้อมูลลงทะเบียน Passkey ไม่ครบถ้วน' });
    return;
  }
  try {
    const result = await verifyAndSaveRegistration(
      req,
      storeUser,
      challengeId,
      credential,
      req.body?.name
    );
    const actorName = `${storeUser.first_name} ${storeUser.last_name}`.trim() || storeUser.username;
    store.logAudit(
      storeUser.username,
      actorName,
      'PASSKEY_REGISTER',
      'auth',
      storeUser.id,
      `เพิ่ม Passkey "${result.credential.name}" (โดเมน: ${result.rpID})`
    );
    const list = getSanitizedUserPasskeys(storeUser, result.rpID);
    res.json({
      ok: true,
      mysqlSaved: result.mysqlSaved,
      passkeys: list,
      message: `ลงทะเบียน Passkey "${result.credential.name}" เรียบร้อยแล้ว`,
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถบันทึก Passkey ได้',
    });
  }
});

router.post('/api/auth/passkey/rename', requireAuth, async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isAllowedSameOriginMutation(req)) {
    res.status(403).json({ ok: false, message: 'Forbidden origin' });
    return;
  }
  const currentUser = res.locals.currentUser as User | undefined;
  const storeUser = currentUser
    ? store.getData().users.find((u) => Number(u.id) === Number(currentUser.id))
    : undefined;
  if (!storeUser) {
    res.status(401).json({ ok: false, message: 'กรุณาเข้าสู่ระบบ' });
    return;
  }
  const credId = String(req.body?.id || '').trim();
  const nextName = sanitizePasskeyName(req.body?.name);
  if (!credId || !nextName) {
    res.status(400).json({ ok: false, message: 'กรุณาระบุชื่อ Passkey ที่ต้องการ' });
    return;
  }
  const list = Array.isArray(storeUser.passkeys) ? storeUser.passkeys : [];
  const target = list.find((p) => p.id === credId);
  if (!target) {
    res.status(404).json({ ok: false, message: 'ไม่พบ Passkey ในบัญชีของคุณ' });
    return;
  }
  const prevName = target.name;
  target.name = nextName;
  const persistRes = await store.saveUserImmediate(storeUser);
  const actorName = `${storeUser.first_name} ${storeUser.last_name}`.trim() || storeUser.username;
  store.logAudit(
    storeUser.username,
    actorName,
    'PASSKEY_RENAME',
    'auth',
    storeUser.id,
    `เปลี่ยนชื่อ Passkey จาก "${prevName}" เป็น "${nextName}"`
  );
  const ctx = resolveWebAuthnContext(req);
  res.json({
    ok: true,
    mysqlSaved: persistRes.mysqlSaved,
    passkeys: getSanitizedUserPasskeys(storeUser, ctx.rpID),
    message: `เปลี่ยนชื่อ Passkey เป็น "${nextName}" แล้ว`,
  });
});

router.post('/api/auth/passkey/delete', requireAuth, async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isAllowedSameOriginMutation(req)) {
    res.status(403).json({ ok: false, message: 'Forbidden origin' });
    return;
  }
  const currentUser = res.locals.currentUser as User | undefined;
  const storeUser = currentUser
    ? store.getData().users.find((u) => Number(u.id) === Number(currentUser.id))
    : undefined;
  if (!storeUser) {
    res.status(401).json({ ok: false, message: 'กรุณาเข้าสู่ระบบ' });
    return;
  }
  const credId = String(req.body?.id || '').trim();
  if (!credId) {
    res.status(400).json({ ok: false, message: 'ไม่พบรหัส Passkey' });
    return;
  }
  const list = Array.isArray(storeUser.passkeys) ? storeUser.passkeys : [];
  const target = list.find((p) => p.id === credId);
  if (!target) {
    res.status(404).json({ ok: false, message: 'ไม่พบ Passkey นี้ในบัญชีของคุณ' });
    return;
  }
  storeUser.passkeys = list.filter((p) => p.id !== credId);
  const persistRes = await store.saveUserImmediate(storeUser);
  const actorName = `${storeUser.first_name} ${storeUser.last_name}`.trim() || storeUser.username;
  store.logAudit(
    storeUser.username,
    actorName,
    'PASSKEY_DELETE',
    'auth',
    storeUser.id,
    `ลบ Passkey "${target.name}" ออกจากบัญชี`
  );
  const ctx = resolveWebAuthnContext(req);
  res.json({
    ok: true,
    mysqlSaved: persistRes.mysqlSaved,
    passkeys: getSanitizedUserPasskeys(storeUser, ctx.rpID),
    message: `ลบ Passkey "${target.name}" แล้ว`,
  });
});

router.post(
  '/api/settings/passkey/clear-user',
  requirePermission('manage_users_permissions'),
  async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isAllowedSameOriginMutation(req)) {
      res.status(403).json({ ok: false, message: 'Forbidden origin' });
      return;
    }
    const userId = Number(req.body?.user_id);
    if (!userId) {
      res.status(400).json({ ok: false, message: 'ข้อมูลคำขอไม่ถูกต้อง' });
      return;
    }
    const targetUser = store.getData().users.find((u) => Number(u.id) === userId);
    if (!targetUser) {
      res.status(404).json({ ok: false, message: 'ไม่พบบัญชีผู้ใช้งาน' });
      return;
    }
    const actor = res.locals.currentUser as User | undefined;
    if (actor?.role !== 'admin' && targetUser.role === 'admin') {
      res.status(403).json({
        ok: false,
        message: 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถล้าง Passkey ของบัญชีผู้ดูแลระบบได้',
      });
      return;
    }
    const prevCount = Array.isArray(targetUser.passkeys) ? targetUser.passkeys.length : 0;
    targetUser.passkeys = [];
    const persistRes = await store.saveUserImmediate(targetUser);
    const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() || actor.username : 'admin';
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'ADMIN_CLEAR_PASSKEYS',
      'user',
      targetUser.id,
      `ล้าง Passkey ทั้งหมดของ @${targetUser.username} (จำนวน ${prevCount} อุปกรณ์)`
    );
    res.json({
      ok: true,
      count: 0,
      mysqlSaved: persistRes.mysqlSaved,
      message: `ลบ Passkey ทั้งหมดของ @${targetUser.username} เรียบร้อยแล้ว`,
    });
  }
);

export default router;
