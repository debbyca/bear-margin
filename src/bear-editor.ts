import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import {
  HighlightStyle,
  syntaxHighlighting,
  syntaxTree,
} from '@codemirror/language';
import { Compartment, EditorSelection, EditorState, StateEffect, StateField, type Range } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  placeholder,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import { Tag, tags as lezerTags } from '@lezer/highlight';
import { GFM, type DelimiterType, type MarkdownConfig } from '@lezer/markdown';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { createEmbedElement, extractStandaloneEmbed, type EmbedInfo } from './embeds';
import { getCachedMermaidSvg, renderMermaidSvg } from './mermaid-render';
import { orderedListExtension } from './ordered-list';
import { findDocumentSearchRanges } from './search';
import { codeHighlightStyle, resolveCodeLanguage } from './syntax-highlight';
import { openExternalUrl } from './tauri-oauth';
import { isActiveThemeDark } from './themes';

const highlightTag = Tag.define();
const HighlightDelim: DelimiterType = { resolve: 'Highlight', mark: 'HighlightMark' };

const HighlightExtension: MarkdownConfig = {
  defineNodes: [
    { name: 'Highlight', style: { 'Highlight/...': highlightTag } },
    { name: 'HighlightMark', style: lezerTags.processingInstruction },
  ],
  parseInline: [
    {
      name: 'Highlight',
      parse(cx, next, pos) {
        // Match exactly `==`, ignoring `===` or longer runs
        if (
          next !== 61 /* '=' */ ||
          cx.char(pos - 1) === 61 ||
          cx.char(pos + 1) !== 61 ||
          cx.char(pos + 2) === 61
        ) {
          return -1;
        }
        const before = pos > cx.offset ? cx.slice(pos - 1, pos) : '';
        const after = pos + 2 < cx.end ? cx.slice(pos + 2, pos + 3) : '';
        const sBefore = /\s|^$/.test(before);
        const sAfter = /\s|^$/.test(after);
        // Only disallow whitespace immediately inside ==...== so highlights adjacent
        // to CJK punctuation (e.g. ==出発（しゅっ‐ぱつ）==したので) parse reliably.
        return cx.addDelimiter(HighlightDelim, pos, pos + 2, !sAfter, !sBefore);
      },
      after: 'Emphasis',
    },
  ],
};

function toggleInlineWrap(marker: string) {
  return (view: EditorView): boolean => {
    const len = marker.length;
    const { state } = view;
    const tr = state.changeByRange((range) => {
      const selected = state.sliceDoc(range.from, range.to);
      // Unwrap if markers are inside the selection
      if (selected.length >= len * 2 && selected.startsWith(marker) && selected.endsWith(marker)) {
        const inner = selected.slice(len, -len);
        return {
          changes: { from: range.from, to: range.to, insert: inner },
          range: EditorSelection.range(range.from, range.from + inner.length),
        };
      }
      // Unwrap if markers immediately surround the selection
      const before = range.from >= len ? state.sliceDoc(range.from - len, range.from) : '';
      const after = range.to + len <= state.doc.length ? state.sliceDoc(range.to, range.to + len) : '';
      if (before === marker && after === marker) {
        return {
          changes: [
            { from: range.from - len, to: range.from, insert: '' },
            { from: range.to, to: range.to + len, insert: '' },
          ],
          range: EditorSelection.range(range.from - len, range.to - len),
        };
      }
      // Wrap selection (or insert empty pair and place cursor inside)
      return {
        changes: { from: range.from, to: range.to, insert: `${marker}${selected}${marker}` },
        range: EditorSelection.range(range.from + len, range.to + len),
      };
    });
    view.dispatch(tr);
    return true;
  };
}

type TaskMarkerChar = ' ' | '/' | '!' | 'x';

class CheckboxWidget extends WidgetType {
  constructor(
    readonly status: TaskMarkerChar,
    readonly pos: number,
  ) {
    super();
  }

  eq(other: CheckboxWidget): boolean {
    return other.status === this.status && other.pos === this.pos;
  }

  toDOM(view: EditorView): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `cm-bear-task-btn cm-bear-task-${
      this.status === 'x'
        ? 'done'
        : this.status === '/'
          ? 'progress'
          : this.status === '!'
            ? 'blocked'
            : 'open'
    }`;
    const labelMap: Record<TaskMarkerChar, string> = {
      ' ': 'Mark task complete (Shift+click to cycle status)',
      '/': 'Task in progress — click to complete, Shift+click to cycle',
      '!': 'Task blocked — click to complete, Shift+click to cycle',
      x: 'Mark task incomplete (Shift+click to cycle status)',
    };
    btn.setAttribute('aria-label', labelMap[this.status]);
    btn.title = labelMap[this.status];

    if (this.status === 'x') {
      btn.innerHTML =
        '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 6.3L4.9 8.7L9.5 3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    } else if (this.status === '/') {
      btn.innerHTML =
        '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M6 1.5A4.5 4.5 0 0 1 6 10.5Z" fill="currentColor"/></svg>';
    } else if (this.status === '!') {
      btn.innerHTML =
        '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M6 2.8v3.6M6 8.8h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    }

    const cycleOrder: TaskMarkerChar[] = [' ', '/', '!', 'x'];
    const applyNext = (cycle: boolean) => {
      const nextChar: TaskMarkerChar = cycle
        ? cycleOrder[(cycleOrder.indexOf(this.status) + 1) % cycleOrder.length]
        : this.status === 'x'
          ? ' '
          : 'x';
      view.dispatch({
        changes: { from: this.pos, to: this.pos + 3, insert: `[${nextChar}]` },
      });
    };

    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      applyNext(e.shiftKey || e.button === 2);
    });
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      applyNext(true);
    });
    return btn;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class FrontmatterWidget extends WidgetType {
  constructor(readonly lineCount: number) {
    super();
  }

  eq(other: FrontmatterWidget): boolean {
    return other.lineCount === this.lineCount;
  }

  toDOM(view: EditorView): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cm-bear-frontmatter-pill';
    btn.textContent = `YAML Frontmatter (${this.lineCount} ${this.lineCount === 1 ? 'line' : 'lines'})`;
    btn.title = 'Click to edit YAML frontmatter';
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: 0 } });
      view.focus();
    });
    return btn;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

interface CalloutMeta {
  category: 'info' | 'tip' | 'warning' | 'danger' | 'important' | 'quote';
  icon: string;
  label: string;
}

const CALLOUT_MAP: Record<string, CalloutMeta> = {
  note: { category: 'info', icon: '📝', label: 'Note' },
  info: { category: 'info', icon: 'ℹ️', label: 'Info' },
  todo: { category: 'info', icon: '☑️', label: 'Todo' },
  abstract: { category: 'info', icon: '📋', label: 'Summary' },
  summary: { category: 'info', icon: '📋', label: 'Summary' },
  tip: { category: 'tip', icon: '💡', label: 'Tip' },
  hint: { category: 'tip', icon: '💡', label: 'Hint' },
  success: { category: 'tip', icon: '✅', label: 'Success' },
  check: { category: 'tip', icon: '✅', label: 'Check' },
  important: { category: 'important', icon: '📌', label: 'Important' },
  example: { category: 'important', icon: '🧪', label: 'Example' },
  warning: { category: 'warning', icon: '⚠️', label: 'Warning' },
  caution: { category: 'warning', icon: '⚠️', label: 'Caution' },
  attention: { category: 'warning', icon: '⚠️', label: 'Attention' },
  question: { category: 'warning', icon: '❓', label: 'Question' },
  danger: { category: 'danger', icon: '🚨', label: 'Danger' },
  error: { category: 'danger', icon: '❌', label: 'Error' },
  bug: { category: 'danger', icon: '🐛', label: 'Bug' },
  failure: { category: 'danger', icon: '❌', label: 'Failure' },
  quote: { category: 'quote', icon: '❝', label: 'Quote' },
  cite: { category: 'quote', icon: '❝', label: 'Quote' },
};

export function getCalloutMeta(rawType: string): CalloutMeta {
  const key = rawType.trim().toLowerCase();
  return CALLOUT_MAP[key] ?? { category: 'info', icon: '📝', label: rawType.trim() };
}

class CalloutHeaderWidget extends WidgetType {
  constructor(
    readonly icon: string,
    readonly title: string,
    readonly category: CalloutMeta['category'],
    readonly lineFrom: number,
  ) {
    super();
  }

  eq(other: CalloutHeaderWidget): boolean {
    return (
      other.icon === this.icon &&
      other.title === this.title &&
      other.category === this.category &&
      other.lineFrom === this.lineFrom
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const span = document.createElement('span');
    span.className = `cm-bear-callout-title cm-bear-callout-title-${this.category}`;
    span.textContent = `${this.icon} ${this.title}`;
    span.addEventListener('mousedown', (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.lineFrom } });
      view.focus();
    });
    return span;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class HrWidget extends WidgetType {
  toDOM(): HTMLElement {
    const hr = document.createElement('hr');
    hr.className = 'cm-bear-hr';
    return hr;
  }
}

function splitMarkdownTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseTableAlignments(sepCells: string[]): Array<'left' | 'center' | 'right' | null> {
  return sepCells.map((cell) => {
    const t = cell.trim();
    const left = t.startsWith(':');
    const right = t.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    if (left) return 'left';
    return null;
  });
}

function renderTableCellHtml(raw: string): string {
  if (!raw) return '';
  const withHighlights = raw
    .split(/(`[^`\n]+`)/g)
    .map((seg, idx) =>
      idx % 2 === 1
        ? seg
        : seg.replace(/(?<!=)==(?!=)(?!\s)((?:[^=\n]|=(?!=))*?[^\s=])(?<!=)==(?!=)/g, '<mark>$1</mark>'),
    )
    .join('');
  const html = marked.parseInline(withHighlights, { async: false }) as string;
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['strong', 'em', 'code', 'del', 's', 'mark', 'a', 'br', 'sub', 'sup', 'span'],
    ALLOWED_ATTR: ['href', 'title', 'target', 'rel'],
  });
}

class TableWidget extends WidgetType {
  constructor(
    readonly raw: string,
    readonly blockFrom: number,
  ) {
    super();
  }

  eq(other: TableWidget): boolean {
    return other.raw === this.raw;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm-bear-table-wrap';
    wrap.title = 'Click to edit table';

    const lines = this.raw.split(/\r?\n/);
    if (lines.length < 2) {
      wrap.textContent = this.raw;
      return wrap;
    }

    const headerCells = splitMarkdownTableRow(lines[0]);
    const sepCells = splitMarkdownTableRow(lines[1]);
    const alignments = parseTableAlignments(sepCells);
    const colCount = Math.max(headerCells.length, alignments.length);

    const table = document.createElement('table');
    table.className = 'cm-bear-table';

    const thead = document.createElement('thead');
    const headTr = document.createElement('tr');
    headTr.dataset.rowOffset = '0';
    for (let c = 0; c < colCount; c++) {
      const th = document.createElement('th');
      const align = alignments[c];
      if (align) th.style.textAlign = align;
      th.innerHTML = renderTableCellHtml(headerCells[c] ?? '');
      headTr.appendChild(th);
    }
    thead.appendChild(headTr);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (let r = 2; r < lines.length; r++) {
      if (!lines[r].trim()) continue;
      const rowCells = splitMarkdownTableRow(lines[r]);
      const tr = document.createElement('tr');
      tr.dataset.rowOffset = String(r);
      for (let c = 0; c < colCount; c++) {
        const td = document.createElement('td');
        const align = alignments[c];
        if (align) td.style.textAlign = align;
        td.innerHTML = renderTableCellHtml(rowCells[c] ?? '');
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);

    wrap.addEventListener('mousedown', (e) => {
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest<HTMLAnchorElement>('a[href]');
      if (anchor) {
        const href = anchor.getAttribute('href');
        if (href && /^https?:\/\//i.test(href)) {
          e.preventDefault();
          void openExternalUrl(href);
          return;
        }
      }
      e.preventDefault();
      const rowEl = target?.closest<HTMLTableRowElement>('tr[data-row-offset]');
      const rowOffset = Number(rowEl?.dataset.rowOffset ?? 0);
      let basePos = this.blockFrom;
      try {
        basePos = view.posAtDOM(wrap);
      } catch {
        // Fallback to initial blockFrom if posAtDOM is unavailable
      }
      const startLineNum = view.state.doc.lineAt(Math.min(basePos, view.state.doc.length)).number;
      const targetLineNum = Math.min(
        view.state.doc.lines,
        startLineNum + (Number.isFinite(rowOffset) ? rowOffset : 0),
      );
      const targetPos = view.state.doc.line(targetLineNum).from;
      view.dispatch({ selection: { anchor: targetPos } });
      view.focus();
    });

    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class MermaidWidget extends WidgetType {
  constructor(
    readonly code: string,
    readonly blockFrom: number,
    readonly dark: boolean,
  ) {
    super();
  }

  eq(other: MermaidWidget): boolean {
    return (
      other.code === this.code &&
      other.blockFrom === this.blockFrom &&
      other.dark === this.dark
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'mermaid-diagram';
    wrapper.title = 'Click to edit Mermaid source';

    const cached = getCachedMermaidSvg(this.code);
    if (cached) {
      wrapper.innerHTML = cached;
    } else {
      wrapper.innerHTML = '<span class="mermaid-loading">Rendering Mermaid diagram…</span>';
      void renderMermaidSvg(this.code)
        .then((svg) => {
          if (wrapper.isConnected) {
            wrapper.innerHTML = svg;
          }
        })
        .catch((err) => {
          if (wrapper.isConnected) {
            const msg = err instanceof Error ? err.message : String(err);
            wrapper.innerHTML = `<div class="mermaid-error">Mermaid error: ${msg.replace(/</g, '&lt;')}</div>`;
          }
        });
    }

    wrapper.addEventListener('mousedown', (e) => {
      e.preventDefault();
      // Place cursor inside the mermaid block so the user can edit it
      const targetPos = Math.min(this.blockFrom + 10, view.state.doc.length);
      view.dispatch({ selection: { anchor: targetPos } });
      view.focus();
    });

    return wrapper;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

const refreshMermaidEffect = StateEffect.define<void>();

class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
    readonly blockFrom: number,
    readonly resolveImageUrl?: (src: string) => Promise<string | null>,
  ) {
    super();
  }

  eq(other: ImageWidget): boolean {
    return (
      other.src === this.src &&
      other.alt === this.alt &&
      other.blockFrom === this.blockFrom
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const figure = document.createElement('figure');
    figure.className = 'cm-bear-image-wrap';
    figure.title = 'Click to edit image Markdown';

    const img = document.createElement('img');
    img.className = 'cm-bear-image';
    img.alt = this.alt;
    img.loading = 'lazy';

    if (/^(https?:|data:image\/)/i.test(this.src)) {
      img.src = this.src;
    } else if (this.resolveImageUrl) {
      img.alt = this.alt || 'Loading image...';
      void this.resolveImageUrl(this.src).then((resolved) => {
        if (resolved && img.isConnected) {
          img.src = resolved;
        }
      });
    } else {
      img.src = this.src;
    }

    img.addEventListener('error', () => {
      if (!figure.querySelector('.cm-bear-image-error')) {
        const err = document.createElement('div');
        err.className = 'cm-bear-image-error';
        err.textContent = `Could not load image: ${this.src}`;
        figure.appendChild(err);
      }
    });

    figure.appendChild(img);
    if (this.alt) {
      const cap = document.createElement('figcaption');
      cap.className = 'cm-bear-image-caption';
      cap.textContent = this.alt;
      figure.appendChild(cap);
    }

    figure.addEventListener('mousedown', (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.blockFrom } });
      view.focus();
    });

    return figure;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class EmbedWidget extends WidgetType {
  constructor(
    readonly embed: EmbedInfo,
    readonly lineFrom: number,
  ) {
    super();
  }

  eq(other: EmbedWidget): boolean {
    return (
      other.embed.embedUrl === this.embed.embedUrl &&
      other.lineFrom === this.lineFrom
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const container = document.createElement('div');
    container.className = 'cm-bear-embed-block';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'cm-bear-embed-edit-btn';
    editBtn.textContent = 'Edit URL';
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.lineFrom } });
      view.focus();
    });

    container.appendChild(createEmbedElement(this.embed));
    container.appendChild(editBtn);
    return container;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function createBlockLiveField(
  resolveImageUrl?: (src: string) => Promise<string | null>,
) {
  function buildBlockDecorations(state: EditorState): DecorationSet {
    const decos: Range<Decoration>[] = [];
    const dark = isActiveThemeDark();
    const codeLineRanges: Array<[number, number]> = [];

    // 0. Collapse YAML frontmatter at top of document when cursor is outside
    const docText = state.doc.toString();
    const fmMatch = docText.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
    let fmEnd = 0;
    if (fmMatch) {
      fmEnd = fmMatch[0].length;
      const fmReplaceEnd = fmMatch[0].replace(/\r?\n$/, '').length;
      if (!isRangeActive(state, 0, fmReplaceEnd) && fmReplaceEnd > 0) {
        const innerLines = Math.max(0, state.doc.lineAt(fmReplaceEnd).number - 2);
        decos.push(
          Decoration.replace({
            widget: new FrontmatterWidget(innerLines),
            block: true,
          }).range(0, fmReplaceEnd),
        );
      }
    }

    syntaxTree(state).iterate({
      enter(node) {
        if (node.from < fmEnd) return;
        // 1. Mermaid fenced code blocks
        if (node.name === 'FencedCode') {
          codeLineRanges.push([
            state.doc.lineAt(node.from).number,
            state.doc.lineAt(node.to).number,
          ]);
          const info = node.node.getChild('CodeInfo');
          if (!info) return;
          const lang = state.doc.sliceString(info.from, info.to).trim().toLowerCase();
          if (lang !== 'mermaid') return;

          const textNode = node.node.getChild('CodeText');
          const code = textNode ? state.doc.sliceString(textNode.from, textNode.to).trim() : '';
          if (!code) return;

          const active = isRangeActive(state, node.from, node.to);
          const widget = new MermaidWidget(code, node.from, dark);

          if (active) {
            decos.push(Decoration.widget({ widget, block: true, side: 1 }).range(node.to));
          } else {
            decos.push(Decoration.replace({ widget, block: true }).range(node.from, node.to));
          }
          return;
        }

        // 2. Markdown tables (GFM)
        if (node.name === 'Table') {
          const active = isRangeActive(state, node.from, node.to);
          if (!active) {
            const raw = state.doc.sliceString(node.from, node.to);
            const widget = new TableWidget(raw, node.from);
            decos.push(Decoration.replace({ widget, block: true }).range(node.from, node.to));
            return false;
          }
          return;
        }

        // 3. Markdown images: ![alt](url)
        if (node.name === 'Image') {
          const raw = state.doc.sliceString(node.from, node.to);
          const match = raw.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)$/);
          if (!match) return;
          const alt = match[1];
          const src = match[2];
          const line = state.doc.lineAt(node.from);
          const isStandalone = line.text.trim() === raw.trim();
          const active = isRangeActive(state, line.from, line.to);
          const widget = new ImageWidget(src, alt, node.from, resolveImageUrl);

          if (isStandalone && !active) {
            decos.push(Decoration.replace({ widget, block: true }).range(line.from, line.to));
          } else {
            decos.push(Decoration.widget({ widget, block: true, side: 1 }).range(line.to));
          }
        }
      },
    });

    // 3. Standalone YouTube & Spotify embed URLs (outside fenced code blocks)
    for (let ln = 1; ln <= state.doc.lines; ln++) {
      const inCode = codeLineRanges.some(([s, e]) => ln >= s && ln <= e);
      if (inCode) continue;
      const line = state.doc.line(ln);
      if (!line.text.includes('http')) continue;
      const embed = extractStandaloneEmbed(line.text);
      if (!embed) continue;

      const active = isRangeActive(state, line.from, line.to);
      const widget = new EmbedWidget(embed, line.from);
      if (active) {
        decos.push(Decoration.widget({ widget, block: true, side: 1 }).range(line.to));
      } else {
        decos.push(Decoration.replace({ widget, block: true }).range(line.from, line.to));
      }
    }

    return Decoration.set(decos, true);
  }

  return StateField.define<DecorationSet>({
    create(state) {
      return buildBlockDecorations(state);
    },
    update(value, tr) {
      if (
        tr.docChanged ||
        tr.selection ||
        tr.effects.some((e) => e.is(refreshMermaidEffect))
      ) {
        return buildBlockDecorations(tr.state);
      }
      return value;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}

const HEX_COLOR_RE = /^[0-9a-fA-F]{3}([0-9a-fA-F]{3})?([0-9a-fA-F]{2})?$/;

function isRangeActive(state: EditorState, from: number, to: number): boolean {
  for (const range of state.selection.ranges) {
    if (range.from <= to && range.to >= from) {
      return true;
    }
  }
  return false;
}

function isLineActive(state: EditorState, pos: number): boolean {
  const line = state.doc.lineAt(pos);
  return isRangeActive(state, line.from, line.to);
}

function sameLine(state: EditorState, from: number, to: number): boolean {
  return state.doc.lineAt(from).number === state.doc.lineAt(to).number;
}

function buildLiveDecorations(view: EditorView): DecorationSet {
  const { state } = view;
  const decos: Range<Decoration>[] = [];
  const codeRanges: Array<[number, number]> = [];
  const headingLines = new Set<number>();

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter(node) {
        const name = node.name;

        // Track code blocks & inline code so we skip #tag styling inside them
        if (name === 'FencedCode' || name === 'InlineCode' || name === 'CodeBlock') {
          codeRanges.push([node.from, node.to]);
        }

        // Headings (ATXHeading1..6)
        if (/^ATXHeading[1-6]$/.test(name)) {
          const level = name.slice(-1);
          const line = state.doc.lineAt(node.from);
          headingLines.add(line.number);
          decos.push(
            Decoration.line({ class: `cm-bear-heading cm-bear-h${level}` }).range(line.from),
          );
          if (!isLineActive(state, node.from)) {
            const mark = node.node.getChild('HeaderMark');
            if (mark) {
              // Hide `# ` (the hashes plus the following space if present)
              const nextChar = state.doc.sliceString(mark.to, mark.to + 1);
              const hideTo = nextChar === ' ' ? mark.to + 1 : mark.to;
              if (mark.from < hideTo && sameLine(state, mark.from, hideTo)) {
                decos.push(Decoration.replace({}).range(mark.from, hideTo));
              }
            }
          }
          return;
        }

        // Fenced code blocks
        if (name === 'FencedCode') {
          const startLine = state.doc.lineAt(node.from).number;
          const endLine = state.doc.lineAt(node.to).number;
          for (let ln = startLine; ln <= endLine; ln++) {
            const lineObj = state.doc.line(ln);
            decos.push(Decoration.line({ class: 'cm-bear-codeblock-line' }).range(lineObj.from));
          }
          return;
        }

        // Blockquotes & Callouts (> [!note] Title)
        if (name === 'Blockquote') {
          const startLine = state.doc.lineAt(node.from).number;
          const endLine = state.doc.lineAt(node.to).number;
          const firstLine = state.doc.line(startLine);
          const calloutMatch = firstLine.text.match(/^\s*>\s*\[!([a-zA-Z0-9_-]+)\][+-]?(?:\s+(.*))?$/);

          if (calloutMatch) {
            const meta = getCalloutMeta(calloutMatch[1]);
            const title = calloutMatch[2]?.trim() || meta.label;
            for (let ln = startLine; ln <= endLine; ln++) {
              const lineObj = state.doc.line(ln);
              const classes = [
                'cm-bear-callout',
                `cm-bear-callout-${meta.category}`,
                ln === startLine ? 'cm-bear-callout-first' : '',
                ln === endLine ? 'cm-bear-callout-last' : '',
              ]
                .filter(Boolean)
                .join(' ');
              decos.push(Decoration.line({ class: classes }).range(lineObj.from));
            }
            if (!isLineActive(state, firstLine.from) && firstLine.from < firstLine.to) {
              decos.push(
                Decoration.replace({
                  widget: new CalloutHeaderWidget(meta.icon, title, meta.category, firstLine.from),
                }).range(firstLine.from, firstLine.to),
              );
            }
          } else {
            for (let ln = startLine; ln <= endLine; ln++) {
              const lineObj = state.doc.line(ln);
              decos.push(Decoration.line({ class: 'cm-bear-quote-line' }).range(lineObj.from));
            }
          }
          return;
        }

        if (name === 'QuoteMark') {
          if (!isLineActive(state, node.from)) {
            const nextChar = state.doc.sliceString(node.to, node.to + 1);
            const hideTo = nextChar === ' ' ? node.to + 1 : node.to;
            if (node.from < hideTo && sameLine(state, node.from, hideTo)) {
              decos.push(Decoration.replace({}).range(node.from, hideTo));
            }
          }
          return;
        }

        // Horizontal rule
        if (name === 'HorizontalRule') {
          if (!isLineActive(state, node.from) && sameLine(state, node.from, node.to)) {
            decos.push(
              Decoration.replace({ widget: new HrWidget() }).range(node.from, node.to),
            );
          }
          return;
        }

        // Task list checkboxes: [ ] or [x]
        if (name === 'TaskMarker') {
          const text = state.doc.sliceString(node.from, node.to);
          const checked = text.toLowerCase() === '[x]';
          if (sameLine(state, node.from, node.to)) {
            decos.push(
              Decoration.replace({
                widget: new CheckboxWidget(checked ? 'x' : ' ', node.from),
              }).range(node.from, node.to),
            );
            if (checked) {
              const line = state.doc.lineAt(node.from);
              if (node.to + 1 < line.to) {
                decos.push(
                  Decoration.mark({ class: 'cm-bear-task-done' }).range(node.to, line.to),
                );
              }
            }
          }
          return;
        }

        // Strong (**bold**)
        if (name === 'StrongEmphasis') {
          decos.push(Decoration.mark({ class: 'cm-bear-strong' }).range(node.from, node.to));
          if (!isRangeActive(state, node.from, node.to)) {
            for (const mark of node.node.getChildren('EmphasisMark')) {
              if (mark.from < mark.to && sameLine(state, mark.from, mark.to)) {
                decos.push(Decoration.replace({}).range(mark.from, mark.to));
              }
            }
          }
          return;
        }

        // Emphasis (*italic*)
        if (name === 'Emphasis') {
          decos.push(Decoration.mark({ class: 'cm-bear-em' }).range(node.from, node.to));
          if (!isRangeActive(state, node.from, node.to)) {
            for (const mark of node.node.getChildren('EmphasisMark')) {
              if (mark.from < mark.to && sameLine(state, mark.from, mark.to)) {
                decos.push(Decoration.replace({}).range(mark.from, mark.to));
              }
            }
          }
          return;
        }

        // Strikethrough (~~strike~~)
        if (name === 'Strikethrough') {
          decos.push(Decoration.mark({ class: 'cm-bear-strike' }).range(node.from, node.to));
          if (!isRangeActive(state, node.from, node.to)) {
            for (const mark of node.node.getChildren('StrikethroughMark')) {
              if (mark.from < mark.to && sameLine(state, mark.from, mark.to)) {
                decos.push(Decoration.replace({}).range(mark.from, mark.to));
              }
            }
          }
          return;
        }

        // Highlight (==highlight==)
        if (name === 'Highlight') {
          decos.push(Decoration.mark({ class: 'cm-bear-highlight' }).range(node.from, node.to));
          if (!isRangeActive(state, node.from, node.to)) {
            for (const mark of node.node.getChildren('HighlightMark')) {
              if (mark.from < mark.to && sameLine(state, mark.from, mark.to)) {
                decos.push(Decoration.replace({}).range(mark.from, mark.to));
              }
            }
          }
          return;
        }

        // Inline code (`code`)
        if (name === 'InlineCode') {
          decos.push(Decoration.mark({ class: 'cm-bear-inline-code' }).range(node.from, node.to));
          if (!isRangeActive(state, node.from, node.to)) {
            for (const mark of node.node.getChildren('CodeMark')) {
              if (mark.from < mark.to && sameLine(state, mark.from, mark.to)) {
                decos.push(Decoration.replace({}).range(mark.from, mark.to));
              }
            }
          }
          return;
        }

        // Links ([text](url))
        if (name === 'Link') {
          const urlNode = node.node.getChild('URL');
          const url = urlNode ? state.doc.sliceString(urlNode.from, urlNode.to) : '';
          const linkMarks = node.node.getChildren('LinkMark');
          decos.push(
            Decoration.mark({
              class: 'cm-bear-link',
              attributes: url ? { 'data-href': url, title: `${url} (Cmd/Ctrl+Click to open)` } : {},
            }).range(node.from, node.to),
          );

          if (!isRangeActive(state, node.from, node.to) && linkMarks.length >= 2 && urlNode) {
            // Hide opening `[`
            const openBracket = linkMarks[0];
            if (openBracket.from < openBracket.to && sameLine(state, openBracket.from, openBracket.to)) {
              decos.push(Decoration.replace({}).range(openBracket.from, openBracket.to));
            }
            // Hide `](url)` from closing `]` to end of Link node
            const closeBracket = linkMarks[1];
            if (closeBracket.from < node.to && sameLine(state, closeBracket.from, node.to)) {
              decos.push(Decoration.replace({}).range(closeBracket.from, node.to));
            }
          }
        }
      },
    });

    // Decorate extended task markers ([/], [!]), Bear-style inline #tags, and @date tokens on visible lines
    const startLine = state.doc.lineAt(from).number;
    const endLine = state.doc.lineAt(to).number;
    for (let ln = startLine; ln <= endLine; ln++) {
      const lineObj = state.doc.line(ln);
      const lineInCode = codeRanges.some(([cf, ct]) => lineObj.from >= cf && lineObj.to <= ct);

      // Extended task markers: - [/] In Progress and - [!] Blocked
      if (!lineInCode) {
        const extTaskMatch = lineObj.text.match(/^([ \t]*(?:[-*+]|\d+\.)[ \t]+)(\[([/!])\])(?=[ \t]|$)/);
        if (extTaskMatch) {
          const markerFrom = lineObj.from + extTaskMatch[1].length;
          const markerTo = markerFrom + 3;
          const markerChar = extTaskMatch[3] as '/' | '!';
          decos.push(
            Decoration.replace({
              widget: new CheckboxWidget(markerChar, markerFrom),
            }).range(markerFrom, markerTo),
          );
        }

        // Inline date tokens: @due:YYYY-MM-DD, @YYYY-MM-DD..YYYY-MM-DD, @YYYY-MM-DD
        if (lineObj.text.includes('@')) {
          const dateTokenRe = /(^|[\s([{"'])(@(?:due:\d{4}-\d{2}-\d{2}|\d{4}-\d{2}-\d{2}(?:\.\.\d{4}-\d{2}-\d{2})?))(?=$|[\s.,;:!?)\]}"'])/g;
          for (const m of lineObj.text.matchAll(dateTokenRe)) {
            const pLen = m[1].length;
            const tok = m[2];
            const dFrom = lineObj.from + (m.index ?? 0) + pLen;
            const dTo = dFrom + tok.length;
            const inCode = codeRanges.some(([cf, ct]) => dFrom >= cf && dTo <= ct);
            if (inCode) continue;
            const kindClass = tok.startsWith('@due:')
              ? 'cm-bear-date-pill cm-bear-date-due'
              : tok.includes('..')
                ? 'cm-bear-date-pill cm-bear-date-span'
                : 'cm-bear-date-pill';
            decos.push(
              Decoration.mark({ class: kindClass }).range(dFrom, dTo),
            );
          }
        }
      }

      if (headingLines.has(ln)) continue;
      if (!lineObj.text.includes('#')) continue;

      const tagRe = /(^|[\s([{"'])(#[\p{L}\p{N}_][\p{L}\p{N}_\-/]*)/gu;
      for (const match of lineObj.text.matchAll(tagRe)) {
        const prefixLen = match[1].length;
        const fullTag = match[2].replace(/\/+$/, '');
        const tagBody = fullTag.slice(1);
        if (!tagBody || /^\d+$/.test(tagBody) || HEX_COLOR_RE.test(tagBody)) continue;

        const tagFrom = lineObj.from + (match.index ?? 0) + prefixLen;
        const tagTo = tagFrom + fullTag.length;

        // Skip if inside code block or inline code
        const inCode = codeRanges.some(([cf, ct]) => tagFrom >= cf && tagTo <= ct);
        if (inCode) continue;

        decos.push(
          Decoration.mark({
            class: 'cm-bear-tag',
            attributes: { 'data-bear-tag': tagBody },
          }).range(tagFrom, tagTo),
        );
      }

      // Decorate [[Note Title]] and [[Note Title|Alias]] wikilinks
      if (lineObj.text.includes('[[')) {
        const wikiRe = /\[\[([^\]|\n]+?)(?:\|([^\]\n]+?))?\]\]/g;
        for (const match of lineObj.text.matchAll(wikiRe)) {
          const target = match[1].trim();
          if (!target) continue;
          const alias = match[2];
          const wFrom = lineObj.from + (match.index ?? 0);
          const wTo = wFrom + match[0].length;
          const inCode = codeRanges.some(([cf, ct]) => wFrom >= cf && wTo <= ct);
          if (inCode) continue;

          decos.push(
            Decoration.mark({
              class: 'cm-bear-wikilink',
              attributes: {
                'data-wikilink-target': target,
                title: `Open [[${target}]]`,
              },
            }).range(wFrom, wTo),
          );

          if (!isRangeActive(state, wFrom, wTo) && sameLine(state, wFrom, wTo)) {
            if (alias !== undefined) {
              // Hide `[[Target|` so only Alias is visible
              const pipePos = lineObj.from + (match.index ?? 0) + 2 + match[1].length + 1;
              decos.push(Decoration.replace({}).range(wFrom, pipePos));
            } else {
              // Hide opening `[[`
              decos.push(Decoration.replace({}).range(wFrom, wFrom + 2));
            }
            // Hide closing `]]`
            decos.push(Decoration.replace({}).range(wTo - 2, wTo));
          }
        }
      }

      // Decorate footnote definitions: [^id]: text
      const fnDefMatch = lineObj.text.match(/^(\[\^([^\]]+)\]:)\s*/);
      if (fnDefMatch) {
        const inCode = codeRanges.some(([cf, ct]) => lineObj.from >= cf && lineObj.to <= ct);
        if (!inCode) {
          decos.push(Decoration.line({ class: 'cm-bear-fn-def' }).range(lineObj.from));
          decos.push(
            Decoration.mark({ class: 'cm-bear-fn-def-label' }).range(
              lineObj.from,
              lineObj.from + fnDefMatch[1].length,
            ),
          );
        }
      } else if (lineObj.text.includes('[^')) {
        // Decorate inline footnote references: [^id]
        const fnRefRe = /\[\^([^\]]+)\]/g;
        for (const match of lineObj.text.matchAll(fnRefRe)) {
          const fnId = match[1].trim();
          if (!fnId) continue;
          const rFrom = lineObj.from + (match.index ?? 0);
          const rTo = rFrom + match[0].length;
          const inCode = codeRanges.some(([cf, ct]) => rFrom >= cf && rTo <= ct);
          if (inCode) continue;

          decos.push(
            Decoration.mark({
              class: 'cm-bear-fn-ref',
              attributes: {
                'data-fn-ref': fnId,
                title: `Jump to footnote [^${fnId}]`,
              },
            }).range(rFrom, rTo),
          );

          if (!isRangeActive(state, rFrom, rTo) && sameLine(state, rFrom, rTo)) {
            decos.push(Decoration.replace({}).range(rFrom, rFrom + 2)); // hide `[^`
            decos.push(Decoration.replace({}).range(rTo - 1, rTo)); // hide `]`
          }
        }
      }
    }
  }

  return Decoration.set(decos, true);
}

const livePreviewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildLiveDecorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet || update.viewportChanged) {
        this.decorations = buildLiveDecorations(update.view);
      }
    }
  },
  {
    decorations: (v) => v.decorations,
  },
);

const rawHighlightStyle = HighlightStyle.define([
  { tag: lezerTags.heading, fontWeight: '700', color: 'var(--text-primary)' },
  { tag: lezerTags.strong, fontWeight: '700' },
  { tag: lezerTags.emphasis, fontStyle: 'italic' },
  { tag: lezerTags.strikethrough, textDecoration: 'line-through', color: 'var(--text-muted)' },
  { tag: highlightTag, backgroundColor: 'var(--highlight-bg)', borderRadius: '3px' },
  { tag: lezerTags.link, color: 'var(--accent)', textDecoration: 'underline' },
  { tag: lezerTags.url, color: 'var(--text-muted)' },
  { tag: lezerTags.monospace, fontFamily: 'var(--font-mono)' },
  { tag: lezerTags.quote, color: 'var(--text-secondary)' },
  { tag: lezerTags.processingInstruction, color: 'var(--text-muted)' },
]);

interface FindSpec {
  query: string;
  caseSensitive: boolean;
  activeIndex: number;
}

const setFindEffect = StateEffect.define<FindSpec>();

function computeFindMatches(
  docText: string,
  query: string,
  caseSensitive: boolean,
): Array<{ from: number; to: number }> {
  if (!query) return [];
  const haystack = caseSensitive ? docText : docText.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: Array<{ from: number; to: number }> = [];
  let pos = haystack.indexOf(needle);
  while (pos !== -1) {
    matches.push({ from: pos, to: pos + needle.length });
    pos = haystack.indexOf(needle, pos + needle.length);
  }
  return matches;
}

interface FindFieldState {
  spec: FindSpec;
  matches: Array<{ from: number; to: number }>;
  decorations: DecorationSet;
}

function buildFindDecorations(
  matches: Array<{ from: number; to: number }>,
  activeIndex: number,
): DecorationSet {
  if (matches.length === 0) return Decoration.none;
  const decos: Range<Decoration>[] = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    decos.push(
      Decoration.mark({
        class: i === activeIndex ? 'cm-find-match cm-find-match-active' : 'cm-find-match',
      }).range(m.from, m.to),
    );
  }
  return Decoration.set(decos, true);
}

const findHighlightField = StateField.define<FindFieldState>({
  create() {
    return {
      spec: { query: '', caseSensitive: false, activeIndex: -1 },
      matches: [],
      decorations: Decoration.none,
    };
  },
  update(value, tr) {
    let nextSpec = value.spec;
    let specChanged = false;
    for (const eff of tr.effects) {
      if (eff.is(setFindEffect)) {
        nextSpec = eff.value;
        specChanged = true;
      }
    }
    if (!specChanged && !tr.docChanged) return value;
    if (!nextSpec.query) {
      return {
        spec: { query: '', caseSensitive: nextSpec.caseSensitive, activeIndex: -1 },
        matches: [],
        decorations: Decoration.none,
      };
    }
    const matches = computeFindMatches(tr.state.doc.toString(), nextSpec.query, nextSpec.caseSensitive);
    const activeIndex =
      matches.length === 0
        ? -1
        : ((nextSpec.activeIndex % matches.length) + matches.length) % matches.length;
    return {
      spec: { ...nextSpec, activeIndex },
      matches,
      decorations: buildFindDecorations(matches, activeIndex),
    };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.decorations),
});

const setSearchHighlightsEffect = StateEffect.define<string[]>();

interface SearchHighlightFieldState {
  terms: string[];
  matches: Array<{ from: number; to: number }>;
  decorations: DecorationSet;
}

function buildSearchDecorations(matches: Array<{ from: number; to: number }>): DecorationSet {
  if (matches.length === 0) return Decoration.none;
  const decos: Range<Decoration>[] = [];
  for (const m of matches) {
    decos.push(Decoration.mark({ class: 'cm-search-match' }).range(m.from, m.to));
  }
  return Decoration.set(decos, true);
}

const searchHighlightField = StateField.define<SearchHighlightFieldState>({
  create() {
    return { terms: [], matches: [], decorations: Decoration.none };
  },
  update(value, tr) {
    let nextTerms = value.terms;
    let termsChanged = false;
    for (const eff of tr.effects) {
      if (eff.is(setSearchHighlightsEffect)) {
        nextTerms = eff.value;
        termsChanged = true;
      }
    }
    if (!termsChanged && !tr.docChanged) return value;
    if (nextTerms.length === 0) {
      return { terms: [], matches: [], decorations: Decoration.none };
    }
    const matches = findDocumentSearchRanges(tr.state.doc.toString(), nextTerms);
    return {
      terms: nextTerms,
      matches,
      decorations: buildSearchDecorations(matches),
    };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.decorations),
});

export interface BearEditorOptions {
  parent: HTMLElement;
  doc: string;
  liveMode: boolean;
  placeholder?: string;
  onChange: (value: string) => void;
  onTagClick?: (tag: string) => void;
  onWikilinkClick?: (target: string) => void;
  resolveImageUrl?: (src: string) => Promise<string | null>;
}

export class BearEditor {
  private view: EditorView;
  private modeCompartment = new Compartment();
  private blockLiveField: ReturnType<typeof createBlockLiveField>;
  private suppressChange = false;

  constructor(options: BearEditorOptions) {
    this.blockLiveField = createBlockLiveField(options.resolveImageUrl);
    const modeExtension = options.liveMode
      ? [livePreviewPlugin, this.blockLiveField, EditorView.editorAttributes.of({ class: 'cm-bear-live' })]
      : [EditorView.editorAttributes.of({ class: 'cm-bear-source' })];

    const fmMatch = options.doc.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
    const initialAnchor = fmMatch ? fmMatch[0].length : 0;

    this.view = new EditorView({
      parent: options.parent,
      state: EditorState.create({
        doc: options.doc,
        selection: { anchor: initialAnchor },
        extensions: [
          history(),
          orderedListExtension(),
          keymap.of([
            { key: 'Mod-Shift-h', run: toggleInlineWrap('==') },
            { key: 'Mod-Shift-x', run: toggleInlineWrap('~~') },
            indentWithTab,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          markdown({
            addKeymap: false,
            codeLanguages: resolveCodeLanguage,
            extensions: [GFM, HighlightExtension],
          }),
          syntaxHighlighting(rawHighlightStyle),
          syntaxHighlighting(codeHighlightStyle),
          searchHighlightField,
          findHighlightField,
          EditorView.lineWrapping,
          ...(options.placeholder ? [placeholder(options.placeholder)] : []),
          this.modeCompartment.of(modeExtension),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !this.suppressChange) {
              options.onChange(update.state.doc.toString());
            }
          }),
          EditorView.domEventHandlers({
            click(event, view) {
              const target = event.target as HTMLElement | null;
              if (!target) return false;

              // Click on inline footnote reference [^id] jumps to its definition
              const fnEl = target.closest<HTMLElement>('.cm-bear-fn-ref[data-fn-ref]');
              if (fnEl) {
                const fnId = fnEl.dataset.fnRef!;
                const docText = view.state.doc.toString();
                const escaped = fnId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const defMatch = docText.match(new RegExp(`^\\[\\^${escaped}\\]:`, 'm'));
                if (defMatch && defMatch.index !== undefined) {
                  event.preventDefault();
                  view.dispatch({
                    selection: { anchor: defMatch.index },
                    effects: EditorView.scrollIntoView(defMatch.index, { y: 'center' }),
                  });
                  view.focus();
                  return true;
                }
              }

              // Click on [[wikilink]] opens the linked note
              const wikiEl = target.closest<HTMLElement>('.cm-bear-wikilink[data-wikilink-target]');
              if (wikiEl && options.onWikilinkClick) {
                event.preventDefault();
                options.onWikilinkClick(wikiEl.dataset.wikilinkTarget!);
                return true;
              }

              // Cmd/Ctrl+Click on a Markdown link opens it in a new tab
              const linkEl = target.closest<HTMLElement>('.cm-bear-link[data-href]');
              if (linkEl && (event.metaKey || event.ctrlKey)) {
                const href = linkEl.dataset.href;
                if (href && /^https?:\/\//i.test(href)) {
                  event.preventDefault();
                  void openExternalUrl(href);
                  return true;
                }
              }

              // Cmd/Ctrl+Click on an inline #tag filters the sidebar
              const tagEl = target.closest<HTMLElement>('.cm-bear-tag[data-bear-tag]');
              if (tagEl && (event.metaKey || event.ctrlKey) && options.onTagClick) {
                event.preventDefault();
                options.onTagClick(tagEl.dataset.bearTag!);
                return true;
              }
              return false;
            },
          }),
        ],
      }),
    });
  }

  setDoc(doc: string): void {
    const current = this.view.state.doc.toString();
    if (current === doc) return;
    this.suppressChange = true;
    try {
      this.view.dispatch({
        changes: { from: 0, to: current.length, insert: doc },
      });
    } finally {
      this.suppressChange = false;
    }
  }

  setLiveMode(liveMode: boolean): void {
    const modeExtension = liveMode
      ? [livePreviewPlugin, this.blockLiveField, EditorView.editorAttributes.of({ class: 'cm-bear-live' })]
      : [EditorView.editorAttributes.of({ class: 'cm-bear-source' })];
    this.view.dispatch({
      effects: this.modeCompartment.reconfigure(modeExtension),
    });
  }

  refreshTheme(): void {
    this.view.dispatch({
      effects: refreshMermaidEffect.of(),
    });
  }

  requestMeasure(): void {
    this.view.requestMeasure();
  }

  setFind(
    query: string,
    caseSensitive: boolean,
    activeIndex = 0,
    scroll = true,
  ): { count: number; activeIndex: number } {
    this.view.dispatch({
      effects: setFindEffect.of({ query, caseSensitive, activeIndex }),
    });
    const st = this.view.state.field(findHighlightField);
    const activeIdx = st.spec.activeIndex;
    if (scroll && activeIdx >= 0 && st.matches[activeIdx]) {
      const m = st.matches[activeIdx];
      this.view.dispatch({
        effects: EditorView.scrollIntoView(EditorSelection.range(m.from, m.to), { y: 'center' }),
      });
    }
    return { count: st.matches.length, activeIndex: activeIdx };
  }

  findStep(delta: 1 | -1): { count: number; activeIndex: number } {
    const prev = this.view.state.field(findHighlightField);
    if (!prev.spec.query || prev.matches.length === 0) {
      return { count: 0, activeIndex: -1 };
    }
    const nextIdx = (prev.spec.activeIndex + delta + prev.matches.length) % prev.matches.length;
    return this.setFind(prev.spec.query, prev.spec.caseSensitive, nextIdx, true);
  }

  clearFind(): void {
    const prev = this.view.state.field(findHighlightField);
    if (!prev.spec.query) return;
    this.view.dispatch({
      effects: setFindEffect.of({ query: '', caseSensitive: prev.spec.caseSensitive, activeIndex: -1 }),
    });
  }

  setSearchHighlights(terms: string[], scrollToFirst = false): number {
    this.view.dispatch({
      effects: setSearchHighlightsEffect.of(terms),
    });
    const st = this.view.state.field(searchHighlightField);
    if (scrollToFirst && st.matches.length > 0) {
      const m = st.matches[0];
      this.view.dispatch({
        effects: EditorView.scrollIntoView(EditorSelection.range(m.from, m.to), { y: 'center' }),
      });
    }
    return st.matches.length;
  }

  clearSearchHighlights(): void {
    const prev = this.view.state.field(searchHighlightField);
    if (prev.terms.length === 0) return;
    this.view.dispatch({
      effects: setSearchHighlightsEffect.of([]),
    });
  }

  getSelectedText(): string {
    const main = this.view.state.selection.main;
    if (main.empty) return '';
    return this.view.state.sliceDoc(main.from, main.to);
  }

  hasFocus(): boolean {
    return this.view.hasFocus;
  }

  insertPlainText(text: string): void {
    const normalized = text.replace(/\r\n?/g, '\n');
    const tr = this.view.state.update(this.view.state.replaceSelection(normalized), {
      scrollIntoView: true,
      userEvent: 'input.paste',
    });
    this.view.dispatch(tr);
    this.view.focus();
  }

  scrollToLine(lineNumber: number): void {
    const clamped = Math.min(Math.max(1, lineNumber), this.view.state.doc.lines);
    const line = this.view.state.doc.line(clamped);
    this.view.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
    });
    this.view.focus();
  }

  focus(): void {
    this.view.focus();
  }

  destroy(): void {
    this.view.destroy();
  }
}
