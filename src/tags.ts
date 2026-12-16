import type { Note, TagNode } from './types';

const HEX_COLOR_RE = /^[0-9a-fA-F]{3}([0-9a-fA-F]{3})?([0-9a-fA-F]{2})?$/;
const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const FENCE_BACKTICK_RE = /```[\s\S]*?```/g;
const FENCE_TILDE_RE = /~~~[\s\S]*?~~~/g;
const INLINE_CODE_RE = /`[^`\n]+`/g;
const MD_LINK_RE = /\[([^\]]*)\]\([^)]*\)/g;
const BARE_URL_RE = /https?:\/\/\S+/g;
const HEADING_LINE_RE = /^\s*#{1,6}\s+.*$/;
const MULTI_WORD_TAG_RE = /(?:^|[\s([{"'])#([\p{L}\p{N}_][\p{L}\p{N}_\-\s/]*[\p{L}\p{N}_])#(?=$|[\s.,;:!?)\]}"'])/gu;
const SINGLE_TAG_RE = /(?:^|[\s([{"'])#([\p{L}\p{N}_][\p{L}\p{N}_\-/]*)/gu;
const PURE_NUM_RE = /^\d+$/;
const OPEN_TODO_RE = /^[ \t]*(?:[-*+]|\d+\.)[ \t]+\[ \](?:[ \t]|$)/m;

export function isCanvasFile(name: string): boolean {
  return /\.canvas$/i.test(name);
}

export function isTextFile(name: string): boolean {
  return /\.txt$/i.test(name);
}

export function isSupportedNoteFile(name: string): boolean {
  return /\.(md|markdown|txt|canvas)$/i.test(name);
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
  const isCanvas = filename ? isCanvasFile(filename) : Boolean(tryParseCanvasJson(content));
  const markdown = isCanvas ? getCanvasPlainText(content) : content;
  if (!markdown || !markdown.includes('#')) return [];

  const tags = new Set<string>();

  // 1. Strip optional YAML frontmatter at the very top of the file
  const body = markdown.replace(FRONTMATTER_RE, '');

  // 2. Strip fenced code blocks and inline code so # inside code isn't treated as a tag
  const withoutFences = body
    .replace(FENCE_BACKTICK_RE, '')
    .replace(FENCE_TILDE_RE, '')
    .replace(INLINE_CODE_RE, '');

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
  return filename.replace(/\.(md|markdown|txt|canvas)$/i, '');
}

export function extractNoteSnippet(content: string, title: string, filename?: string): string {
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
  if (!content.includes('[ ]')) return false;
  const isCanvas = filename ? isCanvasFile(filename) : Boolean(tryParseCanvasJson(content));
  const markdown = isCanvas ? getCanvasPlainText(content) : content;
  if (!markdown.includes('[ ]')) return false;
  const withoutFences =
    markdown.includes('```') || markdown.includes('~~~')
      ? markdown.replace(FENCE_BACKTICK_RE, '').replace(FENCE_TILDE_RE, '')
      : markdown;
  return OPEN_TODO_RE.test(withoutFences);
}
