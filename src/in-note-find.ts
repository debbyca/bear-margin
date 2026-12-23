import type { BearEditor } from './bear-editor';
import { findDocumentSearchRanges } from './search';

export interface InNoteFindControllerOptions {
  getEditor: () => BearEditor | null;
  getReadPreviewEl: () => HTMLElement | null;
  isReadMode: () => boolean;
  onExpandReadSectionForElement?: (el: HTMLElement) => void;
}

interface ReadMatchRange {
  range: Range;
  node: Text;
}

const HIGHLIGHT_ALL = 'in-note-find';
const HIGHLIGHT_ACTIVE = 'in-note-find-active';
const HIGHLIGHT_GLOBAL_SEARCH = 'global-search';

function supportsCustomHighlights(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    'highlights' in CSS &&
    typeof Highlight !== 'undefined'
  );
}

/**
 * Manages the floating Cmd/Ctrl+F in-note find bar across BearEditor (Live/Source)
 * and Read mode (using CSS Custom Highlight API with <mark> fallback).
 */
export class InNoteFindController {
  private opts: InNoteFindControllerOptions;
  private isOpen = false;
  private query = '';
  private caseSensitive = false;
  private matchCount = 0;
  private activeIndex = -1;
  private readMatches: ReadMatchRange[] = [];
  private fallbackMarks: HTMLElement[] = [];
  private globalSearchTerms: string[] = [];
  private globalFallbackMarks: HTMLElement[] = [];
  private pendingScrollGlobal = false;

  constructor(opts: InNoteFindControllerOptions) {
    this.opts = opts;
  }

  get open(): boolean {
    return this.isOpen;
  }

  openFind(): void {
    const bar = document.getElementById('in-note-find-bar');
    if (!bar) return;

    // Prefill with current selection if single-line and non-empty
    let selected = '';
    if (this.opts.isReadMode()) {
      selected = window.getSelection()?.toString() ?? '';
    } else {
      selected = this.opts.getEditor()?.getSelectedText() ?? '';
    }
    selected = selected.trim();
    if (selected && !selected.includes('\n') && selected.length <= 120) {
      this.query = selected;
    }

    this.isOpen = true;
    bar.hidden = false;
    this.clearGlobalHighlights();

    const input = document.getElementById('in-note-find-input') as HTMLInputElement | null;
    if (input) {
      input.value = this.query;
      input.focus();
      input.select();
    }
    this.syncControlsUi();
    this.runSearch(true);
  }

  closeFind(restoreEditorFocus = true): void {
    this.isOpen = false;
    const bar = document.getElementById('in-note-find-bar');
    if (bar) bar.hidden = true;
    this.clearHighlights();
    this.matchCount = 0;
    this.activeIndex = -1;
    this.syncControlsUi();
    if (restoreEditorFocus && !this.opts.isReadMode()) {
      this.opts.getEditor()?.focus();
    }
    if (this.globalSearchTerms.length > 0) {
      this.applyGlobalSearchHighlights(false);
    }
  }

  /**
   * Highlight global search terms (from the note list search box) inside the
   * currently open note in Live, Source, and Read modes.
   */
  setGlobalSearchTerms(terms: string[], scrollToFirst = false): void {
    this.globalSearchTerms = terms.filter((t) => t.length > 0);
    this.pendingScrollGlobal = scrollToFirst && this.globalSearchTerms.length > 0;
    if (this.isOpen) {
      // In-note Cmd+F bar owns highlights while open
      return;
    }
    this.applyGlobalSearchHighlights(scrollToFirst);
  }

  step(delta: 1 | -1): void {
    if (!this.isOpen) {
      this.openFind();
      return;
    }
    if (!this.query) return;

    if (this.opts.isReadMode()) {
      if (this.matchCount === 0) return;
      this.activeIndex = (this.activeIndex + delta + this.matchCount) % this.matchCount;
      this.applyReadActiveHighlight(true);
      this.syncControlsUi();
      return;
    }

    const editor = this.opts.getEditor();
    if (!editor) return;
    const res = editor.findStep(delta);
    this.matchCount = res.count;
    this.activeIndex = res.activeIndex;
    this.syncControlsUi();
  }

  /**
   * Call after mounting a new note or switching editor mode so an open find bar
   * re-binds its DOM listeners and re-highlights matches.
   */
  bindDomAndRefresh(): void {
    const bar = document.getElementById('in-note-find-bar');
    if (!bar) return;

    const input = document.getElementById('in-note-find-input') as HTMLInputElement | null;
    const caseBtn = document.getElementById('in-note-find-case') as HTMLButtonElement | null;
    const prevBtn = document.getElementById('in-note-find-prev') as HTMLButtonElement | null;
    const nextBtn = document.getElementById('in-note-find-next') as HTMLButtonElement | null;
    const closeBtn = document.getElementById('in-note-find-close') as HTMLButtonElement | null;

    input?.addEventListener('input', () => {
      this.query = input.value;
      this.runSearch(true);
    });

    input?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.step(e.shiftKey ? -1 : 1);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.closeFind(true);
      }
    });

    caseBtn?.addEventListener('click', () => {
      this.caseSensitive = !this.caseSensitive;
      this.runSearch(true);
      input?.focus();
    });

    prevBtn?.addEventListener('click', () => {
      this.step(-1);
    });

    nextBtn?.addEventListener('click', () => {
      this.step(1);
    });

    closeBtn?.addEventListener('click', () => {
      this.closeFind(true);
    });

    if (this.isOpen) {
      bar.hidden = false;
      if (input) input.value = this.query;
      this.runSearch(false);
    } else {
      bar.hidden = true;
      this.clearHighlights();
      if (this.globalSearchTerms.length > 0) {
        if (!this.opts.isReadMode()) {
          const shouldScroll = this.pendingScrollGlobal;
          this.pendingScrollGlobal = false;
          this.applyGlobalSearchHighlights(shouldScroll);
        }
      } else {
        this.clearGlobalHighlights();
      }
    }
  }

  /**
   * Re-run highlights after Read preview DOM finishes async rendering.
   */
  refreshReadHighlightsIfOpen(): void {
    if (this.isOpen && this.opts.isReadMode()) {
      this.runSearch(false);
      return;
    }
    if (!this.isOpen && this.opts.isReadMode()) {
      if (this.globalSearchTerms.length > 0) {
        const shouldScroll = this.pendingScrollGlobal;
        this.pendingScrollGlobal = false;
        this.applyGlobalSearchHighlights(shouldScroll);
      } else {
        this.clearGlobalReadHighlights();
      }
    }
  }

  private clearHighlights(): void {
    this.opts.getEditor()?.clearFind();
    this.clearReadHighlights();
  }

  private clearGlobalHighlights(): void {
    this.opts.getEditor()?.clearSearchHighlights();
    this.clearGlobalReadHighlights();
  }

  private clearGlobalReadHighlights(): void {
    if (supportsCustomHighlights()) {
      CSS.highlights.delete(HIGHLIGHT_GLOBAL_SEARCH);
    }
    if (this.globalFallbackMarks.length > 0) {
      for (const mark of this.globalFallbackMarks) {
        if (!mark.isConnected) continue;
        const text = document.createTextNode(mark.textContent ?? '');
        mark.replaceWith(text);
      }
      this.globalFallbackMarks = [];
      this.opts.getReadPreviewEl()?.normalize();
    }
  }

  private applyGlobalSearchHighlights(scrollToFirst: boolean): void {
    if (this.globalSearchTerms.length === 0) {
      this.clearGlobalHighlights();
      return;
    }

    if (this.opts.isReadMode()) {
      this.opts.getEditor()?.clearSearchHighlights();
      this.applyGlobalReadHighlights(scrollToFirst);
      return;
    }

    this.clearGlobalReadHighlights();
    const editor = this.opts.getEditor();
    if (!editor) return;
    editor.setSearchHighlights(this.globalSearchTerms, scrollToFirst);
  }

  private applyGlobalReadHighlights(scrollToFirst: boolean): void {
    this.clearGlobalReadHighlights();
    const preview = this.opts.getReadPreviewEl();
    if (!preview || this.globalSearchTerms.length === 0) return;

    const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        const tag = parent.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || parent.closest('svg')) {
          return NodeFilter.FILTER_REJECT;
        }
        return node.nodeValue && node.nodeValue.length > 0
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP;
      },
    });

    const textNodes: Text[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      textNodes.push(n as Text);
    }

    if (supportsCustomHighlights()) {
      const ranges: Range[] = [];
      let firstMatchNode: Text | null = null;
      let firstMatchRange: Range | null = null;
      for (const textNode of textNodes) {
        const raw = textNode.nodeValue ?? '';
        const hits = findDocumentSearchRanges(raw, this.globalSearchTerms);
        for (const hit of hits) {
          const range = new Range();
          range.setStart(textNode, hit.from);
          range.setEnd(textNode, hit.to);
          ranges.push(range);
          if (!firstMatchRange) {
            firstMatchRange = range;
            firstMatchNode = textNode;
          }
        }
      }
      if (ranges.length > 0) {
        const hl = new Highlight(...ranges);
        hl.priority = 0;
        CSS.highlights.set(HIGHLIGHT_GLOBAL_SEARCH, hl);

        if (scrollToFirst && firstMatchRange) {
          const parentEl = firstMatchNode?.parentElement;
          if (parentEl && this.opts.onExpandReadSectionForElement) {
            this.opts.onExpandReadSectionForElement(parentEl);
          }
          const scroller = preview.closest<HTMLElement>('.preview-pane');
          const rect = firstMatchRange.getBoundingClientRect();
          if (scroller && rect.height > 0) {
            const sRect = scroller.getBoundingClientRect();
            const targetTop =
              scroller.scrollTop + (rect.top - sRect.top) - sRect.height / 2 + rect.height / 2;
            scroller.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
          } else {
            parentEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        }
      }
      return;
    }

    // Fallback: wrap matched text in <mark> elements
    const marks: HTMLElement[] = [];
    for (const textNode of textNodes) {
      const raw = textNode.nodeValue ?? '';
      const hits = findDocumentSearchRanges(raw, this.globalSearchTerms);
      if (hits.length === 0) continue;

      const frag = document.createDocumentFragment();
      let last = 0;
      for (const hit of hits) {
        if (hit.from > last) frag.append(raw.slice(last, hit.from));
        const mark = document.createElement('mark');
        mark.className = 'global-search-mark';
        mark.textContent = raw.slice(hit.from, hit.to);
        frag.append(mark);
        marks.push(mark);
        last = hit.to;
      }
      if (last < raw.length) frag.append(raw.slice(last));
      textNode.replaceWith(frag);
    }

    this.globalFallbackMarks = marks;
    if (scrollToFirst && marks[0]) {
      this.opts.onExpandReadSectionForElement?.(marks[0]);
      marks[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  private clearReadHighlights(): void {
    this.readMatches = [];
    if (supportsCustomHighlights()) {
      CSS.highlights.delete(HIGHLIGHT_ALL);
      CSS.highlights.delete(HIGHLIGHT_ACTIVE);
    }
    if (this.fallbackMarks.length > 0) {
      for (const mark of this.fallbackMarks) {
        if (!mark.isConnected) continue;
        const text = document.createTextNode(mark.textContent ?? '');
        mark.replaceWith(text);
      }
      this.fallbackMarks = [];
      this.opts.getReadPreviewEl()?.normalize();
    }
  }

  private runSearch(scrollToMatch: boolean): void {
    if (!this.isOpen || !this.query) {
      this.clearHighlights();
      this.matchCount = 0;
      this.activeIndex = -1;
      this.syncControlsUi();
      return;
    }

    if (this.opts.isReadMode()) {
      this.opts.getEditor()?.clearFind();
      this.runReadSearch(scrollToMatch);
      this.syncControlsUi();
      return;
    }

    this.clearReadHighlights();
    const editor = this.opts.getEditor();
    if (!editor) {
      this.matchCount = 0;
      this.activeIndex = -1;
      this.syncControlsUi();
      return;
    }
    const res = editor.setFind(this.query, this.caseSensitive, scrollToMatch ? 0 : Math.max(0, this.activeIndex), scrollToMatch);
    this.matchCount = res.count;
    this.activeIndex = res.activeIndex;
    this.syncControlsUi();
  }

  private runReadSearch(scrollToMatch: boolean): void {
    this.clearReadHighlights();
    const preview = this.opts.getReadPreviewEl();
    if (!preview || !this.query) {
      this.matchCount = 0;
      this.activeIndex = -1;
      return;
    }

    const needle = this.caseSensitive ? this.query : this.query.toLowerCase();
    const needleLen = needle.length;
    if (needleLen === 0) return;

    // Collect text nodes via TreeWalker (skipping hidden SVG/script/style)
    const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        const tag = parent.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || parent.closest('svg')) {
          return NodeFilter.FILTER_REJECT;
        }
        return node.nodeValue && node.nodeValue.length > 0
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP;
      },
    });

    const textNodes: Text[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      textNodes.push(n as Text);
    }

    if (supportsCustomHighlights()) {
      const matches: ReadMatchRange[] = [];
      for (const textNode of textNodes) {
        const raw = textNode.nodeValue ?? '';
        const haystack = this.caseSensitive ? raw : raw.toLowerCase();
        let pos = haystack.indexOf(needle);
        while (pos !== -1) {
          const range = new Range();
          range.setStart(textNode, pos);
          range.setEnd(textNode, pos + needleLen);
          matches.push({ range, node: textNode });
          pos = haystack.indexOf(needle, pos + needleLen);
        }
      }
      this.readMatches = matches;
      this.matchCount = matches.length;
      this.activeIndex = matches.length > 0 ? 0 : -1;
      if (matches.length > 0) {
        const allHighlight = new Highlight(...matches.map((m) => m.range));
        allHighlight.priority = 0;
        CSS.highlights.set(HIGHLIGHT_ALL, allHighlight);
        this.applyReadActiveHighlight(scrollToMatch);
      }
      return;
    }

    // Fallback: wrap matched text in <mark> elements
    const marks: HTMLElement[] = [];
    for (const textNode of textNodes) {
      const raw = textNode.nodeValue ?? '';
      const haystack = this.caseSensitive ? raw : raw.toLowerCase();
      let pos = haystack.indexOf(needle);
      if (pos === -1) continue;

      const frag = document.createDocumentFragment();
      let last = 0;
      while (pos !== -1) {
        if (pos > last) frag.append(raw.slice(last, pos));
        const mark = document.createElement('mark');
        mark.className = 'in-note-find-mark';
        mark.textContent = raw.slice(pos, pos + needleLen);
        frag.append(mark);
        marks.push(mark);
        last = pos + needleLen;
        pos = haystack.indexOf(needle, last);
      }
      if (last < raw.length) frag.append(raw.slice(last));
      textNode.replaceWith(frag);
    }

    this.fallbackMarks = marks;
    this.matchCount = marks.length;
    this.activeIndex = marks.length > 0 ? 0 : -1;
    if (marks.length > 0) {
      this.applyReadActiveHighlight(scrollToMatch);
    }
  }

  private applyReadActiveHighlight(scrollIntoView: boolean): void {
    if (this.activeIndex < 0 || this.activeIndex >= this.matchCount) return;

    if (supportsCustomHighlights()) {
      const item = this.readMatches[this.activeIndex];
      if (!item) return;
      const parentEl = item.node.parentElement;
      if (parentEl && this.opts.onExpandReadSectionForElement) {
        this.opts.onExpandReadSectionForElement(parentEl);
      }
      const activeHighlight = new Highlight(item.range);
      activeHighlight.priority = 1;
      CSS.highlights.set(HIGHLIGHT_ACTIVE, activeHighlight);

      if (scrollIntoView) {
        const scroller = this.opts.getReadPreviewEl()?.closest<HTMLElement>('.preview-pane');
        const rect = item.range.getBoundingClientRect();
        if (scroller && rect.height > 0) {
          const sRect = scroller.getBoundingClientRect();
          const targetTop = scroller.scrollTop + (rect.top - sRect.top) - sRect.height / 2 + rect.height / 2;
          scroller.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
        } else {
          parentEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
      return;
    }

    for (let i = 0; i < this.fallbackMarks.length; i++) {
      this.fallbackMarks[i].classList.toggle('active', i === this.activeIndex);
    }
    const activeEl = this.fallbackMarks[this.activeIndex];
    if (activeEl) {
      this.opts.onExpandReadSectionForElement?.(activeEl);
      if (scrollIntoView) {
        activeEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }

  private syncControlsUi(): void {
    const countEl = document.getElementById('in-note-find-count');
    const caseBtn = document.getElementById('in-note-find-case');
    const prevBtn = document.getElementById('in-note-find-prev') as HTMLButtonElement | null;
    const nextBtn = document.getElementById('in-note-find-next') as HTMLButtonElement | null;

    if (countEl) {
      if (!this.query) {
        countEl.textContent = '';
        countEl.dataset.empty = 'false';
      } else if (this.matchCount === 0) {
        countEl.textContent = 'No results';
        countEl.dataset.empty = 'true';
      } else {
        countEl.textContent = `${this.activeIndex + 1} / ${this.matchCount}`;
        countEl.dataset.empty = 'false';
      }
    }
    if (caseBtn) {
      caseBtn.setAttribute('aria-pressed', String(this.caseSensitive));
      caseBtn.classList.toggle('active', this.caseSensitive);
    }
    const hasMatches = this.matchCount > 0;
    if (prevBtn) prevBtn.disabled = !hasMatches;
    if (nextBtn) nextBtn.disabled = !hasMatches;
  }
}

export function buildInNoteFindBarHtml(): string {
  return `
    <div id="in-note-find-bar" class="in-note-find-bar" role="search" aria-label="Find in note" hidden>
      <div class="in-note-find-input-wrap">
        <svg class="in-note-find-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input
          id="in-note-find-input"
          class="in-note-find-input"
          type="search"
          placeholder="Find in note…"
          aria-label="Find in note"
          autocomplete="off"
          spellcheck="false"
        />
      </div>
      <span id="in-note-find-count" class="in-note-find-count" role="status" aria-live="polite"></span>
      <button type="button" id="in-note-find-case" class="icon-btn in-note-find-btn" title="Match Case" aria-label="Match case" aria-pressed="false">Aa</button>
      <button type="button" id="in-note-find-prev" class="icon-btn in-note-find-btn" title="Previous Match (Shift+Enter / Cmd+Shift+G)" aria-label="Previous match">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="18 15 12 9 6 15"/></svg>
      </button>
      <button type="button" id="in-note-find-next" class="icon-btn in-note-find-btn" title="Next Match (Enter / Cmd+G)" aria-label="Next match">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
      </button>
      <button type="button" id="in-note-find-close" class="icon-btn in-note-find-btn" title="Close (Escape)" aria-label="Close find bar">&times;</button>
    </div>
  `;
}
