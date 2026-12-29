import { isCanvasFile, isCsvFile } from './tags';
import type { Note, TagNode } from './types';

export interface ParsedSearchQuery {
  raw: string;
  isEmpty: boolean;
  /** Positive text terms/phrases (lowercased, deduplicated) */
  includeTerms: string[];
  /** Negated text terms/phrases (lowercased, deduplicated) */
  excludeTerms: string[];
  /** Positive tag filters without leading '#' (lowercased, deduplicated) */
  includeTags: string[];
  /** Negated tag filters without leading '#' (lowercased, deduplicated) */
  excludeTags: string[];
  /** True when user typed a bare `#` token — matches any tagged note */
  requireAnyTag: boolean;
  /** Terms to highlight inside open notes (positive text terms + `#tag` forms) */
  highlightTerms: string[];
}

export interface FlatTagSuggestion {
  tag: string;
  count: number;
}

export interface ActiveTagToken {
  tokenStart: number;
  tokenEnd: number;
  prefix: '#' | '-#' | 'tag:' | '-tag:';
  query: string;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function pushUnique(arr: string[], val: string): void {
  if (val && !arr.includes(val)) arr.push(val);
}

/**
 * Parse a Bear-style search query supporting:
 * - Multi-word AND terms: `launch checklist`
 * - Exact quoted phrases: `"launch checklist"`
 * - Tag search: `#work`, `#work/projects`, `#my tag#`, `tag:work`, `tag:"my tag"`
 * - Negation: `-draft`, `-"in progress"`, `-#archive`, `-tag:archive`
 * - Bare `#` (shows tagged notes while tag autocomplete is open)
 */
export function parseSearchQuery(raw: string): ParsedSearchQuery {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      raw,
      isEmpty: true,
      includeTerms: [],
      excludeTerms: [],
      includeTags: [],
      excludeTags: [],
      requireAnyTag: false,
      highlightTerms: [],
    };
  }

  const includeTerms: string[] = [];
  const excludeTerms: string[] = [];
  const includeTags: string[] = [];
  const excludeTags: string[] = [];
  let requireAnyTag = false;

  const len = trimmed.length;
  let i = 0;

  while (i < len) {
    while (i < len && /\s/.test(trimmed[i])) i++;
    if (i >= len) break;

    let negated = false;
    if (trimmed[i] === '-' && i + 1 < len && !/\s/.test(trimmed[i + 1])) {
      negated = true;
      i++;
    }

    // 1. Tag syntax: #tag, #parent/child, #multi word#
    if (trimmed[i] === '#') {
      i++; // consume '#'
      const start = i;
      if (i >= len || /\s/.test(trimmed[i])) {
        if (!negated) requireAnyTag = true;
        continue;
      }

      // Check for Bear multi-word tag `#multi word#`:
      // stop if we encounter another opening `#` or `-#` token before a closing `#`
      let closingHash = -1;
      for (let j = i; j < len; j++) {
        if (trimmed[j] === '#') {
          const prev = j > i ? trimmed[j - 1] : '';
          const prev2 = j > i + 1 ? trimmed[j - 2] : '';
          const isNewOpeningTag =
            /\s/.test(prev) || (prev === '-' && (j - 1 === i || /\s/.test(prev2)));
          if (isNewOpeningTag) break;
          if (j + 1 >= len || /\s/.test(trimmed[j + 1])) {
            closingHash = j;
            break;
          }
        }
      }

      let tagRaw: string;
      if (closingHash !== -1) {
        tagRaw = trimmed.slice(start, closingHash);
        i = closingHash + 1;
      } else {
        while (i < len && !/\s/.test(trimmed[i])) i++;
        tagRaw = trimmed.slice(start, i);
      }

      const normTag = tagRaw.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
      if (!normTag) {
        if (!negated) requireAnyTag = true;
      } else if (negated) {
        pushUnique(excludeTags, normTag);
      } else {
        pushUnique(includeTags, normTag);
      }
      continue;
    }

    // 2. `tag:...` syntax (supports `tag:work` and `tag:"my tag"`)
    if (
      trimmed.slice(i, i + 4).toLowerCase() === 'tag:' &&
      i + 4 <= len
    ) {
      i += 4;
      let tagRaw = '';
      if (i < len && trimmed[i] === '"') {
        i++;
        const start = i;
        while (i < len && trimmed[i] !== '"') i++;
        tagRaw = trimmed.slice(start, i);
        if (i < len && trimmed[i] === '"') i++;
      } else {
        const start = i;
        while (i < len && !/\s/.test(trimmed[i])) i++;
        tagRaw = trimmed.slice(start, i);
      }
      const normTag = tagRaw
        .trim()
        .replace(/^#+|#+$/g, '')
        .replace(/^\/+|\/+$/g, '')
        .toLowerCase();
      if (!normTag) {
        if (!negated) requireAnyTag = true;
      } else if (negated) {
        pushUnique(excludeTags, normTag);
      } else {
        pushUnique(includeTags, normTag);
      }
      continue;
    }

    // 3. Quoted exact phrase `"..."`
    if (trimmed[i] === '"') {
      i++;
      const start = i;
      while (i < len && trimmed[i] !== '"') i++;
      const phrase = trimmed.slice(start, i).trim().toLowerCase();
      if (i < len && trimmed[i] === '"') i++;
      if (phrase) {
        if (negated) pushUnique(excludeTerms, phrase);
        else pushUnique(includeTerms, phrase);
      }
      continue;
    }

    // 4. Plain word token
    const start = i;
    while (i < len && !/\s/.test(trimmed[i])) i++;
    const word = trimmed.slice(start, i).toLowerCase();
    if (word) {
      if (negated) pushUnique(excludeTerms, word);
      else pushUnique(includeTerms, word);
    }
  }

  const isEmpty =
    includeTerms.length === 0 &&
    excludeTerms.length === 0 &&
    includeTags.length === 0 &&
    excludeTags.length === 0 &&
    !requireAnyTag;

  const highlightTerms: string[] = [];
  for (const t of includeTerms) pushUnique(highlightTerms, t);
  for (const tag of includeTags) pushUnique(highlightTerms, `#${tag}`);

  return {
    raw,
    isEmpty,
    includeTerms,
    excludeTerms,
    includeTags,
    excludeTags,
    requireAnyTag,
    highlightTerms,
  };
}

/**
 * Positive tag matcher: matches exact tag, prefix (`#pro` -> `projects`),
 * nested child (`#work` -> `work/projects`), or nested segment prefix (`#proj` -> `work/projects`).
 */
export function tagMatchesInclude(noteTagLower: string, queryTagLower: string): boolean {
  if (!queryTagLower) return true;
  if (noteTagLower === queryTagLower) return true;
  if (noteTagLower.startsWith(queryTagLower)) return true;
  if (noteTagLower.includes(`/${queryTagLower}`)) return true;
  return false;
}

/**
 * Negative tag matcher (`-#work`): excludes exact tag and nested children (`work/...`),
 * avoiding accidental exclusion of unrelated tags like `workout`.
 */
export function tagMatchesExclude(noteTagLower: string, queryTagLower: string): boolean {
  if (!queryTagLower) return false;
  return noteTagLower === queryTagLower || noteTagLower.startsWith(`${queryTagLower}/`);
}

export interface SearchableNoteFields {
  titleLower: string;
  nameLower: string;
  tagsLower: string[];
  getContentLower: () => string;
}

export function matchesParsedNoteQuery(
  fields: SearchableNoteFields,
  parsed: ParsedSearchQuery,
): boolean {
  if (parsed.isEmpty) return true;

  if (parsed.requireAnyTag && fields.tagsLower.length === 0) {
    return false;
  }

  for (let i = 0; i < parsed.includeTags.length; i++) {
    const qTag = parsed.includeTags[i];
    let found = false;
    for (let j = 0; j < fields.tagsLower.length; j++) {
      if (tagMatchesInclude(fields.tagsLower[j], qTag)) {
        found = true;
        break;
      }
    }
    if (!found) return false;
  }

  for (let i = 0; i < parsed.excludeTags.length; i++) {
    const qTag = parsed.excludeTags[i];
    for (let j = 0; j < fields.tagsLower.length; j++) {
      if (tagMatchesExclude(fields.tagsLower[j], qTag)) {
        return false;
      }
    }
  }

  let contentLowerCache: string | null = null;
  const getContent = (): string => {
    if (contentLowerCache === null) contentLowerCache = fields.getContentLower();
    return contentLowerCache;
  };

  for (let i = 0; i < parsed.includeTerms.length; i++) {
    const term = parsed.includeTerms[i];
    let matched =
      fields.titleLower.includes(term) ||
      fields.nameLower.includes(term) ||
      fields.tagsLower.some((t) => t.includes(term));
    if (!matched) {
      matched = getContent().includes(term);
    }
    if (!matched) return false;
  }

  for (let i = 0; i < parsed.excludeTerms.length; i++) {
    const term = parsed.excludeTerms[i];
    if (
      fields.titleLower.includes(term) ||
      fields.nameLower.includes(term) ||
      fields.tagsLower.some((t) => t.includes(term)) ||
      getContent().includes(term)
    ) {
      return false;
    }
  }

  return true;
}

/**
 * Compute all non-overlapping case-insensitive match ranges in `text` for `terms`.
 * Prefers earlier matches, and longest match when two terms start at the same offset.
 */
export function findMatchRanges(
  text: string,
  terms: string[],
  caseSensitive = false,
): Array<{ from: number; to: number }> {
  if (!text || terms.length === 0) return [];
  const cleanTerms = terms.filter((t) => t.length > 0);
  if (cleanTerms.length === 0) return [];

  const haystack = caseSensitive ? text : text.toLowerCase();
  const needles = cleanTerms.map((t) => (caseSensitive ? t : t.toLowerCase()));
  const rawMatches: Array<{ from: number; to: number }> = [];

  for (const needle of needles) {
    let pos = haystack.indexOf(needle);
    while (pos !== -1) {
      rawMatches.push({ from: pos, to: pos + needle.length });
      pos = haystack.indexOf(needle, pos + 1);
    }
  }

  if (rawMatches.length === 0) return [];

  rawMatches.sort((a, b) => a.from - b.from || b.to - a.to);

  const merged: Array<{ from: number; to: number }> = [];
  let cursor = 0;
  for (const m of rawMatches) {
    if (m.from >= cursor) {
      merged.push(m);
      cursor = m.to;
    }
  }
  return merged;
}

const INLINE_HASH_TAG_RE = /(?:^|[\s([{"'])(#[\p{L}\p{N}_][\p{L}\p{N}_\-/]*)/gu;

/**
 * Find all non-overlapping highlight ranges in document/text content for a list of
 * global search highlight terms (plain terms + `#tag` filters).
 * For `#tag` terms, matches exact tags, child tags (`#work/projects`), and nested segments
 * (`#personal/work`) as well as multi-word `#my tag#` occurrences.
 */
export function findDocumentSearchRanges(
  text: string,
  terms: string[],
): Array<{ from: number; to: number }> {
  if (!text || terms.length === 0) return [];

  const plainTerms: string[] = [];
  const tagTerms: string[] = [];
  for (const t of terms) {
    if (!t) continue;
    if (t.startsWith('#') && t.length > 1) {
      tagTerms.push(t.slice(1).toLowerCase());
    } else {
      plainTerms.push(t.toLowerCase());
    }
  }

  const rawMatches: Array<{ from: number; to: number }> = [];

  if (plainTerms.length > 0) {
    const lower = text.toLowerCase();
    for (const needle of plainTerms) {
      let pos = lower.indexOf(needle);
      while (pos !== -1) {
        rawMatches.push({ from: pos, to: pos + needle.length });
        pos = lower.indexOf(needle, pos + needle.length);
      }
    }
  }

  if (tagTerms.length > 0 && text.includes('#')) {
    const lower = text.toLowerCase();
    // Match inline #tags including hierarchical segment matches
    INLINE_HASH_TAG_RE.lastIndex = 0;
    for (const match of text.matchAll(INLINE_HASH_TAG_RE)) {
      const fullTag = match[1].replace(/\/+$/, '');
      const bodyLower = fullTag.slice(1).toLowerCase();
      if (!bodyLower) continue;
      if (tagTerms.some((q) => tagMatchesInclude(bodyLower, q))) {
        const prefixLen = match[0].length - match[1].length;
        const from = (match.index ?? 0) + prefixLen;
        rawMatches.push({ from, to: from + fullTag.length });
      }
    }
    // Also match multi-word tags `#my tag#`
    for (const qTag of tagTerms) {
      if (!qTag.includes(' ')) continue;
      const needle = `#${qTag}`;
      let pos = lower.indexOf(needle);
      while (pos !== -1) {
        const end = pos + needle.length + (lower[pos + needle.length] === '#' ? 1 : 0);
        rawMatches.push({ from: pos, to: end });
        pos = lower.indexOf(needle, end);
      }
    }
  }

  if (rawMatches.length === 0) return [];

  rawMatches.sort((a, b) => a.from - b.from || b.to - a.to);

  const merged: Array<{ from: number; to: number }> = [];
  let cursor = 0;
  for (const m of rawMatches) {
    if (m.from >= cursor) {
      merged.push(m);
      cursor = m.to;
    }
  }
  return merged;
}

/**
 * Safely escape `text` and wrap matching substrings in `<mark class="search-match-mark">`.
 */
export function highlightTextHtml(
  text: string,
  terms: string[],
  markClass = 'search-match-mark',
): string {
  if (!text) return '';
  if (terms.length === 0) return escapeHtml(text);

  const ranges = findMatchRanges(text, terms);
  if (ranges.length === 0) return escapeHtml(text);

  let out = '';
  let last = 0;
  for (const r of ranges) {
    if (r.from > last) {
      out += escapeHtml(text.slice(last, r.from));
    }
    out += `<mark class="${markClass}">${escapeHtml(text.slice(r.from, r.to))}</mark>`;
    last = r.to;
  }
  if (last < text.length) {
    out += escapeHtml(text.slice(last));
  }
  return out;
}

/**
 * Highlight a tag pill (`tag` without leading `#`) and indicate whether it matched the query.
 */
export function renderHighlightedTagHtml(
  tag: string,
  parsed: ParsedSearchQuery | null,
): { html: string; matched: boolean } {
  if (!parsed || parsed.isEmpty) {
    return { html: `#${escapeHtml(tag)}`, matched: false };
  }

  const tagLower = tag.toLowerCase();
  const matchedByTagFilter = parsed.includeTags.some((qTag) => tagMatchesInclude(tagLower, qTag));
  const matchedByTextTerm = parsed.includeTerms.some((term) => tagLower.includes(term));
  const matched = matchedByTagFilter || matchedByTextTerm || parsed.requireAnyTag;

  const highlightNeedles: string[] = [];
  for (const qTag of parsed.includeTags) {
    if (tagMatchesInclude(tagLower, qTag)) pushUnique(highlightNeedles, qTag);
  }
  for (const term of parsed.includeTerms) {
    if (tagLower.includes(term)) pushUnique(highlightNeedles, term);
  }

  const innerHtml =
    highlightNeedles.length > 0 ? highlightTextHtml(tag, highlightNeedles) : escapeHtml(tag);

  return {
    html: `#${innerHtml}`,
    matched,
  };
}

/**
 * Prioritize tags that match the current search query so they appear in the card's
 * visible badge slots instead of being hidden behind `+N`.
 */
export function orderTagsForSearch(tags: string[], parsed: ParsedSearchQuery | null): string[] {
  if (!parsed || parsed.isEmpty || tags.length <= 1) return tags;
  const matched: string[] = [];
  const rest: string[] = [];
  for (const t of tags) {
    const tl = t.toLowerCase();
    const isMatch =
      parsed.includeTags.some((q) => tagMatchesInclude(tl, q)) ||
      parsed.includeTerms.some((term) => tl.includes(term));
    if (isMatch) matched.push(t);
    else rest.push(t);
  }
  return matched.length > 0 ? [...matched, ...rest] : tags;
}

function cleanSnippetSegment(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/(^|\s)#{1,6}\s+/g, '$1')
    .replace(/[*_~`=>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPlainBodyForSnippet(note: Note): string {
  if (isCsvFile(note.name)) {
    return note.content
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .slice(0, 20)
      .map((line) => line.replace(/"/g, '').split(',').map((c) => c.trim()).filter(Boolean).join(' · '))
      .filter(Boolean)
      .join(' | ');
  }
  if (isCanvasFile(note.name)) {
    try {
      const parsed = JSON.parse(note.content) as {
        nodes?: Array<{ text?: string; label?: string; file?: string; url?: string }>;
      };
      if (Array.isArray(parsed.nodes)) {
        return parsed.nodes
          .map((n) => n.text || n.label || n.file || n.url || '')
          .filter(Boolean)
          .join(' · ');
      }
    } catch {
      return note.snippet;
    }
  }

  // Strip leading YAML frontmatter
  let body = note.content.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
  // Skip first line if it matches the note title (already shown in card title)
  const firstBreak = body.indexOf('\n');
  if (firstBreak !== -1) {
    const firstLine = body.slice(0, firstBreak).replace(/^#+\s*/, '').trim();
    if (firstLine.toLowerCase() === note.title.trim().toLowerCase()) {
      body = body.slice(firstBreak + 1);
    }
  }
  return body;
}

/**
 * Extract a contextual snippet centered around the first matching search term
 * in the note body, falling back to `note.snippet` when the match is in the title/tags.
 */
export function buildSearchSnippet(note: Note, parsed: ParsedSearchQuery | null): string {
  if (!parsed || parsed.isEmpty || parsed.includeTerms.length === 0) {
    return note.snippet;
  }

  const body = extractPlainBodyForSnippet(note);
  if (!body) return note.snippet;

  const bodyLower = body.toLowerCase();
  let bestPos = -1;
  let bestLen = 0;
  for (const term of parsed.includeTerms) {
    const pos = bodyLower.indexOf(term);
    if (pos !== -1 && (bestPos === -1 || pos < bestPos)) {
      bestPos = pos;
      bestLen = term.length;
    }
  }

  if (bestPos === -1) {
    return note.snippet;
  }

  const BEFORE = 48;
  const AFTER = 120;
  let winStart = Math.max(0, bestPos - BEFORE);
  let winEnd = Math.min(body.length, bestPos + bestLen + AFTER);

  // Snap window start forward to a word boundary if we cut mid-word
  if (winStart > 0) {
    const nextSpace = body.indexOf(' ', winStart);
    if (nextSpace !== -1 && nextSpace < bestPos) {
      winStart = nextSpace + 1;
    }
  }
  // Snap window end backward to a word boundary if we cut mid-word
  if (winEnd < body.length) {
    const prevSpace = body.lastIndexOf(' ', winEnd);
    if (prevSpace > bestPos + bestLen) {
      winEnd = prevSpace;
    }
  }

  const cleaned = cleanSnippetSegment(body.slice(winStart, winEnd));
  if (!cleaned) return note.snippet;

  const prefix = winStart > 0 ? '…' : '';
  const suffix = winEnd < body.length ? '…' : '';
  return `${prefix}${cleaned}${suffix}`;
}

/**
 * Detect whether the cursor in a search input is currently editing a tag token
 * (`#...`, `-#...`, `tag:...`, `-tag:...`) for live tag autocomplete.
 */
export function getActiveTagToken(value: string, cursorPos: number): ActiveTagToken | null {
  const pos = Math.max(0, Math.min(cursorPos, value.length));
  // Find token start (previous whitespace)
  let tokenStart = pos;
  while (tokenStart > 0 && !/\s/.test(value[tokenStart - 1])) {
    tokenStart--;
  }
  // Find token end (next whitespace)
  let tokenEnd = pos;
  while (tokenEnd < value.length && !/\s/.test(value[tokenEnd])) {
    tokenEnd++;
  }

  const token = value.slice(tokenStart, tokenEnd);
  if (!token) return null;

  const lower = token.toLowerCase();
  if (lower.startsWith('-#')) {
    return {
      tokenStart,
      tokenEnd,
      prefix: '-#',
      query: token.slice(2).replace(/#$/, '').toLowerCase(),
    };
  }
  if (lower.startsWith('#')) {
    return {
      tokenStart,
      tokenEnd,
      prefix: '#',
      query: token.slice(1).replace(/#$/, '').toLowerCase(),
    };
  }
  if (lower.startsWith('-tag:')) {
    return {
      tokenStart,
      tokenEnd,
      prefix: '-tag:',
      query: token.slice(5).replace(/^["#]+|["#]+$/g, '').toLowerCase(),
    };
  }
  if (lower.startsWith('tag:')) {
    return {
      tokenStart,
      tokenEnd,
      prefix: 'tag:',
      query: token.slice(4).replace(/^["#]+|["#]+$/g, '').toLowerCase(),
    };
  }
  return null;
}

/**
 * Flatten a TagNode tree into a list of `{ tag, count }` entries.
 */
export function flattenTagTree(nodes: TagNode[]): FlatTagSuggestion[] {
  const out: FlatTagSuggestion[] = [];
  const walk = (list: TagNode[]) => {
    for (const node of list) {
      out.push({ tag: node.fullPath, count: node.totalCount });
      if (node.children.length > 0) walk(node.children);
    }
  };
  walk(nodes);
  return out;
}

/**
 * Suggest matching tags from `tagTree` for the active tag autocomplete fragment.
 */
export function suggestTags(
  tagTree: TagNode[],
  query: string,
  limit = 10,
): FlatTagSuggestion[] {
  const flat = flattenTagTree(tagTree);
  const q = query.trim().replace(/^\/+/, '').toLowerCase();

  if (!q) {
    return flat
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
      .slice(0, limit);
  }

  const scored: Array<{ item: FlatTagSuggestion; rank: number }> = [];
  for (const item of flat) {
    const tl = item.tag.toLowerCase();
    if (tl === q) {
      scored.push({ item, rank: 0 });
    } else if (tl.startsWith(`${q}/`) || tl.startsWith(q)) {
      scored.push({ item, rank: 1 });
    } else if (tl.includes(`/${q}`)) {
      scored.push({ item, rank: 2 });
    } else if (tl.includes(q)) {
      scored.push({ item, rank: 3 });
    }
  }

  scored.sort(
    (a, b) =>
      a.rank - b.rank ||
      b.item.count - a.item.count ||
      a.item.tag.localeCompare(b.item.tag),
  );

  return scored.slice(0, limit).map((s) => s.item);
}

/**
 * Format a chosen tag for insertion into the search input.
 */
export function formatTagForSearchInsert(
  prefix: ActiveTagToken['prefix'],
  tag: string,
): string {
  if (prefix === 'tag:' || prefix === '-tag:') {
    return /\s/.test(tag) ? `${prefix}"${tag}" ` : `${prefix}${tag} `;
  }
  return /\s/.test(tag) ? `${prefix}${tag}# ` : `${prefix}${tag} `;
}
