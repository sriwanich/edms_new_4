import { ResponsiblePerson, StoreData, User } from '../types.ts';
import { getPersonActingTag, resolveActingRoleByPosition, resolveActingRoleByTag, resolveRegularHeadRoleByTag } from './actingRoles.ts';
import {
  findMatchingCeremonialTeam,
  formatShortGroupName,
  isCollectivePersonName,
  isHiddenCollectiveOrSummaryPerson,
  resolveCollectiveMembers,
  stripPostponeNoticeFromDescription,
} from './personnelGroups.ts';

export type ProfileAvatarSource = 'user' | 'person' | 'none';

export interface ResolvedPersonAvatar {
  avatar: string;
  source: ProfileAvatarSource;
  linkedUser?: User;
}

export interface ResolvedActorProfile {
  fullName: string;
  avatar: string;
  user?: User;
  person?: ResponsiblePerson;
}

export function composePersonFullName(
  person?: Pick<ResponsiblePerson, 'first_name' | 'last_name' | 'full_name'> | null
): string {
  if (!person) return '';
  const first = String(person.first_name || '').trim();
  const last = String(person.last_name || '').trim();
  const composed = [first, last].filter(Boolean).join(' ').trim();
  return composed || String(person.full_name || '').trim();
}

export function resolveUserFullName(
  user?: Pick<User, 'first_name' | 'last_name' | 'username'> | null
): string {
  if (!user) return '';
  const first = String(user.first_name || '').trim();
  const last = String(user.last_name || '').trim();
  const full = [first, last].filter(Boolean).join(' ').trim();
  return full || String(user.username || '').trim();
}

export function findMatchedPersonForUser(
  user: User,
  persons: ResponsiblePerson[]
): ResponsiblePerson | undefined {
  if (!Array.isArray(persons) || persons.length === 0) return undefined;
  if (user.person_id) {
    const matchedById = persons.find((p) => Number(p.id) === Number(user.person_id) && !p.is_transferred);
    if (matchedById) return matchedById;
  }
  const individuals = persons.filter((p) => !isCollectivePersonName(p.name) && !p.is_transferred);
  const emailLower = (user.email || '').trim().toLowerCase();
  const firstLower = (user.first_name || '').trim().toLowerCase();
  const lastLower = (user.last_name || '').trim().toLowerCase();
  const fullLower = `${firstLower} ${lastLower}`.trim();

  if (emailLower) {
    const byEmail = individuals.find((p) => {
      const tokens = (p.email || '').trim().toLowerCase().split(/[\s,;]+/).filter(Boolean);
      return tokens.includes(emailLower);
    });
    if (byEmail) return byEmail;
  }

  if (fullLower) {
    const byExactFull = individuals.find(
      (p) =>
        composePersonFullName(p).toLowerCase() === fullLower ||
        (p.name || '').trim().toLowerCase() === fullLower
    );
    if (byExactFull) return byExactFull;
  }

  if (firstLower && lastLower) {
    const byBoth = individuals.find((p) => {
      const pName = `${composePersonFullName(p)} ${p.name || ''}`.trim().toLowerCase();
      return pName.includes(firstLower) && pName.includes(lastLower);
    });
    if (byBoth) return byBoth;
  }

  if (firstLower) {
    const byFirst = individuals.find((p) => {
      const pName = (p.name || '').trim().toLowerCase();
      return pName === firstLower || pName.includes(firstLower) || firstLower.includes(pName);
    });
    if (byFirst) return byFirst;
  }

  return undefined;
}

export function findLinkedUserForPerson(
  person: Pick<ResponsiblePerson, 'id' | 'user_id' | 'name' | 'email'> | null | undefined,
  users: User[],
  allPersons?: ResponsiblePerson[]
): User | undefined {
  if (!person || !Array.isArray(users) || users.length === 0) return undefined;
  if (isCollectivePersonName(person.name)) return undefined;

  if (person.user_id) {
    const byDirect = users.find((u) => Number(u.id) === Number(person.user_id));
    if (byDirect) return byDirect;
  }

  const byPersonId = users.find((u) => u.person_id && Number(u.person_id) === Number(person.id));
  if (byPersonId) return byPersonId;

  const searchList = allPersons && allPersons.length > 0 ? allPersons : [person as ResponsiblePerson];
  for (const u of users) {
    const matched = findMatchedPersonForUser(u, searchList);
    if (matched && Number(matched.id) === Number(person.id)) {
      return u;
    }
  }

  return undefined;
}

export function resolvePersonFullName(
  person: Pick<ResponsiblePerson, 'id' | 'user_id' | 'name' | 'first_name' | 'last_name' | 'full_name' | 'email'> | null | undefined,
  users: User[],
  allPersons?: ResponsiblePerson[]
): string {
  if (!person) return '';
  const rawName = String(person.name || '').trim();
  const explicitFull = composePersonFullName(person);
  if (!rawName || isCollectivePersonName(rawName)) return explicitFull || rawName;
  if (explicitFull) return explicitFull;

  const linkedUser = findLinkedUserForPerson(person, users, allPersons);
  if (linkedUser) {
    const first = String(linkedUser.first_name || '').trim();
    const last = String(linkedUser.last_name || '').trim();
    const userFull = [first, last].filter(Boolean).join(' ').trim();
    if (userFull) {
      // Prefer user's full name if it includes a surname or person's name has no surname
      if (last || !rawName.includes(' ')) {
        return userFull;
      }
    }
  }
  return rawName;
}

export function resolvePersonProfileAvatar(
  person:
    | Pick<ResponsiblePerson, 'id' | 'user_id' | 'name' | 'email' | 'profile_image' | 'avatar'>
    | null
    | undefined,
  users: User[],
  allPersons?: ResponsiblePerson[]
): ResolvedPersonAvatar {
  if (!person) return { avatar: '', source: 'none' };
  if (isCollectivePersonName(person.name)) return { avatar: '', source: 'none' };

  const linkedUser = findLinkedUserForPerson(person, users, allPersons);
  const userImg = String(linkedUser?.profile_image || linkedUser?.avatar || '').trim();
  if (userImg) {
    return { avatar: userImg, source: 'user', linkedUser };
  }

  const personImg = String(person.profile_image || person.avatar || '').trim();
  if (personImg) {
    return { avatar: personImg, source: 'person', linkedUser };
  }

  return { avatar: '', source: 'none', linkedUser };
}

export function resolveActorProfile(
  actorNameOrUsername: string | null | undefined,
  users: User[],
  persons: ResponsiblePerson[],
  usernameHint?: string | null
): ResolvedActorProfile {
  const hintLower = String(usernameHint || '').trim().toLowerCase();
  const raw = String(actorNameOrUsername || '').trim();
  const rawLower = raw.toLowerCase();

  let matchedUser: User | undefined;
  if (hintLower) {
    matchedUser = users.find((u) => (u.username || '').trim().toLowerCase() === hintLower);
  }
  if (!matchedUser && rawLower) {
    matchedUser = users.find((u) => (u.username || '').trim().toLowerCase() === rawLower);
  }
  if (!matchedUser && rawLower) {
    matchedUser = users.find((u) => {
      const full = `${u.first_name || ''} ${u.last_name || ''}`.trim().toLowerCase();
      return full && full === rawLower;
    });
  }
  if (!matchedUser && rawLower) {
    const firstWord = rawLower.split(/\s+/)[0];
    matchedUser = users.find((u) => {
      const fn = (u.first_name || '').trim().toLowerCase();
      return fn && (fn === rawLower || fn === firstWord);
    });
  }

  let matchedPerson: ResponsiblePerson | undefined;
  if (matchedUser) {
    matchedPerson = findMatchedPersonForUser(matchedUser, persons);
  }
  if (!matchedPerson && rawLower) {
    const individuals = persons.filter((p) => !isCollectivePersonName(p.name));
    matchedPerson =
      individuals.find((p) => (p.name || '').trim().toLowerCase() === rawLower) ||
      individuals.find((p) => resolvePersonFullName(p, users, persons).toLowerCase() === rawLower);
    if (!matchedPerson) {
      const firstWord = rawLower.split(/\s+/)[0];
      matchedPerson = individuals.find((p) => {
        const pn = (p.name || '').trim().toLowerCase();
        return pn === firstWord || pn.includes(rawLower) || rawLower.includes(pn);
      });
    }
    if (!matchedPerson) {
      matchedPerson = persons.find((p) => (p.name || '').trim().toLowerCase() === rawLower);
    }
  }

  if (matchedPerson && !matchedUser) {
    matchedUser = findLinkedUserForPerson(matchedPerson, users, persons);
  }

  if (matchedPerson && isCollectivePersonName(matchedPerson.name)) {
    return {
      fullName: matchedPerson.name.trim(),
      avatar: '',
      person: matchedPerson,
    };
  }

  let fullName = raw;
  if (matchedUser) {
    const uFull = resolveUserFullName(matchedUser);
    if (uFull && (matchedUser.last_name?.trim() || !raw.includes(' ') || rawLower === (matchedUser.username || '').trim().toLowerCase())) {
      fullName = uFull;
    }
  } else if (matchedPerson) {
    fullName = resolvePersonFullName(matchedPerson, users, persons) || raw;
  }

  const userImg = String(matchedUser?.profile_image || matchedUser?.avatar || '').trim();
  const personImg = String(matchedPerson?.profile_image || matchedPerson?.avatar || '').trim();

  return {
    fullName: fullName || raw,
    avatar: userImg || personImg || '',
    user: matchedUser,
    person: matchedPerson,
  };
}

export function createProfileLookup(users: User[], persons: ResponsiblePerson[]) {
  const actorCache = new Map<string, ResolvedActorProfile>();
  const personNameCache = new Map<string, string>();
  const personAvatarCache = new Map<string, ResolvedPersonAvatar>();

  const personKey = (
    p: Pick<ResponsiblePerson, 'id' | 'user_id' | 'name' | 'first_name' | 'last_name' | 'full_name' | 'email' | 'profile_image' | 'avatar'>
  ) =>
    `${p.id || 0}|${p.user_id || 0}|${p.name || ''}|${p.first_name || ''}|${p.last_name || ''}|${p.full_name || ''}|${p.profile_image || ''}|${p.avatar || ''}`;

  return {
    resolveActor(actorNameOrUsername: string | null | undefined, usernameHint?: string | null): ResolvedActorProfile {
      const key = `${String(actorNameOrUsername || '').trim().toLowerCase()}|${String(usernameHint || '').trim().toLowerCase()}`;
      const hit = actorCache.get(key);
      if (hit) return hit;
      const computed = resolveActorProfile(actorNameOrUsername, users, persons, usernameHint);
      actorCache.set(key, computed);
      return computed;
    },
    resolvePersonName(
      person: Pick<ResponsiblePerson, 'id' | 'user_id' | 'name' | 'first_name' | 'last_name' | 'full_name' | 'email'> | null | undefined
    ): string {
      if (!person) return '';
      const key = `${person.id || 0}|${person.user_id || 0}|${person.name || ''}|${person.first_name || ''}|${person.last_name || ''}|${person.full_name || ''}`;
      const hit = personNameCache.get(key);
      if (hit !== undefined) return hit;
      const computed = resolvePersonFullName(person, users, persons);
      personNameCache.set(key, computed);
      return computed;
    },
    resolvePersonAvatar(
      person:
        | Pick<ResponsiblePerson, 'id' | 'user_id' | 'name' | 'email' | 'profile_image' | 'avatar'>
        | null
        | undefined
    ): ResolvedPersonAvatar {
      if (!person) return { avatar: '', source: 'none' };
      const key = personKey(person);
      const hit = personAvatarCache.get(key);
      if (hit) return hit;
      const computed = resolvePersonProfileAvatar(person, users, persons);
      personAvatarCache.set(key, computed);
      return computed;
    },
  };
}

export function createCompactOperatorResolver(
  data: Pick<StoreData, 'responsible_persons' | 'users' | 'ceremonial_teams' | 'group_options'>
) {
  const allUsers = data.users || [];
  const allPersons = data.responsible_persons || [];
  const ceremonialTeams = data.ceremonial_teams || [];
  const groupOptions = data.group_options || [];
  const groupMap = new Map<number, string>(groupOptions.map((g) => [Number(g.id), g.name]));
  const personById = new Map<number, ResponsiblePerson>();

  const collectivePersonNamesLower = new Set<string>();
  const individualPersons: ResponsiblePerson[] = [];
  for (const p of allPersons) {
    if (p.id) personById.set(Number(p.id), p);
    if (p.is_transferred) continue;
    if (isHiddenCollectiveOrSummaryPerson(p, ceremonialTeams)) {
      const nLower = (p.name || '').trim().toLowerCase();
      if (nLower) collectivePersonNamesLower.add(nLower);
    } else {
      individualPersons.push(p);
    }
  }

  const groupNamesLower = new Set<string>();
  const groupIdByNameLower = new Map<string, number>();
  for (const g of groupOptions) {
    const raw = (g.name || '').trim();
    const gid = Number(g.id);
    if (raw) {
      const rawLower = raw.toLowerCase();
      groupNamesLower.add(rawLower);
      if (!groupIdByNameLower.has(rawLower)) groupIdByNameLower.set(rawLower, gid);
    }
    const short = formatShortGroupName(raw);
    if (short) {
      const shortLower = short.toLowerCase();
      groupNamesLower.add(shortLower);
      if (!groupIdByNameLower.has(shortLower)) groupIdByNameLower.set(shortLower, gid);
    }
  }

  const personByExactTokenLower = new Map<string, ResponsiblePerson>();
  const firstWordCandidates = new Map<string, ResponsiblePerson[]>();

  for (const p of individualPersons) {
    const rawName = (p.name || '').trim();
    const rawLower = rawName.toLowerCase();
    if (rawLower && !personByExactTokenLower.has(rawLower)) {
      personByExactTokenLower.set(rawLower, p);
    }
    const fullName = resolvePersonFullName(p, allUsers, allPersons).trim();
    const fullLower = fullName.toLowerCase();
    if (fullLower && !personByExactTokenLower.has(fullLower)) {
      personByExactTokenLower.set(fullLower, p);
    }
    const linkedUser = findLinkedUserForPerson(p, allUsers, allPersons);
    const linkedFirstLower = (linkedUser?.first_name || '').trim().toLowerCase();
    if (linkedFirstLower && !personByExactTokenLower.has(linkedFirstLower)) {
      personByExactTokenLower.set(linkedFirstLower, p);
    }
    const firstWord = rawLower.split(/\s+/)[0] || '';
    if (firstWord && firstWord !== rawLower) {
      const list = firstWordCandidates.get(firstWord) || [];
      list.push(p);
      firstWordCandidates.set(firstWord, list);
    }
  }

  // Register acting-role tags (รก.*) first so a regular position holder never shadows an active acting holder
  for (const p of individualPersons) {
    const actRole = !p.is_transferred ? resolveActingRoleByPosition(p.acting_position) : undefined;
    if (!actRole) continue;
    const tagLower = actRole.actingTag.toLowerCase();
    if (!personByExactTokenLower.has(tagLower)) personByExactTokenLower.set(tagLower, p);
    for (const al of actRole.aliases) {
      if (!resolveActingRoleByTag(al)) continue;
      const alLower = al.toLowerCase();
      if (!personByExactTokenLower.has(alLower)) personByExactTokenLower.set(alLower, p);
    }
  }

  // Register regular head-role tags (หน.*) preferring substantive position holders, then acting holders as fallback
  for (const p of individualPersons) {
    const posRole = resolveActingRoleByPosition(p.position);
    if (!posRole) continue;
    const regLower = posRole.regularTag.toLowerCase();
    if (!personByExactTokenLower.has(regLower)) personByExactTokenLower.set(regLower, p);
    for (const al of posRole.aliases) {
      if (resolveActingRoleByTag(al)) continue;
      const alLower = al.toLowerCase();
      if (!personByExactTokenLower.has(alLower)) personByExactTokenLower.set(alLower, p);
    }
  }

  for (const p of individualPersons) {
    const actRole = !p.is_transferred ? resolveActingRoleByPosition(p.acting_position) : undefined;
    if (!actRole) continue;
    const regLower = actRole.regularTag.toLowerCase();
    if (!personByExactTokenLower.has(regLower)) personByExactTokenLower.set(regLower, p);
    for (const al of actRole.aliases) {
      if (resolveActingRoleByTag(al)) continue;
      const alLower = al.toLowerCase();
      if (!personByExactTokenLower.has(alLower)) personByExactTokenLower.set(alLower, p);
    }
  }

  for (const p of individualPersons) {
    const nickLower = (p.nickname || '').trim().toLowerCase();
    if (nickLower && !personByExactTokenLower.has(nickLower)) {
      personByExactTokenLower.set(nickLower, p);
    }
  }

  for (const [fw, list] of firstWordCandidates.entries()) {
    if (list.length === 1 && !personByExactTokenLower.has(fw)) {
      personByExactTokenLower.set(fw, list[0]);
    }
  }

  const isGroupOrCollectiveToken = (tok: string): boolean => {
    const clean = tok.trim();
    if (!clean) return true;
    const lower = clean.toLowerCase();
    if (isCollectivePersonName(clean)) return true;
    if (findMatchingCeremonialTeam(clean, ceremonialTeams)) return true;
    if (collectivePersonNamesLower.has(lower)) return true;
    if (groupNamesLower.has(lower)) return true;
    if (
      clean.includes('ทุกท่าน') ||
      /^ชุด(?:พิธี|เวร)/i.test(clean) ||
      /^เจ้าหน้าที่(?:กลุ่ม|ฝ่าย|งาน)/i.test(clean) ||
      /^(?:คณะทำงาน|กลุ่มงาน|ฝ่ายป้องกัน|ฝ่ายสงเคราะห์|กลุ่มยุทธ)/i.test(clean)
    ) {
      return true;
    }
    return false;
  };

  return (rawDescription: string | null | undefined): string => {
    const cleanDesc = stripPostponeNoticeFromDescription(rawDescription);
    if (!cleanDesc) return '-';

    const tokens = cleanDesc
      .split(/\s*\+\s*|\s+/)
      .map((t) => t.trim())
      .filter(Boolean);

    const results: string[] = [];
    const seenPersonIds = new Set<number>();
    const seenLabelsLower = new Set<string>();

    const pushPerson = (person: ResponsiblePerson, matchedTokenLower?: string) => {
      if (isHiddenCollectiveOrSummaryPerson(person, ceremonialTeams)) return;
      if (person.id && seenPersonIds.has(Number(person.id))) return;
      if (person.id) seenPersonIds.add(Number(person.id));
      const rawName = (person.name || '').trim();
      const rawLower = rawName.toLowerCase();
      const personActingRole = !person.is_transferred ? resolveActingRoleByPosition(person.acting_position) : undefined;
      const personRegularRole = !person.is_transferred
        ? resolveActingRoleByPosition(person.position) || resolveRegularHeadRoleByTag(person.name)
        : undefined;
      const preferNicknameForHead = Boolean(
        (personActingRole && (personActingRole.key === 'strategy_head' || personActingRole.key === 'prevention_head')) ||
          (!personActingRole && personRegularRole?.key === 'relief_head')
      );
      const isActingOrHeadQuery =
        (matchedTokenLower && (matchedTokenLower.startsWith('รก.') || matchedTokenLower.startsWith('หน.'))) ||
        rawLower.startsWith('รก.') ||
        rawLower.startsWith('หน.') ||
        Boolean(personActingRole);

      let display = '';
      if (isActingOrHeadQuery && !preferNicknameForHead) {
        display = getPersonActingTag(person) || person.name || '';
      }
      if (!display) {
        const linkedNick = (findLinkedUserForPerson(person, allUsers, allPersons)?.nickname || '').trim();
        const nick = (person.nickname || '').trim() || linkedNick;
        const baseName = rawLower.startsWith('หน.') || rawLower.startsWith('รก.')
          ? rawName
          : rawName.replace(/^(?:หน\.|รก\.หน\.)/i, '').trim();
        display = nick || baseName || rawName;
      }
      if (!display) return;
      const dispLower = display.toLowerCase();
      if (seenLabelsLower.has(dispLower)) return;
      seenLabelsLower.add(dispLower);
      results.push(display);
    };

    for (const tok of tokens) {
      const cleanTok = tok.trim();
      const lower = cleanTok.toLowerCase();
      const lookupKey = lower === 'ปภ' ? 'หน.ปภ' : lower;
      const isCollectiveTok =
        isCollectivePersonName(cleanTok) ||
        Boolean(findMatchingCeremonialTeam(cleanTok, ceremonialTeams)) ||
        collectivePersonNamesLower.has(lookupKey) ||
        groupNamesLower.has(lookupKey);

      if (isCollectiveTok) {
        const resolved = resolveCollectiveMembers(cleanTok, allPersons, groupMap, ceremonialTeams);
        if (resolved.length > 0) {
          for (const m of resolved) {
            const fullPerson = personById.get(Number(m.id));
            if (fullPerson) {
              pushPerson(fullPerson);
            } else if (m.name) {
              const fallbackLower = m.name.trim().toLowerCase();
              if (!seenLabelsLower.has(fallbackLower)) {
                seenLabelsLower.add(fallbackLower);
                results.push(m.name.trim());
              }
            }
          }
        } else if (groupIdByNameLower.has(lookupKey)) {
          const gid = groupIdByNameLower.get(lookupKey)!;
          for (const gp of individualPersons) {
            if (Number(gp.group ?? 0) === gid) {
              pushPerson(gp);
            }
          }
        }
        continue;
      }

      const matched = personByExactTokenLower.get(lookupKey);
      if (matched) {
        pushPerson(matched, lookupKey);
        continue;
      }

      if (isGroupOrCollectiveToken(cleanTok)) {
        continue;
      }

      const finalVal = lower === 'ปภ' ? 'หน.ปภ' : cleanTok;
      const finalLower = finalVal.toLowerCase();
      if (!seenLabelsLower.has(finalLower)) {
        seenLabelsLower.add(finalLower);
        results.push(finalVal);
      }
    }

    return results.length > 0 ? results.join(' + ') : '-';
  };
}


