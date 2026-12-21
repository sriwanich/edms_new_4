import { CeremonialTeam, EventItem, ResponsiblePerson, StoreData } from '../types.ts';
import { getPersonActingTag, resolveActingRoleByPosition, resolveActingRoleByTag, resolveAnyHeadRoleByTag } from './actingRoles.ts';
import { createProfileLookup } from './personProfile.ts';
import {
  findMatchingCeremonialTeam,
  formatShortGroupName,
  getEffectivePersonGroupId,
  getEffectivePersonPosition,
  getPersonHeadSortRank,
  isCollectivePersonName,
  resolveCollectiveMembers,
  sortDivisionHeadFirst,
  stripPostponeNoticeFromDescription,
} from './personnelGroups.ts';
import { formatThaiDate, formatTimeHM, getMobileCategoryColor, resolveMobileCategoryIcon } from './thai.ts';

export interface AssigneeConflictSummary {
  id: number;
  title: string;
  date: string;
  thaiDate: string;
  timeRange: string;
  location: string;
  department: string;
  chairman: string;
  description: string;
  hasDirector?: boolean;
  catName: string;
  catColor: string;
  catIcon: string;
}

export interface AssigneePersonObject {
  name: string;
  shortName?: string;
  avatar: string;
  position: string;
  initials: string;
  hasDirector?: boolean;
  conflicts?: AssigneeConflictSummary[];
}

export interface AssigneeTagItem {
  tag: string;
  groupFullName?: string;
  showWithPrefix: boolean;
  isGroup: boolean;
  isCollective: boolean;
  persons: string[];
  personsCsv: string;
  personObjects: AssigneePersonObject[];
}

function hmsToSecondsLocal(t?: string | null): number | null {
  if (!t) return null;
  const parts = t.trim().split(':').map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) return null;
  return parts[0] * 3600 + parts[1] * 60 + (Number.isNaN(parts[2]) ? 0 : parts[2]);
}

export interface AssigneeTagResolverOptions {
  ceremonialTeams?: CeremonialTeam[];
  profileLookup?: ReturnType<typeof createProfileLookup>;
  includeConflicts?: boolean;
}

export function createAssigneeTagResolver(
  data: StoreData,
  options: AssigneeTagResolverOptions = {}
) {
  const allUsers = data.users || [];
  const allPersons = data.responsible_persons || [];
  const profileLookup = options.profileLookup || createProfileLookup(allUsers, allPersons);
  const groupMap = new Map<number, string>((data.group_options || []).map((g) => [Number(g.id), g.name]));
  const catMap = new Map((data.event_categories || []).map((c) => [Number(c.id), c]));
  const ceremonialTeamsList = (
    options.ceremonialTeams ||
    (data.ceremonial_teams || []).filter((t) => t.is_active !== false)
  ).filter((t) => t.is_active !== false);

  const personById = new Map<number, ResponsiblePerson>();
  for (const p of allPersons) {
    if (p.id) personById.set(Number(p.id), p);
  }

  const personsByObs = new Map<string, AssigneePersonObject[]>();
  for (const team of ceremonialTeamsList) {
    const memberItems = (team.member_ids || [])
      .map((mid) => personById.get(Number(mid)))
      .filter((p): p is ResponsiblePerson => Boolean(p && !p.is_transferred))
      .map((p) => {
        const displayName = profileLookup.resolvePersonName(p) || p.name;
        const avatar = profileLookup.resolvePersonAvatar(p).avatar || '';
        return {
          name: displayName,
          shortName: p.name,
          initials: Array.from(displayName).slice(0, 1).join('').toUpperCase(),
          avatar,
          position: getEffectivePersonPosition(p),
        };
      })
      .sort((a, b) => {
        const ra = getPersonHeadSortRank({ name: a.shortName, position: a.position });
        const rb = getPersonHeadSortRank({ name: b.shortName, position: b.position });
        if (ra !== rb) return ra - rb;
        return a.name.localeCompare(b.name, 'th');
      });
    personsByObs.set(team.name.trim(), memberItems);
  }

  const isCollectiveOrTeamTag = (tag: string): boolean => {
    const t = tag.trim();
    if (!t) return false;
    return (
      Boolean(personsByObs.get(t)?.length) ||
      isCollectivePersonName(t) ||
      Boolean(findMatchingCeremonialTeam(t, ceremonialTeamsList))
    );
  };

  const individualPersonByTokenLower = new Map<string, ResponsiblePerson>();
  const actingTagsByPersonId = new Map<number, string[]>();
  for (const p of allPersons) {
    if (p.is_transferred || isCollectiveOrTeamTag(p.name)) continue;
    const shortLower = (p.name || '').trim().toLowerCase();
    const fullLower = (profileLookup.resolvePersonName(p) || p.name || '').trim().toLowerCase();
    if (shortLower && !individualPersonByTokenLower.has(shortLower)) {
      individualPersonByTokenLower.set(shortLower, p);
    }
    if (fullLower && !individualPersonByTokenLower.has(fullLower)) {
      individualPersonByTokenLower.set(fullLower, p);
    }
    const actingDef = !p.is_transferred ? resolveActingRoleByPosition(p.acting_position) : undefined;
    if (actingDef) {
      const aLower = actingDef.actingTag.toLowerCase();
      if (!individualPersonByTokenLower.has(aLower)) {
        individualPersonByTokenLower.set(aLower, p);
      }
      for (const alias of actingDef.aliases) {
        if (alias.toLowerCase().startsWith('รก.') && !individualPersonByTokenLower.has(alias.toLowerCase())) {
          individualPersonByTokenLower.set(alias.toLowerCase(), p);
        }
      }
      const list = actingTagsByPersonId.get(Number(p.id)) || [];
      if (!list.includes(aLower)) list.push(aLower);
      actingTagsByPersonId.set(Number(p.id), list);
    }
    const regularPosRole = !p.is_transferred ? resolveActingRoleByPosition(p.position) : undefined;
    if (regularPosRole) {
      for (const alias of regularPosRole.aliases) {
        const aLower = alias.trim().toLowerCase();
        if (aLower.startsWith('หน.') && !individualPersonByTokenLower.has(aLower)) {
          individualPersonByTokenLower.set(aLower, p);
        }
      }
    }
  }

  const tagObjectsCache = new Map<string, AssigneePersonObject[]>();
  const resolveTagPersonObjects = (tag: string): AssigneePersonObject[] => {
    const t = tag.trim();
    if (tagObjectsCache.has(t)) return tagObjectsCache.get(t)!;
    const direct = personsByObs.get(t);
    if (direct && direct.length > 0) {
      tagObjectsCache.set(t, direct);
      return direct;
    }
    if (isCollectivePersonName(t)) {
      const resolved = resolveCollectiveMembers(t, allPersons, groupMap, ceremonialTeamsList).map((m) => {
        const matched = personById.get(Number(m.id)) || { id: m.id, name: m.name, email: m.email };
        const displayName = profileLookup.resolvePersonName(matched) || m.name;
        const avatar = profileLookup.resolvePersonAvatar(matched).avatar || '';
        return {
          name: displayName,
          shortName: m.name,
          avatar,
          position: m.position || '',
          initials: Array.from(displayName).slice(0, 1).join('').toUpperCase(),
        };
      });
      tagObjectsCache.set(t, resolved);
      return resolved;
    }
    tagObjectsCache.set(t, []);
    return [];
  };

  const toBasePersonObject = (p: ResponsiblePerson, overrideTag?: string): AssigneePersonObject => {
    const displayName = profileLookup.resolvePersonName(p) || p.name;
    const avatar = profileLookup.resolvePersonAvatar(p).avatar || '';
    const actingDef = (overrideTag ? resolveActingRoleByTag(overrideTag) : undefined) || (p.is_transferred ? undefined : resolveActingRoleByPosition(p.acting_position));
    return {
      name: displayName,
      shortName: p.name,
      avatar,
      position: actingDef ? `รักษาการ ${actingDef.position}` : (p.position || ''),
      initials: Array.from(displayName).slice(0, 1).join('').toUpperCase(),
    };
  };

  const summarizeGroupedTags = (rawDescription: string | null | undefined) => {
    const cleanDesc = stripPostponeNoticeFromDescription(rawDescription);
    const rawTags = cleanDesc
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const directorTags = rawTags.filter((t) => t.toLowerCase().includes('หน.ปภ'));
    const otherTags = rawTags.filter((t) => !t.toLowerCase().includes('หน.ปภ'));
    const hasDirector = directorTags.length > 0;

    // Group individual non-director assignees by their group/division (กลุ่ม/ฝ่าย) when >= 2 unique people belong to the same group
    const groupMembersMap = new Map<number, ResponsiblePerson[]>();
    const seenPersonKeysByGroup = new Map<number, Set<string>>();
    for (const tag of otherTags) {
      if (isCollectiveOrTeamTag(tag) || resolveActingRoleByTag(tag)) continue;
      const person = individualPersonByTokenLower.get(tag.toLowerCase());
      if (!person) continue;
      const grpId = getEffectivePersonGroupId(person);
      if (grpId <= 0 || !groupMap.has(grpId)) continue;
      let seen = seenPersonKeysByGroup.get(grpId);
      if (!seen) {
        seen = new Set<string>();
        seenPersonKeysByGroup.set(grpId, seen);
      }
      const key = person.id ? `id:${person.id}` : `tok:${tag.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const list = groupMembersMap.get(grpId) || [];
      list.push(person);
      groupMembersMap.set(grpId, list);
    }

    const directorEntries = directorTags.map((tag) => {
      const person = individualPersonByTokenLower.get(tag.toLowerCase());
      return {
        tag,
        isGroup: false,
        isCollective: false,
        basePersonObjects: person ? [toBasePersonObject(person, resolveActingRoleByTag(tag) ? tag : undefined)] : [],
      };
    });

    const excludedShortNames = new Set<string>();
    const excludedNames = new Set<string>();
    const excludedRolePositions = new Set<string>();
    for (const rawTag of rawTags) {
      if (isCollectiveOrTeamTag(rawTag)) continue;
      const headDef = resolveAnyHeadRoleByTag(rawTag);
      if (headDef) {
        excludedRolePositions.add(headDef.position.replace(/\s+/g, '').toLowerCase());
      }
      const matched = individualPersonByTokenLower.get(rawTag.toLowerCase());
      if (matched) {
        if (matched.name) excludedShortNames.add(matched.name.trim().toLowerCase());
        const resolvedName = profileLookup.resolvePersonName(matched) || matched.name;
        if (resolvedName) excludedNames.add(resolvedName.trim().toLowerCase());
        const posRole = resolveActingRoleByPosition(matched.position);
        if (posRole && (rawTag.startsWith('หน.') || matched.name.startsWith('หน.'))) {
          excludedRolePositions.add(posRole.position.replace(/\s+/g, '').toLowerCase());
        }
        const actRole = !matched.is_transferred ? resolveActingRoleByPosition(matched.acting_position) : undefined;
        if (actRole) {
          excludedRolePositions.add(actRole.position.replace(/\s+/g, '').toLowerCase());
        }
      }
    }

    const isAlreadyAssignedSeparately = (po: AssigneePersonObject): boolean => {
      const sLower = (po.shortName || '').trim().toLowerCase();
      const nLower = (po.name || '').trim().toLowerCase();
      const posNorm = (po.position || '').trim().replace(/\s+/g, '').toLowerCase();
      if (sLower && excludedShortNames.has(sLower)) return true;
      if (nLower && excludedNames.has(nLower)) return true;
      for (const rolePosNorm of excludedRolePositions) {
        if (posNorm && (posNorm === rolePosNorm || posNorm === `รักษาการ${rolePosNorm}`)) {
          return true;
        }
      }
      return false;
    };

    const emittedGroups = new Set<number>();
    const groupedOtherEntries: Array<{
      tag: string;
      groupFullName?: string;
      isGroup: boolean;
      isCollective: boolean;
      basePersonObjects: AssigneePersonObject[];
    }> = [];

    for (const tag of otherTags) {
      if (isCollectiveOrTeamTag(tag)) {
        let resolvedObjs = resolveTagPersonObjects(tag);
        if (isCollectivePersonName(tag) && (excludedShortNames.size > 0 || excludedNames.size > 0 || excludedRolePositions.size > 0)) {
          resolvedObjs = resolvedObjs.filter((po) => !isAlreadyAssignedSeparately(po));
        }
        groupedOtherEntries.push({
          tag,
          isGroup: false,
          isCollective: true,
          basePersonObjects: resolvedObjs,
        });
        continue;
      }

      const person = individualPersonByTokenLower.get(tag.toLowerCase());
      if (person) {
        const isActingTok = Boolean(resolveActingRoleByTag(tag));
        const grpId = isActingTok ? 0 : getEffectivePersonGroupId(person);
        const grpName = grpId > 0 ? groupMap.get(grpId) || '' : '';
        const grpMembers = grpId > 0 ? groupMembersMap.get(grpId) || [] : [];
        if (!isActingTok && grpName && grpMembers.length >= 2) {
          if (emittedGroups.has(grpId)) continue;
          emittedGroups.add(grpId);
          groupedOtherEntries.push({
            tag: formatShortGroupName(grpName) || grpName,
            groupFullName: grpName,
            isGroup: true,
            isCollective: false,
            basePersonObjects: sortDivisionHeadFirst(grpMembers).map((m) => toBasePersonObject(m)),
          });
          continue;
        }
        groupedOtherEntries.push({
          tag,
          isGroup: false,
          isCollective: false,
          basePersonObjects: [toBasePersonObject(person, isActingTok ? tag : undefined)],
        });
        continue;
      }

      groupedOtherEntries.push({
        tag,
        isGroup: false,
        isCollective: false,
        basePersonObjects: [],
      });
    }

    const formatEntryLabel = (e: { tag: string; isGroup: boolean; basePersonObjects: AssigneePersonObject[] }) =>
      e.isGroup && e.basePersonObjects.length > 1 ? `${e.tag} (${e.basePersonObjects.length})` : e.tag;

    const dirLabel = directorEntries.map(formatEntryLabel).join(' ');
    const otherLabel = groupedOtherEntries.map(formatEntryLabel).join(' ');
    const formattedText =
      hasDirector && otherLabel ? `${dirLabel} พร้อมด้วย ${otherLabel}` : dirLabel || otherLabel;

    return {
      cleanDescription: cleanDesc,
      hasDirector,
      directorEntries,
      groupedOtherEntries,
      formattedText,
    };
  };

  type IndexedDateEvent = {
    event: EventItem;
    fromSec: number | null;
    toSec: number | null;
    directTagsLower: Set<string>;
    descLower: string;
  };
  const includeConflicts = options.includeConflicts !== false;
  const activeEventsByDate = new Map<string, IndexedDateEvent[]>();
  if (includeConflicts) {
    for (const rawEv of data.events || []) {
      if (rawEv.is_deleted) continue;
      if (!rawEv.date) continue;
      if (rawEv.status === 'ยกเลิก' || rawEv.status === 'เลื่อน') continue;
      const fSec = hmsToSecondsLocal(rawEv.time_from);
      const tSecRaw = hmsToSecondsLocal(rawEv.time_to);
      const tSec = fSec !== null ? (tSecRaw !== null && tSecRaw > fSec ? tSecRaw : fSec + 3600) : null;
      const cleanDesc = stripPostponeNoticeFromDescription(rawEv.description);
      const tokens = cleanDesc
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const directTagsLower = new Set<string>();
      for (const tok of tokens) {
        if (!isCollectivePersonName(tok) && !personsByObs.has(tok)) {
          directTagsLower.add(tok.toLowerCase());
        }
      }
      const list = activeEventsByDate.get(rawEv.date) || [];
      list.push({
        event: rawEv,
        fromSec: fSec,
        toSec: tSec,
        directTagsLower,
        descLower: cleanDesc.trim().toLowerCase(),
      });
      activeEventsByDate.set(rawEv.date, list);
    }
  }

  const findMemberSameTimeConflicts = (
    currentEv: EventItem,
    member: AssigneePersonObject
  ): AssigneeConflictSummary[] => {
    if (!includeConflicts || !currentEv.date) return [];
    const curFrom = hmsToSecondsLocal(currentEv.time_from);
    const curToRaw = hmsToSecondsLocal(currentEv.time_to);
    if (curFrom === null) return [];
    const curTo = curToRaw !== null && curToRaw > curFrom ? curToRaw : curFrom + 3600;

    const candidates = activeEventsByDate.get(currentEv.date);
    if (!candidates || candidates.length === 0) return [];

    const fullLower = (member.name || '').trim().toLowerCase();
    const shortLower = (member.shortName || '').trim().toLowerCase();
    const firstTokenLower = fullLower.split(/\s+/)[0] || '';
    const matchedOwner = individualPersonByTokenLower.get(shortLower) || individualPersonByTokenLower.get(fullLower);
    const ownerActingTags = matchedOwner ? (actingTagsByPersonId.get(Number(matchedOwner.id)) || []) : [];
    const singleActingTag = matchedOwner ? getPersonActingTag(matchedOwner).toLowerCase() : '';
    const matchKeys = Array.from(
      new Set([shortLower, fullLower, firstTokenLower.length >= 2 ? firstTokenLower : '', singleActingTag, ...ownerActingTags].filter(Boolean))
    );
    if (matchKeys.length === 0) return [];

    const conflicts: AssigneeConflictSummary[] = [];
    for (const item of candidates) {
      const other = item.event;
      if (other.id === currentEv.id) continue;
      if (item.fromSec === null || item.toSec === null) continue;
      if (!(curFrom < item.toSec && curTo > item.fromSec)) continue;

      const isExplicitlyAssigned =
        matchKeys.some((k) => item.directTagsLower.has(k)) ||
        (fullLower.includes(' ') && item.descLower.includes(fullLower));
      if (!isExplicitlyAssigned) continue;

      const oCat = other.category_id ? catMap.get(Number(other.category_id)) : undefined;
      const oCatName = oCat?.name || 'อื่นๆ';
      const oCatColor = oCat?.color || getMobileCategoryColor(oCatName);
      const oCatIcon = resolveMobileCategoryIcon(oCat?.icon, oCatName);
      const tf = formatTimeHM(other.time_from);
      const tt = formatTimeHM(other.time_to);
      const timeRange = tf ? (tt ? `${tf} – ${tt} น.` : `${tf} น.`) : 'ไม่ระบุเวลา';

      const conflictSummary = summarizeGroupedTags(other.description);

      conflicts.push({
        id: other.id,
        title: other.title,
        date: other.date || '',
        thaiDate: formatThaiDate(other.date || '', true, false),
        timeRange,
        location: other.location || '',
        department: other.department || '',
        chairman: other.chairman || '',
        description: conflictSummary.formattedText || conflictSummary.cleanDescription || '',
        hasDirector: conflictSummary.hasDirector,
        catName: oCatName,
        catColor: oCatColor,
        catIcon: oCatIcon,
      });
    }
    return conflicts;
  };

  const buildEventTagItems = (ev: EventItem): {
    hasDirector: boolean;
    cleanDescription: string;
    formattedAssignees: string;
    tagItems: AssigneeTagItem[];
  } => {
    const { cleanDescription, hasDirector, directorEntries, groupedOtherEntries, formattedText } =
      summarizeGroupedTags(ev.description);

    const buildTagItem = (
      entry: {
        tag: string;
        groupFullName?: string;
        isGroup: boolean;
        isCollective: boolean;
        basePersonObjects: AssigneePersonObject[];
      },
      showWithPrefix: boolean
    ): AssigneeTagItem => {
      const persons = entry.basePersonObjects.map((p) => p.name);
      const personObjects: AssigneePersonObject[] = entry.basePersonObjects.map((po) => {
        const conflicts = findMemberSameTimeConflicts(ev, po);
        const itemObj: AssigneePersonObject = {
          name: po.name,
          avatar: po.avatar,
          position: po.position,
          initials: po.initials,
        };
        if (conflicts.length > 0) {
          itemObj.conflicts = conflicts;
        }
        return itemObj;
      });
      return {
        tag: entry.tag,
        groupFullName: entry.groupFullName,
        showWithPrefix,
        isGroup: entry.isGroup,
        isCollective: entry.isCollective,
        persons,
        personsCsv: persons.join(','),
        personObjects,
      };
    };

    const tagItems: AssigneeTagItem[] = [
      ...directorEntries.map((entry) => buildTagItem(entry, false)),
      ...groupedOtherEntries.map((entry, idx) => buildTagItem(entry, hasDirector && idx === 0)),
    ];

    return {
      hasDirector,
      cleanDescription,
      formattedAssignees: formattedText || cleanDescription,
      tagItems,
    };
  };

  return {
    summarizeGroupedTags,
    buildEventTagItems,
    resolveTagPersonObjects,
  };
}
