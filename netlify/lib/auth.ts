import { timingSafeEqual } from 'node:crypto';

/**
 * Constant-time Bearer token check against NOTES_API_TOKEN (or MCP_BEARER_TOKEN fallback).
 * Fails closed when no token is configured.
 */
export function checkBearer(req: Request): boolean {
  const expected =
    Netlify.env.get('NOTES_API_TOKEN')?.trim() ||
    Netlify.env.get('MCP_BEARER_TOKEN')?.trim();
  if (!expected) return false;

  const match = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;

  const provided = Buffer.from(match[1].trim(), 'utf8');
  const secret = Buffer.from(expected, 'utf8');
  return provided.length === secret.length && timingSafeEqual(provided, secret);
}

export function getCorsHeaders(methods: string): Record<string, string> {
  const origin =
    Netlify.env.get('NOTES_ALLOWED_ORIGIN')?.trim() ||
    Netlify.env.get('MCP_ALLOWED_ORIGIN')?.trim() ||
    '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Session-Id',
  };
}

export function withCors(resp: Response, methods: string): Response {
  const headers = new Headers(resp.headers);
  for (const [key, value] of Object.entries(getCorsHeaders(methods))) {
    headers.set(key, value);
  }
  return new Response(resp.body, {
    status: resp.status,
    statusText: resp.statusText,
    headers,
  });
}

export function jsonResponse(
  body: unknown,
  status = 200,
  methods = 'GET, POST, PUT, PATCH, OPTIONS',
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...getCorsHeaders(methods),
    },
  });
}

export function unauthorizedResponse(methods = 'GET, POST, PUT, PATCH, OPTIONS'): Response {
  return jsonResponse(
    {
      error: 'unauthorized',
      message: 'Valid Authorization: Bearer <token> header is required.',
    },
    401,
    methods,
  );
}
