import type { Config, Context } from '@netlify/functions';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import {
  checkBearer,
  getCorsHeaders,
  unauthorizedResponse,
  withCors,
} from '../lib/auth';
import {
  appendNote,
  createNote,
  listNotes,
  listTags,
  readNote,
  searchNotes,
  updateNote,
} from '../lib/dropbox-notes';

const ALLOWED_METHODS = 'POST, OPTIONS';

function formatToolError(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: `Error: ${message}` }],
  };
}

function buildServer(): McpServer {
  const server = new McpServer({
    name: 'dropbox-bear-notes',
    version: '1.0.0',
  });

  server.tool(
    'list_notes',
    'List Markdown notes in Dropbox sorted by most recently modified. Read-only.',
    {
      folder: z
        .string()
        .optional()
        .describe('Optional subfolder relative to the notes root (e.g. "work" or "journal/2026").'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(200)
        .optional()
        .describe('Maximum number of notes to return (default 50, max 200).'),
    },
    async ({ folder, limit }) => {
      try {
        console.info('[mcp] list_notes', { folder, limit });
        const result = await listNotes({ folder, limit });
        return {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.tool(
    'search_notes',
    'Search notes by full-text keyword query and/or Bear-style #tag. Read-only.',
    {
      query: z
        .string()
        .optional()
        .describe('Keyword or phrase to search in note filenames and contents.'),
      tag: z
        .string()
        .optional()
        .describe('Bear-style tag to filter by, with or without leading # (e.g. "work/projects").'),
      folder: z
        .string()
        .optional()
        .describe('Optional subfolder relative to the notes root.'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .describe('Maximum number of matching notes to return (default 25, max 100).'),
    },
    async ({ query, tag, folder, limit }) => {
      try {
        console.info('[mcp] search_notes', { query, tag, folder, limit });
        const result = await searchNotes({ query, tag, folder, limit });
        return {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.tool(
    'read_note',
    'Read the full Markdown content, tags, title, and revision (rev) of a single note by path. Read-only.',
    {
      path: z
        .string()
        .min(1)
        .describe('Relative path of the note (e.g. "meeting.md" or "work/project-plan.md").'),
    },
    async ({ path }) => {
      try {
        console.info('[mcp] read_note', { path });
        const note = await readNote(path);
        return {
          content: [{ type: 'text', text: JSON.stringify(note, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.tool(
    'create_note',
    'Create a new Markdown note in Dropbox. By default auto-renames if a file already exists unless overwrite is true.',
    {
      content: z.string().describe('Full Markdown content of the new note.'),
      path: z
        .string()
        .optional()
        .describe('Optional relative path (e.g. "ideas/new-note.md"). If omitted, derived from title or content heading.'),
      title: z
        .string()
        .optional()
        .describe('Optional note title used as filename when path is omitted.'),
      folder: z
        .string()
        .optional()
        .describe('Optional subfolder when path is omitted (e.g. "work").'),
      overwrite: z
        .boolean()
        .optional()
        .describe('Set true to overwrite an existing file at the same path. Defaults to false.'),
    },
    async ({ content, path, title, folder, overwrite }) => {
      try {
        console.info('[mcp] create_note', { path, title, folder, overwrite });
        const created = await createNote({ content, path, title, folder, overwrite });
        return {
          content: [{ type: 'text', text: JSON.stringify(created, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.tool(
    'update_note',
    'Replace the full content of an existing note. Read the note first and pass its rev to avoid overwriting concurrent edits.',
    {
      path: z
        .string()
        .min(1)
        .describe('Relative path of the existing note to update.'),
      content: z.string().describe('New full Markdown content for the note.'),
      rev: z
        .string()
        .optional()
        .describe('Optional Dropbox rev from read_note for optimistic concurrency conflict protection.'),
    },
    async ({ path, content, rev }) => {
      try {
        console.info('[mcp] update_note', { path, hasRev: Boolean(rev) });
        const updated = await updateNote(path, { content, rev });
        return {
          content: [{ type: 'text', text: JSON.stringify(updated, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.tool(
    'append_to_note',
    'Append or prepend text to an existing note without rewriting the entire file. Safe against concurrent edits.',
    {
      path: z
        .string()
        .min(1)
        .describe('Relative path of the existing note.'),
      text: z.string().min(1).describe('Markdown text to append or prepend.'),
      position: z
        .enum(['append', 'prepend'])
        .optional()
        .describe('Where to insert text: "append" (default) or "prepend".'),
      separator: z
        .string()
        .optional()
        .describe('Separator placed between existing content and inserted text (default "\\n\\n").'),
    },
    async ({ path, text, position, separator }) => {
      try {
        console.info('[mcp] append_to_note', { path, position: position ?? 'append' });
        const updated = await appendNote(path, { text, position, separator });
        return {
          content: [{ type: 'text', text: JSON.stringify(updated, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.tool(
    'list_tags',
    'List Bear-style #tags and their note counts across your Dropbox notes. Read-only.',
    {
      folder: z
        .string()
        .optional()
        .describe('Optional subfolder relative to the notes root.'),
    },
    async ({ folder }) => {
      try {
        console.info('[mcp] list_tags', { folder });
        const result = await listTags({ folder });
        return {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  return server;
}

export default async (req: Request, _context: Context): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: getCorsHeaders(ALLOWED_METHODS) });
  }

  if (!checkBearer(req)) {
    return unauthorizedResponse(ALLOWED_METHODS);
  }

  if (req.method !== 'POST') {
    return withCors(new Response('Method not allowed', { status: 405 }), ALLOWED_METHODS);
  }

  const server = buildServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  await server.connect(transport);
  const resp = await transport.handleRequest(req);
  return withCors(resp, ALLOWED_METHODS);
};

export const config: Config = {
  path: '/mcp',
  rateLimit: {
    windowSize: 60,
    windowLimit: 100,
    aggregateBy: ['ip', 'domain'],
  },
};
