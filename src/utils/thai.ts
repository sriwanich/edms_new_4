

import { resolveUploadedFileMeta } from './uploads.ts';
import { EventCategory } from '../types.ts';

export const THAI_MONTHS_FULL: Record<number, string> = {
  0: 'มกราคม',
  1: 'กุมภาพันธ์',
  2: 'มีนาคม',
  3: 'เมษายน',
  4: 'พฤษภาคม',
  5: 'มิถุนายน',
  6: 'กรกฎาคม',
  7: 'สิงหาคม',
  8: 'กันยายน',
  9: 'ตุลาคม',
  10: 'พฤศจิกายน',
  11: 'ธันวาคม',
};

export const THAI_MONTHS_SHORT: Record<number, string> = {
  0: 'ม.ค.',
  1: 'ก.พ.',
  2: 'มี.ค.',
  3: 'เม.ย.',
  4: 'พ.ค.',
  5: 'มิ.ย.',
  6: 'ก.ค.',
  7: 'ส.ค.',
  8: 'ก.ย.',
  9: 'ต.ค.',
  10: 'พ.ย.',
  11: 'ธ.ค.',
};

export const THAI_DAYS_FULL: Record<number, string> = {
  0: 'อาทิตย์',
  1: 'จันทร์',
  2: 'อังคาร',
  3: 'พุธ',
  4: 'พฤหัสบดี',
  5: 'ศุกร์',
  6: 'เสาร์',
};

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;

export function getBangkokNow(): Date {
  const shifted = new Date(Date.now() + BANGKOK_OFFSET_MS);
  return new Date(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate(),
    shifted.getUTCHours(),
    shifted.getUTCMinutes(),
    shifted.getUTCSeconds(),
    shifted.getUTCMilliseconds()
  );
}

export function formatYMD(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatHMS(d: Date): string {
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  const s = String(d.getSeconds()).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

export function formatDateTimeSQL(d: Date): string {
  return `${formatYMD(d)} ${formatHMS(d)}`;
}

export function parseTimestampMs(
  raw: string | Date | null | undefined,
  defaultTz: 'bangkok' | 'utc' = 'bangkok'
): number {
  if (!raw) return Number.NaN;
  if (raw instanceof Date) return raw.getTime();
  const s = String(raw).trim();
  if (!s) return Number.NaN;
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    return Date.parse(s);
  }
  const sqlMatch = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?(\.\d+)?$/);
  if (sqlMatch) {
    const iso = `${sqlMatch[1]}T${sqlMatch[2]}:${sqlMatch[3] || '00'}${sqlMatch[4] || ''}${defaultTz === 'utc' ? 'Z' : '+07:00'}`;
    return Date.parse(iso);
  }
  return Date.parse(s);
}

export function addDays(base: Date, days: number): string {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return formatYMD(d);
}

export function formatThaiDate(dateStr: string | null | undefined, withDay = true, withBEPrefix = true): string {
  if (!dateStr) return 'ไม่ระบุวันที่';
  const parts = dateStr.split(' ')[0].split('-');
  if (parts.length !== 3) return dateStr;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (isNaN(d.getTime())) return dateStr;
  const dayName = THAI_DAYS_FULL[d.getDay()];
  const dayNum = d.getDate();
  const monthName = THAI_MONTHS_FULL[d.getMonth()];
  const yearBE = d.getFullYear() + 543;
  const prefix = withDay ? `วัน${dayName}ที่ ` : '';
  const beText = withBEPrefix ? `พ.ศ. ${yearBE}` : `${yearBE}`;
  return `${prefix}${dayNum} ${monthName} ${beText}`;
}

export function formatThaiShortDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const parts = dateStr.split(' ')[0].split('-');
  if (parts.length !== 3) return dateStr;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (isNaN(d.getTime())) return dateStr;
  return `${d.getDate()} ${THAI_MONTHS_SHORT[d.getMonth()]} ${d.getFullYear() + 543}`;
}

export function formatThaiDateTime(dateTimeStr: string | null | undefined): string {
  if (!dateTimeStr) return '';
  const s = String(dateTimeStr).trim();
  if (!s || s === '—' || s === '-') return '';

  const ymdMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (ymdMatch) {
    let year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    const hh = ymdMatch[4];
    const mm = ymdMatch[5];
    if (year < 2400) year += 543;
    const monthName = THAI_MONTHS_SHORT[month - 1] || `${month}`;
    if (hh && mm) {
      return `${day} ${monthName} ${year} ${hh}:${mm} น.`;
    }
    return `${day} ${monthName} ${year}`;
  }

  const dmyMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    let year = Number(dmyMatch[3]);
    const hh = dmyMatch[4];
    const mm = dmyMatch[5];
    if (year < 2400) year += 543;
    const monthName = THAI_MONTHS_SHORT[month - 1] || `${month}`;
    if (hh && mm) {
      return `${day} ${monthName} ${year} ${hh}:${mm} น.`;
    }
    return `${day} ${monthName} ${year}`;
  }

  const parsed = new Date(s.replace(' ', 'T'));
  if (!isNaN(parsed.getTime())) {
    const day = parsed.getDate();
    const monthName = THAI_MONTHS_SHORT[parsed.getMonth()] || `${parsed.getMonth() + 1}`;
    const year = parsed.getFullYear() + (parsed.getFullYear() < 2400 ? 543 : 0);
    const hh = String(parsed.getHours()).padStart(2, '0');
    const mm = String(parsed.getMinutes()).padStart(2, '0');
    return `${day} ${monthName} ${year} ${hh}:${mm} น.`;
  }

  return s;
}

export function formatTimeHM(timeStr: string | null | undefined): string {
  if (!timeStr) return '--:--';
  return timeStr.slice(0, 5);
}

export function getFileIcon(filename: string | null | undefined): string {
  if (!filename) return 'bi-file-earmark';
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  switch (ext) {
    case 'pdf': return 'bi-filetype-pdf';
    case 'jpg':
    case 'jpeg':
    case 'png':
    case 'gif':
    case 'webp':
    case 'avif':
    case 'bmp':
    case 'heic':
    case 'heif':
    case 'tif':
    case 'tiff': return 'bi-file-earmark-image';
    case 'doc':
    case 'docx': return 'bi-file-earmark-word';
    case 'xls':
    case 'xlsx': return 'bi-file-earmark-excel';
    case 'ppt':
    case 'pptx': return 'bi-file-earmark-ppt';
    case 'zip':
    case 'rar': return 'bi-file-earmark-zip';
    default: return 'bi-file-earmark';
  }
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return 'ไม่ทราบขนาด';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

export function getRealFileSize(fileName: string | null | undefined): number | null {
  if (!fileName) return null;
  return resolveUploadedFileMeta(fileName).size;
}

export function escapeHtml(str: string | null | undefined): string {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function getMobileCategoryIcon(name: string): string {
  const map: Array<[string, string]> = [
    ['ประชุม', 'people-fill'],
    ['ตรวจราชการ', 'geo-alt-fill'],
    ['อบรม', 'mortarboard-fill'],
    ['สัมมนา', 'mic-fill'],
    ['กิจกรรม', 'calendar-event-fill'],
    ['ปฏิบัติการ', 'activity'],
    ['ฉุกเฉิน', 'exclamation-triangle-fill'],
    ['รับรอง', 'shield-check'],
    ['เดินทาง', 'airplane-fill'],
  ];
  for (const [k, icon] of map) {
    if (name.includes(k)) return icon;
  }
  return 'tag-fill';
}

export function getMobileCategoryColor(name: string): string {
  const map: Array<[string, string]> = [
    ['ประชุม', '#7c3aed'],
    ['ตรวจราชการ', '#0d7a5a'],
    ['อบรม', '#c07b00'],
    ['สัมมนา', '#c0392b'],
    ['กิจกรรม', '#1e6fd9'],
    ['ปฏิบัติการ', '#4a5568'],
    ['ฉุกเฉิน', '#9b2c2c'],
    ['รับรอง', '#553c7b'],
    ['เดินทาง', '#2c5f8a'],
  ];
  for (const [k, color] of map) {
    if (name.includes(k)) return color;
  }
  return '#1e6fd9';
}

export function normalizeCategoryIconClass(rawIcon?: string | null, fallback = 'bi-calendar-event'): string {
  const cleaned = String(rawIcon || '').trim().toLowerCase().replace(/^bi\s+/, '');
  if (!cleaned) return fallback;
  const withPrefix = cleaned.startsWith('bi-') ? cleaned : `bi-${cleaned}`;
  if (/^bi-[a-z0-9][a-z0-9-]{0,60}$/.test(withPrefix)) {
    return withPrefix;
  }
  return fallback;
}

export function normalizeCategoryColorHex(rawColor?: string | null, fallback = '#1e6fd9'): string {
  const cleaned = String(rawColor || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) return cleaned.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(cleaned)) {
    return `#${cleaned[1]}${cleaned[1]}${cleaned[2]}${cleaned[2]}${cleaned[3]}${cleaned[3]}`.toLowerCase();
  }
  return fallback;
}

export function resolveMobileCategoryIcon(catIcon?: string | null, catName = ''): string {
  const cleaned = String(catIcon || '').trim().toLowerCase().replace(/^bi\s+/, '');
  if (cleaned) {
    const bare = cleaned.startsWith('bi-') ? cleaned.slice(3) : cleaned;
    if (/^[a-z0-9][a-z0-9-]{0,60}$/.test(bare)) {
      return bare;
    }
  }
  return getMobileCategoryIcon(catName);
}

export function createCategoryResolver(categories: EventCategory[]) {
  const list = categories || [];
  const byId = new Map<number | string, EventCategory>();
  for (const c of list) {
    byId.set(c.id, c);
    byId.set(Number(c.id), c);
    byId.set(String(c.id), c);
  }

  const defaultOther =
    list.find((c) => c.name.includes('อื่น')) ||
    list.find((c) => Number(c.id) === 9) ||
    list[list.length - 1];

  return function resolve(rawId?: unknown, title = ''): {
    cat: EventCategory | undefined;
    catName: string;
    catColor: string;
    catIcon: string;
    fullIconClass: string;
  } {
    let cat: EventCategory | undefined;

    if (rawId !== undefined && rawId !== null && rawId !== '') {
      cat = byId.get(rawId as any) || byId.get(Number(rawId)) || byId.get(String(rawId));
    }

    if (!cat && title) {
      const t = String(title).toLowerCase();
      if (t.includes('พิธี') || t.includes('พระราชทาน') || t.includes('พระกุศล') || t.includes('สวดพระอภิธรรม')) {
        cat = list.find((c) => c.name.includes('พิธี') || c.name.includes('พีธี'));
      } else if (t.includes('ประชุม') || t.includes('หารือ')) {
        cat = list.find((c) => c.name.includes('ประชุม'));
      } else if (t.includes('อบรม') || t.includes('สัมมนา')) {
        cat = list.find((c) => c.name.includes('อบรม') || c.name.includes('สัมมนา'));
      } else if (t.includes('เวร')) {
        cat = list.find((c) => c.name.includes('เวร'));
      } else if (t.includes('กิจกรรม')) {
        cat = list.find((c) => c.name.includes('กิจกรรม'));
      }
    }

    if (!cat && defaultOther) {
      cat = defaultOther;
    }

    const catName = cat?.name || 'อื่นๆ';
    const catColor = cat?.color || getMobileCategoryColor(catName);
    const bareIcon = resolveMobileCategoryIcon(cat?.icon, catName);
    const fullIconClass = bareIcon.startsWith('bi-') ? bareIcon : `bi-${bareIcon}`;

    return {
      cat,
      catName,
      catColor,
      catIcon: bareIcon,
      fullIconClass,
    };
  };
}
