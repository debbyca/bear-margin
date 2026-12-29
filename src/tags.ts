import type { Note, TagNode } from './types';

const HEX_COLOR_RE = /^[0-9a-fA-F]{3}([0-9a-fA-F]{3})?([0-9a-fA-F]{2})?$/;
const FRONTMATTER_RE = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const FENCE_OPEN_RE = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_RE = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;
const HTML_PRE_RE = /<pre\b[^>]*>[\s\S]*?<\/pre>/gi;
const HTML_CODE_RE = /<code\b[^>]*>[\s\S]*?<\/code>/gi;
const MD_LINK_RE = /\[([^\]]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g;
const BARE_URL_RE = /https?:\/\/\S+/g;
const HEADING_LINE_RE = /^\s*#{1,6}\s+.*$/;
const BLOCK_SINGLE_LINE_RE =
  /^[ \t>]*$|^[ \t>]*#{1,6}(?:[ \t]|$)|^[ \t>]*(?:---+|\*\*\*+|___+)[ \t]*$|^[ \t>]*\|/;
const LIST_ITEM_START_RE = /^[ \t>]*(?:[-*+]|\d+[.)])[ \t]+/;
const MULTI_WORD_TAG_RE = /(?:^|[\s([{"'])#([\p{L}\p{N}_][\p{L}\p{N}_\-\s/]*[\p{L}\p{N}_])#(?=$|[\s.,;:!?)\]}"'])/gu;
const SINGLE_TAG_RE = /(?:^|[\s([{"'])#([\p{L}\p{N}_][\p{L}\p{N}_\-/]*)/gu;
const PURE_NUM_RE = /^\d+$/;
const OPEN_TODO_RE = /^[ \t]*(?:[-*+]|\d+\.)[ \t]+\[ \](?:[ \t]|$)/m;
// Non-whitespace, non-tag-char placeholder so stripping inline code never glues
// surrounding whitespace onto a following `#` or bridges a multi-word tag across code.
const CODE_PLACEHOLDER = '\uFFFC';

function parseBlockquotePrefix(line: string): { quoteDepth: number; rest: string } {
  let pos = 0;
  let quoteDepth = 0;
  while (pos < line.length) {
    let sp = 0;
    while (pos + sp < line.length && line[pos + sp] === ' ' && sp < 3) sp++;
    if (pos + sp < line.length && line[pos + sp] === '>') {
      quoteDepth++;
      pos += sp + 1;
      if (pos < line.length && line[pos] === ' ') pos++;
    } else {
      break;
    }
  }
  return { quoteDepth, rest: line.slice(pos) };
}

/**
 * Strip CommonMark fenced code blocks (backtick and tilde fences, 3+ chars,
 * including fences nested in blockquotes/lists and unclosed fences to EOF).
 * Preserves line breaks so lines before and after a fence are never merged.
 */
export function stripFencedCodeBlocks(markdown: string): string {
  if (!markdown.includes('```') && !markdown.includes('~~~')) return markdown;

  const lines = markdown.split(/\r?\n/);
  const out: string[] = new Array<string>(lines.length);
  let activeFenceChar = '';
  let activeFenceLen = 0;
  let activeQuoteDepth = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const { quoteDepth, rest } = parseBlockquotePrefix(line);

    if (activeFenceChar) {
      if (activeQuoteDepth > 0 && quoteDepth < activeQuoteDepth) {
        activeFenceChar = '';
        activeFenceLen = 0;
        activeQuoteDepth = 0;
      } else {
        out[i] = '';
        const closeMatch = FENCE_CLOSE_RE.exec(rest);
        if (
          closeMatch &&
          closeMatch[1][0] === activeFenceChar &&
          closeMatch[1].length >= activeFenceLen
        ) {
          activeFenceChar = '';
          activeFenceLen = 0;
          activeQuoteDepth = 0;
        }
        continue;
      }
    }

    const openMatch = FENCE_OPEN_RE.exec(rest);
    if (openMatch) {
      const fence = openMatch[1];
      const fenceChar = fence[0];
      const info = openMatch[2];
      // Per CommonMark §4.5, a backtick fence info string cannot contain backticks;
      // lines like ```#tag``` are inline code spans, not fenced code blocks.
      if (!(fenceChar === '`' && info.includes('`'))) {
        activeFenceChar = fenceChar;
        activeFenceLen = fence.length;
        activeQuoteDepth = quoteDepth;
        out[i] = '';
        continue;
      }
    }

    out[i] = line;
  }

  return out.join('\n');
}

function replaceCodePreserveLines(span: string): string {
  if (!span.includes('\n')) return CODE_PLACEHOLDER;
  const newlineCount = span.split('\n').length - 1;
  return CODE_PLACEHOLDER + '\n'.repeat(newlineCount) + CODE_PLACEHOLDER;
}

/**
 * Strip CommonMark inline code spans (`...`, ``...``, etc.) within a single block/line.
 * Honors backslash escapes outside code spans, exact delimiter lengths, and
 * non-escaping inside code spans (CommonMark §6.1).
 */
export function stripInlineCode(text: string): string {
  if (!text.includes('`')) return text;

  let out = '';
  const len = text.length;
  let i = 0;

  while (i < len) {
    const ch = text[i];

    // Backslash escapes apply outside code spans (CommonMark §2.4):
    // \` is a literal backtick; \\` is an escaped backslash followed by a real opener.
    if (ch === '\\' && i + 1 < len) {
      out += ch + text[i + 1];
      i += 2;
      continue;
    }

    if (ch === '`') {
      let openEnd = i + 1;
      while (openEnd < len && text[openEnd] === '`') openEnd++;
      const tickLen = openEnd - i;

      // Find the first closing run of the exact same backtick count (no escaping inside code)
      let search = openEnd;
      let matchEnd = -1;
      while (search < len) {
        if (text[search] === '`') {
          let runEnd = search + 1;
          while (runEnd < len && text[runEnd] === '`') runEnd++;
          if (runEnd - search === tickLen) {
            matchEnd = runEnd;
            break;
          }
          search = runEnd;
        } else {
          search++;
        }
      }

      if (matchEnd !== -1) {
        out += replaceCodePreserveLines(text.slice(i, matchEnd));
        i = matchEnd;
        continue;
      }

      // Unmatched backtick run -> literal text
      out += text.slice(i, openEnd);
      i = openEnd;
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

function stripInlineCodeAcrossBlocks(text: string): string {
  if (!text.includes('`')) return text;

  const lines = text.split(/\r?\n/);
  const outLines: string[] = [];
  let chunk: string[] = [];

  const flushChunk = (): void => {
    if (chunk.length === 0) return;
    const joined = chunk.join('\n');
    outLines.push(joined.includes('`') ? stripInlineCode(joined) : joined);
    chunk = [];
  };

  for (const line of lines) {
    if (BLOCK_SINGLE_LINE_RE.test(line)) {
      flushChunk();
      outLines.push(line.includes('`') ? stripInlineCode(line) : line);
    } else if (LIST_ITEM_START_RE.test(line)) {
      flushChunk();
      chunk.push(line);
    } else {
      chunk.push(line);
    }
  }
  flushChunk();

  return outLines.join('\n');
}

function stripMarkdownCode(markdown: string): string {
  let result = stripFencedCodeBlocks(markdown);
  if (result.includes('`')) {
    result = stripInlineCodeAcrossBlocks(result);
  }
  if (result.includes('<')) {
    result = result
      .replace(HTML_PRE_RE, replaceCodePreserveLines)
      .replace(HTML_CODE_RE, replaceCodePreserveLines);
  }
  return result;
}

export function isCanvasFile(name: string): boolean {
  return /\.canvas$/i.test(name);
}

export function isCsvFile(name: string): boolean {
  return /\.csv$/i.test(name);
}

export function isTextFile(name: string): boolean {
  return /\.txt$/i.test(name);
}

export function isSupportedNoteFile(name: string): boolean {
  return /\.(md|markdown|txt|canvas|csv)$/i.test(name);
}

interface ParsedCanvasSummary {
  nodes: Array<{
    type?: string;
    text?: string;
    label?: string;
    file?: string;
    url?: string;
  }>;
  edges: unknown[];
}

function tryParseCanvasJson(content: string): ParsedCanvasSummary | null {
  const trimmed = content.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed) as { nodes?: unknown; edges?: unknown };
    if (!parsed || typeof parsed !== 'object') return null;
    if (!Array.isArray(parsed.nodes) && !Array.isArray(parsed.edges)) return null;
    return {
      nodes: Array.isArray(parsed.nodes) ? parsed.nodes : [],
      edges: Array.isArray(parsed.edges) ? parsed.edges : [],
    };
  } catch {
    return null;
  }
}

export function getCanvasPlainText(content: string): string {
  const parsed = tryParseCanvasJson(content);
  if (!parsed) return '';
  return parsed.nodes
    .map((n) => [n.text, n.label].filter((v): v is string => typeof v === 'string' && v.trim().length > 0).join('\n'))
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Extract Bear-style inline tags (#tag, #parent/child/sub, #multi word/tag#).
 * Leading YAML frontmatter is ignored. For .canvas files, extracts tags from node text/labels.
 */
export function extractTags(content: string, filename?: string): string[] {
  if (filename && isCsvFile(filename)) return [];
  const isCanvas = filename ? isCanvasFile(filename) : Boolean(tryParseCanvasJson(content));
  const markdown = isCanvas ? getCanvasPlainText(content) : content;
  if (!markdown || !markdown.includes('#')) return [];

  const tags = new Set<string>();

  // 1. Strip optional YAML frontmatter at the very top of the file
  const body = markdown.replace(FRONTMATTER_RE, '');

  // 2. Strip fenced code blocks, inline code spans, and HTML <code>/<pre> so # inside code isn't treated as a tag
  const withoutFences = stripMarkdownCode(body);
  if (!withoutFences.includes('#')) return [];

  // 3. Strip markdown links and bare URLs so URL fragments (#section) aren't treated as tags
  const withoutUrls = withoutFences
    .replace(MD_LINK_RE, '$1')
    .replace(BARE_URL_RE, '');

  if (!withoutUrls.includes('#')) return [];

  // 4. Process line by line, skipping Markdown headings (# Heading)
  for (const rawLine of withoutUrls.split(/\r?\n/)) {
    if (!rawLine.includes('#')) continue;
    const line = rawLine.replace(HEADING_LINE_RE, '');
    if (!line.includes('#')) continue;

    // Bear multi-word tags with trailing #: #book notes/sci fi#
    let remaining = line;
    MULTI_WORD_TAG_RE.lastIndex = 0;
    for (const match of line.matchAll(MULTI_WORD_TAG_RE)) {
      const cleaned = normalizeTag(match[1]);
      if (cleaned) tags.add(cleaned);
      remaining = remaining.replace(match[0], ' ');
    }

    // Standard single/nested tags: #tag or #parent/child/grandchild
    SINGLE_TAG_RE.lastIndex = 0;
    for (const match of remaining.matchAll(SINGLE_TAG_RE)) {
      const candidate = match[1].replace(/\/+$/, '');
      if (!candidate) continue;
      // Ignore pure numbers (#123) or hex color codes (#ff00aa)
      if (PURE_NUM_RE.test(candidate) || HEX_COLOR_RE.test(candidate)) continue;
      const cleaned = normalizeTag(candidate);
      if (cleaned) tags.add(cleaned);
    }
  }

  return Array.from(tags).sort((a, b) => a.localeCompare(b));
}

export function normalizeTag(raw: string): string {
  const trimmed = raw
    .trim()
    .replace(/^#+|#+$/g, '')
    .replace(/\s*\/\s*/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\s+/g, ' ');
  return trimmed;
}

export function extractNoteTitle(content: string, filename: string): string {
  if (isCanvasFile(filename)) {
    return filename.replace(/\.canvas$/i, '');
  }
  if (isCsvFile(filename)) {
    return filename.replace(/\.csv$/i, '');
  }
  const withoutFm = content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
  for (const line of withoutFm.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const headingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      return headingMatch[1].replace(/\s*#+\s*$/, '').trim();
    }
    // Use first non-empty line if it's not purely tags
    if (!/^(#[\p{L}\p{N}_\-/]+\s*)+$/u.test(trimmed)) {
      return trimmed.slice(0, 80);
    }
  }
  return filename.replace(/\.(md|markdown|txt|canvas|csv)$/i, '');
}

export function extractNoteSnippet(content: string, title: string, filename?: string): string {
  if (filename && isCsvFile(filename)) {
    const lines = content
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0);
    if (lines.length === 0) return 'Empty sheet';
    const headers = lines[0]
      .split(',')
      .map((h) => h.replace(/^"|"$/g, '').trim())
      .filter(Boolean);
    const dataRows = Math.max(0, lines.length - 1);
    const colCount = Math.max(1, headers.length);
    const meta = `${dataRows} ${dataRows === 1 ? 'row' : 'rows'} · ${colCount} ${colCount === 1 ? 'col' : 'cols'}`;
    return headers.length > 0 ? `${meta} — ${headers.slice(0, 4).join(', ')}`.slice(0, 140) : meta;
  }
  const isCanvas = filename ? isCanvasFile(filename) : Boolean(tryParseCanvasJson(content));
  if (isCanvas) {
    const parsed = tryParseCanvasJson(content);
    if (!parsed) return 'Invalid canvas JSON';
    const nodeCount = parsed.nodes.length;
    const edgeCount = parsed.edges.length;
    if (nodeCount === 0 && edgeCount === 0) return 'Empty canvas';
    const parts: string[] = [];
    parts.push(`${nodeCount} ${nodeCount === 1 ? 'card' : 'cards'}`);
    if (edgeCount > 0) {
      parts.push(`${edgeCount} ${edgeCount === 1 ? 'link' : 'links'}`);
    }
    const firstText = parsed.nodes
      .map((n) => (typeof n.text === 'string' ? n.text : typeof n.label === 'string' ? n.label : ''))
      .map((t) => t.replace(/[#*_~`>\[\]]/g, '').replace(/\s+/g, ' ').trim())
      .find(Boolean);
    return firstText ? `${parts.join(' · ')} — ${firstText}`.slice(0, 140) : parts.join(' · ');
  }

  const withoutFm = content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
  const lines = withoutFm
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => {
      if (!l) return false;
      if (/^#{1,6}\s+/.test(l) && l.replace(/^#{1,6}\s+/, '').trim() === title) return false;
      if (/^(#[\p{L}\p{N}_\-/]+#?\s*)+$/u.test(l)) return false;
      return true;
    });

  const plain = lines
    .slice(0, 3)
    .join(' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return plain.slice(0, 140);
}

/**
 * Build a Bear-style nested tag tree from all notes.
 * Parent tags include notes tagged with any of their descendant tags.
 */
export function buildTagTree(notes: Note[]): TagNode[] {
  interface MutableNode {
    name: string;
    fullPath: string;
    directNotes: Set<string>;
    allNotes: Set<string>;
    children: Map<string, MutableNode>;
  }

  const root = new Map<string, MutableNode>();

  for (const note of notes) {
    for (const tag of note.tags) {
      const parts = tag.split('/').filter(Boolean);
      let currentMap = root;
      let pathSoFar = '';

      parts.forEach((part, idx) => {
        pathSoFar = pathSoFar ? `${pathSoFar}/${part}` : part;
        const key = part.toLowerCase();
        let node = currentMap.get(key);
        if (!node) {
          node = {
            name: part,
            fullPath: pathSoFar,
            directNotes: new Set(),
            allNotes: new Set(),
            children: new Map(),
          };
          currentMap.set(key, node);
        }
        node.allNotes.add(note.id);
        if (idx === parts.length - 1) {
          node.directNotes.add(note.id);
        }
        currentMap = node.children;
      });
    }
  }

  function toTagNodes(map: Map<string, MutableNode>): TagNode[] {
    return Array.from(map.values())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((node) => ({
        name: node.name,
        fullPath: node.fullPath,
        directCount: node.directNotes.size,
        totalCount: node.allNotes.size,
        children: toTagNodes(node.children),
      }));
  }

  return toTagNodes(root);
}

export function noteMatchesTag(note: Note, selectedTag: string): boolean {
  const target = selectedTag.toLowerCase();
  const prefix = `${target}/`;
  return note.tags.some((t) => {
    const lower = t.toLowerCase();
    return lower === target || lower.startsWith(prefix);
  });
}

/**
 * Returns true if the Markdown note contains at least one unchecked task item
 * (- [ ] ..., * [ ] ..., + [ ] ..., or 1. [ ] ...) outside fenced code blocks.
 */
export function hasOpenTodo(content: string, filename?: string): boolean {
  if (filename && isCsvFile(filename)) return false;
  if (!content.includes('[ ]')) return false;
  const isCanvas = filename ? isCanvasFile(filename) : Boolean(tryParseCanvasJson(content));
  const markdown = isCanvas ? getCanvasPlainText(content) : content;
  if (!markdown.includes('[ ]')) return false;
  const withoutFences = stripFencedCodeBlocks(markdown);
  return OPEN_TODO_RE.test(withoutFences);
}
