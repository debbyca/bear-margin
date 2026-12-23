import { isTauri } from '@tauri-apps/api/core';
import { marked } from 'marked';
import {
  buildAiPromptPayload,
  cancelLocalAiRun,
  detectLocalAiClis,
  getProviderDisplayName,
  loadLocalAiSettings,
  LOCAL_AI_PROVIDERS,
  providerSupportsToolControls,
  providerSupportsXhighEffort,
  runLocalAiPrompt,
  saveLocalAiSettings,
  type AiChatMessage,
  type AiContextScope,
  type ClaudeEffortLevel,
  type DetectedLocalAiCli,
  type LocalAiProviderId,
  type LocalAiSettings,
} from './local-ai';
import { safeSetHTML } from './sanitize';
import { highlightCodeBlocksInContainer } from './syntax-highlight';
import type { Note } from './types';

export interface LocalAiPanelCallbacks {
  getActiveNote: () => Note | null;
  getAllNotes: () => Note[];
  getExistingTags: () => string[];
  getSelectedText: () => string;
  getLocalRootPath: () => string | null;
  onAppendToActiveNote: (markdown: string) => void;
  onReplaceActiveNote: (markdown: string) => void;
  onCreateNoteFromAi: (title: string, markdown: string) => Promise<void>;
  onOpenSettings: () => void;
  onClosePane: () => void;
}

const QUICK_PROMPTS: Array<{
  id: string;
  label: string;
  desc: string;
  prompt: string;
  scope?: AiContextScope;
}> = [
  {
    id: 'summarize',
    label: 'Summarize note',
    desc: 'Key points & takeaways',
    prompt: 'Summarize this note into concise key takeaways and main points.',
    scope: 'current',
  },
  {
    id: 'tasks',
    label: 'Extract tasks',
    desc: 'Pull out - [ ] action items',
    prompt:
      'Extract all actionable next steps and tasks from this note as a Markdown checklist (`- [ ] ...`).',
    scope: 'current',
  },
  {
    id: 'polish',
    label: 'Polish writing',
    desc: 'Tighter structure & clarity',
    prompt:
      'Rewrite this note to be clearer, tighter, and better structured while preserving all facts, headings, links, and #tags. Output only the improved Markdown note.',
    scope: 'current',
  },
  {
    id: 'tags',
    label: 'Suggest tags',
    desc: 'Match your #tag hierarchy',
    prompt:
      'Suggest 3 to 5 relevant Bear-style #tags (nested #parent/child where helpful, preferring existing workspace tags when appropriate) and briefly explain each.',
    scope: 'current',
  },
  {
    id: 'vault',
    label: 'Search across notes',
    desc: 'Themes & open tasks in vault',
    prompt: 'What are the key themes, open tasks, and connections across my recent notes?',
    scope: 'relevant',
  },
];

function getToolControlHints(provider: LocalAiProviderId): {
  webDesc: string;
  webHintHtml: string;
  filesDesc: string;
  filesHintHtml: string;
} {
  if (provider === 'antigravity') {
    return {
      webDesc: 'URL fetching (read_url)',
      webHintHtml: 'Allow <code>read_url(*)</code> web access',
      filesDesc: 'workspace file read & edit (--mode accept-edits)',
      filesHintHtml: 'Allow workspace file reads &amp; edits (<code>accept-edits</code>)',
    };
  }
  if (provider === 'copilot') {
    return {
      webDesc: 'URL access (--allow-all-urls)',
      webHintHtml: 'Enable URL fetching (<code>--allow-all-urls</code>)',
      filesDesc: 'file read & write tools (--allow-tool read/write)',
      filesHintHtml: 'Enable <code>read</code> &amp; <code>write</code> file tools',
    };
  }
  return {
    webDesc: 'WebSearch & WebFetch',
    webHintHtml: 'Enable <code>WebSearch</code> &amp; <code>WebFetch</code>',
    filesDesc: 'Read, Edit, Write, Glob & Grep',
    filesHintHtml: 'Enable <code>Read</code>, <code>Edit</code>, <code>Write</code>, <code>Glob</code> &amp; <code>Grep</code>',
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function inferTitleFromMarkdown(markdown: string, fallback: string): string {
  const heading = markdown.match(/^\s*#\s+(.+)$/m);
  if (heading && heading[1].trim()) {
    return heading[1].trim().slice(0, 80);
  }
  const firstLine = markdown
    .split(/\r?\n/)
    .map((l) => l.replace(/^[#>*\-\s`]+/, '').trim())
    .find((l) => l.length > 0);
  if (firstLine) return firstLine.slice(0, 60);
  return fallback;
}

export class LocalAiPanelController {
  private callbacks: LocalAiPanelCallbacks;
  private settings: LocalAiSettings;
  private detected: DetectedLocalAiCli[] = [];
  private detecting = false;
  private hasScanned = false;
  private scope: AiContextScope = 'current';
  private messages: AiChatMessage[] = [];
  private activeRunId: string | null = null;
  private draftPrompt = '';

  constructor(callbacks: LocalAiPanelCallbacks) {
    this.callbacks = callbacks;
    this.settings = loadLocalAiSettings();
  }

  getSettings(): LocalAiSettings {
    return this.settings;
  }

  getDetected(): DetectedLocalAiCli[] {
    return this.detected;
  }

  isRunning(): boolean {
    return this.activeRunId !== null;
  }

  async ensureDetected(force = false): Promise<void> {
    if (!isTauri()) return;
    if (this.detecting) return;
    if (this.hasScanned && !force) return;

    this.detecting = true;
    this.renderPane();
    this.renderSettingsSection();
    try {
      this.detected = await detectLocalAiClis(this.settings.customPaths);
      this.hasScanned = true;

      const currentAvail = this.detected.find(
        (d) => d.id === this.settings.provider && d.available,
      );
      if (!currentAvail) {
        const firstAvail = this.detected.find((d) => d.available);
        if (firstAvail) {
          this.settings.provider = firstAvail.id;
          saveLocalAiSettings(this.settings);
        }
      }
    } catch {
      this.hasScanned = true;
    } finally {
      this.detecting = false;
      this.renderPane();
      this.renderSettingsSection();
    }
  }

  private getCliStatus(provider: LocalAiProviderId): DetectedLocalAiCli | undefined {
    return this.detected.find((d) => d.id === provider);
  }

  renderPane(): void {
    const host = document.getElementById('ai-pane');
    if (!host || !isTauri()) return;

    const activeNote = this.callbacks.getActiveNote();
    const effectiveScope: AiContextScope =
      this.scope === 'current' && !activeNote ? 'relevant' : this.scope;
    const isRunning = this.activeRunId !== null;
    const currentStatus = this.getCliStatus(this.settings.provider);
    const providerName = getProviderDisplayName(this.settings.provider);
    const anyAvailable = this.detected.some((d) => d.available);

    const providerOptionsHtml = LOCAL_AI_PROVIDERS.map((p) => {
      const info = this.getCliStatus(p.id);
      const badge = info?.available ? '● ' : '○ ';
      const selected = p.id === this.settings.provider ? 'selected' : '';
      return `<option value="${p.id}" ${selected}>${badge}${escapeHtml(p.name)}</option>`;
    }).join('');

    let bodyHtml = '';
    if (this.messages.length === 0) {
      const activeTitle = activeNote ? activeNote.title || activeNote.name : null;
      const statusHtml = this.detecting
        ? `<p class="ai-status-line">Scanning local CLIs…</p>`
        : currentStatus?.available
          ? `<p class="ai-status-line is-ready" title="${escapeHtml(currentStatus.path ?? currentStatus.binary)}"><span class="ai-dot ready"></span><span>${escapeHtml(providerName)} ready</span></p>`
          : `<div class="ai-missing-note">
              <p>${escapeHtml(providerName)} wasn't found in your PATH.</p>
              <div class="ai-missing-links">
                <button type="button" class="ai-link-btn" id="ai-rescan-btn">Rescan</button>
                <span aria-hidden="true">&middot;</span>
                <button type="button" class="ai-link-btn" id="ai-open-settings-btn">Configure path…</button>
              </div>
              ${
                anyAvailable
                  ? `<p class="ai-missing-tip">Or pick an installed CLI (●) from the menu above.</p>`
                  : ''
              }
            </div>`;

      const suggestions = QUICK_PROMPTS.filter((q) => q.scope !== 'current' || Boolean(activeNote));
      const suggestionsHtml = suggestions
        .map(
          (q) => `
            <button type="button" class="ai-suggestion-row" data-ai-quick="${q.id}" ${isRunning ? 'disabled' : ''}>
              <span class="ai-suggestion-label">${escapeHtml(q.label)}</span>
              <span class="ai-suggestion-desc">${escapeHtml(q.desc)}</span>
            </button>
          `,
        )
        .join('');

      bodyHtml = `
        <div class="ai-empty-state">
          <div class="ai-empty-icon" aria-hidden="true">✦</div>
          <h3>${escapeHtml(providerName)}</h3>
          <p class="ai-empty-sub">
            ${
              activeTitle
                ? `Working with <strong>${escapeHtml(activeTitle)}</strong>`
                : 'Ask anything across your notes'
            }
          </p>
          ${statusHtml}
          <div class="ai-suggestions" role="group" aria-label="Suggested prompts">
            ${suggestionsHtml}
          </div>
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="ai-messages" id="ai-messages-list">
          ${this.messages.map((msg) => this.renderMessageHtml(msg)).join('')}
        </div>
      `;
    }

    const contextHint =
      effectiveScope === 'current' && activeNote
        ? `Using "${activeNote.title || activeNote.name}"`
        : effectiveScope === 'relevant'
          ? `Searching ${this.callbacks.getAllNotes().length} notes`
          : 'General chat';

    host.innerHTML = `
      <div class="ai-pane-header">
        <div class="ai-header-left">
          <span class="ai-sparkle" aria-hidden="true">✦</span>
          <select
            id="ai-provider-select"
            class="ai-provider-trigger"
            aria-label="Local AI CLI provider"
            title="${escapeHtml(currentStatus?.path ?? providerName)}"
            ${isRunning ? 'disabled' : ''}
          >
            ${providerOptionsHtml}
          </select>
        </div>
        <div class="ai-pane-header-actions">
          ${
            this.messages.length > 0
              ? `<button type="button" id="ai-clear-btn" class="icon-btn" title="New conversation" aria-label="Clear conversation" ${isRunning ? 'disabled' : ''}>
                   <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/></svg>
                 </button>`
              : ''
          }
          <button type="button" id="ai-settings-btn" class="icon-btn" title="Configure Local AI CLIs" aria-label="Configure Local AI CLIs">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          </button>
          <button type="button" id="ai-close-btn" class="icon-btn" title="Close Local AI (Cmd/Ctrl+Shift+A)" aria-label="Close Local AI">&times;</button>
        </div>
      </div>

      <div class="ai-pane-body" id="ai-pane-body">
        ${bodyHtml}
      </div>

      <div class="ai-pane-footer">
        <form id="ai-prompt-form" class="ai-composer">
          <textarea
            id="ai-prompt-input"
            class="ai-prompt-input"
            rows="2"
            placeholder="Ask ${escapeHtml(providerName)}…"
            ${isRunning ? 'disabled' : ''}
          >${escapeHtml(this.draftPrompt)}</textarea>
          <div class="ai-composer-bar">
            <div class="ai-composer-left">
              <div class="ai-scope-tabs" role="group" aria-label="Note context scope" title="${escapeHtml(contextHint)}">
                <button type="button" data-ai-scope="current" class="${effectiveScope === 'current' ? 'active' : ''}" ${!activeNote ? 'disabled title="Open a note first"' : ''}>Note</button>
                <button type="button" data-ai-scope="relevant" class="${effectiveScope === 'relevant' ? 'active' : ''}">Vault</button>
                <button type="button" data-ai-scope="none" class="${effectiveScope === 'none' ? 'active' : ''}">None</button>
              </div>
              ${
                providerSupportsToolControls(this.settings.provider)
                  ? (() => {
                      const hints = getToolControlHints(this.settings.provider);
                      return `<div class="ai-tool-toggles" role="group" aria-label="${escapeHtml(providerName)} tools">
                       <button type="button" id="ai-web-toggle" class="ai-tool-toggle ${this.settings.webAccess ? 'active' : ''}" aria-pressed="${this.settings.webAccess}" title="${escapeHtml(this.settings.webAccess ? `Web access on (${hints.webDesc})` : `Web access off — click to enable ${hints.webDesc}`)}" ${isRunning ? 'disabled' : ''}>Web</button>
                       <button type="button" id="ai-files-toggle" class="ai-tool-toggle ${this.settings.fileTools ? 'active' : ''}" aria-pressed="${this.settings.fileTools}" title="${escapeHtml(this.settings.fileTools ? `File tools on (${hints.filesDesc})` : `File tools off — click to enable ${hints.filesDesc}`)}" ${isRunning ? 'disabled' : ''}>Files</button>
                     </div>`;
                    })()
                  : ''
              }
            </div>
            ${
              isRunning
                ? `<button type="button" id="ai-stop-btn" class="ai-submit-btn is-stop" title="Stop generating" aria-label="Stop generating">
                     <svg width="11" height="11" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><rect x="2" y="2" width="8" height="8" rx="1.5"/></svg>
                   </button>`
                : `<button type="submit" id="ai-send-btn" class="ai-submit-btn" title="Send (Enter)" aria-label="Send message">
                     <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>
                   </button>`
            }
          </div>
        </form>
      </div>
    `;

    for (const msg of this.messages) {
      if (msg.role === 'assistant' && !msg.error) {
        const el = host.querySelector<HTMLElement>(`[data-ai-msg-body="${msg.id}"]`);
        if (el) {
          this.renderAssistantMarkdown(el, msg.content, Boolean(msg.streaming));
        }
      }
    }

    this.wirePaneEvents(host);
    this.scrollMessagesToBottom();
  }

  private renderAssistantMarkdown(el: HTMLElement, content: string, streaming: boolean): void {
    if (!content.trim() && streaming) {
      el.innerHTML = '<span class="ai-thinking">Thinking…</span>';
      return;
    }
    const rawHtml = marked.parse(content, { async: false }) as string;
    void safeSetHTML(el, rawHtml).then(() => {
      if (!el.isConnected) return;
      if (streaming) {
        const cursor = document.createElement('span');
        cursor.className = 'ai-stream-cursor';
        cursor.setAttribute('aria-hidden', 'true');
        el.appendChild(cursor);
      } else {
        void highlightCodeBlocksInContainer(el);
      }
    });
  }

  private renderMessageHtml(msg: AiChatMessage): string {
    if (msg.role === 'user') {
      return `
        <div class="ai-msg ai-msg-user">
          <div class="ai-msg-bubble">
            <div class="ai-msg-text">${escapeHtml(msg.content).replace(/\n/g, '<br>')}</div>
            ${msg.contextLabel ? `<div class="ai-msg-ctx">${escapeHtml(msg.contextLabel)}</div>` : ''}
          </div>
        </div>
      `;
    }

    const providerLabel = msg.provider ? getProviderDisplayName(msg.provider) : 'Assistant';
    const hasActiveNote = Boolean(this.callbacks.getActiveNote());
    const showActions = !msg.streaming && !msg.error && msg.content.trim().length > 0;

    return `
      <div class="ai-msg ai-msg-assistant ${msg.error ? 'is-error' : ''}">
        <div class="ai-msg-meta">
          <span class="ai-msg-author">${escapeHtml(providerLabel)}</span>
          ${msg.streaming ? `<span class="ai-msg-streaming">Running…</span>` : ''}
        </div>
        ${
          msg.error
            ? `<div class="ai-msg-error-text">${escapeHtml(msg.content)}</div>`
            : `<div class="ai-msg-markdown markdown-body" data-ai-msg-body="${escapeHtml(msg.id)}"></div>`
        }
        ${
          showActions
            ? `
          <div class="ai-msg-actions">
            <button type="button" class="ai-action-btn" data-ai-copy="${escapeHtml(msg.id)}">Copy</button>
            ${
              hasActiveNote
                ? `
              <button type="button" class="ai-action-btn" data-ai-append="${escapeHtml(msg.id)}" title="Append to end of active note">Append</button>
              <button type="button" class="ai-action-btn" data-ai-replace="${escapeHtml(msg.id)}" title="Replace active note content">Replace</button>
            `
                : ''
            }
            <button type="button" class="ai-action-btn" data-ai-new-note="${escapeHtml(msg.id)}" title="Create a new note from this response">New note</button>
          </div>
        `
            : ''
        }
      </div>
    `;
  }

  private wirePaneEvents(host: HTMLElement): void {
    host.querySelector('#ai-close-btn')?.addEventListener('click', () => {
      this.callbacks.onClosePane();
    });

    host.querySelector('#ai-settings-btn')?.addEventListener('click', () => {
      this.callbacks.onOpenSettings();
    });

    host.querySelector('#ai-open-settings-btn')?.addEventListener('click', () => {
      this.callbacks.onOpenSettings();
    });

    host.querySelector('#ai-rescan-btn')?.addEventListener('click', () => {
      void this.ensureDetected(true);
    });

    host.querySelector('#ai-clear-btn')?.addEventListener('click', () => {
      if (this.activeRunId) return;
      this.messages = [];
      this.renderPane();
    });

    const providerSelect = host.querySelector<HTMLSelectElement>('#ai-provider-select');
    providerSelect?.addEventListener('change', () => {
      this.settings.provider = providerSelect.value as LocalAiProviderId;
      saveLocalAiSettings(this.settings);
      this.renderPane();
    });

    for (const scopeBtn of host.querySelectorAll<HTMLButtonElement>('[data-ai-scope]')) {
      scopeBtn.addEventListener('click', () => {
        const next = scopeBtn.dataset.aiScope as AiContextScope;
        this.scope = next;
        this.renderPane();
      });
    }

    host.querySelector('#ai-web-toggle')?.addEventListener('click', () => {
      this.settings.webAccess = !this.settings.webAccess;
      saveLocalAiSettings(this.settings);
      this.renderPane();
      this.renderSettingsSection();
    });

    host.querySelector('#ai-files-toggle')?.addEventListener('click', () => {
      this.settings.fileTools = !this.settings.fileTools;
      saveLocalAiSettings(this.settings);
      this.renderPane();
      this.renderSettingsSection();
    });

    for (const chip of host.querySelectorAll<HTMLButtonElement>('[data-ai-quick]')) {
      chip.addEventListener('click', () => {
        const q = QUICK_PROMPTS.find((item) => item.id === chip.dataset.aiQuick);
        if (!q) return;
        if (q.scope) this.scope = q.scope;
        void this.sendPrompt(q.prompt);
      });
    }

    host.querySelector('#ai-stop-btn')?.addEventListener('click', () => {
      if (this.activeRunId) {
        void cancelLocalAiRun(this.activeRunId);
      }
    });

    const promptInput = host.querySelector<HTMLTextAreaElement>('#ai-prompt-input');
    const resizePromptInput = () => {
      if (!promptInput) return;
      promptInput.style.height = 'auto';
      promptInput.style.height = `${Math.min(promptInput.scrollHeight, 140)}px`;
    };
    resizePromptInput();
    promptInput?.addEventListener('input', () => {
      this.draftPrompt = promptInput.value;
      resizePromptInput();
    });
    promptInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        const text = promptInput.value.trim();
        if (text && !this.activeRunId) {
          void this.sendPrompt(text);
        }
      }
    });

    const form = host.querySelector<HTMLFormElement>('#ai-prompt-form');
    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = promptInput?.value.trim() ?? '';
      if (text && !this.activeRunId) {
        void this.sendPrompt(text);
      }
    });

    for (const btn of host.querySelectorAll<HTMLButtonElement>('[data-ai-copy]')) {
      btn.addEventListener('click', async () => {
        const msg = this.messages.find((m) => m.id === btn.dataset.aiCopy);
        if (!msg) return;
        await navigator.clipboard.writeText(msg.content);
        const orig = btn.textContent;
        btn.textContent = 'Copied';
        window.setTimeout(() => {
          btn.textContent = orig;
        }, 1200);
      });
    }

    for (const btn of host.querySelectorAll<HTMLButtonElement>('[data-ai-append]')) {
      btn.addEventListener('click', () => {
        const msg = this.messages.find((m) => m.id === btn.dataset.aiAppend);
        if (!msg) return;
        this.callbacks.onAppendToActiveNote(msg.content);
        const orig = btn.textContent;
        btn.textContent = 'Appended';
        window.setTimeout(() => {
          btn.textContent = orig;
        }, 1200);
      });
    }

    for (const btn of host.querySelectorAll<HTMLButtonElement>('[data-ai-replace]')) {
      btn.addEventListener('click', () => {
        const msg = this.messages.find((m) => m.id === btn.dataset.aiReplace);
        if (!msg) return;
        this.callbacks.onReplaceActiveNote(msg.content);
        const orig = btn.textContent;
        btn.textContent = 'Replaced';
        window.setTimeout(() => {
          btn.textContent = orig;
        }, 1200);
      });
    }

    for (const btn of host.querySelectorAll<HTMLButtonElement>('[data-ai-new-note]')) {
      btn.addEventListener('click', async () => {
        const msg = this.messages.find((m) => m.id === btn.dataset.aiNewNote);
        if (!msg) return;
        const activeNote = this.callbacks.getActiveNote();
        const fallback = activeNote ? `${activeNote.title} — AI` : 'AI Note';
        const title = inferTitleFromMarkdown(msg.content, fallback);
        btn.disabled = true;
        btn.textContent = 'Creating…';
        try {
          await this.callbacks.onCreateNoteFromAi(title, msg.content);
          btn.textContent = 'Created';
        } catch {
          btn.textContent = 'Failed';
        }
        window.setTimeout(() => {
          btn.disabled = false;
          btn.textContent = 'New note';
        }, 1500);
      });
    }
  }

  private scrollMessagesToBottom(): void {
    const body = document.getElementById('ai-pane-body');
    if (body) {
      body.scrollTop = body.scrollHeight;
    }
  }

  async sendPrompt(rawPrompt: string): Promise<void> {
    const prompt = rawPrompt.trim();
    if (!prompt || this.activeRunId) return;

    const activeNote = this.callbacks.getActiveNote();
    const effectiveScope: AiContextScope =
      this.scope === 'current' && !activeNote ? 'relevant' : this.scope;

    const { instruction, stdinPayload, contextLabel } = buildAiPromptPayload({
      userPrompt: prompt,
      scope: effectiveScope,
      activeNote,
      allNotes: this.callbacks.getAllNotes(),
      existingTags: this.callbacks.getExistingTags(),
      history: this.messages,
      selectedText: effectiveScope === 'current' ? this.callbacks.getSelectedText() : undefined,
    });

    const runId = `ai-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const userMsg: AiChatMessage = {
      id: `${runId}-u`,
      role: 'user',
      content: prompt,
      contextLabel,
    };
    const assistantMsg: AiChatMessage = {
      id: `${runId}-a`,
      role: 'assistant',
      content: '',
      provider: this.settings.provider,
      streaming: true,
    };

    this.draftPrompt = '';
    this.messages.push(userMsg, assistantMsg);
    this.activeRunId = runId;
    this.renderPane();

    let renderTimer: number | null = null;
    const flushStreamedMarkdown = () => {
      renderTimer = null;
      const bodyEl = document.querySelector<HTMLElement>(`[data-ai-msg-body="${assistantMsg.id}"]`);
      if (bodyEl) {
        this.renderAssistantMarkdown(bodyEl, assistantMsg.content, true);
        this.scrollMessagesToBottom();
      }
    };

    try {
      const supportsControls = providerSupportsToolControls(this.settings.provider);
      let effectiveEffort: ClaudeEffortLevel = supportsControls ? this.settings.claudeEffort : '';
      if (effectiveEffort === 'xhigh' && !providerSupportsXhighEffort(this.settings.provider)) {
        effectiveEffort = 'high';
      } else if (effectiveEffort === 'max' && this.settings.provider === 'antigravity') {
        effectiveEffort = 'xhigh';
      }
      const response = await runLocalAiPrompt({
        runId,
        provider: this.settings.provider,
        binaryPath: this.settings.customPaths[this.settings.provider],
        model: this.settings.models[this.settings.provider],
        instruction,
        stdinPayload,
        cwd: this.callbacks.getLocalRootPath(),
        webAccess: supportsControls ? this.settings.webAccess : false,
        fileTools: supportsControls ? this.settings.fileTools : false,
        effort: effectiveEffort,
        timeoutSecs: this.settings.timeoutSecs,
        onChunk: (chunk) => {
          assistantMsg.content += chunk;
          if (renderTimer === null) {
            renderTimer = window.setTimeout(flushStreamedMarkdown, 60);
          }
        },
      });

      if (renderTimer !== null) {
        window.clearTimeout(renderTimer);
        renderTimer = null;
      }

      assistantMsg.streaming = false;
      const trimmedOutput = response.output.trim();
      const trimmedStderr = response.stderr.trim();
      if (trimmedOutput) {
        assistantMsg.content = trimmedOutput;
      } else if (trimmedStderr) {
        assistantMsg.error = true;
        assistantMsg.content = trimmedStderr;
      } else {
        assistantMsg.content = '(Empty response from CLI)';
      }
    } catch (err) {
      if (renderTimer !== null) {
        window.clearTimeout(renderTimer);
        renderTimer = null;
      }
      assistantMsg.streaming = false;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'AI request was cancelled.') {
        if (!assistantMsg.content.trim()) {
          assistantMsg.content = 'Stopped.';
          assistantMsg.error = true;
        }
      } else {
        assistantMsg.error = true;
        assistantMsg.content = msg;
      }
    } finally {
      this.activeRunId = null;
      this.renderPane();
      document.getElementById('ai-prompt-input')?.focus();
    }
  }

  renderSettingsSection(): void {
    const section = document.getElementById('settings-local-ai-section');
    const listEl = document.getElementById('settings-local-ai-list');
    if (!section || !listEl) return;

    if (!isTauri()) {
      section.hidden = true;
      return;
    }

    section.hidden = false;

    const selectedMeta =
      LOCAL_AI_PROVIDERS.find((p) => p.id === this.settings.provider) ?? LOCAL_AI_PROVIDERS[0];
    const selectedInfo = this.getCliStatus(selectedMeta.id);
    const selectedCustomPath = this.settings.customPaths[selectedMeta.id] ?? '';
    const selectedCustomModel = this.settings.models[selectedMeta.id] ?? '';
    const openAdvanced =
      selectedMeta.id === 'custom' ||
      Boolean(selectedCustomPath) ||
      Boolean(selectedCustomModel);

    const rowsHtml = LOCAL_AI_PROVIDERS.map((p) => {
      const info = this.getCliStatus(p.id);
      const isSelected = this.settings.provider === p.id;
      const statusHtml = this.detecting
        ? '<span class="ai-settings-status">Scanning…</span>'
        : info?.available
          ? `<span class="ai-settings-status is-ready" title="${escapeHtml(info.path ?? '')}"><span class="ai-dot ready"></span>Installed</span>`
          : '<span class="ai-settings-status">Not found</span>';

      return `
        <label class="ai-settings-row ${isSelected ? 'is-selected' : ''}">
          <span class="ai-settings-row-left">
            <input type="radio" name="local-ai-provider" value="${p.id}" ${isSelected ? 'checked' : ''} />
            <span class="ai-settings-name">${escapeHtml(p.name)}</span>
            ${p.id !== 'custom' ? `<span class="ai-settings-cmd">${escapeHtml(p.binary)}</span>` : ''}
          </span>
          ${statusHtml}
        </label>
      `;
    }).join('');

    const timeoutChoices = [
      { value: 180, label: '3 min' },
      { value: 300, label: '5 min' },
      { value: 600, label: '10 min (default)' },
      { value: 900, label: '15 min' },
      { value: 1800, label: '30 min' },
    ];
    const timeoutOptionsHtml = timeoutChoices
      .map(
        (opt) =>
          `<option value="${opt.value}" ${this.settings.timeoutSecs === opt.value ? 'selected' : ''}>${opt.label}</option>`,
      )
      .join('');

    const supportsXhigh = providerSupportsXhighEffort(selectedMeta.id);
    const supportsMax = selectedMeta.id !== 'antigravity';
    const effortChoices: Array<{ value: ClaudeEffortLevel; label: string }> = [
      { value: '', label: 'CLI default' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
      ...(supportsXhigh ? [{ value: 'xhigh' as ClaudeEffortLevel, label: 'Extra high' }] : []),
      ...(supportsMax ? [{ value: 'max' as ClaudeEffortLevel, label: 'Max' }] : []),
    ];
    let selectedEffortValue: ClaudeEffortLevel = this.settings.claudeEffort;
    if (selectedEffortValue === 'xhigh' && !supportsXhigh) {
      selectedEffortValue = 'high';
    } else if (selectedEffortValue === 'max' && !supportsMax) {
      selectedEffortValue = 'xhigh';
    }
    const effortOptionsHtml = effortChoices
      .map(
        (opt) =>
          `<option value="${opt.value}" ${selectedEffortValue === opt.value ? 'selected' : ''}>${opt.label}</option>`,
      )
      .join('');
    const toolHints = getToolControlHints(selectedMeta.id);

    listEl.innerHTML = `
      <div class="ai-settings-rows">
        ${rowsHtml}
      </div>
      <div class="ai-settings-options">
        ${
          providerSupportsToolControls(selectedMeta.id)
            ? `
          <label class="ai-settings-option-row ai-settings-toggle">
            <span class="ai-settings-option-label">
              <span>Allow web access</span>
              <span class="ai-settings-option-hint">${toolHints.webHintHtml}</span>
            </span>
            <input type="checkbox" id="ai-settings-web-access" ${this.settings.webAccess ? 'checked' : ''} />
          </label>
          <label class="ai-settings-option-row ai-settings-toggle">
            <span class="ai-settings-option-label">
              <span>Allow file tools</span>
              <span class="ai-settings-option-hint">${toolHints.filesHintHtml}</span>
            </span>
            <input type="checkbox" id="ai-settings-file-tools" ${this.settings.fileTools ? 'checked' : ''} />
          </label>
          <label class="ai-settings-option-row" for="ai-settings-effort">
            <span class="ai-settings-option-label">
              <span>Reasoning effort</span>
              <span class="ai-settings-option-hint">Higher effort thinks deeper before replying</span>
            </span>
            <select id="ai-settings-effort" class="ai-settings-select">
              ${effortOptionsHtml}
            </select>
          </label>
        `
            : ''
        }
        <label class="ai-settings-option-row" for="ai-settings-timeout">
          <span class="ai-settings-option-label">
            <span>Response timeout</span>
            <span class="ai-settings-option-hint">Max wait before cancelling a CLI run</span>
          </span>
          <select id="ai-settings-timeout" class="ai-settings-select">
            ${timeoutOptionsHtml}
          </select>
        </label>
      </div>
      <details class="ai-settings-advanced" ${openAdvanced ? 'open' : ''}>
        <summary>Path &amp; model override for ${escapeHtml(selectedMeta.name)}</summary>
        ${
          selectedInfo?.available && selectedInfo.path
            ? `<p class="ai-settings-detected-path">Detected: <code>${escapeHtml(selectedInfo.path)}</code></p>`
            : ''
        }
        <div class="ai-settings-inputs">
          <input
            type="text"
            id="ai-settings-path-input"
            placeholder="${selectedMeta.id === 'custom' ? '/path/to/your-ai-cli' : `Custom path (auto: ${selectedMeta.binary})`}"
            value="${escapeHtml(selectedCustomPath)}"
            autocomplete="off"
          />
          <input
            type="text"
            id="ai-settings-model-input"
            placeholder="${escapeHtml(selectedMeta.modelPlaceholder)}"
            value="${escapeHtml(selectedCustomModel)}"
            autocomplete="off"
          />
        </div>
      </details>
    `;

    for (const radio of listEl.querySelectorAll<HTMLInputElement>('input[name="local-ai-provider"]')) {
      radio.addEventListener('change', () => {
        if (radio.checked) {
          this.settings.provider = radio.value as LocalAiProviderId;
          saveLocalAiSettings(this.settings);
          this.renderPane();
          this.renderSettingsSection();
        }
      });
    }

    const webAccessCheckbox = listEl.querySelector<HTMLInputElement>('#ai-settings-web-access');
    webAccessCheckbox?.addEventListener('change', () => {
      this.settings.webAccess = webAccessCheckbox.checked;
      saveLocalAiSettings(this.settings);
      this.renderPane();
    });

    const fileToolsCheckbox = listEl.querySelector<HTMLInputElement>('#ai-settings-file-tools');
    fileToolsCheckbox?.addEventListener('change', () => {
      this.settings.fileTools = fileToolsCheckbox.checked;
      saveLocalAiSettings(this.settings);
      this.renderPane();
    });

    const effortSelect = listEl.querySelector<HTMLSelectElement>('#ai-settings-effort');
    effortSelect?.addEventListener('change', () => {
      this.settings.claudeEffort = effortSelect.value as ClaudeEffortLevel;
      saveLocalAiSettings(this.settings);
    });

    const timeoutSelect = listEl.querySelector<HTMLSelectElement>('#ai-settings-timeout');
    timeoutSelect?.addEventListener('change', () => {
      const parsed = Number.parseInt(timeoutSelect.value, 10);
      if (Number.isFinite(parsed)) {
        this.settings.timeoutSecs = parsed;
        saveLocalAiSettings(this.settings);
      }
    });

    const pathInput = listEl.querySelector<HTMLInputElement>('#ai-settings-path-input');
    pathInput?.addEventListener('change', () => {
      const val = pathInput.value.trim();
      if (val) this.settings.customPaths[selectedMeta.id] = val;
      else delete this.settings.customPaths[selectedMeta.id];
      saveLocalAiSettings(this.settings);
      void this.ensureDetected(true);
    });

    const modelInput = listEl.querySelector<HTMLInputElement>('#ai-settings-model-input');
    modelInput?.addEventListener('change', () => {
      const val = modelInput.value.trim();
      if (val) this.settings.models[selectedMeta.id] = val;
      else delete this.settings.models[selectedMeta.id];
      saveLocalAiSettings(this.settings);
    });
  }
}
