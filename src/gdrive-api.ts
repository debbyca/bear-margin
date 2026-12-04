import { clearGoogleToken, getValidGoogleAccessToken } from './gdrive-auth';
import {
  extractNoteSnippet,
  extractNoteTitle,
  extractTags,
  isCanvasFile,
  isSupportedNoteFile,
} from './tags';
import type { DropboxAccount, Note } from './types';

export interface DriveFolderItem {
  id: string;
  name: string;
}

interface DriveFileMeta {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  md5Checksum?: string;
  parents?: string[];
}

interface DriveListResponse {
  files?: DriveFileMeta[];
  nextPageToken?: string;
}

const FOLDER_MIME = 'application/vnd.google-apps.folder';

// Keep blob URLs for resolved Drive images
const imageBlobCache = new Map<string, string>();
// Track folderId for each note's parent directory so relative images resolve cleanly
const noteParentFolderMap = new Map<string, string>();

export function clearDriveRuntimeCaches(): void {
  for (const url of imageBlobCache.values()) {
    URL.revokeObjectURL(url);
  }
  imageBlobCache.clear();
  noteParentFolderMap.clear();
}

async function driveFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const token = await getValidGoogleAccessToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const resp = await fetch(url, { ...init, headers });
  if (resp.status === 401) {
    clearGoogleToken();
    throw new Error('Google Drive session expired. Please sign in again.');
  }
  return resp;
}

export async function getGoogleDriveAccount(): Promise<DropboxAccount> {
  const resp = await driveFetch(
    'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)',
  );
  if (!resp.ok) {
    throw new Error(`Google Drive account error (${resp.status})`);
  }
  const data = (await resp.json()) as {
    user: { displayName: string; emailAddress: string };
  };
  return {
    name: data.user.displayName,
    email: data.user.emailAddress,
  };
}

async function listDriveQuery(q: string, fields: string): Promise<DriveFileMeta[]> {
  const results: DriveFileMeta[] = [];
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({
      q,
      fields: `nextPageToken,files(${fields})`,
      pageSize: '200',
      spaces: 'drive',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const resp = await driveFetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`);
    if (!resp.ok) {
      const text = await resp.text();
      throw new Error(`Google Drive API error (${resp.status}): ${text}`);
    }
    const data = (await resp.json()) as DriveListResponse;
    if (data.files) results.push(...data.files);
    pageToken = data.nextPageToken;
  } while (pageToken);

  return results;
}

export async function listDriveSubfolders(parentId = 'root'): Promise<DriveFolderItem[]> {
  const safeId = parentId.replace(/'/g, "\\'");
  const files = await listDriveQuery(
    `'${safeId}' in parents and mimeType='${FOLDER_MIME}' and trashed=false`,
    'id,name,mimeType',
  );
  return files
    .map((f) => ({ id: f.id, name: f.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function buildDriveNote(
  meta: DriveFileMeta,
  pathDisplay: string,
  content: string,
): Note {
  const pathLower = pathDisplay.toLowerCase();
  const title = extractNoteTitle(content, meta.name);
  const snippet = extractNoteSnippet(content, title, meta.name);
  const tags = extractTags(content, meta.name);
  return {
    id: meta.id,
    pathLower,
    pathDisplay,
    name: meta.name,
    rev: meta.md5Checksum || meta.modifiedTime || '',
    serverModified: meta.modifiedTime || new Date().toISOString(),
    content,
    title,
    snippet,
    tags,
  };
}

async function downloadDriveFileText(fileId: string): Promise<string> {
  const resp = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
  );
  if (!resp.ok) {
    throw new Error(`Failed to download Drive file (${resp.status})`);
  }
  return await resp.text();
}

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

/**
 * Recursively sync all .md files inside a Google Drive folder.
 */
export async function syncDriveFolder(
  folderId: string,
  folderPathLabel: string,
  existingNotes: Note[],
  onProgress?: (loaded: number, total: number) => void,
): Promise<Note[]> {
  const existingById = new Map(existingNotes.map((n) => [n.id, n]));
  const discovered: Array<{ meta: DriveFileMeta; pathDisplay: string; parentId: string }> = [];

  async function walk(currentFolderId: string, prefix: string): Promise<void> {
    const safeId = currentFolderId.replace(/'/g, "\\'");
    const children = await listDriveQuery(
      `'${safeId}' in parents and trashed=false`,
      'id,name,mimeType,modifiedTime,md5Checksum,parents',
    );
    const subfolders: Array<{ id: string; prefix: string }> = [];
    for (const child of children) {
      if (child.mimeType === FOLDER_MIME) {
        if (!child.name.startsWith('.')) {
          subfolders.push({ id: child.id, prefix: `${prefix}/${child.name}` });
        }
      } else if (isSupportedNoteFile(child.name)) {
        discovered.push({
          meta: child,
          pathDisplay: `${prefix}/${child.name}`,
          parentId: currentFolderId,
        });
      }
    }
    for (const sub of subfolders) {
      await walk(sub.id, sub.prefix);
    }
  }

  const rootPrefix = folderPathLabel === '/' ? '' : folderPathLabel.replace(/\/+$/, '');
  await walk(folderId || 'root', rootPrefix);

  const notes: Note[] = [];
  const toDownload: Array<{ meta: DriveFileMeta; pathDisplay: string; parentId: string }> = [];

  for (const item of discovered) {
    noteParentFolderMap.set(item.pathDisplay.toLowerCase(), item.parentId);
    const cached = existingById.get(item.meta.id);
    const rev = item.meta.md5Checksum || item.meta.modifiedTime || '';
    if (cached && cached.rev === rev && cached.pathDisplay === item.pathDisplay) {
      notes.push(cached);
    } else {
      toDownload.push(item);
    }
  }

  let completed = 0;
  if (toDownload.length > 0) {
    onProgress?.(0, toDownload.length);
    await runWithConcurrency(toDownload, 6, async (item) => {
      const content = await downloadDriveFileText(item.meta.id);
      notes.push(buildDriveNote(item.meta, item.pathDisplay, content));
      completed++;
      onProgress?.(completed, toDownload.length);
    });
  }

  return notes;
}

export async function saveDriveNote(note: Note): Promise<Note> {
  const mimeType = isCanvasFile(note.name) ? 'application/json' : 'text/markdown';
  const resp = await driveFetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(note.id)}?uploadType=media&fields=id,name,mimeType,modifiedTime,md5Checksum&supportsAllDrives=true`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': `${mimeType}; charset=UTF-8` },
      body: note.content,
    },
  );
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Failed to save to Google Drive (${resp.status}): ${text}`);
  }
  const meta = (await resp.json()) as DriveFileMeta;
  return buildDriveNote(meta, note.pathDisplay, note.content);
}

export async function createDriveNote(
  parentFolderId: string,
  folderPathLabel: string,
  safeFilename: string,
  initialContent: string,
): Promise<Note> {
  const boundary = '-------bearmargin' + Date.now().toString(16);
  const mimeType = isCanvasFile(safeFilename) ? 'application/json' : 'text/markdown';
  const metadata = {
    name: safeFilename,
    mimeType,
    parents: [parentFolderId || 'root'],
  };
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}; charset=UTF-8\r\n\r\n` +
    `${initialContent}\r\n` +
    `--${boundary}--`;

  const resp = await driveFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,md5Checksum&supportsAllDrives=true',
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Failed to create Drive note (${resp.status}): ${text}`);
  }
  const meta = (await resp.json()) as DriveFileMeta;
  const prefix = folderPathLabel === '/' ? '' : folderPathLabel.replace(/\/+$/, '');
  const pathDisplay = `${prefix}/${meta.name}`;
  noteParentFolderMap.set(pathDisplay.toLowerCase(), parentFolderId || 'root');
  return buildDriveNote(meta, pathDisplay, initialContent);
}

export async function deleteDriveNote(fileId: string): Promise<void> {
  const resp = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    },
  );
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Failed to move Drive note to trash (${resp.status}): ${text}`);
  }
}

/**
 * Resolve a relative image path inside Google Drive by walking subfolders from the note's parent folder.
 */
export async function resolveDriveImageUrl(
  rawSrc: string,
  currentNotePathDisplay: string,
): Promise<string | null> {
  const trimmed = rawSrc.trim();
  if (!trimmed) return null;
  if (/^(https?:|data:image\/)/i.test(trimmed)) return trimmed;

  const cacheKey = `${currentNotePathDisplay.toLowerCase()}::${trimmed}`;
  const cached = imageBlobCache.get(cacheKey);
  if (cached) return cached;

  const startFolderId = noteParentFolderMap.get(currentNotePathDisplay.toLowerCase());
  if (!startFolderId) return null;

  const segments = trimmed.replace(/^\.?\//, '').split('/').filter(Boolean);
  if (segments.length === 0) return null;

  try {
    let folderId = startFolderId;
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = decodeURIComponent(segments[i]).replace(/'/g, "\\'");
      const dirs = await listDriveQuery(
        `'${folderId}' in parents and name='${seg}' and mimeType='${FOLDER_MIME}' and trashed=false`,
        'id,name,mimeType',
      );
      if (dirs.length === 0) return null;
      folderId = dirs[0].id;
    }

    const fileName = decodeURIComponent(segments[segments.length - 1]).replace(/'/g, "\\'");
    const files = await listDriveQuery(
      `'${folderId}' in parents and name='${fileName}' and trashed=false`,
      'id,name,mimeType',
    );
    if (files.length === 0) return null;

    const resp = await driveFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(files[0].id)}?alt=media&supportsAllDrives=true`,
    );
    if (!resp.ok) return null;
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    imageBlobCache.set(cacheKey, url);
    return url;
  } catch {
    return null;
  }
}
