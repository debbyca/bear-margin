/**
 * RFC 4180 CSV parser/serializer, column type inference, and safe spreadsheet
 * formula evaluator (no eval/Function).
 */

export type ColumnType =
  | 'text'
  | 'number'
  | 'checkmark'
  | 'date'
  | 'single-select'
  | 'multi-select';

export type ColumnSummaryKind = 'none' | 'sum' | 'avg' | 'min' | 'max' | 'count' | 'checked';

export interface ColumnMeta {
  type?: ColumnType;
  options?: string[];
  optionColors?: Record<string, string>;
  width?: number;
  summary?: ColumnSummaryKind;
}

export interface SheetSchema {
  columns: Record<string, ColumnMeta>; // keyed by column index string or header
  wrap?: boolean;
}

export type CellValue =
  | { kind: 'empty' }
  | { kind: 'number'; value: number }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'string'; value: string }
  | { kind: 'error'; code: string };

export interface EvaluatedCell {
  raw: string;
  isFormula: boolean;
  value: CellValue;
  display: string;
}

// ---------------------------------------------------------------------------
// RFC 4180 CSV Parsing & Serialization
// ---------------------------------------------------------------------------

export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  if (text.length === 0) return [['']];

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < text.length && text[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i++;
        }
      } else {
        field += ch;
        i++;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      i++;
    } else if (ch === ',') {
      row.push(field);
      field = '';
      i++;
    } else if (ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (i + 1 < text.length && text[i + 1] === '\n') {
        i += 2;
      } else {
        i++;
      }
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else {
      field += ch;
      i++;
    }
  }

  // Push trailing field/row unless the file ended cleanly with a newline and empty tail
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  if (rows.length === 0) return [['']];

  // Normalize column count across all rows
  let maxCols = 1;
  for (const r of rows) {
    if (r.length > maxCols) maxCols = r.length;
  }
  for (const r of rows) {
    while (r.length < maxCols) r.push('');
  }
  return rows;
}

export function serializeCsv(rows: string[][]): string {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const str = cell ?? '';
          if (/[",\r\n]/.test(str)) {
            return `"${str.replace(/"/g, '""')}"`;
          }
          return str;
        })
        .join(','),
    )
    .join('\n');
}

export function getCsvCounts(content: string): { rows: number; cols: number; formulas: number } {
  const grid = parseCsv(content);
  const cols = grid[0]?.length ?? 0;
  const dataRows = Math.max(0, grid.length - 1);
  let formulas = 0;
  for (let r = 0; r < grid.length; r++) {
    for (let c = 0; c < grid[r].length; c++) {
      if (grid[r][c].trimStart().startsWith('=')) formulas++;
    }
  }
  return { rows: dataRows, cols, formulas };
}

// ---------------------------------------------------------------------------
// Column Letters & Cell References
// ---------------------------------------------------------------------------

export function colIndexToLetter(index: number): string {
  let n = index;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

export function letterToColIndex(letters: string): number {
  const upper = letters.toUpperCase();
  let col = 0;
  for (let i = 0; i < upper.length; i++) {
    const code = upper.charCodeAt(i);
    if (code < 65 || code > 90) return -1;
    col = col * 26 + (code - 64);
  }
  return col - 1;
}

const CELL_REF_RE = /^\$?([A-Za-z]+)\$?(\d+)$/;

export function parseCellRef(ref: string): { col: number; row: number } | null {
  const m = CELL_REF_RE.exec(ref.trim());
  if (!m) return null;
  const col = letterToColIndex(m[1]);
  const row = parseInt(m[2], 10) - 1;
  if (col < 0 || row < 0 || !Number.isFinite(row)) return null;
  return { col, row };
}

export function formatCellRef(col: number, row: number): string {
  return `${colIndexToLetter(col)}${row + 1}`;
}

// ---------------------------------------------------------------------------
// Value Parsing & Type Inference
// ---------------------------------------------------------------------------

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CHECKMARK_TRUE_SET = new Set(['true', '[x]', 'x', '✓', '✔', '☑']);
const CHECKMARK_FALSE_SET = new Set(['false', '[ ]', '☐']);

export function isCheckmarkLiteral(raw: string): boolean {
  const lower = raw.trim().toLowerCase();
  return CHECKMARK_TRUE_SET.has(lower) || CHECKMARK_FALSE_SET.has(lower);
}

export function parseCheckmarkValue(raw: string): boolean {
  const lower = raw.trim().toLowerCase();
  return CHECKMARK_TRUE_SET.has(lower) || lower === 'yes' || lower === '1';
}

export function isIsoDateLiteral(raw: string): boolean {
  const trimmed = raw.trim();
  if (!ISO_DATE_RE.test(trimmed)) return false;
  const [y, m, d] = trimmed.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function parseNumericValue(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Allow optional leading currency symbol and thousands commas
  const cleaned = trimmed.replace(/^[$€£¥]/, '').replace(/,/g, '');
  if (!cleaned) return null;
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return '#NUM!';
  // Round floating point artifacts like 0.1 + 0.2 = 0.30000000000000004
  const rounded = Math.abs(n) < 1e-12 ? 0 : Number(n.toPrecision(12));
  if (Number.isInteger(rounded)) return String(rounded);
  return String(rounded);
}

export function parseMultiChoices(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  return trimmed
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function serializeMultiChoices(choices: string[]): string {
  return choices
    .map((s) => s.trim())
    .filter(Boolean)
    .join('; ');
}

export function inferColumnType(rows: string[][], colIdx: number): ColumnType {
  const values: string[] = [];
  for (let r = 1; r < rows.length; r++) {
    const cell = (rows[r]?.[colIdx] ?? '').trim();
    if (cell) values.push(cell);
  }
  if (values.length === 0) return 'text';

  let checkCount = 0;
  let dateCount = 0;
  let numCount = 0;
  let multiCount = 0;

  for (const v of values) {
    if (v.startsWith('=')) {
      numCount++;
      continue;
    }
    if (isCheckmarkLiteral(v)) {
      checkCount++;
    } else if (isIsoDateLiteral(v)) {
      dateCount++;
    } else if (parseNumericValue(v) !== null) {
      numCount++;
    } else if (v.includes(';')) {
      multiCount++;
    }
  }

  const total = values.length;
  if (checkCount === total) return 'checkmark';
  if (dateCount === total) return 'date';
  if (numCount === total) return 'number';
  if (multiCount > 0 && multiCount >= Math.ceil(total * 0.5)) return 'multi-select';
  return 'text';
}

export function collectColumnOptions(
  rows: string[][],
  colIdx: number,
  isMulti: boolean,
  savedOptions: string[] = [],
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (val: string) => {
    const trimmed = val.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };
  for (const opt of savedOptions) add(opt);
  for (let r = 1; r < rows.length; r++) {
    const raw = rows[r]?.[colIdx] ?? '';
    if (isMulti) {
      for (const part of parseMultiChoices(raw)) add(part);
    } else {
      add(raw);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Safe Recursive-Descent Formula Parser & Evaluator
// ---------------------------------------------------------------------------

type Token =
  | { type: 'number'; value: number }
  | { type: 'string'; value: string }
  | { type: 'ident'; value: string } // cell ref, function name, or TRUE/FALSE
  | { type: 'op'; value: string }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' }
  | { type: 'colon' }
  | { type: 'eof' };

function tokenize(expr: string): Token[] | { error: string } {
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // String literal "..."
    if (ch === '"') {
      i++;
      let str = '';
      let closed = false;
      while (i < expr.length) {
        if (expr[i] === '"') {
          if (i + 1 < expr.length && expr[i + 1] === '"') {
            str += '"';
            i += 2;
          } else {
            closed = true;
            i++;
            break;
          }
        } else {
          str += expr[i++];
        }
      }
      if (!closed) return { error: '#ERROR!' };
      tokens.push({ type: 'string', value: str });
      continue;
    }

    // Number literal
    if (/\d/.test(ch) || (ch === '.' && i + 1 < expr.length && /\d/.test(expr[i + 1]))) {
      const start = i;
      while (i < expr.length && /[\d.]/.test(expr[i])) i++;
      if (i < expr.length && (expr[i] === 'e' || expr[i] === 'E')) {
        i++;
        if (i < expr.length && (expr[i] === '+' || expr[i] === '-')) i++;
        while (i < expr.length && /\d/.test(expr[i])) i++;
      }
      const num = Number(expr.slice(start, i));
      if (!Number.isFinite(num)) return { error: '#VALUE!' };
      tokens.push({ type: 'number', value: num });
      continue;
    }

    // Identifier / Cell Ref (supports $A$1)
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      while (i < expr.length && /[A-Za-z0-9_$]/.test(expr[i])) i++;
      tokens.push({ type: 'ident', value: expr.slice(start, i) });
      continue;
    }

    // Two-character operators
    const two = expr.slice(i, i + 2);
    if (two === '<=' || two === '>=' || two === '<>' || two === '!=' || two === '==') {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }

    // Single-character operators & punctuation
    if ('+-*/^&<>='.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i++;
      continue;
    }
    if (ch === ':') {
      tokens.push({ type: 'colon' });
      i++;
      continue;
    }

    return { error: '#ERROR!' };
  }

  tokens.push({ type: 'eof' });
  return tokens;
}

type EvalArg =
  | { kind: 'value'; value: CellValue }
  | { kind: 'range'; values: CellValue[] };

function toNumber(v: CellValue): number | null {
  switch (v.kind) {
    case 'number':
      return v.value;
    case 'boolean':
      return v.value ? 1 : 0;
    case 'empty':
      return 0;
    case 'string':
      return parseNumericValue(v.value);
    case 'error':
      return null;
  }
}

function toStringVal(v: CellValue): string {
  switch (v.kind) {
    case 'empty':
      return '';
    case 'number':
      return formatNumber(v.value);
    case 'boolean':
      return v.value ? 'TRUE' : 'FALSE';
    case 'string':
      return v.value;
    case 'error':
      return v.code;
  }
}

function toBooleanVal(v: CellValue): boolean | null {
  switch (v.kind) {
    case 'boolean':
      return v.value;
    case 'number':
      return v.value !== 0;
    case 'empty':
      return false;
    case 'string': {
      const lower = v.value.trim().toLowerCase();
      if (CHECKMARK_TRUE_SET.has(lower)) return true;
      if (CHECKMARK_FALSE_SET.has(lower) || lower === '') return false;
      return null;
    }
    case 'error':
      return null;
  }
}

function matchesCriterion(cell: CellValue, criterion: CellValue): boolean {
  if (criterion.kind === 'error' || cell.kind === 'error') return false;

  if (criterion.kind === 'string') {
    const raw = criterion.value.trim();
    const cmpMatch = /^(<=|>=|<>|!=|=|<|>)(.*)$/.exec(raw);
    if (cmpMatch) {
      const op = cmpMatch[1];
      const rhsRaw = cmpMatch[2].trim();
      const rhsNum = parseNumericValue(rhsRaw);
      const lhsNum = cell.kind === 'number' ? cell.value : cell.kind === 'string' ? parseNumericValue(cell.value) : null;
      if (rhsNum !== null && lhsNum !== null) {
        if (op === '=') return lhsNum === rhsNum;
        if (op === '<>' || op === '!=') return lhsNum !== rhsNum;
        if (op === '<') return lhsNum < rhsNum;
        if (op === '<=') return lhsNum <= rhsNum;
        if (op === '>') return lhsNum > rhsNum;
        if (op === '>=') return lhsNum >= rhsNum;
      }
      const lhsStr = toStringVal(cell).toLowerCase();
      const rhsStr = rhsRaw.toLowerCase();
      if (op === '=') return lhsStr === rhsStr;
      if (op === '<>' || op === '!=') return lhsStr !== rhsStr;
      if (op === '<') return lhsStr < rhsStr;
      if (op === '<=') return lhsStr <= rhsStr;
      if (op === '>') return lhsStr > rhsStr;
      if (op === '>=') return lhsStr >= rhsStr;
    }

    // Boolean/checkmark friendly match
    const critLower = raw.toLowerCase();
    if (critLower === 'true' || critLower === 'false') {
      const b = toBooleanVal(cell);
      if (b !== null) return b === (critLower === 'true');
    }
    return toStringVal(cell).trim().toLowerCase() === critLower;
  }

  if (criterion.kind === 'boolean') {
    const b = toBooleanVal(cell);
    return b !== null && b === criterion.value;
  }

  if (criterion.kind === 'number') {
    const n = cell.kind === 'number' ? cell.value : cell.kind === 'string' ? parseNumericValue(cell.value) : null;
    return n !== null && n === criterion.value;
  }

  return cell.kind === 'empty';
}

function flattenArgs(args: EvalArg[]): CellValue[] {
  const out: CellValue[] = [];
  for (const a of args) {
    if (a.kind === 'range') {
      for (const v of a.values) out.push(v);
    } else {
      out.push(a.value);
    }
  }
  return out;
}

function evalFunction(name: string, args: EvalArg[]): CellValue {
  const fn = name.toUpperCase();

  const firstError = (vals: CellValue[]): CellValue | null => {
    for (const v of vals) {
      if (v.kind === 'error') return v;
    }
    return null;
  };

  const singleVal = (idx: number): CellValue => {
    const a = args[idx];
    if (!a) return { kind: 'empty' };
    return a.kind === 'value' ? a.value : (a.values[0] ?? { kind: 'empty' });
  };

  if (fn === 'SUM') {
    const vals = flattenArgs(args);
    const err = firstError(vals);
    if (err) return err;
    let sum = 0;
    for (const v of vals) {
      if (v.kind === 'number') sum += v.value;
    }
    return { kind: 'number', value: sum };
  }

  if (fn === 'AVERAGE' || fn === 'AVG') {
    const vals = flattenArgs(args);
    const err = firstError(vals);
    if (err) return err;
    let sum = 0;
    let count = 0;
    for (const v of vals) {
      if (v.kind === 'number') {
        sum += v.value;
        count++;
      }
    }
    if (count === 0) return { kind: 'error', code: '#DIV/0!' };
    return { kind: 'number', value: sum / count };
  }

  if (fn === 'MIN' || fn === 'MAX') {
    const vals = flattenArgs(args);
    const err = firstError(vals);
    if (err) return err;
    const nums = vals.filter((v): v is { kind: 'number'; value: number } => v.kind === 'number').map((v) => v.value);
    if (nums.length === 0) return { kind: 'number', value: 0 };
    return { kind: 'number', value: fn === 'MIN' ? Math.min(...nums) : Math.max(...nums) };
  }

  if (fn === 'COUNT') {
    const vals = flattenArgs(args);
    let count = 0;
    for (const v of vals) {
      if (v.kind === 'number') count++;
    }
    return { kind: 'number', value: count };
  }

  if (fn === 'COUNTA') {
    const vals = flattenArgs(args);
    let count = 0;
    for (const v of vals) {
      if (v.kind !== 'empty') count++;
    }
    return { kind: 'number', value: count };
  }

  if (fn === 'COUNTBLANK') {
    const vals = flattenArgs(args);
    let count = 0;
    for (const v of vals) {
      if (v.kind === 'empty') count++;
    }
    return { kind: 'number', value: count };
  }

  if (fn === 'COUNTIF') {
    if (args.length < 2) return { kind: 'error', code: '#VALUE!' };
    const rangeVals = args[0].kind === 'range' ? args[0].values : [args[0].value];
    const crit = singleVal(1);
    let count = 0;
    for (const v of rangeVals) {
      if (matchesCriterion(v, crit)) count++;
    }
    return { kind: 'number', value: count };
  }

  if (fn === 'SUMIF') {
    if (args.length < 2) return { kind: 'error', code: '#VALUE!' };
    const rangeVals = args[0].kind === 'range' ? args[0].values : [args[0].value];
    const crit = singleVal(1);
    const sumVals = args[2]
      ? args[2].kind === 'range'
        ? args[2].values
        : [args[2].value]
      : rangeVals;
    let sum = 0;
    for (let i = 0; i < rangeVals.length; i++) {
      if (matchesCriterion(rangeVals[i], crit)) {
        const sv = sumVals[i];
        if (sv && sv.kind === 'number') sum += sv.value;
      }
    }
    return { kind: 'number', value: sum };
  }

  if (fn === 'IF') {
    if (args.length < 2) return { kind: 'error', code: '#VALUE!' };
    const cond = singleVal(0);
    if (cond.kind === 'error') return cond;
    const b = toBooleanVal(cond);
    if (b === null) return { kind: 'error', code: '#VALUE!' };
    return b ? singleVal(1) : args.length >= 3 ? singleVal(2) : { kind: 'boolean', value: false };
  }

  if (fn === 'ROUND' || fn === 'FLOOR' || fn === 'CEIL' || fn === 'ABS' || fn === 'SQRT') {
    const v = singleVal(0);
    if (v.kind === 'error') return v;
    const n = toNumber(v);
    if (n === null) return { kind: 'error', code: '#VALUE!' };
    if (fn === 'ABS') return { kind: 'number', value: Math.abs(n) };
    if (fn === 'FLOOR') return { kind: 'number', value: Math.floor(n) };
    if (fn === 'CEIL') return { kind: 'number', value: Math.ceil(n) };
    if (fn === 'SQRT') return n < 0 ? { kind: 'error', code: '#NUM!' } : { kind: 'number', value: Math.sqrt(n) };
    const digitsVal = args.length >= 2 ? toNumber(singleVal(1)) : 0;
    if (digitsVal === null) return { kind: 'error', code: '#VALUE!' };
    const factor = Math.pow(10, Math.trunc(digitsVal));
    return { kind: 'number', value: Math.round(n * factor) / factor };
  }

  if (fn === 'POWER' || fn === 'MOD') {
    if (args.length < 2) return { kind: 'error', code: '#VALUE!' };
    const a = toNumber(singleVal(0));
    const b = toNumber(singleVal(1));
    if (a === null || b === null) return { kind: 'error', code: '#VALUE!' };
    if (fn === 'MOD') {
      if (b === 0) return { kind: 'error', code: '#DIV/0!' };
      return { kind: 'number', value: a % b };
    }
    return { kind: 'number', value: Math.pow(a, b) };
  }

  if (fn === 'CONCAT' || fn === 'CONCATENATE') {
    const vals = flattenArgs(args);
    const err = firstError(vals);
    if (err) return err;
    return { kind: 'string', value: vals.map(toStringVal).join('') };
  }

  if (fn === 'LEN' || fn === 'UPPER' || fn === 'LOWER') {
    const v = singleVal(0);
    if (v.kind === 'error') return v;
    const s = toStringVal(v);
    if (fn === 'LEN') return { kind: 'number', value: s.length };
    return { kind: 'string', value: fn === 'UPPER' ? s.toUpperCase() : s.toLowerCase() };
  }

  if (fn === 'AND' || fn === 'OR') {
    const vals = flattenArgs(args);
    const err = firstError(vals);
    if (err) return err;
    const bools = vals.map(toBooleanVal).filter((b): b is boolean => b !== null);
    if (bools.length === 0) return { kind: 'error', code: '#VALUE!' };
    return { kind: 'boolean', value: fn === 'AND' ? bools.every(Boolean) : bools.some(Boolean) };
  }

  if (fn === 'NOT') {
    const v = singleVal(0);
    if (v.kind === 'error') return v;
    const b = toBooleanVal(v);
    if (b === null) return { kind: 'error', code: '#VALUE!' };
    return { kind: 'boolean', value: !b };
  }

  if (fn === 'TODAY') {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return { kind: 'string', value: `${y}-${m}-${d}` };
  }

  return { kind: 'error', code: '#NAME?' };
}

export function evaluateSheet(rows: string[][]): EvaluatedCell[][] {
  const numRows = rows.length;
  const numCols = rows[0]?.length ?? 0;
  const cache = new Map<string, CellValue>();
  const visiting = new Set<string>();

  const evalCell = (r: number, c: number): CellValue => {
    if (r < 0 || r >= numRows || c < 0 || c >= numCols) {
      return { kind: 'error', code: '#REF!' };
    }
    const key = `${r}:${c}`;
    const cached = cache.get(key);
    if (cached) return cached;
    if (visiting.has(key)) return { kind: 'error', code: '#CYCLE!' };

    const raw = rows[r]?.[c] ?? '';
    const trimmed = raw.trim();
    if (!trimmed) {
      const val: CellValue = { kind: 'empty' };
      cache.set(key, val);
      return val;
    }

    if (!trimmed.startsWith('=')) {
      const num = parseNumericValue(trimmed);
      let val: CellValue;
      if (num !== null) {
        val = { kind: 'number', value: num };
      } else if (isCheckmarkLiteral(trimmed)) {
        val = { kind: 'boolean', value: parseCheckmarkValue(trimmed) };
      } else {
        val = { kind: 'string', value: raw };
      }
      cache.set(key, val);
      return val;
    }

    visiting.add(key);
    const expr = trimmed.slice(1);
    const val = evalExpression(expr, evalCell, numRows, numCols);
    visiting.delete(key);
    cache.set(key, val);
    return val;
  };

  const result: EvaluatedCell[][] = [];
  for (let r = 0; r < numRows; r++) {
    const outRow: EvaluatedCell[] = [];
    for (let c = 0; c < numCols; c++) {
      const raw = rows[r]?.[c] ?? '';
      const isFormula = raw.trimStart().startsWith('=');
      const value = evalCell(r, c);
      let display: string;
      if (isFormula) {
        display = toStringVal(value);
      } else {
        display = raw;
      }
      outRow.push({ raw, isFormula, value, display });
    }
    result.push(outRow);
  }
  return result;
}

function evalExpression(
  expr: string,
  evalCell: (r: number, c: number) => CellValue,
  numRows: number,
  numCols: number,
): CellValue {
  const tokenized = tokenize(expr);
  if (!Array.isArray(tokenized)) {
    return { kind: 'error', code: tokenized.error };
  }
  const tokens = tokenized;
  let pos = 0;

  const peek = (): Token => tokens[pos] ?? { type: 'eof' };
  const consume = (): Token => tokens[pos++] ?? { type: 'eof' };

  const parseComparison = (): CellValue => {
    let left = parseConcat();
    while (
      peek().type === 'op' &&
      ['=', '==', '<>', '!=', '<', '<=', '>', '>='].includes((peek() as { type: 'op'; value: string }).value)
    ) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parseConcat();
      if (left.kind === 'error') return left;
      if (right.kind === 'error') return right;

      const ln = left.kind === 'number' ? left.value : null;
      const rn = right.kind === 'number' ? right.value : null;
      let cmp: number;
      if (ln !== null && rn !== null) {
        cmp = ln === rn ? 0 : ln < rn ? -1 : 1;
      } else {
        const ls = toStringVal(left).toLowerCase();
        const rs = toStringVal(right).toLowerCase();
        cmp = ls === rs ? 0 : ls < rs ? -1 : 1;
      }
      let res = false;
      if (op === '=' || op === '==') res = cmp === 0;
      else if (op === '<>' || op === '!=') res = cmp !== 0;
      else if (op === '<') res = cmp < 0;
      else if (op === '<=') res = cmp <= 0;
      else if (op === '>') res = cmp > 0;
      else if (op === '>=') res = cmp >= 0;
      left = { kind: 'boolean', value: res };
    }
    return left;
  };

  const parseConcat = (): CellValue => {
    let left = parseAddSub();
    while (peek().type === 'op' && (peek() as { type: 'op'; value: string }).value === '&') {
      consume();
      const right = parseAddSub();
      if (left.kind === 'error') return left;
      if (right.kind === 'error') return right;
      left = { kind: 'string', value: toStringVal(left) + toStringVal(right) };
    }
    return left;
  };

  const parseAddSub = (): CellValue => {
    let left = parseMulDiv();
    while (
      peek().type === 'op' &&
      ((peek() as { type: 'op'; value: string }).value === '+' ||
        (peek() as { type: 'op'; value: string }).value === '-')
    ) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parseMulDiv();
      if (left.kind === 'error') return left;
      if (right.kind === 'error') return right;
      const ln = toNumber(left);
      const rn = toNumber(right);
      if (ln === null || rn === null) return { kind: 'error', code: '#VALUE!' };
      left = { kind: 'number', value: op === '+' ? ln + rn : ln - rn };
    }
    return left;
  };

  const parseMulDiv = (): CellValue => {
    let left = parsePower();
    while (
      peek().type === 'op' &&
      ((peek() as { type: 'op'; value: string }).value === '*' ||
        (peek() as { type: 'op'; value: string }).value === '/')
    ) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parsePower();
      if (left.kind === 'error') return left;
      if (right.kind === 'error') return right;
      const ln = toNumber(left);
      const rn = toNumber(right);
      if (ln === null || rn === null) return { kind: 'error', code: '#VALUE!' };
      if (op === '/' && rn === 0) return { kind: 'error', code: '#DIV/0!' };
      left = { kind: 'number', value: op === '*' ? ln * rn : ln / rn };
    }
    return left;
  };

  const parsePower = (): CellValue => {
    let left = parseUnary();
    if (peek().type === 'op' && (peek() as { type: 'op'; value: string }).value === '^') {
      consume();
      const right = parsePower();
      if (left.kind === 'error') return left;
      if (right.kind === 'error') return right;
      const ln = toNumber(left);
      const rn = toNumber(right);
      if (ln === null || rn === null) return { kind: 'error', code: '#VALUE!' };
      left = { kind: 'number', value: Math.pow(ln, rn) };
    }
    return left;
  };

  const parseUnary = (): CellValue => {
    if (peek().type === 'op') {
      const op = (peek() as { type: 'op'; value: string }).value;
      if (op === '-' || op === '+') {
        consume();
        const inner = parseUnary();
        if (inner.kind === 'error') return inner;
        const n = toNumber(inner);
        if (n === null) return { kind: 'error', code: '#VALUE!' };
        return { kind: 'number', value: op === '-' ? -n : n };
      }
    }
    return parsePrimary();
  };

  const parseArg = (): EvalArg => {
    // Check for range: IDENT : IDENT
    const t0 = peek();
    if (t0.type === 'ident' && tokens[pos + 1]?.type === 'colon' && tokens[pos + 2]?.type === 'ident') {
      const startRef = parseCellRef(t0.value);
      const endRef = parseCellRef((tokens[pos + 2] as { type: 'ident'; value: string }).value);
      if (startRef && endRef) {
        pos += 3;
        const r1 = Math.min(startRef.row, endRef.row);
        const r2 = Math.max(startRef.row, endRef.row);
        const c1 = Math.min(startRef.col, endRef.col);
        const c2 = Math.max(startRef.col, endRef.col);
        if (r2 >= numRows || c2 >= numCols) {
          return { kind: 'value', value: { kind: 'error', code: '#REF!' } };
        }
        const values: CellValue[] = [];
        for (let r = r1; r <= r2; r++) {
          for (let c = c1; c <= c2; c++) {
            values.push(evalCell(r, c));
          }
        }
        return { kind: 'range', values };
      }
    }
    return { kind: 'value', value: parseComparison() };
  };

  const parsePrimary = (): CellValue => {
    const tok = peek();
    if (tok.type === 'number') {
      consume();
      return { kind: 'number', value: tok.value };
    }
    if (tok.type === 'string') {
      consume();
      return { kind: 'string', value: tok.value };
    }
    if (tok.type === 'lparen') {
      consume();
      const val = parseComparison();
      if (peek().type !== 'rparen') return { kind: 'error', code: '#ERROR!' };
      consume();
      return val;
    }
    if (tok.type === 'ident') {
      consume();
      // Function call
      if (peek().type === 'lparen') {
        consume();
        const args: EvalArg[] = [];
        if (peek().type !== 'rparen') {
          args.push(parseArg());
          while (peek().type === 'comma') {
            consume();
            args.push(parseArg());
          }
        }
        if (peek().type !== 'rparen') return { kind: 'error', code: '#ERROR!' };
        consume();
        return evalFunction(tok.value, args);
      }

      const upper = tok.value.toUpperCase();
      if (upper === 'TRUE') return { kind: 'boolean', value: true };
      if (upper === 'FALSE') return { kind: 'boolean', value: false };

      const ref = parseCellRef(tok.value);
      if (ref) {
        return evalCell(ref.row, ref.col);
      }
      return { kind: 'error', code: '#NAME?' };
    }
    return { kind: 'error', code: '#ERROR!' };
  };

  const res = parseComparison();
  if (peek().type !== 'eof') {
    return { kind: 'error', code: '#ERROR!' };
  }
  return res;
}

// ---------------------------------------------------------------------------
// Column Summary Helper
// ---------------------------------------------------------------------------

export function computeColumnSummary(
  evaluated: EvaluatedCell[][],
  colIdx: number,
  kind: ColumnSummaryKind,
  rowIndices?: number[],
): string {
  if (kind === 'none') return '';
  const dataCells: EvaluatedCell[] = [];
  if (rowIndices) {
    for (const r of rowIndices) {
      const cell = evaluated[r]?.[colIdx];
      if (cell) dataCells.push(cell);
    }
  } else {
    for (let r = 1; r < evaluated.length; r++) {
      const cell = evaluated[r]?.[colIdx];
      if (cell) dataCells.push(cell);
    }
  }

  if (kind === 'count') {
    const nonEmpty = dataCells.filter((c) => c.value.kind !== 'empty').length;
    return `${nonEmpty}`;
  }

  if (kind === 'checked') {
    const total = dataCells.length;
    if (total === 0) return '0%';
    const checked = dataCells.filter((c) => parseCheckmarkValue(c.display)).length;
    return `${checked}/${total}`;
  }

  const nums = dataCells
    .map((c) => (c.value.kind === 'number' ? c.value.value : null))
    .filter((n): n is number => n !== null);

  if (nums.length === 0) return '—';
  if (kind === 'sum') return formatNumber(nums.reduce((a, b) => a + b, 0));
  if (kind === 'avg') return formatNumber(nums.reduce((a, b) => a + b, 0) / nums.length);
  if (kind === 'min') return formatNumber(Math.min(...nums));
  if (kind === 'max') return formatNumber(Math.max(...nums));
  return '';
}

// ---------------------------------------------------------------------------
// Formula Reference Remapping (for Row & Column Reordering)
// ---------------------------------------------------------------------------

/**
 * Rewrite cell references (e.g. B2, $C$4) inside a formula string when rows
 * or columns are reordered. Skips string literals and function names.
 */
export function remapFormulaRefs(
  formula: string,
  rowMap: Map<number, number> | null,
  colMap: Map<number, number> | null,
): string {
  if (!formula.trimStart().startsWith('=')) return formula;

  let out = '';
  let i = 0;
  while (i < formula.length) {
    const ch = formula[i];

    // Preserve string literals untouched
    if (ch === '"') {
      out += ch;
      i++;
      while (i < formula.length) {
        out += formula[i];
        if (formula[i] === '"') {
          if (i + 1 < formula.length && formula[i + 1] === '"') {
            out += formula[i + 1];
            i += 2;
          } else {
            i++;
            break;
          }
        } else {
          i++;
        }
      }
      continue;
    }

    // Match potential cell reference (optional $, letters, optional $, digits)
    if (/[A-Za-z$]/.test(ch)) {
      const start = i;
      while (i < formula.length && /[A-Za-z0-9_$]/.test(formula[i])) i++;
      const ident = formula.slice(start, i);
      const nextCh = formula[i];
      // Skip function calls like SUM(
      if (nextCh === '(') {
        out += ident;
        continue;
      }
      const m = /^(\$?)([A-Za-z]+)(\$?)(\d+)$/.exec(ident);
      if (m) {
        const [, colDollar, colLetters, rowDollar, rowDigits] = m;
        const origCol = letterToColIndex(colLetters);
        const origRow = parseInt(rowDigits, 10) - 1;
        const newCol = colMap?.has(origCol) ? colMap.get(origCol)! : origCol;
        const newRow = rowMap?.has(origRow) ? rowMap.get(origRow)! : origRow;
        out += `${colDollar}${colIndexToLetter(newCol)}${rowDollar}${newRow + 1}`;
      } else {
        out += ident;
      }
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}

/**
 * Shift relative cell references in a formula by (dRow, dCol) when dragging
 * the fill handle. Absolute anchors ($A, $1) stay fixed; string literals and
 * function names are untouched.
 */
export function shiftFormulaRefs(formula: string, dRow: number, dCol: number): string {
  if (!formula.trimStart().startsWith('=') || (dRow === 0 && dCol === 0)) return formula;

  let out = '';
  let i = 0;
  while (i < formula.length) {
    const ch = formula[i];

    if (ch === '"') {
      out += ch;
      i++;
      while (i < formula.length) {
        out += formula[i];
        if (formula[i] === '"') {
          if (i + 1 < formula.length && formula[i + 1] === '"') {
            out += formula[i + 1];
            i += 2;
          } else {
            i++;
            break;
          }
        } else {
          i++;
        }
      }
      continue;
    }

    if (/[A-Za-z$]/.test(ch)) {
      const start = i;
      while (i < formula.length && /[A-Za-z0-9_$]/.test(formula[i])) i++;
      const ident = formula.slice(start, i);
      if (formula[i] === '(') {
        out += ident;
        continue;
      }
      const m = /^(\$?)([A-Za-z]+)(\$?)(\d+)$/.exec(ident);
      if (m) {
        const [, colDollar, colLetters, rowDollar, rowDigits] = m;
        const origCol = letterToColIndex(colLetters);
        const origRow = parseInt(rowDigits, 10) - 1;
        const nextCol = colDollar ? origCol : Math.max(0, origCol + dCol);
        const nextRow = rowDollar ? origRow : Math.max(0, origRow + dRow);
        out += `${colDollar}${colIndexToLetter(nextCol)}${rowDollar}${nextRow + 1}`;
      } else {
        out += ident;
      }
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Structured Column Filtering
// ---------------------------------------------------------------------------

export type FilterOperator =
  | 'contains'
  | 'not-contains'
  | 'equals'
  | 'not-equals'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'checked'
  | 'unchecked'
  | 'before'
  | 'after'
  | 'includes'
  | 'not-includes'
  | 'empty'
  | 'not-empty';

export interface ColumnFilter {
  id: string;
  colIdx: number;
  op: FilterOperator;
  value: string;
}

export function matchesColumnFilter(
  raw: string,
  evalCell: EvaluatedCell | undefined,
  colType: ColumnType,
  filter: ColumnFilter,
): boolean {
  const display = (evalCell?.display ?? raw).trim();
  const displayLower = display.toLowerCase();
  const target = filter.value.trim();
  const targetLower = target.toLowerCase();

  switch (filter.op) {
    case 'empty':
      return display.length === 0;
    case 'not-empty':
      return display.length > 0;
    case 'checked':
      return parseCheckmarkValue(display);
    case 'unchecked':
      return !parseCheckmarkValue(display);
    case 'contains':
      return !targetLower || displayLower.includes(targetLower);
    case 'not-contains':
      return !targetLower || !displayLower.includes(targetLower);
    case 'equals': {
      if (colType === 'number') {
        const a = evalCell?.value.kind === 'number' ? evalCell.value.value : parseNumericValue(display);
        const b = parseNumericValue(target);
        if (a !== null && b !== null) return a === b;
      }
      return displayLower === targetLower;
    }
    case 'not-equals': {
      if (colType === 'number') {
        const a = evalCell?.value.kind === 'number' ? evalCell.value.value : parseNumericValue(display);
        const b = parseNumericValue(target);
        if (a !== null && b !== null) return a !== b;
      }
      return displayLower !== targetLower;
    }
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const a = evalCell?.value.kind === 'number' ? evalCell.value.value : parseNumericValue(display);
      const b = parseNumericValue(target);
      if (a === null || b === null) return false;
      if (filter.op === 'gt') return a > b;
      if (filter.op === 'gte') return a >= b;
      if (filter.op === 'lt') return a < b;
      return a <= b;
    }
    case 'before':
      return Boolean(display && target && display < target);
    case 'after':
      return Boolean(display && target && display > target);
    case 'includes': {
      if (!targetLower) return true;
      if (colType === 'multi-select') {
        return parseMultiChoices(raw).some((c) => c.toLowerCase() === targetLower);
      }
      return displayLower === targetLower;
    }
    case 'not-includes': {
      if (!targetLower) return true;
      if (colType === 'multi-select') {
        return !parseMultiChoices(raw).some((c) => c.toLowerCase() === targetLower);
      }
      return displayLower !== targetLower;
    }
  }
}
