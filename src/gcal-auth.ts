import { isTauri } from '@tauri-apps/api/core';
import {
  getGoogleClientId,
  getGoogleClientSecret,
  setGoogleClientId,
  setGoogleClientSecret,
} from './gdrive-auth';
import {
  generateRandomString,
  postOAuthForm,
  runTauriLoopbackOAuth,
  sha256Base64Url,
  TAURI_OAUTH_REDIRECT_URI,
} from './tauri-oauth';

const GCAL_TOKEN_KEY = 'dropbox_bear_gcal_token';
const GCAL_SCOPE = 'https://www.googleapis.com/auth/calendar';

export interface GcalTokenState {
  accessToken: string;
  expiresAt: number;
  refreshToken?: string;
}

export function getGcalRedirectUri(): string {
  return TAURI_OAUTH_REDIRECT_URI;
}

export function getGcalClientId(): string {
  return getGoogleClientId();
}

export function setGcalClientId(clientId: string): void {
  setGoogleClientId(clientId);
}

export function getGcalClientSecret(): string {
  return getGoogleClientSecret();
}

export function setGcalClientSecret(clientSecret: string): void {
  setGoogleClientSecret(clientSecret);
}

export function getStoredGcalToken(): GcalTokenState | null {
  try {
    const raw = localStorage.getItem(GCAL_TOKEN_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as GcalTokenState;
  } catch {
    return null;
  }
}

export function isGcalConnected(): boolean {
  const token = getStoredGcalToken();
  return Boolean(token?.accessToken);
}

export function hasGcalRefreshToken(): boolean {
  const token = getStoredGcalToken();
  return Boolean(token?.refreshToken && getGcalClientId() && getGcalClientSecret());
}

function saveGcalToken(token: GcalTokenState): void {
  localStorage.setItem(GCAL_TOKEN_KEY, JSON.stringify(token));
}

export function clearGcalToken(): void {
  const existing = getStoredGcalToken();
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
  localStorage.removeItem(GCAL_TOKEN_KEY);
}

let gcalGisLoadPromise: Promise<void> | null = null;

function loadGoogleIdentityScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  gcalGisLoadPromise ??= new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]',
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          gcalGisLoadPromise = null;
          reject(new Error('Failed to load Google Identity Services script.'));
        },
        { once: true },
      );
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gcalGisLoadPromise = null;
      reject(new Error('Failed to load Google Identity Services script.'));
    };
    document.head.appendChild(script);
  });
  return gcalGisLoadPromise;
}

async function requestGcalTokenViaTauri(
  clientId: string,
  clientSecret: string,
  prompt: 'consent' | 'select_account' | '',
): Promise<GcalTokenState> {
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
      scope: GCAL_SCOPE,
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
      throw new Error(`Google Calendar sign-in cancelled or failed: ${desc}`);
    }
    if (callbackParams.get('state') !== state) {
      throw new Error('Google Calendar OAuth state mismatch. Please try signing in again.');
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
      throw new Error(`Google Calendar token exchange failed (${resp.status}): ${resp.text}`);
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

    const existing = getStoredGcalToken();
    const tokenState: GcalTokenState = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || existing?.refreshToken,
      expiresAt: Date.now() + ((data.expires_in ?? 3600) - 60) * 1000,
    };
    saveGcalToken(tokenState);
    return tokenState;
  }

  // Secret-less fallback for Web Application OAuth Client IDs via system browser loopback.
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'token',
    scope: GCAL_SCOPE,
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
        `Google Calendar sign-in failed (${desc}). If using a "Desktop app" Client ID, paste its Client Secret; if using a "Web application" Client ID, add ${redirectUri} to Authorized redirect URIs.`,
      );
    }
    throw new Error(`Google Calendar sign-in cancelled or failed: ${desc}`);
  }
  if (callbackParams.get('state') !== state) {
    throw new Error('Google Calendar OAuth state mismatch. Please try signing in again.');
  }

  const accessToken = callbackParams.get('access_token');
  if (!accessToken) {
    throw new Error(
      `Google did not return an access token. Ensure ${redirectUri} is added to Authorized redirect URIs (or provide a Desktop app Client Secret).`,
    );
  }

  const expiresIn = Number(callbackParams.get('expires_in') || 3600);
  const tokenState: GcalTokenState = {
    accessToken,
    expiresAt: Date.now() + ((Number.isFinite(expiresIn) ? expiresIn : 3600) - 60) * 1000,
  };
  saveGcalToken(tokenState);
  return tokenState;
}

export async function refreshGcalAccessToken(): Promise<GcalTokenState> {
  const existing = getStoredGcalToken();
  const clientId = getGcalClientId();
  const clientSecret = getGcalClientSecret();
  if (!existing?.refreshToken || !clientId || !clientSecret) {
    clearGcalToken();
    throw new Error('Google Calendar session expired. Please reconnect in Settings.');
  }

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: existing.refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
  });

  const resp = await postOAuthForm('https://oauth2.googleapis.com/token', body);
  if (!resp.ok) {
    clearGcalToken();
    throw new Error('Google Calendar session expired. Please reconnect in Settings.');
  }

  const data = JSON.parse(resp.text) as {
    access_token?: string;
    expires_in?: number;
    refresh_token?: string;
  };
  if (!data.access_token) {
    clearGcalToken();
    throw new Error('Google Calendar session expired. Please reconnect in Settings.');
  }

  const updated: GcalTokenState = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || existing.refreshToken,
    expiresAt: Date.now() + ((data.expires_in ?? 3600) - 60) * 1000,
  };
  saveGcalToken(updated);
  return updated;
}

export async function requestGcalAccessToken(
  clientId: string,
  prompt: 'consent' | 'select_account' | '' = 'select_account',
  clientSecret?: string,
): Promise<GcalTokenState> {
  const trimmed = clientId.trim();
  if (!trimmed) {
    throw new Error('Please enter your Google OAuth Client ID first.');
  }
  setGcalClientId(trimmed);

  if (clientSecret !== undefined) {
    setGcalClientSecret(clientSecret);
  }

  if (isTauri()) {
    const resolvedSecret = (clientSecret ?? getGcalClientSecret()).trim();
    return await requestGcalTokenViaTauri(trimmed, resolvedSecret, prompt);
  }

  await loadGoogleIdentityScript();

  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google Identity Services did not initialize.');
  }

  return await new Promise<GcalTokenState>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: trimmed,
      scope: GCAL_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || 'Google Calendar sign-in failed.'));
          return;
        }
        const tokenState: GcalTokenState = {
          accessToken: resp.access_token,
          expiresAt: Date.now() + ((resp.expires_in ?? 3600) - 60) * 1000,
        };
        saveGcalToken(tokenState);
        resolve(tokenState);
      },
      error_callback: (err) => {
        reject(new Error(err.message || err.type || 'Google Calendar sign-in popup was closed.'));
      },
    });

    client.requestAccessToken({ prompt });
  });
}

export async function getValidGcalAccessToken(allowInteractive = false): Promise<string> {
  const existing = getStoredGcalToken();
  if (existing && Date.now() < existing.expiresAt) {
    return existing.accessToken;
  }
  if (existing?.refreshToken && getGcalClientId() && getGcalClientSecret()) {
    const refreshed = await refreshGcalAccessToken();
    return refreshed.accessToken;
  }
  const clientId = getGcalClientId();
  if (!clientId) {
    throw new Error('Google Calendar is not connected. Open Settings → Calendar to connect.');
  }
  if (isTauri()) {
    clearGcalToken();
    throw new Error(
      'Google Calendar session expired. Reconnect in Settings → Calendar (add a Client Secret for automatic background refresh).',
    );
  }
  if (!allowInteractive) {
    throw new Error('Google Calendar session expired. Click Sync or reconnect in Settings → Calendar.');
  }
  const refreshed = await requestGcalAccessToken(clientId, '');
  return refreshed.accessToken;
}
