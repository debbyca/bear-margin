import type { Note } from './types';

export interface WikilinkMatch {
  raw: string;
  target: string;
  alias: string | null;
  display: string;
}

/**
 * Extract all [[Target]] and [[Target|Alias]] wikilinks outside code blocks and inline code.
 */
export function extractWikilinks(markdown: string): WikilinkMatch[] {
  const withoutCode = markdown
    .replace(/```[\s\S]*?```/g, '')
    .replace(/~~~[\s\S]*?~~~/g, '')
    .replace(/`[^`\n]+`/g, '');

  const results: WikilinkMatch[] = [];
  const re = /\[\[([^\]|\n]+?)(?:\|([^\]\n]+?))?\]\]/g;
  for (const match of withoutCode.matchAll(re)) {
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

function normalizeLinkKey(s: string): string {
  return s.trim().replace(/\.(md|markdown)$/i, '').toLowerCase();
}

export function resolveNoteByWikilink(target: string, notes: Note[]): Note | null {
  const key = normalizeLinkKey(target);
  if (!key) return null;

  // 1. Exact title match
  const byTitle = notes.find((n) => n.title.trim().toLowerCase() === key);
  if (byTitle) return byTitle;

  // 2. Exact filename match (without .md)
  const byName = notes.find((n) => normalizeLinkKey(n.name) === key);
  if (byName) return byName;

  // 3. Path suffix match (e.g. [[subfolder/note]])
  const byPath = notes.find((n) => normalizeLinkKey(n.pathLower).endsWith(`/${key}`));
  return byPath ?? null;
}

export function findBacklinks(currentNote: Note, allNotes: Note[]): Note[] {
  const results: Note[] = [];
  for (const note of allNotes) {
    if (note.pathLower === currentNote.pathLower) continue;
    const links = extractWikilinks(note.content);
    const pointsHere = links.some((link) => {
      const resolved = resolveNoteByWikilink(link.target, allNotes);
      return resolved?.pathLower === currentNote.pathLower;
    });
    if (pointsHere) {
      results.push(note);
    }
  }
  return results;
}
