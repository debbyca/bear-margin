import { comparePlainDates, isValidPlainDate } from './plain-date';
import { getCanvasPlainText, isCanvasFile, stripInlineCode } from './tags';
import type { Note } from './types';

export type TaskStatus = 'open' | 'in-progress' | 'blocked' | 'done';

export interface IndexedTask {
  id: string;
  notePathLower: string;
  notePathDisplay: string;
  noteTitle: string;
  noteName: string;
  lineNumber: number; // 1-based line number in note.content
  status: TaskStatus;
  rawText: string;
  cleanText: string;
  tags: string[];
  dueDate: string | null; // YYYY-MM-DD
  isProjectNote: boolean;
}

export interface CalendarSpan {
  id: string;
  label: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  status?: string;
  notePathLower: string;
  notePathDisplay: string;
  noteTitle: string;
  noteName: string;
  lineNumber: number;
  sourceTag?: string;
  sourceKind: 'token' | 'table';
}

export interface TargetDateMarker {
  id: string;
  label: string;
  date: string; // YYYY-MM-DD
  notePathLower: string;
  notePathDisplay: string;
  noteTitle: string;
  lineNumber: number;
  kind: 'project' | 'span';
}

export interface TimeBlock {
  id: string;
  date: string; // YYYY-MM-DD
  startMinutes: number; // 0..1439
  endMinutes: number; // 1..1440
  startLabel: string; // "08:00"
  endLabel: string; // "09:00"
  title: string;
  tags: string[];
  status: TaskStatus | null;
  notePathLower: string;
  notePathDisplay: string;
  noteTitle: string;
  noteName: string;
  lineNumber: number;
}

export interface FlashcardItem {
  id: string;
  deckTag: string; // normalized e.g. 'cards/vocab'
  front: string;
  back: string;
  notePathLower: string;
  notePathDisplay: string;
  noteTitle: string;
  noteName: string;
  lineNumber: number;
  kind: 'single' | 'multiline' | 'table';
}

export interface FlashcardDeck {
  id: string;
  deckTag: string;
  title: string;
  cards: FlashcardItem[];
  sourceNotePaths: string[];
}

export interface ProjectSummary {
  note: Note;
  projectTags: string[];
  targetDate: string | null;
  span: CalendarSpan | null;
  activeMilestone: {
    label: string;
    status: string;
    targetDate: string;
  } | null;
  totalTasks: number;
  doneTasks: number;
  inProgressTasks: number;
  blockedTasks: number;
  openTasks: number;
  percent: number;
}

export interface NoteTokens {
  isProject: boolean;
  projectTags: string[];
  projectTargetDate: string | null;
  dailyDates: string[];
  tasks: IndexedTask[];
  spans: CalendarSpan[];
  targetMarkers: TargetDateMarker[];
  timeBlocks: TimeBlock[];
  flashcards: FlashcardItem[];
  activeMilestone: ProjectSummary['activeMilestone'];
}

const FENCE_OPEN_RE = /^[ \t]*(`{3,}|~{3,})/;
const TASK_LINE_RE = /^([ \t]*(?:[-*+]|\d+\.)[ \t]+)\[([ /!xX])\](?:[ \t]+(.*)|$)/;
const DUE_TOKEN_RE = /(?:^|[\s([{"'])@due:(\d{4}-\d{2}-\d{2})(?=$|[\s.,;:!?)\]}"'])/g;
const SPAN_TOKEN_RE = /(?:^|[\s([{"'])@(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})(?=$|[\s.,;:!?)\]}"'])/g;
const TASK_DATE_RE = /(?:^|[\s([{"'])@(\d{4}-\d{2}-\d{2})(?!\.\.)(?=$|[\s.,;:!?)\]}"'])/g;
const INLINE_TAG_RE = /(?:^|[\s([{"'])#([\p{L}\p{N}_][\p{L}\p{N}_\-/]*)/gu;
const DAILY_FILENAME_RE = /^(\d{4}-\d{2}-\d{2})\.(?:md|markdown|txt)$/i;
const DAILY_TAG_RE = /^daily\/(\d{4}-\d{2}-\d{2})$/i;
const PROJECT_TAG_RE = /^(?:goal|project)(?:\/.+)?$/i;
const CARDS_TAG_RE = /^cards(?:\/.+)?$/i;
const TABLE_SEP_CELL_RE = /^:?-{2,}:?$/;
const DATE_EXTRACT_RE = /\b(\d{4}-\d{2}-\d{2})\b/;
const HEADING_RE = /^[ \t]*#{1,6}[ \t]+/;
const HR_RE = /^[ \t]*(?:---+|\*\*\*+|___+)[ \t]*$/;
const TAG_ONLY_LINE_RE = /^[ \t]*(?:#[\p{L}\p{N}_][\p{L}\p{N}_\-/]*[ \t]*)+$/u;
const TIME_BLOCK_BODY_RE =
  /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|—|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*[:\-–—]\s*|\s+)(.+)$/i;

export function formatMinutesHHMM(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(totalMinutes)));
  const hh = Math.floor(clamped / 60);
  const mm = clamped % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function formatDurationLabel(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const hrs = Math.floor(m / 60);
  const rem = m % 60;
  if (hrs === 0) return `${rem}m`;
  if (rem === 0) return `${hrs}h`;
  return `${hrs}h ${rem}m`;
}

function parseClockMinutes(
  hourStr: string,
  minStr: string | undefined,
  ampmRaw: string | undefined,
  allowMidnightEnd: boolean,
): number | null {
  let hour = Number(hourStr);
  const min = minStr !== undefined ? Number(minStr) : 0;
  if (!Number.isInteger(hour) || !Number.isInteger(min) || min < 0 || min > 59) {
    return null;
  }

  const ampm = ampmRaw?.toLowerCase();
  if (ampm) {
    if (hour < 1 || hour > 12) return null;
    if (ampm === 'am') {
      hour = hour === 12 ? 0 : hour;
    } else {
      hour = hour === 12 ? 12 : hour + 12;
    }
  } else {
    if (hour === 24 && min === 0 && allowMidnightEnd) {
      return 24 * 60;
    }
    if (hour < 0 || hour > 23) return null;
  }

  return hour * 60 + min;
}

function parseTimeBlockCandidate(
  body: string,
): {
  startMinutes: number;
  endMinutes: number;
  startLabel: string;
  endLabel: string;
  title: string;
  tags: string[];
  explicitDate: string | null;
} | null {
  const match = TIME_BLOCK_BODY_RE.exec(body.trim());
  if (!match) return null;

  const [, sh, sm, sampm, eh, em, eampm, rawRest] = match;
  // Require at least one explicit time marker (:MM or am/pm) on the end and overall
  // so plain number ranges like "1-2: item" are never mistaken for time blocks.
  const startHasMarker = sm !== undefined || sampm !== undefined;
  const endHasMarker = em !== undefined || eampm !== undefined;
  if (!endHasMarker) return null;
  if (!startHasMarker && !eampm) return null;

  // Inherit end am/pm when writing shorthand like "9-10am"
  const effectiveStartAmPm = sampm ?? (!startHasMarker && eampm ? eampm : undefined);
  const startMinutes = parseClockMinutes(sh, sm, effectiveStartAmPm, false);
  const endMinutes = parseClockMinutes(eh, em, eampm, true);
  if (startMinutes === null || endMinutes === null || endMinutes <= startMinutes) {
    return null;
  }

  const cleanForTokens = stripInlineCode(rawRest);
  let explicitDate: string | null = null;
  if (cleanForTokens.includes('@')) {
    TASK_DATE_RE.lastIndex = 0;
    const dm = TASK_DATE_RE.exec(cleanForTokens);
    if (dm && isValidPlainDate(dm[1])) {
      explicitDate = dm[1];
    }
  }

  const tags = extractInlineTags(cleanForTokens);
  const title = rawRest
    .replace(/(?:^|[\s([{"'])@\d{4}-\d{2}-\d{2}(?!\.\.)(?=$|[\s.,;:!?)\]}"'])/g, ' ')
    .replace(/(?:^|[\s([{"'])#[\p{L}\p{N}_][\p{L}\p{N}_\-/]*/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!title) return null;

  return {
    startMinutes,
    endMinutes,
    startLabel: formatMinutesHHMM(startMinutes),
    endLabel: formatMinutesHHMM(endMinutes),
    title,
    tags,
    explicitDate,
  };
}

function statusFromBracket(ch: string): TaskStatus {
  if (ch === 'x' || ch === 'X') return 'done';
  if (ch === '/') return 'in-progress';
  if (ch === '!') return 'blocked';
  return 'open';
}

export function bracketFromStatus(status: TaskStatus): string {
  switch (status) {
    case 'done':
      return '[x]';
    case 'in-progress':
      return '[/]';
    case 'blocked':
      return '[!]';
    case 'open':
    default:
      return '[ ]';
  }
}

function normalizeHeaderKey(raw: string): string {
  return raw
    .replace(/[*_`~]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

function splitMarkdownTableRow(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return null;
  let inner = trimmed;
  if (inner.startsWith('|')) inner = inner.slice(1);
  if (inner.endsWith('|')) inner = inner.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  let escaped = false;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (escaped) {
      cur += ch;
      escaped = false;
    } else if (ch === '\\') {
      escaped = true;
    } else if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells.length >= 2 ? cells : null;
}

function isTableSeparatorRow(line: string, expectedCols: number): boolean {
  const cells = splitMarkdownTableRow(line);
  if (!cells || cells.length !== expectedCols) return false;
  return cells.every((c) => TABLE_SEP_CELL_RE.test(c.trim()));
}

/**
 * Find the index of the first ` :: ` delimiter outside inline code spans.
 */
function findCardSeparatorIndex(line: string): number {
  let inCode = false;
  for (let i = 0; i < line.length - 3; i++) {
    const ch = line[i];
    if (ch === '`') {
      inCode = !inCode;
      continue;
    }
    if (!inCode && line.slice(i, i + 4) === ' :: ') {
      return i;
    }
  }
  return -1;
}

function cleanCardFrontLine(raw: string): string {
  return raw.replace(/^[ \t]*(?:[-*+]|\d+\.)[ \t]+/, '').trim();
}

function cleanTableCellLabel(raw: string): string {
  return raw
    .replace(/^[•●▪▫🔴🟠🟡🟢🔵🟣⚫⚪◆◇\-–—\s]+/u, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractInlineTags(cleanedLine: string): string[] {
  const tags: string[] = [];
  INLINE_TAG_RE.lastIndex = 0;
  for (const m of cleanedLine.matchAll(INLINE_TAG_RE)) {
    const t = m[1].replace(/\/+$/, '');
    if (t && !/^\d+$/.test(t) && !/^[0-9a-f]{3}([0-9a-f]{3})?([0-9a-f]{2})?$/i.test(t)) {
      tags.push(t);
    }
  }
  return tags;
}

function formatDeckTitle(deckTag: string, singleNoteTitle?: string): string {
  if (singleNoteTitle) return singleNoteTitle;
  const sub = deckTag.replace(/^cards\/?/i, '');
  if (!sub) return 'Flashcards';
  return sub
    .split(/[/\-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function extractNoteTokens(note: Note): NoteTokens {
  const isCanvas = isCanvasFile(note.name);
  const content = isCanvas ? getCanvasPlainText(note.content) : note.content;

  const projectTags = note.tags.filter((t) => PROJECT_TAG_RE.test(t));
  const isProject = projectTags.length > 0;
  const primaryProjectTag = projectTags[0];

  const cardsTags = note.tags.filter((t) => CARDS_TAG_RE.test(t));
  const hasCardsTag = cardsTags.length > 0;

  const dailyDateSet = new Set<string>();
  const fileDailyMatch = DAILY_FILENAME_RE.exec(note.name);
  if (fileDailyMatch && isValidPlainDate(fileDailyMatch[1])) {
    dailyDateSet.add(fileDailyMatch[1]);
  }
  for (const tag of note.tags) {
    const tagMatch = DAILY_TAG_RE.exec(tag);
    if (tagMatch && isValidPlainDate(tagMatch[1])) {
      dailyDateSet.add(tagMatch[1]);
    }
  }

  const tasks: IndexedTask[] = [];
  const spans: CalendarSpan[] = [];
  const targetMarkers: TargetDateMarker[] = [];
  const timeBlocks: TimeBlock[] = [];
  const flashcards: FlashcardItem[] = [];
  const dailyDatesList = Array.from(dailyDateSet).sort();
  let projectTargetDate: string | null = null;
  let activeMilestone: ProjectSummary['activeMilestone'] = null;

  const lines = content.split(/\r?\n/);

  // Determine optional leading YAML frontmatter line range
  let startIdx = 0;
  if (lines[0]?.trim() === '---') {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === '---') {
        startIdx = i + 1;
        break;
      }
    }
  }

  // Track which lines are inside fenced code blocks or consumed by tables
  const inFence = new Uint8Array(lines.length);
  const consumedByTable = new Uint8Array(lines.length);
  let activeFenceChar = '';
  let activeFenceLen = 0;

  for (let i = startIdx; i < lines.length; i++) {
    const m = FENCE_OPEN_RE.exec(lines[i]);
    if (!activeFenceChar) {
      if (m && !(m[1][0] === '`' && lines[i].slice(m[0].length).includes('`'))) {
        activeFenceChar = m[1][0];
        activeFenceLen = m[1].length;
        inFence[i] = 1;
      }
    } else {
      inFence[i] = 1;
      const trimmed = lines[i].trim();
      if (trimmed.startsWith(activeFenceChar.repeat(activeFenceLen)) && /^(`+|~+)$/.test(trimmed)) {
        activeFenceChar = '';
        activeFenceLen = 0;
      }
    }
  }

  // Track current #cards/<deck> tag per line for mixed notes
  const lineDeckTag: string[] = new Array<string>(lines.length).fill(cardsTags[0] ?? 'cards');
  if (hasCardsTag) {
    let currentDeck = cardsTags[0];
    for (let i = startIdx; i < lines.length; i++) {
      if (!inFence[i] && lines[i].includes('#')) {
        const cleaned = stripInlineCode(lines[i]);
        const tagsOnLine = extractInlineTags(cleaned);
        const foundCardTag = tagsOnLine.find((t) => CARDS_TAG_RE.test(t));
        if (foundCardTag) {
          currentDeck = foundCardTag;
        }
      }
      lineDeckTag[i] = currentDeck;
    }
  }

  // Pass 1: Tables (calendar span tables & 2-column flashcard tables)
  for (let i = startIdx; i < lines.length - 1; i++) {
    if (inFence[i] || inFence[i + 1]) continue;
    const headerCells = splitMarkdownTableRow(lines[i]);
    if (!headerCells) continue;
    if (!isTableSeparatorRow(lines[i + 1], headerCells.length)) continue;

    consumedByTable[i] = 1;
    consumedByTable[i + 1] = 1;

    const normHeaders = headerCells.map(normalizeHeaderKey);
    const startCol = normHeaders.findIndex((h) =>
      ['startdate', 'start', 'fromdate', 'begindate', 'begin'].includes(h),
    );
    const endCol = normHeaders.findIndex((h) =>
      ['targetdate', 'enddate', 'end', 'duedate', 'due', 'target', 'finishdate', 'todate'].includes(h),
    );
    const statusCol = normHeaders.findIndex((h) => ['status', 'state', 'stage'].includes(h));
    const labelCol = normHeaders.findIndex(
      (_h, idx) => idx !== startCol && idx !== endCol && idx !== statusCol,
    );

    const isSpanTable = startCol !== -1 && endCol !== -1 && startCol !== endCol;
    const isCardTable = hasCardsTag && !isSpanTable && headerCells.length === 2;

    let rowIdx = i + 2;
    while (rowIdx < lines.length && !inFence[rowIdx]) {
      const rowCells = splitMarkdownTableRow(lines[rowIdx]);
      if (!rowCells || rowCells.length < 2) break;
      consumedByTable[rowIdx] = 1;

      if (isSpanTable && rowCells.length > Math.max(startCol, endCol)) {
        const startMatch = DATE_EXTRACT_RE.exec(rowCells[startCol] ?? '');
        const endMatch = DATE_EXTRACT_RE.exec(rowCells[endCol] ?? '');
        if (
          startMatch &&
          endMatch &&
          isValidPlainDate(startMatch[1]) &&
          isValidPlainDate(endMatch[1])
        ) {
          let sDate = startMatch[1];
          let eDate = endMatch[1];
          if (comparePlainDates(sDate, eDate) > 0) {
            [sDate, eDate] = [eDate, sDate];
          }
          const rawLabel = labelCol !== -1 ? rowCells[labelCol] : note.title;
          const label = cleanTableCellLabel(rawLabel) || note.title;
          const status = statusCol !== -1 ? (rowCells[statusCol] ?? '').trim() : undefined;

          spans.push({
            id: `span:${note.pathLower}:${rowIdx + 1}`,
            label,
            startDate: sDate,
            endDate: eDate,
            status: status || undefined,
            notePathLower: note.pathLower,
            notePathDisplay: note.pathDisplay,
            noteTitle: note.title,
            noteName: note.name,
            lineNumber: rowIdx + 1,
            sourceTag: primaryProjectTag,
            sourceKind: 'table',
          });

          targetMarkers.push({
            id: `target:span:${note.pathLower}:${rowIdx + 1}`,
            label: `${label} target date`,
            date: eDate,
            notePathLower: note.pathLower,
            notePathDisplay: note.pathDisplay,
            noteTitle: note.title,
            lineNumber: rowIdx + 1,
            kind: 'span',
          });

          if (
            !activeMilestone &&
            status &&
            /in\s*progress|active|current|doing/i.test(status)
          ) {
            activeMilestone = {
              label,
              status,
              targetDate: eDate,
            };
          }
        }
      } else if (isCardTable) {
        const front = (rowCells[0] ?? '').trim();
        const back = (rowCells[1] ?? '').trim();
        if (front && back) {
          flashcards.push({
            id: `card:${note.pathLower}:${rowIdx + 1}`,
            deckTag: lineDeckTag[rowIdx] || cardsTags[0],
            front,
            back,
            notePathLower: note.pathLower,
            notePathDisplay: note.pathDisplay,
            noteTitle: note.title,
            noteName: note.name,
            lineNumber: rowIdx + 1,
            kind: 'table',
          });
        }
      }

      rowIdx++;
    }
    i = rowIdx - 1;
  }

  // Pass 2: Line-by-line scan for tasks, @due:YYYY-MM-DD, @YYYY-MM-DD..YYYY-MM-DD, single-line cards
  const consumedByCard = new Uint8Array(lines.length);

  for (let i = startIdx; i < lines.length; i++) {
    if (inFence[i] || consumedByTable[i]) continue;
    const rawLine = lines[i];
    const cleanForTokens = stripInlineCode(rawLine);

    // @due:YYYY-MM-DD (note-level project target date)
    if (cleanForTokens.includes('@due:')) {
      DUE_TOKEN_RE.lastIndex = 0;
      for (const m of cleanForTokens.matchAll(DUE_TOKEN_RE)) {
        if (isValidPlainDate(m[1])) {
          if (!projectTargetDate) {
            projectTargetDate = m[1];
          }
          targetMarkers.push({
            id: `target:due:${note.pathLower}:${i + 1}`,
            label: `${note.title} target date`,
            date: m[1],
            notePathLower: note.pathLower,
            notePathDisplay: note.pathDisplay,
            noteTitle: note.title,
            lineNumber: i + 1,
            kind: 'project',
          });
        }
      }
    }

    // @YYYY-MM-DD..YYYY-MM-DD inline calendar span
    if (cleanForTokens.includes('..') && cleanForTokens.includes('@')) {
      SPAN_TOKEN_RE.lastIndex = 0;
      for (const m of cleanForTokens.matchAll(SPAN_TOKEN_RE)) {
        if (isValidPlainDate(m[1]) && isValidPlainDate(m[2])) {
          let sDate = m[1];
          let eDate = m[2];
          if (comparePlainDates(sDate, eDate) > 0) {
            [sDate, eDate] = [eDate, sDate];
          }
          // Derive label from line text if meaningful, else note title
          const stripped = cleanForTokens
            .replace(SPAN_TOKEN_RE, ' ')
            .replace(DUE_TOKEN_RE, ' ')
            .replace(INLINE_TAG_RE, ' ')
            .replace(/\uFFFC/g, '')
            .replace(/^[ \t]*(?:[-*+]|\d+\.|#{1,6})[ \t]+/, '')
            .replace(/\s+/g, ' ')
            .trim();
          const label = stripped.length >= 2 ? stripped : note.title;
          spans.push({
            id: `span:${note.pathLower}:${i + 1}`,
            label,
            startDate: sDate,
            endDate: eDate,
            notePathLower: note.pathLower,
            notePathDisplay: note.pathDisplay,
            noteTitle: note.title,
            noteName: note.name,
            lineNumber: i + 1,
            sourceTag: primaryProjectTag,
            sourceKind: 'token',
          });
        }
      }
    }

    // Tasks: - [ ] / - [/] / - [!] / - [x]
    const taskMatch = TASK_LINE_RE.exec(rawLine);
    if (taskMatch && !isCanvas) {
      const status = statusFromBracket(taskMatch[2]);
      const taskBody = (taskMatch[3] ?? '').trim();
      const bodyCleanForTokens = stripInlineCode(taskBody);

      let dueDate: string | null = null;
      if (bodyCleanForTokens.includes('@')) {
        TASK_DATE_RE.lastIndex = 0;
        const dm = TASK_DATE_RE.exec(bodyCleanForTokens);
        if (dm && isValidPlainDate(dm[1])) {
          dueDate = dm[1];
        }
      }

      const taskTags = extractInlineTags(bodyCleanForTokens);
      const cleanText = taskBody
        .replace(/(?:^|[\s([{"'])@\d{4}-\d{2}-\d{2}(?!\.\.)(?=$|[\s.,;:!?)\]}"'])/g, ' ')
        .replace(/(?:^|[\s([{"'])#[\p{L}\p{N}_][\p{L}\p{N}_\-/]*/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      tasks.push({
        id: `task:${note.pathLower}:${i + 1}`,
        notePathLower: note.pathLower,
        notePathDisplay: note.pathDisplay,
        noteTitle: note.title,
        noteName: note.name,
        lineNumber: i + 1,
        status,
        rawText: taskBody,
        cleanText: cleanText || taskBody,
        tags: taskTags,
        dueDate,
        isProjectNote: isProject,
      });

      if (dailyDatesList.length > 0 || taskBody.includes('@')) {
        const tb = parseTimeBlockCandidate(taskBody);
        if (tb) {
          const targetDates = tb.explicitDate ? [tb.explicitDate] : dailyDatesList;
          for (const d of targetDates) {
            timeBlocks.push({
              id: `tb:${note.pathLower}:${i + 1}:${d}`,
              date: d,
              startMinutes: tb.startMinutes,
              endMinutes: tb.endMinutes,
              startLabel: tb.startLabel,
              endLabel: tb.endLabel,
              title: tb.title,
              tags: tb.tags,
              status,
              notePathLower: note.pathLower,
              notePathDisplay: note.pathDisplay,
              noteTitle: note.title,
              noteName: note.name,
              lineNumber: i + 1,
            });
          }
        }
      }
      continue;
    }

    // Plain or bulleted time block line, e.g. "08:00-09:00: Commute" or "- 08:00-09:00: Commute"
    if (!isCanvas && (dailyDatesList.length > 0 || rawLine.includes('@')) && !HEADING_RE.test(rawLine)) {
      const strippedBullet = rawLine.replace(/^[ \t]*(?:[-*+]|\d+\.)[ \t]+/, '').trim();
      if (strippedBullet.length >= 7 && /\d/.test(strippedBullet[0])) {
        const tb = parseTimeBlockCandidate(strippedBullet);
        if (tb) {
          const targetDates = tb.explicitDate ? [tb.explicitDate] : dailyDatesList;
          for (const d of targetDates) {
            timeBlocks.push({
              id: `tb:${note.pathLower}:${i + 1}:${d}`,
              date: d,
              startMinutes: tb.startMinutes,
              endMinutes: tb.endMinutes,
              startLabel: tb.startLabel,
              endLabel: tb.endLabel,
              title: tb.title,
              tags: tb.tags,
              status: null,
              notePathLower: note.pathLower,
              notePathDisplay: note.pathDisplay,
              noteTitle: note.title,
              noteName: note.name,
              lineNumber: i + 1,
            });
          }
        }
      }
    }

    // Single-line flashcard: Front :: Back (in a #cards note)
    if (hasCardsTag && rawLine.includes(' :: ')) {
      const sepIdx = findCardSeparatorIndex(rawLine);
      if (sepIdx !== -1) {
        const front = cleanCardFrontLine(rawLine.slice(0, sepIdx));
        const back = rawLine.slice(sepIdx + 4).trim();
        if (front && back) {
          consumedByCard[i] = 1;
          flashcards.push({
            id: `card:${note.pathLower}:${i + 1}`,
            deckTag: lineDeckTag[i] || cardsTags[0],
            front,
            back,
            notePathLower: note.pathLower,
            notePathDisplay: note.pathDisplay,
            noteTitle: note.title,
            noteName: note.name,
            lineNumber: i + 1,
            kind: 'single',
          });
        }
      }
    }
  }

  // Pass 3: Multi-line flashcards delimited by `?` on its own line (in a #cards note)
  if (hasCardsTag) {
    const isBoundaryLine = (idx: number): boolean => {
      if (idx < startIdx || idx >= lines.length) return true;
      if (inFence[idx] || consumedByTable[idx] || consumedByCard[idx]) return true;
      const t = lines[idx].trim();
      if (!t) return true;
      if (t === '?') return true;
      if (HEADING_RE.test(lines[idx]) || HR_RE.test(lines[idx]) || TAG_ONLY_LINE_RE.test(lines[idx])) {
        return true;
      }
      return false;
    };

    for (let i = startIdx; i < lines.length; i++) {
      if (inFence[i] || consumedByTable[i] || consumedByCard[i]) continue;
      if (lines[i].trim() !== '?') continue;

      // Walk backwards to collect Front lines
      const frontLines: string[] = [];
      let fIdx = i - 1;
      while (fIdx >= startIdx && !isBoundaryLine(fIdx)) {
        frontLines.unshift(lines[fIdx]);
        fIdx--;
      }

      // Walk forwards to collect Back lines
      const backLines: string[] = [];
      let bIdx = i + 1;
      while (bIdx < lines.length && !isBoundaryLine(bIdx)) {
        backLines.push(lines[bIdx]);
        bIdx++;
      }

      const front = frontLines.join('\n').trim();
      const back = backLines.join('\n').trim();
      if (front && back) {
        const startLineNum = fIdx + 2; // 1-based start of front
        for (let k = fIdx + 1; k < bIdx; k++) {
          consumedByCard[k] = 1;
        }
        flashcards.push({
          id: `card:${note.pathLower}:${startLineNum}`,
          deckTag: lineDeckTag[i] || cardsTags[0],
          front,
          back,
          notePathLower: note.pathLower,
          notePathDisplay: note.pathDisplay,
          noteTitle: note.title,
          noteName: note.name,
          lineNumber: startLineNum,
          kind: 'multiline',
        });
      }
    }
  }

  // Keep flashcards ordered by line number in the note
  flashcards.sort((a, b) => a.lineNumber - b.lineNumber);

  return {
    isProject,
    projectTags,
    projectTargetDate,
    dailyDates: dailyDatesList,
    tasks,
    spans,
    targetMarkers,
    timeBlocks,
    flashcards,
    activeMilestone,
  };
}

/**
 * Group extracted flashcards across all notes into decks by `#cards/<deck-name>`.
 */
export function buildFlashcardDecks(
  allCards: FlashcardItem[],
  noteTitleByPath: Map<string, string>,
): FlashcardDeck[] {
  const byTag = new Map<
    string,
    { deckTag: string; cards: FlashcardItem[]; notePaths: Set<string> }
  >();

  for (const card of allCards) {
    const key = card.deckTag.toLowerCase();
    let bucket = byTag.get(key);
    if (!bucket) {
      bucket = { deckTag: card.deckTag, cards: [], notePaths: new Set() };
      byTag.set(key, bucket);
    }
    bucket.cards.push(card);
    bucket.notePaths.add(card.notePathLower);
  }

  const decks: FlashcardDeck[] = [];
  for (const [key, bucket] of byTag.entries()) {
    const paths = Array.from(bucket.notePaths);
    const singleTitle = paths.length === 1 ? noteTitleByPath.get(paths[0]) : undefined;
    decks.push({
      id: key,
      deckTag: bucket.deckTag,
      title: formatDeckTitle(bucket.deckTag, singleTitle),
      cards: bucket.cards,
      sourceNotePaths: paths,
    });
  }

  return decks.sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * Update a task checkbox marker at the given 1-based line number in a note's Markdown content.
 * Preserves original line endings (\r\n or \n).
 */
export function updateTaskStatusInContent(
  content: string,
  lineNumber: number,
  nextStatus: TaskStatus,
): string | null {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  const idx = lineNumber - 1;
  if (idx < 0 || idx >= lines.length) return null;

  const line = lines[idx];
  const m = TASK_LINE_RE.exec(line);
  if (!m) return null;

  const prefix = m[1];
  const rest = line.slice(prefix.length + 3);
  lines[idx] = `${prefix}${bracketFromStatus(nextStatus)}${rest}`;
  return lines.join(eol);
}

/**
 * Update a dated task line's title, due date (@YYYY-MM-DD), and optional status
 * in place while preserving indentation, list marker, and inline #tags.
 */
export function updateTaskLineInContent(
  content: string,
  lineNumber: number,
  patch: { title?: string; dueDate?: string; status?: TaskStatus },
): string | null {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  const idx = lineNumber - 1;
  if (idx < 0 || idx >= lines.length) return null;

  const line = lines[idx];
  const m = TASK_LINE_RE.exec(line);
  if (!m) return null;

  const prefix = m[1];
  const currentStatus = statusFromBracket(m[2]);
  const nextStatus = patch.status ?? currentStatus;
  const rawBody = (m[3] ?? '').trim();

  const existingTags = extractInlineTags(stripInlineCode(rawBody));
  const tagSuffix = existingTags.length > 0 ? ` ${existingTags.map((t) => `#${t}`).join(' ')}` : '';

  let nextDueDate = patch.dueDate;
  if (!nextDueDate) {
    TASK_DATE_RE.lastIndex = 0;
    const dm = TASK_DATE_RE.exec(stripInlineCode(rawBody));
    if (dm && isValidPlainDate(dm[1])) {
      nextDueDate = dm[1];
    }
  }

  let nextTitle = patch.title?.trim();
  if (!nextTitle) {
    nextTitle = rawBody
      .replace(/(?:^|[\s([{"'])@\d{4}-\d{2}-\d{2}(?!\.\.)(?=$|[\s.,;:!?)\]}"'])/g, ' ')
      .replace(/(?:^|[\s([{"'])#[\p{L}\p{N}_][\p{L}\p{N}_\-/]*/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const datePart = nextDueDate ? ` @${nextDueDate}` : '';
  const updatedLine = `${prefix}${bracketFromStatus(nextStatus)} ${nextTitle}${datePart}${tagSuffix}`.replace(/\s+$/, '');
  if (updatedLine === line) return null;

  lines[idx] = updatedLine;
  return lines.join(eol);
}

/**
 * Update a time block line's start/end time, title, and optional explicit @YYYY-MM-DD date
 * in place while preserving leading list markers, task checkbox, and inline #tags.
 */
export function updateTimeBlockLineInContent(
  content: string,
  lineNumber: number,
  patch: {
    startLabel: string;
    endLabel: string;
    title: string;
    date?: string;
    noteDailyDate?: string | null;
  },
): string | null {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  const idx = lineNumber - 1;
  if (idx < 0 || idx >= lines.length) return null;

  const line = lines[idx];
  let leading = '';
  let body = line;

  const taskMatch = TASK_LINE_RE.exec(line);
  if (taskMatch) {
    leading = `${taskMatch[1]}[${taskMatch[2]}] `;
    body = (taskMatch[3] ?? '').trim();
  } else {
    const listMatch = /^([ \t]*(?:[-*+]|\d+\.)[ \t]+)(.*)$/.exec(line);
    if (listMatch) {
      leading = listMatch[1];
      body = listMatch[2].trim();
    } else {
      const indentMatch = /^([ \t]*)(.*)$/.exec(line);
      leading = indentMatch ? indentMatch[1] : '';
      body = indentMatch ? indentMatch[2].trim() : line.trim();
    }
  }

  const parsed = parseTimeBlockCandidate(body);
  if (!parsed) return null;

  const tagSuffix = parsed.tags.length > 0 ? ` ${parsed.tags.map((t) => `#${t}`).join(' ')}` : '';
  const cleanTitle = patch.title.trim() || parsed.title;

  let datePart = '';
  if (patch.date) {
    if (!patch.noteDailyDate || patch.date !== patch.noteDailyDate) {
      datePart = ` @${patch.date}`;
    }
  } else if (parsed.explicitDate) {
    datePart = ` @${parsed.explicitDate}`;
  }

  const updatedLine = `${leading}${patch.startLabel}-${patch.endLabel}: ${cleanTitle}${datePart}${tagSuffix}`.replace(/\s+$/, '');
  if (updatedLine === line) return null;

  lines[idx] = updatedLine;
  return lines.join(eol);
}

/**
 * Update a multi-day span token (`@YYYY-MM-DD..YYYY-MM-DD`) at the given 1-based line number.
 */
export function updateSpanLineInContent(
  content: string,
  lineNumber: number,
  patch: { startDate: string; endDate: string },
): string | null {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  const idx = lineNumber - 1;
  if (idx < 0 || idx >= lines.length) return null;

  const line = lines[idx];
  const replaced = line.replace(
    /@\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2}/,
    `@${patch.startDate}..${patch.endDate}`,
  );
  if (replaced === line) return null;

  lines[idx] = replaced;
  return lines.join(eol);
}
