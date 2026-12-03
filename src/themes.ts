import type { FontId, ThemeId } from './types';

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

export const MIN_FONT_SIZE = 12;
export const MAX_FONT_SIZE = 24;
export const DEFAULT_FONT_SIZE = 16;

export function getStoredTheme(): ThemeId {
  try {
    const val = localStorage.getItem(THEME_STORAGE_KEY) as ThemeId | null;
    if (val && THEMES.some((t) => t.id === val)) return val;
  } catch {
    // ignore
  }
  return 'system';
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

export interface FontDefinition {
  id: FontId;
  label: string;
  category: 'Sans' | 'Serif' | 'Mono';
  cssStack: string;
  googleFamily?: string;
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
const loadedFonts = new Set<string>();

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
    const val = localStorage.getItem(FONT_STORAGE_KEY) as FontId | null;
    if (val && FONTS.some((f) => f.id === val)) return val;
  } catch {
    // ignore
  }
  return 'system';
}

export function applyFont(fontId: FontId): void {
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
