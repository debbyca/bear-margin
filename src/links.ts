import { getCanvasPlainText, isCanvasFile } from './tags';
import type { Note } from './types';

export interface WikilinkMatch {
  raw: string;
  target: string;
  alias: string | null;
  display: string;
}

const FENCE_BACKTICK_RE = /```[\s\S]*?```/g;
const FENCE_TILDE_RE = /~~~[\s\S]*?~~~/g;
const INLINE_CODE_RE = /`[^`\n]+`/g;
const WIKILINK_RE = /\[\[([^\]|\n]+?)(?:\|([^\]\n]+?))?\]\]/g;

/**
 * Extract all [[Target]] and [[Target|Alias]] wikilinks outside code blocks and inline code.
 */
export function extractWikilinks(markdown: string): WikilinkMatch[] {
  if (!markdown.includes('[[')) return [];
  const withoutCode =
    markdown.includes('`') || markdown.includes('~')
      ? markdown
          .replace(FENCE_BACKTICK_RE, '')
          .replace(FENCE_TILDE_RE, '')
          .replace(INLINE_CODE_RE, '')
      : markdown;

  if (!withoutCode.includes('[[')) return [];

  const results: WikilinkMatch[] = [];
  WIKILINK_RE.lastIndex = 0;
  for (const match of withoutCode.matchAll(WIKILINK_RE)) {
    const target = match[1].trim();
    if (!target) continue;
    const alias = match[2]?.trim() || null;
    results.push({
      raw: match[0],
      target,
      alias,
      display: alias ?? target,
    });
  }
  return results;
}

export function normalizeLinkKey(s: string): string {
  return s.trim().replace(/\.(md|markdown|txt|canvas)$/i, '').toLowerCase();
}

export function resolveNoteByWikilink(target: string, notes: Note[]): Note | null {
  const trimmed = target.trim();
  if (!trimmed) return null;
  const lowerTarget = trimmed.toLowerCase();

  // 0. If the target explicitly specifies an extension (.md/.markdown/.txt/.canvas), prefer exact filename/path match
  if (/\.(md|markdown|txt|canvas)$/i.test(lowerTarget)) {
    const byExactName = notes.find((n) => n.name.toLowerCase() === lowerTarget);
    if (byExactName) return byExactName;
    const byExactPath = notes.find(
      (n) => n.pathLower === lowerTarget || n.pathLower.endsWith(`/${lowerTarget}`),
    );
    if (byExactPath) return byExactPath;
  }

  const key = normalizeLinkKey(trimmed);
  if (!key) return null;

  // 1. Exact title match
  const byTitle = notes.find((n) => n.title.trim().toLowerCase() === key);
  if (byTitle) return byTitle;

  // 2. Exact filename match (without extension)
  const byName = notes.find((n) => normalizeLinkKey(n.name) === key);
  if (byName) return byName;

  // 3. Path suffix match (e.g. [[subfolder/note]])
  const byPath = notes.find((n) => normalizeLinkKey(n.pathLower).endsWith(`/${key}`));
  return byPath ?? null;
}

function extractCanvasLinkedTargets(content: string): string[] {
  const targets: string[] = [];
  try {
    const parsed = JSON.parse(content) as { nodes?: Array<{ type?: string; file?: string }> };
    if (Array.isArray(parsed?.nodes)) {
      for (const node of parsed.nodes) {
        if (node.type === 'file' && typeof node.file === 'string' && node.file.trim()) {
          targets.push(node.file.trim());
        }
      }
    }
  } catch {
    // ignore malformed JSON
  }
  const plainText = getCanvasPlainText(content);
  for (const link of extractWikilinks(plainText)) {
    targets.push(link.target);
  }
  return targets;
}

export function extractNoteLinkTargets(note: Note): string[] {
  if (isCanvasFile(note.name)) {
    return extractCanvasLinkedTargets(note.content);
  }
  if (!note.content.includes('[[')) return [];
  return extractWikilinks(note.content).map((l) => l.target);
}

export function findBacklinks(currentNote: Note, allNotes: Note[]): Note[] {
  const results: Note[] = [];
  for (const note of allNotes) {
    if (note.pathLower === currentNote.pathLower) continue;
    const targets = isCanvasFile(note.name)
      ? extractCanvasLinkedTargets(note.content)
      : extractWikilinks(note.content).map((l) => l.target);

    const pointsHere = targets.some((target) => {
      const resolved = resolveNoteByWikilink(target, allNotes);
      return resolved?.pathLower === currentNote.pathLower;
    });
    if (pointsHere) {
      results.push(note);
    }
  }
  return results;
}
