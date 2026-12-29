import {
  extractNoteSnippet,
  extractNoteTitle,
  extractTags,
  isSupportedNoteFile,
  normalizeTag,
} from '../../src/tags';

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

export interface NoteSummary {
  id: string;
  path: string;
  dropboxPath: string;
  name: string;
  rev: string;
  serverModified: string;
  title?: string;
  snippet?: string;
  tags?: string[];
}

export interface NoteDetail extends NoteSummary {
  title: string;
  snippet: string;
  tags: string[];
  content: string;
}

export interface TagSummary {
  tag: string;
  count: number;
}

interface DropboxConfig {
  refreshToken: string;
  appKey: string;
  appSecret?: string;
  notesFolder: string;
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

interface FileMetadata {
  '.tag'?: string;
  id: string;
  name: string;
  path_lower: string;
  path_display: string;
  rev: string;
  server_modified: string;
}

interface SearchMatch {
  metadata?: {
    '.tag'?: string;
    metadata?: FileMetadata;
  };
}

interface SearchV2Response {
  matches: SearchMatch[];
  cursor?: string;
  has_more: boolean;
}

// Per-instance cache only (safe to cold-start on any serverless instance).
let cachedAccessToken: { token: string; expiresAt: number } | null = null;
let cachedRootNamespaceId: string | null | undefined = undefined;

function getDropboxConfig(): DropboxConfig {
  const refreshToken = Netlify.env.get('DROPBOX_REFRESH_TOKEN')?.trim();
  const appKey =
    Netlify.env.get('DROPBOX_APP_KEY')?.trim() ||
    Netlify.env.get('VITE_DROPBOX_APP_KEY')?.trim();
  const appSecret = Netlify.env.get('DROPBOX_APP_SECRET')?.trim() || undefined;
  const rawFolder =
    Netlify.env.get('DROPBOX_NOTES_FOLDER')?.trim() ||
    Netlify.env.get('VITE_DROPBOX_DEFAULT_FOLDER')?.trim() ||
    '/Notes';

  if (!refreshToken || !appKey) {
    throw new HttpError(
      500,
      'server_misconfigured',
      'Dropbox credentials are not configured. Set DROPBOX_REFRESH_TOKEN and DROPBOX_APP_KEY in Netlify environment variables.',
    );
  }

  return {
    refreshToken,
    appKey,
    appSecret,
    notesFolder: normalizeFolderPath(rawFolder),
  };
}

export function normalizeFolderPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '/') return '';
  return '/' + trimmed.replace(/^\/+|\/+$/g, '');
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

async function refreshDropboxAccessToken(config: DropboxConfig): Promise<string> {
  const params = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: config.refreshToken,
    client_id: config.appKey,
  });
  if (config.appSecret) {
    params.set('client_secret', config.appSecret);
  }

  const resp = await fetch('https://api.dropboxapi.com/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params,
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new HttpError(
      502,
      'dropbox_auth_failed',
      `Failed to refresh Dropbox access token (${resp.status}): ${text}`,
    );
  }

  const data = (await resp.json()) as { access_token: string; expires_in: number };
  cachedAccessToken = {
    token: data.access_token,
    expiresAt: Date.now() + Math.max(60, data.expires_in - 60) * 1000,
  };
  return cachedAccessToken.token;
}

async function getAccessToken(config: DropboxConfig, forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedAccessToken && Date.now() < cachedAccessToken.expiresAt) {
    return cachedAccessToken.token;
  }
  return refreshDropboxAccessToken(config);
}

async function ensureRootNamespaceId(token: string): Promise<string | null> {
  if (cachedRootNamespaceId !== undefined) {
    return cachedRootNamespaceId;
  }
  const resp = await fetch('https://api.dropboxapi.com/2/users/get_current_account', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    cachedRootNamespaceId = null;
    return null;
  }
  const data = (await resp.json()) as {
    root_info?: { '.tag': string; root_namespace_id?: string };
  };
  cachedRootNamespaceId =
    data.root_info?.['.tag'] === 'team' && data.root_info.root_namespace_id
      ? data.root_info.root_namespace_id
      : null;
  return cachedRootNamespaceId;
}

async function dropboxFetch(
  url: string,
  init: RequestInit,
  retryAuth = true,
): Promise<Response> {
  const config = getDropboxConfig();
  const token = await getAccessToken(config, !retryAuth);
  const rootNs = await ensureRootNamespaceId(token);

  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (rootNs) {
    headers.set(
      'Dropbox-API-Path-Root',
      JSON.stringify({ '.tag': 'root', root: rootNs }),
    );
  }

  const resp = await fetch(url, { ...init, headers });
  if (resp.status === 401 && retryAuth) {
    cachedAccessToken = null;
    return dropboxFetch(url, init, false);
  }
  return resp;
}

async function rpc<T>(endpoint: string, body?: unknown): Promise<T> {
  const resp = await dropboxFetch(`https://api.dropboxapi.com/2/${endpoint}`, {
    method: 'POST',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (!resp.ok) {
    const text = await resp.text();
    if (resp.status === 409 && text.includes('not_found')) {
      throw new HttpError(404, 'not_found', 'Note or folder not found.');
    }
    throw new HttpError(
      resp.status === 409 ? 409 : 502,
      'dropbox_error',
      `Dropbox API error (${endpoint}, ${resp.status}): ${text}`,
    );
  }
  return (await resp.json()) as T;
}

function validatePathSegments(rawPath: string): string[] {
  if (rawPath.includes('\0')) {
    throw new HttpError(400, 'invalid_path', 'Path contains invalid characters.');
  }
  const segments = rawPath
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const seg of segments) {
    if (seg === '.' || seg === '..') {
      throw new HttpError(400, 'invalid_path', 'Path traversal ("." or "..") is not allowed.');
    }
  }
  return segments;
}

function toRelativePath(dropboxPath: string, rootFolder: string): string {
  if (!rootFolder) {
    return dropboxPath.replace(/^\/+/, '');
  }
  const lowerRoot = rootFolder.toLowerCase();
  const lowerPath = dropboxPath.toLowerCase();
  if (lowerPath.startsWith(lowerRoot + '/')) {
    return dropboxPath.slice(rootFolder.length + 1);
  }
  if (lowerPath === lowerRoot) {
    return '';
  }
  return dropboxPath.replace(/^\/+/, '');
}

function resolveScopedFolder(subfolder?: string): string {
  const { notesFolder } = getDropboxConfig();
  if (!subfolder || !subfolder.trim() || subfolder.trim() === '/') {
    return notesFolder;
  }
  const trimmed = subfolder.trim();
  const lowerRoot = notesFolder.toLowerCase();
  let rel = trimmed;
  if (notesFolder && trimmed.toLowerCase().startsWith(lowerRoot + '/')) {
    rel = trimmed.slice(notesFolder.length + 1);
  } else if (notesFolder && trimmed.toLowerCase() === lowerRoot) {
    return notesFolder;
  }
  const segments = validatePathSegments(rel);
  if (segments.length === 0) return notesFolder;
  return `${notesFolder}/${segments.join('/')}`;
}

function resolveNotePath(
  inputPath: string,
  options: { ensureExtension?: boolean } = {},
): { dropboxPath: string; relativePath: string } {
  const { notesFolder } = getDropboxConfig();
  let trimmed = inputPath.trim();
  if (!trimmed) {
    throw new HttpError(400, 'invalid_path', 'Note path is required.');
  }

  // Strip root folder prefix if the caller passed a full Dropbox path from list_notes
  if (notesFolder) {
    const lowerRoot = notesFolder.toLowerCase();
    if (trimmed.toLowerCase().startsWith(lowerRoot + '/')) {
      trimmed = trimmed.slice(notesFolder.length + 1);
    }
  }

  const segments = validatePathSegments(trimmed);
  if (segments.length === 0) {
    throw new HttpError(400, 'invalid_path', 'Note path must include a filename.');
  }

  const last = segments[segments.length - 1];
  if (!isSupportedNoteFile(last)) {
    if (options.ensureExtension) {
      segments[segments.length - 1] = `${last}.md`;
    } else if (!/\.[a-z0-9]{1,8}$/i.test(last)) {
      segments[segments.length - 1] = `${last}.md`;
    } else {
      throw new HttpError(
        400,
        'unsupported_file_type',
        'Only .md, .markdown, .txt, .canvas, and .csv note files are supported.',
      );
    }
  }

  const relativePath = segments.join('/');
  const dropboxPath = `${notesFolder}/${relativePath}`;
  return { dropboxPath, relativePath };
}

function sanitizeFilename(raw: string): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned || 'Untitled Note';
}

function toNoteSummary(meta: {
  id: string;
  path_display?: string;
  path_lower: string;
  name: string;
  rev?: string;
  server_modified?: string;
}, rootFolder: string): NoteSummary {
  const dropboxPath = meta.path_display ?? meta.path_lower;
  return {
    id: meta.id,
    path: toRelativePath(dropboxPath, rootFolder),
    dropboxPath,
    name: meta.name,
    rev: meta.rev ?? '',
    serverModified: meta.server_modified ?? '',
  };
}

function toNoteDetail(meta: FileMetadata, content: string, rootFolder: string): NoteDetail {
  const dropboxPath = meta.path_display ?? meta.path_lower;
  const title = extractNoteTitle(content, meta.name);
  const snippet = extractNoteSnippet(content, title, meta.name);
  const tags = extractTags(content, meta.name);
  return {
    id: meta.id,
    path: toRelativePath(dropboxPath, rootFolder),
    dropboxPath,
    name: meta.name,
    rev: meta.rev,
    serverModified: meta.server_modified,
    title,
    snippet,
    tags,
    content,
  };
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      results[current] = await worker(items[current]);
    }
  });
  await Promise.all(runners);
  return results;
}

async function listFolderFiles(folderPath: string): Promise<ListFolderEntry[]> {
  let res = await rpc<ListFolderResponse>('files/list_folder', {
    path: folderPath,
    recursive: true,
    include_deleted: false,
  });

  const files: ListFolderEntry[] = [];
  const collect = (entries: ListFolderEntry[]) => {
    for (const entry of entries) {
      if (entry['.tag'] === 'file' && isSupportedNoteFile(entry.name)) {
        files.push(entry);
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

  files.sort((a, b) => (b.server_modified ?? '').localeCompare(a.server_modified ?? ''));
  return files;
}

export async function listNotes(options: {
  folder?: string;
  limit?: number;
} = {}): Promise<{ folder: string; total: number; notes: NoteSummary[] }> {
  const { notesFolder } = getDropboxConfig();
  const targetFolder = resolveScopedFolder(options.folder);
  const limit = Math.min(Math.max(1, options.limit ?? 50), 200);

  const files = await listFolderFiles(targetFolder);
  const sliced = files.slice(0, limit);

  return {
    folder: targetFolder || '/',
    total: files.length,
    notes: sliced.map((entry) =>
      toNoteSummary(
        {
          id: entry.id ?? entry.path_lower,
          path_display: entry.path_display,
          path_lower: entry.path_lower,
          name: entry.name,
          rev: entry.rev,
          server_modified: entry.server_modified,
        },
        notesFolder,
      ),
    ),
  };
}

export async function readNote(path: string): Promise<NoteDetail> {
  const { notesFolder } = getDropboxConfig();
  const { dropboxPath } = resolveNotePath(path);

  const resp = await dropboxFetch('https://content.dropboxapi.com/2/files/download', {
    method: 'POST',
    headers: {
      'Dropbox-API-Arg': httpHeaderSafeJson({ path: dropboxPath }),
    },
  });

  if (!resp.ok) {
    const text = await resp.text();
    if (resp.status === 409 && text.includes('not_found')) {
      throw new HttpError(404, 'not_found', `Note not found: ${path}`);
    }
    throw new HttpError(
      resp.status === 409 ? 409 : 502,
      'dropbox_download_failed',
      `Failed to read note (${resp.status}): ${text}`,
    );
  }

  const content = await resp.text();
  const rawMeta = resp.headers.get('dropbox-api-result');
  if (!rawMeta) {
    throw new HttpError(502, 'dropbox_invalid_response', 'Missing Dropbox file metadata header.');
  }

  const meta = JSON.parse(rawMeta) as FileMetadata;
  return toNoteDetail(meta, content, notesFolder);
}

export async function searchNotes(options: {
  query?: string;
  tag?: string;
  folder?: string;
  limit?: number;
}): Promise<{ query?: string; tag?: string; total: number; notes: NoteSummary[] }> {
  const targetFolder = resolveScopedFolder(options.folder);
  const limit = Math.min(Math.max(1, options.limit ?? 25), 100);
  const query = options.query?.trim() || undefined;
  const tag = options.tag ? normalizeTag(options.tag) : undefined;

  if (!query && !tag) {
    const listed = await listNotes({ folder: options.folder, limit });
    return { total: listed.total, notes: listed.notes };
  }

  // Use Dropbox full-text search to quickly narrow candidates.
  const searchTerm = query ?? `#${tag}`;
  const searchRes = await rpc<SearchV2Response>('files/search_v2', {
    query: searchTerm,
    options: {
      path: targetFolder || undefined,
      max_results: Math.min(limit * 3, 100),
      file_status: 'active',
      filename_only: false,
    },
  });

  const candidates: FileMetadata[] = [];
  const seen = new Set<string>();
  for (const match of searchRes.matches) {
    const meta = match.metadata?.metadata;
    if (!meta || meta['.tag'] !== 'file' || !isSupportedNoteFile(meta.name)) continue;
    if (seen.has(meta.path_lower)) continue;
    seen.add(meta.path_lower);
    candidates.push(meta);
  }

  // Enrich candidates with title/snippet/tags and apply exact tag filter when requested.
  const enriched = await runWithConcurrency(
    candidates.slice(0, 40),
    6,
    async (meta) => {
      try {
        const detail = await readNote(meta.path_display ?? meta.path_lower);
        return detail;
      } catch {
        return null;
      }
    },
  );

  const filtered: NoteSummary[] = [];
  for (const note of enriched) {
    if (!note) continue;
    if (tag) {
      const hasTag = note.tags.some(
        (t) => t === tag || t.startsWith(`${tag}/`),
      );
      if (!hasTag) continue;
    }
    if (query && tag) {
      const qLower = query.toLowerCase();
      const matchesQuery =
        note.title.toLowerCase().includes(qLower) ||
        note.path.toLowerCase().includes(qLower) ||
        note.content.toLowerCase().includes(qLower);
      if (!matchesQuery) continue;
    }
    const { content: _content, ...summary } = note;
    filtered.push(summary);
    if (filtered.length >= limit) break;
  }

  filtered.sort((a, b) => b.serverModified.localeCompare(a.serverModified));

  return {
    query,
    tag,
    total: filtered.length,
    notes: filtered,
  };
}

export async function createNote(input: {
  path?: string;
  title?: string;
  folder?: string;
  content: string;
  overwrite?: boolean;
}): Promise<NoteDetail> {
  const { notesFolder } = getDropboxConfig();
  if (typeof input.content !== 'string') {
    throw new HttpError(400, 'invalid_body', 'content must be a string.');
  }

  let targetDropboxPath: string;
  if (input.path && input.path.trim()) {
    targetDropboxPath = resolveNotePath(input.path, { ensureExtension: true }).dropboxPath;
  } else {
    const derivedTitle =
      input.title?.trim() || extractNoteTitle(input.content, 'Untitled Note');
    const filename = `${sanitizeFilename(derivedTitle)}.md`;
    const folder = resolveScopedFolder(input.folder);
    targetDropboxPath = `${folder}/${filename}`;
  }

  const arg = {
    path: targetDropboxPath,
    mode: input.overwrite ? 'overwrite' : 'add',
    autorename: !input.overwrite,
    mute: false,
  };

  const resp = await dropboxFetch('https://content.dropboxapi.com/2/files/upload', {
    method: 'POST',
    headers: {
      'Dropbox-API-Arg': httpHeaderSafeJson(arg),
      'Content-Type': 'application/octet-stream',
    },
    body: new TextEncoder().encode(input.content),
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new HttpError(
      resp.status === 409 ? 409 : 502,
      'dropbox_upload_failed',
      `Failed to create note (${resp.status}): ${text}`,
    );
  }

  const meta = (await resp.json()) as FileMetadata;
  return toNoteDetail(meta, input.content, notesFolder);
}

export async function updateNote(
  path: string,
  input: { content: string; rev?: string },
): Promise<NoteDetail> {
  const { notesFolder } = getDropboxConfig();
  if (typeof input.content !== 'string') {
    throw new HttpError(400, 'invalid_body', 'content must be a string.');
  }
  const { dropboxPath } = resolveNotePath(path);

  // If no rev is passed, verify the note already exists so PUT doesn't silently create typos.
  if (!input.rev) {
    await rpc('files/get_metadata', { path: dropboxPath });
  }

  const mode = input.rev
    ? { '.tag': 'update', update: input.rev }
    : 'overwrite';

  const arg = {
    path: dropboxPath,
    mode,
    autorename: false,
    mute: false,
  };

  const resp = await dropboxFetch('https://content.dropboxapi.com/2/files/upload', {
    method: 'POST',
    headers: {
      'Dropbox-API-Arg': httpHeaderSafeJson(arg),
      'Content-Type': 'application/octet-stream',
    },
    body: new TextEncoder().encode(input.content),
  });

  if (resp.status === 409) {
    const text = await resp.text();
    if (text.includes('conflict')) {
      throw new HttpError(
        409,
        'conflict',
        'Note was modified since the provided rev. Read the latest note and retry.',
      );
    }
    throw new HttpError(409, 'dropbox_conflict', `Upload conflict: ${text}`);
  }

  if (!resp.ok) {
    const text = await resp.text();
    throw new HttpError(502, 'dropbox_upload_failed', `Failed to update note (${resp.status}): ${text}`);
  }

  const meta = (await resp.json()) as FileMetadata;
  return toNoteDetail(meta, input.content, notesFolder);
}

export async function appendNote(
  path: string,
  input: { text: string; position?: 'append' | 'prepend'; separator?: string },
): Promise<NoteDetail> {
  if (typeof input.text !== 'string' || input.text.length === 0) {
    throw new HttpError(400, 'invalid_body', 'text must be a non-empty string.');
  }

  const existing = await readNote(path);
  const sep = input.separator ?? '\n\n';
  const nextContent =
    input.position === 'prepend'
      ? existing.content.length > 0
        ? `${input.text}${sep}${existing.content}`
        : input.text
      : existing.content.length > 0
        ? `${existing.content}${sep}${input.text}`
        : input.text;

  return updateNote(existing.path, {
    content: nextContent,
    rev: existing.rev || undefined,
  });
}

export async function listTags(options: {
  folder?: string;
  maxNotes?: number;
} = {}): Promise<{ scannedNotes: number; totalNotes: number; tags: TagSummary[] }> {
  const targetFolder = resolveScopedFolder(options.folder);
  const maxNotes = Math.min(Math.max(1, options.maxNotes ?? 200), 300);
  const files = await listFolderFiles(targetFolder);
  const toScan = files.slice(0, maxNotes);

  const counts = new Map<string, number>();
  await runWithConcurrency(toScan, 8, async (entry) => {
    try {
      const note = await readNote(entry.path_display ?? entry.path_lower);
      for (const tag of note.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    } catch {
      // Skip unreadable files
    }
  });

  const tags: TagSummary[] = Array.from(counts.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));

  return {
    scannedNotes: toScan.length,
    totalNotes: files.length,
    tags,
  };
}
