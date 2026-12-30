import type { BuiltinFontId, FontId, ThemeId } from './types';

export interface ThemeDefinition {
  id: ThemeId;
  label: string;
  scheme: 'system' | 'light' | 'dark';
  swatches: [string, string]; // [background, accent]
}

export const THEMES: ThemeDefinition[] = [
  { id: 'system', label: 'System', scheme: 'system', swatches: ['#f4f4f5', '#d94b4b'] },
  { id: 'light', label: 'Red Graphite', scheme: 'light', swatches: ['#ffffff', '#d94b4b'] },
  { id: 'dark', label: 'Dark Graphite', scheme: 'dark', swatches: ['#1b1d20', '#f06a6a'] },
  { id: 'sepia', label: 'Sepia Paper', scheme: 'light', swatches: ['#f7f1e3', '#c05621'] },
  { id: 'solarized-light', label: 'Solarized Light', scheme: 'light', swatches: ['#fdf6e3', '#268bd2'] },
  { id: 'solarized-dark', label: 'Solarized Dark', scheme: 'dark', swatches: ['#002b36', '#2aa198'] },
  { id: 'nord', label: 'Nord', scheme: 'dark', swatches: ['#2e3440', '#88c0d0'] },
  { id: 'dracula', label: 'Dracula', scheme: 'dark', swatches: ['#282a36', '#ff79c6'] },
  { id: 'tokyo-night', label: 'Tokyo Night', scheme: 'dark', swatches: ['#1a1b26', '#7aa2f7'] },
  { id: 'gruvbox-dark', label: 'Gruvbox Dark', scheme: 'dark', swatches: ['#282828', '#fe8019'] },
  { id: 'rose-pine', label: 'Rosé Pine', scheme: 'dark', swatches: ['#191724', '#ebbcba'] },
  { id: 'rose-pine-dawn', label: 'Rosé Pine Dawn', scheme: 'light', swatches: ['#faf4ed', '#d7827e'] },
  { id: 'catppuccin-mocha', label: 'Catppuccin Mocha', scheme: 'dark', swatches: ['#1e1e2e', '#cba6f7'] },
  { id: 'catppuccin-latte', label: 'Catppuccin Latte', scheme: 'light', swatches: ['#eff1f5', '#8839ef'] },
  { id: 'panic-mode', label: 'Panic Mode', scheme: 'dark', swatches: ['#1e2736', '#e89b2d'] },
];

const THEME_STORAGE_KEY = 'dropbox_bear_theme';
const FONT_SIZE_STORAGE_KEY = 'dropbox_bear_font_size';
const LINE_HEIGHT_STORAGE_KEY = 'dropbox_bear_line_height';
const PARAGRAPH_SPACING_STORAGE_KEY = 'dropbox_bear_paragraph_spacing';
const NOTE_WIDTH_STORAGE_KEY = 'dropbox_bear_note_width';

export const MIN_FONT_SIZE = 12;
export const MAX_FONT_SIZE = 24;
export const DEFAULT_FONT_SIZE = 16;

export const MIN_LINE_HEIGHT = 1.2;
export const MAX_LINE_HEIGHT = 2.4;
export const DEFAULT_LINE_HEIGHT = 1.75;
export const LINE_HEIGHT_STEP = 0.05;

export const MIN_PARAGRAPH_SPACING = 0;
export const MAX_PARAGRAPH_SPACING = 24;
export const DEFAULT_PARAGRAPH_SPACING = 0;
export const PARAGRAPH_SPACING_STEP = 2;

export const MIN_NOTE_WIDTH = 480;
export const MAX_NOTE_WIDTH = 1200;
export const DEFAULT_NOTE_WIDTH = 680;
export const NOTE_WIDTH_STEP = 20;

export type NoteWidthSetting = number | 'full';

export function getStoredTheme(): ThemeId {
  try {
    const val = localStorage.getItem(THEME_STORAGE_KEY) as ThemeId | null;
    if (val && THEMES.some((t) => t.id === val)) return val;
  } catch {
    // ignore
  }
  return 'system';
}

export function syncThemeColorMeta(): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) return;
  const resolved = document.body ? getComputedStyle(document.body).backgroundColor : '';
  if (resolved && resolved !== 'rgba(0, 0, 0, 0)' && resolved !== 'transparent') {
    meta.content = resolved;
    return;
  }
  const current = getStoredTheme();
  const def = THEMES.find((t) => t.id === current) ?? THEMES[0];
  if (def.id === 'system') {
    meta.content = window.matchMedia('(prefers-color-scheme: dark)').matches ? '#191a1d' : '#ffffff';
  } else {
    meta.content = def.swatches[0];
  }
}

export function applyTheme(themeId: ThemeId): void {
  const def = THEMES.find((t) => t.id === themeId) ?? THEMES[0];
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');

  if (def.id === 'system') {
    document.documentElement.removeAttribute('data-theme');
    if (meta) meta.content = 'light dark';
    try {
      localStorage.removeItem(THEME_STORAGE_KEY);
      localStorage.removeItem('color-scheme');
    } catch {
      // ignore
    }
  } else {
    document.documentElement.setAttribute('data-theme', def.id);
    if (meta) meta.content = def.scheme;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, def.id);
      localStorage.setItem('color-scheme', def.scheme);
    } catch {
      // ignore
    }
  }

  syncThemeColorMeta();
}

export function isActiveThemeDark(): boolean {
  const current = getStoredTheme();
  const def = THEMES.find((t) => t.id === current) ?? THEMES[0];
  if (def.scheme === 'dark') return true;
  if (def.scheme === 'light') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function getStoredFontSize(): number {
  try {
    const raw = Number(localStorage.getItem(FONT_SIZE_STORAGE_KEY));
    if (Number.isFinite(raw) && raw >= MIN_FONT_SIZE && raw <= MAX_FONT_SIZE) {
      return Math.round(raw);
    }
  } catch {
    // ignore
  }
  return DEFAULT_FONT_SIZE;
}

export function applyFontSize(px: number): number {
  const clamped = Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(px)));
  document.documentElement.style.setProperty('--editor-font-size', `${clamped}px`);
  try {
    localStorage.setItem(FONT_SIZE_STORAGE_KEY, String(clamped));
  } catch {
    // ignore
  }
  return clamped;
}

export function getStoredLineHeight(): number {
  try {
    const raw = Number(localStorage.getItem(LINE_HEIGHT_STORAGE_KEY));
    if (Number.isFinite(raw) && raw >= MIN_LINE_HEIGHT && raw <= MAX_LINE_HEIGHT) {
      return Math.round(raw * 100) / 100;
    }
  } catch {
    // ignore
  }
  return DEFAULT_LINE_HEIGHT;
}

export function applyLineHeight(value: number): number {
  const clamped = Math.min(
    MAX_LINE_HEIGHT,
    Math.max(MIN_LINE_HEIGHT, Math.round(value * 100) / 100),
  );
  document.documentElement.style.setProperty('--editor-line-height', String(clamped));
  try {
    if (clamped === DEFAULT_LINE_HEIGHT) {
      localStorage.removeItem(LINE_HEIGHT_STORAGE_KEY);
    } else {
      localStorage.setItem(LINE_HEIGHT_STORAGE_KEY, String(clamped));
    }
  } catch {
    // ignore
  }
  return clamped;
}

export function getStoredParagraphSpacing(): number {
  try {
    const raw = Number(localStorage.getItem(PARAGRAPH_SPACING_STORAGE_KEY));
    if (
      Number.isFinite(raw) &&
      raw >= MIN_PARAGRAPH_SPACING &&
      raw <= MAX_PARAGRAPH_SPACING
    ) {
      return Math.round(raw);
    }
  } catch {
    // ignore
  }
  return DEFAULT_PARAGRAPH_SPACING;
}

export function applyParagraphSpacing(px: number): number {
  const clamped = Math.min(
    MAX_PARAGRAPH_SPACING,
    Math.max(MIN_PARAGRAPH_SPACING, Math.round(px)),
  );
  document.documentElement.style.setProperty('--editor-paragraph-spacing', `${clamped}px`);
  try {
    if (clamped === DEFAULT_PARAGRAPH_SPACING) {
      localStorage.removeItem(PARAGRAPH_SPACING_STORAGE_KEY);
    } else {
      localStorage.setItem(PARAGRAPH_SPACING_STORAGE_KEY, String(clamped));
    }
  } catch {
    // ignore
  }
  return clamped;
}

export function getStoredNoteWidth(): NoteWidthSetting {
  try {
    const raw = localStorage.getItem(NOTE_WIDTH_STORAGE_KEY);
    if (raw === 'full') return 'full';
    const num = Number(raw);
    if (Number.isFinite(num) && num >= MIN_NOTE_WIDTH && num <= MAX_NOTE_WIDTH) {
      return Math.round(num);
    }
  } catch {
    // ignore
  }
  return DEFAULT_NOTE_WIDTH;
}

export function applyNoteWidth(value: NoteWidthSetting): NoteWidthSetting {
  if (value === 'full') {
    document.documentElement.style.setProperty('--editor-max-width', '100%');
    try {
      localStorage.setItem(NOTE_WIDTH_STORAGE_KEY, 'full');
    } catch {
      // ignore
    }
    return 'full';
  }
  const clamped = Math.min(MAX_NOTE_WIDTH, Math.max(MIN_NOTE_WIDTH, Math.round(value)));
  document.documentElement.style.setProperty('--editor-max-width', `${clamped}px`);
  try {
    if (clamped === DEFAULT_NOTE_WIDTH) {
      localStorage.removeItem(NOTE_WIDTH_STORAGE_KEY);
    } else {
      localStorage.setItem(NOTE_WIDTH_STORAGE_KEY, String(clamped));
    }
  } catch {
    // ignore
  }
  return clamped;
}

export interface FontDefinition {
  id: BuiltinFontId;
  label: string;
  category: 'Sans' | 'Serif' | 'Mono';
  cssStack: string;
  googleFamily?: string;
}

export interface CustomFontEntry {
  id: string;
  label: string;
  cssFamily: string;
  category: 'Sans' | 'Serif' | 'Mono';
}

export const FONTS: FontDefinition[] = [
  {
    id: 'system',
    label: 'System Default',
    category: 'Sans',
    cssStack: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  },
  {
    id: 'inter',
    label: 'Inter',
    category: 'Sans',
    cssStack: '"Inter", -apple-system, BlinkMacSystemFont, sans-serif',
    googleFamily: 'Inter:ital,wght@0,400;0,500;0,600;0,700;1,400;1,700',
  },
  {
    id: 'lexend',
    label: 'Lexend',
    category: 'Sans',
    cssStack: '"Lexend", -apple-system, BlinkMacSystemFont, sans-serif',
    googleFamily: 'Lexend:wght@400;500;600;700',
  },
  {
    id: 'plus-jakarta-sans',
    label: 'Plus Jakarta Sans',
    category: 'Sans',
    cssStack: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif',
    googleFamily: 'Plus+Jakarta+Sans:ital,wght@0,400;0,500;0,600;0,700;1,400;1,700',
  },
  {
    id: 'source-serif-4',
    label: 'Source Serif 4',
    category: 'Serif',
    cssStack: '"Source Serif 4", Georgia, "Times New Roman", serif',
    googleFamily: 'Source+Serif+4:ital,wght@0,400;0,600;0,700;1,400;1,700',
  },
  {
    id: 'lora',
    label: 'Lora',
    category: 'Serif',
    cssStack: '"Lora", Georgia, "Times New Roman", serif',
    googleFamily: 'Lora:ital,wght@0,400;0,600;0,700;1,400;1,700',
  },
  {
    id: 'jetbrains-mono',
    label: 'JetBrains Mono',
    category: 'Mono',
    cssStack: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
    googleFamily: 'JetBrains+Mono:ital,wght@0,400;0,500;0,700;1,400',
  },
  {
    id: 'ibm-plex-mono',
    label: 'IBM Plex Mono',
    category: 'Mono',
    cssStack: '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
    googleFamily: 'IBM+Plex+Mono:ital,wght@0,400;0,500;0,700;1,400',
  },
];

const FONT_STORAGE_KEY = 'dropbox_bear_font';
const CUSTOM_FONTS_STORAGE_KEY = 'dropbox_bear_custom_fonts';
const loadedFonts = new Set<string>();

function inferFontCategory(name: string): 'Sans' | 'Serif' | 'Mono' {
  if (/(mono|code|console|courier|menlo|consolas|fira\s*code|iosevka|hack|inconsolata)/i.test(name)) {
    return 'Mono';
  }
  if (/(serif|garamond|baskerville|georgia|palatino|caslon|minion|merriweather|literata|charter|times)/i.test(name)) {
    return 'Serif';
  }
  return 'Sans';
}

function buildCustomCssStack(entry: CustomFontEntry): string {
  const escaped = entry.cssFamily.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  if (entry.category === 'Mono') {
    return `"${escaped}", ui-monospace, SFMono-Regular, Menlo, monospace`;
  }
  if (entry.category === 'Serif') {
    return `"${escaped}", Georgia, "Times New Roman", serif`;
  }
  return `"${escaped}", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
}

function makeCustomFontId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().slice(0, 8);
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function getCustomFonts(): CustomFontEntry[] {
  try {
    const raw = localStorage.getItem(CUSTOM_FONTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CustomFontEntry =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.label === 'string' &&
        typeof item.cssFamily === 'string' &&
        (item.category === 'Sans' || item.category === 'Serif' || item.category === 'Mono'),
    );
  } catch {
    return [];
  }
}

function saveCustomFonts(entries: CustomFontEntry[]): void {
  try {
    if (entries.length === 0) {
      localStorage.removeItem(CUSTOM_FONTS_STORAGE_KEY);
    } else {
      localStorage.setItem(CUSTOM_FONTS_STORAGE_KEY, JSON.stringify(entries));
    }
  } catch {
    // ignore
  }
}

export function addSystemFont(rawName: string): CustomFontEntry {
  const label = rawName.trim().replace(/^["']+|["']+$/g, '').trim();
  if (!label) {
    throw new Error('Enter an installed font name.');
  }
  const existing = getCustomFonts().find(
    (e) => e.label.toLowerCase() === label.toLowerCase(),
  );
  if (existing) {
    return existing;
  }
  const entry: CustomFontEntry = {
    id: makeCustomFontId(),
    label,
    cssFamily: label,
    category: inferFontCategory(label),
  };
  saveCustomFonts([...getCustomFonts(), entry]);
  return entry;
}

export function removeCustomFont(id: string): void {
  saveCustomFonts(getCustomFonts().filter((e) => e.id !== id));
}

function ensureGoogleFontLoaded(def: FontDefinition): void {
  if (!def.googleFamily || loadedFonts.has(def.id)) return;
  loadedFonts.add(def.id);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${def.googleFamily}&display=swap`;
  document.head.appendChild(link);
}

export function getStoredFont(): FontId {
  try {
    const val = localStorage.getItem(FONT_STORAGE_KEY);
    if (val) {
      if (FONTS.some((f) => f.id === val)) return val as BuiltinFontId;
      if (val.startsWith('custom:')) {
        const id = val.slice('custom:'.length);
        if (getCustomFonts().some((e) => e.id === id)) return val as FontId;
      }
    }
  } catch {
    // ignore
  }
  return 'system';
}

export function applyFont(fontId: FontId): void {
  if (fontId.startsWith('custom:')) {
    const id = fontId.slice('custom:'.length);
    const custom = getCustomFonts().find((e) => e.id === id);
    if (custom) {
      document.documentElement.style.setProperty(
        '--editor-font-family',
        buildCustomCssStack(custom),
      );
      try {
        localStorage.setItem(FONT_STORAGE_KEY, fontId);
      } catch {
        // ignore
      }
      return;
    }
  }

  const def = FONTS.find((f) => f.id === fontId) ?? FONTS[0];
  ensureGoogleFontLoaded(def);
  document.documentElement.style.setProperty('--editor-font-family', def.cssStack);
  try {
    if (def.id === 'system') {
      localStorage.removeItem(FONT_STORAGE_KEY);
    } else {
      localStorage.setItem(FONT_STORAGE_KEY, def.id);
    }
  } catch {
    // ignore
  }
}
