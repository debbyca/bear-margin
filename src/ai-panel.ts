import { isTauri } from '@tauri-apps/api/core';
import { marked } from 'marked';
import {
  buildAiPromptPayload,
  cancelLocalAiRun,
  detectLocalAiClis,
  getProviderDisplayName,
  loadLocalAiSettings,
  LOCAL_AI_PROVIDERS,
  runLocalAiPrompt,
  saveLocalAiSettings,
  type AiChatMessage,
  type AiContextScope,
  type DetectedLocalAiCli,
  type LocalAiProviderId,
  type LocalAiSettings,
} from './local-ai';
import { safeSetHTML } from './sanitize';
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

const QUICK_PROMPTS: Array<{ id: string; label: string; prompt: string; scope?: AiContextScope }> = [
  {
    id: 'summarize',
    label: 'Summarize',
    prompt: 'Summarize this note into concise key takeaways and main points.',
    scope: 'current',
  },
  {
    id: 'tasks',
    label: 'Extract tasks',
    prompt:
      'Extract all actionable next steps and tasks from this note as a Markdown checklist (`- [ ] ...`).',
    scope: 'current',
  },
  {
    id: 'polish',
    label: 'Polish writing',
    prompt:
      'Rewrite this note to be clearer, tighter, and better structured while preserving all facts, headings, links, and #tags. Output only the improved Markdown note.',
    scope: 'current',
  },
  {
    id: 'tags',
    label: 'Suggest tags',
    prompt:
      'Suggest 3 to 5 relevant Bear-style #tags (nested #parent/child where helpful, preferring existing workspace tags when appropriate) and briefly explain each.',
    scope: 'current',
  },
  {
    id: 'vault',
    label: 'Ask vault',
    prompt: 'What are the key themes, open tasks, and connections across my recent notes?',
    scope: 'relevant',
  },
];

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

      // Auto-pick first available CLI if current selection isn't installed and user hasn't explicitly configured custom.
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
    if (!host) return;

    const desktop = isTauri();
    const activeNote = this.callbacks.getActiveNote();
    const effectiveScope: AiContextScope =
      this.scope === 'current' && !activeNote ? 'relevant' : this.scope;
    const isRunning = this.activeRunId !== null;
    const currentStatus = this.getCliStatus(this.settings.provider);
    const anyAvailable = this.detected.some((d) => d.available);

    const providerOptionsHtml = LOCAL_AI_PROVIDERS.map((p) => {
      const info = this.getCliStatus(p.id);
      const badge = desktop
        ? info?.available
          ? '● '
          : '○ '
        : '';
      const selected = p.id === this.settings.provider ? 'selected' : '';
      return `<option value="${p.id}" ${selected}>${badge}${escapeHtml(p.name)}</option>`;
    }).join('');

    let bodyHtml = '';
    if (!desktop) {
      bodyHtml = `
        <div class="ai-empty-state">
          <div class="ai-empty-icon" aria-hidden="true">✦</div>
          <h3>Local AI requires Desktop App</h3>
          <p>
            Run your locally installed <strong>Claude Code</strong>, <strong>Antigravity</strong>, <strong>GitHub Copilot CLI</strong>, <strong>Gemini CLI</strong>, or <strong>Codex</strong> directly against your notes — with zero API keys — inside the Antler Mac/Desktop app.
          </p>
        </div>
      `;
    } else if (this.messages.length === 0) {
      const activeTitle = activeNote ? escapeHtml(activeNote.title || activeNote.name) : 'your workspace';
      const statusHtml = this.detecting
        ? `<p class="ai-status-pill">Scanning installed local AI CLIs…</p>`
        : currentStatus?.available
          ? `<p class="ai-status-pill is-ready"><span class="ai-dot ready"></span>Ready: <strong>${escapeHtml(getProviderDisplayName(this.settings.provider))}</strong> <code>${escapeHtml(currentStatus.path ?? currentStatus.binary)}</code></p>`
          : `<div class="ai-setup-notice">
              <p><strong>${escapeHtml(getProviderDisplayName(this.settings.provider))}</strong> wasn't detected in your PATH.</p>
              <p class="ai-setup-hint">${escapeHtml(
                LOCAL_AI_PROVIDERS.find((p) => p.id === this.settings.provider)?.installHint ?? '',
              )}</p>
              <div class="ai-setup-actions">
                <button type="button" class="btn-secondary ai-mini-btn" id="ai-rescan-btn">Rescan CLIs</button>
                <button type="button" class="btn-secondary ai-mini-btn" id="ai-open-settings-btn">Configure Path…</button>
              </div>
              ${
                anyAvailable
                  ? `<p class="ai-setup-hint" style="margin-top: 8px;">Tip: Switch the provider dropdown above to an installed CLI marked with <strong>●</strong>.</p>`
                  : ''
              }
            </div>`;

      bodyHtml = `
        <div class="ai-empty-state">
          <div class="ai-empty-icon" aria-hidden="true">✦</div>
          <h3>Local AI Assistant</h3>
          <p>Ask questions, summarize, extract tasks, or rewrite <strong>${activeTitle}</strong> using your local CLI installation.</p>
          ${statusHtml}
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="ai-messages" id="ai-messages-list">
          ${this.messages.map((msg) => this.renderMessageHtml(msg)).join('')}
        </div>
      `;
    }

    const quickPillsHtml = desktop
      ? `
        <div class="ai-quick-actions" role="group" aria-label="Quick AI actions">
          ${QUICK_PROMPTS.filter((q) => q.scope !== 'current' || Boolean(activeNote))
            .map(
              (q) =>
                `<button type="button" class="ai-quick-chip" data-ai-quick="${q.id}" ${isRunning ? 'disabled' : ''}>${escapeHtml(q.label)}</button>`,
            )
            .join('')}
        </div>
      `
      : '';

    const contextSummary =
      effectiveScope === 'current' && activeNote
        ? `Context: ${activeNote.title || activeNote.name}`
        : effectiveScope === 'relevant'
          ? `Context: Relevant notes (${this.callbacks.getAllNotes().length})`
          : 'Context: None';

    host.innerHTML = `
      <div class="ai-pane-header">
        <div class="ai-pane-title-row">
          <span class="ai-pane-title">
            <span class="ai-sparkle" aria-hidden="true">✦</span>
            Local AI
          </span>
          <div class="ai-pane-header-actions">
            ${
              desktop
                ? `<button type="button" id="ai-settings-btn" class="icon-btn" title="Configure Local AI CLIs" aria-label="Configure Local AI CLIs">
                     <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
                   </button>`
                : ''
            }
            ${
              this.messages.length > 0
                ? `<button type="button" id="ai-clear-btn" class="icon-btn" title="Clear conversation" aria-label="Clear conversation" ${isRunning ? 'disabled' : ''}>Clear</button>`
                : ''
            }
            <button type="button" id="ai-close-btn" class="icon-btn" title="Close Local AI (Cmd/Ctrl+Shift+A)" aria-label="Close Local AI">&times;</button>
          </div>
        </div>
        ${
          desktop
            ? `
          <div class="ai-controls-row">
            <select id="ai-provider-select" class="select-input ai-provider-select" aria-label="Local AI CLI provider" ${isRunning ? 'disabled' : ''}>
              ${providerOptionsHtml}
            </select>
            <div class="segmented ai-scope-segmented" role="group" aria-label="Note context scope">
              <button type="button" data-ai-scope="current" class="${effectiveScope === 'current' ? 'active' : ''}" ${!activeNote ? 'disabled title="Open a note first"' : ''}>Note</button>
              <button type="button" data-ai-scope="relevant" class="${effectiveScope === 'relevant' ? 'active' : ''}">Vault</button>
              <button type="button" data-ai-scope="none" class="${effectiveScope === 'none' ? 'active' : ''}">None</button>
            </div>
          </div>
        `
            : ''
        }
      </div>

      <div class="ai-pane-body" id="ai-pane-body">
        ${bodyHtml}
      </div>

      ${
        desktop
          ? `
        <div class="ai-pane-footer">
          ${quickPillsHtml}
          <form id="ai-prompt-form" class="ai-prompt-form">
            <textarea
              id="ai-prompt-input"
              class="ai-prompt-input"
              rows="2"
              placeholder="Ask ${escapeHtml(getProviderDisplayName(this.settings.provider))}… (Enter to send, Shift+Enter for newline)"
              ${isRunning ? 'disabled' : ''}
            >${escapeHtml(this.draftPrompt)}</textarea>
            <div class="ai-prompt-bar">
              <span class="ai-context-label" title="${escapeHtml(contextSummary)}">${escapeHtml(contextSummary)}</span>
              ${
                isRunning
                  ? `<button type="button" id="ai-stop-btn" class="btn-danger ai-send-btn">Stop</button>`
                  : `<button type="submit" id="ai-send-btn" class="btn-primary ai-send-btn">Send</button>`
              }
            </div>
          </form>
        </div>
      `
          : ''
      }
    `;

    // Render sanitized Markdown into assistant message bodies.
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
    safeSetHTML(el, rawHtml);
    if (streaming) {
      const cursor = document.createElement('span');
      cursor.className = 'ai-stream-cursor';
      cursor.setAttribute('aria-hidden', 'true');
      el.appendChild(cursor);
    }
  }

  private renderMessageHtml(msg: AiChatMessage): string {
    if (msg.role === 'user') {
      return `
        <div class="ai-msg ai-msg-user">
          <div class="ai-msg-meta">
            <span>You</span>
            ${msg.contextLabel ? `<span class="ai-msg-ctx">${escapeHtml(msg.contextLabel)}</span>` : ''}
          </div>
          <div class="ai-msg-text">${escapeHtml(msg.content).replace(/\n/g, '<br>')}</div>
        </div>
      `;
    }

    const providerLabel = msg.provider ? getProviderDisplayName(msg.provider) : 'Assistant';
    const hasActiveNote = Boolean(this.callbacks.getActiveNote());
    const showActions = !msg.streaming && !msg.error && msg.content.trim().length > 0;

    return `
      <div class="ai-msg ai-msg-assistant ${msg.error ? 'is-error' : ''}">
        <div class="ai-msg-meta">
          <span>${escapeHtml(providerLabel)}</span>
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
    promptInput?.addEventListener('input', () => {
      this.draftPrompt = promptInput.value;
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

    // Message action buttons
    for (const btn of host.querySelectorAll<HTMLButtonElement>('[data-ai-copy]')) {
      btn.addEventListener('click', async () => {
        const msg = this.messages.find((m) => m.id === btn.dataset.aiCopy);
        if (!msg) return;
        await navigator.clipboard.writeText(msg.content);
        const orig = btn.textContent;
        btn.textContent = 'Copied!';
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
      const response = await runLocalAiPrompt({
        runId,
        provider: this.settings.provider,
        binaryPath: this.settings.customPaths[this.settings.provider],
        model: this.settings.models[this.settings.provider],
        instruction,
        stdinPayload,
        cwd: this.callbacks.getLocalRootPath(),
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
      assistantMsg.content = response.output.trim() || '(Empty response from CLI)';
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

    const rowsHtml = LOCAL_AI_PROVIDERS.map((p) => {
      const info = this.getCliStatus(p.id);
      const customPath = this.settings.customPaths[p.id] ?? '';
      const customModel = this.settings.models[p.id] ?? '';
      const statusBadge = this.detecting
        ? '<span class="ai-settings-badge">Scanning…</span>'
        : info?.available
          ? `<span class="ai-settings-badge is-ready" title="${escapeHtml(info.path ?? '')}">Installed</span>`
          : '<span class="ai-settings-badge">Not found</span>';

      const detectedPathLine =
        info?.available && info.path
          ? `<div class="ai-settings-detected-path">Detected: <code>${escapeHtml(info.path)}</code></div>`
          : '';

      return `
        <div class="ai-settings-card" data-ai-settings-provider="${p.id}">
          <div class="ai-settings-card-head">
            <label class="ai-settings-radio">
              <input type="radio" name="local-ai-provider" value="${p.id}" ${this.settings.provider === p.id ? 'checked' : ''} />
              <strong>${escapeHtml(p.name)}</strong>
              ${p.id !== 'custom' ? `<code>${escapeHtml(p.binary)}</code>` : ''}
            </label>
            ${statusBadge}
          </div>
          ${detectedPathLine}
          <div class="ai-settings-inputs">
            <input
              type="text"
              data-ai-path="${p.id}"
              placeholder="${p.id === 'custom' ? '/path/to/your-ai-cli' : `Optional custom path (auto: ${p.binary})`}"
              value="${escapeHtml(customPath)}"
              autocomplete="off"
            />
            <input
              type="text"
              data-ai-model="${p.id}"
              placeholder="${escapeHtml(p.modelPlaceholder)}"
              value="${escapeHtml(customModel)}"
              autocomplete="off"
            />
          </div>
        </div>
      `;
    }).join('');

    listEl.innerHTML = rowsHtml;

    for (const radio of listEl.querySelectorAll<HTMLInputElement>('input[name="local-ai-provider"]')) {
      radio.addEventListener('change', () => {
        if (radio.checked) {
          this.settings.provider = radio.value as LocalAiProviderId;
          saveLocalAiSettings(this.settings);
          this.renderPane();
        }
      });
    }

    for (const input of listEl.querySelectorAll<HTMLInputElement>('[data-ai-path]')) {
      input.addEventListener('change', () => {
        const id = input.dataset.aiPath as LocalAiProviderId;
        const val = input.value.trim();
        if (val) this.settings.customPaths[id] = val;
        else delete this.settings.customPaths[id];
        saveLocalAiSettings(this.settings);
        void this.ensureDetected(true);
      });
    }

    for (const input of listEl.querySelectorAll<HTMLInputElement>('[data-ai-model]')) {
      input.addEventListener('change', () => {
        const id = input.dataset.aiModel as LocalAiProviderId;
        const val = input.value.trim();
        if (val) this.settings.models[id] = val;
        else delete this.settings.models[id];
        saveLocalAiSettings(this.settings);
      });
    }
  }
}
