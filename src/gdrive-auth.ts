const GDRIVE_CLIENT_ID_KEY = 'dropbox_bear_gdrive_client_id';
const GDRIVE_TOKEN_KEY = 'dropbox_bear_gdrive_token';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';

export interface GoogleTokenState {
  accessToken: string;
  expiresAt: number;
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (resp: GisTokenResponse) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => GisTokenClient;
          revoke?: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

export function getGoogleClientId(): string {
  const fromStorage = localStorage.getItem(GDRIVE_CLIENT_ID_KEY)?.trim();
  if (fromStorage) return fromStorage;
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ?? '';
}

export function setGoogleClientId(clientId: string): void {
  const trimmed = clientId.trim();
  if (trimmed) {
    localStorage.setItem(GDRIVE_CLIENT_ID_KEY, trimmed);
  } else {
    localStorage.removeItem(GDRIVE_CLIENT_ID_KEY);
  }
}

export function getStoredGoogleToken(): GoogleTokenState | null {
  try {
    const raw = localStorage.getItem(GDRIVE_TOKEN_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as GoogleTokenState;
  } catch {
    return null;
  }
}

function saveGoogleToken(token: GoogleTokenState): void {
  localStorage.setItem(GDRIVE_TOKEN_KEY, JSON.stringify(token));
}

export function clearGoogleToken(): void {
  const existing = getStoredGoogleToken();
  if (existing?.accessToken && window.google?.accounts?.oauth2?.revoke) {
    try {
      window.google.accounts.oauth2.revoke(existing.accessToken);
    } catch {
      // ignore revoke errors
    }
  }
  localStorage.removeItem(GDRIVE_TOKEN_KEY);
}

let gisLoadPromise: Promise<void> | null = null;

function loadGoogleIdentityScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  gisLoadPromise ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Failed to load Google Identity Services script.'));
    };
    document.head.appendChild(script);
  });
  return gisLoadPromise;
}

export async function requestGoogleAccessToken(
  clientId: string,
  prompt: 'consent' | 'select_account' | '' = 'select_account',
): Promise<GoogleTokenState> {
  const trimmed = clientId.trim();
  if (!trimmed) {
    throw new Error('Please enter your Google OAuth Client ID first.');
  }
  setGoogleClientId(trimmed);
  await loadGoogleIdentityScript();

  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google Identity Services did not initialize.');
  }

  return await new Promise<GoogleTokenState>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: trimmed,
      scope: DRIVE_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || 'Google sign-in failed.'));
          return;
        }
        const tokenState: GoogleTokenState = {
          accessToken: resp.access_token,
          expiresAt: Date.now() + ((resp.expires_in ?? 3600) - 60) * 1000,
        };
        saveGoogleToken(tokenState);
        resolve(tokenState);
      },
      error_callback: (err) => {
        reject(new Error(err.message || err.type || 'Google sign-in popup was closed.'));
      },
    });

    client.requestAccessToken({ prompt });
  });
}

export async function getValidGoogleAccessToken(): Promise<string> {
  const existing = getStoredGoogleToken();
  if (existing && Date.now() < existing.expiresAt) {
    return existing.accessToken;
  }
  const clientId = getGoogleClientId();
  if (!clientId) {
    throw new Error('Google session expired. Please sign in again.');
  }
  // Try silent refresh first; if blocked by browser/consent, user can click Sync or sign in again
  const refreshed = await requestGoogleAccessToken(clientId, '');
  return refreshed.accessToken;
}
