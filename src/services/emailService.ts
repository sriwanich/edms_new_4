import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { store } from '../db/store.ts';
import { User } from '../types.ts';
import { escapeHtml, formatDateTimeSQL, formatThaiDate, formatYMD, getBangkokNow } from '../utils/thai.ts';

export interface SmtpRuntimeConfig {
  host: string;
  port: number;
  secureMode: 'auto' | 'ssl' | 'tls' | 'none';
  user: string;
  password: string;
  fromName: string;
  fromEmail: string;
}

export interface SmtpConfigStatus {
  configured: boolean;
  host: string;
  port: number;
  secureMode: string;
  user: string;
  hasPassword: boolean;
  fromName: string;
  fromEmail: string;
}

function normalizeSecureMode(raw: string | undefined): 'auto' | 'ssl' | 'tls' | 'none' {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'ssl' || s === 'smtps' || s === '465') return 'ssl';
  if (s === 'tls' || s === 'starttls' || s === '587') return 'tls';
  if (s === 'none' || s === 'plain' || s === 'false' || s === '0') return 'none';
  return 'auto';
}

export function getEffectiveSmtpConfig(override?: Partial<SmtpRuntimeConfig>): SmtpRuntimeConfig {
  const eff = store.getEffectiveEnvConfig();
  const brand = store.getResolvedBranding();
  const host = String(override?.host ?? eff.smtpHost).trim();
  const rawPort = Number(override?.port ?? eff.smtpPort);
  const port = Number.isFinite(rawPort) && rawPort > 0 && rawPort <= 65535 ? Math.floor(rawPort) : 587;
  const secureMode = normalizeSecureMode(override?.secureMode ?? eff.smtpSecure);
  const user = String(override?.user ?? eff.smtpUser).trim();
  const password = override?.password !== undefined ? String(override.password) : String(eff.smtpPassword || '');
  const fromName = String(override?.fromName ?? eff.smtpFromName).trim() || `${brand.title} — ${brand.shortSubtitle}`;
  const fromEmail = String(override?.fromEmail ?? eff.smtpFromEmail).trim() || user;

  return {
    host,
    port,
    secureMode,
    user,
    password,
    fromName,
    fromEmail,
  };
}

export function isSmtpConfigured(override?: Partial<SmtpRuntimeConfig>): boolean {
  const cfg = getEffectiveSmtpConfig(override);
  return Boolean(cfg.host && cfg.port && cfg.fromEmail);
}

export function getSmtpConfigStatus(): SmtpConfigStatus {
  const cfg = getEffectiveSmtpConfig();
  return {
    configured: isSmtpConfigured(cfg),
    host: cfg.host,
    port: cfg.port,
    secureMode: cfg.secureMode,
    user: cfg.user,
    hasPassword: Boolean(cfg.password),
    fromName: cfg.fromName,
    fromEmail: cfg.fromEmail,
  };
}

function buildTransporter(cfg: SmtpRuntimeConfig): Transporter {
  const useSsl = cfg.secureMode === 'ssl' || (cfg.secureMode === 'auto' && cfg.port === 465);
  const requireTls = cfg.secureMode === 'tls';
  const ignoreTls = cfg.secureMode === 'none';

  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: useSsl,
    requireTLS: requireTls,
    ignoreTLS: ignoreTls,
    auth: cfg.user && cfg.password ? { user: cfg.user, pass: cfg.password } : undefined,
    connectionTimeout: 12000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
}

function formatFromHeader(cfg: SmtpRuntimeConfig): string {
  const safeName = cfg.fromName.replace(/[\r\n"<>]+/g, ' ').trim();
  const safeEmail = cfg.fromEmail.replace(/[\r\n<>]+/g, '').trim();
  return safeName ? `"${safeName}" <${safeEmail}>` : safeEmail;
}

function getThaiNowTimestampLabel(): string {
  const now = getBangkokNow();
  const ymd = formatYMD(now);
  const thaiDate = formatThaiDate(ymd, true, true);
  const sqlTime = formatDateTimeSQL(now).slice(11, 16);
  return `${thaiDate} เวลา ${sqlTime} น.`;
}

function wrapStandardEmailShell(options: {
  preheader: string;
  badgeText: string;
  badgeBg: string;
  badgeColor: string;
  headline: string;
  subheadline: string;
  bodyHtml: string;
}): string {
  const brand = store.getResolvedBranding();
  const safeTitle = escapeHtml(brand.title);
  const safeSubtitle = escapeHtml(brand.subtitle);
  const safeFooter = escapeHtml(brand.footerText);

  return `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(options.headline)} — ${safeTitle}</title>
</head>
<body style="margin:0;padding:0;background-color:#eef3f9;font-family:'Anuphan','Noto Sans Thai','Segoe UI',Tahoma,Arial,sans-serif;color:#1e293b;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(options.preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#eef3f9;padding:28px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#ffffff;border-radius:18px;overflow:hidden;border:1px solid #dbe4f0;box-shadow:0 12px 32px rgba(10,22,40,0.08);">
          <!-- Top Brand Banner -->
          <tr>
            <td style="background:linear-gradient(135deg,#0a1628 0%,#122b52 55%,#1e6fd9 100%);background-color:#0a1628;padding:28px 32px;text-align:center;">
              <div style="display:inline-block;padding:6px 14px;border-radius:999px;background-color:${options.badgeBg};color:${options.badgeColor};font-size:12px;font-weight:700;letter-spacing:0.4px;margin-bottom:14px;">
                ${escapeHtml(options.badgeText)}
              </div>
              <div style="font-size:13px;color:#93c5fd;font-weight:600;margin-bottom:6px;">
                ${safeSubtitle}
              </div>
              <h1 style="margin:0;font-size:22px;line-height:1.35;color:#ffffff;font-weight:700;">
                ${escapeHtml(options.headline)}
              </h1>
              <p style="margin:8px 0 0;font-size:13px;line-height:1.55;color:#cbd5e1;">
                ${escapeHtml(options.subheadline)}
              </p>
            </td>
          </tr>
          <!-- Gold Accent Line -->
          <tr>
            <td style="height:4px;background:linear-gradient(90deg,#1e6fd9 0%,#38c2ff 50%,#e8a020 100%);background-color:#e8a020;font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <!-- Main Body -->
          <tr>
            <td style="padding:30px 32px 24px;">
              ${options.bodyHtml}
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:20px 32px;text-align:center;">
              <p style="margin:0 0 6px;font-size:12px;font-weight:600;color:#475569;">
                ${safeTitle}
              </p>
              <p style="margin:0 0 6px;font-size:11px;color:#64748b;line-height:1.5;">
                อีเมลฉบับนี้ส่งจากระบบอัตโนมัติ กรุณาอย่าตอบกลับอีเมลนี้โดยตรง
              </p>
              <p style="margin:0;font-size:11px;color:#94a3b8;">
                ${safeFooter}
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export async function sendForgotPasswordOtpEmail(options: {
  user: User;
  otp: string;
  ttlMinutes?: number;
}): Promise<{ ok: boolean; message: string }> {
  const cfg = getEffectiveSmtpConfig();
  if (!isSmtpConfigured(cfg)) {
    return {
      ok: false,
      message: 'ยังไม่ได้ตั้งค่า SMTP Email ในระบบ (กรุณาติดต่อผู้ดูแลระบบเพื่อตั้งค่าใน System Settings)',
    };
  }
  const recipient = String(options.user.email || '').trim();
  if (!recipient) {
    return { ok: false, message: 'ไม่พบอีเมลปลายทางของบัญชีผู้ใช้งาน' };
  }

  const ttl = options.ttlMinutes ?? 10;
  const fullName = `${options.user.first_name || ''} ${options.user.last_name || ''}`.trim() || options.user.username;
  const spacedOtp = options.otp.length === 6 ? `${options.otp.slice(0, 3)} ${options.otp.slice(3)}` : options.otp;
  const timestampLabel = getThaiNowTimestampLabel();
  const brand = store.getResolvedBranding();

  const bodyHtml = `
    <p style="margin:0 0 14px;font-size:15px;line-height:1.7;color:#0f172a;">
      เรียนคุณ <strong>${escapeHtml(fullName)}</strong>,
    </p>
    <p style="margin:0 0 20px;font-size:14px;line-height:1.75;color:#475569;">
      ระบบได้รับคำขอยืนยันตัวตนเพื่อตั้งรหัสผ่านใหม่สำหรับบัญชีผู้ใช้งาน
      <strong style="color:#0a1628;background-color:#eff6ff;padding:2px 8px;border-radius:6px;border:1px solid #bfdbfe;">${escapeHtml(options.user.username)}</strong>
      กรุณานำรหัสยืนยัน (OTP) ด้านล่างไปกรอกในหน้ากู้คืนรหัสผ่าน
    </p>

    <!-- OTP Box -->
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px;">
      <tr>
        <td align="center" style="background:linear-gradient(135deg,#f8fbff 0%,#eef6ff 100%);background-color:#f0f7ff;border:2px dashed #1e6fd9;border-radius:16px;padding:24px 16px;">
          <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:1.2px;color:#1e6fd9;margin-bottom:10px;">
            รหัสยืนยันตัวตน (ONE-TIME PASSWORD)
          </div>
          <div style="display:inline-block;background-color:#0a1628;color:#ffffff;font-family:'Courier New',Consolas,monospace;font-size:34px;font-weight:700;letter-spacing:8px;padding:14px 26px;border-radius:12px;border:1px solid #1e6fd9;box-shadow:0 6px 16px rgba(10,22,40,0.18);">
            ${escapeHtml(spacedOtp)}
          </div>
          <div style="margin-top:12px;font-size:13px;font-weight:600;color:#b45309;">
            ⏱ รหัส OTP มีอายุใช้งาน ${ttl} นาที (ใช้งานได้เพียงครั้งเดียว)
          </div>
        </td>
      </tr>
    </table>

    <!-- Request Meta -->
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;margin-bottom:20px;">
      <tr>
        <td style="padding:14px 18px;font-size:13px;color:#475569;line-height:1.7;">
          <div><strong style="color:#0f172a;">บัญชีผู้ใช้งาน:</strong> ${escapeHtml(options.user.username)}</div>
          <div><strong style="color:#0f172a;">อีเมล:</strong> ${escapeHtml(recipient)}</div>
          <div><strong style="color:#0f172a;">เวลาที่ร้องขอ:</strong> ${escapeHtml(timestampLabel)}</div>
        </td>
      </tr>
    </table>

    <!-- Security Notice -->
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#fffbeb;border-left:4px solid #e8a020;border-radius:8px;">
      <tr>
        <td style="padding:14px 16px;font-size:12.5px;color:#78350f;line-height:1.65;">
          <strong>ข้อแนะนำด้านความปลอดภัย:</strong> ห้ามเปิดเผยรหัส OTP นี้แก่บุคคลอื่น เจ้าหน้าที่ระบบจะไม่มีวันสอบถามรหัส OTP ของคุณ
          หากคุณไม่ได้เป็นผู้ร้องขอกู้คืนรหัสผ่าน กรุณาเพิกเฉยอีเมลฉบับนี้ รหัสผ่านเดิมของคุณจะยังคงปลอดภัย
        </td>
      </tr>
    </table>
  `;

  const safeShort = brand.shortSubtitle.replace(/[\r\n]+/g, ' ').trim();
  const html = wrapStandardEmailShell({
    preheader: `รหัสยืนยันตัวตน OTP สำหรับตั้งรหัสผ่านใหม่ (มีอายุใช้งาน ${ttl} นาที)`,
    badgeText: 'SECURITY VERIFICATION · OTP',
    badgeBg: 'rgba(232,160,32,0.22)',
    badgeColor: '#fcd34d',
    headline: 'รหัสยืนยันตัวตน (OTP) สำหรับเปลี่ยนรหัสผ่าน',
    subheadline: `${brand.title} · ยืนยันตัวตนทางอีเมล`,
    bodyHtml,
  });

  const text = [
    `${brand.title} — ${brand.subtitle}`,
    '',
    `เรียนคุณ ${fullName}`,
    `รหัส OTP สำหรับเปลี่ยนรหัสผ่านบัญชี "${options.user.username}" คือ: ${options.otp}`,
    `รหัสนี้มีอายุใช้งาน ${ttl} นาที และใช้ได้เพียงครั้งเดียว`,
    `เวลาที่ร้องขอ: ${timestampLabel}`,
    '',
    'หากคุณไม่ได้เป็นผู้ร้องขอ กรุณาเพิกเฉยอีเมลฉบับนี้และอย่าเปิดเผยรหัส OTP แก่ผู้อื่น',
  ].join('\n');

  try {
    const transporter = buildTransporter(cfg);
    await transporter.sendMail({
      from: formatFromHeader(cfg),
      to: recipient,
      subject: `[${safeShort}] รหัส OTP ยืนยันการเปลี่ยนรหัสผ่าน`,
      text,
      html,
    });
    return { ok: true, message: `ส่งรหัส OTP ไปยัง ${recipient} เรียบร้อยแล้ว` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'ไม่สามารถส่งอีเมลผ่าน SMTP ได้';
    console.warn('[EmailService] Failed sending OTP email:', msg);
    return { ok: false, message: `ส่งอีเมล OTP ไม่สำเร็จ: ${msg}` };
  }
}

export async function sendPasswordChangeStatusEmail(options: {
  user: User;
  success: boolean;
  reason?: string;
  channel: string;
  ipAddress?: string;
}): Promise<{ ok: boolean; message: string }> {
  const cfg = getEffectiveSmtpConfig();
  if (!isSmtpConfigured(cfg)) {
    return { ok: false, message: 'SMTP not configured' };
  }
  const recipient = String(options.user.email || '').trim();
  if (!recipient) {
    return { ok: false, message: 'Recipient email is empty' };
  }

  const fullName = `${options.user.first_name || ''} ${options.user.last_name || ''}`.trim() || options.user.username;
  const timestampLabel = getThaiNowTimestampLabel();
  const brand = store.getResolvedBranding();

  const statusTitle = options.success
    ? 'เปลี่ยนรหัสผ่านสำเร็จเรียบร้อยแล้ว'
    : 'แจ้งเตือน: ความพยายามเปลี่ยนรหัสผ่านไม่สำเร็จ';
  const statusSubtitle = options.success
    ? 'บัญชีของคุณได้รับการอัปเดตรหัสผ่านใหม่เรียบร้อยแล้ว'
    : 'ระบบตรวจพบความพยายามเปลี่ยนรหัสผ่านที่ไม่สำเร็จและได้ปฏิเสธรายการนี้';

  const statusCardBg = options.success ? '#ecfdf5' : '#fef2f2';
  const statusCardBorder = options.success ? '#10b981' : '#ef4444';
  const statusCardText = options.success ? '#065f46' : '#991b1b';
  const statusIcon = options.success ? '✅' : '⚠️';

  const reasonRow = !options.success && options.reason
    ? `<div><strong style="color:#991b1b;">สาเหตุที่ไม่สำเร็จ:</strong> <span style="color:#b91c1c;">${escapeHtml(options.reason)}</span></div>`
    : '';
  const ipRow = options.ipAddress
    ? `<div><strong style="color:#0f172a;">IP Address:</strong> <span style="font-family:monospace;">${escapeHtml(options.ipAddress)}</span></div>`
    : '';

  const bodyHtml = `
    <p style="margin:0 0 14px;font-size:15px;line-height:1.7;color:#0f172a;">
      เรียนคุณ <strong>${escapeHtml(fullName)}</strong>,
    </p>

    <!-- Status Alert Card -->
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:${statusCardBg};border:1px solid ${statusCardBorder};border-left:5px solid ${statusCardBorder};border-radius:12px;margin-bottom:20px;">
      <tr>
        <td style="padding:18px 20px;">
          <div style="font-size:16px;font-weight:700;color:${statusCardText};margin-bottom:6px;">
            ${statusIcon} ${escapeHtml(statusTitle)}
          </div>
          <div style="font-size:13.5px;color:${statusCardText};line-height:1.6;">
            ${escapeHtml(statusSubtitle)}
          </div>
        </td>
      </tr>
    </table>

    <!-- Activity Details -->
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;margin-bottom:20px;">
      <tr>
        <td style="padding:16px 20px;font-size:13.5px;color:#475569;line-height:1.8;">
          <div><strong style="color:#0f172a;">บัญชีผู้ใช้งาน:</strong> ${escapeHtml(options.user.username)}</div>
          <div><strong style="color:#0f172a;">สถานะการดำเนินการ:</strong> <strong style="color:${options.success ? '#059669' : '#dc2626'};">${options.success ? 'สำเร็จ (Success)' : 'ไม่สำเร็จ (Failed)'}</strong></div>
          <div><strong style="color:#0f172a;">ช่องทาง:</strong> ${escapeHtml(options.channel)}</div>
          ${reasonRow}
          <div><strong style="color:#0f172a;">วัน-เวลา:</strong> ${escapeHtml(timestampLabel)}</div>
          ${ipRow}
        </td>
      </tr>
    </table>

    <!-- Security Guidance -->
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:${options.success ? '#eff6ff' : '#fffbeb'};border-left:4px solid ${options.success ? '#1e6fd9' : '#e8a020'};border-radius:8px;">
      <tr>
        <td style="padding:14px 16px;font-size:12.5px;color:${options.success ? '#1e3a8a' : '#78350f'};line-height:1.65;">
          ${
            options.success
              ? '<strong>หมายเหตุความปลอดภัย:</strong> หากคุณเป็นผู้ดำเนินการเปลี่ยนรหัสผ่านนี้ ไม่จำเป็นต้องดำเนินการใดๆ เพิ่มเติม สามารถเข้าสู่ระบบด้วยรหัสผ่านใหม่ได้ทันที แต่หากคุณ <strong>ไม่ได้</strong> เป็นผู้ดำเนินการ กรุณาติดต่อผู้ดูแลระบบเพื่อระงับบัญชีและเปลี่ยนรหัสผ่านทันที'
              : '<strong>หมายเหตุความปลอดภัย:</strong> ระบบยังคงใช้รหัสผ่านเดิมของคุณอยู่ตามปกติ หากคุณเป็นผู้ทำรายการและพบปัญหา กรุณาลองใหม่อีกครั้งหรือขอรับรหัส OTP ใหม่ แต่หากคุณ <strong>ไม่ได้</strong> เป็นผู้ทำรายการ แนะนำให้เปลี่ยนรหัสผ่านและแจ้งผู้ดูแลระบบเพื่อตรวจสอบความปลอดภัย'
          }
        </td>
      </tr>
    </table>
  `;

  const html = wrapStandardEmailShell({
    preheader: `${statusTitle} — บัญชี ${options.user.username} (${timestampLabel})`,
    badgeText: options.success ? 'PASSWORD UPDATED · SUCCESS' : 'SECURITY ALERT · FAILED',
    badgeBg: options.success ? 'rgba(16,185,129,0.22)' : 'rgba(239,68,68,0.25)',
    badgeColor: options.success ? '#6ee7b7' : '#fecaca',
    headline: statusTitle,
    subheadline: `${brand.title} · แจ้งเตือนความปลอดภัยบัญชี`,
    bodyHtml,
  });

  const text = [
    `${brand.title} — ${brand.subtitle}`,
    '',
    `เรียนคุณ ${fullName}`,
    statusTitle,
    `บัญชีผู้ใช้งาน: ${options.user.username}`,
    `สถานะ: ${options.success ? 'สำเร็จ' : 'ไม่สำเร็จ'}`,
    `ช่องทาง: ${options.channel}`,
    ...(!options.success && options.reason ? [`สาเหตุ: ${options.reason}`] : []),
    `วัน-เวลา: ${timestampLabel}`,
    ...(options.ipAddress ? [`IP Address: ${options.ipAddress}`] : []),
  ].join('\n');

  try {
    const transporter = buildTransporter(cfg);
    const safeShort = brand.shortSubtitle.replace(/[\r\n]+/g, ' ').trim();
    const safeUser = options.user.username.replace(/[\r\n]+/g, ' ').trim();
    await transporter.sendMail({
      from: formatFromHeader(cfg),
      to: recipient,
      subject: `[${safeShort}] ${options.success ? 'แจ้งยืนยัน: เปลี่ยนรหัสผ่านสำเร็จ' : 'แจ้งเตือน: การเปลี่ยนรหัสผ่านไม่สำเร็จ'} (${safeUser})`,
      text,
      html,
    });
    return { ok: true, message: `ส่งอีเมลแจ้งผลไปยัง ${recipient} แล้ว` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'ไม่สามารถส่งอีเมลแจ้งเตือนได้';
    console.warn('[EmailService] Failed sending password status email:', msg);
    return { ok: false, message: msg };
  }
}

export async function testSmtpConnection(
  inputCfg?: Partial<SmtpRuntimeConfig> & { testRecipient?: string }
): Promise<{ ok: boolean; message: string }> {
  const cfg = getEffectiveSmtpConfig(inputCfg);
  if (!cfg.host || !cfg.port) {
    return { ok: false, message: 'กรุณาระบุ SMTP Host และ Port ให้ครบถ้วน' };
  }
  if (!cfg.fromEmail) {
    return { ok: false, message: 'กรุณาระบุ SMTP User หรืออีเมลผู้ส่ง (SMTP_FROM_EMAIL)' };
  }

  try {
    const transporter = buildTransporter(cfg);
    await transporter.verify();

    const recipient = String(inputCfg?.testRecipient || '').trim();
    if (recipient) {
      if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(recipient)) {
        return { ok: false, message: 'รูปแบบอีเมลผู้รับสำหรับทดสอบไม่ถูกต้อง' };
      }
      const brand = store.getResolvedBranding();
      const safeShort = brand.shortSubtitle.replace(/[\r\n]+/g, ' ').trim();
      const timestampLabel = getThaiNowTimestampLabel();
      const bodyHtml = `
        <p style="margin:0 0 14px;font-size:15px;line-height:1.7;color:#0f172a;">
          สวัสดีครับ,
        </p>
        <p style="margin:0 0 18px;font-size:14px;line-height:1.75;color:#475569;">
          นี่คืออีเมลทดสอบระบบจาก <strong>${escapeHtml(brand.title)}</strong> เพื่อยืนยันว่าการเชื่อมต่อ SMTP Email ทำงานได้สมบูรณ์ พร้อมใช้งานสำหรับการส่งรหัส OTP และแจ้งเตือนการเปลี่ยนรหัสผ่าน
        </p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#ecfdf5;border:1px solid #10b981;border-radius:12px;">
          <tr>
            <td style="padding:16px 18px;font-size:13.5px;color:#065f46;line-height:1.7;">
              <div><strong>SMTP Server:</strong> ${escapeHtml(cfg.host)}:${cfg.port} (${escapeHtml(cfg.secureMode.toUpperCase())})</div>
              <div><strong>ผู้ส่ง:</strong> ${escapeHtml(cfg.fromName)} &lt;${escapeHtml(cfg.fromEmail)}&gt;</div>
              <div><strong>เวลาทดสอบ:</strong> ${escapeHtml(timestampLabel)}</div>
            </td>
          </tr>
        </table>
      `;
      const html = wrapStandardEmailShell({
        preheader: `ทดสอบการส่งอีเมลจาก ${brand.title} สำเร็จ`,
        badgeText: 'SMTP TEST · CONNECTED',
        badgeBg: 'rgba(16,185,129,0.22)',
        badgeColor: '#6ee7b7',
        headline: 'ทดสอบการส่งอีเมล SMTP สำเร็จ',
        subheadline: `${brand.title} · System Settings Diagnostics`,
        bodyHtml,
      });

      await transporter.sendMail({
        from: formatFromHeader(cfg),
        to: recipient,
        subject: `[${safeShort}] ทดสอบการส่งอีเมล SMTP สำเร็จ`,
        text: `ทดสอบการเชื่อมต่อและส่งอีเมลจาก ${brand.title} (${cfg.host}:${cfg.port}) สำเร็จเมื่อ ${timestampLabel}`,
        html,
      });
      return {
        ok: true,
        message: `เชื่อมต่อ SMTP (${cfg.host}:${cfg.port}) และส่งอีเมลทดสอบไปยัง ${recipient} สำเร็จ`,
      };
    }

    return {
      ok: true,
      message: `เชื่อมต่อ SMTP Server (${cfg.host}:${cfg.port}) สำเร็จ พร้อมใช้งานส่งรหัส OTP`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'ไม่สามารถเชื่อมต่อ SMTP Server ได้';
    return {
      ok: false,
      message: `เชื่อมต่อ SMTP ไม่สำเร็จ: ${msg}`,
    };
  }
}
