import { CeremonialTeam, ResponsiblePerson, StoreData } from '../types.ts';

import {
  getPersonActingRole,
  hasActiveStrategyGroupHead,
  isStrategyHeadTag,
  resolveActingRoleByPosition,
  resolveActingRoleByTag,
  resolveActiveActingHolders,
} from './actingRoles.ts';

export interface CollectiveMemberSummary {
  id: number;
  name: string;
  position: string;
  group: number;
  groupName: string;
  email: string;
  phone: string;
}

export interface EnrichedResponsiblePerson extends ResponsiblePerson {
  isCollective?: boolean;
  isActingOption?: boolean;
  isLegacyOption?: boolean;
  actingHolderTags?: string[];
  actingHolderNames?: string[];
  groupName?: string;
  memberList?: CollectiveMemberSummary[];
  memberCount?: number;
  roleSummary?: string;
}

/**
 * Checks whether a person or personnel name represents a collective group
 * rather than an individual staff member.
 */
export function isCollectivePersonName(name: string): boolean {
  if (!name) return false;
  const n = name.trim();
  const compact = n.replace(/\s+/g, '');
  return (
    n.includes('ทุกท่าน') ||
    n.startsWith('เจ้าหน้าที่กลุ่ม') ||
    n.startsWith('เจ้าหน้าที่ฝ่าย') ||
    n.startsWith('ชุดพิธี') ||
    n.startsWith('ชุดเวร') ||
    n.startsWith('กลุ่มคณะทำงาน') ||
    n.startsWith('คณะทำงาน') ||
    n.startsWith('สรุปรวม') ||
    n.startsWith('รายการสรุปรวม') ||
    n.startsWith('รวมบุคลากร') ||
    n.startsWith('รวมข้าราชการ') ||
    n.startsWith('รวมพนักงาน') ||
    compact === 'อิสระ' ||
    n.startsWith('อิสระ ') ||
    n.startsWith('อิสระ(')
  );
}

export function findMatchingCeremonialTeam(
  name: string,
  ceremonialTeams?: CeremonialTeam[]
): CeremonialTeam | undefined {
  if (!name || !Array.isArray(ceremonialTeams) || ceremonialTeams.length === 0) return undefined;
  const target = name.trim().toLowerCase();
  return ceremonialTeams.find((t) => (t.name || '').trim().toLowerCase() === target);
}

/**
 * Checks whether a person represents a collective group, ceremonial team, อิสระ,
 * or summary aggregate rather than an individual staff member.
 */
export function isHiddenCollectiveOrSummaryPerson(
  person: { name?: string | null; position?: string | null },
  ceremonialTeams?: CeremonialTeam[]
): boolean {
  const n = String(person?.name || '').trim();
  const pos = String(person?.position || '').trim();
  if (!n) return true;
  if (isCollectivePersonName(n)) return true;
  if (findMatchingCeremonialTeam(n, ceremonialTeams)) return true;
  if (
    pos === 'อิสระ' ||
    pos.startsWith('กลุ่มคณะทำงาน') ||
    pos.startsWith('คณะทำงาน') ||
    pos.startsWith('ชุดเวร') ||
    pos.startsWith('ชุดพิธี') ||
    pos.startsWith('รวมบุคลากร') ||
    pos.startsWith('รวมข้าราชการ') ||
    pos.startsWith('รวมพนักงาน') ||
    pos.startsWith('สรุปรวม') ||
    pos.startsWith('รายการสรุปรวม')
  ) {
    return true;
  }
  return false;
}

/**
 * Checks whether a person option represents the 'อิสระ' free-choice entry.
 */
export function isFreeChoicePersonOption(person: { name?: string | null; position?: string | null }): boolean {
  const n = String(person?.name || '').trim();
  const compact = n.replace(/\s+/g, '');
  const pos = String(person?.position || '').trim();
  return (
    compact === 'อิสระ' ||
    n.startsWith('อิสระ ') ||
    n.startsWith('อิสระ(') ||
    pos === 'อิสระ'
  );
}

/**
 * Checks whether a person represents a real individual staff member.
 */
export function isIndividualPerson(p: ResponsiblePerson): boolean {
  return !isCollectivePersonName(p.name) && !p.is_transferred;
}

/**
 * Sorts enriched responsible person options so individual staff members always appear first,
 * followed by general staff/department groups and then ceremonial teams at the end.
 */
const HEAD_ROLE_ORDER: Record<string, number> = {
  director_head: 0,
  strategy_head: 1,
  prevention_head: 2,
  relief_head: 3,
};

export function sortResponsiblePersonsIndividualsFirst<T extends EnrichedResponsiblePerson>(
  persons: T[],
  ceremonialTeams?: CeremonialTeam[]
): T[] {
  const getRank = (p: T): [number, number] => {
    const team = findMatchingCeremonialTeam(p.name, ceremonialTeams);
    const isGroup = Boolean(p.isCollective) || isHiddenCollectiveOrSummaryPerson(p, ceremonialTeams);
    if (!isGroup) {
      if (p.isLegacyOption) return [0, 20];
      const headRole =
        resolveActingRoleByTag(p.name) ||
        resolveActingRoleByPosition(p.acting_position) ||
        resolveActingRoleByPosition(p.position) ||
        resolveActingRoleByPosition(p.name);
      if (headRole && HEAD_ROLE_ORDER[headRole.key] !== undefined) {
        return [0, HEAD_ROLE_ORDER[headRole.key]];
      }
      return [0, 10];
    }
    if (team) return [2, Number(team.sort_order ?? 9999)];
    if (String(p.name || '').trim().startsWith('ชุดพิธี') || String(p.name || '').trim().startsWith('ชุดเวร')) {
      return [2, 9999];
    }
    return [1, 0];
  };

  return [...persons].sort((a, b) => {
    const [aBucket, aSub] = getRank(a);
    const [bBucket, bSub] = getRank(b);
    if (aBucket !== bBucket) return aBucket - bBucket;
    if (aSub !== bSub) return aSub - bSub;
    if (aBucket === 2) {
      return String(a.name || '').localeCompare(String(b.name || ''), 'th');
    }
    return 0;
  });
}

/**
 * Identifies civil servants (ข้าราชการ) by their position.
 * In Thai DPPM provincial offices:
 * - ข้าราชการ: หัวหน้าสำนักงานฯ, หัวหน้ากลุ่มงานฯ, หัวหน้าฝ่ายฯ, นักวิเคราะห์นโยบายและแผน
 * - พนักงานราชการ / พนักงานประจำ: พนักงานป้องกันและบรรเทาสาธารณภัย, พนักงานวิเคราะห์นโยบายและแผน, พนักงานประจำสำนักงาน
 */
export function isCivilServantPosition(position: string): boolean {
  const pos = (position || '').trim();
  if (!pos) return false;
  return !pos.startsWith('พนักงาน');
}

/**
 * Identifies government employees / office staff (พนักงานราชการ / พนักงานประจำสำนักงาน).
 */
export function isGovEmployeePosition(position: string): boolean {
  const pos = (position || '').trim();
  if (!pos) return false;
  return pos.startsWith('พนักงาน');
}

/**
 * Returns the effective group ID for a person: if they hold an active acting-head role,
 * they operate under the acting role's division/group; otherwise their home group.
 */
export function getEffectivePersonGroupId(
  p: Pick<ResponsiblePerson, 'group' | 'acting_position' | 'acting_group' | 'is_transferred'>
): number {
  const actingRole = getPersonActingRole(p);
  if (actingRole) {
    if (p.acting_group !== null && p.acting_group !== undefined && !Number.isNaN(Number(p.acting_group))) {
      return Number(p.acting_group);
    }
    return actingRole.groupId;
  }
  return Number(p.group ?? 0);
}

/**
 * Returns the effective position label for a person: if they hold an active acting-head role,
 * returns "รักษาการ <ตำแหน่งที่รักษาการ>"; otherwise their substantive position.
 */
export function getEffectivePersonPosition(
  p: Pick<ResponsiblePerson, 'position' | 'acting_position' | 'is_transferred'>
): string {
  const actingRole = getPersonActingRole(p);
  if (actingRole) {
    return `รักษาการ ${actingRole.position}`;
  }
  return String(p.position || '').trim();
}

export function getPersonHeadSortRank(
  p: Pick<ResponsiblePerson, 'name' | 'position' | 'acting_position' | 'is_transferred'>
): number {
  const pos = String(p.position || '').trim();
  const tag = String(p.name || '').trim();
  if (pos.startsWith('หัวหน้า') || tag.startsWith('หน.')) {
    return 0;
  }
  if (Boolean(getPersonActingRole(p)) || pos.startsWith('รักษาการ') || tag.startsWith('รก.หน')) {
    return 1;
  }
  return 2;
}

export function sortDivisionHeadFirst<
  T extends Pick<ResponsiblePerson, 'name' | 'position' | 'acting_position' | 'is_transferred'>
>(list: T[]): T[] {
  return [...list].sort((a, b) => getPersonHeadSortRank(a) - getPersonHeadSortRank(b));
}

/**
 * Resolves all individual members belonging to a collective personnel group
 * based on their effective group/division (กลุ่ม / ฝ่าย, including active acting roles)
 * and position (ตำแหน่ง).
 */
export function resolveCollectiveMembers(
  collectiveName: string,
  allPersons: ResponsiblePerson[],
  groupMap: Map<number, string>,
  ceremonialTeams?: CeremonialTeam[]
): CollectiveMemberSummary[] {
  const individuals = allPersons.filter(isIndividualPerson);
  const n = (collectiveName || '').trim();

  let matched: ResponsiblePerson[] = [];

  const matchedTeam = findMatchingCeremonialTeam(n, ceremonialTeams);
  if (matchedTeam) {
    const idOrder: number[] = [];
    if (matchedTeam.leader_id) idOrder.push(Number(matchedTeam.leader_id));
    for (const mid of matchedTeam.member_ids || []) {
      const idNum = Number(mid);
      if (idNum && !idOrder.includes(idNum)) idOrder.push(idNum);
    }
    const personById = new Map<number, ResponsiblePerson>();
    for (const ind of individuals) personById.set(ind.id, ind);
    matched = idOrder.map((id) => personById.get(id)).filter((p): p is ResponsiblePerson => Boolean(p));
  } else if (
    n === 'จนท.ปภ.รย(ทุกท่าน)' ||
    n === 'จนท.สนง.ปภ.รย(ทุกท่าน)' ||
    (n.includes('ปภ.รย') && n.includes('ทุกท่าน'))
  ) {
    // 1. จนท.ปภ.รย(ทุกท่าน): All individual personnel in the office
    matched = sortDivisionHeadFirst(individuals);
  } else if (n.includes('กลุ่มยุทธ') || n.includes('ยุทธศาสตร์')) {
    // 2. เจ้าหน้าที่กลุ่มยุทธฯ: Group 1 (กลุ่มงานยุทธศาสตร์และการจัดการ)
    matched = sortDivisionHeadFirst(
      individuals.filter((p) => {
        const actingRole = getPersonActingRole(p);
        const g = getEffectivePersonGroupId(p);
        if (actingRole) return g === 1;
        return g === 1 || (p.position || '').includes('ยุทธศาสตร์');
      })
    );
  } else if (n.includes('ฝ่ายป้องกัน') || n.includes('ป้องกันและปฏิบัติการ')) {
    // 3. เจ้าหน้าที่ฝ่ายป้องกันฯ: Group 2 (ฝ่ายป้องกันและปฏิบัติการ)
    matched = sortDivisionHeadFirst(
      individuals.filter((p) => {
        const actingRole = getPersonActingRole(p);
        const g = getEffectivePersonGroupId(p);
        if (actingRole) return g === 2;
        return g === 2 || (p.position || '').includes('ป้องกันและปฏิบัติการ');
      })
    );
  } else if (n.includes('ฝ่ายสงเคราะห์') || n.includes('สงเคราะห์ผู้ประสบภัย')) {
    // 4. เจ้าหน้าที่ฝ่ายสงเคราะห์ฯ: Group 3 (ฝ่ายสงเคราะห์ผู้ประสบภัย)
    matched = sortDivisionHeadFirst(
      individuals.filter((p) => {
        const actingRole = getPersonActingRole(p);
        const g = getEffectivePersonGroupId(p);
        if (actingRole) return g === 3;
        return g === 3 || (p.position || '').includes('สงเคราะห์');
      })
    );
  } else if (n.includes('ข้าราชการ') && n.includes('ทุกท่าน')) {
    // 5. ข้าราชการ(ทุกท่าน): All civil servants in the office
    matched = sortDivisionHeadFirst(individuals.filter((p) => isCivilServantPosition(p.position || '')));
  } else if (n.includes('พนักงานราชการ') && n.includes('ทุกท่าน')) {
    // 6. พนักงานราชการ(ทุกท่าน): All government employees in the office
    matched = sortDivisionHeadFirst(individuals.filter((p) => isGovEmployeePosition(p.position || '')));
  } else if (n.startsWith('ชุดพิธี') || n.startsWith('ชุดเวรพิธี')) {
    matched = [];
  }

  return matched.map((m) => {
    const grp = getEffectivePersonGroupId(m);
    const effectivePos = getEffectivePersonPosition(m);
    return {
      id: m.id,
      name: m.name,
      position: effectivePos,
      group: grp,
      groupName: groupMap.get(grp) || (grp === 0 ? 'ผู้บริหาร' : `กลุ่ม ${grp}`),
      email: m.email || '',
      phone: m.phone || '',
    };
  });
}

/**
 * Synthesizes the official position description for a collective personnel group.
 */
export function getCollectivePositionDescription(
  name: string,
  memberCount: number,
  ceremonialTeam?: CeremonialTeam
): string {
  const n = (name || '').trim();
  if (ceremonialTeam) {
    const desc = (ceremonialTeam.description || '').trim();
    return desc ? `${desc} (${memberCount} ท่าน)` : `ชุดเวรพิธีการ (${memberCount} ท่าน)`;
  }
  if (
    n === 'จนท.ปภ.รย(ทุกท่าน)' ||
    n === 'จนท.สนง.ปภ.รย(ทุกท่าน)' ||
    (n.includes('ปภ.รย') && n.includes('ทุกท่าน'))
  ) {
    return `รวมบุคลากรและเจ้าหน้าที่ สนง.ปภ.จ.ระยอง ทั้งหมด (${memberCount} ท่าน)`;
  }
  if (n.includes('กลุ่มยุทธ') || n.includes('ยุทธศาสตร์')) {
    return `รวมบุคลากรกลุ่มงานยุทธศาสตร์และการจัดการ (${memberCount} ท่าน)`;
  }
  if (n.includes('ฝ่ายป้องกัน') || n.includes('ป้องกันและปฏิบัติการ')) {
    return `รวมบุคลากรฝ่ายป้องกันและปฏิบัติการ (${memberCount} ท่าน)`;
  }
  if (n.includes('ฝ่ายสงเคราะห์') || n.includes('สงเคราะห์ผู้ประสบภัย')) {
    return `รวมบุคลากรฝ่ายสงเคราะห์ผู้ประสบภัย (${memberCount} ท่าน)`;
  }
  if (n.includes('ข้าราชการ') && n.includes('ทุกท่าน')) {
    return `รวมข้าราชการ สนง.ปภ.จ.ระยอง (${memberCount} ท่าน)`;
  }
  if (n.includes('พนักงานราชการ') && n.includes('ทุกท่าน')) {
    return `รวมพนักงานราชการ สนง.ปภ.จ.ระยอง (${memberCount} ท่าน)`;
  }
  if (n.startsWith('ชุดพิธี') || n.startsWith('ชุดเวรพิธี')) {
    return `ชุดเวรพิธีการ (${memberCount} ท่าน)`;
  }
  return `กลุ่มคณะทำงาน (${memberCount} ท่าน)`;
}

/**
 * Returns the proper group ID (0, 1, 2, or 3) for a collective person
 * so that filtering by Group / Department works properly.
 */
export function getCollectiveGroupId(name: string): number {
  const n = (name || '').trim();
  if (n.includes('กลุ่มยุทธ') || n.includes('ยุทธศาสตร์')) return 1;
  if (n.includes('ฝ่ายป้องกัน') || n.includes('ป้องกันและปฏิบัติการ')) return 2;
  if (n.includes('ฝ่ายสงเคราะห์') || n.includes('สงเคราะห์ผู้ประสบภัย')) return 3;
  return 0; // ผู้บริหาร / รวมทุกกลุ่ม
}

/**
 * Returns the concise short Thai abbreviation for a group/division name.
 * Examples:
 * - "กลุ่มงานยุทธศาสตร์ฯ" / "กลุ่มงานยุทธศาสตร์และการจัดการ" -> "กลุ่มยุทธฯ"
 * - "ฝ่ายป้องกันและปฏิบัติการ" -> "ฝ่ายป้องกันฯ"
 * - "ฝ่ายสงเคราะห์ผู้ประสบภัย" / "ฝ่ายสงเคราะห์ฯ" -> "ฝ่ายสงเคราะห์ฯ"
 */
export function formatShortGroupName(groupName: string): string {
  const n = (groupName || '').trim();
  if (!n) return '';
  if (n.includes('ยุทธศาสตร์') || n.includes('กลุ่มยุทธ')) return 'กลุ่มยุทธฯ';
  if (n.includes('ป้องกัน') && (n.includes('ปฏิบัติการ') || n.startsWith('ฝ่ายป้องกัน'))) return 'ฝ่ายป้องกันฯ';
  if (n.includes('สงเคราะห์')) return 'ฝ่ายสงเคราะห์ฯ';
  if (n.includes('และ') && !n.endsWith('ฯ')) {
    const firstPart = n.split('และ')[0].trim();
    if (firstPart) return `${firstPart}ฯ`;
  }
  return n;
}

/**
 * Strips any legacy prepended "[เลื่อนมาจากกำหนดการเดิม: ...]" banner
 * (including optional leading 🔄 / 🔁 / ? marker) so only actual assignee
 * names/groups remain.
 */
export function stripPostponeNoticeFromDescription(rawDescription?: string | null): string {
  const text = String(rawDescription || '');
  if (!text.trim()) return '';
  return text
    .replace(/(?:🔄|\u{1F504}|\u{1F501}|\?)?\s*\[เลื่อนมาจากกำหนดการเดิม:[^\]]*\]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Aggregates all unique emails from a list of members.
 */
export function aggregateMemberEmails(members: CollectiveMemberSummary[]): string {
  const emails: string[] = [];
  for (const m of members) {
    if (!m.email) continue;
    const parts = m.email.split(/\s+/).filter(Boolean);
    for (const em of parts) {
      if (em.includes('@') && !emails.includes(em)) {
        emails.push(em);
      }
    }
  }
  return emails.join(' ');
}

/**
 * Enriches all responsible persons with their collective membership breakdown,
 * synthesized position description, aggregated emails, and proper group names.
 */
export function enrichResponsiblePersons(
  persons: ResponsiblePerson[],
  groupMap: Map<number, string>,
  ceremonialTeams?: CeremonialTeam[]
): EnrichedResponsiblePerson[] {
  return persons.map((p) => {
    const team = findMatchingCeremonialTeam(p.name, ceremonialTeams);
    const isCollective = isCollectivePersonName(p.name) || Boolean(team);
    let grpId = Number(p.group ?? 0);
    let memberList: CollectiveMemberSummary[] = [];
    let position = p.position || '';
    let email = p.email || '';

    if (isCollective) {
      grpId = getCollectiveGroupId(p.name);
      memberList = resolveCollectiveMembers(p.name, persons, groupMap, ceremonialTeams);
      position = getCollectivePositionDescription(p.name, memberList.length, team);
      const aggEmails = aggregateMemberEmails(memberList);
      if (aggEmails) {
        email = aggEmails;
      }
    }

    const groupName =
      groupMap.get(grpId) || (grpId === 0 ? 'ผู้บริหาร' : `กลุ่ม ${grpId}`);

    return {
      ...p,
      group: grpId,
      groupName,
      isCollective,
      position,
      email,
      memberList,
      memberCount: memberList.length,
      roleSummary: isCollective ? `${position}` : position,
    };
  });
}

/**
 * Ensures collective personnel in the persistent store have their positions,
 * group IDs, and emails updated to reflect their member composition.
 */
export function syncCollectiveResponsiblePersonsInStore(
  data: StoreData,
  groupMap: Map<number, string>
): boolean {
  if (!Array.isArray(data.responsible_persons)) return false;

  const teams = Array.isArray(data.ceremonial_teams) ? data.ceremonial_teams : [];
  let changed = false;
  for (const p of data.responsible_persons) {
    const team = findMatchingCeremonialTeam(p.name, teams);
    if (!isCollectivePersonName(p.name) && !team) continue;

    const members = resolveCollectiveMembers(p.name, data.responsible_persons, groupMap, teams);
    const expectedPos = getCollectivePositionDescription(p.name, members.length, team);
    const expectedGrp = getCollectiveGroupId(p.name);
    const expectedEmail = aggregateMemberEmails(members);

    if (p.position !== expectedPos) {
      p.position = expectedPos;
      changed = true;
    }
    if (p.group !== expectedGrp) {
      p.group = expectedGrp;
      changed = true;
    }
    if (expectedEmail && p.email !== expectedEmail) {
      p.email = expectedEmail;
      changed = true;
    }
  }

  return changed;
}

/**
 * Builds the selectable responsible-person list for addEvent and editEvent:
 * - Excludes 'อิสระ' and transferred staff (unless already present in includeLegacyTags)
 * - Hides 'หน.กลุ่มฯ' until an active staff member holds 'หัวหน้ากลุ่มงานยุทธศาสตร์และการจัดการ'
 * - Synthesizes active acting-head options: รก.หน.กลุ่มฯ, รก.หน.ปก, รก.หน.สค, รก.หน.ปภ
 */
export function buildResponsibleOptionsForForm(
  allPersons: ResponsiblePerson[],
  groupMap: Map<number, string>,
  ceremonialTeams?: CeremonialTeam[],
  options?: { includeLegacyTags?: Set<string> }
): EnrichedResponsiblePerson[] {
  const includeLegacyTags = options?.includeLegacyTags || new Set<string>();
  const includeLegacyLower = new Set<string>(
    Array.from(includeLegacyTags).map((t) => String(t || '').trim().toLowerCase()).filter(Boolean)
  );

  const enriched = enrichResponsiblePersons(allPersons, groupMap, ceremonialTeams);
  const strategyHeadActive = hasActiveStrategyGroupHead(allPersons);
  const actingMap = resolveActiveActingHolders(allPersons);

  const supersededRoleKeys = new Set<string>();
  const supersededRegularTags = new Set<string>();
  for (const bucket of actingMap.values()) {
    supersededRoleKeys.add(bucket.def.key);
    supersededRegularTags.add(bucket.def.regularTag.trim().toLowerCase());
    for (const alias of bucket.def.aliases) {
      const aLower = alias.trim().toLowerCase();
      if (aLower.startsWith('หน.')) supersededRegularTags.add(aLower);
    }
  }

  const shouldHidePersonFromNewSelection = (p: EnrichedResponsiblePerson): boolean => {
    const tagTrim = String(p.name || '').trim();
    const tagLower = tagTrim.toLowerCase();
    if (p.is_transferred) return true;
    if (isStrategyHeadTag(tagTrim) && !strategyHeadActive) return true;
    if (getPersonActingRole(p)) return true;
    if (supersededRegularTags.has(tagLower)) return true;
    const regularPosRole = !p.isCollective ? resolveActingRoleByPosition(p.position) : undefined;
    if (regularPosRole && supersededRoleKeys.has(regularPosRole.key)) return true;
    return false;
  };

  const visibleBase = enriched.filter((p) => {
    if (isFreeChoicePersonOption(p)) return false;
    const tagLower = String(p.name || '').trim().toLowerCase();
    const isAlreadyUsedInEvent = includeLegacyLower.has(tagLower);

    if (shouldHidePersonFromNewSelection(p)) {
      return isAlreadyUsedInEvent;
    }

    return true;
  });

  const existingTagLowerSet = new Set(visibleBase.map((p) => String(p.name || '').trim().toLowerCase()));
  const actingOptions: EnrichedResponsiblePerson[] = [];
  let syntheticId = -100;

  for (const [actingTag, bucket] of actingMap.entries()) {
    const actingLower = actingTag.toLowerCase();
    if (existingTagLowerSet.has(actingLower)) continue;
    existingTagLowerSet.add(actingLower);

    const emails = Array.from(
      new Set(
        bucket.holders
          .flatMap((h) => String(h.email || '').trim().split(/\s+/))
          .filter((em) => em.includes('@'))
      )
    ).join(' ');
    const primary = bucket.holders[0];
    const holderTags = bucket.holders.map((h) => h.name.trim()).filter(Boolean);
    const holderFullNames = bucket.holders
      .map(
        (h) =>
          [h.first_name, h.last_name]
            .map((v) => String(v || '').trim())
            .filter(Boolean)
            .join(' ') ||
          String(h.full_name || '').trim() ||
          h.name.trim()
      )
      .filter(Boolean);
    const grpId = primary?.acting_group ?? bucket.def.groupId;
    const grpName = groupMap.get(grpId) || (grpId === 0 ? 'ผู้บริหาร' : `กลุ่ม ${grpId}`);

    actingOptions.push({
      id: syntheticId--,
      name: actingTag,
      first_name: null,
      last_name: null,
      full_name: holderFullNames.join(', '),
      nickname: null,
      position: `รักษาการ ${bucket.def.position}`,
      acting_position: bucket.def.position,
      acting_group: grpId,
      email: emails,
      phone: primary?.phone || '',
      line_target_id: primary?.line_target_id || null,
      observance: 'อิสระ',
      status_category: 'normal',
      leave_type: null,
      location: null,
      start_datetime: null,
      end_datetime: null,
      details: null,
      is_office_staff: 1,
      group: grpId,
      groupName: grpName,
      isCollective: false,
      isActingOption: true,
      actingHolderTags: holderTags,
      actingHolderNames: holderFullNames,
      roleSummary: `รักษาการ ${bucket.def.position} (${holderTags.join(', ')})`,
      profile_image: primary?.profile_image || null,
      avatar: primary?.avatar || null,
    });
  }

  // Preserve any acting tag already checked on an older event even if nobody currently acts in that role
  for (const legacyTag of includeLegacyTags) {
    const cleanTag = String(legacyTag || '').trim();
    const cleanLower = cleanTag.toLowerCase();
    if (!cleanTag || existingTagLowerSet.has(cleanLower)) continue;
    const actingDef = resolveActingRoleByTag(cleanTag);
    if (!actingDef) continue;
    existingTagLowerSet.add(cleanLower);
    const grpName = groupMap.get(actingDef.groupId) || (actingDef.groupId === 0 ? 'ผู้บริหาร' : `กลุ่ม ${actingDef.groupId}`);
    actingOptions.push({
      id: syntheticId--,
      name: cleanTag,
      first_name: null,
      last_name: null,
      full_name: null,
      nickname: null,
      position: `รักษาการ ${actingDef.position} (ค่าเดิม)`,
      email: '',
      phone: '',
      observance: 'อิสระ',
      status_category: 'normal',
      leave_type: null,
      location: null,
      start_datetime: null,
      end_datetime: null,
      details: null,
      is_office_staff: 1,
      group: actingDef.groupId,
      groupName: grpName,
      isCollective: false,
      isActingOption: true,
      isLegacyOption: true,
      actingHolderTags: [],
      actingHolderNames: [],
      roleSummary: `รักษาการ ${actingDef.position}`,
    });
  }

  const combined = [...visibleBase, ...actingOptions].map((p) => {
    if (!p.isActingOption && shouldHidePersonFromNewSelection(p) && includeLegacyLower.has(String(p.name || '').trim().toLowerCase())) {
      return { ...p, isLegacyOption: true };
    }
    return p;
  });

  return sortResponsiblePersonsIndividualsFirst(combined, ceremonialTeams);
}

