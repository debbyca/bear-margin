import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { Note } from './types';

export type LocalAiProviderId = 'claude' | 'antigravity' | 'copilot' | 'custom';
export type AiContextScope = 'current' | 'relevant' | 'none';
export type ClaudeEffortLevel = '' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export function providerSupportsToolControls(provider: LocalAiProviderId): boolean {
  return provider === 'claude' || provider === 'antigravity' || provider === 'copilot';
}

export function providerSupportsXhighEffort(provider: LocalAiProviderId): boolean {
  return provider === 'antigravity' || provider === 'copilot';
}

export interface DetectedLocalAiCli {
  id: LocalAiProviderId;
  name: string;
  binary: string;
  path: string | null;
  available: boolean;
}

export interface LocalAiSettings {
  provider: LocalAiProviderId;
  customPaths: Partial<Record<LocalAiProviderId, string>>;
  models: Partial<Record<LocalAiProviderId, string>>;
  webAccess: boolean;
  fileTools: boolean;
  claudeEffort: ClaudeEffortLevel;
  timeoutSecs: number;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  provider?: LocalAiProviderId;
  error?: boolean;
  streaming?: boolean;
  contextLabel?: string;
}

interface LocalAiResponse {
  runId: string;
  output: string;
  stderr: string;
  exitCode: number;
  provider: string;
  binaryPath: string;
}

interface LocalAiChunkPayload {
  runId: string;
  chunk: string;
}

const SETTINGS_KEY = 'dropbox_bear_local_ai_settings';
const DEFAULT_AI_TIMEOUT_SECS = 600;
const MIN_AI_TIMEOUT_SECS = 30;
const MAX_AI_TIMEOUT_SECS = 1800;
const MAX_SINGLE_NOTE_CHARS = 28_000;
const MAX_VAULT_CONTEXT_CHARS = 36_000;
const MAX_VAULT_NOTES = 6;

export const LOCAL_AI_PROVIDERS: Array<{
  id: LocalAiProviderId;
  name: string;
  binary: string;
  installHint: string;
  modelPlaceholder: string;
}> = [
  {
    id: 'claude',
    name: 'Claude Code',
    binary: 'claude',
    installHint: 'Install Claude Code CLI (`claude`) and sign in with `claude`.',
    modelPlaceholder: 'Default (e.g. sonnet, opus, haiku)',
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    binary: 'agy',
    installHint: 'Install Google Antigravity CLI (`agy`) and sign in with `agy`.',
    modelPlaceholder: 'Default (optional model override)',
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot CLI',
    binary: 'copilot',
    installHint: 'Install GitHub Copilot CLI (`copilot`) and authenticate.',
    modelPlaceholder: 'Default (e.g. claude-sonnet-4.5, gpt-5)',
  },
  {
    id: 'custom',
    name: 'Custom CLI',
    binary: 'custom',
    installHint: 'Enter a path to any local CLI that accepts `-p <instruction>` and stdin.',
    modelPlaceholder: 'Optional --model value',
  },
];

export function getProviderDisplayName(id: LocalAiProviderId): string {
  return LOCAL_AI_PROVIDERS.find((p) => p.id === id)?.name ?? id;
}

function normalizeProvider(raw: unknown): LocalAiProviderId {
  if (raw === 'claude' || raw === 'antigravity' || raw === 'copilot' || raw === 'custom') {
    return raw;
  }
  return 'claude';
}

function normalizeClaudeEffort(raw: unknown): ClaudeEffortLevel {
  if (raw === 'low' || raw === 'medium' || raw === 'high' || raw === 'xhigh' || raw === 'max') {
    return raw;
  }
  return '';
}

function normalizeTimeoutSecs(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(MAX_AI_TIMEOUT_SECS, Math.max(MIN_AI_TIMEOUT_SECS, Math.round(raw)));
  }
  return DEFAULT_AI_TIMEOUT_SECS;
}

export function loadLocalAiSettings(): LocalAiSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalAiSettings>;
      const provider = normalizeProvider(parsed.provider);
      return {
        provider,
        customPaths: parsed.customPaths ?? {},
        models: parsed.models ?? {},
        webAccess: typeof parsed.webAccess === 'boolean' ? parsed.webAccess : true,
        fileTools: typeof parsed.fileTools === 'boolean' ? parsed.fileTools : true,
        claudeEffort: normalizeClaudeEffort(parsed.claudeEffort),
        timeoutSecs: normalizeTimeoutSecs(parsed.timeoutSecs),
      };
    }
  } catch {
    // ignore corrupted localStorage
  }
  return {
    provider: 'claude',
    customPaths: {},
    models: {},
    webAccess: true,
    fileTools: true,
    claudeEffort: '',
    timeoutSecs: DEFAULT_AI_TIMEOUT_SECS,
  };
}

export function saveLocalAiSettings(settings: LocalAiSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export async function detectLocalAiClis(
  customPaths?: Partial<Record<LocalAiProviderId, string>>,
): Promise<DetectedLocalAiCli[]> {
  if (!isTauri()) return [];
  const cleaned: Record<string, string> = {};
  if (customPaths) {
    for (const [k, v] of Object.entries(customPaths)) {
      if (v && v.trim()) cleaned[k] = v.trim();
    }
  }
  return await invoke<DetectedLocalAiCli[]>('detect_local_ai_clis', {
    customPaths: Object.keys(cleaned).length > 0 ? cleaned : null,
  });
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n\n[...truncated ${text.length - maxChars} characters...]`;
}

function scoreNoteRelevance(note: Note, queryTokens: string[]): number {
  if (queryTokens.length === 0) return 0;
  const titleLower = note.title.toLowerCase();
  const pathLower = note.pathDisplay.toLowerCase();
  const tagsJoined = note.tags.join(' ').toLowerCase();
  const contentLower = note.content.toLowerCase();

  let score = 0;
  for (const tok of queryTokens) {
    if (titleLower.includes(tok)) score += 6;
    if (pathLower.includes(tok)) score += 3;
    if (tagsJoined.includes(tok)) score += 5;
    if (contentLower.includes(tok)) score += 2;
  }
  return score;
}

function selectRelevantNotes(
  allNotes: Note[],
  activeNote: Note | null,
  prompt: string,
): Note[] {
  const stopWords = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'what', 'when',
    'where', 'which', 'about', 'into', 'your', 'notes', 'note', 'please', 'could',
    'would', 'should', 'make', 'find', 'list', 'show', 'give', 'tell',
  ]);
  const tokens = prompt
    .toLowerCase()
    .split(/[^a-z0-9#/_-]+/i)
    .map((t) => t.replace(/^#/, ''))
    .filter((t) => t.length >= 2 && !stopWords.has(t));

  const scored = allNotes
    .filter((n) => !activeNote || n.pathLower !== activeNote.pathLower)
    .map((note) => ({
      note,
      score: scoreNoteRelevance(note, tokens),
      modified: Date.parse(note.serverModified) || 0,
    }))
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : b.modified - a.modified));

  const picked: Note[] = [];
  if (activeNote) picked.push(activeNote);

  for (const item of scored) {
    if (picked.length >= MAX_VAULT_NOTES) break;
    if (tokens.length > 0 && item.score === 0 && picked.length >= 3) break;
    picked.push(item.note);
  }
  return picked;
}

export function buildAiPromptPayload(options: {
  userPrompt: string;
  scope: AiContextScope;
  activeNote: Note | null;
  allNotes: Note[];
  existingTags: string[];
  history: AiChatMessage[];
  selectedText?: string;
}): { instruction: string; stdinPayload: string; contextLabel: string } {
  const { userPrompt, scope, activeNote, allNotes, existingTags, history, selectedText } = options;

  const sections: string[] = [];
  sections.push(
    [
      'You are an in-app writing and knowledge assistant inside Antler (a Bear-style Markdown notes app).',
      'Respond directly in clean Markdown without preambles or meta commentary unless asked.',
      'When asked to rewrite, polish, or generate note content, output clean Markdown ready to paste/insert into a note.',
    ].join(' '),
  );

  let contextLabel = 'No note context';

  if (scope === 'current' && activeNote) {
    contextLabel = activeNote.title || activeNote.name;
    sections.push(
      `## Active Note\n- Title: ${activeNote.title}\n- Path: ${activeNote.pathDisplay}\n- Tags: ${
        activeNote.tags.length > 0 ? activeNote.tags.map((t) => `#${t}`).join(', ') : '(none)'
      }\n\n\`\`\`markdown\n${truncateText(activeNote.content, MAX_SINGLE_NOTE_CHARS)}\n\`\`\``,
    );
    if (selectedText && selectedText.trim()) {
      sections.push(
        `## Currently Selected Text in Editor\n\`\`\`markdown\n${truncateText(selectedText.trim(), 6000)}\n\`\`\``,
      );
    }
  } else if (scope === 'relevant' && allNotes.length > 0) {
    const picked = selectRelevantNotes(allNotes, activeNote, userPrompt);
    contextLabel = `${picked.length} workspace ${picked.length === 1 ? 'note' : 'notes'}`;
    let budget = MAX_VAULT_CONTEXT_CHARS;
    const noteBlocks: string[] = [];
    for (const n of picked) {
      if (budget <= 500) break;
      const perNoteCap = Math.min(8000, budget);
      const body = truncateText(n.content, perNoteCap);
      budget -= body.length;
      noteBlocks.push(
        `### ${n.title} (${n.pathDisplay})\nTags: ${
          n.tags.length > 0 ? n.tags.map((t) => `#${t}`).join(', ') : '(none)'
        }\n\`\`\`markdown\n${body}\n\`\`\``,
      );
    }
    sections.push(`## Relevant Workspace Notes (${allNotes.length} total in workspace)\n${noteBlocks.join('\n\n')}`);
  }

  if (existingTags.length > 0) {
    const sampleTags = existingTags.slice(0, 40).map((t) => `#${t}`).join(', ');
    sections.push(`## Workspace Tag Taxonomy\n${sampleTags}`);
  }

  const recentHistory = history
    .filter((m) => !m.error && !m.streaming && m.content.trim().length > 0)
    .slice(-6);
  if (recentHistory.length > 0) {
    const turns = recentHistory
      .map((m) => `### ${m.role === 'user' ? 'User' : 'Assistant'}\n${truncateText(m.content, 4000)}`)
      .join('\n\n');
    sections.push(`## Recent Conversation\n${turns}`);
  }

  sections.push(`## User Request\n${userPrompt.trim()}`);

  const instruction =
    'Respond to the User Request at the end of the provided Antler note context. Output clean Markdown directly.';

  return {
    instruction,
    stdinPayload: sections.join('\n\n'),
    contextLabel,
  };
}

export async function runLocalAiPrompt(options: {
  runId: string;
  provider: LocalAiProviderId;
  binaryPath?: string;
  model?: string;
  instruction: string;
  stdinPayload: string;
  cwd?: string | null;
  webAccess?: boolean;
  fileTools?: boolean;
  effort?: ClaudeEffortLevel;
  timeoutSecs?: number;
  onChunk?: (chunk: string) => void;
}): Promise<LocalAiResponse> {
  if (!isTauri()) {
    throw new Error(
      'Local AI CLIs (Claude Code, Antigravity, Copilot CLI, etc.) can only run inside the Antler desktop app.',
    );
  }

  let unlisten: UnlistenFn | null = null;
  if (options.onChunk) {
    unlisten = await listen<LocalAiChunkPayload>('local-ai-chunk', (event) => {
      if (event.payload.runId === options.runId) {
        options.onChunk?.(event.payload.chunk);
      }
    });
  }

  try {
    return await invoke<LocalAiResponse>('run_local_ai_prompt', {
      request: {
        runId: options.runId,
        provider: options.provider,
        binaryPath: options.binaryPath?.trim() || null,
        model: options.model?.trim() || null,
        instruction: options.instruction,
        stdinPayload: options.stdinPayload,
        cwd: options.cwd?.trim() || null,
        webAccess: Boolean(options.webAccess),
        fileTools: Boolean(options.fileTools),
        effort: options.effort?.trim() || null,
        timeoutSecs: options.timeoutSecs ?? DEFAULT_AI_TIMEOUT_SECS,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(msg);
  } finally {
    if (unlisten) unlisten();
  }
}

export async function cancelLocalAiRun(runId: string): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke('cancel_local_ai_run', { runId });
  } catch {
    // ignore if already finished
  }
}
