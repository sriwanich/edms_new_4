import { ResponsiblePerson } from '../types.ts';

export interface ActingRoleDefinition {
  key: 'strategy_head' | 'prevention_head' | 'relief_head' | 'director_head';
  position: string;
  actingTag: string;
  regularTag: string;
  groupId: number;
  label: string;
  shortLabel: string;
  aliases: string[];
}

export const ACTING_ROLE_DEFINITIONS: readonly ActingRoleDefinition[] = [
  {
    key: 'strategy_head',
    position: 'หัวหน้ากลุ่มงานยุทธศาสตร์และการจัดการ',
    actingTag: 'รก.หน.กลุ่มฯ',
    regularTag: 'หน.กลุ่มฯ',
    groupId: 1,
    label: 'รก.หน.กลุ่มฯ — รักษาการ หัวหน้ากลุ่มงานยุทธศาสตร์และการจัดการ',
    shortLabel: 'รักษาการ หน.กลุ่มงานยุทธศาสตร์ฯ',
    aliases: [
      'หัวหน้ากลุ่มงานยุทธศาสตร์และการจัดการ',
      'หัวหน้ากลุ่มงานยุทธศาสตร์ฯ',
      'หัวหน้ากลุ่มยุทธศาสตร์',
      'รก.หน.กลุ่มฯ',
      'รก.หน.กลุ่ม',
      'หน.กลุ่มฯ',
      'หน.กลุ่ม',
    ],
  },
  {
    key: 'prevention_head',
    position: 'หัวหน้าฝ่ายป้องกันและปฏิบัติการ',
    actingTag: 'รก.หน.ปก',
    regularTag: 'หน.ปก',
    groupId: 2,
    label: 'รก.หน.ปก — รักษาการ หัวหน้าฝ่ายป้องกันและปฏิบัติการ',
    shortLabel: 'รักษาการ หน.ฝ่ายป้องกันฯ',
    aliases: [
      'หัวหน้าฝ่ายป้องกันและปฏิบัติการ',
      'หัวหน้าฝ่ายป้องกันฯ',
      'รก.หน.ปก',
      'รก.หน.ปกฯ',
      'รก.หน.ฝ.ปก',
      'รก.หน.ฝ.ปกฯ',
      'หน.ปก',
      'หน.ปกฯ',
      'หน.ฝ.ปก',
      'หน.ฝ.ปกฯ',
    ],
  },
  {
    key: 'relief_head',
    position: 'หัวหน้าฝ่ายสงเคราะห์ผู้ประสบภัย',
    actingTag: 'รก.หน.สค',
    regularTag: 'หน.สค',
    groupId: 3,
    label: 'รก.หน.สค — รักษาการ หัวหน้าฝ่ายสงเคราะห์ผู้ประสบภัย',
    shortLabel: 'รักษาการ หน.ฝ่ายสงเคราะห์ฯ',
    aliases: [
      'หัวหน้าฝ่ายสงเคราะห์ผู้ประสบภัย',
      'หัวหน้าฝ่ายสงเคราะห์ฯ',
      'รก.หน.สค',
      'รก.หน.สคฯ',
      'รก.หน.ฝ.สค',
      'รก.หน.ฝ.สคฯ',
      'หน.สค',
      'หน.สคฯ',
      'หน.ฝ.สค',
      'หน.ฝ.สคฯ',
    ],
  },
  {
    key: 'director_head',
    position: 'หัวหน้าสำนักงานป้องกันและบรรเทาสาธารณภัย',
    actingTag: 'รก.หน.ปภ',
    regularTag: 'หน.ปภ',
    groupId: 0,
    label: 'รก.หน.ปภ — รักษาการ หัวหน้าสำนักงานป้องกันและบรรเทาสาธารณภัย',
    shortLabel: 'รักษาการ หน.สนง.ปภ.',
    aliases: [
      'หัวหน้าสำนักงานป้องกันและบรรเทาสาธารณภัย',
      'หัวหน้าสำนักงาน ปภ.',
      'รก.หน.ปภ',
      'รก.หน.ปภ.',
      'หน.ปภ',
      'หน.ปภ.',
    ],
  },
] as const;

function normalizeRoleStr(raw: string | null | undefined): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

export function resolveActingRoleByPosition(rawPos?: string | null): ActingRoleDefinition | undefined {
  const norm = normalizeRoleStr(rawPos);
  if (!norm) return undefined;
  for (const def of ACTING_ROLE_DEFINITIONS) {
    if (normalizeRoleStr(def.position) === norm) return def;
    if (def.aliases.some((a) => normalizeRoleStr(a) === norm)) return def;
  }
  if (norm.includes('หัวหน้ากลุ่มงานยุทธศาสตร์') || norm.includes('หัวหน้ากลุ่มยุทธ')) {
    return ACTING_ROLE_DEFINITIONS[0];
  }
  if (norm.includes('หัวหน้าฝ่ายป้องกัน')) {
    return ACTING_ROLE_DEFINITIONS[1];
  }
  if (norm.includes('หัวหน้าฝ่ายสงเคราะห์') || norm.includes('หัวหน้าสงเคราะห์')) {
    return ACTING_ROLE_DEFINITIONS[2];
  }
  if (norm.includes('หัวหน้าสำนักงานป้องกัน')) {
    return ACTING_ROLE_DEFINITIONS[3];
  }
  return undefined;
}

export function resolveActingRoleByTag(rawTag?: string | null): ActingRoleDefinition | undefined {
  const norm = normalizeRoleStr(rawTag);
  if (!norm) return undefined;
  if (norm === 'รก.หน.กลุ่มฯ' || norm === 'รก.หน.กลุ่ม') return ACTING_ROLE_DEFINITIONS[0];
  if (norm === 'รก.หน.ปก' || norm === 'รก.หน.ปกฯ' || norm === 'รก.หน.ฝ.ปก' || norm === 'รก.หน.ฝ.ปกฯ') return ACTING_ROLE_DEFINITIONS[1];
  if (norm === 'รก.หน.สค' || norm === 'รก.หน.สคฯ' || norm === 'รก.หน.ฝ.สค' || norm === 'รก.หน.ฝ.สคฯ') return ACTING_ROLE_DEFINITIONS[2];
  if (norm === 'รก.หน.ปภ' || norm === 'รก.หน.ปภ.') return ACTING_ROLE_DEFINITIONS[3];
  return undefined;
}

export function resolveRegularHeadRoleByTag(rawTag?: string | null): ActingRoleDefinition | undefined {
  const norm = normalizeRoleStr(rawTag);
  if (!norm) return undefined;
  if (norm === 'หน.กลุ่มฯ' || norm === 'หน.กลุ่ม') return ACTING_ROLE_DEFINITIONS[0];
  if (norm === 'หน.ปก' || norm === 'หน.ปกฯ' || norm === 'หน.ฝ.ปก' || norm === 'หน.ฝ.ปกฯ') return ACTING_ROLE_DEFINITIONS[1];
  if (norm === 'หน.สค' || norm === 'หน.สคฯ' || norm === 'หน.ฝ.สค' || norm === 'หน.ฝ.สคฯ') return ACTING_ROLE_DEFINITIONS[2];
  if (norm === 'หน.ปภ' || norm === 'หน.ปภ.') return ACTING_ROLE_DEFINITIONS[3];
  return undefined;
}

export function resolveAnyHeadRoleByTag(rawTag?: string | null): ActingRoleDefinition | undefined {
  return resolveActingRoleByTag(rawTag) || resolveRegularHeadRoleByTag(rawTag);
}

export function isActingTag(rawTag?: string | null): boolean {
  return Boolean(resolveActingRoleByTag(rawTag));
}

export function getPersonActingRole(person?: Pick<ResponsiblePerson, 'acting_position' | 'is_transferred'> | null): ActingRoleDefinition | undefined {
  if (!person || person.is_transferred) return undefined;
  return resolveActingRoleByPosition(person.acting_position);
}

export function getPersonActingTag(person?: Pick<ResponsiblePerson, 'acting_position' | 'is_transferred'> | null): string {
  return getPersonActingRole(person)?.actingTag || '';
}

export function isStrategyHeadPosition(rawPos?: string | null): boolean {
  const norm = normalizeRoleStr(rawPos);
  if (!norm) return false;
  return (
    norm === normalizeRoleStr('หัวหน้ากลุ่มงานยุทธศาสตร์และการจัดการ') ||
    norm.includes('หัวหน้ากลุ่มงานยุทธศาสตร์')
  );
}

export function isStrategyHeadTag(rawName?: string | null): boolean {
  const norm = normalizeRoleStr(rawName);
  return norm === 'หน.กลุ่มฯ' || norm === 'หน.กลุ่ม';
}

export function hasActiveStrategyGroupHead(persons: ResponsiblePerson[]): boolean {
  for (const p of persons || []) {
    if (p.is_transferred) continue;
    if (isStrategyHeadPosition(p.position)) {
      return true;
    }
  }
  return false;
}

export function resolveActiveActingHolders(
  persons: ResponsiblePerson[]
): Map<string, { def: ActingRoleDefinition; holders: ResponsiblePerson[] }> {
  const map = new Map<string, { def: ActingRoleDefinition; holders: ResponsiblePerson[] }>();
  for (const p of persons || []) {
    if (p.is_transferred) continue;
    const def = resolveActingRoleByPosition(p.acting_position);
    if (!def) continue;
    let bucket = map.get(def.actingTag);
    if (!bucket) {
      bucket = { def, holders: [] };
      map.set(def.actingTag, bucket);
    }
    bucket.holders.push(p);
  }
  return map;
}

export function resolvePersonsForTag(
  tag: string,
  allPersons: ResponsiblePerson[]
): ResponsiblePerson[] {
  const clean = String(tag || '').trim();
  if (!clean) return [];
  const cleanLower = clean.toLowerCase();

  const direct = (allPersons || []).filter(
    (p) => !p.is_transferred && (p.name || '').trim().toLowerCase() === cleanLower
  );
  const actingDef = resolveActingRoleByTag(clean);
  if (actingDef) {
    const actingHolders = (allPersons || []).filter((p) => {
      if (p.is_transferred) return false;
      const pDef = resolveActingRoleByPosition(p.acting_position);
      return pDef?.key === actingDef.key;
    });
    if (actingHolders.length > 0) {
      const seen = new Set<number>();
      const combined: ResponsiblePerson[] = [];
      for (const h of [...actingHolders, ...direct]) {
        if (!seen.has(h.id)) {
          seen.add(h.id);
          combined.push(h);
        }
      }
      return combined;
    }
  }
  return direct;
}
