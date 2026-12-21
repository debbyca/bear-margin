import { getValidAccessToken, refreshAccessToken } from './dropbox-auth';
import { extractNoteSnippet, extractNoteTitle, extractTags, isSupportedNoteFile } from './tags';
import type { DropboxAccount, Note } from './types';

export class ConflictError extends Error {
  constructor(message = 'This note was modified on another device.') {
    super(message);
    this.name = 'ConflictError';
  }
}

/**
 * Dropbox requires non-ASCII characters in the Dropbox-API-Arg HTTP header
 * to be JSON-escaped as \uXXXX.
 */
function httpHeaderSafeJson(obj: unknown): string {
  return JSON.stringify(obj).replace(/[\u007f-\uffff]/g, (c) =>
    '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4),
  );
}

let cachedRootNamespaceId: string | null = null;

async function dropboxFetch(
  url: string,
  init: RequestInit,
  retryAuth = true,
): Promise<Response> {
  const token = await getValidAccessToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (cachedRootNamespaceId && !url.endsWith('users/get_current_account')) {
    headers.set(
      'Dropbox-API-Path-Root',
      JSON.stringify({ '.tag': 'root', root: cachedRootNamespaceId }),
    );
  }

  const resp = await fetch(url, { ...init, headers });
  if (resp.status === 401 && retryAuth) {
    await refreshAccessToken();
    return dropboxFetch(url, init, false);
  }
  return resp;
}

async function rpc<T>(endpoint: string, body?: unknown): Promise<T> {
  const init: RequestInit = {
    method: 'POST',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  };
  const resp = await dropboxFetch(`https://api.dropboxapi.com/2/${endpoint}`, init);
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Dropbox API error (${endpoint}, ${resp.status}): ${text}`);
  }
  return (await resp.json()) as T;
}

export async function getCurrentAccount(): Promise<DropboxAccount> {
  const data = await rpc<{
    name: { display_name: string };
    email: string;
    root_info?: { '.tag': string; root_namespace_id?: string };
  }>('users/get_current_account');
  if (data.root_info?.['.tag'] === 'team' && data.root_info.root_namespace_id) {
    cachedRootNamespaceId = data.root_info.root_namespace_id;
  } else {
    cachedRootNamespaceId = null;
  }
  return {
    name: data.name.display_name,
    email: data.email,
  };
}

export function normalizeFolderPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '/') return '';
  return '/' + trimmed.replace(/^\/+|\/+$/g, '');
}

interface ListFolderEntry {
  '.tag': 'file' | 'folder' | 'deleted';
  id?: string;
  name: string;
  path_lower: string;
  path_display?: string;
  rev?: string;
  server_modified?: string;
}

interface ListFolderResponse {
  entries: ListFolderEntry[];
  cursor: string;
  has_more: boolean;
}

export async function listSubfolders(basePath = ''): Promise<string[]> {
  let res = await rpc<ListFolderResponse>('files/list_folder', {
    path: normalizeFolderPath(basePath),
    recursive: false,
    include_deleted: false,
  });
  const folders: string[] = [];
  const collect = (entries: ListFolderEntry[]) => {
    for (const e of entries) {
      if (e['.tag'] === 'folder') {
        folders.push(e.path_display ?? e.path_lower);
      }
    }
  };
  collect(res.entries);
  while (res.has_more) {
    res = await rpc<ListFolderResponse>('files/list_folder/continue', {
      cursor: res.cursor,
    });
    collect(res.entries);
  }
  return folders.sort((a, b) => a.localeCompare(b));
}

export async function downloadFileText(pathLower: string): Promise<string> {
  const resp = await dropboxFetch('https://content.dropboxapi.com/2/files/download', {
    method: 'POST',
    headers: {
      'Dropbox-API-Arg': httpHeaderSafeJson({ path: pathLower }),
    },
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Failed to download ${pathLower} (${resp.status}): ${text}`);
  }
  return await resp.text();
}

function buildNote(meta: {
  id: string;
  pathLower: string;
  pathDisplay: string;
  name: string;
  rev: string;
  serverModified: string;
}, content: string): Note {
  const title = extractNoteTitle(content, meta.name);
  const snippet = extractNoteSnippet(content, title, meta.name);
  const tags = extractTags(content, meta.name);
  return {
    ...meta,
    content,
    title,
    snippet,
    tags,
  };
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++];
      await worker(current);
    }
  });
  await Promise.all(runners);
}

export interface SyncResult {
  notes: Note[];
  folders: string[];
  cursor: string;
  downloadedCount: number;
  fullResync: boolean;
  changedNotes: Note[];
  deletedPaths: string[];
}

/**
 * Sync all Markdown files in a Dropbox folder.
 * Uses savedCursor for fast incremental delta sync when available,
 * and falls back to full folder listing on first sync or cursor reset.
 */
export async function syncFolder(
  folderPath: string,
  existingNotes: Note[],
  savedCursor: string | null,
  onProgress?: (loaded: number, total: number) => void,
  existingFolders: Iterable<string> = [],
): Promise<SyncResult> {
  const normalized = normalizeFolderPath(folderPath);
  const noteMap = new Map<string, Note>(existingNotes.map((n) => [n.pathLower, n]));
  const folderMap = new Map<string, string>();
  for (const f of existingFolders) {
    folderMap.set(f.toLowerCase(), f);
  }

  let entries: ListFolderEntry[] = [];
  let cursor = savedCursor;
  let fullResync = !cursor;

  if (cursor) {
    try {
      let hasMore = true;
      while (hasMore) {
        const res: ListFolderResponse = await rpc<ListFolderResponse>('files/list_folder/continue', { cursor });
        entries.push(...res.entries);
        cursor = res.cursor;
        hasMore = res.has_more;
      }
    } catch {
      // Cursor expired or folder changed — fall back to full list
      fullResync = true;
      entries = [];
    }
  }

  if (fullResync) {
    let res = await rpc<ListFolderResponse>('files/list_folder', {
      path: normalized,
      recursive: true,
      include_deleted: false,
    });
    entries.push(...res.entries);
    cursor = res.cursor;

    while (res.has_more) {
      res = await rpc<ListFolderResponse>('files/list_folder/continue', { cursor });
      entries.push(...res.entries);
      cursor = res.cursor;
    }

    // Remove cached notes and folders that no longer exist in the full listing
    const livePaths = new Set(
      entries
        .filter((e) => e['.tag'] === 'file' && isSupportedNoteFile(e.name))
        .map((e) => e.path_lower),
    );
    for (const key of Array.from(noteMap.keys())) {
      if (!livePaths.has(key)) {
        noteMap.delete(key);
      }
    }
    folderMap.clear();
  }

  const pendingDownloads = new Map<string, ListFolderEntry>();
  const changedByPath = new Map<string, Note>();
  const deletedSet = new Set<string>();

  for (const entry of entries) {
    if (entry['.tag'] === 'deleted') {
      const deletedFromNotes = noteMap.delete(entry.path_lower);
      const deletedFromPending = pendingDownloads.delete(entry.path_lower);
      if (deletedFromNotes || deletedFromPending) {
        changedByPath.delete(entry.path_lower);
        if (deletedFromNotes) {
          deletedSet.add(entry.path_lower);
        }
        continue;
      }

      // Deleted entry was not a direct tracked note file — it may be a deleted/moved folder.
      const deletedPrefix = `${entry.path_lower}/`;
      for (const key of Array.from(noteMap.keys())) {
        if (key.startsWith(deletedPrefix)) {
          noteMap.delete(key);
          changedByPath.delete(key);
          deletedSet.add(key);
        }
      }
      for (const key of Array.from(pendingDownloads.keys())) {
        if (key.startsWith(deletedPrefix)) {
          pendingDownloads.delete(key);
        }
      }
      for (const key of Array.from(folderMap.keys())) {
        if (key === entry.path_lower || key.startsWith(deletedPrefix)) {
          folderMap.delete(key);
        }
      }
      continue;
    }
    if (entry['.tag'] === 'folder') {
      folderMap.set(entry.path_lower, entry.path_display ?? entry.path_lower);
      if (noteMap.delete(entry.path_lower)) {
        changedByPath.delete(entry.path_lower);
        deletedSet.add(entry.path_lower);
      }
      pendingDownloads.delete(entry.path_lower);
      continue;
    }
    if (entry['.tag'] !== 'file') {
      continue;
    }
    folderMap.delete(entry.path_lower);
    if (!isSupportedNoteFile(entry.name)) {
      if (noteMap.delete(entry.path_lower)) {
        changedByPath.delete(entry.path_lower);
        deletedSet.add(entry.path_lower);
      }
      pendingDownloads.delete(entry.path_lower);
      continue;
    }
    deletedSet.delete(entry.path_lower);
    const cached = noteMap.get(entry.path_lower);
    const pathDisplay = entry.path_display ?? entry.path_lower;
    if (!cached || cached.rev !== entry.rev) {
      pendingDownloads.set(entry.path_lower, entry);
    } else if (
      cached.name !== entry.name ||
      cached.pathDisplay !== pathDisplay ||
      (entry.id && cached.id !== entry.id)
    ) {
      const updated = buildNote(
        {
          id: entry.id ?? cached.id,
          pathLower: entry.path_lower,
          pathDisplay,
          name: entry.name,
          rev: entry.rev ?? cached.rev,
          serverModified: entry.server_modified ?? cached.serverModified,
        },
        cached.content,
      );
      noteMap.set(updated.pathLower, updated);
      changedByPath.set(updated.pathLower, updated);
      pendingDownloads.delete(entry.path_lower);
    }
  }

  const toDownload = Array.from(pendingDownloads.values());
  let completed = 0;
  if (toDownload.length > 0) {
    onProgress?.(0, toDownload.length);
    await runWithConcurrency(toDownload, 6, async (entry) => {
      const content = await downloadFileText(entry.path_lower);
      const note = buildNote(
        {
          id: entry.id ?? entry.path_lower,
          pathLower: entry.path_lower,
          pathDisplay: entry.path_display ?? entry.path_lower,
          name: entry.name,
          rev: entry.rev ?? '',
          serverModified: entry.server_modified ?? new Date().toISOString(),
        },
        content,
      );
      noteMap.set(note.pathLower, note);
      changedByPath.set(note.pathLower, note);
      completed++;
      onProgress?.(completed, toDownload.length);
    });
  }

  return {
    notes: Array.from(noteMap.values()),
    folders: Array.from(folderMap.values()),
    cursor: cursor ?? '',
    downloadedCount: toDownload.length,
    fullResync,
    changedNotes: Array.from(changedByPath.values()),
    deletedPaths: Array.from(deletedSet),
  };
}

export async function createDropboxFolder(folderPathDisplay: string): Promise<string> {
  const path = normalizeFolderPath(folderPathDisplay);
  if (!path) return '';
  try {
    const res = await rpc<{ metadata?: { path_display?: string } }>('files/create_folder_v2', {
      path,
      autorename: false,
    });
    return res.metadata?.path_display ?? path;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Folder already exists — treat as success
    if (msg.includes('conflict') && msg.includes('folder')) {
      return path;
    }
    throw err;
  }
}

interface UploadResponse {
  id: string;
  name: string;
  path_lower: string;
  path_display: string;
  rev: string;
  server_modified: string;
}

export async function uploadNote(
  pathDisplay: string,
  content: string,
  options: { rev?: string; overwrite?: boolean } = {},
): Promise<Note> {
  const mode = options.overwrite
    ? 'overwrite'
    : options.rev
      ? { '.tag': 'update', update: options.rev }
      : 'add';

  const arg = {
    path: pathDisplay,
    mode,
    autorename: !options.rev && !options.overwrite,
    mute: false,
  };

  const resp = await dropboxFetch('https://content.dropboxapi.com/2/files/upload', {
    method: 'POST',
    headers: {
      'Dropbox-API-Arg': httpHeaderSafeJson(arg),
      'Content-Type': 'application/octet-stream',
    },
    body: new TextEncoder().encode(content),
  });

  if (resp.status === 409) {
    const text = await resp.text();
    if (text.includes('conflict')) {
      throw new ConflictError();
    }
    throw new Error(`Upload conflict (${resp.status}): ${text}`);
  }

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Failed to save note (${resp.status}): ${text}`);
  }

  const data = (await resp.json()) as UploadResponse;
  return buildNote(
    {
      id: data.id,
      pathLower: data.path_lower,
      pathDisplay: data.path_display,
      name: data.name,
      rev: data.rev,
      serverModified: data.server_modified,
    },
    content,
  );
}

export async function deleteDropboxNote(pathLower: string): Promise<void> {
  await rpc('files/delete_v2', { path: pathLower });
}

const tempLinkCache = new Map<string, { link: string; expiresAt: number }>();

/**
 * Resolve a relative or Dropbox path (e.g. "assets/pic.png" or "/Notes/pic.png")
 * into a temporary HTTPS URL via Dropbox files/get_temporary_link (cached 3 hours).
 */
export async function resolveDropboxImageUrl(
  rawSrc: string,
  currentNotePathDisplay: string,
): Promise<string | null> {
  const trimmed = rawSrc.trim();
  if (!trimmed) return null;
  if (/^(https?:|data:image\/)/i.test(trimmed)) return trimmed;

  // Build Dropbox path relative to the current note's folder
  let dropboxPath: string;
  if (trimmed.startsWith('/')) {
    dropboxPath = trimmed;
  } else {
    const dir = currentNotePathDisplay.replace(/\/[^/]+$/, '');
    const combined = `${dir}/${trimmed.replace(/^\.\//, '')}`;
    // Normalize any ".." segments
    const parts: string[] = [];
    for (const seg of combined.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    }
    dropboxPath = '/' + parts.join('/');
  }

  const key = dropboxPath.toLowerCase();
  const cached = tempLinkCache.get(key);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.link;
  }

  try {
    const res = await rpc<{ link: string }>('files/get_temporary_link', {
      path: dropboxPath,
    });
    tempLinkCache.set(key, {
      link: res.link,
      expiresAt: Date.now() + 3 * 60 * 60 * 1000,
    });
    return res.link;
  } catch {
    return null;
  }
}
