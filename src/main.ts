import { marked } from 'marked';
import './styles.css';
import { BearEditor, getCalloutMeta } from './bear-editor';
import { CanvasEditor, getCanvasCounts } from './canvas-editor';
import {
  clearCache,
  deleteCachedNote,
  getSavedCursor,
  loadCachedNotes,
  saveCachedNote,
  saveCachedNotes,
  setSavedCursor,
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
  getStoredGoogleToken,
  requestGoogleAccessToken,
} from './gdrive-auth';
import { findBacklinks, resolveNoteByWikilink } from './links';
import {
  closeLocalSession,
  createLocalFolder,
  createLocalNote,
  deleteLocalNote,
  getLocalSession,
  openLocalFolderFromFileList,
  openLocalFolderPicker,
  rescanLocalFolder,
  resolveLocalImageUrl,
  saveLocalNote,
  supportsDirectoryPicker,
} from './local-fs';
import { renderMermaidBlocksInContainer } from './mermaid-render';
import {
  buildThreadedNoteTree,
  type ChildFolderItem,
  countNestedItemsForNote,
  getChildrenForNote,
  getNoteBreadcrumbs,
  normalizePath,
  type ThreadedNoteItem,
} from './nested-notes';
import { safeSetHTML } from './sanitize';
import {
  buildTagTree,
  extractNoteSnippet,
  extractNoteTitle,
  extractTags,
  hasOpenTodo,
  isCanvasFile,
  noteMatchesTag,
} from './tags';
import {
  applyFont,
  applyFontSize,
  applyTheme,
  DEFAULT_FONT_SIZE,
  FONTS,
  getStoredFont,
  getStoredFontSize,
  getStoredTheme,
  THEMES,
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

const FOLDER_STORAGE_KEY = 'dropbox_bear_folder';
const EXPANDED_TAGS_KEY = 'dropbox_bear_expanded_tags';
const EXPANDED_THREADS_KEY = 'dropbox_bear_expanded_threads';
const EDITOR_MODE_KEY = 'dropbox_bear_editor_mode';
const SORT_ORDER_KEY = 'dropbox_bear_sort_order';
const HIDE_SIDEBAR_KEY = 'dropbox_bear_hide_sidebar';
const HIDE_LIST_KEY = 'dropbox_bear_hide_list';
const PINNED_NOTES_KEY = 'dropbox_bear_pinned_notes';
const STARRED_NOTES_KEY = 'dropbox_bear_starred_notes';
const GDRIVE_FOLDER_ID_KEY = 'dropbox_bear_gdrive_folder_id';
const GDRIVE_FOLDER_NAME_KEY = 'dropbox_bear_gdrive_folder_name';

marked.setOptions({
  gfm: true,
  breaks: true,
});

interface AppState {
  mode: 'auth' | 'dropbox' | 'gdrive' | 'local' | 'demo';
  authTab: 'dropbox' | 'gdrive';
  authError: string | null;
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
  editorMode: EditorMode;
  saveState: SaveState;
  syncMessage: string | null;
  syncing: boolean;
  expandedTags: Set<string>;
  expandedThreads: Set<string>;
  pinnedNotes: Set<string>;
  starredNotes: Set<string>;
  mobilePane: 'sidebar' | 'list' | 'editor';
  hideSidebar: boolean;
  hideList: boolean;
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

const state: AppState = {
  mode: 'auth',
  authTab: 'dropbox',
  authError: null,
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
  editorMode: getInitialEditorMode(),
  saveState: 'saved',
  syncMessage: null,
  syncing: false,
  expandedTags: loadExpandedTags(),
  expandedThreads: loadStringSet(EXPANDED_THREADS_KEY, []),
  pinnedNotes: loadStringSet(PINNED_NOTES_KEY),
  starredNotes: loadStringSet(STARRED_NOTES_KEY),
  mobilePane: 'list',
  hideSidebar: localStorage.getItem(HIDE_SIDEBAR_KEY) === 'true',
  hideList: localStorage.getItem(HIDE_LIST_KEY) === 'true',
};

let autosaveTimer: number | null = null;
const dirtyNotePaths = new Set<string>();
let activeSavePromise: Promise<void> | null = null;
let pendingSaveRequested = false;
let pendingSaveOverwrite = false;
const INSIDE_PANEL_OPEN_KEY = 'dropbox_bear_inside_panel_open';
const READ_TOC_COLLAPSED_KEY = 'dropbox_bear_read_toc_collapsed';
let bearEditor: BearEditor | null = null;
let canvasEditor: CanvasEditor | null = null;
let newFileKind: 'markdown' | 'canvas' = 'markdown';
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
  bearEditor?.refreshTheme();
  const active = getSelectedNote();
  if (active && state.editorMode === 'preview') {
    void updatePreview(active.content);
  }
}

window.addEventListener('storage', (e) => {
  if (e.key === 'dropbox_bear_theme' || e.key === 'color-scheme') {
    setAppTheme(getStoredTheme());
  } else if (e.key === 'dropbox_bear_font_size') {
    applyFontSize(getStoredFontSize());
  } else if (e.key === 'dropbox_bear_font') {
    applyFont(getStoredFont());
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
function getSelectedNote(): Note | null {
  if (!state.selectedNotePath) return null;
  return state.notes.find((n) => n.pathLower === state.selectedNotePath) ?? null;
}

function getFilteredNotes(): Note[] {
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.notes.filter((note) => {
    if (state.filter.kind === 'starred' && !state.starredNotes.has(note.pathLower)) return false;
    if (state.filter.kind === 'todo' && !hasOpenTodo(note.content)) return false;
    if (state.filter.kind === 'untagged' && note.tags.length > 0) return false;
    if (state.filter.kind === 'tag' && !noteMatchesTag(note, state.filter.tag)) return false;

    if (q) {
      const haystack = `${note.title}\n${note.name}\n${note.tags.join(' ')}\n${note.content}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  return filtered.sort((a, b) => {
    const aPinned = state.pinnedNotes.has(a.pathLower) ? 1 : 0;
    const bPinned = state.pinnedNotes.has(b.pathLower) ? 1 : 0;
    if (aPinned !== bPinned) return bPinned - aPinned;

    switch (state.sortOrder) {
      case 'modified-asc':
        return new Date(a.serverModified).getTime() - new Date(b.serverModified).getTime();
      case 'title-asc':
        return a.title.localeCompare(b.title);
      case 'title-desc':
        return b.title.localeCompare(a.title);
      case 'modified-desc':
      default:
        return new Date(b.serverModified).getTime() - new Date(a.serverModified).getTime();
    }
  });
}

function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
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
function updateSyncButtonUi(): void {
  const btn = document.getElementById('sync-now-btn');
  if (btn) {
    btn.textContent = state.syncing ? '…' : '↻';
  }
}

function mergeSyncedNotes(incomingNotes: Note[]): {
  selectionChanged: boolean;
  selectedContentChangedRemotely: boolean;
} {
  const prevSelectedPath = state.selectedNotePath;
  const prevSelectedNote = getSelectedNote();
  const prevSelectedContent = prevSelectedNote?.content ?? null;

  // Preserve any locally edited (dirty) notes so a background sync never wipes in-progress typing
  const existingByPath = new Map(state.notes.map((n) => [n.pathLower, n]));
  const seenPaths = new Set<string>();
  const merged: Note[] = [];

  for (const incoming of incomingNotes) {
    seenPaths.add(incoming.pathLower);
    const local = existingByPath.get(incoming.pathLower);
    if (local && dirtyNotePaths.has(incoming.pathLower)) {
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

  state.notes = merged;

  if (state.selectedNotePath && !state.notes.some((n) => n.pathLower === state.selectedNotePath)) {
    state.selectedNotePath = getFilteredNotes()[0]?.pathLower ?? state.notes[0]?.pathLower ?? null;
  } else if (!state.selectedNotePath && state.notes.length > 0) {
    state.selectedNotePath = getFilteredNotes()[0]?.pathLower ?? null;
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

  return { selectionChanged, selectedContentChangedRemotely };
}

function refreshAfterSync(
  selectionChanged: boolean,
  selectedContentChangedRemotely: boolean,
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

  const active = getSelectedNote();
  if (!active) return;

  renderNoteBreadcrumbs(active);
  renderNoteInsidePanel(active);
  renderEditorFooterTags(active);
  renderBacklinksPanel(active);

  if (selectedContentChangedRemotely) {
    if (isCanvasFile(active.name) && state.editorMode !== 'source') {
      renderWorkspace();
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

  try {
    const savedCursor = forceFull ? null : await getSavedCursor(state.folderPath);
    const result = await syncFolder(
      state.folderPath,
      forceFull ? [] : state.notes,
      savedCursor,
      (loaded, total) => {
        state.syncMessage = `Downloading notes (${loaded}/${total})...`;
        renderSyncBanner();
      },
      forceFull ? [] : state.folders,
    );
    state.folders = result.folders;
    ({ selectionChanged, selectedContentChangedRemotely } = mergeSyncedNotes(result.notes));
    await saveCachedNotes(result.notes);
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
    refreshAfterSync(selectionChanged, selectedContentChangedRemotely);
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

  try {
    const notes = await syncDriveFolder(
      state.gdriveFolderId,
      state.gdriveFolderName,
      forceFull ? [] : state.notes,
      (loaded, total) => {
        state.syncMessage = `Downloading Drive notes (${loaded}/${total})...`;
        renderSyncBanner();
      },
    );
    state.folders = getDiscoveredDriveFolders();
    ({ selectionChanged, selectedContentChangedRemotely } = mergeSyncedNotes(notes));
    state.syncMessage = null;
  } catch (err) {
    state.syncMessage = err instanceof Error ? err.message : String(err);
  } finally {
    state.syncing = false;
    refreshAfterSync(selectionChanged, selectedContentChangedRemotely);
  }
}

function downloadNoteAsFile(note: Note): void {
  const mime = isCanvasFile(note.name)
    ? 'application/json;charset=utf-8'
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

  try {
    const notes = await rescanLocalFolder();
    state.folders = getLocalSession()?.folders ?? [];
    ({ selectionChanged, selectedContentChangedRemotely } = mergeSyncedNotes(notes));
    state.syncMessage = null;
  } catch (err) {
    state.syncMessage = err instanceof Error ? err.message : String(err);
  } finally {
    state.syncing = false;
    refreshAfterSync(selectionChanged, selectedContentChangedRemotely);
  }
}

async function openLocalFolder(): Promise<void> {
  try {
    state.authError = null;
    const { session, notes } = await openLocalFolderPicker();
    dirtyNotePaths.clear();
    state.mode = 'local';
    state.folderPath = `/${session.folderName}`;
    state.localWritable = session.writable;
    state.notes = notes;
    state.folders = session.folders;
    state.filter = { kind: 'all' };
    state.searchQuery = '';
    state.selectedNotePath = getFilteredNotes()[0]?.pathLower ?? null;
    state.saveState = 'saved';
    state.syncMessage = null;
    renderApp();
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

async function openLocalFolderFallback(files: FileList): Promise<void> {
  if (!files || files.length === 0) return;
  const { session, notes } = await openLocalFolderFromFileList(files);
  dirtyNotePaths.clear();
  state.mode = 'local';
  state.folderPath = `/${session.folderName}`;
  state.localWritable = false;
  state.notes = notes;
  state.folders = session.folders;
  state.filter = { kind: 'all' };
  state.searchQuery = '';
  state.selectedNotePath = getFilteredNotes()[0]?.pathLower ?? null;
  state.saveState = 'saved';
  state.syncMessage = null;
  renderApp();
}

function applySavedMetadata(
  targetPath: string,
  snapshotContent: string,
  updated: Note,
): { editedDuringSave: boolean; liveNote: Note | null } {
  const liveNote = state.notes.find((n) => n.pathLower === targetPath) ?? null;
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

  if (updated.pathLower !== targetPath) {
    dirtyNotePaths.delete(targetPath);
    if (state.selectedNotePath === targetPath) {
      state.selectedNotePath = updated.pathLower;
    }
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
  } else {
    dirtyNotePaths.delete(liveNote.pathLower);
    if (state.selectedNotePath === liveNote.pathLower) {
      state.saveState = 'saved';
      updateSaveBadge();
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

async function flushPendingSave(): Promise<void> {
  if (
    state.saveState === 'unsaved' ||
    state.saveState === 'saving' ||
    activeSavePromise !== null ||
    (state.selectedNotePath !== null && dirtyNotePaths.has(state.selectedNotePath))
  ) {
    await saveCurrentNote(false);
  }
}

function applyNoteEdit(notePath: string, val: string): Note | null {
  const liveNote = state.notes.find((n) => n.pathLower === notePath) ?? null;
  if (!liveNote) return null;
  liveNote.content = val;
  liveNote.title = extractNoteTitle(val, liveNote.name);
  liveNote.snippet = extractNoteSnippet(val, liveNote.title, liveNote.name);
  liveNote.tags = extractTags(val, liveNote.name);
  dirtyNotePaths.add(liveNote.pathLower);
  return liveNote;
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
  kind: 'markdown' | 'canvas' = 'markdown',
  targetFolderOverride?: string,
): Promise<void> {
  const inferredCanvas = kind === 'canvas' || /\.canvas$/i.test(rawTitle.trim());
  const cleanTitle =
    rawTitle.trim().replace(/\.(md|markdown|canvas)$/i, '') ||
    (inferredCanvas ? 'Untitled Canvas' : 'Untitled Note');
  const ext = inferredCanvas ? '.canvas' : '.md';
  const safeFilename = cleanTitle.replace(/[\\/:*?"<>|]/g, '-') + ext;

  let initialContent: string;
  if (inferredCanvas) {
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
    trackFolder(folder);
    state.notes.unshift(note);
    state.selectedNotePath = note.pathLower;
    state.mobilePane = 'editor';
    renderApp();
    return;
  }

  if (state.mode === 'local') {
    state.saveState = 'saving';
    try {
      const created = await createLocalNote(safeFilename, initialContent, targetFolderOverride);
      trackFolder(folder);
      state.notes.unshift(created);
      state.selectedNotePath = created.pathLower;
      state.saveState = 'saved';
      state.mobilePane = 'editor';
      renderApp();
    } catch (err) {
      state.syncMessage = err instanceof Error ? err.message : String(err);
      renderSyncBanner();
    }
    return;
  }

  if (state.mode === 'gdrive') {
    state.saveState = 'saving';
    try {
      const parentId = targetFolderOverride
        ? await ensureDriveFolder(state.gdriveFolderId, state.gdriveFolderName, folder)
        : state.gdriveFolderId;
      const folderLabel = targetFolderOverride ? folder : state.gdriveFolderName;
      const created = await createDriveNote(parentId, folderLabel, safeFilename, initialContent);
      trackFolder(folder);
      state.notes.unshift(created);
      state.selectedNotePath = created.pathLower;
      state.saveState = 'saved';
      state.mobilePane = 'editor';
      renderApp();
    } catch (err) {
      state.syncMessage = err instanceof Error ? err.message : String(err);
      renderSyncBanner();
    }
    return;
  }

  state.saveState = 'saving';
  try {
    const created = await uploadNote(targetPath, initialContent);
    trackFolder(folder);
    state.notes.unshift(created);
    await saveCachedNote(created);
    state.selectedNotePath = created.pathLower;
    state.saveState = 'saved';
    state.mobilePane = 'editor';
    renderApp();
  } catch (err) {
    state.syncMessage = err instanceof Error ? err.message : String(err);
    renderSyncBanner();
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

async function deleteSelectedNote(): Promise<void> {
  const note = getSelectedNote();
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

  dirtyNotePaths.delete(note.pathLower);
  state.notes = state.notes.filter((n) => n.pathLower !== note.pathLower);
  const remaining = getFilteredNotes();
  state.selectedNotePath = remaining[0]?.pathLower ?? null;
  state.saveState = 'saved';
  renderApp();
}

// ---------- Dialogs ----------
function syncFontSizeControls(px: number): void {
  const slider = document.getElementById('settings-font-size') as HTMLInputElement | null;
  const readout = document.getElementById('font-size-value');
  if (slider) slider.value = String(px);
  if (readout) readout.textContent = `${px}px`;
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

  const fontSelect = document.getElementById('settings-font') as HTMLSelectElement;
  const currentFont = getStoredFont();
  fontSelect.innerHTML = FONTS.map(
    (f) =>
      `<option value="${f.id}" ${f.id === currentFont ? 'selected' : ''}>${escapeHtml(f.label)} (${f.category})</option>`,
  ).join('');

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

  dialog.showModal();
}

function setNewFileKind(kind: 'markdown' | 'canvas'): void {
  newFileKind = kind;
  const dialog = document.getElementById('new-note-dialog');
  if (!dialog) return;
  for (const btn of dialog.querySelectorAll<HTMLButtonElement>('[data-new-file-kind]')) {
    btn.classList.toggle('active', btn.dataset.newFileKind === kind);
  }
  const titleEl = document.getElementById('new-note-title');
  const submitBtn = document.getElementById('new-note-submit-btn');
  const nameInput = document.getElementById('new-note-name') as HTMLInputElement | null;
  if (titleEl) titleEl.textContent = kind === 'canvas' ? 'New Canvas' : 'New Note';
  if (submitBtn) submitBtn.textContent = kind === 'canvas' ? 'Create Canvas' : 'Create Note';
  if (nameInput) nameInput.placeholder = kind === 'canvas' ? 'System Diagram' : 'Project Ideas';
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

function openDeleteDialog(): void {
  const note = getSelectedNote();
  if (!note) return;
  const dialog = document.getElementById('delete-dialog') as HTMLDialogElement;
  const msg = document.getElementById('delete-message') as HTMLParagraphElement;
  msg.textContent =
    state.mode === 'dropbox'
      ? `Delete "${note.name}" from Dropbox (${note.pathDisplay})?`
      : state.mode === 'gdrive'
        ? `Move "${note.name}" to Google Drive Trash?`
        : state.mode === 'local'
        ? state.localWritable
          ? `Permanently delete "${note.name}" from your local folder?`
          : `Remove "${note.name}" from this view (read-only mode won't delete the file on disk)?`
        : `Delete "${note.name}" from Demo Mode?`;
  dialog.showModal();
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

  settingsCancel.addEventListener('click', () => settingsDialog.close());

  const fontSelect = document.getElementById('settings-font') as HTMLSelectElement;
  fontSelect.addEventListener('change', () => {
    applyFont(fontSelect.value as FontId);
  });

  const fontSlider = document.getElementById('settings-font-size') as HTMLInputElement;
  const fontDec = document.getElementById('font-size-dec') as HTMLButtonElement;
  const fontInc = document.getElementById('font-size-inc') as HTMLButtonElement;
  const fontReset = document.getElementById('font-size-reset') as HTMLButtonElement;

  fontSlider.addEventListener('input', () => {
    const px = applyFontSize(Number(fontSlider.value));
    syncFontSizeControls(px);
  });
  fontDec.addEventListener('click', () => {
    const px = applyFontSize(getStoredFontSize() - 1);
    syncFontSizeControls(px);
  });
  fontInc.addEventListener('click', () => {
    const px = applyFontSize(getStoredFontSize() + 1);
    syncFontSizeControls(px);
  });
  fontReset.addEventListener('click', () => {
    const px = applyFontSize(DEFAULT_FONT_SIZE);
    syncFontSizeControls(px);
  });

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
      dirtyNotePaths.clear();
      state.notes = [];
      state.selectedNotePath = null;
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
      state.selectedNotePath = null;
      await syncWithDropbox(true);
    } else {
      renderApp();
    }
  });

  signOutBtn.addEventListener('click', async () => {
    settingsDialog.close();
    dirtyNotePaths.clear();
    if (state.mode === 'local') {
      closeLocalSession();
    } else if (state.mode === 'gdrive') {
      clearGoogleToken();
      clearDriveRuntimeCaches();
    } else {
      clearTokens();
      await clearCache();
    }
    state.mode = 'auth';
    state.account = null;
    state.localWritable = false;
    state.notes = [];
    state.folders = [];
    state.selectedNotePath = null;
    state.syncMessage = null;
    renderApp();
  });

  // New Note dialog
  const newNoteDialog = document.getElementById('new-note-dialog') as HTMLDialogElement;
  const newNoteForm = document.getElementById('new-note-form') as HTMLFormElement;
  const newNoteCancel = document.getElementById('new-note-cancel-btn') as HTMLButtonElement;
  for (const btn of newNoteDialog.querySelectorAll<HTMLButtonElement>('[data-new-file-kind]')) {
    btn.addEventListener('click', () => {
      setNewFileKind((btn.dataset.newFileKind as 'markdown' | 'canvas') || 'markdown');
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

  // Delete dialog
  const deleteDialog = document.getElementById('delete-dialog') as HTMLDialogElement;
  deleteDialog.addEventListener('close', () => {
    const val = deleteDialog.returnValue;
    deleteDialog.returnValue = '';
    if (val === 'delete') {
      void deleteSelectedNote();
    }
  });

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
        dirtyNotePaths.delete(note.pathLower);
        state.saveState = 'saved';
        updateSaveBadge();
        if (bearEditor && state.editorMode !== 'preview' && !isCanvasFile(note.name)) {
          bearEditor.setDoc(freshText);
        } else if (state.editorMode === 'preview' && !isCanvasFile(note.name)) {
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
  const existingKey = getAppKey();
  const existingGoogleId = getGoogleClientId();
  const redirectUri = getRedirectUri();
  const originUri = window.location.origin;

  appRoot.innerHTML = `
    <main class="auth-screen">
      <div class="auth-card">
        <div class="auth-brand">
          <div class="auth-logo">#</div>
          <h1>Dropbox Bear</h1>
        </div>
        <p class="auth-subtitle">
          A private, Bear-style Markdown workspace for <strong>Dropbox</strong>, <strong>Google Drive</strong>, or a <strong>Local Folder</strong>.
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
                required
              />
              <p class="field-hint">
                Uses OAuth 2.0 PKCE directly from your browser — no App Secret required.
              </p>
            </div>
            <button type="submit" class="btn-primary">Sign in with Dropbox</button>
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
                required
              />
              <p class="field-hint">
                Uses Google Identity Services directly from your browser — no Client Secret required.
              </p>
            </div>
            <button type="submit" class="btn-primary">Sign in with Google Drive</button>
          </form>
        `
        }

        <div class="auth-divider">or</div>

        <div style="display: flex; flex-direction: column; gap: 8px;">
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
            : `
          <details class="setup-details">
            <summary>First-time Google Drive setup (takes 2 minutes)</summary>
            <ol>
              <li>Open <a href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noopener noreferrer">Google Cloud Console</a> and enable the <strong>Google Drive API</strong>.</li>
              <li>Under <strong>OAuth consent screen</strong>, add your Gmail as a <strong>Test user</strong>.</li>
              <li>Under <strong>Credentials &rarr; Create Credentials &rarr; OAuth client ID</strong>, choose <strong>Web application</strong>.</li>
              <li>Under <strong>Authorized JavaScript origins</strong>, add this exact origin:
                <div class="redirect-copy-row">
                  <code id="redirect-uri-code">${escapeHtml(originUri)}</code>
                  <button type="button" id="copy-redirect-btn" class="btn-secondary" style="padding: 4px 8px; font-size: 11.5px;">Copy</button>
                </div>
              </li>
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
      state.authTab = tabBtn.dataset.authTab as 'dropbox' | 'gdrive';
      state.authError = null;
      renderAuthScreen();
    });
  }

  const authForm = document.getElementById('auth-form') as HTMLFormElement | null;
  authForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const keyInput = document.getElementById('dropbox-app-key') as HTMLInputElement;
    try {
      state.authError = null;
      await startDropboxLogin(keyInput.value);
    } catch (err) {
      state.authError = err instanceof Error ? err.message : String(err);
      renderAuthScreen();
    }
  });

  const gdriveForm = document.getElementById('gdrive-auth-form') as HTMLFormElement | null;
  gdriveForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const idInput = document.getElementById('google-client-id') as HTMLInputElement;
    try {
      state.authError = null;
      await requestGoogleAccessToken(idInput.value, 'select_account');
      state.mode = 'gdrive';
      state.notes = [];
      state.selectedNotePath = null;
      renderApp();
      getGoogleDriveAccount()
        .then((acc) => {
          state.account = acc;
        })
        .catch(() => {
          // non-fatal
        });
      await syncWithGoogleDrive(true);
    } catch (err) {
      state.authError = err instanceof Error ? err.message : String(err);
      renderAuthScreen();
    }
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
    state.selectedNotePath = state.notes[0]?.pathLower ?? null;
    state.filter = { kind: 'all' };
    state.saveState = 'saved';
    renderApp();
  });

  const copyBtn = document.getElementById('copy-redirect-btn') as HTMLButtonElement;
  const copyTarget = state.authTab === 'dropbox' ? redirectUri : originUri;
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

function threadContainsSelected(item: ThreadedNoteItem, selectedPath: string | null): boolean {
  if (!selectedPath) return false;
  for (const child of item.children) {
    if (child.note.pathLower === selectedPath || threadContainsSelected(child, selectedPath)) {
      return true;
    }
  }
  return false;
}

function renderThreadedNoteItemHtml(item: ThreadedNoteItem, depth = 0): string {
  const { note, children, totalDescendants } = item;
  const isActive = note.pathLower === state.selectedNotePath;
  const isPinned = state.pinnedNotes.has(note.pathLower);
  const isStarred = state.starredNotes.has(note.pathLower);
  const isCanvas = isCanvasFile(note.name);
  const hasChildren = totalDescendants > 0;
  const isExpanded =
    hasChildren &&
    (state.expandedThreads.has(note.pathLower) ||
      threadContainsSelected(item, state.selectedNotePath));

  const tagBadges = note.tags
    .slice(0, 2)
    .map((t) => `<span class="note-card-tag">#${escapeHtml(t)}</span>`)
    .join('');
  const extraCount = note.tags.length > 2 ? `<span>+${note.tags.length - 2}</span>` : '';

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

  const statusIcons =
    isPinned || isStarred || isCanvas || hasChildren
      ? `<span class="note-card-badges">${insideCountHtml}${
          isCanvas ? '<span class="note-card-kind-badge">Canvas</span>' : ''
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

  const childrenHtml =
    hasChildren && isExpanded
      ? `<div class="note-thread-children">${children
          .map((child) => renderThreadedNoteItemHtml(child, depth + 1))
          .join('')}</div>`
      : '';

  return `
    <div class="note-thread-node ${depth > 0 ? 'is-nested' : ''}">
      <div
        role="button"
        tabindex="0"
        class="note-card ${isActive ? 'active' : ''} ${hasChildren ? 'has-children' : ''}"
        data-note-path="${escapeHtml(note.pathLower)}"
      >
        <div class="note-card-title-row">
          ${chevronHtml}
          <div class="note-card-title">${escapeHtml(note.title)}</div>
          ${statusIcons}
        </div>
        ${note.snippet ? `<div class="note-card-snippet">${escapeHtml(note.snippet)}</div>` : ''}
        <div class="note-card-meta">
          <span>${formatRelativeDate(note.serverModified)}</span>
          ${tagBadges}
          ${extraCount}
        </div>
      </div>
      ${childrenHtml}
    </div>
  `;
}

function renderNoteCardsHtml(notes: Note[]): string {
  if (notes.length === 0) {
    return `
      <div class="empty-state">
        <div>
          <h2>No notes found</h2>
          <p>${state.searchQuery ? 'Try a different search query.' : 'Create a note or pick another folder in Settings.'}</p>
        </div>
      </div>
    `;
  }

  const threaded = buildThreadedNoteTree(notes);
  return threaded.map((item) => renderThreadedNoteItemHtml(item, 0)).join('');
}

function getFilterHeading(): string {
  if (state.filter.kind === 'all') return 'All Notes';
  if (state.filter.kind === 'starred') return 'Starred';
  if (state.filter.kind === 'todo') return 'Todo';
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
  const existing = resolveNoteByWikilink(target, state.notes);
  if (existing) {
    state.selectedNotePath = existing.pathLower;
    state.filter = { kind: 'all' };
    state.searchQuery = '';
    state.saveState = 'saved';
    state.mobilePane = 'editor';
    renderApp();
  } else {
    await createNewNote(target, '');
  }
}

async function updatePreview(markdown: string): Promise<void> {
  const preview = document.getElementById('markdown-preview');
  if (!preview) return;
  const activeNote = getSelectedNote();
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
      void openOrCreateWikilink(decodeURIComponent(raw));
    });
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
  if ((state.mode === 'dropbox' || state.mode === 'gdrive' || state.mode === 'local') && activeNote) {
    const resolver =
      state.mode === 'dropbox'
        ? resolveDropboxImageUrl
        : state.mode === 'gdrive'
          ? resolveDriveImageUrl
          : resolveLocalImageUrl;
    for (const img of preview.querySelectorAll<HTMLImageElement>('img[src]')) {
      const rawSrc = img.getAttribute('src') ?? '';
      if (rawSrc && !/^(https?:|data:image\/)/i.test(rawSrc)) {
        void resolver(rawSrc, activeNote.pathDisplay).then((resolved) => {
          if (resolved && img.isConnected) {
            img.src = resolved;
          }
        });
      }
    }
  }

  // 5. Render Mermaid diagrams
  await renderMermaidBlocksInContainer(preview);

  // 6. Wire collapsible headings & Table of Contents in Read view
  setupReadHeadingsAndToc(preview);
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

function renderNoteListOnly(): void {
  const listEl = document.getElementById('note-list');
  if (!listEl) return;
  listEl.innerHTML = renderNoteCardsHtml(getFilteredNotes());
  wireNoteListClicks();
}

function renderSidebarOnly(): void {
  const treeEl = document.getElementById('tag-tree');
  if (!treeEl) return;
  treeEl.innerHTML = renderTagTreeHtml(buildTagTree(state.notes));
  wireSidebarTagClicks();

  const allCount = document.getElementById('count-all');
  const starredCount = document.getElementById('count-starred');
  const todoCount = document.getElementById('count-todo');
  const untaggedCount = document.getElementById('count-untagged');
  if (allCount) allCount.textContent = String(state.notes.length);
  if (starredCount) {
    starredCount.textContent = String(
      state.notes.filter((n) => state.starredNotes.has(n.pathLower)).length,
    );
  }
  if (todoCount) {
    todoCount.textContent = String(state.notes.filter((n) => hasOpenTodo(n.content)).length);
  }
  if (untaggedCount) {
    untaggedCount.textContent = String(state.notes.filter((n) => n.tags.length === 0).length);
  }
}

function renderNoteBreadcrumbs(note: Note): void {
  const container = document.getElementById('note-breadcrumbs');
  if (!container) return;

  const rootDisplay =
    state.mode === 'gdrive' ? state.gdriveFolderName : state.folderPath;
  const crumbs = getNoteBreadcrumbs(note, state.notes, rootDisplay);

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
    btn.addEventListener('click', async () => {
      await flushPendingSave();
      state.selectedNotePath = btn.dataset.crumbNote!;
      state.filter = { kind: 'all' };
      state.searchQuery = '';
      state.saveState = 'saved';
      state.mobilePane = 'editor';
      renderApp();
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
                const subCount = countNestedItemsForNote(child, state.notes, state.folders);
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
  const summary = getChildrenForNote(note, state.notes, state.folders);
  const directNotesHtml = summary.directNotes
    .map((child) => {
      const subCount = countNestedItemsForNote(child, state.notes, state.folders);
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
                <button type="button" data-inside-kind="canvas">.canvas</button>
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
    btn.addEventListener('click', async () => {
      await flushPendingSave();
      state.selectedNotePath = btn.dataset.insideNote!;
      state.filter = { kind: 'all' };
      state.searchQuery = '';
      state.saveState = 'saved';
      state.mobilePane = 'editor';
      renderApp();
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
    let chosenKind: 'markdown' | 'canvas' = 'markdown';

    for (const kBtn of container.querySelectorAll<HTMLButtonElement>('[data-inside-kind]')) {
      kBtn.addEventListener('click', () => {
        chosenKind = (kBtn.dataset.insideKind as 'markdown' | 'canvas') || 'markdown';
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
  const backlinks = findBacklinks(note, state.notes);
  if (backlinks.length === 0) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }

  container.hidden = false;
  container.innerHTML = `
    <details class="backlinks-panel" open>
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
    btn.addEventListener('click', async () => {
      await flushPendingSave();
      state.selectedNotePath = btn.dataset.backlinkPath!;
      state.saveState = 'saved';
      state.mobilePane = 'editor';
      renderApp();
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
        state.filter = { kind: 'tag', tag };
        // Expand parent segments
        const parts = tag.toLowerCase().split('/');
        let acc = '';
        for (let i = 0; i < parts.length - 1; i++) {
          acc = acc ? `${acc}/${parts[i]}` : parts[i];
          state.expandedTags.add(acc);
        }
        saveExpandedTags(state.expandedTags);
        renderApp();
      });
    }
  }
  if (statsEl) {
    if (isCanvasFile(note.name)) {
      const counts = getCanvasCounts(note.content);
      statsEl.textContent = `${counts.nodes} ${counts.nodes === 1 ? 'card' : 'cards'} · ${counts.edges} ${counts.edges === 1 ? 'link' : 'links'}`;
    } else {
      const words = countWords(note.content);
      statsEl.textContent = `${words} ${words === 1 ? 'word' : 'words'} · ${note.content.length} chars`;
    }
  }
}

function wireSidebarTagClicks(): void {
  for (const btn of appRoot.querySelectorAll<HTMLButtonElement>('[data-toggle-tag]')) {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const key = btn.dataset.toggleTag!;
      if (state.expandedTags.has(key)) {
        state.expandedTags.delete(key);
      } else {
        state.expandedTags.add(key);
      }
      saveExpandedTags(state.expandedTags);
      renderSidebarOnly();
    });
  }

  for (const btn of appRoot.querySelectorAll<HTMLButtonElement>('[data-select-tag]')) {
    btn.addEventListener('click', () => {
      state.filter = { kind: 'tag', tag: btn.dataset.selectTag! };
      state.mobilePane = 'list';
      const filtered = getFilteredNotes();
      if (!filtered.some((n) => n.pathLower === state.selectedNotePath)) {
        state.selectedNotePath = filtered[0]?.pathLower ?? null;
      }
      renderApp();
    });
  }
}

function wireNoteListClicks(): void {
  for (const toggleBtn of appRoot.querySelectorAll<HTMLButtonElement>('[data-toggle-thread]')) {
    toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const path = toggleBtn.dataset.toggleThread!;
      if (state.expandedThreads.has(path)) {
        state.expandedThreads.delete(path);
      } else {
        state.expandedThreads.add(path);
      }
      saveStringSet(EXPANDED_THREADS_KEY, state.expandedThreads);
      renderNoteListOnly();
    });
  }

  for (const card of appRoot.querySelectorAll<HTMLElement>('[data-note-path]')) {
    const openCard = async () => {
      const targetPath = card.dataset.notePath!;
      if (targetPath === state.selectedNotePath) {
        if (state.mobilePane !== 'editor') {
          state.mobilePane = 'editor';
          const ws = appRoot.querySelector<HTMLElement>('.workspace');
          if (ws) ws.dataset.mobilePane = 'editor';
        }
        return;
      }
      await flushPendingSave();
      state.selectedNotePath = targetPath;
      state.saveState = dirtyNotePaths.has(targetPath) ? 'unsaved' : 'saved';
      state.mobilePane = 'editor';
      renderApp();
    };
    card.addEventListener('click', () => {
      void openCard();
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        void openCard();
      }
    });
  }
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

function renderWorkspace(): void {
  if (bearEditor) {
    bearEditor.destroy();
    bearEditor = null;
  }
  if (canvasEditor) {
    canvasEditor.destroy();
    canvasEditor = null;
  }

  const tagTree = buildTagTree(state.notes);
  const starredCount = state.notes.filter((n) => state.starredNotes.has(n.pathLower)).length;
  const todoCount = state.notes.filter((n) => hasOpenTodo(n.content, n.name)).length;
  const untaggedCount = state.notes.filter((n) => n.tags.length === 0).length;
  const filteredNotes = getFilteredNotes();
  const activeNote = getSelectedNote();
  const activeIsCanvas = activeNote ? isCanvasFile(activeNote.name) : false;
  const activePinned = activeNote ? state.pinnedNotes.has(activeNote.pathLower) : false;
  const activeStarred = activeNote ? state.starredNotes.has(activeNote.pathLower) : false;

  appRoot.innerHTML = `
    <div class="workspace" data-mobile-pane="${state.mobilePane}" data-hide-sidebar="${state.hideSidebar}" data-hide-list="${state.hideList}">
      <!-- Pane 1: Nested Tags Sidebar -->
      <aside class="pane sidebar-pane" aria-label="Tags and collections">
        <div class="sidebar-header">
          <div class="sidebar-brand">
            <span class="sidebar-brand-dot"></span>
            <span>Dropbox Bear</span>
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
          <button type="button" id="open-settings-btn" class="icon-btn" title="Settings" aria-label="Open settings">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          </button>
        </div>

        <nav class="sidebar-scroll">
          <button type="button" class="nav-item ${state.filter.kind === 'all' ? 'active' : ''}" id="filter-all-btn">
            <span class="nav-item-label">All Notes</span>
            <span class="nav-item-count" id="count-all">${state.notes.length}</span>
          </button>
          <button type="button" class="nav-item ${state.filter.kind === 'starred' ? 'active' : ''}" id="filter-starred-btn">
            <span class="nav-item-label">Starred</span>
            <span class="nav-item-count" id="count-starred">${starredCount}</span>
          </button>
          <button type="button" class="nav-item ${state.filter.kind === 'todo' ? 'active' : ''}" id="filter-todo-btn">
            <span class="nav-item-label">Todo</span>
            <span class="nav-item-count" id="count-todo">${todoCount}</span>
          </button>
          <button type="button" class="nav-item ${state.filter.kind === 'untagged' ? 'active' : ''}" id="filter-untagged-btn">
            <span class="nav-item-label">Untagged</span>
            <span class="nav-item-count" id="count-untagged">${untaggedCount}</span>
          </button>

          <div class="sidebar-section-label">Tags</div>
          <div id="tag-tree">
            ${
              tagTree.length > 0
                ? renderTagTreeHtml(tagTree)
                : '<p style="padding: 4px 10px; font-size: 12px; color: var(--text-muted); margin: 0;">Add #tags or #parent/child in any note.</p>'
            }
          </div>
        </nav>

        <div class="sidebar-footer">
          <span class="sidebar-folder-pill" title="${escapeHtml(state.mode === 'gdrive' ? state.gdriveFolderName : state.folderPath)}">${escapeHtml(state.mode === 'gdrive' ? state.gdriveFolderName : state.folderPath)}</span>
          ${
            state.mode === 'dropbox' ||
            state.mode === 'gdrive' ||
            (state.mode === 'local' && getLocalSession()?.rootHandle)
              ? `<button type="button" id="sync-now-btn" class="icon-btn" title="${
                  state.mode === 'dropbox'
                    ? 'Sync with Dropbox'
                    : state.mode === 'gdrive'
                      ? 'Sync with Google Drive'
                      : 'Rescan local folder'
                }" aria-label="Refresh notes">${state.syncing ? '…' : '↻'}</button>`
              : ''
          }
        </div>
      </aside>

      <!-- Pane 2: Note List -->
      <section class="pane list-pane" aria-label="Notes list">
        <div class="list-header">
          <div class="list-header-top">
            <button type="button" class="icon-btn mobile-back-btn" id="mobile-to-sidebar" aria-label="Show tags">&lsaquo; Tags</button>
            <h2 class="list-heading">${escapeHtml(getFilterHeading())}</h2>
            <div class="list-header-actions">
              <select id="sort-select" class="sort-select" aria-label="Sort notes" title="Sort notes">
                <option value="modified-desc" ${state.sortOrder === 'modified-desc' ? 'selected' : ''}>Newest</option>
                <option value="modified-asc" ${state.sortOrder === 'modified-asc' ? 'selected' : ''}>Oldest</option>
                <option value="title-asc" ${state.sortOrder === 'title-asc' ? 'selected' : ''}>A &rarr; Z</option>
                <option value="title-desc" ${state.sortOrder === 'title-desc' ? 'selected' : ''}>Z &rarr; A</option>
              </select>
              <button type="button" id="new-note-btn" class="btn-primary" style="padding: 5px 10px; font-size: 12.5px;" title="New Note (Cmd/Ctrl+N)">+ New</button>
            </div>
          </div>
          <div class="search-wrap">
            <input
              id="search-input"
              class="search-input"
              type="search"
              placeholder="Search notes or #tags..."
              value="${escapeHtml(state.searchQuery)}"
              aria-label="Search notes"
            />
          </div>
        </div>
        <div id="sync-banner" class="sync-banner" ${state.syncMessage ? '' : 'hidden'}>
          <span>${escapeHtml(state.syncMessage ?? '')}</span>
          <button type="button" id="dismiss-banner-btn" class="icon-btn" style="padding: 0 4px;" aria-label="Dismiss">&times;</button>
        </div>
        <div id="note-list" class="note-list">
          ${renderNoteCardsHtml(filteredNotes)}
        </div>
      </section>

      <!-- Pane 3: Markdown Editor & Preview -->
      <main class="pane editor-pane" aria-label="Note editor">
        ${
          activeNote
            ? `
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
              </span>
              <span class="editor-filename" title="${escapeHtml(activeNote.pathDisplay)}">${escapeHtml(activeNote.name)}</span>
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
                    : `
                  <button type="button" data-editor-mode="live" class="${state.editorMode === 'live' ? 'active' : ''}">Live</button>
                  <button type="button" data-editor-mode="source" class="${state.editorMode === 'source' ? 'active' : ''}">Source</button>
                  <button type="button" data-editor-mode="preview" class="${state.editorMode === 'preview' ? 'active' : ''}">Read</button>
                `
                }
              </div>
              <button type="button" id="save-now-btn" class="btn-secondary" style="padding: 5px 10px; font-size: 12px;" title="${
                state.mode === 'local' && !state.localWritable
                  ? `Download edited ${activeIsCanvas ? '.canvas' : '.md'} file`
                  : 'Save (Cmd/Ctrl+S)'
              }">${state.mode === 'local' && !state.localWritable ? (activeIsCanvas ? 'Download .canvas' : 'Download .md') : 'Save'}</button>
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

          <div id="note-breadcrumbs" class="note-breadcrumbs" hidden></div>

          <div class="editor-body ${activeIsCanvas && state.editorMode !== 'source' ? 'is-canvas' : ''}" data-mode="${state.editorMode}">
            ${
              activeIsCanvas && state.editorMode !== 'source'
                ? `<div id="canvas-editor-host" class="canvas-editor-host"></div>`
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
        `
            : `
          <div class="empty-state">
            <div>
              <h2>Select or create a note</h2>
              <p>Your Markdown files in <code>${escapeHtml(state.folderPath)}</code> will appear here.</p>
              <button type="button" id="empty-new-note-btn" class="btn-primary">+ Create New Note</button>
            </div>
          </div>
        `
        }
      </main>
    </div>
  `;

  // Wire Sidebar controls
  document.getElementById('open-settings-btn')?.addEventListener('click', openSettingsDialog);
  document.getElementById('sync-now-btn')?.addEventListener('click', () => {
    if (state.mode === 'dropbox') void syncWithDropbox(false);
    else if (state.mode === 'gdrive') void syncWithGoogleDrive(false);
    else if (state.mode === 'local') void refreshLocalFolder();
  });
  document.getElementById('filter-all-btn')?.addEventListener('click', () => {
    state.filter = { kind: 'all' };
    state.mobilePane = 'list';
    renderApp();
  });
  document.getElementById('filter-starred-btn')?.addEventListener('click', () => {
    state.filter = { kind: 'starred' };
    state.mobilePane = 'list';
    const filtered = getFilteredNotes();
    if (!filtered.some((n) => n.pathLower === state.selectedNotePath)) {
      state.selectedNotePath = filtered[0]?.pathLower ?? null;
    }
    renderApp();
  });
  document.getElementById('filter-todo-btn')?.addEventListener('click', () => {
    state.filter = { kind: 'todo' };
    state.mobilePane = 'list';
    const filtered = getFilteredNotes();
    if (!filtered.some((n) => n.pathLower === state.selectedNotePath)) {
      state.selectedNotePath = filtered[0]?.pathLower ?? null;
    }
    renderApp();
  });
  document.getElementById('filter-untagged-btn')?.addEventListener('click', () => {
    state.filter = { kind: 'untagged' };
    state.mobilePane = 'list';
    renderApp();
  });
  wireSidebarTagClicks();

  // Wire List controls
  document.getElementById('new-note-btn')?.addEventListener('click', openNewNoteDialog);
  document.getElementById('empty-new-note-btn')?.addEventListener('click', openNewNoteDialog);
  document.getElementById('dismiss-banner-btn')?.addEventListener('click', () => {
    state.syncMessage = null;
    renderSyncBanner();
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
  searchInput?.addEventListener('input', () => {
    state.searchQuery = searchInput.value;
    renderNoteListOnly();
  });

  document.getElementById('mobile-to-sidebar')?.addEventListener('click', () => {
    state.mobilePane = 'sidebar';
    renderApp();
  });
  document.getElementById('mobile-to-list')?.addEventListener('click', () => {
    state.mobilePane = 'list';
    renderApp();
  });

  wireNoteListClicks();

  // Wire Editor controls
  if (activeNote) {
    updateSaveBadge();
    renderNoteBreadcrumbs(activeNote);
    renderNoteInsidePanel(activeNote);
    renderEditorFooterTags(activeNote);
    renderBacklinksPanel(activeNote);

    document.getElementById('toggle-focus-btn')?.addEventListener('click', toggleFocusMode);
    document.getElementById('toggle-sidebar-btn')?.addEventListener('click', toggleSidebarPane);

    for (const modeBtn of appRoot.querySelectorAll<HTMLButtonElement>('[data-editor-mode]')) {
      modeBtn.addEventListener('click', () => {
        const nextMode = modeBtn.dataset.editorMode as EditorMode;
        const prevMode = state.editorMode;
        state.editorMode = nextMode;
        localStorage.setItem(EDITOR_MODE_KEY, state.editorMode);

        // If switching between live and source while BearEditor is mounted on a Markdown note, reconfigure in place
        if (!activeIsCanvas && bearEditor && prevMode !== 'preview' && nextMode !== 'preview') {
          bearEditor.setLiveMode(nextMode === 'live');
          for (const b of appRoot.querySelectorAll<HTMLButtonElement>('[data-editor-mode]')) {
            b.classList.toggle('active', b.dataset.editorMode === nextMode);
          }
        } else {
          renderWorkspace();
        }
      });
    }

    document.getElementById('save-now-btn')?.addEventListener('click', () => {
      if (state.mode === 'local' && !state.localWritable) {
        downloadNoteAsFile(activeNote);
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
    document.getElementById('delete-note-btn')?.addEventListener('click', openDeleteDialog);

    const resolveImg =
      state.mode === 'dropbox'
        ? (src: string) => resolveDropboxImageUrl(src, activeNote.pathDisplay)
        : state.mode === 'gdrive'
          ? (src: string) => resolveDriveImageUrl(src, activeNote.pathDisplay)
          : state.mode === 'local'
            ? (src: string) => resolveLocalImageUrl(src, activeNote.pathDisplay)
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
          renderSidebarOnly();
          renderNoteListOnly();
          renderEditorFooterTags(liveNote);
          renderBacklinksPanel(liveNote);
        },
        onWikilinkClick: (target) => {
          void openOrCreateWikilink(target);
        },
        resolveFileNote: (filePath) => resolveNoteByWikilink(filePath, state.notes),
        resolveImageUrl: resolveImg,
        listVaultFiles: () => state.notes,
      });
    }

    const editorHost = document.getElementById('bear-editor-host');
    if (editorHost) {
      bearEditor = new BearEditor({
        parent: editorHost,
        doc: activeNote.content,
        liveMode: !activeIsCanvas && state.editorMode === 'live',
        onChange: (val) => {
          const liveNote = applyNoteEdit(state.selectedNotePath ?? activeNote.pathLower, val);
          if (!liveNote) return;

          scheduleAutosave();
          renderSidebarOnly();
          renderNoteListOnly();
          renderEditorFooterTags(liveNote);
          renderBacklinksPanel(liveNote);
        },
        onTagClick: (tag) => {
          state.filter = { kind: 'tag', tag };
          const parts = tag.toLowerCase().split('/');
          let acc = '';
          for (let i = 0; i < parts.length - 1; i++) {
            acc = acc ? `${acc}/${parts[i]}` : parts[i];
            state.expandedTags.add(acc);
          }
          saveExpandedTags(state.expandedTags);
          renderApp();
        },
        onWikilinkClick: (target) => {
          void openOrCreateWikilink(target);
        },
        resolveImageUrl: resolveImg,
      });
    }

    if (!activeIsCanvas && state.editorMode === 'preview') {
      void updatePreview(activeNote.content);
    }
  }
}

function renderApp(): void {
  if (state.mode === 'auth') {
    renderAuthScreen();
  } else {
    renderWorkspace();
  }
}

// ---------- Global Keyboard Shortcuts ----------
window.addEventListener('keydown', (e) => {
  if (state.mode === 'auth') return;
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 's') {
    e.preventDefault();
    void saveCurrentNote(false);
  } else if (mod && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    openNewNoteDialog();
  } else if (mod && (e.key === '=' || e.key === '+')) {
    e.preventDefault();
    syncFontSizeControls(applyFontSize(getStoredFontSize() + 1));
  } else if (mod && e.key === '-') {
    e.preventDefault();
    syncFontSizeControls(applyFontSize(getStoredFontSize() - 1));
  } else if (mod && e.key === '0') {
    e.preventDefault();
    syncFontSizeControls(applyFontSize(DEFAULT_FONT_SIZE));
  } else if (mod && e.key === '\\') {
    e.preventDefault();
    if (e.shiftKey) {
      toggleSidebarPane();
    } else {
      toggleFocusMode();
    }
  }
});

// Auto-sync when returning to the tab
window.addEventListener('focus', () => {
  if (
    state.mode === 'dropbox' &&
    state.saveState === 'saved' &&
    activeSavePromise === null &&
    dirtyNotePaths.size === 0
  ) {
    void syncWithDropbox(false);
  }
});

// ---------- Bootstrap ----------
async function init(): Promise<void> {
  applyFont(getStoredFont());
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
    state.mode = 'dropbox';
    // Hydrate from IndexedDB cache immediately and refresh derived inline tags
    const cached = await loadCachedNotes();
    state.notes = cached.map((n) => {
      const title = extractNoteTitle(n.content, n.name);
      return {
        ...n,
        title,
        snippet: extractNoteSnippet(n.content, title, n.name),
        tags: extractTags(n.content, n.name),
      };
    });
    state.selectedNotePath = getFilteredNotes()[0]?.pathLower ?? null;
    renderApp();

    // Fetch account info & run live Dropbox sync in parallel
    getCurrentAccount()
      .then((acc) => {
        state.account = acc;
      })
      .catch(() => {
        // Ignore non-fatal account display fetch errors
      });
    await syncWithDropbox(false);
  } else if (googleToken && Date.now() < googleToken.expiresAt) {
    state.mode = 'gdrive';
    renderApp();
    getGoogleDriveAccount()
      .then((acc) => {
        state.account = acc;
      })
      .catch(() => {
        // Ignore non-fatal account display fetch errors
      });
    await syncWithGoogleDrive(true);
  } else {
    state.mode = 'auth';
    renderApp();
  }
}

void init();
