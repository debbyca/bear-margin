import { buildThreadedNoteTree, type ThreadedNoteItem } from './nested-notes';
import {
  buildSearchSnippet,
  highlightTextHtml,
  orderTagsForSearch,
  parseSearchQuery,
  type ParsedSearchQuery,
  renderHighlightedTagHtml,
} from './search';
import { isCanvasFile, isCsvFile, isTextFile } from './tags';
import type { Note } from './types';

export interface FlatNoteRow {
  item: ThreadedNoteItem;
  depth: number;
  isExpanded: boolean;
}

export interface VirtualNoteListCallbacks {
  onSelectNote: (pathLower: string) => void;
  onToggleThread: (pathLower: string) => void;
  onContextMenuNote?: (
    pathLower: string,
    point: { clientX: number; clientY: number },
    cardEl: HTMLElement,
  ) => void;
}

export interface VirtualNoteListState {
  selectedNotePath: string | null;
  secondaryNotePath: string | null;
  expandedThreads: Set<string>;
  pinnedNotes: Set<string>;
  starredNotes: Set<string>;
  searchQuery: string;
}

const ESTIMATED_ROW_HEIGHT = 90;
const OVERSCAN = 10;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatRelativeDate(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  const diffMs = Date.now() - ms;
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * Compute the set of ancestor note paths that contain `selectedPath` in their subtree
 * in a single O(N) pass.
 */
function findAncestorsOfSelected(
  roots: ThreadedNoteItem[],
  selectedPath: string | null,
): Set<string> {
  const ancestors = new Set<string>();
  if (!selectedPath) return ancestors;

  const visit = (item: ThreadedNoteItem): boolean => {
    let found = item.note.pathLower === selectedPath;
    for (const child of item.children) {
      if (visit(child)) {
        found = true;
      }
    }
    if (found && item.note.pathLower !== selectedPath) {
      ancestors.add(item.note.pathLower);
    }
    return found;
  };

  for (const root of roots) {
    visit(root);
  }
  return ancestors;
}

function flattenThreadedTree(
  roots: ThreadedNoteItem[],
  expandedThreads: Set<string>,
  selectedPath: string | null,
): FlatNoteRow[] {
  const autoExpand = findAncestorsOfSelected(roots, selectedPath);
  const rows: FlatNoteRow[] = [];

  const walk = (items: ThreadedNoteItem[], depth: number) => {
    for (const item of items) {
      const hasChildren = item.totalDescendants > 0;
      const isExpanded =
        hasChildren &&
        (expandedThreads.has(item.note.pathLower) || autoExpand.has(item.note.pathLower));
      rows.push({ item, depth, isExpanded });
      if (isExpanded && item.children.length > 0) {
        walk(item.children, depth + 1);
      }
    }
  };

  walk(roots, 0);
  return rows;
}

function renderRowHtml(
  row: FlatNoteRow,
  listState: VirtualNoteListState,
  parsedQuery: ParsedSearchQuery | null,
): string {
  const { item, depth, isExpanded } = row;
  const { note, totalDescendants } = item;
  const isActive = note.pathLower === listState.selectedNotePath;
  const isSecondary = note.pathLower === listState.secondaryNotePath;
  const isPinned = listState.pinnedNotes.has(note.pathLower);
  const isStarred = listState.starredNotes.has(note.pathLower);
  const isCanvas = isCanvasFile(note.name);
  const isCsv = isCsvFile(note.name);
  const isTxt = isTextFile(note.name);
  const hasChildren = totalDescendants > 0;

  const activeTerms = parsedQuery && !parsedQuery.isEmpty ? parsedQuery.includeTerms : [];
  const orderedTags = orderTagsForSearch(note.tags, parsedQuery);
  const visibleTagLimit = parsedQuery && !parsedQuery.isEmpty && parsedQuery.includeTags.length > 0 ? 3 : 2;
  const tagBadges = orderedTags
    .slice(0, visibleTagLimit)
    .map((t) => {
      const rendered = renderHighlightedTagHtml(t, parsedQuery);
      return `<span class="note-card-tag${rendered.matched ? ' is-search-match' : ''}">${rendered.html}</span>`;
    })
    .join('');
  const extraCount =
    orderedTags.length > visibleTagLimit
      ? `<span>+${orderedTags.length - visibleTagLimit}</span>`
      : '';

  const titleHtml =
    activeTerms.length > 0
      ? highlightTextHtml(note.title, activeTerms)
      : escapeHtml(note.title);

  const rawSnippet = buildSearchSnippet(note, parsedQuery);
  const snippetHtml = rawSnippet
    ? activeTerms.length > 0
      ? highlightTextHtml(rawSnippet, activeTerms)
      : escapeHtml(rawSnippet)
    : '';

  const chevronHtml = hasChildren
    ? `<button
         type="button"
         class="note-thread-chevron ${isExpanded ? 'expanded' : ''}"
         data-toggle-thread="${escapeHtml(note.pathLower)}"
         aria-expanded="${isExpanded}"
         aria-label="${isExpanded ? 'Collapse' : 'Expand'} subnotes"
       >
         <svg width="11" height="11" viewBox="0 0 12 12" fill="none"><path d="M4.25 2.5L7.75 6L4.25 9.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
       </button>`
    : '';

  const insideCountHtml = hasChildren
    ? `<span class="note-card-inside-count">${totalDescendants} inside</span>`
    : '';

  const sideBadgeHtml = isSecondary
    ? `<span class="note-card-side-badge" title="Open to the side">Side</span>`
    : '';

  const statusIcons =
    isPinned || isStarred || isCanvas || isCsv || isTxt || hasChildren || isSecondary
      ? `<span class="note-card-badges">${sideBadgeHtml}${insideCountHtml}${
          isCanvas
            ? '<span class="note-card-kind-badge">Canvas</span>'
            : isCsv
              ? '<span class="note-card-kind-badge">CSV</span>'
              : isTxt
                ? '<span class="note-card-kind-badge">TXT</span>'
                : ''
        }${
          isPinned
            ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-label="Pinned"><path d="M16 3l5 5-4 4 1 6-5-5-6 6-1-1 6-6-5-5 6 1 4-4z"/></svg>'
            : ''
        }${
          isStarred
            ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="#eab308" aria-label="Starred"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>'
            : ''
        }</span>`
      : '';

  const indentStyle = depth > 0 ? ` style="padding-left: ${depth * 16}px;"` : '';

  return `
    <div class="note-thread-node ${depth > 0 ? 'is-nested' : ''}" data-row-path="${escapeHtml(note.pathLower)}"${indentStyle}>
      <div
        role="button"
        tabindex="0"
        class="note-card ${isActive ? 'active' : ''} ${isSecondary ? 'is-secondary' : ''} ${hasChildren ? 'has-children' : ''}"
        data-note-path="${escapeHtml(note.pathLower)}"
      >
        <div class="note-card-title-row">
          ${chevronHtml}
          <div class="note-card-title">${titleHtml}</div>
          ${statusIcons}
        </div>
        ${snippetHtml ? `<div class="note-card-snippet">${snippetHtml}</div>` : ''}
        <div class="note-card-meta">
          <span>${formatRelativeDate(note.serverModified)}</span>
          ${tagBadges}
          ${extraCount}
        </div>
      </div>
    </div>
  `;
}

/**
 * Windowed virtual scroller for `#note-list`.
 * Keeps DOM node count O(viewport) even with 10,000+ notes, and uses
 * single delegated click/keydown handlers instead of per-card listeners.
 */
export class VirtualNoteList {
  private container: HTMLElement;
  private callbacks: VirtualNoteListCallbacks;
  private rows: FlatNoteRow[] = [];
  private rowIndexByPath = new Map<string, number>();
  private offsets: Float64Array = new Float64Array(1);
  private heightCache = new Map<string, number>();
  private listState: VirtualNoteListState = {
    selectedNotePath: null,
    secondaryNotePath: null,
    expandedThreads: new Set(),
    pinnedNotes: new Set(),
    starredNotes: new Set(),
    searchQuery: '',
  };
  private parsedQuery: ParsedSearchQuery | null = null;

  private sizerEl: HTMLDivElement;
  private windowEl: HTMLDivElement;
  private renderedStart = -1;
  private renderedEnd = -1;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private secondaryPointerDown = false;
  private pendingContextMenu: {
    path: string;
    clientX: number;
    clientY: number;
    card: HTMLElement;
  } | null = null;
  private pendingOpenTimer: number | null = null;

  constructor(container: HTMLElement, callbacks: VirtualNoteListCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.sizerEl = document.createElement('div');
    this.sizerEl.className = 'virtual-sizer';

    this.windowEl = document.createElement('div');
    this.windowEl.className = 'virtual-window';
    this.sizerEl.append(this.windowEl);

    this.container.addEventListener('scroll', this.handleScroll, { passive: true });
    this.container.addEventListener('click', this.handleClick);
    this.container.addEventListener('keydown', this.handleKeyDown);
    this.container.addEventListener('pointerdown', this.handlePointerDown);
    this.container.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('pointerup', this.handleWindowPointerUp, true);
    window.addEventListener('mouseup', this.handleWindowPointerUp, true);
    window.addEventListener('pointercancel', this.handleWindowPointerCancel, true);
    window.addEventListener('blur', this.handleWindowPointerCancel);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.scheduleRender(false);
      });
      this.resizeObserver.observe(this.container);
    }
  }

  destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.pendingOpenTimer !== null) {
      window.clearTimeout(this.pendingOpenTimer);
      this.pendingOpenTimer = null;
    }
    this.secondaryPointerDown = false;
    this.pendingContextMenu = null;
    this.container.removeEventListener('scroll', this.handleScroll);
    this.container.removeEventListener('click', this.handleClick);
    this.container.removeEventListener('keydown', this.handleKeyDown);
    this.container.removeEventListener('pointerdown', this.handlePointerDown);
    this.container.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('pointerup', this.handleWindowPointerUp, true);
    window.removeEventListener('mouseup', this.handleWindowPointerUp, true);
    window.removeEventListener('pointercancel', this.handleWindowPointerCancel, true);
    window.removeEventListener('blur', this.handleWindowPointerCancel);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }

  setData(notes: Note[], nextState: VirtualNoteListState): void {
    this.listState = nextState;
    const parsed = parseSearchQuery(nextState.searchQuery);
    this.parsedQuery = parsed.isEmpty ? null : parsed;

    if (notes.length === 0) {
      this.rows = [];
      this.rowIndexByPath.clear();
      this.offsets = new Float64Array(1);
      this.renderedStart = -1;
      this.renderedEnd = -1;
      this.container.innerHTML = `
        <div class="empty-state">
          <div>
            <h2>No notes found</h2>
            <p>${nextState.searchQuery ? 'Try a different search query.' : 'Create a note or pick another folder in Settings.'}</p>
          </div>
        </div>
      `;
      return;
    }

    const threaded = buildThreadedNoteTree(notes);
    this.rows = flattenThreadedTree(
      threaded,
      nextState.expandedThreads,
      nextState.selectedNotePath,
    );

    this.rowIndexByPath.clear();
    for (let i = 0; i < this.rows.length; i++) {
      this.rowIndexByPath.set(this.rows[i].item.note.pathLower, i);
    }

    this.recomputeOffsets();

    // Ensure virtual scaffolding is mounted
    if (this.sizerEl.parentElement !== this.container) {
      this.container.innerHTML = '';
      this.container.append(this.sizerEl);
    }

    this.renderedStart = -1;
    this.renderedEnd = -1;
    this.renderWindow(true);
  }

  /**
   * Fast O(1) active-state update when switching between notes without re-filtering.
   * Returns false if the newly selected note is inside a collapsed thread and needs a full setData.
   */
  setSelectedPath(nextPath: string | null): boolean {
    const prevPath = this.listState.selectedNotePath;
    if (prevPath === nextPath) return true;

    if (nextPath && !this.rowIndexByPath.has(nextPath)) {
      return false;
    }

    this.listState = { ...this.listState, selectedNotePath: nextPath };

    if (prevPath) {
      const prevEl = this.windowEl.querySelector<HTMLElement>(
        `.note-card[data-note-path="${CSS.escape(prevPath)}"]`,
      );
      prevEl?.classList.remove('active');
    }
    if (nextPath) {
      const nextEl = this.windowEl.querySelector<HTMLElement>(
        `.note-card[data-note-path="${CSS.escape(nextPath)}"]`,
      );
      nextEl?.classList.add('active');
    }
    return true;
  }

  /**
   * Patch a single currently-visible note card in place (e.g. while typing title/snippet/tags).
   */
  patchNote(note: Note): void {
    const idx = this.rowIndexByPath.get(note.pathLower);
    if (idx === undefined) return;
    if (idx < this.renderedStart || idx >= this.renderedEnd) return;

    const existing = this.windowEl.querySelector<HTMLElement>(
      `.note-thread-node[data-row-path="${CSS.escape(note.pathLower)}"]`,
    );
    if (!existing) return;

    const template = document.createElement('template');
    template.innerHTML = renderRowHtml(this.rows[idx], this.listState, this.parsedQuery).trim();
    const replacement = template.content.firstElementChild;
    if (replacement) {
      existing.replaceWith(replacement);
    }
  }

  scrollToNote(pathLower: string): void {
    const idx = this.rowIndexByPath.get(pathLower);
    if (idx === undefined) return;
    const top = this.offsets[idx];
    const bottom = this.offsets[idx + 1];
    const viewTop = this.container.scrollTop;
    const viewBottom = viewTop + this.container.clientHeight;
    if (top < viewTop) {
      this.container.scrollTop = Math.max(0, top - 8);
    } else if (bottom > viewBottom) {
      this.container.scrollTop = Math.max(0, bottom - this.container.clientHeight + 8);
    }
  }

  private estimateHeight(row: FlatNoteRow): number {
    const cached = this.heightCache.get(row.item.note.pathLower);
    if (cached !== undefined) return cached;
    return row.item.note.snippet ? ESTIMATED_ROW_HEIGHT : 58;
  }

  private recomputeOffsets(): void {
    const n = this.rows.length;
    const offsets = new Float64Array(n + 1);
    let y = 0;
    for (let i = 0; i < n; i++) {
      offsets[i] = y;
      y += this.estimateHeight(this.rows[i]);
    }
    offsets[n] = y;
    this.offsets = offsets;
  }

  private findIndexAtOffset(y: number): number {
    let lo = 0;
    let hi = this.rows.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (this.offsets[mid + 1] <= y) {
        lo = mid + 1;
      } else if (this.offsets[mid] > y) {
        hi = mid - 1;
      } else {
        return mid;
      }
    }
    return Math.min(Math.max(0, lo), Math.max(0, this.rows.length - 1));
  }

  private handleScroll = (): void => {
    this.scheduleRender(false);
  };

  private scheduleRender(force: boolean): void {
    if (this.rafId !== null) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.renderWindow(force);
    });
  }

  private renderWindow(force: boolean): void {
    const n = this.rows.length;
    if (n === 0) return;

    const scrollTop = this.container.scrollTop;
    const viewportHeight = this.container.clientHeight || 600;

    const firstVisible = this.findIndexAtOffset(scrollTop);
    const lastVisible = this.findIndexAtOffset(scrollTop + viewportHeight);

    const start = Math.max(0, firstVisible - OVERSCAN);
    const end = Math.min(n, lastVisible + OVERSCAN + 1);

    if (!force && start === this.renderedStart && end === this.renderedEnd) {
      return;
    }

    this.renderedStart = start;
    this.renderedEnd = end;

    const totalHeight = this.offsets[n];
    const topHeight = this.offsets[start];

    this.sizerEl.style.height = `${totalHeight}px`;
    this.windowEl.style.transform = `translateY(${topHeight}px)`;

    const chunks = new Array<string>(end - start);
    for (let i = start; i < end; i++) {
      chunks[i - start] = renderRowHtml(this.rows[i], this.listState, this.parsedQuery);
    }
    this.windowEl.innerHTML = chunks.join('');

    // Measure actual rendered heights in a single read pass to keep scroll geometry accurate
    const children = this.windowEl.children;
    let heightChanged = false;
    for (let i = 0; i < children.length; i++) {
      const el = children[i] as HTMLElement;
      const row = this.rows[start + i];
      if (!row) break;
      const measured = el.offsetHeight;
      if (measured > 20) {
        const prev = this.heightCache.get(row.item.note.pathLower);
        if (prev === undefined || Math.abs(prev - measured) > 1) {
          this.heightCache.set(row.item.note.pathLower, measured);
          heightChanged = true;
        }
      }
    }

    if (heightChanged) {
      this.recomputeOffsets();
      this.sizerEl.style.height = `${this.offsets[n]}px`;
      this.windowEl.style.transform = `translateY(${this.offsets[start]}px)`;
    }
  }

  private handleClick = (e: MouseEvent): void => {
    if (e.button !== 0 || e.ctrlKey) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;

    const toggleBtn = target.closest<HTMLButtonElement>('[data-toggle-thread]');
    if (toggleBtn && this.container.contains(toggleBtn)) {
      e.stopPropagation();
      const path = toggleBtn.dataset.toggleThread;
      if (path) this.callbacks.onToggleThread(path);
      return;
    }

    const card = target.closest<HTMLElement>('[data-note-path]');
    if (card && this.container.contains(card)) {
      const path = card.dataset.notePath;
      if (path) this.callbacks.onSelectNote(path);
    }
  };

  private scheduleContextMenuOpen(
    path: string,
    clientX: number,
    clientY: number,
    card: HTMLElement,
  ): void {
    if (this.pendingOpenTimer !== null) {
      window.clearTimeout(this.pendingOpenTimer);
    }
    // Defer to the next macrotask so any in-progress pointerup light-dismiss cycle finishes first
    this.pendingOpenTimer = window.setTimeout(() => {
      this.pendingOpenTimer = null;
      if (!card.isConnected) return;
      this.callbacks.onContextMenuNote?.(path, { clientX, clientY }, card);
    }, 0);
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button === 2 || e.ctrlKey) {
      this.secondaryPointerDown = true;
    }
  };

  private handleWindowPointerUp = (): void => {
    if (!this.secondaryPointerDown) return;
    this.secondaryPointerDown = false;
    const pending = this.pendingContextMenu;
    this.pendingContextMenu = null;
    if (pending) {
      this.scheduleContextMenuOpen(pending.path, pending.clientX, pending.clientY, pending.card);
    }
  };

  private handleWindowPointerCancel = (): void => {
    this.secondaryPointerDown = false;
    this.pendingContextMenu = null;
  };

  private handleContextMenu = (e: MouseEvent): void => {
    if (!this.callbacks.onContextMenuNote) return;
    const target = e.target as HTMLElement | null;
    const card = target?.closest<HTMLElement>('[data-note-path]');
    if (card && this.container.contains(card)) {
      e.preventDefault();
      const path = card.dataset.notePath;
      if (!path) return;
      if (this.secondaryPointerDown) {
        // On macOS, `contextmenu` fires on mouse-down before `pointerup`.
        // Wait for pointer release so `popover="auto"` light-dismiss doesn't immediately close it.
        this.pendingContextMenu = { path, clientX: e.clientX, clientY: e.clientY, card };
      } else {
        this.scheduleContextMenuOpen(path, e.clientX, e.clientY, card);
      }
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const target = e.target as HTMLElement | null;
    const card = target?.closest<HTMLElement>('[data-note-path]');
    if (card && this.container.contains(card)) {
      e.preventDefault();
      const path = card.dataset.notePath;
      if (path) this.callbacks.onSelectNote(path);
    }
  };
}
