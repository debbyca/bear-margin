import { extractNoteLinkTargets, normalizeLinkKey } from './links';
import {
  type BreadcrumbItem,
  type ChildFolderItem,
  getCompanionFolderPath,
  getParentDirPath,
  type NoteChildrenSummary,
  normalizePath,
} from './nested-notes';
import {
  matchesParsedNoteQuery,
  parseSearchQuery,
  type ParsedSearchQuery,
} from './search';
import { buildTagTree, isCanvasFile } from './tags';
import type { FilterSelection, Note, SortOrder, TagNode } from './types';
import {
  buildFlashcardDecks,
  type CalendarSpan,
  extractNoteTokens,
  type FlashcardDeck,
  type FlashcardItem,
  type IndexedTask,
  type NoteTokens,
  type ProjectSummary,
  type TargetDateMarker,
  type TimeBlock,
} from './workspace-tokens';

const EXT_RE = /\.(md|markdown|txt|canvas|csv)$/i;
const TITLE_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

interface IndexedMeta {
  note: Note;
  modifiedMs: number;
  titleLower: string;
  nameLower: string;
  stemLower: string;
  pathStemLower: string;
  tagsLower: string[];
  tagsJoinedLower: string;
  contentLower: string | null;
  tokens: NoteTokens;
  parentDirLower: string;
  companionFolderLower: string;
  outboundTargets: string[] | null;
}

export interface SidebarCounts {
  all: number;
  projects: number;
  tasks: number;
  flashcards: number;
  starred: number;
  untagged: number;
}

/**
 * In-memory O(1) index over all loaded notes and folders.
 * Eliminates O(N^2) backlink scans, O(N) per-keystroke lookups, repeated Date parsing,
 * repeated regex scanning for open todos, and repeated folder-tree scans.
 */
export class NoteIndex {
  private notes: Note[] = [];
  private folders: string[] = [];
  private byPath = new Map<string, IndexedMeta>();

  // Wikilink resolution maps
  private byExactName = new Map<string, Note>();
  private byTitle = new Map<string, Note>();
  private byStem = new Map<string, Note>();

  // Backlinks reverse index (built lazily, updated incrementally on edits)
  private backlinksBuilt = false;
  private backlinksByTarget = new Map<string, Set<string>>();
  private outboundResolved = new Map<string, Set<string>>();

  // Folder & nested-note indices (built lazily, invalidated on structural change)
  private folderIndexBuilt = false;
  private companionNoteByFolder = new Map<string, Note>();
  private notesByParentDir = new Map<string, Note[]>();
  private folderDisplayByLower = new Map<string, string>();
  private subfoldersByParentDir = new Map<string, Set<string>>();
  private nestedCountByFolder = new Map<string, number>();

  // Cached tag tree & counts
  private tagTreeCache: TagNode[] | null = null;
  private projectCount = 0;
  private openTaskCount = 0;
  private untaggedCount = 0;
  private flashcardDecksCache: FlashcardDeck[] | null = null;
  private calendarActiveDatesCache: Set<string> | null = null;

  private buildMeta(note: Note): IndexedMeta {
    const ms = Date.parse(note.serverModified);
    const tagsLower = note.tags.map((t) => t.toLowerCase());
    const tokens = extractNoteTokens(note);
    return {
      note,
      modifiedMs: Number.isNaN(ms) ? 0 : ms,
      titleLower: note.title.trim().toLowerCase(),
      nameLower: note.name.toLowerCase(),
      stemLower: normalizeLinkKey(note.name),
      pathStemLower: normalizeLinkKey(note.pathLower),
      tagsLower,
      tagsJoinedLower: tagsLower.join(' '),
      contentLower: null,
      tokens,
      parentDirLower: getParentDirPath(note.pathLower),
      companionFolderLower: getCompanionFolderPath(note.pathLower),
      outboundTargets: null,
    };
  }

  private countActiveTasks(tokens: NoteTokens): number {
    let c = 0;
    for (const t of tokens.tasks) {
      if (t.status !== 'done') c++;
    }
    return c;
  }

  /**
   * Full rebuild when the note array is replaced (initial load, sync, folder switch).
   */
  rebuild(notes: Note[], folders: string[]): void {
    this.notes = notes;
    this.folders = folders;
    this.byPath.clear();
    this.byExactName.clear();
    this.byTitle.clear();
    this.byStem.clear();
    this.backlinksBuilt = false;
    this.backlinksByTarget.clear();
    this.outboundResolved.clear();
    this.folderIndexBuilt = false;
    this.tagTreeCache = null;
    this.flashcardDecksCache = null;
    this.calendarActiveDatesCache = null;
    this.projectCount = 0;
    this.openTaskCount = 0;
    this.untaggedCount = 0;

    for (const note of notes) {
      const meta = this.buildMeta(note);
      this.byPath.set(note.pathLower, meta);

      if (!this.byExactName.has(meta.nameLower)) {
        this.byExactName.set(meta.nameLower, note);
      }
      if (meta.titleLower && !this.byTitle.has(meta.titleLower)) {
        this.byTitle.set(meta.titleLower, note);
      }
      if (meta.stemLower && !this.byStem.has(meta.stemLower)) {
        this.byStem.set(meta.stemLower, note);
      }
      if (meta.tokens.isProject) this.projectCount++;
      this.openTaskCount += this.countActiveTasks(meta.tokens);
      if (note.tags.length === 0) this.untaggedCount++;
    }
  }

  getByPath(pathLower: string | null): Note | null {
    if (!pathLower) return null;
    return this.byPath.get(pathLower)?.note ?? null;
  }

  hasPath(pathLower: string): boolean {
    return this.byPath.has(pathLower);
  }

  /**
   * Incrementally update a single note after an edit or save.
   * Returns flags indicating what changed so callers can skip unnecessary UI work.
   */
  updateNote(
    note: Note,
    oldPathLower?: string,
  ): {
    tagsChanged: boolean;
    todoChanged: boolean;
    titleChanged: boolean;
    pathChanged: boolean;
  } {
    const prevKey = oldPathLower ?? note.pathLower;
    const prev = this.byPath.get(prevKey);
    const pathChanged = Boolean(oldPathLower && oldPathLower !== note.pathLower);

    if (!prev) {
      // Newly added note
      const meta = this.buildMeta(note);
      this.byPath.set(note.pathLower, meta);
      if (!this.byExactName.has(meta.nameLower)) this.byExactName.set(meta.nameLower, note);
      if (meta.titleLower && !this.byTitle.has(meta.titleLower)) this.byTitle.set(meta.titleLower, note);
      if (meta.stemLower && !this.byStem.has(meta.stemLower)) this.byStem.set(meta.stemLower, note);
      if (meta.tokens.isProject) this.projectCount++;
      const activeTasks = this.countActiveTasks(meta.tokens);
      this.openTaskCount += activeTasks;
      if (note.tags.length === 0) this.untaggedCount++;
      this.tagTreeCache = null;
      this.flashcardDecksCache = null;
      this.calendarActiveDatesCache = null;
      this.folderIndexBuilt = false;
      this.backlinksBuilt = false;
      return { tagsChanged: true, todoChanged: activeTasks > 0 || meta.tokens.isProject, titleChanged: true, pathChanged: true };
    }

    const nextMs = Date.parse(note.serverModified);
    const nextTitleLower = note.title.trim().toLowerCase();
    const nextTagsLower = note.tags.map((t) => t.toLowerCase());
    const nextTokens = extractNoteTokens(note);
    const prevActiveTasks = this.countActiveTasks(prev.tokens);
    const nextActiveTasks = this.countActiveTasks(nextTokens);

    const titleChanged = prev.titleLower !== nextTitleLower;
    const todoChanged =
      prevActiveTasks !== nextActiveTasks ||
      prev.tokens.tasks.length !== nextTokens.tasks.length ||
      prev.tokens.isProject !== nextTokens.isProject ||
      prev.tokens.flashcards.length !== nextTokens.flashcards.length ||
      prev.tokens.spans.length !== nextTokens.spans.length ||
      prev.tokens.timeBlocks.length !== nextTokens.timeBlocks.length;
    const tagsChanged =
      prev.tagsLower.length !== nextTagsLower.length ||
      prev.tagsLower.some((t, i) => t !== nextTagsLower[i]);

    if (prev.tokens.isProject !== nextTokens.isProject) {
      this.projectCount += nextTokens.isProject ? 1 : -1;
    }
    this.openTaskCount += nextActiveTasks - prevActiveTasks;

    const prevUntagged = prev.tagsLower.length === 0;
    const nextUntagged = nextTagsLower.length === 0;
    if (prevUntagged !== nextUntagged) {
      this.untaggedCount += nextUntagged ? 1 : -1;
    }

    if (tagsChanged) {
      this.tagTreeCache = null;
    }
    this.flashcardDecksCache = null;
    this.calendarActiveDatesCache = null;

    if (pathChanged) {
      this.byPath.delete(prevKey);
      this.folderIndexBuilt = false;
      this.backlinksBuilt = false;
      this.rebuildLookupMaps();
    } else if (titleChanged) {
      // Update title lookup map; other notes' wikilinks might now resolve differently
      if (prev.titleLower && this.byTitle.get(prev.titleLower) === note) {
        this.byTitle.delete(prev.titleLower);
      }
      if (nextTitleLower && !this.byTitle.has(nextTitleLower)) {
        this.byTitle.set(nextTitleLower, note);
      }
      this.backlinksBuilt = false;
    }

    prev.note = note;
    prev.modifiedMs = Number.isNaN(nextMs) ? 0 : nextMs;
    prev.titleLower = nextTitleLower;
    prev.nameLower = note.name.toLowerCase();
    prev.stemLower = normalizeLinkKey(note.name);
    prev.pathStemLower = normalizeLinkKey(note.pathLower);
    prev.tagsLower = nextTagsLower;
    prev.tagsJoinedLower = nextTagsLower.join(' ');
    prev.contentLower = null; // Recomputed lazily on next search
    prev.tokens = nextTokens;
    prev.parentDirLower = getParentDirPath(note.pathLower);
    prev.companionFolderLower = getCompanionFolderPath(note.pathLower);
    prev.outboundTargets = null;

    if (pathChanged) {
      this.byPath.set(note.pathLower, prev);
    }

    // Incrementally update backlink edges for this note if the graph is already built
    if (this.backlinksBuilt) {
      this.updateBacklinkEdgesForNote(prev);
    }

    return { tagsChanged, todoChanged, titleChanged, pathChanged };
  }

  removeNote(pathLower: string): void {
    const prev = this.byPath.get(pathLower);
    if (!prev) return;
    this.byPath.delete(pathLower);
    if (prev.tokens.isProject) this.projectCount--;
    this.openTaskCount -= this.countActiveTasks(prev.tokens);
    if (prev.tagsLower.length === 0) this.untaggedCount--;
    this.tagTreeCache = null;
    this.flashcardDecksCache = null;
    this.calendarActiveDatesCache = null;
    this.folderIndexBuilt = false;
    this.backlinksBuilt = false;
    this.rebuildLookupMaps();
  }

  addFolder(folderDisplay: string): void {
    const norm = normalizePath(folderDisplay);
    if (!norm) return;
    const lower = norm.toLowerCase();
    if (!this.folders.some((f) => f.toLowerCase() === lower)) {
      this.folders.push(norm);
    }
    this.folderIndexBuilt = false;
  }

  private rebuildLookupMaps(): void {
    this.byExactName.clear();
    this.byTitle.clear();
    this.byStem.clear();
    for (const meta of this.byPath.values()) {
      if (!this.byExactName.has(meta.nameLower)) {
        this.byExactName.set(meta.nameLower, meta.note);
      }
      if (meta.titleLower && !this.byTitle.has(meta.titleLower)) {
        this.byTitle.set(meta.titleLower, meta.note);
      }
      if (meta.stemLower && !this.byStem.has(meta.stemLower)) {
        this.byStem.set(meta.stemLower, meta.note);
      }
    }
  }

  // ---------- Sidebar Counts & Tag Tree ----------

  getCounts(starredNotes: Set<string>): SidebarCounts {
    let starred = 0;
    for (const p of starredNotes) {
      if (this.byPath.has(p)) starred++;
    }
    return {
      all: this.byPath.size,
      projects: this.projectCount,
      tasks: this.openTaskCount,
      flashcards: this.getFlashcardDecks().length,
      starred,
      untagged: this.untaggedCount,
    };
  }

  getNoteTokens(pathLower: string | null): NoteTokens | null {
    if (!pathLower) return null;
    return this.byPath.get(pathLower)?.tokens ?? null;
  }

  private buildProjectSummary(meta: IndexedMeta): ProjectSummary {
    const { note, tokens } = meta;
    let doneTasks = 0;
    let inProgressTasks = 0;
    let blockedTasks = 0;
    let openTasks = 0;
    for (const t of tokens.tasks) {
      if (t.status === 'done') doneTasks++;
      else if (t.status === 'in-progress') inProgressTasks++;
      else if (t.status === 'blocked') blockedTasks++;
      else openTasks++;
    }
    const totalTasks = tokens.tasks.length;
    const percent = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;
    return {
      note,
      projectTags: tokens.projectTags,
      targetDate: tokens.projectTargetDate ?? tokens.activeMilestone?.targetDate ?? null,
      span: tokens.spans[0] ?? null,
      activeMilestone: tokens.activeMilestone,
      totalTasks,
      doneTasks,
      inProgressTasks,
      blockedTasks,
      openTasks,
      percent,
    };
  }

  getProjectSummary(pathLower: string | null): ProjectSummary | null {
    if (!pathLower) return null;
    const meta = this.byPath.get(pathLower);
    if (!meta || !meta.tokens.isProject) return null;
    return this.buildProjectSummary(meta);
  }

  getProjects(
    searchQuery: string,
    sortOrder: SortOrder,
    pinnedNotes: Set<string>,
    statusFilter: 'all' | 'active' | 'completed' = 'all',
  ): ProjectSummary[] {
    const parsed = parseSearchQuery(searchQuery);
    const matched: Array<{ meta: IndexedMeta; summary: ProjectSummary }> = [];

    for (const note of this.notes) {
      const meta = this.byPath.get(note.pathLower);
      if (!meta || !meta.tokens.isProject) continue;
      if (!parsed.isEmpty && !this.matchesQuery(meta, parsed)) continue;
      const summary = this.buildProjectSummary(meta);
      const isComplete = summary.totalTasks > 0 && summary.doneTasks === summary.totalTasks;
      if (statusFilter === 'active' && isComplete) continue;
      if (statusFilter === 'completed' && !isComplete) continue;
      matched.push({ meta, summary });
    }

    matched.sort((a, b) => {
      const aPinned = pinnedNotes.has(a.meta.note.pathLower) ? 1 : 0;
      const bPinned = pinnedNotes.has(b.meta.note.pathLower) ? 1 : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;

      switch (sortOrder) {
        case 'modified-asc':
          return a.meta.modifiedMs - b.meta.modifiedMs;
        case 'title-asc':
          return TITLE_COLLATOR.compare(a.meta.note.title, b.meta.note.title);
        case 'title-desc':
          return TITLE_COLLATOR.compare(b.meta.note.title, a.meta.note.title);
        case 'modified-desc':
        default:
          return b.meta.modifiedMs - a.meta.modifiedMs;
      }
    });

    return matched.map((m) => m.summary);
  }

  getAllTasks(): IndexedTask[] {
    const out: IndexedTask[] = [];
    for (const meta of this.byPath.values()) {
      if (meta.tokens.tasks.length > 0) {
        out.push(...meta.tokens.tasks);
      }
    }
    return out;
  }

  getAllSpans(): CalendarSpan[] {
    const out: CalendarSpan[] = [];
    for (const meta of this.byPath.values()) {
      if (meta.tokens.spans.length > 0) {
        out.push(...meta.tokens.spans);
      }
    }
    out.sort((a, b) => a.startDate.localeCompare(b.startDate) || a.label.localeCompare(b.label));
    return out;
  }

  getAllTargetMarkers(): TargetDateMarker[] {
    const out: TargetDateMarker[] = [];
    for (const meta of this.byPath.values()) {
      if (meta.tokens.targetMarkers.length > 0) {
        out.push(...meta.tokens.targetMarkers);
      }
    }
    out.sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label));
    return out;
  }

  getAllTimeBlocks(): TimeBlock[] {
    const out: TimeBlock[] = [];
    for (const meta of this.byPath.values()) {
      if (meta.tokens.timeBlocks.length > 0) {
        out.push(...meta.tokens.timeBlocks);
      }
    }
    out.sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.startMinutes - b.startMinutes ||
        a.endMinutes - b.endMinutes ||
        a.lineNumber - b.lineNumber,
    );
    return out;
  }

  getTimeBlocksByDate(isoDate: string): TimeBlock[] {
    const out: TimeBlock[] = [];
    for (const meta of this.byPath.values()) {
      for (const tb of meta.tokens.timeBlocks) {
        if (tb.date === isoDate) out.push(tb);
      }
    }
    out.sort(
      (a, b) =>
        a.startMinutes - b.startMinutes ||
        a.endMinutes - b.endMinutes ||
        a.lineNumber - b.lineNumber,
    );
    return out;
  }

  getDailyNotesByDate(isoDate: string): Note[] {
    const out: Note[] = [];
    for (const meta of this.byPath.values()) {
      if (meta.tokens.dailyDates.includes(isoDate)) {
        out.push(meta.note);
      }
    }
    return out;
  }

  getAllDailyNotesMap(): Map<string, Note[]> {
    const map = new Map<string, Note[]>();
    for (const meta of this.byPath.values()) {
      for (const d of meta.tokens.dailyDates) {
        let arr = map.get(d);
        if (!arr) {
          arr = [];
          map.set(d, arr);
        }
        arr.push(meta.note);
      }
    }
    return map;
  }

  getCalendarActiveDates(): Set<string> {
    if (this.calendarActiveDatesCache) return this.calendarActiveDatesCache;
    const dates = new Set<string>();
    for (const meta of this.byPath.values()) {
      for (const t of meta.tokens.tasks) {
        if (t.dueDate && t.status !== 'done') dates.add(t.dueDate);
      }
      for (const m of meta.tokens.targetMarkers) {
        dates.add(m.date);
      }
      for (const tb of meta.tokens.timeBlocks) {
        dates.add(tb.date);
      }
      for (const d of meta.tokens.dailyDates) {
        dates.add(d);
      }
    }
    this.calendarActiveDatesCache = dates;
    return dates;
  }

  getFlashcardDecks(): FlashcardDeck[] {
    if (this.flashcardDecksCache) return this.flashcardDecksCache;
    const allCards: FlashcardItem[] = [];
    const titles = new Map<string, string>();
    for (const meta of this.byPath.values()) {
      if (meta.tokens.flashcards.length > 0) {
        allCards.push(...meta.tokens.flashcards);
        titles.set(meta.note.pathLower, meta.note.title);
      }
    }
    this.flashcardDecksCache = buildFlashcardDecks(allCards, titles);
    return this.flashcardDecksCache;
  }

  getTagTree(): TagNode[] {
    if (!this.tagTreeCache) {
      this.tagTreeCache = buildTagTree(this.notes);
    }
    return this.tagTreeCache;
  }

  // ---------- Filtering & Sorting ----------

  getFilteredNotes(
    filter: FilterSelection,
    searchQuery: string,
    sortOrder: SortOrder,
    pinnedNotes: Set<string>,
    starredNotes: Set<string>,
  ): Note[] {
    const parsed = parseSearchQuery(searchQuery);
    const tagTarget = filter.kind === 'tag' ? filter.tag.toLowerCase() : '';
    const tagPrefix = tagTarget ? `${tagTarget}/` : '';

    const matched: IndexedMeta[] = [];

    // Fast path when viewing Starred notes: iterate starred set if smaller than notes
    if (filter.kind === 'starred' && starredNotes.size < this.notes.length / 4) {
      for (const p of starredNotes) {
        const meta = this.byPath.get(p);
        if (!meta) continue;
        if (!parsed.isEmpty && !this.matchesQuery(meta, parsed)) continue;
        matched.push(meta);
      }
    } else {
      for (const note of this.notes) {
        const meta = this.byPath.get(note.pathLower);
        if (!meta) continue;

        if (filter.kind === 'starred' && !starredNotes.has(note.pathLower)) continue;
        if (filter.kind === 'projects' && !meta.tokens.isProject) continue;
        if (filter.kind === 'untagged' && meta.tagsLower.length > 0) continue;
        if (filter.kind === 'tag') {
          let tagOk = false;
          for (let i = 0; i < meta.tagsLower.length; i++) {
            const t = meta.tagsLower[i];
            if (t === tagTarget || t.startsWith(tagPrefix)) {
              tagOk = true;
              break;
            }
          }
          if (!tagOk) continue;
        }

        if (!parsed.isEmpty && !this.matchesQuery(meta, parsed)) continue;
        matched.push(meta);
      }
    }

    matched.sort((a, b) => {
      const aPinned = pinnedNotes.has(a.note.pathLower) ? 1 : 0;
      const bPinned = pinnedNotes.has(b.note.pathLower) ? 1 : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;

      switch (sortOrder) {
        case 'modified-asc':
          return a.modifiedMs - b.modifiedMs;
        case 'title-asc':
          return TITLE_COLLATOR.compare(a.note.title, b.note.title);
        case 'title-desc':
          return TITLE_COLLATOR.compare(b.note.title, a.note.title);
        case 'modified-desc':
        default:
          return b.modifiedMs - a.modifiedMs;
      }
    });

    const out = new Array<Note>(matched.length);
    for (let i = 0; i < matched.length; i++) {
      out[i] = matched[i].note;
    }
    return out;
  }

  private matchesQuery(meta: IndexedMeta, parsed: ParsedSearchQuery): boolean {
    return matchesParsedNoteQuery(
      {
        titleLower: meta.titleLower,
        nameLower: meta.nameLower,
        tagsLower: meta.tagsLower,
        getContentLower: () => {
          if (meta.contentLower === null) {
            meta.contentLower = meta.note.content.toLowerCase();
          }
          return meta.contentLower;
        },
      },
      parsed,
    );
  }

  // ---------- O(1) Wikilink Resolution & Backlinks ----------

  resolveWikilink(target: string): Note | null {
    const trimmed = target.trim();
    if (!trimmed) return null;
    const lowerTarget = trimmed.toLowerCase();

    if (EXT_RE.test(lowerTarget)) {
      const byExactName = this.byExactName.get(lowerTarget);
      if (byExactName) return byExactName;
      const directPath = this.byPath.get(lowerTarget)?.note;
      if (directPath) return directPath;
      const suffix = `/${lowerTarget}`;
      for (const note of this.notes) {
        if (note.pathLower.endsWith(suffix)) return note;
      }
    }

    const key = normalizeLinkKey(trimmed);
    if (!key) return null;

    const byTitle = this.byTitle.get(key);
    if (byTitle) return byTitle;

    const byStem = this.byStem.get(key);
    if (byStem) return byStem;

    // Path suffix match (only needed when target has a slash, e.g. [[subfolder/note]])
    if (key.includes('/')) {
      const suffix = `/${key}`;
      for (const meta of this.byPath.values()) {
        if (meta.pathStemLower.endsWith(suffix)) return meta.note;
      }
    }

    return null;
  }

  private ensureBacklinksBuilt(): void {
    if (this.backlinksBuilt) return;
    this.backlinksByTarget.clear();
    this.outboundResolved.clear();

    for (const meta of this.byPath.values()) {
      this.addBacklinkEdgesForNote(meta);
    }
    this.backlinksBuilt = true;
  }

  private addBacklinkEdgesForNote(meta: IndexedMeta): void {
    if (meta.outboundTargets === null) {
      meta.outboundTargets = extractNoteLinkTargets(meta.note);
    }
    if (meta.outboundTargets.length === 0) return;

    const sourcePath = meta.note.pathLower;
    let resolvedSet: Set<string> | null = null;

    for (const target of meta.outboundTargets) {
      const resolved = this.resolveWikilink(target);
      if (!resolved || resolved.pathLower === sourcePath) continue;

      if (!resolvedSet) {
        resolvedSet = new Set();
        this.outboundResolved.set(sourcePath, resolvedSet);
      }
      resolvedSet.add(resolved.pathLower);

      let sources = this.backlinksByTarget.get(resolved.pathLower);
      if (!sources) {
        sources = new Set();
        this.backlinksByTarget.set(resolved.pathLower, sources);
      }
      sources.add(sourcePath);
    }
  }

  private updateBacklinkEdgesForNote(meta: IndexedMeta): void {
    const sourcePath = meta.note.pathLower;
    const prevTargets = this.outboundResolved.get(sourcePath);
    if (prevTargets) {
      for (const targetPath of prevTargets) {
        const sources = this.backlinksByTarget.get(targetPath);
        if (sources) {
          sources.delete(sourcePath);
          if (sources.size === 0) this.backlinksByTarget.delete(targetPath);
        }
      }
      this.outboundResolved.delete(sourcePath);
    }
    this.addBacklinkEdgesForNote(meta);
  }

  getBacklinks(currentNote: Note): Note[] {
    this.ensureBacklinksBuilt();
    const sources = this.backlinksByTarget.get(currentNote.pathLower);
    if (!sources || sources.size === 0) return [];
    const results: Note[] = [];
    for (const srcPath of sources) {
      const note = this.byPath.get(srcPath)?.note;
      if (note) results.push(note);
    }
    return results;
  }

  // ---------- O(1) / O(children) Nested Notes & Breadcrumbs ----------

  private ensureFolderIndexBuilt(): void {
    if (this.folderIndexBuilt) return;

    this.companionNoteByFolder.clear();
    this.notesByParentDir.clear();
    this.folderDisplayByLower.clear();
    this.subfoldersByParentDir.clear();
    this.nestedCountByFolder.clear();

    const addFolderWithAncestors = (folderDisplay: string) => {
      let cur = normalizePath(folderDisplay);
      while (cur) {
        const lower = cur.toLowerCase();
        const existed = this.folderDisplayByLower.has(lower);
        if (!existed) {
          this.folderDisplayByLower.set(lower, cur);
          const parent = getParentDirPath(lower);
          let siblings = this.subfoldersByParentDir.get(parent);
          if (!siblings) {
            siblings = new Set();
            this.subfoldersByParentDir.set(parent, siblings);
          }
          siblings.add(lower);
        } else {
          break; // Ancestors already added
        }
        cur = getParentDirPath(cur);
      }
    };

    for (const f of this.folders) {
      addFolderWithAncestors(f);
    }

    for (const meta of this.byPath.values()) {
      const { note, parentDirLower, companionFolderLower } = meta;
      if (!this.companionNoteByFolder.has(companionFolderLower)) {
        this.companionNoteByFolder.set(companionFolderLower, note);
      }

      let dirNotes = this.notesByParentDir.get(parentDirLower);
      if (!dirNotes) {
        dirNotes = [];
        this.notesByParentDir.set(parentDirLower, dirNotes);
      }
      dirNotes.push(note);

      addFolderWithAncestors(getParentDirPath(note.pathDisplay));

      // Increment nested note count for every ancestor folder
      let anc = parentDirLower;
      while (anc) {
        this.nestedCountByFolder.set(anc, (this.nestedCountByFolder.get(anc) ?? 0) + 1);
        anc = getParentDirPath(anc);
      }
    }

    this.folderIndexBuilt = true;
  }

  getBreadcrumbs(note: Note, workspaceRootDisplay: string): BreadcrumbItem[] {
    this.ensureFolderIndexBuilt();

    const rootNorm = normalizePath(workspaceRootDisplay);
    const rootLower = rootNorm.toLowerCase();
    const parentNorm = getParentDirPath(note.pathDisplay);
    const parentLower = parentNorm.toLowerCase();

    if (!parentNorm || parentLower === rootLower) return [];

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
      const companion = this.companionNoteByFolder.get(acc.toLowerCase()) ?? null;
      crumbs.push({
        label: companion ? companion.title : seg,
        folderPath: acc,
        note: companion,
      });
    }

    return crumbs;
  }

  countNestedItemsForNote(note: Note): number {
    this.ensureFolderIndexBuilt();
    const companionLower = getCompanionFolderPath(note.pathLower);
    const noteCount = this.nestedCountByFolder.get(companionLower) ?? 0;
    if (noteCount > 0) return noteCount;
    const directSubs = this.subfoldersByParentDir.get(companionLower);
    return directSubs ? directSubs.size : 0;
  }

  private buildFolderItem(folderLower: string): ChildFolderItem {
    const norm = this.folderDisplayByLower.get(folderLower) ?? folderLower;
    const name = norm.slice(norm.lastIndexOf('/') + 1);

    const directNotes = [...(this.notesByParentDir.get(folderLower) ?? [])].sort((a, b) =>
      TITLE_COLLATOR.compare(a.title, b.title),
    );

    const companionLowers = new Set(
      directNotes.map((n) => getCompanionFolderPath(n.pathLower)),
    );

    const subLowers = Array.from(this.subfoldersByParentDir.get(folderLower) ?? []).filter(
      (sub) => !companionLowers.has(sub),
    );
    subLowers.sort((a, b) =>
      TITLE_COLLATOR.compare(
        this.folderDisplayByLower.get(a) ?? a,
        this.folderDisplayByLower.get(b) ?? b,
      ),
    );

    const subfolders = subLowers.map((sub) => this.buildFolderItem(sub));
    const nestedCount = subfolders.reduce((acc, s) => acc + s.totalNoteCount, 0);

    return {
      name,
      pathDisplay: norm,
      pathLower: folderLower,
      notes: directNotes,
      subfolders,
      totalNoteCount: directNotes.length + nestedCount,
    };
  }

  getChildrenForNote(note: Note): NoteChildrenSummary {
    this.ensureFolderIndexBuilt();
    const companionFolderDisplay = getCompanionFolderPath(note.pathDisplay);
    const companionFolderLower = companionFolderDisplay.toLowerCase();

    const directNotes = [...(this.notesByParentDir.get(companionFolderLower) ?? [])].sort(
      (a, b) => {
        const cmp = TITLE_COLLATOR.compare(a.title, b.title);
        if (cmp !== 0) return cmp;
        return Number(isCanvasFile(a.name)) - Number(isCanvasFile(b.name));
      },
    );

    const childCompanionLowers = new Set(
      directNotes.map((n) => getCompanionFolderPath(n.pathLower)),
    );

    const directSubLowers = Array.from(
      this.subfoldersByParentDir.get(companionFolderLower) ?? [],
    ).filter((fLower) => !childCompanionLowers.has(fLower));

    directSubLowers.sort((a, b) =>
      TITLE_COLLATOR.compare(
        this.folderDisplayByLower.get(a) ?? a,
        this.folderDisplayByLower.get(b) ?? b,
      ),
    );

    const directFolders = directSubLowers.map((fLower) => this.buildFolderItem(fLower));

    return {
      companionFolderDisplay,
      companionFolderLower,
      directNotes,
      directFolders,
      totalCount: directNotes.length + directFolders.length,
    };
  }
}
