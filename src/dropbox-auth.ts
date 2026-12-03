import type { DropboxTokens } from './types';

const TOKENS_KEY = 'dropbox_bear_tokens';
const APP_KEY_STORAGE = 'dropbox_bear_app_key';
const PKCE_VERIFIER_KEY = 'dropbox_bear_pkce_verifier';
const PKCE_STATE_KEY = 'dropbox_bear_pkce_state';

export function getAppKey(): string {
  const fromStorage = localStorage.getItem(APP_KEY_STORAGE)?.trim();
  if (fromStorage) return fromStorage;
  return (import.meta.env.VITE_DROPBOX_APP_KEY as string | undefined)?.trim() ?? '';
}

export function setAppKey(appKey: string): void {
  const trimmed = appKey.trim();
  if (trimmed) {
    localStorage.setItem(APP_KEY_STORAGE, trimmed);
  } else {
    localStorage.removeItem(APP_KEY_STORAGE);
  }
}

export function getRedirectUri(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

export function getStoredTokens(): DropboxTokens | null {
  try {
    const raw = localStorage.getItem(TOKENS_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as DropboxTokens;
  } catch {
    return null;
  }
}

function saveTokens(tokens: DropboxTokens): void {
  localStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
}

export function clearTokens(): void {
  localStorage.removeItem(TOKENS_KEY);
  sessionStorage.removeItem(PKCE_VERIFIER_KEY);
  sessionStorage.removeItem(PKCE_STATE_KEY);
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function generateRandomString(byteLength = 48): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

async function sha256Base64Url(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return base64UrlEncode(new Uint8Array(digest));
}

export async function startDropboxLogin(appKey: string): Promise<void> {
  const trimmedKey = appKey.trim();
  if (!trimmedKey) {
    throw new Error('Please enter your Dropbox App Key first.');
  }
  setAppKey(trimmedKey);

  const verifier = generateRandomString(48);
  const challenge = await sha256Base64Url(verifier);
  const state = generateRandomString(24);

  sessionStorage.setItem(PKCE_VERIFIER_KEY, verifier);
  sessionStorage.setItem(PKCE_STATE_KEY, state);

  const params = new URLSearchParams({
    client_id: trimmedKey,
    response_type: 'code',
    redirect_uri: getRedirectUri(),
    code_challenge: challenge,
    code_challenge_method: 'S256',
    token_access_type: 'offline',
    state,
  });

  window.location.assign(`https://www.dropbox.com/oauth2/authorize?${params.toString()}`);
}

export async function handleOAuthCallback(): Promise<DropboxTokens | null> {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('code');
  const error = url.searchParams.get('error');
  const state = url.searchParams.get('state');

  if (error) {
    const desc = url.searchParams.get('error_description') || error;
    url.searchParams.delete('error');
    url.searchParams.delete('error_description');
    url.searchParams.delete('state');
    window.history.replaceState({}, '', url.toString());
    throw new Error(`Dropbox sign-in cancelled or failed: ${desc}`);
  }

  if (!code) return null;

  const expectedState = sessionStorage.getItem(PKCE_STATE_KEY);
  const verifier = sessionStorage.getItem(PKCE_VERIFIER_KEY);
  const appKey = getAppKey();

  // Clean OAuth params from URL immediately
  url.searchParams.delete('code');
  url.searchParams.delete('state');
  window.history.replaceState({}, '', url.toString());

  if (!verifier || !appKey) {
    throw new Error('Missing PKCE session state. Please try signing in again.');
  }
  if (expectedState && state !== expectedState) {
    throw new Error('OAuth state mismatch. Please try signing in again.');
  }

  const body = new URLSearchParams({
    code,
    grant_type: 'authorization_code',
    client_id: appKey,
    redirect_uri: getRedirectUri(),
    code_verifier: verifier,
  });

  const resp = await fetch('https://api.dropboxapi.com/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Token exchange failed (${resp.status}): ${errText}`);
  }

  const data = (await resp.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    account_id?: string;
  };

  sessionStorage.removeItem(PKCE_VERIFIER_KEY);
  sessionStorage.removeItem(PKCE_STATE_KEY);

  const tokens: DropboxTokens = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? '',
    expiresAt: Date.now() + (data.expires_in - 60) * 1000,
    accountId: data.account_id,
  };
  saveTokens(tokens);
  return tokens;
}

export async function refreshAccessToken(): Promise<DropboxTokens> {
  const existing = getStoredTokens();
  const appKey = getAppKey();
  if (!existing?.refreshToken || !appKey) {
    clearTokens();
    throw new Error('Session expired. Please sign in to Dropbox again.');
  }

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: existing.refreshToken,
    client_id: appKey,
  });

  const resp = await fetch('https://api.dropboxapi.com/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!resp.ok) {
    clearTokens();
    throw new Error('Dropbox session expired. Please sign in again.');
  }

  const data = (await resp.json()) as {
    access_token: string;
    expires_in: number;
  };

  const updated: DropboxTokens = {
    ...existing,
    accessToken: data.access_token,
    expiresAt: Date.now() + (data.expires_in - 60) * 1000,
  };
  saveTokens(updated);
  return updated;
}

export async function getValidAccessToken(): Promise<string> {
  const tokens = getStoredTokens();
  if (!tokens) {
    throw new Error('Not signed in to Dropbox.');
  }
  if (Date.now() >= tokens.expiresAt && tokens.refreshToken) {
    const refreshed = await refreshAccessToken();
    return refreshed.accessToken;
  }
  return tokens.accessToken;
}
