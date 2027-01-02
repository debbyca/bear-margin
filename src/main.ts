import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { confirm as tauriConfirm } from '@tauri-apps/plugin-dialog';
import { marked } from 'marked';
import './styles.css';
import { LocalAiPanelController } from './ai-panel';
import { BearEditor, getCalloutMeta } from './bear-editor';
import { CanvasEditor, getCanvasCounts } from './canvas-editor';
import { CsvEditor } from './csv-editor';
import { getCsvCounts } from './csv-formula';
import { highlightCodeBlocksInContainer } from './syntax-highlight';
import {
  clearCache,
  clearDriveCache,
  deleteCachedDriveNote,
  deleteCachedNote,
  getSavedCursor,
  loadCachedDriveFolders,
  loadCachedDriveNotes,
  loadCachedNotes,
  saveCachedDriveNote,
  saveCachedDriveNotes,
  saveCachedNote,
  saveCachedNotes,
  setSavedCursor,
  syncCachedNotes,
} from './cache';
import { createDemoNotes } from './demo-data';
import {
  ConflictError,
  createDropboxFolder,
  deleteDropboxNote,
  downloadFileText,
  getCurrentAccount,
  listSubfolders,
  normalizeFolderPath,
  resolveDropboxImageUrl,
  syncFolder,
  uploadNote,
} from './dropbox-api';
import {
  clearTokens,
  getAppKey,
  getRedirectUri,
  getStoredTokens,
  handleOAuthCallback,
  startDropboxLogin,
} from './dropbox-auth';
import { createEmbedElement, parseEmbedUrl } from './embeds';
import {
  clearDriveRuntimeCaches,
  createDriveNote,
  deleteDriveNote,
  ensureDriveFolder,
  getDiscoveredDriveFolders,
  getGoogleDriveAccount,
  listDriveSubfolders,
  resolveDriveImageUrl,
  saveDriveNote,
  syncDriveFolder,
} from './gdrive-api';
import {
  clearGoogleToken,
  getGoogleClientId,
  getGoogleClientSecret,
  getGoogleRedirectUri,
  getStoredGoogleToken,
  requestGoogleAccessToken,
} from './gdrive-auth';
import { buildInNoteFindBarHtml, InNoteFindController } from './in-note-find';
import {
  clearRememberedLocalFolder,
  closeLocalSession,
  createLocalFolder,
  createLocalNote,
  deleteLocalNote,
  getLocalNoteAbsolutePath,
  getLocalSession,
  getRememberedWebLocalFolderName,
  type LocalFolderSession,
  openLocalFolderFromFileList,
  openLocalFolderPicker,
  reopenRememberedWebLocalFolder,
  rescanLocalFolder,
  resolveLocalImageUrl,
  restoreRememberedLocalFolder,
  revealLocalNoteInExplorer,
  saveLocalNote,
  supportsDirectoryPicker,
} from './local-fs';
import { renderMermaidBlocksInContainer } from './mermaid-render';
import {
  type ChildFolderItem,
  normalizePath,
} from './nested-notes';
import { NoteIndex } from './note-index';
import { addDays, addMonths, formatShortDate, parsePlainDate, todayPlainDate } from './plain-date';
import { safeSetHTML } from './sanitize';
import {
  formatTagForSearchInsert,
  getActiveTagToken,
  highlightTextHtml,
  parseSearchQuery,
  suggestTags,
} from './search';
import {
  extractNoteSnippet,
  extractNoteTitle,
  extractTags,
  isCanvasFile,
  isCsvFile,
  isTextFile,
} from './tags';
import {
  cancelTauriLoopbackOAuth,
  isOAuthCancelledError,
  openExternalUrl,
} from './tauri-oauth';
import { VirtualNoteList } from './virtual-note-list';
import {
  addSystemFont,
  applyFont,
  applyFontSize,
  applyLineHeight,
  applyNoteWidth,
  applyParagraphSpacing,
  applyTheme,
  syncThemeColorMeta,
  DEFAULT_FONT_SIZE,
  DEFAULT_LINE_HEIGHT,
  DEFAULT_NOTE_WIDTH,
  DEFAULT_PARAGRAPH_SPACING,
  FONTS,
  getCustomFonts,
  getStoredFont,
  getStoredFontSize,
  getStoredLineHeight,
  getStoredNoteWidth,
  getStoredParagraphSpacing,
  getStoredTheme,
  removeCustomFont,
  THEMES,
  type NoteWidthSetting,
} from './themes';
import type {
  DropboxAccount,
  EditorMode,
  FilterSelection,
  FontId,
  Note,
  SaveState,
  SortOrder,
  TagNode,
  ThemeId,
} from './types';
import {
  buildCalendarDayNoteFooterHtml,
  buildCalendarDayPillsHtml,
  buildCalendarDayScheduleHtml,
  buildCalendarDayTasksHtml,
  buildCalendarMainHtml,
  buildCalendarSidebarHtml,
  buildFlashcardsDecksHtml,
  buildFlashcardsStudyHtml,
  buildMiniCalendarHtml,
  buildProjectsListHtml,
  buildProjectSummaryBannerHtml,
  buildTasksListHtml,
  type CalendarFilters,
  type CalendarRenderContext,
  type FlashcardStudyState,
  hydrateFlashcardMarkdown,
  nextStatusForClick,
  parseInitialCalendarYM,
  type TaskFilterMode,
} from './views/productivity-views';
import {
  getGcalClientId,
  getGcalClientSecret,
  getGcalRedirectUri,
  isGcalConnected,
  requestGcalAccessToken,
  setGcalClientId,
  setGcalClientSecret,
} from './gcal-auth';
import type { GcalEvent } from './gcal-api';
import {
  createEventInGcal,
  deleteEventInGcal,
  disconnectGcal,
  getGcalCache,
  getGcalSettings,
  getVisibleGoogleCalendarEvents,
  isGcalSyncActive,
  refreshGcalCalendars,
  runGcalTwoWaySync,
  saveGcalSettings,
  setItemCalendarOverride,
  updateEventInGcal,
} from './gcal-sync';
import {
  addIcalFeed,
  getCachedIcalEvents,
  getIcalFeeds,
  hasEnabledIcalFeeds,
  removeIcalFeed,
  syncAllIcalFeeds,
  updateIcalFeed,
} from './ical-sync';
import {
  formatMinutesHHMM,
  type FlashcardDeck,
  type FlashcardItem,
  type TaskStatus,
  updateSpanLineInContent,
  updateTaskLineInContent,
  updateTaskStatusInContent,
  updateTimeBlockLineInContent,
} from './workspace-tokens';

const FOLDER_STORAGE_KEY = 'dropbox_bear_folder';
const EXPANDED_TAGS_KEY = 'dropbox_bear_expanded_tags';
const EXPANDED_THREADS_KEY = 'dropbox_bear_expanded_threads';
const EDITOR_MODE_KEY = 'dropbox_bear_editor_mode';
const SORT_ORDER_KEY = 'dropbox_bear_sort_order';
const HIDE_SIDEBAR_KEY = 'dropbox_bear_hide_sidebar';
const HIDE_LIST_KEY = 'dropbox_bear_hide_list';
const SHOW_AI_PANE_KEY = 'dropbox_bear_show_ai_pane';
const PINNED_NOTES_KEY = 'dropbox_bear_pinned_notes';
const STARRED_NOTES_KEY = 'dropbox_bear_starred_notes';
const GDRIVE_FOLDER_ID_KEY = 'dropbox_bear_gdrive_folder_id';
const GDRIVE_FOLDER_NAME_KEY = 'dropbox_bear_gdrive_folder_name';
const FC_REVIEWED_KEY = 'dropbox_bear_fc_reviewed';
const TAGS_SECTION_COLLAPSED_KEY = 'dropbox_bear_tags_collapsed';
const MINI_CAL_COLLAPSED_KEY = 'dropbox_bear_minical_collapsed';
const HIDDEN_FEATURES_KEY = 'dropbox_bear_hidden_features';

type OptionalFeatureId = 'projects' | 'tasks' | 'calendar' | 'flashcards';
const OPTIONAL_FEATURES: ReadonlySet<OptionalFeatureId> = new Set([
  'projects',
  'tasks',
  'calendar',
  'flashcards',
]);

marked.setOptions({
  gfm: true,
  breaks: true,
});

interface AppState {
  mode: 'auth' | 'dropbox' | 'gdrive' | 'local' | 'demo';
  authTab: 'dropbox' | 'gdrive';
  authError: string | null;
  authPendingProvider: 'dropbox' | 'gdrive' | null;
  pendingLocalFolderName: string | null;
  account: DropboxAccount | null;
  folderPath: string;
  gdriveFolderId: string;
  gdriveFolderName: string;
  localWritable: boolean;
  notes: Note[];
  folders: string[];
  expandedInsideFolders: Set<string>;
  filter: FilterSelection;
  searchQuery: string;
  sortOrder: SortOrder;
  selectedNotePath: string | null;
  secondaryNotePath: string | null;
  editorMode: EditorMode;
  secondaryEditorMode: EditorMode;
  saveState: SaveState;
  secondarySaveState: SaveState;
  splitRatio: number;
  sidebarWidth: number;
  listPaneWidth: number;
  syncMessage: string | null;
  syncing: boolean;
  expandedTags: Set<string>;
  expandedThreads: Set<string>;
  pinnedNotes: Set<string>;
  starredNotes: Set<string>;
  mobilePane: 'sidebar' | 'list' | 'editor';
  hideSidebar: boolean;
  hideList: boolean;
  showAiPane: boolean;
  projectStatusFilter: 'all' | 'active' | 'completed';
  taskFilterMode: TaskFilterMode;
  calendarYear: number;
  calendarMonth: number;
  calendarSelectedDate: string;
  calendarViewMode: 'month' | 'day';
  calendarFilters: CalendarFilters;
  miniCalYear: number;
  miniCalMonth: number;
  tagsSectionCollapsed: boolean;
  miniCalCollapsed: boolean;
  hiddenFeatures: Set<OptionalFeatureId>;
  flashcards: FlashcardStudyState;
}

function loadHiddenFeatures(): Set<OptionalFeatureId> {
  const result = new Set<OptionalFeatureId>();
  for (const item of loadStringSet(HIDDEN_FEATURES_KEY)) {
    if (OPTIONAL_FEATURES.has(item as OptionalFeatureId)) {
      result.add(item as OptionalFeatureId);
    }
  }
  return result;
}

function loadStringSet(key: string, fallback: string[] = []): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return new Set(JSON.parse(raw) as string[]);
  } catch {
    // ignore
  }
  return new Set(fallback);
}

function saveStringSet(key: string, set: Set<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(set)));
  } catch {
    // ignore
  }
}

function loadExpandedTags(): Set<string> {
  return loadStringSet(EXPANDED_TAGS_KEY, ['work', 'journal', 'reading']);
}

function saveExpandedTags(set: Set<string>): void {
  saveStringSet(EXPANDED_TAGS_KEY, set);
}

function getDefaultFolder(): string {
  return (
    localStorage.getItem(FOLDER_STORAGE_KEY) ||
    (import.meta.env.VITE_DROPBOX_DEFAULT_FOLDER as string | undefined) ||
    '/Notes'
  );
}

function getInitialEditorMode(): EditorMode {
  const saved = localStorage.getItem(EDITOR_MODE_KEY);
  if (saved === 'live' || saved === 'source' || saved === 'preview') return saved;
  return 'live';
}

function getInitialSortOrder(): SortOrder {
  const saved = localStorage.getItem(SORT_ORDER_KEY);
  if (
    saved === 'modified-desc' ||
    saved === 'modified-asc' ||
    saved === 'title-asc' ||
    saved === 'title-desc'
  ) {
    return saved;
  }
  return 'modified-desc';
}

const SIDE_EDITOR_MODE_KEY = 'dropbox_bear_side_editor_mode';
const SPLIT_RATIO_KEY = 'dropbox_bear_split_ratio';
const SIDEBAR_WIDTH_KEY = 'dropbox_bear_sidebar_width';
const DEFAULT_SIDEBAR_WIDTH = 218;
const MIN_SIDEBAR_WIDTH = 160;
const MAX_SIDEBAR_WIDTH = 380;

const LIST_PANE_WIDTH_KEY = 'dropbox_bear_list_pane_width';
const DEFAULT_LIST_PANE_WIDTH = 296;
const MIN_LIST_PANE_WIDTH = 190;
const MAX_LIST_PANE_WIDTH = 540;

function getInitialSidebarWidth(): number {
  try {
    const raw = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
    if (Number.isFinite(raw) && raw >= MIN_SIDEBAR_WIDTH && raw <= MAX_SIDEBAR_WIDTH) {
      return Math.round(raw);
    }
  } catch {
    // ignore
  }
  return DEFAULT_SIDEBAR_WIDTH;
}

function getInitialSideEditorMode(): EditorMode {
  const saved = localStorage.getItem(SIDE_EDITOR_MODE_KEY);
  if (saved === 'live' || saved === 'source' || saved === 'preview') return saved;
  return getInitialEditorMode();
}

function getInitialSplitRatio(): number {
  const raw = Number(localStorage.getItem(SPLIT_RATIO_KEY));
  if (Number.isFinite(raw) && raw >= 0.25 && raw <= 0.75) return raw;
  return 0.5;
}

function getInitialListPaneWidth(): number {
  const raw = Number(localStorage.getItem(LIST_PANE_WIDTH_KEY));
  if (Number.isFinite(raw) && raw >= MIN_LIST_PANE_WIDTH && raw <= MAX_LIST_PANE_WIDTH) {
    return Math.round(raw);
  }
  return DEFAULT_LIST_PANE_WIDTH;
}

const initialToday = todayPlainDate();
const initialYM = parseInitialCalendarYM(initialToday);

const state: AppState = {
  mode: 'auth',
  authTab: 'dropbox',
  authError: null,
  authPendingProvider: null,
  pendingLocalFolderName: null,
  account: null,
  folderPath: getDefaultFolder(),
  gdriveFolderId: localStorage.getItem(GDRIVE_FOLDER_ID_KEY) || 'root',
  gdriveFolderName: localStorage.getItem(GDRIVE_FOLDER_NAME_KEY) || '/My Drive',
  localWritable: false,
  notes: [],
  folders: [],
  expandedInsideFolders: new Set(),
  filter: { kind: 'all' },
  searchQuery: '',
  sortOrder: getInitialSortOrder(),
  selectedNotePath: null,
  secondaryNotePath: null,
  editorMode: getInitialEditorMode(),
  secondaryEditorMode: getInitialSideEditorMode(),
  saveState: 'saved',
  secondarySaveState: 'saved',
  splitRatio: getInitialSplitRatio(),
  sidebarWidth: getInitialSidebarWidth(),
  listPaneWidth: getInitialListPaneWidth(),
  syncMessage: null,
  syncing: false,
  expandedTags: loadExpandedTags(),
  expandedThreads: loadStringSet(EXPANDED_THREADS_KEY, []),
  pinnedNotes: loadStringSet(PINNED_NOTES_KEY),
  starredNotes: loadStringSet(STARRED_NOTES_KEY),
  mobilePane: 'list',
  hideSidebar:
    localStorage.getItem(HIDE_SIDEBAR_KEY) === 'true' &&
    localStorage.getItem(HIDE_LIST_KEY) !== 'true',
  hideList: false,
  showAiPane: isTauri() && localStorage.getItem(SHOW_AI_PANE_KEY) === 'true',
  projectStatusFilter: 'all',
  taskFilterMode: 'active',
  calendarYear: initialYM.year,
  calendarMonth: initialYM.month,
  calendarSelectedDate: initialToday,
  calendarViewMode: 'month',
  calendarFilters: {
    showSpans: true,
    showTasks: true,
    showTargetDates: true,
    showCompleted: false,
    showGoogleEvents: true,
  },
  miniCalYear: initialYM.year,
  miniCalMonth: initialYM.month,
  tagsSectionCollapsed: localStorage.getItem(TAGS_SECTION_COLLAPSED_KEY) === 'true',
  miniCalCollapsed: localStorage.getItem(MINI_CAL_COLLAPSED_KEY) === 'true',
  hiddenFeatures: loadHiddenFeatures(),
  flashcards: {
    selectedDeckId: null,
    searchQuery: '',
    shuffle: false,
    cardOrder: [],
    currentIndex: 0,
    flipped: false,
    reviewedIds: loadStringSet(FC_REVIEWED_KEY),
  },
};

const noteIndex = new NoteIndex();
let virtualNoteList: VirtualNoteList | null = null;
let autosaveTimer: number | null = null;
let editUiTimer: number | null = null;

// Google Calendar two-way sync state
let gcalSyncing = false;
let gcalSyncError: string | null = null;
let gcalApplyingRemoteUpdates = false;
let gcalDebounceTimer: number | null = null;
let gcalPollTimer: number | null = null;
let gcalEditingEvent: GcalEvent | null = null;
let pendingEditPath: string | null = null;
let searchDebounceTimer: number | null = null;
let lastProgressBannerAt = 0;
const dirtyNotePaths = new Set<string>();
let activeSavePromise: Promise<void> | null = null;
let pendingSaveRequested = false;
let pendingSaveOverwrite = false;
const INSIDE_PANEL_OPEN_KEY = 'dropbox_bear_inside_panel_open';
const READ_TOC_COLLAPSED_KEY = 'dropbox_bear_read_toc_collapsed';
let bearEditor: BearEditor | null = null;
let canvasEditor: CanvasEditor | null = null;
let csvEditor: CsvEditor | null = null;
let sideBearEditor: BearEditor | null = null;
let sideCanvasEditor: CanvasEditor | null = null;
let sideCsvEditor: CsvEditor | null = null;
let sideAutosaveTimer: number | null = null;
let sideSavePromise: Promise<void> | null = null;
let projectsContextAbortController: AbortController | null = null;
interface ActiveDailyInlineSession {
  dateIso: string;
  notePathLower: string | null;
  latestContent: string;
  creatingPromise: Promise<Note | null> | null;
  saveTimer: number | null;
  uiTimer: number | null;
  statusClearTimer: number | null;
}
let activeDailySession: ActiveDailyInlineSession | null = null;
let calendarPaneAbortController: AbortController | null = null;
const noteNavHistory: string[] = [];
let noteNavIndex = -1;
const MAX_NOTE_NAV_HISTORY = 100;
const inNoteFind = new InNoteFindController({
  getEditor: () => bearEditor,
  getReadPreviewEl: () => document.getElementById('markdown-preview'),
  isReadMode: () => state.editorMode === 'preview',
  onExpandReadSectionForElement: (el) => {
    const preview = document.getElementById('markdown-preview');
    if (!preview) return;
    let cur: Element | null = el;
    while (cur && cur.parentElement !== preview) {
      cur = cur.parentElement;
    }
    if (!cur || !cur.classList.contains('section-hidden')) return;
    // Expand any preceding collapsed headings
    const children = Array.from(preview.children) as HTMLElement[];
    const idx = children.indexOf(cur as HTMLElement);
    for (let i = idx - 1; i >= 0; i--) {
      const h = children[i];
      if (/^H[1-6]$/.test(h.tagName) && h.dataset.collapsed === 'true') {
        h.dataset.collapsed = 'false';
        h.querySelector('.heading-collapse-btn')?.setAttribute('aria-expanded', 'true');
      }
    }
    recomputeHeadingVisibility(preview);
  },
});

function collectAllWorkspaceTags(): string[] {
  const tags: string[] = [];
  const walk = (nodes: TagNode[]) => {
    for (const node of nodes) {
      tags.push(node.fullPath);
      if (node.children.length > 0) walk(node.children);
    }
  };
  walk(noteIndex.getTagTree());
  return tags;
}

function applyAiContentToActiveNote(nextContent: string): void {
  const active = getSelectedNote();
  if (!active || isCanvasFile(active.name) || isCsvFile(active.name)) return;
  const liveNote = applyNoteEdit(active.pathLower, nextContent);
  if (!liveNote) return;
  if (bearEditor && state.editorMode !== 'preview') {
    bearEditor.setDoc(nextContent);
  } else if (state.editorMode === 'preview') {
    void updatePreview(nextContent);
  }
  scheduleAutosave();
  scheduleEditUiSync(liveNote.pathLower);
}

const aiPanel = new LocalAiPanelController({
  getActiveNote: () => getSelectedNote(),
  getAllNotes: () => state.notes,
  getExistingTags: () => collectAllWorkspaceTags(),
  getSelectedText: () => bearEditor?.getSelectedText() ?? '',
  getLocalRootPath: () => getLocalSession()?.tauriRootPath ?? null,
  onAppendToActiveNote: (markdown) => {
    const active = getSelectedNote();
    if (!active) return;
    const base = active.content.replace(/\s+$/, '');
    const sep = base ? '\n\n' : '';
    applyAiContentToActiveNote(`${base}${sep}${markdown.trim()}\n`);
  },
  onReplaceActiveNote: (markdown) => {
    applyAiContentToActiveNote(markdown.trimEnd() + '\n');
  },
  onCreateNoteFromAi: async (title, markdown) => {
    await createNewNote(title, '', 'markdown', undefined, markdown.trimEnd() + '\n');
  },
  onOpenSettings: () => {
    openSettingsDialog();
  },
  onClosePane: () => {
    if (state.showAiPane) toggleAiPane();
  },
});
let newFileKind: 'markdown' | 'text' | 'canvas' | 'csv' = 'markdown';
let insidePanelOpen = (() => {
  try {
    return localStorage.getItem(INSIDE_PANEL_OPEN_KEY) !== 'false';
  } catch {
    return true;
  }
})();
let readTocCollapsed = (() => {
  try {
    return localStorage.getItem(READ_TOC_COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
})();
const appRoot = document.getElementById('app')!;

// ---------- Theme & Font Size Management ----------
function setAppTheme(themeId: ThemeId): void {
  applyTheme(themeId);
  setNativeWindowTheme(themeId);
  bearEditor?.refreshTheme();
  sideBearEditor?.refreshTheme();
  const active = getSelectedNote();
  if (active && state.editorMode === 'preview') {
    void updatePreview(active.content);
  }
  const side = getSecondaryNote();
  if (side && state.secondaryEditorMode === 'preview') {
    void updateSidePreview(side.content);
  }
}

function setNativeWindowTheme(themeId: ThemeId): void {
  if (!isTauri() || !isWindowsPlatform()) return;

  const theme = THEMES.find((definition) => definition.id === themeId) ?? THEMES[0];
  const nativeTheme = theme.scheme === 'system' ? null : theme.scheme;
  void getCurrentWindow().setTheme(nativeTheme).catch((error: unknown) => {
    console.error('Failed to update Windows title bar theme:', error);
  });
}

function requestEditorsMeasure(): void {
  bearEditor?.requestMeasure();
  sideBearEditor?.requestMeasure();
}

window.addEventListener('storage', (e) => {
  if (e.key === 'dropbox_bear_theme' || e.key === 'color-scheme') {
    setAppTheme(getStoredTheme());
  } else if (e.key === 'dropbox_bear_font_size') {
    applyFontSize(getStoredFontSize());
    requestEditorsMeasure();
  } else if (e.key === 'dropbox_bear_line_height') {
    applyLineHeight(getStoredLineHeight());
    requestEditorsMeasure();
  } else if (e.key === 'dropbox_bear_paragraph_spacing') {
    applyParagraphSpacing(getStoredParagraphSpacing());
    requestEditorsMeasure();
  } else if (e.key === 'dropbox_bear_note_width') {
    applyNoteWidth(getStoredNoteWidth());
    requestEditorsMeasure();
  } else if (e.key === 'dropbox_bear_font' || e.key === 'dropbox_bear_custom_fonts') {
    applyFont(getStoredFont());
    requestEditorsMeasure();
  }
});

// Fallback for <dialog closedby="any"> in browsers that lack native closedBy
function setupDialogClosedByFallback(): void {
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e: PointerEvent, dialog: HTMLDialogElement) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, dialog)) dialog.close();
      });
    }
  }
}

// ---------- Helpers ----------
function syncNoteIndex(): void {
  noteIndex.rebuild(state.notes, state.folders);
}

function getSelectedNote(): Note | null {
  return noteIndex.getByPath(state.selectedNotePath);
}

function getSecondaryNote(): Note | null {
  return noteIndex.getByPath(state.secondaryNotePath);
}

function getFilteredNotes(): Note[] {
  return noteIndex.getFilteredNotes(
    state.filter,
    state.searchQuery,
    state.sortOrder,
    state.pinnedNotes,
    state.starredNotes,
  );
}

function renderProgressBannerThrottled(message: string): void {
  state.syncMessage = message;
  const now = performance.now();
  if (now - lastProgressBannerAt >= 100) {
    lastProgressBannerAt = now;
    renderSyncBanner();
  }
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ---------- Sync & Persistence ----------
function getRefreshTooltip(): string {
  if (state.mode === 'dropbox') return 'Sync with Dropbox';
  if (state.mode === 'gdrive') return 'Sync with Google Drive';
  if (state.mode === 'local') return 'Rescan local folder';
  return 'Refresh notes';
}

function renderRefreshIconSvg(size = 15): string {
  return `<svg class="refresh-icon-svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>`;
}

function updateSyncButtonUi(): void {
  for (const id of ['sync-now-btn', 'editor-refresh-btn']) {
    const btn = document.getElementById(id);
    if (!btn) continue;
    btn.classList.toggle('is-syncing', state.syncing);
    btn.setAttribute('aria-busy', String(state.syncing));
    btn.setAttribute('title', state.syncing ? 'Refreshing…' : getRefreshTooltip());
  }
}

function refreshWorkspaceNotes(): void {
  if (state.syncing) return;
  if (state.mode === 'dropbox') {
    void syncWithDropbox(false);
  } else if (state.mode === 'gdrive') {
    void syncWithGoogleDrive(false);
  } else if (
    state.mode === 'local' &&
    (getLocalSession()?.rootHandle || getLocalSession()?.tauriRootPath)
  ) {
    void refreshLocalFolder();
  } else {
    syncNoteIndex();
    renderSidebarOnly();
    renderNoteListOnly();
    renderEditorPaneOnly();
  }
}

// ---------- Note Navigation History (Back / Forward) ----------
function clearNoteNavHistory(): void {
  noteNavHistory.length = 0;
  noteNavIndex = -1;
  updateNavHistoryButtonsUi();
}

function pushNoteHistory(pathLower: string): void {
  if (!pathLower) return;
  if (noteNavIndex >= 0 && noteNavHistory[noteNavIndex] === pathLower) {
    updateNavHistoryButtonsUi();
    return;
  }
  if (noteNavIndex < noteNavHistory.length - 1) {
    noteNavHistory.splice(noteNavIndex + 1);
  }
  noteNavHistory.push(pathLower);
  if (noteNavHistory.length > MAX_NOTE_NAV_HISTORY) {
    noteNavHistory.shift();
  }
  noteNavIndex = noteNavHistory.length - 1;
  updateNavHistoryButtonsUi();
}

function renameNoteInHistory(oldPathLower: string, newPathLower: string): void {
  for (let i = 0; i < noteNavHistory.length; i++) {
    if (noteNavHistory[i] === oldPathLower) {
      noteNavHistory[i] = newPathLower;
    }
  }
}

function findNoteHistoryTarget(delta: -1 | 1): { index: number; pathLower: string } | null {
  let idx = noteNavIndex + delta;
  while (idx >= 0 && idx < noteNavHistory.length) {
    const candidate = noteNavHistory[idx];
    if (noteIndex.hasPath(candidate) && candidate !== state.selectedNotePath) {
      return { index: idx, pathLower: candidate };
    }
    idx += delta;
  }
  return null;
}

function canGoBack(): boolean {
  return findNoteHistoryTarget(-1) !== null;
}

function canGoForward(): boolean {
  return findNoteHistoryTarget(1) !== null;
}

function updateNavHistoryButtonsUi(): void {
  const backBtn = document.getElementById('nav-back-btn');
  const fwdBtn = document.getElementById('nav-forward-btn');
  if (backBtn) {
    backBtn.setAttribute('aria-disabled', String(!canGoBack()));
  }
  if (fwdBtn) {
    fwdBtn.setAttribute('aria-disabled', String(!canGoForward()));
  }
}

async function navigateNoteHistory(delta: -1 | 1): Promise<void> {
  const target = findNoteHistoryTarget(delta);
  if (!target) return;
  noteNavIndex = target.index;
  await navigateToNote(target.pathLower, { fromHistory: true });
}

function hasStableNoteId(note: Note): boolean {
  return Boolean(note.id) && !note.id.startsWith('local:') && !note.id.startsWith('/');
}

function migrateNotePathRefs(oldPathLower: string, newPathLower: string): void {
  if (oldPathLower === newPathLower) return;
  renameNoteInHistory(oldPathLower, newPathLower);
  if (state.pinnedNotes.delete(oldPathLower)) {
    state.pinnedNotes.add(newPathLower);
    saveStringSet(PINNED_NOTES_KEY, state.pinnedNotes);
  }
  if (state.starredNotes.delete(oldPathLower)) {
    state.starredNotes.add(newPathLower);
    saveStringSet(STARRED_NOTES_KEY, state.starredNotes);
  }
  if (state.expandedThreads.delete(oldPathLower)) {
    state.expandedThreads.add(newPathLower);
    saveStringSet(EXPANDED_THREADS_KEY, state.expandedThreads);
  }
}

function updateEditorFilenameUi(note: Note): void {
  const filenameEl = document.getElementById('primary-editor-filename');
  if (filenameEl) {
    filenameEl.textContent = note.name;
    filenameEl.title = note.pathDisplay;
  }
}

function updateSideEditorFilenameUi(note: Note): void {
  const filenameEl = document.getElementById('side-editor-filename');
  if (filenameEl) {
    filenameEl.textContent = note.name;
    filenameEl.title = note.pathDisplay;
  }
}

function refreshAiPaneAfterSync(aiContextChanged: boolean): void {
  if (!state.showAiPane || !aiContextChanged || aiPanel.isRunning()) return;
  const aiPaneEl = document.getElementById('ai-pane');
  if (aiPaneEl && document.activeElement && aiPaneEl.contains(document.activeElement)) {
    return;
  }
  aiPanel.renderPane();
}

function mergeSyncedNotes(incomingNotes: Note[]): {
  selectionChanged: boolean;
  selectedContentChangedRemotely: boolean;
  aiContextChanged: boolean;
} {
  const prevNoteCount = state.notes.length;
  const prevSelectedPath = state.selectedNotePath;
  const prevSelectedNote = getSelectedNote();
  const prevSelectedContent = prevSelectedNote?.content ?? null;
  const prevSelectedName = prevSelectedNote?.name ?? null;
  const prevSelectedTitle = prevSelectedNote?.title ?? null;
  const prevSelectedDisplay = prevSelectedNote?.pathDisplay ?? null;

  // Preserve any locally edited (dirty) notes so a background sync never wipes in-progress typing
  const existingByPath = new Map(state.notes.map((n) => [n.pathLower, n]));
  const incomingByPath = new Map(incomingNotes.map((n) => [n.pathLower, n]));

  // Detect notes renamed on disk / in cloud via stable provider or inode ID
  const existingByStableId = new Map<string, Note>();
  for (const existing of state.notes) {
    if (hasStableNoteId(existing) && !existingByStableId.has(existing.id)) {
      existingByStableId.set(existing.id, existing);
    }
  }
  const renamedPathMap = new Map<string, string>(); // oldPathLower -> newPathLower
  const renamedFromPathMap = new Map<string, string>(); // newPathLower -> oldPathLower
  for (const incoming of incomingNotes) {
    if (!hasStableNoteId(incoming)) continue;
    const prev = existingByStableId.get(incoming.id);
    if (prev && prev.pathLower !== incoming.pathLower && !incomingByPath.has(prev.pathLower)) {
      renamedPathMap.set(prev.pathLower, incoming.pathLower);
      renamedFromPathMap.set(incoming.pathLower, prev.pathLower);
    }
  }

  const seenPaths = new Set<string>();
  const merged: Note[] = [];

  for (const incoming of incomingNotes) {
    seenPaths.add(incoming.pathLower);
    const oldDirtyPath = renamedFromPathMap.get(incoming.pathLower);
    const local =
      existingByPath.get(incoming.pathLower) ??
      (oldDirtyPath ? existingByPath.get(oldDirtyPath) : undefined);

    if (local && dirtyNotePaths.has(local.pathLower)) {
      if (local.pathLower !== incoming.pathLower) {
        dirtyNotePaths.delete(local.pathLower);
        dirtyNotePaths.add(incoming.pathLower);
        local.pathLower = incoming.pathLower;
      }
      local.id = incoming.id;
      if (local.name !== incoming.name || local.pathDisplay !== incoming.pathDisplay) {
        local.name = incoming.name;
        local.pathDisplay = incoming.pathDisplay;
        local.title = extractNoteTitle(local.content, local.name);
        local.snippet = extractNoteSnippet(local.content, local.title, local.name);
      }
      merged.push(local);
    } else {
      merged.push(incoming);
    }
  }
  for (const dirtyPath of dirtyNotePaths) {
    if (!seenPaths.has(dirtyPath)) {
      const local = existingByPath.get(dirtyPath);
      if (local) merged.push(local);
    }
  }

  for (const [oldPath, newPath] of renamedPathMap) {
    migrateNotePathRefs(oldPath, newPath);
  }

  state.notes = merged;
  syncNoteIndex();

  if (state.selectedNotePath && !noteIndex.hasPath(state.selectedNotePath)) {
    const renamedById = renamedPathMap.get(state.selectedNotePath);
    if (renamedById && noteIndex.hasPath(renamedById)) {
      state.selectedNotePath = renamedById;
    } else if (prevSelectedNote) {
      // Fallback for filesystems without inode IDs (e.g. browser File System Access API / Windows):
      // follow a unique newly-added note with identical content.
      const newlyAdded = merged.filter((n) => !existingByPath.has(n.pathLower));
      const sameRevAndContent = newlyAdded.filter(
        (n) => n.rev === prevSelectedNote.rev && n.content === prevSelectedNote.content,
      );
      const sameContent =
        prevSelectedNote.content.length > 0
          ? newlyAdded.filter((n) => n.content === prevSelectedNote.content)
          : [];
      const fallbackMatch =
        sameRevAndContent.length === 1
          ? sameRevAndContent[0]
          : sameContent.length === 1
            ? sameContent[0]
            : null;
      if (fallbackMatch) {
        migrateNotePathRefs(state.selectedNotePath, fallbackMatch.pathLower);
        state.selectedNotePath = fallbackMatch.pathLower;
      } else {
        state.selectedNotePath = null;
      }
    } else {
      state.selectedNotePath = null;
    }
  }

  if (state.secondaryNotePath && !noteIndex.hasPath(state.secondaryNotePath)) {
    const renamedSide = renamedPathMap.get(state.secondaryNotePath);
    if (renamedSide && noteIndex.hasPath(renamedSide)) {
      state.secondaryNotePath = renamedSide;
    } else {
      state.secondaryNotePath = null;
    }
  }

  const nextSelectedNote = getSelectedNote();
  const selectionChanged =
    state.selectedNotePath !== prevSelectedPath ||
    Boolean(prevSelectedNote) !== Boolean(nextSelectedNote);
  const selectedContentChangedRemotely =
    !selectionChanged &&
    nextSelectedNote !== null &&
    prevSelectedContent !== null &&
    nextSelectedNote.content !== prevSelectedContent &&
    !dirtyNotePaths.has(nextSelectedNote.pathLower);
  const selectedMetaChanged =
    !selectionChanged &&
    nextSelectedNote !== null &&
    (nextSelectedNote.name !== prevSelectedName ||
      nextSelectedNote.title !== prevSelectedTitle ||
      nextSelectedNote.pathDisplay !== prevSelectedDisplay);
  const aiContextChanged = selectedMetaChanged || state.notes.length !== prevNoteCount;

  return { selectionChanged, selectedContentChangedRemotely, aiContextChanged };
}

function refreshAfterSync(
  selectionChanged: boolean,
  selectedContentChangedRemotely: boolean,
  aiContextChanged = false,
): void {
  updateSyncButtonUi();
  renderSyncBanner();

  const workspaceMounted = Boolean(appRoot.querySelector('.workspace'));
  if (!workspaceMounted || selectionChanged) {
    renderApp();
    return;
  }

  renderSidebarOnly();
  renderNoteListOnly();

  if (state.filter.kind === 'calendar') {
    if (state.calendarViewMode === 'day') {
      refreshCalendarDayDynamicSections(state.calendarSelectedDate);
    } else {
      renderEditorPaneOnly();
    }
    refreshAiPaneAfterSync(aiContextChanged);
    return;
  }

  if (state.filter.kind === 'flashcards') {
    renderEditorPaneOnly();
    refreshAiPaneAfterSync(aiContextChanged);
    return;
  }

  const active = getSelectedNote();
  if (!active) {
    refreshAiPaneAfterSync(aiContextChanged);
    return;
  }

  updateEditorFilenameUi(active);
  renderNoteBreadcrumbs(active);
  renderProjectSummaryStrip(active);
  renderNoteInsidePanel(active);
  renderEditorFooterTags(active);
  renderBacklinksPanel(active);
  refreshAiPaneAfterSync(aiContextChanged);

  if (selectedContentChangedRemotely) {
    if (isCanvasFile(active.name) && state.editorMode !== 'source') {
      renderWorkspace();
    } else if (isCsvFile(active.name) && state.editorMode !== 'source') {
      if (csvEditor) csvEditor.setDoc(active.content);
      else renderWorkspace();
    } else if (bearEditor) {
      bearEditor.setDoc(active.content);
    } else if (state.editorMode === 'preview') {
      void updatePreview(active.content);
    }
  }
}

async function syncWithDropbox(forceFull = false): Promise<void> {
  if (state.mode !== 'dropbox' || state.syncing) return;
  state.syncing = true;
  state.syncMessage = 'Syncing with Dropbox...';
  updateSyncButtonUi();
  renderSyncBanner();

  let selectionChanged = false;
  let selectedContentChangedRemotely = false;
  let aiContextChanged = false;

  try {
    const savedCursor = forceFull ? null : await getSavedCursor(state.folderPath);
    const result = await syncFolder(
      state.folderPath,
      forceFull ? [] : state.notes,
      savedCursor,
      (loaded, total) => {
        renderProgressBannerThrottled(`Downloading notes (${loaded}/${total})...`);
      },
      forceFull ? [] : state.folders,
    );
    state.folders = result.folders;
    ({ selectionChanged, selectedContentChangedRemotely, aiContextChanged } = mergeSyncedNotes(
      result.notes,
    ));
    if (result.fullResync) {
      await saveCachedNotes(result.notes);
    } else if (result.changedNotes.length > 0 || result.deletedPaths.length > 0) {
      await syncCachedNotes(result.changedNotes, result.deletedPaths);
    }
    await setSavedCursor(state.folderPath, result.cursor);

    state.syncMessage = null;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('path/not_found')) {
      state.syncMessage = `Folder "${state.folderPath}" was not found in Dropbox. Open Settings to pick a folder.`;
    } else {
      state.syncMessage = msg;
    }
  } finally {
    state.syncing = false;
    refreshAfterSync(selectionChanged, selectedContentChangedRemotely, aiContextChanged);
  }
}

async function syncWithGoogleDrive(forceFull = false): Promise<void> {
  if (state.mode !== 'gdrive' || state.syncing) return;
  state.syncing = true;
  state.syncMessage = 'Syncing with Google Drive...';
  updateSyncButtonUi();
  renderSyncBanner();

  let selectionChanged = false;
  let selectedContentChangedRemotely = false;
  let aiContextChanged = false;

  try {
    const notes = await syncDriveFolder(
      state.gdriveFolderId,
      state.gdriveFolderName,
      forceFull ? [] : state.notes,
      (loaded, total) => {
        renderProgressBannerThrottled(`Downloading Drive notes (${loaded}/${total})...`);
      },
    );
    state.folders = getDiscoveredDriveFolders();
    ({ selectionChanged, selectedContentChangedRemotely, aiContextChanged } =
      mergeSyncedNotes(notes));
    await saveCachedDriveNotes(state.notes, state.gdriveFolderId, state.folders);
    state.syncMessage = null;
  } catch (err) {
    state.syncMessage = err instanceof Error ? err.message : String(err);
  } finally {
    state.syncing = false;
    refreshAfterSync(selectionChanged, selectedContentChangedRemotely, aiContextChanged);
  }
}

function downloadNoteAsFile(note: Note): void {
  const mime = isCanvasFile(note.name)
    ? 'application/json;charset=utf-8'
    : isCsvFile(note.name)
      ? 'text/csv;charset=utf-8'
      : isTextFile(note.name)
        ? 'text/plain;charset=utf-8'
        : 'text/markdown;charset=utf-8';
  const blob = new Blob([note.content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = note.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function refreshLocalFolder(): Promise<void> {
  if (state.mode !== 'local' || state.syncing) return;
  state.syncing = true;
  state.syncMessage = 'Rescanning local folder...';
  updateSyncButtonUi();
  renderSyncBanner();

  let selectionChanged = false;
  let selectedContentChangedRemotely = false;
  let aiContextChanged = false;

  try {
    const notes = await rescanLocalFolder();
    state.folders = getLocalSession()?.folders ?? [];
    ({ selectionChanged, selectedContentChangedRemotely, aiContextChanged } =
      mergeSyncedNotes(notes));
    state.syncMessage = null;
  } catch (err) {
    state.syncMessage = err instanceof Error ? err.message : String(err);
  } finally {
    state.syncing = false;
    refreshAfterSync(selectionChanged, selectedContentChangedRemotely, aiContextChanged);
  }
}

function enterLocalSession(session: LocalFolderSession, notes: Note[]): void {
  dirtyNotePaths.clear();
  state.mode = 'local';
  state.pendingLocalFolderName = null;
  state.folderPath = `/${session.folderName}`;
  state.localWritable = session.writable;
  state.notes = notes;
  state.folders = session.folders;
  syncNoteIndex();
  state.filter = { kind: 'all' };
  state.searchQuery = '';
  state.selectedNotePath = null;
  state.secondaryNotePath = null;
  clearNoteNavHistory();
  state.saveState = 'saved';
  state.secondarySaveState = 'saved';
  state.syncMessage = null;
  renderApp();
}

async function openLocalFolder(): Promise<void> {
  try {
    state.authError = null;
    const { session, notes } = await openLocalFolderPicker();
    enterLocalSession(session, notes);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return;
    const msg = err instanceof Error ? err.message : String(err);
    if (state.mode === 'auth') {
      state.authError = msg;
      renderAuthScreen();
    } else {
      state.syncMessage = msg;
      renderSyncBanner();
    }
  }
}

async function reopenWebLocalFolder(): Promise<void> {
  try {
    state.authError = null;
    const restored = await reopenRememberedWebLocalFolder();
    if (restored) {
      enterLocalSession(restored.session, restored.notes);
    } else {
      state.authError = 'Permission to reopen the previous folder was denied.';
      renderAuthScreen();
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return;
    state.authError = err instanceof Error ? err.message : String(err);
    renderAuthScreen();
  }
}

async function openLocalFolderFallback(files: FileList): Promise<void> {
  if (!files || files.length === 0) return;
  const { session, notes } = await openLocalFolderFromFileList(files);
  enterLocalSession(session, notes);
}

function applySavedMetadata(
  targetPath: string,
  snapshotContent: string,
  updated: Note,
): { editedDuringSave: boolean; liveNote: Note | null } {
  const liveNote = noteIndex.getByPath(targetPath);
  if (!liveNote) {
    dirtyNotePaths.delete(targetPath);
    return { editedDuringSave: false, liveNote: null };
  }

  const editedDuringSave = liveNote.content !== snapshotContent;

  // Update metadata in place so any closures/references stay attached and newer edits are preserved
  liveNote.id = updated.id;
  liveNote.pathLower = updated.pathLower;
  liveNote.pathDisplay = updated.pathDisplay;
  liveNote.name = updated.name;
  liveNote.rev = updated.rev;
  liveNote.serverModified = updated.serverModified;
  noteIndex.updateNote(liveNote, targetPath);

  if (updated.pathLower !== targetPath) {
    dirtyNotePaths.delete(targetPath);
    migrateNotePathRefs(targetPath, updated.pathLower);
    if (state.selectedNotePath === targetPath) {
      state.selectedNotePath = updated.pathLower;
    }
    if (state.secondaryNotePath === targetPath) {
      state.secondaryNotePath = updated.pathLower;
    }
  }
  if (state.selectedNotePath === liveNote.pathLower) {
    updateEditorFilenameUi(liveNote);
  }
  if (state.secondaryNotePath === liveNote.pathLower) {
    updateSideEditorFilenameUi(liveNote);
  }

  if (editedDuringSave) {
    dirtyNotePaths.add(liveNote.pathLower);
    if (state.selectedNotePath === liveNote.pathLower) {
      state.saveState = 'unsaved';
      updateSaveBadge();
      if (autosaveTimer === null) {
        scheduleAutosave();
      }
    }
    if (state.secondaryNotePath === liveNote.pathLower) {
      state.secondarySaveState = 'unsaved';
      updateSideSaveBadge();
      if (sideAutosaveTimer === null) {
        scheduleSideAutosave();
      }
    }
  } else {
    dirtyNotePaths.delete(liveNote.pathLower);
    if (state.selectedNotePath === liveNote.pathLower) {
      state.saveState = 'saved';
      updateSaveBadge();
    }
    if (state.secondaryNotePath === liveNote.pathLower) {
      state.secondarySaveState = 'saved';
      updateSideSaveBadge();
    }
  }

  return { editedDuringSave, liveNote };
}

async function performSaveCurrentNote(overwrite: boolean): Promise<void> {
  const note = getSelectedNote();
  if (!note) return;

  if (autosaveTimer !== null) {
    window.clearTimeout(autosaveTimer);
    autosaveTimer = null;
  }

  const targetPath = note.pathLower;
  const snapshotContent = note.content;
  const snapshotNote: Note = { ...note };

  if (state.mode === 'demo') {
    note.serverModified = new Date().toISOString();
    dirtyNotePaths.delete(targetPath);
    state.saveState = 'saved';
    updateSaveBadge();
    return;
  }

  if (state.mode === 'local') {
    if (!state.localWritable) {
      note.serverModified = new Date().toISOString();
      dirtyNotePaths.delete(targetPath);
      state.saveState = 'saved';
      updateSaveBadge();
      return;
    }
    state.saveState = 'saving';
    updateSaveBadge();
    try {
      const updated = await saveLocalNote(snapshotNote);
      applySavedMetadata(targetPath, snapshotContent, updated);
      renderNoteListOnly();
    } catch (err) {
      if (state.selectedNotePath === targetPath) {
        state.saveState = 'error';
        updateSaveBadge();
      }
      state.syncMessage = err instanceof Error ? err.message : String(err);
      renderSyncBanner();
    }
    return;
  }

  if (state.mode === 'gdrive') {
    state.saveState = 'saving';
    updateSaveBadge();
    try {
      const updated = await saveDriveNote(snapshotNote);
      applySavedMetadata(targetPath, snapshotContent, updated);
      await saveCachedDriveNote(updated);
      renderNoteListOnly();
    } catch (err) {
      if (state.selectedNotePath === targetPath) {
        state.saveState = 'error';
        updateSaveBadge();
      }
      state.syncMessage = err instanceof Error ? err.message : String(err);
      renderSyncBanner();
    }
    return;
  }

  state.saveState = 'saving';
  updateSaveBadge();

  try {
    const updated = await uploadNote(snapshotNote.pathDisplay, snapshotContent, {
      rev: overwrite ? undefined : snapshotNote.rev,
      overwrite,
    });
    applySavedMetadata(targetPath, snapshotContent, updated);
    await saveCachedNote(updated);
    renderNoteListOnly();
  } catch (err) {
    if (err instanceof ConflictError) {
      if (state.selectedNotePath === targetPath) {
        state.saveState = 'conflict';
        updateSaveBadge();
        openConflictDialog();
      }
    } else {
      if (state.selectedNotePath === targetPath) {
        state.saveState = 'error';
        updateSaveBadge();
      }
      state.syncMessage = err instanceof Error ? err.message : String(err);
      renderSyncBanner();
    }
  }
}

async function saveCurrentNote(overwrite = false): Promise<void> {
  if (activeSavePromise) {
    pendingSaveRequested = true;
    pendingSaveOverwrite = pendingSaveOverwrite || overwrite;
    await activeSavePromise;
    return;
  }

  const run = (async () => {
    await performSaveCurrentNote(overwrite);
    if (!gcalApplyingRemoteUpdates) {
      scheduleGcalSync(2500);
    }
  })();
  activeSavePromise = run;

  try {
    await run;
  } finally {
    activeSavePromise = null;
  }

  if (pendingSaveRequested) {
    const nextOverwrite = pendingSaveOverwrite;
    pendingSaveRequested = false;
    pendingSaveOverwrite = false;
    const active = getSelectedNote();
    if (active && (dirtyNotePaths.has(active.pathLower) || nextOverwrite)) {
      await saveCurrentNote(nextOverwrite);
    }
  }
}

async function saveSideNote(): Promise<void> {
  if (sideAutosaveTimer !== null) {
    window.clearTimeout(sideAutosaveTimer);
    sideAutosaveTimer = null;
  }
  const note = getSecondaryNote();
  if (!note) return;
  if (state.selectedNotePath === note.pathLower) {
    await saveCurrentNote(false);
    return;
  }
  if (!dirtyNotePaths.has(note.pathLower)) {
    state.secondarySaveState = 'saved';
    updateSideSaveBadge();
    return;
  }
  if (sideSavePromise) {
    await sideSavePromise;
    return;
  }
  state.secondarySaveState = 'saving';
  updateSideSaveBadge();
  const run = (async () => {
    await persistNoteDirectly(note);
    if (state.secondaryNotePath === note.pathLower) {
      state.secondarySaveState = dirtyNotePaths.has(note.pathLower) ? 'unsaved' : 'saved';
      updateSideSaveBadge();
    }
  })();
  sideSavePromise = run;
  try {
    await run;
  } finally {
    sideSavePromise = null;
  }
}

async function flushSideNoteSave(): Promise<void> {
  if (sideAutosaveTimer !== null) {
    window.clearTimeout(sideAutosaveTimer);
    sideAutosaveTimer = null;
  }
  if (
    state.secondarySaveState === 'unsaved' ||
    state.secondarySaveState === 'saving' ||
    sideSavePromise !== null ||
    (state.secondaryNotePath !== null && dirtyNotePaths.has(state.secondaryNotePath))
  ) {
    await saveSideNote();
  }
}

function scheduleSideAutosave(): void {
  if (sideAutosaveTimer !== null) {
    window.clearTimeout(sideAutosaveTimer);
  }
  state.secondarySaveState = 'unsaved';
  updateSideSaveBadge();
  sideAutosaveTimer = window.setTimeout(() => {
    void saveSideNote();
  }, 1200);
}

async function flushPendingSave(): Promise<void> {
  flushPendingEditUi();
  if (activeDailySession) {
    await flushDailyInlineSave(activeDailySession);
  }
  if (
    state.saveState === 'unsaved' ||
    state.saveState === 'saving' ||
    activeSavePromise !== null ||
    (state.selectedNotePath !== null && dirtyNotePaths.has(state.selectedNotePath))
  ) {
    await saveCurrentNote(false);
  }
  await flushSideNoteSave();
}

function flushPendingEditUi(): void {
  if (editUiTimer !== null) {
    window.clearTimeout(editUiTimer);
    editUiTimer = null;
  }
  const path = pendingEditPath;
  pendingEditPath = null;
  if (!path) return;
  const liveNote = noteIndex.getByPath(path);
  if (!liveNote) return;

  liveNote.title = extractNoteTitle(liveNote.content, liveNote.name);
  liveNote.snippet = extractNoteSnippet(liveNote.content, liveNote.title, liveNote.name);
  liveNote.tags = extractTags(liveNote.content, liveNote.name);

  const delta = noteIndex.updateNote(liveNote);

  if (delta.tagsChanged || delta.todoChanged) {
    renderSidebarOnly();
  }

  const listNeedsFullRefresh =
    (delta.tagsChanged &&
      (state.filter.kind === 'tag' ||
        state.filter.kind === 'untagged' ||
        state.filter.kind === 'projects')) ||
    (delta.todoChanged &&
      (state.filter.kind === 'tasks' ||
        state.filter.kind === 'projects' ||
        state.filter.kind === 'calendar' ||
        state.filter.kind === 'flashcards')) ||
    (delta.titleChanged && (state.sortOrder === 'title-asc' || state.sortOrder === 'title-desc')) ||
    Boolean(state.searchQuery.trim());

  if (listNeedsFullRefresh) {
    renderNoteListOnly();
  } else {
    virtualNoteList?.patchNote(liveNote);
  }

  if (state.selectedNotePath === liveNote.pathLower) {
    renderEditorFooterTags(liveNote);
    renderProjectSummaryStrip(liveNote);
    if (delta.titleChanged) {
      renderNoteBreadcrumbs(liveNote);
      renderBacklinksPanel(liveNote);
    }
  }
  if (state.secondaryNotePath === liveNote.pathLower) {
    renderSideEditorFooterTags(liveNote);
  }
}

async function persistNoteDirectly(note: Note): Promise<void> {
  const targetPath = note.pathLower;
  const snapshotContent = note.content;
  const snapshotNote: Note = { ...note };

  if (state.mode === 'demo' || (state.mode === 'local' && !state.localWritable)) {
    note.serverModified = new Date().toISOString();
    dirtyNotePaths.delete(targetPath);
    if (state.selectedNotePath === targetPath) {
      state.saveState = 'saved';
      updateSaveBadge();
    }
    if (!gcalApplyingRemoteUpdates) {
      scheduleGcalSync(2500);
    }
    return;
  }

  try {
    if (state.mode === 'local') {
      const updated = await saveLocalNote(snapshotNote);
      applySavedMetadata(targetPath, snapshotContent, updated);
    } else if (state.mode === 'gdrive') {
      const updated = await saveDriveNote(snapshotNote);
      applySavedMetadata(targetPath, snapshotContent, updated);
      await saveCachedDriveNote(updated);
    } else if (state.mode === 'dropbox') {
      const updated = await uploadNote(snapshotNote.pathDisplay, snapshotContent, {
        rev: snapshotNote.rev || undefined,
      });
      applySavedMetadata(targetPath, snapshotContent, updated);
      await saveCachedNote(updated);
    }
    if (!gcalApplyingRemoteUpdates) {
      scheduleGcalSync(2500);
    }
  } catch (err) {
    state.syncMessage = err instanceof Error ? err.message : String(err);
    renderSyncBanner();
  }
}

async function toggleTaskInNote(
  notePathLower: string,
  lineNumber: number,
  nextStatus: TaskStatus,
): Promise<void> {
  const note = noteIndex.getByPath(notePathLower);
  if (!note) return;

  const updatedContent = updateTaskStatusInContent(note.content, lineNumber, nextStatus);
  if (updatedContent === null || updatedContent === note.content) return;

  note.content = updatedContent;
  note.title = extractNoteTitle(note.content, note.name);
  note.snippet = extractNoteSnippet(note.content, note.title, note.name);
  note.tags = extractTags(note.content, note.name);
  dirtyNotePaths.add(note.pathLower);
  noteIndex.updateNote(note);

  // Sync open editor or Read preview if this note is currently open
  if (
    state.selectedNotePath === note.pathLower &&
    state.filter.kind !== 'calendar' &&
    state.filter.kind !== 'flashcards'
  ) {
    if (bearEditor && state.editorMode !== 'preview' && !isCanvasFile(note.name)) {
      bearEditor.setDoc(updatedContent);
    } else if (state.editorMode === 'preview' && !isCanvasFile(note.name)) {
      void updatePreview(updatedContent);
    }
    renderProjectSummaryStrip(note);
    renderEditorFooterTags(note);
  }
  if (
    state.secondaryNotePath === note.pathLower &&
    state.filter.kind !== 'calendar' &&
    state.filter.kind !== 'flashcards'
  ) {
    if (sideBearEditor && state.secondaryEditorMode !== 'preview' && !isCanvasFile(note.name)) {
      sideBearEditor.setDoc(updatedContent);
    } else if (state.secondaryEditorMode === 'preview' && !isCanvasFile(note.name)) {
      void updateSidePreview(updatedContent);
    }
    renderSideEditorFooterTags(note);
  }

  renderSidebarOnly();
  renderNoteListOnly();
  if (state.filter.kind === 'calendar') {
    if (state.calendarViewMode === 'day') {
      if (activeDailySession?.notePathLower === note.pathLower && bearEditor) {
        activeDailySession.latestContent = updatedContent;
        bearEditor.setDoc(updatedContent);
      }
      refreshCalendarDayDynamicSections(state.calendarSelectedDate);
    } else {
      renderEditorPaneOnly();
    }
  }

  await persistNoteDirectly(note);
}

async function openNoteAtLine(notePathLower: string, lineNumber?: number): Promise<void> {
  const switchingFromSpecialMain =
    state.filter.kind === 'calendar' || state.filter.kind === 'flashcards';
  if (switchingFromSpecialMain) {
    state.filter = { kind: 'all' };
    state.searchQuery = '';
    inNoteFind.setGlobalSearchTerms([], false);
  }

  const wasSame = state.selectedNotePath === notePathLower && !switchingFromSpecialMain;
  await navigateToNote(notePathLower, { resetFilter: switchingFromSpecialMain });

  if (lineNumber && lineNumber > 0) {
    // Switch out of preview if needed so line scroll works smoothly, or scroll in editor
    if (state.editorMode === 'preview') {
      state.editorMode = 'live';
      localStorage.setItem(EDITOR_MODE_KEY, 'live');
      renderEditorPaneOnly();
    } else if (wasSame) {
      // already mounted
    }
    requestAnimationFrame(() => {
      bearEditor?.scrollToLine(lineNumber);
    });
  }
}

function clearDailySessionTimers(session: ActiveDailyInlineSession | null): void {
  if (!session) return;
  if (session.saveTimer !== null) {
    window.clearTimeout(session.saveTimer);
    session.saveTimer = null;
  }
  if (session.uiTimer !== null) {
    window.clearTimeout(session.uiTimer);
    session.uiTimer = null;
  }
  if (session.statusClearTimer !== null) {
    window.clearTimeout(session.statusClearTimer);
    session.statusClearTimer = null;
  }
}

function setDailySaveStatus(text: string, autoClearMs = 0): void {
  const statusEl = document.getElementById('cal-day-save-status');
  const footerEl = document.getElementById('cal-day-note-footer');
  if (statusEl) {
    statusEl.textContent = text;
  }
  if (footerEl && text) {
    footerEl.hidden = false;
  }
  if (activeDailySession && activeDailySession.statusClearTimer !== null) {
    window.clearTimeout(activeDailySession.statusClearTimer);
    activeDailySession.statusClearTimer = null;
  }
  if (autoClearMs > 0 && activeDailySession) {
    const sess = activeDailySession;
    sess.statusClearTimer = window.setTimeout(() => {
      sess.statusClearTimer = null;
      const el = document.getElementById('cal-day-save-status');
      if (el && el.textContent === text) {
        el.textContent = '';
      }
    }, autoClearMs);
  }
}

function refreshCalendarDayFooter(dateIso: string, saveStateText = ''): void {
  const footerEl = document.getElementById('cal-day-note-footer');
  if (!footerEl) return;
  const dailyNotes = noteIndex.getDailyNotesByDate(dateIso);
  const html = buildCalendarDayNoteFooterHtml(dailyNotes, saveStateText);
  footerEl.innerHTML = html;
  footerEl.hidden = !html;
}

function refreshCalendarDayDynamicSections(dateIso: string): void {
  const ctx = getCalendarContext();
  const pillsSlot = document.getElementById('cal-day-pills-slot');
  if (pillsSlot) {
    const pillsHtml = buildCalendarDayPillsHtml(ctx, dateIso);
    pillsSlot.innerHTML = pillsHtml;
    pillsSlot.hidden = !pillsHtml;
  }
  const tasksSection = document.getElementById('cal-day-tasks-section');
  if (tasksSection) {
    tasksSection.innerHTML = buildCalendarDayTasksHtml(ctx, dateIso);
    wireCalendarDayTasksSection(tasksSection, dateIso);
  }
  const scheduleSection = document.getElementById('cal-day-schedule-section');
  const addBlockForm = document.getElementById('cal-day-add-block-form');
  if (scheduleSection && (!addBlockForm || addBlockForm.hidden)) {
    const prevScroll = scheduleSection.querySelector<HTMLElement>('.cal-timeline-scroll')?.scrollTop ?? 0;
    scheduleSection.innerHTML = buildCalendarDayScheduleHtml(ctx, dateIso);
    wireCalendarDayScheduleSection(scheduleSection, dateIso);
    const nextScroll = scheduleSection.querySelector<HTMLElement>('.cal-timeline-scroll');
    if (nextScroll && prevScroll > 0) {
      nextScroll.scrollTop = prevScroll;
    }
  }
}

async function ensureDailyNoteExistsInPlace(dateIso: string, initialContent: string): Promise<Note | null> {
  const existing = noteIndex.getDailyNotesByDate(dateIso);
  if (existing.length > 0) return existing[0];

  const safeFilename = `${dateIso}.md`;
  const defaultRoot =
    state.mode === 'gdrive'
      ? normalizePath(state.gdriveFolderName)
      : normalizeFolderPath(state.folderPath);
  const targetPath = defaultRoot ? `${defaultRoot}/${safeFilename}` : `/${safeFilename}`;

  const commitDailyNote = (created: Note) => {
    if (defaultRoot && !state.folders.some((f) => f.toLowerCase() === defaultRoot.toLowerCase())) {
      state.folders.push(defaultRoot);
      noteIndex.addFolder(defaultRoot);
    }
    state.notes.unshift(created);
    noteIndex.updateNote(created);
    renderSidebarOnly();
    if (state.filter.kind === 'calendar') {
      renderNoteListOnly();
    }
  };

  if (state.mode === 'demo' || (state.mode === 'local' && !state.localWritable)) {
    const id = `mem-${Date.now()}`;
    const note: Note = {
      id,
      pathLower: targetPath.toLowerCase(),
      pathDisplay: targetPath,
      name: safeFilename,
      rev: id,
      serverModified: new Date().toISOString(),
      content: initialContent,
      title: extractNoteTitle(initialContent, safeFilename),
      snippet: extractNoteSnippet(initialContent, dateIso, safeFilename),
      tags: extractTags(initialContent, safeFilename),
    };
    commitDailyNote(note);
    return note;
  }

  try {
    let created: Note;
    if (state.mode === 'local') {
      created = await createLocalNote(safeFilename, initialContent);
    } else if (state.mode === 'gdrive') {
      created = await createDriveNote(state.gdriveFolderId, state.gdriveFolderName, safeFilename, initialContent);
      await saveCachedDriveNote(created);
    } else {
      created = await uploadNote(targetPath, initialContent);
      await saveCachedNote(created);
    }
    commitDailyNote(created);
    return created;
  } catch (err) {
    state.syncMessage = err instanceof Error ? err.message : String(err);
    renderSyncBanner();
    return null;
  }
}

async function flushDailyInlineSave(session: ActiveDailyInlineSession | null): Promise<void> {
  if (!session) return;
  if (session.saveTimer !== null) {
    window.clearTimeout(session.saveTimer);
    session.saveTimer = null;
  }
  if (session.uiTimer !== null) {
    window.clearTimeout(session.uiTimer);
    session.uiTimer = null;
  }

  if (session.creatingPromise) {
    await session.creatingPromise;
  }

  if (!session.notePathLower) {
    if (session.latestContent.trim().length === 0) return;
    const created = await ensureDailyNoteExistsInPlace(session.dateIso, session.latestContent);
    if (!created) return;
    session.notePathLower = created.pathLower;
    if (activeDailySession === session) {
      const host = document.getElementById('cal-day-editor-host');
      if (host) host.dataset.dailyNotePath = created.pathLower;
      refreshCalendarDayFooter(session.dateIso, 'Saved');
      setDailySaveStatus('Saved', 1500);
    }
    return;
  }

  const liveNote = noteIndex.getByPath(session.notePathLower);
  if (!liveNote) return;

  if (liveNote.content !== session.latestContent) {
    liveNote.content = session.latestContent;
    dirtyNotePaths.add(liveNote.pathLower);
  }

  liveNote.title = extractNoteTitle(liveNote.content, liveNote.name);
  liveNote.snippet = extractNoteSnippet(liveNote.content, liveNote.title, liveNote.name);
  liveNote.tags = extractTags(liveNote.content, liveNote.name);
  const delta = noteIndex.updateNote(liveNote);
  if (delta.tagsChanged || delta.todoChanged) {
    renderSidebarOnly();
    if (state.filter.kind === 'calendar') {
      renderNoteListOnly();
    }
  }

  if (!dirtyNotePaths.has(liveNote.pathLower)) return;

  if (activeDailySession === session) {
    setDailySaveStatus('Saving…');
  }
  await persistNoteDirectly(liveNote);
  if (activeDailySession === session) {
    setDailySaveStatus('Saved', 1600);
  }
}

function handleDailyInlineChange(session: ActiveDailyInlineSession, val: string): void {
  session.latestContent = val;

  if (!session.notePathLower) {
    if (val.trim().length === 0) return;
    if (!session.creatingPromise) {
      if (activeDailySession === session) {
        setDailySaveStatus('Saving…');
      }
      session.creatingPromise = ensureDailyNoteExistsInPlace(session.dateIso, val)
        .then(async (created) => {
          session.creatingPromise = null;
          if (!created) return null;
          session.notePathLower = created.pathLower;
          if (activeDailySession === session) {
            const host = document.getElementById('cal-day-editor-host');
            if (host) host.dataset.dailyNotePath = created.pathLower;
          }
          if (session.latestContent !== created.content) {
            applyNoteEdit(created.pathLower, session.latestContent);
            await flushDailyInlineSave(session);
          } else if (activeDailySession === session) {
            refreshCalendarDayFooter(session.dateIso, 'Saved');
            setDailySaveStatus('Saved', 1600);
            refreshCalendarDayDynamicSections(session.dateIso);
          }
          return created;
        })
        .catch(() => {
          session.creatingPromise = null;
          return null;
        });
    }
    return;
  }

  applyNoteEdit(session.notePathLower, val);

  if (session.uiTimer !== null) {
    window.clearTimeout(session.uiTimer);
  }
  session.uiTimer = window.setTimeout(() => {
    session.uiTimer = null;
    if (!session.notePathLower) return;
    const liveNote = noteIndex.getByPath(session.notePathLower);
    if (!liveNote) return;
    liveNote.title = extractNoteTitle(liveNote.content, liveNote.name);
    liveNote.snippet = extractNoteSnippet(liveNote.content, liveNote.title, liveNote.name);
    liveNote.tags = extractTags(liveNote.content, liveNote.name);
    const delta = noteIndex.updateNote(liveNote);
    if (delta.tagsChanged || delta.todoChanged) {
      renderSidebarOnly();
      if (state.filter.kind === 'calendar') {
        renderNoteListOnly();
      }
    }
    if (
      state.filter.kind === 'calendar' &&
      activeDailySession === session &&
      state.calendarViewMode === 'day'
    ) {
      const addForm = document.getElementById('cal-day-add-task-form');
      if (!addForm || addForm.hidden) {
        refreshCalendarDayDynamicSections(session.dateIso);
      }
    }
  }, 300);

  if (session.saveTimer !== null) {
    window.clearTimeout(session.saveTimer);
  }
  session.saveTimer = window.setTimeout(() => {
    void flushDailyInlineSave(session);
  }, 1200);
}

async function addTaskForDate(dateIso: string, rawTaskText: string): Promise<void> {
  const cleanText = rawTaskText.trim();
  if (!cleanText) return;

  if (!state.calendarFilters.showTasks) {
    state.calendarFilters.showTasks = true;
    const tasksFilterInput = document.querySelector<HTMLInputElement>('[data-cal-filter="showTasks"]');
    if (tasksFilterInput) tasksFilterInput.checked = true;
  }

  const hasDateToken = /(?:^|\s)@\d{4}-\d{2}-\d{2}\b/.test(cleanText);
  const taskLine = hasDateToken ? `- [ ] ${cleanText}` : `- [ ] ${cleanText} @${dateIso}`;

  if (activeDailySession && activeDailySession.dateIso === dateIso && activeDailySession.creatingPromise) {
    await activeDailySession.creatingPromise;
  }

  const existing = noteIndex.getDailyNotesByDate(dateIso);
  let targetNote: Note | null = existing[0] ?? null;

  if (targetNote) {
    const base = targetNote.content;
    const prefix = base.length === 0 ? '' : base.endsWith('\n') ? '' : '\n';
    const nextContent = `${base}${prefix}${taskLine}\n`;
    targetNote.content = nextContent;
    targetNote.title = extractNoteTitle(nextContent, targetNote.name);
    targetNote.snippet = extractNoteSnippet(nextContent, targetNote.title, targetNote.name);
    targetNote.tags = extractTags(nextContent, targetNote.name);
    dirtyNotePaths.add(targetNote.pathLower);
    noteIndex.updateNote(targetNote);

    if (activeDailySession && activeDailySession.notePathLower === targetNote.pathLower) {
      activeDailySession.latestContent = nextContent;
      bearEditor?.setDoc(nextContent);
    }

    renderSidebarOnly();
    renderNoteListOnly();
    if (state.filter.kind === 'calendar' && state.calendarViewMode === 'day' && state.calendarSelectedDate === dateIso) {
      refreshCalendarDayDynamicSections(dateIso);
      refreshCalendarDayFooter(dateIso, 'Saving…');
    }

    await persistNoteDirectly(targetNote);
    if (state.filter.kind === 'calendar' && state.calendarViewMode === 'day' && state.calendarSelectedDate === dateIso) {
      setDailySaveStatus('Saved', 1600);
    }
  } else {
    const created = await ensureDailyNoteExistsInPlace(dateIso, `${taskLine}\n`);
    if (!created) return;
    if (activeDailySession && activeDailySession.dateIso === dateIso) {
      activeDailySession.notePathLower = created.pathLower;
      activeDailySession.latestContent = created.content;
      const host = document.getElementById('cal-day-editor-host');
      if (host) host.dataset.dailyNotePath = created.pathLower;
      bearEditor?.setDoc(created.content);
    }
    if (state.filter.kind === 'calendar' && state.calendarViewMode === 'day' && state.calendarSelectedDate === dateIso) {
      refreshCalendarDayDynamicSections(dateIso);
      refreshCalendarDayFooter(dateIso, 'Saved');
      setDailySaveStatus('Saved', 1600);
    }
  }
}

async function addTimeBlockForDate(
  dateIso: string,
  startTime: string,
  endTime: string,
  rawTitle: string,
  targetCalendarId?: string,
): Promise<void> {
  const title = rawTitle.trim();
  if (!title) return;

  const blockLine = `${startTime}-${endTime}: ${title}`;

  if (activeDailySession && activeDailySession.dateIso === dateIso && activeDailySession.creatingPromise) {
    await activeDailySession.creatingPromise;
  }

  const existing = noteIndex.getDailyNotesByDate(dateIso);
  const targetNote: Note | null = existing[0] ?? null;

  if (targetNote) {
    const base = targetNote.content;
    const prefix = base.length === 0 ? '' : base.endsWith('\n') ? '' : '\n';
    const nextContent = `${base}${prefix}${blockLine}\n`;
    const addedLineNumber = `${base}${prefix}`.split(/\r?\n/).length;
    if (targetCalendarId) {
      setItemCalendarOverride(`tb:${targetNote.pathLower}:${addedLineNumber}`, targetCalendarId);
    }
    targetNote.content = nextContent;
    targetNote.title = extractNoteTitle(nextContent, targetNote.name);
    targetNote.snippet = extractNoteSnippet(nextContent, targetNote.title, targetNote.name);
    targetNote.tags = extractTags(nextContent, targetNote.name);
    dirtyNotePaths.add(targetNote.pathLower);
    noteIndex.updateNote(targetNote);

    if (activeDailySession && activeDailySession.notePathLower === targetNote.pathLower) {
      activeDailySession.latestContent = nextContent;
      bearEditor?.setDoc(nextContent);
    }

    renderSidebarOnly();
    renderNoteListOnly();
    if (state.filter.kind === 'calendar' && state.calendarViewMode === 'day' && state.calendarSelectedDate === dateIso) {
      refreshCalendarDayDynamicSections(dateIso);
      refreshCalendarDayFooter(dateIso, 'Saving…');
    }

    await persistNoteDirectly(targetNote);
    if (state.filter.kind === 'calendar' && state.calendarViewMode === 'day' && state.calendarSelectedDate === dateIso) {
      setDailySaveStatus('Saved', 1600);
    }
  } else {
    const created = await ensureDailyNoteExistsInPlace(dateIso, `${blockLine}\n`);
    if (!created) return;
    if (targetCalendarId) {
      const lines = created.content.split(/\r?\n/);
      const idx = lines.findIndex((l) => l.trim() === blockLine);
      if (idx >= 0) {
        setItemCalendarOverride(`tb:${created.pathLower}:${idx + 1}`, targetCalendarId);
      }
    }
    if (activeDailySession && activeDailySession.dateIso === dateIso) {
      activeDailySession.notePathLower = created.pathLower;
      activeDailySession.latestContent = created.content;
      const host = document.getElementById('cal-day-editor-host');
      if (host) host.dataset.dailyNotePath = created.pathLower;
      bearEditor?.setDoc(created.content);
    }
    if (state.filter.kind === 'calendar' && state.calendarViewMode === 'day' && state.calendarSelectedDate === dateIso) {
      refreshCalendarDayDynamicSections(dateIso);
      refreshCalendarDayFooter(dateIso, 'Saved');
      setDailySaveStatus('Saved', 1600);
    }
  }
}

async function createOrOpenDailyNote(dateIso: string): Promise<void> {
  const existing = noteIndex.getDailyNotesByDate(dateIso);
  if (existing.length > 0) {
    await openNoteAtLine(existing[0].pathLower);
    return;
  }
  await flushPendingSave();
  state.filter = { kind: 'all' };
  state.searchQuery = '';
  const starter = `# ${dateIso}\n\n#daily/${dateIso}\n\n## Tasks\n- [ ] \n\n## Notes\n\n`;
  await createNewNote(`${dateIso}.md`, `#daily/${dateIso}`, 'markdown', undefined, starter);
  renderSidebarOnly();
  renderNoteListOnly();
  renderEditorPaneOnly();
}

function applyNoteEdit(notePath: string, val: string): Note | null {
  const liveNote = noteIndex.getByPath(notePath);
  if (!liveNote) return null;
  liveNote.content = val;
  dirtyNotePaths.add(liveNote.pathLower);
  return liveNote;
}

function scheduleEditUiSync(notePath: string): void {
  pendingEditPath = notePath;
  if (editUiTimer !== null) {
    window.clearTimeout(editUiTimer);
  }
  editUiTimer = window.setTimeout(() => {
    flushPendingEditUi();
  }, 250);
}

function scheduleAutosave(): void {
  if (autosaveTimer !== null) {
    window.clearTimeout(autosaveTimer);
  }
  state.saveState = 'unsaved';
  updateSaveBadge();
  autosaveTimer = window.setTimeout(() => {
    void saveCurrentNote(false);
  }, 1200);
}

async function createNewNote(
  rawTitle: string,
  rawTags: string,
  kind: 'markdown' | 'text' | 'canvas' | 'csv' = 'markdown',
  targetFolderOverride?: string,
  contentOverride?: string,
): Promise<Note | null> {
  const trimmedRaw = rawTitle.trim();
  const inferredCanvas = kind === 'canvas' || /\.canvas$/i.test(trimmedRaw);
  const inferredCsv = !inferredCanvas && (kind === 'csv' || /\.csv$/i.test(trimmedRaw));
  const inferredText = !inferredCanvas && !inferredCsv && (kind === 'text' || /\.txt$/i.test(trimmedRaw));
  const cleanTitle =
    trimmedRaw.replace(/\.(md|markdown|txt|canvas|csv)$/i, '') ||
    (inferredCanvas ? 'Untitled Canvas' : inferredCsv ? 'Untitled Sheet' : 'Untitled Note');
  const ext = inferredCanvas ? '.canvas' : inferredCsv ? '.csv' : inferredText ? '.txt' : '.md';
  const safeFilename = cleanTitle.replace(/[\\/:*?"<>|]/g, '-') + ext;

  let initialContent: string;
  if (contentOverride !== undefined) {
    initialContent = contentOverride;
  } else if (inferredCsv) {
    initialContent = [
      'Item,Category,Amount,Date,Done',
      'Sample Item,General,100,2026-12-29,false',
      'Total,,=SUM(C2:C2),,',
    ].join('\n');
  } else if (inferredCanvas) {
    const starterText = rawTags.trim()
      ? `# ${cleanTitle}\n\n${rawTags.trim()}`
      : `# ${cleanTitle}\n\nDouble-click to edit`;
    initialContent = JSON.stringify(
      {
        nodes: [
          {
            id: Math.random().toString(16).slice(2, 18),
            type: 'text',
            x: 0,
            y: 0,
            width: 280,
            height: 140,
            text: starterText,
          },
        ],
        edges: [],
      },
      null,
      2,
    );
  } else if (inferredText) {
    const tagsLine = rawTags.trim() ? `\n\n${rawTags.trim()}` : '';
    initialContent = `${cleanTitle}${tagsLine}\n\n`;
  } else {
    const tagsLine = rawTags.trim() ? `\n\n${rawTags.trim()}` : '';
    initialContent = `# ${cleanTitle}${tagsLine}\n\n`;
  }

  const defaultRoot =
    state.mode === 'gdrive'
      ? normalizePath(state.gdriveFolderName)
      : normalizeFolderPath(state.folderPath);
  const folder = targetFolderOverride ? normalizePath(targetFolderOverride) : defaultRoot;
  const targetPath = folder ? `${folder}/${safeFilename}` : `/${safeFilename}`;

  const trackFolder = (f: string) => {
    const norm = normalizePath(f);
    if (norm && !state.folders.some((existing) => existing.toLowerCase() === norm.toLowerCase())) {
      state.folders.push(norm);
    }
    if (norm) noteIndex.addFolder(norm);
  };

  const commitCreatedNote = (created: Note) => {
    trackFolder(folder);
    state.notes.unshift(created);
    noteIndex.updateNote(created);
    state.selectedNotePath = created.pathLower;
    pushNoteHistory(created.pathLower);
    state.saveState = 'saved';
    state.mobilePane = 'editor';
    if (appRoot.querySelector('.workspace')) {
      renderSidebarOnly();
      renderNoteListOnly();
      virtualNoteList?.scrollToNote(created.pathLower);
      renderEditorPaneOnly();
      const ws = appRoot.querySelector<HTMLElement>('.workspace');
      if (ws) ws.dataset.mobilePane = 'editor';
    } else {
      renderApp();
    }
  };

  if (state.mode === 'demo' || (state.mode === 'local' && !state.localWritable)) {
    const id = `mem-${Date.now()}`;
    const note: Note = {
      id,
      pathLower: targetPath.toLowerCase(),
      pathDisplay: targetPath,
      name: safeFilename,
      rev: id,
      serverModified: new Date().toISOString(),
      content: initialContent,
      title: extractNoteTitle(initialContent, safeFilename),
      snippet: extractNoteSnippet(initialContent, cleanTitle, safeFilename),
      tags: extractTags(initialContent, safeFilename),
    };
    commitCreatedNote(note);
    return note;
  }

  if (state.mode === 'local') {
    state.saveState = 'saving';
    try {
      const created = await createLocalNote(safeFilename, initialContent, targetFolderOverride);
      commitCreatedNote(created);
      return created;
    } catch (err) {
      state.syncMessage = err instanceof Error ? err.message : String(err);
      renderSyncBanner();
      return null;
    }
  }

  if (state.mode === 'gdrive') {
    state.saveState = 'saving';
    try {
      const parentId = targetFolderOverride
        ? await ensureDriveFolder(state.gdriveFolderId, state.gdriveFolderName, folder)
        : state.gdriveFolderId;
      const folderLabel = targetFolderOverride ? folder : state.gdriveFolderName;
      const created = await createDriveNote(parentId, folderLabel, safeFilename, initialContent);
      await saveCachedDriveNote(created);
      commitCreatedNote(created);
      return created;
    } catch (err) {
      state.syncMessage = err instanceof Error ? err.message : String(err);
      renderSyncBanner();
      return null;
    }
  }

  state.saveState = 'saving';
  try {
    const created = await uploadNote(targetPath, initialContent);
    await saveCachedNote(created);
    commitCreatedNote(created);
    return created;
  } catch (err) {
    state.syncMessage = err instanceof Error ? err.message : String(err);
    renderSyncBanner();
    return null;
  }
}

async function createFolderInside(parentFolderDisplay: string, rawFolderName: string): Promise<void> {
  const cleanName = rawFolderName.trim().replace(/[\\/:*?"<>|]/g, '-');
  if (!cleanName) return;

  const parentNorm = normalizePath(parentFolderDisplay);
  const fullPath = parentNorm ? `${parentNorm}/${cleanName}` : `/${cleanName}`;

  const addTrackedFolder = (pathDisplay: string) => {
    const norm = normalizePath(pathDisplay);
    if (norm && !state.folders.some((f) => f.toLowerCase() === norm.toLowerCase())) {
      state.folders.push(norm);
    }
    if (norm) noteIndex.addFolder(norm);
    state.expandedInsideFolders.add(norm.toLowerCase());
  };

  if (state.mode === 'demo' || (state.mode === 'local' && !state.localWritable)) {
    addTrackedFolder(fullPath);
    const active = getSelectedNote();
    if (active) renderNoteInsidePanel(active);
    return;
  }

  try {
    if (state.mode === 'local') {
      const createdPath = await createLocalFolder(fullPath);
      addTrackedFolder(createdPath);
    } else if (state.mode === 'gdrive') {
      await ensureDriveFolder(state.gdriveFolderId, state.gdriveFolderName, fullPath);
      addTrackedFolder(fullPath);
    } else if (state.mode === 'dropbox') {
      const createdPath = await createDropboxFolder(fullPath);
      addTrackedFolder(createdPath || fullPath);
    }
    const active = getSelectedNote();
    if (active) renderNoteInsidePanel(active);
  } catch (err) {
    state.syncMessage = err instanceof Error ? err.message : String(err);
    renderSyncBanner();
  }
}

async function duplicateNoteByPath(pathLower: string): Promise<Note | null> {
  const source = noteIndex.getByPath(pathLower);
  if (!source) return null;

  const lastSlash = source.pathDisplay.lastIndexOf('/');
  const parentFolder = lastSlash > 0 ? source.pathDisplay.slice(0, lastSlash) : '';
  const extMatch = source.name.match(/(\.(?:md|markdown|txt|canvas|csv))$/i);
  const ext = extMatch ? extMatch[1] : '.md';
  const stem = extMatch ? source.name.slice(0, -ext.length) : source.name;

  let copyNum = 1;
  let copySuffix = ' Copy';
  let dupFilename = `${stem}${copySuffix}${ext}`;
  while (noteIndex.getByPath(`${parentFolder}/${dupFilename}`.toLowerCase())) {
    copyNum += 1;
    copySuffix = ` Copy ${copyNum}`;
    dupFilename = `${stem}${copySuffix}${ext}`;
  }

  let dupContent = source.content;
  if (!isCanvasFile(source.name) && !isCsvFile(source.name)) {
    const fmMatch = dupContent.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
    const fmPrefix = fmMatch ? fmMatch[0] : '';
    const body = fmMatch ? dupContent.slice(fmPrefix.length) : dupContent;
    const headingReplaced = body.replace(
      /^([ \t]*(?:\r?\n)*)(#{1,6}[ \t]+)([^\r\n]+?)([ \t]*#*[ \t]*)(\r?\n|$)/,
      `$1$2$3${copySuffix}$4$5`,
    );
    if (headingReplaced !== body) {
      dupContent = `${fmPrefix}${headingReplaced}`;
    }
  }

  const targetPath = parentFolder ? `${parentFolder}/${dupFilename}` : `/${dupFilename}`;

  const commitDuplicatedNote = (created: Note) => {
    const normFolder = normalizePath(parentFolder);
    if (
      normFolder &&
      !state.folders.some((existing) => existing.toLowerCase() === normFolder.toLowerCase())
    ) {
      state.folders.push(normFolder);
    }
    if (normFolder) noteIndex.addFolder(normFolder);
    state.notes.unshift(created);
    noteIndex.updateNote(created);
    state.selectedNotePath = created.pathLower;
    pushNoteHistory(created.pathLower);
    state.saveState = 'saved';
    state.mobilePane = 'editor';
    if (appRoot.querySelector('.workspace')) {
      renderSidebarOnly();
      renderNoteListOnly();
      virtualNoteList?.scrollToNote(created.pathLower);
      renderEditorPaneOnly();
      const ws = appRoot.querySelector<HTMLElement>('.workspace');
      if (ws) ws.dataset.mobilePane = 'editor';
    } else {
      renderApp();
    }
  };

  if (state.mode === 'demo' || (state.mode === 'local' && !state.localWritable)) {
    const id = `mem-${Date.now()}`;
    const title = extractNoteTitle(dupContent, dupFilename);
    const note: Note = {
      id,
      pathLower: targetPath.toLowerCase(),
      pathDisplay: targetPath,
      name: dupFilename,
      rev: id,
      serverModified: new Date().toISOString(),
      content: dupContent,
      title,
      snippet: extractNoteSnippet(dupContent, title, dupFilename),
      tags: extractTags(dupContent, dupFilename),
    };
    commitDuplicatedNote(note);
    return note;
  }

  if (state.mode === 'local') {
    state.saveState = 'saving';
    try {
      const created = await createLocalNote(dupFilename, dupContent, parentFolder || undefined);
      commitDuplicatedNote(created);
      return created;
    } catch (err) {
      state.syncMessage = err instanceof Error ? err.message : String(err);
      renderSyncBanner();
      return null;
    }
  }

  if (state.mode === 'gdrive') {
    state.saveState = 'saving';
    try {
      const normParent = normalizePath(parentFolder);
      const normRoot = normalizePath(state.gdriveFolderName);
      const isRoot = !normParent || normParent.toLowerCase() === normRoot.toLowerCase();
      const parentId = isRoot
        ? state.gdriveFolderId
        : await ensureDriveFolder(state.gdriveFolderId, state.gdriveFolderName, normParent);
      const folderLabel = isRoot ? state.gdriveFolderName : normParent;
      const created = await createDriveNote(parentId, folderLabel, dupFilename, dupContent);
      await saveCachedDriveNote(created);
      commitDuplicatedNote(created);
      return created;
    } catch (err) {
      state.syncMessage = err instanceof Error ? err.message : String(err);
      renderSyncBanner();
      return null;
    }
  }

  state.saveState = 'saving';
  try {
    const created = await uploadNote(targetPath, dupContent);
    await saveCachedNote(created);
    commitDuplicatedNote(created);
    return created;
  } catch (err) {
    state.syncMessage = err instanceof Error ? err.message : String(err);
    renderSyncBanner();
    return null;
  }
}

async function revealNoteInFileExplorer(pathLower: string): Promise<void> {
  try {
    await revealLocalNoteInExplorer(pathLower);
  } catch (err) {
    state.syncMessage = err instanceof Error ? err.message : String(err);
    renderSyncBanner();
  }
}

let pendingDeleteNotePath: string | null = null;
let deleteConfirmArmed = false;
let deletePromptInFlight = false;

async function deleteNoteByPath(targetPathLower?: string): Promise<void> {
  const note = targetPathLower ? noteIndex.getByPath(targetPathLower) : getSelectedNote();
  if (!note) return;

  if (state.mode === 'dropbox') {
    try {
      await deleteDropboxNote(note.pathLower);
      await deleteCachedNote(note.pathLower);
    } catch (err) {
      state.syncMessage = err instanceof Error ? err.message : String(err);
      renderSyncBanner();
      return;
    }
  } else if (state.mode === 'gdrive') {
    try {
      await deleteDriveNote(note.id);
      await deleteCachedDriveNote(note.pathLower);
    } catch (err) {
      state.syncMessage = err instanceof Error ? err.message : String(err);
      renderSyncBanner();
      return;
    }
  } else if (state.mode === 'local' && state.localWritable) {
    try {
      await deleteLocalNote(note);
    } catch (err) {
      state.syncMessage = err instanceof Error ? err.message : String(err);
      renderSyncBanner();
      return;
    }
  }

  const deletedSelected = state.selectedNotePath === note.pathLower;
  const deletedSecondary = state.secondaryNotePath === note.pathLower;
  dirtyNotePaths.delete(note.pathLower);
  state.notes = state.notes.filter((n) => n.pathLower !== note.pathLower);
  noteIndex.removeNote(note.pathLower);
  if (deletedSelected) {
    state.selectedNotePath = null;
    state.saveState = 'saved';
  }
  if (deletedSecondary) {
    state.secondaryNotePath = null;
    state.secondarySaveState = 'saved';
  }
  if (appRoot.querySelector('.workspace')) {
    renderSidebarOnly();
    renderNoteListOnly();
    if (deletedSelected || deletedSecondary) {
      renderEditorPaneOnly();
    }
  } else {
    renderApp();
  }
}

// ---------- Dialogs ----------
function syncFontSizeControls(px: number): void {
  const slider = document.getElementById('settings-font-size') as HTMLInputElement | null;
  const readout = document.getElementById('font-size-value');
  if (slider) slider.value = String(px);
  if (readout) readout.textContent = `${px}px`;
}

function syncLineHeightControls(val: number): void {
  const slider = document.getElementById('settings-line-height') as HTMLInputElement | null;
  const readout = document.getElementById('line-height-value');
  if (slider) slider.value = String(val);
  if (readout) readout.textContent = val.toFixed(2).replace(/0$/, '');
}

function syncParagraphSpacingControls(px: number): void {
  const slider = document.getElementById('settings-paragraph-spacing') as HTMLInputElement | null;
  const readout = document.getElementById('paragraph-spacing-value');
  if (slider) slider.value = String(px);
  if (readout) readout.textContent = `${px}px`;
}

function syncNoteWidthControls(val: NoteWidthSetting): void {
  const slider = document.getElementById('settings-note-width') as HTMLInputElement | null;
  const readout = document.getElementById('note-width-value');
  const fullBtn = document.getElementById('note-width-full') as HTMLButtonElement | null;
  const isFull = val === 'full';
  if (slider) {
    slider.value = isFull ? String(DEFAULT_NOTE_WIDTH) : String(val);
  }
  if (readout) readout.textContent = isFull ? 'Full' : `${val}px`;
  if (fullBtn) {
    fullBtn.classList.toggle('active', isFull);
    fullBtn.setAttribute('aria-pressed', String(isFull));
  }
}

function showCustomFontError(message: string | null): void {
  const el = document.getElementById('custom-font-error');
  if (!el) return;
  if (!message) {
    el.hidden = true;
    el.textContent = '';
  } else {
    el.hidden = false;
    el.textContent = message;
  }
}

function renderFontSettings(): void {
  const fontSelect = document.getElementById('settings-font') as HTMLSelectElement | null;
  const chipsContainer = document.getElementById('custom-fonts-list') as HTMLDivElement | null;
  const currentFont = getStoredFont();
  const customFonts = getCustomFonts();

  if (fontSelect) {
    const builtinOptions = FONTS.map(
      (f) =>
        `<option value="${f.id}" ${f.id === currentFont ? 'selected' : ''}>${escapeHtml(f.label)} (${f.category})</option>`,
    ).join('');
    if (customFonts.length > 0) {
      const customOptions = customFonts
        .map((f) => {
          const id: FontId = `custom:${f.id}`;
          return `<option value="${escapeHtml(id)}" ${id === currentFont ? 'selected' : ''}>${escapeHtml(f.label)} (${f.category})</option>`;
        })
        .join('');
      fontSelect.innerHTML = `<optgroup label="Built-in Fonts">${builtinOptions}</optgroup><optgroup label="Local Fonts">${customOptions}</optgroup>`;
    } else {
      fontSelect.innerHTML = builtinOptions;
    }
  }

  if (chipsContainer) {
    if (customFonts.length === 0) {
      chipsContainer.hidden = true;
      chipsContainer.innerHTML = '';
    } else {
      chipsContainer.hidden = false;
      chipsContainer.innerHTML = customFonts
        .map((f) => {
          const id: FontId = `custom:${f.id}`;
          const isActive = id === currentFont;
          return `
            <span class="custom-font-chip${isActive ? ' active' : ''}" data-font-id="${escapeHtml(f.id)}">
              <span class="custom-font-chip-name" data-select-custom-font="${escapeHtml(id)}" title="Use ${escapeHtml(f.label)}">${escapeHtml(f.label)}</span>
              <button type="button" class="custom-font-chip-remove" data-remove-custom-font="${escapeHtml(f.id)}" aria-label="Remove ${escapeHtml(f.label)}">&times;</button>
            </span>
          `;
        })
        .join('');

      for (const nameEl of chipsContainer.querySelectorAll<HTMLElement>('[data-select-custom-font]')) {
        nameEl.addEventListener('click', () => {
          const id = nameEl.dataset.selectCustomFont as FontId | undefined;
          if (!id) return;
          applyFont(id);
          requestEditorsMeasure();
          renderFontSettings();
        });
      }

      for (const removeBtn of chipsContainer.querySelectorAll<HTMLButtonElement>('[data-remove-custom-font]')) {
        removeBtn.addEventListener('click', () => {
          const id = removeBtn.dataset.removeCustomFont;
          if (!id) return;
          const wasActive = getStoredFont() === `custom:${id}`;
          removeCustomFont(id);
          if (wasActive) {
            applyFont('system');
            requestEditorsMeasure();
          }
          showCustomFontError(null);
          renderFontSettings();
        });
      }
    }
  }
}

function openSettingsDialog(): void {
  const dialog = document.getElementById('settings-dialog') as HTMLDialogElement;
  const folderInput = document.getElementById('settings-folder') as HTMLInputElement;
  const picker = document.getElementById('folder-picker-list') as HTMLDivElement;
  const browseBtn = document.getElementById('browse-folders-btn') as HTMLButtonElement;
  const accountInfo = document.getElementById('settings-account-info') as HTMLDivElement;
  const signOutBtn = document.getElementById('sign-out-btn') as HTMLButtonElement;
  const themeGrid = document.getElementById('theme-grid') as HTMLDivElement;

  folderInput.value = state.mode === 'gdrive' ? state.gdriveFolderName : state.folderPath;
  folderInput.disabled = state.mode === 'local' || state.mode === 'gdrive';
  picker.hidden = true;
  picker.innerHTML = '';
  browseBtn.hidden = state.mode === 'demo';
  browseBtn.textContent = state.mode === 'local' ? 'Switch Folder' : 'Browse';

  // Populate theme swatch cards
  const currentTheme = getStoredTheme();
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  themeGrid.innerHTML = THEMES.map((t) => {
    const label = t.id === 'system' ? `System (${systemDark ? 'Dark' : 'Light'})` : t.label;
    const checked = t.id === currentTheme ? 'checked' : '';
    return `
      <label class="theme-card">
        <input type="radio" name="theme" value="${t.id}" ${checked} />
        <span class="theme-swatch" style="background: ${t.swatches[0]};">
          <span class="theme-swatch-accent" style="background: ${t.swatches[1]};"></span>
        </span>
        <span>${escapeHtml(label)}</span>
      </label>
    `;
  }).join('');

  for (const radio of themeGrid.querySelectorAll<HTMLInputElement>('input[name="theme"]')) {
    radio.addEventListener('change', () => {
      if (radio.checked) {
        setAppTheme(radio.value as ThemeId);
      }
    });
  }

  syncFontSizeControls(getStoredFontSize());
  syncLineHeightControls(getStoredLineHeight());
  syncParagraphSpacingControls(getStoredParagraphSpacing());
  syncNoteWidthControls(getStoredNoteWidth());
  showCustomFontError(null);
  renderFontSettings();

  for (const toggle of dialog.querySelectorAll<HTMLInputElement>('[data-feature-toggle]')) {
    const feature = toggle.dataset.featureToggle as OptionalFeatureId | undefined;
    if (feature && OPTIONAL_FEATURES.has(feature)) {
      toggle.checked = isFeatureVisible(feature);
    }
  }

  if (state.mode === 'dropbox' && state.account) {
    accountInfo.textContent = `Dropbox: ${state.account.name} (${state.account.email})`;
    signOutBtn.textContent = 'Sign out';
  } else if (state.mode === 'gdrive') {
    accountInfo.textContent = state.account
      ? `Google Drive: ${state.account.name} (${state.account.email})`
      : 'Signed in with Google Drive';
    signOutBtn.textContent = 'Sign out';
  } else if (state.mode === 'local') {
    accountInfo.textContent = state.localWritable
      ? `Local Folder: ${state.folderPath} (Read & Write)`
      : `Local Folder: ${state.folderPath} (Read-only)`;
    signOutBtn.textContent = 'Close Folder';
  } else if (state.mode === 'demo') {
    accountInfo.textContent = 'Demo Mode (local sample notes)';
    signOutBtn.textContent = 'Exit Demo';
  } else {
    accountInfo.textContent = 'Signed in with Dropbox';
    signOutBtn.textContent = 'Sign out';
  }

  aiPanel.renderSettingsSection();
  if (isTauri()) {
    void aiPanel.ensureDetected();
  }
  renderGcalSettingsSection();

  dialog.showModal();
  dialog.focus({ preventScroll: true });
}

// ---------- Google Calendar Two-Way Sync ----------

function formatGcalRelativeTime(ts: number): string {
  if (!ts) return 'Never synced';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 15) return 'Synced just now';
  if (diffSec < 60) return `Synced ${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Synced ${diffMin}m ago`;
  const d = new Date(ts);
  return `Synced at ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

function refreshCalendarViewsAfterGcalChange(): void {
  renderMiniCalendarOnly();
  if (state.filter.kind === 'calendar') {
    renderNoteListOnly();
    if (state.calendarViewMode === 'day') {
      refreshCalendarDayDynamicSections(state.calendarSelectedDate);
      const syncBtn = document.getElementById('cal-gcal-sync-btn') as HTMLButtonElement | null;
      if (syncBtn) {
        syncBtn.disabled = gcalSyncing;
        syncBtn.classList.toggle('is-syncing', gcalSyncing);
        const span = syncBtn.querySelector('span');
        if (span) span.textContent = gcalSyncing ? 'Syncing…' : 'Sync';
      }
    } else {
      renderEditorPaneOnly();
    }
  }
  const settingsDialog = document.getElementById('settings-dialog') as HTMLDialogElement | null;
  if (settingsDialog?.open) {
    renderGcalSettingsSection();
  }
}

function getAllExternalCalendarEvents(): GcalEvent[] {
  return [...getVisibleGoogleCalendarEvents(), ...getCachedIcalEvents()];
}

function renderIcalFeedsSettingsList(): void {
  const listEl = document.getElementById('ical-feeds-list');
  const syncBtn = document.getElementById('ical-sync-btn') as HTMLButtonElement | null;
  if (!listEl) return;

  const feeds = getIcalFeeds();
  if (syncBtn) {
    syncBtn.disabled = gcalSyncing || feeds.length === 0;
  }

  if (feeds.length === 0) {
    listEl.innerHTML = '<p class="field-hint" style="padding: 6px 8px; margin: 0;">No iCal subscriptions yet. Paste any <code>.ics</code> URL below.</p>';
    return;
  }

  listEl.innerHTML = feeds
    .map((f) => {
      const subText = f.lastError
        ? `<span class="ical-feed-err" title="${escapeHtml(f.lastError)}">${escapeHtml(f.lastError)}</span>`
        : `<span class="gcal-cal-role">${escapeHtml(formatGcalRelativeTime(f.lastSyncAt))}</span>`;
      return `
        <div class="ical-feed-row">
          <label class="ical-feed-row-main">
            <input type="checkbox" data-ical-toggle="${escapeHtml(f.id)}" ${f.enabled ? 'checked' : ''} />
            <span class="cal-gcal-dot" style="background: ${escapeHtml(f.color)};" aria-hidden="true"></span>
            <span class="ical-feed-meta">
              <span class="gcal-calendar-row-name">${escapeHtml(f.name)}</span>
              ${subText}
            </span>
          </label>
          <button type="button" class="icon-btn ical-remove-btn" data-ical-remove="${escapeHtml(f.id)}" title="Remove feed" aria-label="Remove ${escapeHtml(f.name)}">&times;</button>
        </div>
      `;
    })
    .join('');
}

function renderGcalSettingsSection(): void {
  const connected = isGcalConnected();
  const settings = getGcalSettings();
  const cache = getGcalCache();

  renderIcalFeedsSettingsList();

  const statusBadge = document.getElementById('gcal-status-badge');
  const emailEl = document.getElementById('gcal-account-email');
  const lastSyncEl = document.getElementById('gcal-last-sync-text');
  const connectBtn = document.getElementById('gcal-connect-btn') as HTMLButtonElement | null;
  const disconnectBtn = document.getElementById('gcal-disconnect-btn') as HTMLButtonElement | null;
  const syncNowBtn = document.getElementById('gcal-sync-now-btn') as HTMLButtonElement | null;
  const errEl = document.getElementById('gcal-settings-error');
  const oauthDetails = document.getElementById('gcal-oauth-details') as HTMLDetailsElement | null;
  const clientIdInput = document.getElementById('gcal-client-id-input') as HTMLInputElement | null;
  const clientSecretInput = document.getElementById('gcal-client-secret-input') as HTMLInputElement | null;
  const redirectHint = document.getElementById('gcal-redirect-hint');
  const optionsSection = document.getElementById('gcal-sync-options-section');
  const calendarsSection = document.getElementById('gcal-calendars-section');

  if (clientIdInput && document.activeElement !== clientIdInput) {
    clientIdInput.value = getGcalClientId();
  }
  if (clientSecretInput && document.activeElement !== clientSecretInput) {
    clientSecretInput.value = getGcalClientSecret();
  }
  if (redirectHint) {
    redirectHint.innerHTML = isTauri()
      ? `Enable the <strong>Google Calendar API</strong> in Google Cloud Console. Redirect URI: <code>${escapeHtml(getGcalRedirectUri())}</code>.`
      : 'Enable the <strong>Google Calendar API</strong> in Google Cloud Console. Shared with your Google Drive OAuth Client ID if already configured.';
  }

  if (statusBadge) {
    if (gcalSyncing) {
      statusBadge.textContent = 'Syncing…';
      statusBadge.className = 'gcal-status-badge is-syncing';
    } else if (connected && settings.enabled) {
      statusBadge.textContent = 'Connected';
      statusBadge.className = 'gcal-status-badge is-connected';
    } else if (connected) {
      statusBadge.textContent = 'Paused';
      statusBadge.className = 'gcal-status-badge';
    } else {
      statusBadge.textContent = 'Not connected';
      statusBadge.className = 'gcal-status-badge';
    }
  }

  if (emailEl) {
    emailEl.textContent = connected
      ? settings.accountEmail || 'Connected to Google Calendar'
      : 'Connect your Google account to sync events';
  }
  if (lastSyncEl) {
    lastSyncEl.textContent = connected ? formatGcalRelativeTime(cache.lastSyncAt) : '';
  }

  if (connectBtn) {
    connectBtn.hidden = connected;
    connectBtn.disabled = gcalSyncing;
  }
  if (disconnectBtn) disconnectBtn.hidden = !connected;
  if (syncNowBtn) {
    syncNowBtn.hidden = !connected;
    syncNowBtn.disabled = gcalSyncing;
    syncNowBtn.textContent = gcalSyncing ? 'Syncing…' : 'Sync Now';
  }

  if (errEl) {
    errEl.hidden = !gcalSyncError;
    errEl.textContent = gcalSyncError ?? '';
  }

  if (oauthDetails && !connected && !getGcalClientId()) {
    oauthDetails.open = true;
  }

  if (optionsSection) optionsSection.hidden = !connected;
  if (calendarsSection) calendarsSection.hidden = !connected;

  if (!connected) return;

  const enabledChk = document.getElementById('gcal-sync-enabled') as HTMLInputElement | null;
  const tbChk = document.getElementById('gcal-sync-timeblocks') as HTMLInputElement | null;
  const tasksChk = document.getElementById('gcal-sync-tasks') as HTMLInputElement | null;
  const spansChk = document.getElementById('gcal-sync-spans') as HTMLInputElement | null;
  const autoChk = document.getElementById('gcal-sync-auto') as HTMLInputElement | null;
  if (enabledChk) enabledChk.checked = settings.enabled;
  if (tbChk) tbChk.checked = settings.syncTimeBlocks;
  if (tasksChk) tasksChk.checked = settings.syncTasks;
  if (spansChk) spansChk.checked = settings.syncSpans;
  if (autoChk) autoChk.checked = settings.autoSyncEnabled;

  // Populate per-category Target Calendar selects (writable calendars only)
  const writable = cache.calendars.filter(
    (c) => c.accessRole === 'owner' || c.accessRole === 'writer',
  );
  const buildWritableOptions = (selectedId: string) => {
    if (writable.length === 0) {
      return '<option value="primary">Primary Calendar</option>';
    }
    const effectiveId = selectedId || settings.targetCalendarId || writable[0].id;
    return writable
      .map(
        (c) =>
          `<option value="${escapeHtml(c.id)}" ${c.id === effectiveId ? 'selected' : ''}>${escapeHtml(c.summary)}${c.primary ? ' (Primary)' : ''}</option>`,
      )
      .join('');
  };

  const tbCalSelect = document.getElementById('gcal-timeblock-calendar-select') as HTMLSelectElement | null;
  const taskCalSelect = document.getElementById('gcal-task-calendar-select') as HTMLSelectElement | null;
  const spanCalSelect = document.getElementById('gcal-span-calendar-select') as HTMLSelectElement | null;
  const ruleCalSelect = document.getElementById('gcal-rule-cal-select') as HTMLSelectElement | null;

  if (tbCalSelect) tbCalSelect.innerHTML = buildWritableOptions(settings.timeBlockCalendarId);
  if (taskCalSelect) taskCalSelect.innerHTML = buildWritableOptions(settings.taskCalendarId);
  if (spanCalSelect) spanCalSelect.innerHTML = buildWritableOptions(settings.spanCalendarId);
  if (ruleCalSelect) ruleCalSelect.innerHTML = buildWritableOptions(settings.targetCalendarId);

  // Render Tag-Based Routing Rules
  const rulesListEl = document.getElementById('gcal-tag-rules-list');
  if (rulesListEl) {
    if (settings.tagCalendarRules.length === 0) {
      rulesListEl.innerHTML = '';
    } else {
      const calMap = new Map(cache.calendars.map((c) => [c.id, c]));
      rulesListEl.innerHTML = settings.tagCalendarRules
        .map((r, idx) => {
          const cal = calMap.get(r.calendarId);
          return `
            <div class="gcal-tag-rule-chip">
              <span class="gcal-tag-rule-tag">#${escapeHtml(r.tag)}</span>
              <span class="gcal-tag-rule-arrow" aria-hidden="true">&rarr;</span>
              <span class="cal-gcal-dot" style="background: ${escapeHtml(cal?.backgroundColor || '#4285f4')};" aria-hidden="true"></span>
              <span class="gcal-tag-rule-cal">${escapeHtml(cal?.summary || r.calendarId)}</span>
              <button type="button" class="icon-btn gcal-rule-remove-btn" data-gcal-rule-remove="${idx}" aria-label="Remove rule">&times;</button>
            </div>
          `;
        })
        .join('');
    }
  }

  // Populate Calendars checklist
  const calListEl = document.getElementById('gcal-calendars-list');
  if (calListEl) {
    if (cache.calendars.length === 0) {
      calListEl.innerHTML = '<p class="field-hint">No calendars loaded yet. Click Refresh or Sync Now.</p>';
    } else {
      const selectedSet = new Set(settings.selectedCalendarIds);
      calListEl.innerHTML = cache.calendars
        .map((c) => {
          const checked = selectedSet.has(c.id) ? 'checked' : '';
          const roleLabel =
            c.accessRole === 'owner' || c.accessRole === 'writer' ? '' : ' · Read-only';
          return `
            <label class="gcal-calendar-row">
              <span class="gcal-calendar-row-left">
                <span class="cal-gcal-dot" style="background: ${escapeHtml(c.backgroundColor)};" aria-hidden="true"></span>
                <span class="gcal-calendar-row-name">${escapeHtml(c.summary)}${c.primary ? ' <span class="gcal-cal-badge">Primary</span>' : ''}${roleLabel ? `<span class="gcal-cal-role">${roleLabel}</span>` : ''}</span>
              </span>
              <input type="checkbox" data-gcal-cal-toggle="${escapeHtml(c.id)}" ${checked} />
            </label>
          `;
        })
        .join('');
    }
  }
}

async function triggerGcalSync(opts?: { force?: boolean; allowInteractive?: boolean }): Promise<void> {
  if (gcalSyncing) return;
  const gcalActive = isGcalSyncActive() || (Boolean(opts?.force) && isGcalConnected());
  const icalActive = hasEnabledIcalFeeds();
  if (!gcalActive && !icalActive) return;

  gcalSyncing = true;
  gcalSyncError = null;
  refreshCalendarViewsAfterGcalChange();

  try {
    const icalPromise = icalActive
      ? syncAllIcalFeeds(state.calendarSelectedDate)
      : Promise.resolve({ syncedCount: 0, errors: [] });

    let gcalResult: Awaited<ReturnType<typeof runGcalTwoWaySync>> | null = null;
    if (gcalActive) {
      const noteTagsByPath = new Map<string, string[]>();
      for (const n of state.notes) {
        noteTagsByPath.set(n.pathLower, n.tags);
      }
      gcalResult = await runGcalTwoWaySync({
        tasks: noteIndex.getAllTasks(),
        timeBlocks: noteIndex.getAllTimeBlocks(),
        spans: noteIndex.getAllSpans(),
        noteTagsByPath,
        loadedNotePaths: new Set(state.notes.map((n) => n.pathLower)),
        focusDateIso: state.calendarSelectedDate,
        allowInteractive: opts?.allowInteractive,
      });
    }

    await icalPromise;

    // Apply any edits pulled back from Google Calendar to local Markdown notes
    if (gcalResult && gcalResult.remoteNoteUpdates.length > 0) {
      gcalApplyingRemoteUpdates = true;
      try {
        const touchedNotes = new Map<string, Note>();
        for (const upd of gcalResult.remoteNoteUpdates) {
          const note = noteIndex.getByPath(upd.notePathLower);
          if (!note) continue;
          let nextContent: string | null = null;
          if (upd.kind === 'timeblock' && upd.startLabel && upd.endLabel) {
            const noteDailyDates = noteIndex.getNoteTokens(note.pathLower)?.dailyDates ?? [];
            nextContent = updateTimeBlockLineInContent(note.content, upd.lineNumber, {
              startLabel: upd.startLabel,
              endLabel: upd.endLabel,
              title: upd.title,
              date: upd.date,
              noteDailyDate: noteDailyDates[0] ?? null,
            });
          } else if (upd.kind === 'task') {
            nextContent = updateTaskLineInContent(note.content, upd.lineNumber, {
              title: upd.title,
              dueDate: upd.date,
              status: upd.done ? 'done' : undefined,
            });
          } else if (upd.kind === 'span' && upd.endDate) {
            nextContent = updateSpanLineInContent(note.content, upd.lineNumber, {
              startDate: upd.date,
              endDate: upd.endDate,
            });
          }
          if (nextContent !== null && nextContent !== note.content) {
            note.content = nextContent;
            note.title = extractNoteTitle(nextContent, note.name);
            note.snippet = extractNoteSnippet(nextContent, note.title, note.name);
            note.tags = extractTags(nextContent, note.name);
            noteIndex.updateNote(note);
            touchedNotes.set(note.pathLower, note);

            if (state.selectedNotePath === note.pathLower && bearEditor && state.filter.kind !== 'calendar') {
              bearEditor.setDoc(nextContent);
            }
            if (activeDailySession && activeDailySession.notePathLower === note.pathLower) {
              activeDailySession.latestContent = nextContent;
              bearEditor?.setDoc(nextContent);
            }
          }
        }
        for (const note of touchedNotes.values()) {
          await persistNoteDirectly(note);
        }
      } finally {
        gcalApplyingRemoteUpdates = false;
      }
    }
  } catch (err) {
    gcalSyncError = err instanceof Error ? err.message : String(err);
  } finally {
    gcalSyncing = false;
    refreshCalendarViewsAfterGcalChange();
  }
}

function scheduleGcalSync(delayMs = 2500): void {
  if (!isGcalSyncActive() || !getGcalSettings().autoSyncEnabled) return;
  if (gcalDebounceTimer !== null) {
    window.clearTimeout(gcalDebounceTimer);
  }
  gcalDebounceTimer = window.setTimeout(() => {
    gcalDebounceTimer = null;
    void triggerGcalSync();
  }, delayMs);
}

function startGcalAutoSyncLoop(): void {
  if (gcalPollTimer !== null) {
    window.clearInterval(gcalPollTimer);
    gcalPollTimer = null;
  }
  gcalPollTimer = window.setInterval(() => {
    const shouldSync =
      (isGcalSyncActive() && getGcalSettings().autoSyncEnabled) || hasEnabledIcalFeeds();
    if (shouldSync && document.visibilityState === 'visible') {
      void triggerGcalSync();
    }
  }, 5 * 60 * 1000);
}

function findGcalEventById(eventId: string): GcalEvent | null {
  const gcal = getGcalCache().events.find((e) => e.id === eventId);
  if (gcal) return gcal;
  return getCachedIcalEvents().find((e) => e.id === eventId) ?? null;
}

function openGcalEventDialog(existing: GcalEvent | null, defaultDateIso?: string, defaultStartHour?: number): void {
  const dialog = document.getElementById('gcal-event-dialog') as HTMLDialogElement | null;
  if (!dialog) return;

  gcalEditingEvent = existing;
  const cache = getGcalCache();
  const settings = getGcalSettings();

  const titleHeading = document.getElementById('gcal-event-dialog-title');
  const titleInput = document.getElementById('gcal-ev-title') as HTMLInputElement;
  const calSelect = document.getElementById('gcal-ev-calendar') as HTMLSelectElement;
  const dateInput = document.getElementById('gcal-ev-date') as HTMLInputElement;
  const allDayChk = document.getElementById('gcal-ev-allday') as HTMLInputElement;
  const endDateRow = document.getElementById('gcal-ev-enddate-row') as HTMLDivElement;
  const endDateInput = document.getElementById('gcal-ev-end-date') as HTMLInputElement;
  const timeRow = document.getElementById('gcal-ev-time-row') as HTMLDivElement;
  const startInput = document.getElementById('gcal-ev-start') as HTMLInputElement;
  const endInput = document.getElementById('gcal-ev-end') as HTMLInputElement;
  const locInput = document.getElementById('gcal-ev-location') as HTMLInputElement;
  const descInput = document.getElementById('gcal-ev-description') as HTMLTextAreaElement;
  const readonlyHint = document.getElementById('gcal-ev-readonly-hint') as HTMLParagraphElement;
  const errEl = document.getElementById('gcal-ev-error') as HTMLParagraphElement;
  const deleteBtn = document.getElementById('gcal-ev-delete-btn') as HTMLButtonElement;
  const copyNoteBtn = document.getElementById('gcal-ev-copy-note-btn') as HTMLButtonElement;
  const openLinkBtn = document.getElementById('gcal-ev-open-link') as HTMLButtonElement;
  const saveBtn = document.getElementById('gcal-ev-save-btn') as HTMLButtonElement;

  errEl.hidden = true;
  errEl.textContent = '';

  const writableCals = cache.calendars.filter(
    (c) => c.accessRole === 'owner' || c.accessRole === 'writer',
  );
  const isIcal = existing?.source === 'ical';
  const calsToList = isIcal
    ? [{ id: existing.calendarId, summary: existing.calendarSummary }]
    : existing && !existing.canEdit
      ? cache.calendars
      : writableCals.length > 0
        ? writableCals
        : cache.calendars;
  const selectedCalId = existing?.calendarId || settings.targetCalendarId || calsToList[0]?.id || 'primary';

  calSelect.innerHTML = calsToList
    .map(
      (c) =>
        `<option value="${escapeHtml(c.id)}" ${c.id === selectedCalId ? 'selected' : ''}>${escapeHtml(c.summary)}</option>`,
    )
    .join('');

  if (existing) {
    if (titleHeading) {
      titleHeading.textContent = isIcal
        ? 'iCal Event (Read-only)'
        : existing.canEdit
          ? 'Edit Calendar Event'
          : 'Calendar Event';
    }
    titleInput.value = existing.summary;
    dateInput.value = existing.date;
    allDayChk.checked = existing.isAllDay;
    timeRow.hidden = existing.isAllDay;
    endDateRow.hidden = !existing.isAllDay;
    endDateInput.value = existing.endDate || existing.date;
    startInput.value = formatMinutesHHMM(existing.startMinutes ?? 9 * 60);
    endInput.value = formatMinutesHHMM(existing.endMinutes ?? 10 * 60);
    locInput.value = existing.location;
    descInput.value = existing.description;

    const readOnly = !existing.canEdit || isIcal;
    titleInput.disabled = readOnly;
    calSelect.disabled = readOnly; // Editable Google events can be moved across writable calendars!
    dateInput.disabled = readOnly;
    endDateInput.disabled = readOnly;
    allDayChk.disabled = readOnly;
    startInput.disabled = readOnly;
    endInput.disabled = readOnly;
    locInput.disabled = readOnly;
    descInput.disabled = readOnly;
    readonlyHint.hidden = !readOnly;
    readonlyHint.textContent = isIcal
      ? `Synced one-way from iCal subscription "${existing.calendarSummary}".`
      : 'This event is on a read-only calendar and cannot be edited.';
    deleteBtn.hidden = readOnly;
    saveBtn.hidden = readOnly;
    saveBtn.textContent = 'Save Changes';
    copyNoteBtn.hidden = false;
    openLinkBtn.hidden = !existing.htmlLink;
    openLinkBtn.textContent = isIcal ? 'Open Link' : 'Open in Google';
  } else {
    if (titleHeading) titleHeading.textContent = 'New Google Calendar Event';
    const dIso = defaultDateIso || state.calendarSelectedDate || todayPlainDate();
    titleInput.value = '';
    dateInput.value = dIso;
    endDateInput.value = dIso;
    allDayChk.checked = false;
    timeRow.hidden = false;
    endDateRow.hidden = true;
    const h = defaultStartHour ?? Math.min(22, Math.max(8, new Date().getHours() + 1));
    startInput.value = formatMinutesHHMM(h * 60);
    endInput.value = formatMinutesHHMM(Math.min(24 * 60, (h + 1) * 60));
    locInput.value = '';
    descInput.value = '';

    titleInput.disabled = false;
    calSelect.disabled = false;
    dateInput.disabled = false;
    endDateInput.disabled = false;
    allDayChk.disabled = false;
    startInput.disabled = false;
    endInput.disabled = false;
    locInput.disabled = false;
    descInput.disabled = false;
    readonlyHint.hidden = true;
    deleteBtn.hidden = true;
    saveBtn.hidden = false;
    saveBtn.textContent = 'Create Event';
    copyNoteBtn.hidden = true;
    openLinkBtn.hidden = true;
  }

  dialog.showModal();
  if (!existing || existing.canEdit) {
    titleInput.focus();
  }
}

function wireGcalControls(): void {
  const clientIdInput = document.getElementById('gcal-client-id-input') as HTMLInputElement | null;
  const clientSecretInput = document.getElementById('gcal-client-secret-input') as HTMLInputElement | null;
  const connectBtn = document.getElementById('gcal-connect-btn') as HTMLButtonElement | null;
  const disconnectBtn = document.getElementById('gcal-disconnect-btn') as HTMLButtonElement | null;
  const syncNowBtn = document.getElementById('gcal-sync-now-btn') as HTMLButtonElement | null;
  const refreshCalsBtn = document.getElementById('gcal-refresh-cals-btn') as HTMLButtonElement | null;
  const enabledChk = document.getElementById('gcal-sync-enabled') as HTMLInputElement | null;
  const tbChk = document.getElementById('gcal-sync-timeblocks') as HTMLInputElement | null;
  const tasksChk = document.getElementById('gcal-sync-tasks') as HTMLInputElement | null;
  const spansChk = document.getElementById('gcal-sync-spans') as HTMLInputElement | null;
  const autoChk = document.getElementById('gcal-sync-auto') as HTMLInputElement | null;
  const tbCalSelect = document.getElementById('gcal-timeblock-calendar-select') as HTMLSelectElement | null;
  const taskCalSelect = document.getElementById('gcal-task-calendar-select') as HTMLSelectElement | null;
  const spanCalSelect = document.getElementById('gcal-span-calendar-select') as HTMLSelectElement | null;
  const ruleTagInput = document.getElementById('gcal-rule-tag-input') as HTMLInputElement | null;
  const ruleCalSelect = document.getElementById('gcal-rule-cal-select') as HTMLSelectElement | null;
  const ruleAddBtn = document.getElementById('gcal-rule-add-btn') as HTMLButtonElement | null;
  const rulesListEl = document.getElementById('gcal-tag-rules-list');
  const calListEl = document.getElementById('gcal-calendars-list');

  // iCal controls
  const icalNameInput = document.getElementById('ical-name-input') as HTMLInputElement | null;
  const icalColorInput = document.getElementById('ical-color-input') as HTMLInputElement | null;
  const icalUrlInput = document.getElementById('ical-url-input') as HTMLInputElement | null;
  const icalAddBtn = document.getElementById('ical-add-btn') as HTMLButtonElement | null;
  const icalSyncBtn = document.getElementById('ical-sync-btn') as HTMLButtonElement | null;
  const icalErrEl = document.getElementById('ical-settings-error') as HTMLParagraphElement | null;
  const icalListEl = document.getElementById('ical-feeds-list');

  const showIcalError = (msg: string | null) => {
    if (!icalErrEl) return;
    icalErrEl.hidden = !msg;
    icalErrEl.textContent = msg ?? '';
  };

  icalAddBtn?.addEventListener('click', async () => {
    showIcalError(null);
    const url = icalUrlInput?.value.trim() ?? '';
    if (!url) {
      showIcalError('Enter an iCal (.ics) URL first.');
      icalUrlInput?.focus();
      return;
    }
    try {
      addIcalFeed({
        name: icalNameInput?.value.trim() || undefined,
        url,
        color: icalColorInput?.value || '#0078d4',
      });
      if (icalNameInput) icalNameInput.value = '';
      if (icalUrlInput) icalUrlInput.value = '';
      startGcalAutoSyncLoop();
      renderIcalFeedsSettingsList();
      await triggerGcalSync({ force: true });
    } catch (err) {
      showIcalError(err instanceof Error ? err.message : String(err));
    }
  });

  icalSyncBtn?.addEventListener('click', () => {
    showIcalError(null);
    void triggerGcalSync({ force: true });
  });

  icalListEl?.addEventListener('change', (e) => {
    const chk = (e.target as HTMLElement | null)?.closest<HTMLInputElement>('[data-ical-toggle]');
    if (!chk) return;
    updateIcalFeed(chk.dataset.icalToggle!, { enabled: chk.checked });
    refreshCalendarViewsAfterGcalChange();
    if (chk.checked) {
      void triggerGcalSync({ force: true });
    }
  });

  icalListEl?.addEventListener('click', (e) => {
    const rmBtn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-ical-remove]');
    if (!rmBtn) return;
    removeIcalFeed(rmBtn.dataset.icalRemove!);
    refreshCalendarViewsAfterGcalChange();
  });

  clientIdInput?.addEventListener('change', () => {
    setGcalClientId(clientIdInput.value);
  });
  clientSecretInput?.addEventListener('change', () => {
    setGcalClientSecret(clientSecretInput.value);
  });

  connectBtn?.addEventListener('click', async () => {
    const cid = (clientIdInput?.value ?? getGcalClientId()).trim();
    const secret = (clientSecretInput?.value ?? getGcalClientSecret()).trim();
    if (!cid) {
      gcalSyncError = 'Enter your Google OAuth Client ID first.';
      const details = document.getElementById('gcal-oauth-details') as HTMLDetailsElement | null;
      if (details) details.open = true;
      renderGcalSettingsSection();
      clientIdInput?.focus();
      return;
    }
    gcalSyncError = null;
    connectBtn.disabled = true;
    connectBtn.textContent = 'Connecting…';
    try {
      await requestGcalAccessToken(cid, 'select_account', secret);
      saveGcalSettings({ enabled: true });
      await refreshGcalCalendars(false);
      startGcalAutoSyncLoop();
      renderGcalSettingsSection();
      await triggerGcalSync({ force: true });
    } catch (err) {
      gcalSyncError = err instanceof Error ? err.message : String(err);
      renderGcalSettingsSection();
    } finally {
      connectBtn.disabled = false;
      connectBtn.textContent = 'Connect';
    }
  });

  disconnectBtn?.addEventListener('click', () => {
    disconnectGcal();
    gcalSyncError = null;
    refreshCalendarViewsAfterGcalChange();
  });

  syncNowBtn?.addEventListener('click', () => {
    void triggerGcalSync({ force: true, allowInteractive: true });
  });

  refreshCalsBtn?.addEventListener('click', async () => {
    gcalSyncError = null;
    try {
      await refreshGcalCalendars(true);
    } catch (err) {
      gcalSyncError = err instanceof Error ? err.message : String(err);
    }
    renderGcalSettingsSection();
  });

  enabledChk?.addEventListener('change', () => {
    saveGcalSettings({ enabled: enabledChk.checked });
    refreshCalendarViewsAfterGcalChange();
    if (enabledChk.checked) {
      void triggerGcalSync({ force: true });
    }
  });

  tbChk?.addEventListener('change', () => {
    saveGcalSettings({ syncTimeBlocks: tbChk.checked });
    scheduleGcalSync(800);
  });

  tasksChk?.addEventListener('change', () => {
    saveGcalSettings({ syncTasks: tasksChk.checked });
    scheduleGcalSync(800);
  });

  spansChk?.addEventListener('change', () => {
    saveGcalSettings({ syncSpans: spansChk.checked });
    scheduleGcalSync(800);
  });

  autoChk?.addEventListener('change', () => {
    saveGcalSettings({ autoSyncEnabled: autoChk.checked });
  });

  tbCalSelect?.addEventListener('change', () => {
    saveGcalSettings({ timeBlockCalendarId: tbCalSelect.value });
    scheduleGcalSync(800);
  });

  taskCalSelect?.addEventListener('change', () => {
    saveGcalSettings({ taskCalendarId: taskCalSelect.value });
    scheduleGcalSync(800);
  });

  spanCalSelect?.addEventListener('change', () => {
    saveGcalSettings({ spanCalendarId: spanCalSelect.value });
    scheduleGcalSync(800);
  });

  ruleAddBtn?.addEventListener('click', () => {
    const rawTag = (ruleTagInput?.value ?? '').trim().replace(/^#/, '');
    const calId = ruleCalSelect?.value ?? '';
    if (!rawTag || !calId) return;
    const current = getGcalSettings().tagCalendarRules.filter(
      (r) => r.tag.toLowerCase() !== rawTag.toLowerCase(),
    );
    saveGcalSettings({ tagCalendarRules: [...current, { tag: rawTag, calendarId: calId }] });
    if (ruleTagInput) ruleTagInput.value = '';
    renderGcalSettingsSection();
    scheduleGcalSync(800);
  });

  rulesListEl?.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-gcal-rule-remove]');
    if (!btn) return;
    const idx = Number(btn.dataset.gcalRuleRemove);
    if (!Number.isInteger(idx)) return;
    const next = getGcalSettings().tagCalendarRules.filter((_, i) => i !== idx);
    saveGcalSettings({ tagCalendarRules: next });
    renderGcalSettingsSection();
    scheduleGcalSync(800);
  });

  calListEl?.addEventListener('change', (e) => {
    const chk = (e.target as HTMLElement | null)?.closest<HTMLInputElement>('[data-gcal-cal-toggle]');
    if (!chk) return;
    const calId = chk.dataset.gcalCalToggle!;
    const current = new Set(getGcalSettings().selectedCalendarIds);
    if (chk.checked) {
      current.add(calId);
    } else {
      current.delete(calId);
    }
    saveGcalSettings({ selectedCalendarIds: Array.from(current) });
    refreshCalendarViewsAfterGcalChange();
    scheduleGcalSync(800);
  });

  // Google Calendar Event Create / Edit Dialog
  const evDialog = document.getElementById('gcal-event-dialog') as HTMLDialogElement | null;
  const evForm = document.getElementById('gcal-event-form') as HTMLFormElement | null;
  const allDayChk = document.getElementById('gcal-ev-allday') as HTMLInputElement | null;
  const timeRow = document.getElementById('gcal-ev-time-row') as HTMLDivElement | null;
  const endDateRow = document.getElementById('gcal-ev-enddate-row') as HTMLDivElement | null;
  const dateInputRef = document.getElementById('gcal-ev-date') as HTMLInputElement | null;
  const endDateInputRef = document.getElementById('gcal-ev-end-date') as HTMLInputElement | null;
  const cancelBtn = document.getElementById('gcal-ev-cancel-btn') as HTMLButtonElement | null;
  const deleteBtn = document.getElementById('gcal-ev-delete-btn') as HTMLButtonElement | null;
  const copyNoteBtn = document.getElementById('gcal-ev-copy-note-btn') as HTMLButtonElement | null;
  const openLinkBtn = document.getElementById('gcal-ev-open-link') as HTMLButtonElement | null;

  allDayChk?.addEventListener('change', () => {
    if (timeRow) timeRow.hidden = allDayChk.checked;
    if (endDateRow) endDateRow.hidden = !allDayChk.checked;
    if (allDayChk.checked && endDateInputRef && dateInputRef && !endDateInputRef.value) {
      endDateInputRef.value = dateInputRef.value;
    }
  });

  dateInputRef?.addEventListener('change', () => {
    if (endDateInputRef && (!endDateInputRef.value || endDateInputRef.value < dateInputRef.value)) {
      endDateInputRef.value = dateInputRef.value;
    }
  });

  cancelBtn?.addEventListener('click', () => evDialog?.close());

  openLinkBtn?.addEventListener('click', () => {
    if (gcalEditingEvent?.htmlLink) {
      void openExternalUrl(gcalEditingEvent.htmlLink);
    }
  });

  copyNoteBtn?.addEventListener('click', async () => {
    const ev = gcalEditingEvent;
    if (!ev) return;
    evDialog?.close();
    if (!ev.isAllDay && ev.startMinutes !== undefined && ev.endMinutes !== undefined) {
      await addTimeBlockForDate(
        ev.date,
        formatMinutesHHMM(ev.startMinutes),
        formatMinutesHHMM(ev.endMinutes),
        ev.summary,
      );
    } else if (ev.endDate && ev.endDate > ev.date) {
      await addTaskForDate(ev.date, `${ev.summary} @${ev.date}..${ev.endDate}`);
    } else {
      await addTaskForDate(ev.date, ev.summary);
    }
  });

  deleteBtn?.addEventListener('click', async () => {
    const ev = gcalEditingEvent;
    if (!ev || !ev.canEdit) return;
    const errEl = document.getElementById('gcal-ev-error') as HTMLParagraphElement | null;
    deleteBtn.disabled = true;
    try {
      await deleteEventInGcal(ev.calendarId, ev.id);
      evDialog?.close();
      refreshCalendarViewsAfterGcalChange();
    } catch (err) {
      if (errEl) {
        errEl.hidden = false;
        errEl.textContent = err instanceof Error ? err.message : String(err);
      }
    } finally {
      deleteBtn.disabled = false;
    }
  });

  evForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const titleInput = document.getElementById('gcal-ev-title') as HTMLInputElement;
    const calSelect = document.getElementById('gcal-ev-calendar') as HTMLSelectElement;
    const dateInput = document.getElementById('gcal-ev-date') as HTMLInputElement;
    const endDateInput = document.getElementById('gcal-ev-end-date') as HTMLInputElement;
    const startInput = document.getElementById('gcal-ev-start') as HTMLInputElement;
    const endInput = document.getElementById('gcal-ev-end') as HTMLInputElement;
    const locInput = document.getElementById('gcal-ev-location') as HTMLInputElement;
    const descInput = document.getElementById('gcal-ev-description') as HTMLTextAreaElement;
    const errEl = document.getElementById('gcal-ev-error') as HTMLParagraphElement;
    const saveBtn = document.getElementById('gcal-ev-save-btn') as HTMLButtonElement;

    const summary = titleInput.value.trim();
    const date = dateInput.value.trim();
    const isAllDay = Boolean(allDayChk?.checked);
    const endDate = isAllDay ? (endDateInput.value.trim() || date) : date;

    if (!summary || !date) {
      errEl.hidden = false;
      errEl.textContent = 'Please enter a title and date.';
      return;
    }

    if (isAllDay && endDate < date) {
      errEl.hidden = false;
      errEl.textContent = 'End date cannot be before start date.';
      return;
    }

    let startMinutes: number | undefined;
    let endMinutes: number | undefined;
    if (!isAllDay) {
      const [sh, sm] = (startInput.value || '09:00').split(':').map(Number);
      const [eh, em] = (endInput.value || '10:00').split(':').map(Number);
      startMinutes = sh * 60 + sm;
      endMinutes = eh * 60 + em;
      if (endMinutes <= startMinutes) {
        errEl.hidden = false;
        errEl.textContent = 'End time must be after start time.';
        return;
      }
    }

    errEl.hidden = true;
    saveBtn.disabled = true;
    try {
      const input = {
        summary,
        date,
        endDate,
        isAllDay,
        startMinutes,
        endMinutes,
        location: locInput.value.trim(),
        description: descInput.value.trim(),
        antlerMeta: gcalEditingEvent?.antlerMeta,
      };
      if (gcalEditingEvent) {
        await updateEventInGcal(
          gcalEditingEvent.calendarId,
          gcalEditingEvent.id,
          input,
          calSelect.value,
        );
      } else {
        await createEventInGcal(calSelect.value, input);
      }
      evDialog?.close();
      refreshCalendarViewsAfterGcalChange();
    } catch (err) {
      errEl.hidden = false;
      errEl.textContent = err instanceof Error ? err.message : String(err);
    } finally {
      saveBtn.disabled = false;
    }
  });
}

function setNewFileKind(kind: 'markdown' | 'text' | 'canvas' | 'csv'): void {
  newFileKind = kind;
  const dialog = document.getElementById('new-note-dialog');
  if (!dialog) return;
  for (const btn of dialog.querySelectorAll<HTMLButtonElement>('[data-new-file-kind]')) {
    btn.classList.toggle('active', btn.dataset.newFileKind === kind);
  }
  const titleEl = document.getElementById('new-note-title');
  const submitBtn = document.getElementById('new-note-submit-btn');
  const nameInput = document.getElementById('new-note-name') as HTMLInputElement | null;
  const tagsWrap = document.getElementById('new-note-tags-wrap');
  if (titleEl) {
    titleEl.textContent =
      kind === 'canvas' ? 'New Canvas' : kind === 'csv' ? 'New Sheet' : kind === 'text' ? 'New Text File' : 'New Note';
  }
  if (submitBtn) {
    submitBtn.textContent =
      kind === 'canvas' ? 'Create Canvas' : kind === 'csv' ? 'Create Sheet' : kind === 'text' ? 'Create Text File' : 'Create Note';
  }
  if (nameInput) {
    nameInput.placeholder =
      kind === 'canvas' ? 'System Diagram' : kind === 'csv' ? 'Monthly Budget' : kind === 'text' ? 'Scratchpad' : 'Project Ideas';
  }
  if (tagsWrap) {
    tagsWrap.hidden = kind === 'csv';
  }
}

function openNewNoteDialog(): void {
  const dialog = document.getElementById('new-note-dialog') as HTMLDialogElement;
  const nameInput = document.getElementById('new-note-name') as HTMLInputElement;
  const tagsInput = document.getElementById('new-note-tags') as HTMLInputElement;
  setNewFileKind('markdown');
  nameInput.value = '';
  tagsInput.value = state.filter.kind === 'tag' ? `#${state.filter.tag}` : '';
  dialog.showModal();
}

function formatDeleteConfirmationMessage(note: Note): string {
  return state.mode === 'dropbox'
    ? `Delete "${note.name}" from Dropbox (${note.pathDisplay})?`
    : state.mode === 'gdrive'
      ? `Move "${note.name}" to Google Drive Trash?`
      : state.mode === 'local'
        ? state.localWritable
          ? `Permanently delete "${note.name}" from your local folder?`
          : `Remove "${note.name}" from this view (read-only mode won't delete the file on disk)?`
        : `Delete "${note.name}" from Demo Mode?`;
}

function showHtmlDeleteDialog(note: Note, messageText: string): void {
  const dialog = document.getElementById('delete-dialog') as HTMLDialogElement;
  const msg = document.getElementById('delete-message') as HTMLParagraphElement;
  const cancelBtn = document.getElementById('delete-cancel-btn') as HTMLButtonElement | null;
  if (dialog.open) {
    dialog.close();
  }
  pendingDeleteNotePath = note.pathLower;
  deleteConfirmArmed = false;
  msg.textContent = messageText;
  dialog.returnValue = '';
  dialog.showModal();
  cancelBtn?.focus({ preventScroll: true });
  requestAnimationFrame(() => {
    if (dialog.open && pendingDeleteNotePath === note.pathLower) {
      deleteConfirmArmed = true;
    }
  });
}

async function openDeleteDialog(targetPathLower?: string): Promise<void> {
  if (deletePromptInFlight) return;
  const note = targetPathLower ? noteIndex.getByPath(targetPathLower) : getSelectedNote();
  if (!note) return;

  const messageText = formatDeleteConfirmationMessage(note);

  if (isTauri()) {
    deletePromptInFlight = true;
    try {
      const confirmed = await tauriConfirm(messageText, {
        title: 'Delete note?',
        kind: 'warning',
        okLabel: 'Delete',
        cancelLabel: 'Cancel',
      });
      if (confirmed) {
        await deleteNoteByPath(note.pathLower);
      }
      return;
    } catch {
      // Fall back to the in-app modal dialog if the native dialog fails
    } finally {
      deletePromptInFlight = false;
    }
  }

  showHtmlDeleteDialog(note, messageText);
}

let contextMenuNotePath: string | null = null;
let contextMenuCardEl: HTMLElement | null = null;
let contextMenuAnchorPoint = { x: 0, y: 0 };
let contextMenuRestoreFocus = true;
let contextMenuOpenScrollTop: number | null = null;

function getNoteContextMenuElements(): {
  anchor: HTMLElement;
  popover: HTMLElement;
  group: HTMLElement;
} | null {
  const anchor = document.getElementById('note-context-menu-anchor');
  const popover = document.getElementById('note-context-menu');
  const group = popover?.querySelector<HTMLElement>('.context-menu-group') ?? null;
  if (!anchor || !popover || !group) return null;
  return { anchor, popover, group };
}

function usesNativeContextAnchorPositioning(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    CSS.supports('position-area', 'block-end') &&
    typeof ToggleEvent !== 'undefined' &&
    'source' in ToggleEvent.prototype
  );
}

function getVisibleEnabledMenuItems(group: HTMLElement): HTMLButtonElement[] {
  return Array.from(group.querySelectorAll<HTMLButtonElement>('.context-menu-item')).filter(
    (btn) => !btn.hidden && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true',
  );
}

function positionFallbackContextMenu(popover: HTMLElement, x: number, y: number): void {
  const pad = 8;
  popover.style.left = `${x}px`;
  popover.style.top = `${y}px`;
  const rect = popover.getBoundingClientRect();
  let left = x;
  let top = y;
  if (left + rect.width > window.innerWidth - pad) {
    left = Math.max(pad, x - rect.width);
  }
  if (top + rect.height > window.innerHeight - pad) {
    top = Math.max(pad, y - rect.height);
  }
  popover.style.left = `${Math.max(pad, left)}px`;
  popover.style.top = `${Math.max(pad, top)}px`;
}

function hideNoteContextMenu(restoreFocus = false): void {
  const els = getNoteContextMenuElements();
  if (!els) return;
  contextMenuRestoreFocus = restoreFocus;
  const pop = els.popover;
  if (typeof pop.hidePopover === 'function') {
    if (pop.matches(':popover-open')) {
      pop.hidePopover();
    }
  } else if (pop.classList.contains(':popover-open')) {
    pop.classList.remove(':popover-open');
    contextMenuCardEl?.classList.remove('context-target');
    contextMenuCardEl = null;
    contextMenuNotePath = null;
  }
}

function openNoteContextMenu(
  pathLower: string,
  point: { clientX: number; clientY: number },
  cardEl: HTMLElement,
): void {
  const els = getNoteContextMenuElements();
  if (!els) return;
  const note = noteIndex.getByPath(pathLower);
  if (!note) return;

  const { anchor, popover, group } = els;
  if ('hidePopover' in popover && popover.matches(':popover-open')) {
    contextMenuRestoreFocus = false;
    popover.hidePopover();
  }

  contextMenuNotePath = pathLower;
  contextMenuCardEl?.classList.remove('context-target');
  contextMenuCardEl = cardEl;
  contextMenuCardEl.classList.add('context-target');
  contextMenuRestoreFocus = true;
  const activeScrollContainer =
    cardEl.closest<HTMLElement>('#projects-list-scroll') ??
    document.getElementById('note-list');
  contextMenuOpenScrollTop = activeScrollContainer?.scrollTop ?? null;

  const openSideLabel = group.querySelector<HTMLElement>('[data-open-side-label]');
  if (openSideLabel) {
    openSideLabel.textContent =
      state.secondaryNotePath === pathLower ? 'Close Side View' : 'Open to the Side';
  }

  const revealBtn = group.querySelector<HTMLButtonElement>('[data-note-action="reveal"]');
  if (revealBtn) {
    const canReveal =
      isTauri() && state.mode === 'local' && Boolean(getLocalNoteAbsolutePath(pathLower));
    revealBtn.hidden = !canReveal;
    if (canReveal) {
      revealBtn.removeAttribute('focusgroup');
    } else {
      revealBtn.setAttribute('focusgroup', 'none');
    }
  }

  let x = point.clientX;
  let y = point.clientY;
  if (x === 0 && y === 0) {
    const rect = cardEl.getBoundingClientRect();
    x = Math.round(rect.left + Math.min(rect.width / 2, 48));
    y = Math.round(rect.top + rect.height / 2);
  }
  contextMenuAnchorPoint = { x, y };

  if (usesNativeContextAnchorPositioning()) {
    popover.removeAttribute('data-positioning');
    popover.style.removeProperty('left');
    popover.style.removeProperty('top');
    anchor.style.left = `${x}px`;
    anchor.style.top = `${y}px`;
    if (typeof popover.showPopover === 'function') {
      (popover as HTMLElement & { showPopover: (opts?: { source?: HTMLElement }) => void }).showPopover({
        source: anchor,
      });
    }
  } else {
    popover.setAttribute('data-positioning', 'fallback');
    if (typeof popover.showPopover === 'function') {
      popover.showPopover();
    } else {
      (popover as HTMLElement).classList.add(':popover-open');
    }
    positionFallbackContextMenu(popover, x, y);
  }
}

function wireNoteContextMenu(): void {
  const els = getNoteContextMenuElements();
  if (!els) return;
  const { popover, group } = els;

  // Fallback focusgroup behavior when native `focusgroup` is unavailable (Safari/WKWebView, Firefox)
  if (!('focusGroup' in HTMLElement.prototype)) {
    group.setAttribute('role', 'menu');
    for (const item of group.querySelectorAll<HTMLButtonElement>('.context-menu-item')) {
      if (!item.hasAttribute('role')) {
        item.setAttribute('role', 'menuitem');
      }
    }
    group.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Tab') {
          hideNoteContextMenu(false);
          return;
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
        const items = getVisibleEnabledMenuItems(group);
        if (items.length === 0) return;
        const current = items.indexOf(document.activeElement as HTMLButtonElement);
        let next = 0;
        if (e.key === 'Home') {
          next = 0;
        } else if (e.key === 'End') {
          next = items.length - 1;
        } else if (current < 0) {
          next = e.key === 'ArrowUp' ? items.length - 1 : 0;
        } else {
          next = (current + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        items[next].focus({ preventScroll: true });
      },
      true,
    );
  } else {
    group.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        hideNoteContextMenu(false);
      }
    });
  }

  // Keep pointer hover and focus synchronized without triggering keyboard focus rings
  group.addEventListener('pointermove', (e) => {
    const item = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('.context-menu-item');
    if (item && !item.hidden && !item.disabled && document.activeElement !== item) {
      item.focus({ preventScroll: true });
    }
  });

  group.addEventListener('click', (e) => {
    const item = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-note-action]');
    if (!item || item.disabled || item.hidden) return;
    const action = item.dataset.noteAction;
    const targetPath = contextMenuNotePath;
    hideNoteContextMenu(false);
    if (!targetPath) return;

    if (action === 'open-side') {
      if (state.secondaryNotePath === targetPath) {
        void closeSideNote();
      } else {
        void openNoteToSide(targetPath);
      }
    } else if (action === 'new-note-inside' || action === 'new-folder-inside') {
      const mode = action === 'new-folder-inside' ? 'folder' : 'note';
      void (async () => {
        await navigateToNote(targetPath);
        const note = noteIndex.getByPath(targetPath);
        if (!note) return;
        const summary = noteIndex.getChildrenForNote(note);
        renderNoteInsidePanel(note, {
          mode,
          targetFolder: summary.companionFolderDisplay,
        });
        document.getElementById('note-inside-container')?.scrollIntoView({
          block: 'nearest',
          behavior: 'smooth',
        });
      })();
    } else if (action === 'duplicate') {
      void duplicateNoteByPath(targetPath);
    } else if (action === 'delete') {
      window.setTimeout(() => {
        void openDeleteDialog(targetPath);
      }, 0);
    } else if (action === 'reveal') {
      void revealNoteInFileExplorer(targetPath);
    }
  });

  popover.addEventListener('toggle', (event) => {
    const toggleEvent = event as ToggleEvent;
    if (toggleEvent.newState === 'open') {
      if (!usesNativeContextAnchorPositioning()) {
        positionFallbackContextMenu(
          popover,
          contextMenuAnchorPoint.x,
          contextMenuAnchorPoint.y,
        );
      }
      const items = getVisibleEnabledMenuItems(group);
      items[0]?.focus({ preventScroll: true });
    } else {
      // Ignore stale closed toggle events if the menu was immediately reopened on another card
      if (popover.matches(':popover-open')) return;
      const cardToFocus = contextMenuRestoreFocus ? contextMenuCardEl : null;
      contextMenuCardEl?.classList.remove('context-target');
      contextMenuCardEl = null;
      contextMenuNotePath = null;
      contextMenuOpenScrollTop = null;
      contextMenuRestoreFocus = true;
      if (cardToFocus && cardToFocus.isConnected) {
        cardToFocus.focus({ preventScroll: true });
      }
    }
  });
}

function openConflictDialog(): void {
  const dialog = document.getElementById('conflict-dialog') as HTMLDialogElement;
  dialog.showModal();
}

function wireDialogs(): void {
  // Settings dialog
  const settingsDialog = document.getElementById('settings-dialog') as HTMLDialogElement;
  const settingsForm = document.getElementById('settings-form') as HTMLFormElement;
  const settingsCancel = document.getElementById('settings-cancel-btn') as HTMLButtonElement;
  const browseBtn = document.getElementById('browse-folders-btn') as HTMLButtonElement;
  const picker = document.getElementById('folder-picker-list') as HTMLDivElement;
  const folderInput = document.getElementById('settings-folder') as HTMLInputElement;
  const signOutBtn = document.getElementById('sign-out-btn') as HTMLButtonElement;

  wireGcalControls();
  settingsCancel.addEventListener('click', () => settingsDialog.close());

  // Settings tab navigation (Bear-style minimal preferences)
  const settingsTabs = Array.from(
    settingsDialog.querySelectorAll<HTMLButtonElement>('[data-settings-tab]'),
  );
  const settingsPanels = Array.from(
    settingsDialog.querySelectorAll<HTMLElement>('[data-settings-panel]'),
  );
  const activateSettingsTab = (tabId: string) => {
    for (const tab of settingsTabs) {
      const active = tab.dataset.settingsTab === tabId;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
    }
    for (const panel of settingsPanels) {
      panel.hidden = panel.dataset.settingsPanel !== tabId;
    }
  };
  for (const tab of settingsTabs) {
    tab.addEventListener('click', () => {
      const id = tab.dataset.settingsTab;
      if (id) activateSettingsTab(id);
    });
    tab.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const visibleTabs = settingsTabs.filter((t) => !t.hidden && t.isConnected);
      const idx = visibleTabs.indexOf(tab);
      if (idx === -1) return;
      e.preventDefault();
      const next = visibleTabs[(idx + (e.key === 'ArrowRight' ? 1 : -1) + visibleTabs.length) % visibleTabs.length];
      const nextId = next.dataset.settingsTab;
      if (nextId) activateSettingsTab(nextId);
      next.focus();
    });
  }

  const fontSelect = document.getElementById('settings-font') as HTMLSelectElement;
  fontSelect.addEventListener('change', () => {
    applyFont(fontSelect.value as FontId);
    requestEditorsMeasure();
    renderFontSettings();
  });

  const customFontNameInput = document.getElementById('custom-font-name-input') as HTMLInputElement;
  const addSystemFontBtn = document.getElementById('add-system-font-btn') as HTMLButtonElement;

  const handleAddSystemFont = () => {
    showCustomFontError(null);
    try {
      const entry = addSystemFont(customFontNameInput.value);
      customFontNameInput.value = '';
      applyFont(`custom:${entry.id}`);
      requestEditorsMeasure();
      renderFontSettings();
    } catch (err) {
      showCustomFontError(err instanceof Error ? err.message : String(err));
    }
  };

  addSystemFontBtn.addEventListener('click', handleAddSystemFont);
  customFontNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddSystemFont();
    }
  });

  const fontSlider = document.getElementById('settings-font-size') as HTMLInputElement;
  const fontDec = document.getElementById('font-size-dec') as HTMLButtonElement;
  const fontInc = document.getElementById('font-size-inc') as HTMLButtonElement;
  const fontReset = document.getElementById('font-size-reset') as HTMLButtonElement;

  fontSlider.addEventListener('input', () => {
    const px = applyFontSize(Number(fontSlider.value));
    syncFontSizeControls(px);
    requestEditorsMeasure();
  });
  fontDec.addEventListener('click', () => {
    const px = applyFontSize(getStoredFontSize() - 1);
    syncFontSizeControls(px);
    requestEditorsMeasure();
  });
  fontInc.addEventListener('click', () => {
    const px = applyFontSize(getStoredFontSize() + 1);
    syncFontSizeControls(px);
    requestEditorsMeasure();
  });
  fontReset.addEventListener('click', () => {
    const px = applyFontSize(DEFAULT_FONT_SIZE);
    syncFontSizeControls(px);
    requestEditorsMeasure();
  });

  const lineHeightSlider = document.getElementById('settings-line-height') as HTMLInputElement;
  const lineHeightReset = document.getElementById('line-height-reset') as HTMLButtonElement;
  lineHeightSlider.addEventListener('input', () => {
    const val = applyLineHeight(Number(lineHeightSlider.value));
    syncLineHeightControls(val);
    requestEditorsMeasure();
  });
  lineHeightReset.addEventListener('click', () => {
    const val = applyLineHeight(DEFAULT_LINE_HEIGHT);
    syncLineHeightControls(val);
    requestEditorsMeasure();
  });

  const paraSpacingSlider = document.getElementById('settings-paragraph-spacing') as HTMLInputElement;
  const paraSpacingReset = document.getElementById('paragraph-spacing-reset') as HTMLButtonElement;
  paraSpacingSlider.addEventListener('input', () => {
    const val = applyParagraphSpacing(Number(paraSpacingSlider.value));
    syncParagraphSpacingControls(val);
    requestEditorsMeasure();
  });
  paraSpacingReset.addEventListener('click', () => {
    const val = applyParagraphSpacing(DEFAULT_PARAGRAPH_SPACING);
    syncParagraphSpacingControls(val);
    requestEditorsMeasure();
  });

  const noteWidthSlider = document.getElementById('settings-note-width') as HTMLInputElement;
  const noteWidthFull = document.getElementById('note-width-full') as HTMLButtonElement;
  const noteWidthReset = document.getElementById('note-width-reset') as HTMLButtonElement;
  noteWidthSlider.addEventListener('input', () => {
    const val = applyNoteWidth(Number(noteWidthSlider.value));
    syncNoteWidthControls(val);
    requestEditorsMeasure();
  });
  noteWidthFull.addEventListener('click', () => {
    const next: NoteWidthSetting = getStoredNoteWidth() === 'full' ? DEFAULT_NOTE_WIDTH : 'full';
    const val = applyNoteWidth(next);
    syncNoteWidthControls(val);
    requestEditorsMeasure();
  });
  noteWidthReset.addEventListener('click', () => {
    const val = applyNoteWidth(DEFAULT_NOTE_WIDTH);
    syncNoteWidthControls(val);
    requestEditorsMeasure();
  });

  for (const toggle of settingsDialog.querySelectorAll<HTMLInputElement>('[data-feature-toggle]')) {
    toggle.addEventListener('change', () => {
      const feature = toggle.dataset.featureToggle as OptionalFeatureId | undefined;
      if (feature && OPTIONAL_FEATURES.has(feature)) {
        setFeatureVisible(feature, toggle.checked);
      }
    });
  }

  async function loadFolderPicker(path: string): Promise<void> {
    const displayPath = path || '/';
    picker.hidden = false;
    picker.innerHTML = `<div class="folder-picker-status">Loading ${escapeHtml(displayPath)}…</div>`;
    try {
      const subfolders = await listSubfolders(path);
      picker.innerHTML = '';

      // Header bar with current path + Use This Folder + Up button
      const bar = document.createElement('div');
      bar.className = 'folder-picker-bar';

      if (path) {
        const upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'folder-picker-action';
        upBtn.textContent = '↑ Up';
        upBtn.addEventListener('click', () => {
          const parent = path.replace(/\/[^/]+$/, '');
          void loadFolderPicker(parent);
        });
        bar.appendChild(upBtn);
      }

      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'folder-picker-action folder-picker-select';
      useBtn.textContent = `Use ${displayPath}`;
      useBtn.addEventListener('click', () => {
        folderInput.value = displayPath;
        picker.hidden = true;
      });
      bar.appendChild(useBtn);
      picker.appendChild(bar);

      if (subfolders.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'folder-picker-status';
        empty.textContent = path
          ? 'No subfolders here.'
          : 'No folders visible at root (if your Dropbox app uses "App folder" access, only /Apps/<app> is visible).';
        picker.appendChild(empty);
      } else {
        for (const f of subfolders) {
          const row = document.createElement('div');
          row.className = 'folder-picker-row';

          const openBtn = document.createElement('button');
          openBtn.type = 'button';
          openBtn.className = 'folder-picker-open';
          openBtn.textContent = `📁 ${f}`;
          openBtn.addEventListener('click', () => {
            void loadFolderPicker(f);
          });

          const pickBtn = document.createElement('button');
          pickBtn.type = 'button';
          pickBtn.className = 'folder-picker-pick';
          pickBtn.textContent = 'Select';
          pickBtn.addEventListener('click', () => {
            folderInput.value = f;
            picker.hidden = true;
          });

          row.appendChild(openBtn);
          row.appendChild(pickBtn);
          picker.appendChild(row);
        }
      }
    } catch (err) {
      picker.innerHTML = `<div class="folder-picker-status">${escapeHtml(
        err instanceof Error ? err.message : 'Failed to list folders',
      )}</div>`;
    }
  }

  const driveNavStack: Array<{ id: string; label: string }> = [];

  async function loadDriveFolderPicker(folderId: string, label: string): Promise<void> {
    picker.hidden = false;
    picker.innerHTML = `<div class="folder-picker-status">Loading ${escapeHtml(label)}…</div>`;
    try {
      const subfolders = await listDriveSubfolders(folderId);
      picker.innerHTML = '';

      const bar = document.createElement('div');
      bar.className = 'folder-picker-bar';

      if (driveNavStack.length > 0) {
        const upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'folder-picker-action';
        upBtn.textContent = '↑ Up';
        upBtn.addEventListener('click', () => {
          const prev = driveNavStack.pop()!;
          void loadDriveFolderPicker(prev.id, prev.label);
        });
        bar.appendChild(upBtn);
      }

      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'folder-picker-action folder-picker-select';
      useBtn.textContent = `Use ${label}`;
      useBtn.addEventListener('click', () => {
        state.gdriveFolderId = folderId;
        state.gdriveFolderName = label;
        localStorage.setItem(GDRIVE_FOLDER_ID_KEY, folderId);
        localStorage.setItem(GDRIVE_FOLDER_NAME_KEY, label);
        folderInput.value = label;
        picker.hidden = true;
      });
      bar.appendChild(useBtn);
      picker.appendChild(bar);

      if (subfolders.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'folder-picker-status';
        empty.textContent = 'No subfolders here.';
        picker.appendChild(empty);
      } else {
        for (const f of subfolders) {
          const nextLabel = label === '/My Drive' ? `/My Drive/${f.name}` : `${label}/${f.name}`;
          const row = document.createElement('div');
          row.className = 'folder-picker-row';

          const openBtn = document.createElement('button');
          openBtn.type = 'button';
          openBtn.className = 'folder-picker-open';
          openBtn.textContent = `📁 ${f.name}`;
          openBtn.addEventListener('click', () => {
            driveNavStack.push({ id: folderId, label });
            void loadDriveFolderPicker(f.id, nextLabel);
          });

          const pickBtn = document.createElement('button');
          pickBtn.type = 'button';
          pickBtn.className = 'folder-picker-pick';
          pickBtn.textContent = 'Select';
          pickBtn.addEventListener('click', () => {
            state.gdriveFolderId = f.id;
            state.gdriveFolderName = nextLabel;
            localStorage.setItem(GDRIVE_FOLDER_ID_KEY, f.id);
            localStorage.setItem(GDRIVE_FOLDER_NAME_KEY, nextLabel);
            folderInput.value = nextLabel;
            picker.hidden = true;
          });

          row.appendChild(openBtn);
          row.appendChild(pickBtn);
          picker.appendChild(row);
        }
      }
    } catch (err) {
      picker.innerHTML = `<div class="folder-picker-status">${escapeHtml(
        err instanceof Error ? err.message : 'Failed to list Google Drive folders',
      )}</div>`;
    }
  }

  browseBtn.addEventListener('click', () => {
    if (state.mode === 'local') {
      settingsDialog.close();
      if (supportsDirectoryPicker()) {
        void openLocalFolder();
      } else {
        const input = document.createElement('input');
        input.type = 'file';
        input.setAttribute('webkitdirectory', '');
        input.multiple = true;
        input.addEventListener('change', () => {
          if (input.files) void openLocalFolderFallback(input.files);
        });
        input.click();
      }
      return;
    }
    if (state.mode === 'gdrive') {
      driveNavStack.length = 0;
      void loadDriveFolderPicker('root', '/My Drive');
      return;
    }
    void loadFolderPicker('');
  });

  settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.mode === 'local') {
      settingsDialog.close();
      return;
    }
    if (state.mode === 'gdrive') {
      settingsDialog.close();
      await clearDriveCache();
      dirtyNotePaths.clear();
      state.notes = [];
      state.folders = [];
      syncNoteIndex();
      state.selectedNotePath = null;
      state.secondaryNotePath = null;
      clearNoteNavHistory();
      await syncWithGoogleDrive(true);
      return;
    }
    const nextFolder = folderInput.value.trim() || '/Notes';
    const changed = normalizeFolderPath(nextFolder) !== normalizeFolderPath(state.folderPath);
    state.folderPath = nextFolder;
    localStorage.setItem(FOLDER_STORAGE_KEY, nextFolder);
    settingsDialog.close();
    if (state.mode === 'dropbox' && changed) {
      await clearCache();
      dirtyNotePaths.clear();
      state.notes = [];
      state.folders = [];
      syncNoteIndex();
      state.selectedNotePath = null;
      state.secondaryNotePath = null;
      clearNoteNavHistory();
      await syncWithDropbox(true);
    } else {
      renderApp();
    }
  });

  if (!isTauri()) {
    document.getElementById('settings-local-ai-section')?.remove();
    document.getElementById('settings-ai-tab')?.remove();
    settingsDialog.querySelector('[data-settings-panel="ai"]')?.remove();
  }

  document.getElementById('rescan-local-ai-btn')?.addEventListener('click', () => {
    void aiPanel.ensureDetected(true);
  });

  signOutBtn.addEventListener('click', async () => {
    settingsDialog.close();
    dirtyNotePaths.clear();
    if (state.mode === 'local') {
      closeLocalSession();
      await clearRememberedLocalFolder();
      state.pendingLocalFolderName = null;
    } else if (state.mode === 'gdrive') {
      clearGoogleToken();
      clearDriveRuntimeCaches();
      await clearDriveCache();
    } else {
      clearTokens();
      await clearCache();
    }
    state.mode = 'auth';
    state.account = null;
    state.localWritable = false;
    state.notes = [];
    state.folders = [];
    syncNoteIndex();
    state.selectedNotePath = null;
    state.secondaryNotePath = null;
    clearNoteNavHistory();
    state.syncMessage = null;
    renderApp();
  });

  // New Note dialog
  const newNoteDialog = document.getElementById('new-note-dialog') as HTMLDialogElement;
  const newNoteForm = document.getElementById('new-note-form') as HTMLFormElement;
  const newNoteCancel = document.getElementById('new-note-cancel-btn') as HTMLButtonElement;
  for (const btn of newNoteDialog.querySelectorAll<HTMLButtonElement>('[data-new-file-kind]')) {
    btn.addEventListener('click', () => {
      setNewFileKind((btn.dataset.newFileKind as 'markdown' | 'text' | 'canvas' | 'csv') || 'markdown');
    });
  }
  newNoteCancel.addEventListener('click', () => newNoteDialog.close());
  newNoteForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nameInput = document.getElementById('new-note-name') as HTMLInputElement;
    const tagsInput = document.getElementById('new-note-tags') as HTMLInputElement;
    const chosenKind = newFileKind;
    newNoteDialog.close();
    await createNewNote(nameInput.value, tagsInput.value, chosenKind);
  });

  // Delete dialog (web + fallback)
  const deleteDialog = document.getElementById('delete-dialog') as HTMLDialogElement;
  const deleteCancelBtn = document.getElementById('delete-cancel-btn') as HTMLButtonElement | null;
  const deleteConfirmBtn = document.getElementById('delete-confirm-btn') as HTMLButtonElement | null;
  deleteCancelBtn?.addEventListener('click', () => {
    pendingDeleteNotePath = null;
    deleteConfirmArmed = false;
    deleteDialog.close('cancel');
  });
  deleteConfirmBtn?.addEventListener('click', () => {
    if (!deleteConfirmArmed) return;
    const targetPath = pendingDeleteNotePath;
    pendingDeleteNotePath = null;
    deleteConfirmArmed = false;
    deleteDialog.close('delete');
    if (targetPath) {
      void deleteNoteByPath(targetPath);
    }
  });
  deleteDialog.addEventListener('close', () => {
    deleteDialog.returnValue = '';
    pendingDeleteNotePath = null;
    deleteConfirmArmed = false;
  });

  wireNoteContextMenu();

  // Conflict dialog
  const conflictDialog = document.getElementById('conflict-dialog') as HTMLDialogElement;
  conflictDialog.addEventListener('close', async () => {
    const val = conflictDialog.returnValue;
    conflictDialog.returnValue = '';
    const note = getSelectedNote();
    if (!note) return;

    if (val === 'overwrite') {
      await saveCurrentNote(true);
    } else if (val === 'reload') {
      try {
        const freshText = await downloadFileText(note.pathLower);
        note.content = freshText;
        note.title = extractNoteTitle(freshText, note.name);
        note.snippet = extractNoteSnippet(freshText, note.title, note.name);
        note.tags = extractTags(freshText, note.name);
        noteIndex.updateNote(note);
        dirtyNotePaths.delete(note.pathLower);
        state.saveState = 'saved';
        updateSaveBadge();
        if (csvEditor && isCsvFile(note.name) && state.editorMode !== 'source') {
          csvEditor.setDoc(freshText);
        } else if (bearEditor && state.editorMode !== 'preview' && !isCanvasFile(note.name)) {
          bearEditor.setDoc(freshText);
        } else if (state.editorMode === 'preview' && !isCanvasFile(note.name) && !isCsvFile(note.name)) {
          void updatePreview(freshText);
        }
        await syncWithDropbox(false);
      } catch (err) {
        state.syncMessage = err instanceof Error ? err.message : String(err);
        renderSyncBanner();
      }
    }
  });
}

// ---------- Rendering ----------
function renderAuthScreen(): void {
  const desktopApp = isTauri();
  const existingKey = getAppKey();
  const existingGoogleId = getGoogleClientId();
  const existingGoogleSecret = desktopApp ? getGoogleClientSecret() : '';
  const redirectUri = getRedirectUri();
  const googleRedirectOrOrigin = desktopApp ? getGoogleRedirectUri() : window.location.origin;
  const isPending = state.authPendingProvider !== null;

  appRoot.innerHTML = `
    <main class="auth-screen">
      <div class="auth-card">
        <div class="auth-brand">
          <div class="auth-logo">𖠅</div>
          <h1>Antler</h1>
        </div>
        <p class="auth-subtitle">
          Connect and organize your thoughts, projects, and tasks across <strong>Dropbox</strong>, <strong>Google Drive</strong>, or a <strong>Local Folder</strong>.
        </p>

        ${state.authError ? `<div class="auth-error" role="alert">${escapeHtml(state.authError)}</div>` : ''}

        <div class="segmented" role="tablist" style="width: 100%; margin-bottom: 16px;">
          <button type="button" data-auth-tab="dropbox" class="${state.authTab === 'dropbox' ? 'active' : ''}" style="flex: 1;">Dropbox</button>
          <button type="button" data-auth-tab="gdrive" class="${state.authTab === 'gdrive' ? 'active' : ''}" style="flex: 1;">Google Drive</button>
        </div>

        ${
          state.authTab === 'dropbox'
            ? `
          <form id="auth-form" class="auth-form">
            <div>
              <label class="field-label" for="dropbox-app-key">Dropbox App Key</label>
              <input
                id="dropbox-app-key"
                type="text"
                placeholder="e.g. a1b2c3d4e5f6g7h"
                value="${escapeHtml(existingKey)}"
                autocomplete="off"
                ${isPending ? 'disabled' : ''}
                required
              />
              <p class="field-hint">
                ${
                  desktopApp
                    ? 'Opens your default browser using OAuth 2.0 PKCE — no App Secret required.'
                    : 'Uses OAuth 2.0 PKCE directly from your browser — no App Secret required.'
                }
              </p>
            </div>
            <div style="display: flex; gap: 8px;">
              <button type="submit" class="btn-primary" style="flex: 1;" ${isPending ? 'disabled' : ''}>
                ${state.authPendingProvider === 'dropbox' ? 'Waiting for browser sign-in…' : 'Sign in with Dropbox'}
              </button>
              ${
                state.authPendingProvider === 'dropbox'
                  ? `<button type="button" id="cancel-oauth-btn" class="btn-secondary">Cancel</button>`
                  : ''
              }
            </div>
            ${
              state.authPendingProvider === 'dropbox'
                ? `<p class="field-hint" style="margin-top: 4px;">Complete sign-in in your browser window — Antler will return automatically.</p>`
                : ''
            }
          </form>
        `
            : `
          <form id="gdrive-auth-form" class="auth-form">
            <div>
              <label class="field-label" for="google-client-id">Google OAuth Client ID</label>
              <input
                id="google-client-id"
                type="text"
                placeholder="e.g. 1234567890-abc.apps.googleusercontent.com"
                value="${escapeHtml(existingGoogleId)}"
                autocomplete="off"
                ${isPending ? 'disabled' : ''}
                required
              />
              ${
                desktopApp
                  ? `
                <label class="field-label" for="google-client-secret" style="margin-top: 12px;">
                  Google Client Secret <span style="font-weight: 400; opacity: 0.75;">(recommended for desktop)</span>
                </label>
                <input
                  id="google-client-secret"
                  type="password"
                  placeholder="Optional for Web client ID; required for Desktop app client ID"
                  value="${escapeHtml(existingGoogleSecret)}"
                  autocomplete="off"
                  ${isPending ? 'disabled' : ''}
                />
                <p class="field-hint">
                  Opens your default browser for Google sign-in. Using a <strong>Desktop app</strong> Client ID + Client Secret enables automatic background token refresh without configuring redirect URIs.
                </p>
              `
                  : `
                <p class="field-hint">
                  Uses Google Identity Services directly from your browser — no Client Secret required.
                </p>
              `
              }
            </div>
            <div style="display: flex; gap: 8px;">
              <button type="submit" class="btn-primary" style="flex: 1;" ${isPending ? 'disabled' : ''}>
                ${state.authPendingProvider === 'gdrive' ? 'Waiting for browser sign-in…' : 'Sign in with Google Drive'}
              </button>
              ${
                state.authPendingProvider === 'gdrive'
                  ? `<button type="button" id="cancel-oauth-btn" class="btn-secondary">Cancel</button>`
                  : ''
              }
            </div>
            ${
              state.authPendingProvider === 'gdrive'
                ? `<p class="field-hint" style="margin-top: 4px;">Complete sign-in in your browser window — Antler will return automatically.</p>`
                : ''
            }
          </form>
        `
        }

        <div class="auth-divider">or</div>

        <div style="display: flex; flex-direction: column; gap: 8px;">
          ${
            !desktopApp && state.pendingLocalFolderName
              ? `<button type="button" id="reopen-local-folder-btn" class="btn-primary" style="width: 100%;">
            Reopen “${escapeHtml(state.pendingLocalFolderName)}”
          </button>`
              : ''
          }
          <button type="button" id="open-local-folder-btn" class="btn-secondary" style="width: 100%;">
            Open Local Folder
          </button>
          <input id="local-folder-input" type="file" webkitdirectory multiple hidden />
          <button type="button" id="demo-mode-btn" class="btn-secondary" style="width: 100%;">
            Try Demo Mode (Sample Notes)
          </button>
        </div>

        ${
          state.authTab === 'dropbox'
            ? `
          <details class="setup-details">
            <summary>First-time Dropbox App setup (takes 1 minute)</summary>
            <ol>
              <li>Go to <a href="https://www.dropbox.com/developers/apps" target="_blank" rel="noopener noreferrer">Dropbox App Console</a> and click <strong>Create app</strong>.</li>
              <li>Choose <strong>Scoped access</strong> &rarr; <strong>Full Dropbox</strong> (to pick any folder like <code>/Notes</code>).</li>
              <li>Under <strong>Permissions</strong>, enable <code>files.metadata.read</code>, <code>files.content.read</code>, <code>files.content.write</code>, and <code>account_info.read</code>, then click <strong>Submit</strong>.</li>
              <li>Under <strong>Settings &rarr; OAuth 2 &rarr; Redirect URIs</strong>, add this exact URL:
                <div class="redirect-copy-row">
                  <code id="redirect-uri-code">${escapeHtml(redirectUri)}</code>
                  <button type="button" id="copy-redirect-btn" class="btn-secondary" style="padding: 4px 8px; font-size: 11.5px;">Copy</button>
                </div>
              </li>
              <li>Copy your <strong>App key</strong> and paste it above (or set <code>VITE_DROPBOX_APP_KEY</code> in Netlify).</li>
            </ol>
          </details>
        `
            : desktopApp
              ? `
          <details class="setup-details">
            <summary>First-time Google Drive desktop setup (takes 2 minutes)</summary>
            <ol>
              <li>Open <a href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noopener noreferrer">Google Cloud Console</a> and enable the <strong>Google Drive API</strong>.</li>
              <li>Under <strong>OAuth consent screen</strong>, add your Gmail as a <strong>Test user</strong>.</li>
              <li><strong>Option A — Desktop app Client ID (recommended):</strong> In <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer">Credentials</a>, click <strong>+ Create Credentials &rarr; OAuth client ID &rarr; Desktop app</strong>, then paste both the <strong>Client ID</strong> and <strong>Client Secret</strong> above. No redirect URI is needed, and Antler refreshes your session automatically in the background.</li>
              <li><strong>Option B — Reuse a Web application Client ID:</strong> Open your existing Web client in <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer">Credentials</a>, scroll to <strong>Authorized redirect URIs</strong> (separate from <em>Authorized JavaScript origins</em>), click <strong>+ ADD URI</strong>, add this exact URL, click <strong>Save</strong>, and wait ~30 seconds:
                <div class="redirect-copy-row">
                  <code id="redirect-uri-code">${escapeHtml(googleRedirectOrOrigin)}</code>
                  <button type="button" id="copy-redirect-btn" class="btn-secondary" style="padding: 4px 8px; font-size: 11.5px;">Copy</button>
                </div>
              </li>
            </ol>
          </details>
        `
              : `
          <details class="setup-details">
            <summary>First-time Google Drive setup (takes 2 minutes)</summary>
            <ol>
              <li>Open <a href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noopener noreferrer">Google Cloud Console</a> and enable the <strong>Google Drive API</strong>.</li>
              <li>Under <strong>OAuth consent screen</strong>, add your Gmail as a <strong>Test user</strong>.</li>
              <li>Under <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer">Credentials</a> &rarr; <strong>Create Credentials &rarr; OAuth client ID</strong>, choose <strong>Web application</strong>.</li>
              <li>Under <strong>Authorized JavaScript origins</strong>, add this exact origin:
                <div class="redirect-copy-row">
                  <code id="redirect-uri-code">${escapeHtml(googleRedirectOrOrigin)}</code>
                  <button type="button" id="copy-redirect-btn" class="btn-secondary" style="padding: 4px 8px; font-size: 11.5px;">Copy</button>
                </div>
              </li>
              <li><em>Using the Mac desktop app too?</em> Also add <code>http://localhost:43821/oauth/callback</code> under <strong>Authorized redirect URIs</strong> (or create a separate <strong>Desktop app</strong> Client ID).</li>
              <li>Copy your <strong>Client ID</strong> and paste it above (or set <code>VITE_GOOGLE_CLIENT_ID</code> in Netlify).</li>
            </ol>
          </details>
        `
        }
      </div>
    </main>
  `;

  for (const tabBtn of appRoot.querySelectorAll<HTMLButtonElement>('[data-auth-tab]')) {
    tabBtn.addEventListener('click', () => {
      if (state.authPendingProvider) {
        void cancelTauriLoopbackOAuth();
        state.authPendingProvider = null;
      }
      state.authTab = tabBtn.dataset.authTab as 'dropbox' | 'gdrive';
      state.authError = null;
      renderAuthScreen();
    });
  }

  const cancelBtn = document.getElementById('cancel-oauth-btn') as HTMLButtonElement | null;
  cancelBtn?.addEventListener('click', () => {
    void cancelTauriLoopbackOAuth();
    state.authPendingProvider = null;
    state.authError = null;
    renderAuthScreen();
  });

  const authForm = document.getElementById('auth-form') as HTMLFormElement | null;
  authForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const keyInput = document.getElementById('dropbox-app-key') as HTMLInputElement;
    const keyVal = keyInput.value;
    try {
      state.authError = null;
      if (desktopApp) {
        state.authPendingProvider = 'dropbox';
        renderAuthScreen();
      }
      const tokens = await startDropboxLogin(keyVal);
      state.authPendingProvider = null;
      if (tokens) {
        await enterDropboxSession();
      }
    } catch (err) {
      state.authPendingProvider = null;
      if (!isOAuthCancelledError(err)) {
        state.authError = err instanceof Error ? err.message : String(err);
      }
      renderAuthScreen();
    }
  });

  const gdriveForm = document.getElementById('gdrive-auth-form') as HTMLFormElement | null;
  gdriveForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const idInput = document.getElementById('google-client-id') as HTMLInputElement;
    const secretInput = document.getElementById('google-client-secret') as HTMLInputElement | null;
    const clientIdVal = idInput.value;
    const clientSecretVal = secretInput ? secretInput.value : undefined;
    try {
      state.authError = null;
      if (desktopApp) {
        state.authPendingProvider = 'gdrive';
        renderAuthScreen();
      }
      await requestGoogleAccessToken(clientIdVal, 'select_account', clientSecretVal);
      state.authPendingProvider = null;
      await enterGoogleDriveSession();
    } catch (err) {
      state.authPendingProvider = null;
      if (!isOAuthCancelledError(err)) {
        state.authError = err instanceof Error ? err.message : String(err);
      }
      renderAuthScreen();
    }
  });

  const reopenLocalBtn = document.getElementById('reopen-local-folder-btn') as HTMLButtonElement | null;
  reopenLocalBtn?.addEventListener('click', () => {
    void reopenWebLocalFolder();
  });

  const localBtn = document.getElementById('open-local-folder-btn') as HTMLButtonElement;
  const localInput = document.getElementById('local-folder-input') as HTMLInputElement;
  localBtn.addEventListener('click', () => {
    if (supportsDirectoryPicker()) {
      void openLocalFolder();
    } else {
      localInput.click();
    }
  });
  localInput.addEventListener('change', () => {
    if (localInput.files) {
      void openLocalFolderFallback(localInput.files);
    }
  });

  const demoBtn = document.getElementById('demo-mode-btn') as HTMLButtonElement;
  demoBtn.addEventListener('click', () => {
    state.mode = 'demo';
    state.notes = createDemoNotes();
    state.folders = [];
    syncNoteIndex();
    state.selectedNotePath = null;
    state.secondaryNotePath = null;
    clearNoteNavHistory();
    state.filter = { kind: 'all' };
    state.saveState = 'saved';
    renderApp();
  });

  const copyBtn = document.getElementById('copy-redirect-btn') as HTMLButtonElement;
  const copyTarget = state.authTab === 'dropbox' ? redirectUri : googleRedirectOrOrigin;
  copyBtn.addEventListener('click', async () => {
    await navigator.clipboard.writeText(copyTarget);
    copyBtn.textContent = 'Copied!';
    window.setTimeout(() => {
      copyBtn.textContent = 'Copy';
    }, 1500);
  });
}

function renderTagTreeHtml(nodes: TagNode[], depth = 0): string {
  return nodes
    .map((node) => {
      const hasChildren = node.children.length > 0;
      const isExpanded = state.expandedTags.has(node.fullPath.toLowerCase());
      const isActive =
        state.filter.kind === 'tag' &&
        state.filter.tag.toLowerCase() === node.fullPath.toLowerCase();
      const padLeft = 4 + depth * 14;

      const chevronHtml = hasChildren
        ? `<button type="button" class="tag-chevron" data-toggle-tag="${escapeHtml(node.fullPath.toLowerCase())}" aria-expanded="${isExpanded}" aria-label="Toggle ${escapeHtml(node.name)}">
             <svg width="10" height="10" viewBox="0 0 10 10" fill="none"><path d="M3 2l4 3-4 3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
           </button>`
        : `<span class="tag-chevron-spacer"></span>`;

      const childrenHtml =
        hasChildren && isExpanded ? renderTagTreeHtml(node.children, depth + 1) : '';

      return `
        <div class="tag-row ${isActive ? 'active' : ''}" style="padding-left: ${padLeft}px;">
          ${chevronHtml}
          <button type="button" class="tag-btn" data-select-tag="${escapeHtml(node.fullPath)}">
            <span class="tag-hash">#</span>
            <span class="nav-item-label">${escapeHtml(node.name)}</span>
            <span class="nav-item-count">${node.totalCount}</span>
          </button>
        </div>
        ${childrenHtml}
      `;
    })
    .join('');
}

function getFilterHeading(): string {
  if (state.filter.kind === 'all') return 'All Notes';
  if (state.filter.kind === 'projects') return 'Projects';
  if (state.filter.kind === 'tasks') return 'Tasks';
  if (state.filter.kind === 'calendar') return 'Calendar';
  if (state.filter.kind === 'flashcards') return 'Flashcards';
  if (state.filter.kind === 'starred') return 'Starred';
  if (state.filter.kind === 'untagged') return 'Untagged';
  return `#${state.filter.tag}`;
}

function updateSaveBadge(): void {
  const badge = document.getElementById('save-badge');
  if (!badge) return;
  badge.dataset.state = state.saveState;
  const labels: Record<SaveState, string> = {
    saved:
      state.mode === 'demo'
        ? 'Saved (Demo)'
        : state.mode === 'local'
          ? state.localWritable
            ? 'Saved'
            : 'Read-only'
          : 'Saved',
    unsaved: 'Unsaved',
    saving: 'Saving...',
    error: 'Save failed',
    conflict: 'Conflict',
  };
  badge.textContent = labels[state.saveState];
}

function updateSideSaveBadge(): void {
  const badge = document.getElementById('side-save-badge');
  if (!badge) return;
  badge.dataset.state = state.secondarySaveState;
  const labels: Record<SaveState, string> = {
    saved:
      state.mode === 'demo'
        ? 'Saved (Demo)'
        : state.mode === 'local'
          ? state.localWritable
            ? 'Saved'
            : 'Read-only'
          : 'Saved',
    unsaved: 'Unsaved',
    saving: 'Saving...',
    error: 'Save failed',
    conflict: 'Conflict',
  };
  badge.textContent = labels[state.secondarySaveState];
}

function renderSyncBanner(): void {
  const banner = document.getElementById('sync-banner');
  if (!banner) return;
  if (state.syncMessage) {
    banner.hidden = false;
    banner.querySelector('span')!.textContent = state.syncMessage;
  } else {
    banner.hidden = true;
  }
}

function applyHighlightSyntax(text: string): string {
  return text
    .split(/(`[^`\n]+`)/g)
    .map((segment, idx) =>
      idx % 2 === 1
        ? segment
        : segment.replace(
            /(?<!=)==(?!=)(?!\s)((?:[^=\n]|=(?!=))*?[^\s=])(?<!=)==(?!=)/g,
            '<mark>$1</mark>',
          ),
    )
    .join('');
}

function preprocessMarkdownForRead(markdown: string): {
  body: string;
  footnotes: Array<{ id: string; text: string }>;
} {
  // 1. Strip leading YAML frontmatter
  const withoutFm = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');

  // 2. Extract footnote definitions & transform [[wikilinks]] and [^refs] outside code blocks
  const defs = new Map<string, string>();
  const refOrder: string[] = [];

  const parts = withoutFm.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g);
  const cleanedParts = parts.map((part, idx) => {
    if (idx % 2 === 1) return part; // Inside code block / inline code

    // Pull out [^id]: definition lines
    const lines = part.split(/\r?\n/);
    const keptLines: string[] = [];
    for (const line of lines) {
      const defMatch = line.match(/^\[\^([^\]]+)\]:\s*(.+)$/);
      if (defMatch) {
        defs.set(defMatch[1].trim(), defMatch[2].trim());
      } else {
        keptLines.push(line);
      }
    }

    return keptLines
      .join('\n')
      // [[Target]] and [[Target|Alias]]
      .replace(
        /\[\[([^\]|\n]+?)(?:\|([^\]\n]+?))?\]\]/g,
        (_m, rawTarget: string, rawAlias?: string) => {
          const target = rawTarget.trim();
          const display = (rawAlias ?? target).trim();
          return `[${display}](#wikilink:${encodeURIComponent(target)})`;
        },
      )
      // Inline footnote references [^id]
      .replace(/\[\^([^\]]+)\]/g, (_m, rawId: string) => {
        const id = rawId.trim();
        if (!refOrder.includes(id)) refOrder.push(id);
        const safeId = encodeURIComponent(id);
        return `<sup class="fn-ref" id="fnref-${safeId}"><a href="#fn-${safeId}">${escapeHtml(id)}</a></sup>`;
      });
  });

  // Transform ==highlight== outside code blocks/inline code
  const withHighlights = cleanedParts.map((part, idx) =>
    idx % 2 === 1 ? part : applyHighlightSyntax(part),
  );

  // Order footnotes by first reference, then any unreferenced definitions
  const orderedIds = [...refOrder, ...Array.from(defs.keys()).filter((k) => !refOrder.includes(k))];
  const footnotes = orderedIds
    .filter((id) => defs.has(id))
    .map((id) => ({ id, text: defs.get(id)! }));

  return { body: withHighlights.join(''), footnotes };
}

async function openOrCreateWikilink(target: string): Promise<void> {
  await flushPendingSave();
  const existing = noteIndex.resolveWikilink(target);
  if (existing) {
    await navigateToNote(existing.pathLower, { resetFilter: true });
  } else {
    await createNewNote(target, '');
  }
}

async function openOrCreateWikilinkInSide(target: string): Promise<void> {
  await flushSideNoteSave();
  const existing = noteIndex.resolveWikilink(target);
  if (existing) {
    await openNoteToSide(existing.pathLower);
  } else {
    const created = await createNewNote(target, '');
    if (created) {
      await openNoteToSide(created.pathLower);
    }
  }
}

async function renderMarkdownPreviewInto(
  preview: HTMLElement,
  targetNote: Note | null,
  markdown: string,
  isPrimary: boolean,
): Promise<void> {
  const { body, footnotes } = preprocessMarkdownForRead(markdown);
  let html = await marked.parse(body);

  if (footnotes.length > 0) {
    const items = await Promise.all(
      footnotes.map(async (fn) => {
        const safeId = encodeURIComponent(fn.id);
        const rendered = await marked.parseInline(applyHighlightSyntax(fn.text));
        return `<li id="fn-${safeId}"><span class="fn-label">[${escapeHtml(fn.id)}]</span> ${rendered} <a href="#fnref-${safeId}" class="fn-back" aria-label="Back to reference">&larrhk;</a></li>`;
      }),
    );
    html += `<section class="footnotes"><hr /><ol>${items.join('')}</ol></section>`;
  }

  await safeSetHTML(preview, html);

  // 1. Transform Obsidian / GitHub callout blockquotes (> [!note] Title)
  for (const bq of Array.from(preview.querySelectorAll<HTMLElement>('blockquote'))) {
    const firstP = bq.querySelector('p');
    if (!firstP) continue;
    const firstText = firstP.innerHTML;
    const match = firstText.match(/^\s*\[!([a-zA-Z0-9_-]+)\][+-]?(?:[ \t]+([^\n<]+))?(?:<br\s*\/?>|\r?\n)?/i);
    if (!match) continue;

    const meta = getCalloutMeta(match[1]);
    const customTitle = match[2]?.trim() || meta.label;
    const remainder = firstText.slice(match[0].length).trim();

    const callout = document.createElement('div');
    callout.className = `callout callout-${meta.category}`;

    const header = document.createElement('div');
    header.className = 'callout-title';
    header.textContent = `${meta.icon} ${customTitle}`;
    callout.appendChild(header);

    const contentDiv = document.createElement('div');
    contentDiv.className = 'callout-body';
    if (remainder) {
      firstP.innerHTML = remainder;
    } else {
      firstP.remove();
    }
    while (bq.firstChild) {
      contentDiv.appendChild(bq.firstChild);
    }
    if (contentDiv.childNodes.length > 0) {
      callout.appendChild(contentDiv);
    }
    bq.replaceWith(callout);
  }

  // 2. Wire clickable [[wikilinks]]
  for (const link of preview.querySelectorAll<HTMLAnchorElement>('a[href^="#wikilink:"]')) {
    link.classList.add('read-wikilink');
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const raw = link.getAttribute('href')!.slice('#wikilink:'.length);
      if (isPrimary) {
        void openOrCreateWikilink(decodeURIComponent(raw));
      } else {
        void openOrCreateWikilinkInSide(decodeURIComponent(raw));
      }
    });
  }

  // 2b. Render clickable inline #tags (matching Live Preview)
  const readTagRe = /(^|[\s([{"'])(#[\p{L}\p{N}_][\p{L}\p{N}_\-/]*)/gu;
  const readHexColorRe = /^[0-9a-f]{3}([0-9a-f]{3})?([0-9a-f]{2})?$/i;
  const tagTextNodes: Text[] = [];
  const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || !node.nodeValue.includes('#')) {
        return NodeFilter.FILTER_REJECT;
      }
      const parent = node.parentElement;
      if (
        !parent ||
        parent.closest('code, pre, a, button, h1, h2, h3, h4, h5, h6, script, style, .read-tag')
      ) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let currentTextNode: Node | null;
  while ((currentTextNode = walker.nextNode())) {
    tagTextNodes.push(currentTextNode as Text);
  }

  for (const textNode of tagTextNodes) {
    const text = textNode.nodeValue ?? '';
    readTagRe.lastIndex = 0;
    let lastIndex = 0;
    let frag: DocumentFragment | null = null;

    for (const match of text.matchAll(readTagRe)) {
      const prefix = match[1];
      const rawTag = match[2];
      const fullTag = rawTag.replace(/\/+$/, '');
      const tagBody = fullTag.slice(1);
      if (!tagBody || /^\d+$/.test(tagBody) || readHexColorRe.test(tagBody)) continue;

      const matchStart = (match.index ?? 0) + prefix.length;
      const matchEnd = matchStart + fullTag.length;

      if (!frag) frag = document.createDocumentFragment();
      if (matchStart > lastIndex) {
        frag.appendChild(document.createTextNode(text.slice(lastIndex, matchStart)));
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'read-tag';
      btn.dataset.readTag = tagBody;
      btn.textContent = fullTag;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const parts = tagBody.toLowerCase().split('/');
        let acc = '';
        for (let i = 0; i < parts.length - 1; i++) {
          acc = acc ? `${acc}/${parts[i]}` : parts[i];
          state.expandedTags.add(acc);
        }
        saveExpandedTags(state.expandedTags);
        applyFilter({ kind: 'tag', tag: tagBody });
      });
      frag.appendChild(btn);
      lastIndex = matchEnd;
    }

    if (frag) {
      if (lastIndex < text.length) {
        frag.appendChild(document.createTextNode(text.slice(lastIndex)));
      }
      textNode.replaceWith(frag);
    }
  }

  // 2d. Render inline date/time markers (@due:YYYY-MM-DD, @YYYY-MM-DD..YYYY-MM-DD, @YYYY-MM-DD)
  const readDateTokenRe =
    /(^|[\s([{"'])(@(?:due:\d{4}-\d{2}-\d{2}|\d{4}-\d{2}-\d{2}(?:\.\.\d{4}-\d{2}-\d{2})?))(?=$|[\s.,;:!?)\]}"'])/g;
  const dateTextNodes: Text[] = [];
  const dateWalker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || !node.nodeValue.includes('@')) {
        return NodeFilter.FILTER_REJECT;
      }
      const parent = node.parentElement;
      if (
        !parent ||
        parent.closest('code, pre, a, button, script, style, .cm-bear-date-pill')
      ) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let currentDateNode: Node | null;
  while ((currentDateNode = dateWalker.nextNode())) {
    dateTextNodes.push(currentDateNode as Text);
  }

  for (const textNode of dateTextNodes) {
    const text = textNode.nodeValue ?? '';
    readDateTokenRe.lastIndex = 0;
    let lastIndex = 0;
    let frag: DocumentFragment | null = null;

    for (const m of text.matchAll(readDateTokenRe)) {
      const prefix = m[1];
      const tok = m[2];
      const matchStart = (m.index ?? 0) + prefix.length;
      const matchEnd = matchStart + tok.length;

      if (!frag) frag = document.createDocumentFragment();
      if (matchStart > lastIndex) {
        frag.appendChild(document.createTextNode(text.slice(lastIndex, matchStart)));
      }

      const span = document.createElement('span');
      span.className = tok.startsWith('@due:')
        ? 'cm-bear-date-pill cm-bear-date-due'
        : tok.includes('..')
          ? 'cm-bear-date-pill cm-bear-date-span'
          : 'cm-bear-date-pill';
      span.textContent = tok;
      frag.appendChild(span);
      lastIndex = matchEnd;
    }

    if (frag) {
      if (lastIndex < text.length) {
        frag.appendChild(document.createTextNode(text.slice(lastIndex)));
      }
      textNode.replaceWith(frag);
    }
  }

  // 2c. Render 4-state task checkboxes ([ ], [/], [!], [x]) in Read view
  const readTaskLines: number[] = [];
  {
    const mdLines = markdown.split(/\r?\n/);
    let inFence = false;
    let fenceChar = '';
    let fenceLen = 0;
    const taskLineRe = /^[ \t]*(?:[-*+]|\d+\.)[ \t]+\[([ /!xX])\](?:[ \t]+|$)/;
    let idx = 0;
    if (mdLines[0]?.trim() === '---') {
      for (let j = 1; j < mdLines.length; j++) {
        if (mdLines[j].trim() === '---') {
          idx = j + 1;
          break;
        }
      }
    }
    for (; idx < mdLines.length; idx++) {
      const line = mdLines[idx];
      const fm = /^[ \t]*(`{3,}|~{3,})/.exec(line);
      if (!inFence) {
        if (fm && !(fm[1][0] === '`' && line.slice(fm[0].length).includes('`'))) {
          inFence = true;
          fenceChar = fm[1][0];
          fenceLen = fm[1].length;
          continue;
        }
      } else {
        const trimmed = line.trim();
        if (trimmed.startsWith(fenceChar.repeat(fenceLen)) && /^(`+|~+)$/.test(trimmed)) {
          inFence = false;
        }
        continue;
      }
      if (taskLineRe.test(line)) {
        readTaskLines.push(idx + 1);
      }
    }
  }

  let readTaskIdx = 0;
  for (const li of Array.from(preview.querySelectorAll<HTMLLIElement>('li'))) {
    const firstEl = li.firstElementChild;
    const container: HTMLElement =
      firstEl && firstEl.tagName === 'P' ? (firstEl as HTMLElement) : li;

    let status: TaskStatus | null = null;
    let replaceTarget: ChildNode | null = null;
    let textNodeToTrim: Text | null = null;
    let trimChars = 0;

    const firstChild = container.firstChild;
    if (
      firstChild &&
      firstChild.nodeType === Node.ELEMENT_NODE &&
      (firstChild as HTMLElement).tagName === 'INPUT' &&
      (firstChild as HTMLInputElement).type === 'checkbox'
    ) {
      status = (firstChild as HTMLInputElement).checked ? 'done' : 'open';
      replaceTarget = firstChild;
    } else if (firstChild && firstChild.nodeType === Node.TEXT_NODE) {
      const textVal = firstChild.nodeValue ?? '';
      const tm = /^\s*\[([ /!xX])\](?:[ \t]+|$)/.exec(textVal);
      if (tm) {
        const ch = tm[1];
        status =
          ch === 'x' || ch === 'X'
            ? 'done'
            : ch === '/'
              ? 'in-progress'
              : ch === '!'
                ? 'blocked'
                : 'open';
        textNodeToTrim = firstChild as Text;
        trimChars = tm[0].length;
      }
    }

    if (!status) continue;

    const lineNumber = readTaskLines[readTaskIdx++];
    const statusClass =
      status === 'done'
        ? 'is-done'
        : status === 'in-progress'
          ? 'is-progress'
          : status === 'blocked'
            ? 'is-blocked'
            : 'is-open';

    li.classList.add('read-task-item', statusClass);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `cm-bear-task-btn read-task-btn ${statusClass}`;
    btn.title =
      status === 'done'
        ? 'Mark task incomplete (Shift+click to cycle status)'
        : 'Mark task complete (Shift+click to cycle status)';
    btn.setAttribute('aria-label', btn.title);
    if (status === 'done') {
      btn.innerHTML =
        '<svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 6.3L4.9 8.7L9.5 3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    } else if (status === 'in-progress') {
      btn.innerHTML =
        '<svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M6 1.5A4.5 4.5 0 0 1 6 10.5Z" fill="currentColor"/></svg>';
    } else if (status === 'blocked') {
      btn.innerHTML =
        '<svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M6 2.8v3.6M6 8.8h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    }

    if (targetNote && lineNumber) {
      const currentStatus = status;
      const notePath = targetNote.pathLower;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const nextStatus = nextStatusForClick(currentStatus, e.shiftKey);
        void toggleTaskInNote(notePath, lineNumber, nextStatus);
      });
    } else {
      btn.disabled = true;
    }

    if (replaceTarget) {
      const nextSib = replaceTarget.nextSibling;
      if (nextSib && nextSib.nodeType === Node.TEXT_NODE && nextSib.nodeValue?.startsWith(' ')) {
        nextSib.nodeValue = nextSib.nodeValue.slice(1);
      }
      replaceTarget.replaceWith(btn);
    } else if (textNodeToTrim) {
      textNodeToTrim.nodeValue = (textNodeToTrim.nodeValue ?? '').slice(trimChars);
      container.insertBefore(btn, textNodeToTrim);
    }
  }

  // 3. Render standalone YouTube & Spotify embeds
  for (const p of Array.from(preview.querySelectorAll<HTMLParagraphElement>('p'))) {
    const onlyLink =
      p.children.length === 1 &&
      p.firstElementChild?.tagName === 'A' &&
      p.textContent?.trim() === p.firstElementChild.textContent?.trim();
    if (!onlyLink) continue;
    const href = p.firstElementChild.getAttribute('href') ?? '';
    const embed = parseEmbedUrl(href);
    if (embed) {
      p.replaceWith(createEmbedElement(embed));
    }
  }

  // 4. Resolve relative Dropbox, Google Drive, or Local image URLs
  if ((state.mode === 'dropbox' || state.mode === 'gdrive' || state.mode === 'local') && targetNote) {
    const resolver =
      state.mode === 'dropbox'
        ? resolveDropboxImageUrl
        : state.mode === 'gdrive'
          ? resolveDriveImageUrl
          : resolveLocalImageUrl;
    for (const img of preview.querySelectorAll<HTMLImageElement>('img[src]')) {
      const rawSrc = img.getAttribute('src') ?? '';
      if (rawSrc && !/^(https?:|data:image\/)/i.test(rawSrc)) {
        void resolver(rawSrc, targetNote.pathDisplay).then((resolved) => {
          if (resolved && img.isConnected) {
            img.src = resolved;
          }
        });
      }
    }
  }

  // 5. Render Mermaid diagrams
  await renderMermaidBlocksInContainer(preview);

  // 6. Syntax-highlight fenced code blocks
  await highlightCodeBlocksInContainer(preview);

  if (isPrimary) {
    // 7. Wire collapsible headings & Table of Contents in Read view
    setupReadHeadingsAndToc(preview);

    // 8. Re-apply in-note find highlights if find bar is open
    inNoteFind.refreshReadHighlightsIfOpen();
  }
}

async function updatePreview(markdown: string): Promise<void> {
  const preview = document.getElementById('markdown-preview');
  if (!preview) return;
  await renderMarkdownPreviewInto(preview, getSelectedNote(), markdown, true);
}

async function updateSidePreview(markdown: string): Promise<void> {
  const preview = document.getElementById('side-markdown-preview');
  if (!preview) return;
  await renderMarkdownPreviewInto(preview, getSecondaryNote(), markdown, false);
}

function recomputeHeadingVisibility(preview: HTMLElement): void {
  const children = Array.from(preview.children) as HTMLElement[];
  // Stack of active collapsed heading levels
  const collapsedStack: number[] = [];

  for (const el of children) {
    const tagMatch = el.tagName.match(/^H([1-6])$/);
    if (tagMatch) {
      const level = Number(tagMatch[1]);
      // Pop any collapsed headings at the same or deeper level
      while (collapsedStack.length > 0 && collapsedStack[collapsedStack.length - 1] >= level) {
        collapsedStack.pop();
      }
      const hiddenByAncestor = collapsedStack.length > 0;
      el.classList.toggle('section-hidden', hiddenByAncestor);
      if (el.dataset.collapsed === 'true') {
        collapsedStack.push(level);
      }
    } else {
      el.classList.toggle('section-hidden', collapsedStack.length > 0);
    }
  }
}

function setupReadHeadingsAndToc(preview: HTMLElement): void {
  const tocEl = document.getElementById('read-toc');
  const headings = Array.from(preview.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'));

  // Make each top-level heading in the preview collapsible
  headings.forEach((h, idx) => {
    const id = `read-h-${idx}`;
    h.id = id;
    h.classList.add('collapsible-heading');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'heading-collapse-btn';
    btn.setAttribute('aria-expanded', 'true');
    btn.setAttribute('aria-label', `Toggle section ${h.textContent?.trim() ?? ''}`);
    btn.innerHTML =
      '<svg width="11" height="11" viewBox="0 0 10 10" fill="none"><path d="M3 2l4 3-4 3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const nextCollapsed = h.dataset.collapsed !== 'true';
      h.dataset.collapsed = nextCollapsed ? 'true' : 'false';
      btn.setAttribute('aria-expanded', String(!nextCollapsed));
      recomputeHeadingVisibility(preview);
    });

    h.prepend(btn);
  });

  if (!tocEl) return;

  if (headings.length === 0) {
    tocEl.hidden = true;
    tocEl.innerHTML = '';
    return;
  }

  const minLevel = Math.min(...headings.map((h) => Number(h.tagName.slice(1))));
  const itemsHtml = headings
    .map((h) => {
      const level = Number(h.tagName.slice(1));
      const indent = (level - minLevel) * 12;
      const text = h.textContent?.trim() ?? '';
      return `<button type="button" class="toc-item" data-toc-target="${h.id}" style="padding-left: ${8 + indent}px;" title="${escapeHtml(text)}">${escapeHtml(text)}</button>`;
    })
    .join('');

  tocEl.hidden = false;
  tocEl.classList.toggle('collapsed', readTocCollapsed);
  tocEl.innerHTML = `
    <div class="toc-header">
      <span class="toc-title">Contents</span>
      <div class="toc-actions">
        <button type="button" id="toc-fold-all" class="toc-action-btn" title="Collapse all sections">Fold</button>
        <button type="button" id="toc-expand-all" class="toc-action-btn" title="Expand all sections">Expand</button>
        <button
          type="button"
          id="toc-collapse-btn"
          class="toc-action-btn toc-collapse-btn"
          title="${readTocCollapsed ? 'Show Table of Contents' : 'Hide Table of Contents'}"
          aria-label="${readTocCollapsed ? 'Show Table of Contents' : 'Hide Table of Contents'}"
          aria-expanded="${!readTocCollapsed}"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="${readTocCollapsed ? '15 18 9 12 15 6' : '9 18 15 12 9 6'}"/></svg>
        </button>
      </div>
    </div>
    <nav class="toc-list" aria-label="Table of contents">
      ${itemsHtml}
    </nav>
  `;

  document.getElementById('toc-collapse-btn')?.addEventListener('click', () => {
    readTocCollapsed = !readTocCollapsed;
    try {
      localStorage.setItem(READ_TOC_COLLAPSED_KEY, String(readTocCollapsed));
    } catch {
      // ignore
    }
    tocEl.classList.toggle('collapsed', readTocCollapsed);
    const btn = document.getElementById('toc-collapse-btn');
    if (btn) {
      btn.setAttribute('aria-expanded', String(!readTocCollapsed));
      btn.setAttribute('title', readTocCollapsed ? 'Show Table of Contents' : 'Hide Table of Contents');
      btn.setAttribute('aria-label', readTocCollapsed ? 'Show Table of Contents' : 'Hide Table of Contents');
      btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="${readTocCollapsed ? '15 18 9 12 15 6' : '9 18 15 12 9 6'}"/></svg>`;
    }
  });

  document.getElementById('toc-fold-all')?.addEventListener('click', () => {
    for (const h of headings) {
      h.dataset.collapsed = 'true';
      h.querySelector('.heading-collapse-btn')?.setAttribute('aria-expanded', 'false');
    }
    recomputeHeadingVisibility(preview);
  });

  document.getElementById('toc-expand-all')?.addEventListener('click', () => {
    for (const h of headings) {
      h.dataset.collapsed = 'false';
      h.querySelector('.heading-collapse-btn')?.setAttribute('aria-expanded', 'true');
    }
    recomputeHeadingVisibility(preview);
  });

  for (const btn of tocEl.querySelectorAll<HTMLButtonElement>('[data-toc-target]')) {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.tocTarget!;
      const target = document.getElementById(targetId);
      if (!target) return;

      // Expand any collapsed ancestor headings so the target heading is visible
      const targetLevel = Number(target.tagName.slice(1));
      const targetIdx = headings.indexOf(target);
      let minSeen = targetLevel;
      for (let i = targetIdx - 1; i >= 0; i--) {
        const h = headings[i];
        const lvl = Number(h.tagName.slice(1));
        if (lvl < minSeen) {
          minSeen = lvl;
          if (h.dataset.collapsed === 'true') {
            h.dataset.collapsed = 'false';
            h.querySelector('.heading-collapse-btn')?.setAttribute('aria-expanded', 'true');
          }
        }
      }
      recomputeHeadingVisibility(preview);

      for (const b of tocEl.querySelectorAll<HTMLButtonElement>('.toc-item')) {
        b.classList.toggle('active', b === btn);
      }
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
}

function getVirtualListState() {
  return {
    selectedNotePath: state.selectedNotePath,
    secondaryNotePath: state.secondaryNotePath,
    expandedThreads: state.expandedThreads,
    pinnedNotes: state.pinnedNotes,
    starredNotes: state.starredNotes,
    searchQuery: state.searchQuery,
  };
}

function isFeatureVisible(feature: OptionalFeatureId): boolean {
  return !state.hiddenFeatures.has(feature);
}

function syncOptionalFeaturesUi(): void {
  const buttonMap: Array<[OptionalFeatureId, string]> = [
    ['projects', 'filter-projects-btn'],
    ['tasks', 'filter-tasks-btn'],
    ['calendar', 'filter-calendar-btn'],
    ['flashcards', 'filter-flashcards-btn'],
  ];
  for (const [feature, btnId] of buttonMap) {
    const btn = document.getElementById(btnId);
    if (btn) btn.hidden = !isFeatureVisible(feature);
  }
}

function setFeatureVisible(feature: OptionalFeatureId, visible: boolean): void {
  if (visible) {
    state.hiddenFeatures.delete(feature);
  } else {
    state.hiddenFeatures.add(feature);
  }
  saveStringSet(HIDDEN_FEATURES_KEY, state.hiddenFeatures);

  syncOptionalFeaturesUi();
  renderMiniCalendarOnly();

  if (!visible && state.filter.kind === feature) {
    applyFilter({ kind: 'all' });
    return;
  }

  if (feature === 'projects') {
    const active = getSelectedNote();
    if (active) {
      renderProjectSummaryStrip(active);
    }
  }
}

function renderMiniCalendarOnly(): void {
  const host = document.getElementById('sidebar-mini-calendar');
  if (!host) return;
  if (state.filter.kind === 'calendar' || !isFeatureVisible('calendar')) {
    host.hidden = true;
    host.innerHTML = '';
    return;
  }
  host.hidden = false;
  const activeDates = new Set(noteIndex.getCalendarActiveDates());
  if (state.calendarFilters.showGoogleEvents) {
    for (const ev of getAllExternalCalendarEvents()) {
      activeDates.add(ev.date);
    }
  }
  host.innerHTML = buildMiniCalendarHtml(
    state.miniCalYear,
    state.miniCalMonth,
    state.calendarSelectedDate,
    activeDates,
    state.miniCalCollapsed,
  );

  const toggleMiniCal = () => {
    state.miniCalCollapsed = !state.miniCalCollapsed;
    try {
      localStorage.setItem(MINI_CAL_COLLAPSED_KEY, String(state.miniCalCollapsed));
    } catch {
      // ignore
    }
    renderMiniCalendarOnly();
  };

  document.getElementById('mini-cal-toggle-btn')?.addEventListener('click', toggleMiniCal);

  document.getElementById('mini-cal-prev')?.addEventListener('click', () => {
    const next = addMonths(state.miniCalYear, state.miniCalMonth, -1);
    state.miniCalYear = next.year;
    state.miniCalMonth = next.month;
    renderMiniCalendarOnly();
  });

  document.getElementById('mini-cal-next')?.addEventListener('click', () => {
    const next = addMonths(state.miniCalYear, state.miniCalMonth, 1);
    state.miniCalYear = next.year;
    state.miniCalMonth = next.month;
    renderMiniCalendarOnly();
  });

  document.getElementById('mini-cal-open-btn')?.addEventListener('click', () => {
    if (state.miniCalCollapsed) {
      toggleMiniCal();
      return;
    }
    state.calendarYear = state.miniCalYear;
    state.calendarMonth = state.miniCalMonth;
    state.calendarViewMode = 'month';
    applyFilter({ kind: 'calendar' });
  });

  for (const dayBtn of host.querySelectorAll<HTMLButtonElement>('[data-mini-cal-date]')) {
    dayBtn.addEventListener('click', () => {
      const iso = dayBtn.dataset.miniCalDate!;
      const p = parsePlainDate(iso);
      if (p) {
        state.calendarYear = p.year;
        state.calendarMonth = p.month;
        state.miniCalYear = p.year;
        state.miniCalMonth = p.month;
      }
      state.calendarSelectedDate = iso;
      state.calendarViewMode = 'day';
      applyFilter({ kind: 'calendar' });
    });
  }
}

function getCalendarContext(): CalendarRenderContext {
  const gcalActive = isGcalSyncActive();
  const writableCalendars = gcalActive
    ? getGcalCache()
        .calendars.filter((c) => c.accessRole === 'owner' || c.accessRole === 'writer')
        .map((c) => ({ id: c.id, summary: c.summary, primary: c.primary }))
    : [];
  return {
    year: state.calendarYear,
    month: state.calendarMonth,
    selectedDate: state.calendarSelectedDate,
    viewMode: state.calendarViewMode,
    filters: state.calendarFilters,
    spans: noteIndex.getAllSpans(),
    tasks: noteIndex.getAllTasks(),
    targetMarkers: noteIndex.getAllTargetMarkers(),
    timeBlocks: noteIndex.getAllTimeBlocks(),
    googleEvents: getAllExternalCalendarEvents(),
    gcalConnected: gcalActive,
    hasExternalSync: gcalActive || hasEnabledIcalFeeds(),
    gcalSyncing,
    writableCalendars,
    dailyNotesMap: noteIndex.getAllDailyNotesMap(),
  };
}

function shuffleIds(ids: string[]): string[] {
  const arr = [...ids];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function getActiveFlashcardDeck(): FlashcardDeck | null {
  const decks = noteIndex.getFlashcardDecks();
  if (decks.length === 0) {
    state.flashcards.selectedDeckId = null;
    state.flashcards.cardOrder = [];
    return null;
  }
  let deck = decks.find((d) => d.id === state.flashcards.selectedDeckId) ?? null;
  if (!deck) {
    deck = decks[0];
    state.flashcards.selectedDeckId = deck.id;
    state.flashcards.currentIndex = 0;
    state.flashcards.flipped = false;
    state.flashcards.cardOrder = state.flashcards.shuffle
      ? shuffleIds(deck.cards.map((c) => c.id))
      : deck.cards.map((c) => c.id);
  }
  return deck;
}

function getOrderedCardsForDeck(deck: FlashcardDeck): FlashcardItem[] {
  const byId = new Map(deck.cards.map((c) => [c.id, c]));
  const existingValid = state.flashcards.cardOrder.filter((id) => byId.has(id));
  const missing = deck.cards.map((c) => c.id).filter((id) => !existingValid.includes(id));
  const nextOrder =
    existingValid.length === 0
      ? state.flashcards.shuffle
        ? shuffleIds(deck.cards.map((c) => c.id))
        : deck.cards.map((c) => c.id)
      : [...existingValid, ...missing];
  state.flashcards.cardOrder = nextOrder;
  return nextOrder.map((id) => byId.get(id)!).filter(Boolean);
}

function syncGlobalSearchHighlights(scrollToFirst = false): void {
  const activeNote = getSelectedNote();
  const inEditorView =
    state.filter.kind !== 'calendar' &&
    state.filter.kind !== 'flashcards' &&
    activeNote !== null &&
    !isCanvasFile(activeNote.name);
  if (!inEditorView) {
    inNoteFind.setGlobalSearchTerms([], false);
    return;
  }
  const parsed = parseSearchQuery(state.searchQuery);
  inNoteFind.setGlobalSearchTerms(parsed.isEmpty ? [] : parsed.highlightTerms, scrollToFirst);
}

function wireCommonListHeaderControls(mode: 'notes' | 'projects' | 'tasks' | 'flashcards'): void {
  document.getElementById('new-note-btn')?.addEventListener('click', openNewNoteDialog);
  document.getElementById('dismiss-banner-btn')?.addEventListener('click', () => {
    state.syncMessage = null;
    renderSyncBanner();
  });
  document.getElementById('mobile-to-sidebar')?.addEventListener('click', () => {
    state.mobilePane = 'sidebar';
    const ws = appRoot.querySelector<HTMLElement>('.workspace');
    if (ws) ws.dataset.mobilePane = 'sidebar';
  });

  const sortSelect = document.getElementById('sort-select') as HTMLSelectElement | null;
  sortSelect?.addEventListener('change', () => {
    state.sortOrder = sortSelect.value as SortOrder;
    try {
      localStorage.setItem(SORT_ORDER_KEY, state.sortOrder);
    } catch {
      // ignore
    }
    renderNoteListOnly();
  });

  const searchInput = document.getElementById('search-input') as HTMLInputElement | null;
  const suggestEl = document.getElementById('search-tag-suggest') as HTMLDivElement | null;
  let activeSuggestIdx = 0;
  let currentSuggestions: Array<{ tag: string; count: number }> = [];
  let isComposing = false;
  let compositionEndAt = 0;

  const closeTagSuggest = () => {
    currentSuggestions = [];
    activeSuggestIdx = 0;
    if (suggestEl) {
      suggestEl.hidden = true;
      suggestEl.innerHTML = '';
    }
  };

  const renderTagSuggest = () => {
    if (!searchInput || !suggestEl) return;
    const cursor = searchInput.selectionStart ?? searchInput.value.length;
    const token = getActiveTagToken(searchInput.value, cursor);
    if (!token) {
      closeTagSuggest();
      return;
    }

    const matches = suggestTags(noteIndex.getTagTree(), token.query, 10);
    if (matches.length === 0) {
      closeTagSuggest();
      return;
    }

    currentSuggestions = matches;
    if (activeSuggestIdx >= matches.length) activeSuggestIdx = 0;
    if (activeSuggestIdx < 0) activeSuggestIdx = matches.length - 1;

    const qNeedles = token.query ? [token.query] : [];
    suggestEl.innerHTML = matches
      .map((item, idx) => {
        const labelHtml =
          qNeedles.length > 0 ? highlightTextHtml(item.tag, qNeedles) : escapeHtml(item.tag);
        return `
          <button
            type="button"
            role="option"
            class="search-tag-option${idx === activeSuggestIdx ? ' active' : ''}"
            aria-selected="${idx === activeSuggestIdx}"
            data-suggest-tag="${escapeHtml(item.tag)}"
            data-suggest-idx="${idx}"
          >
            <span class="search-tag-option-label"><span class="search-tag-option-hash">${escapeHtml(token.prefix)}</span>${labelHtml}</span>
            <span class="search-tag-option-count">${item.count}</span>
          </button>
        `;
      })
      .join('');
    suggestEl.hidden = false;
  };

  const runSearchNow = (preserveCursor: { start: number; end: number } | null) => {
    renderNoteListOnly();
    if (mode !== 'flashcards') {
      syncGlobalSearchHighlights(false);
    }
    const refreshed = document.getElementById('search-input') as HTMLInputElement | null;
    if (refreshed) {
      const wasReplaced = refreshed !== searchInput;
      if (document.activeElement !== refreshed) {
        refreshed.focus();
      }
      // Only restore selection when the input element was recreated or explicitly requested
      // (calling setSelectionRange on an active input in macOS WKWebView cancels IME composition).
      if (wasReplaced || preserveCursor !== null) {
        if (preserveCursor) {
          const s = Math.min(preserveCursor.start, refreshed.value.length);
          const e = Math.min(preserveCursor.end, refreshed.value.length);
          refreshed.setSelectionRange(s, e);
        } else {
          refreshed.setSelectionRange(refreshed.value.length, refreshed.value.length);
        }
      }
      // If pane re-rendered (projects/tasks/flashcards), trigger cursor check on refreshed input
      if (wasReplaced) {
        refreshed.dispatchEvent(new Event('search-suggest-refresh'));
      }
    }
  };

  const applySuggestion = (tag: string) => {
    if (!searchInput) return;
    const cursor = searchInput.selectionStart ?? searchInput.value.length;
    const token = getActiveTagToken(searchInput.value, cursor);
    if (!token) return;

    const inserted = formatTagForSearchInsert(token.prefix, tag);
    const before = searchInput.value.slice(0, token.tokenStart);
    const after = searchInput.value.slice(token.tokenEnd).replace(/^\s+/, '');
    const nextVal = `${before}${inserted}${after}`;
    const nextCursor = before.length + inserted.length;

    searchInput.value = nextVal;
    if (mode === 'flashcards') {
      state.flashcards.searchQuery = nextVal;
    } else {
      state.searchQuery = nextVal;
    }
    closeTagSuggest();

    if (searchDebounceTimer !== null) {
      window.clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
    runSearchNow({ start: nextCursor, end: nextCursor });
  };

  suggestEl?.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-suggest-tag]');
    if (btn?.dataset.suggestTag) {
      applySuggestion(btn.dataset.suggestTag);
    }
  });

  searchInput?.addEventListener('search-suggest-refresh', () => {
    renderTagSuggest();
  });

  searchInput?.addEventListener('click', () => {
    renderTagSuggest();
  });

  searchInput?.addEventListener('blur', () => {
    closeTagSuggest();
  });

  searchInput?.addEventListener('compositionstart', () => {
    isComposing = true;
    if (searchDebounceTimer !== null) {
      window.clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
  });

  const handleSearchValueUpdate = () => {
    if (!searchInput) return;
    const val = searchInput.value;
    if (mode === 'flashcards') {
      state.flashcards.searchQuery = val;
    } else {
      state.searchQuery = val;
    }
    activeSuggestIdx = 0;
    renderTagSuggest();

    if (searchDebounceTimer !== null) {
      window.clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
    if (!val.trim()) {
      runSearchNow(null);
    } else {
      searchDebounceTimer = window.setTimeout(() => {
        searchDebounceTimer = null;
        if (isComposing) return;
        runSearchNow(null);
      }, 120);
    }
  };

  searchInput?.addEventListener('compositionend', () => {
    isComposing = false;
    compositionEndAt = performance.now();
    handleSearchValueUpdate();
  });

  searchInput?.addEventListener('keydown', (e) => {
    // Guard against macOS WebKit IME composition keys (including the confirming Enter right after compositionend)
    if (e.isComposing || isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && performance.now() - compositionEndAt < 50) return;
    const suggestOpen = Boolean(suggestEl && !suggestEl.hidden && currentSuggestions.length > 0);

    if (suggestOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        activeSuggestIdx = (activeSuggestIdx + 1) % currentSuggestions.length;
        renderTagSuggest();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        activeSuggestIdx =
          (activeSuggestIdx - 1 + currentSuggestions.length) % currentSuggestions.length;
        renderTagSuggest();
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosen = currentSuggestions[activeSuggestIdx];
        if (chosen) applySuggestion(chosen.tag);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closeTagSuggest();
        return;
      }
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      if (searchInput.value) {
        searchInput.value = '';
        if (mode === 'flashcards') {
          state.flashcards.searchQuery = '';
        } else {
          state.searchQuery = '';
        }
        closeTagSuggest();
        if (searchDebounceTimer !== null) {
          window.clearTimeout(searchDebounceTimer);
          searchDebounceTimer = null;
        }
        runSearchNow({ start: 0, end: 0 });
      } else {
        searchInput.blur();
      }
      return;
    }

    if (e.key === 'Enter' && searchInput.value.trim()) {
      if (mode === 'notes') {
        const first = getFilteredNotes()[0];
        if (first) {
          e.preventDefault();
          void navigateToNote(first.pathLower);
        }
      } else if (mode === 'projects') {
        const first = noteIndex.getProjects(
          state.searchQuery,
          state.sortOrder,
          state.pinnedNotes,
          state.projectStatusFilter,
        )[0];
        if (first) {
          e.preventDefault();
          void navigateToNote(first.note.pathLower);
        }
      }
    }
  });

  searchInput?.addEventListener('input', (e) => {
    if (isComposing || (e as InputEvent).isComposing) return;
    handleSearchValueUpdate();
  });
}

function wireTaskCheckboxDelegation(container: HTMLElement): void {
  container.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    const toggleBtn = target.closest<HTMLButtonElement>('[data-toggle-task-path]');
    if (toggleBtn && container.contains(toggleBtn)) {
      e.stopPropagation();
      const notePath = toggleBtn.dataset.toggleTaskPath!;
      const lineNum = Number(toggleBtn.dataset.toggleTaskLine);
      const curStatus = (toggleBtn.dataset.toggleTaskStatus as TaskStatus) || 'open';
      const nextStatus = nextStatusForClick(curStatus, e.shiftKey);
      void toggleTaskInNote(notePath, lineNum, nextStatus);
      return;
    }

    const cyclePill = target.closest<HTMLElement>('[data-cycle-task]');
    if (cyclePill && container.contains(cyclePill)) {
      const row = cyclePill.closest('.task-row');
      const btn = row?.querySelector<HTMLButtonElement>('[data-toggle-task-path]');
      if (btn) {
        e.stopPropagation();
        const notePath = btn.dataset.toggleTaskPath!;
        const lineNum = Number(btn.dataset.toggleTaskLine);
        const curStatus = (btn.dataset.toggleTaskStatus as TaskStatus) || 'open';
        void toggleTaskInNote(notePath, lineNum, nextStatusForClick(curStatus, true));
        return;
      }
    }

    const openTaskBtn = target.closest<HTMLElement>('[data-open-task-path]');
    if (openTaskBtn && container.contains(openTaskBtn)) {
      const notePath = openTaskBtn.dataset.openTaskPath!;
      const lineNum = Number(openTaskBtn.dataset.openTaskLine);
      void openNoteAtLine(notePath, Number.isFinite(lineNum) ? lineNum : undefined);
      return;
    }

    const openNoteBtn = target.closest<HTMLElement>('[data-open-note-path]');
    if (openNoteBtn && container.contains(openNoteBtn)) {
      const notePath = openNoteBtn.dataset.openNotePath!;
      const lineNum = Number(openNoteBtn.dataset.openNoteLine);
      void openNoteAtLine(notePath, Number.isFinite(lineNum) ? lineNum : undefined);
      return;
    }
  });
}

function renderStandardNoteListPane(pane: HTMLElement, preFiltered?: Note[]): void {
  const filtered = preFiltered ?? getFilteredNotes();
  const hasActiveSearch = Boolean(state.searchQuery.trim());
  const countLabel = hasActiveSearch
    ? `${filtered.length} ${filtered.length === 1 ? 'match' : 'matches'}`
    : '';

  // Fast path: reuse mounted VirtualNoteList if standard list layout is already active
  if (virtualNoteList && pane.dataset.listKind === 'notes') {
    const heading = pane.querySelector<HTMLElement>('.list-heading');
    if (heading) heading.textContent = getFilterHeading();
    const countEl = pane.querySelector<HTMLElement>('#list-search-count');
    if (countEl) {
      countEl.textContent = countLabel;
      countEl.hidden = !hasActiveSearch;
    }
    virtualNoteList.setData(filtered, getVirtualListState());
    return;
  }

  if (virtualNoteList) {
    virtualNoteList.destroy();
    virtualNoteList = null;
  }

  // Never trap the user in Focus Mode (hidden list/sidebar) when no note is selected
  if (!getSelectedNote() && state.hideList) {
    state.hideList = false;
    state.hideSidebar = false;
    try {
      localStorage.setItem(HIDE_LIST_KEY, 'false');
      localStorage.setItem(HIDE_SIDEBAR_KEY, 'false');
    } catch {
      // ignore
    }
  }

  pane.dataset.listKind = 'notes';
  pane.innerHTML = `
    <div class="list-header">
      <div class="list-header-top">
        <button type="button" class="icon-btn mobile-back-btn" id="mobile-to-sidebar" aria-label="Show tags">&lsaquo; Tags</button>
        <h2 class="list-heading">${escapeHtml(getFilterHeading())}</h2>
        <span id="list-search-count" class="list-search-count" ${hasActiveSearch ? '' : 'hidden'}>${escapeHtml(countLabel)}</span>
        <div class="list-header-actions">
          <select id="sort-select" class="sort-select" aria-label="Sort notes" title="Sort notes">
            <option value="modified-desc" ${state.sortOrder === 'modified-desc' ? 'selected' : ''}>Newest</option>
            <option value="modified-asc" ${state.sortOrder === 'modified-asc' ? 'selected' : ''}>Oldest</option>
            <option value="title-asc" ${state.sortOrder === 'title-asc' ? 'selected' : ''}>A &rarr; Z</option>
            <option value="title-desc" ${state.sortOrder === 'title-desc' ? 'selected' : ''}>Z &rarr; A</option>
          </select>
          <button type="button" id="new-note-btn" class="icon-btn compose-btn" title="New Note (Cmd/Ctrl+N)" aria-label="New note">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
          </button>
        </div>
      </div>
      <div class="search-wrap">
        <svg class="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input
          id="search-input"
          class="search-input"
          type="search"
          placeholder="Search notes or #tags..."
          value="${escapeHtml(state.searchQuery)}"
          aria-label="Search notes or tags"
          autocomplete="off"
        />
        <div id="search-tag-suggest" class="search-tag-suggest" role="listbox" aria-label="Tag suggestions" hidden></div>
      </div>
    </div>
    <div id="sync-banner" class="sync-banner" ${state.syncMessage ? '' : 'hidden'}>
      <span>${escapeHtml(state.syncMessage ?? '')}</span>
      <button type="button" id="dismiss-banner-btn" class="icon-btn" style="padding: 0 4px;" aria-label="Dismiss">&times;</button>
    </div>
    <div id="note-list" class="note-list"></div>
  `;

  wireCommonListHeaderControls('notes');

  const listEl = document.getElementById('note-list');
  if (listEl) {
    listEl.addEventListener(
      'scroll',
      () => {
        if (
          contextMenuOpenScrollTop !== null &&
          Math.abs(listEl.scrollTop - contextMenuOpenScrollTop) > 12
        ) {
          hideNoteContextMenu(false);
        }
      },
      { passive: true },
    );
    virtualNoteList = new VirtualNoteList(listEl, {
      onSelectNote: (pathLower) => {
        void navigateToNote(pathLower);
      },
      onToggleThread: (pathLower) => {
        if (state.expandedThreads.has(pathLower)) {
          state.expandedThreads.delete(pathLower);
        } else {
          state.expandedThreads.add(pathLower);
        }
        saveStringSet(EXPANDED_THREADS_KEY, state.expandedThreads);
        renderNoteListOnly();
      },
      onContextMenuNote: (pathLower, point, cardEl) => {
        openNoteContextMenu(pathLower, point, cardEl);
      },
    });
    virtualNoteList.setData(filtered, getVirtualListState());
  }
}

function renderNoteListOnly(preFiltered?: Note[]): void {
  const pane = document.getElementById('list-pane');
  if (!pane) return;

  if (
    state.filter.kind === 'all' ||
    state.filter.kind === 'starred' ||
    state.filter.kind === 'untagged' ||
    state.filter.kind === 'tag'
  ) {
    renderStandardNoteListPane(pane, preFiltered);
    return;
  }

  // Destroy VirtualNoteList when switching to Projects / Tasks / Calendar / Flashcards middle pane
  if (virtualNoteList) {
    virtualNoteList.destroy();
    virtualNoteList = null;
  }

  // Never trap the user in Focus Mode (hidden list/sidebar) when no note is selected
  if (!getSelectedNote() && state.hideList) {
    state.hideList = false;
    state.hideSidebar = false;
    try {
      localStorage.setItem(HIDE_LIST_KEY, 'false');
      localStorage.setItem(HIDE_SIDEBAR_KEY, 'false');
    } catch {
      // ignore
    }
  }

  if (state.filter.kind === 'projects') {
    projectsContextAbortController?.abort();
    projectsContextAbortController = new AbortController();
    const { signal } = projectsContextAbortController;

    pane.dataset.listKind = 'projects';
    const projects = noteIndex.getProjects(
      state.searchQuery,
      state.sortOrder,
      state.pinnedNotes,
      state.projectStatusFilter,
    );
    pane.innerHTML = buildProjectsListHtml({
      projects,
      selectedNotePath: state.selectedNotePath,
      secondaryNotePath: state.secondaryNotePath,
      pinnedNotes: state.pinnedNotes,
      starredNotes: state.starredNotes,
      searchQuery: state.searchQuery,
      sortOrder: state.sortOrder,
      statusFilter: state.projectStatusFilter,
    });
    renderSyncBanner();
    wireCommonListHeaderControls('projects');

    for (const chip of pane.querySelectorAll<HTMLButtonElement>('[data-project-status]')) {
      chip.addEventListener('click', () => {
        state.projectStatusFilter = chip.dataset.projectStatus as 'all' | 'active' | 'completed';
        renderNoteListOnly();
      });
    }
    const scrollEl = document.getElementById('projects-list-scroll');
    if (scrollEl) {
      let secondaryPointerDown = false;
      let pendingContext: {
        path: string;
        clientX: number;
        clientY: number;
        card: HTMLElement;
      } | null = null;
      let pendingOpenTimer: number | null = null;

      const scheduleOpen = (path: string, clientX: number, clientY: number, card: HTMLElement) => {
        if (pendingOpenTimer !== null) window.clearTimeout(pendingOpenTimer);
        pendingOpenTimer = window.setTimeout(() => {
          pendingOpenTimer = null;
          if (!card.isConnected) return;
          openNoteContextMenu(path, { clientX, clientY }, card);
        }, 0);
      };

      const flushPending = () => {
        if (!secondaryPointerDown) return;
        secondaryPointerDown = false;
        const p = pendingContext;
        pendingContext = null;
        if (p) {
          scheduleOpen(p.path, p.clientX, p.clientY, p.card);
        }
      };

      const cancelPending = () => {
        secondaryPointerDown = false;
        pendingContext = null;
      };

      scrollEl.addEventListener(
        'scroll',
        () => {
          if (
            contextMenuOpenScrollTop !== null &&
            Math.abs(scrollEl.scrollTop - contextMenuOpenScrollTop) > 12
          ) {
            hideNoteContextMenu(false);
          }
        },
        { passive: true, signal },
      );

      scrollEl.addEventListener(
        'pointerdown',
        (e) => {
          if (e.button === 2 || e.ctrlKey) {
            secondaryPointerDown = true;
          }
        },
        { signal },
      );

      window.addEventListener('pointerup', flushPending, { capture: true, signal });
      window.addEventListener('mouseup', flushPending, { capture: true, signal });
      window.addEventListener('pointercancel', cancelPending, { capture: true, signal });
      window.addEventListener('blur', cancelPending, { signal });

      scrollEl.addEventListener(
        'click',
        (e) => {
          const card = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-project-path]');
          if (card) {
            void navigateToNote(card.dataset.projectPath!);
          }
        },
        { signal },
      );
      scrollEl.addEventListener(
        'keydown',
        (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          const card = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-project-path]');
          if (card) {
            e.preventDefault();
            void navigateToNote(card.dataset.projectPath!);
          }
        },
        { signal },
      );
      scrollEl.addEventListener(
        'contextmenu',
        (e) => {
          const card = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-project-path]');
          if (!card?.dataset.projectPath) return;
          e.preventDefault();
          const path = card.dataset.projectPath;
          if (secondaryPointerDown) {
            // On macOS, `contextmenu` fires on mouse-down before `pointerup`.
            // Wait for pointer release so `popover="auto"` light-dismiss doesn't immediately close it.
            pendingContext = { path, clientX: e.clientX, clientY: e.clientY, card };
          } else {
            scheduleOpen(path, e.clientX, e.clientY, card);
          }
        },
        { signal },
      );
    }
    return;
  }

  projectsContextAbortController?.abort();
  projectsContextAbortController = null;

  if (state.filter.kind === 'tasks') {
    pane.dataset.listKind = 'tasks';
    pane.innerHTML = buildTasksListHtml({
      tasks: noteIndex.getAllTasks(),
      selectedNotePath: state.selectedNotePath,
      searchQuery: state.searchQuery,
      filterMode: state.taskFilterMode,
    });
    renderSyncBanner();
    wireCommonListHeaderControls('tasks');

    for (const chip of pane.querySelectorAll<HTMLButtonElement>('[data-task-filter]')) {
      chip.addEventListener('click', () => {
        state.taskFilterMode = chip.dataset.taskFilter as TaskFilterMode;
        renderNoteListOnly();
      });
    }
    const scrollEl = document.getElementById('tasks-list-scroll');
    if (scrollEl) {
      wireTaskCheckboxDelegation(scrollEl);
    }
    return;
  }

  if (state.filter.kind === 'calendar') {
    pane.dataset.listKind = 'calendar';
    pane.innerHTML = buildCalendarSidebarHtml(getCalendarContext());
    renderSyncBanner();

    document.getElementById('mobile-to-sidebar')?.addEventListener('click', () => {
      state.mobilePane = 'sidebar';
      const ws = appRoot.querySelector<HTMLElement>('.workspace');
      if (ws) ws.dataset.mobilePane = 'sidebar';
    });
    document.getElementById('dismiss-banner-btn')?.addEventListener('click', () => {
      state.syncMessage = null;
      renderSyncBanner();
    });
    document.getElementById('cal-prev-month')?.addEventListener('click', () => {
      void flushDailyInlineSave(activeDailySession).then(() => {
        const next = addMonths(state.calendarYear, state.calendarMonth, -1);
        state.calendarYear = next.year;
        state.calendarMonth = next.month;
        renderNoteListOnly();
        renderEditorPaneOnly();
      });
    });
    document.getElementById('cal-next-month')?.addEventListener('click', () => {
      void flushDailyInlineSave(activeDailySession).then(() => {
        const next = addMonths(state.calendarYear, state.calendarMonth, 1);
        state.calendarYear = next.year;
        state.calendarMonth = next.month;
        renderNoteListOnly();
        renderEditorPaneOnly();
      });
    });
    document.getElementById('cal-today-btn')?.addEventListener('click', () => {
      void flushDailyInlineSave(activeDailySession).then(() => {
        const t = todayPlainDate();
        const ym = parseInitialCalendarYM(t);
        state.calendarYear = ym.year;
        state.calendarMonth = ym.month;
        state.calendarSelectedDate = t;
        renderNoteListOnly();
        renderEditorPaneOnly();
      });
    });

    const scrollEl = pane.querySelector<HTMLElement>('.cal-sidebar-scroll');
    if (scrollEl) {
      wireTaskCheckboxDelegation(scrollEl);
      scrollEl.addEventListener('click', (e) => {
        const gcalBtn = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-gcal-event-id]');
        if (gcalBtn) {
          const ev = findGcalEventById(gcalBtn.dataset.gcalEventId!);
          if (ev) openGcalEventDialog(ev);
          return;
        }
        const dayBtn = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-cal-select-day]');
        if (dayBtn) {
          const iso = dayBtn.dataset.calSelectDay!;
          void flushDailyInlineSave(activeDailySession).then(() => {
            const p = parsePlainDate(iso);
            if (p) {
              state.calendarYear = p.year;
              state.calendarMonth = p.month;
            }
            state.calendarSelectedDate = iso;
            state.calendarViewMode = 'day';
            state.mobilePane = 'editor';
            const ws = appRoot.querySelector<HTMLElement>('.workspace');
            if (ws) ws.dataset.mobilePane = 'editor';
            renderNoteListOnly();
            renderEditorPaneOnly();
          });
        }
      });
    }
    return;
  }

  if (state.filter.kind === 'flashcards') {
    pane.dataset.listKind = 'flashcards';
    const decks = noteIndex.getFlashcardDecks();
    getActiveFlashcardDeck();
    pane.innerHTML = buildFlashcardsDecksHtml(decks, state.flashcards);
    renderSyncBanner();
    wireCommonListHeaderControls('flashcards');

    const scrollEl = document.getElementById('decks-list-scroll');
    const selectDeck = (deckId: string) => {
      const deck = decks.find((d) => d.id === deckId);
      if (!deck) return;
      state.flashcards.selectedDeckId = deck.id;
      state.flashcards.currentIndex = 0;
      state.flashcards.flipped = false;
      state.flashcards.cardOrder = state.flashcards.shuffle
        ? shuffleIds(deck.cards.map((c) => c.id))
        : deck.cards.map((c) => c.id);
      state.mobilePane = 'editor';
      const ws = appRoot.querySelector<HTMLElement>('.workspace');
      if (ws) ws.dataset.mobilePane = 'editor';
      renderNoteListOnly();
      renderEditorPaneOnly();
    };
    scrollEl?.addEventListener('click', (e) => {
      const card = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-deck-id]');
      if (card) selectDeck(card.dataset.deckId!);
    });
    scrollEl?.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-deck-id]');
      if (card) {
        e.preventDefault();
        selectDeck(card.dataset.deckId!);
      }
    });
  }
}

function renderSidebarOnly(): void {
  const treeEl = document.getElementById('tag-tree');
  if (!treeEl) return;
  const tagTree = noteIndex.getTagTree();
  treeEl.innerHTML =
    tagTree.length > 0
      ? renderTagTreeHtml(tagTree)
      : '<p style="padding: 4px 10px; font-size: 12px; color: var(--text-muted); margin: 0;">Add #tags or #parent/child in any note.</p>';

  const counts = noteIndex.getCounts(state.starredNotes);
  const allCount = document.getElementById('count-all');
  const projectsCount = document.getElementById('count-projects');
  const tasksCount = document.getElementById('count-tasks');
  const flashcardsCount = document.getElementById('count-flashcards');
  const starredCount = document.getElementById('count-starred');
  const untaggedCount = document.getElementById('count-untagged');

  if (allCount) allCount.textContent = String(counts.all);
  if (projectsCount) projectsCount.textContent = String(counts.projects);
  if (tasksCount) tasksCount.textContent = String(counts.tasks);
  if (flashcardsCount) flashcardsCount.textContent = String(counts.flashcards);
  if (starredCount) starredCount.textContent = String(counts.starred);
  if (untaggedCount) untaggedCount.textContent = String(counts.untagged);

  document.getElementById('filter-all-btn')?.classList.toggle('active', state.filter.kind === 'all');
  document.getElementById('filter-projects-btn')?.classList.toggle('active', state.filter.kind === 'projects');
  document.getElementById('filter-tasks-btn')?.classList.toggle('active', state.filter.kind === 'tasks');
  document.getElementById('filter-calendar-btn')?.classList.toggle('active', state.filter.kind === 'calendar');
  document.getElementById('filter-flashcards-btn')?.classList.toggle('active', state.filter.kind === 'flashcards');
  document.getElementById('filter-starred-btn')?.classList.toggle('active', state.filter.kind === 'starred');
  document.getElementById('filter-untagged-btn')?.classList.toggle('active', state.filter.kind === 'untagged');

  renderMiniCalendarOnly();
}

function renderProjectSummaryStrip(note: Note): void {
  const container = document.getElementById('project-summary-container');
  if (!container) return;
  if (!isFeatureVisible('projects')) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }
  const summary = noteIndex.getProjectSummary(note.pathLower);
  if (!summary) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }
  container.hidden = false;
  container.innerHTML = buildProjectSummaryBannerHtml(summary);
}

function renderNoteBreadcrumbs(note: Note): void {
  const container = document.getElementById('note-breadcrumbs');
  if (!container) return;

  const rootDisplay =
    state.mode === 'gdrive' ? state.gdriveFolderName : state.folderPath;
  const crumbs = noteIndex.getBreadcrumbs(note, rootDisplay);

  if (crumbs.length === 0) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }

  container.hidden = false;
  container.innerHTML =
    crumbs
      .map((c) => {
        const inner = c.note
          ? `<button type="button" class="breadcrumb-link" data-crumb-note="${escapeHtml(c.note.pathLower)}">${escapeHtml(c.label)}</button>`
          : `<span class="breadcrumb-folder">${escapeHtml(c.label)}</span>`;
        return `${inner}<span class="breadcrumb-sep" aria-hidden="true">/</span>`;
      })
      .join('') +
    `<span class="breadcrumb-current">${escapeHtml(note.title)}</span>`;

  for (const btn of container.querySelectorAll<HTMLButtonElement>('[data-crumb-note]')) {
    btn.addEventListener('click', () => {
      void navigateToNote(btn.dataset.crumbNote!, { resetFilter: true });
    });
  }
}

function renderInsideFolderTreeHtml(folders: ChildFolderItem[], depth = 0): string {
  return folders
    .map((folder) => {
      const isExpanded = state.expandedInsideFolders.has(folder.pathLower);
      const padLeft = depth * 16;
      const childrenHtml = isExpanded
        ? `
          <div class="inside-folder-children">
            ${folder.notes
              .map((child) => {
                const subCount = noteIndex.countNestedItemsForNote(child);
                const isCanvas = isCanvasFile(child.name);
                return `
                  <button type="button" class="inside-item inside-note-row" style="padding-left: ${padLeft + 24}px;" data-inside-note="${escapeHtml(child.pathLower)}">
                    <span class="inside-item-icon" aria-hidden="true">${
                      isCanvas
                        ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>'
                        : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>'
                    }</span>
                    <span class="inside-item-label">${escapeHtml(child.title)}</span>
                    ${subCount > 0 ? `<span class="inside-item-count">${subCount}</span>` : ''}
                  </button>
                `;
              })
              .join('')}
            ${renderInsideFolderTreeHtml(folder.subfolders, depth + 1)}
            ${
              folder.notes.length === 0 && folder.subfolders.length === 0
                ? `<div class="inside-folder-empty" style="padding-left: ${padLeft + 26}px;">Empty folder</div>`
                : ''
            }
          </div>
        `
        : '';

      return `
        <div class="inside-folder-block">
          <div class="inside-folder-row" style="padding-left: ${padLeft}px;">
            <button type="button" class="inside-item inside-folder-toggle" data-toggle-inside-folder="${escapeHtml(folder.pathLower)}" aria-expanded="${isExpanded}">
              <span class="inside-chevron ${isExpanded ? 'expanded' : ''}" aria-hidden="true">&#9656;</span>
              <span class="inside-item-icon" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
              </span>
              <span class="inside-item-label">${escapeHtml(folder.name)}</span>
              ${folder.totalNoteCount > 0 ? `<span class="inside-item-count">${folder.totalNoteCount}</span>` : ''}
            </button>
            <button type="button" class="inside-folder-add-btn" data-add-note-in-folder="${escapeHtml(folder.pathDisplay)}" title="New note inside ${escapeHtml(folder.name)}" aria-label="New note inside ${escapeHtml(folder.name)}">+</button>
          </div>
          ${childrenHtml}
        </div>
      `;
    })
    .join('');
}

function renderNoteInsidePanel(
  note: Note,
  inlineCreate?: { mode: 'note' | 'folder'; targetFolder: string; label?: string },
): void {
  const container = document.getElementById('note-inside-container');
  if (!container) return;

  container.hidden = false;
  const summary = noteIndex.getChildrenForNote(note);
  const directNotesHtml = summary.directNotes
    .map((child) => {
      const subCount = noteIndex.countNestedItemsForNote(child);
      const isCanvas = isCanvasFile(child.name);
      return `
        <button type="button" class="inside-item inside-note-row" data-inside-note="${escapeHtml(child.pathLower)}">
          <span class="inside-item-icon" aria-hidden="true">${
            isCanvas
              ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>'
              : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>'
          }</span>
          <span class="inside-item-label">${escapeHtml(child.title)}</span>
          ${subCount > 0 ? `<span class="inside-item-count">${subCount}</span>` : ''}
        </button>
      `;
    })
    .join('');

  const foldersHtml = renderInsideFolderTreeHtml(summary.directFolders);
  const hasItems = summary.totalCount > 0;
  const isOpen = Boolean(inlineCreate) || insidePanelOpen;
  const summaryLabel = hasItems ? `Inside (${summary.totalCount})` : 'Inside';

  container.innerHTML = `
    <details class="note-inside-panel" id="note-inside-details" ${isOpen ? 'open' : ''}>
      <summary class="note-inside-summary">${summaryLabel}</summary>
      <div class="note-inside-inner">
        ${
          hasItems
            ? `<div class="inside-items-list">${foldersHtml}${directNotesHtml}</div>`
            : ''
        }
        ${
          inlineCreate
            ? `
          <form id="inside-inline-form" class="inside-inline-form">
            <input
              id="inside-inline-input"
              type="text"
              class="inside-inline-input"
              placeholder="${
                inlineCreate.mode === 'folder'
                  ? 'Folder name...'
                  : inlineCreate.label
                    ? `New note in ${escapeHtml(inlineCreate.label)}...`
                    : 'New note title...'
              }"
              autocomplete="off"
              required
            />
            ${
              inlineCreate.mode === 'note'
                ? `
              <div class="segmented inside-kind-toggle" role="radiogroup" aria-label="File type">
                <button type="button" data-inside-kind="markdown" class="active">.md</button>
                <button type="button" data-inside-kind="text">.txt</button>
                <button type="button" data-inside-kind="canvas">.canvas</button>
                <button type="button" data-inside-kind="csv">.csv</button>
              </div>
            `
                : ''
            }
            <button type="submit" class="btn-primary inside-inline-submit">Create</button>
            <button type="button" id="inside-inline-cancel" class="btn-secondary inside-inline-cancel">Cancel</button>
          </form>
        `
            : `
          <div class="inside-actions">
            <button type="button" class="inside-action-btn" id="inside-new-note-btn">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              <span>New note inside</span>
            </button>
            <button type="button" class="inside-action-btn" id="inside-new-folder-btn">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>
              <span>New folder inside</span>
            </button>
          </div>
        `
        }
      </div>
    </details>
  `;

  const detailsEl = document.getElementById('note-inside-details') as HTMLDetailsElement | null;
  detailsEl?.addEventListener('toggle', () => {
    insidePanelOpen = detailsEl.open;
    try {
      localStorage.setItem(INSIDE_PANEL_OPEN_KEY, String(insidePanelOpen));
    } catch {
      // ignore
    }
  });

  // Open child note clicks
  for (const btn of container.querySelectorAll<HTMLButtonElement>('[data-inside-note]')) {
    btn.addEventListener('click', () => {
      void navigateToNote(btn.dataset.insideNote!, { resetFilter: true });
    });
  }

  // Toggle child folders
  for (const btn of container.querySelectorAll<HTMLButtonElement>('[data-toggle-inside-folder]')) {
    btn.addEventListener('click', () => {
      const key = btn.dataset.toggleInsideFolder!;
      if (state.expandedInsideFolders.has(key)) {
        state.expandedInsideFolders.delete(key);
      } else {
        state.expandedInsideFolders.add(key);
      }
      renderNoteInsidePanel(note);
    });
  }

  // Quick "+ add note inside subfolder"
  for (const btn of container.querySelectorAll<HTMLButtonElement>('[data-add-note-in-folder]')) {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const targetFolder = btn.dataset.addNoteInFolder!;
      const folderName = targetFolder.slice(targetFolder.lastIndexOf('/') + 1);
      state.expandedInsideFolders.add(targetFolder.toLowerCase());
      renderNoteInsidePanel(note, { mode: 'note', targetFolder, label: folderName });
    });
  }

  // "+ New note inside" & "New folder inside" triggers
  document.getElementById('inside-new-note-btn')?.addEventListener('click', () => {
    renderNoteInsidePanel(note, {
      mode: 'note',
      targetFolder: summary.companionFolderDisplay,
    });
  });

  document.getElementById('inside-new-folder-btn')?.addEventListener('click', () => {
    renderNoteInsidePanel(note, {
      mode: 'folder',
      targetFolder: summary.companionFolderDisplay,
    });
  });

  // Wire inline creation form if active
  if (inlineCreate) {
    const form = document.getElementById('inside-inline-form') as HTMLFormElement | null;
    const input = document.getElementById('inside-inline-input') as HTMLInputElement | null;
    const cancelBtn = document.getElementById('inside-inline-cancel');
    let chosenKind: 'markdown' | 'text' | 'canvas' | 'csv' = 'markdown';

    for (const kBtn of container.querySelectorAll<HTMLButtonElement>('[data-inside-kind]')) {
      kBtn.addEventListener('click', () => {
        chosenKind = (kBtn.dataset.insideKind as 'markdown' | 'text' | 'canvas' | 'csv') || 'markdown';
        for (const b of container.querySelectorAll<HTMLButtonElement>('[data-inside-kind]')) {
          b.classList.toggle('active', b.dataset.insideKind === chosenKind);
        }
        input?.focus();
      });
    }

    cancelBtn?.addEventListener('click', () => renderNoteInsidePanel(note));
    input?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        renderNoteInsidePanel(note);
      }
    });

    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const val = input?.value.trim() ?? '';
      if (!val) return;
      await flushPendingSave();
      if (inlineCreate.mode === 'folder') {
        await createFolderInside(inlineCreate.targetFolder, val);
      } else {
        await createNewNote(val, '', chosenKind, inlineCreate.targetFolder);
      }
    });

    queueMicrotask(() => input?.focus());
  }
}

function renderBacklinksPanel(note: Note): void {
  const container = document.getElementById('backlinks-container');
  if (!container) return;
  const backlinks = noteIndex.getBacklinks(note);
  if (backlinks.length === 0) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }

  container.hidden = false;
  container.innerHTML = `
    <details class="backlinks-panel">
      <summary>Backlinks (${backlinks.length})</summary>
      <div class="backlinks-list">
        ${backlinks
          .map(
            (b) =>
              `<button type="button" class="backlink-chip" data-backlink-path="${escapeHtml(b.pathLower)}">
                 <span class="backlink-arrow">&larr;</span>
                 <span>${escapeHtml(b.title)}</span>
               </button>`,
          )
          .join('')}
      </div>
    </details>
  `;

  for (const btn of container.querySelectorAll<HTMLButtonElement>('[data-backlink-path]')) {
    btn.addEventListener('click', () => {
      void navigateToNote(btn.dataset.backlinkPath!);
    });
  }
}

function renderEditorFooterTags(note: Note): void {
  const tagsEl = document.getElementById('editor-tags');
  const statsEl = document.getElementById('editor-stats');
  if (tagsEl) {
    tagsEl.innerHTML = note.tags
      .map(
        (t) =>
          `<button type="button" class="tag-chip" data-chip-tag="${escapeHtml(t)}">#${escapeHtml(t)}</button>`,
      )
      .join('');
    for (const chip of tagsEl.querySelectorAll<HTMLButtonElement>('[data-chip-tag]')) {
      chip.addEventListener('click', () => {
        const tag = chip.dataset.chipTag!;
        // Expand parent segments
        const parts = tag.toLowerCase().split('/');
        let acc = '';
        for (let i = 0; i < parts.length - 1; i++) {
          acc = acc ? `${acc}/${parts[i]}` : parts[i];
          state.expandedTags.add(acc);
        }
        saveExpandedTags(state.expandedTags);
        applyFilter({ kind: 'tag', tag });
      });
    }
  }
  if (statsEl) {
    if (isCanvasFile(note.name)) {
      const counts = getCanvasCounts(note.content);
      statsEl.textContent = `${counts.nodes} ${counts.nodes === 1 ? 'card' : 'cards'} · ${counts.edges} ${counts.edges === 1 ? 'link' : 'links'}`;
    } else if (isCsvFile(note.name)) {
      const counts = getCsvCounts(note.content);
      statsEl.textContent = `${counts.rows} ${counts.rows === 1 ? 'row' : 'rows'} · ${counts.cols} ${counts.cols === 1 ? 'col' : 'cols'}${counts.formulas ? ` · ${counts.formulas} ${counts.formulas === 1 ? 'formula' : 'formulas'}` : ''}`;
    } else {
      const words = countWords(note.content);
      statsEl.textContent = `${words} ${words === 1 ? 'word' : 'words'} · ${note.content.length} chars`;
    }
  }
}

function renderSideEditorFooterTags(note: Note): void {
  const tagsEl = document.getElementById('side-editor-tags');
  const statsEl = document.getElementById('side-editor-stats');
  if (tagsEl) {
    tagsEl.innerHTML = note.tags
      .map(
        (t) =>
          `<button type="button" class="tag-chip" data-side-chip-tag="${escapeHtml(t)}">#${escapeHtml(t)}</button>`,
      )
      .join('');
    for (const chip of tagsEl.querySelectorAll<HTMLButtonElement>('[data-side-chip-tag]')) {
      chip.addEventListener('click', () => {
        const tag = chip.dataset.sideChipTag!;
        const parts = tag.toLowerCase().split('/');
        let acc = '';
        for (let i = 0; i < parts.length - 1; i++) {
          acc = acc ? `${acc}/${parts[i]}` : parts[i];
          state.expandedTags.add(acc);
        }
        saveExpandedTags(state.expandedTags);
        applyFilter({ kind: 'tag', tag });
      });
    }
  }
  if (statsEl) {
    if (isCanvasFile(note.name)) {
      const counts = getCanvasCounts(note.content);
      statsEl.textContent = `${counts.nodes} ${counts.nodes === 1 ? 'card' : 'cards'} · ${counts.edges} ${counts.edges === 1 ? 'link' : 'links'}`;
    } else if (isCsvFile(note.name)) {
      const counts = getCsvCounts(note.content);
      statsEl.textContent = `${counts.rows} ${counts.rows === 1 ? 'row' : 'rows'} · ${counts.cols} ${counts.cols === 1 ? 'col' : 'cols'}${counts.formulas ? ` · ${counts.formulas} ${counts.formulas === 1 ? 'formula' : 'formulas'}` : ''}`;
    } else {
      const words = countWords(note.content);
      statsEl.textContent = `${words} ${words === 1 ? 'word' : 'words'} · ${note.content.length} chars`;
    }
  }
}

async function openNoteToSide(targetPath: string): Promise<void> {
  const target = noteIndex.getByPath(targetPath);
  if (!target) return;

  // If no primary note is open yet, open as the primary note first
  if (!state.selectedNotePath) {
    await navigateToNote(targetPath);
    return;
  }

  await flushSideNoteSave();

  const wasSpecialMain = state.filter.kind === 'calendar' || state.filter.kind === 'flashcards';
  if (wasSpecialMain) {
    state.filter = { kind: 'all' };
  }

  state.secondaryNotePath = targetPath;
  state.secondarySaveState = dirtyNotePaths.has(targetPath) ? 'unsaved' : 'saved';
  state.mobilePane = 'editor';

  const ws = appRoot.querySelector<HTMLElement>('.workspace');
  if (!ws) {
    renderApp();
    return;
  }
  ws.dataset.mobilePane = 'editor';

  if (wasSpecialMain) {
    renderSidebarOnly();
  }
  renderNoteListOnly();
  renderEditorPaneOnly();
}

async function closeSideNote(): Promise<void> {
  if (!state.secondaryNotePath) return;
  await flushSideNoteSave();
  state.secondaryNotePath = null;
  state.secondarySaveState = 'saved';
  renderNoteListOnly();
  renderEditorPaneOnly();
}

async function swapSplitNotes(): Promise<void> {
  if (!state.selectedNotePath || !state.secondaryNotePath) return;
  await flushPendingSave();
  const prevPrimary = state.selectedNotePath;
  const prevSecondary = state.secondaryNotePath;
  const prevPrimarySave = state.saveState;
  const prevSecondarySave = state.secondarySaveState;

  state.selectedNotePath = prevSecondary;
  state.secondaryNotePath = prevPrimary;
  state.saveState = prevSecondarySave;
  state.secondarySaveState = prevPrimarySave;
  pushNoteHistory(prevSecondary);

  renderNoteListOnly();
  renderEditorPaneOnly();
}

function applyFilter(nextFilter: FilterSelection, ensureSelection = false): void {
  const resolvedFilter: FilterSelection =
    (nextFilter.kind === 'projects' ||
      nextFilter.kind === 'tasks' ||
      nextFilter.kind === 'calendar' ||
      nextFilter.kind === 'flashcards') &&
    !isFeatureVisible(nextFilter.kind)
      ? { kind: 'all' }
      : nextFilter;
  const prevKind = state.filter.kind;
  if (prevKind === 'calendar' && resolvedFilter.kind !== 'calendar' && activeDailySession) {
    void flushDailyInlineSave(activeDailySession);
  }
  if (
    prevKind !== 'calendar' &&
    resolvedFilter.kind === 'calendar' &&
    ((isGcalSyncActive() && getGcalSettings().autoSyncEnabled) || hasEnabledIcalFeeds())
  ) {
    void triggerGcalSync();
  }
  state.filter = resolvedFilter;
  state.mobilePane =
    resolvedFilter.kind === 'calendar' || resolvedFilter.kind === 'flashcards' ? 'editor' : 'list';

  const ws = appRoot.querySelector<HTMLElement>('.workspace');
  if (!ws) {
    renderApp();
    return;
  }

  ws.dataset.mobilePane = state.mobilePane;

  const prevSpecialMain = prevKind === 'calendar' || prevKind === 'flashcards';
  const nextSpecialMain = resolvedFilter.kind === 'calendar' || resolvedFilter.kind === 'flashcards';

  let selectionChanged = prevSpecialMain !== nextSpecialMain || nextSpecialMain;

  if (!nextSpecialMain) {
    if (resolvedFilter.kind === 'projects') {
      const projects = noteIndex.getProjects(
        state.searchQuery,
        state.sortOrder,
        state.pinnedNotes,
        state.projectStatusFilter,
      );
      if (ensureSelection && !projects.some((p) => p.note.pathLower === state.selectedNotePath)) {
        state.selectedNotePath = projects[0]?.note.pathLower ?? null;
        selectionChanged = true;
      }
    } else if (resolvedFilter.kind !== 'tasks') {
      const filtered = getFilteredNotes();
      if (ensureSelection && !filtered.some((n) => n.pathLower === state.selectedNotePath)) {
        state.selectedNotePath = filtered[0]?.pathLower ?? null;
        selectionChanged = true;
      }
    }
  }

  renderSidebarOnly();
  renderNoteListOnly();
  if (selectionChanged) {
    renderEditorPaneOnly();
  }
}

async function navigateToNote(
  targetPath: string,
  options: { resetFilter?: boolean; fromHistory?: boolean } = {},
): Promise<void> {
  const wasSpecialMain = state.filter.kind === 'calendar' || state.filter.kind === 'flashcards';
  if (targetPath === state.selectedNotePath && !options.resetFilter && !wasSpecialMain) {
    if (state.mobilePane !== 'editor') {
      state.mobilePane = 'editor';
      const ws = appRoot.querySelector<HTMLElement>('.workspace');
      if (ws) ws.dataset.mobilePane = 'editor';
    }
    if (state.searchQuery.trim()) {
      syncGlobalSearchHighlights(true);
    }
    return;
  }

  await flushPendingSave();
  state.selectedNotePath = targetPath;
  if (!options.fromHistory) {
    pushNoteHistory(targetPath);
  }
  state.saveState = dirtyNotePaths.has(targetPath) ? 'unsaved' : 'saved';
  state.mobilePane = 'editor';

  const ws = appRoot.querySelector<HTMLElement>('.workspace');
  if (!ws) {
    if (options.resetFilter || wasSpecialMain) {
      state.filter = { kind: 'all' };
      state.searchQuery = '';
    }
    renderApp();
    return;
  }

  ws.dataset.mobilePane = 'editor';

  if (options.resetFilter || wasSpecialMain) {
    state.filter = { kind: 'all' };
    state.searchQuery = '';
    inNoteFind.setGlobalSearchTerms([], false);
    renderSidebarOnly();
    renderNoteListOnly();
    virtualNoteList?.scrollToNote(targetPath);
  } else if (virtualNoteList) {
    const updatedInPlace = virtualNoteList.setSelectedPath(targetPath);
    if (!updatedInPlace) {
      renderNoteListOnly();
    }
    virtualNoteList.scrollToNote(targetPath);
  } else {
    renderNoteListOnly();
  }

  if (!options.resetFilter && !wasSpecialMain && state.searchQuery.trim()) {
    const parsed = parseSearchQuery(state.searchQuery);
    inNoteFind.setGlobalSearchTerms(parsed.isEmpty ? [] : parsed.highlightTerms, true);
  } else {
    inNoteFind.setGlobalSearchTerms([], false);
  }

  renderEditorPaneOnly();
}

function wireSidebarTagDelegation(): void {
  const treeEl = document.getElementById('tag-tree');
  if (!treeEl) return;
  treeEl.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    const toggleBtn = target.closest<HTMLButtonElement>('[data-toggle-tag]');
    if (toggleBtn && treeEl.contains(toggleBtn)) {
      e.stopPropagation();
      const key = toggleBtn.dataset.toggleTag!;
      if (state.expandedTags.has(key)) {
        state.expandedTags.delete(key);
      } else {
        state.expandedTags.add(key);
      }
      saveExpandedTags(state.expandedTags);
      renderSidebarOnly();
      return;
    }

    const selectBtn = target.closest<HTMLButtonElement>('[data-select-tag]');
    if (selectBtn && treeEl.contains(selectBtn)) {
      applyFilter({ kind: 'tag', tag: selectBtn.dataset.selectTag! });
    }
  });
}

function applyPaneVisibility(): void {
  const ws = appRoot.querySelector<HTMLElement>('.workspace');
  if (!ws) return;
  ws.dataset.hideSidebar = String(state.hideSidebar);
  ws.dataset.hideList = String(state.hideList);

  try {
    localStorage.setItem(HIDE_SIDEBAR_KEY, String(state.hideSidebar));
    localStorage.setItem(HIDE_LIST_KEY, String(state.hideList));
  } catch {
    // ignore
  }

  const focusBtn = document.getElementById('toggle-focus-btn');
  const sidebarBtn = document.getElementById('toggle-sidebar-btn');
  const isFocus = state.hideSidebar && state.hideList;
  focusBtn?.classList.toggle('active', isFocus);
  focusBtn?.setAttribute('aria-pressed', String(isFocus));
  sidebarBtn?.classList.toggle('active', !state.hideSidebar);
  sidebarBtn?.setAttribute('aria-pressed', String(!state.hideSidebar));
}

function toggleFocusMode(): void {
  const isFocus = state.hideSidebar && state.hideList;
  if (isFocus) {
    state.hideSidebar = false;
    state.hideList = false;
  } else {
    state.hideSidebar = true;
    state.hideList = true;
  }
  applyPaneVisibility();
}

function toggleSidebarPane(): void {
  state.hideSidebar = !state.hideSidebar;
  if (!state.hideSidebar && state.hideList) {
    state.hideList = false;
  }
  applyPaneVisibility();
}

function toggleAiPane(): void {
  if (!isTauri()) return;
  state.showAiPane = !state.showAiPane;
  try {
    localStorage.setItem(SHOW_AI_PANE_KEY, String(state.showAiPane));
  } catch {
    // ignore
  }
  const ws = appRoot.querySelector<HTMLElement>('.workspace');
  if (ws) {
    ws.dataset.showAi = String(state.showAiPane);
  }
  const pane = document.getElementById('ai-pane');
  if (pane) {
    pane.hidden = !state.showAiPane;
  }
  for (const id of ['toggle-ai-btn', 'sidebar-ai-btn']) {
    const btn = document.getElementById(id);
    if (btn) {
      btn.classList.toggle('active', state.showAiPane);
      btn.setAttribute('aria-pressed', String(state.showAiPane));
    }
  }
  if (state.showAiPane) {
    aiPanel.renderPane();
    void aiPanel.ensureDetected();
    window.setTimeout(() => {
      document.getElementById('ai-prompt-input')?.focus();
    }, 30);
  }
}

function isApplePlatform(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform || navigator.platform || navigator.userAgent || '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

function isWindowsPlatform(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform || navigator.platform || navigator.userAgent || '';
  return /windows|win32|win64/i.test(platform);
}

function getNewNoteShortcutLabel(): string {
  return isApplePlatform() ? '⌘N' : 'Ctrl+N';
}

function canToggleBrowserFullscreen(): boolean {
  return !isTauri() && Boolean(document.fullscreenEnabled);
}

function isBrowserFullscreen(): boolean {
  return Boolean(document.fullscreenElement);
}

function renderFullscreenIconSvg(active: boolean): string {
  return active
    ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/></svg>`
    : `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>`;
}

function renderBrowserFullscreenButton(id: string): string {
  if (!canToggleBrowserFullscreen()) return '';
  const active = isBrowserFullscreen();
  const label = active ? 'Exit fullscreen' : 'Enter fullscreen';
  return `<button
    type="button"
    id="${id}"
    class="icon-btn ${active ? 'active' : ''}"
    data-fullscreen-toggle="true"
    title="${label}"
    aria-label="${label}"
    aria-pressed="${active}"
  >${renderFullscreenIconSvg(active)}</button>`;
}

function syncFullscreenButtons(): void {
  const active = isBrowserFullscreen();
  const label = active ? 'Exit fullscreen' : 'Enter fullscreen';
  document.querySelectorAll<HTMLButtonElement>('[data-fullscreen-toggle="true"]').forEach((btn) => {
    btn.classList.toggle('active', active);
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-pressed', String(active));
    btn.innerHTML = renderFullscreenIconSvg(active);
  });
}

async function toggleBrowserFullscreen(): Promise<void> {
  if (!canToggleBrowserFullscreen()) return;
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    }
  } catch {
    // Ignore browser rejection (e.g. unsupported navigationUI or blocked gesture)
  } finally {
    syncFullscreenButtons();
  }
}

document.addEventListener('fullscreenchange', syncFullscreenButtons);

function buildEditorPaneHtml(activeNote: Note | null): string {
  if (!activeNote) {
    const hasNotes = state.notes.length > 0;
    const shortcutLabel = getNewNoteShortcutLabel();
    return `
      <div class="editor-toolbar">
        <div class="editor-path">
          <button type="button" class="icon-btn mobile-back-btn" id="mobile-to-list" aria-label="Back to notes">&lsaquo; Notes</button>
          <span class="pane-toggle-group">
            <button
              type="button"
              id="toggle-sidebar-btn"
              class="icon-btn ${!state.hideSidebar ? 'active' : ''}"
              title="Toggle Tags Sidebar (Cmd/Ctrl+Shift+\\)"
              aria-label="Toggle tags sidebar"
              aria-pressed="${!state.hideSidebar}"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
            </button>
            <button
              type="button"
              id="toggle-focus-btn"
              class="icon-btn ${state.hideSidebar && state.hideList ? 'active' : ''}"
              title="Focus Mode — Hide Sidebars (Cmd/Ctrl+\\)"
              aria-label="Toggle focus mode"
              aria-pressed="${state.hideSidebar && state.hideList}"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
            </button>
            ${renderBrowserFullscreenButton('editor-fullscreen-btn')}
          </span>
        </div>
        <div class="editor-toolbar-right">
          ${
            isTauri()
              ? `<button
            type="button"
            id="toggle-ai-btn"
            class="icon-btn ${state.showAiPane ? 'active' : ''}"
            title="Toggle Local AI Assistant (Cmd/Ctrl+Shift+A)"
            aria-label="Toggle Local AI assistant"
            aria-pressed="${state.showAiPane}"
          >
            <span style="font-size: 14px; line-height: 1;" aria-hidden="true">✦</span>
          </button>`
              : ''
          }
        </div>
      </div>
      <div class="empty-state editor-empty-state">
        <div class="empty-state-content">
          <div class="empty-state-app-icon" aria-hidden="true">𖠅</div>
          <h2>${hasNotes ? 'No note selected' : 'No notes yet'}</h2>
          <p>${
            hasNotes
              ? `Select a note from the list, or press ${shortcutLabel} to create a new one`
              : `Press ${shortcutLabel} to create your first note`
          }</p>
        </div>
      </div>
    `;
  }

  const activeIsCanvas = isCanvasFile(activeNote.name);
  const activeIsCsv = isCsvFile(activeNote.name);
  const activePinned = state.pinnedNotes.has(activeNote.pathLower);
  const activeStarred = state.starredNotes.has(activeNote.pathLower);
  const canBack = canGoBack();
  const canForward = canGoForward();
  const mac = isApplePlatform();
  const refreshTitle = state.syncing ? 'Refreshing…' : getRefreshTooltip();

  return `
    <div class="editor-toolbar">
      <div class="editor-path">
        <button type="button" class="icon-btn mobile-back-btn" id="mobile-to-list" aria-label="Back to notes">&lsaquo; Notes</button>
        <span class="pane-toggle-group">
          <button
            type="button"
            id="toggle-sidebar-btn"
            class="icon-btn ${!state.hideSidebar ? 'active' : ''}"
            title="Toggle Tags Sidebar (Cmd/Ctrl+Shift+\\)"
            aria-label="Toggle tags sidebar"
            aria-pressed="${!state.hideSidebar}"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
          </button>
          <button
            type="button"
            id="toggle-focus-btn"
            class="icon-btn ${state.hideSidebar && state.hideList ? 'active' : ''}"
            title="Focus Mode — Hide Sidebars (Cmd/Ctrl+\\)"
            aria-label="Toggle focus mode"
            aria-pressed="${state.hideSidebar && state.hideList}"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
          </button>
          ${renderBrowserFullscreenButton('editor-fullscreen-btn')}
        </span>
        <span class="nav-history-group" role="group" aria-label="Note history">
          <button
            type="button"
            id="nav-back-btn"
            class="icon-btn"
            title="Back (${mac ? '⌘[' : 'Alt+←'})"
            aria-label="Go back"
            aria-disabled="${!canBack}"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
          </button>
          <button
            type="button"
            id="nav-forward-btn"
            class="icon-btn"
            title="Forward (${mac ? '⌘]' : 'Alt+→'})"
            aria-label="Go forward"
            aria-disabled="${!canForward}"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
          </button>
        </span>
        <button
          type="button"
          id="editor-refresh-btn"
          class="icon-btn editor-refresh-btn ${state.syncing ? 'is-syncing' : ''}"
          title="${escapeHtml(refreshTitle)}"
          aria-label="${escapeHtml(refreshTitle)}"
          aria-busy="${state.syncing}"
        >
          ${renderRefreshIconSvg(14)}
        </button>
        <span id="primary-editor-filename" class="editor-filename" title="${escapeHtml(activeNote.pathDisplay)}">${escapeHtml(activeNote.name)}</span>
      </div>
      <div class="editor-toolbar-right">
        <span id="save-badge" class="save-badge" data-state="${state.saveState}"></span>
        <div class="segmented" role="group" aria-label="Editor view mode">
          ${
            activeIsCanvas
              ? `
            <button type="button" data-editor-mode="live" class="${state.editorMode !== 'source' ? 'active' : ''}">Canvas</button>
            <button type="button" data-editor-mode="source" class="${state.editorMode === 'source' ? 'active' : ''}">JSON</button>
          `
              : activeIsCsv
                ? `
            <button type="button" data-editor-mode="live" class="${state.editorMode !== 'source' ? 'active' : ''}">Sheet</button>
            <button type="button" data-editor-mode="source" class="${state.editorMode === 'source' ? 'active' : ''}">CSV</button>
          `
                : `
            <button type="button" data-editor-mode="live" class="${state.editorMode === 'live' ? 'active' : ''}">Live</button>
            <button type="button" data-editor-mode="source" class="${state.editorMode === 'source' ? 'active' : ''}">Source</button>
            <button type="button" data-editor-mode="preview" class="${state.editorMode === 'preview' ? 'active' : ''}">Read</button>
          `
          }
        </div>
        <button
          type="button"
          id="find-in-note-btn"
          class="icon-btn"
          title="Find in Note (Cmd/Ctrl+F)"
          aria-label="Find in note"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        </button>
        ${
          isTauri()
            ? `<button
          type="button"
          id="toggle-ai-btn"
          class="icon-btn ${state.showAiPane ? 'active' : ''}"
          title="Toggle Local AI Assistant (Cmd/Ctrl+Shift+A)"
          aria-label="Toggle Local AI assistant"
          aria-pressed="${state.showAiPane}"
        >
          <span style="font-size: 14px; line-height: 1;" aria-hidden="true">✦</span>
        </button>`
            : ''
        }
        <button type="button" id="save-now-btn" class="icon-btn save-action-btn" title="${
          state.mode === 'local' && !state.localWritable
            ? `Download edited ${activeIsCanvas ? '.canvas' : activeIsCsv ? '.csv' : isTextFile(activeNote.name) ? '.txt' : '.md'} file`
            : 'Save (Cmd/Ctrl+S)'
        }">${state.mode === 'local' && !state.localWritable ? (activeIsCanvas ? 'Download .canvas' : activeIsCsv ? 'Download .csv' : isTextFile(activeNote.name) ? 'Download .txt' : 'Download .md') : 'Save'}</button>
        <button
          type="button"
          id="pin-note-btn"
          class="icon-btn ${activePinned ? 'active' : ''}"
          title="${activePinned ? 'Unpin note' : 'Pin note to top'}"
          aria-label="${activePinned ? 'Unpin note' : 'Pin note'}"
          aria-pressed="${activePinned}"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="${activePinned ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3l5 5-4 4 1 6-5-5-6 6-1-1 6-6-5-5 6 1 4-4z"/></svg>
        </button>
        <button
          type="button"
          id="star-note-btn"
          class="icon-btn ${activeStarred ? 'starred-active' : ''}"
          title="${activeStarred ? 'Remove star' : 'Star note'}"
          aria-label="${activeStarred ? 'Remove star' : 'Star note'}"
          aria-pressed="${activeStarred}"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="${activeStarred ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
        </button>
        <button type="button" id="delete-note-btn" class="icon-btn" title="Delete note" aria-label="Delete note">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
        </button>
      </div>
    </div>

    ${activeIsCanvas || activeIsCsv ? '' : buildInNoteFindBarHtml()}

    <div id="note-breadcrumbs" class="note-breadcrumbs" hidden></div>
    <div id="project-summary-container" hidden></div>

    <div class="editor-body ${activeIsCanvas && state.editorMode !== 'source' ? 'is-canvas' : activeIsCsv && state.editorMode !== 'source' ? 'is-csv' : ''}" data-mode="${state.editorMode}">
      ${
        activeIsCanvas && state.editorMode !== 'source'
          ? `<div id="canvas-editor-host" class="canvas-editor-host"></div>`
          : activeIsCsv && state.editorMode !== 'source'
            ? `<div id="csv-editor-host" class="csv-editor-host"></div>`
            : state.editorMode !== 'preview'
              ? `<div id="bear-editor-host" class="bear-editor-host"></div>`
              : `<div class="read-layout">
                   <div class="preview-pane"><article id="markdown-preview" class="markdown-body"></article></div>
                   <aside id="read-toc" class="read-toc" hidden></aside>
                 </div>`
      }
    </div>

    <div id="note-inside-container" class="note-inside-container"></div>

    <div id="backlinks-container" hidden></div>

    <div class="editor-footer">
      <div id="editor-tags" class="editor-tags"></div>
      <div id="editor-stats"></div>
    </div>
  `;
}

function wireEditorPane(activeNote: Note | null): void {
  document.getElementById('empty-new-note-btn')?.addEventListener('click', openNewNoteDialog);
  document.getElementById('mobile-to-list')?.addEventListener('click', () => {
    state.mobilePane = 'list';
    const ws = appRoot.querySelector<HTMLElement>('.workspace');
    if (ws) ws.dataset.mobilePane = 'list';
  });
  document.getElementById('toggle-focus-btn')?.addEventListener('click', toggleFocusMode);
  document.getElementById('editor-fullscreen-btn')?.addEventListener('click', () => {
    void toggleBrowserFullscreen();
  });
  document.getElementById('toggle-sidebar-btn')?.addEventListener('click', toggleSidebarPane);
  document.getElementById('toggle-ai-btn')?.addEventListener('click', () => {
    toggleAiPane();
  });

  if (!activeNote) return;
  const activeIsCanvas = isCanvasFile(activeNote.name);
  const activeIsCsv = isCsvFile(activeNote.name);

  updateSaveBadge();
  renderNoteBreadcrumbs(activeNote);
  renderProjectSummaryStrip(activeNote);
  renderNoteInsidePanel(activeNote);
  renderEditorFooterTags(activeNote);
  renderBacklinksPanel(activeNote);

  document.getElementById('nav-back-btn')?.addEventListener('click', () => {
    if (!canGoBack()) return;
    void navigateNoteHistory(-1);
  });
  document.getElementById('nav-forward-btn')?.addEventListener('click', () => {
    if (!canGoForward()) return;
    void navigateNoteHistory(1);
  });
  document.getElementById('editor-refresh-btn')?.addEventListener('click', () => {
    refreshWorkspaceNotes();
  });
  document.getElementById('find-in-note-btn')?.addEventListener('click', () => {
    if (inNoteFind.open) {
      inNoteFind.closeFind(true);
    } else {
      inNoteFind.openFind();
    }
  });

  for (const modeBtn of appRoot.querySelectorAll<HTMLButtonElement>('[data-editor-mode]')) {
    modeBtn.addEventListener('click', () => {
      const nextMode = modeBtn.dataset.editorMode as EditorMode;
      const prevMode = state.editorMode;
      state.editorMode = nextMode;
      localStorage.setItem(EDITOR_MODE_KEY, state.editorMode);

      // If switching between live and source while BearEditor is mounted on a Markdown note, reconfigure in place
      if (!activeIsCanvas && !activeIsCsv && bearEditor && prevMode !== 'preview' && nextMode !== 'preview') {
        bearEditor.setLiveMode(nextMode === 'live');
        for (const b of appRoot.querySelectorAll<HTMLButtonElement>('[data-editor-mode]')) {
          b.classList.toggle('active', b.dataset.editorMode === nextMode);
        }
      } else {
        renderEditorPaneOnly();
      }
    });
  }

  document.getElementById('save-now-btn')?.addEventListener('click', () => {
    if (state.mode === 'local' && !state.localWritable) {
      downloadNoteAsFile(getSelectedNote() ?? activeNote);
    } else {
      void saveCurrentNote(false);
    }
  });
  document.getElementById('pin-note-btn')?.addEventListener('click', () => {
    const currentPath = state.selectedNotePath ?? activeNote.pathLower;
    if (state.pinnedNotes.has(currentPath)) {
      state.pinnedNotes.delete(currentPath);
    } else {
      state.pinnedNotes.add(currentPath);
    }
    saveStringSet(PINNED_NOTES_KEY, state.pinnedNotes);
    const pinned = state.pinnedNotes.has(currentPath);
    const btn = document.getElementById('pin-note-btn');
    if (btn) {
      btn.classList.toggle('active', pinned);
      btn.setAttribute('aria-pressed', String(pinned));
      btn.setAttribute('title', pinned ? 'Unpin note' : 'Pin note to top');
      btn.setAttribute('aria-label', pinned ? 'Unpin note' : 'Pin note');
      btn.querySelector('svg')?.setAttribute('fill', pinned ? 'currentColor' : 'none');
    }
    renderNoteListOnly();
  });
  document.getElementById('star-note-btn')?.addEventListener('click', () => {
    const currentPath = state.selectedNotePath ?? activeNote.pathLower;
    if (state.starredNotes.has(currentPath)) {
      state.starredNotes.delete(currentPath);
    } else {
      state.starredNotes.add(currentPath);
    }
    saveStringSet(STARRED_NOTES_KEY, state.starredNotes);
    const starred = state.starredNotes.has(currentPath);
    const btn = document.getElementById('star-note-btn');
    if (btn) {
      btn.classList.toggle('starred-active', starred);
      btn.setAttribute('aria-pressed', String(starred));
      btn.setAttribute('title', starred ? 'Remove star' : 'Star note');
      btn.setAttribute('aria-label', starred ? 'Remove star' : 'Star note');
      btn.querySelector('svg')?.setAttribute('fill', starred ? 'currentColor' : 'none');
    }
    renderSidebarOnly();
    renderNoteListOnly();
  });
  document.getElementById('delete-note-btn')?.addEventListener('click', () => {
    void openDeleteDialog();
  });

  const getActivePathDisplay = () => getSelectedNote()?.pathDisplay ?? activeNote.pathDisplay;
  const resolveImg =
    state.mode === 'dropbox'
      ? (src: string) => resolveDropboxImageUrl(src, getActivePathDisplay())
      : state.mode === 'gdrive'
        ? (src: string) => resolveDriveImageUrl(src, getActivePathDisplay())
        : state.mode === 'local'
          ? (src: string) => resolveLocalImageUrl(src, getActivePathDisplay())
          : undefined;

  const canvasHost = document.getElementById('canvas-editor-host');
  if (canvasHost && activeIsCanvas) {
    canvasEditor = new CanvasEditor({
      parent: canvasHost,
      doc: activeNote.content,
      editable: true,
      onChange: (val) => {
        const liveNote = applyNoteEdit(state.selectedNotePath ?? activeNote.pathLower, val);
        if (!liveNote) return;

        scheduleAutosave();
        scheduleEditUiSync(liveNote.pathLower);
      },
      onWikilinkClick: (target) => {
        void openOrCreateWikilink(target);
      },
      resolveFileNote: (filePath) => noteIndex.resolveWikilink(filePath),
      resolveImageUrl: resolveImg,
      listVaultFiles: () => state.notes,
    });
  }

  const csvHost = document.getElementById('csv-editor-host');
  if (csvHost && activeIsCsv) {
    csvEditor = new CsvEditor({
      parent: csvHost,
      doc: activeNote.content,
      fileKey: activeNote.pathLower,
      editable: true,
      onChange: (val) => {
        const liveNote = applyNoteEdit(state.selectedNotePath ?? activeNote.pathLower, val);
        if (!liveNote) return;

        scheduleAutosave();
        scheduleEditUiSync(liveNote.pathLower);
        if (state.secondaryNotePath === liveNote.pathLower) {
          if (sideCsvEditor && state.secondaryEditorMode !== 'source') {
            sideCsvEditor.setDoc(val);
          } else if (sideBearEditor && state.secondaryEditorMode === 'source') {
            sideBearEditor.setDoc(val);
          }
        }
      },
    });
  }

  const editorHost = document.getElementById('bear-editor-host');
  if (editorHost) {
    bearEditor = new BearEditor({
      parent: editorHost,
      doc: activeNote.content,
      liveMode: !activeIsCanvas && !activeIsCsv && state.editorMode === 'live',
      onChange: (val) => {
        const liveNote = applyNoteEdit(state.selectedNotePath ?? activeNote.pathLower, val);
        if (!liveNote) return;

        scheduleAutosave();
        scheduleEditUiSync(liveNote.pathLower);
        if (state.secondaryNotePath === liveNote.pathLower) {
          if (sideCsvEditor && activeIsCsv && state.secondaryEditorMode !== 'source') {
            sideCsvEditor.setDoc(val);
          } else if (sideBearEditor && state.secondaryEditorMode !== 'preview' && !activeIsCanvas) {
            sideBearEditor.setDoc(val);
          } else if (state.secondaryEditorMode === 'preview' && !activeIsCanvas && !activeIsCsv) {
            void updateSidePreview(val);
          }
        }
      },
      onTagClick: (tag) => {
        const parts = tag.toLowerCase().split('/');
        let acc = '';
        for (let i = 0; i < parts.length - 1; i++) {
          acc = acc ? `${acc}/${parts[i]}` : parts[i];
          state.expandedTags.add(acc);
        }
        saveExpandedTags(state.expandedTags);
        applyFilter({ kind: 'tag', tag });
      },
      onWikilinkClick: (target) => {
        void openOrCreateWikilink(target);
      },
      resolveImageUrl: resolveImg,
    });
  }

  if (!activeIsCanvas && !activeIsCsv && state.editorMode === 'preview') {
    void updatePreview(activeNote.content);
  }

  if (!activeIsCanvas && !activeIsCsv) {
    inNoteFind.bindDomAndRefresh();
  }
  if (state.showAiPane) {
    aiPanel.renderPane();
  }
}

function buildSideEditorPaneHtml(sideNote: Note): string {
  const sideIsCanvas = isCanvasFile(sideNote.name);
  const sideIsCsv = isCsvFile(sideNote.name);
  const mode = state.secondaryEditorMode;

  return `
    <div class="editor-toolbar side-editor-toolbar">
      <div class="editor-path">
        <span id="side-editor-filename" class="editor-filename" title="${escapeHtml(sideNote.pathDisplay)}">${escapeHtml(sideNote.name)}</span>
      </div>
      <div class="editor-toolbar-right">
        <span id="side-save-badge" class="save-badge" data-state="${state.secondarySaveState}"></span>
        <div class="segmented" role="group" aria-label="Side note view mode">
          ${
            sideIsCanvas
              ? `
            <button type="button" data-side-editor-mode="live" class="${mode !== 'source' ? 'active' : ''}">Canvas</button>
            <button type="button" data-side-editor-mode="source" class="${mode === 'source' ? 'active' : ''}">JSON</button>
          `
              : sideIsCsv
                ? `
            <button type="button" data-side-editor-mode="live" class="${mode !== 'source' ? 'active' : ''}">Sheet</button>
            <button type="button" data-side-editor-mode="source" class="${mode === 'source' ? 'active' : ''}">CSV</button>
          `
                : `
            <button type="button" data-side-editor-mode="live" class="${mode === 'live' ? 'active' : ''}">Live</button>
            <button type="button" data-side-editor-mode="source" class="${mode === 'source' ? 'active' : ''}">Source</button>
            <button type="button" data-side-editor-mode="preview" class="${mode === 'preview' ? 'active' : ''}">Read</button>
          `
          }
        </div>
        <button
          type="button"
          id="side-swap-btn"
          class="icon-btn"
          title="Swap left and right notes"
          aria-label="Swap left and right notes"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>
        </button>
        <button
          type="button"
          id="side-close-btn"
          class="icon-btn"
          title="Close side-by-side view"
          aria-label="Close side-by-side view"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
    </div>

    <div class="editor-body side-editor-body ${sideIsCanvas && mode !== 'source' ? 'is-canvas' : sideIsCsv && mode !== 'source' ? 'is-csv' : ''}" data-mode="${mode}">
      ${
        sideIsCanvas && mode !== 'source'
          ? `<div id="side-canvas-editor-host" class="canvas-editor-host"></div>`
          : sideIsCsv && mode !== 'source'
            ? `<div id="side-csv-editor-host" class="csv-editor-host"></div>`
            : mode !== 'preview'
              ? `<div id="side-bear-editor-host" class="bear-editor-host"></div>`
              : `<div class="read-layout side-read-layout">
                   <div class="preview-pane"><article id="side-markdown-preview" class="markdown-body"></article></div>
                 </div>`
      }
    </div>

    <div class="editor-footer side-editor-footer">
      <div id="side-editor-tags" class="editor-tags"></div>
      <div id="side-editor-stats"></div>
    </div>
  `;
}

function wireSideEditorPane(sideNote: Note): void {
  const sideIsCanvas = isCanvasFile(sideNote.name);
  const sideIsCsv = isCsvFile(sideNote.name);
  updateSideSaveBadge();
  renderSideEditorFooterTags(sideNote);

  document.getElementById('side-swap-btn')?.addEventListener('click', () => {
    void swapSplitNotes();
  });
  document.getElementById('side-close-btn')?.addEventListener('click', () => {
    void closeSideNote();
  });

  for (const modeBtn of appRoot.querySelectorAll<HTMLButtonElement>('[data-side-editor-mode]')) {
    modeBtn.addEventListener('click', () => {
      const nextMode = modeBtn.dataset.sideEditorMode as EditorMode;
      const prevMode = state.secondaryEditorMode;
      state.secondaryEditorMode = nextMode;
      try {
        localStorage.setItem(SIDE_EDITOR_MODE_KEY, nextMode);
      } catch {
        // ignore
      }

      if (!sideIsCanvas && !sideIsCsv && sideBearEditor && prevMode !== 'preview' && nextMode !== 'preview') {
        sideBearEditor.setLiveMode(nextMode === 'live');
        for (const b of appRoot.querySelectorAll<HTMLButtonElement>('[data-side-editor-mode]')) {
          b.classList.toggle('active', b.dataset.sideEditorMode === nextMode);
        }
      } else {
        renderEditorPaneOnly();
      }
    });
  }

  const getSidePathDisplay = () => getSecondaryNote()?.pathDisplay ?? sideNote.pathDisplay;
  const resolveSideImg =
    state.mode === 'dropbox'
      ? (src: string) => resolveDropboxImageUrl(src, getSidePathDisplay())
      : state.mode === 'gdrive'
        ? (src: string) => resolveDriveImageUrl(src, getSidePathDisplay())
        : state.mode === 'local'
          ? (src: string) => resolveLocalImageUrl(src, getSidePathDisplay())
          : undefined;

  const handleSideChange = (val: string) => {
    const liveNote = applyNoteEdit(state.secondaryNotePath ?? sideNote.pathLower, val);
    if (!liveNote) return;

    if (state.selectedNotePath === liveNote.pathLower) {
      scheduleAutosave();
      if (csvEditor && sideIsCsv && state.editorMode !== 'source') {
        csvEditor.setDoc(val);
      } else if (bearEditor && state.editorMode !== 'preview' && !sideIsCanvas) {
        bearEditor.setDoc(val);
      } else if (state.editorMode === 'preview' && !sideIsCanvas && !sideIsCsv) {
        void updatePreview(val);
      }
    } else {
      scheduleSideAutosave();
    }
    scheduleEditUiSync(liveNote.pathLower);
  };

  const canvasHost = document.getElementById('side-canvas-editor-host');
  if (canvasHost && sideIsCanvas) {
    sideCanvasEditor = new CanvasEditor({
      parent: canvasHost,
      doc: sideNote.content,
      editable: true,
      onChange: handleSideChange,
      onWikilinkClick: (target) => {
        void openOrCreateWikilinkInSide(target);
      },
      resolveFileNote: (filePath) => noteIndex.resolveWikilink(filePath),
      resolveImageUrl: resolveSideImg,
      listVaultFiles: () => state.notes,
    });
  }

  const sideCsvHost = document.getElementById('side-csv-editor-host');
  if (sideCsvHost && sideIsCsv) {
    sideCsvEditor = new CsvEditor({
      parent: sideCsvHost,
      doc: sideNote.content,
      fileKey: sideNote.pathLower,
      editable: true,
      onChange: handleSideChange,
    });
  }

  const editorHost = document.getElementById('side-bear-editor-host');
  if (editorHost) {
    sideBearEditor = new BearEditor({
      parent: editorHost,
      doc: sideNote.content,
      liveMode: !sideIsCanvas && !sideIsCsv && state.secondaryEditorMode === 'live',
      onChange: handleSideChange,
      onTagClick: (tag) => {
        const parts = tag.toLowerCase().split('/');
        let acc = '';
        for (let i = 0; i < parts.length - 1; i++) {
          acc = acc ? `${acc}/${parts[i]}` : parts[i];
          state.expandedTags.add(acc);
        }
        saveExpandedTags(state.expandedTags);
        applyFilter({ kind: 'tag', tag });
      },
      onWikilinkClick: (target) => {
        void openOrCreateWikilinkInSide(target);
      },
      resolveImageUrl: resolveSideImg,
    });
  }

  if (!sideIsCanvas && !sideIsCsv && state.secondaryEditorMode === 'preview') {
    void updateSidePreview(sideNote.content);
  }
}

function wireSplitResizer(): void {
  const container = document.getElementById('split-editor-container');
  const resizer = document.getElementById('split-resizer');
  if (!container || !resizer) return;

  const applyRatio = (ratio: number) => {
    const clamped = Math.min(0.75, Math.max(0.25, ratio));
    state.splitRatio = clamped;
    container.style.setProperty('--split-left', `${(clamped * 100).toFixed(2)}%`);
    try {
      localStorage.setItem(SPLIT_RATIO_KEY, clamped.toFixed(4));
    } catch {
      // ignore
    }
  };

  resizer.addEventListener('dblclick', () => {
    applyRatio(0.5);
  });

  resizer.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      applyRatio(state.splitRatio - 0.05);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      applyRatio(state.splitRatio + 0.05);
    } else if (e.key === 'Home') {
      e.preventDefault();
      applyRatio(0.5);
    }
  });

  resizer.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    resizer.setPointerCapture(e.pointerId);
    container.classList.add('is-resizing');

    const onMove = (ev: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      applyRatio((ev.clientX - rect.left) / rect.width);
    };

    const onUp = () => {
      container.classList.remove('is-resizing');
      resizer.removeEventListener('pointermove', onMove);
      resizer.removeEventListener('pointerup', onUp);
      resizer.removeEventListener('pointercancel', onUp);
    };

    resizer.addEventListener('pointermove', onMove);
    resizer.addEventListener('pointerup', onUp);
    resizer.addEventListener('pointercancel', onUp);
  });
}

function wireCalendarDayTasksSection(sectionEl: HTMLElement, dateIso: string): void {
  const addBtn = sectionEl.querySelector<HTMLButtonElement>('#cal-day-add-task-btn');
  const form = sectionEl.querySelector<HTMLFormElement>('#cal-day-add-task-form');
  const input = sectionEl.querySelector<HTMLInputElement>('#cal-day-new-task-input');
  const cancelBtn = sectionEl.querySelector<HTMLButtonElement>('#cal-day-add-task-cancel');
  const emptyRow = sectionEl.querySelector<HTMLElement>('#cal-day-tasks-empty-row');
  const footerWrap = sectionEl.querySelector<HTMLElement>('.cal-day-tasks-footer');

  const closeForm = (restoreFocus = false) => {
    if (!form) return;
    form.hidden = true;
    if (input) input.value = '';
    if (emptyRow) emptyRow.hidden = false;
    if (footerWrap) footerWrap.hidden = false;
    if (restoreFocus) addBtn?.focus();
  };

  addBtn?.addEventListener('click', () => {
    if (!form) return;
    if (emptyRow) emptyRow.hidden = true;
    if (footerWrap) footerWrap.hidden = true;
    form.hidden = false;
    input?.focus();
  });

  cancelBtn?.addEventListener('click', () => closeForm(true));

  input?.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeForm(true);
    }
  });

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input?.value.trim() ?? '';
    if (!text) {
      input?.focus();
      return;
    }
    if (input) input.value = '';
    void addTaskForDate(dateIso, text);
  });
}

function wireCalendarDayScheduleSection(sectionEl: HTMLElement, dateIso: string): void {
  const addBtn = sectionEl.querySelector<HTMLButtonElement>('#cal-day-add-block-btn');
  const form = sectionEl.querySelector<HTMLFormElement>('#cal-day-add-block-form');
  const startInput = sectionEl.querySelector<HTMLInputElement>('#cal-day-block-start');
  const endInput = sectionEl.querySelector<HTMLInputElement>('#cal-day-block-end');
  const titleInput = sectionEl.querySelector<HTMLInputElement>('#cal-day-block-title');
  const cancelBtn = sectionEl.querySelector<HTMLButtonElement>('#cal-day-add-block-cancel');
  const errorEl = sectionEl.querySelector<HTMLElement>('#cal-day-block-error');

  const showErr = (msg: string | null) => {
    if (!errorEl) return;
    errorEl.hidden = !msg;
    errorEl.textContent = msg ?? '';
  };

  const openForm = (prefillHour?: number) => {
    if (!form) return;
    showErr(null);
    if (typeof prefillHour === 'number' && startInput && endInput) {
      const startMin = Math.max(0, Math.min(23, prefillHour)) * 60;
      const endMin = prefillHour >= 23 ? 23 * 60 + 59 : (prefillHour + 1) * 60;
      startInput.value = formatMinutesHHMM(startMin);
      endInput.value = formatMinutesHHMM(endMin);
    }
    form.hidden = false;
    titleInput?.focus();
  };

  const closeForm = (restoreFocus = false) => {
    if (!form) return;
    form.hidden = true;
    showErr(null);
    if (titleInput) titleInput.value = '';
    if (restoreFocus) addBtn?.focus();
  };

  addBtn?.addEventListener('click', () => {
    if (form && !form.hidden) {
      closeForm(true);
    } else {
      openForm();
    }
  });

  cancelBtn?.addEventListener('click', () => closeForm(true));

  form?.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeForm(true);
    }
  });

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const startVal = startInput?.value.trim() ?? '';
    const endVal = endInput?.value.trim() ?? '';
    const titleVal = titleInput?.value.trim() ?? '';
    if (!startVal || !endVal) {
      showErr('Choose both a start and end time.');
      return;
    }
    if (endVal <= startVal) {
      showErr('End time must be after start time.');
      endInput?.focus();
      return;
    }
    if (!titleVal) {
      showErr('Enter an activity title.');
      titleInput?.focus();
      return;
    }
    const calSelect = sectionEl.querySelector<HTMLSelectElement>('#cal-day-block-calendar');
    const chosenCalId = calSelect?.value || undefined;
    closeForm(false);
    void addTimeBlockForDate(dateIso, startVal, endVal, titleVal, chosenCalId);
  });

  for (const slotBtn of sectionEl.querySelectorAll<HTMLButtonElement>('[data-cal-slot-hour]')) {
    slotBtn.addEventListener('click', () => {
      const hour = Number(slotBtn.dataset.calSlotHour);
      if (Number.isFinite(hour)) {
        openForm(hour);
      }
    });
  }

  for (const blockBtn of sectionEl.querySelectorAll<HTMLButtonElement>('[data-cal-block-path]')) {
    blockBtn.addEventListener('click', () => {
      const notePath = blockBtn.dataset.calBlockPath;
      const lineNum = Number(blockBtn.dataset.calBlockLine);
      if (!notePath) return;
      if (
        activeDailySession &&
        activeDailySession.notePathLower === notePath &&
        Number.isFinite(lineNum)
      ) {
        bearEditor?.scrollToLine(lineNum);
      } else {
        void openNoteAtLine(notePath, Number.isFinite(lineNum) ? lineNum : undefined);
      }
    });
  }

  sectionEl.querySelector('#cal-day-add-gcal-btn')?.addEventListener('click', () => {
    openGcalEventDialog(null, dateIso);
  });
}

function wireCalendarMainPane(pane: HTMLElement): void {
  calendarPaneAbortController?.abort();
  calendarPaneAbortController = new AbortController();
  const { signal } = calendarPaneAbortController;

  document.getElementById('mobile-to-list')?.addEventListener(
    'click',
    () => {
      state.mobilePane = 'list';
      const ws = appRoot.querySelector<HTMLElement>('.workspace');
      if (ws) ws.dataset.mobilePane = 'list';
    },
    { signal },
  );

  document.getElementById('cal-gcal-sync-btn')?.addEventListener(
    'click',
    () => {
      void triggerGcalSync({ force: true, allowInteractive: true });
    },
    { signal },
  );

  document.getElementById('cal-new-gcal-event-btn')?.addEventListener(
    'click',
    () => {
      openGcalEventDialog(null, state.calendarSelectedDate);
    },
    { signal },
  );

  for (const btn of pane.querySelectorAll<HTMLButtonElement>('[data-cal-view]')) {
    btn.addEventListener(
      'click',
      () => {
        const nextView = btn.dataset.calView as 'month' | 'day';
        if (nextView === state.calendarViewMode) return;
        void flushDailyInlineSave(activeDailySession).then(() => {
          state.calendarViewMode = nextView;
          renderEditorPaneOnly();
        });
      },
      { signal },
    );
  }

  for (const chk of pane.querySelectorAll<HTMLInputElement>('[data-cal-filter]')) {
    chk.addEventListener(
      'change',
      () => {
        const key = chk.dataset.calFilter as keyof CalendarFilters;
        state.calendarFilters[key] = chk.checked;
        renderNoteListOnly();
        if (state.calendarViewMode === 'day') {
          refreshCalendarDayDynamicSections(state.calendarSelectedDate);
        } else {
          renderEditorPaneOnly();
        }
      },
      { signal },
    );
  }

  const navigateDay = (nextIso: string) => {
    void flushDailyInlineSave(activeDailySession).then(() => {
      state.calendarSelectedDate = nextIso;
      const p = parsePlainDate(nextIso);
      if (p) {
        state.calendarYear = p.year;
        state.calendarMonth = p.month;
      }
      renderNoteListOnly();
      renderEditorPaneOnly();
    });
  };

  document.getElementById('cal-prev-day')?.addEventListener(
    'click',
    () => navigateDay(addDays(state.calendarSelectedDate, -1)),
    { signal },
  );

  document.getElementById('cal-next-day')?.addEventListener(
    'click',
    () => navigateDay(addDays(state.calendarSelectedDate, 1)),
    { signal },
  );

  document.getElementById('cal-day-today')?.addEventListener(
    'click',
    () => navigateDay(todayPlainDate()),
    { signal },
  );

  const dayContentEl = pane.querySelector<HTMLElement>('.cal-day-scroll');
  const monthContentEl = pane.querySelector<HTMLElement>('.cal-month-wrap');
  const activeContentEl = dayContentEl ?? monthContentEl;
  if (activeContentEl) {
    wireTaskCheckboxDelegation(activeContentEl);
  }

  if (state.calendarViewMode === 'day') {
    const dateIso = state.calendarSelectedDate;
    const tasksSection = document.getElementById('cal-day-tasks-section');
    if (tasksSection) {
      wireCalendarDayTasksSection(tasksSection, dateIso);
    }
    const scheduleSection = document.getElementById('cal-day-schedule-section');
    if (scheduleSection) {
      wireTaskCheckboxDelegation(scheduleSection);
      wireCalendarDayScheduleSection(scheduleSection, dateIso);
    }

    const editorHost = document.getElementById('cal-day-editor-host');
    if (editorHost) {
      const dailyNotes = noteIndex.getDailyNotesByDate(dateIso);
      const primaryDaily = dailyNotes[0] ?? null;
      const isToday = dateIso === todayPlainDate();
      const placeholderText = isToday
        ? 'Write a note for today...'
        : `Write a note for ${formatShortDate(dateIso)}...`;

      const session: ActiveDailyInlineSession = {
        dateIso,
        notePathLower: primaryDaily?.pathLower ?? null,
        latestContent: primaryDaily?.content ?? '',
        creatingPromise: null,
        saveTimer: null,
        uiTimer: null,
        statusClearTimer: null,
      };
      activeDailySession = session;

      const defaultRoot =
        state.mode === 'gdrive'
          ? normalizePath(state.gdriveFolderName)
          : normalizeFolderPath(state.folderPath);
      const fallbackDisplayPath = defaultRoot ? `${defaultRoot}/${dateIso}.md` : `/${dateIso}.md`;
      const resolveImg =
        state.mode === 'dropbox'
          ? (src: string) =>
              resolveDropboxImageUrl(
                src,
                noteIndex.getByPath(session.notePathLower)?.pathDisplay ?? fallbackDisplayPath,
              )
          : state.mode === 'gdrive'
            ? (src: string) =>
                resolveDriveImageUrl(
                  src,
                  noteIndex.getByPath(session.notePathLower)?.pathDisplay ?? fallbackDisplayPath,
                )
            : state.mode === 'local'
              ? (src: string) =>
                  resolveLocalImageUrl(
                    src,
                    noteIndex.getByPath(session.notePathLower)?.pathDisplay ?? fallbackDisplayPath,
                  )
              : undefined;

      bearEditor = new BearEditor({
        parent: editorHost,
        doc: primaryDaily?.content ?? '',
        liveMode: true,
        placeholder: placeholderText,
        onChange: (val) => handleDailyInlineChange(session, val),
        onTagClick: (tag) => {
          const parts = tag.toLowerCase().split('/');
          let acc = '';
          for (let i = 0; i < parts.length - 1; i++) {
            acc = acc ? `${acc}/${parts[i]}` : parts[i];
            state.expandedTags.add(acc);
          }
          saveExpandedTags(state.expandedTags);
          applyFilter({ kind: 'tag', tag });
        },
        onWikilinkClick: (target) => {
          void openOrCreateWikilink(target);
        },
        resolveImageUrl: resolveImg,
      });
    }
  }

  pane.addEventListener(
    'click',
    (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const gcalBtn = target.closest<HTMLElement>('[data-gcal-event-id]');
      if (gcalBtn) {
        const ev = findGcalEventById(gcalBtn.dataset.gcalEventId!);
        if (ev) openGcalEventDialog(ev);
        return;
      }

      const createDailyBtn = target.closest<HTMLElement>('[data-create-daily-date]');
      if (createDailyBtn) {
        void createOrOpenDailyNote(createDailyBtn.dataset.createDailyDate!);
        return;
      }

      const openDayBtn = target.closest<HTMLElement>('[data-cal-open-day]');
      if (openDayBtn) {
        const iso = openDayBtn.dataset.calOpenDay!;
        void flushDailyInlineSave(activeDailySession).then(() => {
          const p = parsePlainDate(iso);
          if (p) {
            state.calendarYear = p.year;
            state.calendarMonth = p.month;
          }
          state.calendarSelectedDate = iso;
          state.calendarViewMode = 'day';
          renderNoteListOnly();
          renderEditorPaneOnly();
        });
        return;
      }

      const cellHead = target.closest<HTMLElement>('[data-cal-select-day]');
      if (cellHead && !target.closest('button')) {
        const iso = cellHead.dataset.calSelectDay!;
        void flushDailyInlineSave(activeDailySession).then(() => {
          state.calendarSelectedDate = iso;
          state.calendarViewMode = 'day';
          renderNoteListOnly();
          renderEditorPaneOnly();
        });
      }
    },
    { signal },
  );
}

function advanceFlashcard(delta: 1 | -1): void {
  const deck = getActiveFlashcardDeck();
  if (!deck) return;
  const ordered = getOrderedCardsForDeck(deck);
  if (ordered.length === 0) return;

  // Auto-mark reviewed when moving forward after flipping the card
  const currentCard = ordered[state.flashcards.currentIndex];
  if (delta === 1 && state.flashcards.flipped && currentCard) {
    state.flashcards.reviewedIds.add(currentCard.id);
    saveStringSet(FC_REVIEWED_KEY, state.flashcards.reviewedIds);
  }

  state.flashcards.currentIndex =
    (state.flashcards.currentIndex + delta + ordered.length) % ordered.length;
  state.flashcards.flipped = false;
  renderNoteListOnly();
  renderEditorPaneOnly();
}

function flipFlashcard(): void {
  const deck = getActiveFlashcardDeck();
  if (!deck) return;
  state.flashcards.flipped = !state.flashcards.flipped;
  renderEditorPaneOnly();
}

function wireFlashcardsStudyPane(pane: HTMLElement, deck: FlashcardDeck | null, ordered: FlashcardItem[]): void {
  document.getElementById('mobile-to-list')?.addEventListener('click', () => {
    state.mobilePane = 'list';
    const ws = appRoot.querySelector<HTMLElement>('.workspace');
    if (ws) ws.dataset.mobilePane = 'list';
  });

  if (!deck || ordered.length === 0) return;
  const currentCard = ordered[Math.min(state.flashcards.currentIndex, ordered.length - 1)];

  void hydrateFlashcardMarkdown(currentCard, state.flashcards.flipped);

  document.getElementById('fc-shuffle-btn')?.addEventListener('click', () => {
    state.flashcards.shuffle = !state.flashcards.shuffle;
    state.flashcards.cardOrder = state.flashcards.shuffle
      ? shuffleIds(deck.cards.map((c) => c.id))
      : deck.cards.map((c) => c.id);
    state.flashcards.currentIndex = 0;
    state.flashcards.flipped = false;
    renderEditorPaneOnly();
  });

  document.getElementById('fc-restart-btn')?.addEventListener('click', () => {
    for (const c of deck.cards) {
      state.flashcards.reviewedIds.delete(c.id);
    }
    saveStringSet(FC_REVIEWED_KEY, state.flashcards.reviewedIds);
    state.flashcards.currentIndex = 0;
    state.flashcards.flipped = false;
    if (state.flashcards.shuffle) {
      state.flashcards.cardOrder = shuffleIds(deck.cards.map((c) => c.id));
    }
    renderNoteListOnly();
    renderEditorPaneOnly();
  });

  document.getElementById('fc-card-surface')?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a')) return;
    flipFlashcard();
  });

  document.getElementById('fc-flip-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    flipFlashcard();
  });

  document.getElementById('fc-prev-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    advanceFlashcard(-1);
  });

  document.getElementById('fc-next-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    advanceFlashcard(1);
  });

  document.getElementById('fc-toggle-reviewed-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (state.flashcards.reviewedIds.has(currentCard.id)) {
      state.flashcards.reviewedIds.delete(currentCard.id);
    } else {
      state.flashcards.reviewedIds.add(currentCard.id);
    }
    saveStringSet(FC_REVIEWED_KEY, state.flashcards.reviewedIds);
    renderNoteListOnly();
    renderEditorPaneOnly();
  });

  for (const seg of pane.querySelectorAll<HTMLButtonElement>('[data-fc-jump]')) {
    seg.addEventListener('click', () => {
      state.flashcards.currentIndex = Number(seg.dataset.fcJump) || 0;
      state.flashcards.flipped = false;
      renderEditorPaneOnly();
    });
  }

  for (const editBtn of pane.querySelectorAll<HTMLElement>('[data-open-note-path]')) {
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const notePath = editBtn.dataset.openNotePath!;
      const lineNum = Number(editBtn.dataset.openNoteLine);
      void openNoteAtLine(notePath, Number.isFinite(lineNum) ? lineNum : undefined);
    });
  }
}

function renderEditorPaneOnly(): void {
  const pane = document.getElementById('editor-pane');
  if (!pane) {
    renderWorkspace();
    return;
  }
  calendarPaneAbortController?.abort();
  calendarPaneAbortController = null;
  clearDailySessionTimers(activeDailySession);
  activeDailySession = null;
  if (bearEditor) {
    bearEditor.destroy();
    bearEditor = null;
  }
  if (canvasEditor) {
    canvasEditor.destroy();
    canvasEditor = null;
  }
  if (csvEditor) {
    csvEditor.destroy();
    csvEditor = null;
  }
  if (sideBearEditor) {
    sideBearEditor.destroy();
    sideBearEditor = null;
  }
  if (sideCanvasEditor) {
    sideCanvasEditor.destroy();
    sideCanvasEditor = null;
  }
  if (sideCsvEditor) {
    sideCsvEditor.destroy();
    sideCsvEditor = null;
  }

  if (state.filter.kind === 'calendar') {
    pane.classList.remove('is-split');
    pane.innerHTML = buildCalendarMainHtml(getCalendarContext());
    wireCalendarMainPane(pane);
    return;
  }

  if (state.filter.kind === 'flashcards') {
    pane.classList.remove('is-split');
    const deck = getActiveFlashcardDeck();
    const ordered = deck ? getOrderedCardsForDeck(deck) : [];
    pane.innerHTML = buildFlashcardsStudyHtml(deck, ordered, state.flashcards);
    wireFlashcardsStudyPane(pane, deck, ordered);
    return;
  }

  const activeNote = getSelectedNote();
  const sideNote = getSecondaryNote();
  if (activeNote && sideNote) {
    pane.classList.add('is-split');
    const leftPct = (Math.min(0.75, Math.max(0.25, state.splitRatio)) * 100).toFixed(2);
    pane.innerHTML = `
      <div class="split-editor-container" id="split-editor-container" style="--split-left: ${leftPct}%;">
        <div class="editor-column primary-editor-column">
          ${buildEditorPaneHtml(activeNote)}
        </div>
        <div
          id="split-resizer"
          class="split-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize side-by-side notes"
          tabindex="0"
          title="Drag to resize · Double-click to reset"
        ></div>
        <div class="editor-column secondary-editor-column">
          ${buildSideEditorPaneHtml(sideNote)}
        </div>
      </div>
    `;
    wireEditorPane(activeNote);
    wireSideEditorPane(sideNote);
    wireSplitResizer();
    return;
  }

  pane.classList.remove('is-split');
  pane.innerHTML = buildEditorPaneHtml(activeNote);
  wireEditorPane(activeNote);
}

function wireSidebarPaneResizer(): void {
  const ws = appRoot.querySelector<HTMLElement>('.workspace');
  const sidebarPane = ws?.querySelector<HTMLElement>('.sidebar-pane');
  const resizer = document.getElementById('sidebar-pane-resizer');
  if (!ws || !sidebarPane || !resizer) return;

  const applyWidth = (px: number) => {
    const maxAllowed = Math.min(
      MAX_SIDEBAR_WIDTH,
      Math.max(MIN_SIDEBAR_WIDTH, Math.floor(window.innerWidth * 0.36)),
    );
    const clamped = Math.round(Math.min(maxAllowed, Math.max(MIN_SIDEBAR_WIDTH, px)));
    state.sidebarWidth = clamped;
    ws.style.setProperty('--sidebar-width-pref', `${clamped}px`);
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(clamped));
    } catch {
      // ignore
    }
  };

  resizer.addEventListener('dblclick', () => {
    applyWidth(DEFAULT_SIDEBAR_WIDTH);
  });

  resizer.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      applyWidth(state.sidebarWidth - 16);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      applyWidth(state.sidebarWidth + 16);
    } else if (e.key === 'Home') {
      e.preventDefault();
      applyWidth(DEFAULT_SIDEBAR_WIDTH);
    }
  });

  resizer.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    resizer.setPointerCapture(e.pointerId);
    ws.classList.add('is-resizing-sidebar');

    const onMove = (ev: PointerEvent) => {
      const sidebarRect = sidebarPane.getBoundingClientRect();
      applyWidth(ev.clientX - sidebarRect.left);
    };

    const onUp = () => {
      ws.classList.remove('is-resizing-sidebar');
      resizer.removeEventListener('pointermove', onMove);
      resizer.removeEventListener('pointerup', onUp);
      resizer.removeEventListener('pointercancel', onUp);
    };

    resizer.addEventListener('pointermove', onMove);
    resizer.addEventListener('pointerup', onUp);
    resizer.addEventListener('pointercancel', onUp);
  });
}

function wireListPaneResizer(): void {
  const ws = appRoot.querySelector<HTMLElement>('.workspace');
  const listPane = document.getElementById('list-pane');
  const resizer = document.getElementById('list-pane-resizer');
  if (!ws || !listPane || !resizer) return;

  const applyWidth = (px: number) => {
    const maxAllowed = Math.min(MAX_LIST_PANE_WIDTH, Math.max(MIN_LIST_PANE_WIDTH, Math.floor(window.innerWidth * 0.48)));
    const clamped = Math.round(Math.min(maxAllowed, Math.max(MIN_LIST_PANE_WIDTH, px)));
    state.listPaneWidth = clamped;
    ws.style.setProperty('--list-pane-width', `${clamped}px`);
    try {
      localStorage.setItem(LIST_PANE_WIDTH_KEY, String(clamped));
    } catch {
      // ignore
    }
  };

  resizer.addEventListener('dblclick', () => {
    applyWidth(DEFAULT_LIST_PANE_WIDTH);
  });

  resizer.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      applyWidth(state.listPaneWidth - 16);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      applyWidth(state.listPaneWidth + 16);
    } else if (e.key === 'Home') {
      e.preventDefault();
      applyWidth(DEFAULT_LIST_PANE_WIDTH);
    }
  });

  resizer.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    resizer.setPointerCapture(e.pointerId);
    ws.classList.add('is-resizing-list');

    const onMove = (ev: PointerEvent) => {
      const listRect = listPane.getBoundingClientRect();
      applyWidth(ev.clientX - listRect.left);
    };

    const onUp = () => {
      ws.classList.remove('is-resizing-list');
      resizer.removeEventListener('pointermove', onMove);
      resizer.removeEventListener('pointerup', onUp);
      resizer.removeEventListener('pointercancel', onUp);
    };

    resizer.addEventListener('pointermove', onMove);
    resizer.addEventListener('pointerup', onUp);
    resizer.addEventListener('pointercancel', onUp);
  });
}

function renderWorkspace(): void {
  calendarPaneAbortController?.abort();
  calendarPaneAbortController = null;
  projectsContextAbortController?.abort();
  projectsContextAbortController = null;
  clearDailySessionTimers(activeDailySession);
  activeDailySession = null;
  if (bearEditor) {
    bearEditor.destroy();
    bearEditor = null;
  }
  if (canvasEditor) {
    canvasEditor.destroy();
    canvasEditor = null;
  }
  if (csvEditor) {
    csvEditor.destroy();
    csvEditor = null;
  }
  if (sideBearEditor) {
    sideBearEditor.destroy();
    sideBearEditor = null;
  }
  if (sideCanvasEditor) {
    sideCanvasEditor.destroy();
    sideCanvasEditor = null;
  }
  if (sideCsvEditor) {
    sideCsvEditor.destroy();
    sideCsvEditor = null;
  }
  if (virtualNoteList) {
    virtualNoteList.destroy();
    virtualNoteList = null;
  }

  // Never trap the user in Focus Mode (hidden list/sidebar) when no note is selected
  if (!getSelectedNote() && state.hideList) {
    state.hideList = false;
    state.hideSidebar = false;
    try {
      localStorage.setItem(HIDE_LIST_KEY, 'false');
      localStorage.setItem(HIDE_SIDEBAR_KEY, 'false');
    } catch {
      // ignore
    }
  }

  const tagTree = noteIndex.getTagTree();
  const counts = noteIndex.getCounts(state.starredNotes);

  appRoot.innerHTML = `
    <div class="workspace" style="--sidebar-width-pref: ${state.sidebarWidth}px; --list-pane-width: ${state.listPaneWidth}px;" data-mobile-pane="${state.mobilePane}" data-hide-sidebar="${state.hideSidebar}" data-hide-list="${state.hideList}" data-show-ai="${state.showAiPane}">
      <!-- Pane 1: Navigation, Tags Sidebar & Mini Calendar -->
      <aside class="pane sidebar-pane" aria-label="Navigation and tags">
        <div class="sidebar-header">
          <div class="sidebar-brand">
            <span class="sidebar-brand-dot" aria-hidden="true">𖠅</span>
            ${
              state.mode === 'demo'
                ? '<span class="demo-badge">Demo</span>'
                : state.mode === 'gdrive'
                  ? '<span class="demo-badge">Drive</span>'
                  : state.mode === 'local'
                    ? `<span class="demo-badge">${state.localWritable ? 'Local' : 'Local · RO'}</span>`
                    : ''
            }
          </div>
          <div style="display: inline-flex; align-items: center; gap: 2px;">
            ${
              isTauri()
                ? `<button
              type="button"
              id="sidebar-ai-btn"
              class="icon-btn ${state.showAiPane ? 'active' : ''}"
              title="Local AI Assistant (Cmd/Ctrl+Shift+A)"
              aria-label="Toggle Local AI assistant"
              aria-pressed="${state.showAiPane}"
            >
              <span style="font-size: 14px; line-height: 1;" aria-hidden="true">✦</span>
            </button>`
                : ''
            }
            ${renderBrowserFullscreenButton('sidebar-fullscreen-btn')}
            <button type="button" id="open-settings-btn" class="icon-btn" title="Settings" aria-label="Open settings">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
            </button>
          </div>
        </div>

        <nav class="sidebar-scroll">
          <button type="button" class="nav-item ${state.filter.kind === 'all' ? 'active' : ''}" id="filter-all-btn">
            <svg class="nav-item-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>
            <span class="nav-item-label">Notes</span>
            <span class="nav-item-count" id="count-all">${counts.all}</span>
          </button>
          <button type="button" class="nav-item ${state.filter.kind === 'projects' ? 'active' : ''}" id="filter-projects-btn" ${isFeatureVisible('projects') ? '' : 'hidden'}>
            <svg class="nav-item-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
            <span class="nav-item-label">Projects</span>
            <span class="nav-item-count" id="count-projects">${counts.projects}</span>
          </button>
          <button type="button" class="nav-item ${state.filter.kind === 'tasks' ? 'active' : ''}" id="filter-tasks-btn" ${isFeatureVisible('tasks') ? '' : 'hidden'}>
            <svg class="nav-item-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 12.2l2.3 2.3 4.7-4.8"/></svg>
            <span class="nav-item-label">Tasks</span>
            <span class="nav-item-count" id="count-tasks">${counts.tasks}</span>
          </button>
          <button type="button" class="nav-item ${state.filter.kind === 'calendar' ? 'active' : ''}" id="filter-calendar-btn" ${isFeatureVisible('calendar') ? '' : 'hidden'}>
            <svg class="nav-item-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
            <span class="nav-item-label">Calendar</span>
          </button>
          <button type="button" class="nav-item ${state.filter.kind === 'flashcards' ? 'active' : ''}" id="filter-flashcards-btn" ${isFeatureVisible('flashcards') ? '' : 'hidden'}>
            <svg class="nav-item-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="6" width="16" height="13" rx="2"/><path d="M6 6V4a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-2"/></svg>
            <span class="nav-item-label">Flashcards</span>
            <span class="nav-item-count" id="count-flashcards">${counts.flashcards}</span>
          </button>
          <button type="button" class="nav-item ${state.filter.kind === 'starred' ? 'active' : ''}" id="filter-starred-btn">
            <svg class="nav-item-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
            <span class="nav-item-label">Starred</span>
            <span class="nav-item-count" id="count-starred">${counts.starred}</span>
          </button>
          <button type="button" class="nav-item ${state.filter.kind === 'untagged' ? 'active' : ''}" id="filter-untagged-btn">
            <svg class="nav-item-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="8.5" y1="15.5" x2="15.5" y2="8.5"/></svg>
            <span class="nav-item-label">Untagged</span>
            <span class="nav-item-count" id="count-untagged">${counts.untagged}</span>
          </button>

          <button
            type="button"
            id="toggle-tags-section-btn"
            class="sidebar-section-toggle"
            aria-expanded="${!state.tagsSectionCollapsed}"
            aria-controls="tag-tree"
          >
            <svg class="sidebar-section-chevron" width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true"><path d="M3 2l4 3-4 3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
            <span>Tags</span>
          </button>
          <div id="tag-tree" ${state.tagsSectionCollapsed ? 'hidden' : ''}>
            ${
              tagTree.length > 0
                ? renderTagTreeHtml(tagTree)
                : '<p style="padding: 4px 10px; font-size: 12px; color: var(--text-muted); margin: 0;">Add #tags or #parent/child in any note.</p>'
            }
          </div>
        </nav>

        <div id="sidebar-mini-calendar" class="sidebar-mini-calendar-host"></div>

        <div class="sidebar-footer">
          <span class="sidebar-folder-pill" title="${escapeHtml(state.mode === 'gdrive' ? state.gdriveFolderName : state.folderPath)}">${escapeHtml(state.mode === 'gdrive' ? state.gdriveFolderName : state.folderPath)}</span>
          ${
            state.mode === 'dropbox' ||
            state.mode === 'gdrive' ||
            (state.mode === 'local' && (getLocalSession()?.rootHandle || getLocalSession()?.tauriRootPath))
              ? `<button type="button" id="sync-now-btn" class="icon-btn ${state.syncing ? 'is-syncing' : ''}" title="${escapeHtml(
                  state.syncing ? 'Refreshing…' : getRefreshTooltip(),
                )}" aria-label="${escapeHtml(getRefreshTooltip())}" aria-busy="${state.syncing}">${renderRefreshIconSvg(14)}</button>`
              : ''
          }
        </div>
      </aside>

      <div
        id="sidebar-pane-resizer"
        class="sidebar-pane-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize tag list"
        tabindex="0"
        title="Drag to resize · Double-click to reset"
      ></div>

      <!-- Pane 2: List / Projects / Tasks / Calendar Sidebar / Decks -->
      <section id="list-pane" class="pane list-pane" aria-label="Workspace list"></section>

      <div
        id="list-pane-resizer"
        class="list-pane-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize note list"
        tabindex="0"
        title="Drag to resize · Double-click to reset"
      ></div>

      <!-- Pane 3: Editor / Calendar / Flashcard Study Stage -->
      <main id="editor-pane" class="pane editor-pane" aria-label="Workspace main view"></main>

      ${
        isTauri()
          ? `<!-- Pane 4 (Optional): Local AI Assistant -->
      <aside id="ai-pane" class="pane ai-pane" aria-label="Local AI assistant" ${state.showAiPane ? '' : 'hidden'}></aside>`
          : ''
      }
    </div>
  `;

  // Wire Sidebar controls
  wireSidebarPaneResizer();
  wireListPaneResizer();
  document.getElementById('open-settings-btn')?.addEventListener('click', openSettingsDialog);
  document.getElementById('sidebar-fullscreen-btn')?.addEventListener('click', () => {
    void toggleBrowserFullscreen();
  });
  document.getElementById('sidebar-ai-btn')?.addEventListener('click', () => {
    toggleAiPane();
  });
  document.getElementById('sync-now-btn')?.addEventListener('click', () => {
    refreshWorkspaceNotes();
  });
  document.getElementById('filter-all-btn')?.addEventListener('click', () => {
    applyFilter({ kind: 'all' });
  });
  document.getElementById('filter-projects-btn')?.addEventListener('click', () => {
    applyFilter({ kind: 'projects' });
  });
  document.getElementById('filter-tasks-btn')?.addEventListener('click', () => {
    applyFilter({ kind: 'tasks' });
  });
  document.getElementById('filter-calendar-btn')?.addEventListener('click', () => {
    applyFilter({ kind: 'calendar' });
  });
  document.getElementById('filter-flashcards-btn')?.addEventListener('click', () => {
    applyFilter({ kind: 'flashcards' });
  });
  document.getElementById('filter-starred-btn')?.addEventListener('click', () => {
    applyFilter({ kind: 'starred' });
  });
  document.getElementById('filter-untagged-btn')?.addEventListener('click', () => {
    applyFilter({ kind: 'untagged' });
  });
  document.getElementById('toggle-tags-section-btn')?.addEventListener('click', () => {
    state.tagsSectionCollapsed = !state.tagsSectionCollapsed;
    try {
      localStorage.setItem(TAGS_SECTION_COLLAPSED_KEY, String(state.tagsSectionCollapsed));
    } catch {
      // ignore
    }
    const btn = document.getElementById('toggle-tags-section-btn');
    const tree = document.getElementById('tag-tree');
    if (btn) btn.setAttribute('aria-expanded', String(!state.tagsSectionCollapsed));
    if (tree) tree.hidden = state.tagsSectionCollapsed;
  });
  wireSidebarTagDelegation();
  renderMiniCalendarOnly();

  // Render Pane 2 and Pane 3 via dispatchers
  renderNoteListOnly();
  renderEditorPaneOnly();
  if (state.showAiPane) {
    aiPanel.renderPane();
    void aiPanel.ensureDetected();
  }
}

function renderApp(): void {
  if (state.mode === 'auth') {
    calendarPaneAbortController?.abort();
    calendarPaneAbortController = null;
    clearDailySessionTimers(activeDailySession);
    activeDailySession = null;
    if (virtualNoteList) {
      virtualNoteList.destroy();
      virtualNoteList = null;
    }
    if (bearEditor) {
      bearEditor.destroy();
      bearEditor = null;
    }
    if (canvasEditor) {
      canvasEditor.destroy();
      canvasEditor = null;
    }
    if (csvEditor) {
      csvEditor.destroy();
      csvEditor = null;
    }
    if (sideCsvEditor) {
      sideCsvEditor.destroy();
      sideCsvEditor = null;
    }
    renderAuthScreen();
  } else {
    renderWorkspace();
  }
}

// ---------- Global Keyboard Shortcuts & Native Mac Menu Events ----------
function focusGlobalSearch(): void {
  if (state.mode === 'auth') return;
  if (state.filter.kind === 'calendar') {
    applyFilter({ kind: 'all' });
  }
  if (state.hideList) {
    state.hideList = false;
    try {
      localStorage.setItem(HIDE_LIST_KEY, 'false');
    } catch {
      // ignore
    }
    applyPaneVisibility();
  }
  state.mobilePane = 'list';
  const ws = appRoot.querySelector<HTMLElement>('.workspace');
  if (ws) ws.dataset.mobilePane = 'list';

  const listSearch = document.getElementById('search-input') as HTMLInputElement | null;
  if (listSearch) {
    listSearch.focus();
    listSearch.select();
  }
}

function triggerInNoteFind(): void {
  if (state.mode === 'auth') return;
  const activeNote = getSelectedNote();
  const inNoteEditorView =
    state.filter.kind !== 'calendar' &&
    state.filter.kind !== 'flashcards' &&
    activeNote !== null &&
    !isCanvasFile(activeNote.name);

  if (inNoteEditorView) {
    inNoteFind.openFind();
    return;
  }
  const listSearch = document.getElementById('search-input') as HTMLInputElement | null;
  if (listSearch) {
    listSearch.focus();
    listSearch.select();
  }
}

let forcePlainPasteUntil = 0;
let lastPlainPasteAt = 0;

function insertPlainTextIntoActiveElement(rawText: string): boolean {
  const text = rawText.replace(/\r\n?/g, '\n');

  if (bearEditor?.hasFocus()) {
    bearEditor.insertPlainText(text);
    return true;
  }
  if (sideBearEditor?.hasFocus()) {
    sideBearEditor.insertPlainText(text);
    return true;
  }

  const activeEl = document.activeElement as HTMLElement | null;
  if (!activeEl) return false;

  if (
    activeEl instanceof HTMLTextAreaElement ||
    (activeEl instanceof HTMLInputElement &&
      /^(text|search|url|tel|password|email|)$/i.test(activeEl.type))
  ) {
    if (activeEl.readOnly || activeEl.disabled) return false;
    const inputText = activeEl instanceof HTMLInputElement ? text.replace(/\n+/g, ' ') : text;
    const start = activeEl.selectionStart ?? activeEl.value.length;
    const end = activeEl.selectionEnd ?? activeEl.value.length;
    activeEl.setRangeText(inputText, start, end, 'end');
    activeEl.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  if (activeEl.isContentEditable) {
    document.execCommand('insertText', false, text);
    return true;
  }

  return false;
}

function pastePlainTextDeduped(text: string): void {
  const now = Date.now();
  if (now - lastPlainPasteAt < 150) return;
  lastPlainPasteAt = now;
  insertPlainTextIntoActiveElement(text);
}

document.addEventListener(
  'paste',
  (e) => {
    if (Date.now() > forcePlainPasteUntil) return;
    forcePlainPasteUntil = 0;
    const text = e.clipboardData?.getData('text/plain');
    if (typeof text !== 'string') return;
    if (insertPlainTextIntoActiveElement(text)) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  },
  { capture: true },
);

window.addEventListener(
  'keydown',
  (e) => {
    const mod = e.metaKey || e.ctrlKey;
    const lowerKey = e.key.toLowerCase();

    // Ctrl/Cmd + Shift + V -> paste without formatting everywhere (editor, inputs, auth)
    if (mod && e.shiftKey && !e.altKey && lowerKey === 'v') {
      if (isTauri()) {
        e.preventDefault();
        void invoke<string | null>('read_clipboard_plain_text')
          .then((text) => {
            if (typeof text === 'string') {
              pastePlainTextDeduped(text);
            }
          })
          .catch(() => {
            // ignore clipboard read errors
          });
        return;
      }

      const isChromium = /Chrome|Chromium|Edg\//i.test(navigator.userAgent);
      const nativePasteHandlesShortcut = isChromium || (!isApplePlatform() && e.ctrlKey);
      if (nativePasteHandlesShortcut) {
        // Let the browser's native Shift+Paste fire a `paste` event without triggering a clipboard permission prompt
        forcePlainPasteUntil = Date.now() + 250;
      } else if (navigator.clipboard?.readText) {
        // Safari and Firefox on macOS don't fire a paste event for Cmd+Shift+V
        e.preventDefault();
        void navigator.clipboard
          .readText()
          .then((text) => {
            insertPlainTextIntoActiveElement(text);
          })
          .catch(() => {
            // ignore clipboard permission denial
          });
      }
      return;
    }

    if (state.mode === 'auth') return;

    if (mod && e.shiftKey && !e.altKey && lowerKey === 'f') {
      e.preventDefault();
      focusGlobalSearch();
      return;
    }

    if (mod && lowerKey === 'f') {
      e.preventDefault();
      triggerInNoteFind();
      return;
    }
    if (mod && lowerKey === 'g' && inNoteFind.open) {
      e.preventDefault();
      inNoteFind.step(e.shiftKey ? -1 : 1);
      return;
    }
    if (e.key === 'Escape' && inNoteFind.open) {
      e.preventDefault();
      inNoteFind.closeFind(true);
      return;
    }

    if (mod && lowerKey === 's') {
      e.preventDefault();
      if (state.filter.kind === 'calendar' && activeDailySession) {
        void flushDailyInlineSave(activeDailySession);
      } else {
        void saveCurrentNote(false);
        if (state.secondaryNotePath && state.secondaryNotePath !== state.selectedNotePath) {
          void saveSideNote();
        }
      }
    } else if (mod && lowerKey === 'n') {
      e.preventDefault();
      openNewNoteDialog();
    } else if (mod && !e.shiftKey && !e.altKey && e.key === ',') {
      e.preventDefault();
      const settingsDialog = document.getElementById('settings-dialog') as HTMLDialogElement | null;
      if (settingsDialog && !settingsDialog.open) {
        openSettingsDialog();
      }
    } else if (mod && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      syncFontSizeControls(applyFontSize(getStoredFontSize() + 1));
    } else if (mod && e.key === '-') {
      e.preventDefault();
      syncFontSizeControls(applyFontSize(getStoredFontSize() - 1));
    } else if (mod && e.key === '0') {
      e.preventDefault();
      syncFontSizeControls(applyFontSize(DEFAULT_FONT_SIZE));
    } else if (isTauri() && mod && e.shiftKey && lowerKey === 'a') {
      e.preventDefault();
      toggleAiPane();
    } else if (mod && e.key === '\\') {
      e.preventDefault();
      if (e.shiftKey) {
        toggleSidebarPane();
      } else {
        toggleFocusMode();
      }
    } else if (
      state.filter.kind !== 'calendar' &&
      state.filter.kind !== 'flashcards' &&
      !document.querySelector('dialog[open]') &&
      ((isApplePlatform() && e.metaKey && !e.ctrlKey && !e.altKey && (e.key === '[' || e.key === ']')) ||
        (!isApplePlatform() && e.altKey && !mod && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')))
    ) {
      const goBackKey = e.key === '[' || e.key === 'ArrowLeft';
      if (goBackKey && canGoBack()) {
        e.preventDefault();
        void navigateNoteHistory(-1);
      } else if (!goBackKey && canGoForward()) {
        e.preventDefault();
        void navigateNoteHistory(1);
      }
    } else if (!mod && !e.altKey && state.filter.kind === 'flashcards') {
      const activeEl = document.activeElement as HTMLElement | null;
      const inInput =
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT' ||
          activeEl.isContentEditable ||
          Boolean(activeEl.closest('dialog[open]')));
      if (inInput) return;

      if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        flipFlashcard();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        advanceFlashcard(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        advanceFlashcard(-1);
      } else if (lowerKey === 'e') {
        const deck = getActiveFlashcardDeck();
        const ordered = deck ? getOrderedCardsForDeck(deck) : [];
        const card = ordered[state.flashcards.currentIndex];
        if (card) {
          e.preventDefault();
          void openNoteAtLine(card.notePathLower, card.lineNumber);
        }
      }
    }
  },
  { capture: true },
);

if (isTauri()) {
  // Open external links (target="_blank" or external http/https) in the system browser
  // since WKWebView blocks popup windows.
  document.addEventListener(
    'click',
    (e) => {
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest<HTMLAnchorElement>('a[href]');
      if (!anchor) return;
      const href = anchor.getAttribute('href') || '';
      if (!/^https?:\/\//i.test(href)) return;
      if (anchor.target === '_blank' || !anchor.href.startsWith(window.location.origin)) {
        e.preventDefault();
        void openExternalUrl(anchor.href);
      }
    },
    { capture: true },
  );

  void listen<string>('paste-plain-text', (event) => {
    if (typeof event.payload === 'string') {
      pastePlainTextDeduped(event.payload);
    }
  });
  void listen('in-note-find', () => {
    triggerInNoteFind();
  });
  void listen('in-note-find-next', () => {
    if (inNoteFind.open) inNoteFind.step(1);
    else triggerInNoteFind();
  });
  void listen('in-note-find-prev', () => {
    if (inNoteFind.open) inNoteFind.step(-1);
    else triggerInNoteFind();
  });
  void listen('open-settings', () => {
    if (state.mode === 'auth') return;
    const settingsDialog = document.getElementById('settings-dialog') as HTMLDialogElement | null;
    if (settingsDialog && !settingsDialog.open) {
      openSettingsDialog();
    }
  });
}

// Auto-sync when returning to the tab
window.addEventListener('focus', () => {
  if (
    state.saveState === 'saved' &&
    activeSavePromise === null &&
    dirtyNotePaths.size === 0
  ) {
    if (state.mode === 'dropbox') {
      void syncWithDropbox(false);
    } else if (state.mode === 'gdrive') {
      void syncWithGoogleDrive(false);
    }
  }
});

const TAG_EXTRACTION_VERSION = '2';

function needsCachedTagRefresh(scope: 'dropbox' | 'gdrive'): boolean {
  try {
    return localStorage.getItem(`dropbox_bear_tag_version:${scope}`) !== TAG_EXTRACTION_VERSION;
  } catch {
    return false;
  }
}

function markCachedTagRefreshed(scope: 'dropbox' | 'gdrive'): void {
  try {
    localStorage.setItem(`dropbox_bear_tag_version:${scope}`, TAG_EXTRACTION_VERSION);
  } catch {
    // Ignore storage failures
  }
}

function normalizeCachedNotes(
  cached: Note[],
  recomputeTags = false,
): { notes: Note[]; changed: Note[] } {
  const changed: Note[] = [];
  const notes = cached.map((n) => {
    const hasMeta =
      typeof n.title === 'string' && typeof n.snippet === 'string' && Array.isArray(n.tags);
    if (hasMeta && !recomputeTags) {
      return n;
    }
    const title = hasMeta ? n.title : extractNoteTitle(n.content, n.name);
    const snippet = hasMeta ? n.snippet : extractNoteSnippet(n.content, title, n.name);
    const nextTags = extractTags(n.content, n.name);
    const tagsDiffer =
      !Array.isArray(n.tags) ||
      n.tags.length !== nextTags.length ||
      n.tags.some((t, i) => t !== nextTags[i]);
    if (hasMeta && !tagsDiffer) {
      return n;
    }
    const updated: Note = {
      ...n,
      title,
      snippet,
      tags: nextTags,
    };
    changed.push(updated);
    return updated;
  });
  return { notes, changed };
}

async function hydrateDriveFromCache(): Promise<void> {
  const [cachedNotes, cachedFolders] = await Promise.all([
    loadCachedDriveNotes(state.gdriveFolderId),
    loadCachedDriveFolders(state.gdriveFolderId),
  ]);
  const refreshTags = needsCachedTagRefresh('gdrive');
  const { notes, changed } = normalizeCachedNotes(cachedNotes, refreshTags);
  state.notes = notes;
  state.folders = cachedFolders;
  syncNoteIndex();
  state.selectedNotePath = null;
  state.secondaryNotePath = null;
  if (refreshTags) {
    if (changed.length > 0) {
      void saveCachedDriveNotes(notes, state.gdriveFolderId, cachedFolders);
    }
    markCachedTagRefreshed('gdrive');
  }
}

async function enterDropboxSession(): Promise<void> {
  state.mode = 'dropbox';
  state.pendingLocalFolderName = null;
  void clearRememberedLocalFolder();
  // Hydrate from IndexedDB cache immediately; recompute tags once when parser version changes
  const cached = await loadCachedNotes();
  const refreshTags = needsCachedTagRefresh('dropbox');
  const { notes, changed } = normalizeCachedNotes(cached, refreshTags);
  state.notes = notes;
  syncNoteIndex();
  state.selectedNotePath = null;
  state.secondaryNotePath = null;
  renderApp();
  if (refreshTags) {
    if (changed.length > 0) {
      void syncCachedNotes(changed, []);
    }
    markCachedTagRefreshed('dropbox');
  }

  // Fetch account info & run live Dropbox sync in parallel
  getCurrentAccount()
    .then((acc) => {
      state.account = acc;
    })
    .catch(() => {
      // Ignore non-fatal account display fetch errors
    });
  await syncWithDropbox(false);
}

async function enterGoogleDriveSession(): Promise<void> {
  state.mode = 'gdrive';
  state.pendingLocalFolderName = null;
  void clearRememberedLocalFolder();
  // Hydrate cached Google Drive notes from IndexedDB immediately, then refresh from Drive
  await hydrateDriveFromCache();
  renderApp();
  getGoogleDriveAccount()
    .then((acc) => {
      state.account = acc;
    })
    .catch(() => {
      // Ignore non-fatal account display fetch errors
    });
  await syncWithGoogleDrive(false);
}

// ---------- Bootstrap ----------
async function init(): Promise<void> {
  applyLineHeight(getStoredLineHeight());
  applyParagraphSpacing(getStoredParagraphSpacing());
  applyNoteWidth(getStoredNoteWidth());
  applyFont(getStoredFont());
  setNativeWindowTheme(getStoredTheme());
  syncThemeColorMeta();
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncThemeColorMeta);
  setupDialogClosedByFallback();
  wireDialogs();

  try {
    await handleOAuthCallback();
  } catch (err) {
    state.authError = err instanceof Error ? err.message : String(err);
  }

  const tokens = getStoredTokens();
  const googleToken = getStoredGoogleToken();
  if (tokens) {
    await enterDropboxSession();
  } else if (googleToken && (Date.now() < googleToken.expiresAt || Boolean(googleToken.refreshToken))) {
    await enterGoogleDriveSession();
  } else {
    let restoredLocal = false;
    try {
      const restored = await restoreRememberedLocalFolder();
      if (restored) {
        enterLocalSession(restored.session, restored.notes);
        restoredLocal = true;
      }
    } catch {
      // Fall back to the sign-in screen if the remembered folder cannot be read
    }
    if (!restoredLocal) {
      state.pendingLocalFolderName = await getRememberedWebLocalFolderName();
      state.mode = 'auth';
      renderApp();
    }
  }

  // Start Google Calendar & iCal auto-sync if configured
  if ((isGcalSyncActive() && getGcalSettings().autoSyncEnabled) || hasEnabledIcalFeeds()) {
    startGcalAutoSyncLoop();
    void triggerGcalSync();
  }
}

if (!isTauri() && import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      // Ignore registration failures (e.g. restricted webviews or private browsing)
    });
  });
}

void init();
