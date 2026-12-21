import type { Note } from './types';

const DB_NAME = 'dropbox-bear-cache';
const DB_VERSION = 2;
const NOTES_STORE = 'notes';
const GDRIVE_NOTES_STORE = 'gdrive_notes';
const META_STORE = 'meta';
const BATCH_SIZE = 500;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(NOTES_STORE)) {
        db.createObjectStore(NOTES_STORE, { keyPath: 'pathLower' });
      }
      if (!db.objectStoreNames.contains(GDRIVE_NOTES_STORE)) {
        db.createObjectStore(GDRIVE_NOTES_STORE, { keyPath: 'pathLower' });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

export async function loadCachedNotes(): Promise<Note[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(NOTES_STORE, 'readonly');
      const req = tx.objectStore(NOTES_STORE).getAll();
      req.onsuccess = () => resolve(req.result as Note[]);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveCachedNote(note: Note): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(NOTES_STORE, 'readwrite');
      tx.objectStore(NOTES_STORE).put(note);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export async function syncCachedNotes(
  changed: Note[],
  deletedPaths: string[],
): Promise<void> {
  if (changed.length === 0 && deletedPaths.length === 0) return;
  try {
    const db = await openDb();
    for (let i = 0; i < deletedPaths.length; i += BATCH_SIZE) {
      const slice = deletedPaths.slice(i, i + BATCH_SIZE);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(NOTES_STORE, 'readwrite');
        const store = tx.objectStore(NOTES_STORE);
        for (const p of slice) {
          store.delete(p);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
    for (let i = 0; i < changed.length; i += BATCH_SIZE) {
      const slice = changed.slice(i, i + BATCH_SIZE);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(NOTES_STORE, 'readwrite');
        const store = tx.objectStore(NOTES_STORE);
        for (const note of slice) {
          store.put(note);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
  } catch {
    // Ignore storage errors
  }
}

export async function saveCachedNotes(notes: Note[]): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(NOTES_STORE, 'readwrite');
      tx.objectStore(NOTES_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    for (let i = 0; i < notes.length; i += BATCH_SIZE) {
      const slice = notes.slice(i, i + BATCH_SIZE);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(NOTES_STORE, 'readwrite');
        const store = tx.objectStore(NOTES_STORE);
        for (const note of slice) {
          store.put(note);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
  } catch {
    // Ignore storage errors
  }
}

export async function deleteCachedNote(pathLower: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(NOTES_STORE, 'readwrite');
      tx.objectStore(NOTES_STORE).delete(pathLower);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors
  }
}

export async function getSavedCursor(folderPath: string): Promise<string | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readonly');
      const req = tx.objectStore(META_STORE).get(`cursor:${folderPath.toLowerCase()}`);
      req.onsuccess = () => resolve((req.result as string | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function setSavedCursor(folderPath: string, cursor: string | null): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readwrite');
      const store = tx.objectStore(META_STORE);
      const key = `cursor:${folderPath.toLowerCase()}`;
      if (cursor) {
        store.put(cursor, key);
      } else {
        store.delete(key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors
  }
}

export async function clearCache(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([NOTES_STORE, META_STORE], 'readwrite');
      tx.objectStore(NOTES_STORE).clear();
      tx.objectStore(META_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors
  }
}

// ---------- Google Drive IndexedDB Cache ----------

const GDRIVE_META_FOLDER_KEY = 'gdrive:folderId';
const GDRIVE_META_FOLDERS_LIST_KEY = 'gdrive:folders';

export async function loadCachedDriveNotes(folderId: string): Promise<Note[]> {
  try {
    const db = await openDb();
    const cachedFolderId = await new Promise<string | undefined>((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readonly');
      const req = tx.objectStore(META_STORE).get(GDRIVE_META_FOLDER_KEY);
      req.onsuccess = () => resolve(req.result as string | undefined);
      req.onerror = () => reject(req.error);
    });
    if (cachedFolderId && cachedFolderId !== folderId) {
      return [];
    }
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(GDRIVE_NOTES_STORE, 'readonly');
      const req = tx.objectStore(GDRIVE_NOTES_STORE).getAll();
      req.onsuccess = () => resolve(req.result as Note[]);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function loadCachedDriveFolders(folderId: string): Promise<string[]> {
  try {
    const db = await openDb();
    const cachedFolderId = await new Promise<string | undefined>((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readonly');
      const req = tx.objectStore(META_STORE).get(GDRIVE_META_FOLDER_KEY);
      req.onsuccess = () => resolve(req.result as string | undefined);
      req.onerror = () => reject(req.error);
    });
    if (cachedFolderId && cachedFolderId !== folderId) {
      return [];
    }
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readonly');
      const req = tx.objectStore(META_STORE).get(GDRIVE_META_FOLDERS_LIST_KEY);
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as string[]) : []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveCachedDriveNotes(
  notes: Note[],
  folderId: string,
  folders: string[] = [],
): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([GDRIVE_NOTES_STORE, META_STORE], 'readwrite');
      tx.objectStore(GDRIVE_NOTES_STORE).clear();
      const meta = tx.objectStore(META_STORE);
      meta.put(folderId, GDRIVE_META_FOLDER_KEY);
      meta.put(folders, GDRIVE_META_FOLDERS_LIST_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    for (let i = 0; i < notes.length; i += BATCH_SIZE) {
      const slice = notes.slice(i, i + BATCH_SIZE);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(GDRIVE_NOTES_STORE, 'readwrite');
        const store = tx.objectStore(GDRIVE_NOTES_STORE);
        for (const note of slice) {
          store.put(note);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export async function saveCachedDriveNote(note: Note): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(GDRIVE_NOTES_STORE, 'readwrite');
      tx.objectStore(GDRIVE_NOTES_STORE).put(note);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors
  }
}

export async function deleteCachedDriveNote(pathLower: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(GDRIVE_NOTES_STORE, 'readwrite');
      tx.objectStore(GDRIVE_NOTES_STORE).delete(pathLower);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors
  }
}

export async function clearDriveCache(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([GDRIVE_NOTES_STORE, META_STORE], 'readwrite');
      tx.objectStore(GDRIVE_NOTES_STORE).clear();
      const meta = tx.objectStore(META_STORE);
      meta.delete(GDRIVE_META_FOLDER_KEY);
      meta.delete(GDRIVE_META_FOLDERS_LIST_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors
  }
}

// ---------- Remembered Local Directory Handle (Web File System Access API) ----------

const LOCAL_DIR_HANDLE_KEY = 'local:dirHandle';

export async function saveRememberedLocalDirHandle(handle: unknown): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readwrite');
      tx.objectStore(META_STORE).put(handle, LOCAL_DIR_HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export async function loadRememberedLocalDirHandle<T>(): Promise<T | null> {
  try {
    const db = await openDb();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readonly');
      const req = tx.objectStore(META_STORE).get(LOCAL_DIR_HANDLE_KEY);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function clearRememberedLocalDirHandle(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readwrite');
      tx.objectStore(META_STORE).delete(LOCAL_DIR_HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage errors
  }
}
