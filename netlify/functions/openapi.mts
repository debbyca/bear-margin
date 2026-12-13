import type { Config, Context } from '@netlify/functions';
import { getCorsHeaders } from '../lib/auth';

const ALLOWED_METHODS = 'GET, OPTIONS';

export default async (req: Request, _context: Context): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: getCorsHeaders(ALLOWED_METHODS) });
  }

  if (req.method !== 'GET') {
    return new Response('Method not allowed', {
      status: 405,
      headers: getCorsHeaders(ALLOWED_METHODS),
    });
  }

  const origin = new URL(req.url).origin;

  const spec = {
    openapi: '3.1.0',
    info: {
      title: 'Dropbox Bear Notes API',
      version: '1.0.0',
      description:
        'REST API for listing, searching, reading, creating, updating, and appending to Markdown notes stored in Dropbox.',
    },
    servers: [{ url: origin }],
    security: [{ bearerAuth: [] }],
    paths: {
      '/api/notes': {
        get: {
          operationId: 'listOrSearchNotes',
          summary: 'List or search notes',
          description:
            'List recent Markdown notes, or search notes by keyword (q) and/or Bear-style #tag.',
          parameters: [
            {
              name: 'q',
              in: 'query',
              required: false,
              description: 'Full-text keyword query to search note names and contents.',
              schema: { type: 'string' },
            },
            {
              name: 'tag',
              in: 'query',
              required: false,
              description: 'Bear-style tag to filter by (with or without leading #).',
              schema: { type: 'string' },
            },
            {
              name: 'folder',
              in: 'query',
              required: false,
              description: 'Optional subfolder relative to the notes root.',
              schema: { type: 'string' },
            },
            {
              name: 'limit',
              in: 'query',
              required: false,
              description: 'Max results to return (default 50 for list, 25 for search).',
              schema: { type: 'integer', minimum: 1, maximum: 200 },
            },
          ],
          responses: {
            '200': {
              description: 'List of matching notes',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      total: { type: 'integer' },
                      notes: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/NoteSummary' },
                      },
                    },
                  },
                },
              },
            },
            '401': { description: 'Unauthorized' },
          },
        },
        post: {
          operationId: 'createNote',
          summary: 'Create a new note',
          description: 'Create a new Markdown note in Dropbox.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['content'],
                  properties: {
                    content: {
                      type: 'string',
                      description: 'Full Markdown content of the note.',
                    },
                    path: {
                      type: 'string',
                      description: 'Optional relative path (e.g. "work/meeting.md").',
                    },
                    title: {
                      type: 'string',
                      description: 'Optional title used as filename when path is omitted.',
                    },
                    folder: {
                      type: 'string',
                      description: 'Optional subfolder when path is omitted.',
                    },
                    overwrite: {
                      type: 'boolean',
                      description: 'Overwrite existing file if true (default false).',
                    },
                  },
                },
              },
            },
          },
          responses: {
            '201': {
              description: 'Created note',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/NoteDetail' },
                },
              },
            },
            '400': { description: 'Invalid request' },
            '401': { description: 'Unauthorized' },
          },
        },
      },
      '/api/notes/{path}': {
        get: {
          operationId: 'readNote',
          summary: 'Read a note',
          description: 'Read the full Markdown content and metadata of a single note by relative path.',
          parameters: [
            {
              name: 'path',
              in: 'path',
              required: true,
              description: 'Relative path of the note (e.g. "meeting.md" or "work/plan.md").',
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': {
              description: 'Full note detail',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/NoteDetail' },
                },
              },
            },
            '404': { description: 'Note not found' },
          },
        },
        put: {
          operationId: 'updateNote',
          summary: 'Replace a note',
          description:
            'Replace the full Markdown content of an existing note. Pass rev from readNote to prevent overwriting concurrent edits.',
          parameters: [
            {
              name: 'path',
              in: 'path',
              required: true,
              description: 'Relative path of the existing note.',
              schema: { type: 'string' },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['content'],
                  properties: {
                    content: {
                      type: 'string',
                      description: 'New full Markdown content.',
                    },
                    rev: {
                      type: 'string',
                      description: 'Optional Dropbox rev for conflict protection.',
                    },
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Updated note',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/NoteDetail' },
                },
              },
            },
            '404': { description: 'Note not found' },
            '409': { description: 'Revision conflict' },
          },
        },
        patch: {
          operationId: 'appendToNote',
          summary: 'Append or prepend text to a note',
          description: 'Append or prepend Markdown text to an existing note without rewriting it.',
          parameters: [
            {
              name: 'path',
              in: 'path',
              required: true,
              description: 'Relative path of the existing note.',
              schema: { type: 'string' },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    append: {
                      type: 'string',
                      description: 'Markdown text to append to the end of the note.',
                    },
                    prepend: {
                      type: 'string',
                      description: 'Markdown text to prepend to the start of the note.',
                    },
                    separator: {
                      type: 'string',
                      description: 'Separator between existing content and new text (default "\\n\\n").',
                    },
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Updated note',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/NoteDetail' },
                },
              },
            },
            '404': { description: 'Note not found' },
            '409': { description: 'Revision conflict' },
          },
        },
      },
      '/api/tags': {
        get: {
          operationId: 'listTags',
          summary: 'List tags',
          description: 'List Bear-style #tags and their counts across notes.',
          parameters: [
            {
              name: 'folder',
              in: 'query',
              required: false,
              description: 'Optional subfolder relative to the notes root.',
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': {
              description: 'Tag counts',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      scannedNotes: { type: 'integer' },
                      totalNotes: { type: 'integer' },
                      tags: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            tag: { type: 'string' },
                            count: { type: 'integer' },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
        },
      },
      schemas: {
        NoteSummary: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            path: { type: 'string' },
            dropboxPath: { type: 'string' },
            name: { type: 'string' },
            rev: { type: 'string' },
            serverModified: { type: 'string' },
            title: { type: 'string' },
            snippet: { type: 'string' },
            tags: { type: 'array', items: { type: 'string' } },
          },
        },
        NoteDetail: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            path: { type: 'string' },
            dropboxPath: { type: 'string' },
            name: { type: 'string' },
            rev: { type: 'string' },
            serverModified: { type: 'string' },
            title: { type: 'string' },
            snippet: { type: 'string' },
            tags: { type: 'array', items: { type: 'string' } },
            content: { type: 'string' },
          },
        },
      },
    },
  };

  return new Response(JSON.stringify(spec, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...getCorsHeaders(ALLOWED_METHODS),
    },
  });
};

export const config: Config = {
  path: '/openapi.json',
};
