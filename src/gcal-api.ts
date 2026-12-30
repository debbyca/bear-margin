import {
  clearGcalToken,
  getValidGcalAccessToken,
  hasGcalRefreshToken,
  refreshGcalAccessToken,
} from './gcal-auth';
import { addDays, formatPlainDate } from './plain-date';

const GCAL_API_BASE = 'https://www.googleapis.com/calendar/v3';

export interface GcalCalendarInfo {
  id: string;
  summary: string;
  primary: boolean;
  backgroundColor: string;
  accessRole: 'owner' | 'writer' | 'reader' | 'freeBusyReader' | string;
}

export interface GcalAntlerMeta {
  kind: 'task' | 'timeblock' | 'span';
  key: string;
  notePath: string;
  done?: boolean;
}

export interface GcalEvent {
  id: string;
  calendarId: string;
  calendarSummary: string;
  calendarColor: string;
  summary: string;
  description: string;
  location: string;
  htmlLink: string;
  isAllDay: boolean;
  date: string; // YYYY-MM-DD (local start date)
  endDate: string; // YYYY-MM-DD (inclusive end date)
  startMinutes?: number; // 0..1439 local minutes (for timed events)
  endMinutes?: number; // 1..1440 local minutes (for timed events)
  startIso: string; // raw RFC3339 or YYYY-MM-DD
  endIso: string;
  updated: string; // RFC3339
  status: 'confirmed' | 'tentative' | 'cancelled';
  canEdit: boolean;
  source?: 'google' | 'ical';
  antlerMeta?: GcalAntlerMeta;
}

export interface GcalEventWriteInput {
  summary: string;
  description?: string;
  location?: string;
  isAllDay: boolean;
  date: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD inclusive (defaults to date for all-day)
  startMinutes?: number; // 0..1439
  endMinutes?: number; // 1..1440
  antlerMeta?: GcalAntlerMeta;
}

interface RawGcalDateTime {
  date?: string;
  dateTime?: string;
  timeZone?: string;
}

interface RawGcalEvent {
  id?: string;
  status?: string;
  htmlLink?: string;
  summary?: string;
  description?: string;
  location?: string;
  updated?: string;
  start?: RawGcalDateTime;
  end?: RawGcalDateTime;
  extendedProperties?: {
    private?: Record<string, string>;
  };
}

function getLocalTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function formatLocalDateTimeRfc3339(dateIso: string, totalMinutes: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(totalMinutes)));
  const hh = Math.floor(clamped / 60);
  const mm = clamped % 60;
  const dt = new Date(y, m - 1, d, hh, mm, 0, 0);

  const pad = (n: number) => String(n).padStart(2, '0');
  const offsetMin = -dt.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absOff = Math.abs(offsetMin);
  const offH = pad(Math.floor(absOff / 60));
  const offM = pad(absOff % 60);

  return (
    `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}` +
    `T${pad(dt.getHours())}:${pad(dt.getMinutes())}:00${sign}${offH}:${offM}`
  );
}

function parseRawEvent(
  raw: RawGcalEvent,
  cal: GcalCalendarInfo,
): GcalEvent | null {
  if (!raw.id) return null;
  const status =
    raw.status === 'cancelled'
      ? 'cancelled'
      : raw.status === 'tentative'
        ? 'tentative'
        : 'confirmed';

  const start = raw.start;
  const end = raw.end;
  if (!start) return null;

  let isAllDay = false;
  let date = '';
  let endDate = '';
  let startMinutes: number | undefined;
  let endMinutes: number | undefined;
  let startIso = '';
  let endIso = '';

  if (start.date) {
    isAllDay = true;
    date = start.date;
    startIso = start.date;
    // Google Calendar all-day end.date is exclusive
    const rawEnd = end?.date || addDays(date, 1);
    endIso = rawEnd;
    const inclusiveEnd = addDays(rawEnd, -1);
    endDate = inclusiveEnd >= date ? inclusiveEnd : date;
  } else if (start.dateTime) {
    isAllDay = false;
    startIso = start.dateTime;
    endIso = end?.dateTime || start.dateTime;
    const sDate = new Date(startIso);
    const eDate = new Date(endIso);
    if (Number.isNaN(sDate.getTime())) return null;

    date = formatPlainDate({
      year: sDate.getFullYear(),
      month: sDate.getMonth() + 1,
      day: sDate.getDate(),
    });
    startMinutes = sDate.getHours() * 60 + sDate.getMinutes();

    if (!Number.isNaN(eDate.getTime()) && eDate.getTime() > sDate.getTime()) {
      const eLocalDate = formatPlainDate({
        year: eDate.getFullYear(),
        month: eDate.getMonth() + 1,
        day: eDate.getDate(),
      });
      if (eLocalDate === date) {
        endDate = date;
        endMinutes = Math.max(startMinutes + 15, eDate.getHours() * 60 + eDate.getMinutes());
      } else {
        // Clamp endMinutes to 24:00 on the start day for single-day timeline rendering
        endDate = eLocalDate;
        const eMins = eDate.getHours() * 60 + eDate.getMinutes();
        endMinutes = eMins === 0 && eLocalDate === addDays(date, 1) ? 24 * 60 : Math.min(24 * 60, Math.max(startMinutes + 30, 24 * 60));
      }
    } else {
      endDate = date;
      endMinutes = Math.min(24 * 60, startMinutes + 30);
    }
  } else {
    return null;
  }

  const priv = raw.extendedProperties?.private;
  let antlerMeta: GcalAntlerMeta | undefined;
  if (
    priv &&
    (priv.antlerKind === 'task' || priv.antlerKind === 'timeblock' || priv.antlerKind === 'span') &&
    priv.antlerKey
  ) {
    antlerMeta = {
      kind: priv.antlerKind,
      key: priv.antlerKey,
      notePath: priv.antlerNotePath || '',
      done: priv.antlerDone === '1',
    };
  }

  const canEdit = cal.accessRole === 'owner' || cal.accessRole === 'writer';

  return {
    id: raw.id,
    calendarId: cal.id,
    calendarSummary: cal.summary,
    calendarColor: cal.backgroundColor || '#4285f4',
    summary: raw.summary?.trim() || '(No title)',
    description: raw.description || '',
    location: raw.location || '',
    htmlLink: raw.htmlLink || '',
    isAllDay,
    date,
    endDate,
    startMinutes,
    endMinutes,
    startIso,
    endIso,
    updated: raw.updated || new Date().toISOString(),
    status,
    canEdit,
    source: 'google',
    antlerMeta,
  };
}

function buildWriteBody(input: GcalEventWriteInput): Record<string, unknown> {
  const tz = getLocalTimeZone();
  let start: RawGcalDateTime;
  let end: RawGcalDateTime;

  if (input.isAllDay) {
    const inclusiveEnd = input.endDate && input.endDate >= input.date ? input.endDate : input.date;
    start = { date: input.date };
    end = { date: addDays(inclusiveEnd, 1) };
  } else {
    const sMin = input.startMinutes ?? 9 * 60;
    const eMin = Math.max(sMin + 15, input.endMinutes ?? sMin + 60);
    start = { dateTime: formatLocalDateTimeRfc3339(input.date, sMin), timeZone: tz };
    end = { dateTime: formatLocalDateTimeRfc3339(input.date, eMin), timeZone: tz };
  }

  const body: Record<string, unknown> = {
    summary: input.summary.trim() || '(No title)',
    start,
    end,
  };

  if (input.description !== undefined) {
    body.description = input.description;
  }
  if (input.location !== undefined) {
    body.location = input.location;
  }
  if (input.antlerMeta) {
    body.extendedProperties = {
      private: {
        antlerKind: input.antlerMeta.kind,
        antlerKey: input.antlerMeta.key,
        antlerNotePath: input.antlerMeta.notePath,
        antlerDone: input.antlerMeta.done ? '1' : '0',
      },
    };
  }

  return body;
}

async function gcalFetch(
  url: string,
  init: RequestInit = {},
  allowInteractive = false,
): Promise<Response> {
  const token = await getValidGcalAccessToken(allowInteractive);
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res = await fetch(url, { ...init, headers });

  if (res.status === 401) {
    if (hasGcalRefreshToken()) {
      const refreshed = await refreshGcalAccessToken();
      headers.set('Authorization', `Bearer ${refreshed.accessToken}`);
      res = await fetch(url, { ...init, headers });
    } else {
      clearGcalToken();
      throw new Error('Google Calendar session expired. Please reconnect in Settings → Calendar.');
    }
  }

  return res;
}

export async function fetchGcalCalendarList(allowInteractive = false): Promise<GcalCalendarInfo[]> {
  const calendars: GcalCalendarInfo[] = [];
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({ maxResults: '250' });
    if (pageToken) params.set('pageToken', pageToken);
    const res = await gcalFetch(
      `${GCAL_API_BASE}/users/me/calendarList?${params.toString()}`,
      {},
      allowInteractive,
    );
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Failed to load Google Calendars (${res.status}): ${errText}`);
    }
    const data = (await res.json()) as {
      items?: Array<{
        id?: string;
        summary?: string;
        summaryOverride?: string;
        primary?: boolean;
        backgroundColor?: string;
        accessRole?: string;
        deleted?: boolean;
      }>;
      nextPageToken?: string;
    };

    for (const item of data.items ?? []) {
      if (!item.id || item.deleted) continue;
      calendars.push({
        id: item.id,
        summary: item.summaryOverride || item.summary || item.id,
        primary: Boolean(item.primary),
        backgroundColor: item.backgroundColor || '#4285f4',
        accessRole: item.accessRole || 'reader',
      });
    }
    pageToken = data.nextPageToken;
  } while (pageToken);

  calendars.sort((a, b) => Number(b.primary) - Number(a.primary) || a.summary.localeCompare(b.summary));
  return calendars;
}

export async function fetchGcalEventsForCalendar(
  cal: GcalCalendarInfo,
  timeMinIso: string,
  timeMaxIso: string,
): Promise<GcalEvent[]> {
  const events: GcalEvent[] = [];
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({
      singleEvents: 'true',
      orderBy: 'startTime',
      timeMin: timeMinIso,
      timeMax: timeMaxIso,
      maxResults: '250',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const url = `${GCAL_API_BASE}/calendars/${encodeURIComponent(cal.id)}/events?${params.toString()}`;
    const res = await gcalFetch(url);
    if (!res.ok) {
      if (res.status === 404 || res.status === 403) {
        return events;
      }
      const errText = await res.text();
      throw new Error(`Failed to fetch events for ${cal.summary} (${res.status}): ${errText}`);
    }

    const data = (await res.json()) as {
      items?: RawGcalEvent[];
      nextPageToken?: string;
    };

    for (const raw of data.items ?? []) {
      if (raw.status === 'cancelled') continue;
      const parsed = parseRawEvent(raw, cal);
      if (parsed) events.push(parsed);
    }

    pageToken = data.nextPageToken;
  } while (pageToken);

  return events;
}

export async function createGcalEvent(
  cal: GcalCalendarInfo,
  input: GcalEventWriteInput,
): Promise<GcalEvent> {
  const url = `${GCAL_API_BASE}/calendars/${encodeURIComponent(cal.id)}/events`;
  const res = await gcalFetch(url, {
    method: 'POST',
    body: JSON.stringify(buildWriteBody(input)),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to create Google Calendar event (${res.status}): ${errText}`);
  }
  const raw = (await res.json()) as RawGcalEvent;
  const parsed = parseRawEvent(raw, cal);
  if (!parsed) {
    throw new Error('Google Calendar returned an invalid event after creation.');
  }
  return parsed;
}

export async function updateGcalEvent(
  cal: GcalCalendarInfo,
  eventId: string,
  input: GcalEventWriteInput,
): Promise<GcalEvent> {
  const url = `${GCAL_API_BASE}/calendars/${encodeURIComponent(cal.id)}/events/${encodeURIComponent(eventId)}`;
  const res = await gcalFetch(url, {
    method: 'PATCH',
    body: JSON.stringify(buildWriteBody(input)),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to update Google Calendar event (${res.status}): ${errText}`);
  }
  const raw = (await res.json()) as RawGcalEvent;
  const parsed = parseRawEvent(raw, cal);
  if (!parsed) {
    throw new Error('Google Calendar returned an invalid event after update.');
  }
  return parsed;
}

export async function moveGcalEvent(
  sourceCalendarId: string,
  eventId: string,
  destinationCal: GcalCalendarInfo,
): Promise<GcalEvent> {
  const params = new URLSearchParams({ destination: destinationCal.id });
  const url = `${GCAL_API_BASE}/calendars/${encodeURIComponent(sourceCalendarId)}/events/${encodeURIComponent(eventId)}/move?${params.toString()}`;
  const res = await gcalFetch(url, { method: 'POST' });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to move Google Calendar event (${res.status}): ${errText}`);
  }
  const raw = (await res.json()) as RawGcalEvent;
  const parsed = parseRawEvent(raw, destinationCal);
  if (!parsed) {
    throw new Error('Google Calendar returned an invalid event after move.');
  }
  return parsed;
}

export async function deleteGcalEvent(calendarId: string, eventId: string): Promise<void> {
  const url = `${GCAL_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;
  const res = await gcalFetch(url, { method: 'DELETE' });
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    const errText = await res.text();
    throw new Error(`Failed to delete Google Calendar event (${res.status}): ${errText}`);
  }
}
