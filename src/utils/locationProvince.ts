import { ResponsiblePerson, StoreData } from '../types.ts';
import { resolvePersonFullName } from './personProfile.ts';
import {
  findMatchingCeremonialTeam,
  isCollectivePersonName,
  isHiddenCollectiveOrSummaryPerson,
  resolveCollectiveMembers,
  stripPostponeNoticeFromDescription,
} from './personnelGroups.ts';

export interface OutOfRayongResult {
  isOutOfProvince: boolean;
  reason: 'empty' | 'virtual' | 'rayong' | 'out_of_province' | 'unspecified_local';
  matchedKeyword?: string;
}

const VIRTUAL_MEETING_PATTERNS: RegExp[] = [
  /ออนไลน์/u,
  /\bonline\b/i,
  /\bzoom\b/i,
  /\bmicrosoft\s*teams\b/i,
  /\bms\s*teams\b/i,
  /\bgoogle\s*meet\b/i,
  /\bwebex\b/i,
  /\bline\s*call\b/i,
  /\b(?:video|vdo)\s*conference\b/i,
  /\bteleconference\b/i,
  /ประชุมทางไกล/u,
  /สื่ออิเล็กทรอนิกส์/u,
  /ผ่านระบบอิเล็กทรอนิกส์/u,
  /ประชุมผ่านระบบ/u,
];

// Specific locations inside Rayong province (used when location omits the word "ระยอง")
const RAYONG_LOCATION_KEYWORDS: string[] = [
  'ระยอง',
  'ปภ.รย',
  'ปภ.จ.ระยอง',
  'สนง.ปภ.รย',
  'สนง.ปภ.จ.ระยอง',
  'สํานักงาน ปภ.จังหวัดระยอง',
  'สำนักงาน ปภ.จังหวัดระยอง',
  'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง',
  'เมืองระยอง',
  'บ้านฉาง',
  'แกลง',
  'วังจันทร์',
  'บ้านค่าย',
  'ปลวกแดง',
  'เขาชะเมา',
  'นิคมพัฒนา',
  'มาบตาพุด',
  'อู่ตะเภา',
  'บ้านเพ',
  'เกาะเสม็ด',
  'สวนสน',
  'เชิงเนิน',
  'ทับมา',
  'ปากน้ำระยอง',
  'น้ำคอก',
  'ตะพง',
  'ห้วยโป่ง',
  'มาบข่า',
  'แม่น้ำคู้',
  'ตาสิทธิ์',
  'พลา',
  'สำนักท้อน',
  'หนองละลอก',
  'หนองตะพาน',
  'ชากบก',
  'บางบุตร',
  'ทุ่งควายกิน',
  'ปากน้ำกระแส',
  'วังหว้า',
  'สองสลึง',
  'กะเฉด',
  'แกลงกะเฉด',
  'แกลงบน',
  'เพ',
  'ทางเกวียน',
  'ภักดีศรีสงคราม',
  'ศรีเมือง',
  'ห้องประชุมสุนทรภู่',
  'ห้องประชุมตากสิน',
  'ศูนย์ราชการจังหวัดระยอง',
  'ศาลากลางจังหวัดระยอง',
  'อบจ.ระยอง',
  'โรงแรมสตาร์',
  'สตาร์ คอนเวนชั่น',
  'โนโวเทล ระยอง',
  'ฮอลิเดย์ อินน์ ระยอง',
  'เซ็นทรัล ระยอง',
  'แพชชั่น',
  'ไออาร์พีซี',
  'irpc',
  'pttgc',
  'เทศบาลนครระยอง',
  'เทศบาลเมืองมาบตาพุด',
  'เทศบาลเมืองบ้านฉาง',
  'อมตะซิตี้ ระยอง',
  'อมตะซิตี้ระยอง',
  'ดับบลิวเอชเอ ระยอง',
  'wha ระยอง',
  'บ่อวิน (ระยอง)',
  'ณ ที่ตั้ง',
  'ณ สถานที่ตั้ง',
  'สำนักงานของตนเอง',
];

// All Thai provinces outside Rayong whose name cannot collide awkwardly with common non-province Thai words
const UNAMBIGUOUS_OTHER_PROVINCES: string[] = [
  'กรุงเทพมหานคร',
  'กรุงเทพฯ',
  'กรุงเทพ',
  'กระบี่',
  'กาญจนบุรี',
  'กาฬสินธุ์',
  'กำแพงเพชร',
  'ขอนแก่น',
  'จันทบุรี',
  'ฉะเชิงเทรา',
  'ชลบุรี',
  'ชัยนาท',
  'ชัยภูมิ',
  'ชุมพร',
  'เชียงราย',
  'เชียงใหม่',
  'นครนายก',
  'นครปฐม',
  'นครพนม',
  'นครราชสีมา',
  'นครศรีธรรมราช',
  'นครสวรรค์',
  'นนทบุรี',
  'นราธิวาส',
  'บึงกาฬ',
  'บุรีรัมย์',
  'ปทุมธานี',
  'ประจวบคีรีขันธ์',
  'ปราจีนบุรี',
  'ปัตตานี',
  'พระนครศรีอยุธยา',
  'อยุธยา',
  'พะเยา',
  'พังงา',
  'พัทลุง',
  'พิจิตร',
  'พิษณุโลก',
  'เพชรบุรี',
  'เพชรบูรณ์',
  'ภูเก็ต',
  'มหาสารคาม',
  'มุกดาหาร',
  'แม่ฮ่องสอน',
  'ยโสธร',
  'ยะลา',
  'ร้อยเอ็ด',
  'ระนอง',
  'ราชบุรี',
  'ลพบุรี',
  'ลำปาง',
  'ลำพูน',
  'ศรีสะเกษ',
  'สกลนคร',
  'สงขลา',
  'สตูล',
  'สมุทรปราการ',
  'สมุทรสงคราม',
  'สมุทรสาคร',
  'สระแก้ว',
  'สระบุรี',
  'สิงห์บุรี',
  'สุโขทัย',
  'สุพรรณบุรี',
  'สุราษฎร์ธานี',
  'สุรินทร์',
  'หนองคาย',
  'หนองบัวลำภู',
  'อ่างทอง',
  'อำนาจเจริญ',
  'อุดรธานี',
  'อุตรดิตถ์',
  'อุทัยธานี',
  'อุบลราชธานี',
];

// Short / potentially ambiguous province names (e.g., ตาก in ตากสิน, เลย in ได้เลย, แพร่ in เผยแพร่, น่าน in น่านน้ำ, ตรัง/ตราด)
// Checked with explicit province prefix OR standalone delimiter boundary
const AMBIGUOUS_OTHER_PROVINCES: string[] = ['ตาก', 'เลย', 'น่าน', 'แพร่', 'ตรัง', 'ตราด'];

const OUT_OF_PROVINCE_CITIES_AND_HUBS: string[] = [
  'กทม.',
  'กทม',
  'ต่างจังหวัด',
  'ส่วนกลาง',
  'พัทยา',
  'บางแสน',
  'ศรีราชา',
  'สัตหีบ',
  'บางละมุง',
  'แหลมฉบัง',
  'พนัสนิคม',
  'บ้านบึง',
  'กบินทร์บุรี',
  'อรัญประเทศ',
  'แก่งหางแมว',
  'ท่าใหม่',
  'ขลุง',
  'สอยดาว',
  'โป่งน้ำร้อน',
  'ดอนเมือง',
  'สุวรรณภูมิ',
  'แจ้งวัฒนะ',
  'เมืองทองธานี',
  'อิมแพ็ค',
  'ราชดำเนิน',
  'ทำเนียบรัฐบาล',
  'รัฐสภา',
  'กระทรวงมหาดไทย',
  'ศูนย์ ปภ.เขต',
  'สถาบันพัฒนาบุคลากรด้านการป้องกันและบรรเทาสาธารณภัย',
  'วิทยาลัยป้องกันและบรรเทาสาธารณภัย',
];

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasExplicitProvincePrefix(text: string, prov: string): boolean {
  const re = new RegExp(`(?:จังหวัด|จว\\.|จ\\.)\\s*${escapeRegex(prov)}(?![ก-ฮะ-์])`, 'u');
  return re.test(text);
}

function findOtherProvinceMatch(text: string): string | null {
  for (const prov of UNAMBIGUOUS_OTHER_PROVINCES) {
    if (text.includes(prov)) {
      return prov;
    }
  }
  for (const prov of AMBIGUOUS_OTHER_PROVINCES) {
    if (hasExplicitProvincePrefix(text, prov)) {
      return `จังหวัด${prov}`;
    }
    const adminPlaceRe = new RegExp(
      `(?:อำเภอ|อ\\.|เมือง|เทศบาล|ศาลากลาง|อบจ\\.|สนง\\.|สำนักงาน|ศูนย์ราชการ)\\s*(?:เมือง)?\\s*${escapeRegex(prov)}(?![ก-ฮะ-์])`,
      'u'
    );
    if (adminPlaceRe.test(text)) {
      return prov;
    }
  }
  return null;
}

function findOutOfProvinceHubMatch(text: string): string | null {
  // Check central DDPM department (กรมป้องกันและบรรเทาสาธารณภัย) only when not referring to Rayong's local provincial office
  if (
    (text.includes('กรมป้องกันและบรรเทาสาธารณภัย') || text.includes('กรม ปภ.')) &&
    !text.includes('จังหวัดระยอง') &&
    !text.includes('สนง.ปภ.') &&
    !text.includes('สำนักงานป้องกันและบรรเทาสาธารณภัย')
  ) {
    return 'กรมป้องกันและบรรเทาสาธารณภัย';
  }

  for (const hub of OUT_OF_PROVINCE_CITIES_AND_HUBS) {
    if (hub === 'กทม' || hub === 'กทม.') {
      if (/(?:^|[\s(/,])กทม\.?(?=$|[\s)/,])/.test(text)) {
        return 'กทม.';
      }
      continue;
    }
    if (hub === 'ศูนย์ ปภ.เขต') {
      if (text.includes('ศูนย์ ปภ.เขต') && !text.includes('ระยอง')) {
        return 'ศูนย์ ปภ.เขต';
      }
      continue;
    }
    if (text.includes(hub)) {
      return hub;
    }
  }
  return null;
}

function hasRayongLocationIndicator(text: string): boolean {
  const lower = text.toLowerCase();
  if (RAYONG_LOCATION_KEYWORDS.some((kw) => lower.includes(kw.toLowerCase()))) {
    return true;
  }
  if (/(?:^|[\s(/,])(?:จ\.|จังหวัด)?\s*รย\.?(?=$|[\s)/,])/.test(text)) {
    return true;
  }
  return false;
}

/**
 * Determines whether an event's location is outside Rayong Province
 * and therefore represents official out-of-province travel ('ไปราชการต่างจังหวัด').
 */
export function isOutOfRayongLocation(rawLocation: string | null | undefined): OutOfRayongResult {
  const text = String(rawLocation || '').replace(/\s+/g, ' ').trim();
  if (!text || text === '-' || text === 'ไม่ระบุ' || text === 'รอแจ้ง' || text === 'แจ้งภายหลัง') {
    return { isOutOfProvince: false, reason: 'empty' };
  }

  // Strip parenthetical origin notes if needed? Keep simple first: check explicit Rayong vs other provinces
  const explicitRayongProvince =
    text.includes('จังหวัดระยอง') ||
    /(?:จ\.|จว\.)\s*ระยอง/u.test(text) ||
    text.includes('เมืองระยอง') ||
    text.includes('ศาลากลางจังหวัดระยอง') ||
    text.includes('ศูนย์ราชการจังหวัดระยอง') ||
    text.includes('สำนักงาน ปภ.จังหวัดระยอง') ||
    text.includes('สนง.ปภ.จ.ระยอง');

  const isVirtual = VIRTUAL_MEETING_PATTERNS.some((re) => re.test(text));
  const otherProvMatch = findOtherProvinceMatch(text);
  const hubMatch = findOutOfProvinceHubMatch(text);

  // Purely virtual / online / teleconference meetings happen remotely without physically traveling
  if (isVirtual) {
    return { isOutOfProvince: false, reason: 'virtual', matchedKeyword: 'online/remote' };
  }

  // If the primary venue explicitly indicates Rayong (e.g. "ณ ศาลากลางจังหวัดระยอง ต้อนรับคณะจากจังหวัดชลบุรี"), treat as Rayong
  if (explicitRayongProvince) {
    // Unless it explicitly says "ไปราชการ ... จังหวัด<อื่น>" or "<destination> ณ <otherProv>" — check if another province follows "ณ"
    const naOtherIdx = text.lastIndexOf('ณ ');
    if (naOtherIdx >= 0) {
      const afterNa = text.slice(naOtherIdx);
      const afterNaOtherProv = findOtherProvinceMatch(afterNa);
      const afterNaHub = findOutOfProvinceHubMatch(afterNa);
      if ((afterNaOtherProv || afterNaHub) && !afterNa.includes('ระยอง')) {
        return {
          isOutOfProvince: true,
          reason: 'out_of_province',
          matchedKeyword: afterNaOtherProv || afterNaHub || undefined,
        };
      }
    }
    return { isOutOfProvince: false, reason: 'rayong', matchedKeyword: 'ระยอง' };
  }

  // Any other Thai province explicitly matched (outside Rayong)
  if (otherProvMatch) {
    return {
      isOutOfProvince: true,
      reason: 'out_of_province',
      matchedKeyword: otherProvMatch,
    };
  }

  // Any non-Rayong central agency or out-of-province hub (when Rayong is not mentioned)
  if (hubMatch && !hasRayongLocationIndicator(text)) {
    return {
      isOutOfProvince: true,
      reason: 'out_of_province',
      matchedKeyword: hubMatch,
    };
  }

  if (hasRayongLocationIndicator(text)) {
    return { isOutOfProvince: false, reason: 'rayong', matchedKeyword: 'ระยอง' };
  }

  // Generic local rooms ("ห้องประชุมชั้น 2", "ศาลากลาง", etc.) without any non-Rayong province default to local
  return { isOutOfProvince: false, reason: 'unspecified_local' };
}

function stripThaiHonorificPrefix(name: string): string {
  return name
    .trim()
    .replace(/^(?:ว่าที่\s*ร\.ต\.|ว่าที่\s*ร้อยตรี|ดร\.|ผศ\.|รศ\.|ศ\.|น\.ส\.|นางสาว|นาง|นาย|พ\.ต\.อ\.|พ\.ต\.ท\.|พ\.ต\.ต\.|ร\.ต\.อ\.|ร\.ต\.ท\.|ร\.ต\.ต\.|ร\.ต\.|จ\.ส\.อ\.|ส\.อ\.|จ\.อ\.)\s*/u, '')
    .trim();
}

/**
 * Resolves all individual staff members assigned to an event via its description string.
 * Supports:
 * - Short names (person.name), Full names (resolvePersonFullName), honorific-stripped first names (when unambiguous)
 * - Director alias ("หัวหน้า สนง.ปภ.จังหวัดระยอง", "หน.ปภ.", etc.)
 * - Collective personnel groups (e.g. "ฝ่ายป้องกันและปฏิบัติการ", "จนท.ปภ.รย(ทุกท่าน)", "ข้าราชการ(ทุกท่าน)")
 * - Active ceremonial teams (e.g. "ชุดพิธี1")
 */
export function resolveAssignedIndividualsForEvent(
  rawDescription: string | null | undefined,
  data: Pick<StoreData, 'responsible_persons' | 'users' | 'group_options' | 'ceremonial_teams'>
): ResponsiblePerson[] {
  const cleanDesc = stripPostponeNoticeFromDescription(rawDescription);
  if (!cleanDesc) return [];

  const allPersons = Array.isArray(data.responsible_persons) ? data.responsible_persons : [];
  const allUsers = Array.isArray(data.users) ? data.users : [];
  const activeTeams = (Array.isArray(data.ceremonial_teams) ? data.ceremonial_teams : []).filter(
    (t) => t.is_active !== false
  );
  const groupMap = new Map<number, string>(
    (Array.isArray(data.group_options) ? data.group_options : []).map((g) => [Number(g.id), g.name])
  );

  const personById = new Map<number, ResponsiblePerson>();
  const individualPersons: ResponsiblePerson[] = [];
  for (const p of allPersons) {
    if (p.id) personById.set(Number(p.id), p);
    if (!isHiddenCollectiveOrSummaryPerson(p, activeTeams)) {
      individualPersons.push(p);
    }
  }

  // Track unique first names for fallback matching (only when unique across individual staff)
  const firstNameCounts = new Map<string, ResponsiblePerson[]>();
  for (const p of individualPersons) {
    const bare = stripThaiHonorificPrefix(p.name);
    const firstWord = bare.split(/\s+/)[0]?.trim().toLowerCase();
    if (firstWord && firstWord.length >= 2) {
      const list = firstNameCounts.get(firstWord) || [];
      list.push(p);
      firstNameCounts.set(firstWord, list);
    }
  }

  // Candidate multi-word or exact phrases to match before whitespace splitting
  interface PhraseMatchCandidate {
    phrase: string;
    phraseLower: string;
    kind: 'person' | 'collective';
    person?: ResponsiblePerson;
    collectiveName?: string;
  }

  const candidates: PhraseMatchCandidate[] = [];
  const seenCandidateKeys = new Set<string>();

  const addCandidate = (
    phrase: string,
    kind: 'person' | 'collective',
    person?: ResponsiblePerson,
    collectiveName?: string
  ) => {
    const clean = phrase.replace(/\s+/g, ' ').trim();
    const lower = clean.toLowerCase();
    if (!clean) return;
    const key = `${kind}:${lower}`;
    if (seenCandidateKeys.has(key)) return;
    seenCandidateKeys.add(key);
    candidates.push({ phrase: clean, phraseLower: lower, kind, person, collectiveName });
  };

  for (const team of activeTeams) {
    addCandidate(team.name, 'collective', undefined, team.name);
  }

  for (const p of allPersons) {
    const isColl =
      isCollectivePersonName(p.name) ||
      Boolean(findMatchingCeremonialTeam(p.name, activeTeams)) ||
      isHiddenCollectiveOrSummaryPerson(p, activeTeams);
    if (isColl) {
      if (isCollectivePersonName(p.name) || findMatchingCeremonialTeam(p.name, activeTeams)) {
        addCandidate(p.name, 'collective', undefined, p.name);
      }
      continue;
    }
    addCandidate(p.name, 'person', p);
    const fullName = resolvePersonFullName(p, allUsers, allPersons);
    if (fullName && fullName !== p.name) {
      addCandidate(fullName, 'person', p);
    }
    const bare = stripThaiHonorificPrefix(p.name);
    if (bare && bare !== p.name && bare.includes(' ')) {
      addCandidate(bare, 'person', p);
    }
  }

  // Common collective group / director shorthand aliases
  const extraCollectiveAliases = [
    'ข้าราชการและเจ้าหน้าที่ สนง.ปภ.จังหวัดระยอง',
    'ข้าราชการและเจ้าหน้าที่',
    'จนท.ปภ.รย(ทุกท่าน)',
    'จนท.สนง.ปภ.รย(ทุกท่าน)',
    'เจ้าหน้าที่กลุ่มยุทธศาสตร์และการจัดการ',
    'กลุ่มงานยุทธศาสตร์และการจัดการ',
    'ฝ่ายยุทธศาสตร์และการจัดการ',
    'เจ้าหน้าที่ฝ่ายป้องกันและปฏิบัติการ',
    'ฝ่ายป้องกันและปฏิบัติการ',
    'เจ้าหน้าที่ฝ่ายสงเคราะห์ผู้ประสบภัย',
    'ฝ่ายสงเคราะห์ผู้ประสบภัย',
    'ข้าราชการ(ทุกท่าน)',
    'พนักงานราชการ(ทุกท่าน)',
  ];
  for (const alias of extraCollectiveAliases) {
    const mapped =
      alias === 'ข้าราชการและเจ้าหน้าที่ สนง.ปภ.จังหวัดระยอง' || alias === 'ข้าราชการและเจ้าหน้าที่'
        ? 'จนท.ปภ.รย(ทุกท่าน)'
        : alias;
    addCandidate(alias, 'collective', undefined, mapped);
  }

  // Sort longest phrase first so multi-word names match before shorter tokens
  candidates.sort((a, b) => b.phrase.length - a.phrase.length);

  const matchedIndividuals: ResponsiblePerson[] = [];
  const addedIds = new Set<number>();

  const pushIndividual = (p: ResponsiblePerson | undefined) => {
    if (!p || !p.id) return;
    if (isHiddenCollectiveOrSummaryPerson(p, activeTeams)) return;
    if (addedIds.has(p.id)) return;
    addedIds.add(p.id);
    matchedIndividuals.push(p);
  };

  const pushCollective = (collectiveName: string) => {
    const members = resolveCollectiveMembers(collectiveName, allPersons, groupMap, activeTeams);
    for (const m of members) {
      pushIndividual(personById.get(Number(m.id)));
    }
  };

  let remaining = cleanDesc.replace(/\s+/g, ' ').trim();
  const findDirectorPerson = (): ResponsiblePerson | undefined =>
    individualPersons.find((p) => {
      const n = (p.name || '').trim().toLowerCase();
      const pos = (p.position || '').trim();
      return (
        n.includes('หน.ปภ') ||
        n.includes('หัวหน้าสำนักงาน') ||
        n.includes('หัวหน้า สนง.ปภ') ||
        pos.startsWith('หัวหน้าสำนักงาน')
      );
    });

  // Step 1: Match multi-word / exact candidates cleanly at token boundaries
  for (const cand of candidates) {
    const escaped = escapeRegex(cand.phrase);
    const re = new RegExp(`(^|[\\s,;])(${escaped})(?=$|[\\s,;])`, 'giu');
    if (re.test(remaining)) {
      if (cand.kind === 'collective' && cand.collectiveName) {
        pushCollective(cand.collectiveName);
      } else if (cand.person) {
        pushIndividual(cand.person);
      }
      remaining = remaining.replace(re, '$1 ').replace(/\s+/g, ' ').trim();
    }
  }

  // Step 2: Match director phrases if present in remaining text
  const directorPhrases = [
    'หัวหน้าสำนักงาน ปภ.จังหวัดระยอง',
    'หัวหน้า สนง.ปภ.จังหวัดระยอง',
    'หัวหน้าสำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง',
    'หน.สนง.ปภ.จ.ระยอง',
    'หน.ปภ.รย.',
    'หน.ปภ.รย',
    'หน.ปภ.',
    'หน.ปภ',
  ];
  for (const dp of directorPhrases) {
    const re = new RegExp(`(^|[\\s,;])(${escapeRegex(dp)})(?=$|[\\s,;])`, 'giu');
    if (re.test(remaining)) {
      pushIndividual(findDirectorPerson());
      remaining = remaining.replace(re, '$1 ').replace(/\s+/g, ' ').trim();
    }
  }

  // Step 3: Process leftover single tokens
  const tokens = remaining
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  for (const token of tokens) {
    const tLower = token.toLowerCase();
    if (isCollectivePersonName(token) || findMatchingCeremonialTeam(token, activeTeams)) {
      pushCollective(token);
      continue;
    }
    const exactInd = individualPersons.find((p) => {
      const shortLower = (p.name || '').trim().toLowerCase();
      const fullLower = resolvePersonFullName(p, allUsers, allPersons).trim().toLowerCase();
      return shortLower === tLower || fullLower === tLower;
    });
    if (exactInd) {
      pushIndividual(exactInd);
      continue;
    }
    const uniqueFirstList = firstNameCounts.get(tLower);
    if (uniqueFirstList && uniqueFirstList.length === 1) {
      pushIndividual(uniqueFirstList[0]);
      continue;
    }
    if (tLower.includes('หน.ปภ')) {
      pushIndividual(findDirectorPerson());
    }
  }

  return matchedIndividuals;
}
