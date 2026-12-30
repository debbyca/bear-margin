import type { GcalEvent } from './gcal-api';
import { addDays, comparePlainDates, dayOfWeek, formatPlainDate, parsePlainDate, todayPlainDate } from './plain-date';
import { fetchIcalFeedText } from './tauri-oauth';

const ICAL_FEEDS_KEY = 'dropbox_bear_ical_feeds';
const ICAL_CACHE_KEY = 'dropbox_bear_ical_cache';

export interface IcalFeedConfig {
  id: string;
  name: string;
  url: string;
  color: string;
  enabled: boolean;
  lastSyncAt: number;
  lastError: string | null;
}

interface IcalCache {
  eventsByFeed: Record<string, GcalEvent[]>;
  lastSyncAt: number;
}

const WINDOWS_TO_IANA_TZ: Record<string, string> = {
  'UTC': 'UTC',
  'Coordinated Universal Time': 'UTC',
  'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw',
  'Romance Standard Time': 'Europe/Paris',
  'Eastern Standard Time': 'America/New_York',
  'US Eastern Standard Time': 'America/Indiana/Indianapolis',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'US Mountain Standard Time': 'America/Phoenix',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Alaskan Standard Time': 'America/Anchorage',
  'Hawaiian Standard Time': 'Pacific/Honolulu',
  'Atlantic Standard Time': 'America/Halifax',
  'Singapore Standard Time': 'Asia/Singapore',
  'Malay Peninsula Standard Time': 'Asia/Singapore',
  'China Standard Time': 'Asia/Shanghai',
  'Taipei Standard Time': 'Asia/Taipei',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'Korea Standard Time': 'Asia/Seoul',
  'India Standard Time': 'Asia/Kolkata',
  'SE Asia Standard Time': 'Asia/Bangkok',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  'E. Australia Standard Time': 'Australia/Brisbane',
  'W. Australia Standard Time': 'Australia/Perth',
  'New Zealand Standard Time': 'Pacific/Auckland',
  'Arabian Standard Time': 'Asia/Dubai',
  'Israel Standard Time': 'Asia/Jerusalem',
  'E. South America Standard Time': 'America/Sao_Paulo',
};

const BYDAY_MAP: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

let cachedFeeds: IcalFeedConfig[] | null = null;
let cachedIcal: IcalCache | null = null;

export function getIcalFeeds(): IcalFeedConfig[] {
  if (cachedFeeds) return cachedFeeds;
  try {
    const raw = localStorage.getItem(ICAL_FEEDS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        cachedFeeds = parsed as IcalFeedConfig[];
        return cachedFeeds;
      }
    }
  } catch {
    // ignore corrupt storage
  }
  cachedFeeds = [];
  return cachedFeeds;
}

function saveIcalFeeds(feeds: IcalFeedConfig[]): void {
  cachedFeeds = feeds;
  try {
    localStorage.setItem(ICAL_FEEDS_KEY, JSON.stringify(feeds));
  } catch {
    // ignore quota errors
  }
}

function getIcalCache(): IcalCache {
  if (cachedIcal) return cachedIcal;
  try {
    const raw = localStorage.getItem(ICAL_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<IcalCache>;
      cachedIcal = {
        eventsByFeed:
          parsed.eventsByFeed && typeof parsed.eventsByFeed === 'object'
            ? parsed.eventsByFeed
            : {},
        lastSyncAt: typeof parsed.lastSyncAt === 'number' ? parsed.lastSyncAt : 0,
      };
      return cachedIcal;
    }
  } catch {
    // ignore
  }
  cachedIcal = { eventsByFeed: {}, lastSyncAt: 0 };
  return cachedIcal;
}

function saveIcalCache(next: IcalCache): void {
  cachedIcal = next;
  try {
    localStorage.setItem(ICAL_CACHE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
}

export function addIcalFeed(input: { name?: string; url: string; color?: string }): IcalFeedConfig {
  const url = input.url.trim().replace(/^webcal:\/\//i, 'https://');
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('Please enter a valid https://, http://, or webcal:// iCal URL.');
  }
  const feeds = getIcalFeeds();
  const existing = feeds.find((f) => f.url === url);
  if (existing) {
    throw new Error('This iCal URL is already subscribed.');
  }
  const feed: IcalFeedConfig = {
    id: `ical_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: input.name?.trim() || inferFeedNameFromUrl(url),
    url,
    color: input.color || '#0078d4',
    enabled: true,
    lastSyncAt: 0,
    lastError: null,
  };
  saveIcalFeeds([...feeds, feed]);
  return feed;
}

export function updateIcalFeed(id: string, patch: Partial<IcalFeedConfig>): void {
  const feeds = getIcalFeeds().map((f) => (f.id === id ? { ...f, ...patch } : f));
  saveIcalFeeds(feeds);
}

export function removeIcalFeed(id: string): void {
  const feeds = getIcalFeeds().filter((f) => f.id !== id);
  saveIcalFeeds(feeds);
  const cache = getIcalCache();
  const nextByFeed = { ...cache.eventsByFeed };
  delete nextByFeed[id];
  saveIcalCache({ ...cache, eventsByFeed: nextByFeed });
}

export function hasEnabledIcalFeeds(): boolean {
  return getIcalFeeds().some((f) => f.enabled);
}

export function getCachedIcalEvents(): GcalEvent[] {
  const feeds = getIcalFeeds();
  const cache = getIcalCache();
  const out: GcalEvent[] = [];
  for (const feed of feeds) {
    if (!feed.enabled) continue;
    const list = cache.eventsByFeed[feed.id];
    if (Array.isArray(list)) {
      for (const ev of list) {
        out.push({
          ...ev,
          calendarSummary: feed.name,
          calendarColor: feed.color,
        });
      }
    }
  }
  return out;
}

function inferFeedNameFromUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.hostname.includes('outlook.office365.com') || u.hostname.includes('outlook.live.com')) {
      return 'Outlook Calendar';
    }
    if (u.hostname.includes('calendar.google.com')) {
      return 'Google iCal';
    }
    if (u.hostname.includes('icloud.com')) {
      return 'iCloud Calendar';
    }
    return u.hostname;
  } catch {
    return 'iCal Feed';
  }
}

function unescapeIcalText(raw: string): string {
  return raw
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function unfoldIcalLines(icsText: string): string[] {
  const normalized = icsText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = normalized.split('\n');
  const unfolded: string[] = [];
  for (const line of rawLines) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += line.slice(1);
    } else if (line.length > 0) {
      unfolded.push(line);
    }
  }
  return unfolded;
}

interface ParsedProp {
  name: string;
  params: Record<string, string>;
  value: string;
}

function parseIcalLine(line: string): ParsedProp | null {
  const colonIdx = findUnquotedChar(line, ':');
  if (colonIdx === -1) return null;
  const left = line.slice(0, colonIdx);
  const value = line.slice(colonIdx + 1);
  const parts = splitUnquoted(left, ';');
  const name = (parts[0] ?? '').trim().toUpperCase();
  const params: Record<string, string> = {};
  for (let i = 1; i < parts.length; i++) {
    const eq = parts[i].indexOf('=');
    if (eq !== -1) {
      const k = parts[i].slice(0, eq).trim().toUpperCase();
      let v = parts[i].slice(eq + 1).trim();
      if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
        v = v.slice(1, -1);
      }
      params[k] = v;
    }
  }
  return { name, params, value };
}

function findUnquotedChar(str: string, ch: string): number {
  let inQuotes = false;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '"') inQuotes = !inQuotes;
    else if (!inQuotes && str[i] === ch) return i;
  }
  return -1;
}

function splitUnquoted(str: string, sep: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (c === '"') {
      inQuotes = !inQuotes;
      cur += c;
    } else if (!inQuotes && c === sep) {
      parts.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  parts.push(cur);
  return parts;
}

/**
 * Convert wall-clock (y,m,d,h,min,s) in a given IANA timezone to a JS Date (UTC epoch).
 */
function wallClockToDateInTz(
  y: number,
  m: number,
  d: number,
  hh: number,
  mm: number,
  ss: number,
  ianaTz: string,
): Date {
  // Initial guess in UTC
  const utcGuess = Date.UTC(y, m - 1, d, hh, mm, ss);
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: ianaTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    const parts = dtf.formatToParts(new Date(utcGuess));
    const map: Record<string, number> = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = Number(p.value);
    }
    const asUtc = Date.UTC(
      map.year ?? y,
      (map.month ?? m) - 1,
      map.day ?? d,
      map.hour === 24 ? 0 : (map.hour ?? hh),
      map.minute ?? mm,
      map.second ?? ss,
    );
    const offsetMs = asUtc - utcGuess;
    return new Date(utcGuess - offsetMs);
  } catch {
    // Unknown timezone -> treat as local wall-clock
    return new Date(y, m - 1, d, hh, mm, ss);
  }
}

interface ParsedIcalTime {
  isAllDay: boolean;
  plainDate: string; // YYYY-MM-DD (in local timezone for timed events)
  dateObj: Date; // JS Date representing the instant (or local midnight for all-day)
  minutes?: number; // 0..1439 local minutes
}

function parseIcalDateValue(value: string, params: Record<string, string>): ParsedIcalTime | null {
  const v = value.trim();
  const isDateOnly = params.VALUE?.toUpperCase() === 'DATE' || /^\d{8}$/.test(v);
  if (isDateOnly) {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(v);
    if (!m) return null;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const plainDate = formatPlainDate({ year: y, month: mo, day: d });
    return {
      isAllDay: true,
      plainDate,
      dateObj: new Date(y, mo - 1, d, 0, 0, 0, 0),
    };
  }

  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i.exec(v);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const hh = Number(m[4]);
  const mm = Number(m[5]);
  const ss = m[6] ? Number(m[6]) : 0;
  const isUtc = Boolean(m[7]);

  let dt: Date;
  if (isUtc) {
    dt = new Date(Date.UTC(y, mo - 1, d, hh, mm, ss));
  } else if (params.TZID) {
    const rawTz = params.TZID.replace(/^"|"$/g, '').trim();
    const mappedTz = WINDOWS_TO_IANA_TZ[rawTz] ?? rawTz;
    dt = wallClockToDateInTz(y, mo, d, hh, mm, ss, mappedTz);
  } else {
    dt = new Date(y, mo - 1, d, hh, mm, ss);
  }

  if (Number.isNaN(dt.getTime())) return null;

  const plainDate = formatPlainDate({
    year: dt.getFullYear(),
    month: dt.getMonth() + 1,
    day: dt.getDate(),
  });
  return {
    isAllDay: false,
    plainDate,
    dateObj: dt,
    minutes: dt.getHours() * 60 + dt.getMinutes(),
  };
}

function parseIcalDurationMs(dur: string): number {
  const m = /^(-)?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(dur.trim());
  if (!m) return 60 * 60 * 1000;
  const sign = m[1] ? -1 : 1;
  const weeks = Number(m[2] || 0);
  const days = Number(m[3] || 0);
  const hours = Number(m[4] || 0);
  const mins = Number(m[5] || 0);
  const secs = Number(m[6] || 0);
  return sign * ((((weeks * 7 + days) * 24 + hours) * 60 + mins) * 60 + secs) * 1000;
}

interface RawVevent {
  uid: string;
  summary: string;
  description: string;
  location: string;
  url: string;
  status: 'confirmed' | 'tentative' | 'cancelled';
  start: ParsedIcalTime;
  end: ParsedIcalTime | null;
  durationMs: number | null;
  rrule: string | null;
  exdates: Set<string>; // YYYY-MM-DD
  recurrenceIdDate: string | null;
  lastModified: string;
}

function expandRruleDates(
  startDateIso: string,
  rruleRaw: string,
  windowStart: string,
  windowEnd: string,
): string[] {
  const parts: Record<string, string> = {};
  for (const seg of rruleRaw.split(';')) {
    const eq = seg.indexOf('=');
    if (eq !== -1) {
      parts[seg.slice(0, eq).trim().toUpperCase()] = seg.slice(eq + 1).trim().toUpperCase();
    }
  }
  const freq = parts.FREQ;
  if (!freq) return [startDateIso];

  const interval = Math.max(1, Number(parts.INTERVAL || 1) || 1);
  const maxCount = parts.COUNT ? Math.max(1, Number(parts.COUNT) || 1) : 500;
  let untilDate: string | null = null;
  if (parts.UNTIL) {
    const um = /^(\d{4})(\d{2})(\d{2})/.exec(parts.UNTIL);
    if (um) untilDate = `${um[1]}-${um[2]}-${um[3]}`;
  }

  const effectiveEnd =
    untilDate && comparePlainDates(untilDate, windowEnd) < 0 ? untilDate : windowEnd;

  if (comparePlainDates(startDateIso, effectiveEnd) > 0) return [];

  const byDays = parts.BYDAY
    ? parts.BYDAY.split(',')
        .map((d) => BYDAY_MAP[d.replace(/^[+-]?\d+/, '')])
        .filter((n): n is number => n !== undefined)
    : null;

  const occurrences: string[] = [];
  let generated = 0;

  if (freq === 'DAILY') {
    let cur = startDateIso;
    while (comparePlainDates(cur, effectiveEnd) <= 0 && generated < maxCount && occurrences.length < 400) {
      generated++;
      if (comparePlainDates(cur, windowStart) >= 0) occurrences.push(cur);
      cur = addDays(cur, interval);
    }
    return occurrences;
  }

  if (freq === 'WEEKLY') {
    const targetDows = byDays && byDays.length > 0 ? byDays.sort((a, b) => a - b) : [dayOfWeek(startDateIso)];
    // Walk week by week from Sunday of startDateIso's week
    const startDow = dayOfWeek(startDateIso);
    let weekSun = addDays(startDateIso, -startDow);
    let guard = 0;
    while (comparePlainDates(weekSun, effectiveEnd) <= 0 && generated < maxCount && guard < 300) {
      guard++;
      for (const dow of targetDows) {
        const cand = addDays(weekSun, dow);
        if (comparePlainDates(cand, startDateIso) < 0) continue;
        if (comparePlainDates(cand, effectiveEnd) > 0) break;
        generated++;
        if (generated > maxCount) break;
        if (comparePlainDates(cand, windowStart) >= 0) occurrences.push(cand);
      }
      weekSun = addDays(weekSun, 7 * interval);
    }
    return occurrences;
  }

  if (freq === 'MONTHLY') {
    const sp = parsePlainDate(startDateIso);
    if (!sp) return [startDateIso];
    let y = sp.year;
    let mo = sp.month;
    let guard = 0;
    while (generated < maxCount && guard < 120) {
      guard++;
      const daysInMo = new Date(y, mo, 0).getDate();
      const day = Math.min(sp.day, daysInMo);
      const cand = formatPlainDate({ year: y, month: mo, day });
      if (comparePlainDates(cand, effectiveEnd) > 0) break;
      generated++;
      if (comparePlainDates(cand, windowStart) >= 0) occurrences.push(cand);
      const total = y * 12 + (mo - 1) + interval;
      y = Math.floor(total / 12);
      mo = (total % 12) + 1;
    }
    return occurrences;
  }

  if (freq === 'YEARLY') {
    const sp = parsePlainDate(startDateIso);
    if (!sp) return [startDateIso];
    let y = sp.year;
    let guard = 0;
    while (generated < maxCount && guard < 50) {
      guard++;
      const daysInMo = new Date(y, sp.month, 0).getDate();
      const cand = formatPlainDate({ year: y, month: sp.month, day: Math.min(sp.day, daysInMo) });
      if (comparePlainDates(cand, effectiveEnd) > 0) break;
      generated++;
      if (comparePlainDates(cand, windowStart) >= 0) occurrences.push(cand);
      y += interval;
    }
    return occurrences;
  }

  return [startDateIso];
}

export function parseIcsToEvents(
  icsText: string,
  feed: IcalFeedConfig,
  windowStart: string,
  windowEnd: string,
): { events: GcalEvent[]; calName: string | null } {
  const lines = unfoldIcalLines(icsText);
  let calName: string | null = null;
  let inEvent = false;
  let curProps: ParsedProp[] = [];
  const rawEvents: RawVevent[] = [];

  for (const line of lines) {
    const upper = line.trim().toUpperCase();
    if (upper === 'BEGIN:VEVENT') {
      inEvent = true;
      curProps = [];
      continue;
    }
    if (upper === 'END:VEVENT') {
      inEvent = false;
      const ev = buildRawVevent(curProps);
      if (ev) rawEvents.push(ev);
      curProps = [];
      continue;
    }
    const prop = parseIcalLine(line);
    if (!prop) continue;
    if (!inEvent) {
      if (prop.name === 'X-WR-CALNAME' && prop.value.trim()) {
        calName = unescapeIcalText(prop.value);
      }
    } else {
      curProps.push(prop);
    }
  }

  // Track overridden recurrence instances by UID + date
  const overriddenKeys = new Set<string>();
  for (const ev of rawEvents) {
    if (ev.recurrenceIdDate) {
      overriddenKeys.add(`${ev.uid}::${ev.recurrenceIdDate}`);
    }
  }

  const out: GcalEvent[] = [];
  for (const ev of rawEvents) {
    if (ev.status === 'cancelled') continue;

    // Compute event duration
    let durationMs = ev.durationMs ?? (ev.start.isAllDay ? 24 * 60 * 60 * 1000 : 60 * 60 * 1000);
    let spanDays = 0;
    if (ev.end) {
      if (ev.start.isAllDay) {
        const inclusiveEnd = addDays(ev.end.plainDate, -1);
        if (comparePlainDates(inclusiveEnd, ev.start.plainDate) >= 0) {
          // count days between start and inclusiveEnd
          const sMs = ev.start.dateObj.getTime();
          const eMs = ev.end.dateObj.getTime();
          spanDays = Math.max(0, Math.round((eMs - sMs) / (24 * 60 * 60 * 1000)) - 1);
        }
      } else {
        const diff = ev.end.dateObj.getTime() - ev.start.dateObj.getTime();
        if (diff > 0) durationMs = diff;
      }
    } else if (ev.start.isAllDay && ev.durationMs) {
      spanDays = Math.max(0, Math.round(ev.durationMs / (24 * 60 * 60 * 1000)) - 1);
    }

    const dates = ev.rrule
      ? expandRruleDates(ev.start.plainDate, ev.rrule, windowStart, windowEnd)
      : [ev.start.plainDate];

    for (const dateIso of dates) {
      if (ev.exdates.has(dateIso)) continue;
      if (ev.rrule && overriddenKeys.has(`${ev.uid}::${dateIso}`)) continue;

      const endDate = ev.start.isAllDay ? addDays(dateIso, spanDays) : dateIso;
      if (comparePlainDates(endDate, windowStart) < 0 || comparePlainDates(dateIso, windowEnd) > 0) {
        continue;
      }

      let startMinutes: number | undefined;
      let endMinutes: number | undefined;
      if (!ev.start.isAllDay && ev.start.minutes !== undefined) {
        startMinutes = ev.start.minutes;
        const durMins = Math.max(15, Math.round(durationMs / 60000));
        endMinutes = Math.min(24 * 60, startMinutes + durMins);
      }

      out.push({
        id: `ical:${feed.id}:${ev.uid}:${dateIso}`,
        calendarId: `ical:${feed.id}`,
        calendarSummary: feed.name,
        calendarColor: feed.color,
        summary: ev.summary || '(No title)',
        description: ev.description,
        location: ev.location,
        htmlLink: ev.url,
        isAllDay: ev.start.isAllDay,
        date: dateIso,
        endDate,
        startMinutes,
        endMinutes,
        startIso: ev.start.dateObj.toISOString(),
        endIso: ev.end ? ev.end.dateObj.toISOString() : ev.start.dateObj.toISOString(),
        updated: ev.lastModified,
        status: ev.status,
        canEdit: false,
        source: 'ical',
      });
    }
  }

  return { events: out, calName };
}

function buildRawVevent(props: ParsedProp[]): RawVevent | null {
  let uid = '';
  let summary = '';
  let description = '';
  let location = '';
  let url = '';
  let status: 'confirmed' | 'tentative' | 'cancelled' = 'confirmed';
  let start: ParsedIcalTime | null = null;
  let end: ParsedIcalTime | null = null;
  let durationMs: number | null = null;
  let rrule: string | null = null;
  const exdates = new Set<string>();
  let recurrenceIdDate: string | null = null;
  let lastModified = new Date().toISOString();

  for (const p of props) {
    switch (p.name) {
      case 'UID':
        uid = p.value.trim();
        break;
      case 'SUMMARY':
        summary = unescapeIcalText(p.value);
        break;
      case 'DESCRIPTION':
        description = unescapeIcalText(p.value);
        break;
      case 'LOCATION':
        location = unescapeIcalText(p.value);
        break;
      case 'URL':
        url = p.value.trim();
        break;
      case 'STATUS': {
        const s = p.value.trim().toUpperCase();
        if (s === 'CANCELLED') status = 'cancelled';
        else if (s === 'TENTATIVE') status = 'tentative';
        else status = 'confirmed';
        break;
      }
      case 'DTSTART':
        start = parseIcalDateValue(p.value, p.params);
        break;
      case 'DTEND':
        end = parseIcalDateValue(p.value, p.params);
        break;
      case 'DURATION':
        durationMs = parseIcalDurationMs(p.value);
        break;
      case 'RRULE':
        rrule = p.value.trim();
        break;
      case 'EXDATE': {
        for (const v of p.value.split(',')) {
          const parsed = parseIcalDateValue(v, p.params);
          if (parsed) exdates.add(parsed.plainDate);
        }
        break;
      }
      case 'RECURRENCE-ID': {
        const parsed = parseIcalDateValue(p.value, p.params);
        if (parsed) recurrenceIdDate = parsed.plainDate;
        break;
      }
      case 'LAST-MODIFIED':
      case 'DTSTAMP': {
        const parsed = parseIcalDateValue(p.value, p.params);
        if (parsed) lastModified = parsed.dateObj.toISOString();
        break;
      }
    }
  }

  if (!start) return null;
  if (!uid) {
    uid = `${start.plainDate}-${summary.slice(0, 24)}`;
  }
  return {
    uid,
    summary,
    description,
    location,
    url,
    status,
    start,
    end,
    durationMs,
    rrule,
    exdates,
    recurrenceIdDate,
    lastModified,
  };
}

export async function syncAllIcalFeeds(focusDateIso?: string): Promise<{ syncedCount: number; errors: string[] }> {
  const feeds = getIcalFeeds();
  const enabledFeeds = feeds.filter((f) => f.enabled);
  if (enabledFeeds.length === 0) {
    return { syncedCount: 0, errors: [] };
  }

  const todayIso = todayPlainDate();
  let windowStart = addDays(todayIso, -60);
  let windowEnd = addDays(todayIso, 180);
  if (focusDateIso) {
    const fs = addDays(focusDateIso, -45);
    const fe = addDays(focusDateIso, 45);
    if (comparePlainDates(fs, windowStart) < 0) windowStart = fs;
    if (comparePlainDates(fe, windowEnd) > 0) windowEnd = fe;
  }

  const cache = getIcalCache();
  const nextByFeed = { ...cache.eventsByFeed };
  const errors: string[] = [];
  let syncedCount = 0;

  await Promise.all(
    enabledFeeds.map(async (feed) => {
      try {
        const icsText = await fetchIcalFeedText(feed.url);
        if (!icsText.includes('BEGIN:VCALENDAR')) {
          throw new Error('Response was not a valid .ics calendar file.');
        }
        const { events, calName } = parseIcsToEvents(icsText, feed, windowStart, windowEnd);
        nextByFeed[feed.id] = events;
        syncedCount += events.length;
        const autoName =
          calName && (feed.name === 'Outlook Calendar' || feed.name === inferFeedNameFromUrl(feed.url))
            ? calName
            : feed.name;
        updateIcalFeed(feed.id, {
          name: autoName,
          lastSyncAt: Date.now(),
          lastError: null,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${feed.name}: ${msg}`);
        updateIcalFeed(feed.id, { lastError: msg });
      }
    }),
  );

  saveIcalCache({
    eventsByFeed: nextByFeed,
    lastSyncAt: Date.now(),
  });

  return { syncedCount, errors };
}
