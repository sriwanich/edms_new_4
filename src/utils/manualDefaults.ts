import {
  ManualAnnotationPin,
  ManualAudience,
  ManualCategory,
  ManualScreenshotItem,
  ManualStepItem,
  ManualSymbolItem,
  PermissionKey,
  RolePermissionsMap,
  User,
  UserManualChapter,
  UserManualConfig,
  UserRole,
} from '../types.ts';
import { PERMISSION_DEFINITIONS } from './permissions.ts';
import { formatDateTimeSQL, getBangkokNow } from './thai.ts';

export interface ManualBrandingSeedInput {
  siteTitle?: string;
  siteSubtitle?: string;
  shortSubtitle?: string;
  version?: string;
}

export const MANUAL_CATEGORY_META: Record<
  ManualCategory,
  { key: ManualCategory; label: string; shortLabel: string; icon: string }
> = {
  getting_started: {
    key: 'getting_started',
    label: 'เริ่มต้นใช้งาน & มุมมองสาธารณะ',
    shortLabel: 'เริ่มต้น & สาธารณะ',
    icon: 'bi-compass',
  },
  schedule_ops: {
    key: 'schedule_ops',
    label: 'การจัดการวาระงานและแดชบอร์ด',
    shortLabel: 'วาระงาน & แดชบอร์ด',
    icon: 'bi-calendar2-week',
  },
  reports_export: {
    key: 'reports_export',
    label: 'รายงานราชการและการส่งออก',
    shortLabel: 'รายงาน & ส่งออก',
    icon: 'bi-printer',
  },
  personnel_master: {
    key: 'personnel_master',
    label: 'บุคลากร เวรพิธีการ และข้อมูลหลัก',
    shortLabel: 'บุคลากร & ข้อมูลหลัก',
    icon: 'bi-people',
  },
  integrations: {
    key: 'integrations',
    label: 'การเชื่อมต่อระบบ & Enterprise API / Webhooks',
    shortLabel: 'เชื่อมต่อ & API',
    icon: 'bi-broadcast-pin',
  },
  admin_system: {
    key: 'admin_system',
    label: 'ผู้ใช้งาน สิทธิ์ และผู้ดูแลระบบ',
    shortLabel: 'ผู้ดูแลระบบ',
    icon: 'bi-shield-lock',
  },
};

const VALID_CATEGORIES = new Set<ManualCategory>(Object.keys(MANUAL_CATEGORY_META) as ManualCategory[]);
const VALID_AUDIENCES = new Set<ManualAudience>(['public', 'authenticated', 'permission']);
const VALID_PERMISSION_KEYS = new Set<PermissionKey>(PERMISSION_DEFINITIONS.map((p) => p.key));

export const CAPTURABLE_APP_ROUTES: Array<{ route: string; label: string; defaultViewport: 'desktop' | 'mobile' }> = [
  { route: '/schedule', label: 'หน้าแรกตารางวาระงาน (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/desktop', label: 'หน้าแรกตารางวาระงาน (/desktop)', defaultViewport: 'desktop' },
  { route: '/m_schedule', label: 'หน้าแรกตารางวาระงาน (มือถือ)', defaultViewport: 'mobile' },
  { route: '/calendar', label: 'ปฏิทินรายเดือน', defaultViewport: 'desktop' },
  { route: '/cards', label: 'มุมมองการ์ดภารกิจ (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/cards', label: 'มุมมองการ์ดภารกิจ (มือถือ)', defaultViewport: 'mobile' },
  { route: '/shows', label: 'หน้าจอแสดงผลวาระงาน', defaultViewport: 'desktop' },
  { route: '/privacy', label: 'นโยบายคุ้มครองข้อมูลส่วนบุคคล', defaultViewport: 'desktop' },
  { route: '/terms', label: 'ข้อกำหนดการใช้งาน', defaultViewport: 'desktop' },
  { route: '/cookie', label: 'ประกาศการใช้คุกกี้', defaultViewport: 'desktop' },
  { route: '/dashboard', label: 'แดชบอร์ดภาพรวม (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/m_dashboard', label: 'แดชบอร์ดภาพรวม (มือถือ)', defaultViewport: 'mobile' },
  { route: '/dashboard?open_profile=1', label: 'แก้ไขโปรไฟล์และ Passkey (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/m_dashboard?open_profile=1', label: 'แก้ไขโปรไฟล์และ Passkey (มือถือ)', defaultViewport: 'mobile' },
  { route: '/manage', label: 'จัดการวาระงาน (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/m_manage', label: 'จัดการวาระงาน (มือถือ)', defaultViewport: 'mobile' },
  { route: '/addEvent', label: 'แบบฟอร์มเพิ่มวาระงาน (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/addEvent', label: 'แบบฟอร์มเพิ่มวาระงาน (มือถือ)', defaultViewport: 'mobile' },
  { route: '/editEvent?id=1377', label: 'แบบฟอร์มแก้ไข/เลื่อน/ยกเลิกวาระงาน', defaultViewport: 'desktop' },
  { route: '/trash', label: 'ถังขยะวาระงาน', defaultViewport: 'desktop' },
  { route: '/old_events', label: 'วาระงานที่ผ่านมา (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/m_old_events', label: 'วาระงานที่ผ่านมา (มือถือ)', defaultViewport: 'mobile' },
  { route: '/report', label: 'รายงานราชการ A4 (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/report?format=compact', label: 'รายงานย่อ 7 วัน (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/report?format=compact', label: 'รายงานย่อ 7 วัน (มือถือ)', defaultViewport: 'mobile' },
  { route: '/persons', label: 'ข้อมูลบุคลากร (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/persons', label: 'ข้อมูลบุคลากร (มือถือ)', defaultViewport: 'mobile' },
  { route: '/positions', label: 'ข้อมูลตำแหน่ง', defaultViewport: 'desktop' },
  { route: '/duty-status', label: 'สถานะปฏิบัติราชการ ลา/ไปราชการ (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/duty-status', label: 'สถานะปฏิบัติราชการ ลา/ไปราชการ (มือถือ)', defaultViewport: 'mobile' },
  { route: '/ceremonial-teams', label: 'ชุดเวรพิธีการ', defaultViewport: 'desktop' },
  { route: '/departments', label: 'ข้อมูลหลัก: หน่วยงาน', defaultViewport: 'desktop' },
  { route: '/chairman', label: 'ข้อมูลหลัก: รายชื่อประธาน', defaultViewport: 'desktop' },
  { route: '/dress', label: 'ข้อมูลหลัก: การแต่งกาย', defaultViewport: 'desktop' },
  { route: '/categories', label: 'ข้อมูลหลัก: ประเภทภารกิจ', defaultViewport: 'desktop' },
  { route: '/integrations', label: 'การเชื่อมต่อ: Google Calendar', defaultViewport: 'desktop' },
  { route: '/integrations?tab=line', label: 'การเชื่อมต่อ: LINE Bot & OA', defaultViewport: 'desktop' },
  { route: '/integrations?tab=drive', label: 'การเชื่อมต่อ: Google Drive Backup', defaultViewport: 'desktop' },
  { route: '/integrations?tab=mysql', label: 'การเชื่อมต่อ: MySQL Sync', defaultViewport: 'desktop' },
  { route: '/integrations?tab=github', label: 'การเชื่อมต่อ: GitHub Sync', defaultViewport: 'desktop' },
  { route: '/integrations?tab=sync', label: 'การเชื่อมต่อ: ประวัติซิงค์เรียลไทม์', defaultViewport: 'desktop' },
  { route: '/api-management', label: 'จัดการ Enterprise API & Webhooks (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/m_api_management', label: 'จัดการ Enterprise API & Webhooks (มือถือ)', defaultViewport: 'mobile' },
  { route: '/setting', label: 'จัดการบัญชีผู้ใช้งาน (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/m_setting', label: 'จัดการบัญชีผู้ใช้งาน (มือถือ)', defaultViewport: 'mobile' },
  { route: '/permissions', label: 'ตารางกำหนดสิทธิ์ 66 สิทธิ์', defaultViewport: 'desktop' },
  { route: '/online-users', label: 'ผู้ใช้ออนไลน์ในระบบ', defaultViewport: 'desktop' },
  { route: '/audit', label: 'ประวัติการใช้งานระบบ (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/m_audit', label: 'ประวัติการใช้งานระบบ (มือถือ)', defaultViewport: 'mobile' },
  { route: '/system-settings', label: 'ตั้งค่าระบบ: แบรนด์ & แคช (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/m_system_settings', label: 'ตั้งค่าระบบ (มือถือ)', defaultViewport: 'mobile' },
  { route: '/system-settings#tab-mysql', label: 'ตั้งค่าระบบ: ฐานข้อมูล MySQL', defaultViewport: 'desktop' },
  { route: '/system-settings#tab-fail2ban', label: 'ตั้งค่าระบบ: Fail2Ban', defaultViewport: 'desktop' },
  { route: '/system-settings#tab-totp', label: 'ตั้งค่าระบบ: Google Authenticator 2FA', defaultViewport: 'desktop' },
  { route: '/system-settings#tab-legal', label: 'ตั้งค่าระบบ: นโยบาย PDPA & คุกกี้', defaultViewport: 'desktop' },
  { route: '/backup', label: 'สำรองและกู้คืนข้อมูล (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/backup', label: 'สำรองและกู้คืนข้อมูล (มือถือ)', defaultViewport: 'mobile' },
  { route: '/duplicate-files', label: 'ตรวจสอบไฟล์ซ้ำ', defaultViewport: 'desktop' },
  { route: '/smart-updates', label: 'ศูนย์อัปเดตระบบอัจฉริยะ', defaultViewport: 'desktop' },
  { route: '/changelogs', label: 'บันทึกการเปลี่ยนแปลงระบบ', defaultViewport: 'desktop' },
  { route: '/add_changelog', label: 'จัดการบันทึกการเปลี่ยนแปลง', defaultViewport: 'desktop' },
  { route: '/manual', label: 'คู่มือการใช้งาน (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/manual', label: 'คู่มือการใช้งาน (มือถือ)', defaultViewport: 'mobile' },
  { route: '/login', label: 'หน้าเข้าสู่ระบบ (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/login', label: 'หน้าเข้าสู่ระบบ (มือถือ)', defaultViewport: 'mobile' },
  { route: '/forgot_password', label: 'กู้คืนรหัสผ่าน OTP (คอมพิวเตอร์)', defaultViewport: 'desktop' },
  { route: '/forgot_password', label: 'กู้คืนรหัสผ่าน OTP (มือถือ)', defaultViewport: 'mobile' },
];

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatManualTextToHtml(rawText: string): string {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';
  const blocks = normalized.split(/\n{2,}/);
  const parts: string[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    const formatLine = (line: string): string => {
      let out = escapeHtml(line);
      out = out.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
      out = out.replace(/`([^`\n]+?)`/g, '<code>$1</code>');
      out = out.replace(
        /(https?:\/\/[^\s<>"')]+)/g,
        '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>'
      );
      return out;
    };

    if (lines.every((l) => /^[-•*]\s+/.test(l))) {
      parts.push(
        `<ul>${lines.map((l) => `<li>${formatLine(l.replace(/^[-•*]\s+/, ''))}</li>`).join('')}</ul>`
      );
      continue;
    }

    let paraBuf: string[] = [];
    let listBuf: string[] = [];
    const flushPara = () => {
      if (paraBuf.length > 0) {
        parts.push(`<p>${paraBuf.join('<br>')}</p>`);
        paraBuf = [];
      }
    };
    const flushList = () => {
      if (listBuf.length > 0) {
        parts.push(`<ul>${listBuf.join('')}</ul>`);
        listBuf = [];
      }
    };

    for (const line of lines) {
      if (/^[-•*]\s+/.test(line)) {
        flushPara();
        listBuf.push(`<li>${formatLine(line.replace(/^[-•*]\s+/, ''))}</li>`);
      } else {
        flushList();
        paraBuf.push(formatLine(line));
      }
    }
    flushPara();
    flushList();
  }

  return parts.join('\n');
}

function sanitizeIconClass(raw: unknown, fallback = 'bi-book'): string {
  const clean = String(raw || '').trim();
  const match = clean.match(/^(?:bi\s+)?(bi-[a-z0-9-]+)$/i);
  if (match) return match[1].toLowerCase();
  if (/^bi-[a-z0-9-]+$/i.test(clean)) return clean.toLowerCase();
  return fallback;
}

function sanitizeHexOrColor(raw: unknown, fallback = '#1e6fd9'): string {
  const clean = String(raw || '').trim();
  if (/^#[0-9a-f]{3,8}$/i.test(clean)) return clean;
  if (/^(?:rgb|hsl)a?\([^;{}<>]+\)$/i.test(clean)) return clean;
  return fallback;
}

function sanitizeImageUrl(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('/uploads/') || s.startsWith('/images/')) return s;
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

function sanitizeRoutePath(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('/') && !s.startsWith('//')) return s.slice(0, 200);
  return '';
}

function makeSlug(raw: unknown, fallback: string): string {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9ก-๙_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || fallback;
}

export function createDefaultUserManual(
  branding?: ManualBrandingSeedInput,
  now?: Date
): UserManualConfig {
  const bNow = now || getBangkokNow();
  const nowStr = formatDateTimeSQL(bNow);
  const siteTitle = String(branding?.siteTitle || '').trim() || 'ระบบบริหารจัดการเอกสารอิเล็กทรอนิกส์ (EDMS)';
  const orgName =
    String(branding?.siteSubtitle || '').trim() ||
    'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง';
  const version = String(branding?.version || '').trim() || '3.13.0-141269';

  const chapters: UserManualChapter[] = [
    {
      "id": "ch-public-home",
      "order": 1,
      "slug": "public-home-calendar",
      "title": "1. หน้าแรก ปฏิทิน การ์ด หน้าจอแสดงผล นโยบาย PDPA และเข้าสู่ระบบ",
      "subtitle": "การใช้งานทั้งบนคอมพิวเตอร์และมือถือ ดูปฏิทิน การ์ดภารกิจ หน้าจอแสดงผล เอกสาร PDPA/คุกกี้ และวิธีเข้าสู่ระบบด้วย Passkey หรือบัญชีโซเชียล",
      "icon": "bi-house-door-fill",
      "category": "getting_started",
      "audience": "public",
      "required_permissions": [],
      "summary": "อธิบายการใช้งานหน้าที่เปิดดูได้ทันทีโดยไม่ต้องเข้าสู่ระบบ ทั้งบน **หน้าจอคอมพิวเตอร์ (PC)** และ **หน้าจอมือถือ (Mobile)** ได้แก่ หน้าตารางกำหนดการสาธารณะ (ระบบแยกมุมมองตามอุปกรณ์ให้อัตโนมัติ), ปฏิทินรายเดือนพร้อมวันหยุดราชการ, มุมมองการ์ดภารกิจ, หน้าจอแสดงผลวาระงาน, เอกสารกฎหมายครบ 3 ฉบับ (นโยบายคุ้มครองข้อมูลส่วนบุคคล ข้อกำหนดการใช้งาน และประกาศการใช้คุกกี้), การแชร์ตารางด้วยลิงก์/QR Code และการเข้าสู่ระบบด้วยรหัสผ่าน, **Passkey (Face ID / Touch ID)** หรือบัญชี **Google / LINE / Facebook / GitHub**",
      "route_link": "/desktop",
      "route_label": "เปิดหน้าแรกระบบ",
      "enabled": true,
      "steps": [
        {
          "id": "pub-s1",
          "title": "ตรวจสอบตารางวาระงานประจำวัน (มุมมองคอมพิวเตอร์และมือถือ)",
          "detail": "เมื่อเปิดเข้าสู่หน้าแรกของเว็บไซต์ ระบบจะตรวจสอบขนาดหน้าจอและอุปกรณ์เพื่อนำทางไปยัง **หน้าแรกสำหรับคอมพิวเตอร์** หรือ **หน้าแรกสำหรับมือถือ** โดยอัตโนมัติ:\n- **บนคอมพิวเตอร์ (PC)**: แสดงนาฬิกาเวลาปัจจุบันแบบเรียลไทม์ แถบเมนูนำทางครบทุกมุมมอง การ์ดสรุปภารกิจวันนี้ และตารางวาระงานเรียงตามวันเวลา พร้อมตัวนับเวลาถอยหลังเข้าสู่ภารกิจและขนาดเอกสารแนบ กดปุ่ม **รายละเอียด** ท้ายแถวเพื่อดูข้อมูลเต็มทั้งหมด (กด `Esc` เพื่อปิดได้ทันที)\n- **บนมือถือ (Mobile)**: แสดงปฏิทินย่อสำหรับแตะเลือกวันที่ แท็บสลับดู **วาระงาน / ชุดพิธี / สถิติ** ป้ายเวลานับถอยหลัง 5 ระดับสี และปุ่มดึงเมนูสไลด์ขอบจอด้านข้างเพื่อสลับไปหน้าอื่นได้ด้วยมือเดียว",
          "tip": "วาระงานที่ถูกติดป้าย `[ลับ]` หรือ `[ภายใน]` รวมถึงเบอร์โทรส่วนตัวผู้ประสานงานจะถูกซ่อนออกจากมุมมองสาธารณะโดยอัตโนมัติเพื่อความปลอดภัยของข้อมูลราชการ"
        },
        {
          "id": "pub-s2",
          "title": "ค้นหาและกรองรายการอย่างรวดเร็วด้วยคีย์ลัดค้นหาด่วน",
          "detail": "ใช้ช่องค้นหาเพื่อพิมพ์คำสำคัญของชื่อเรื่อง สถานที่ ชื่อประธาน ผู้ปฏิบัติงาน หรือหน่วยงาน แล้วระบบจะกรองข้อมูลให้ทันทีแบบเรียลไทม์\n- บนคอมพิวเตอร์สามารถกดปุ่มเครื่องหมายทับ `/` บนคีย์บอร์ดเพื่อกระโดดไปที่ช่องค้นหาได้ทันทีจากทุกจุดบนหน้า\n- สลับตัวกรองช่วงเวลา **ทั้งหมด / วันนี้ / พรุ่งนี้ / วันถัดไป** หรือเลือกกรองตาม **ประเภทภารกิจ** (ประชุม, พิธีการ, อบรม, กิจกรรม, เวร ฯลฯ)"
        },
        {
          "id": "pub-s3",
          "title": "ดูปฏิทินรายเดือนพร้อมวันหยุดราชการไทย (PC & Mobile)",
          "detail": "เปิด **หน้าปฏิทินรายเดือน** จากแถบเมนูด้านบน (บนคอมพิวเตอร์) หรือลิ้นชักเมนูด้านข้าง (บนมือถือ) เพื่อดูภาพรวมตลอดทั้งเดือน:\n- **บนคอมพิวเตอร์**: แสดงแผง **หมวดหมู่งาน** และรายการ **วาระที่กำลังจะมาถึง** ทางซ้ายมือคู่กับตารางปฏิทินใหญ่\n- **บนมือถือ**: จัดตารางปฏิทินให้พอดีหน้าจอสมาร์ตโฟน พร้อมแตะวันที่ที่มีจุดสีภารกิจเพื่อดูรายละเอียดทันที\n- แสดงวันหยุดราชการไทยและวันหยุดชดเชยตามประกาศราชกิจจานุเบกษาครบถ้วน"
        },
        {
          "id": "pub-s4",
          "title": "ดูมุมมองการ์ดภารกิจและเพิ่มเข้าปฏิทินส่วนตัว (PC & Mobile)",
          "detail": "เปิด **หน้ามุมมองการ์ดภารกิจ** สำหรับอ่านข้อมูลในรูปแบบการ์ดขนาดใหญ่ อ่านง่ายทั้งบนจอคอมพิวเตอร์และสมาร์ตโฟน\n- บนการ์ดแต่ละใบมีปุ่มลัด **เพิ่มลง Google Calendar** และ **ดาวน์โหลดไฟล์ปฏิทินมาตรฐาน** สำหรับบันทึกลงแอปปฏิทินในมือถือ (Apple Calendar / Outlook / Google Calendar) รวมถึงเปิดเอกสารแนบ PDF ได้ทันที"
        },
        {
          "id": "pub-s5",
          "title": "เปิดหน้าจอแสดงผลวาระงานสำหรับทีวีและมอนิเตอร์",
          "detail": "**หน้าจอแสดงผลวาระงาน** ออกแบบในโทนสะอาดตาสำหรับเปิดบนจอทีวีหรือมอนิเตอร์ในสำนักงาน แสดงเวลาเริ่มต้นขนาดใหญ่พร้อมสถานะ **เริ่มใน ... / กำลังดำเนินการ / เสร็จสิ้นแล้ว** และตัวนับเวลาถอยหลังแบบเรียลไทม์\n- กดปุ่ม **โหมดจอทีวี** เพื่อแสดงผลเต็มหน้าจอและซ่อนแถบเมนูควบคุม\n- กดปุ่ม **แชร์ตาราง** เพื่อสร้าง QR Code, คัดลอกลิงก์ หรือรับโค้ดฝังหน้าเว็บส่งต่อได้ทันที"
        },
        {
          "id": "pub-s6",
          "title": "เข้าสู่ระบบด้วยรหัสผ่าน, Passkey (Face ID) หรือบัญชีโซเชียล",
          "detail": "กดปุ่ม **เข้าสู่ระบบ** (มุมขวาบนบนคอมพิวเตอร์ หรือในลิ้นชักเมนูบนมือถือ) เพื่อเปิด **หน้าเข้าสู่ระบบ** ซึ่งรองรับการยืนยันตัวตน 3 รูปแบบทั้งบนคอมพิวเตอร์และมือถือ:\n- **ชื่อผู้ใช้/อีเมล และรหัสผ่าน**: พร้อมตัวเลือก **จดจำฉัน (7 วัน)** และลิงก์ **ลืมรหัสผ่าน?** (หากเปิดใช้การยืนยัน 2 ชั้น ระบบจะขอรหัส 6 หลักจาก Google Authenticator หรือรหัสสำรอง)\n- **เข้าสู่ระบบด้วย Passkey (Face ID / Touch ID)**: กดปุ่ม **เข้าสู่ระบบด้วย Passkey (Face ID)** เพื่อสแกนใบหน้าหรือลายนิ้วมือบน iPhone, Android, Mac หรือ Windows เข้าสู่ระบบได้ทันทีโดยไม่ต้องจำรหัสผ่าน\n- **เข้าสู่ระบบด้วยบัญชีภายนอก**: กดไอคอน **Google, LINE, Facebook หรือ GitHub** หากบัญชีผู้ใช้นั้นถูกเชื่อมโยงไว้แล้วในหน้าโปรไฟล์"
        },
        {
          "id": "pub-s7",
          "title": "สลับธีม Light / Dark / Auto และจัดการเอกสาร PDPA กับความยินยอมแคช",
          "detail": "กดปุ่มรูปพระจันทร์/พระอาทิตย์มุมขวาบนเพื่อสลับโหมด **สว่าง (Light) / มืดโทน Obsidian (Dark) / อัตโนมัติ (Auto)** — โดยโหมดอัตโนมัติจะสลับสว่างช่วง `06:00–18:00 น.` และมืดช่วง `18:00–06:00 น.` ตามเวลาประเทศไทย พร้อมซิงค์ข้ามแท็บโดยอัตโนมัติ\n- ส่วนท้ายของเว็บทุกหน้ามีลิงก์ไปยังเอกสารกฎหมายครบ 3 ฉบับ ได้แก่ **นโยบายคุ้มครองข้อมูลส่วนบุคคล**, **ข้อกำหนดการใช้งาน** และ **ประกาศการใช้คุกกี้** รวมถึงปุ่มจัดการ **ความยินยอมการจัดเก็บแคชและคุกกี้** เพื่อเลือกยอมรับหรือปิดแคชออฟไลน์ได้ตลอดเวลา",
          "tip": "หากต้องการใช้งานสะดวกเหมือนแอปบนมือถือ สามารถเลือกเพิ่มหน้าเว็บลงหน้าจอหลัก (Add to Home Screen) จากเมนูเบราว์เซอร์ได้ทันที"
        }
      ],
      "ui_symbols": [
        {
          "id": "sym-normal",
          "icon_class": "bi-check-circle-fill",
          "color": "#10b981",
          "label": "สถานะปกติ",
          "badge_text": "ปกติ",
          "meaning": "วาระงานดำเนินการตามกำหนดการเดิม วันเวลาและสถานที่ถูกต้องเป็นปัจจุบัน"
        },
        {
          "id": "sym-postpone",
          "icon_class": "bi-clock-history",
          "color": "#f59e0b",
          "label": "เลื่อนกำหนดการ",
          "badge_text": "เลื่อน",
          "meaning": "วาระงานถูกเลื่อนวัน/เวลา/สถานที่จากเดิม โดยมีป้ายกำกับพร้อมวันเวลานัดใหม่"
        },
        {
          "id": "sym-cancel",
          "icon_class": "bi-x-octagon-fill",
          "color": "#ef4444",
          "label": "ยกเลิกวาระงาน",
          "badge_text": "ยกเลิก",
          "meaning": "วาระงานถูกยกเลิกพร้อมเหตุผลและหนังสือแจ้งยกเลิก (ถ้ามี)"
        },
        {
          "id": "sym-passkey-login",
          "icon_class": "bi-person-bounding-box",
          "color": "#0ea5e9",
          "label": "เข้าสู่ระบบด้วย Passkey (Face ID)",
          "meaning": "สแกนใบหน้าหรือลายนิ้วมือบนอุปกรณ์ที่ลงทะเบียนไว้เพื่อเข้าสู่ระบบโดยไม่ต้องใช้รหัสผ่าน"
        },
        {
          "id": "sym-attach",
          "icon_class": "bi-paperclip",
          "color": "#6366f1",
          "label": "เอกสารแนบ",
          "meaning": "มีหนังสือเชิญประชุม กำหนดการ PDF หรือรูปภาพประกอบให้เปิดดูและดาวน์โหลด"
        },
        {
          "id": "sym-theme",
          "icon_class": "bi-moon-stars-fill",
          "color": "#64748b",
          "label": "สลับธีม Light / Dark / Auto",
          "meaning": "ปรับโทนสีหน้าจอสว่าง มืด หรือเปลี่ยนอัตโนมัติตามช่วงเวลา 06:00–18:00 น."
        },
        {
          "id": "sym-pdpa",
          "icon_class": "bi-shield-lock-fill",
          "color": "#0d9488",
          "label": "นโยบาย PDPA, ข้อกำหนด & คุกกี้",
          "meaning": "เปิดอ่านเอกสาร PDPA ข้อกำหนดการใช้งาน และประกาศการใช้คุกกี้"
        }
      ],
      "screenshots": [
        {
          "id": "ss-public-desktop",
          "title": "หน้าหลักปฏิทินและตารางกำหนดการสาธารณะ (มุมมองคอมพิวเตอร์)",
          "caption": "หน้าจอจริงของหน้าแรกสำหรับคอมพิวเตอร์ แสดงนาฬิกา เมนูนำทาง การ์ดสรุปวันนี้ ช่องค้นหาคีย์ลัดค้นหาด่วน และรายการวาระงาน",
          "image_url": "/images/manual/ch01_desktop.webp",
          "source_route": "/desktop",
          "viewport": "desktop",
          "diagram_key": "home_public",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "p1",
              "num": 1,
              "x": 35,
              "y": 11,
              "title": "แถบเมนูนำทางและสลับมุมมอง",
              "detail": "สลับไปยังหน้าแรก ปฏิทิน การ์ด หน้าจอแสดงผล คู่มือการใช้งาน และเข้าสู่ระบบ"
            },
            {
              "id": "p2",
              "num": 2,
              "x": 97,
              "y": 5,
              "title": "ปุ่มสลับธีม Light / Dark / Auto",
              "detail": "ปรับโทนสีหน้าจอสว่าง มืด หรืออัตโนมัติตามช่วงเวลา 06:00–18:00 น."
            },
            {
              "id": "p3",
              "num": 3,
              "x": 20,
              "y": 21,
              "title": "การ์ดสรุปสถานะวาระงานวันนี้",
              "detail": "แสดงจำนวนภารกิจประจำวันและตัวบ่งชี้ความเคลื่อนไหวล่าสุด"
            },
            {
              "id": "p4",
              "num": 4,
              "x": 50,
              "y": 31,
              "title": "ช่องค้นหาคีย์ลัดค้นหาด่วน และตัวกรองช่วงเวลา",
              "detail": "ค้นหาเรื่อง สถานที่ ประธาน ผู้ปฏิบัติ หรือกดปุ่มค้นหาด่วนแล้วกรองตามวันและประเภทภารกิจ"
            },
            {
              "id": "p5",
              "num": 5,
              "x": 8,
              "y": 52,
              "title": "เวลาเริ่มต้นและรายละเอียดภารกิจ",
              "detail": "แสดงเวลาเริ่มงาน หน่วยงาน การแต่งกาย สถานที่ และผู้รับผิดชอบ"
            },
            {
              "id": "p6",
              "num": 6,
              "x": 94,
              "y": 52,
              "title": "ปุ่มดูรายละเอียดวาระงาน",
              "detail": "เปิดหน้าต่างแสดงข้อมูลครบถ้วนทั้งการแต่งกาย หน่วยงาน และเอกสารแนบ"
            }
          ]
        },
        {
          "id": "ss-public-mobile",
          "title": "หน้าแรกตารางกำหนดการสาธารณะ (มุมมองมือถือ)",
          "caption": "หน้าจอสำหรับสมาร์ตโฟน แสดงปฏิทินย่อ วันหยุดราชการ แท็บวาระงาน ชุดพิธี สถิติ และปุ่มดึงเมนูสไลด์ขอบจอด้านข้าง",
          "image_url": "/images/manual/ch01_mobile.webp",
          "source_route": "/mobile",
          "viewport": "mobile",
          "diagram_key": "profile_mobile",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "pm1",
              "num": 1,
              "x": 92,
              "y": 5,
              "title": "ปุ่มสลับธีม Light / Dark",
              "detail": "ปรับโทนสีสว่างหรือโหมดมืด Obsidian ให้เหมาะกับสภาพแสง"
            },
            {
              "id": "pm2",
              "num": 2,
              "x": 50,
              "y": 34,
              "title": "ปฏิทินย่อแตะเลือกวันได้ทันที",
              "detail": "แสดงจุดสีประเภทงานและวันหยุดราชการในเดือนที่เลือก"
            },
            {
              "id": "pm3",
              "num": 3,
              "x": 95,
              "y": 28,
              "title": "ปุ่มดึงเมนูสไลด์ขอบจอ (Auto-Snap)",
              "detail": "แตะเพื่อเปิดลิ้นชักเมนูหลักหรือลากย้ายตำแหน่งขึ้น-ลงซ้าย-ขวาได้"
            },
            {
              "id": "pm4",
              "num": 4,
              "x": 50,
              "y": 82,
              "title": "แท็บวาระงาน ชุดพิธี และสถิติ",
              "detail": "สลับดูตารางงาน ชุดเวรพิธีการ หรือภาพรวมสถิติด้วยมือเดียว"
            }
          ]
        },
        {
          "id": "ss-public-calendar",
          "title": "ปฏิทินรายเดือนพร้อมวันหยุดราชการไทย (มุมมองคอมพิวเตอร์)",
          "caption": "แสดงหมวดหมู่งาน รายการวาระที่กำลังจะมาถึง ปฏิทินรายเดือน และวันหยุดราชการไทยตามประกาศราชกิจจานุเบกษา",
          "image_url": "/images/manual/ch01_calendar.webp",
          "source_route": "/calendar",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "cal1",
              "num": 1,
              "x": 11,
              "y": 28,
              "title": "แผงหมวดหมู่งานและสีสัญลักษณ์",
              "detail": "แยกสีระหว่างวันหยุดราชการ กิจกรรม อบรม ประชุม เวร พิธีการ และอื่นๆ"
            },
            {
              "id": "cal2",
              "num": 2,
              "x": 11,
              "y": 72,
              "title": "รายการวาระที่กำลังจะมาถึง",
              "detail": "แสดงรายการภารกิจถัดไปด้านซ้ายเพื่อกดดูรายละเอียดได้อย่างรวดเร็ว"
            },
            {
              "id": "cal3",
              "num": 3,
              "x": 84,
              "y": 20,
              "title": "ปุ่มเปลี่ยนเดือน",
              "detail": "เลื่อนดูเดือนก่อนหน้า กลับเดือนปัจจุบัน หรือดูแผนงานเดือนถัดไป"
            },
            {
              "id": "cal4",
              "num": 4,
              "x": 55,
              "y": 55,
              "title": "ตารางวันที่และจุดสีภารกิจ",
              "detail": "คลิกช่องวันใดก็ได้เพื่อเปิดรายการวาระงานทั้งหมดของวันนั้น"
            }
          ]
        },
        {
          "id": "ss-public-calendar-mobile",
          "title": "ปฏิทินรายเดือน (มุมมองมือถือ)",
          "caption": "ตารางปฏิทินรายเดือนที่จัดวางพอดีหน้าจอมือถือ พร้อมปุ่มเลื่อนเดือนและรายการวาระงานของวันที่เลือก",
          "image_url": "/images/manual/ch01_calendar_mobile.webp",
          "source_route": "/calendar",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": []
        },
        {
          "id": "ss-public-cards",
          "title": "มุมมองการ์ดภารกิจและปุ่มบันทึกปฏิทิน (มุมมองคอมพิวเตอร์)",
          "caption": "แสดงการ์ดภารกิจรายละเอียดครบพร้อมลิงก์เอกสารแนบ ปุ่มเพิ่มเข้า Google Calendar และดาวน์โหลดไฟล์ปฏิทิน",
          "image_url": "/images/manual/ch01_cards.webp",
          "source_route": "/cards",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "crd1",
              "num": 1,
              "x": 40,
              "y": 11,
              "title": "แถบสลับมุมมอง & ตัวนับวาระวันนี้",
              "detail": "สลับระหว่างหน้าแรก ปฏิทิน มุมมองการ์ด และหน้าจอแสดงผล"
            },
            {
              "id": "crd2",
              "num": 2,
              "x": 28,
              "y": 40,
              "title": "การ์ดข้อมูลภารกิจรายวัน",
              "detail": "แสดงเวลา สถานที่ ผู้ปฏิบัติงาน การแต่งกาย หน่วยงาน และเอกสารแนบ"
            },
            {
              "id": "crd3",
              "num": 3,
              "x": 14,
              "y": 59,
              "title": "ปุ่มซิงค์ปฏิทินส่วนตัว",
              "detail": "กดเพิ่มลง Google Calendar หรือดาวน์โหลดไฟล์ปฏิทินเข้ามือถือได้ทันที"
            }
          ]
        },
        {
          "id": "ss-public-cards-mobile",
          "title": "มุมมองการ์ดภารกิจ (มุมมองมือถือ)",
          "caption": "อ่านรายละเอียดภารกิจรายวันในรูปแบบการ์ดขนาดพอดีจอมือถือพร้อมปุ่มบันทึกปฏิทินส่วนตัว",
          "image_url": "/images/manual/ch01_cards_mobile.webp",
          "source_route": "/cards",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": []
        },
        {
          "id": "ss-public-shows",
          "title": "หน้าจอแสดงผลวาระงาน (TV & Monitor Board)",
          "caption": "หน้าจอแสดงผลสำหรับทีวีและมอนิเตอร์สำนักงาน แสดงเวลาเริ่มต้นขนาดใหญ่ นาฬิกาดิจิทัล โหมดจอทีวี และปุ่มแชร์ QR Code",
          "image_url": "/images/manual/ch01_shows.webp",
          "source_route": "/shows",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "sh1",
              "num": 1,
              "x": 91,
              "y": 4,
              "title": "ปุ่มแชร์ตาราง & QR Code",
              "detail": "สร้าง QR Code คัดลอกลิงก์ และโค้ดฝังหน้าเว็บของหน้าจอแสดงผล"
            },
            {
              "id": "sh2",
              "num": 2,
              "x": 86,
              "y": 16,
              "title": "นาฬิกาดิจิทัล & ปุ่มโหมดจอทีวี",
              "detail": "เปิดโหมดจอทีวีเต็มหน้าจอและซ่อนแถบเมนูอัตโนมัติ"
            },
            {
              "id": "sh3",
              "num": 3,
              "x": 11,
              "y": 36,
              "title": "กล่องเวลาเริ่มต้น & ตัวนับถอยหลัง",
              "detail": "แสดงเวลาเริ่มต้นขนาดใหญ่พิเศษพร้อมข้อความเริ่มในอีกกี่ชั่วโมง/นาที"
            },
            {
              "id": "sh4",
              "num": 4,
              "x": 42,
              "y": 36,
              "title": "รายละเอียดกำหนดการบนบอร์ด",
              "detail": "แสดงหมวดหมู่ หน่วยงาน ชื่อภารกิจ สถานที่ การแต่งกาย และผู้รับผิดชอบ"
            }
          ]
        },
        {
          "id": "ss-public-login",
          "title": "หน้าเข้าสู่ระบบเจ้าหน้าที่ด้วยรหัสผ่าน, Passkey และบัญชีโซเชียล (คอมพิวเตอร์)",
          "caption": "เข้าสู่ระบบด้วยชื่อผู้ใช้/อีเมล, ปุ่ม Passkey (Face ID) และปุ่มเชื่อมโยงบัญชี Google, LINE, Facebook, GitHub",
          "image_url": "/images/manual/ch01_login.webp",
          "source_route": "/login",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "lg1",
              "num": 1,
              "x": 64,
              "y": 7,
              "title": "ปุ่มสลับธีมในการ์ดเข้าสู่ระบบ",
              "detail": "เลือกโหมด สว่าง / มืด / อัตโนมัติ ได้สะดวกจากมุมการ์ด"
            },
            {
              "id": "lg2",
              "num": 2,
              "x": 50,
              "y": 38,
              "title": "ช่องกรอกชื่อผู้ใช้ / อีเมล และรหัสผ่าน",
              "detail": "รองรับทั้งชื่อผู้ใช้และอีเมล พร้อมปุ่มรูปตาดูรหัสผ่าน จดจำฉัน 7 วัน และลืมรหัสผ่าน"
            },
            {
              "id": "lg3",
              "num": 3,
              "x": 50,
              "y": 61,
              "title": "ปุ่มเข้าสู่ระบบด้วย Passkey (Face ID)",
              "detail": "ยืนยันตัวตนแบบไม่ต้องกรอกรหัสผ่านด้วยสแกนใบหน้าหรือลายนิ้วมือของอุปกรณ์"
            },
            {
              "id": "lg4",
              "num": 4,
              "x": 50,
              "y": 71,
              "title": "เข้าสู่ระบบด้วย Google, LINE, Facebook, GitHub",
              "detail": "คลิกไอคอนบริการภายนอกที่เชื่อมโยงไว้กับบัญชีเจ้าหน้าที่เพื่อเข้าสู่ระบบทันที"
            }
          ]
        },
        {
          "id": "ss-public-login-mobile",
          "title": "หน้าเข้าสู่ระบบเจ้าหน้าที่ (มุมมองมือถือ)",
          "caption": "แบบฟอร์มเข้าสู่ระบบสำหรับสมาร์ตโฟน รองรับ Face ID / Touch ID (Passkey), บัญชีโซเชียล, จดจำฉัน 7 วัน และกู้คืนรหัสผ่าน",
          "image_url": "/images/manual/ch01_login_mobile.webp",
          "source_route": "/login",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": []
        },
        {
          "id": "ss-public-privacy",
          "title": "หน้าเอกสารนโยบาย PDPA, ข้อกำหนด และประกาศคุกกี้",
          "caption": "แสดงเอกสารกฎหมาย 3 แท็บ (นโยบายคุ้มครองข้อมูลส่วนบุคคล / ข้อกำหนดการใช้งาน / ประกาศคุกกี้) พร้อมสารบัญและปุ่มพิมพ์",
          "image_url": "/images/manual/ch01_privacy.webp",
          "source_route": "/privacy",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "pv1",
              "num": 1,
              "x": 86,
              "y": 26,
              "title": "ปุ่มพิมพ์เอกสาร & กลับหน้าวาระงาน",
              "detail": "สั่งพิมพ์นโยบาย PDPA เป็น PDF หรือกระดาษ และกลับหน้าตารางวาระงาน"
            },
            {
              "id": "pv2",
              "num": 2,
              "x": 35,
              "y": 37,
              "title": "แถบสลับเอกสาร 3 ฉบับ",
              "detail": "สลับอ่านระหว่างนโยบายคุ้มครองข้อมูลส่วนบุคคล ข้อกำหนดการใช้งาน และประกาศการใช้คุกกี้"
            },
            {
              "id": "pv3",
              "num": 3,
              "x": 85,
              "y": 60,
              "title": "สารบัญเนื้อหา 8 หมวดด้านขวา",
              "detail": "คลิกกระโดดไปยังหมวดที่ต้องการอ่านหรือดูช่องทางติดต่อเจ้าหน้าที่คุ้มครองข้อมูล"
            }
          ]
        }
      ],
      "notes": "การเข้าใช้งานหน้าสาธารณะ (หน้าแรกทั้งคอมพิวเตอร์และมือถือ ปฏิทิน การ์ด หน้าจอแสดงผล เอกสารกฎหมาย และคู่มือ) ไม่จำเป็นต้องเข้าสู่ระบบ และข้อมูลที่ติดสถานะ `[ลับ]` หรือ `[ภายใน]` รวมถึงเบอร์โทรส่วนตัวผู้ประสานงานจะถูกคัดกรองออกอัตโนมัติ",
      "updated_at": nowStr,
      "updated_by": "ระบบอัตโนมัติ (อัปเดต PC & Mobile v3.14)"
    },
    {
      "id": "ch-user-profile-mobile",
      "order": 2,
      "slug": "profile-theme-mobile",
      "title": "2. บัญชีผู้ใช้ โปรไฟล์ Passkey บัญชีโซเชียล 2FA กู้คืนรหัส และโหมดมือถือ",
      "subtitle": "จัดการข้อมูลส่วนตัว อัปโหลดรูปโปรไฟล์ ลงทะเบียน Passkey (Face ID) ผูกบัญชี Google/LINE ตั้งค่า 2FA กู้คืนรหัส OTP และใช้งานเมนูสไลด์บนมือถือ",
      "icon": "bi-person-circle",
      "category": "getting_started",
      "audience": "authenticated",
      "required_permissions": [
        "edit_own_profile",
        "use_totp_2fa"
      ],
      "summary": "สำหรับผู้ใช้งานที่เข้าสู่ระบบแล้วทุกบทบาท (`Admin`, `Editor`, `User`) ทั้งบน **คอมพิวเตอร์ (PC)** และ **มือถือ (Mobile)** สามารถเปิดหน้าต่างแก้ไขโปรไฟล์รูปแบบใหม่เพื่ออัปโหลดรูปโปรไฟล์เป็น WebP ทันที, ขยายดูรูปภาพ (Avatar Lightbox), ลงทะเบียน/จัดการอุปกรณ์ **Passkey (Face ID / Touch ID)**, ผูกหรือยกเลิกเชื่อมโยง **บัญชีภายนอก (Google / LINE / Facebook / GitHub)**, ตั้งค่า **Google Authenticator (2FA)**, เปลี่ยนชื่อ/ชื่อเล่น/รหัสผ่าน, กู้คืนรหัสผ่านด้วย OTP ทางอีเมล, เปิดศูนย์แจ้งเตือน Web Push และใช้งานปุ่มดึงเมนูสไลด์ Auto-Snap บนมือถือ",
      "route_link": "/mobile",
      "route_label": "เปิดมุมมองมือถือ",
      "enabled": true,
      "steps": [
        {
          "id": "prof-s1",
          "title": "แก้ไขโปรไฟล์ อัปโหลดรูปโปรไฟล์ทันที และขยายดูรูป Lightbox (PC & Mobile)",
          "detail": "เปิดหน้าต่าง **แก้ไขข้อมูลผู้ใช้ / แก้ไขโปรไฟล์** ได้ทั้งจากเมนูโปรไฟล์มุมขวาบนในคอมพิวเตอร์ หรือปุ่มรูปดินสอในการ์ดต้อนรับบนแดชบอร์ดมือถือ:\n- **ส่วนอัปโหลดรูปโปรไฟล์จัดวางกึ่งกลางสวยงาม**: กดที่รูปวงกลมหรือปุ่ม **เปลี่ยน / อัปโหลดรูปโปรไฟล์ทันที** เพื่อเลือกไฟล์ภาพจากเครื่องหรือสมาร์ตโฟน ระบบจะปรับขนาดและบีบอัดเป็น WebP ให้อัตโนมัติ (เมื่อกรอกรหัสผ่านปัจจุบันยืนยันในฟอร์มด้านล่าง)\n- **ขยายดูรูปขนาดใหญ่ (Avatar Lightbox)**: คลิก/แตะที่รูปโปรไฟล์บนแถบหัวเว็บหรือการ์ดผู้ใช้เพื่อเปิดดูภาพขยายพร้อมชื่อ-นามสกุลและบทบาท\n- **แก้ไขชื่อ นามสกุล ชื่อเล่น และรหัสผ่าน**: ชื่อเล่นจะถูกนำไปแสดงในรายงานย่อ 7 วัน ส่วนรหัสผ่านใหม่จะเข้ารหัสด้วยมาตรฐาน Argon2id"
        },
        {
          "id": "prof-s2",
          "title": "ลงทะเบียนและจัดการ Passkey (Face ID / Touch ID) และผูกบัญชีภายนอก (PC & Mobile)",
          "detail": "ภายในหน้าต่าง **แก้ไขข้อมูลผู้ใช้** (ทั้งบนคอมพิวเตอร์และมือถือ) มีแผงความปลอดภัยสมัยใหม่ครบถ้วน:\n- **Passkey (Face ID / Touch ID)**: กดปุ่ม **+ เพิ่ม Passkey** เพื่อลงทะเบียน iPhone, iPad, Android, Mac หรือ Windows ของคุณ สามารถตั้งชื่ออุปกรณ์ใหม่ (ปุ่มรูปดินสอ) ดูวันเวลาที่ใช้งานล่าสุด หรือลบอุปกรณ์ที่ไม่ได้ใช้แล้วออกได้\n- **บัญชีภายนอกที่ผูก**: แตะไอคอน **Google, LINE, Facebook หรือ GitHub** เพื่อเชื่อมโยงหรือยกเลิกการผูกบัญชีกับผู้ใช้ปัจจุบัน สำหรับใช้กดเข้าสู่ระบบในครั้งถัดไปได้ทันที"
        },
        {
          "id": "prof-s3",
          "title": "เปิดศูนย์แจ้งเตือน Web Push, ตั้งค่า Google Authenticator (2FA) และกู้คืนรหัส OTP",
          "detail": "- **ศูนย์แจ้งเตือนส่วนกลาง (ปุ่มกระดิ่งด้านขวาบน)**: ตรวจดูวาระงานใหม่ งานใกล้เริ่ม งานที่เลื่อน/ยกเลิก และสรุปลา/ไปราชการ โดยสถานะการอ่านจะจดจำแยกเฉพาะบัญชี และสามารถเปิดรับแจ้งเตือน **Web Push Notification** บนเบราว์เซอร์และมือถือได้\n- **ยืนยันตัวตน 2 ชั้น (Google Authenticator 2FA)**: กดปุ่ม **ตั้งค่า 2FA** ในหน้าโปรไฟล์เพื่อสแกน QR Code ผูกแอปและเก็บรหัสสำรองแบบใช้ครั้งเดียว 8 ชุด\n- **กู้คืนรหัสผ่านด้วย OTP**: กด **ลืมรหัสผ่าน?** บนหน้าเข้าสู่ระบบทั้งคอมพิวเตอร์และมือถือ ทำตาม 3 ขั้นตอน: **1. ระบุอีเมล → 2. กรอกรหัส OTP 6 หลัก (อายุ 10 นาที) → 3. ตั้งรหัสผ่านใหม่**",
          "warning": "ไม่ควรใช้รหัสผ่านซ้ำกับบริการอื่น ควรเก็บรหัสสำรอง 2FA 8 ชุดไว้ในที่ปลอดภัย และกด **ออกจากระบบ** ทุกครั้งเมื่อใช้งานบนเครื่องส่วนกลาง"
        },
        {
          "id": "prof-s4",
          "title": "ใช้งานโหมดมือถือ: ปุ่มดึงเมนูเลื่อน Auto-Snap, ป้ายไฟ 5 ระดับ และ PWA",
          "detail": "บนหน้าจอมือถือทุกหน้าจะมี **ปุ่มดึงเมนูสไลด์ขอบจอเพียงปุ่มเดียว** ที่ฝั่งขวาของหน้าจอเพื่อความคล่องตัวในการใช้งานมือเดียว:\n- **แตะหนึ่งครั้ง**: เพื่อเปิด **ลิ้นชักเมนูหลัก** ที่แสดงเฉพาะเมนูตามสิทธิ์ของคุณ พร้อมข้อมูลโปรไฟล์ กระดิ่งแจ้งเตือน และปุ่มออกจากระบบ\n- **กดค้างแล้วลาก**: เลื่อนตำแหน่งขึ้น-ลงหรือย้ายข้ามไปฝั่งซ้ายหรือขวาของหน้าจอ ระบบจะดูดติดขอบ (Auto-Snap) และจำตำแหน่งไว้ให้อัตโนมัติ\n- **ป้ายเวลาคู่ป้ายนับถอยหลังไฟเตือน 5 ระดับ**: ป้ายเวลาและป้ายสถานะมีความสูงเท่ากันทุกการ์ด โดยยิ่งใกล้เวลาเริ่มงาน ป้ายนับถอยหลังจะเปลี่ยนระดับความเข้มของสีเตือนชัดเจนขึ้นตามลำดับ\n- **รองรับ PWA (โหมดแอปและออฟไลน์)**: เพิ่มลงหน้าจอหลักเพื่อเปิดใช้งานเต็มจอและดูข้อมูลล่าสุดขณะออฟไลน์ได้"
        }
      ],
      "ui_symbols": [
        {
          "id": "sym-passkey",
          "icon_class": "bi-person-bounding-box",
          "color": "#0ea5e9",
          "label": "Passkey (Face ID / Touch ID)",
          "meaning": "ลงทะเบียน เปลี่ยนชื่อ และลบอุปกรณ์ Passkey สำหรับเข้าสู่ระบบด้วยใบหน้าหรือลายนิ้วมือ"
        },
        {
          "id": "sym-social-link",
          "icon_class": "bi-link-45deg",
          "color": "#16a34a",
          "label": "บัญชีภายนอกที่ผูก (OAuth)",
          "meaning": "เชื่อมโยงบัญชี Google, LINE, Facebook หรือ GitHub เพื่อเข้าสู่ระบบในคลิกเดียว"
        },
        {
          "id": "sym-avatar",
          "icon_class": "bi-person-circle",
          "color": "#1e6fd9",
          "label": "รูปโปรไฟล์ WebP & Lightbox",
          "meaning": "อัปโหลดรูปโปรไฟล์บีบอัด WebP อัตโนมัติและกดขยายดูรูปขนาดใหญ่ได้ทุกหน้า"
        },
        {
          "id": "sym-bell",
          "icon_class": "bi-bell-fill",
          "color": "#f59e0b",
          "label": "ศูนย์แจ้งเตือน & Web Push",
          "meaning": "ดูแจ้งเตือนวาระงานใหม่ งานใกล้เริ่ม และสถานะกำลังพลแบบเรียลไทม์"
        },
        {
          "id": "sym-drawer",
          "icon_class": "bi-layout-sidebar-reverse",
          "color": "#0d9488",
          "label": "ปุ่มดึงเมนูมือถือ (Auto-Snap Edge Tab)",
          "meaning": "แตะเปิดเมนูทั้งหมด หรือลากเลื่อนขึ้น-ลงและย้ายฝั่งซ้าย-ขวาได้อัตโนมัติ"
        },
        {
          "id": "sym-totp",
          "icon_class": "bi-qr-code-scan",
          "color": "#10b981",
          "label": "ยืนยันตัวตน 2 ชั้น (Google Authenticator)",
          "meaning": "ผูกแอป OTP 6 หลักและรหัสสำรอง 8 ชุดเพื่อยกระดับความปลอดภัยของบัญชี"
        }
      ],
      "screenshots": [
        {
          "id": "ss-profile-edit-pc",
          "title": "หน้าต่างแก้ไขข้อมูลผู้ใช้ รูปโปรไฟล์ 2FA โซเชียล และ Passkey (คอมพิวเตอร์)",
          "caption": "รูปแบบใหม่ที่จัดวางส่วนอัปโหลดรูปโปรไฟล์ 2FA บัญชีภายนอกที่ผูก และรายการอุปกรณ์ Passkey (Face ID) อย่างเป็นระเบียบ",
          "image_url": "/images/manual/ch02_profile_edit.webp",
          "source_route": "/dashboard?open_profile=1",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "pe1",
              "num": 1,
              "x": 50,
              "y": 21,
              "title": "ส่วนเปลี่ยน / อัปโหลดรูปโปรไฟล์ทันที",
              "detail": "จัดวางกึ่งกลางเรียบร้อย กดเลือกรูปเพื่ออัปโหลดและแปลงเป็น WebP อัตโนมัติ"
            },
            {
              "id": "pe2",
              "num": 2,
              "x": 63,
              "y": 60,
              "title": "ปุ่มตั้งค่า Google Authenticator (2FA)",
              "detail": "เปิดหน้าต่างสแกน QR Code ผูก 2FA และรับรหัสสำรอง 8 ชุด"
            },
            {
              "id": "pe3",
              "num": 3,
              "x": 63,
              "y": 66,
              "title": "บัญชีภายนอกที่ผูก (Google / LINE / Facebook / GitHub)",
              "detail": "คลิกไอคอนเพื่อเชื่อมโยงหรือยกเลิกการผูกบัญชีโซเชียลสำหรับการเข้าสู่ระบบ"
            },
            {
              "id": "pe4",
              "num": 4,
              "x": 52,
              "y": 78,
              "title": "แผง Passkey (Face ID) & อุปกรณ์ที่ลงทะเบียน",
              "detail": "กด + เพิ่ม Passkey เพื่อลงทะเบียนอุปกรณ์ หรือกดแก้ไขชื่อและลบอุปกรณ์เดิม"
            }
          ]
        },
        {
          "id": "ss-profile-edit-mobile",
          "title": "หน้าต่างแก้ไขโปรไฟล์ Passkey และบัญชีโซเชียล (มุมมองมือถือ)",
          "caption": "จัดวางสัดส่วนสวยงามเหมาะกับหน้าจอมือถือ ทั้งส่วนรูปโปรไฟล์ ตั้งค่า 2FA เชื่อมโยงโซเชียล และรายการ Passkey",
          "image_url": "/images/manual/ch02_profile_edit_mobile.webp",
          "source_route": "/m_dashboard?open_profile=1",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "pem1",
              "num": 1,
              "x": 50,
              "y": 25,
              "title": "ส่วนรูปโปรไฟล์และการอัปโหลดทันที",
              "detail": "แตะเพื่อเลือกรูปจากคลังภาพหรือถ่ายภาพใหม่บนสมาร์ตโฟน"
            },
            {
              "id": "pem2",
              "num": 2,
              "x": 70,
              "y": 67,
              "title": "ปุ่มตั้งค่า 2FA และไอคอนบัญชีภายนอก",
              "detail": "จัดการ Google Authenticator และบัญชี Google/LINE/Facebook/GitHub"
            },
            {
              "id": "pem3",
              "num": 3,
              "x": 50,
              "y": 87,
              "title": "เพิ่มและจัดการ Passkey (Face ID) บนมือถือ",
              "detail": "ลงทะเบียน Face ID / Touch ID ของเครื่องที่ใช้งานอยู่ได้ทันที"
            }
          ]
        },
        {
          "id": "ss-mobile-home",
          "title": "หน้าจอมือถือ ปฏิทินย่อ และปุ่มดึงเมนูสไลด์ Auto-Snap",
          "caption": "หน้าจอสมาร์ตโฟนแสดงโปรไฟล์ ธีม ปุ่มดึงเมนูแบบลากย้ายซ้าย-ขวาได้ ปฏิทินย่อ และแท็บวาระงาน/ชุดพิธี/สถิติ",
          "image_url": "/images/manual/ch02_mobile.webp",
          "source_route": "/mobile",
          "viewport": "mobile",
          "diagram_key": "profile_mobile",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "m1",
              "num": 1,
              "x": 74,
              "y": 4,
              "title": "ปุ่มโปรไฟล์บัญชีผู้ใช้ & 2FA",
              "detail": "แสดงชื่อ รูปโปรไฟล์ และปุ่มลัดไปยังแดชบอร์ดหรือหน้าต่างแก้ไขโปรไฟล์"
            },
            {
              "id": "m2",
              "num": 2,
              "x": 94,
              "y": 4,
              "title": "ปุ่มสลับธีม Light / Dark / Auto",
              "detail": "เปลี่ยนโหมดสีหน้าจอบนมือถือได้ทันที"
            },
            {
              "id": "m3",
              "num": 3,
              "x": 95,
              "y": 30,
              "title": "ปุ่มดึงเมนูสไลด์ (Auto-Snap Edge Tab)",
              "detail": "แตะเพื่อเปิดลิ้นชักเมนูทั้งหมด หรือกดค้างลากเลื่อนขึ้น-ลง/ย้ายฝั่งซ้าย-ขวาได้"
            },
            {
              "id": "m4",
              "num": 4,
              "x": 48,
              "y": 35,
              "title": "ปฏิทินมือถือ & วันหยุดราชการ",
              "detail": "แตะวันที่เพื่อกรองดูวาระงานเฉพาะวันนั้นได้อย่างรวดเร็ว"
            },
            {
              "id": "m5",
              "num": 5,
              "x": 48,
              "y": 82,
              "title": "แท็บวาระงาน / ชุดพิธี / สถิติ",
              "detail": "สลับดูรายการงาน ข้อมูลชุดเวร และกราฟสถิติบนมือถือ"
            }
          ]
        },
        {
          "id": "ss-mobile-drawer",
          "title": "ลิ้นชักเมนูหลักแบบสไลด์ (มุมมองมือถือ)",
          "caption": "เมื่อแตะปุ่มดึงเมนูสไลด์ขอบจอด้านข้าง จะเปิดลิ้นชักเมนูทั้งหมดตามสิทธิ์ พร้อมข้อมูลบัญชีผู้ใช้และทางลัดแก้ไขโปรไฟล์",
          "image_url": "/images/manual/ch02_mobile_drawer.webp",
          "source_route": "/mobile",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "md1",
              "num": 1,
              "x": 50,
              "y": 12,
              "title": "ข้อมูลบัญชีและปุ่มแก้ไขโปรไฟล์",
              "detail": "แสดงรูปโปรไฟล์ ชื่อผู้ใช้ บทบาท และปุ่มลัดจัดการบัญชี"
            },
            {
              "id": "md2",
              "num": 2,
              "x": 50,
              "y": 38,
              "title": "กลุ่มเมนูงานหลักและวาระงาน",
              "detail": "เข้าถึงหน้าแรก แดชบอร์ด จัดการวาระงาน วาระที่ผ่านมา และถังขยะ"
            },
            {
              "id": "md3",
              "num": 3,
              "x": 50,
              "y": 66,
              "title": "กลุ่มมุมมองและรายงาน",
              "detail": "สลับไปหน้าจอแสดงผล ปฏิทิน มุมมองการ์ด และรายงานราชการได้ทันที"
            }
          ]
        },
        {
          "id": "ss-forgot-password",
          "title": "หน้ากู้คืนรหัสผ่านด้วยรหัส OTP ทางอีเมล (มุมมองคอมพิวเตอร์)",
          "caption": "รูปแบบสะอาดตาพร้อมสัญลักษณ์ Email และขั้นตอนการขอรับรหัส OTP 6 หลักเพื่อตั้งรหัสผ่านใหม่ด้วยตนเอง",
          "image_url": "/images/manual/ch02_forgot_password.webp",
          "source_route": "/forgot_password",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "fp1",
              "num": 1,
              "x": 50,
              "y": 24,
              "title": "หัวข้อและขั้นตอนการกู้คืนรหัสผ่าน",
              "detail": "1. ระบุอีเมล → 2. กรอกรหัส OTP 6 หลัก → 3. เปลี่ยนรหัสผ่านสำเร็จ"
            },
            {
              "id": "fp2",
              "num": 2,
              "x": 50,
              "y": 58,
              "title": "ช่องกรอกอีเมลที่ลงทะเบียนไว้",
              "detail": "ต้องตรงกับอีเมลที่บันทึกอยู่ในบัญชีผู้ใช้งานของระบบ"
            },
            {
              "id": "fp3",
              "num": 3,
              "x": 50,
              "y": 67,
              "title": "ปุ่มส่งรหัส OTP ทางอีเมล",
              "detail": "ส่งอีเมลรหัสยืนยัน (มีอายุ 10 นาที) ผ่านเซิร์ฟเวอร์ SMTP"
            }
          ]
        },
        {
          "id": "ss-forgot-password-mobile",
          "title": "หน้ากู้คืนรหัสผ่านผ่านอีเมล (มุมมองมือถือ)",
          "caption": "รองรับการกรอกอีเมล ยืนยันรหัส OTP 6 หลัก และตั้งรหัสผ่านใหม่ได้สะดวกบนสมาร์ตโฟน",
          "image_url": "/images/manual/ch02_forgot_password_mobile.webp",
          "source_route": "/forgot_password",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": []
        }
      ],
      "notes": "ระบบมีตัวนับเวลาขาดการติดต่อ (ค่าเริ่มต้น 120 นาที ปรับแต่งได้ในหน้าตั้งค่าระบบ) และหากผู้ดูแลเปิดบังคับใช้นโยบาย 2FA สำหรับบทบาทของคุณ ระบบจะพาเข้าสู่ขั้นตอนสแกน QR Code เพื่อผูก Google Authenticator ในการเข้าสู่ระบบครั้งถัดไป",
      "updated_at": nowStr,
      "updated_by": "ระบบอัตโนมัติ (อัปเดต PC & Mobile v3.14)"
    },
    {
      "id": "ch-dashboard-stats",
      "order": 3,
      "slug": "dashboard-and-stats",
      "title": "3. แดชบอร์ดภาพรวม สถิติ สถานะเซิร์ฟเวอร์ Reboot และหน้าจอแสดงผลภายใน",
      "subtitle": "ติดตาม KPI กราฟแนวโน้ม ตรวจสุขภาพเซิร์ฟเวอร์ AlmaLinux ทดสอบ Google Drive ล้าง Cache รีสตาร์ทแอป/Reboot เซิร์ฟเวอร์ และดูบอร์ดภายใน",
      "icon": "bi-speedometer2",
      "category": "schedule_ops",
      "audience": "permission",
      "required_permissions": [
        "view_dashboard",
        "view_stats",
        "view_server_status",
        "view_private_live_board"
      ],
      "summary": "สำหรับผู้ใช้งานที่มีสิทธิ์เข้าแดชบอร์ด ดูสถิติ ตรวจสถานะเซิร์ฟเวอร์ หรือดูบอร์ดวาระงานภายใน ทั้งบน **แดชบอร์ดคอมพิวเตอร์** และ **แดชบอร์ดมือถือ** รูปแบบจัดวางใหม่ที่เป็นระเบียบ อ่านง่าย พร้อมเกจ KPI, กราฟแนวโน้ม, แผงสุขภาพบริการ (MySQL, Google Calendar, Google Drive, LINE, Web Push, SMTP, GitHub Sync, Cache & Sessions), เครื่องมือ **ทดสอบ Drive**, **ล้าง Cache ระบบ**, **รีสตาร์ท Node.js / Passenger** หรือ **Reboot เซิร์ฟเวอร์ AlmaLinux** พร้อมตัวนับถอยหลังเช็กสถานะอัตโนมัติ และกระดานวาระงานภายในสำหรับเจ้าหน้าที่",
      "route_link": "/dashboard",
      "route_label": "เปิดแดชบอร์ดภาพรวม",
      "enabled": true,
      "steps": [
        {
          "id": "dash-s1",
          "title": "อ่านตัวชี้วัด KPI และภาพรวมวาระงานบนแดชบอร์ด (PC & Mobile)",
          "detail": "- **บนคอมพิวเตอร์ (PC)**: ส่วนบนแสดงการ์ดต้อนรับและปุ่มทางลัดด่วน (**+ เพิ่มนัดหมาย**, **จัดการนัดหมาย**, **หน้าจอแสดงผล**, **พิมพ์วาระงาน**) ถัดลงมาเป็นกรอบ **ภาพรวมวาระงาน** แบบกราฟและเกจ 4 ด้าน (**กำลังดำเนินการ**, **เสร็จสิ้นวันนี้**, **รอดำเนินการ**, **งานที่ผ่านมา**) พร้อมเปอร์เซ็นต์ความคืบหน้าและปุ่มดูรายละเอียด\n- **บนมือถือ (Mobile)**: การ์ดต้อนรับแสดงรูปโปรไฟล์ บทบาท และปุ่มแก้ไขโปรไฟล์ทันที ตามด้วยการ์ดสรุปตัวเลขและกราฟขนาดกะทัดรัด 2 คอลัมน์ (**วาระเดือนนี้**, **วาระปีนี้**, **ลา/ไปราชการ**, **ในจังหวัด/นอกจังหวัด**) และชุดปุ่มทางลัดขนาดใหญ่"
        },
        {
          "id": "dash-s2",
          "title": "ติดตามสถานะกำลังพล สถิติ และสุขภาพเซิร์ฟเวอร์กับบริการเชื่อมต่อ (PC & Mobile)",
          "detail": "ใน **แดชบอร์ดคอมพิวเตอร์** และ **แดชบอร์ดมือถือ** ได้จัดวางแผง **สถานะเซิร์ฟเวอร์ & บริการระบบ** ไว้อย่างเป็นระเบียบทั้งสองอุปกรณ์:\n- **ทรัพยากรเครื่องและเครือข่าย**: ดู CPU, RAM, พื้นที่จัดเก็บ, เวอร์ชัน Node.js Runtime, Uptime และกราฟ Bandwidth Upload/Download/Ping แบบเรียลไทม์\n- **แผงสถานะ 8 บริการหลัก**: ตรวจสอบ **ฐานข้อมูล MySQL** (จำนวนวาระ/บุคลากร), **Google Calendar** (ยอดซิงค์), **Google Drive Backup**, **LINE Messaging**, **Web Push**, **SMTP Email**, **GitHub Sync** และ **Cache & Sessions** ได้ในหน้าเดียว\n- แตะที่ไทล์บริการบนคอมพิวเตอร์หรือมือถือเพื่อเปิดหน้าต่างรายละเอียดทางเทคนิคเพิ่มเติม"
        },
        {
          "id": "dash-s3",
          "title": "ทดสอบ Google Drive, ล้าง Cache, รีสตาร์ทแอป และ Reboot เซิร์ฟเวอร์ AlmaLinux",
          "detail": "ด้านล่างสุดของแผงสถานะเซิร์ฟเวอร์ (ทั้งบน PC และปุ่ม 3 ปุ่มเรียงเป็นระเบียบบน Mobile) มีปุ่มปฏิบัติการด่วนสำหรับผู้มีสิทธิ์:\n- **ทดสอบ Google Drive**: ตรวจสอบการเชื่อมต่อ OAuth และโฟลเดอร์สำรองบนคลาวด์ทันที\n- **ล้าง Cache ระบบ**: ล้างหน่วยความจำ Cache บนเซิร์ฟเวอร์และเบราว์เซอร์โดย **คงสถานะการเข้าสู่ระบบ (Session) ไว้ครบถ้วน**\n- **Reboot เซิร์ฟเวอร์ / รีสตาร์ท Node.js**: เมื่อกดปุ่ม **Reboot เซิร์ฟเวอร์** (สำหรับผู้ดูแลระบบ) และยืนยัน ระบบจะสั่งรีบูตเซิร์ฟเวอร์ AlmaLinux พร้อมแสดงหน้าต่างนับถอยหลังและตรวจเช็กสัญญาณสุขภาพเซิร์ฟเวอร์โดยอัตโนมัติจนกว่าจะกลับมาออนไลน์ (หากระบบยังไม่ได้อนุญาตสิทธิ์รีบูตใน sudoers จะมีตัวช่วยแนะนำคำสั่งตั้งค่า `NOPASSWD` หรือปุ่ม **รีสตาร์ท Node.js / Passenger** ทดแทนได้ทันที)",
          "warning": "การสั่ง Reboot เซิร์ฟเวอร์ AlmaLinux จะทำให้เว็บไซต์หยุดให้บริการชั่วคราวประมาณ 1–2 นาที ควรตรวจสอบว่าไม่มีผู้ใช้กำลังบันทึกไฟล์หรือสำรองข้อมูลขนาดใหญ่อยู่ในขณะนั้น"
        },
        {
          "id": "dash-s4",
          "title": "ดูกระดานวาระงานภายในบนหน้าจอแสดงผลสำหรับเจ้าหน้าที่",
          "detail": "เมื่อผู้ใช้งานที่เข้าสู่ระบบและมีสิทธิ์ดูบอร์ดภายในเปิด **หน้าจอแสดงผลวาระงาน** ระบบจะอัปเกรดเป็น **กระดานวาระงานภายในสำหรับเจ้าหน้าที่** โดยแสดงวาระงานทั้งหมดรวมถึงรายการที่ติดป้าย `[ลับ]` / `[ภายใน]`, เบอร์ติดต่อผู้ประสานงาน, ไฟล์แนบ และกระดิ่งแจ้งเตือนด้านบน\n- สามารถกดปุ่ม **โหมดจอทีวี** หรือ **แชร์ตาราง** เพื่อส่งลิงก์สาธารณะที่กรองรายการภายในออกให้อัตโนมัติ"
        }
      ],
      "ui_symbols": [
        {
          "id": "sym-dash",
          "icon_class": "bi-speedometer2",
          "color": "#1e6fd9",
          "label": "แดชบอร์ดภาพรวม (PC & Mobile)",
          "meaning": "หน้าแสดงเกจ KPI กราฟแนวโน้ม วาระงานวันนี้ และความพร้อมกำลังพล"
        },
        {
          "id": "sym-reboot",
          "icon_class": "bi-power",
          "color": "#dc2626",
          "label": "Reboot เซิร์ฟเวอร์ / รีสตาร์ทแอป",
          "meaning": "สั่งรีบูตเครื่อง AlmaLinux หรือรีสตาร์ท Node.js/Passenger พร้อมนับถอยหลังรอออนไลน์อัตโนมัติ"
        },
        {
          "id": "sym-cache-clear",
          "icon_class": "bi-arrow-clockwise",
          "color": "#10b981",
          "label": "ล้าง Cache ระบบ",
          "meaning": "เคลียร์แคชข้อมูลเพื่อรีเฟรชหน้าเว็บให้เป็นปัจจุบันโดยไม่ทำให้ Session หลุด"
        },
        {
          "id": "sym-private",
          "icon_class": "bi-eye-slash-fill",
          "color": "#7c3aed",
          "label": "วาระงานภายใน / ลับ",
          "badge_text": "[ภายใน]",
          "meaning": "แสดงเฉพาะเจ้าหน้าที่ที่มีสิทธิ์ดูบอร์ดภายใน ไม่เปิดเผยสู่หน้าสาธารณะ"
        }
      ],
      "screenshots": [
        {
          "id": "ss-dashboard",
          "title": "แดชบอร์ดภาพรวมระบบและกราฟ KPI (มุมมองคอมพิวเตอร์)",
          "caption": "จัดวางใหม่เรียบร้อย แสดงปุ่มทางลัดด่วน และตัวชี้วัด KPI 4 ด้านแบบเกจและกราฟเส้นพร้อมเปอร์เซ็นต์",
          "image_url": "/images/manual/ch03_dashboard.webp",
          "source_route": "/dashboard",
          "viewport": "desktop",
          "diagram_key": "dashboard_stats",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "d1",
              "num": 1,
              "x": 84,
              "y": 5,
              "title": "กระดิ่งแจ้งเตือน & โปรไฟล์ผู้ใช้",
              "detail": "เปิดศูนย์แจ้งเตือนส่วนกลาง เมนูโปรไฟล์ 2FA และปุ่มสลับธีม"
            },
            {
              "id": "d2",
              "num": 2,
              "x": 78,
              "y": 23,
              "title": "ปุ่มทางลัดปฏิบัติการด่วน",
              "detail": "เปิดฟอร์มเพิ่มนัดหมาย จัดการนัดหมาย หน้าจอแสดงผล หรือพิมพ์วาระงาน"
            },
            {
              "id": "d3",
              "num": 3,
              "x": 48,
              "y": 56,
              "title": "การ์ดเกจ & กราฟ KPI 4 ด้าน",
              "detail": "สรุปกำลังดำเนินการ เสร็จสิ้นวันนี้ รอดำเนินการ และงานที่ผ่านมาแบบเรียลไทม์"
            }
          ]
        },
        {
          "id": "ss-dashboard-system",
          "title": "แผงสถานะเซิร์ฟเวอร์ บริการ 8 ระบบ ล้าง Cache และ Reboot (คอมพิวเตอร์)",
          "caption": "แสดง Bandwidth เครือข่าย สถานะ MySQL, Google Calendar, Drive, LINE, Push, SMTP, GitHub, Cache และปุ่ม Reboot เซิร์ฟเวอร์",
          "image_url": "/images/manual/ch03_dashboard_system.webp",
          "source_route": "/dashboard",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "dsy1",
              "num": 1,
              "x": 50,
              "y": 33,
              "title": "กราฟ Bandwidth & Latency เครือข่าย",
              "detail": "ติดตามความเร็ว Upload/Download และค่า Ping แบบเรียลไทม์"
            },
            {
              "id": "dsy2",
              "num": 2,
              "x": 50,
              "y": 68,
              "title": "การ์ดสถานะ 8 บริการเชื่อมต่อหลัก",
              "detail": "ตรวจสอบสถานะ MySQL, Google Calendar, Drive, LINE, Web Push, SMTP, GitHub และ Cache"
            },
            {
              "id": "dsy3",
              "num": 3,
              "x": 80,
              "y": 94,
              "title": "ปุ่มทดสอบ Drive, ล้าง Cache และ Reboot เซิร์ฟเวอร์",
              "detail": "ทดสอบการเชื่อมต่อคลาวด์ เคลียร์แคชโดยไม่หลุด Session หรือสั่ง Reboot เซิร์ฟเวอร์ AlmaLinux"
            }
          ]
        },
        {
          "id": "ss-dashboard-mobile",
          "title": "แดชบอร์ดภาพรวมและสถิติ (มุมมองมือถือ)",
          "caption": "การ์ดต้อนรับพร้อมปุ่มแก้ไขโปรไฟล์ กราฟสรุปรายเดือน/ปี กำลังพล และทางลัดขนาดใหญ่จัดวางเป็นระเบียบ",
          "image_url": "/images/manual/ch03_dashboard_mobile.webp",
          "source_route": "/m_dashboard",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "dm1",
              "num": 1,
              "x": 87,
              "y": 14,
              "title": "ปุ่มแก้ไขโปรไฟล์บนแดชบอร์ดมือถือ",
              "detail": "แตะเพื่อเปิดหน้าต่างแก้ไขโปรไฟล์ รูปภาพ 2FA โซเชียล และ Passkey"
            },
            {
              "id": "dm2",
              "num": 2,
              "x": 50,
              "y": 46,
              "title": "การ์ด KPI และกราฟสรุป 2 คอลัมน์",
              "detail": "ติดตามวาระเดือนนี้ วาระปีนี้ ผู้ลา/ไปราชการ และสัดส่วนพื้นที่ปฏิบัติงาน"
            },
            {
              "id": "dm3",
              "num": 3,
              "x": 50,
              "y": 80,
              "title": "ชุดปุ่มทางลัดเมนูมือถือ",
              "detail": "กดสลับไปปฏิทินมือถือ จัดการวาระงาน หน้าจอแสดงผล และประวัติระบบทันที"
            }
          ]
        },
        {
          "id": "ss-dashboard-system-mobile",
          "title": "สถานะบริการเชื่อมต่อ ปุ่มล้าง Cache และ Reboot เซิร์ฟเวอร์ (มุมมองมือถือ)",
          "caption": "จัดวางการ์ดสถานะบริการ 8 ระบบ และปุ่ม ทดสอบ Drive / ล้าง Cache / Reboot เซิร์ฟเวอร์ เต็มความกว้างกดง่ายบนมือถือ",
          "image_url": "/images/manual/ch03_dashboard_system_mobile.webp",
          "source_route": "/m_dashboard",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "dsm1",
              "num": 1,
              "x": 50,
              "y": 45,
              "title": "ไทล์สถานะ 8 บริการระบบบนมือถือ",
              "detail": "ตรวจสถานะ MySQL, Google Calendar, Drive, LINE, Push, SMTP, GitHub และ Cache"
            },
            {
              "id": "dsm2",
              "num": 2,
              "x": 50,
              "y": 91,
              "title": "ปุ่มทดสอบ Drive, ล้าง Cache และ Reboot เซิร์ฟเวอร์",
              "detail": "ปุ่มจัดวางเป็นระเบียบ กดใช้งานและติดตามผลนับถอยหลังรีบูตได้จากมือถือ"
            }
          ]
        },
        {
          "id": "ss-shows-private",
          "title": "กระดานวาระงานภายในสำหรับเจ้าหน้าที่ (Private Board)",
          "caption": "มุมมองหน้าจอแสดงผลเมื่อเข้าสู่ระบบด้วยสิทธิ์ดูบอร์ดภายใน แสดงกระดิ่งแจ้งเตือน สถานะผู้ใช้ และวาระงานภายในครบถ้วน",
          "image_url": "/images/manual/ch03_shows_private.webp",
          "source_route": "/shows",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "sp1",
              "num": 1,
              "x": 83,
              "y": 4,
              "title": "กระดิ่งแจ้งเตือน & โปรไฟล์เจ้าหน้าที่",
              "detail": "แสดงสถานะบัญชีผู้ใช้ที่ล็อกอินและปุ่มแชร์ตารางบนแถบหัวเว็บ"
            },
            {
              "id": "sp2",
              "num": 2,
              "x": 87,
              "y": 16,
              "title": "นาฬิกาดิจิทัล & โหมดจอทีวี",
              "detail": "สลับเข้าสู่โหมดเต็มหน้าจอสำหรับห้องประชุมหรือศูนย์ปฏิบัติการ"
            },
            {
              "id": "sp3",
              "num": 3,
              "x": 32,
              "y": 36,
              "title": "รายการกำหนดการภายใน & ตัวนับเวลา",
              "detail": "แสดงวาระงานทั้งสาธารณะและภายในพร้อมเวลาเริ่มต้นขนาดใหญ่และตัวนับถอยหลัง"
            }
          ]
        }
      ],
      "notes": "หากผู้ใช้งานไม่มีสิทธิ์เข้าถึงกระดานภายใน ระบบจะซ่อนวาระงานที่ติดป้าย `[ลับ]` / `[ภายใน]` และสถานะลาส่วนตัวออกจากมุมมองปฏิทิน แดชบอร์ด และรายงานโดยอัตโนมัติ",
      "updated_at": nowStr,
      "updated_by": "ระบบอัตโนมัติ (อัปเดต PC & Mobile v3.14)"
    },
    {
      "id": "ch-manage-events",
      "order": 4,
      "slug": "manage-events-and-trash",
      "title": "4. การจัดการวาระงาน เพิ่ม แก้ไข เลื่อน ยกเลิก และถังขยะ",
      "subtitle": "ขั้นตอนการทำงานกับตารางวาระงานทั้ง PC และ Mobile คัดลอกงานเดิม ตรวจเวลาซ้ำ แนบไฟล์ กู้คืนจากถังขยะ และค้นหางานเก่า",
      "icon": "bi-calendar-plus-fill",
      "category": "schedule_ops",
      "audience": "permission",
      "required_permissions": [
        "view_manage_events",
        "create_event",
        "edit_event",
        "postpone_cancel_event",
        "delete_event",
        "send_line_event",
        "manage_trash",
        "restore_trash_event",
        "purge_trash_event",
        "view_old_events"
      ],
      "summary": "คู่มือปฏิบัติงานหลักสำหรับเจ้าหน้าที่จัดการนัดหมาย ทั้งบน **คอมพิวเตอร์ (PC)** และ **มือถือ (Mobile)** ตั้งแต่การค้นหาและจัดการในหน้าจัดการวาระงาน, การสร้างนัดหมายใหม่พร้อมตัวช่วยคัดลอกงานเดิม ตรวจเวลาชนกัน งานหลายวัน แปลงรูปเป็น WebP และซิงค์ข้อมูลไปราชการอัตโนมัติ, การแก้ไข/เลื่อน/ยกเลิก/ส่ง LINE รายงาน, การกู้คืนจากถังขยะ และการสืบค้นประวัติงานย้อนหลัง",
      "route_link": "/manage",
      "route_label": "เปิดหน้าจัดการวาระงาน",
      "enabled": true,
      "steps": [
        {
          "id": "ev-s1",
          "title": "ตรวจสอบรายการวาระงานที่กำลังจะมาถึง (PC & Mobile)",
          "detail": "- **บนคอมพิวเตอร์ (PC)**: เปิด **หน้าจัดการวาระงาน** เพื่อดูตารางรายการวาระงานทั้งหมดที่กำลังจะมาถึง กรองตามสถานะ **ทั้งหมด / ปกติ / เลื่อน / ยกเลิก** หรือค้นหาด้วยชื่อเรื่อง สถานที่ หน่วยงาน ผู้ปฏิบัติ หรือชื่อผู้บันทึก\n- **บนมือถือ (Mobile)**: เปิด **หน้าจัดการวาระงานบนมือถือ** จากลิ้นชักเมนูหรือแดชบอร์ด แสดงเป็นการ์ดอ่านง่าย พร้อมปุ่ม **เพิ่มวาระ**, **วาระย้อนหลัง**, **ถังขยะ**, **แก้ไข** และ **ลบ** ที่กดสะดวกด้วยนิ้วเดียว"
        },
        {
          "id": "ev-s2",
          "title": "เพิ่มวาระงานใหม่ พร้อมคัดลอกงานเดิมและตรวจเวลาชน (PC & Mobile)",
          "detail": "กดปุ่ม **+ เพิ่มวาระงาน** (รองรับทั้งหน้าจอคอมพิวเตอร์และมือถือ) แล้วกรอกข้อมูลให้ครบตามขั้นตอน:\n- **คัดลอกข้อมูลจากงานที่มีอยู่**: เลือกงานเก่าที่เคยบันทึกไว้เพื่อนำรายละเอียดมาเติมฟอร์มอัตโนมัติ ลดเวลาพิมพ์ซ้ำ\n- **1. ข้อมูลพื้นฐาน**: ชื่อภารกิจ, ประเภทงาน, เลือกรูปแบบ **1 วัน หรือ มากกว่า 1 วัน (สร้างอัตโนมัติทุกวัน)**, วันที่, เวลาเริ่ม-สิ้นสุด (ตรวจสอบนัดหมายชนกันแบบเรียลไทม์), และสถานที่ (หากอยู่นอกจังหวัดระยองระบบเชื่อมโยงข้อมูลการไปราชการให้โดยอัตโนมัติ)\n- **2–4. ผู้รับผิดชอบ / การแต่งกาย / หน่วยงานและประธาน**: เลือกรายบุคคล กลุ่มฝ่าย หรือ **ชุดเวรพิธีการ** และกำหนด **วาระงานภายใน / ลับ** (`[ลับ]` / `[ภายใน]`)\n- **5. เอกสารแนบ**: แนบไฟล์ได้สูงสุด 20 ไฟล์ (PDF, Word, Excel, PowerPoint, รูปภาพ โดยรูปภาพจะถูกแปลงเป็น WebP อัตโนมัติ)",
          "tip": "บนคอมพิวเตอร์ แผงความคืบหน้าด้านขวาจะอัปเดตสถานะทั้ง 5 ส่วนแบบสดๆ ช่วยให้มั่นใจว่าข้อมูลครบถ้วนก่อนกด **บันทึกข้อมูล**"
        },
        {
          "id": "ev-s3",
          "title": "แก้ไขข้อมูล เลื่อนกำหนดการ ยกเลิก หรือส่งแจ้งเตือน LINE รายงาน",
          "detail": "กดปุ่ม **แก้ไข** ท้ายรายการในหน้าจัดการวาระงาน (ทั้ง PC และ Mobile) เพื่อปรับปรุงข้อมูล จัดการ/ลบไฟล์แนบเดิม ส่งแจ้งเตือน LINE เฉพาะวาระ หรือเปลี่ยนสถานะ:\n- **เลื่อนงาน**: ระบุวัน เวลา สถานที่ใหม่ ประธาน รายละเอียดเพิ่มเติม และแนบหนังสือแจ้งเลื่อน\n- **ยกเลิกงาน**: เปลี่ยนสถานะเป็นยกเลิกพร้อมเหตุผลและไฟล์คำสั่งยกเลิก (รายการจะยังคงปรากฏป้ายสีแดงให้ผู้เกี่ยวข้องรับทราบ)\n- **คืนสถานะปกติ**: กู้คืนสถานะกลับเป็นปกติเมื่อมีการยืนยันกำหนดการใหม่ ทุกการแก้ไขจะซิงค์ไปยัง **Google Calendar**, **Webhooks** และ **MySQL** อัตโนมัติ"
        },
        {
          "id": "ev-s4",
          "title": "ลบย้ายลงถังขยะ กู้คืน และสืบค้นงานที่ผ่านมา (PC & Mobile)",
          "detail": "เมื่อกดปุ่ม **ลบ** ในหน้าจัดการวาระงาน รายการจะถูกย้ายไปเก็บชั่วคราวที่ **หน้าถังขยะวาระงาน** โดยยังไม่ถูกลบถาวร\n- ผู้มีสิทธิ์จัดการถังขยะสามารถตรวจดูรายการ กด **กู้คืน** หรือสั่ง **ลบถาวร / ล้างถังขยะ** ได้\n- สำหรับวาระงานที่เลยเวลาสิ้นสุดแล้ว ระบบจะย้ายไปเก็บในหมวดประวัติย้อนหลังที่ **หน้าวาระงานที่ผ่านมา** (รองรับทั้งมุมมองคอมพิวเตอร์และมุมมองการ์ดบนมือถือ) ซึ่งค้นหาตามช่วงวันที่ สถานะ และเปิดดูไฟล์แนบย้อนหลังได้ตลอด",
          "warning": "การกด **ลบถาวร** หรือ **ลบทั้งหมดในถังขยะ** จะลบไฟล์แนบที่ไม่ได้ใช้งานร่วมกับงานอื่น และสั่งลบกิจกรรมที่ซิงค์ไว้บน Google Calendar ด้วย"
        }
      ],
      "ui_symbols": [
        {
          "id": "sym-add",
          "icon_class": "bi-plus-circle-fill",
          "color": "#10b981",
          "label": "เพิ่มวาระงาน",
          "meaning": "เปิดแบบฟอร์มสร้างนัดหมายใหม่ พร้อมตัวช่วยคัดลอกงานเดิมและแบบหลายวัน"
        },
        {
          "id": "sym-edit",
          "icon_class": "bi-pencil-square",
          "color": "#1e6fd9",
          "label": "แก้ไข / จัดการสถานะ",
          "meaning": "แก้ไขรายละเอียด จัดการไฟล์แนบ เลื่อน ยกเลิก หรือส่ง LINE วาระงาน"
        },
        {
          "id": "sym-postpone-btn",
          "icon_class": "bi-calendar2-range",
          "color": "#f59e0b",
          "label": "เลื่อนกำหนดการ",
          "meaning": "เปลี่ยนวันเวลาและสถานที่ใหม่โดยยังคงประวัติการเชื่อมโยงวาระเดิม"
        },
        {
          "id": "sym-cancel-btn",
          "icon_class": "bi-slash-circle",
          "color": "#ef4444",
          "label": "ยกเลิกวาระงาน",
          "meaning": "เปลี่ยนสถานะเป็นยกเลิกพร้อมระบุเหตุผลหรือหนังสือสั่งการ"
        },
        {
          "id": "sym-trash-btn",
          "icon_class": "bi-trash3-fill",
          "color": "#dc2626",
          "label": "ถังขยะวาระงาน",
          "meaning": "ย้ายรายการลงถังขยะชั่วคราว หรือกู้คืนและลบถาวรในหน้าถังขยะ"
        },
        {
          "id": "sym-gcal-synced",
          "icon_class": "bi-google",
          "color": "#0ea5e9",
          "label": "ซิงค์ Google Calendar แล้ว",
          "meaning": "กิจกรรมนี้เชื่อมต่อและอัปเดตไปยัง Google Calendar เรียบร้อยแล้ว"
        }
      ],
      "screenshots": [
        {
          "id": "ss-manage-events",
          "title": "หน้าจัดการวาระงานและสรุปกำหนดการ (มุมมองคอมพิวเตอร์)",
          "caption": "ตารางจัดการวาระงานพร้อมช่องค้นหา ตัวกรองสถานะ ปุ่มถังขยะ ปุ่มวาระย้อนหลัง และปุ่มแก้ไข/ลบรายแถว",
          "image_url": "/images/manual/ch04_manage.webp",
          "source_route": "/manage",
          "viewport": "desktop",
          "diagram_key": "manage_events",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "me1",
              "num": 1,
              "x": 86,
              "y": 29,
              "title": "ปุ่มวาระย้อนหลัง & + เพิ่มวาระงาน",
              "detail": "เปิดดูงานที่ผ่านมาแล้ว หรือเปิดแบบฟอร์มเพิ่มวาระงานใหม่"
            },
            {
              "id": "me2",
              "num": 2,
              "x": 82,
              "y": 36,
              "title": "ช่องค้นหา & ตัวกรองสถานะ",
              "detail": "ค้นหาเรื่อง/สถานที่/ผู้บันทึก และสลับดูทั้งหมด / ปกติ / เลื่อน / ยกเลิก"
            },
            {
              "id": "me3",
              "num": 3,
              "x": 91,
              "y": 48,
              "title": "ชุดปุ่มแก้ไขและลบรายแถว",
              "detail": "กดแก้ไขเพื่อปรับข้อมูล/เลื่อน/ยกเลิก หรือกดลบเพื่อย้ายลงถังขยะ"
            }
          ]
        },
        {
          "id": "ss-manage-mobile",
          "title": "รายการจัดการวาระงาน (มุมมองมือถือ)",
          "caption": "การ์ดวาระงานสำหรับมือถือ แสดงเวลา ประเภทงาน สถานที่ ผู้บันทึก พร้อมปุ่มเพิ่ม แก้ไข ลบ และทางลัดเข้าถังขยะกับวาระย้อนหลัง",
          "image_url": "/images/manual/ch04_manage_mobile.webp",
          "source_route": "/m_manage",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "mmg1",
              "num": 1,
              "x": 65,
              "y": 14,
              "title": "ปุ่มถังขยะ, วาระย้อนหลัง และ + เพิ่มวาระ",
              "detail": "สลับเข้าดูรายการที่ลบ ดูประวัติงานเก่า หรือสร้างวาระใหม่ได้จากหัวหน้าจอ"
            },
            {
              "id": "mmg2",
              "num": 2,
              "x": 75,
              "y": 60,
              "title": "ปุ่มแก้ไขและลบในการ์ดงานบนมือถือ",
              "detail": "แตะแก้ไขเพื่อปรับข้อมูล/เลื่อน/ยกเลิก หรือลบย้ายลงถังขยะได้ทันที"
            }
          ]
        },
        {
          "id": "ss-add-event",
          "title": "แบบฟอร์มเพิ่มนัดหมายงานราชการ (มุมมองคอมพิวเตอร์)",
          "caption": "หน้าสร้างวาระงาน พร้อมตัวช่วยคัดลอกงานเดิม เลือกงาน 1 วัน/หลายวัน และแผงติดตามความคืบหน้า 5 ส่วนด้านขวา",
          "image_url": "/images/manual/ch04_addevent.webp",
          "source_route": "/addEvent",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "ae1",
              "num": 1,
              "x": 38,
              "y": 35,
              "title": "คัดลอกข้อมูลจากงานที่มีอยู่",
              "detail": "ค้นหางานเดิม ดูตัวอย่าง และกดคัดลอกลงฟอร์มเพื่อลดการกรอกซ้ำ"
            },
            {
              "id": "ae2",
              "num": 2,
              "x": 36,
              "y": 70,
              "title": "ส่วนที่ 1 ข้อมูลพื้นฐาน (1 วัน / หลายวัน)",
              "detail": "กรอกชื่อภารกิจ ประเภทงาน วันที่ ช่วงเวลา และตรวจเวลาชนกันอัตโนมัติ"
            },
            {
              "id": "ae3",
              "num": 3,
              "x": 86,
              "y": 55,
              "title": "แผงความคืบหน้า 5 ส่วน & ปุ่มบันทึก",
              "detail": "ตรวจสอบความครบถ้วนของข้อมูลทั้งหมดก่อนกดบันทึกเข้าสู่ระบบ"
            }
          ]
        },
        {
          "id": "ss-add-event-mobile",
          "title": "แบบฟอร์มเพิ่มวาระงาน (มุมมองมือถือ)",
          "caption": "กรอกข้อมูลนัดหมาย คัดลอกงานเดิม เลือกผู้รับผิดชอบ และแนบไฟล์จากสมาร์ตโฟนได้สะดวก",
          "image_url": "/images/manual/ch04_addevent_mobile.webp",
          "source_route": "/addEvent",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": []
        },
        {
          "id": "ss-edit-event",
          "title": "หน้าแก้ไข เลื่อนกำหนดการ ยกเลิก และจัดการไฟล์แนบ",
          "caption": "ปรับปรุงข้อมูลวาระงาน เลื่อนวันเวลา-สถานที่ ยกเลิก คืนสถานะปกติ หรือจัดการไฟล์แนบพร้อมซิงค์ Google Calendar",
          "image_url": "/images/manual/ch04_editevent.webp",
          "source_route": "/editEvent?id=1377",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "ee1",
              "num": 1,
              "x": 38,
              "y": 38,
              "title": "แถบเปลี่ยนสถานะ เลื่อน / ยกเลิก / คืนปกติ",
              "detail": "สั่งเลื่อนกำหนดการ ยกเลิกวาระงาน หรือคืนสถานะปกติได้ในคลิกเดียว"
            },
            {
              "id": "ee2",
              "num": 2,
              "x": 38,
              "y": 70,
              "title": "ฟอร์มแก้ไขรายละเอียดภารกิจและไฟล์แนบ",
              "detail": "แก้ไขหัวข้อ วันเวลา สถานที่ การแต่งกาย ผู้ปฏิบัติงาน และประธาน"
            },
            {
              "id": "ee3",
              "num": 3,
              "x": 86,
              "y": 60,
              "title": "สรุปข้อมูลนัดหมาย & ปุ่มบันทึกการแก้ไข",
              "detail": "ตรวจสอบความถูกต้องและกดบันทึกเพื่อซิงค์ MySQL และ Google Calendar"
            }
          ]
        },
        {
          "id": "ss-trash-events",
          "title": "หน้าถังขยะวาระงานสำหรับกู้คืนหรือลบถาวร",
          "caption": "พื้นที่พักข้อมูลวาระงานที่ถูกลบชั่วคราว ป้องกันการลบผิดพลาดโดยไม่ตั้งใจ",
          "image_url": "/images/manual/ch04_trash.webp",
          "source_route": "/trash",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "tr1",
              "num": 1,
              "x": 85,
              "y": 20,
              "title": "กลับหน้าจัดการ & ลบทั้งหมดในถังขยะ",
              "detail": "กลับหน้าจัดการวาระงาน หรือสั่งล้างถังขยะทั้งหมดเมื่อตรวจสอบเรียบร้อย"
            },
            {
              "id": "tr2",
              "num": 2,
              "x": 88,
              "y": 36,
              "title": "ช่องค้นหา & ตัวกรองสถานะในถังขยะ",
              "detail": "ค้นหาและคัดแยกงานปกติ/เลื่อน/ยกเลิกเพื่อกู้คืนหรือลบถาวรรายรายการ"
            }
          ]
        },
        {
          "id": "ss-old-events",
          "title": "หน้าประวัติวาระงานที่ผ่านมาแล้ว (มุมมองคอมพิวเตอร์)",
          "caption": "คลังข้อมูลย้อนหลังสำหรับสืบค้นงานที่เสร็จสิ้น เลื่อน หรือยกเลิก พร้อมค้นหาตามช่วงวันที่และเปิดดูไฟล์แนบเดิม",
          "image_url": "/images/manual/ch04_oldevents.webp",
          "source_route": "/old_events",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "oe1",
              "num": 1,
              "x": 50,
              "y": 36,
              "title": "ตัวกรองช่วงวันที่ คำค้นหา & สถานะ",
              "detail": "กำหนดวันที่เริ่มต้น-สิ้นสุดและสถานะเพื่อค้นหางานย้อนหลังได้อย่างแม่นยำ"
            },
            {
              "id": "oe2",
              "num": 2,
              "x": 86,
              "y": 74,
              "title": "ตารางประวัติ ไฟล์แนบ และสถานะ",
              "detail": "กดปุ่มดูไฟล์เพื่อเปิดหนังสือเชิญหรือเอกสารประกอบเดิม"
            }
          ]
        },
        {
          "id": "ss-old-events-mobile",
          "title": "ประวัติวาระงานที่ผ่านมา (มุมมองมือถือ)",
          "caption": "ค้นหาและเปิดดูข้อมูลวาระงานย้อนหลังได้สะดวกจากสมาร์ตโฟน",
          "image_url": "/images/manual/ch04_oldevents_mobile.webp",
          "source_route": "/m_old_events",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": []
        }
      ],
      "notes": "เมื่อมีการแก้ไขผู้รับผิดชอบในวาระงานที่เดินทางไปปฏิบัติราชการนอกจังหวัดระยอง ระบบจะอัปเดตข้อมูลการไปราชการของสมาชิกทุกคนในวาระงานนั้นให้สอดคล้องกันโดยอัตโนมัติ",
      "updated_at": nowStr,
      "updated_by": "ระบบอัตโนมัติ (อัปเดต PC & Mobile v3.14)"
    },
    {
      "id": "ch-reports-export",
      "order": 5,
      "slug": "reports-and-export",
      "title": "5. รายงานราชการ A4, รายงานย่อ 7 วัน (เพิ่มงานย่อย) และการส่งออก",
      "subtitle": "ออกรายงานสรุปวาระงานทั้งบนคอมพิวเตอร์และมือถือ แบบทางการ A4 หรือรายงานย่อ 7 วัน เพิ่มภารกิจย่อย บันทึก PDF/PNG และส่งออกปฏิทิน",
      "icon": "bi-printer-fill",
      "category": "reports_export",
      "audience": "permission",
      "required_permissions": [
        "view_report",
        "view_report_compact",
        "edit_compact_report",
        "export_report",
        "export_calendar"
      ],
      "summary": "ระบบจัดรูปแบบรายงานวาระงานให้พร้อมใช้ในงานสารบรรณและงานพิธีราชการทั้งบน **คอมพิวเตอร์ (PC)** และ **มือถือ (Mobile)** รองรับทั้งแบบ **เวอร์ชันเต็ม (A4 ทางการ)** และ **เวอร์ชันย่อ 7 วัน** ที่สามารถเพิ่ม/แก้ไข **ภารกิจย่อยหรือข้อความเพิ่มเติม** แยกรายวาระงานและซ่อนวันว่างได้ รวมถึงเครื่องมือสั่งพิมพ์ บันทึกเป็นไฟล์ PDF, รูปภาพ PNG รายวัน/ทั้งหมด และส่งออกไฟล์ปฏิทินมาตรฐานหรือไฟล์ตาราง Excel",
      "route_link": "/report",
      "route_label": "เปิดหน้ารายงานราชการ",
      "enabled": true,
      "steps": [
        {
          "id": "rep-s1",
          "title": "เลือกรูปแบบรายงาน: เวอร์ชันเต็ม (A4 ทางการ) หรือ เวอร์ชันย่อ 7 วัน",
          "detail": "เปิด **หน้ารายงานราชการ** แล้วกดสลับรูปแบบรายงานที่ต้องการ (บัญชีที่ถูกจำกัดเฉพาะรายงานย่อจะเข้าสู่เวอร์ชันย่อ 7 วันโดยตรง):\n- **เวอร์ชันเต็ม (A4 ทางการ)**: แสดงตารางรายงานทางการพร้อมตราหน่วยงาน วันเวลา เรื่อง ประธาน สถานที่ การแต่งกาย ผู้ปฏิบัติ/หน่วยงาน และสถานะ รองรับทั้งแนวตั้งและแนวนอน\n- **เวอร์ชันย่อ (แสดง 7 วัน)**: สรุปกำหนดการล่วงหน้า 7 วันหรือสัปดาห์นี้ (จันทร์–อาทิตย์) พร้อมปุ่ม **ซ่อนวันว่าง** และ **แคปรูปวันนี้** สำหรับส่งรายงานผู้บริหารได้ทันที"
        },
        {
          "id": "rep-s2",
          "title": "เพิ่มข้อมูลภารกิจย่อยในแต่ละวาระงานและกรองข้อมูล",
          "detail": "กำหนด **ตั้งแต่วันที่ – ถึงวันที่**, ชื่อหัวหน้าส่วนราชการ/ผู้บริหารบนหัวรายงาน, กรองตาม **หน่วยงาน**, **หมวดหมู่งาน** และ **สถานะ** แล้วกดกรองข้อมูล\n- ในโหมด **เวอร์ชันย่อ 7 วัน** ผู้ที่มีสิทธิ์แก้ไขรายงานย่อสามารถใช้แถบ **เพิ่มข้อมูลภารกิจย่อยในแต่ละวาระงาน** หรือปุ่ม `+ เพิ่มภารกิจย่อย` บนตารางเพื่อเติมเวลา การดำเนินการ และหมายเหตุย่อยเพิ่มเติมโดยไม่กระทบวาระงานหลัก"
        },
        {
          "id": "rep-s3",
          "title": "สั่งพิมพ์ A4 หรือส่งออกเป็น PDF / รูปภาพ PNG / ปฏิทินและตาราง Excel",
          "detail": "ผู้มีสิทธิ์ส่งออกรายงานสามารถใช้ปุ่มแถบด้านบนได้ทั้งบนคอมพิวเตอร์และมือถือ:\n- **พิมพ์วาระงาน (A4)**: เปิดหน้าต่างสั่งพิมพ์ของเบราว์เซอร์ที่จัดขอบกระดาษและหัวกระดาษให้พอดีหน้า A4\n- **ส่งออก PDF**: สร้างไฟล์ PDF พร้อมแนบหนังสือราชการ\n- **ส่งออกรูปภาพ (PNG)**: บันทึกเอกสารทั้งฉบับหรือกด **แคปรูปวันนี้** เป็นรูปภาพความคมชัดสูงสำหรับส่งเข้ากลุ่ม LINE\n- **ส่งออกปฏิทินและไฟล์ตาราง**: ดาวน์โหลดฟีดปฏิทินอัตโนมัติและไฟล์ตาราง CSV ที่เปิดภาษาไทยใน Excel ได้ถูกต้องไม่เพี้ยน",
          "tip": "ก่อนสั่งพิมพ์หรือส่งออก PDF แนะนำให้ตรวจสอบตัวอย่างหน้ากระดาษ A4 หรือตาราง 7 วันด้านล่างว่าช่วงวันที่และจำนวนรายการตรงตามต้องการ"
        },
        {
          "id": "report-pc-mob",
          "title": "การดูและส่งออกรายงานบนคอมพิวเตอร์และมือถือ",
          "detail": "- **บนคอมพิวเตอร์ (PC)**: เหมาะสำหรับการจัดรูปแบบกระดาษ A4 แนวตั้งและแนวนอน ตรวจสอบรายงานสรุป 7 วัน เพิ่มภารกิจย่อย และสั่งพิมพ์หรือบันทึกเป็น PDF\n- **บนมือถือ (Mobile)**: แถบปุ่มตั้งค่าแนวตั้ง/แนวนอน พิมพ์ PDF ส่งออกรูปภาพ และตัวกรองช่วงวันที่จัดเรียงเต็มหน้าจอ แตะใช้งานและส่งภาพสรุปรายงานต่อเข้าแชตได้ทันที"
        }
      ],
      "ui_symbols": [
        {
          "id": "sym-print",
          "icon_class": "bi-printer-fill",
          "color": "#4f46e5",
          "label": "พิมพ์เอกสาร A4",
          "meaning": "เปิดหน้าต่างสั่งพิมพ์ที่จัดหน้ากระดาษ A4 อัตโนมัติ"
        },
        {
          "id": "sym-pdf",
          "icon_class": "bi-file-earmark-pdf-fill",
          "color": "#dc2626",
          "label": "ส่งออก PDF",
          "meaning": "สร้างและดาวน์โหลดไฟล์รายงานรูปแบบ PDF สำหรับแนบหนังสือราชการ"
        },
        {
          "id": "sym-png",
          "icon_class": "bi-file-earmark-image",
          "color": "#0ea5e9",
          "label": "บันทึกรูปภาพ PNG & แคปรูปวันนี้",
          "meaning": "จับภาพหน้ารายงานหรือเฉพาะวันปัจจุบันเป็นรูปภาพความละเอียดสูงสำหรับส่งต่อทาง LINE"
        },
        {
          "id": "sym-compact-add",
          "icon_class": "bi-plus-square-dotted",
          "color": "#7c3aed",
          "label": "เพิ่มภารกิจย่อยในรายงานย่อ",
          "meaning": "เพิ่มเวลา รายละเอียดการดำเนินการ และหมายเหตุย่อยเฉพาะบนรายงาน 7 วัน"
        },
        {
          "id": "sym-ics",
          "icon_class": "bi-calendar-event",
          "color": "#10b981",
          "label": "ส่งออกไฟล์ปฏิทิน / ตาราง Excel",
          "meaning": "ดาวน์โหลดไฟล์ตารางนัดหมายมาตรฐานไปนำเข้าแอปปฏิทินหรือ Excel"
        }
      ],
      "screenshots": [
        {
          "id": "ss-report",
          "title": "หน้ารายงานราชการ A4 เวอร์ชันเต็ม (มุมมองคอมพิวเตอร์)",
          "caption": "แถบเครื่องมือสลับเวอร์ชันเต็ม/ย่อ ตัวกรองช่วงเวลา หน่วยงาน หมวดหมู่ และตัวอย่างเอกสารรายงานราชการขนาด A4 พร้อมพิมพ์",
          "image_url": "/images/manual/ch05_report.webp",
          "source_route": "/report",
          "viewport": "desktop",
          "diagram_key": "report_a4",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "rp1",
              "num": 1,
              "x": 80,
              "y": 22,
              "title": "ปุ่มแนวตั้ง/แนวนอน พิมพ์วาระงาน & ส่งออก PDF / PNG",
              "detail": "กำหนดแนวกระดาษ สั่งพิมพ์ A4 หรือบันทึกเอกสารเป็นไฟล์ PDF และรูปภาพ PNG ทันที"
            },
            {
              "id": "rp2",
              "num": 2,
              "x": 48,
              "y": 38,
              "title": "สลับเวอร์ชั่นเต็ม/ย่อ & ตัวกรองข้อมูล",
              "detail": "เลือกโหมดเต็ม A4 หรือย่อ 7 วัน ช่วงเวลาด่วน หน่วยงาน หมวดหมู่ และสถานะ"
            },
            {
              "id": "rp3",
              "num": 3,
              "x": 50,
              "y": 80,
              "title": "ตัวอย่างกระดาษรายงาน A4",
              "detail": "แสดงตราหน่วยงาน หัวรายงาน วันที่จัดพิมพ์ และตารางกำหนดการครบทุกคอลัมน์"
            }
          ]
        },
        {
          "id": "ss-report-compact",
          "title": "หน้ารายงานเวอร์ชันย่อ 7 วัน & เพิ่มภารกิจย่อย (มุมมองคอมพิวเตอร์)",
          "caption": "รูปแบบกะทัดรัดสำหรับส่งสรุปกำหนดการรายสัปดาห์ พร้อมเพิ่มภารกิจย่อย ซ่อนวันว่าง และปุ่มแคปรูปวันนี้",
          "image_url": "/images/manual/ch05_report_compact.webp",
          "source_route": "/report?format=compact",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "rc1",
              "num": 1,
              "x": 48,
              "y": 38,
              "title": "ปุ่ม 7 วันจากวันนี้ / สัปดาห์นี้ & ชื่อหัวหน้า",
              "detail": "กำหนดช่วงเวลา 7 วัน ระบุชื่อผู้บริหารบนหัวตาราง และตัวกรองหน่วยงาน/หมวดหมู่"
            },
            {
              "id": "rc2",
              "num": 2,
              "x": 50,
              "y": 72,
              "title": "แถบเพิ่มข้อมูลภารกิจย่อยในแต่ละวาระงาน",
              "detail": "เลือกวาระงานเพื่อเพิ่มหรือแก้ไขรายละเอียดการดำเนินการและหมายเหตุย่อย"
            },
            {
              "id": "rc3",
              "num": 3,
              "x": 50,
              "y": 92,
              "title": "ตารางสรุป 7 วัน & ปุ่มแคปรูปวันนี้",
              "detail": "จัดกลุ่มงานรายวันพร้อมปุ่มแคปรูปเฉพาะวันเป็น PNG ได้ในคลิกเดียว"
            }
          ]
        },
        {
          "id": "ss-report-mobile",
          "title": "รายงานราชการ A4 เวอร์ชันเต็ม (มุมมองมือถือ)",
          "caption": "เลือกช่วงวันที่ ปรับแนวตั้ง/แนวนอน ส่งออก PDF หรือรูปภาพจากสมาร์ตโฟนได้ทันที",
          "image_url": "/images/manual/ch05_report_mobile.webp",
          "source_route": "/report",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": []
        },
        {
          "id": "ss-report-compact-mobile",
          "title": "รายงานเวอร์ชันย่อ 7 วัน (มุมมองมือถือ)",
          "caption": "เลือก 7 วันจากวันนี้หรือสัปดาห์นี้ กรองข้อมูล และส่งออกภาพรายงานส่งเข้า LINE จากมือถือได้ทันที",
          "image_url": "/images/manual/ch05_report_compact_mobile.webp",
          "source_route": "/report?format=compact",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": []
        }
      ],
      "notes": "ผู้ใช้งานที่เข้าถึงหน้ารายงานต้องได้รับสิทธิ์ดูรายงานเวอร์ชันเต็มหรือรายงานเวอร์ชันย่อ 7 วัน และต้องมีสิทธิ์แก้ไขรายงานย่อจึงจะเพิ่มหรือแก้ไขภารกิจย่อยได้",
      "updated_at": nowStr,
      "updated_by": "ระบบอัตโนมัติ (อัปเดต PC & Mobile v3.14)"
    },
    {
      "id": "ch-personnel-duty-teams",
      "order": 6,
      "slug": "personnel-duty-ceremonial",
      "title": "6. บุคลากร ตำแหน่ง สถานะลา/ไปราชการ และชุดเวรพิธีการ",
      "subtitle": "การบริหารทำเนียบบุคลากร ทำเนียบตำแหน่ง การบันทึกการลา/ไปราชการ และการจัดการชุดเวรพิธีการ",
      "icon": "bi-person-badge-fill",
      "category": "personnel_master",
      "audience": "permission",
      "required_permissions": [
        "page_persons",
        "manage_persons",
        "page_positions",
        "manage_positions",
        "page_duty_status",
        "manage_duty_status",
        "page_ceremonial_teams",
        "manage_ceremonial_teams"
      ],
      "summary": "ศูนย์กลางข้อมูลกำลังพลของสำนักงาน แยกสิทธิ์ระดับหน้าและฟังก์ชันครบถ้วน ครอบคลุมทะเบียนประวัติบุคลากร, ทำเนียบตำแหน่ง, การบันทึกและติดตามสถานะลา/ไปราชการทั้งรายบุคคลและไปราชการเป็นคณะ, และการจัดตั้ง **ชุดเวรพิธีการ** สำหรับแท็กมอบหมายงานเป็นชุด",
      "route_link": "/persons",
      "route_label": "เปิดหน้าข้อมูลบุคลากร",
      "enabled": true,
      "steps": [
        {
          "id": "per-s1",
          "title": "จัดการทะเบียนข้อมูลบุคลากรและทำเนียบตำแหน่ง (หน้าข้อมูลบุคลากร, หน้าข้อมูลตำแหน่ง)",
          "detail": "เปิด หน้าข้อมูลบุคลากร เพื่อเพิ่มหรือแก้ไขข้อมูลเจ้าหน้าที่แต่ละราย: ชื่อ-สกุล, ชื่อเล่น, ประเภท (เจ้าหน้าที่สำนักงาน / ผู้บริหาร-ภายนอก), กลุ่ม/ฝ่าย, ตำแหน่ง, เบอร์โทรศัพท์, อีเมล, LINE Target ID และรูปโปรไฟล์\n- กดปุ่ม **จัดการตำแหน่ง** เพื่อเพิ่ม แก้ไข หรือจัดลำดับทำเนียบชื่อตำแหน่งมาตรฐานพร้อมดูจำนวนผู้ดำรงตำแหน่งแต่ละรายการ\n- สามารถค้นหาตามชื่อ ชื่อเล่น ตำแหน่ง อีเมล เบอร์โทร หรือ LINE Target ID และกรองตามสังกัด/กลุ่มฝ่ายได้ทันที"
        },
        {
          "id": "per-s2",
          "title": "บันทึกสถานะการลาและไปราชการ (ทั้งบนคอมพิวเตอร์และมือถือ)",
          "detail": "เปิด หน้าสถานะปฏิบัติราชการ เพื่อดูยอดกำลังพลรวม (**ภาพรวมทั้งหมด / การลา / ไปราชการ / ปฏิบัติราชการปกติ**) และกดปุ่ม **บันทึกการลา** หรือ **บันทึกไปราชการ**\n- **รองรับเลือกบุคลากรหลายคนพร้อมกัน** สำหรับคำสั่งไปราชการเป็นคณะ โดยระบบจะสร้างข้อมูลการเดินทางไปราชการของคณะและคำนวณวันทำการให้อัตโนมัติ\n- **บนมือถือ**: การ์ดสรุปสถานะและรายชื่อผู้ลา/ไปราชการจะจัดเรียงเป็นรายการอ่านง่าย กดดูรายละเอียดหรือบันทึกคำสั่งใหม่ได้ทันที\n- เมื่อเลยกำหนดวันเวลาสิ้นสุด ระบบจะปรับสถานะบุคลากรกลับมาเป็น **ปฏิบัติราชการปกติ** โดยอัตโนมัติ",
          "tip": "เมื่อมีการสร้างหรือแก้ไขวาระงานที่ระบุสถานที่นอกจังหวัดระยอง ระบบจะซิงค์เชื่อมโยงข้อมูลการไปราชการเข้ากับวาระงานต้นทางและผู้รับผิดชอบในวาระนั้นให้อัตโนมัติ"
        },
        {
          "id": "per-s3",
          "title": "จัดตั้งและบริหารชุดเวรพิธีการ",
          "detail": "เปิด หน้าชุดเวรพิธีการ แล้วกด **+ เพิ่มชุดเวรพิธีการ** เพื่อตั้งชื่อชุดเวร (เช่น **ชุดพิธี 1**, **ชุดพิธี 2**) กำหนดลำดับ กลุ่มคณะทำงาน **หัวหน้าชุด** และ **สมาชิกในชุด**\n- การ์ดแต่ละชุดแสดงจำนวนสมาชิกที่ **พร้อมปฏิบัติงาน** ณ ปัจจุบัน (หักลบผู้ลา/ไปราชการให้อัตโนมัติ)\n- ชุดเวรที่เปิดใช้งานจะปรากฏให้เลือกแท็กเป็นกลุ่มทันทีในหน้าเพิ่ม/แก้ไขวาระงานทั้งบนคอมพิวเตอร์และมือถือ"
        }
      ],
      "ui_symbols": [
        {
          "id": "sym-ready",
          "icon_class": "bi-person-check-fill",
          "color": "#10b981",
          "label": "ปฏิบัติงานปกติ",
          "badge_text": "ปกติ",
          "meaning": "บุคลากรอยู่ปฏิบัติหน้าที่ในสำนักงาน พร้อมรับมอบหมายภารกิจ"
        },
        {
          "id": "sym-leave",
          "icon_class": "bi-calendar-minus-fill",
          "color": "#f59e0b",
          "label": "อยู่ระหว่างการลา",
          "badge_text": "ลา",
          "meaning": "ลาป่วย ลากิจ ลาพักผ่อน หรือลาประเภทอื่นในช่วงวันเวลาที่บันทึก"
        },
        {
          "id": "sym-travel",
          "icon_class": "bi-geo-alt-fill",
          "color": "#0ea5e9",
          "label": "ไปราชการ",
          "badge_text": "ไปราชการ",
          "meaning": "เดินทางไปปฏิบัติราชการนอกพื้นที่ พร้อมระบุสถานที่และช่วงวันเวลา"
        },
        {
          "id": "sym-ceremony",
          "icon_class": "bi-award-fill",
          "color": "#8b5cf6",
          "label": "ชุดเวรพิธีการ",
          "meaning": "กลุ่มเจ้าหน้าที่ที่จัดชุดไว้สำหรับการปฏิบัติงานรัฐพิธีและงานพิธีสำคัญ"
        }
      ],
      "screenshots": [
        {
          "id": "ss-persons",
          "title": "ทะเบียนข้อมูลบุคลากรและทางลัดจัดการ",
          "caption": "แสดงรายชื่อบุคลากรทั้งหมด ตัวกรองสังกัด/กลุ่มงาน และลิงก์บันทึกการลา/ไปราชการรายบุคคล",
          "image_url": "/images/manual/ch06_persons.webp",
          "source_route": "/persons",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "pr1",
              "num": 1,
              "x": 78,
              "y": 19,
              "title": "ปุ่มจัดการตำแหน่ง สถานะ และเพิ่มบุคลากร",
              "detail": "เชื่อมไปยัง หน้าข้อมูลตำแหน่ง, หน้าสถานะปฏิบัติราชการ หรือเปิดฟอร์มเพิ่มบุคลากรใหม่"
            },
            {
              "id": "pr2",
              "num": 2,
              "x": 48,
              "y": 37,
              "title": "ตัวกรองค้นหาบุคลากร & สังกัด",
              "detail": "ค้นหาจากชื่อ ชื่อเล่น ตำแหน่ง อีเมล เบอร์โทร หรือ LINE Target ID"
            },
            {
              "id": "pr3",
              "num": 3,
              "x": 24,
              "y": 62,
              "title": "การ์ดข้อมูลบุคลากรรายบุคคล",
              "detail": "แสดงชื่อเล่น ตำแหน่ง เบอร์โทร สถานะปัจจุบัน และปุ่มแก้ไข/ลบ/บันทึกลา"
            }
          ]
        },
        {
          "id": "ss-positions",
          "title": "หน้าจัดการทำเนียบตำแหน่งบุคลากร",
          "caption": "กำหนดชื่อตำแหน่งมาตรฐานและตรวจสอบจำนวนบุคลากรที่ดำรงตำแหน่งแต่ละรายการ",
          "image_url": "/images/manual/ch06_positions.webp",
          "source_route": "/positions",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "ps1",
              "num": 1,
              "x": 88,
              "y": 23,
              "title": "ปุ่มจัดการบุคลากร & + เพิ่มตำแหน่งใหม่",
              "detail": "เพิ่มชื่อตำแหน่งมาตรฐานเพื่อนำไปเลือกใช้ในข้อมูลบุคลากร"
            },
            {
              "id": "ps2",
              "num": 2,
              "x": 50,
              "y": 60,
              "title": "ตารางทำเนียบตำแหน่งและจำนวนผู้ครองตำแหน่ง",
              "detail": "ตรวจสอบจำนวนบุคลากรในแต่ละตำแหน่งพร้อมปุ่มแก้ไขและลบ"
            }
          ]
        },
        {
          "id": "ss-duty-status",
          "title": "หน้าสถานะการปฏิบัติราชการ ลา และไปราชการ",
          "caption": "ติดตามผู้ลาและไปราชการ พร้อมปุ่มบันทึกคำสั่งเป็นคณะและคืนสถานะอัตโนมัติ",
          "image_url": "/images/manual/ch06_dutystatus.webp",
          "source_route": "/duty-status",
          "viewport": "desktop",
          "diagram_key": "personnel_duty",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "ds1",
              "num": 1,
              "x": 83,
              "y": 22,
              "title": "ปุ่มบันทึกการลา / บันทึกไปราชการ",
              "detail": "รองรับเลือกบุคลากรหลายคนพร้อมกันในคำสั่งเดียว"
            },
            {
              "id": "ds2",
              "num": 2,
              "x": 24,
              "y": 36,
              "title": "แท็บแยกประเภทสถานะ",
              "detail": "สลับดูภาพรวมทั้งหมด การลา ไปราชการ หรือปฏิบัติราชการปกติ"
            },
            {
              "id": "ds3",
              "num": 3,
              "x": 50,
              "y": 70,
              "title": "แผงรายการลาและรายการไปราชการ",
              "detail": "แสดงช่วงวันเวลา สถานที่ปฏิบัติงาน และปุ่มแก้ไขหรือยกเลิกสถานะ"
            }
          ]
        },
        {
          "id": "ss-ceremonial-teams",
          "title": "ทะเบียนชุดเวรพิธีการและสถานะพร้อมปฏิบัติ",
          "caption": "จัดการหัวหน้าชุด สมาชิก และติดตามความพร้อมของแต่ละชุดเวรเพื่อใช้ในงานพิธีสำคัญ",
          "image_url": "/images/manual/ch06_ceremonial.webp",
          "source_route": "/ceremonial-teams",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "ct1",
              "num": 1,
              "x": 91,
              "y": 23,
              "title": "ปุ่ม + เพิ่มชุดเวรพิธีการ",
              "detail": "สร้างชุดเวรใหม่และซิงค์เข้าเมนูเลือกผู้รับผิดชอบอัตโนมัติ"
            },
            {
              "id": "ct2",
              "num": 2,
              "x": 48,
              "y": 41,
              "title": "ค้นหาชุดเวร หัวหน้า หรือสมาชิก",
              "detail": "กรองดูรายชื่อชุดเวรและกำลังพลในสังกัดได้อย่างรวดเร็ว"
            },
            {
              "id": "ct3",
              "num": 3,
              "x": 22,
              "y": 72,
              "title": "การ์ดรายละเอียดชุดเวร",
              "detail": "แสดงหัวหน้าชุด รายชื่อสมาชิก และยอดผู้พร้อมปฏิบัติงานแบบเรียลไทม์"
            }
          ]
        },
        {
          "id": "ss-persons-mobile",
          "title": "ข้อมูลบุคลากร (มุมมองมือถือ)",
          "caption": "ตรวจสอบรายชื่อ ตำแหน่ง สถานะปฏิบัติราชการ และข้อมูลติดต่อบุคลากรบนหน้าจอมือถือ",
          "image_url": "/images/manual/ch06_persons_mobile.webp",
          "source_route": "/persons",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": []
        },
        {
          "id": "ss-duty-status-mobile",
          "title": "สถานะปฏิบัติราชการ ลา และไปราชการ (มุมมองมือถือ)",
          "caption": "ตรวจสอบผู้ลา ผู้ไปราชการ และบันทึกคำสั่งปฏิบัติราชการได้สะดวกจากสมาร์ตโฟน",
          "image_url": "/images/manual/ch06_dutystatus_mobile.webp",
          "source_route": "/duty-status",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": []
        }
      ],
      "notes": "ผู้ดูแลระบบสามารถผูกบัญชีผู้ใช้ เข้ากับรายชื่อบุคลากรใน หน้าข้อมูลบุคลากร เพื่อให้รูปโปรไฟล์ ตำแหน่ง และฝ่ายงานแสดงเชื่อมโยงกันทั้งในหน้าแดชบอร์ดและหน้าผู้ใช้ออนไลน์",
      "updated_at": nowStr,
      "updated_by": "ระบบอัตโนมัติ (อัปเดต PC & Mobile v3.14)"
    },
    {
      "id": "ch-master-data",
      "order": 7,
      "slug": "master-data-options",
      "title": "7. จัดการข้อมูลพื้นฐานงานพิธี (Master Data)",
      "subtitle": "การกำหนดรายชื่อหน่วยงาน ตรวจล้างรายการซ้ำ รายชื่อประธาน การแต่งกาย และหมวดหมู่ประเภทภารกิจ",
      "icon": "bi-database-fill-gear",
      "category": "personnel_master",
      "audience": "permission",
      "required_permissions": [
        "page_departments",
        "page_chairman",
        "page_dress",
        "page_categories",
        "manage_master_options"
      ],
      "summary": "ปรับแต่งคลังข้อมูลตัวเลือกมาตรฐานที่ใช้ร่วมกันในแบบฟอร์มสร้าง/แก้ไขวาระงานทั้งบนคอมพิวเตอร์และมือถือ ได้แก่ **หน่วยงาน/ฝ่าย** พร้อมระบบตรวจจับรายการข้อความซ้ำ, **รายชื่อประธาน**, **รูปแบบการแต่งกาย** และ **ประเภทภารกิจ** พร้อมตัวเลือกสีและไอคอนกว่า 107 แบบ",
      "route_link": "/departments",
      "route_label": "เปิดข้อมูลหน่วยงาน",
      "enabled": true,
      "steps": [
        {
          "id": "mas-s1",
          "title": "จัดการข้อมูลหน่วยงาน ฝ่าย และตรวจสอบรายการซ้ำ",
          "detail": "เปิด หน้าจัดการหน่วยงาน (รองรับทั้งตารางบนคอมพิวเตอร์และมุมมองการ์ดบนมือถือ) เพื่อเพิ่ม แก้ไข หรือลบรายชื่อหน่วยงานเจ้าของเรื่อง\n- ระบบมีตัวช่วย **ตรวจสอบรายการซ้ำ** ที่เปรียบเทียบชื่อโดยไม่สนใจเว้นวรรคหัวท้ายหรือช่องว่างซ้ำ หากพบรายการซ้ำสามารถกดดูเฉพาะรายการซ้ำเพื่อยุบหรือลบรายการส่วนเกินให้เหลือข้อมูลที่ถูกต้องได้ทันที"
        },
        {
          "id": "mas-s2",
          "title": "จัดการรายชื่อประธานและรูปแบบการแต่งกาย (หน้าจัดการรายชื่อประธาน, หน้าจัดการการแต่งกาย)",
          "detail": "เข้าสู่เมนูหลัก (PC) หรือเมนูสไลด์ด้านข้าง (มือถือ) → **ข้อมูลหลัก** เพื่อเพิ่มเติมหรือปรับปรุงรายชื่อประธานในพิธี/การประชุม และรูปแบบการแต่งกายมาตรฐาน (หน้าจัดการการแต่งกาย เช่น **ชุดปกติขาว**, **กากีคอพับแขนยาว**, **ชุดสุภาพ**, **ผ้าไทย**) ให้เลือกใช้จาก Dropdown ได้สะดวกรวดเร็ว พร้อมแสดงจำนวนวาระงานที่ใช้งานแต่ละรายการ"
        },
        {
          "id": "mas-s3",
          "title": "ตั้งค่าประเภทภารกิจ รหัสสี และไอคอน",
          "detail": "เปิด หน้าจัดการประเภทภารกิจ แล้วกด **+ เพิ่มประเภทภารกิจใหม่** จากนั้นตั้งชื่อหมวดหมู่ เลือก **รหัสสี (Hex Color)** และเลือก **ไอคอน Bootstrap (107 ไอคอนพร้อมใช้)** เพื่อใช้แยกสีจุดบนปฏิทิน มุมมองการ์ด และกราฟสถิติในแดชบอร์ดทั้ง PC และ Mobile",
          "tip": "ในตารางรายการจะแสดงจำนวนวาระงานที่กำลังอ้างอิงหมวดหมู่ หน่วยงาน หรือประธานนั้นอยู่ ช่วยให้ตัดสินใจก่อนแก้ไขหรือลบได้อย่างปลอดภัย"
        }
      ],
      "ui_symbols": [
        {
          "id": "sym-dept",
          "icon_class": "bi-building-fill",
          "color": "#4f46e5",
          "label": "หน่วยงาน / ตรวจรายการซ้ำ",
          "meaning": "รายการหน่วยงานเจ้าของเรื่อง พร้อมตัวสแกนชื่อซ้ำในฐานข้อมูล"
        },
        {
          "id": "sym-chair",
          "icon_class": "bi-person-square",
          "color": "#0d9488",
          "label": "ประธานในพิธี / ที่ประชุม",
          "meaning": "รายชื่อผู้บริหาร/ประธานที่ใช้อ้างอิงในแบบฟอร์มวาระงานและรายงาน A4"
        },
        {
          "id": "sym-dress",
          "icon_class": "bi-person-lines-fill",
          "color": "#0ea5e9",
          "label": "รูปแบบการแต่งกาย",
          "meaning": "รายการเครื่องแบบและชุดปฏิบัติราชการมาตรฐานให้เลือกใช้ในวาระงาน"
        },
        {
          "id": "sym-cat",
          "icon_class": "bi-tags-fill",
          "color": "#e11d48",
          "label": "ประเภทภารกิจ (สี & ไอคอน 107 แบบ)",
          "meaning": "หมวดหมู่สี Hex และสัญลักษณ์ที่ใช้แยกชนิดงานบนปฏิทินและการ์ด"
        }
      ],
      "screenshots": [
        {
          "id": "ss-master",
          "title": "หน้าจัดการข้อมูลหน่วยงานและตรวจสอบรายการซ้ำ",
          "caption": "แสดงช่องค้นหาหน่วยงาน ปุ่มตรวจสอบรายการซ้ำ และตารางจัดการพร้อมจำนวนวาระที่ใช้งานอยู่",
          "image_url": "/images/manual/ch07_departments.webp",
          "source_route": "/departments",
          "viewport": "desktop",
          "diagram_key": "master_options",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "ms1",
              "num": 1,
              "x": 86,
              "y": 23,
              "title": "ปุ่มตรวจสอบรายการซ้ำ & + เพิ่มหน่วยงาน",
              "detail": "สแกนชื่อหน่วยงานที่ซ้ำกันหรือเพิ่มหน่วยงานใหม่เข้าระบบ"
            },
            {
              "id": "ms2",
              "num": 2,
              "x": 50,
              "y": 68,
              "title": "ตารางรายชื่อหน่วยงานและรหัส",
              "detail": "แสดงชื่อหน่วยงาน จำนวนวาระที่ใช้งานอยู่ พร้อมปุ่มแก้ไขและลบ"
            }
          ]
        },
        {
          "id": "ss-chairman",
          "title": "หน้าจัดการรายชื่อประธานในพิธีและที่ประชุม",
          "caption": "บริหารคลังรายชื่อผู้บริหาร/ประธานสำหรับเลือกใช้ในฟอร์มเพิ่มวาระงานและรายงานทางการ",
          "image_url": "/images/manual/ch07_chairman.webp",
          "source_route": "/chairman",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "chm1",
              "num": 1,
              "x": 86,
              "y": 23,
              "title": "ปุ่มตรวจสอบรายการซ้ำ & + เพิ่มประธานใหม่",
              "detail": "สแกนชื่อซ้ำหรือเพิ่มรายชื่อประธานในพิธีเข้าระบบ"
            },
            {
              "id": "chm2",
              "num": 2,
              "x": 50,
              "y": 68,
              "title": "ตารางรายชื่อประธาน",
              "detail": "แสดงจำนวนวาระงานที่เชื่อมโยง พร้อมปุ่มแก้ไขและลบ"
            }
          ]
        },
        {
          "id": "ss-dress",
          "title": "หน้าจัดการรูปแบบการแต่งกายมาตรฐาน",
          "caption": "กำหนดชุดปฏิบัติราชการและรูปแบบการแต่งกายมาตรฐานสำหรับแนบในวาระงานและรายงาน A4",
          "image_url": "/images/manual/ch07_dress.webp",
          "source_route": "/dress",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "dr1",
              "num": 1,
              "x": 91,
              "y": 23,
              "title": "ปุ่ม + เพิ่มรูปแบบการแต่งกาย",
              "detail": "เพิ่มชุดแต่งกายมาตรฐานใหม่เข้าระบบ"
            },
            {
              "id": "dr2",
              "num": 2,
              "x": 50,
              "y": 60,
              "title": "ตารางรูปแบบการแต่งกาย",
              "detail": "แสดงรหัส ชื่อชุดแต่งกาย และปุ่มแก้ไข/ลบ"
            }
          ]
        },
        {
          "id": "ss-categories",
          "title": "หน้าจัดการประเภทภารกิจ สี และไอคอน",
          "caption": "กำหนดสี Hex และไอคอน Bootstrap กว่า 107 แบบให้แต่ละประเภทภารกิจเพื่อแยกบนปฏิทิน",
          "image_url": "/images/manual/ch07_categories.webp",
          "source_route": "/categories",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "cty1",
              "num": 1,
              "x": 90,
              "y": 23,
              "title": "ปุ่ม + เพิ่มประเภทภารกิจใหม่",
              "detail": "เปิดฟอร์มสร้างหมวดหมู่งานใหม่พร้อมเลือกสีและไอคอน"
            },
            {
              "id": "cty2",
              "num": 2,
              "x": 90,
              "y": 35,
              "title": "คลังไอคอน 107 แบบ",
              "detail": "เปิดฟอร์มเลือกไอคอน Bootstrap กว่า 107 แบบและกำหนดรหัสสี Hex"
            },
            {
              "id": "cty3",
              "num": 3,
              "x": 50,
              "y": 62,
              "title": "ตารางประเภทภารกิจ",
              "detail": "แสดงไอคอนสี รหัสสี Hex จำนวนงานที่ใช้ และปุ่มแก้ไข/ลบ"
            }
          ]
        },
        {
          "id": "ss-departments-mobile",
          "title": "จัดการข้อมูลหน่วยงาน (มุมมองมือถือ)",
          "caption": "เพิ่ม แก้ไข และค้นหาข้อมูลพื้นฐานหน่วยงานและงานพิธีได้คล่องตัวจากสมาร์ตโฟน",
          "image_url": "/images/manual/ch07_departments_mobile.webp",
          "source_route": "/departments",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": []
        }
      ],
      "notes": "การลบหรือเปลี่ยนชื่อในข้อมูลพื้นฐานควรระวังรายการที่ถูกอ้างอิงในวาระงานจำนวนมาก แนะนำให้ใช้เครื่องมือรวม/แก้ไขชื่อแทนการลบทิ้งทันที",
      "updated_at": nowStr,
      "updated_by": "ระบบอัตโนมัติ (อัปเดต PC & Mobile v3.14)"
    },
    {
      "id": "ch-integrations",
      "order": 8,
      "slug": "google-and-line-integrations",
      "title": "8. ศูนย์เชื่อมต่อระบบ: Google Calendar, LINE OA, Drive, MySQL & GitHub",
      "subtitle": "การเชื่อมต่อ OAuth ต่ออายุอัตโนมัติ ออกแบบ Flex Message คิว 24 ชม. Google Drive Backup, MySQL/GitHub Sync, ประวัติซิงค์ SSE และ Web Push",
      "icon": "bi-broadcast-pin",
      "category": "integrations",
      "audience": "permission",
      "required_permissions": [
        "manage_integrations",
        "send_test_notification"
      ],
      "summary": "คู่มือศูนย์เชื่อมต่อระบบภายนอก (**Integrations Hub** ที่ หน้าศูนย์เชื่อมต่อระบบภายนอก) ครอบคลุมครบทั้ง 6 แท็บ: การซิงค์สองทางกับ **Google Calendar** พร้อมต่ออายุ Google OAuth อัตโนมัติ, การตั้งค่า **LINE Official Account Webhook** พร้อม **Flex Message**, **Auto-Reply** และคิวส่ง 24 ชม., **Google Drive Backup**, **MySQL Schema Sync**, **GitHub Sync**, **ประวัติการซิงค์เรียลไทม์ (SSE)** และ **Web Push Broadcast**",
      "route_link": "/integrations",
      "route_label": "เปิดศูนย์เชื่อมต่อระบบ",
      "enabled": true,
      "steps": [
        {
          "id": "int-s1",
          "title": "เชื่อมต่อ Google OAuth 2.0 และซิงค์ Google Calendar (ทั้งบน PC และมือถือ)",
          "detail": "ส่วนบนแสดงการ์ด **Connection Status Dashboard** ครบทั้ง 6 สถานะ (บน PC เรียงเป็นกริด 6 การ์ดคู่กัน ส่วนบนมือถือจัดเรียงการ์ดและแท็บแบบเลื่อนนิ้วอ่านสะดวก)\n- ในแท็บ **Google Calendar** ตรวจสอบ **Authorized Redirect URI** ให้ตรงกับโดเมนปัจจุบันก่อนกด **ต่ออายุ Google OAuth (1-Click)**\n- เปิด **ต่ออายุ Access Token อัตโนมัติ** พร้อมตัวนับถอยหลังรอบ 1 ชั่วโมงและรอบ Refresh Token 7 วัน รวมถึงสั่ง **ซิงค์วาระงานทั้งหมดทันที** แบบ Zero Duplicate หรือกู้คืนกิจกรรมที่หายไป"
        },
        {
          "id": "int-s2",
          "title": "ตั้งค่า LINE OA Webhook, โควตาข้อความ, Flex Message และคิว 24 ชม.",
          "detail": "สลับไปที่แท็บ **LINE Bot & OA**:\n- คัดลอก **LINE Webhook URL (SSL Verified)** ไปวางใน LINE Developers Console เพื่อรับเหตุการณ์และตรวจจับ `Group ID / User ID` อัตโนมัติ\n- กด **ตรวจสอบโควตาบอท** เพื่อดูชื่อบอท Basic ID และยอดใช้โควตาข้อความ Push รายเดือน (พร้อมระบบตอบกลับผ่าน Reply Token)\n- ปรับแต่งการ์ด **LINE Flex Message Designer**, ตั้งเวลาส่งสรุปงานอัตโนมัติประจำวัน (24 ชม. ส่งงานวันนี้/พรุ่งนี้) และเปิด **Auto-Reply** ตอบคำสั่งในแชทกลุ่ม"
        },
        {
          "id": "int-s3",
          "title": "ตั้งค่า Google Drive, MySQL Sync และ GitHub (แท็บภายในศูนย์เชื่อมต่อระบบ)",
          "detail": "เปิดแท็บ **Google Drive** ในศูนย์เชื่อมต่อระบบ เพื่อตรวจสอบสถานะ Refresh Token โฟลเดอร์ปลายทางบน Drive นโยบายอัปโหลดอัตโนมัติ และทดสอบเชื่อมต่อก่อนเชื่อมโยงเข้า หน้าสำรองและกู้คืนข้อมูล\n- เปิดแท็บ **MySQL ฐานข้อมูล** และแท็บ **GitHub Sync** เพื่อตรวจสอบการเชื่อมต่อ Read-Write อัปเกรด Schema และตรวจสอบ Repository เป้าหมาย"
        },
        {
          "id": "int-s4",
          "title": "ติดตามประวัติการซิงค์เรียลไทม์ (SSE) และทดสอบ Web Push",
          "detail": "เปิดแท็บ **ประวัติการซิงค์เรียลไทม์** เพื่อเฝ้าดูบันทึกการซิงค์ไปยัง Google Calendar, LINE OA และ MySQL แบบสตรีมสด SSE พร้อมปุ่มกรองตามบริการและลิงก์ **ปฏิทิน Live Calendar Feed**\n- ใช้ปุ่ม **ทดสอบส่ง Web Push** (เมื่อได้รับสิทธิ์ส่งการแจ้งเตือนทดสอบ) เพื่อส่งแจ้งเตือนทดสอบไปยังเบราว์เซอร์และมือถือที่สมัครรับข่าวสารไว้",
          "tip": "แท็บประวัติซิงค์ช่วยวินิจฉัยปัญหา LINE โควตาเต็ม หรือเหตุการณ์ที่ยังไม่ได้ซิงค์ Google Calendar ได้อย่างรวดเร็ว"
        }
      ],
      "ui_symbols": [
        {
          "id": "sym-oauth-ok",
          "icon_class": "bi-check-circle-fill",
          "color": "#10b981",
          "label": "100% ปกติ / LIVE",
          "meaning": "บริการภายนอกและ Token เชื่อมต่อสมบูรณ์และพร้อมซิงค์ข้อมูลเรียลไทม์"
        },
        {
          "id": "sym-countdown",
          "icon_class": "bi-hourglass-split",
          "color": "#0ea5e9",
          "label": "นับถอยหลังเวลา OAuth",
          "meaning": "แสดงเวลาที่เหลือก่อน Access Token หมดอายุหรือรอบรีเฟรชอัตโนมัติ"
        },
        {
          "id": "sym-line-flex",
          "icon_class": "bi-chat-square-dots-fill",
          "color": "#06c755",
          "label": "LINE Webhook & Flex Message",
          "meaning": "ส่งการ์ดข้อความ Flex ตรวจสอบโควตาบอท และตอบกลับคำสำคัญในแชทกลุ่มอัตโนมัติ"
        },
        {
          "id": "sym-drive",
          "icon_class": "bi-cloud-arrow-up-fill",
          "color": "#2563eb",
          "label": "Google Drive Cloud Backup",
          "meaning": "ส่งและกู้คืนแพ็กเกจสำรองข้อมูล .tar โดยตรงบน Google Drive ของหน่วยงาน"
        }
      ],
      "screenshots": [
        {
          "id": "ss-integrations-google",
          "title": "Connection Status Dashboard ทั้ง 6 บริการ",
          "caption": "ภาพรวมสถานะแบบเรียลไทม์ของ Google Calendar, LINE OA, Google Drive, MySQL Database, GitHub และประวัติการซิงค์",
          "image_url": "/images/manual/ch08_integrations.webp",
          "source_route": "/integrations",
          "viewport": "desktop",
          "diagram_key": "integrations_sync",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "in1",
              "num": 1,
              "x": 82,
              "y": 21,
              "title": "ปุ่มรีเฟรชสถานะ & ทางลัดสำรอง/อัปเดต",
              "detail": "อัปเดตสถานะทุกบริการ หรือกระโดดไป หน้าสำรองและกู้คืนข้อมูล และ หน้าศูนย์อัปเดตระบบอัจฉริยะ"
            },
            {
              "id": "in2",
              "num": 2,
              "x": 50,
              "y": 58,
              "title": "การ์ด Connection Status 6 บริการ",
              "detail": "แสดงสถานะ % ความพร้อมของ Google Calendar, LINE OA, Drive, MySQL, GitHub และประวัติการซิงค์"
            }
          ]
        },
        {
          "id": "ss-integrations-line",
          "title": "ศูนย์เชื่อมต่อระบบ — แท็บ LINE Bot & OA",
          "caption": "คัดลอก LINE Webhook URL (SSL Verified) ตรวจสอบโควตาข้อความ ตั้งค่าคิวส่งสรุปงาน 24 ชม. และตรวจจับ Group ID",
          "image_url": "/images/manual/ch08_integrations_line.webp",
          "source_route": "/integrations?tab=line",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "ln1",
              "num": 1,
              "x": 20,
              "y": 4,
              "title": "แท็บ 6 บริการ & ปุ่มฟีดปฏิทิน",
              "detail": "สลับดูแท็บ Google Calendar / LINE / Drive / MySQL / GitHub / ประวัติการซิงค์"
            },
            {
              "id": "ln2",
              "num": 2,
              "x": 50,
              "y": 21,
              "title": "LINE Webhook URL (SSL Verified)",
              "detail": "คัดลอก URL นี้ไปวางใน LINE Developers Console > Messaging API > Webhook settings"
            },
            {
              "id": "ln3",
              "num": 3,
              "x": 72,
              "y": 54,
              "title": "ข้อมูลบอท & โควตาข้อความรายเดือน",
              "detail": "เช็ก LINE Basic ID, Bot ID และยอดโควตาข้อความ Push คงเหลือ"
            },
            {
              "id": "ln4",
              "num": 4,
              "x": 50,
              "y": 80,
              "title": "ระบบแจ้งเตือนสรุปงาน 24 ชม. & Target ID",
              "detail": "ตั้งเวลาส่งสรุปอัตโนมัติประจำวัน จำลองข้อความ และกำหนดรหัสกลุ่มเป้าหมาย"
            }
          ]
        },
        {
          "id": "ss-integrations-drive",
          "title": "ศูนย์เชื่อมต่อระบบ — แท็บ Google Drive Backup",
          "caption": "ตรวจสอบ Refresh Token โฟลเดอร์ปลายทางบน Drive นโยบายอัปโหลดอัตโนมัติ และทดสอบเชื่อมต่อ Drive",
          "image_url": "/images/manual/ch08_integrations_drive.webp",
          "source_route": "/integrations?tab=drive",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "dv1",
              "num": 1,
              "x": 28,
              "y": 56,
              "title": "แท็บ Google Drive Cloud Storage",
              "detail": "เปิดแผงตรวจสอบและจัดการบัญชี Google Drive สำหรับสำรองข้อมูล"
            },
            {
              "id": "dv2",
              "num": 2,
              "x": 50,
              "y": 72,
              "title": "สถานะ Token, Folder ID & ทดสอบ Drive",
              "detail": "ยืนยันความพร้อมของ Refresh Token ทดสอบเชื่อมต่อ และเข้าศูนย์สำรองข้อมูล"
            }
          ]
        },
        {
          "id": "ss-integrations-sync",
          "title": "ศูนย์เชื่อมต่อระบบ — แท็บประวัติซิงค์เรียลไทม์",
          "caption": "ติดตามความเคลื่อนไหวการซิงค์ Google Calendar, LINE และ MySQL แบบสด SSE พร้อมปุ่มกรองตามบริการ",
          "image_url": "/images/manual/ch08_integrations_sync.webp",
          "source_route": "/integrations?tab=sync",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "sy1",
              "num": 1,
              "x": 58,
              "y": 64,
              "title": "แท็บประวัติการซิงค์เรียลไทม์",
              "detail": "แสดงรายการซิงค์ทั้งหมดล่าสุดแบบสตรีมสดและตัวกรอง Google Calendar / MySQL"
            },
            {
              "id": "sy2",
              "num": 2,
              "x": 50,
              "y": 78,
              "title": "รายการประวัติซิงค์และปุ่มล้างประวัติ",
              "detail": "ตรวจสอบรายละเอียดเวลา ช่องทางซิงค์ และสถานะความสำเร็จรายรายการ"
            }
          ]
        },
        {
          "id": "ss-integrations-mobile",
          "title": "ศูนย์เชื่อมต่อระบบภายนอก (มุมมองมือถือ)",
          "caption": "ติดตามสถานะการเชื่อมต่อ Google Calendar, LINE OA, Google Drive, ฐานข้อมูล และ GitHub แบบเรียลไทม์บนมือถือ",
          "image_url": "/images/manual/ch08_integrations_mobile.webp",
          "source_route": "/integrations",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": []
        }
      ],
      "notes": "หาก Google Cloud Project ยังอยู่ในสถานะ Testing แนะนำให้ต่ออายุ OAuth ก่อนครบ 7 วัน หรือเผยแพร่แอปเป็น Production เพื่อให้ Refresh Token ใช้งานได้ต่อเนื่อง",
      "updated_at": nowStr,
      "updated_by": "ระบบอัตโนมัติ (อัปเดต PC & Mobile v3.14)"
    },
    {
      "id": "ch-api-webhooks",
      "order": 9,
      "slug": "enterprise-api-webhooks",
      "title": "9. การจัดการ API คีย์เชื่อมต่อ Webhooks และเอกสารทดสอบ",
      "subtitle": "การติดตาม System Monitoring ออกและหมุนเวียน API Keys ตั้งค่า Webhook Signing Secret, OpenAPI 3.0.3 และทดสอบ Endpoint สด",
      "icon": "bi-braces-asterisk",
      "category": "integrations",
      "audience": "permission",
      "required_permissions": [
        "manage_api_keys",
        "manage_webhooks"
      ],
      "summary": "คู่มือศูนย์บริหารจัดการ **Enterprise API Management** (ทั้งบนคอมพิวเตอร์และมือถือ) สำหรับการเชื่อมต่อข้อมูลกับระบบภายนอกผ่าน **REST API v1** และเอกสารมาตรฐาน **OpenAPI 3.0.3** ประกอบด้วยแผง **System Monitoring** แบบเรียลไทม์, การออก/จำกัดสิทธิ์/กำหนด Rate Limit (RPM) และ IP Allowlist ของ **API Keys**, การลงทะเบียน **Webhook Subscriptions** (เหตุการณ์สร้าง แก้ไข และลบวาระงาน), บันทึกคำขอ (**Request Logs**) และ **Interactive Endpoint Tester Workbench** สำหรับทดสอบยิงคำขอจริง 8 Endpoints ในหน้าเดียว",
      "route_link": "/api-management",
      "route_label": "เปิดจัดการ API & Webhooks",
      "enabled": true,
      "steps": [
        {
          "id": "api-s1",
          "title": "ติดตามสุขภาพ API บนแผง System Monitoring (ทั้งบนคอมพิวเตอร์และมือถือ)",
          "detail": "ส่วนบนของ หน้าจัดการ API และ Webhooks (รองรับการปรับวางการ์ดและแท็บสำหรับหน้าจอมือถืออัตโนมัติ) แสดงการ์ด **System Monitoring** 4 ตัวชี้วัดแบบเรียลไทม์:\n- **คำขอทั้งหมด (Requests & Webhooks)**: ยอดเรียกใช้งาน API และจำนวน Webhook ที่เปิดใช้\n- **API Keys ที่ใช้งานอยู่ (%)**: สัดส่วนคีย์ที่เปิดสิทธิ์เทียบกับคีย์ที่ถูกระงับ\n- **เวลาตอบกลับเฉลี่ย (ms Gauge)**: ความเร็วเฉลี่ยในการตอบสนองทุก Endpoint\n- **อัตราข้อผิดพลาด (Error Rate %)**: สัดส่วนสถานะผิดพลาดเทียบคำขอปกติ เพื่อช่วยตรวจจับปัญหาได้ทันท่วงที"
        },
        {
          "id": "api-s2",
          "title": "สร้าง ระงับ และหมุนเวียน API Keys พร้อม Scopes, RPM และ IP Allowlist",
          "detail": "ในแท็บ **API Keys** กด **+ สร้าง API Key** เพื่อกำหนดชื่อแอปพลิเคชัน, **ขอบเขตสิทธิ์ (Scopes)** ที่อนุญาต (อ่านวาระงาน, แก้ไขวาระงาน, อ่านหน่วยงาน, อ่านผู้ใช้งาน, อ่านสถิติ), โควตา **Rate Limit (RPM)**, วันหมดอายุ และ **IP Allowlist**\n- เมื่อสร้างสำเร็จระบบจะแสดง Secret Key (แสดงเฉพาะ Prefix ในรายการหลังบันทึก) ให้คัดลอกไปใช้ผ่าน Header ยืนยันตัวตน\n- บนการ์ดแต่ละคีย์มีปุ่ม **คัดลอก / หมุนเวียนคีย์ (Rotate) / ระงับชั่วคราว (Pause) / ลบ**"
        },
        {
          "id": "api-s3",
          "title": "ลงทะเบียน Webhook Subscriptions และตรวจสอบ Request Logs",
          "detail": "ในแท็บ **Webhooks** (สำหรับผู้มีสิทธิ์จัดการ Webhooks) กด **+ เพิ่ม Webhook** เพื่อระบุ URL ปลายทาง เลือกเหตุการณ์ที่ต้องการรับแจ้งเตือนแบบเรียลไทม์ ได้แก่ **สร้างวาระงาน**, **แก้ไขวาระงาน**, และ **ลบวาระงาน** พร้อมตั้งค่า **Signing Secret** สำหรับตรวจสอบลายเซ็น Payload ฝั่งผู้รับ\n- ในแท็บ **Request Logs** สามารถค้นหาและตรวจสอบประวัติการเรียกใช้งาน API ย้อนหลัง แยก Method, Endpoint, แอปพลิเคชัน, รหัสสถานะ และ IP ผู้เรียกได้ทุกคำขอ"
        },
        {
          "id": "api-s4",
          "title": "ศึกษา Quick Start, OpenAPI 3.0.3 และทดสอบ Endpoint ด้วย Workbench สด",
          "detail": "ในแท็บ **คู่มือและ Endpoints (8)** มีตัวอย่างโค้ด **Quick Start** ทั้งภาษา **cURL**, **JavaScript (Fetch)** และ **Python**, ลิงก์เปิดเอกสารมาตรฐาน **OpenAPI 3.0.3**, และตาราง **8 REST Endpoints** (ดึงรายการและเพิ่มวาระงาน, ดึงข้อมูล/แก้ไข/ลบวาระงานรายรายการ, ดึงรายชื่อหน่วยงาน, ดึงรายชื่อผู้ใช้งาน, ดึงสถิติภาพรวม)\n- กดปุ่ม **ทดสอบ Endpoints** หรือ **ทดสอบ** ท้ายแถวใดก็ได้เพื่อเปิดหน้าต่าง **Endpoint Tester Workbench** กรอกข้อมูล วาง API Key และยิงคำขอจริงพร้อมดูผลตอบกลับและเวลาประมวลผลทันที",
          "tip": "สามารถคลิกปุ่มไอคอนคลิปบอร์ดข้าง Base URL (บริการเชื่อมต่อข้อมูลรุ่นที่ 1) หรือข้างแต่ละหัวข้อ Endpoint เพื่อคัดลอกไปใช้งานได้ทันที"
        }
      ],
      "ui_symbols": [
        {
          "id": "sym-api-key",
          "icon_class": "bi-key-fill",
          "color": "#10b981",
          "label": "API Key & Scopes",
          "meaning": "คีย์ยืนยันตัวตน (x-api-key / Bearer) พร้อมควบคุมสิทธิ์และโควตา RPM ต่อนาที"
        },
        {
          "id": "sym-webhook",
          "icon_class": "bi-broadcast",
          "color": "#4f46e5",
          "label": "Webhook Real-time Push",
          "meaning": "ส่ง JSON Payload พร้อม Signing Secret อัตโนมัติเมื่อสร้าง/แก้ไข/ลบวาระงาน"
        },
        {
          "id": "sym-latency",
          "icon_class": "bi-speedometer",
          "color": "#0ea5e9",
          "label": "Latency & Error Rate Gauge",
          "meaning": "วัดความเร็วตอบกลับเฉลี่ย (ms) และอัตราข้อผิดพลาด 4xx–5xx ของระบบ API"
        },
        {
          "id": "sym-tester",
          "icon_class": "bi-terminal-fill",
          "color": "#0f172a",
          "label": "Interactive Endpoint Tester",
          "meaning": "หน้าต่างทดสอบยิงคำขอ REST API v1 จริงพร้อมตัวอย่าง cURL / Fetch / Python"
        }
      ],
      "screenshots": [
        {
          "id": "ss-api-monitoring",
          "title": "Enterprise API Management & System Monitoring",
          "caption": "แผงควบคุมภาพรวม REST API v1 & OpenAPI 3.0.3 พร้อมการ์ด System Monitoring 4 ตัวชี้วัดแบบเรียลไทม์",
          "image_url": "/images/manual/ch09_api_management.webp",
          "source_route": "/api-management",
          "viewport": "desktop",
          "diagram_key": "api_webhooks",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "am1",
              "num": 1,
              "x": 78,
              "y": 23,
              "title": "ปุ่มลัด ทดสอบ / OpenAPI / Webhook / + สร้าง Key",
              "detail": "เปิด Endpoint Tester, ไฟล์ OpenAPI Spec, เพิ่ม Webhook หรือสร้าง API Key ใหม่"
            },
            {
              "id": "am2",
              "num": 2,
              "x": 50,
              "y": 64,
              "title": "การ์ด System Monitoring 4 ตัวชี้วัด",
              "detail": "แสดงยอด Requests, % API Keys ที่ใช้งานอยู่, เวลาตอบกลับเฉลี่ย (ms) และ Error Rate (%)"
            }
          ]
        },
        {
          "id": "ss-api-keys",
          "title": "แท็บจัดการ API Applications & Keys",
          "caption": "ตรวจสอบ Prefix คีย์ อัตรา Rate Limit (RPM) ขอบเขต Scopes และสั่งคัดลอก/หมุนเวียน/ระงับ/ลบคีย์",
          "image_url": "/images/manual/ch09_api_keys.webp",
          "source_route": "/api-management",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "ak1",
              "num": 1,
              "x": 48,
              "y": 56,
              "title": "แถบสลับ 4 แท็บ & ช่องคัดลอก Base URL",
              "detail": "สลับระหว่าง API Keys, Webhooks, Request Logs และคู่มือ/Endpoints"
            },
            {
              "id": "ak2",
              "num": 2,
              "x": 50,
              "y": 76,
              "title": "รายการ API Key พร้อม Scopes และปุ่มควบคุม",
              "detail": "ดู Prefix คีย์ (dpm_...), RPM Limit, Scopes และปุ่มคัดลอก/Rotate/ระงับ/ลบ"
            }
          ]
        },
        {
          "id": "ss-api-webhooks",
          "title": "แท็บ Webhook Subscriptions",
          "caption": "ลงทะเบียนปลายทาง Webhook เพื่อรับแจ้งเตือนอัตโนมัติเมื่อเกิดเหตุการณ์สร้าง แก้ไข หรือลบวาระงาน",
          "image_url": "/images/manual/ch09_api_webhooks.webp",
          "source_route": "/api-management",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "aw1",
              "num": 1,
              "x": 20,
              "y": 38,
              "title": "แท็บ Webhooks & Request Logs",
              "detail": "สลับจัดการ Webhook Subscriptions หรือตรวจประวัติการเรียกใช้งาน API ทั้งหมด"
            },
            {
              "id": "aw2",
              "num": 2,
              "x": 50,
              "y": 62,
              "title": "พื้นที่ลงทะเบียนและค้นหา Webhook",
              "detail": "กด + เพิ่ม Webhook เพื่อผูก URL ปลายทาง เลือกเหตุการณ์ และกำหนด Signing Secret"
            }
          ]
        },
        {
          "id": "ss-api-docs-tester",
          "title": "แท็บ Quick Start, OpenAPI 3.0.3 และทดสอบ 8 Endpoints",
          "caption": "ตัวอย่างโค้ด cURL / Fetch / Python แนวทางความปลอดภัย OpenAPI Spec และตาราง 8 Endpoints พร้อมปุ่มทดสอบสด",
          "image_url": "/images/manual/ch09_api_docs_tester.webp",
          "source_route": "/api-management",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "ad1",
              "num": 1,
              "x": 28,
              "y": 28,
              "title": "ตัวอย่างโค้ด Quick Start (cURL / Fetch / Python)",
              "detail": "คัดลอกโค้ดตัวอย่างการส่ง Header ยืนยันตัวตนของ API ได้ทันที"
            },
            {
              "id": "ad2",
              "num": 2,
              "x": 72,
              "y": 32,
              "title": "แนวทางความปลอดภัย & ไฟล์ OpenAPI 3.0.3",
              "detail": "อธิบาย Rate Limit, Webhook และเปิดเอกสารมาตรฐาน OpenAPI"
            },
            {
              "id": "ad3",
              "num": 3,
              "x": 50,
              "y": 80,
              "title": "ตาราง 8 Endpoints & ปุ่มทดสอบ Workbench",
              "detail": "กรองตาม Method (GET/POST/PUT/DELETE) ตรวจ Scope และกดทดสอบยิงจริงได้ทันที"
            }
          ]
        },
        {
          "id": "ss-api-mobile",
          "title": "การจัดการ API และ Webhooks (มุมมองมือถือ)",
          "caption": "ตรวจสอบสถานะการทำงาน คีย์เชื่อมต่อ ประวัติคำขอ และ Webhooks ได้จากหน้าจอมือถือ",
          "image_url": "/images/manual/ch09_api_mobile.webp",
          "source_route": "/m_api_management",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": []
        }
      ],
      "notes": "ผู้ใช้ที่มี **สิทธิ์จัดการ API Keys** สามารถบริหารจัดการคีย์และทดสอบ Endpoints ได้ ขณะที่ **สิทธิ์จัดการ Webhooks** ควบคุมการสร้าง แก้ไข และส่งข้อมูล Webhook ออกภายนอก",
      "updated_at": nowStr,
      "updated_by": "ระบบอัตโนมัติ (อัปเดต PC & Mobile v3.14)"
    },
    {
      "id": "ch-users-permissions-audit",
      "order": 10,
      "slug": "users-permissions-audit",
      "title": "10. ผู้ใช้งาน ตารางสิทธิ์ ตารางกำหนดสิทธิ์ 66 สิทธิ์ ผู้ใช้ออนไลน์ และประวัติการใช้งาน",
      "subtitle": "การบริหารบัญชีผู้ใช้ 3 บทบาท รีเซ็ต 2FA รายบุคคล เมทริกซ์สิทธิ์ 66 รายการ ศูนย์ผู้ใช้ออนไลน์ SSE และประวัติ Audit Trail",
      "icon": "bi-shield-check",
      "category": "admin_system",
      "audience": "permission",
      "required_permissions": [
        "page_users",
        "manage_users_permissions",
        "manage_users_totp",
        "page_permissions",
        "manage_permissions",
        "view_online_users",
        "terminate_online_sessions",
        "view_audit_log",
        "clear_audit_log"
      ],
      "summary": "สำหรับผู้ดูแลบัญชีและผู้ตรวจสอบความปลอดภัย (ทั้งบนคอมพิวเตอร์และมือถือ) ครอบคลุมการจัดการบัญชีผู้ใช้ 3 บทบาท รีเซ็ต 2FA ผู้ใช้ ตรวจสอบป้าย Passkey และ Social Login ที่ผูกไว้ และล็อกโหมดรายงานย่อรายคนใน **หน้าจัดการบัญชีผู้ใช้งาน**, การเปิด-ปิดสิทธิ์แบบ **Enterprise Dual-Layer RBAC (66 สิทธิ์: หน้า 33 / ฟังก์ชัน 33 ใน 8 โมดูลหลัก)** ที่ **หน้าตารางกำหนดสิทธิ์**, การติดตามผู้ใช้ออนไลน์แบบสตรีมสด SSE พร้อมลิงก์เข้า Fail2Ban และสั่งตัดเซสชันใน **หน้าผู้ใช้ออนไลน์** และการตรวจสอบ/ส่งออกบันทึก Audit Trail ใน **หน้าประวัติการใช้งานระบบ**",
      "route_link": "/permissions",
      "route_label": "เปิดตารางกำหนดสิทธิ์",
      "enabled": true,
      "steps": [
        {
          "id": "usr-s1",
          "title": "สร้าง แก้ไข รีเซ็ต 2FA ตรวจ Passkey และกำหนดโหมดรายงาน (PC และมือถือ)",
          "detail": "เปิด **หน้าจัดการบัญชีผู้ใช้งาน** (รองรับทั้งเวอร์ชันคอมพิวเตอร์และการ์ดบนมือถือ) แล้วกด **+ เพิ่มผู้ใช้งานใหม่** เพื่อกำหนดชื่อผู้ใช้, อีเมล, รหัสผ่านเริ่มต้น (เข้ารหัส Argon2id), บทบาท (Admin, Editor, User) และผูกเชื่อมกับรายชื่อบุคลากรใน หน้าข้อมูลบุคลากร\n- การ์ดบัญชีผู้ใช้แสดงสถานะ **2FA**, จำนวนอุปกรณ์ **Passkey (Face ID / Touch ID)** และป้ายบัญชี **Social Login** (Google / LINE / Facebook / GitHub) ที่ผู้ใช้เชื่อมต่อไว้\n- สามารถกรองตามบทบาทหรือโหมดรายงาน, ตั้งค่าบังคับใช้ **เฉพาะรายงานย่อ 7 วัน** รายบุคคล, รีเซ็ตรหัสผ่าน หรือสั่ง **รีเซ็ต 2FA (Google Authenticator)** ของผู้ใช้รายนั้นได้เมื่อได้รับสิทธิ์รีเซ็ต 2FA ผู้ใช้"
        },
        {
          "id": "usr-s2",
          "title": "กำหนดสิทธิ์แบบ Dual-Layer Matrix 66 สิทธิ์ ใน 8 โมดูลหลัก",
          "detail": "เปิด **หน้าตารางกำหนดสิทธิ์** เพื่อปรับแต่งสวิตช์เปิด-ปิดสิทธิ์ทั้ง **66 รายการ** แบ่งเป็น **ระดับหน้า (Page) 33 สิทธิ์** และ **ระดับฟังก์ชัน (Feature) 33 สิทธิ์** ครอบคลุม **8 โมดูลหลัก** แยกตามบทบาท **Admin / Editor / User**\n- นโยบาย **Dual-Layer**: ฟังก์ชันย่อยภายในหน้าจะทำงานได้ต่อเมื่อหน้าหลักที่คู่กันถูกเปิดใช้งานด้วย และจำแนกความเสี่ยงเป็น **Critical (18) / Elevated (20) / Standard**\n- มีปุ่ม **โหลดค่าแนะนำ**, **คืนค่าเริ่มต้นทั้งหมด**, **รีเซ็ตรายบทบาท** และ **บันทึกสิทธิ์ทั้งหมด** (มีผลทันทีทั้ง UI, API และหน้าคู่มือการใช้งาน)",
          "warning": "สิทธิ์เข้าหน้ากำหนดสิทธิ์และการอัปเดตสำคัญของบทบาท **Admin** ถูกล็อกเปิดไว้ตลอดเวลาเพื่อป้องกันการล็อกตัวเองออกจากระบบ"
        },
        {
          "id": "usr-s3",
          "title": "ติดตามผู้ใช้งานออนไลน์แบบสตรีมสด SSE และตัดเซสชัน",
          "detail": "เปิด **หน้าผู้ใช้ออนไลน์** เพื่อดูผู้ที่กำลังใช้งานระบบแบบเรียลไทม์ผ่าน **Streaming SSE** (อัปเดตเฉพาะรายการที่เคลื่อนไหวโดยไม่รีเฟรชหน้า)\n- แสดงตัวกรองหน้าเว็บที่กำลังเปิดใช้งาน สถานะ **กำลังเปิดดู / สลับแท็บ / พักหน้าจอ**, อุปกรณ์ (คอมพิวเตอร์/มือถือ), ระบบปฏิบัติการและเบราว์เซอร์, IP Address และเส้นทางกิจกรรมย้อนหลัง 6 รายการ\n- มีปุ่ม **ตรึงหน้าจอ**, ทางลัดสู่ **Fail2Ban (แบน/ปลดแบน IP)**, ปุ่ม **ตัดการเชื่อมต่อ** รายเซสชัน และ **ยุติเซสชันอื่นทั้งหมด** (เมื่อได้รับสิทธิ์ยุติเซสชันออนไลน์)"
        },
        {
          "id": "usr-s4",
          "title": "ตรวจสอบ ส่งออก JSON และล้างประวัติ Audit Trail (PC และมือถือ)",
          "detail": "เปิด **หน้าประวัติการใช้งานระบบ** (ทั้งมุมมองตารางบนคอมพิวเตอร์และมุมมองการ์ดบนมือถือ) เพื่อตรวจสอบประวัติกิจกรรมสำคัญทั้งหมดในระบบ (เช่น เข้าสู่ระบบ, เพิ่ม/แก้ไข/เลื่อน/ลบวาระงาน, แก้ไขภารกิจย่อยรายงานย่อ, เปลี่ยนสิทธิ์, จัดการ API/Webhook, Fail2Ban, Backup, Reboot เซิร์ฟเวอร์)\n- ค้นหาตามชื่อผู้ดำเนินการหรือกรองตามประเภทการดำเนินการ กด **สำรองข้อมูล JSON** เพื่อเก็บหลักฐาน หรือกด **ล้างประวัติทั้งหมด** (เฉพาะผู้มีสิทธิ์ล้างประวัติการใช้งาน)"
        }
      ],
      "ui_symbols": [
        {
          "id": "sym-role-admin",
          "icon_class": "bi-shield-fill-check",
          "color": "#dc2626",
          "label": "บทบาท Admin",
          "badge_text": "Admin",
          "meaning": "ผู้ดูแลระบบระดับสูงสุด เข้าถึง MySQL, Fail2Ban, 2FA, สำรองข้อมูล และสิทธิ์ทั้งหมด"
        },
        {
          "id": "sym-role-editor",
          "icon_class": "bi-pencil-fill",
          "color": "#0ea5e9",
          "label": "บทบาท Editor",
          "badge_text": "Editor",
          "meaning": "เจ้าหน้าที่บริหารวาระงาน เพิ่ม แก้ไข เลื่อน ยกเลิก และออกรายงานได้ตามสิทธิ์"
        },
        {
          "id": "sym-role-user",
          "icon_class": "bi-person-fill",
          "color": "#1e6fd9",
          "label": "บทบาท User",
          "badge_text": "User",
          "meaning": "ผู้ใช้งานทั่วไป ดูข้อมูลภายใน สร้างนัดหมายเบื้องต้น และตั้งค่าโปรไฟล์/2FA ตนเอง"
        },
        {
          "id": "sym-rbac-dual",
          "icon_class": "bi-layers-fill",
          "color": "#7c3aed",
          "label": "Dual-Layer RBAC (Page + Feature)",
          "meaning": "สิทธิ์ระดับหน้ารวมคู่สิทธิ์ระดับฟังก์ชันย่อย ป้องกันการเข้าถึงทั้ง UI และ API"
        },
        {
          "id": "sym-online",
          "icon_class": "bi-broadcast",
          "color": "#10b981",
          "label": "สตรีมสด SSE ออนไลน์",
          "meaning": "เชื่อมต่อศูนย์ติดตามผู้ใช้งานแบบเรียลไทม์พร้อมตัวเลือกตัดเซสชันและ Fail2Ban"
        }
      ],
      "screenshots": [
        {
          "id": "ss-users-setting",
          "title": "หน้าจัดการบัญชีผู้ใช้งานระบบ",
          "caption": "การ์ดบัญชีผู้ใช้แสดงบทบาท ตำแหน่ง กลุ่มฝ่าย ชุดเวร อีเมล มาตรฐานความปลอดภัย Argon2id และปุ่มเพิ่ม/แก้ไขบัญชี",
          "image_url": "/images/manual/ch09_setting.webp",
          "source_route": "/setting",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "us1",
              "num": 1,
              "x": 86,
              "y": 23,
              "title": "ปุ่ม + เพิ่มผู้ใช้งานใหม่ & กำหนดสิทธิ์",
              "detail": "เปิดฟอร์มเพิ่มบัญชีใหม่ หรือสลับไปยังหน้าตารางกำหนดสิทธิ์ RBAC"
            },
            {
              "id": "us2",
              "num": 2,
              "x": 76,
              "y": 62,
              "title": "ช่องค้นหา ตัวกรองบทบาท & โหมดรายงาน",
              "detail": "ค้นหาชื่อ/username/อีเมล และกรองตามบทบาทหรือโหมดรายงานย่อ"
            },
            {
              "id": "us3",
              "num": 3,
              "x": 50,
              "y": 82,
              "title": "การ์ดบัญชีผู้ใช้ (Argon2id / 2FA / Passkey / Social)",
              "detail": "แสดงชื่อผู้ใช้ บทบาท ตำแหน่ง ชุดเวร ป้าย 2FA/Passkey/Social และปุ่มแก้ไข/รีเซ็ต 2FA/ลบ"
            }
          ]
        },
        {
          "id": "ss-users-setting-mobile",
          "title": "จัดการบัญชีผู้ใช้งาน (มุมมองมือถือ)",
          "caption": "ค้นหา กรองบทบาท เพิ่ม แก้ไข รีเซ็ต 2FA และตรวจสอบบัญชีผู้ใช้ได้สะดวกบนหน้าจอมือถือ",
          "image_url": "/images/manual/ch10_setting_mobile.webp",
          "source_route": "/m_setting",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": []
        },
        {
          "id": "ss-permissions",
          "title": "หน้าตารางกำหนดสิทธิ์ Dual-Layer RBAC 66 สิทธิ์",
          "caption": "ควบคุมสิทธิ์ระดับหน้า (Page 33) และระดับฟังก์ชัน (Feature 33) แยก Admin / Editor / User ใน 8 โมดูลหลัก",
          "image_url": "/images/manual/ch09_permissions.webp",
          "source_route": "/permissions",
          "viewport": "desktop",
          "diagram_key": "users_permissions",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "pm1",
              "num": 1,
              "x": 50,
              "y": 48,
              "title": "การ์ดสรุปโครงสร้าง 66 สิทธิ์ (33 Page + 33 Feature)",
              "detail": "เปรียบเทียบสัดส่วนสิทธิ์และปุ่มรีเซ็ตรายบทบาทของ Admin / Editor / User"
            },
            {
              "id": "pm2",
              "num": 2,
              "x": 82,
              "y": 62,
              "title": "โหลดค่าแนะนำ / คืนค่า / บันทึกสิทธิ์ทั้งหมด",
              "detail": "ปรับสวิตช์รายข้อแล้วกดบันทึก มีผลทันทีทั้ง UI, API และคู่มือ"
            },
            {
              "id": "pm3",
              "num": 3,
              "x": 48,
              "y": 82,
              "title": "ตัวกรองระดับ Page/Feature, ความเสี่ยง และ 8 โมดูล",
              "detail": "กรองตาม Critical/Elevated/Standard, สถานะกำลังแก้ไข และหมวดหมู่โมดูล"
            }
          ]
        },
        {
          "id": "ss-online-users",
          "title": "ศูนย์ติดตามผู้ใช้งานออนไลน์แบบเรียลไทม์ SSE",
          "caption": "สตรีมข้อมูลผู้ใช้ออนไลน์สดผ่าน SSE แสดงหน้าที่กำลังเปิด อุปกรณ์ IP ปุ่ม Fail2Ban และปุ่มยุติเซสชัน",
          "image_url": "/images/manual/ch09_onlineusers.webp",
          "source_route": "/online-users",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "ou1",
              "num": 1,
              "x": 78,
              "y": 22,
              "title": "สตรีมสด, ตรึงจอ, Fail2Ban & ยุติเซสชันทั้งหมด",
              "detail": "หยุดหน้าจอชั่วคราว เปิดจัดการแบน IP หรือยุติเซสชันอื่นทั้งหมดทันที"
            },
            {
              "id": "ou2",
              "num": 2,
              "x": 48,
              "y": 45,
              "title": "ตัวกรองหน้าเว็บที่เปิด & อุปกรณ์/สถานะ",
              "detail": "กรองตามหน้าที่กำลังเปิดดู สถานะ Active/พักหน้าจอ บทบาท หรือมือถือ"
            },
            {
              "id": "ou3",
              "num": 3,
              "x": 50,
              "y": 76,
              "title": "การ์ดรายละเอียดแต่ละเซสชัน",
              "detail": "แสดงเส้นทางย้อนหลัง 6 รายการ อุปกรณ์ OS/Browser IP และปุ่มตัดการเชื่อมต่อ"
            }
          ]
        },
        {
          "id": "ss-audit-log",
          "title": "บันทึกประวัติการใช้งานระบบ Audit Trail",
          "caption": "ตรวจสอบประวัติการเข้าสู่ระบบและการเปลี่ยนแปลงข้อมูลทุกครั้ง พร้อมตัวกรองประเภทกิจกรรมและสำรอง JSON",
          "image_url": "/images/manual/ch09_audit.webp",
          "source_route": "/audit",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "au1",
              "num": 1,
              "x": 87,
              "y": 19,
              "title": "ล้างประวัติทั้งหมด & สำรองข้อมูล JSON",
              "detail": "ดาวน์โหลดไฟล์บันทึกประวัติเป็น JSON หรือล้างประวัติตามสิทธิ์"
            },
            {
              "id": "au2",
              "num": 2,
              "x": 48,
              "y": 36,
              "title": "ค้นหาและกรองประเภทการดำเนินการ",
              "detail": "ค้นหาชื่อผู้ใช้ รายละเอียด หรือกรองตามเหตุการณ์เฉพาะประเภท"
            },
            {
              "id": "au3",
              "num": 3,
              "x": 50,
              "y": 68,
              "title": "ตารางบันทึกประวัติย้อนหลัง",
              "detail": "แสดงวันเวลา ผู้ดำเนินการ รหัสกิจกรรม และข้อความรายละเอียดการเปลี่ยนแปลง"
            }
          ]
        },
        {
          "id": "ss-audit-mobile",
          "title": "ประวัติการใช้งานระบบ (มุมมองมือถือ)",
          "caption": "ตรวจสอบบันทึกการกระทำของผู้ใช้งานและการเปลี่ยนแปลงข้อมูลสำคัญบนสมาร์ตโฟน",
          "image_url": "/images/manual/ch10_audit_mobile.webp",
          "source_route": "/m_audit",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": []
        }
      ],
      "notes": "การเปลี่ยนแปลงสิทธิ์ใน **หน้าตารางกำหนดสิทธิ์** มีผลทันทีทั้งการแสดงผลเมนู ปุ่มคำสั่ง และ API Endpoint โดยไม่ต้องรีสตาร์ตเซิร์ฟเวอร์ พร้อมบันทึกลง **หน้าประวัติการใช้งานระบบ** ทุกครั้ง",
      "updated_at": nowStr,
      "updated_by": "ระบบอัตโนมัติ (อัปเดต PC & Mobile v3.14)"
    },
    {
      "id": "ch-system-backup-manual",
      "order": 11,
      "slug": "system-settings-backup-maintenance",
      "title": "11. ตั้งค่าระบบ 7 แท็บ (Fail2Ban & 2FA), สำรอง .tar, ไฟล์ซ้ำ, ศูนย์อัปเดตระบบอัจฉริยะ & คู่มือ",
      "subtitle": "ตั้งค่าแบรนด์ แคช MySQL SMTP เอกสาร PDPA/คุกกี้, ระบบป้องกัน Fail2Ban, นโยบาย 2FA ทั้งระบบ, สำรอง .tar, ล้างไฟล์ซ้ำ, Smart Update และ Capture คู่มือ",
      "icon": "bi-gear-fill",
      "category": "admin_system",
      "audience": "permission",
      "required_permissions": [
        "page_system_settings",
        "manage_system_settings",
        "manage_legal_documents",
        "manage_fail2ban",
        "manage_system_totp",
        "backup_system",
        "restore_backup",
        "inspect_duplicate_files",
        "cleanup_duplicate_files",
        "manage_smart_updates",
        "page_changelogs",
        "manage_changelog",
        "page_manual",
        "manage_manual"
      ],
      "summary": "คู่มือศูนย์ควบคุมโครงสร้างพื้นฐานและความปลอดภัยระดับผู้ดูแลระบบ (ทั้งบนคอมพิวเตอร์และมือถือ): **ตั้งค่าระบบ 7 แท็บ** รวมถึง **Fail2Ban ป้องกันการเดารหัสผ่าน**, **Google Authenticator 2FA Policy ทั้งระบบ**, และ **เอกสารกฎหมาย 3 ฉบับ (นโยบายคุ้มครองข้อมูลส่วนบุคคล ข้อกำหนดการใช้งาน และประกาศคุกกี้)**, ศูนย์สำรองและกู้คืนข้อมูล .tar และ Google Drive, สแกนไฟล์ซ้ำ SHA-256 และ **บำรุงรักษาความสะอาดพื้นที่ดิสก์อัตโนมัติ (Disk Hygiene)**, **Smart Update Engine**, บันทึกการเปลี่ยนแปลง (**หน้าบันทึกการเปลี่ยนแปลงระบบ**, **หน้าจัดการบันทึกการเปลี่ยนแปลง**) และ **Manual Studio & Live Capture**",
      "route_link": "/system-settings",
      "route_label": "เปิดหน้าตั้งค่าระบบ",
      "enabled": true,
      "steps": [
        {
          "id": "sys-s1",
          "title": "ตั้งค่าแบรนด์ แคช MySQL บริการ SMTP และเอกสาร PDPA/คุกกี้ 3 ฉบับ (PC และมือถือ)",
          "detail": "**หน้าตั้งค่าระบบ** มีทั้งหมด **7 แท็บ** (รองรับเมนูแท็บเลื่อนแนวนอนบนมือถือ) พร้อมแผงสถานะความพร้อมด้านบนและ Live Preview:\n- **1. อัตลักษณ์และแบรนด์**: อัปโหลดโลโก้ แก้ไขชื่อระบบ ชื่อหน่วยงาน Footer (`{YEAR}` แทนปี พ.ศ. อัตโนมัติ) ข้อความแจ้งเตือนแคช พร้อมดู **สถิติความยินยอมการเก็บแคช (Cache Consent Tracking)**\n- **2. ฐานข้อมูล MySQL / 3. บริการ Google & LINE / 4. ระบบอีเมล SMTP**: กำหนดค่าเชื่อมต่อฐานข้อมูล (พร้อมระบบ **Persistent Sessions** บน MySQL ป้องกันหลุดล็อกอินเมื่อรีสตาร์ต) อีเมลส่ง OTP และอัปเกรด Schema\n- **5. นโยบาย & ข้อกำหนด**: แก้ไขเอกสารกฎหมายครบ 3 ฉบับ ได้แก่ หน้านโยบายคุ้มครองข้อมูลส่วนบุคคล, หน้าข้อกำหนดการใช้งาน และ หน้าประกาศการใช้คุกกี้ บันทึกลงฐานข้อมูล MySQL โดยตรง"
        },
        {
          "id": "sys-s2",
          "title": "บริหารระบบความปลอดภัย Fail2Ban และ Google Authenticator 2FA",
          "detail": "ในแท็บ **6. ความปลอดภัย Fail2Ban** (สำหรับผู้มีสิทธิ์จัดการ Fail2Ban):\n- เปิด/ปิด Fail2Ban อัตโนมัติ กำหนดจำนวนครั้งผิดสูงสุด (3–20+ ครั้ง), ช่วงเวลานับความผิดพลาด, ระยะเวลาแบน หรือเลือก **แบนถาวร**, เพิ่ม IP / CIDR ใน **Whitelist** (พร้อมปุ่มเพิ่ม IP ปัจจุบันป้องกันการล็อกตัวเอง), สั่ง **Manual IP Ban** และดูตาราง **Banned IPs / Watched IPs** พร้อมปุ่มปลดแบนแบบเรียลไทม์\n- ในแท็บ **7. Google Authenticator 2FA** (สำหรับผู้มีสิทธิ์ตั้งค่า 2FA ทั้งระบบ): เปิด/ปิดระบบ 2FA ทั้งระบบ, ตั้ง **นโยบายบังคับใช้ (Enforcement Policy)** (สมัครใจ / บังคับเฉพาะ Admin / Admin + Editor / บังคับทุกคน), ตั้งค่า **Time Drift**, **Issuer Name**, เปิด/ปิด **Backup Codes 8 ชุด**, และติดตามสถิติการเปิดใช้งานรายบทบาท"
        },
        {
          "id": "sys-s3",
          "title": "สำรองและกู้คืนข้อมูลแพ็กเกจไฟล์สำรอง พร้อมอัปโหลดขึ้น Google Drive (PC และมือถือ)",
          "detail": "เปิด **หน้าสำรองและกู้คืนข้อมูล** (รองรับทั้งเวอร์ชันคอมพิวเตอร์และการ์ดบนมือถือ) เพื่อตรวจดูเกจ **ฐานข้อมูล MySQL / คลังไฟล์สำรอง / สำรองอัตโนมัติ 24 ชม. / Google Drive** และจัดการสำรองข้อมูล:\n- เลือกสร้างไฟล์สำรองชุดเต็ม (Full), เฉพาะข้อมูล MySQL หรือเฉพาะไฟล์เว็บ พร้อมอัปโหลดขึ้น Google Drive อัตโนมัติหรือตั้งเวลา 24 ชม.\n- ดาวน์โหลดไฟล์สำรองหรือสั่งกู้คืนจากแท็บ **กู้คืนข้อมูล (Restore)** (เมื่อได้รับสิทธิ์กู้คืนข้อมูล) ได้ทันที"
        },
        {
          "id": "sys-s4",
          "title": "สแกนไฟล์ซ้ำ SHA-256 บำรุงรักษาพื้นที่ดิสก์ และอัปเดตผ่าน Smart Update Engine",
          "detail": "เปิด **หน้าตรวจสอบไฟล์ซ้ำ** เลือกขอบเขตสแกน แล้วกด **สแกนใหม่** เพื่อตรวจหาไฟล์ที่ค่า Hash **SHA-256** ตรงกันทุกไบต์และไฟล์ที่ไม่มีการอ้างอิง จากนั้นกด **ล้างไฟล์ซ้ำทั้งหมด** (ตามสิทธิ์ตรวจสอบและล้างไฟล์ซ้ำ) โดยระบบจะรวมอ้างอิงในฐานข้อมูลอัตโนมัติก่อนลบ พร้อมมีระบบ **Disk Hygiene & Health Alerts** คอยล้างไฟล์ชั่วคราวและแจ้งเตือนพื้นที่ดิสก์อัตโนมัติ\n- เปิด **หน้าศูนย์อัปเดตระบบอัจฉริยะ** เพื่อเช็กเวอร์ชันจาก GitHub, สแกน Local SHA-256 Diff, อัปเดต Frontend แบบ **No Restart**, แก้ไขโค้ด/จัดการปลั๊กอิน, ตรวจ Worker/DB และดูคู่มือโครงสร้างไฟล์ A–F"
        },
        {
          "id": "sys-s5",
          "title": "จัดการบันทึกเวอร์ชันและแก้ไข/Capture คู่มือทั้ง PC และ Mobile",
          "detail": "ดูประวัติการพัฒนาทุกเวอร์ชันได้ที่ **หน้าบันทึกการเปลี่ยนแปลงระบบ** (กรองเฉพาะรุ่นที่มีภาพประกอบ หรือตามซีรีส์รุ่น `3.x / 2.x / 1.x`) และเพิ่ม/แก้ไขประกาศเวอร์ชันพร้อม Rich Text และอัปโหลดรูป WebP ได้ที่ **หน้าจัดการบันทึกการเปลี่ยนแปลง**\n- ผู้มีสิทธิ์จัดการคู่มือสามารถกด **แก้ไขคู่มือ & Capture หน้าเว็บ** บน **หน้าคู่มือการใช้งาน** (และใช้เมนู **ทดลองดูตามสิทธิ์**) เพื่อเพิ่ม/จัดเรียงหมวดบทเรียน **Capture ภาพหน้าเว็บจริง** (ทั้งมุมมองคอมพิวเตอร์และมือถือ, โหมดสว่าง/มืด) วางภาพ Ctrl+V ปักหมุด `1-2-3` ชี้ตำแหน่ง และบันทึกลง MySQL ทันที",
          "tip": "ก่อนอัปเดตระบบผ่าน Smart Update หรือกู้คืนฐานข้อมูลจากไฟล์สำรอง แนะนำให้สร้างไฟล์สำรองล่าสุดเก็บไว้บน Google Drive ทุกครั้ง"
        },
        {
          "id": "su-vercel-note",
          "title": "ศูนย์อัปเดตระบบอัจฉริยะ (Smart Update) และส่วน GitHub & Releases",
          "detail": "ส่วน **GitHub & Releases** ในศูนย์อัปเดตระบบอัจฉริยะได้รับการปรับดีไซน์เป็นสไตล์โมโนโครมที่สอดคล้องกันทั้งระบบ:\n- รองรับทั้ง **โหมดสว่าง (Light)** และ **โหมดมืดโทน Obsidian (Dark)** พร้อมเส้นขอบ 1px คมชัด ปุ่มหลัก/ปุ่มรองสีโมโนโครม และแสดงตัวเลขเวอร์ชัน รหัสการบันทึก (Commit) และเวลาแบบจัดหลักตรงกัน (`tabular-nums`)\n- **บนคอมพิวเตอร์ (PC)**: แสดงสองคอลัมน์คู่กัน ทั้งสถานะการเชื่อมต่อ GitHub ความคืบหน้าการอัปเดต และกล่องเทียบไฟล์ที่เปลี่ยนในระบบกับประวัติ Releases\n- **บนมือถือ (Mobile)**: กล่องข้อมูลจะเรียงต่อกันในแนวตั้งอัตโนมัติ เพื่อให้เลื่อนดูสถานะ ตรวจสอบไฟล์ และควบคุมการอัปเดตได้สะดวกไม่ตกขอบจอ"
        }
      ],
      "ui_symbols": [
        {
          "id": "sym-fail2ban",
          "icon_class": "bi-shield-exclamation",
          "color": "#dc2626",
          "label": "Fail2Ban ป้องกัน Brute-Force",
          "meaning": "ตรวจจับการเดารหัสผ่าน/OTP ผิดซ้ำ แบน IP อัตโนมัติ พร้อม Whitelist CIDR"
        },
        {
          "id": "sym-2fa-sys",
          "icon_class": "bi-qr-code",
          "color": "#0f172a",
          "label": "นโยบาย Google Authenticator (2FA)",
          "meaning": "กำหนดการบังคับใช้ 2FA รายบทบาท Time Drift และรหัสสำรอง 8 ชุด"
        },
        {
          "id": "sym-mysql",
          "icon_class": "bi-database-check",
          "color": "#10b981",
          "label": "MySQL Connected & Persistent Session",
          "meaning": "เชื่อมต่อฐานข้อมูล MySQL อ่าน-เขียนเรียลไทม์ จัดเก็บเซสชันถาวรและเอกสารกฎหมาย 3 ฉบับ (PDPA / ข้อกำหนดการใช้งาน / คุกกี้)"
        },
        {
          "id": "sym-backup",
          "icon_class": "bi-archive-fill",
          "color": "#0ea5e9",
          "label": "ไฟล์สำรอง .tar & Google Drive",
          "meaning": "แพ็กเกจรวมไฟล์ระบบ ไฟล์อัปโหลด และฐานข้อมูล MySQL .sql พร้อมสำรองขึ้นคลาวด์"
        },
        {
          "id": "sym-dedup",
          "icon_class": "bi-files",
          "color": "#f59e0b",
          "label": "สแกนไฟล์ซ้ำ SHA-256",
          "meaning": "ตรวจจับไฟล์ซ้ำและอัปโหลดไม่ได้ใช้ เพื่อรวมการอ้างอิงและลดพื้นที่จัดเก็บ"
        },
        {
          "id": "sym-smart-update",
          "icon_class": "bi-rocket-takeoff-fill",
          "color": "#7c3aed",
          "label": "Smart Update Zero-Downtime",
          "meaning": "ซิงค์โค้ด GitHub ตรวจ Diff และอัปเดต Frontend/ปลั๊กอินพร้อมระบบย้อนกลับ"
        },
        {
          "id": "sym-capture",
          "icon_class": "bi-camera-fill",
          "color": "#4f46e5",
          "label": "Capture หน้าเว็บลงคู่มือ",
          "meaning": "จับภาพหน้าจอเว็บจริงหรืออัปโหลดภาพพร้อมปักหมุดคำอธิบายได้ในตัว"
        }
      ],
      "screenshots": [
        {
          "id": "ss-system-settings",
          "title": "หน้าตั้งค่าระบบ แบรนด์ Live Preview & สถิติความยินยอมแคช",
          "caption": "ปรับแต่งโลโก้ ชื่อระบบ หน่วยงาน Footer {YEAR} ข้อความแบนเนอร์แคช และดูสถิติการยอมรับแคชของผู้ใช้",
          "image_url": "/images/manual/ch10_systemsettings.webp",
          "source_route": "/system-settings",
          "viewport": "desktop",
          "diagram_key": "system_admin",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "sa1",
              "num": 1,
              "x": 28,
              "y": 36,
              "title": "ฟอร์มตั้งค่าแบรนด์ โลโก้ & ข้อความแคช",
              "detail": "อัปโหลดโลโก้ เปลี่ยนชื่อระบบ หน่วยงาน ข้อความ Footer {YEAR} และแบนเนอร์แคช"
            },
            {
              "id": "sa2",
              "num": 2,
              "x": 76,
              "y": 24,
              "title": "Live Preview แถบเมนูและส่วนท้าย",
              "detail": "แสดงตัวอย่างแถบเมนูด้านบนและ Footer แบบเรียลไทม์ขณะพิมพ์"
            },
            {
              "id": "sa3",
              "num": 3,
              "x": 28,
              "y": 82,
              "title": "สถิติความยินยอมการเก็บแคช (Cache Consent)",
              "detail": "ติดตามยอดผู้กดยอมรับ ไม่ยอมรับ ถอนความยินยอม และประวัติอุปกรณ์ล่าสุด"
            },
            {
              "id": "sa4",
              "num": 4,
              "x": 90,
              "y": 96,
              "title": "แถบบันทึก / รีเซ็ตการตั้งค่า",
              "detail": "กดบันทึกเพื่อเขียนค่าลงระบบและฐานข้อมูล MySQL ทันที"
            }
          ]
        },
        {
          "id": "ss-system-fail2ban",
          "title": "แท็บ 6. ระบบความปลอดภัย Fail2Ban ป้องกันการเดารหัสผ่าน",
          "caption": "กำหนดเกณฑ์แบน IP อัตโนมัติ, CIDR Whitelist, สั่งแบน IP ด้วยตนเอง และตาราง IP ที่ถูกแบน/เฝ้าระวัง",
          "image_url": "/images/manual/ch10_systemsettings_fail2ban.webp",
          "source_route": "/system-settings#tab-fail2ban",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "fb1",
              "num": 1,
              "x": 76,
              "y": 4,
              "title": "แท็บ 6. ความปลอดภัย Fail2Ban",
              "detail": "เปิดแผงควบคุมการแบน IP อัตโนมัติและ Manual IP Ban"
            },
            {
              "id": "fb2",
              "num": 2,
              "x": 26,
              "y": 48,
              "title": "นโยบายแบนอัตโนมัติ & Whitelist CIDR",
              "detail": "กำหนดจำนวนครั้งผิดสูงสุด ช่วงเวลา ระยะเวลาแบน/แบนถาวร และ IP ที่ยกเว้น"
            },
            {
              "id": "fb3",
              "num": 3,
              "x": 75,
              "y": 36,
              "title": "สั่งแบน IP ด้วยตนเอง & สรุปสถานะ",
              "detail": "ระบุ IP ที่ต้องการแบนพร้อมเหตุผล และดูยอด IP ถูกแบน/เฝ้าระวัง"
            },
            {
              "id": "fb4",
              "num": 4,
              "x": 50,
              "y": 90,
              "title": "ตารางรายการ Banned IPs",
              "detail": "ตรวจสอบเวลาคงเหลือ สาเหตุ และกดปลดแบนราย IP หรือทั้งหมดได้ทันที"
            }
          ]
        },
        {
          "id": "ss-system-totp",
          "title": "แท็บ 7. ตั้งค่า Google Authenticator 2FA ทั้งระบบ",
          "caption": "เปิด/ปิด 2FA ทั้งระบบ กำหนดนโยบายบังคับใช้รายบทบาท Time Drift, Backup Codes และดูสถิติการใช้งาน",
          "image_url": "/images/manual/ch10_systemsettings_totp.webp",
          "source_route": "/system-settings#tab-totp",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "tp1",
              "num": 1,
              "x": 90,
              "y": 15,
              "title": "แท็บ 7. Google Authenticator (2FA)",
              "detail": "เข้าสู่ศูนย์ควบคุมการยืนยันตัวตน 2 ชั้นสำหรับผู้ใช้ทั้งระบบ"
            },
            {
              "id": "tp2",
              "num": 2,
              "x": 28,
              "y": 52,
              "title": "นโยบายบังคับใช้ Time Drift & Backup Codes",
              "detail": "เลือกว่าให้เปิดตามสมัครใจหรือบังคับ Admin/Editor/ทุกคน และอนุญาต Backup Codes"
            },
            {
              "id": "tp3",
              "num": 3,
              "x": 78,
              "y": 50,
              "title": "สถิติเปิดใช้งาน 2FA & ทางลัดตั้งค่า/รีเซ็ต",
              "detail": "ดูยอดผู้ใช้ที่เปิด 2FA แยกตามบทบาท พร้อมปุ่มตั้งค่า 2FA ของฉันและรีเซ็ตผู้ใช้"
            }
          ]
        },
        {
          "id": "ss-backup-center",
          "title": "ศูนย์สำรองและกู้คืนข้อมูลทั้งระบบ (.tar / Google Drive)",
          "caption": "แสดงเกจสถานะ MySQL, คลังไฟล์, คิวอัตโนมัติ 24 ชม., Google Drive และแท็บสำรอง/กู้คืนข้อมูล",
          "image_url": "/images/manual/ch10_backup.webp",
          "source_route": "/backup",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "bk1",
              "num": 1,
              "x": 82,
              "y": 24,
              "title": "ทางลัดจัดการ Drive, ศูนย์ LINE และตรวจไฟล์ซ้ำ",
              "detail": "สลับไปหน้าเชื่อม Drive, ตั้งเวลา LINE หรือตรวจไฟล์ซ้ำก่อนสร้างสำรอง"
            },
            {
              "id": "bk2",
              "num": 2,
              "x": 50,
              "y": 60,
              "title": "เกจสถานะ MySQL, คิว 24 ชม. & Google Drive",
              "detail": "ติดตามสถานะฐานข้อมูล จำนวนไฟล์ในคลัง/Drive และสวิตช์สำรองอัตโนมัติ"
            },
            {
              "id": "bk3",
              "num": 3,
              "x": 42,
              "y": 95,
              "title": "แท็บสำรองทันที คลังแพ็กเกจ ตั้งเวลา & กู้คืน",
              "detail": "สลับสร้างแพ็กเกจสำรอง จัดการคลังไฟล์ หรือ Restore ข้อมูลกลับคืน"
            }
          ]
        },
        {
          "id": "ss-backup-mobile",
          "title": "สำรองและกู้คืนข้อมูล (มุมมองมือถือ)",
          "caption": "ตรวจสอบเกจความพร้อมฐานข้อมูล คลังสำรอง Google Drive และสั่งสำรองข้อมูลได้จากสมาร์ตโฟน",
          "image_url": "/images/manual/ch11_backup_mobile.webp",
          "source_route": "/m_backup",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": []
        },
        {
          "id": "ss-duplicate-files",
          "title": "ศูนย์ตรวจสอบและล้างไฟล์ซ้ำบนเซิร์ฟเวอร์ (SHA-256)",
          "caption": "ตรวจจับไฟล์ซ้ำและไฟล์อัปโหลดที่ไม่ได้ใช้งาน พร้อมอัปเดตลิงก์ฐานข้อมูลอัตโนมัติก่อนลบ",
          "image_url": "/images/manual/ch10_duplicatefiles.webp",
          "source_route": "/duplicate-files",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "df1",
              "num": 1,
              "x": 74,
              "y": 42,
              "title": "เลือกขอบเขต สแกนใหม่ & ล้างไฟล์ซ้ำทั้งหมด",
              "detail": "ระบุโฟลเดอร์เป้าหมาย กดสแกน SHA-256 หรือสั่งล้างไฟล์ส่วนเกินในคลิกเดียว"
            },
            {
              "id": "df2",
              "num": 2,
              "x": 24,
              "y": 52,
              "title": "แท็บกลุ่มไฟล์ซ้ำ อัปโหลดไม่ได้ใช้ & สรุปโฟลเดอร์",
              "detail": "ตรวจสอบกลุ่มไฟล์ซ้ำ ไฟล์ที่ไม่ได้อ้างอิงในฐานข้อมูล และประวัติการล้างไฟล์"
            }
          ]
        },
        {
          "id": "ss-smart-updates",
          "title": "ศูนย์อัปเดตระบบอัจฉริยะ Enterprise Smart Update Engine",
          "caption": "ตรวจสอบอัปเดตจาก GitHub สแกน SHA-256 Diff จัดการปลั๊กอิน และอัปเดต Frontend แบบ No Restart",
          "image_url": "/images/manual/ch10_smartupdates.webp",
          "source_route": "/smart-updates",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "su1",
              "num": 1,
              "x": 82,
              "y": 23,
              "title": "ปุ่มตรวจสอบอัปเดต อัปเดตทั้งหมด & คู่มือไฟล์ A–F",
              "detail": "เช็กเวอร์ชันล่าสุด อัปเดตระบบ หรือเปิดดูโครงสร้างหมวดหมู่ไฟล์ A–F"
            },
            {
              "id": "su2",
              "num": 2,
              "x": 78,
              "y": 36,
              "title": "อัปเดต Frontend (No Restart) & Pipeline",
              "detail": "อัปเดตหน้าเว็บพร้อมดูรายละเอียด Pipeline โดยไม่ต้องรีสตาร์ตโปรเซส"
            },
            {
              "id": "su3",
              "num": 3,
              "x": 40,
              "y": 44,
              "title": "5 แท็บควบคุม: GitHub / แพ็กเกจ / โค้ด / Plugins / ตั้งค่า",
              "detail": "ซิงค์ GitHub อัปโหลดแพ็กเกจ แก้ไขโค้ด หรือตรวจสถานะ Plugins, Worker & DB"
            },
            {
              "id": "su4",
              "num": 4,
              "x": 50,
              "y": 72,
              "title": "สถานะ GitHub, Local SHA-256 Diff & Releases",
              "detail": "เปรียบเทียบ SHA-256 กับ Release ปัจจุบันและดูประวัติเวอร์ชัน Frontend"
            }
          ]
        },
        {
          "id": "ss-changelogs",
          "title": "หน้าบันทึกการเปลี่ยนแปลงระบบ Changelog",
          "caption": "แสดงประวัติเวอร์ชันล่าสุดตั้งแต่อดีตจนถึงปัจจุบัน พร้อมตัวกรองซีรีส์รุ่นและสารบัญเวอร์ชัน",
          "image_url": "/images/manual/ch10_changelogs.webp",
          "source_route": "/changelogs",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "cl1",
              "num": 1,
              "x": 80,
              "y": 26,
              "title": "ตัวกรองภาพประกอบ & ปุ่มจัดการ Changelog",
              "detail": "กรองเฉพาะรุ่นที่มีภาพประกอบ ดูทั้งหมดในหน้าเดียว หรือเข้าแก้ไข Changelog"
            },
            {
              "id": "cl2",
              "num": 2,
              "x": 36,
              "y": 48,
              "title": "ตัวกรองซีรีส์ (3.x/2.x/1.x) และประเภท",
              "detail": "คัดแยกฟีเจอร์ใหม่ ปรับปรุง แก้ไขบั๊ก ความปลอดภัย เลิกใช้งาน และนำออก"
            },
            {
              "id": "cl3",
              "num": 3,
              "x": 86,
              "y": 55,
              "title": "สารบัญเวอร์ชัน & สัดส่วนการอัปเดตด้านขวา",
              "detail": "คลิกกระโดดไปยังเวอร์ชันที่ต้องการอ่านรายละเอียดได้ทันที"
            }
          ]
        },
        {
          "id": "ss-add-changelog",
          "title": "หน้าจัดการและเพิ่มบันทึกการเปลี่ยนแปลงระบบ",
          "caption": "เพิ่ม แก้ไข ลบประกาศเวอร์ชัน อัปโหลดภาพประกอบ Rich Text WebP และจัดการดัชนีเวอร์ชันใน MySQL",
          "image_url": "/images/manual/ch10_add_changelog.webp",
          "source_route": "/add_changelog",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "ac1",
              "num": 1,
              "x": 38,
              "y": 45,
              "title": "ฟอร์มกรอกเวอร์ชัน (+ ถัดไป) วันที่ และประเภท",
              "detail": "ระบุเลขเวอร์ชันหรือกด + ถัดไปอัตโนมัติ กำหนดวันที่เผยแพร่ และผู้บันทึก"
            },
            {
              "id": "ac2",
              "num": 2,
              "x": 38,
              "y": 76,
              "title": "ตัวแก้ไข Rich Text & อัปโหลดภาพ WebP",
              "detail": "จัดรูปแบบข้อความและแนบภาพประกอบโดยระบบบีบอัดเป็น WebP อัตโนมัติ"
            },
            {
              "id": "ac3",
              "num": 3,
              "x": 86,
              "y": 55,
              "title": "ดัชนีเวอร์ชันทั้งหมดในฐานข้อมูล",
              "detail": "คลิกไอคอนดินสอเพื่อแก้ไขรายละเอียดย้อนหลังหรือจัดการรายการใน MySQL"
            }
          ]
        },
        {
          "id": "ss-manual-studio",
          "title": "หน้าคู่มือการใช้งานพร้อมเครื่องมือแก้ไขและทดลองดูตามสิทธิ์",
          "caption": "แสดงปุ่มแก้ไขคู่มือ & Capture หน้าเว็บจริง ปุ่มทดลองดูตามสิทธิ์ และเครื่องมือระดับบทเรียน",
          "image_url": "/images/manual/ch10_manual_studio.webp",
          "source_route": "/manual",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "mn1",
              "num": 1,
              "x": 83,
              "y": 26,
              "title": "ปุ่มพิมพ์คู่มือ & แก้ไข/Capture หน้าเว็บ",
              "detail": "เปิด Manual Editor & Live Capture Studio เพื่อแก้ไขหรือจับภาพหน้าจอใหม่"
            },
            {
              "id": "mn2",
              "num": 2,
              "x": 46,
              "y": 40,
              "title": "แถบหมวดหมู่ & ทดลองดูตามสิทธิ์",
              "detail": "สลับดูมุมมองคู่มือเสมือนเป็นบุคคลทั่วไป User / Editor / Admin"
            },
            {
              "id": "mn3",
              "num": 3,
              "x": 78,
              "y": 70,
              "title": "ปุ่มลัดประจำหมวดบทเรียน",
              "detail": "เปิดหน้าเว็บจริง สั่ง Capture ภาพเข้าหมวดนี้ หรือแก้ไขหมวดบทเรียนโดยตรง"
            }
          ]
        },
        {
          "id": "ss-manual-editor",
          "title": "หน้าต่างแก้ไขคู่มือและ Live Capture Studio",
          "caption": "แก้ไขขั้นตอน สัญลักษณ์ จับภาพหน้าเว็บจริงทั้งคอมพิวเตอร์และมือถือ วางภาพ Ctrl+V และปักหมุดคำอธิบายบนภาพ",
          "image_url": "/images/manual/ch10_manual_editor.webp",
          "source_route": "/manual",
          "viewport": "desktop",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "me_m1",
              "num": 1,
              "x": 16,
              "y": 45,
              "title": "รายการหมวดบทเรียนในคู่มือ",
              "detail": "เลือกหมวดที่ต้องการแก้ไข จัดลำดับ เพิ่มหมวดใหม่ Capture ทั้งหมด หรือรีเซ็ตค่าเริ่มต้น"
            },
            {
              "id": "me_m2",
              "num": 2,
              "x": 48,
              "y": 14,
              "title": "แท็บข้อมูล & สิทธิ์ / ขั้นตอน / สัญลักษณ์ / Capture & หมุด",
              "detail": "ปรับแก้เนื้อหาทุกส่วนของบทเรียนและกำหนดสิทธิ์ผู้เข้าชม"
            },
            {
              "id": "me_m3",
              "num": 3,
              "x": 58,
              "y": 62,
              "title": "เครื่องมือ Live Capture & ปักหมุดบนภาพ",
              "detail": "เลือกหน้าที่ต้องการ Capture ภาพหน้าเว็บจริง อัปโหลด/วางภาพ แล้วปักหมุด 1-2-3 บันทึกเข้า MySQL"
            }
          ]
        },
        {
          "id": "ss-systemsettings-mobile",
          "title": "ตั้งค่าระบบ (มุมมองมือถือ)",
          "caption": "เข้าถึงการตั้งค่าแบรนด์ ระบบความปลอดภัย Fail2Ban การยืนยันตัวตน 2 ชั้น และฐานข้อมูลบนหน้าจอมือถือ",
          "image_url": "/images/manual/ch11_systemsettings_mobile.webp",
          "source_route": "/m_system_settings",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": []
        },
        {
          "id": "ss-manual-mobile",
          "title": "หน้าคู่มือการใช้งาน (มุมมองมือถือ)",
          "caption": "คู่มือการใช้งานบนสมาร์ตโฟนพร้อมตัวเลือกทดลองดูตามสิทธิ์ ช่องค้นหา สารบัญแบบพับเปิดได้ และปุ่มดึงเมนูสไลด์ด้านข้างเพียงปุ่มเดียว",
          "image_url": "/images/manual/ch11_manual_mobile.webp",
          "source_route": "/manual",
          "viewport": "mobile",
          "captured_at": nowStr,
          "annotations": [
            {
              "id": "mnm1",
              "num": 1,
              "x": 92,
              "y": 31,
              "title": "ปุ่มดึงเมนูสไลด์ขอบจอ (ปุ่มเดียว)",
              "detail": "แตะเพื่อเปิดลิ้นชักเมนูทั้งหมด หรือกดค้างแล้วลากย้ายตำแหน่งขึ้น-ลงและซ้าย-ขวาได้"
            },
            {
              "id": "mnm2",
              "num": 2,
              "x": 50,
              "y": 40,
              "title": "ปุ่มพิมพ์คู่มือและโหมดแก้ไข",
              "detail": "สั่งพิมพ์คู่มือหรือเปิดหน้าต่างแก้ไขเนื้อหาและจับภาพหน้าจอใหม่"
            },
            {
              "id": "mnm3",
              "num": 3,
              "x": 50,
              "y": 58,
              "title": "กรองหมวดหมู่และทดลองดูตามสิทธิ์",
              "detail": "เลือกหมวดหมู่ที่ต้องการอ่านหรือจำลองการมองเห็นตามระดับสิทธิ์"
            }
          ]
        }
      ],
      "notes": "ระบบจะป้องกันไม่ให้ Admin สั่งแบน IP ปัจจุบันของตนเองใน Fail2Ban และหากตั้งค่า Whitelist CIDR ไว้ IP ในรายการจะถูกปลดแบนและยกเว้นอัตโนมัติ",
      "updated_at": nowStr,
      "updated_by": "ระบบอัตโนมัติ (อัปเดต PC & Mobile v3.14)"
    }
  ];

  return {
    title: `คู่มือการใช้งาน ${siteTitle}`,
    subtitle: `${orgName} — ครอบคลุมทั้งการใช้งานบนคอมพิวเตอร์ (PC) และมือถือ (Mobile) พร้อมภาพหน้าจอจริงล่าสุด`,
    version,
    intro: "คู่มือนี้ออกแบบให้แสดงเฉพาะเนื้อหา ขั้นตอน และเครื่องมือที่ตรงกับระดับสิทธิ์ผู้ใช้งานของคุณ ครอบคลุมการใช้งานทั้งบนคอมพิวเตอร์ (PC) และสมาร์ตโฟน (Mobile) ทั้งโหมดสว่างและโหมดมืดโทน Obsidian พร้อมภาพหน้าจอจริงล่าสุด จุดหมายเลขชี้ตำแหน่งสำคัญ และคำอธิบายสัญลักษณ์ทุกหมวด โดยผู้ดูแลระบบสามารถแก้ไขเพิ่มเติมหรือจับภาพหน้าจอใหม่มาอัปเดตได้ตลอดเวลา",
    updated_at: nowStr,
    updated_by: 'ระบบอัตโนมัติ (อัปเดต PC & Mobile v3.14)',
    chapters,
  };
}

function normalizeSteps(rawSteps: unknown, chIdx: number): ManualStepItem[] {
  if (!Array.isArray(rawSteps)) return [];
  const out: ManualStepItem[] = [];
  rawSteps.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const obj = item as Record<string, unknown>;
    const title = String(obj.title || '').trim().slice(0, 220);
    const detail = String(obj.detail || '').trim().slice(0, 6000);
    if (!title && !detail) return;
    const tip = String(obj.tip || '').trim().slice(0, 1200) || undefined;
    const warning = String(obj.warning || '').trim().slice(0, 1200) || undefined;
    out.push({
      id: String(obj.id || `step-${chIdx + 1}-${idx + 1}`).trim().slice(0, 80),
      title: title || `ขั้นตอนที่ ${out.length + 1}`,
      detail,
      tip,
      warning,
    });
  });
  return out;
}

function normalizeSymbols(rawSymbols: unknown, chIdx: number): ManualSymbolItem[] {
  if (!Array.isArray(rawSymbols)) return [];
  const out: ManualSymbolItem[] = [];
  rawSymbols.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const obj = item as Record<string, unknown>;
    const label = String(obj.label || '').trim().slice(0, 140);
    const meaning = String(obj.meaning || '').trim().slice(0, 800);
    if (!label && !meaning) return;
    const badgeText = String(obj.badge_text || '').trim().slice(0, 40) || undefined;
    out.push({
      id: String(obj.id || `sym-${chIdx + 1}-${idx + 1}`).trim().slice(0, 80),
      icon_class: sanitizeIconClass(obj.icon_class, 'bi-info-circle-fill'),
      color: sanitizeHexOrColor(obj.color, '#1e6fd9'),
      label: label || 'สัญลักษณ์',
      badge_text: badgeText,
      meaning,
    });
  });
  return out;
}

function normalizeAnnotations(rawPins: unknown): ManualAnnotationPin[] {
  if (!Array.isArray(rawPins)) return [];
  const out: ManualAnnotationPin[] = [];
  rawPins.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const obj = item as Record<string, unknown>;
    const xRaw = Number(obj.x);
    const yRaw = Number(obj.y);
    const x = Number.isFinite(xRaw) ? Math.max(2, Math.min(98, Math.round(xRaw * 10) / 10)) : 50;
    const y = Number.isFinite(yRaw) ? Math.max(2, Math.min(98, Math.round(yRaw * 10) / 10)) : 50;
    const numRaw = Number(obj.num);
    const num = Number.isFinite(numRaw) && numRaw >= 1 ? Math.min(99, Math.round(numRaw)) : out.length + 1;
    const title = String(obj.title || '').trim().slice(0, 160);
    const detail = String(obj.detail || '').trim().slice(0, 600);
    if (!title && !detail) return;
    out.push({
      id: String(obj.id || `pin-${idx + 1}`).trim().slice(0, 60),
      num,
      x,
      y,
      title: title || `จุดที่ ${num}`,
      detail,
    });
  });
  return out;
}

function normalizeScreenshots(rawShots: unknown, chIdx: number): ManualScreenshotItem[] {
  if (!Array.isArray(rawShots)) return [];
  const out: ManualScreenshotItem[] = [];
  rawShots.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const obj = item as Record<string, unknown>;
    const title = String(obj.title || '').trim().slice(0, 200);
    const caption = String(obj.caption || '').trim().slice(0, 600);
    const imageUrl = sanitizeImageUrl(obj.image_url);
    const sourceRoute = sanitizeRoutePath(obj.source_route) || '/desktop';
    const viewport = String(obj.viewport || '').trim() === 'mobile' ? 'mobile' : 'desktop';
    const diagramKey = String(obj.diagram_key || '').trim().slice(0, 60) || undefined;
    const capturedAt = String(obj.captured_at || '').trim().slice(0, 40) || undefined;
    const annotations = normalizeAnnotations(obj.annotations);
    if (!title && !imageUrl && !diagramKey) return;
    out.push({
      id: String(obj.id || `shot-${chIdx + 1}-${idx + 1}`).trim().slice(0, 80),
      title: title || `ภาพประกอบที่ ${out.length + 1}`,
      caption,
      image_url: imageUrl,
      source_route: sourceRoute,
      viewport,
      diagram_key: diagramKey,
      captured_at: capturedAt,
      annotations,
    });
  });
  return out;
}

export function normalizeUserManualChapter(
  raw: unknown,
  idx: number,
  fallbackNow?: string
): UserManualChapter {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const nowStr = fallbackNow || formatDateTimeSQL(getBangkokNow());
  const rawCat = String(obj.category || '').trim() as ManualCategory;
  const category: ManualCategory = VALID_CATEGORIES.has(rawCat) ? rawCat : 'getting_started';
  const rawAud = String(obj.audience || '').trim() as ManualAudience;
  const audience: ManualAudience = VALID_AUDIENCES.has(rawAud) ? rawAud : 'public';

  const reqPermsRaw = Array.isArray(obj.required_permissions) ? obj.required_permissions : [];
  const reqPerms: PermissionKey[] = Array.from(
    new Set(
      reqPermsRaw
        .map((p) => String(p || '').trim() as PermissionKey)
        .filter((p) => VALID_PERMISSION_KEYS.has(p))
    )
  );

  const effectiveAudience: ManualAudience =
    audience === 'permission' && reqPerms.length === 0 ? 'authenticated' : audience;

  const title = String(obj.title || '').trim().slice(0, 220) || `หมวดที่ ${idx + 1}`;
  const orderNum = Number(obj.order);

  return {
    id: String(obj.id || `ch-${idx + 1}-${Date.now()}`).trim().slice(0, 80),
    order: Number.isFinite(orderNum) && orderNum > 0 ? Math.round(orderNum) : idx + 1,
    slug: makeSlug(obj.slug || title, `chapter-${idx + 1}`),
    title,
    subtitle: String(obj.subtitle || '').trim().slice(0, 320),
    icon: sanitizeIconClass(obj.icon, 'bi-book-half'),
    category,
    audience: effectiveAudience,
    required_permissions: reqPerms,
    summary: String(obj.summary || '').trim().slice(0, 4000),
    route_link: sanitizeRoutePath(obj.route_link) || undefined,
    route_label: String(obj.route_label || '').trim().slice(0, 100) || undefined,
    enabled: obj.enabled === undefined ? true : Boolean(obj.enabled),
    steps: normalizeSteps(obj.steps, idx),
    ui_symbols: normalizeSymbols(obj.ui_symbols, idx),
    screenshots: normalizeScreenshots(obj.screenshots, idx),
    notes: String(obj.notes || '').trim().slice(0, 2000) || undefined,
    updated_at: String(obj.updated_at || nowStr).trim().slice(0, 40),
    updated_by: String(obj.updated_by || '').trim().slice(0, 120) || undefined,
  };
}

export function normalizeUserManualConfig(
  raw?: Partial<UserManualConfig> | null,
  branding?: ManualBrandingSeedInput
): UserManualConfig {
  const defaults = createDefaultUserManual(branding);
  if (!raw || typeof raw !== 'object') return defaults;

  const rawChapters = Array.isArray(raw.chapters) ? raw.chapters : null;
  const rawUpdatedBy = String(raw.updated_by || '').trim();
  const isLegacyAutoSeed =
    rawUpdatedBy.startsWith('ระบบอัตโนมัติ') &&
    (!rawChapters ||
      !rawChapters.some((ch) => ch && (ch as UserManualChapter).id === 'ch-api-webhooks') ||
      rawUpdatedBy !== defaults.updated_by);

  if (isLegacyAutoSeed) {
    return defaults;
  }

  const chapters =
    rawChapters && rawChapters.length > 0
      ? rawChapters
          .map((ch, idx) => normalizeUserManualChapter(ch, idx, defaults.updated_at))
          .sort((a, b) => a.order - b.order)
          .map((ch, idx) => ({ ...ch, order: idx + 1 }))
      : defaults.chapters;

  return {
    title: String(raw.title || '').trim().slice(0, 200) || defaults.title,
    subtitle: String(raw.subtitle || '').trim().slice(0, 360) || defaults.subtitle,
    version: String(raw.version || '').trim().slice(0, 40) || defaults.version,
    intro: String(raw.intro || '').trim().slice(0, 2000) || defaults.intro,
    updated_at: String(raw.updated_at || '').trim().slice(0, 40) || defaults.updated_at,
    updated_by: rawUpdatedBy.slice(0, 120) || defaults.updated_by,
    chapters,
  };
}

export interface RenderedManualChapter extends UserManualChapter {
  categoryMeta: { key: ManualCategory; label: string; shortLabel: string; icon: string };
  summaryHtml: string;
  notesHtml: string;
  accessLabel: string;
  requiredPermissionLabels: Array<{ key: PermissionKey; label: string }>;
  renderedSteps: Array<
    ManualStepItem & {
      detailHtml: string;
      tipHtml: string;
      warningHtml: string;
    }
  >;
}

export type ManualPreviewScope = 'actual' | 'public' | 'user' | 'editor' | 'admin' | 'all';
export type ManualDeviceMode = 'desktop' | 'mobile';

const DESKTOP_TO_MOBILE_ROUTE: Record<string, string> = {
  '/schedule': '/m_schedule',
  '/desktop': '/m_schedule',
  '/dashboard': '/m_dashboard',
  '/manage': '/m_manage',
  '/old_events': '/m_old_events',
  '/api-management': '/m_api_management',
  '/setting': '/m_setting',
  '/permissions': '/m_permissions',
  '/audit': '/m_audit',
  '/system-settings': '/m_system_settings',
  '/smart-updates': '/m_smart_updates',
};

const MOBILE_TO_DESKTOP_ROUTE: Record<string, string> = {
  '/m_schedule': '/schedule',
  '/mobile': '/schedule',
  '/m_dashboard': '/dashboard',
  '/m_manage': '/manage',
  '/m_old_events': '/old_events',
  '/m_api_management': '/api-management',
  '/m_setting': '/setting',
  '/m_permissions': '/permissions',
  '/m_audit': '/audit',
  '/m_system_settings': '/system-settings',
  '/m_smart_updates': '/smart-updates',
};

export function resolveChapterRouteForDevice(
  routeLink: string | undefined,
  routeLabel: string | undefined,
  deviceMode: ManualDeviceMode | 'all'
): { route_link?: string; route_label?: string } {
  if (deviceMode === 'all' || !routeLink) {
    return { route_link: routeLink, route_label: routeLabel };
  }
  const [pathname, queryPart] = routeLink.split('?');
  const lower = pathname.toLowerCase();
  if (deviceMode === 'mobile') {
    const mapped = DESKTOP_TO_MOBILE_ROUTE[lower] || pathname;
    const nextUrl = queryPart ? `${mapped}?${queryPart}` : mapped;
    return { route_link: nextUrl, route_label: routeLabel };
  }
  const mapped = MOBILE_TO_DESKTOP_ROUTE[lower] || pathname;
  const nextUrl = queryPart ? `${mapped}?${queryPart}` : mapped;
  const nextLabel =
    (lower === '/m_schedule' || lower === '/mobile') && routeLabel === 'เปิดมุมมองมือถือ' ? 'เปิดหน้าแรกระบบ' : routeLabel;
  return { route_link: nextUrl, route_label: nextLabel };
}

export function adaptManualTextForDevice(
  text: string,
  deviceMode: ManualDeviceMode | 'all'
): string {
  if (!text || deviceMode === 'all') return text;
  const isDesk = deviceMode === 'desktop';

  const lines = text.split('\n').filter((rawLine) => {
    const line = rawLine.trim();
    if (isDesk) {
      if (/^-\s*\*\*บนมือถือ(?:\s*\(Mobile\))?\*\*\s*:/i.test(line)) return false;
      return true;
    }
    if (/^-\s*\*\*บนคอมพิวเตอร์(?:\s*\(PC\))?\*\*\s*:/i.test(line)) return false;
    if (/บนคอมพิวเตอร์สามารถกดปุ่มเครื่องหมายทับ/i.test(line)) return false;
    return true;
  });

  let out = lines.join('\n');
  if (isDesk) {
    out = out
      .replace(/เมื่อเปิดเข้าสู่หน้าแรกของเว็บไซต์\s*ระบบจะตรวจสอบขนาดหน้าจอและอุปกรณ์เพื่อนำทางไปยัง\s*\*\*หน้าแรกสำหรับคอมพิวเตอร์\*\*\s*หรือ\s*\*\*หน้าแรกสำหรับมือถือ\*\*\s*โดยอัตโนมัติ:/g, 'เมื่อเปิดเข้าสู่หน้าแรกของเว็บไซต์บนคอมพิวเตอร์ ระบบจะแสดงหน้าแรกสำหรับคอมพิวเตอร์ดังนี้:')
      .replace(/สำหรับบันทึกลงแอปปฏิทินในมือถือ/g, 'สำหรับบันทึกลงแอปปฏิทิน')
      .replace(/\s*และโหมดมือถือ/g, '')
      .replace(/และใช้งานเมนูสไลด์บนมือถือ/g, '')
      .replace(/และใช้งานปุ่มดึงเมนูสไลด์ Auto-Snap บนมือถือ/g, '')
      .replace(/ทั้งบน\s*\*\*หน้าจอคอมพิวเตอร์\s*\(PC\)\*\*\s*และ\s*\*\*หน้าจอมือถือ\s*\(Mobile\)\*\*/g, 'สำหรับ **หน้าจอคอมพิวเตอร์ (PC)**')
      .replace(/ทั้งบน\s*\*\*คอมพิวเตอร์\s*\(PC\)\*\*\s*และ\s*\*\*มือถือ\s*\(Mobile\)\*\*/g, 'สำหรับ **คอมพิวเตอร์ (PC)**')
      .replace(/ทั้งการใช้งานบนคอมพิวเตอร์\s*\(PC\)\s*และมือถือ\s*\(Mobile\)/g, 'การใช้งานบนคอมพิวเตอร์ (PC)')
      .replace(/ทั้งบนคอมพิวเตอร์\s*\(PC\)\s*และสมาร์ตโฟน\s*\(Mobile\)/g, 'สำหรับคอมพิวเตอร์ (PC)')
      .replace(/ทั้งบนคอมพิวเตอร์และมือถือ/g, 'บนคอมพิวเตอร์')
      .replace(/ทั้งในคอมพิวเตอร์และมือถือ/g, 'บนคอมพิวเตอร์')
      .replace(/ทั้งบนหน้าจอคอมพิวเตอร์และมือถือ/g, 'บนหน้าจอคอมพิวเตอร์')
      .replace(/ทั้งบน\s*PC\s*และมือถือ/gi, 'บนคอมพิวเตอร์')
      .replace(/ทั้ง\s*PC\s*และ\s*Mobile/gi, 'สำหรับคอมพิวเตอร์ (PC)')
      .replace(/บนคอมพิวเตอร์และมือถือ/g, 'บนคอมพิวเตอร์')
      .replace(/\(มุมมองคอมพิวเตอร์และมือถือ\)/g, '(สำหรับคอมพิวเตอร์)')
      .replace(/\(ทั้งบน\s*PC\s*และมือถือ\)/gi, '(สำหรับคอมพิวเตอร์)')
      .replace(/\(ทั้งบนคอมพิวเตอร์และมือถือ\)/g, '(สำหรับคอมพิวเตอร์)')
      .replace(/\(ทั้งมุมมองคอมพิวเตอร์และมุมมองการ์ดบนมือถือ\)/g, '(มุมมองตารางบนคอมพิวเตอร์)')
      .replace(/\(ทั้งมุมมองตารางบนคอมพิวเตอร์และมุมมองการ์ดบนมือถือ\)/g, '(มุมมองตารางบนคอมพิวเตอร์)')
      .replace(/\(รองรับทั้งมุมมองคอมพิวเตอร์และมุมมองการ์ดบนมือถือ\)/g, '(มุมมองตารางบนคอมพิวเตอร์)')
      .replace(/\(รองรับทั้งเวอร์ชันคอมพิวเตอร์และการ์ดบนมือถือ\)/g, '(มุมมองตารางบนคอมพิวเตอร์)')
      .replace(/\(รองรับทั้งหน้าจอคอมพิวเตอร์และมือถือ\)/g, '(สำหรับคอมพิวเตอร์)')
      .replace(/\(รองรับทั้งตารางบนคอมพิวเตอร์และมุมมองการ์ดบนมือถือ\)/g, '(มุมมองตารางบนคอมพิวเตอร์)')
      .replace(/\(รองรับการปรับวางการ์ดและแท็บสำหรับหน้าจอมือถืออัตโนมัติ\)/g, '')
      .replace(/\(รองรับเมนูแท็บเลื่อนแนวนอนบนมือถือ\)/g, '')
      .replace(/\(ทั้งมุมมองคอมพิวเตอร์และมือถือ,\s*/g, '(มุมมองคอมพิวเตอร์, ')
      .replace(/\(PC\s*(?:&|และ)\s*Mobile\)/gi, '(PC)')
      .replace(/\(PC\s*และมือถือ\)/gi, '(คอมพิวเตอร์)')
      .replace(/\(คอมพิวเตอร์และมือถือ\)/g, '(คอมพิวเตอร์)')
      .replace(/\(ทั้ง\s*PC\s*และ\s*Mobile\)/gi, '(สำหรับคอมพิวเตอร์)')
      .replace(/\(หน้าจอมือถือ[^\)]*\)/g, '')
      .replace(/ใน\s*\*\*แดชบอร์ดคอมพิวเตอร์\*\*\s*และ\s*\*\*แดชบอร์ดมือถือ\*\*\s*ได้จัดวางแผง\s*\*\*สถานะเซิร์ฟเวอร์\s*&\s*บริการระบบ\*\*\s*ไว้อย่างเป็นระเบียบทั้งสองอุปกรณ์/g, 'ใน **แดชบอร์ดคอมพิวเตอร์** ได้จัดวางแผง **สถานะเซิร์ฟเวอร์ & บริการระบบ** ไว้อย่างเป็นระเบียบ')
      .replace(/\(บน\s*PC\s*เรียงเป็นกริด\s*6\s*การ์ดคู่กัน\s*ส่วนบนมือถือจัดเรียงการ์ดและแท็บแบบเลื่อน[^\)]*\)/g, '(เรียงเป็นกริด 6 การ์ดคู่กันอย่างเป็นระเบียบ)')
      .replace(/\(ทั้งบน\s*PC\s*และปุ่ม\s*3\s*ปุ่มเรียงเป็นระเบียบบน\s*Mobile\)/g, '(พร้อมปุ่มปฏิบัติการเรียงเป็นระเบียบ)')
      .replace(/ได้ทั้งจากเมนูโปรไฟล์มุมขวาบนในคอมพิวเตอร์\s*หรือปุ่มรูปดินสอในการ์ดต้อนรับบนแดชบอร์ดมือถือ/g, 'ได้จากเมนูโปรไฟล์มุมขวาบนของหน้าจอ')
      .replace(/\(มุมขวาบนบนคอมพิวเตอร์\s*หรือในลิ้นชักเมนูบนมือถือ\)/g, '(มุมขวาบนของหน้าจอ)')
      .replace(/จากแถบเมนูด้านบน\s*\(บนคอมพิวเตอร์\)\s*หรือลิ้นชักเมนูด้านข้าง\s*\(บนมือถือ\)/g, 'จากแถบเมนูด้านบน')
      .replace(/เข้าสู่เมนูหลัก\s*\(PC\)\s*หรือเมนูสไลด์ด้านข้าง\s*\(มือถือ\)/g, 'เข้าสู่แถบเมนูหลักด้านบน')
      .replace(/ทั้งบนจอคอมพิวเตอร์และสมาร์ตโฟน/g, 'บนหน้าจอคอมพิวเตอร์')
      .replace(/บนคอมพิวเตอร์หรือมือถือ/g, 'บนคอมพิวเตอร์')
      .replace(/ทั้งคอมพิวเตอร์และมือถือ/g, 'บนคอมพิวเตอร์')
      .replace(/บนเบราว์เซอร์และมือถือ/g, 'บนเบราว์เซอร์')
      .replace(/ไปยังเบราว์เซอร์และมือถือที่สมัครรับข่าวสารไว้/g, 'ไปยังเบราว์เซอร์ที่สมัครรับข่าวสารไว้')
      .replace(/จากเครื่องหรือสมาร์ตโฟน/g, 'จากเครื่องคอมพิวเตอร์')
      .replace(/\(Apple Calendar \/ Outlook \/ Google Calendar\)/g, '(Outlook / Google Calendar / Apple Calendar)');
  } else {
    out = out
      .replace(/เมื่อเปิดเข้าสู่หน้าแรกของเว็บไซต์\s*ระบบจะตรวจสอบขนาดหน้าจอและอุปกรณ์เพื่อนำทางไปยัง\s*\*\*หน้าแรกสำหรับคอมพิวเตอร์\*\*\s*หรือ\s*\*\*หน้าแรกสำหรับมือถือ\*\*\s*โดยอัตโนมัติ:/g, 'เมื่อเปิดเข้าสู่หน้าแรกของเว็บไซต์บนมือถือ ระบบจะแสดงหน้าแรกสำหรับมือถือดังนี้:')
      .replace(/ทั้งบน\s*\*\*หน้าจอคอมพิวเตอร์\s*\(PC\)\*\*\s*และ\s*\*\*หน้าจอมือถือ\s*\(Mobile\)\*\*/g, 'สำหรับ **หน้าจอมือถือ (Mobile)**')
      .replace(/ทั้งบน\s*\*\*คอมพิวเตอร์\s*\(PC\)\*\*\s*และ\s*\*\*มือถือ\s*\(Mobile\)\*\*/g, 'สำหรับ **มือถือ (Mobile)**')
      .replace(/ทั้งการใช้งานบนคอมพิวเตอร์\s*\(PC\)\s*และมือถือ\s*\(Mobile\)/g, 'การใช้งานบนมือถือ (Mobile)')
      .replace(/ทั้งบนคอมพิวเตอร์\s*\(PC\)\s*และสมาร์ตโฟน\s*\(Mobile\)/g, 'สำหรับมือถือ (Mobile)')
      .replace(/ทั้งบนคอมพิวเตอร์และมือถือ/g, 'บนมือถือ')
      .replace(/ทั้งในคอมพิวเตอร์และมือถือ/g, 'บนมือถือ')
      .replace(/ทั้งบนหน้าจอคอมพิวเตอร์และมือถือ/g, 'บนหน้าจอมือถือ')
      .replace(/ทั้งบน\s*PC\s*และมือถือ/gi, 'บนมือถือ')
      .replace(/ทั้ง\s*PC\s*และ\s*Mobile/gi, 'สำหรับมือถือ (Mobile)')
      .replace(/บนคอมพิวเตอร์และมือถือ/g, 'บนมือถือ')
      .replace(/\(มุมมองคอมพิวเตอร์และมือถือ\)/g, '(สำหรับมือถือ)')
      .replace(/\(ทั้งบน\s*PC\s*และมือถือ\)/gi, '(สำหรับมือถือ)')
      .replace(/\(ทั้งบนคอมพิวเตอร์และมือถือ\)/g, '(สำหรับมือถือ)')
      .replace(/\(ทั้งมุมมองคอมพิวเตอร์และมุมมองการ์ดบนมือถือ\)/g, '(มุมมองการ์ดบนมือถือ)')
      .replace(/\(ทั้งมุมมองตารางบนคอมพิวเตอร์และมุมมองการ์ดบนมือถือ\)/g, '(มุมมองการ์ดบนมือถือ)')
      .replace(/\(รองรับทั้งมุมมองคอมพิวเตอร์และมุมมองการ์ดบนมือถือ\)/g, '(มุมมองการ์ดบนมือถือ)')
      .replace(/\(รองรับทั้งเวอร์ชันคอมพิวเตอร์และการ์ดบนมือถือ\)/g, '(มุมมองการ์ดบนมือถือ)')
      .replace(/\(รองรับทั้งหน้าจอคอมพิวเตอร์และมือถือ\)/g, '(สำหรับมือถือ)')
      .replace(/\(รองรับทั้งตารางบนคอมพิวเตอร์และมุมมองการ์ดบนมือถือ\)/g, '(มุมมองการ์ดบนมือถือ)')
      .replace(/\(ทั้งมุมมองคอมพิวเตอร์และมือถือ,\s*/g, '(มุมมองมือถือ, ')
      .replace(/\(PC\s*(?:&|และ)\s*Mobile\)/gi, '(Mobile)')
      .replace(/\(PC\s*และมือถือ\)/gi, '(มือถือ)')
      .replace(/\(คอมพิวเตอร์และมือถือ\)/g, '(มือถือ)')
      .replace(/\(ทั้ง\s*PC\s*และ\s*Mobile\)/gi, '(สำหรับมือถือ)')
      .replace(/ใน\s*\*\*แดชบอร์ดคอมพิวเตอร์\*\*\s*และ\s*\*\*แดชบอร์ดมือถือ\*\*\s*ได้จัดวางแผง\s*\*\*สถานะเซิร์ฟเวอร์\s*&\s*บริการระบบ\*\*\s*ไว้อย่างเป็นระเบียบทั้งสองอุปกรณ์/g, 'ใน **แดชบอร์ดมือถือ** ได้จัดวางแผง **สถานะเซิร์ฟเวอร์ & บริการระบบ** ไว้อย่างเป็นระเบียบ')
      .replace(/\(บน\s*PC\s*เรียงเป็นกริด\s*6\s*การ์ดคู่กัน\s*ส่วนบนมือถือจัดเรียงการ์ดและแท็บแบบเลื่อน([^\)]*)\)/g, '(จัดเรียงการ์ดและแท็บแบบเลื่อน$1)')
      .replace(/\(ทั้งบน\s*PC\s*และปุ่ม\s*3\s*ปุ่มเรียงเป็นระเบียบบน\s*Mobile\)/g, '(ปุ่มปฏิบัติการ 3 ปุ่มเรียงเป็นระเบียบ)')
      .replace(/ได้ทั้งจากเมนูโปรไฟล์มุมขวาบนในคอมพิวเตอร์\s*หรือปุ่มรูปดินสอในการ์ดต้อนรับบนแดชบอร์ดมือถือ/g, 'ได้จากปุ่มรูปดินสอในการ์ดต้อนรับบนแดชบอร์ดมือถือ หรือเมนูสไลด์ด้านข้าง')
      .replace(/\(มุมขวาบนบนคอมพิวเตอร์\s*หรือในลิ้นชักเมนูบนมือถือ\)/g, '(ในลิ้นชักเมนูสไลด์ด้านข้าง)')
      .replace(/จากแถบเมนูด้านบน\s*\(บนคอมพิวเตอร์\)\s*หรือลิ้นชักเมนูด้านข้าง\s*\(บนมือถือ\)/g, 'จากปุ่มดึงเมนูสไลด์ด้านข้าง')
      .replace(/เข้าสู่เมนูหลัก\s*\(PC\)\s*หรือเมนูสไลด์ด้านข้าง\s*\(มือถือ\)/g, 'เปิดเมนูสไลด์ด้านข้าง')
      .replace(/ทั้งบนจอคอมพิวเตอร์และสมาร์ตโฟน/g, 'บนหน้าจอมือถือ')
      .replace(/บนคอมพิวเตอร์หรือมือถือ/g, 'บนมือถือ')
      .replace(/ทั้งคอมพิวเตอร์และมือถือ/g, 'บนมือถือ')
      .replace(/บนเบราว์เซอร์และมือถือ/g, 'บนมือถือ')
      .replace(/จากเครื่องหรือสมาร์ตโฟน/g, 'จากสมาร์ตโฟน');
  }

  return out.replace(/\s{2,}/g, (m) => (m.includes('\n') ? m : ' ')).trim();
}

function isStepRelevantForDevice(step: ManualStepItem, deviceMode: ManualDeviceMode | 'all'): boolean {
  if (deviceMode === 'all') return true;
  if (deviceMode === 'desktop') {
    if (step.id === 'prof-s4' || /โหมดมือถือ/.test(step.title)) return false;
  }
  return true;
}

function isSymbolRelevantForDevice(sym: ManualSymbolItem, deviceMode: ManualDeviceMode | 'all'): boolean {
  if (deviceMode === 'all') return true;
  if (deviceMode === 'desktop') {
    if (sym.id === 'sym-drawer' || /เมนูมือถือ/.test(sym.label)) return false;
  }
  return true;
}

export function filterManualChaptersForUser(
  config: UserManualConfig,
  user: Pick<User, 'role'> | null | undefined,
  rolePermissions: RolePermissionsMap,
  options?: {
    previewScope?: ManualPreviewScope;
    allowPreview?: boolean;
    includeDisabledForAdmin?: boolean;
    deviceMode?: ManualDeviceMode | 'all';
  }
): {
  chapters: RenderedManualChapter[];
  totalChaptersCount: number;
  effectiveScopeLabel: string;
  effectiveRole: 'public' | UserRole | 'all';
  grantedPermissionKeys: PermissionKey[];
  deviceMode: ManualDeviceMode | 'all';
  deviceLabel: string;
} {
  const permLabelMap = new Map<PermissionKey, string>();
  for (const def of PERMISSION_DEFINITIONS) {
    permLabelMap.set(def.key, def.label);
  }

  const deviceMode: ManualDeviceMode | 'all' =
    options?.deviceMode === 'desktop' || options?.deviceMode === 'mobile'
      ? options.deviceMode
      : 'all';

  const allowPreview = Boolean(options?.allowPreview);
  const requestedPreview = options?.previewScope || 'actual';
  const activePreview: ManualPreviewScope =
    allowPreview && ['public', 'user', 'editor', 'admin', 'all'].includes(requestedPreview)
      ? requestedPreview
      : 'actual';

  let effectiveRole: 'public' | UserRole | 'all' = 'public';
  if (activePreview === 'all') {
    effectiveRole = 'all';
  } else if (activePreview === 'public') {
    effectiveRole = 'public';
  } else if (activePreview === 'user' || activePreview === 'editor' || activePreview === 'admin') {
    effectiveRole = activePreview;
  } else if (user && (user.role === 'admin' || user.role === 'editor' || user.role === 'user')) {
    effectiveRole = user.role;
  }

  const effectivePermsMap: Partial<Record<PermissionKey, boolean>> =
    effectiveRole === 'all'
      ? Object.fromEntries(PERMISSION_DEFINITIONS.map((d) => [d.key, true]))
      : effectiveRole === 'public'
        ? {}
        : rolePermissions[effectiveRole] || {};

  const grantedPermissionKeys = PERMISSION_DEFINITIONS.filter((d) =>
    Boolean(effectivePermsMap[d.key])
  ).map((d) => d.key);

  const checkPerm = (key: PermissionKey): boolean => {
    if (effectiveRole === 'all') return true;
    if (effectiveRole === 'public') return false;
    return Boolean(effectivePermsMap[key]);
  };

  const isChapterVisible = (ch: UserManualChapter): boolean => {
    if (!ch.enabled && !(allowPreview && options?.includeDisabledForAdmin && activePreview === 'all')) {
      return false;
    }
    if (effectiveRole === 'all') return true;
    if (ch.audience === 'public') return true;
    if (effectiveRole === 'public') return false;
    if (ch.audience === 'authenticated') return true;
    if (!ch.required_permissions || ch.required_permissions.length === 0) return true;
    return ch.required_permissions.some((p) => checkPerm(p));
  };

  const visibleRaw = (config.chapters || []).filter(isChapterVisible).sort((a, b) => a.order - b.order);

  const chapters: RenderedManualChapter[] = visibleRaw.map((ch) => {
    const catMeta = MANUAL_CATEGORY_META[ch.category] || MANUAL_CATEGORY_META.getting_started;
    const reqPermLabels = (ch.required_permissions || []).map((k) => ({
      key: k,
      label: permLabelMap.get(k) || k,
    }));

    let accessLabel = 'บุคคลทั่วไปและผู้ใช้งานทุกคน';
    if (ch.audience === 'authenticated') {
      accessLabel = 'เฉพาะผู้เข้าสู่ระบบทุกบทบาท';
    } else if (ch.audience === 'permission') {
      accessLabel =
        reqPermLabels.length > 0
          ? `ผู้มีสิทธิ์: ${reqPermLabels.map((p) => p.label).slice(0, 2).join(', ')}${reqPermLabels.length > 2 ? ` (+${reqPermLabels.length - 2})` : ''}`
          : 'เฉพาะผู้ได้รับสิทธิ์';
    }

    const adaptedTitle = adaptManualTextForDevice(ch.title, deviceMode);
    const adaptedSubtitle = adaptManualTextForDevice(ch.subtitle, deviceMode);
    const adaptedSummary = adaptManualTextForDevice(ch.summary, deviceMode);
    const adaptedNotes = ch.notes ? adaptManualTextForDevice(ch.notes, deviceMode) : '';
    const resolvedRoute = resolveChapterRouteForDevice(ch.route_link, ch.route_label, deviceMode);

    const filteredShots =
      deviceMode === 'desktop'
        ? (ch.screenshots || []).filter((s) => s.viewport !== 'mobile')
        : deviceMode === 'mobile'
          ? (ch.screenshots || []).filter((s) => s.viewport === 'mobile')
          : ch.screenshots || [];

    const filteredSymbols = (ch.ui_symbols || []).filter((sym) =>
      isSymbolRelevantForDevice(sym, deviceMode)
    );

    const filteredSteps = (ch.steps || [])
      .filter((st) => isStepRelevantForDevice(st, deviceMode))
      .map((st) => {
        const stTitle = adaptManualTextForDevice(st.title, deviceMode);
        const stDetail = adaptManualTextForDevice(st.detail, deviceMode);
        const stTip = st.tip ? adaptManualTextForDevice(st.tip, deviceMode) : undefined;
        const stWarn = st.warning ? adaptManualTextForDevice(st.warning, deviceMode) : undefined;
        return {
          ...st,
          title: stTitle,
          detail: stDetail,
          tip: stTip,
          warning: stWarn,
          detailHtml: formatManualTextToHtml(stDetail),
          tipHtml: stTip ? formatManualTextToHtml(stTip) : '',
          warningHtml: stWarn ? formatManualTextToHtml(stWarn) : '',
        };
      });

    return {
      ...ch,
      title: adaptedTitle,
      subtitle: adaptedSubtitle,
      summary: adaptedSummary,
      notes: adaptedNotes || undefined,
      route_link: resolvedRoute.route_link,
      route_label: resolvedRoute.route_label,
      ui_symbols: filteredSymbols,
      screenshots: filteredShots,
      categoryMeta: catMeta,
      summaryHtml: formatManualTextToHtml(adaptedSummary),
      notesHtml: adaptedNotes ? formatManualTextToHtml(adaptedNotes) : '',
      accessLabel,
      requiredPermissionLabels: reqPermLabels,
      renderedSteps: filteredSteps,
    };
  });

  const scopeLabels: Record<string, string> = {
    public: 'บุคคลทั่วไป (Public / Guest)',
    user: 'ผู้ใช้งานทั่วไป (User)',
    editor: 'ผู้แก้ไขข้อมูล (Editor)',
    admin: 'ผู้ดูแลระบบ (Admin)',
    all: 'ทุกหมวดในระบบ (Admin All)',
  };

  const deviceLabel =
    deviceMode === 'desktop'
      ? 'คอมพิวเตอร์ (PC)'
      : deviceMode === 'mobile'
        ? 'มือถือ (Mobile)'
        : 'ทุกอุปกรณ์';

  return {
    chapters,
    totalChaptersCount: (config.chapters || []).length,
    effectiveScopeLabel: scopeLabels[effectiveRole] || scopeLabels.public,
    effectiveRole,
    grantedPermissionKeys,
    deviceMode,
    deviceLabel,
  };
}

export function collectManualUploadReferences(config?: UserManualConfig | null): string[] {
  if (!config || !Array.isArray(config.chapters)) return [];
  const urls: string[] = [];
  for (const ch of config.chapters) {
    for (const ss of ch.screenshots || []) {
      const u = String(ss.image_url || '').trim();
      if (u && u.includes('/uploads/')) {
        urls.push(u);
      }
    }
  }
  return urls;
}
