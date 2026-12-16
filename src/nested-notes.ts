import { isCanvasFile } from './tags';
import type { Note } from './types';

export interface BreadcrumbItem {
  label: string;
  folderPath: string;
  note: Note | null;
}

export interface ChildFolderItem {
  name: string;
  pathDisplay: string;
  pathLower: string;
  notes: Note[];
  subfolders: ChildFolderItem[];
  totalNoteCount: number;
}

export interface NoteChildrenSummary {
  companionFolderDisplay: string;
  companionFolderLower: string;
  directNotes: Note[];
  directFolders: ChildFolderItem[];
  totalCount: number;
}

export interface ThreadedNoteItem {
  note: Note;
  children: ThreadedNoteItem[];
  totalDescendants: number;
}

/**
 * Group a flat (already-sorted) list of notes into a Margin-style threaded tree.
 * A note whose path lies inside another note's companion folder becomes a child of
 * its nearest ancestor note present in the list. Sibling order is preserved.
 */
export function buildThreadedNoteTree(notes: Note[]): ThreadedNoteItem[] {
  const byCompanionFolder = new Map<string, ThreadedNoteItem>();
  const itemByPath = new Map<string, ThreadedNoteItem>();

  for (const note of notes) {
    const item: ThreadedNoteItem = { note, children: [], totalDescendants: 0 };
    itemByPath.set(note.pathLower, item);
    byCompanionFolder.set(getCompanionFolderPath(note.pathLower), item);
  }

  const roots: ThreadedNoteItem[] = [];

  for (const note of notes) {
    const item = itemByPath.get(note.pathLower)!;
    let parentItem: ThreadedNoteItem | null = null;
    let dir = getParentDirPath(note.pathLower);

    while (dir) {
      const candidate = byCompanionFolder.get(dir);
      if (candidate && candidate.note.pathLower !== note.pathLower) {
        parentItem = candidate;
        break;
      }
      dir = getParentDirPath(dir);
    }

    if (parentItem) {
      parentItem.children.push(item);
    } else {
      roots.push(item);
    }
  }

  const computeCounts = (item: ThreadedNoteItem): number => {
    let total = 0;
    for (const child of item.children) {
      total += 1 + computeCounts(child);
    }
    item.totalDescendants = total;
    return total;
  };

  for (const root of roots) {
    computeCounts(root);
  }

  return roots;
}

/**
 * Normalize a slash-separated path without trailing slash (root is '').
 */
export function normalizePath(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === '/') return '';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

/**
 * Parent directory of a file or folder path.
 * e.g. '/Notes/Project/Subnote.md' -> '/Notes/Project'
 */
export function getParentDirPath(pathDisplay: string): string {
  const norm = normalizePath(pathDisplay);
  const idx = norm.lastIndexOf('/');
  if (idx <= 0) return '';
  return norm.slice(0, idx);
}

/**
 * Margin-style companion folder for a note: same directory + filename without extension.
 * e.g. '/Notes/Project.md' -> '/Notes/Project'
 */
export function getCompanionFolderPath(notePathDisplay: string): string {
  const norm = normalizePath(notePathDisplay);
  const stem = norm.replace(/\.(md|markdown|txt|canvas)$/i, '');
  return stem;
}

/**
 * Return the stem (filename without extension) of a note or file path.
 */
export function getPathStem(pathDisplay: string): string {
  const norm = normalizePath(pathDisplay);
  const base = norm.slice(norm.lastIndexOf('/') + 1);
  return base.replace(/\.(md|markdown|txt|canvas)$/i, '');
}

/**
 * Find the companion parent note for a given folder path, if one exists.
 * e.g. '/Notes/Project' -> Note at '/Notes/Project.md' (or .markdown/.canvas)
 */
export function findCompanionNoteForFolder(
  folderPathLower: string,
  allNotes: Note[],
): Note | null {
  const norm = normalizePath(folderPathLower).toLowerCase();
  if (!norm) return null;
  return (
    allNotes.find((n) => getCompanionFolderPath(n.pathLower) === norm) ?? null
  );
}

/**
 * Compute breadcrumb ancestors for a note relative to the workspace root folder.
 * Returns an empty array if the note sits directly at the workspace root.
 */
export function getNoteBreadcrumbs(
  note: Note,
  allNotes: Note[],
  workspaceRootDisplay: string,
): BreadcrumbItem[] {
  const rootNorm = normalizePath(workspaceRootDisplay);
  const rootLower = rootNorm.toLowerCase();
  const parentNorm = getParentDirPath(note.pathDisplay);
  const parentLower = parentNorm.toLowerCase();

  if (!parentNorm || parentLower === rootLower) return [];

  // Strip workspace root prefix if present
  let rel = parentNorm;
  let basePrefix = '';
  if (rootNorm && parentLower.startsWith(`${rootLower}/`)) {
    rel = parentNorm.slice(rootNorm.length + 1);
    basePrefix = rootNorm;
  } else {
    rel = parentNorm.replace(/^\/+/, '');
  }

  const segments = rel.split('/').filter(Boolean);
  const crumbs: BreadcrumbItem[] = [];
  let acc = basePrefix;

  for (const seg of segments) {
    acc = acc ? `${acc}/${seg}` : `/${seg}`;
    const companion = findCompanionNoteForFolder(acc.toLowerCase(), allNotes);
    crumbs.push({
      label: companion ? companion.title : seg,
      folderPath: acc,
      note: companion,
    });
  }

  return crumbs;
}

/**
 * Collect all folder paths implied by notes + explicitly tracked folders.
 */
function buildFolderDisplayMap(
  allNotes: Note[],
  explicitFolders: Iterable<string>,
): Map<string, string> {
  const map = new Map<string, string>(); // pathLower -> pathDisplay

  const addWithAncestors = (folderDisplay: string) => {
    let cur = normalizePath(folderDisplay);
    while (cur) {
      const lower = cur.toLowerCase();
      if (!map.has(lower)) {
        map.set(lower, cur);
      }
      cur = getParentDirPath(cur);
    }
  };

  for (const f of explicitFolders) {
    addWithAncestors(f);
  }
  for (const n of allNotes) {
    addWithAncestors(getParentDirPath(n.pathDisplay));
  }

  return map;
}

function buildFolderItem(
  folderDisplay: string,
  allNotes: Note[],
  folderMap: Map<string, string>,
): ChildFolderItem {
  const norm = normalizePath(folderDisplay);
  const lower = norm.toLowerCase();
  const name = norm.slice(norm.lastIndexOf('/') + 1);

  const directNotes = allNotes
    .filter((n) => getParentDirPath(n.pathLower) === lower)
    .sort((a, b) => a.title.localeCompare(b.title));

  const companionLowers = new Set(
    directNotes.map((n) => getCompanionFolderPath(n.pathLower)),
  );

  const directSubfolderDisplays: string[] = [];
  for (const [subLower, subDisplay] of folderMap.entries()) {
    if (subLower === lower) continue;
    if (getParentDirPath(subLower) === lower && !companionLowers.has(subLower)) {
      directSubfolderDisplays.push(subDisplay);
    }
  }
  directSubfolderDisplays.sort((a, b) => a.localeCompare(b));

  const subfolders = directSubfolderDisplays.map((sub) =>
    buildFolderItem(sub, allNotes, folderMap),
  );

  const nestedCount = subfolders.reduce((acc, s) => acc + s.totalNoteCount, 0);

  return {
    name,
    pathDisplay: norm,
    pathLower: lower,
    notes: directNotes,
    subfolders,
    totalNoteCount: directNotes.length + nestedCount,
  };
}

/**
 * Count how many direct + nested items exist inside a note's companion folder.
 */
export function countNestedItemsForNote(
  note: Note,
  allNotes: Note[],
  explicitFolders: Iterable<string>,
): number {
  const companionLower = getCompanionFolderPath(note.pathLower);
  const prefix = `${companionLower}/`;
  let count = 0;
  for (const n of allNotes) {
    if (n.pathLower.startsWith(prefix)) count++;
  }
  if (count > 0) return count;
  for (const f of explicitFolders) {
    const fLower = normalizePath(f).toLowerCase();
    if (fLower.startsWith(prefix)) count++;
  }
  return count;
}

/**
 * Get the Margin-style "Inside this note" children: direct child notes and
 * direct child folders inside `<parentDir>/<noteStem>/`.
 */
export function getChildrenForNote(
  note: Note,
  allNotes: Note[],
  explicitFolders: Iterable<string>,
): NoteChildrenSummary {
  const companionFolderDisplay = getCompanionFolderPath(note.pathDisplay);
  const companionFolderLower = companionFolderDisplay.toLowerCase();
  const folderMap = buildFolderDisplayMap(allNotes, explicitFolders);

  const directNotes = allNotes
    .filter((n) => getParentDirPath(n.pathLower) === companionFolderLower)
    .sort((a, b) => {
      // Keep notes sorted alphabetically, with Markdown before Canvas on ties
      const cmp = a.title.localeCompare(b.title);
      if (cmp !== 0) return cmp;
      return Number(isCanvasFile(a.name)) - Number(isCanvasFile(b.name));
    });

  // Companion folders belonging to direct child notes are represented by those child notes
  const childCompanionLowers = new Set(
    directNotes.map((n) => getCompanionFolderPath(n.pathLower)),
  );

  const directFolderDisplays: string[] = [];
  for (const [fLower, fDisplay] of folderMap.entries()) {
    if (fLower === companionFolderLower) continue;
    if (
      getParentDirPath(fLower) === companionFolderLower &&
      !childCompanionLowers.has(fLower)
    ) {
      directFolderDisplays.push(fDisplay);
    }
  }
  directFolderDisplays.sort((a, b) => a.localeCompare(b));

  const directFolders = directFolderDisplays.map((fDisplay) =>
    buildFolderItem(fDisplay, allNotes, folderMap),
  );

  return {
    companionFolderDisplay,
    companionFolderLower,
    directNotes,
    directFolders,
    totalCount: directNotes.length + directFolders.length,
  };
}
