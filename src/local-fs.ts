import { invoke, isTauri } from '@tauri-apps/api/core';
import { open as tauriOpenDialog } from '@tauri-apps/plugin-dialog';
import {
  mkdir as tauriMkdir,
  readDir as tauriReadDir,
  readFile as tauriReadFile,
  readTextFile as tauriReadTextFile,
  remove as tauriRemove,
  stat as tauriStat,
  writeTextFile as tauriWriteTextFile,
} from '@tauri-apps/plugin-fs';
import {
  clearRememberedLocalDirHandle,
  loadRememberedLocalDirHandle,
  saveRememberedLocalDirHandle,
} from './cache';
import { extractNoteSnippet, extractNoteTitle, extractTags, isSupportedNoteFile } from './tags';
import type { Note } from './types';

// Minimal TypeScript definitions for the File System Access API
interface FSPermissionDescriptor {
  mode?: 'read' | 'readwrite';
}

interface FSHandle {
  readonly kind: 'file' | 'directory';
  readonly name: string;
}

interface FSFileWritable {
  write(data: string | Blob | BufferSource): Promise<void>;
  close(): Promise<void>;
}

interface FSFileHandle extends FSHandle {
  readonly kind: 'file';
  getFile(): Promise<File>;
  createWritable(): Promise<FSFileWritable>;
}

export interface FSDirectoryHandle extends FSHandle {
  readonly kind: 'directory';
  values(): AsyncIterableIterator<FSHandle>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FSDirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FSFileHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  queryPermission?(desc?: FSPermissionDescriptor): Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?(desc?: FSPermissionDescriptor): Promise<'granted' | 'denied' | 'prompt'>;
}

declare global {
  interface Window {
    showDirectoryPicker?: (options?: {
      id?: string;
      mode?: 'read' | 'readwrite';
    }) => Promise<FSDirectoryHandle>;
  }
}

const IGNORED_DIRS = new Set([
  '.git',
  '.obsidian',
  '.trash',
  '.vscode',
  'node_modules',
  '.netlify',
]);

export interface LocalFolderSession {
  folderName: string;
  writable: boolean;
  rootHandle: FSDirectoryHandle | null;
  fileHandles: Map<string, { fileHandle: FSFileHandle; parentDir: FSDirectoryHandle }>;
  tauriRootPath: string | null;
  tauriFilePaths: Map<string, string>;
  cachedNotes: Map<string, Note>;
  folders: string[];
  fallbackFiles: Map<string, File>;
  blobUrls: Map<string, string>;
}

const LOCAL_READ_CONCURRENCY = 24;

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let idx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      await worker(items[idx++]);
    }
  });
  await Promise.all(runners);
}

let activeSession: LocalFolderSession | null = null;

export function supportsDirectoryPicker(): boolean {
  return isTauri() || typeof window.showDirectoryPicker === 'function';
}

export function getLocalSession(): LocalFolderSession | null {
  return activeSession;
}

export function getLocalNoteAbsolutePath(pathLower: string): string | null {
  if (!activeSession?.tauriRootPath) return null;
  return activeSession.tauriFilePaths.get(pathLower) ?? null;
}

export async function revealLocalNoteInExplorer(pathLower: string): Promise<void> {
  if (!isTauri()) {
    throw new Error('Show in File Explorer is only available in the desktop app.');
  }
  const absPath = getLocalNoteAbsolutePath(pathLower);
  if (!absPath) {
    throw new Error('Could not find this file in the current local folder.');
  }
  await invoke('reveal_in_file_explorer', { path: absPath });
}

export function closeLocalSession(): void {
  if (activeSession) {
    for (const url of activeSession.blobUrls.values()) {
      URL.revokeObjectURL(url);
    }
    activeSession = null;
  }
}

function buildLocalNote(
  pathDisplay: string,
  name: string,
  lastModifiedMs: number,
  content: string,
  stableId?: string,
): Note {
  const pathLower = pathDisplay.toLowerCase();
  const title = extractNoteTitle(content, name);
  const snippet = extractNoteSnippet(content, title, name);
  const tags = extractTags(content, name);
  return {
    id: stableId ?? `local:${pathLower}`,
    pathLower,
    pathDisplay,
    name,
    rev: String(lastModifiedMs),
    serverModified: new Date(lastModifiedMs).toISOString(),
    content,
    title,
    snippet,
    tags,
  };
}

function getTauriStableId(info: {
  dev: number | null;
  ino: number | null;
  nlink: number | null;
}): string | undefined {
  if (info.dev !== null && info.ino !== null && (info.nlink === null || info.nlink <= 1)) {
    return `local-ino:${info.dev}:${info.ino}`;
  }
  return undefined;
}

interface DiscoveredLocalFile {
  fh: FSFileHandle;
  parentDir: FSDirectoryHandle;
  pathDisplay: string;
  name: string;
}

async function collectDirectoryEntries(
  dirHandle: FSDirectoryHandle,
  prefix: string,
  discovered: DiscoveredLocalFile[],
  folders: string[],
): Promise<void> {
  const subdirs: Array<{ handle: FSDirectoryHandle; path: string }> = [];
  for await (const entry of dirHandle.values()) {
    if (entry.kind === 'directory') {
      if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue;
      const subPath = `${prefix}/${entry.name}`;
      folders.push(subPath);
      subdirs.push({ handle: entry as FSDirectoryHandle, path: subPath });
    } else if (entry.kind === 'file' && isSupportedNoteFile(entry.name)) {
      discovered.push({
        fh: entry as FSFileHandle,
        parentDir: dirHandle,
        pathDisplay: `${prefix}/${entry.name}`,
        name: entry.name,
      });
    }
  }
  for (const sub of subdirs) {
    await collectDirectoryEntries(sub.handle, sub.path, discovered, folders);
  }
}

async function scanDirectoryHandle(
  dirHandle: FSDirectoryHandle,
  prefix: string,
  notes: Note[],
  fileHandles: Map<string, { fileHandle: FSFileHandle; parentDir: FSDirectoryHandle }>,
  folders: string[],
  previousNotes?: Map<string, Note>,
): Promise<void> {
  const discovered: DiscoveredLocalFile[] = [];
  await collectDirectoryEntries(dirHandle, prefix, discovered, folders);

  await runWithConcurrency(discovered, LOCAL_READ_CONCURRENCY, async (item) => {
    const file = await item.fh.getFile();
    const pathLower = item.pathDisplay.toLowerCase();
    fileHandles.set(pathLower, { fileHandle: item.fh, parentDir: item.parentDir });

    const prev = previousNotes?.get(pathLower);
    if (
      prev &&
      prev.rev === String(file.lastModified) &&
      prev.pathDisplay === item.pathDisplay &&
      prev.name === item.name
    ) {
      notes.push(prev);
      return;
    }

    const content = await file.text();
    const note = buildLocalNote(item.pathDisplay, item.name, file.lastModified, content);
    notes.push(note);
  });
}

interface DiscoveredTauriFile {
  absPath: string;
  pathDisplay: string;
  name: string;
}

function joinTauriPath(base: string, ...parts: string[]): string {
  const cleanBase = base.replace(/[/\\]+$/, '');
  const cleanParts = parts
    .map((p) => p.replace(/^[/\\]+|[/\\]+$/g, ''))
    .filter(Boolean);
  if (cleanParts.length === 0) return cleanBase || '/';
  return `${cleanBase}/${cleanParts.join('/')}`;
}

function extractFolderBaseName(absPath: string): string {
  const trimmed = absPath.replace(/[/\\]+$/, '');
  const parts = trimmed.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] || 'Local Folder';
}

function guessImageMimeType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.ico')) return 'image/x-icon';
  return 'application/octet-stream';
}

async function collectTauriDirectoryEntries(
  dirPath: string,
  prefix: string,
  discovered: DiscoveredTauriFile[],
  folders: string[],
): Promise<void> {
  const entries = await tauriReadDir(dirPath);
  const subdirs: Array<{ absPath: string; pathDisplay: string }> = [];
  for (const entry of entries) {
    if (!entry.name) continue;
    if (entry.isDirectory) {
      if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue;
      const subPath = `${prefix}/${entry.name}`;
      folders.push(subPath);
      subdirs.push({ absPath: joinTauriPath(dirPath, entry.name), pathDisplay: subPath });
    } else if (entry.isFile && isSupportedNoteFile(entry.name)) {
      discovered.push({
        absPath: joinTauriPath(dirPath, entry.name),
        pathDisplay: `${prefix}/${entry.name}`,
        name: entry.name,
      });
    }
  }
  for (const sub of subdirs) {
    await collectTauriDirectoryEntries(sub.absPath, sub.pathDisplay, discovered, folders);
  }
}

async function scanTauriDirectory(
  rootPath: string,
  prefix: string,
  notes: Note[],
  tauriFilePaths: Map<string, string>,
  folders: string[],
  previousNotes?: Map<string, Note>,
): Promise<void> {
  const discovered: DiscoveredTauriFile[] = [];
  await collectTauriDirectoryEntries(rootPath, prefix, discovered, folders);

  await runWithConcurrency(discovered, LOCAL_READ_CONCURRENCY, async (item) => {
    const info = await tauriStat(item.absPath);
    const lastModifiedMs = info.mtime ? info.mtime.getTime() : Date.now();
    const pathLower = item.pathDisplay.toLowerCase();
    tauriFilePaths.set(pathLower, item.absPath);

    const prev = previousNotes?.get(pathLower);
    const stableId = getTauriStableId(info);
    if (
      prev &&
      prev.rev === String(lastModifiedMs) &&
      prev.pathDisplay === item.pathDisplay &&
      prev.name === item.name &&
      (!stableId || prev.id === stableId)
    ) {
      notes.push(prev);
      return;
    }

    const content = await tauriReadTextFile(item.absPath);
    const note = buildLocalNote(item.pathDisplay, item.name, lastModifiedMs, content, stableId);
    notes.push(note);
  });
}

async function ensureTauriSubdir(
  rootPath: string,
  folderName: string,
  targetFolderDisplay?: string,
): Promise<{ absDirPath: string; dirPathDisplay: string }> {
  const rootPrefix = `/${folderName}`;
  if (!targetFolderDisplay) {
    return { absDirPath: rootPath, dirPathDisplay: rootPrefix };
  }
  const norm = targetFolderDisplay.replace(/\/+$/, '');
  if (norm.toLowerCase() === rootPrefix.toLowerCase()) {
    return { absDirPath: rootPath, dirPathDisplay: rootPrefix };
  }
  let rel = norm;
  if (norm.toLowerCase().startsWith(`${rootPrefix.toLowerCase()}/`)) {
    rel = norm.slice(rootPrefix.length + 1);
  } else {
    rel = norm.replace(/^\/+/, '');
  }
  const segments = rel.split('/').filter(Boolean);
  let absDirPath = rootPath;
  let currentPath = rootPrefix;
  for (const seg of segments) {
    absDirPath = joinTauriPath(absDirPath, seg);
    currentPath = `${currentPath}/${seg}`;
    if (activeSession && !activeSession.folders.some((f) => f.toLowerCase() === currentPath.toLowerCase())) {
      activeSession.folders.push(currentPath);
    }
  }
  if (segments.length > 0) {
    await tauriMkdir(absDirPath, { recursive: true });
  }
  return { absDirPath, dirPathDisplay: currentPath };
}

async function openTauriLocalFolder(dirPath: string): Promise<{
  session: LocalFolderSession;
  notes: Note[];
}> {
  const folderName = extractFolderBaseName(dirPath);
  const tauriFilePaths = new Map<string, string>();
  const notes: Note[] = [];
  const folders: string[] = [];
  await scanTauriDirectory(dirPath, `/${folderName}`, notes, tauriFilePaths, folders);

  closeLocalSession();
  activeSession = {
    folderName,
    writable: true,
    rootHandle: null,
    fileHandles: new Map(),
    tauriRootPath: dirPath,
    tauriFilePaths,
    cachedNotes: new Map(notes.map((n) => [n.pathLower, n])),
    folders,
    fallbackFiles: new Map(),
    blobUrls: new Map(),
  };

  return { session: activeSession, notes };
}

async function openWebDirectoryHandle(
  rootHandle: FSDirectoryHandle,
  requestPermissionIfNeeded: boolean,
): Promise<{
  session: LocalFolderSession;
  notes: Note[];
} | null> {
  let writable = true;
  if (rootHandle.queryPermission) {
    let rwPerm = await rootHandle.queryPermission({ mode: 'readwrite' });
    if (rwPerm !== 'granted' && requestPermissionIfNeeded && rootHandle.requestPermission) {
      rwPerm = await rootHandle.requestPermission({ mode: 'readwrite' });
    }
    if (rwPerm === 'granted') {
      writable = true;
    } else {
      let readPerm = await rootHandle.queryPermission({ mode: 'read' });
      if (readPerm !== 'granted' && requestPermissionIfNeeded && rootHandle.requestPermission) {
        readPerm = await rootHandle.requestPermission({ mode: 'read' });
      }
      if (readPerm !== 'granted') {
        return null;
      }
      writable = false;
    }
  }

  const fileHandles = new Map<string, { fileHandle: FSFileHandle; parentDir: FSDirectoryHandle }>();
  const notes: Note[] = [];
  const folders: string[] = [];
  await scanDirectoryHandle(rootHandle, `/${rootHandle.name}`, notes, fileHandles, folders);

  closeLocalSession();
  activeSession = {
    folderName: rootHandle.name,
    writable,
    rootHandle,
    fileHandles,
    tauriRootPath: null,
    tauriFilePaths: new Map(),
    cachedNotes: new Map(notes.map((n) => [n.pathLower, n])),
    folders,
    fallbackFiles: new Map(),
    blobUrls: new Map(),
  };

  return { session: activeSession, notes };
}

export async function clearRememberedLocalFolder(): Promise<void> {
  if (isTauri()) {
    try {
      await invoke('clear_remembered_local_folder');
    } catch {
      // Ignore persistence errors
    }
  }
  await clearRememberedLocalDirHandle();
}

/**
 * Restore the last opened local folder on app startup (automatic on Tauri desktop,
 * and automatic on web browsers that persist directory permissions).
 */
export async function restoreRememberedLocalFolder(): Promise<{
  session: LocalFolderSession;
  notes: Note[];
} | null> {
  if (isTauri()) {
    const savedPath = await invoke<string | null>('restore_remembered_local_folder');
    if (!savedPath) return null;
    return await openTauriLocalFolder(savedPath);
  }

  if (typeof window.showDirectoryPicker !== 'function') {
    return null;
  }

  const handle = await loadRememberedLocalDirHandle<FSDirectoryHandle>();
  if (!handle) return null;
  return await openWebDirectoryHandle(handle, false);
}

/**
 * Return the remembered browser directory name when permission needs a user click to reopen.
 */
export async function getRememberedWebLocalFolderName(): Promise<string | null> {
  if (isTauri() || typeof window.showDirectoryPicker !== 'function') {
    return null;
  }
  const handle = await loadRememberedLocalDirHandle<FSDirectoryHandle>();
  return handle?.name ?? null;
}

/**
 * Re-request permission for a remembered browser directory inside a user click gesture.
 */
export async function reopenRememberedWebLocalFolder(): Promise<{
  session: LocalFolderSession;
  notes: Note[];
} | null> {
  if (isTauri() || typeof window.showDirectoryPicker !== 'function') {
    return null;
  }
  const handle = await loadRememberedLocalDirHandle<FSDirectoryHandle>();
  if (!handle) return null;
  return await openWebDirectoryHandle(handle, true);
}

/**
 * Open a local folder using native Tauri dialog/fs when running in Tauri,
 * or the browser File System Access API (Chrome/Edge/Arc/Brave).
 */
export async function openLocalFolderPicker(): Promise<{
  session: LocalFolderSession;
  notes: Note[];
}> {
  if (isTauri()) {
    const selected = await tauriOpenDialog({
      directory: true,
      multiple: false,
      recursive: true,
    });
    if (!selected || Array.isArray(selected)) {
      throw new DOMException('Folder selection cancelled.', 'AbortError');
    }

    const result = await openTauriLocalFolder(selected);
    try {
      await invoke('remember_local_folder', { path: selected });
    } catch {
      // Non-fatal if persisting fails
    }
    return result;
  }

  if (!window.showDirectoryPicker) {
    throw new Error('Your browser does not support direct folder access.');
  }

  const rootHandle = await window.showDirectoryPicker({
    id: 'dropbox-bear-local',
    mode: 'readwrite',
  });

  const result = await openWebDirectoryHandle(rootHandle, true);
  if (!result) {
    throw new Error('Permission to access the selected folder was not granted.');
  }
  await saveRememberedLocalDirHandle(rootHandle);
  return result;
}

/**
 * Fallback for browsers without showDirectoryPicker (Safari/Firefox):
 * reads all .md files and assets from a <input type="file" webkitdirectory> FileList.
 */
export async function openLocalFolderFromFileList(files: FileList): Promise<{
  session: LocalFolderSession;
  notes: Note[];
}> {
  closeLocalSession();
  const fallbackFiles = new Map<string, File>();
  const notes: Note[] = [];
  let folderName = 'Local Folder';

  const noteFiles: Array<{ file: File; pathDisplay: string }> = [];
  for (const file of Array.from(files)) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const segments = rel.split('/').filter(Boolean);
    if (segments.length > 1 && folderName === 'Local Folder') {
      folderName = segments[0];
    }
    // Skip hidden/ignored folders
    if (segments.slice(0, -1).some((s) => s.startsWith('.') || IGNORED_DIRS.has(s))) {
      continue;
    }

    const pathDisplay = '/' + segments.join('/');
    fallbackFiles.set(pathDisplay.toLowerCase(), file);

    if (isSupportedNoteFile(file.name)) {
      noteFiles.push({ file, pathDisplay });
    }
  }

  await runWithConcurrency(noteFiles, LOCAL_READ_CONCURRENCY, async ({ file, pathDisplay }) => {
    const content = await file.text();
    notes.push(buildLocalNote(pathDisplay, file.name, file.lastModified, content));
  });

  activeSession = {
    folderName,
    writable: false,
    rootHandle: null,
    fileHandles: new Map(),
    tauriRootPath: null,
    tauriFilePaths: new Map(),
    cachedNotes: new Map(notes.map((n) => [n.pathLower, n])),
    folders: [],
    fallbackFiles,
    blobUrls: new Map(),
  };

  return { session: activeSession, notes };
}

export async function rescanLocalFolder(): Promise<Note[]> {
  if (activeSession?.tauriRootPath) {
    const tauriFilePaths = new Map<string, string>();
    const notes: Note[] = [];
    const folders: string[] = [];
    await scanTauriDirectory(
      activeSession.tauriRootPath,
      `/${activeSession.folderName}`,
      notes,
      tauriFilePaths,
      folders,
      activeSession.cachedNotes,
    );
    activeSession.tauriFilePaths = tauriFilePaths;
    activeSession.cachedNotes = new Map(notes.map((n) => [n.pathLower, n]));
    activeSession.folders = folders;
    return notes;
  }

  if (!activeSession?.rootHandle) {
    throw new Error('Refresh is only available for folders opened with direct folder access.');
  }
  const fileHandles = new Map<string, { fileHandle: FSFileHandle; parentDir: FSDirectoryHandle }>();
  const notes: Note[] = [];
  const folders: string[] = [];
  await scanDirectoryHandle(
    activeSession.rootHandle,
    `/${activeSession.folderName}`,
    notes,
    fileHandles,
    folders,
    activeSession.cachedNotes,
  );
  activeSession.fileHandles = fileHandles;
  activeSession.cachedNotes = new Map(notes.map((n) => [n.pathLower, n]));
  activeSession.folders = folders;
  return notes;
}

export async function saveLocalNote(note: Note): Promise<Note> {
  if (!activeSession) throw new Error('No local folder is open.');
  if (activeSession.tauriRootPath) {
    const absPath = activeSession.tauriFilePaths.get(note.pathLower);
    if (!absPath) {
      throw new Error(`File path not found for ${note.pathDisplay}`);
    }
    await tauriWriteTextFile(absPath, note.content);
    const info = await tauriStat(absPath);
    const lastModifiedMs = info.mtime ? info.mtime.getTime() : Date.now();
    const updated = buildLocalNote(
      note.pathDisplay,
      note.name,
      lastModifiedMs,
      note.content,
      getTauriStableId(info),
    );
    activeSession.cachedNotes.set(updated.pathLower, updated);
    return updated;
  }

  if (!activeSession.writable || !activeSession.rootHandle) {
    throw new Error('This folder is read-only in this browser.');
  }

  const entry = activeSession.fileHandles.get(note.pathLower);
  if (!entry) {
    throw new Error(`File handle not found for ${note.pathDisplay}`);
  }

  const writable = await entry.fileHandle.createWritable();
  await writable.write(note.content);
  await writable.close();

  const file = await entry.fileHandle.getFile();
  const updated = buildLocalNote(note.pathDisplay, note.name, file.lastModified, note.content);
  activeSession.cachedNotes.set(updated.pathLower, updated);
  return updated;
}

async function ensureLocalSubdir(
  rootHandle: FSDirectoryHandle,
  folderName: string,
  targetFolderDisplay?: string,
): Promise<{ dirHandle: FSDirectoryHandle; dirPathDisplay: string }> {
  const rootPrefix = `/${folderName}`;
  if (!targetFolderDisplay) {
    return { dirHandle: rootHandle, dirPathDisplay: rootPrefix };
  }
  const norm = targetFolderDisplay.replace(/\/+$/, '');
  let rel = norm;
  if (norm.toLowerCase() === rootPrefix.toLowerCase()) {
    return { dirHandle: rootHandle, dirPathDisplay: rootPrefix };
  }
  if (norm.toLowerCase().startsWith(`${rootPrefix.toLowerCase()}/`)) {
    rel = norm.slice(rootPrefix.length + 1);
  } else {
    rel = norm.replace(/^\/+/, '');
  }
  const segments = rel.split('/').filter(Boolean);
  let dir = rootHandle;
  let currentPath = rootPrefix;
  for (const seg of segments) {
    dir = await dir.getDirectoryHandle(seg, { create: true });
    currentPath = `${currentPath}/${seg}`;
    if (activeSession && !activeSession.folders.some((f) => f.toLowerCase() === currentPath.toLowerCase())) {
      activeSession.folders.push(currentPath);
    }
  }
  return { dirHandle: dir, dirPathDisplay: currentPath };
}

export async function createLocalFolder(targetFolderDisplay: string): Promise<string> {
  if (!activeSession) throw new Error('No local folder is open.');
  if (activeSession.tauriRootPath) {
    const { dirPathDisplay } = await ensureTauriSubdir(
      activeSession.tauriRootPath,
      activeSession.folderName,
      targetFolderDisplay,
    );
    return dirPathDisplay;
  }
  if (!activeSession.writable || !activeSession.rootHandle) {
    throw new Error('Creating folders requires a browser with File System Access support (Chrome, Edge, Arc, Brave).');
  }
  const { dirPathDisplay } = await ensureLocalSubdir(
    activeSession.rootHandle,
    activeSession.folderName,
    targetFolderDisplay,
  );
  return dirPathDisplay;
}

export async function createLocalNote(
  safeFilename: string,
  initialContent: string,
  targetFolderDisplay?: string,
): Promise<Note> {
  if (!activeSession) throw new Error('No local folder is open.');
  if (activeSession.tauriRootPath) {
    const { absDirPath, dirPathDisplay } = await ensureTauriSubdir(
      activeSession.tauriRootPath,
      activeSession.folderName,
      targetFolderDisplay,
    );
    const absPath = joinTauriPath(absDirPath, safeFilename);
    await tauriWriteTextFile(absPath, initialContent);
    const info = await tauriStat(absPath);
    const lastModifiedMs = info.mtime ? info.mtime.getTime() : Date.now();
    const pathDisplay = `${dirPathDisplay}/${safeFilename}`;
    const note = buildLocalNote(
      pathDisplay,
      safeFilename,
      lastModifiedMs,
      initialContent,
      getTauriStableId(info),
    );
    activeSession.tauriFilePaths.set(note.pathLower, absPath);
    activeSession.cachedNotes.set(note.pathLower, note);
    return note;
  }

  if (!activeSession.writable || !activeSession.rootHandle) {
    throw new Error('Creating files requires a browser with File System Access support (Chrome, Edge, Arc, Brave).');
  }

  const { dirHandle, dirPathDisplay } = await ensureLocalSubdir(
    activeSession.rootHandle,
    activeSession.folderName,
    targetFolderDisplay,
  );

  const fh = await dirHandle.getFileHandle(safeFilename, { create: true });
  const writable = await fh.createWritable();
  await writable.write(initialContent);
  await writable.close();

  const file = await fh.getFile();
  const pathDisplay = `${dirPathDisplay}/${safeFilename}`;
  const note = buildLocalNote(pathDisplay, safeFilename, file.lastModified, initialContent);
  activeSession.fileHandles.set(note.pathLower, {
    fileHandle: fh,
    parentDir: dirHandle,
  });
  activeSession.cachedNotes.set(note.pathLower, note);
  return note;
}

export async function deleteLocalNote(note: Note): Promise<void> {
  if (!activeSession) throw new Error('No local folder is open.');
  if (activeSession.tauriRootPath) {
    const absPath = activeSession.tauriFilePaths.get(note.pathLower);
    if (!absPath) return;
    await tauriRemove(absPath);
    activeSession.tauriFilePaths.delete(note.pathLower);
    activeSession.cachedNotes.delete(note.pathLower);
    return;
  }
  if (!activeSession.writable) {
    throw new Error('Deleting files is not supported in read-only mode.');
  }
  const entry = activeSession.fileHandles.get(note.pathLower);
  if (!entry) return;
  await entry.parentDir.removeEntry(note.name);
  activeSession.fileHandles.delete(note.pathLower);
  activeSession.cachedNotes.delete(note.pathLower);
}

/**
 * Resolve a relative image path (e.g. "assets/photo.png") inside the currently open local folder.
 */
export async function resolveLocalImageUrl(
  rawSrc: string,
  currentNotePathDisplay: string,
): Promise<string | null> {
  const trimmed = rawSrc.trim();
  if (!trimmed) return null;
  if (/^(https?:|data:image\/)/i.test(trimmed)) return trimmed;
  if (!activeSession) return null;

  // Normalize path relative to current note's directory
  let fullPath: string;
  if (trimmed.startsWith('/')) {
    fullPath = `/${activeSession.folderName}${trimmed}`;
  } else {
    const dir = currentNotePathDisplay.replace(/\/[^/]+$/, '');
    const combined = `${dir}/${trimmed.replace(/^\.\//, '')}`;
    const parts: string[] = [];
    for (const seg of combined.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    }
    fullPath = '/' + parts.join('/');
  }

  const key = fullPath.toLowerCase();
  const cachedUrl = activeSession.blobUrls.get(key);
  if (cachedUrl) return cachedUrl;

  // Fallback FileList mode
  const fallbackFile = activeSession.fallbackFiles.get(key);
  if (fallbackFile) {
    const url = URL.createObjectURL(fallbackFile);
    activeSession.blobUrls.set(key, url);
    return url;
  }

  // Tauri native filesystem mode
  if (activeSession.tauriRootPath) {
    const prefix = `/${activeSession.folderName}/`;
    const rel = fullPath.toLowerCase().startsWith(prefix.toLowerCase())
      ? fullPath.slice(prefix.length)
      : fullPath.replace(/^\/+/, '');
    const segments = rel
      .split('/')
      .filter(Boolean)
      .map((s) => decodeURIComponent(s));
    if (segments.length === 0) return null;

    try {
      const absPath = joinTauriPath(activeSession.tauriRootPath, ...segments);
      const bytes = await tauriReadFile(absPath);
      const blob = new Blob([bytes], { type: guessImageMimeType(absPath) });
      const url = URL.createObjectURL(blob);
      activeSession.blobUrls.set(key, url);
      return url;
    } catch {
      return null;
    }
  }

  // FileSystemDirectoryHandle mode: walk path segments relative to rootHandle
  if (activeSession.rootHandle) {
    const prefix = `/${activeSession.folderName}/`;
    const rel = fullPath.toLowerCase().startsWith(prefix.toLowerCase())
      ? fullPath.slice(prefix.length)
      : fullPath.replace(/^\/+/, '');
    const segments = rel.split('/').filter(Boolean);
    if (segments.length === 0) return null;

    try {
      let dir = activeSession.rootHandle;
      for (let i = 0; i < segments.length - 1; i++) {
        dir = await dir.getDirectoryHandle(decodeURIComponent(segments[i]));
      }
      const fh = await dir.getFileHandle(decodeURIComponent(segments[segments.length - 1]));
      const file = await fh.getFile();
      const url = URL.createObjectURL(file);
      activeSession.blobUrls.set(key, url);
      return url;
    } catch {
      return null;
    }
  }

  return null;
}
