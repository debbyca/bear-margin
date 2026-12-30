import {
  createGcalEvent,
  deleteGcalEvent,
  fetchGcalCalendarList,
  fetchGcalEventsForCalendar,
  moveGcalEvent,
  updateGcalEvent,
  type GcalCalendarInfo,
  type GcalEvent,
  type GcalEventWriteInput,
} from './gcal-api';
import { clearGcalToken, isGcalConnected } from './gcal-auth';
import { addDays, comparePlainDates, todayPlainDate } from './plain-date';
import {
  formatMinutesHHMM,
  type CalendarSpan,
  type IndexedTask,
  type TimeBlock,
} from './workspace-tokens';

const GCAL_SETTINGS_KEY = 'dropbox_bear_gcal_settings';
const GCAL_CACHE_KEY = 'dropbox_bear_gcal_cache';

export interface TagCalendarRule {
  tag: string; // normalized without leading #, e.g. "work" or "project/alpha"
  calendarId: string;
}

export interface GcalSyncSettings {
  enabled: boolean;
  accountEmail: string;
  selectedCalendarIds: string[];
  targetCalendarId: string; // fallback default
  timeBlockCalendarId: string; // "" = use targetCalendarId
  taskCalendarId: string; // "" = use targetCalendarId
  spanCalendarId: string; // "" = use targetCalendarId
  tagCalendarRules: TagCalendarRule[];
  itemCalendarOverrides: Record<string, string>; // localKey -> calendarId
  syncTimeBlocks: boolean;
  syncTasks: boolean;
  syncSpans: boolean;
  autoSyncEnabled: boolean;
}

export interface GcalSyncMapping {
  localKey: string;
  kind: 'task' | 'timeblock' | 'span';
  notePathLower: string;
  lineNumber: number;
  calendarId: string;
  eventId: string;
  lastSyncedHash: string;
  lastRemoteUpdated: string;
  lastSyncedAt: number;
}

export interface GcalCacheState {
  calendars: GcalCalendarInfo[];
  events: GcalEvent[];
  mappings: Record<string, GcalSyncMapping>;
  lastSyncAt: number;
  windowStart: string; // YYYY-MM-DD
  windowEnd: string; // YYYY-MM-DD
}

export interface RemoteNoteUpdate {
  kind: 'task' | 'timeblock' | 'span';
  notePathLower: string;
  lineNumber: number;
  title: string;
  date: string;
  endDate?: string;
  startLabel?: string;
  endLabel?: string;
  done?: boolean;
}

export interface GcalSyncResult {
  pulledEvents: number;
  pushedCreates: number;
  pushedUpdates: number;
  pushedDeletes: number;
  remoteNoteUpdates: RemoteNoteUpdate[];
  syncedAt: number;
}

const DEFAULT_SETTINGS: GcalSyncSettings = {
  enabled: false,
  accountEmail: '',
  selectedCalendarIds: [],
  targetCalendarId: 'primary',
  timeBlockCalendarId: '',
  taskCalendarId: '',
  spanCalendarId: '',
  tagCalendarRules: [],
  itemCalendarOverrides: {},
  syncTimeBlocks: true,
  syncTasks: true,
  syncSpans: true,
  autoSyncEnabled: true,
};

const DEFAULT_CACHE: GcalCacheState = {
  calendars: [],
  events: [],
  mappings: {},
  lastSyncAt: 0,
  windowStart: '',
  windowEnd: '',
};

let cachedSettings: GcalSyncSettings | null = null;
let cachedState: GcalCacheState | null = null;

export function getGcalSettings(): GcalSyncSettings {
  if (cachedSettings) return cachedSettings;
  try {
    const raw = localStorage.getItem(GCAL_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GcalSyncSettings>;
      cachedSettings = {
        ...DEFAULT_SETTINGS,
        ...parsed,
        selectedCalendarIds: Array.isArray(parsed.selectedCalendarIds)
          ? parsed.selectedCalendarIds
          : [],
        tagCalendarRules: Array.isArray(parsed.tagCalendarRules)
          ? parsed.tagCalendarRules
          : [],
        itemCalendarOverrides:
          parsed.itemCalendarOverrides && typeof parsed.itemCalendarOverrides === 'object'
            ? parsed.itemCalendarOverrides
            : {},
      };
      return cachedSettings;
    }
  } catch {
    // ignore corrupt storage
  }
  cachedSettings = { ...DEFAULT_SETTINGS };
  return cachedSettings;
}

export function saveGcalSettings(patch: Partial<GcalSyncSettings>): GcalSyncSettings {
  const next: GcalSyncSettings = {
    ...getGcalSettings(),
    ...patch,
  };
  cachedSettings = next;
  try {
    localStorage.setItem(GCAL_SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}

export function setItemCalendarOverride(localKey: string, calendarId: string): void {
  const settings = getGcalSettings();
  const next = { ...settings.itemCalendarOverrides };
  if (calendarId) {
    next[localKey] = calendarId;
  } else {
    delete next[localKey];
  }
  saveGcalSettings({ itemCalendarOverrides: next });
}

export function getGcalCache(): GcalCacheState {
  if (cachedState) return cachedState;
  try {
    const raw = localStorage.getItem(GCAL_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GcalCacheState>;
      cachedState = {
        calendars: Array.isArray(parsed.calendars) ? parsed.calendars : [],
        events: Array.isArray(parsed.events) ? parsed.events : [],
        mappings: parsed.mappings && typeof parsed.mappings === 'object' ? parsed.mappings : {},
        lastSyncAt: typeof parsed.lastSyncAt === 'number' ? parsed.lastSyncAt : 0,
        windowStart: typeof parsed.windowStart === 'string' ? parsed.windowStart : '',
        windowEnd: typeof parsed.windowEnd === 'string' ? parsed.windowEnd : '',
      };
      return cachedState;
    }
  } catch {
    // ignore corrupt storage
  }
  cachedState = { ...DEFAULT_CACHE };
  return cachedState;
}

function saveGcalCache(next: GcalCacheState): void {
  cachedState = next;
  try {
    localStorage.setItem(GCAL_CACHE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
}

export function disconnectGcal(): void {
  clearGcalToken();
  cachedSettings = { ...DEFAULT_SETTINGS };
  cachedState = { ...DEFAULT_CACHE };
  localStorage.removeItem(GCAL_SETTINGS_KEY);
  localStorage.removeItem(GCAL_CACHE_KEY);
}

export function isGcalSyncActive(): boolean {
  const s = getGcalSettings();
  return s.enabled && isGcalConnected();
}

export function getCachedGcalEvents(): GcalEvent[] {
  if (!isGcalSyncActive()) return [];
  const cache = getGcalCache();
  const settings = getGcalSettings();
  const selectedSet = new Set(settings.selectedCalendarIds);
  if (selectedSet.size === 0) return cache.events;
  return cache.events.filter((ev) => selectedSet.has(ev.calendarId));
}

/**
 * Return Google Calendar events that are NOT duplicates of already-rendered
 * Antler local tasks, time blocks, or project spans.
 */
export function getVisibleGoogleCalendarEvents(): GcalEvent[] {
  const all = getCachedGcalEvents();
  const cache = getGcalCache();
  const mappedEventIds = new Set(Object.values(cache.mappings).map((m) => m.eventId));
  return all.filter((ev) => {
    if (ev.status === 'cancelled') return false;
    if (ev.antlerMeta && mappedEventIds.has(ev.id)) return false;
    return true;
  });
}

export function buildLocalTaskKey(task: IndexedTask): string {
  return `task:${task.notePathLower}:${task.lineNumber}`;
}

export function buildLocalTimeBlockKey(block: TimeBlock): string {
  return `tb:${block.notePathLower}:${block.lineNumber}`;
}

export function buildLocalSpanKey(span: CalendarSpan): string {
  return `span:${span.notePathLower}:${span.lineNumber}`;
}

function hashTask(task: IndexedTask): string {
  return JSON.stringify({
    t: task.cleanText,
    d: task.dueDate,
    done: task.status === 'done',
  });
}

function hashTimeBlock(block: TimeBlock): string {
  return JSON.stringify({
    t: block.title,
    d: block.date,
    s: block.startMinutes,
    e: block.endMinutes,
    done: block.status === 'done',
  });
}

function hashSpan(span: CalendarSpan): string {
  return JSON.stringify({
    l: span.label,
    s: span.startDate,
    e: span.endDate,
  });
}

function stripDonePrefix(summary: string): { cleanTitle: string; hasDonePrefix: boolean } {
  const trimmed = summary.trim();
  if (trimmed.startsWith('✓ ')) {
    return { cleanTitle: trimmed.slice(2).trim(), hasDonePrefix: true };
  }
  if (trimmed.startsWith('✅ ')) {
    return { cleanTitle: trimmed.slice(2).trim(), hasDonePrefix: true };
  }
  return { cleanTitle: trimmed, hasDonePrefix: false };
}

function formatDoneTitle(title: string, done: boolean): string {
  const { cleanTitle } = stripDonePrefix(title);
  return done ? `✓ ${cleanTitle}` : cleanTitle;
}

function isWritableCal(cal: GcalCalendarInfo | undefined): cal is GcalCalendarInfo {
  return Boolean(cal && (cal.accessRole === 'owner' || cal.accessRole === 'writer'));
}

function resolveTargetCalendar(
  kind: 'task' | 'timeblock' | 'span',
  localKey: string,
  tags: string[],
  settings: GcalSyncSettings,
  calById: Map<string, GcalCalendarInfo>,
  fallbackCal: GcalCalendarInfo | undefined,
): GcalCalendarInfo | undefined {
  // 1. Explicit per-item override
  const overrideId = settings.itemCalendarOverrides[localKey];
  if (overrideId) {
    const c = calById.get(overrideId);
    if (isWritableCal(c)) return c;
  }

  // 2. Tag routing rules (longest/most specific matching tag wins)
  if (tags.length > 0 && settings.tagCalendarRules.length > 0) {
    const lowerTags = tags.map((t) => t.toLowerCase().replace(/^#/, ''));
    let bestRule: TagCalendarRule | null = null;
    for (const rule of settings.tagCalendarRules) {
      const ruleTag = rule.tag.toLowerCase().replace(/^#/, '').trim();
      if (!ruleTag) continue;
      const matches = lowerTags.some(
        (t) => t === ruleTag || t.startsWith(`${ruleTag}/`),
      );
      if (matches && (!bestRule || ruleTag.length > bestRule.tag.length)) {
        const c = calById.get(rule.calendarId);
        if (isWritableCal(c)) bestRule = rule;
      }
    }
    if (bestRule) {
      const c = calById.get(bestRule.calendarId);
      if (isWritableCal(c)) return c;
    }
  }

  // 3. Per-kind default target calendar
  const kindCalId =
    kind === 'timeblock'
      ? settings.timeBlockCalendarId
      : kind === 'task'
        ? settings.taskCalendarId
        : settings.spanCalendarId;
  if (kindCalId) {
    const c = calById.get(kindCalId);
    if (isWritableCal(c)) return c;
  }

  // 4. Global fallback
  return fallbackCal;
}

export async function refreshGcalCalendars(allowInteractive = false): Promise<GcalCalendarInfo[]> {
  const calendars = await fetchGcalCalendarList(allowInteractive);
  const cache = getGcalCache();
  saveGcalCache({ ...cache, calendars });

  const settings = getGcalSettings();
  const primaryCal = calendars.find((c) => c.primary) ?? calendars[0];
  const patch: Partial<GcalSyncSettings> = {};

  if (primaryCal && !settings.accountEmail) {
    patch.accountEmail = primaryCal.id;
  }
  if (settings.selectedCalendarIds.length === 0 && primaryCal) {
    patch.selectedCalendarIds = [primaryCal.id];
  }
  if (
    (!settings.targetCalendarId || settings.targetCalendarId === 'primary') &&
    primaryCal
  ) {
    patch.targetCalendarId = primaryCal.id;
  }

  if (Object.keys(patch).length > 0) {
    saveGcalSettings(patch);
  }

  return calendars;
}

/**
 * Perform a full two-way sync between Antler time blocks, dated tasks, project spans,
 * and all configured Google Calendars.
 */
export async function runGcalTwoWaySync(opts: {
  tasks: IndexedTask[];
  timeBlocks: TimeBlock[];
  spans: CalendarSpan[];
  noteTagsByPath: Map<string, string[]>;
  loadedNotePaths: Set<string>;
  focusDateIso?: string;
  allowInteractive?: boolean;
}): Promise<GcalSyncResult> {
  const settings = getGcalSettings();
  if (!settings.enabled || !isGcalConnected()) {
    return {
      pulledEvents: 0,
      pushedCreates: 0,
      pushedUpdates: 0,
      pushedDeletes: 0,
      remoteNoteUpdates: [],
      syncedAt: Date.now(),
    };
  }

  const cache = getGcalCache();
  const calendars = await refreshGcalCalendars(Boolean(opts.allowInteractive));
  const refreshedSettings = getGcalSettings();

  const calById = new Map<string, GcalCalendarInfo>();
  for (const c of calendars) calById.set(c.id, c);

  const defaultTargetCal =
    (isWritableCal(calById.get(refreshedSettings.targetCalendarId))
      ? calById.get(refreshedSettings.targetCalendarId)
      : undefined) ??
    calendars.find((c) => c.primary && isWritableCal(c)) ??
    calendars.find((c) => isWritableCal(c));

  // Determine sync window: -60d..+180d around today, expanded to cover focusDateIso
  const todayIso = todayPlainDate();
  let windowStart = addDays(todayIso, -60);
  let windowEnd = addDays(todayIso, 180);
  if (opts.focusDateIso) {
    const focusStart = addDays(opts.focusDateIso, -45);
    const focusEnd = addDays(opts.focusDateIso, 45);
    if (comparePlainDates(focusStart, windowStart) < 0) windowStart = focusStart;
    if (comparePlainDates(focusEnd, windowEnd) > 0) windowEnd = focusEnd;
  }

  const timeMinIso = new Date(`${windowStart}T00:00:00`).toISOString();
  const timeMaxIso = new Date(`${windowEnd}T23:59:59`).toISOString();

  // Fetch all selected calendars + all target/routed calendars
  const fetchCalIds = new Set<string>(refreshedSettings.selectedCalendarIds);
  if (defaultTargetCal) fetchCalIds.add(defaultTargetCal.id);
  if (refreshedSettings.timeBlockCalendarId) fetchCalIds.add(refreshedSettings.timeBlockCalendarId);
  if (refreshedSettings.taskCalendarId) fetchCalIds.add(refreshedSettings.taskCalendarId);
  if (refreshedSettings.spanCalendarId) fetchCalIds.add(refreshedSettings.spanCalendarId);
  for (const r of refreshedSettings.tagCalendarRules) {
    if (r.calendarId) fetchCalIds.add(r.calendarId);
  }
  for (const cid of Object.values(refreshedSettings.itemCalendarOverrides)) {
    if (cid) fetchCalIds.add(cid);
  }

  const fetchedEvents: GcalEvent[] = [];
  const remoteByEventId = new Map<string, GcalEvent>();
  const remoteByAntlerKey = new Map<string, GcalEvent>();

  const fetchPromises = Array.from(fetchCalIds)
    .map((id) => calById.get(id))
    .filter((c): c is GcalCalendarInfo => Boolean(c))
    .map(async (cal) => await fetchGcalEventsForCalendar(cal, timeMinIso, timeMaxIso));

  const results = await Promise.all(fetchPromises);
  for (const evList of results) {
    for (const ev of evList) {
      fetchedEvents.push(ev);
      remoteByEventId.set(ev.id, ev);
      if (ev.antlerMeta?.key) {
        remoteByAntlerKey.set(ev.antlerMeta.key, ev);
      }
    }
  }

  // Index local tasks, time blocks, and spans within window
  const localTasksByKey = new Map<string, IndexedTask>();
  if (refreshedSettings.syncTasks) {
    for (const t of opts.tasks) {
      if (!t.dueDate) continue;
      if (comparePlainDates(t.dueDate, windowStart) < 0 || comparePlainDates(t.dueDate, windowEnd) > 0) {
        continue;
      }
      localTasksByKey.set(buildLocalTaskKey(t), t);
    }
  }

  const localBlocksByKey = new Map<string, TimeBlock>();
  if (refreshedSettings.syncTimeBlocks) {
    for (const b of opts.timeBlocks) {
      if (comparePlainDates(b.date, windowStart) < 0 || comparePlainDates(b.date, windowEnd) > 0) {
        continue;
      }
      localBlocksByKey.set(buildLocalTimeBlockKey(b), b);
    }
  }

  const localSpansByKey = new Map<string, CalendarSpan>();
  if (refreshedSettings.syncSpans) {
    for (const s of opts.spans) {
      if (comparePlainDates(s.endDate, windowStart) < 0 || comparePlainDates(s.startDate, windowEnd) > 0) {
        continue;
      }
      localSpansByKey.set(buildLocalSpanKey(s), s);
    }
  }

  const mappings: Record<string, GcalSyncMapping> = { ...cache.mappings };
  const remoteNoteUpdates: RemoteNoteUpdate[] = [];
  let pushedCreates = 0;
  let pushedUpdates = 0;
  let pushedDeletes = 0;

  // 1. Sync Time Blocks (two-way)
  if (refreshedSettings.syncTimeBlocks) {
    for (const [key, block] of localBlocksByKey.entries()) {
      const noteTags = opts.noteTagsByPath.get(block.notePathLower) ?? [];
      const combinedTags = [...block.tags, ...noteTags];
      const desiredCal = resolveTargetCalendar(
        'timeblock',
        key,
        combinedTags,
        refreshedSettings,
        calById,
        defaultTargetCal,
      );
      if (!desiredCal) continue;

      const localHash = hashTimeBlock(block);
      let mapping = mappings[key];

      if (!mapping) {
        const matchedRemote = remoteByAntlerKey.get(key);
        if (matchedRemote) {
          mapping = {
            localKey: key,
            kind: 'timeblock',
            notePathLower: block.notePathLower,
            lineNumber: block.lineNumber,
            calendarId: matchedRemote.calendarId,
            eventId: matchedRemote.id,
            lastSyncedHash: localHash,
            lastRemoteUpdated: matchedRemote.updated,
            lastSyncedAt: Date.now(),
          };
          mappings[key] = mapping;
        }
      }

      if (mapping) {
        const remote = remoteByEventId.get(mapping.eventId);
        if (!remote) {
          delete mappings[key];
          continue;
        }

        // Move event if target calendar changed via rule/override
        if (mapping.calendarId !== desiredCal.id) {
          try {
            const moved = await moveGcalEvent(mapping.calendarId, mapping.eventId, desiredCal);
            mapping.calendarId = desiredCal.id;
            mapping.lastRemoteUpdated = moved.updated;
            remoteByEventId.set(moved.id, moved);
            pushedUpdates++;
          } catch {
            // keep current calendar if move fails
          }
        }

        const localChanged = localHash !== mapping.lastSyncedHash;
        const remoteChanged = Boolean(remote.updated && remote.updated > mapping.lastRemoteUpdated);

        if (
          remoteChanged &&
          !localChanged &&
          !remote.isAllDay &&
          remote.startMinutes !== undefined &&
          remote.endMinutes !== undefined
        ) {
          const { cleanTitle, hasDonePrefix } = stripDonePrefix(remote.summary);
          const startLabel = formatMinutesHHMM(remote.startMinutes);
          const endLabel = formatMinutesHHMM(remote.endMinutes);
          if (
            cleanTitle !== block.title ||
            remote.date !== block.date ||
            remote.startMinutes !== block.startMinutes ||
            remote.endMinutes !== block.endMinutes
          ) {
            remoteNoteUpdates.push({
              kind: 'timeblock',
              notePathLower: block.notePathLower,
              lineNumber: block.lineNumber,
              title: cleanTitle,
              date: remote.date,
              startLabel,
              endLabel,
              done: hasDonePrefix,
            });
            mapping.lastSyncedHash = JSON.stringify({
              t: cleanTitle,
              d: remote.date,
              s: remote.startMinutes,
              e: remote.endMinutes,
              done: block.status === 'done',
            });
          }
          mapping.lastRemoteUpdated = remote.updated;
          mapping.lastSyncedAt = Date.now();
        } else if (localChanged) {
          const cal = calById.get(mapping.calendarId) ?? desiredCal;
          const updatedEv = await updateGcalEvent(cal, mapping.eventId, {
            summary: formatDoneTitle(block.title, block.status === 'done'),
            description: `Synced from Antler (${block.noteTitle})`,
            isAllDay: false,
            date: block.date,
            startMinutes: block.startMinutes,
            endMinutes: block.endMinutes,
            antlerMeta: {
              kind: 'timeblock',
              key,
              notePath: block.notePathLower,
              done: block.status === 'done',
            },
          });
          mapping.lastSyncedHash = localHash;
          mapping.lastRemoteUpdated = updatedEv.updated;
          mapping.lastSyncedAt = Date.now();
          remoteByEventId.set(updatedEv.id, updatedEv);
          pushedUpdates++;
        }
      } else {
        const created = await createGcalEvent(desiredCal, {
          summary: formatDoneTitle(block.title, block.status === 'done'),
          description: `Synced from Antler (${block.noteTitle})`,
          isAllDay: false,
          date: block.date,
          startMinutes: block.startMinutes,
          endMinutes: block.endMinutes,
          antlerMeta: {
            kind: 'timeblock',
            key,
            notePath: block.notePathLower,
            done: block.status === 'done',
          },
        });
        mappings[key] = {
          localKey: key,
          kind: 'timeblock',
          notePathLower: block.notePathLower,
          lineNumber: block.lineNumber,
          calendarId: desiredCal.id,
          eventId: created.id,
          lastSyncedHash: localHash,
          lastRemoteUpdated: created.updated,
          lastSyncedAt: Date.now(),
        };
        fetchedEvents.push(created);
        remoteByEventId.set(created.id, created);
        pushedCreates++;
      }
    }
  }

  // 2. Sync Dated Tasks (two-way as all-day events)
  if (refreshedSettings.syncTasks) {
    for (const [key, task] of localTasksByKey.entries()) {
      if (!task.dueDate) continue;
      const noteTags = opts.noteTagsByPath.get(task.notePathLower) ?? [];
      const combinedTags = [...task.tags, ...noteTags];
      const desiredCal = resolveTargetCalendar(
        'task',
        key,
        combinedTags,
        refreshedSettings,
        calById,
        defaultTargetCal,
      );
      if (!desiredCal) continue;

      const localHash = hashTask(task);
      let mapping = mappings[key];

      if (!mapping) {
        const matchedRemote = remoteByAntlerKey.get(key);
        if (matchedRemote) {
          mapping = {
            localKey: key,
            kind: 'task',
            notePathLower: task.notePathLower,
            lineNumber: task.lineNumber,
            calendarId: matchedRemote.calendarId,
            eventId: matchedRemote.id,
            lastSyncedHash: localHash,
            lastRemoteUpdated: matchedRemote.updated,
            lastSyncedAt: Date.now(),
          };
          mappings[key] = mapping;
        }
      }

      if (mapping) {
        const remote = remoteByEventId.get(mapping.eventId);
        if (!remote) {
          delete mappings[key];
          continue;
        }

        if (mapping.calendarId !== desiredCal.id) {
          try {
            const moved = await moveGcalEvent(mapping.calendarId, mapping.eventId, desiredCal);
            mapping.calendarId = desiredCal.id;
            mapping.lastRemoteUpdated = moved.updated;
            remoteByEventId.set(moved.id, moved);
            pushedUpdates++;
          } catch {
            // keep current calendar
          }
        }

        const localChanged = localHash !== mapping.lastSyncedHash;
        const remoteChanged = Boolean(remote.updated && remote.updated > mapping.lastRemoteUpdated);

        if (remoteChanged && !localChanged) {
          const { cleanTitle, hasDonePrefix } = stripDonePrefix(remote.summary);
          const nextDone = hasDonePrefix ? true : task.status === 'done';
          if (
            cleanTitle !== task.cleanText ||
            remote.date !== task.dueDate ||
            nextDone !== (task.status === 'done')
          ) {
            remoteNoteUpdates.push({
              kind: 'task',
              notePathLower: task.notePathLower,
              lineNumber: task.lineNumber,
              title: cleanTitle,
              date: remote.date,
              done: nextDone,
            });
            mapping.lastSyncedHash = JSON.stringify({
              t: cleanTitle,
              d: remote.date,
              done: nextDone,
            });
          }
          mapping.lastRemoteUpdated = remote.updated;
          mapping.lastSyncedAt = Date.now();
        } else if (localChanged) {
          const cal = calById.get(mapping.calendarId) ?? desiredCal;
          const updatedEv = await updateGcalEvent(cal, mapping.eventId, {
            summary: formatDoneTitle(task.cleanText, task.status === 'done'),
            description: `Antler task from "${task.noteTitle}"`,
            isAllDay: true,
            date: task.dueDate,
            endDate: task.dueDate,
            antlerMeta: {
              kind: 'task',
              key,
              notePath: task.notePathLower,
              done: task.status === 'done',
            },
          });
          mapping.lastSyncedHash = localHash;
          mapping.lastRemoteUpdated = updatedEv.updated;
          mapping.lastSyncedAt = Date.now();
          remoteByEventId.set(updatedEv.id, updatedEv);
          pushedUpdates++;
        }
      } else {
        const created = await createGcalEvent(desiredCal, {
          summary: formatDoneTitle(task.cleanText, task.status === 'done'),
          description: `Antler task from "${task.noteTitle}"`,
          isAllDay: true,
          date: task.dueDate,
          endDate: task.dueDate,
          antlerMeta: {
            kind: 'task',
            key,
            notePath: task.notePathLower,
            done: task.status === 'done',
          },
        });
        mappings[key] = {
          localKey: key,
          kind: 'task',
          notePathLower: task.notePathLower,
          lineNumber: task.lineNumber,
          calendarId: desiredCal.id,
          eventId: created.id,
          lastSyncedHash: localHash,
          lastRemoteUpdated: created.updated,
          lastSyncedAt: Date.now(),
        };
        fetchedEvents.push(created);
        remoteByEventId.set(created.id, created);
        pushedCreates++;
      }
    }
  }

  // 3. Sync Multi-Day Project Spans (two-way as multi-day all-day events)
  if (refreshedSettings.syncSpans) {
    for (const [key, span] of localSpansByKey.entries()) {
      const noteTags = opts.noteTagsByPath.get(span.notePathLower) ?? [];
      const combinedTags = span.sourceTag ? [span.sourceTag, ...noteTags] : noteTags;
      const desiredCal = resolveTargetCalendar(
        'span',
        key,
        combinedTags,
        refreshedSettings,
        calById,
        defaultTargetCal,
      );
      if (!desiredCal) continue;

      const localHash = hashSpan(span);
      let mapping = mappings[key];

      if (!mapping) {
        const matchedRemote = remoteByAntlerKey.get(key);
        if (matchedRemote) {
          mapping = {
            localKey: key,
            kind: 'span',
            notePathLower: span.notePathLower,
            lineNumber: span.lineNumber,
            calendarId: matchedRemote.calendarId,
            eventId: matchedRemote.id,
            lastSyncedHash: localHash,
            lastRemoteUpdated: matchedRemote.updated,
            lastSyncedAt: Date.now(),
          };
          mappings[key] = mapping;
        }
      }

      if (mapping) {
        const remote = remoteByEventId.get(mapping.eventId);
        if (!remote) {
          delete mappings[key];
          continue;
        }

        if (mapping.calendarId !== desiredCal.id) {
          try {
            const moved = await moveGcalEvent(mapping.calendarId, mapping.eventId, desiredCal);
            mapping.calendarId = desiredCal.id;
            mapping.lastRemoteUpdated = moved.updated;
            remoteByEventId.set(moved.id, moved);
            pushedUpdates++;
          } catch {
            // keep current calendar
          }
        }

        const localChanged = localHash !== mapping.lastSyncedHash;
        const remoteChanged = Boolean(remote.updated && remote.updated > mapping.lastRemoteUpdated);

        if (remoteChanged && !localChanged && span.sourceKind === 'token') {
          if (remote.date !== span.startDate || remote.endDate !== span.endDate) {
            remoteNoteUpdates.push({
              kind: 'span',
              notePathLower: span.notePathLower,
              lineNumber: span.lineNumber,
              title: span.label,
              date: remote.date,
              endDate: remote.endDate,
            });
            mapping.lastSyncedHash = JSON.stringify({
              l: span.label,
              s: remote.date,
              e: remote.endDate,
            });
          }
          mapping.lastRemoteUpdated = remote.updated;
          mapping.lastSyncedAt = Date.now();
        } else if (localChanged) {
          const cal = calById.get(mapping.calendarId) ?? desiredCal;
          const updatedEv = await updateGcalEvent(cal, mapping.eventId, {
            summary: span.label,
            description: `Antler project span from "${span.noteTitle}"${span.status ? ` (${span.status})` : ''}`,
            isAllDay: true,
            date: span.startDate,
            endDate: span.endDate,
            antlerMeta: {
              kind: 'span',
              key,
              notePath: span.notePathLower,
            },
          });
          mapping.lastSyncedHash = localHash;
          mapping.lastRemoteUpdated = updatedEv.updated;
          mapping.lastSyncedAt = Date.now();
          remoteByEventId.set(updatedEv.id, updatedEv);
          pushedUpdates++;
        }
      } else {
        const created = await createGcalEvent(desiredCal, {
          summary: span.label,
          description: `Antler project span from "${span.noteTitle}"${span.status ? ` (${span.status})` : ''}`,
          isAllDay: true,
          date: span.startDate,
          endDate: span.endDate,
          antlerMeta: {
            kind: 'span',
            key,
            notePath: span.notePathLower,
          },
        });
        mappings[key] = {
          localKey: key,
          kind: 'span',
          notePathLower: span.notePathLower,
          lineNumber: span.lineNumber,
          calendarId: desiredCal.id,
          eventId: created.id,
          lastSyncedHash: localHash,
          lastRemoteUpdated: created.updated,
          lastSyncedAt: Date.now(),
        };
        fetchedEvents.push(created);
        remoteByEventId.set(created.id, created);
        pushedCreates++;
      }
    }
  }

  // 4. Clean up Google Calendar events whose local Antler item was deleted
  for (const [key, mapping] of Object.entries(mappings)) {
    const stillExists =
      mapping.kind === 'task'
        ? localTasksByKey.has(key)
        : mapping.kind === 'span'
          ? localSpansByKey.has(key)
          : localBlocksByKey.has(key);

    if (stillExists) continue;

    const toggleOn =
      mapping.kind === 'task'
        ? refreshedSettings.syncTasks
        : mapping.kind === 'span'
          ? refreshedSettings.syncSpans
          : refreshedSettings.syncTimeBlocks;
    if (!toggleOn) continue;

    const remoteExistsInWindow = remoteByEventId.has(mapping.eventId);
    if (remoteExistsInWindow && opts.loadedNotePaths.size > 0) {
      try {
        await deleteGcalEvent(mapping.calendarId, mapping.eventId);
        remoteByEventId.delete(mapping.eventId);
        pushedDeletes++;
      } catch {
        // ignore delete errors
      }
      delete mappings[key];
    }
  }

  const finalEvents = Array.from(remoteByEventId.values()).sort((a, b) => {
    const cmpDate = comparePlainDates(a.date, b.date);
    if (cmpDate !== 0) return cmpDate;
    if (a.isAllDay !== b.isAllDay) return a.isAllDay ? -1 : 1;
    return (a.startMinutes ?? 0) - (b.startMinutes ?? 0);
  });

  const syncedAt = Date.now();
  saveGcalCache({
    calendars,
    events: finalEvents,
    mappings,
    lastSyncAt: syncedAt,
    windowStart,
    windowEnd,
  });

  return {
    pulledEvents: finalEvents.length,
    pushedCreates,
    pushedUpdates,
    pushedDeletes,
    remoteNoteUpdates,
    syncedAt,
  };
}

/**
 * Direct CRUD for Google Calendar events from Antler's Calendar UI.
 */
export async function createEventInGcal(
  calendarId: string,
  input: GcalEventWriteInput,
): Promise<GcalEvent> {
  const cache = getGcalCache();
  const cal =
    cache.calendars.find((c) => c.id === calendarId) ??
    cache.calendars.find((c) => c.primary) ??
    cache.calendars[0];
  if (!cal) {
    throw new Error('No Google Calendar available. Sync in Settings → Calendar first.');
  }
  const created = await createGcalEvent(cal, input);
  const nextEvents = [...cache.events.filter((e) => e.id !== created.id), created];
  saveGcalCache({ ...cache, events: nextEvents });
  return created;
}

export async function updateEventInGcal(
  sourceCalendarId: string,
  eventId: string,
  input: GcalEventWriteInput,
  destinationCalendarId?: string,
): Promise<GcalEvent> {
  const cache = getGcalCache();
  let activeCal = cache.calendars.find((c) => c.id === sourceCalendarId);
  if (!activeCal) {
    throw new Error('Google Calendar not found.');
  }

  let currentEventId = eventId;
  if (destinationCalendarId && destinationCalendarId !== sourceCalendarId) {
    const destCal = cache.calendars.find((c) => c.id === destinationCalendarId);
    if (destCal && isWritableCal(destCal)) {
      const moved = await moveGcalEvent(sourceCalendarId, eventId, destCal);
      activeCal = destCal;
      currentEventId = moved.id;
    }
  }

  const updated = await updateGcalEvent(activeCal, currentEventId, input);
  const nextEvents = cache.events.map((e) => (e.id === eventId ? updated : e));
  saveGcalCache({ ...cache, events: nextEvents });
  return updated;
}

export async function deleteEventInGcal(calendarId: string, eventId: string): Promise<void> {
  await deleteGcalEvent(calendarId, eventId);
  const cache = getGcalCache();
  const nextEvents = cache.events.filter((e) => e.id !== eventId);
  const nextMappings = { ...cache.mappings };
  for (const [k, m] of Object.entries(nextMappings)) {
    if (m.eventId === eventId) delete nextMappings[k];
  }
  saveGcalCache({ ...cache, events: nextEvents, mappings: nextMappings });
}
