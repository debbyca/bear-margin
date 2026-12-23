import { insertNewlineContinueMarkupCommand, deleteMarkupBackward } from '@codemirror/lang-markdown';
import {
  Annotation,
  ChangeSet,
  type ChangeSpec,
  EditorSelection,
  EditorState,
  type Extension,
  Prec,
  type Text,
  type Transaction,
} from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';

const orderedListInternalAnnotation = Annotation.define<boolean>();

const ORDERED_LINE_WITH_SPACE_RE = /^((?:[ \t]*>[ \t]?)*)([ \t]*)(\d{1,9})([.)])([ \t]+)(.*)$/;
const ORDERED_LINE_ALLOW_EMPTY_RE = /^((?:[ \t]*>[ \t]?)*)([ \t]*)(\d{1,9})([.)])(?:([ \t]+)(.*)|()())$/;
const ORDERED_QUICK_RE = /^(?:[ \t]*>[ \t]?)*[ \t]*\d{1,9}[.)]/;
const BARE_MARKER_STUB_RE = /^(?:[ \t]*>[ \t]?)*[ \t]*[.)](?:[ \t]|$)/;
const BULLET_LINE_RE = /^((?:[ \t]*>[ \t]?)*)([ \t]*)([-*+])([ \t]+)(.*)$/;
const TASK_PREFIX_RE = /^(\[[ xX/!]\])([ \t]+|$)/;
const FENCE_RE = /^((?:[ \t]*>[ \t]?)*)([ \t]*)(`{3,}|~{3,})(.*)$/;
const HEADING_RE = /^((?:[ \t]*>[ \t]?)*)([ \t]*)#{1,6}(?:[ \t]|$)/;
const HR_RE = /^((?:[ \t]*>[ \t]?)*)([ \t]*)(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;

export interface OrderedLineInfo {
  lineNumber: number;
  lineFrom: number;
  lineTo: number;
  quotePrefix: string;
  quoteDepth: number;
  indent: string;
  indentCols: number;
  numberStr: string;
  number: number;
  delimiter: '.' | ')';
  spaceAfter: string;
  markerWidth: number;
  numberFrom: number;
  numberTo: number;
  markerEnd: number;
  taskEnd: number | null;
  hasTask: boolean;
  restText: string;
  isEmpty: boolean;
}

interface BulletLineInfo {
  lineNumber: number;
  lineFrom: number;
  lineTo: number;
  quotePrefix: string;
  quoteDepth: number;
  indent: string;
  indentCols: number;
  marker: '-' | '*' | '+';
  spaceAfter: string;
  markerWidth: number;
  markerEnd: number;
}

export interface OrderedListBlock {
  quoteDepth: number;
  indentCols: number;
  delimiter: '.' | ')';
  items: OrderedLineInfo[];
  startLine: number;
  endLine: number;
}

function countQuoteDepth(prefix: string): number {
  let depth = 0;
  for (let i = 0; i < prefix.length; i++) {
    if (prefix.charCodeAt(i) === 62 /* '>' */) depth++;
  }
  return depth;
}

function measureIndentCols(ws: string): number {
  let cols = 0;
  for (let i = 0; i < ws.length; i++) {
    if (ws.charCodeAt(i) === 9 /* '\t' */) {
      cols += 4 - (cols % 4);
    } else {
      cols += 1;
    }
  }
  return cols;
}

function splitQuotePrefix(text: string): { quotePrefix: string; quoteDepth: number; rest: string } {
  const m = text.match(/^((?:[ \t]*>[ \t]?)*)/);
  const quotePrefix = m ? m[1] : '';
  return {
    quotePrefix,
    quoteDepth: countQuoteDepth(quotePrefix),
    rest: text.slice(quotePrefix.length),
  };
}

export function parseOrderedLine(
  doc: Text,
  lineNumber: number,
  allowEmptyWithoutSpace = false,
): OrderedLineInfo | null {
  if (lineNumber < 1 || lineNumber > doc.lines) return null;
  const line = doc.line(lineNumber);
  const re = allowEmptyWithoutSpace ? ORDERED_LINE_ALLOW_EMPTY_RE : ORDERED_LINE_WITH_SPACE_RE;
  const match = line.text.match(re);
  if (!match) return null;

  const quotePrefix = match[1];
  const indent = match[2];
  const numberStr = match[3];
  const delimiter = match[4] as '.' | ')';
  const spaceAfter = match[5] ?? '';
  const rest = match[6] ?? '';

  const number = Number.parseInt(numberStr, 10);
  if (!Number.isFinite(number)) return null;

  const numberFrom = line.from + quotePrefix.length + indent.length;
  const numberTo = numberFrom + numberStr.length;
  const markerEnd = numberTo + 1 + spaceAfter.length;
  const markerWidth = numberStr.length + 1 + (spaceAfter.length > 0 ? Math.min(spaceAfter.length, 4) : 1);

  const taskMatch = rest.match(TASK_PREFIX_RE);
  const hasTask = Boolean(taskMatch);
  const taskEnd = taskMatch ? markerEnd + taskMatch[1].length + taskMatch[2].length : null;
  const contentAfterTask = taskMatch ? rest.slice(taskMatch[0].length) : rest;
  const isEmpty = !/\S/.test(contentAfterTask);

  return {
    lineNumber,
    lineFrom: line.from,
    lineTo: line.to,
    quotePrefix,
    quoteDepth: countQuoteDepth(quotePrefix),
    indent,
    indentCols: measureIndentCols(indent),
    numberStr,
    number,
    delimiter,
    spaceAfter,
    markerWidth,
    numberFrom,
    numberTo,
    markerEnd,
    taskEnd,
    hasTask,
    restText: rest,
    isEmpty,
  };
}

function parseBulletLine(doc: Text, lineNumber: number): BulletLineInfo | null {
  if (lineNumber < 1 || lineNumber > doc.lines) return null;
  const line = doc.line(lineNumber);
  const match = line.text.match(BULLET_LINE_RE);
  if (!match) return null;

  const quotePrefix = match[1];
  const indent = match[2];
  const marker = match[3] as '-' | '*' | '+';
  const spaceAfter = match[4];
  const markerEnd = line.from + quotePrefix.length + indent.length + 1 + spaceAfter.length;

  return {
    lineNumber,
    lineFrom: line.from,
    lineTo: line.to,
    quotePrefix,
    quoteDepth: countQuoteDepth(quotePrefix),
    indent,
    indentCols: measureIndentCols(indent),
    marker,
    spaceAfter,
    markerWidth: 1 + Math.min(spaceAfter.length, 4),
    markerEnd,
  };
}

interface ExcludedMeta {
  excludedLines: Set<number>;
  fenceIndentByLine: Map<number, { quoteDepth: number; indentCols: number }>;
}

/**
 * Identify lines inside YAML frontmatter and fenced code blocks up to `maxLine`.
 */
function computeExcludedLines(doc: Text, maxLine = doc.lines): ExcludedMeta {
  const excludedLines = new Set<number>();
  const fenceIndentByLine = new Map<number, { quoteDepth: number; indentCols: number }>();
  const limit = Math.min(maxLine, doc.lines);

  let ln = 1;

  // 1. YAML frontmatter at top of document
  if (limit >= 2 && /^---[ \t]*$/.test(doc.line(1).text)) {
    let closeLn = -1;
    for (let i = 2; i <= doc.lines; i++) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(doc.line(i).text)) {
        closeLn = i;
        break;
      }
    }
    if (closeLn !== -1) {
      for (let i = 1; i <= Math.min(closeLn, limit); i++) {
        excludedLines.add(i);
        fenceIndentByLine.set(i, { quoteDepth: 0, indentCols: 0 });
      }
      ln = closeLn + 1;
    }
  }

  // 2. Fenced code blocks (``` or ~~~), including those inside blockquotes or indented in lists
  let activeFence: { char: string; len: number; quoteDepth: number; indentCols: number } | null = null;

  for (; ln <= limit; ln++) {
    const text = doc.line(ln).text;
    const match = text.match(FENCE_RE);

    if (!activeFence) {
      if (match) {
        const fenceChar = match[3][0];
        const fenceLen = match[3].length;
        const info = match[4];
        // Backtick info strings cannot contain backticks in CommonMark
        if (fenceChar === '`' && info.includes('`')) continue;
        const quoteDepth = countQuoteDepth(match[1]);
        const indentCols = measureIndentCols(match[2]);
        activeFence = { char: fenceChar, len: fenceLen, quoteDepth, indentCols };
        excludedLines.add(ln);
        fenceIndentByLine.set(ln, { quoteDepth, indentCols });
      }
    } else {
      excludedLines.add(ln);
      fenceIndentByLine.set(ln, {
        quoteDepth: activeFence.quoteDepth,
        indentCols: activeFence.indentCols,
      });
      if (
        match &&
        match[3][0] === activeFence.char &&
        match[3].length >= activeFence.len &&
        !/\S/.test(match[4]) &&
        countQuoteDepth(match[1]) === activeFence.quoteDepth
      ) {
        activeFence = null;
      }
    }
  }

  return { excludedLines, fenceIndentByLine };
}

/**
 * Extract all ordered list blocks in `doc` (respecting nesting, blockquotes,
 * continuation lines, blank lines, and code/frontmatter exclusions).
 */
export function extractOrderedLists(
  doc: Text,
  excludedMeta?: ExcludedMeta,
  allowEmptyWithoutSpace = false,
): OrderedListBlock[] {
  const meta = excludedMeta ?? computeExcludedLines(doc, doc.lines);
  const { excludedLines, fenceIndentByLine } = meta;

  interface OpenFrame {
    kind: 'ordered' | 'bullet';
    quoteDepth: number;
    indentCols: number;
    delimiter: '.' | ')' | '-' | '*' | '+';
    items: OrderedLineInfo[];
    hadBlankSinceLastItem: boolean;
    lastLine: number;
  }

  const stack: OpenFrame[] = [];
  const result: OrderedListBlock[] = [];

  const popFrame = () => {
    const frame = stack.pop();
    if (frame && frame.kind === 'ordered' && frame.items.length > 0) {
      result.push({
        quoteDepth: frame.quoteDepth,
        indentCols: frame.indentCols,
        delimiter: frame.delimiter as '.' | ')',
        items: frame.items,
        startLine: frame.items[0].lineNumber,
        endLine: frame.lastLine,
      });
    }
  };

  for (let ln = 1; ln <= doc.lines; ln++) {
    if (excludedLines.has(ln)) {
      const fencePos = fenceIndentByLine.get(ln) ?? { quoteDepth: 0, indentCols: 0 };
      while (stack.length > 0) {
        const top = stack[stack.length - 1];
        if (
          top.quoteDepth > fencePos.quoteDepth ||
          (top.quoteDepth === fencePos.quoteDepth && top.indentCols >= fencePos.indentCols)
        ) {
          popFrame();
        } else {
          top.lastLine = ln;
          break;
        }
      }
      continue;
    }

    const lineText = doc.line(ln).text;
    const { quoteDepth, rest } = splitQuotePrefix(lineText);

    // Blank line (possibly inside blockquote)
    if (!/\S/.test(rest)) {
      while (stack.length > 0 && stack[stack.length - 1].quoteDepth > quoteDepth) {
        popFrame();
      }
      for (const frame of stack) {
        frame.hadBlankSinceLastItem = true;
      }
      continue;
    }

    // Check ordered list item first (before HR, since ordered starts with digits)
    const ordered = parseOrderedLine(doc, ln, allowEmptyWithoutSpace);
    if (ordered) {
      while (stack.length > 0) {
        const top = stack[stack.length - 1];
        if (
          top.quoteDepth > ordered.quoteDepth ||
          (top.quoteDepth === ordered.quoteDepth && top.indentCols > ordered.indentCols)
        ) {
          popFrame();
        } else {
          break;
        }
      }

      const top = stack[stack.length - 1];
      if (
        top &&
        top.kind === 'ordered' &&
        top.quoteDepth === ordered.quoteDepth &&
        top.indentCols === ordered.indentCols &&
        top.delimiter === ordered.delimiter
      ) {
        top.items.push(ordered);
        top.hadBlankSinceLastItem = false;
        top.lastLine = ln;
      } else {
        if (
          top &&
          top.quoteDepth === ordered.quoteDepth &&
          top.indentCols === ordered.indentCols
        ) {
          popFrame();
        }
        stack.push({
          kind: 'ordered',
          quoteDepth: ordered.quoteDepth,
          indentCols: ordered.indentCols,
          delimiter: ordered.delimiter,
          items: [ordered],
          hadBlankSinceLastItem: false,
          lastLine: ln,
        });
      }
      // Update lastLine of ancestor frames
      for (let i = 0; i < stack.length - 1; i++) {
        stack[i].lastLine = ln;
      }
      continue;
    }

    // Block-interrupting HR or heading
    const hrMatch = lineText.match(HR_RE);
    const headingMatch = !hrMatch ? lineText.match(HEADING_RE) : null;
    if (hrMatch || headingMatch) {
      const m = (hrMatch ?? headingMatch)!;
      const bQuote = countQuoteDepth(m[1]);
      const bIndent = measureIndentCols(m[2]);
      while (stack.length > 0) {
        const top = stack[stack.length - 1];
        if (
          top.quoteDepth > bQuote ||
          (top.quoteDepth === bQuote && top.indentCols >= bIndent)
        ) {
          popFrame();
        } else {
          top.lastLine = ln;
          break;
        }
      }
      continue;
    }

    // Bullet list item
    const bullet = parseBulletLine(doc, ln);
    if (bullet) {
      while (stack.length > 0) {
        const top = stack[stack.length - 1];
        if (
          top.quoteDepth > bullet.quoteDepth ||
          (top.quoteDepth === bullet.quoteDepth && top.indentCols > bullet.indentCols)
        ) {
          popFrame();
        } else {
          break;
        }
      }
      const top = stack[stack.length - 1];
      if (
        top &&
        top.kind === 'bullet' &&
        top.quoteDepth === bullet.quoteDepth &&
        top.indentCols === bullet.indentCols
      ) {
        top.hadBlankSinceLastItem = false;
        top.lastLine = ln;
      } else {
        if (
          top &&
          top.quoteDepth === bullet.quoteDepth &&
          top.indentCols === bullet.indentCols
        ) {
          popFrame();
        }
        stack.push({
          kind: 'bullet',
          quoteDepth: bullet.quoteDepth,
          indentCols: bullet.indentCols,
          delimiter: bullet.marker,
          items: [],
          hadBlankSinceLastItem: false,
          lastLine: ln,
        });
      }
      for (let i = 0; i < stack.length - 1; i++) {
        stack[i].lastLine = ln;
      }
      continue;
    }

    // Plain text / continuation line
    const leadingWs = rest.match(/^[ \t]*/)?.[0] ?? '';
    const indentCols = measureIndentCols(leadingWs);

    while (stack.length > 0 && stack[stack.length - 1].quoteDepth > quoteDepth) {
      popFrame();
    }

    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (top.indentCols < indentCols) {
        // Properly indented continuation of this list item
        top.lastLine = ln;
        break;
      }
      // indentCols <= top.indentCols
      if (!top.hadBlankSinceLastItem && top.quoteDepth === quoteDepth) {
        // Lazy continuation line (no blank line before it)
        top.lastLine = ln;
        break;
      }
      // Blank line preceded an unindented non-list line: breaks this list
      popFrame();
    }
    for (let i = 0; i < stack.length; i++) {
      stack[i].lastLine = ln;
    }
  }

  while (stack.length > 0) {
    popFrame();
  }

  return result;
}

interface RenumberOptions {
  /** Old document before the primary edit (used to preserve start numbers when first item is removed or a loose list is split). */
  oldDoc?: Text;
  /** ChangeSet from oldDoc -> newDoc. */
  changeSet?: ChangeSet;
  /** Line ranges in newDoc that were touched by the edit; only lists overlapping/adjacent to these ranges are renumbered. */
  touchedNewLines: Array<{ fromLine: number; toLine: number }>;
  /** Explicit forced start number for lists whose first item is on a specific line in newDoc (e.g. newly indented sublist -> 1). */
  forcedStartByFirstLine?: Map<number, number>;
  /** Whether empty markers without trailing space (e.g. `1.`) should be recognized. */
  allowEmptyWithoutSpace?: boolean;
  /** Skip modifying numbers on specific lines in newDoc (e.g. avoid fighting digit deletion on a middle line). */
  skipLines?: Set<number>;
}

function lineRangesOverlapOrTouch(
  startLine: number,
  endLine: number,
  ranges: Array<{ fromLine: number; toLine: number }>,
): boolean {
  for (const r of ranges) {
    if (startLine <= r.toLine + 1 && endLine >= r.fromLine - 1) {
      return true;
    }
  }
  return false;
}

/**
 * Compute renumbering ChangeSpecs (in `newDoc` coordinates) for affected ordered lists.
 */
function computeRenumberChanges(newDoc: Text, opts: RenumberOptions): ChangeSpec[] {
  const newExcluded = computeExcludedLines(newDoc, newDoc.lines);
  const newLists = extractOrderedLists(newDoc, newExcluded, opts.allowEmptyWithoutSpace ?? false);

  const affectedNewLists = newLists.filter((list) =>
    lineRangesOverlapOrTouch(list.startLine, list.endLine, opts.touchedNewLines),
  );
  if (affectedNewLists.length === 0) return [];

  let oldLists: OrderedListBlock[] | null = null;
  if (opts.oldDoc && opts.changeSet) {
    const oldExcluded = computeExcludedLines(opts.oldDoc, opts.oldDoc.lines);
    oldLists = extractOrderedLists(opts.oldDoc, oldExcluded, true);
  }

  const changes: ChangeSpec[] = [];
  // Track computed end number of earlier lists on the same (quoteDepth, indentCols, delimiter)
  // in case an old list was split into two new lists by removing a middle item in a loose list.
  const sortedAffected = [...affectedNewLists].sort((a, b) => a.startLine - b.startLine);

  // Pre-compute mapping from old list -> mapped new line positions of its items
  const findOldListForNewFirst = (
    newList: OrderedListBlock,
  ): { oldList: OrderedListBlock; matchedOldIndex: number } | null => {
    if (!oldLists || !opts.changeSet) return null;
    const firstItem = newList.items[0];
    for (const oldList of oldLists) {
      if (
        oldList.quoteDepth !== newList.quoteDepth ||
        oldList.indentCols !== newList.indentCols ||
        oldList.delimiter !== newList.delimiter
      ) {
        continue;
      }
      for (let idx = 0; idx < oldList.items.length; idx++) {
        const oldItem = oldList.items[idx];
        const mappedFrom = opts.changeSet.mapPos(oldItem.lineFrom, 1);
        const mappedNumFrom = opts.changeSet.mapPos(oldItem.numberFrom, 1);
        const mappedNumTo = opts.changeSet.mapPos(oldItem.numberTo, -1);
        if (
          mappedFrom === firstItem.lineFrom &&
          mappedNumFrom === firstItem.numberFrom &&
          mappedNumTo === firstItem.numberTo &&
          mappedNumTo > mappedNumFrom
        ) {
          return { oldList, matchedOldIndex: idx };
        }
      }
    }
    return null;
  };

  // Map oldList -> list of newLists that inherited items from it
  const oldToNewLists = new Map<
    OrderedListBlock,
    Array<{ newList: OrderedListBlock; matchedOldIndex: number }>
  >();

  for (const newList of sortedAffected) {
    const match = findOldListForNewFirst(newList);
    if (match) {
      const arr = oldToNewLists.get(match.oldList) ?? [];
      arr.push({ newList, matchedOldIndex: match.matchedOldIndex });
      oldToNewLists.set(match.oldList, arr);
    }
  }

  const computedStartByList = new Map<OrderedListBlock, number>();

  for (const newList of sortedAffected) {
    const firstLine = newList.items[0].lineNumber;

    // 1. Explicit forced start (e.g. newly indented sublist starts at 1)
    if (opts.forcedStartByFirstLine?.has(firstLine)) {
      computedStartByList.set(newList, opts.forcedStartByFirstLine.get(firstLine)!);
      continue;
    }

    let startNum = newList.items[0].number;

    // 2. Check if this list is the remainder of an old list whose earlier item(s) were removed
    const oldMatch = findOldListForNewFirst(newList);
    if (oldMatch && oldMatch.matchedOldIndex > 0) {
      const { oldList, matchedOldIndex } = oldMatch;
      const siblings = oldToNewLists.get(oldList) ?? [];
      const siblingIdx = siblings.findIndex((s) => s.newList === newList);

      // Avoid flashing if the line immediately before this list is a bare `. ` / `) ` stub
      // (user just backspaced digits of the first item to type a new starting number)
      const prevLineNum = firstLine - 1;
      const prevIsBareStub =
        prevLineNum >= 1 &&
        !newExcluded.excludedLines.has(prevLineNum) &&
        BARE_MARKER_STUB_RE.test(newDoc.line(prevLineNum).text);

      if (!prevIsBareStub) {
        if (siblingIdx === 0) {
          // Earlier items (including old first item) were deleted -> keep original list start number!
          startNum = oldList.items[0].number;
        } else if (siblingIdx > 0) {
          // Old list was split into two new lists (e.g. deleting a marker in a loose list)
          const prevSibling = siblings[siblingIdx - 1];
          const prevStart =
            computedStartByList.get(prevSibling.newList) ?? prevSibling.newList.items[0].number;
          const prevEnd = prevStart + prevSibling.newList.items.length - 1;
          // If an item between the two halves was removed, close the gap so the second half continues cleanly
          const oldItemsBetween =
            matchedOldIndex - (prevSibling.matchedOldIndex + prevSibling.newList.items.length);
          if (oldItemsBetween > 0) {
            startNum = prevEnd + 1;
          }
        }
      }
    }

    computedStartByList.set(newList, startNum);
  }

  for (const newList of sortedAffected) {
    const startNum = computedStartByList.get(newList) ?? newList.items[0].number;
    for (let i = 0; i < newList.items.length; i++) {
      const item = newList.items[i];
      if (opts.skipLines?.has(item.lineNumber)) continue;
      const expected = startNum + i;
      if (item.number !== expected) {
        changes.push({
          from: item.numberFrom,
          to: item.numberTo,
          insert: String(expected),
        });
      }
    }
  }

  return changes;
}

/**
 * Find the nearest parent list item (ordered or bullet) with strictly smaller indent
 * and matching blockquote depth above `lineNumber`.
 */
function findParentListItem(
  doc: Text,
  lineNumber: number,
  quoteDepth: number,
  indentCols: number,
  excludedLines: Set<number>,
): { kind: 'ordered'; info: OrderedLineInfo } | { kind: 'bullet'; info: BulletLineInfo } | null {
  for (let ln = lineNumber - 1; ln >= 1; ln--) {
    if (excludedLines.has(ln)) continue;
    const text = doc.line(ln).text;
    const { quoteDepth: qd, rest } = splitQuotePrefix(text);
    if (!/\S/.test(rest)) continue;
    if (qd < quoteDepth) return null;
    if (qd > quoteDepth) continue;

    const ordered = parseOrderedLine(doc, ln, true);
    if (ordered && ordered.indentCols < indentCols) {
      return { kind: 'ordered', info: ordered };
    }
    const bullet = parseBulletLine(doc, ln);
    if (bullet && bullet.indentCols < indentCols) {
      return { kind: 'bullet', info: bullet };
    }

    const ws = rest.match(/^[ \t]*/)?.[0] ?? '';
    const cols = measureIndentCols(ws);
    if (cols === 0 && indentCols > 0) {
      // Unindented non-list line; check if heading/HR which breaks list hierarchy
      if (HEADING_RE.test(text) || HR_RE.test(text)) return null;
    }
  }
  return null;
}

/**
 * Find the nearest preceding sibling list item at the same (or smaller) indent above `lineNumber`
 * to determine the exact child indentation when pressing Tab.
 */
function findIndentTargetForItem(
  doc: Text,
  item: OrderedLineInfo,
  excludedLines: Set<number>,
): { newIndent: string; joinsExistingSublist: boolean } | null {
  let existingChildIndent: string | null = null;
  let sawBlank = false;

  for (let ln = item.lineNumber - 1; ln >= 1; ln--) {
    if (excludedLines.has(ln)) continue;
    const text = doc.line(ln).text;
    const { quoteDepth, rest } = splitQuotePrefix(text);
    if (!/\S/.test(rest)) {
      sawBlank = true;
      continue;
    }
    if (quoteDepth !== item.quoteDepth) return null;

    const ord = parseOrderedLine(doc, ln, true);
    if (ord) {
      if (ord.indentCols > item.indentCols) {
        if (existingChildIndent === null) {
          existingChildIndent = ord.indent;
        }
        sawBlank = false;
        continue;
      }
      if (ord.indentCols === item.indentCols) {
        if (existingChildIndent !== null) {
          return { newIndent: existingChildIndent, joinsExistingSublist: true };
        }
        return {
          newIndent: ord.indent + ' '.repeat(ord.markerWidth),
          joinsExistingSublist: false,
        };
      }
      // Strictly shallower list item -> no sibling above to nest under
      return null;
    }

    const bul = parseBulletLine(doc, ln);
    if (bul) {
      if (bul.indentCols > item.indentCols) {
        sawBlank = false;
        continue;
      }
      if (bul.indentCols === item.indentCols) {
        if (existingChildIndent !== null) {
          return { newIndent: existingChildIndent, joinsExistingSublist: true };
        }
        return {
          newIndent: bul.indent + ' '.repeat(bul.markerWidth),
          joinsExistingSublist: false,
        };
      }
      return null;
    }

    if (HEADING_RE.test(text) || HR_RE.test(text)) return null;
    const ws = rest.match(/^[ \t]*/)?.[0] ?? '';
    const cols = measureIndentCols(ws);
    if (cols <= item.indentCols && sawBlank) return null;
  }

  return null;
}

/**
 * Find the last line belonging to the subtree (strictly deeper indented lines) of a list item.
 */
function findSubtreeEndLine(
  doc: Text,
  itemLineNumber: number,
  quoteDepth: number,
  indentCols: number,
  excludedLines: Set<number>,
): number {
  let lastChildLine = itemLineNumber;
  for (let ln = itemLineNumber + 1; ln <= doc.lines; ln++) {
    const text = doc.line(ln).text;
    const { quoteDepth: qd, rest } = splitQuotePrefix(text);
    if (!/\S/.test(rest)) continue;
    if (qd < quoteDepth) break;
    if (qd > quoteDepth) {
      lastChildLine = ln;
      continue;
    }
    const ws = rest.match(/^[ \t]*/)?.[0] ?? '';
    const cols = measureIndentCols(ws);
    if (cols > indentCols) {
      lastChildLine = ln;
      continue;
    }
    // Check if an indented code fence was deeper; excludedLines lines already checked by indent
    if (excludedLines.has(ln) && cols > indentCols) {
      lastChildLine = ln;
      continue;
    }
    break;
  }
  return lastChildLine;
}

/**
 * Dispatch a primary edit composed atomically with ordered-list renumbering.
 */
function dispatchWithRenumber(
  view: EditorView,
  primaryChanges: ChangeSpec[],
  primarySelection: EditorSelection,
  userEvent: string,
  touchedNewLines: Array<{ fromLine: number; toLine: number }>,
  forcedStartByFirstLine?: Map<number, number>,
): boolean {
  const { state } = view;
  const primaryChangeSet = ChangeSet.of(primaryChanges, state.doc.length);
  const intermediateDoc = primaryChangeSet.apply(state.doc);

  const renumChanges = computeRenumberChanges(intermediateDoc, {
    oldDoc: state.doc,
    changeSet: primaryChangeSet,
    touchedNewLines,
    forcedStartByFirstLine,
    allowEmptyWithoutSpace: true,
  });

  if (renumChanges.length === 0) {
    view.dispatch({
      changes: primaryChangeSet,
      selection: primarySelection,
      scrollIntoView: true,
      userEvent,
      annotations: orderedListInternalAnnotation.of(true),
    });
    return true;
  }

  const renumChangeSet = ChangeSet.of(renumChanges, intermediateDoc.length);
  const composedChanges = primaryChangeSet.compose(renumChangeSet);
  const finalSelection = primarySelection.map(renumChangeSet, 1);

  view.dispatch({
    changes: composedChanges,
    selection: finalSelection,
    scrollIntoView: true,
    userEvent,
    annotations: orderedListInternalAnnotation.of(true),
  });
  return true;
}

/**
 * Custom Enter handler for ordered lists:
 * - Continues numbering cleanly (including starting from custom numbers > 1 even after a paragraph)
 * - Preserves marker trailing space when splitting right after `N. `
 * - Exits or outdents empty ordered list items (no weird tight->loose blank line jump)
 * - Always renumbers the whole enclosing list atomically
 */
export function handleOrderedListEnter(view: EditorView): boolean {
  const { state } = view;
  if (state.selection.ranges.length !== 1) return false;

  const range = state.selection.main;
  const startLine = state.doc.lineAt(range.from);
  const endLine = state.doc.lineAt(range.to);
  if (startLine.number !== endLine.number) return false;

  const excluded = computeExcludedLines(state.doc, state.doc.lines);
  if (excluded.excludedLines.has(startLine.number)) return false;

  const info = parseOrderedLine(state.doc, startLine.number, true);
  if (!info) return false;

  // Let default Enter handle cursor before/inside marker digits
  if (range.from < info.markerEnd) {
    return false;
  }

  // Case 1: Empty ordered list item (e.g. `2. |` or `2. [ ] |`)
  if (info.isEmpty && range.empty) {
    const parent =
      info.indentCols > 0
        ? findParentListItem(
            state.doc,
            info.lineNumber,
            info.quoteDepth,
            info.indentCols,
            excluded.excludedLines,
          )
        : null;

    if (parent && parent.kind === 'ordered') {
      // Outdent one level to parent ordered list at parent.number + 1
      const nextNum = parent.info.number + 1;
      const insert = `${parent.info.quotePrefix}${parent.info.indent}${nextNum}${parent.info.delimiter} `;
      const primaryChanges: ChangeSpec[] = [{ from: info.lineFrom, to: info.lineTo, insert }];
      const primarySelection = EditorSelection.single(info.lineFrom + insert.length);

      // Any remaining nested items immediately below now belong to this outdented item -> restart at 1
      const forcedStart = new Map<number, number>();
      const nextLn = info.lineNumber + 1;
      if (nextLn <= state.doc.lines && !excluded.excludedLines.has(nextLn)) {
        const below = parseOrderedLine(state.doc, nextLn, true);
        if (below && below.quoteDepth === info.quoteDepth && below.indentCols === info.indentCols) {
          forcedStart.set(nextLn, 1);
        }
      }

      return dispatchWithRenumber(
        view,
        primaryChanges,
        primarySelection,
        'input',
        [{ fromLine: Math.max(1, info.lineNumber - 1), toLine: Math.min(state.doc.lines, info.lineNumber + 1) }],
        forcedStart,
      );
    }

    if (parent && parent.kind === 'bullet') {
      const insert = `${parent.info.quotePrefix}${parent.info.indent}${parent.info.marker} `;
      const primaryChanges: ChangeSpec[] = [{ from: info.lineFrom, to: info.lineTo, insert }];
      const primarySelection = EditorSelection.single(info.lineFrom + insert.length);
      return dispatchWithRenumber(
        view,
        primaryChanges,
        primarySelection,
        'input',
        [{ fromLine: Math.max(1, info.lineNumber - 1), toLine: Math.min(state.doc.lines, info.lineNumber + 1) }],
      );
    }

    // Top-level empty item (or indented without parent): exit list on this line and renumber tail
    const insert = info.quotePrefix;
    const primaryChanges: ChangeSpec[] = [{ from: info.lineFrom, to: info.lineTo, insert }];
    const primarySelection = EditorSelection.single(info.lineFrom + insert.length);
    return dispatchWithRenumber(
      view,
      primaryChanges,
      primarySelection,
      'input',
      [{ fromLine: Math.max(1, info.lineNumber - 1), toLine: Math.min(state.doc.lines, info.lineNumber + 1) }],
    );
  }

  // Case 2: Non-empty ordered list item -> insert next numbered item & renumber list
  const contentStart = info.taskEnd ?? info.markerEnd;
  let splitFrom = range.from;
  // Trim trailing whitespace right before the split ONLY inside content (never eating marker's space!)
  while (splitFrom > contentStart && /[ \t]/.test(state.doc.sliceString(splitFrom - 1, splitFrom))) {
    splitFrom--;
  }

  const nextTask = info.hasTask ? '[ ] ' : '';
  const nextPrefix = `${info.quotePrefix}${info.indent}${info.number + 1}${info.delimiter} ${nextTask}`;
  const insert = `${state.lineBreak}${nextPrefix}`;

  const primaryChanges: ChangeSpec[] = [{ from: splitFrom, to: range.to, insert }];
  const primarySelection = EditorSelection.single(splitFrom + insert.length);

  return dispatchWithRenumber(
    view,
    primaryChanges,
    primarySelection,
    'input',
    [{ fromLine: info.lineNumber, toLine: info.lineNumber + 1 }],
  );
}

/**
 * Custom Backspace handler for ordered lists:
 * - Cursor right after `N. [ ] ` on non-empty item: removes `[ ] ` first
 * - Cursor right after `N. ` (or empty `N. [ ] `): removes the ordered marker cleanly
 *   (instead of CM6's 3-space replacement) and immediately renumbers the entire list
 */
export function handleOrderedListBackspace(view: EditorView): boolean {
  const { state } = view;
  if (state.selection.ranges.length !== 1) return false;

  const range = state.selection.main;
  if (!range.empty) return false;

  const pos = range.from;
  const line = state.doc.lineAt(pos);
  const excluded = computeExcludedLines(state.doc, state.doc.lines);
  if (excluded.excludedLines.has(line.number)) return false;

  const info = parseOrderedLine(state.doc, line.number, false);
  if (!info) return false;

  // Cursor right after task marker `N. [ ] |...`
  if (info.hasTask && info.taskEnd !== null && pos === info.taskEnd) {
    if (!info.isEmpty) {
      // Remove only `[ ] ` so user keeps the numbered item
      view.dispatch({
        changes: { from: info.markerEnd, to: info.taskEnd, insert: '' },
        selection: EditorSelection.cursor(info.markerEnd),
        scrollIntoView: true,
        userEvent: 'delete.backward',
        annotations: orderedListInternalAnnotation.of(true),
      });
      return true;
    }
    // Empty task item `N. [ ] |`: remove whole marker + task and renumber
    const primaryChanges: ChangeSpec[] = [{ from: info.numberFrom, to: info.taskEnd, insert: '' }];
    const primarySelection = EditorSelection.single(info.numberFrom);
    return dispatchWithRenumber(
      view,
      primaryChanges,
      primarySelection,
      'delete.backward',
      [{ fromLine: Math.max(1, info.lineNumber - 1), toLine: Math.min(state.doc.lines, info.lineNumber + 1) }],
    );
  }

  // Cursor right after `N. |...`
  if (pos === info.markerEnd) {
    const primaryChanges: ChangeSpec[] = [{ from: info.numberFrom, to: info.markerEnd, insert: '' }];
    const primarySelection = EditorSelection.single(info.numberFrom);
    return dispatchWithRenumber(
      view,
      primaryChanges,
      primarySelection,
      'delete.backward',
      [{ fromLine: Math.max(1, info.lineNumber - 1), toLine: Math.min(state.doc.lines, info.lineNumber + 1) }],
    );
  }

  return false;
}

/**
 * Custom Tab handler for ordered lists:
 * - Indents item(s) to the exact CommonMark child column of the preceding sibling list item
 * - Starts a new nested list at `1.` (or continues an existing nested list)
 * - Renumbers the outer list cleanly
 */
export function handleOrderedListIndent(view: EditorView): boolean {
  const { state } = view;
  if (state.selection.ranges.length !== 1) return false;

  const range = state.selection.main;
  const fromLine = state.doc.lineAt(range.from).number;
  const toLine =
    range.to > range.from && range.to === state.doc.lineAt(range.to).from
      ? state.doc.lineAt(range.to).number - 1
      : state.doc.lineAt(range.to).number;

  const excluded = computeExcludedLines(state.doc, state.doc.lines);
  for (let ln = fromLine; ln <= toLine; ln++) {
    if (excluded.excludedLines.has(ln)) return false;
  }

  const firstItem = parseOrderedLine(state.doc, fromLine, true);
  if (!firstItem) return false;

  const target = findIndentTargetForItem(state.doc, firstItem, excluded.excludedLines);
  if (!target) return false;

  // Determine lines to indent: either the selected range, or single item + its strictly deeper subtree
  const lastLineToIndent =
    fromLine === toLine
      ? findSubtreeEndLine(
          state.doc,
          firstItem.lineNumber,
          firstItem.quoteDepth,
          firstItem.indentCols,
          excluded.excludedLines,
        )
      : toLine;

  const addedIndent = target.newIndent.startsWith(firstItem.indent)
    ? target.newIndent.slice(firstItem.indent.length)
    : target.newIndent;

  const primaryChanges: ChangeSpec[] = [];
  for (let ln = fromLine; ln <= lastLineToIndent; ln++) {
    const lineObj = state.doc.line(ln);
    const { quotePrefix, rest } = splitQuotePrefix(lineObj.text);
    if (!/\S/.test(rest)) continue;
    const insertPos = lineObj.from + quotePrefix.length;
    if (ln === fromLine && !target.newIndent.startsWith(firstItem.indent)) {
      primaryChanges.push({
        from: insertPos,
        to: insertPos + firstItem.indent.length,
        insert: target.newIndent,
      });
    } else {
      primaryChanges.push({ from: insertPos, to: insertPos, insert: addedIndent });
    }
  }

  if (primaryChanges.length === 0) return false;

  const primaryChangeSet = ChangeSet.of(primaryChanges, state.doc.length);
  const primarySelection = state.selection.map(primaryChangeSet, 1);

  const forcedStart = new Map<number, number>();
  if (!target.joinsExistingSublist) {
    forcedStart.set(fromLine, 1);
  }

  return dispatchWithRenumber(
    view,
    primaryChanges,
    primarySelection,
    'input.indent',
    [{ fromLine: Math.max(1, fromLine - 1), toLine: Math.min(state.doc.lines, lastLineToIndent + 1) }],
    forcedStart,
  );
}

/**
 * Custom Shift-Tab handler for ordered lists:
 * - Outdents nested ordered list item(s) to parent list's indentation
 * - Starts the outdented item at the correct number in the parent list
 * - Restarts remaining nested items below it from `1.` and renumbers the parent tail
 */
export function handleOrderedListOutdent(view: EditorView): boolean {
  const { state } = view;
  if (state.selection.ranges.length !== 1) return false;

  const range = state.selection.main;
  const fromLine = state.doc.lineAt(range.from).number;
  const toLine =
    range.to > range.from && range.to === state.doc.lineAt(range.to).from
      ? state.doc.lineAt(range.to).number - 1
      : state.doc.lineAt(range.to).number;

  const excluded = computeExcludedLines(state.doc, state.doc.lines);
  for (let ln = fromLine; ln <= toLine; ln++) {
    if (excluded.excludedLines.has(ln)) return false;
  }

  const firstItem = parseOrderedLine(state.doc, fromLine, true);
  if (!firstItem || firstItem.indentCols === 0) return false;

  const parent = findParentListItem(
    state.doc,
    firstItem.lineNumber,
    firstItem.quoteDepth,
    firstItem.indentCols,
    excluded.excludedLines,
  );
  const targetIndent = parent ? parent.info.indent : '';
  const targetCols = measureIndentCols(targetIndent);
  const removeCols = Math.max(0, firstItem.indentCols - targetCols);
  if (removeCols === 0) return false;

  const lastLineToOutdent =
    fromLine === toLine
      ? findSubtreeEndLine(
          state.doc,
          firstItem.lineNumber,
          firstItem.quoteDepth,
          firstItem.indentCols,
          excluded.excludedLines,
        )
      : toLine;

  const primaryChanges: ChangeSpec[] = [];
  for (let ln = fromLine; ln <= lastLineToOutdent; ln++) {
    const lineObj = state.doc.line(ln);
    const { quotePrefix, rest } = splitQuotePrefix(lineObj.text);
    if (!/\S/.test(rest)) continue;
    const ws = rest.match(/^[ \t]*/)?.[0] ?? '';
    if (!ws) continue;

    // Remove up to `removeCols` columns of leading whitespace
    let removedChars = 0;
    let removedColCount = 0;
    while (removedChars < ws.length && removedColCount < removeCols) {
      const ch = ws.charCodeAt(removedChars);
      removedColCount += ch === 9 ? 4 - (removedColCount % 4) : 1;
      removedChars++;
    }

    const startPos = lineObj.from + quotePrefix.length;
    if (ln === fromLine) {
      primaryChanges.push({
        from: startPos,
        to: startPos + firstItem.indent.length,
        insert: targetIndent,
      });
    } else if (removedChars > 0) {
      primaryChanges.push({
        from: startPos,
        to: startPos + removedChars,
        insert: '',
      });
    }
  }

  if (primaryChanges.length === 0) return false;

  const primaryChangeSet = ChangeSet.of(primaryChanges, state.doc.length);
  const primarySelection = state.selection.map(primaryChangeSet, -1);

  // If the line right after the outdented block was a sibling at the old indent,
  // it is now a child of the outdented item -> restart it at 1
  const forcedStart = new Map<number, number>();
  const afterLn = lastLineToOutdent + 1;
  if (afterLn <= state.doc.lines && !excluded.excludedLines.has(afterLn)) {
    const afterItem = parseOrderedLine(state.doc, afterLn, true);
    if (
      afterItem &&
      afterItem.quoteDepth === firstItem.quoteDepth &&
      afterItem.indentCols === firstItem.indentCols
    ) {
      forcedStart.set(afterLn, 1);
    }
  }

  return dispatchWithRenumber(
    view,
    primaryChanges,
    primarySelection,
    'input.indent',
    [{ fromLine: Math.max(1, fromLine - 1), toLine: Math.min(state.doc.lines, lastLineToOutdent + 1) }],
    forcedStart,
  );
}

/**
 * Transaction filter that keeps ordered lists numbered cleanly across all remaining
 * editing operations:
 * - Deleting/cutting one or more items or lines in the middle (or at the start)
 * - Forward-deleting numbers or merging lines
 * - Typing a new numbered marker (`N. `) in the middle of an existing list
 * - Editing the first item's number to re-base a whole list (e.g. `1.` -> `5.`)
 * - Pasting items into an existing list
 */
const renumberOrderedListsFilter = EditorState.transactionFilter.of((tr: Transaction) => {
  if (!tr.docChanged) return tr;
  if (tr.annotation(orderedListInternalAnnotation)) return tr;
  if (tr.isUserEvent('undo') || tr.isUserEvent('redo')) return tr;

  const isUserEdit =
    tr.isUserEvent('input') || tr.isUserEvent('delete') || tr.isUserEvent('move');
  if (!isUserEdit) return tr;

  const oldDoc = tr.startState.doc;
  const newDoc = tr.newDoc;

  const touchedOldLines: Array<{ fromLine: number; toLine: number }> = [];
  const touchedNewLines: Array<{ fromLine: number; toLine: number }> = [];
  let hasRelevantLine = false;

  tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    const oldFromLn = oldDoc.lineAt(fromA).number;
    const oldToLn = oldDoc.lineAt(toA).number;
    const newFromLn = newDoc.lineAt(fromB).number;
    const newToLn = newDoc.lineAt(toB).number;

    touchedOldLines.push({ fromLine: oldFromLn, toLine: oldToLn });
    touchedNewLines.push({ fromLine: newFromLn, toLine: newToLn });

    if (!hasRelevantLine) {
      for (let ln = Math.max(1, oldFromLn - 1); ln <= Math.min(oldDoc.lines, oldToLn + 1); ln++) {
        if (ORDERED_QUICK_RE.test(oldDoc.line(ln).text)) {
          hasRelevantLine = true;
          break;
        }
      }
    }
    if (!hasRelevantLine) {
      for (let ln = Math.max(1, newFromLn - 1); ln <= Math.min(newDoc.lines, newToLn + 1); ln++) {
        if (ORDERED_QUICK_RE.test(newDoc.line(ln).text)) {
          hasRelevantLine = true;
          break;
        }
      }
    }
  });

  if (!hasRelevantLine) return tr;

  // Fast skip: if line count didn't change and no touched line's ordered marker changed,
  // this is plain prose editing inside an item's content — do not touch list numbers.
  if (oldDoc.lines === newDoc.lines && touchedOldLines.length === touchedNewLines.length) {
    let anyMarkerChanged = false;
    for (let i = 0; i < touchedNewLines.length; i++) {
      const r = touchedNewLines[i];
      for (let ln = r.fromLine; ln <= r.toLine; ln++) {
        const oldM = parseOrderedLine(oldDoc, ln, false);
        const newM = parseOrderedLine(newDoc, ln, false);
        if (
          Boolean(oldM) !== Boolean(newM) ||
          (oldM &&
            newM &&
            (oldM.number !== newM.number ||
              oldM.delimiter !== newM.delimiter ||
              oldM.indentCols !== newM.indentCols ||
              oldM.quoteDepth !== newM.quoteDepth))
        ) {
          anyMarkerChanged = true;
          break;
        }
      }
      if (anyMarkerChanged) break;
    }
    if (!anyMarkerChanged) return tr;
  }

  // Avoid fighting the user when they delete a single digit from a multi-digit middle item
  // (e.g. `10|. J` + Backspace -> `1. J`), or when editing digits inside a middle item
  const skipLines = new Set<number>();
  if (
    oldDoc.lines === newDoc.lines &&
    touchedNewLines.length === 1 &&
    touchedNewLines[0].fromLine === touchedNewLines[0].toLine
  ) {
    const ln = touchedNewLines[0].fromLine;
    const oldM = parseOrderedLine(oldDoc, ln, false);
    const newM = parseOrderedLine(newDoc, ln, false);

    if (
      oldM &&
      newM &&
      oldM.indentCols === newM.indentCols &&
      oldM.quoteDepth === newM.quoteDepth &&
      oldM.delimiter === newM.delimiter &&
      oldM.number !== newM.number
    ) {
      // If deleting digits in a non-first item (e.g. `10.` -> `1.`), don't restore `10.`
      if (tr.isUserEvent('delete')) {
        skipLines.add(ln);
      }
    }
  }

  const renumChanges = computeRenumberChanges(newDoc, {
    oldDoc,
    changeSet: tr.changes,
    touchedNewLines,
    allowEmptyWithoutSpace: false,
    skipLines: skipLines.size > 0 ? skipLines : undefined,
  });

  if (renumChanges.length === 0) return tr;

  return [
    tr,
    {
      changes: renumChanges,
      sequential: true,
      annotations: orderedListInternalAnnotation.of(true),
    },
  ];
});

const continueOtherMarkdownEnter = insertNewlineContinueMarkupCommand({ nonTightLists: false });

/**
 * CodeMirror 6 extension providing Bear-like ordered list editing:
 * - Automatic renumbering on delete, cut, backspace, enter, indent, outdent, and paste
 * - Starting from the right number in the middle (custom starts, mid-list insertions, nested sublists)
 * - Clean fallback to @codemirror/lang-markdown for bullet lists and blockquotes
 */
export function orderedListExtension(): Extension {
  return [
    Prec.high(
      keymap.of([
        {
          key: 'Enter',
          run: (view) => handleOrderedListEnter(view) || continueOtherMarkdownEnter(view),
        },
        {
          key: 'Backspace',
          run: (view) => handleOrderedListBackspace(view) || deleteMarkupBackward(view),
        },
        {
          key: 'Tab',
          run: handleOrderedListIndent,
        },
        {
          key: 'Shift-Tab',
          run: handleOrderedListOutdent,
        },
      ]),
    ),
    renumberOrderedListsFilter,
  ];
}
