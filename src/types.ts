export interface Note {
  id: string;
  pathLower: string;
  pathDisplay: string;
  name: string;
  rev: string;
  serverModified: string;
  content: string;
  title: string;
  snippet: string;
  tags: string[];
}

export interface TagNode {
  name: string;
  fullPath: string;
  directCount: number;
  totalCount: number;
  children: TagNode[];
}

export interface DropboxTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  accountId?: string;
}

export interface DropboxAccount {
  name: string;
  email: string;
}

export type FilterSelection =
  | { kind: 'all' }
  | { kind: 'projects' }
  | { kind: 'tasks' }
  | { kind: 'calendar' }
  | { kind: 'flashcards' }
  | { kind: 'starred' }
  | { kind: 'untagged' }
  | { kind: 'tag'; tag: string };

export type EditorMode = 'live' | 'source' | 'preview';
export type SortOrder = 'modified-desc' | 'modified-asc' | 'title-asc' | 'title-desc';
export type SaveState = 'saved' | 'unsaved' | 'saving' | 'error' | 'conflict';
export type ThemeId =
  | 'system'
  | 'light'
  | 'dark'
  | 'sepia'
  | 'solarized-light'
  | 'solarized-dark'
  | 'nord'
  | 'dracula'
  | 'tokyo-night'
  | 'gruvbox-dark'
  | 'rose-pine'
  | 'rose-pine-dawn'
  | 'catppuccin-mocha'
  | 'catppuccin-latte'
  | 'panic-mode';

export type BuiltinFontId =
  | 'system'
  | 'inter'
  | 'lexend'
  | 'plus-jakarta-sans'
  | 'source-serif-4'
  | 'lora'
  | 'jetbrains-mono'
  | 'ibm-plex-mono';

export type FontId = BuiltinFontId | `custom:${string}`;
