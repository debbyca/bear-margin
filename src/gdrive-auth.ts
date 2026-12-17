import { isTauri } from '@tauri-apps/api/core';
import {
  generateRandomString,
  postOAuthForm,
  runTauriLoopbackOAuth,
  sha256Base64Url,
  TAURI_OAUTH_REDIRECT_URI,
} from './tauri-oauth';

const GDRIVE_CLIENT_ID_KEY = 'dropbox_bear_gdrive_client_id';
const GDRIVE_CLIENT_SECRET_KEY = 'dropbox_bear_gdrive_client_secret';
const GDRIVE_TOKEN_KEY = 'dropbox_bear_gdrive_token';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';

export interface GoogleTokenState {
  accessToken: string;
  expiresAt: number;
  refreshToken?: string;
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

export function getGoogleRedirectUri(): string {
  return TAURI_OAUTH_REDIRECT_URI;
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

export function getGoogleClientSecret(): string {
  const fromStorage = localStorage.getItem(GDRIVE_CLIENT_SECRET_KEY)?.trim();
  if (fromStorage) return fromStorage;
  return (import.meta.env.VITE_GOOGLE_CLIENT_SECRET as string | undefined)?.trim() ?? '';
}

export function setGoogleClientSecret(clientSecret: string): void {
  const trimmed = clientSecret.trim();
  if (trimmed) {
    localStorage.setItem(GDRIVE_CLIENT_SECRET_KEY, trimmed);
  } else {
    localStorage.removeItem(GDRIVE_CLIENT_SECRET_KEY);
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

export function hasGoogleRefreshToken(): boolean {
  const token = getStoredGoogleToken();
  return Boolean(token?.refreshToken && getGoogleClientId() && getGoogleClientSecret());
}

function saveGoogleToken(token: GoogleTokenState): void {
  localStorage.setItem(GDRIVE_TOKEN_KEY, JSON.stringify(token));
}

export function clearGoogleToken(): void {
  const existing = getStoredGoogleToken();
  if (existing?.accessToken) {
    if (isTauri()) {
      void postOAuthForm(
        'https://oauth2.googleapis.com/revoke',
        new URLSearchParams({ token: existing.accessToken }),
      ).catch(() => {
        // ignore revoke errors
      });
    } else if (window.google?.accounts?.oauth2?.revoke) {
      try {
        window.google.accounts.oauth2.revoke(existing.accessToken);
      } catch {
        // ignore revoke errors
      }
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

async function requestGoogleTokenViaTauri(
  clientId: string,
  clientSecret: string,
  prompt: 'consent' | 'select_account' | '',
): Promise<GoogleTokenState> {
  const state = generateRandomString(24);
  const redirectUri = TAURI_OAUTH_REDIRECT_URI;

  if (clientSecret) {
    // RFC 8252 Authorization Code + PKCE flow via system browser -> supports offline refresh_token.
    const verifier = generateRandomString(48);
    const challenge = await sha256Base64Url(verifier);

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: DRIVE_SCOPE,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      access_type: 'offline',
      include_granted_scopes: 'true',
      prompt: prompt === 'select_account' ? 'select_account consent' : prompt || 'consent',
      state,
    });

    const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
    const callbackParams = await runTauriLoopbackOAuth(authUrl, { expectFragment: false });

    const error = callbackParams.get('error');
    if (error) {
      const desc = callbackParams.get('error_description') || error;
      throw new Error(`Google sign-in cancelled or failed: ${desc}`);
    }
    if (callbackParams.get('state') !== state) {
      throw new Error('Google OAuth state mismatch. Please try signing in again.');
    }
    const code = callbackParams.get('code');
    if (!code) {
      throw new Error('Google did not return an authorization code. Please try again.');
    }

    const tokenBody = new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code_verifier: verifier,
      grant_type: 'authorization_code',
    });

    const resp = await postOAuthForm('https://oauth2.googleapis.com/token', tokenBody);
    if (!resp.ok) {
      throw new Error(`Google token exchange failed (${resp.status}): ${resp.text}`);
    }

    const data = JSON.parse(resp.text) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (!data.access_token) {
      throw new Error(data.error_description || data.error || 'Google did not return an access token.');
    }

    const existing = getStoredGoogleToken();
    const tokenState: GoogleTokenState = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || existing?.refreshToken,
      expiresAt: Date.now() + ((data.expires_in ?? 3600) - 60) * 1000,
    };
    saveGoogleToken(tokenState);
    return tokenState;
  }

  // Secret-less fallback for Web Application OAuth Client IDs via system browser loopback.
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'token',
    scope: DRIVE_SCOPE,
    include_granted_scopes: 'true',
    state,
  });
  if (prompt) {
    params.set('prompt', prompt);
  }

  const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  const callbackParams = await runTauriLoopbackOAuth(authUrl, { expectFragment: true });

  const error = callbackParams.get('error');
  if (error) {
    const desc = callbackParams.get('error_description') || error;
    if (error === 'unsupported_response_type' || error === 'invalid_request') {
      throw new Error(
        `Google sign-in failed (${desc}). If you are using a "Desktop app" Client ID, paste its Client Secret above; if using a "Web application" Client ID, add ${redirectUri} to Authorized redirect URIs.`,
      );
    }
    throw new Error(`Google sign-in cancelled or failed: ${desc}`);
  }
  if (callbackParams.get('state') !== state) {
    throw new Error('Google OAuth state mismatch. Please try signing in again.');
  }

  const accessToken = callbackParams.get('access_token');
  if (!accessToken) {
    throw new Error(
      `Google did not return an access token. Ensure ${redirectUri} is added to Authorized redirect URIs (or provide a Desktop app Client Secret).`,
    );
  }

  const expiresIn = Number(callbackParams.get('expires_in') || 3600);
  const tokenState: GoogleTokenState = {
    accessToken,
    expiresAt: Date.now() + ((Number.isFinite(expiresIn) ? expiresIn : 3600) - 60) * 1000,
  };
  saveGoogleToken(tokenState);
  return tokenState;
}

export async function refreshGoogleAccessToken(): Promise<GoogleTokenState> {
  const existing = getStoredGoogleToken();
  const clientId = getGoogleClientId();
  const clientSecret = getGoogleClientSecret();
  if (!existing?.refreshToken || !clientId || !clientSecret) {
    clearGoogleToken();
    throw new Error('Google Drive session expired. Please sign in again.');
  }

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: existing.refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
  });

  const resp = await postOAuthForm('https://oauth2.googleapis.com/token', body);
  if (!resp.ok) {
    clearGoogleToken();
    throw new Error('Google Drive session expired. Please sign in again.');
  }

  const data = JSON.parse(resp.text) as {
    access_token?: string;
    expires_in?: number;
    refresh_token?: string;
  };
  if (!data.access_token) {
    clearGoogleToken();
    throw new Error('Google Drive session expired. Please sign in again.');
  }

  const updated: GoogleTokenState = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || existing.refreshToken,
    expiresAt: Date.now() + ((data.expires_in ?? 3600) - 60) * 1000,
  };
  saveGoogleToken(updated);
  return updated;
}

export async function requestGoogleAccessToken(
  clientId: string,
  prompt: 'consent' | 'select_account' | '' = 'select_account',
  clientSecret?: string,
): Promise<GoogleTokenState> {
  const trimmed = clientId.trim();
  if (!trimmed) {
    throw new Error('Please enter your Google OAuth Client ID first.');
  }
  setGoogleClientId(trimmed);

  if (clientSecret !== undefined) {
    setGoogleClientSecret(clientSecret);
  }

  if (isTauri()) {
    const resolvedSecret = (clientSecret ?? getGoogleClientSecret()).trim();
    return await requestGoogleTokenViaTauri(trimmed, resolvedSecret, prompt);
  }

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
  if (existing?.refreshToken && getGoogleClientId() && getGoogleClientSecret()) {
    const refreshed = await refreshGoogleAccessToken();
    return refreshed.accessToken;
  }
  const clientId = getGoogleClientId();
  if (!clientId) {
    throw new Error('Google session expired. Please sign in again.');
  }
  if (isTauri()) {
    clearGoogleToken();
    throw new Error(
      'Google Drive session expired. Please sign out and sign in again (or add your Google Client Secret for automatic background refresh).',
    );
  }
  // Try silent refresh on web; if blocked by browser/consent, user can click Sync or sign in again
  const refreshed = await requestGoogleAccessToken(clientId, '');
  return refreshed.accessToken;
}
