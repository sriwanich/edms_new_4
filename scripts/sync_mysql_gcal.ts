/**
 * scripts/sync_mysql_gcal.ts
 *
 * Dedicated synchronization script & module for MySQL -> Google Calendar.
 *
 * Requirements & Logic:
 * 1. Fetch active events from MySQL for {start_date} to {end_date}
 * 2. Fetch events from Google Calendar ({calendar_id}) for the same time window
 * 3. Group GCal events:
 *    - byId: gcal_id -> event
 *    - byKey: (normalizedTitle, startTimeBangkok) -> [events]
 * 4. Dedup before Insert:
 *    - If a key has > 1 event, keep 1:
 *      Prefer the one whose ID matches a MySQL row's gcal_id; else keep the first.
 *      Delete all other duplicates from Google Calendar.
 * 5. Iterate each row in MySQL:
 *    - Case A: Has gcal_id and exists in GCal:
 *      -> Skip if identical (idempotent), update if data differs.
 *    - Case B: gcal_id empty or not in GCal, but (title + startTime) matches an event in GCal:
 *      -> DO NOT duplicate!
 *      -> Update gcal_id in MySQL to the matched GCal event ID.
 *    - Case C: Not in GCal at all:
 *      -> Create new event in GCal with extendedProperties.private.mysql_id.
 *      -> Save new gcal_id into MySQL.
 * 6. Rate limits handled with exponential backoff retry.
 * 7. Supports --dry-run mode for previewing actions without modifying MySQL or GCal.
 */

import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import https from 'node:https';
import process from 'node:process';
import { store } from '../src/db/store.ts';

dotenv.config();

export interface SyncOptions {
  startDate?: string;
  endDate?: string;
  calendarId?: string;
  dryRun?: boolean;
  forceUpdate?: boolean;
  verbose?: boolean;
}

export interface SyncStats {
  totalMysql: number;
  totalGcal: number;
  created: number;
  updated: number;
  linked: number;
  skipped: number;
  deduped: number;
  failed: number;
  dryRun: boolean;
  startDate: string;
  endDate: string;
  calendarId: string;
}

interface MysqlEventRow {
  id: number;
  title: string;
  start: string; // ISO or YYYY-MM-DDTHH:mm:ss+07:00
  end: string;
  gcal_id: string | null;
  location?: string;
  description?: string;
  status?: string;
  attendees?: string;
}

interface GcalEventResource {
  id: string;
  summary?: string;
  description?: string;
  location?: string;
  status?: string;
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
  extendedProperties?: {
    private?: Record<string, string>;
  };
  created?: string;
  updated?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Normalizes title according to rule:
 * Trim, lowercase, collapse consecutive whitespace to single space, strip zero-width chars
 */
export function normalizeTitle(raw: string | null | undefined): string {
  return String(raw || '')
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/^\s*(?:\[(?:ยกเลิก|เลื่อน)\]\s*)+/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function isExcludedStatusOrTitle(status?: string | null, title?: string | null): boolean {
  const st = String(status || '')
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/^\[+|\]+$/g, '')
    .trim();
  if (st === 'ยกเลิก' || st === 'เลื่อน' || st.includes('ยกเลิก') || st.includes('เลื่อน')) {
    return true;
  }
  const t = String(title || '')
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
  return /\[\s*(?:เลื่อน|ยกเลิก)\s*\]/i.test(t);
}

/**
 * Normalizes time into Asia/Bangkok date and HM key
 */
export function extractBangkokDateAndHM(timeObj?: { dateTime?: string; date?: string }): {
  date: string;
  hm: string;
  iso: string;
} {
  if (!timeObj) return { date: '', hm: '00:00', iso: '' };
  if (timeObj.date) {
    const d = timeObj.date.slice(0, 10);
    return { date: d, hm: '00:00', iso: `${d}T00:00:00+07:00` };
  }
  if (timeObj.dateTime) {
    const dt = new Date(timeObj.dateTime);
    if (!Number.isNaN(dt.getTime())) {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Bangkok',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(dt);
      const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
      const y = get('year');
      const mo = get('month');
      const da = get('day');
      let hr = get('hour');
      if (hr === '24') hr = '00';
      const mi = get('minute');
      const date = `${y}-${mo}-${da}`;
      const hm = `${hr}:${mi}`;
      return { date, hm, iso: `${date}T${hm}:00+07:00` };
    }
    const m = timeObj.dateTime.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
    if (m) {
      return { date: m[1], hm: m[2], iso: `${m[1]}T${m[2]}:00+07:00` };
    }
  }
  return { date: '', hm: '00:00', iso: '' };
}

/**
 * Normalizes an arbitrary start time or date into Bangkok YYYY-MM-DDTHH:mm:00+07:00
 */
export function formatBangkokDateTime(dateStr: string | null | undefined, timeStr?: string | null): {
  date: string;
  hm: string;
  iso: string;
} {
  const rawDate = String(dateStr || '').trim();
  let cleanDate = rawDate.slice(0, 10);
  const mYear = cleanDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (mYear) {
    let yr = Number(mYear[1]);
    if (yr >= 2400 && yr <= 2700) yr -= 543;
    cleanDate = `${String(yr).padStart(4, '0')}-${mYear[2]}-${mYear[3]}`;
  }

  let hm = '09:00';
  if (timeStr) {
    const tm = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})/);
    if (tm) {
      hm = `${String(Number(tm[1])).padStart(2, '0')}:${tm[2]}`;
    }
  } else if (rawDate.includes('T')) {
    const tm = rawDate.split('T')[1]?.match(/^(\d{1,2}):(\d{2})/);
    if (tm) {
      hm = `${String(Number(tm[1])).padStart(2, '0')}:${tm[2]}`;
    }
  } else if (rawDate.includes(' ')) {
    const tm = rawDate.split(' ')[1]?.match(/^(\d{1,2}):(\d{2})/);
    if (tm) {
      hm = `${String(Number(tm[1])).padStart(2, '0')}:${tm[2]}`;
    }
  }

  return {
    date: cleanDate,
    hm,
    iso: `${cleanDate}T${hm}:00+07:00`,
  };
}

/**
 * Builds matching key for deduplication: (normalizedTitle, startTimeBangkok)
 */
export function getDedupKey(title: string, startIsoOrHm: string): string {
  const normTitle = normalizeTitle(title);
  // Match by date and time (YYYY-MM-DDTHH:mm)
  const timeKey = startIsoOrHm.slice(0, 16);
  return `${normTitle}|${timeKey}`;
}

/**
 * Request Google Calendar OAuth Access Token with refresh token
 */
async function fetchAccessToken(): Promise<string> {
  const eff = store.getEffectiveEnvConfig();
  const clientId = process.env.GOOGLE_CLIENT_ID || eff.googleClientId;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || eff.googleClientSecret;
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN || eff.googleRefreshToken;

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Google OAuth credentials missing (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN)');
  }

  const postData = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  }).toString();

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: 'oauth2.googleapis.com',
        path: '/token',
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(postData),
        },
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            if (parsed.access_token) {
              resolve(parsed.access_token);
            } else {
              reject(new Error(`Failed to get Google access token: ${parsed.error_description || body}`));
            }
          } catch (e) {
            reject(new Error(`Invalid response from Google OAuth: ${body}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.write(postData);
    req.end();
  });
}

/**
 * Google Calendar API request with exponential backoff and rate limit handling
 */
async function gcalRequestWithRetry<T = any>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  apiPath: string,
  accessToken: string,
  bodyObj?: any,
  attempt = 0
): Promise<{ status: number; data: T | null; error?: string }> {
  const reqData = bodyObj !== undefined ? JSON.stringify(bodyObj) : null;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json',
  };
  if (reqData !== null) {
    headers['Content-Type'] = 'application/json; charset=UTF-8';
    headers['Content-Length'] = String(Buffer.byteLength(reqData));
  }

  const result = await new Promise<{ status: number; data: any; raw: string; error?: string }>((resolve) => {
    const req = https.request(
      {
        hostname: 'www.googleapis.com',
        path: apiPath,
        method,
        headers,
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          const status = res.statusCode || 0;
          let parsed: any = null;
          if (raw) {
            try {
              parsed = JSON.parse(raw);
            } catch {
              parsed = null;
            }
          }
          const error = parsed?.error?.message || (status >= 400 ? raw.slice(0, 250) : undefined);
          resolve({ status, data: parsed, raw, error });
        });
      }
    );

    req.on('error', (err) => {
      resolve({ status: 0, data: null, raw: '', error: err.message });
    });
    req.setTimeout(25000, () => {
      req.destroy(new Error('Google Calendar API request timed out'));
    });
    if (reqData !== null) req.write(reqData);
    req.end();
  });

  const isRateLimitOrTransient =
    result.status === 429 ||
    result.status === 500 ||
    result.status === 502 ||
    result.status === 503 ||
    result.status === 504 ||
    result.status === 0 ||
    (result.status === 403 &&
      (result.error?.toLowerCase().includes('ratelimit') ||
        result.error?.toLowerCase().includes('quota') ||
        result.error?.toLowerCase().includes('user rate limit')));

  if (isRateLimitOrTransient && attempt < 4) {
    const backoffMs = Math.min(8000, 500 * Math.pow(2, attempt) + Math.floor(Math.random() * 250));
    console.warn(`[GCal API] ${method} ${apiPath} returned ${result.status}, retrying in ${backoffMs}ms (attempt ${attempt + 1}/4)...`);
    await sleep(backoffMs);
    return gcalRequestWithRetry<T>(method, apiPath, accessToken, bodyObj, attempt + 1);
  }

  return { status: result.status, data: result.data as T, error: result.error };
}

/**
 * Fetch all events from Google Calendar in the specified time window
 */
async function fetchGoogleCalendarEvents(
  calendarId: string,
  accessToken: string,
  timeMinIso: string,
  timeMaxIso: string
): Promise<GcalEventResource[]> {
  const allEvents: GcalEventResource[] = [];
  let pageToken = '';

  while (true) {
    const params = new URLSearchParams({
      singleEvents: 'true',
      showDeleted: 'false',
      maxResults: '250',
      timeMin: timeMinIso,
      timeMax: timeMaxIso,
    });
    if (pageToken) params.set('pageToken', pageToken);

    const res = await gcalRequestWithRetry<{ items?: GcalEventResource[]; nextPageToken?: string }>(
      'GET',
      `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
      accessToken
    );

    if (res.status !== 200 || !res.data) {
      throw new Error(`Failed to list Google Calendar events: ${res.error || `HTTP ${res.status}`}`);
    }

    if (Array.isArray(res.data.items)) {
      for (const item of res.data.items) {
        if (item && item.id && item.status !== 'cancelled') {
          allEvents.push(item);
        }
      }
    }

    if (!res.data.nextPageToken) break;
    pageToken = res.data.nextPageToken;
  }

  return allEvents;
}

/**
 * Fetch active events from MySQL database in date range
 */
async function fetchMysqlEvents(
  startDate: string,
  endDate: string
): Promise<{ rows: MysqlEventRow[]; isUsingDirectMysql: boolean; conn?: mysql.Connection }> {
  const host = process.env.MYSQL_HOST || '';
  const port = Number(process.env.MYSQL_PORT || 3306);
  const user = process.env.MYSQL_USER || '';
  const password = process.env.MYSQL_PASSWORD || '';
  const database = process.env.MYSQL_DATABASE || '';

  if (host && user && database) {
    try {
      const conn = await mysql.createConnection({
        host,
        port,
        user,
        password,
        database,
        connectTimeout: 8000,
      });

      // Check available columns in events table
      const [colRows] = await conn.query<mysql.RowDataPacket[]>(
        'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?',
        [database, 'events']
      );
      const cols = new Set(colRows.map((r) => String(r.COLUMN_NAME).toLowerCase()));

      const hasGcalId = cols.has('gcal_id');
      const hasGoogleEventId = cols.has('google_calendar_event_id');
      const gcalCol = hasGcalId ? 'gcal_id' : hasGoogleEventId ? 'google_calendar_event_id' : null;

      const hasStartCol = cols.has('start');
      const hasEndCol = cols.has('end');
      const hasDateCol = cols.has('date');
      const hasTimeFrom = cols.has('time_from');
      const hasTimeTo = cols.has('time_to');
      const hasStatus = cols.has('status');

      let query = 'SELECT id, title';
      if (hasStartCol) query += ', start';
      if (hasEndCol) query += ', end';
      if (hasDateCol) query += ', date';
      if (hasTimeFrom) query += ', time_from';
      if (hasTimeTo) query += ', time_to';
      if (cols.has('location')) query += ', location';
      if (cols.has('description')) query += ', description';
      if (cols.has('attendees')) query += ', attendees';
      if (hasStatus) query += ', status';
      if (gcalCol) query += `, ${gcalCol} AS gcal_id`;
      else query += ', NULL AS gcal_id';

      query += ' FROM `events` WHERE 1=1';

      const params: any[] = [];
      if (hasStatus) {
        query += " AND (status IS NULL OR status = '' OR (status NOT LIKE '%ยกเลิก%' AND status NOT LIKE '%เลื่อน%'))";
      }
      query += " AND (title IS NULL OR (title NOT LIKE '%[เลื่อน]%' AND title NOT LIKE '%[ยกเลิก]%'))";

      if (hasDateCol) {
        query += ' AND `date` >= ? AND `date` <= ?';
        params.push(startDate, endDate);
      } else if (hasStartCol) {
        query += ' AND `start` >= ? AND `start` <= ?';
        params.push(`${startDate} 00:00:00`, `${endDate} 23:59:59`);
      }

      query += ' ORDER BY id ASC';

      const [rows] = await conn.query<mysql.RowDataPacket[]>(query, params);

      const parsed: MysqlEventRow[] = rows
        .filter((r: any) => !isExcludedStatusOrTitle(r.status, r.title))
        .map((r: any) => {
          let startIso = '';
          let endIso = '';
          if (r.start) {
            const s = formatBangkokDateTime(String(r.start));
            startIso = s.iso;
          } else if (r.date) {
            const s = formatBangkokDateTime(String(r.date), r.time_from);
            startIso = s.iso;
          }
          if (r.end) {
            const e = formatBangkokDateTime(String(r.end));
            endIso = e.iso;
          } else if (r.date) {
            const e = formatBangkokDateTime(String(r.date), r.time_to || r.time_from);
            endIso = e.iso;
          }

          return {
            id: Number(r.id),
            title: String(r.title || ''),
            start: startIso,
            end: endIso,
            gcal_id: r.gcal_id ? String(r.gcal_id).trim() : null,
            location: r.location ? String(r.location) : '',
            description: r.description ? String(r.description) : '',
            status: r.status ? String(r.status) : 'active',
            attendees: r.attendees ? String(r.attendees) : '',
          };
        });

      return { rows: parsed, isUsingDirectMysql: true, conn };
    } catch (err) {
      console.warn('[MySQL] Direct connection failed or unavailable, falling back to local store:', err);
    }
  }

  // Fallback: Read from in-app store
  const data = store.getData();
  const filtered = (data.events || [])
    .filter((e) => {
      if (e.is_deleted || isExcludedStatusOrTitle(e.status, e.title)) return false;
      const d = String(e.date || '').slice(0, 10);
      return d >= startDate && d <= endDate;
    })
    .map((e) => {
      const s = formatBangkokDateTime(String(e.date || ''), e.time_from);
      const endHm = e.time_to || e.time_from || '10:00';
      const endDt = formatBangkokDateTime(String(e.date || ''), endHm);
      return {
        id: e.id,
        title: e.title,
        start: s.iso,
        end: endDt.iso,
        gcal_id: e.google_calendar_event_id || null,
        location: e.location || '',
        description: e.description || '',
        status: e.status || 'active',
        attendees: e.attendees || '',
      };
    });

  return { rows: filtered, isUsingDirectMysql: false };
}

/**
 * Update gcal_id in MySQL
 */
async function updateMysqlGcalId(
  conn: mysql.Connection | undefined,
  eventId: number,
  gcalId: string | null
): Promise<void> {
  if (conn) {
    try {
      await conn.execute(
        'UPDATE `events` SET google_calendar_event_id = ?, synced = 1 WHERE id = ?',
        [gcalId, eventId]
      );
      return;
    } catch (e) {
      console.warn(`[MySQL] Failed to update google_calendar_event_id for event #${eventId}:`, e);
    }
  }

  // Update in-memory store
  const ev = (store.getData().events || []).find((e) => e.id === eventId);
  if (ev) {
    ev.google_calendar_event_id = gcalId;
    ev.synced = 1;
    await store.syncEventGoogleCalendarLink(ev);
  }
}

/**
 * Main function: Run MySQL to Google Calendar Synchronization
 */
export async function runMysqlGoogleCalendarSync(options: SyncOptions = {}): Promise<SyncStats> {
  const dryRun = Boolean(options.dryRun);
  const verbose = Boolean(options.verbose);
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');

  const startDate = options.startDate || `${yyyy}-${mm}-01`;
  const endD = new Date(now.getTime() + 60 * 24 * 3600 * 1000);
  const endDate = options.endDate || `${endD.getFullYear()}-${String(endD.getMonth() + 1).padStart(2, '0')}-${String(endD.getDate()).padStart(2, '0')}`;

  const eff = store.getEffectiveEnvConfig();
  const calendarId: string = options.calendarId || process.env.GOOGLE_CALENDAR_ID || eff.googleCalendarId || 'primary';

  console.log('===============================================================');
  console.log(`[Sync Engine] MySQL → Google Calendar ${dryRun ? '【DRY-RUN (PREVIEW)】' : '【LIVE EXECUTION】'}`);
  console.log(`- Date Window : ${startDate} to ${endDate}`);
  console.log(`- Calendar ID : ${calendarId}`);
  console.log('===============================================================');

  // Step 1: Fetch rows from MySQL
  const { rows: mysqlRows, isUsingDirectMysql, conn } = await fetchMysqlEvents(startDate, endDate);
  console.log(`[Step 1] Fetched ${mysqlRows.length} active events from MySQL (${isUsingDirectMysql ? 'Direct DB' : 'App Store'})`);

  // Step 2: Fetch events from Google Calendar
  const token = await fetchAccessToken();
  const timeMinIso = `${startDate}T00:00:00+07:00`;
  const timeMaxIso = `${endDate}T23:59:59+07:00`;
  const gcalEvents = await fetchGoogleCalendarEvents(calendarId, token, timeMinIso, timeMaxIso);
  console.log(`[Step 2] Fetched ${gcalEvents.length} events from Google Calendar`);

  // Step 3: Group GCal events:
  // byId: gcal_id -> event
  // byKey: (normalizedTitle, startTime) -> [events]
  const byId = new Map<string, GcalEventResource>();
  const byKey = new Map<string, GcalEventResource[]>();

  for (const gev of gcalEvents) {
    if (!gev || !gev.id || gev.status === 'cancelled') continue;
    byId.set(gev.id, gev);

    const bStart = extractBangkokDateAndHM(gev.start);
    const key = getDedupKey(gev.summary || '', bStart.iso);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)!.push(gev);
  }

  // Pre-insert Dedup:
  // If a key has > 1 event, keep 1.
  // Prefer the one whose ID matches any MySQL row's gcal_id; else keep the first.
  // Delete the remaining duplicates from Google Calendar.
  let deduped = 0;
  const mysqlGcalIds = new Set(mysqlRows.map((r) => r.gcal_id).filter(Boolean) as string[]);

  for (const [key, events] of byKey.entries()) {
    if (events.length > 1) {
      const keep = events.find((e) => mysqlGcalIds.has(e.id)) || events[0];
      const duplicates = events.filter((e) => e.id !== keep.id);

      for (const dup of duplicates) {
        if (dryRun) {
          console.log(`[DRY-RUN] Dedup: Would delete duplicate in GCal -> ID: ${dup.id} ("${dup.summary}")`);
          deduped++;
        } else {
          console.log(`[Dedup] Deleting duplicate GCal event -> ID: ${dup.id} ("${dup.summary}")`);
          const delRes = await gcalRequestWithRetry(
            'DELETE',
            `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(dup.id)}`,
            token
          );
          if (delRes.status === 204 || delRes.status === 200 || delRes.status === 404 || delRes.status === 410) {
            deduped++;
            byId.delete(dup.id);
          }
          await sleep(60);
        }
      }
      byKey.set(key, [keep]);
    }
  }

  let created = 0;
  let updated = 0;
  let linked = 0;
  let skipped = 0;
  let failed = 0;

  // Step 4: Iterate each row in MySQL
  for (const row of mysqlRows) {
    if (isExcludedStatusOrTitle(row.status, row.title)) {
      skipped++;
      continue;
    }
    const rowKey = getDedupKey(row.title, row.start);
    const hasGcalId = Boolean(row.gcal_id && byId.has(row.gcal_id));
    const matchedByKey = byKey.get(rowKey)?.[0];

    // Case A: Has gcal_id and exists in GCal
    if (hasGcalId) {
      const gItem = byId.get(row.gcal_id!)!;
      const gStart = extractBangkokDateAndHM(gItem.start);
      const rStart = formatBangkokDateTime(row.start);
      const isTitleSame = (gItem.summary || '').trim() === row.title.trim();
      const isStartSame = gStart.date === rStart.date && gStart.hm === rStart.hm;
      const isTagSame = gItem.extendedProperties?.private?.mysql_id === String(row.id);

      if (isTitleSame && isStartSame && isTagSame && !options.forceUpdate) {
        // Data identical -> skip (idempotent)
        if (verbose) console.log(`[Case A: Skip] Event #${row.id} ("${row.title}") already in sync.`);
        skipped++;
        continue;
      }

      // Data differs -> update GCal event
      if (dryRun) {
        console.log(`[DRY-RUN] [Case A: Update] Would update GCal event ${row.gcal_id} for MySQL event #${row.id} ("${row.title}")`);
        updated++;
      } else {
        const payload = {
          summary: row.title,
          description: row.description || '',
          location: row.location || '',
          start: { dateTime: row.start, timeZone: 'Asia/Bangkok' },
          end: { dateTime: row.end || row.start, timeZone: 'Asia/Bangkok' },
          extendedProperties: {
            private: {
              mysql_id: String(row.id),
              db_id: String(row.id),
              dpmpryEventId: String(row.id),
              dpmprySource: 'dpmpry_schedule',
            },
          },
        };
        const updRes = await gcalRequestWithRetry(
          'PUT',
          `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(row.gcal_id!)}`,
          token,
          payload
        );
        if (updRes.status === 200 || updRes.status === 201) {
          console.log(`[Case A: Updated] Event #${row.id} -> GCal ID: ${row.gcal_id}`);
          updated++;
          if (updRes.data) byId.set(row.gcal_id!, updRes.data);
        } else {
          console.warn(`[Case A: Failed] Event #${row.id} update failed:`, updRes.error);
          failed++;
        }
        await sleep(60);
      }
      continue;
    }

    // Case B: gcal_id empty or not in GCal, but title + start time matches an event in GCal
    if (matchedByKey) {
      if (dryRun) {
        console.log(`[DRY-RUN] [Case B: Link] Would link MySQL event #${row.id} ("${row.title}") to existing GCal event ${matchedByKey.id} (NO duplicate created)`);
        linked++;
      } else {
        console.log(`[Case B: Link] Found existing GCal event ${matchedByKey.id} for MySQL event #${row.id} ("${row.title}"). Updating MySQL gcal_id.`);
        await updateMysqlGcalId(conn, row.id, matchedByKey.id);

        // Ensure private properties are tagged
        const curPriv = matchedByKey.extendedProperties?.private || {};
        if (curPriv.mysql_id !== String(row.id)) {
          await gcalRequestWithRetry(
            'PATCH',
            `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(matchedByKey.id)}`,
            token,
            {
              extendedProperties: {
                private: {
                  ...curPriv,
                  mysql_id: String(row.id),
                  db_id: String(row.id),
                  dpmpryEventId: String(row.id),
                  dpmprySource: 'dpmpry_schedule',
                },
              },
            }
          );
        }

        row.gcal_id = matchedByKey.id;
        byId.set(matchedByKey.id, matchedByKey);
        linked++;
        await sleep(60);
      }
      continue;
    }

    // Case C: Not in GCal at all
    if (dryRun) {
      console.log(`[DRY-RUN] [Case C: Create] Would create new GCal event for MySQL event #${row.id} ("${row.title}")`);
      created++;
    } else {
      console.log(`[Case C: Create] Creating new GCal event for MySQL event #${row.id} ("${row.title}")`);
      const payload = {
        summary: row.title,
        description: row.description || '',
        location: row.location || '',
        start: { dateTime: row.start, timeZone: 'Asia/Bangkok' },
        end: { dateTime: row.end || row.start, timeZone: 'Asia/Bangkok' },
        extendedProperties: {
          private: {
            mysql_id: String(row.id),
            db_id: String(row.id),
            dpmpryEventId: String(row.id),
            dpmprySource: 'dpmpry_schedule',
          },
        },
      };

      const createRes = await gcalRequestWithRetry<{ id: string }>(
        'POST',
        `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
        token,
        payload
      );

      if ((createRes.status === 200 || createRes.status === 201) && createRes.data?.id) {
        const newId = createRes.data.id;
        await updateMysqlGcalId(conn, row.id, newId);
        row.gcal_id = newId;

        const newResource: GcalEventResource = {
          id: newId,
          summary: payload.summary,
          start: payload.start,
          end: payload.end,
          extendedProperties: payload.extendedProperties,
        };
        byId.set(newId, newResource);
        if (!byKey.has(rowKey)) byKey.set(rowKey, []);
        byKey.get(rowKey)!.push(newResource);

        created++;
        console.log(`[Case C: Created] Event #${row.id} created with GCal ID: ${newId}`);
      } else {
        console.warn(`[Case C: Failed] Failed to create event #${row.id}:`, createRes.error);
        failed++;
      }
      await sleep(60);
    }
  }

  if (conn) {
    await conn.end().catch(() => undefined);
  }

  const stats: SyncStats = {
    totalMysql: mysqlRows.length,
    totalGcal: gcalEvents.length,
    created,
    updated,
    linked,
    skipped,
    deduped,
    failed,
    dryRun,
    startDate,
    endDate,
    calendarId,
  };

  console.log('\n===============================================================');
  console.log(`[Sync Summary] MySQL → Google Calendar ${dryRun ? '(DRY-RUN)' : '(LIVE)'}`);
  console.log('===============================================================');
  console.log(`- MySQL active events processed : ${stats.totalMysql}`);
  console.log(`- New events created in GCal    : ${stats.created}`);
  console.log(`- Existing events updated       : ${stats.updated}`);
  console.log(`- Linked to existing GCal events : ${stats.linked}`);
  console.log(`- Identical events skipped      : ${stats.skipped}`);
  console.log(`- Duplicate events deleted      : ${stats.deduped}`);
  if (failed > 0) {
    console.log(`- Operations failed             : ${stats.failed}`);
  }
  console.log('===============================================================\n');

  return stats;
}

// CLI Execution Entry Point
if (process.argv[1]?.endsWith('sync_mysql_gcal.ts') || process.argv[1]?.endsWith('sync_mysql_gcal.js')) {
  const args = process.argv.slice(2);
  let startDate: string | undefined;
  let endDate: string | undefined;
  let calendarId: string | undefined;
  let dryRun = false;
  let forceUpdate = false;
  let verbose = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--dry-run' || a === '-d') {
      dryRun = true;
    } else if (a === '--force-update') {
      forceUpdate = true;
    } else if (a === '--verbose' || a === '-v') {
      verbose = true;
    } else if (a === '--start-date' && args[i + 1]) {
      startDate = args[++i];
    } else if (a === '--end-date' && args[i + 1]) {
      endDate = args[++i];
    } else if (a === '--calendar-id' && args[i + 1]) {
      calendarId = args[++i];
    } else if (a === '--help' || a === '-h') {
      console.log(`
Usage:
  npx tsx scripts/sync_mysql_gcal.ts [options]

Options:
  --start-date YYYY-MM-DD   Start date of window (default: beginning of current month)
  --end-date YYYY-MM-DD     End date of window (default: 60 days ahead)
  --calendar-id ID          Target Google Calendar ID (default from env or 'primary')
  --dry-run, -d             Preview changes without modifying MySQL or GCal
  --force-update            Update GCal events even if fields appear identical
  --verbose, -v             Print detailed per-row logs
  --help, -h                Show this help message
      `);
      process.exit(0);
    }
  }

  runMysqlGoogleCalendarSync({
    startDate,
    endDate,
    calendarId,
    dryRun,
    forceUpdate,
    verbose,
  })
    .then((stats) => {
      process.exit(stats.failed > 0 ? 1 : 0);
    })
    .catch((err) => {
      console.error('[Fatal Sync Error]:', err);
      process.exit(1);
    });
}
