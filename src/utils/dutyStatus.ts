import { DutyStatusCategory, ResponsiblePerson } from '../types.ts';

export const LEAVE_TYPE_OPTIONS: string[] = [
  'ลาพักผ่อน',
  'ลากิจส่วนตัว',
  'ลาป่วย',
  'ลาคลอดบุตร',
  'ลาอุปสมบท / ประกอบพิธีฮัจญ์',
  'ลาอื่นๆ',
];

export const TRAVEL_TYPE_OPTIONS: string[] = [
  'ไปราชการต่างจังหวัด',
  'ไปราชการในจังหวัด',
  'อบรม / สัมมนา / ดูงาน',
  'ปฏิบัติหน้าที่นอกสถานที่',
];

const TRAVEL_KEYWORDS = ['ไปราชการ', 'ราชการต่างจังหวัด', 'ราชการในจังหวัด', 'อบรม', 'สัมมนา', 'ดูงาน', 'นอกสถานที่'];

type DutyStatusLike = {
  status_category?: DutyStatusCategory;
  leave_type?: string | null;
  observance?: string;
  start_datetime?: string | null;
  end_datetime?: string | null;
};

export function classifyDutyCategory(
  person: Pick<DutyStatusLike, 'status_category' | 'leave_type' | 'observance'>
): DutyStatusCategory {
  if (person.status_category === 'leave' || person.status_category === 'travel' || person.status_category === 'normal') {
    if (person.status_category === 'normal' && person.leave_type) {
      // Fall through to text classification if leave_type is unexpectedly populated
    } else {
      return person.status_category;
    }
  }

  const raw = `${person.leave_type || ''} ${person.observance || ''}`.trim();
  if (!raw || raw === 'ปฏิบัติราชการปกติ' || raw === 'อิสระ') {
    return 'normal';
  }

  if (TRAVEL_KEYWORDS.some((kw) => raw.includes(kw))) {
    return 'travel';
  }

  if (person.leave_type || raw.includes('ลา')) {
    return 'leave';
  }

  return 'normal';
}

export function normalizeStartDateTime(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = String(raw).trim().replace('T', ' ');
  if (!s || s.startsWith('0000-00-00')) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s} 00:00:00`;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s)) return `${s}:00`;
  if (s.length >= 19) return s.slice(0, 19);
  return s;
}

export function normalizeEndDateTime(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = String(raw).trim().replace('T', ' ');
  if (!s || s.startsWith('0000-00-00')) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s} 23:59:59`;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s)) return `${s}:00`;
  if (s.length >= 19) return s.slice(0, 19);
  return s;
}

export function isDutyStatusExpired(person: DutyStatusLike, nowSQL: string): boolean {
  const cat = classifyDutyCategory(person);
  if (cat === 'normal') return false;
  const normEnd = normalizeEndDateTime(person.end_datetime);
  if (!normEnd) return false;
  return normEnd <= nowSQL;
}

export function isDutyStatusActiveNow(person: DutyStatusLike, nowSQL: string): boolean {
  const cat = classifyDutyCategory(person);
  if (cat === 'normal') return false;
  const normNow = nowSQL.slice(0, 19).replace('T', ' ');
  const normStart = normalizeStartDateTime(person.start_datetime);
  if (normStart && normNow < normStart) return false;
  const normEnd = normalizeEndDateTime(person.end_datetime);
  if (normEnd && normNow >= normEnd) return false;
  return true;
}

export function isDutyStatusCurrentOrUpcoming(person: DutyStatusLike, nowOrDateStr: string): boolean {
  const cat = classifyDutyCategory(person);
  if (cat === 'normal') return false;
  const normEnd = normalizeEndDateTime(person.end_datetime);
  if (!normEnd) return true;
  if (nowOrDateStr.length > 10) {
    return normEnd > nowOrDateStr.slice(0, 19).replace('T', ' ');
  }
  return normEnd.slice(0, 10) >= nowOrDateStr;
}

export function isDutyStatusActiveOn(person: DutyStatusLike, dateYMD: string): boolean {
  const cat = classifyDutyCategory(person);
  if (cat === 'normal') return false;
  if (!person.start_datetime || !person.end_datetime) return false;
  const start = person.start_datetime.slice(0, 10);
  const end = person.end_datetime.slice(0, 10);
  return dateYMD >= start && dateYMD <= end;
}

/**
 * Checks if a duty status record (leave / official travel) should trigger an active alert.
 * Rule:
 * 1. Alerts 1 day in advance before the start date/time (ก่อนหน้า 1 วัน).
 * 2. Remains active while in progress.
 * 3. Disappears immediately once the end date/time has passed ("หายไปเมื่อครบกำหนด").
 */
export function isDutyStatusAlertActive(person: DutyStatusLike, nowSQL: string): boolean {
  const cat = classifyDutyCategory(person);
  if (cat === 'normal') return false;

  const normNow = nowSQL.slice(0, 19).replace('T', ' ');
  const normEnd = normalizeEndDateTime(person.end_datetime);
  // หายไปเมื่อครบกำหนด: If the end datetime has passed, do not show
  if (normEnd && normNow >= normEnd) return false;

  const normStart = normalizeStartDateTime(person.start_datetime);
  if (!normStart) {
    // If no start date specified, as long as end date has not passed, keep alerting
    return true;
  }

  // Already started (ongoing)
  if (normNow >= normStart) {
    return true;
  }

  // Not started yet: check if within 1 day in advance (ก่อนหน้า 1 วัน)
  const todayYMD = normNow.slice(0, 10);
  const startYMD = normStart.slice(0, 10);

  // Compute tomorrow date YMD in Bangkok
  const [y, m, d] = todayYMD.split('-').map(Number);
  const tomDate = new Date(Date.UTC(y, m - 1, d + 1));
  const tomYMD = tomDate.toISOString().slice(0, 10);

  if (startYMD <= tomYMD) {
    return true;
  }

  // Also check 24-hour diff window in milliseconds
  const startMs = new Date(normStart.replace(' ', 'T')).getTime();
  const nowMs = new Date(normNow.replace(' ', 'T')).getTime();
  if (!isNaN(startMs) && !isNaN(nowMs) && startMs - nowMs <= 24 * 60 * 60 * 1000) {
    return true;
  }

  return false;
}

