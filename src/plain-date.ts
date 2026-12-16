/**
 * Location-agnostic YYYY-MM-DD calendar date helpers.
 * Uses native Temporal.PlainDate when available and pure integer Gregorian math
 * as a zero-dependency fallback so calendar dates never drift across time zones.
 */

export interface PlainDateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

interface TemporalLikePlainDate {
  year: number;
  month: number;
  day: number;
  dayOfWeek: number; // 1=Mon..7=Sun
  daysInMonth: number;
  add(duration: { days?: number; months?: number }): TemporalLikePlainDate;
  toString(): string;
}

interface TemporalLikeGlobal {
  PlainDate: {
    from(input: string | { year: number; month: number; day: number }): TemporalLikePlainDate;
  };
  Now: {
    plainDateISO(): TemporalLikePlainDate;
  };
}

function getNativeTemporal(): TemporalLikeGlobal | null {
  const t = (globalThis as { Temporal?: TemporalLikeGlobal }).Temporal;
  if (t && typeof t.PlainDate?.from === 'function' && typeof t.Now?.plainDateISO === 'function') {
    return t;
  }
  return null;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY_FULL = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
}

export function parsePlainDate(iso: string): PlainDateParts | null {
  const m = ISO_DATE_RE.exec(iso.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

export function isValidPlainDate(iso: string): boolean {
  return parsePlainDate(iso) !== null;
}

export function formatPlainDate(parts: PlainDateParts): string {
  const y = String(parts.year).padStart(4, '0');
  const m = String(parts.month).padStart(2, '0');
  const d = String(parts.day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayPlainDate(): string {
  const temporal = getNativeTemporal();
  if (temporal) {
    return temporal.Now.plainDateISO().toString();
  }
  const now = new Date();
  return formatPlainDate({
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  });
}

// Howard Hinnant's civil-to-days algorithm (pure integer, no Date/TZ drift)
function civilToDays(year: number, month: number, day: number): number {
  const y = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(y >= 0 ? y / 400 : (y - 399) / 400);
  const yoe = y - era * 400;
  const mAdj = month + (month > 2 ? -3 : 9);
  const doy = Math.floor((153 * mAdj + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function daysToCivil(z: number): PlainDateParts {
  const shifted = z + 719468;
  const era = Math.floor(shifted >= 0 ? shifted / 146097 : (shifted - 146096) / 146097);
  const doe = shifted - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp + (mp < 10 ? 3 : -9);
  const year = y + (month <= 2 ? 1 : 0);
  return { year, month, day };
}

export function addDays(iso: string, deltaDays: number): string {
  const temporal = getNativeTemporal();
  if (temporal) {
    try {
      return temporal.PlainDate.from(iso).add({ days: deltaDays }).toString();
    } catch {
      // fall through
    }
  }
  const parts = parsePlainDate(iso);
  if (!parts) return iso;
  return formatPlainDate(daysToCivil(civilToDays(parts.year, parts.month, parts.day) + deltaDays));
}

export function addMonths(year: number, month: number, deltaMonths: number): { year: number; month: number } {
  const total = year * 12 + (month - 1) + deltaMonths;
  const nextYear = Math.floor(total / 12);
  const nextMonth = ((total % 12) + 12) % 12 + 1;
  return { year: nextYear, month: nextMonth };
}

/**
 * Day of week: 0 = Sunday .. 6 = Saturday
 */
export function dayOfWeek(iso: string): number {
  const temporal = getNativeTemporal();
  if (temporal) {
    try {
      const dow = temporal.PlainDate.from(iso).dayOfWeek; // 1=Mon..7=Sun
      return dow === 7 ? 0 : dow;
    } catch {
      // fall through
    }
  }
  const parts = parsePlainDate(iso);
  if (!parts) return 0;
  // 1970-01-01 was Thursday (4)
  const d = civilToDays(parts.year, parts.month, parts.day);
  return ((d + 4) % 7 + 7) % 7;
}

export function diffDays(startIso: string, endIso: string): number {
  const a = parsePlainDate(startIso);
  const b = parsePlainDate(endIso);
  if (!a || !b) return 0;
  return civilToDays(b.year, b.month, b.day) - civilToDays(a.year, a.month, a.day);
}

export function comparePlainDates(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function formatMonthYear(year: number, month: number): string {
  return `${MONTH_NAMES[month - 1] ?? ''} ${year}`;
}

export function formatShortDate(iso: string): string {
  const p = parsePlainDate(iso);
  if (!p) return iso;
  return `${MONTH_SHORT[p.month - 1]} ${p.day}`;
}

export function formatWeekdayShortDate(iso: string, todayIso = todayPlainDate()): string {
  const short = formatShortDate(iso);
  if (iso === todayIso) return `Today · ${short}`;
  const tomorrow = addDays(todayIso, 1);
  if (iso === tomorrow) return `Tomorrow · ${short}`;
  const yesterday = addDays(todayIso, -1);
  if (iso === yesterday) return `Yesterday · ${short}`;
  const dow = dayOfWeek(iso);
  return `${WEEKDAY_SHORT[dow]} · ${short}`;
}

export function formatFullDate(iso: string): string {
  const p = parsePlainDate(iso);
  if (!p) return iso;
  const dow = dayOfWeek(iso);
  return `${WEEKDAY_FULL[dow]}, ${MONTH_NAMES[p.month - 1]} ${p.day}, ${p.year}`;
}

export function formatRangeShort(startIso: string, endIso: string): string {
  const a = parsePlainDate(startIso);
  const b = parsePlainDate(endIso);
  if (!a || !b) return `${startIso} – ${endIso}`;
  if (a.year === b.year) {
    return `${MONTH_SHORT[a.month - 1]} ${a.day} – ${MONTH_SHORT[b.month - 1]} ${b.day}`;
  }
  return `${MONTH_SHORT[a.month - 1]} ${a.day}, ${a.year} – ${MONTH_SHORT[b.month - 1]} ${b.day}, ${b.year}`;
}

/**
 * Build Sun–Sat week rows of YYYY-MM-DD strings covering the given month.
 */
export function buildMonthGrid(year: number, month: number): string[][] {
  const firstIso = formatPlainDate({ year, month, day: 1 });
  const totalDays = daysInMonth(year, month);
  const startOffset = dayOfWeek(firstIso); // 0=Sun..6=Sat
  const gridStart = addDays(firstIso, -startOffset);
  const totalCells = Math.ceil((startOffset + totalDays) / 7) * 7;
  const weeks: string[][] = [];
  for (let i = 0; i < totalCells; i += 7) {
    const week: string[] = [];
    for (let d = 0; d < 7; d++) {
      week.push(addDays(gridStart, i + d));
    }
    weeks.push(week);
  }
  return weeks;
}
