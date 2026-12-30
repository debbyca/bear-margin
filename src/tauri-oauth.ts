import { invoke, isTauri } from '@tauri-apps/api/core';

export const TAURI_OAUTH_PORT = 43821;
export const TAURI_OAUTH_REDIRECT_URI = `http://localhost:${TAURI_OAUTH_PORT}/oauth/callback`;

const OAUTH_CANCELLED_MESSAGE = 'OAuth sign-in was cancelled.';

interface LoopbackResult {
  query: string | null;
  fragment: string | null;
}

interface NativeHttpResponse {
  status: number;
  body: string;
}

export class OAuthCancelledError extends Error {
  constructor(message = OAUTH_CANCELLED_MESSAGE) {
    super(message);
    this.name = 'OAuthCancelledError';
  }
}

export function isOAuthCancelledError(err: unknown): boolean {
  if (err instanceof OAuthCancelledError) return true;
  if (err instanceof Error && err.message === OAUTH_CANCELLED_MESSAGE) return true;
  if (typeof err === 'string' && err === OAUTH_CANCELLED_MESSAGE) return true;
  return false;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function generateRandomString(byteLength = 48): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

export async function sha256Base64Url(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return base64UrlEncode(new Uint8Array(digest));
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauri()) {
    await invoke('open_external_url', { url });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function runTauriLoopbackOAuth(
  authUrl: string,
  options?: { expectFragment?: boolean },
): Promise<URLSearchParams> {
  try {
    const result = await invoke<LoopbackResult>('oauth_loopback_login', {
      authUrl,
      port: TAURI_OAUTH_PORT,
      expectFragment: options?.expectFragment ?? false,
    });
    const raw = result.query ?? result.fragment ?? '';
    return new URLSearchParams(raw);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === OAUTH_CANCELLED_MESSAGE) {
      throw new OAuthCancelledError(msg);
    }
    throw new Error(msg);
  }
}

export async function cancelTauriLoopbackOAuth(): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke('cancel_oauth_loopback');
  } catch {
    // ignore if no loopback flow is active
  }
}

export async function postOAuthForm(
  url: string,
  params: URLSearchParams,
): Promise<{ ok: boolean; status: number; text: string }> {
  if (isTauri()) {
    try {
      const resp = await invoke<NativeHttpResponse>('oauth_post_form', {
        url,
        body: params.toString(),
      });
      return {
        ok: resp.status >= 200 && resp.status < 300,
        status: resp.status,
        text: resp.body,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(msg);
    }
  }

  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params,
  });
  const text = await resp.text();
  return { ok: resp.ok, status: resp.status, text };
}

export async function fetchIcalFeedText(rawUrl: string): Promise<string> {
  const normalized = rawUrl.trim().replace(/^webcal:\/\//i, 'https://');
  if (!/^https?:\/\//i.test(normalized)) {
    throw new Error('iCal feed URL must start with https://, http://, or webcal://');
  }

  if (isTauri()) {
    const resp = await invoke<NativeHttpResponse>('fetch_ical_feed', { url: normalized });
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`iCal feed returned HTTP ${resp.status}`);
    }
    return resp.body;
  }

  // On web, try direct fetch first; fall back to Netlify proxy if blocked by CORS.
  try {
    const direct = await fetch(normalized, {
      headers: { Accept: 'text/calendar, text/plain, */*' },
    });
    if (direct.ok) {
      return await direct.text();
    }
  } catch {
    // Likely CORS — try proxy
  }

  const proxyResp = await fetch(
    `/.netlify/functions/ical-proxy?url=${encodeURIComponent(normalized)}`,
  );
  if (!proxyResp.ok) {
    const errText = await proxyResp.text().catch(() => '');
    throw new Error(
      `Failed to fetch iCal feed (${proxyResp.status})${errText ? `: ${errText}` : ''}. In web mode, CORS-restricted feeds require the Desktop app or Netlify proxy.`,
    );
  }
  return await proxyResp.text();
}
