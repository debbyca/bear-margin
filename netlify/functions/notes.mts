import type { Config, Context } from '@netlify/functions';
import {
  checkBearer,
  getCorsHeaders,
  jsonResponse,
  unauthorizedResponse,
} from '../lib/auth';
import {
  appendNote,
  createNote,
  HttpError,
  listNotes,
  listTags,
  readNote,
  searchNotes,
  updateNote,
} from '../lib/dropbox-notes';

const ALLOWED_METHODS = 'GET, POST, PUT, PATCH, OPTIONS';

async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'invalid_json', 'Request body must be a JSON object.');
    }
    return body as Record<string, unknown>;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'invalid_json', 'Request body must be valid JSON.');
  }
}

function parseLimit(raw: string | null, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed < 1) {
    throw new HttpError(400, 'invalid_limit', 'limit must be a positive integer.');
  }
  return parsed;
}

function extractNotePath(pathname: string): string | null {
  const prefix = '/api/notes/';
  if (!pathname.startsWith(prefix)) return null;
  const raw = pathname.slice(prefix.length);
  if (!raw) return null;
  return raw
    .split('/')
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        throw new HttpError(400, 'invalid_path', 'Malformed URL-encoded note path.');
      }
    })
    .join('/');
}

export default async (req: Request, _context: Context): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: getCorsHeaders(ALLOWED_METHODS) });
  }

  if (!checkBearer(req)) {
    return unauthorizedResponse(ALLOWED_METHODS);
  }

  const url = new URL(req.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';

  try {
    // GET /api/tags
    if (pathname === '/api/tags') {
      if (req.method !== 'GET') {
        return jsonResponse({ error: 'method_not_allowed', message: 'Use GET for /api/tags.' }, 405, ALLOWED_METHODS);
      }
      const folder = url.searchParams.get('folder') ?? undefined;
      const result = await listTags({ folder });
      console.info('[notes-api] GET /api/tags', { folder, count: result.tags.length });
      return jsonResponse(result, 200, ALLOWED_METHODS);
    }

    // /api/notes (collection)
    if (pathname === '/api/notes') {
      if (req.method === 'GET') {
        const q = url.searchParams.get('q')?.trim() || undefined;
        const tag = url.searchParams.get('tag')?.trim() || undefined;
        const folder = url.searchParams.get('folder')?.trim() || undefined;
        const limit = parseLimit(url.searchParams.get('limit'), q || tag ? 25 : 50);

        if (q || tag) {
          const result = await searchNotes({ query: q, tag, folder, limit });
          console.info('[notes-api] GET /api/notes (search)', { q, tag, folder, count: result.notes.length });
          return jsonResponse(result, 200, ALLOWED_METHODS);
        }

        const result = await listNotes({ folder, limit });
        console.info('[notes-api] GET /api/notes (list)', { folder, count: result.notes.length });
        return jsonResponse(result, 200, ALLOWED_METHODS);
      }

      if (req.method === 'POST') {
        const body = await readJsonBody(req);
        if (typeof body.content !== 'string') {
          throw new HttpError(400, 'invalid_body', 'Field "content" (string) is required.');
        }
        const created = await createNote({
          path: typeof body.path === 'string' ? body.path : undefined,
          title: typeof body.title === 'string' ? body.title : undefined,
          folder: typeof body.folder === 'string' ? body.folder : undefined,
          content: body.content,
          overwrite: body.overwrite === true,
        });
        console.info('[notes-api] POST /api/notes', { path: created.path });
        return jsonResponse(created, 201, ALLOWED_METHODS);
      }

      return jsonResponse(
        { error: 'method_not_allowed', message: 'Use GET or POST for /api/notes.' },
        405,
        ALLOWED_METHODS,
      );
    }

    // /api/notes/* (single note)
    const notePath = extractNotePath(pathname);
    if (notePath) {
      if (req.method === 'GET') {
        const note = await readNote(notePath);
        console.info('[notes-api] GET /api/notes/*', { path: note.path });
        return jsonResponse(note, 200, ALLOWED_METHODS);
      }

      if (req.method === 'PUT') {
        const body = await readJsonBody(req);
        if (typeof body.content !== 'string') {
          throw new HttpError(400, 'invalid_body', 'Field "content" (string) is required.');
        }
        const updated = await updateNote(notePath, {
          content: body.content,
          rev: typeof body.rev === 'string' ? body.rev : undefined,
        });
        console.info('[notes-api] PUT /api/notes/*', { path: updated.path });
        return jsonResponse(updated, 200, ALLOWED_METHODS);
      }

      if (req.method === 'PATCH') {
        const body = await readJsonBody(req);
        let text: string | undefined;
        let position: 'append' | 'prepend' = 'append';

        if (typeof body.append === 'string') {
          text = body.append;
          position = 'append';
        } else if (typeof body.prepend === 'string') {
          text = body.prepend;
          position = 'prepend';
        } else if (typeof body.text === 'string') {
          text = body.text;
          position = body.position === 'prepend' ? 'prepend' : 'append';
        }

        if (!text) {
          throw new HttpError(
            400,
            'invalid_body',
            'Provide "append" (string), "prepend" (string), or "text" (string).',
          );
        }

        const separator = typeof body.separator === 'string' ? body.separator : undefined;
        const updated = await appendNote(notePath, { text, position, separator });
        console.info('[notes-api] PATCH /api/notes/*', { path: updated.path, position });
        return jsonResponse(updated, 200, ALLOWED_METHODS);
      }

      return jsonResponse(
        { error: 'method_not_allowed', message: 'Use GET, PUT, or PATCH for /api/notes/{path}.' },
        405,
        ALLOWED_METHODS,
      );
    }

    return jsonResponse({ error: 'not_found', message: 'Endpoint not found.' }, 404, ALLOWED_METHODS);
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ error: err.code, message: err.message }, err.status, ALLOWED_METHODS);
    }
    const message = err instanceof Error ? err.message : 'Internal server error';
    console.error('[notes-api] unexpected error:', err);
    return jsonResponse({ error: 'internal_error', message }, 500, ALLOWED_METHODS);
  }
};

export const config: Config = {
  path: ['/api/notes', '/api/notes/*', '/api/tags'],
  rateLimit: {
    windowSize: 60,
    windowLimit: 100,
    aggregateBy: ['ip', 'domain'],
  },
};
