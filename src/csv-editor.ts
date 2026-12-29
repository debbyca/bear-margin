import { formatFullDate, formatShortDate, parsePlainDate, todayPlainDate } from './plain-date';
import {
  colIndexToLetter,
  collectColumnOptions,
  computeColumnSummary,
  evaluateSheet,
  formatCellRef,
  formatNumber,
  inferColumnType,
  isIsoDateLiteral,
  matchesColumnFilter,
  parseCheckmarkValue,
  parseCsv,
  parseMultiChoices,
  remapFormulaRefs,
  serializeCsv,
  serializeMultiChoices,
  shiftFormulaRefs,
  type ColumnFilter,
  type ColumnMeta,
  type ColumnSummaryKind,
  type ColumnType,
  type EvaluatedCell,
  type FilterOperator,
  type SheetSchema,
} from './csv-formula';

export interface CsvEditorOptions {
  parent: HTMLElement;
  doc: string;
  fileKey: string;
  editable?: boolean;
  onChange: (serializedCsv: string) => void;
  onSelectionInfoChange?: (info: { rows: number; cols: number; formulas: number; selectionSummary?: string }) => void;
}

const SCHEMA_STORAGE_PREFIX = 'antler_csv_schema_v1:';
const ROW_HEIGHT = 36;
const VIRTUAL_OVERSCAN = 14;
const SEARCH_DEBOUNCE_MS = 120;

const PILL_PALETTE: Array<{ id: string; label: string; bg: string; fg: string }> = [
  { id: 'slate', label: 'Slate', bg: 'color-mix(in srgb, var(--text-secondary) 14%, transparent)', fg: 'var(--text-primary)' },
  { id: 'rose', label: 'Rose', bg: 'rgba(221, 76, 79, 0.14)', fg: '#c93c40' },
  { id: 'amber', label: 'Amber', bg: 'rgba(217, 138, 43, 0.15)', fg: '#a96214' },
  { id: 'sage', label: 'Sage', bg: 'rgba(64, 158, 104, 0.15)', fg: '#2b7a4b' },
  { id: 'sky', label: 'Sky', bg: 'rgba(56, 139, 212, 0.15)', fg: '#256ba8' },
  { id: 'violet', label: 'Violet', bg: 'rgba(136, 98, 214, 0.15)', fg: '#6b46b8' },
];

const COLUMN_TYPES: Array<{ id: ColumnType; label: string; icon: string }> = [
  { id: 'text', label: 'Text', icon: 'Aa' },
  { id: 'number', label: 'Number', icon: '#' },
  { id: 'checkmark', label: 'Checkmark', icon: '✓' },
  { id: 'date', label: 'Date', icon: '◷' },
  { id: 'single-select', label: 'Single Choice', icon: '▾' },
  { id: 'multi-select', label: 'Multiple Choices', icon: '☰' },
];

const SUMMARY_KINDS: Array<{ id: ColumnSummaryKind; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'sum', label: 'Sum' },
  { id: 'avg', label: 'Average' },
  { id: 'min', label: 'Min' },
  { id: 'max', label: 'Max' },
  { id: 'count', label: 'Count' },
  { id: 'checked', label: 'Checked' },
];

const FILTER_OPS_BY_TYPE: Record<ColumnType, Array<{ id: FilterOperator; label: string; needsValue: boolean }>> = {
  text: [
    { id: 'contains', label: 'contains', needsValue: true },
    { id: 'not-contains', label: 'does not contain', needsValue: true },
    { id: 'equals', label: 'is', needsValue: true },
    { id: 'not-equals', label: 'is not', needsValue: true },
    { id: 'empty', label: 'is empty', needsValue: false },
    { id: 'not-empty', label: 'is not empty', needsValue: false },
  ],
  number: [
    { id: 'equals', label: '=', needsValue: true },
    { id: 'not-equals', label: '≠', needsValue: true },
    { id: 'gt', label: '>', needsValue: true },
    { id: 'gte', label: '≥', needsValue: true },
    { id: 'lt', label: '<', needsValue: true },
    { id: 'lte', label: '≤', needsValue: true },
    { id: 'empty', label: 'is empty', needsValue: false },
    { id: 'not-empty', label: 'is not empty', needsValue: false },
  ],
  checkmark: [
    { id: 'checked', label: 'is checked', needsValue: false },
    { id: 'unchecked', label: 'is unchecked', needsValue: false },
  ],
  date: [
    { id: 'equals', label: 'is', needsValue: true },
    { id: 'before', label: 'before', needsValue: true },
    { id: 'after', label: 'after', needsValue: true },
    { id: 'empty', label: 'is empty', needsValue: false },
    { id: 'not-empty', label: 'is not empty', needsValue: false },
  ],
  'single-select': [
    { id: 'includes', label: 'is', needsValue: true },
    { id: 'not-includes', label: 'is not', needsValue: true },
    { id: 'empty', label: 'is empty', needsValue: false },
    { id: 'not-empty', label: 'is not empty', needsValue: false },
  ],
  'multi-select': [
    { id: 'includes', label: 'includes', needsValue: true },
    { id: 'not-includes', label: 'does not include', needsValue: true },
    { id: 'empty', label: 'is empty', needsValue: false },
    { id: 'not-empty', label: 'is not empty', needsValue: false },
  ],
};

function getFilterOpLabel(colType: ColumnType, op: FilterOperator): string {
  return FILTER_OPS_BY_TYPE[colType]?.find((o) => o.id === op)?.label ?? op;
}

function hashString(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function getPillStyle(option: string, customColorId?: string): { bg: string; fg: string } {
  if (customColorId) {
    const found = PILL_PALETTE.find((p) => p.id === customColorId);
    if (found) return { bg: found.bg, fg: found.fg };
  }
  const idx = hashString(option.toLowerCase()) % PILL_PALETTE.length;
  const p = PILL_PALETTE[idx];
  return { bg: p.bg, fg: p.fg };
}

function formatCalendarDate(iso: string, todayIso: string): { label: string; full: string; isToday: boolean } {
  const trimmed = iso.trim();
  const parts = parsePlainDate(trimmed);
  if (!parts) return { label: trimmed, full: trimmed, isToday: false };
  const todayParts = parsePlainDate(todayIso);
  const short = formatShortDate(trimmed);
  const isToday = trimmed === todayIso;
  const label = isToday
    ? `Today · ${short}`
    : todayParts && parts.year !== todayParts.year
      ? `${short}, ${parts.year}`
      : short;
  return { label, full: formatFullDate(trimmed), isToday };
}

function columnUsesBracketCheckmarks(rows: string[][], colIdx: number): boolean {
  for (let r = 1; r < rows.length; r++) {
    const v = (rows[r]?.[colIdx] ?? '').trim().toLowerCase();
    if (v === '[x]' || v === '[ ]') return true;
  }
  return false;
}

export class CsvEditor {
  private parent: HTMLElement;
  private fileKey: string;
  private editable: boolean;
  private onChange: (csv: string) => void;
  private onSelectionInfoChange?: CsvEditorOptions['onSelectionInfoChange'];

  private rows: string[][];
  private evaluated: EvaluatedCell[][];
  private schema: SheetSchema;
  private lastSerialized: string;

  private selectedRow = -1;
  private selectedCol = -1;
  private editingCell: { row: number; col: number } | null = null;
  private activePopover: HTMLElement | null = null;
  private filterQuery = '';
  private columnFilters: ColumnFilter[] = [];
  private activeSort: { colIdx: number; direction: 'asc' | 'desc' } | null = null;

  private dragState: { kind: 'row' | 'col'; fromIdx: number } | null = null;
  private rowDrag: {
    fromRow: number;
    startX: number;
    startY: number;
    active: boolean;
    destRow: number;
    insertAbove: boolean;
  } | null = null;
  private suppressNextRowClick = false;
  private fillDrag: {
    startRow: number;
    startCol: number;
    startVisIdx: number;
    targetVisIdx: number;
    targetCol: number;
    axis: 'vertical' | 'horizontal';
  } | null = null;

  // Performance caches & virtual scroll state
  private inferredTypesCache: ColumnType[] | null = null;
  private bracketCheckCache: boolean[] | null = null;
  private visibleRowIndices: number[] = [];
  private renderedStart = -1;
  private renderedEnd = -1;
  private scrollRafId: number | null = null;
  private searchDebounceTimer: number | null = null;

  private cellRefBadgeEl!: HTMLElement;
  private formulaInputEl!: HTMLInputElement;
  private filterBtnEl!: HTMLButtonElement;
  private wrapBtnEl!: HTMLButtonElement;
  private activeBarEl!: HTMLElement;
  private tableHostEl!: HTMLElement;
  private tbodyEl: HTMLTableSectionElement | null = null;
  private tfootEl: HTMLTableSectionElement | null = null;

  private boundDocMouseDown: (e: MouseEvent) => void;
  private boundDocMouseMove: (e: MouseEvent) => void;
  private boundDocMouseUp: () => void;
  private boundDocKeyDown: (e: KeyboardEvent) => void;

  constructor(options: CsvEditorOptions) {
    this.parent = options.parent;
    this.fileKey = options.fileKey;
    this.editable = options.editable !== false;
    this.onChange = options.onChange;
    this.onSelectionInfoChange = options.onSelectionInfoChange;

    this.rows = parseCsv(options.doc);
    if (this.rows.length < 2) {
      const cols = Math.max(1, this.rows[0]?.length ?? 1);
      while (this.rows.length < 2) {
        this.rows.push(Array.from({ length: cols }, () => ''));
      }
    }
    this.lastSerialized = options.doc;
    this.schema = this.loadSchema();
    this.evaluated = evaluateSheet(this.rows);

    this.boundDocMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (this.activePopover && target && !this.activePopover.contains(target)) {
        this.closePopover();
      }
      // Clear cell selection when clicking outside the spreadsheet editor (excluding popovers)
      if (
        this.selectedRow >= 0 &&
        target &&
        !this.parent.contains(target) &&
        !(this.activePopover && this.activePopover.contains(target))
      ) {
        this.clearSelection();
      }
    };
    this.boundDocMouseMove = (e: MouseEvent) => {
      if (this.fillDrag) {
        this.handleFillDragMove(e);
      } else if (this.rowDrag) {
        this.handleRowDragMove(e);
      }
    };
    this.boundDocMouseUp = () => {
      if (this.fillDrag) {
        this.finishFillDrag();
      } else if (this.rowDrag) {
        this.finishRowDrag();
      }
    };
    this.boundDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && this.fillDrag) {
        this.cancelFillDrag();
      } else if (e.key === 'Escape' && this.rowDrag) {
        this.cancelRowDrag();
      } else if (e.key === 'Escape' && this.activePopover) {
        this.closePopover();
      }
    };

    document.addEventListener('mousedown', this.boundDocMouseDown);
    document.addEventListener('mousemove', this.boundDocMouseMove);
    document.addEventListener('mouseup', this.boundDocMouseUp);
    document.addEventListener('keydown', this.boundDocKeyDown);

    this.buildShell();
    this.renderTable();
    this.syncFormulaBar();
    this.emitSelectionInfo();
  }

  public setDoc(doc: string): void {
    if (doc === this.lastSerialized) return;
    this.lastSerialized = doc;
    this.rows = parseCsv(doc);
    if (this.rows.length < 1) this.rows = [['']];
    this.invalidateColumnCaches();
    this.evaluated = evaluateSheet(this.rows);
    this.clampSelection();
    this.editingCell = null;
    this.closePopover();
    this.renderTable();
    this.syncFormulaBar();
    this.emitSelectionInfo();
  }

  public destroy(): void {
    if (this.scrollRafId !== null) {
      cancelAnimationFrame(this.scrollRafId);
      this.scrollRafId = null;
    }
    if (this.searchDebounceTimer !== null) {
      window.clearTimeout(this.searchDebounceTimer);
      this.searchDebounceTimer = null;
    }
    this.cancelFillDrag();
    this.cancelRowDrag();
    this.closePopover();
    document.removeEventListener('mousedown', this.boundDocMouseDown);
    document.removeEventListener('mousemove', this.boundDocMouseMove);
    document.removeEventListener('mouseup', this.boundDocMouseUp);
    document.removeEventListener('keydown', this.boundDocKeyDown);
    this.parent.innerHTML = '';
  }

  // -------------------------------------------------------------------------
  // Local Schema Persistence (zero pollution in .csv file)
  // -------------------------------------------------------------------------

  private loadSchema(): SheetSchema {
    try {
      const raw = localStorage.getItem(SCHEMA_STORAGE_PREFIX + this.fileKey);
      if (raw) {
        const parsed = JSON.parse(raw) as SheetSchema;
        if (parsed && typeof parsed === 'object' && parsed.columns) {
          return parsed;
        }
      }
    } catch {
      // ignore storage errors
    }
    return { columns: {} };
  }

  private saveSchema(): void {
    try {
      localStorage.setItem(SCHEMA_STORAGE_PREFIX + this.fileKey, JSON.stringify(this.schema));
    } catch {
      // ignore
    }
  }

  private getColMeta(colIdx: number): ColumnMeta {
    return this.schema.columns[String(colIdx)] ?? {};
  }

  private setColMeta(colIdx: number, patch: Partial<ColumnMeta>): void {
    const key = String(colIdx);
    this.schema.columns[key] = { ...this.getColMeta(colIdx), ...patch };
    this.saveSchema();
  }

  private invalidateColumnCaches(): void {
    this.inferredTypesCache = null;
    this.bracketCheckCache = null;
  }

  private ensureColumnCaches(): void {
    const numCols = this.rows[0]?.length ?? 0;
    if (!this.inferredTypesCache || this.inferredTypesCache.length !== numCols) {
      this.inferredTypesCache = Array.from({ length: numCols }, (_, c) => inferColumnType(this.rows, c));
    }
    if (!this.bracketCheckCache || this.bracketCheckCache.length !== numCols) {
      this.bracketCheckCache = Array.from({ length: numCols }, (_, c) => columnUsesBracketCheckmarks(this.rows, c));
    }
  }

  private getEffectiveColumnType(colIdx: number): ColumnType {
    const explicit = this.getColMeta(colIdx).type;
    if (explicit) return explicit;
    this.ensureColumnCaches();
    return this.inferredTypesCache?.[colIdx] ?? 'text';
  }

  private usesBracketCheckmarks(colIdx: number): boolean {
    this.ensureColumnCaches();
    return this.bracketCheckCache?.[colIdx] ?? false;
  }

  private shiftSchemaColumns(fromIdx: number, delta: 1 | -1): void {
    const next: Record<string, ColumnMeta> = {};
    for (const [k, meta] of Object.entries(this.schema.columns)) {
      const idx = Number(k);
      if (!Number.isInteger(idx)) continue;
      if (delta === -1 && idx === fromIdx) continue;
      const newIdx = idx >= fromIdx ? idx + delta : idx;
      if (newIdx >= 0) next[String(newIdx)] = meta;
    }
    this.schema.columns = next;
    this.saveSchema();
  }

  // -------------------------------------------------------------------------
  // Shell & Formula Bar
  // -------------------------------------------------------------------------

  private buildShell(): void {
    this.parent.innerHTML = '';

    const root = document.createElement('div');
    root.className = 'csv-root';

    // Minimal Bear-style toolbar / formula bar
    const bar = document.createElement('div');
    bar.className = 'csv-toolbar';

    const formulaGroup = document.createElement('div');
    formulaGroup.className = 'csv-formula-group';

    const refBadge = document.createElement('span');
    refBadge.className = 'csv-cell-ref';
    refBadge.textContent = 'A2';
    this.cellRefBadgeEl = refBadge;

    const fxIcon = document.createElement('span');
    fxIcon.className = 'csv-fx-label';
    fxIcon.textContent = 'fx';
    fxIcon.title = 'Enter a value or formula starting with = (e.g. =SUM(B2:B10))';

    const formulaInput = document.createElement('input');
    formulaInput.type = 'text';
    formulaInput.className = 'csv-formula-input';
    formulaInput.placeholder = 'Value or formula (=SUM(B2:B10), =A2*B2…)';
    formulaInput.disabled = !this.editable;
    formulaInput.setAttribute('aria-label', 'Cell value or formula');
    this.formulaInputEl = formulaInput;

    formulaInput.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (this.selectedRow < 0 || this.selectedCol < 0) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        this.commitCellValue(this.selectedRow, this.selectedCol, formulaInput.value);
        this.moveSelection(1, 0);
        formulaInput.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.syncFormulaBar();
        formulaInput.blur();
      }
    });
    formulaInput.addEventListener('blur', () => {
      if (this.selectedRow < 0 || this.selectedCol < 0) return;
      const currentRaw = this.rows[this.selectedRow]?.[this.selectedCol] ?? '';
      if (formulaInput.value !== currentRaw) {
        this.commitCellValue(this.selectedRow, this.selectedCol, formulaInput.value);
      }
    });

    formulaGroup.append(refBadge, fxIcon, formulaInput);

    // Subtle right-side controls
    const actions = document.createElement('div');
    actions.className = 'csv-toolbar-actions';

    const filterInput = document.createElement('input');
    filterInput.type = 'search';
    filterInput.className = 'csv-filter-input';
    filterInput.placeholder = 'Search…';
    filterInput.setAttribute('aria-label', 'Search rows');
    filterInput.addEventListener('input', () => {
      const next = filterInput.value.trim().toLowerCase();
      if (this.searchDebounceTimer !== null) {
        window.clearTimeout(this.searchDebounceTimer);
        this.searchDebounceTimer = null;
      }
      if (!next) {
        this.filterQuery = '';
        this.renderTable();
      } else {
        this.searchDebounceTimer = window.setTimeout(() => {
          this.searchDebounceTimer = null;
          this.filterQuery = next;
          this.renderTable();
        }, SEARCH_DEBOUNCE_MS);
      }
    });

    const filterBtn = document.createElement('button');
    filterBtn.type = 'button';
    filterBtn.className = 'csv-tool-btn';
    filterBtn.textContent = 'Filter';
    filterBtn.title = 'Add a column filter';
    filterBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openFilterBuilderPopover(filterBtn, Math.max(0, this.selectedCol));
    });
    this.filterBtnEl = filterBtn;

    const wrapBtn = document.createElement('button');
    wrapBtn.type = 'button';
    wrapBtn.className = `csv-tool-btn ${this.schema.wrap ? 'is-active' : ''}`;
    wrapBtn.textContent = 'Wrap';
    wrapBtn.title = 'Toggle word wrap in cells';
    wrapBtn.setAttribute('aria-pressed', String(Boolean(this.schema.wrap)));
    wrapBtn.addEventListener('click', () => {
      this.schema.wrap = !this.schema.wrap;
      this.saveSchema();
      wrapBtn.classList.toggle('is-active', Boolean(this.schema.wrap));
      wrapBtn.setAttribute('aria-pressed', String(Boolean(this.schema.wrap)));
      this.renderTable();
    });
    this.wrapBtnEl = wrapBtn;

    const addRowBtn = document.createElement('button');
    addRowBtn.type = 'button';
    addRowBtn.className = 'csv-tool-btn';
    addRowBtn.textContent = '+ Row';
    addRowBtn.title = 'Add a new row at the bottom';
    addRowBtn.disabled = !this.editable;
    addRowBtn.addEventListener('click', () => this.insertRow(this.rows.length));

    const addColBtn = document.createElement('button');
    addColBtn.type = 'button';
    addColBtn.className = 'csv-tool-btn';
    addColBtn.textContent = '+ Col';
    addColBtn.title = 'Add a new column';
    addColBtn.disabled = !this.editable;
    addColBtn.addEventListener('click', () => this.insertColumn(this.rows[0]?.length ?? 0));

    const helpBtn = document.createElement('button');
    helpBtn.type = 'button';
    helpBtn.className = 'csv-tool-btn csv-help-btn';
    helpBtn.textContent = 'ƒ';
    helpBtn.title = 'Formula reference';
    helpBtn.setAttribute('aria-label', 'Formula reference');
    helpBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openFormulaHelpPopover(helpBtn);
    });

    actions.append(filterInput, filterBtn, wrapBtn, addRowBtn, addColBtn, helpBtn);
    bar.append(formulaGroup, actions);

    // Subtle active filter / sort pill strip (hidden when inactive)
    const activeBar = document.createElement('div');
    activeBar.className = 'csv-active-bar';
    activeBar.hidden = true;
    this.activeBarEl = activeBar;

    // Scrollable table host
    const tableHost = document.createElement('div');
    tableHost.className = 'csv-table-host';
    tableHost.tabIndex = 0;
    this.tableHostEl = tableHost;

    tableHost.addEventListener('keydown', (e) => this.handleGridKeyDown(e));
    this.bindTableDelegation(tableHost);

    root.append(bar, activeBar, tableHost);
    this.parent.append(root);
  }

  // -------------------------------------------------------------------------
  // Event Delegation & Virtual Scroll Listener (O(1) listeners)
  // -------------------------------------------------------------------------

  private bindTableDelegation(host: HTMLElement): void {
    host.addEventListener(
      'scroll',
      () => {
        if (this.scrollRafId !== null) return;
        this.scrollRafId = requestAnimationFrame(() => {
          this.scrollRafId = null;
          this.renderVirtualBody(false);
        });
      },
      { passive: true },
    );

    host.addEventListener('mousedown', (e) => {
      if (!this.editable || e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.closest('.csv-inline-input')) return;

      if (target.classList.contains('csv-fill-handle')) {
        e.preventDefault();
        e.stopPropagation();
        this.startFillDrag(this.selectedRow, this.selectedCol);
        return;
      }

      // Pointer-based row drag (reliable in macOS WKWebView & browsers)
      const gutterTd = target.closest<HTMLElement>('td.csv-row-num-cell.is-draggable-row[data-row]');
      if (gutterTd && !this.editingCell) {
        e.preventDefault();
        const r = Number(gutterTd.dataset.row);
        this.rowDrag = {
          fromRow: r,
          startX: e.clientX,
          startY: e.clientY,
          active: false,
          destRow: r,
          insertAbove: true,
        };
      }
    });

    host.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;

      // Never intercept clicks inside an active inline editor input
      if (target.closest('.csv-inline-input')) return;

      if (target.classList.contains('csv-fill-handle')) {
        e.stopPropagation();
        return;
      }

      // Checkbox clicks are handled by change listener
      if (target.classList.contains('csv-checkbox')) {
        e.stopPropagation();
        return;
      }

      // Header type / menu buttons
      const typeOrMenuBtn = target.closest<HTMLElement>('.csv-col-type-btn, .csv-col-menu-btn');
      if (typeOrMenuBtn) {
        e.stopPropagation();
        const th = typeOrMenuBtn.closest<HTMLElement>('th.csv-header-cell');
        if (th) this.openColumnMenuPopover(th, Number(th.dataset.col));
        return;
      }

      // Header sort button
      const sortBtn = target.closest<HTMLElement>('.csv-col-sort-btn');
      if (sortBtn) {
        e.stopPropagation();
        const th = sortBtn.closest<HTMLElement>('th.csv-header-cell');
        if (th) this.toggleColumnSort(Number(th.dataset.col));
        return;
      }

      // Summary footer button
      const summaryBtn = target.closest<HTMLElement>('.csv-summary-btn');
      if (summaryBtn) {
        e.stopPropagation();
        const td = summaryBtn.closest<HTMLElement>('td.csv-summary-cell');
        if (td) this.openSummaryMenuPopover(td, Number(td.dataset.col));
        return;
      }

      // "+ New row" ghost row button
      if (target.closest('.csv-add-row-btn')) {
        this.insertRow(this.rows.length);
        return;
      }

      // Row number gutter -> row menu (unless we just finished dragging a row)
      const gutterTd = target.closest<HTMLElement>('td.csv-row-num-cell[data-row]');
      if (gutterTd && this.editable) {
        e.stopPropagation();
        if (this.suppressNextRowClick) {
          this.suppressNextRowClick = false;
          return;
        }
        this.openRowMenuPopover(gutterTd, Number(gutterTd.dataset.row));
        return;
      }

      // Header cell select
      const headerCell = target.closest<HTMLElement>('th.csv-header-cell[data-col]');
      if (headerCell) {
        this.selectCell(0, Number(headerCell.dataset.col), true);
        return;
      }

      // Data cell click
      const cell = target.closest<HTMLElement>('td.csv-cell[data-row][data-col]');
      if (cell) {
        const r = Number(cell.dataset.row);
        const c = Number(cell.dataset.col);
        this.selectCell(r, c, true);
        if (!this.editable) return;
        const evalCell = this.evaluated[r]?.[c];
        const colType = this.getEffectiveColumnType(c);
        if (colType === 'single-select' && !evalCell?.isFormula) {
          e.stopPropagation();
          this.openSingleSelectPopover(cell, r, c);
        } else if (colType === 'multi-select' && !evalCell?.isFormula) {
          e.stopPropagation();
          this.openMultiSelectPopover(cell, r, c);
        }
        return;
      }

      // Clicked empty space inside the table host -> clear selection
      this.clearSelection();
    });

    host.addEventListener('dblclick', (e) => {
      if (!this.editable) return;
      const target = e.target as HTMLElement;

      // Allow normal word selection inside an active inline editor input
      if (target.closest('.csv-inline-input')) return;

      if (target.classList.contains('csv-fill-handle')) {
        e.stopPropagation();
        this.autoFillDown(this.selectedRow, this.selectedCol);
        return;
      }

      const headerCell = target.closest<HTMLElement>('th.csv-header-cell[data-col]');
      if (headerCell) {
        e.preventDefault();
        e.stopPropagation();
        const c = Number(headerCell.dataset.col);
        this.selectCell(0, c, false);
        this.startInlineTextEdit(0, c);
        return;
      }

      const cell = target.closest<HTMLElement>('td.csv-cell[data-row][data-col]');
      if (cell) {
        e.preventDefault();
        e.stopPropagation();
        const r = Number(cell.dataset.row);
        const c = Number(cell.dataset.col);
        this.selectCell(r, c, false);
        const evalCell = this.evaluated[r]?.[c];
        const colType = this.getEffectiveColumnType(c);
        if (evalCell?.isFormula || colType === 'text' || colType === 'number') {
          this.startInlineTextEdit(r, c);
        } else if (colType === 'date') {
          this.startInlineDateEdit(r, c);
        }
      }
    });

    host.addEventListener('change', (e) => {
      const target = e.target as HTMLInputElement;
      if (!target.classList.contains('csv-checkbox')) return;
      const cell = target.closest<HTMLElement>('td.csv-cell[data-row][data-col]');
      if (!cell) return;
      const r = Number(cell.dataset.row);
      const c = Number(cell.dataset.col);
      this.selectCell(r, c, false);
      const nextVal = this.usesBracketCheckmarks(c)
        ? target.checked
          ? '[x]'
          : '[ ]'
        : target.checked
          ? 'true'
          : 'false';
      this.commitCellValue(r, c, nextVal);
    });

    // Delegated drag-and-drop for columns & rows
    host.addEventListener('dragstart', (e) => {
      if (!this.editable || this.editingCell) {
        e.preventDefault();
        return;
      }
      const target = e.target as HTMLElement;
      const headerCell = target.closest<HTMLElement>('th.csv-header-cell[data-col]');
      if (headerCell) {
        const c = Number(headerCell.dataset.col);
        this.dragState = { kind: 'col', fromIdx: c };
        headerCell.classList.add('is-dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', `col:${c}`);
        }
        return;
      }
      const gutterTd = target.closest<HTMLElement>('td.csv-row-num-cell.is-draggable-row[data-row]');
      if (gutterTd) {
        const r = Number(gutterTd.dataset.row);
        const tr = gutterTd.closest('tr');
        this.dragState = { kind: 'row', fromIdx: r };
        tr?.classList.add('is-dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', `row:${r}`);
        }
      }
    });

    host.addEventListener('dragend', () => {
      this.dragState = null;
      this.clearDragIndicators();
    });

    host.addEventListener('dragover', (e) => {
      if (!this.dragState) return;
      const target = e.target as HTMLElement;
      if (this.dragState.kind === 'col') {
        const th = target.closest<HTMLElement>('th.csv-header-cell[data-col]');
        if (!th) return;
        const c = Number(th.dataset.col);
        if (c === this.dragState.fromIdx) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        this.clearDragIndicators(false);
        const rect = th.getBoundingClientRect();
        th.classList.add(e.clientX < rect.left + rect.width / 2 ? 'is-drop-left' : 'is-drop-right');
      } else if (this.dragState.kind === 'row') {
        const tr = target.closest<HTMLElement>('tr.csv-data-row[data-row]');
        if (!tr) return;
        const r = Number(tr.dataset.row);
        if (r === this.dragState.fromIdx) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        this.clearDragIndicators(false);
        const rect = tr.getBoundingClientRect();
        tr.classList.add(e.clientY < rect.top + rect.height / 2 ? 'is-drop-top' : 'is-drop-bottom');
      }
    });

    host.addEventListener('drop', (e) => {
      if (!this.dragState) return;
      const target = e.target as HTMLElement;
      if (this.dragState.kind === 'col') {
        const th = target.closest<HTMLElement>('th.csv-header-cell[data-col]');
        if (!th) return;
        e.preventDefault();
        const from = this.dragState.fromIdx;
        const c = Number(th.dataset.col);
        const rect = th.getBoundingClientRect();
        let dest = e.clientX < rect.left + rect.width / 2 ? c : c + 1;
        if (from < dest) dest--;
        this.dragState = null;
        this.clearDragIndicators();
        if (from !== dest) this.moveColumn(from, dest);
      } else if (this.dragState.kind === 'row') {
        const tr = target.closest<HTMLElement>('tr.csv-data-row[data-row]');
        if (!tr) return;
        e.preventDefault();
        const from = this.dragState.fromIdx;
        const r = Number(tr.dataset.row);
        const rect = tr.getBoundingClientRect();
        let dest = e.clientY < rect.top + rect.height / 2 ? r : r + 1;
        if (from < dest) dest--;
        this.dragState = null;
        this.clearDragIndicators();
        if (from !== dest) this.moveRow(from, dest);
      }
    });
  }

  // -------------------------------------------------------------------------
  // Mutations & Sync
  // -------------------------------------------------------------------------

  private commitChanges(): void {
    this.invalidateColumnCaches();
    this.evaluated = evaluateSheet(this.rows);
    const serialized = serializeCsv(this.rows);
    this.lastSerialized = serialized;
    this.onChange(serialized);
    this.renderTable();
    this.syncFormulaBar();
    this.emitSelectionInfo();
  }

  private commitCellValue(row: number, col: number, value: string): void {
    if (!this.editable) return;
    if (!this.rows[row]) return;
    if (this.rows[row][col] === value) return;

    const prevType = row > 0 ? this.getEffectiveColumnType(col) : 'text';
    this.rows[row][col] = value;
    this.invalidateColumnCaches();
    const nextType = row > 0 ? this.getEffectiveColumnType(col) : 'text';

    // Fast in-place DOM update for single-cell data edits when row order & column type are unchanged
    if (row > 0 && !this.activeSort && !this.hasActiveFilters() && prevType === nextType && this.tbodyEl) {
      this.evaluated = evaluateSheet(this.rows);
      const serialized = serializeCsv(this.rows);
      this.lastSerialized = serialized;
      this.onChange(serialized);

      this.patchRenderedCell(row, col, nextType);
      // Also refresh any currently rendered formula cells in case they depend on this cell
      for (const td of this.tbodyEl.querySelectorAll<HTMLTableCellElement>('td.csv-cell.is-formula')) {
        const fr = Number(td.dataset.row);
        const fc = Number(td.dataset.col);
        if (fr === row && fc === col) continue;
        this.patchRenderedCell(fr, fc, this.getEffectiveColumnType(fc));
      }
      this.refreshSummaryFooter();
      this.syncFormulaBar();
      this.emitSelectionInfo();
      return;
    }

    this.commitChanges();
  }

  private patchRenderedCell(row: number, col: number, colType: ColumnType): void {
    if (!this.tbodyEl) return;
    const td = this.tbodyEl.querySelector<HTMLTableCellElement>(`td.csv-cell[data-row="${row}"][data-col="${col}"]`);
    if (!td) return;
    const evalCell = this.evaluated[row]?.[col];
    const raw = this.rows[row]?.[col] ?? '';
    td.className = `csv-cell is-type-${colType}`;
    if (this.selectedRow === row && this.selectedCol === col) td.classList.add('is-selected');
    if (evalCell?.isFormula) {
      td.classList.add('is-formula');
      td.title = raw;
    } else {
      td.removeAttribute('title');
    }
    if (evalCell?.value.kind === 'error') td.classList.add('is-error');
    td.innerHTML = '';
    this.renderCellContent(td, row, col, colType, raw, evalCell);
    if (this.editable && this.selectedRow === row && this.selectedCol === col && row > 0) {
      this.appendFillHandle(td);
    }
  }

  private insertRow(atIndex: number, initialValues?: string[]): void {
    if (!this.editable) return;
    const colCount = this.rows[0]?.length ?? 1;
    const newRow = initialValues
      ? initialValues.slice(0, colCount)
      : Array.from({ length: colCount }, (_, c) => {
          const t = this.getEffectiveColumnType(c);
          if (t === 'checkmark') {
            return this.usesBracketCheckmarks(c) ? '[ ]' : 'false';
          }
          return '';
        });
    while (newRow.length < colCount) newRow.push('');
    const idx = Math.max(1, Math.min(atIndex, this.rows.length));
    this.rows.splice(idx, 0, newRow);
    this.selectedRow = idx;
    this.commitChanges();
  }

  private deleteRow(rowIndex: number): void {
    if (!this.editable || rowIndex < 1) return;
    if (this.rows.length <= 2) {
      // Clear last remaining data row instead of removing it completely
      this.rows[1] = this.rows[1].map(() => '');
    } else {
      this.rows.splice(rowIndex, 1);
    }
    this.clampSelection();
    this.commitChanges();
  }

  private insertColumn(atIndex: number): void {
    if (!this.editable) return;
    const idx = Math.max(0, Math.min(atIndex, this.rows[0]?.length ?? 0));
    const letter = colIndexToLetter(idx);
    this.rows[0].splice(idx, 0, `Column ${letter}`);
    for (let r = 1; r < this.rows.length; r++) {
      this.rows[r].splice(idx, 0, '');
    }
    this.shiftSchemaColumns(idx, 1);
    this.selectedCol = idx;
    this.commitChanges();
  }

  private deleteColumn(colIndex: number): void {
    if (!this.editable) return;
    if ((this.rows[0]?.length ?? 0) <= 1) return;
    for (let r = 0; r < this.rows.length; r++) {
      this.rows[r].splice(colIndex, 1);
    }
    this.shiftSchemaColumns(colIndex, -1);
    // Keep sort & filter column indices in sync
    if (this.activeSort) {
      if (this.activeSort.colIdx === colIndex) this.activeSort = null;
      else if (this.activeSort.colIdx > colIndex) this.activeSort.colIdx--;
    }
    this.columnFilters = this.columnFilters
      .filter((f) => f.colIdx !== colIndex)
      .map((f) => (f.colIdx > colIndex ? { ...f, colIdx: f.colIdx - 1 } : f));
    this.clampSelection();
    this.commitChanges();
  }

  private moveRow(fromRow: number, toRow: number): void {
    if (!this.editable) return;
    if (fromRow < 1 || fromRow >= this.rows.length) return;
    const clampedTo = Math.max(1, Math.min(toRow, this.rows.length - 1));
    if (fromRow === clampedTo) return;

    const order = Array.from({ length: this.rows.length }, (_, i) => i);
    const [movedOrigIdx] = order.splice(fromRow, 1);
    order.splice(clampedTo, 0, movedOrigIdx);

    // Map old row index -> new row index for formula remapping
    const rowMap = new Map<number, number>();
    order.forEach((oldIdx, newIdx) => rowMap.set(oldIdx, newIdx));

    const nextRows = order.map((oldIdx) =>
      this.rows[oldIdx].map((cell) => remapFormulaRefs(cell, rowMap, null)),
    );
    this.rows = nextRows;
    if (this.selectedRow === fromRow) {
      this.selectedRow = clampedTo;
    } else if (rowMap.has(this.selectedRow)) {
      this.selectedRow = rowMap.get(this.selectedRow)!;
    }
    this.commitChanges();
  }

  private moveColumn(fromCol: number, toCol: number): void {
    if (!this.editable) return;
    const numCols = this.rows[0]?.length ?? 0;
    if (fromCol < 0 || fromCol >= numCols) return;
    const clampedTo = Math.max(0, Math.min(toCol, numCols - 1));
    if (fromCol === clampedTo) return;

    const order = Array.from({ length: numCols }, (_, i) => i);
    const [movedOrigIdx] = order.splice(fromCol, 1);
    order.splice(clampedTo, 0, movedOrigIdx);

    const colMap = new Map<number, number>();
    order.forEach((oldIdx, newIdx) => colMap.set(oldIdx, newIdx));

    this.rows = this.rows.map((row) =>
      order.map((oldIdx) => remapFormulaRefs(row[oldIdx] ?? '', null, colMap)),
    );

    // Remap column schema
    const nextSchemaCols: Record<string, ColumnMeta> = {};
    for (const [k, meta] of Object.entries(this.schema.columns)) {
      const oldIdx = Number(k);
      if (colMap.has(oldIdx)) {
        nextSchemaCols[String(colMap.get(oldIdx)!)] = meta;
      }
    }
    this.schema.columns = nextSchemaCols;
    this.saveSchema();

    // Remap active sort & column filters
    if (this.activeSort && colMap.has(this.activeSort.colIdx)) {
      this.activeSort.colIdx = colMap.get(this.activeSort.colIdx)!;
    }
    this.columnFilters = this.columnFilters.map((f) =>
      colMap.has(f.colIdx) ? { ...f, colIdx: colMap.get(f.colIdx)! } : f,
    );

    if (colMap.has(this.selectedCol)) {
      this.selectedCol = colMap.get(this.selectedCol)!;
    }
    this.commitChanges();
  }

  private setSort(colIdx: number, direction: 'asc' | 'desc'): void {
    this.activeSort = { colIdx, direction };
    this.renderTable();
  }

  private toggleColumnSort(colIdx: number): void {
    if (this.activeSort?.colIdx === colIdx) {
      if (this.activeSort.direction === 'asc') {
        this.activeSort = { colIdx, direction: 'desc' };
      } else {
        this.activeSort = null;
      }
    } else {
      this.activeSort = { colIdx, direction: 'asc' };
    }
    this.renderTable();
  }

  private compareDataRows(rowA: number, rowB: number, colIdx: number, direction: 'asc' | 'desc'): number {
    const evalA = this.evaluated[rowA]?.[colIdx];
    const evalB = this.evaluated[rowB]?.[colIdx];
    const dir = direction === 'asc' ? 1 : -1;
    const av = evalA?.value;
    const bv = evalB?.value;

    // Keep empty values at the bottom regardless of direction
    const aEmpty = !av || av.kind === 'empty';
    const bEmpty = !bv || bv.kind === 'empty';
    if (aEmpty && bEmpty) return 0;
    if (aEmpty) return 1;
    if (bEmpty) return -1;

    if (av.kind === 'number' && bv.kind === 'number') {
      return (av.value - bv.value) * dir;
    }
    if (av.kind === 'boolean' && bv.kind === 'boolean') {
      return (Number(av.value) - Number(bv.value)) * dir;
    }
    const as = (evalA?.display ?? '').trim();
    const bs = (evalB?.display ?? '').trim();
    return as.localeCompare(bs, undefined, { numeric: true, sensitivity: 'base' }) * dir;
  }

  private commitSortToCsv(): void {
    if (!this.editable || !this.activeSort || this.rows.length <= 2) return;
    const { colIdx, direction } = this.activeSort;
    const dataIndices = Array.from({ length: this.rows.length - 1 }, (_, i) => i + 1);
    dataIndices.sort((a, b) => this.compareDataRows(a, b, colIdx, direction));

    const order = [0, ...dataIndices];
    const rowMap = new Map<number, number>();
    order.forEach((oldIdx, newIdx) => rowMap.set(oldIdx, newIdx));

    this.rows = order.map((oldIdx) =>
      this.rows[oldIdx].map((cell) => remapFormulaRefs(cell, rowMap, null)),
    );
    this.activeSort = null;
    this.commitChanges();
  }

  private hasActiveFilters(): boolean {
    return Boolean(this.filterQuery) || this.columnFilters.length > 0;
  }

  private getVisibleDataRowIndices(colTypes: ColumnType[]): number[] {
    const indices: number[] = [];
    for (let r = 1; r < this.rows.length; r++) {
      // Quick search across all columns
      if (this.filterQuery) {
        const matchesSearch = this.rows[r].some((cell, c) => {
          const disp = this.evaluated[r]?.[c]?.display ?? cell;
          return cell.toLowerCase().includes(this.filterQuery) || disp.toLowerCase().includes(this.filterQuery);
        });
        if (!matchesSearch) continue;
      }

      // Structured column filters (AND semantics)
      let passesAll = true;
      for (const f of this.columnFilters) {
        const raw = this.rows[r]?.[f.colIdx] ?? '';
        const evalCell = this.evaluated[r]?.[f.colIdx];
        const colType = colTypes[f.colIdx] ?? 'text';
        if (!matchesColumnFilter(raw, evalCell, colType, f)) {
          passesAll = false;
          break;
        }
      }
      if (passesAll) indices.push(r);
    }

    if (this.activeSort) {
      const { colIdx, direction } = this.activeSort;
      indices.sort((a, b) => this.compareDataRows(a, b, colIdx, direction));
    }

    return indices;
  }

  private renderActiveBar(visibleCount: number): void {
    const totalRows = Math.max(0, this.rows.length - 1);
    const hasSort = Boolean(this.activeSort);
    const hasFilters = this.columnFilters.length > 0;

    // Update toolbar Filter button state
    this.filterBtnEl.classList.toggle('is-active', hasFilters);
    this.filterBtnEl.textContent = hasFilters ? `Filter · ${this.columnFilters.length}` : 'Filter';

    if (!hasSort && !hasFilters && !this.filterQuery) {
      this.activeBarEl.hidden = true;
      this.activeBarEl.innerHTML = '';
      return;
    }

    this.activeBarEl.hidden = false;
    this.activeBarEl.innerHTML = '';

    // Active sort pill
    if (this.activeSort) {
      const { colIdx, direction } = this.activeSort;
      const colName = this.rows[0]?.[colIdx] || colIndexToLetter(colIdx);
      const pill = document.createElement('span');
      pill.className = 'csv-chip is-sort';

      const labelBtn = document.createElement('button');
      labelBtn.type = 'button';
      labelBtn.className = 'csv-chip-main';
      labelBtn.textContent = `Sort: ${colName} ${direction === 'asc' ? '↑' : '↓'}`;
      labelBtn.title = 'Click to reverse sort direction';
      labelBtn.addEventListener('click', () => {
        this.setSort(colIdx, direction === 'asc' ? 'desc' : 'asc');
      });

      pill.append(labelBtn);

      if (this.editable) {
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'csv-chip-action';
        saveBtn.textContent = 'Apply';
        saveBtn.title = 'Write this sorted row order into the CSV file';
        saveBtn.addEventListener('click', () => this.commitSortToCsv());
        pill.append(saveBtn);
      }

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'csv-chip-remove';
      closeBtn.textContent = '×';
      closeBtn.title = 'Clear sort';
      closeBtn.addEventListener('click', () => {
        this.activeSort = null;
        this.renderTable();
      });

      pill.append(closeBtn);
      this.activeBarEl.append(pill);
    }

    // Active column filter pills
    for (const f of this.columnFilters) {
      const colName = this.rows[0]?.[f.colIdx] || colIndexToLetter(f.colIdx);
      const colType = this.getEffectiveColumnType(f.colIdx);
      const opLabel = getFilterOpLabel(colType, f.op);
      const pill = document.createElement('span');
      pill.className = 'csv-chip is-filter';

      const textSpan = document.createElement('span');
      textSpan.className = 'csv-chip-text';
      textSpan.textContent = f.value ? `${colName} ${opLabel} "${f.value}"` : `${colName} ${opLabel}`;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'csv-chip-remove';
      removeBtn.textContent = '×';
      removeBtn.title = 'Remove filter';
      removeBtn.addEventListener('click', () => {
        this.columnFilters = this.columnFilters.filter((x) => x.id !== f.id);
        this.renderTable();
      });

      pill.append(textSpan, removeBtn);
      this.activeBarEl.append(pill);
    }

    // Row count & clear all
    const meta = document.createElement('span');
    meta.className = 'csv-active-meta';
    meta.textContent =
      visibleCount === totalRows ? `${totalRows} rows` : `${visibleCount} of ${totalRows} rows`;
    this.activeBarEl.append(meta);

    if (hasSort || hasFilters) {
      const clearAll = document.createElement('button');
      clearAll.type = 'button';
      clearAll.className = 'csv-active-clear';
      clearAll.textContent = 'Clear';
      clearAll.addEventListener('click', () => {
        this.activeSort = null;
        this.columnFilters = [];
        this.renderTable();
      });
      this.activeBarEl.append(clearAll);
    }
  }

  private clampSelection(): void {
    if (this.selectedRow < 0 || this.selectedCol < 0) {
      this.selectedRow = -1;
      this.selectedCol = -1;
      return;
    }
    const maxRow = Math.max(0, this.rows.length - 1);
    const maxCol = Math.max(0, (this.rows[0]?.length ?? 1) - 1);
    this.selectedRow = Math.max(0, Math.min(this.selectedRow, maxRow));
    this.selectedCol = Math.max(0, Math.min(this.selectedCol, maxCol));
  }

  private clearSelection(): void {
    if (this.selectedRow < 0 && this.selectedCol < 0) return;
    this.selectedRow = -1;
    this.selectedCol = -1;
    this.syncFormulaBar();
    this.updateSelectionHighlight();
    this.emitSelectionInfo();
  }

  private selectCell(row: number, col: number, focusGrid = false): void {
    this.selectedRow = row;
    this.selectedCol = col;
    this.clampSelection();
    this.syncFormulaBar();
    this.updateSelectionHighlight();
    this.emitSelectionInfo();
    if (focusGrid) this.tableHostEl.focus({ preventScroll: true });
  }

  private moveSelection(dRow: number, dCol: number): void {
    if (this.selectedRow < 0 || this.selectedCol < 0) {
      this.selectCell(1, 0, true);
      return;
    }
    this.selectCell(this.selectedRow + dRow, this.selectedCol + dCol, true);
    if (this.selectedRow > 0 && this.visibleRowIndices.length > 0) {
      const visIdx = this.visibleRowIndices.indexOf(this.selectedRow);
      if (visIdx !== -1 && (visIdx < this.renderedStart || visIdx >= this.renderedEnd)) {
        const targetTop = visIdx * ROW_HEIGHT;
        const viewH = this.tableHostEl.clientHeight || 400;
        this.tableHostEl.scrollTop = Math.max(0, targetTop - Math.floor(viewH / 2));
        this.renderVirtualBody(true);
      }
    }
    const activeCell = this.tableHostEl.querySelector<HTMLElement>(
      `[data-row="${this.selectedRow}"][data-col="${this.selectedCol}"]`,
    );
    activeCell?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private syncFormulaBar(): void {
    if (this.selectedRow < 0 || this.selectedCol < 0) {
      this.cellRefBadgeEl.textContent = '—';
      if (document.activeElement !== this.formulaInputEl) {
        this.formulaInputEl.value = '';
      }
      this.formulaInputEl.disabled = true;
      return;
    }
    this.formulaInputEl.disabled = !this.editable;
    this.cellRefBadgeEl.textContent = formatCellRef(this.selectedCol, this.selectedRow);
    const raw = this.rows[this.selectedRow]?.[this.selectedCol] ?? '';
    if (document.activeElement !== this.formulaInputEl) {
      this.formulaInputEl.value = raw;
    }
  }

  private emitSelectionInfo(): void {
    if (!this.onSelectionInfoChange) return;
    const cols = this.rows[0]?.length ?? 0;
    const dataRows = Math.max(0, this.rows.length - 1);
    let formulas = 0;
    for (let r = 0; r < this.rows.length; r++) {
      for (let c = 0; c < this.rows[r].length; c++) {
        if (this.rows[r][c].trimStart().startsWith('=')) formulas++;
      }
    }
    const selEval = this.evaluated[this.selectedRow]?.[this.selectedCol];
    let selectionSummary: string | undefined;
    if (selEval?.isFormula && selEval.value.kind === 'number') {
      selectionSummary = `${formatCellRef(this.selectedCol, this.selectedRow)} = ${formatNumber(selEval.value.value)}`;
    }
    this.onSelectionInfoChange({ rows: dataRows, cols, formulas, selectionSummary });
  }

  // -------------------------------------------------------------------------
  // Keyboard Navigation
  // -------------------------------------------------------------------------

  private handleGridKeyDown(e: KeyboardEvent): void {
    if (this.editingCell || this.activePopover) return;
    if (document.activeElement === this.formulaInputEl) return;

    if (e.key === 'Escape') {
      this.clearSelection();
      return;
    }

    if (this.selectedRow < 0 || this.selectedCol < 0) {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.key)) {
        e.preventDefault();
        this.selectCell(1, 0, true);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      this.moveSelection(-1, 0);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      this.moveSelection(1, 0);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      this.moveSelection(0, -1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      this.moveSelection(0, 1);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const maxCol = (this.rows[0]?.length ?? 1) - 1;
      if (e.shiftKey) {
        if (this.selectedCol > 0) this.moveSelection(0, -1);
        else if (this.selectedRow > 0) this.selectCell(this.selectedRow - 1, maxCol, true);
      } else {
        if (this.selectedCol < maxCol) this.moveSelection(0, 1);
        else if (this.selectedRow < this.rows.length - 1) this.selectCell(this.selectedRow + 1, 0, true);
      }
    } else if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault();
      this.activateSelectedCellEditor();
    } else if (e.key === ' ' && this.selectedRow > 0 && this.getEffectiveColumnType(this.selectedCol) === 'checkmark') {
      e.preventDefault();
      this.toggleCheckmarkCell(this.selectedRow, this.selectedCol);
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && this.editable) {
      e.preventDefault();
      this.commitCellValue(this.selectedRow, this.selectedCol, '');
    } else if (
      this.editable &&
      e.key.length === 1 &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey
    ) {
      const colType = this.selectedRow === 0 ? 'text' : this.getEffectiveColumnType(this.selectedCol);
      if (colType === 'text' || colType === 'number' || e.key === '=') {
        e.preventDefault();
        this.startInlineTextEdit(this.selectedRow, this.selectedCol, e.key);
      }
    }
  }

  private activateSelectedCellEditor(): void {
    if (!this.editable) return;
    const cellEl = this.tableHostEl.querySelector<HTMLElement>(
      `[data-row="${this.selectedRow}"][data-col="${this.selectedCol}"]`,
    );
    if (!cellEl) return;

    if (this.selectedRow === 0) {
      this.startInlineTextEdit(0, this.selectedCol);
      return;
    }

    const colType = this.getEffectiveColumnType(this.selectedCol);
    if (colType === 'checkmark') {
      this.toggleCheckmarkCell(this.selectedRow, this.selectedCol);
    } else if (colType === 'single-select') {
      this.openSingleSelectPopover(cellEl, this.selectedRow, this.selectedCol);
    } else if (colType === 'multi-select') {
      this.openMultiSelectPopover(cellEl, this.selectedRow, this.selectedCol);
    } else if (colType === 'date') {
      this.startInlineDateEdit(this.selectedRow, this.selectedCol);
    } else {
      this.startInlineTextEdit(this.selectedRow, this.selectedCol);
    }
  }

  private toggleCheckmarkCell(row: number, col: number): void {
    if (!this.editable) return;
    const raw = this.rows[row]?.[col] ?? '';
    const isChecked = parseCheckmarkValue(raw);
    const nextVal = this.usesBracketCheckmarks(col) ? (isChecked ? '[ ]' : '[x]') : isChecked ? 'false' : 'true';
    this.commitCellValue(row, col, nextVal);
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  private renderTable(): void {
    const numCols = this.rows[0]?.length ?? 1;
    const colTypes: ColumnType[] = Array.from({ length: numCols }, (_, c) => this.getEffectiveColumnType(c));
    this.visibleRowIndices = this.getVisibleDataRowIndices(colTypes);
    this.renderedStart = -1;
    this.renderedEnd = -1;

    this.renderActiveBar(this.visibleRowIndices.length);

    const table = document.createElement('table');
    table.className = `csv-table ${this.schema.wrap ? 'is-wrapped' : ''}`;
    if (this.wrapBtnEl) {
      this.wrapBtnEl.classList.toggle('is-active', Boolean(this.schema.wrap));
      this.wrapBtnEl.setAttribute('aria-pressed', String(Boolean(this.schema.wrap)));
    }

    // THEAD: subtle column letter row + editable header row (events delegated on tableHostEl)
    const thead = document.createElement('thead');

    const letterTr = document.createElement('tr');
    letterTr.className = 'csv-letter-row';

    const cornerTh = document.createElement('th');
    cornerTh.className = 'csv-gutter-th';
    letterTr.append(cornerTh);

    for (let c = 0; c < numCols; c++) {
      const th = document.createElement('th');
      th.className = 'csv-letter-th';
      th.textContent = colIndexToLetter(c);
      letterTr.append(th);
    }
    thead.append(letterTr);

    const headerTr = document.createElement('tr');
    headerTr.className = 'csv-header-row';

    const row1NumTh = document.createElement('th');
    row1NumTh.className = 'csv-row-num-cell is-header-num';
    row1NumTh.textContent = '1';
    headerTr.append(row1NumTh);

    for (let c = 0; c < numCols; c++) {
      const th = document.createElement('th');
      th.className = 'csv-header-cell';
      th.dataset.row = '0';
      th.dataset.col = String(c);
      if (this.editable) th.draggable = true;
      if (this.selectedRow === 0 && this.selectedCol === c) th.classList.add('is-selected');

      const colType = colTypes[c];
      const typeInfo = COLUMN_TYPES.find((t) => t.id === colType) ?? COLUMN_TYPES[0];
      const isSorted = this.activeSort?.colIdx === c;
      const isFiltered = this.columnFilters.some((f) => f.colIdx === c);
      if (isSorted) th.classList.add('is-sorted');
      if (isFiltered) th.classList.add('is-filtered');

      const inner = document.createElement('div');
      inner.className = 'csv-header-inner';

      const typeBtn = document.createElement('button');
      typeBtn.type = 'button';
      typeBtn.className = 'csv-col-type-btn';
      typeBtn.textContent = typeInfo.icon;
      typeBtn.title = `Column type: ${typeInfo.label} (click for options)`;

      const titleSpan = document.createElement('span');
      titleSpan.className = 'csv-header-title';
      titleSpan.textContent = this.rows[0]?.[c] ?? '';

      const sortBtn = document.createElement('button');
      sortBtn.type = 'button';
      sortBtn.className = `csv-col-sort-btn ${isSorted ? 'is-active' : ''}`;
      sortBtn.textContent = isSorted ? (this.activeSort!.direction === 'asc' ? '↑' : '↓') : '↕';
      sortBtn.title = isSorted
        ? `Sorted ${this.activeSort!.direction === 'asc' ? 'ascending' : 'descending'} (click to toggle)`
        : 'Sort by this column';

      const menuBtn = document.createElement('button');
      menuBtn.type = 'button';
      menuBtn.className = 'csv-col-menu-btn';
      menuBtn.textContent = '⋯';
      menuBtn.title = 'Column options';
      menuBtn.setAttribute('aria-label', `Column ${colIndexToLetter(c)} options`);

      inner.append(typeBtn, titleSpan, sortBtn, menuBtn);
      th.append(inner);
      headerTr.append(th);
    }
    thead.append(headerTr);
    table.append(thead);

    // TBODY (populated via virtual scrolling)
    const tbody = document.createElement('tbody');
    this.tbodyEl = tbody;
    table.append(tbody);

    // TFOOT: per-column summary bar
    const tfoot = document.createElement('tfoot');
    this.tfootEl = tfoot;
    table.append(tfoot);

    this.tableHostEl.innerHTML = '';
    this.tableHostEl.append(table);

    this.renderVirtualBody(true);
    this.refreshSummaryFooter();
  }

  private renderVirtualBody(force: boolean): void {
    const tbody = this.tbodyEl;
    if (!tbody) return;

    const numCols = this.rows[0]?.length ?? 1;
    const totalVisible = this.visibleRowIndices.length;
    const viewportH = this.tableHostEl.clientHeight || 600;
    const scrollTop = Math.max(0, this.tableHostEl.scrollTop - 64);

    let startIdx = 0;
    let endIdx = totalVisible;
    if (!this.schema.wrap && totalVisible > 60) {
      startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - VIRTUAL_OVERSCAN);
      endIdx = Math.min(totalVisible, Math.ceil((scrollTop + viewportH) / ROW_HEIGHT) + VIRTUAL_OVERSCAN);
    }

    if (!force && startIdx === this.renderedStart && endIdx === this.renderedEnd) {
      return;
    }
    this.renderedStart = startIdx;
    this.renderedEnd = endIdx;

    const colTypes: ColumnType[] = Array.from({ length: numCols }, (_, c) => this.getEffectiveColumnType(c));
    const canDragRows = this.editable && !this.activeSort && !this.hasActiveFilters();
    const frag = document.createDocumentFragment();

    // Top spacer row for virtualized rows above the viewport
    if (startIdx > 0) {
      const topSpacer = document.createElement('tr');
      topSpacer.className = 'csv-virtual-spacer';
      const td = document.createElement('td');
      td.colSpan = numCols + 1;
      td.style.height = `${startIdx * ROW_HEIGHT}px`;
      topSpacer.append(td);
      frag.append(topSpacer);
    }

    for (let vi = startIdx; vi < endIdx; vi++) {
      const r = this.visibleRowIndices[vi];
      const tr = document.createElement('tr');
      tr.className = 'csv-data-row';
      tr.dataset.row = String(r);

      const gutterTd = document.createElement('td');
      gutterTd.className = `csv-row-num-cell ${canDragRows ? 'is-draggable-row' : ''}`;
      gutterTd.dataset.row = String(r);
      if (this.editable) {
        gutterTd.title = canDragRows
          ? 'Drag to reorder row · Click for row options'
          : 'Click for row options (clear sort/filter to drag-reorder rows)';
      }
      const numSpan = document.createElement('span');
      numSpan.className = 'csv-row-num-label';
      numSpan.textContent = String(r + 1);
      gutterTd.append(numSpan);
      tr.append(gutterTd);

      for (let c = 0; c < numCols; c++) {
        const td = document.createElement('td');
        const colType = colTypes[c];
        const evalCell = this.evaluated[r]?.[c];
        const raw = this.rows[r]?.[c] ?? '';

        td.className = `csv-cell is-type-${colType}`;
        td.dataset.row = String(r);
        td.dataset.col = String(c);

        if (this.selectedRow === r && this.selectedCol === c) td.classList.add('is-selected');
        if (evalCell?.isFormula) {
          td.classList.add('is-formula');
          td.title = raw;
        }
        if (evalCell?.value.kind === 'error') td.classList.add('is-error');

        this.renderCellContent(td, r, c, colType, raw, evalCell);
        if (this.editable && this.selectedRow === r && this.selectedCol === c && r > 0) {
          this.appendFillHandle(td);
        }
        tr.append(td);
      }

      frag.append(tr);
    }

    // Bottom spacer row for virtualized rows below the viewport
    const remaining = totalVisible - endIdx;
    if (remaining > 0) {
      const bottomSpacer = document.createElement('tr');
      bottomSpacer.className = 'csv-virtual-spacer';
      const td = document.createElement('td');
      td.colSpan = numCols + 1;
      td.style.height = `${remaining * ROW_HEIGHT}px`;
      bottomSpacer.append(td);
      frag.append(bottomSpacer);
    }

    if (totalVisible === 0 && this.hasActiveFilters()) {
      const emptyTr = document.createElement('tr');
      emptyTr.className = 'csv-empty-filter-tr';
      const emptyTd = document.createElement('td');
      emptyTd.colSpan = numCols + 1;
      emptyTd.textContent = 'No rows match the current filter.';
      emptyTr.append(emptyTd);
      frag.append(emptyTr);
    }

    if (this.editable && !this.hasActiveFilters()) {
      const addTr = document.createElement('tr');
      addTr.className = 'csv-add-row-tr';
      const addTd = document.createElement('td');
      addTd.colSpan = numCols + 1;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'csv-add-row-btn';
      btn.textContent = '+ New row';
      addTd.append(btn);
      addTr.append(addTd);
      frag.append(addTr);
    }

    tbody.innerHTML = '';
    tbody.append(frag);
  }

  private refreshSummaryFooter(): void {
    const tfoot = this.tfootEl;
    if (!tfoot) return;

    const numCols = this.rows[0]?.length ?? 1;
    const footTr = document.createElement('tr');
    footTr.className = 'csv-summary-row';

    const footGutter = document.createElement('td');
    footGutter.className = 'csv-row-num-cell is-summary-gutter';
    footGutter.textContent = 'Σ';
    footGutter.title = 'Column summary';
    footTr.append(footGutter);

    for (let c = 0; c < numCols; c++) {
      const td = document.createElement('td');
      td.className = 'csv-summary-cell';
      td.dataset.col = String(c);
      const summaryKind = this.getColMeta(c).summary ?? 'none';
      const summaryValue = computeColumnSummary(this.evaluated, c, summaryKind, this.visibleRowIndices);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `csv-summary-btn ${summaryKind !== 'none' ? 'has-summary' : ''}`;
      if (summaryKind !== 'none') {
        const label = SUMMARY_KINDS.find((s) => s.id === summaryKind)?.label ?? '';
        const lblSpan = document.createElement('span');
        lblSpan.className = 'csv-summary-label';
        lblSpan.textContent = label;
        const valSpan = document.createElement('span');
        valSpan.className = 'csv-summary-value';
        valSpan.textContent = summaryValue;
        btn.append(lblSpan, valSpan);
      } else {
        btn.textContent = 'Calculate';
      }

      td.append(btn);
      footTr.append(td);
    }

    tfoot.innerHTML = '';
    tfoot.append(footTr);
  }

  private renderCellContent(
    td: HTMLTableCellElement,
    row: number,
    col: number,
    colType: ColumnType,
    raw: string,
    evalCell: EvaluatedCell | undefined,
  ): void {
    const display = evalCell?.display ?? raw;

    // Formula cells always render their evaluated display value
    if (evalCell?.isFormula) {
      const span = document.createElement('span');
      span.className = 'csv-cell-text';
      span.textContent = display;
      td.append(span);
      return;
    }

    if (colType === 'checkmark') {
      const checked = parseCheckmarkValue(raw);
      const wrap = document.createElement('label');
      wrap.className = 'csv-check-wrap';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'csv-checkbox';
      input.checked = checked;
      input.disabled = !this.editable;
      input.setAttribute('aria-label', `Row ${row + 1}, ${this.rows[0]?.[col] || colIndexToLetter(col)}`);
      wrap.append(input);
      td.append(wrap);
      return;
    }

    if (colType === 'date') {
      const trimmed = raw.trim();
      if (trimmed) {
        const formatted = formatCalendarDate(trimmed, todayPlainDate());
        const pill = document.createElement('span');
        pill.className = `csv-date-pill ${formatted.isToday ? 'is-today' : ''}`;
        pill.textContent = formatted.label;
        pill.title = formatted.full;
        td.append(pill);
      }
      return;
    }

    if (colType === 'single-select') {
      const val = raw.trim();
      if (val) {
        const meta = this.getColMeta(col);
        const pill = document.createElement('span');
        pill.className = 'csv-pill';
        const style = getPillStyle(val, meta.optionColors?.[val]);
        pill.style.background = style.bg;
        pill.style.color = style.fg;
        pill.textContent = val;
        td.append(pill);
      }
      return;
    }

    if (colType === 'multi-select') {
      const items = parseMultiChoices(raw);
      if (items.length > 0) {
        const meta = this.getColMeta(col);
        const wrap = document.createElement('div');
        wrap.className = 'csv-pills-wrap';
        for (const item of items) {
          const pill = document.createElement('span');
          pill.className = 'csv-pill';
          const style = getPillStyle(item, meta.optionColors?.[item]);
          pill.style.background = style.bg;
          pill.style.color = style.fg;
          pill.textContent = item;
          wrap.append(pill);
        }
        td.append(wrap);
      }
      return;
    }

    // Default: text or number
    const span = document.createElement('span');
    span.className = 'csv-cell-text';
    span.textContent = display;
    td.append(span);
  }

  private appendFillHandle(td: HTMLElement): void {
    if (td.querySelector('.csv-fill-handle')) return;
    const handle = document.createElement('span');
    handle.className = 'csv-fill-handle';
    handle.title = 'Drag to copy formula or value (double-click to fill down)';
    td.append(handle);
  }

  private updateSelectionHighlight(): void {
    for (const el of this.tableHostEl.querySelectorAll('.is-selected')) {
      el.classList.remove('is-selected');
    }
    for (const h of this.tableHostEl.querySelectorAll('.csv-fill-handle')) {
      h.remove();
    }
    if (this.selectedRow < 0 || this.selectedCol < 0) return;
    const target = this.tableHostEl.querySelector<HTMLElement>(
      `[data-row="${this.selectedRow}"][data-col="${this.selectedCol}"]`,
    );
    if (target) {
      target.classList.add('is-selected');
      if (this.editable && this.selectedRow > 0 && !this.editingCell) {
        this.appendFillHandle(target);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Pointer-Based Row Reordering (reliable across macOS WKWebView & browsers)
  // -------------------------------------------------------------------------

  private handleRowDragMove(e: MouseEvent): void {
    const rd = this.rowDrag;
    if (!rd) return;

    if (!rd.active) {
      if (Math.hypot(e.clientX - rd.startX, e.clientY - rd.startY) < 4) return;
      rd.active = true;
      document.body.classList.add('csv-row-dragging');
      const srcTr = this.tbodyEl?.querySelector<HTMLElement>(`tr.csv-data-row[data-row="${rd.fromRow}"]`);
      srcTr?.classList.add('is-dragging');
    }

    // Auto-scroll near top/bottom edge of table host
    const hostRect = this.tableHostEl.getBoundingClientRect();
    const edgeZone = 32;
    if (e.clientY < hostRect.top + edgeZone) {
      this.tableHostEl.scrollTop = Math.max(0, this.tableHostEl.scrollTop - 16);
    } else if (e.clientY > hostRect.bottom - edgeZone) {
      this.tableHostEl.scrollTop += 16;
    }

    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    let targetTr = el?.closest<HTMLElement>('tr.csv-data-row[data-row]') ?? null;

    // If pointer is slightly above or below visible rows, snap to first/last visible row
    if (!targetTr && this.tbodyEl) {
      const visibleTrs = this.tbodyEl.querySelectorAll<HTMLElement>('tr.csv-data-row[data-row]');
      if (visibleTrs.length > 0) {
        const firstRect = visibleTrs[0].getBoundingClientRect();
        const lastRect = visibleTrs[visibleTrs.length - 1].getBoundingClientRect();
        if (e.clientY <= firstRect.top) targetTr = visibleTrs[0];
        else if (e.clientY >= lastRect.bottom) targetTr = visibleTrs[visibleTrs.length - 1];
      }
    }

    this.clearDragIndicators(false);
    if (!targetTr) return;

    const r = Number(targetTr.dataset.row);
    const rect = targetTr.getBoundingClientRect();
    const insertAbove = e.clientY < rect.top + rect.height / 2;
    rd.destRow = r;
    rd.insertAbove = insertAbove;
    if (r !== rd.fromRow) {
      targetTr.classList.add(insertAbove ? 'is-drop-top' : 'is-drop-bottom');
    }
  }

  private cancelRowDrag(): void {
    if (!this.rowDrag) return;
    this.rowDrag = null;
    document.body.classList.remove('csv-row-dragging');
    this.clearDragIndicators();
  }

  private finishRowDrag(): void {
    const rd = this.rowDrag;
    this.rowDrag = null;
    document.body.classList.remove('csv-row-dragging');
    this.clearDragIndicators();
    if (!rd || !rd.active) return;

    // Suppress the trailing click event on the row gutter so the row menu doesn't open
    this.suppressNextRowClick = true;
    window.setTimeout(() => {
      this.suppressNextRowClick = false;
    }, 0);

    let target = rd.insertAbove ? rd.destRow : rd.destRow + 1;
    if (rd.fromRow < target) target--;
    if (rd.fromRow !== target) {
      this.moveRow(rd.fromRow, target);
    }
  }

  // -------------------------------------------------------------------------
  // Fill Handle (Drag-to-Copy Formula / Values)
  // -------------------------------------------------------------------------

  private startFillDrag(startRow: number, startCol: number): void {
    if (startRow < 1) return;
    const startVisIdx = this.visibleRowIndices.indexOf(startRow);
    if (startVisIdx === -1) return;
    this.fillDrag = {
      startRow,
      startCol,
      startVisIdx,
      targetVisIdx: startVisIdx,
      targetCol: startCol,
      axis: 'vertical',
    };
    document.body.classList.add('csv-fill-dragging');
  }

  private handleFillDragMove(e: MouseEvent): void {
    const fd = this.fillDrag;
    if (!fd) return;

    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const cell = el?.closest<HTMLElement>('td.csv-cell[data-row][data-col]');
    if (!cell || !this.tableHostEl.contains(cell)) return;

    const hoverRow = Number(cell.dataset.row);
    const hoverCol = Number(cell.dataset.col);
    const hoverVisIdx = this.visibleRowIndices.indexOf(hoverRow);
    if (hoverVisIdx === -1) return;

    const dVis = Math.abs(hoverVisIdx - fd.startVisIdx);
    const dCol = Math.abs(hoverCol - fd.startCol);

    // Snap to dominant axis (vertical wins ties since fill-down is most common)
    if (dVis >= dCol) {
      fd.axis = 'vertical';
      fd.targetVisIdx = hoverVisIdx;
      fd.targetCol = fd.startCol;
    } else {
      fd.axis = 'horizontal';
      fd.targetVisIdx = fd.startVisIdx;
      fd.targetCol = hoverCol;
    }

    this.updateFillPreview();
  }

  private updateFillPreview(): void {
    for (const el of this.tableHostEl.querySelectorAll('.is-fill-preview')) {
      el.classList.remove('is-fill-preview');
    }
    const fd = this.fillDrag;
    if (!fd || !this.tbodyEl) return;

    if (fd.axis === 'vertical') {
      const lo = Math.min(fd.startVisIdx, fd.targetVisIdx);
      const hi = Math.max(fd.startVisIdx, fd.targetVisIdx);
      for (let vi = lo; vi <= hi; vi++) {
        const r = this.visibleRowIndices[vi];
        if (r === fd.startRow) continue;
        const td = this.tbodyEl.querySelector<HTMLElement>(`td.csv-cell[data-row="${r}"][data-col="${fd.startCol}"]`);
        td?.classList.add('is-fill-preview');
      }
    } else {
      const lo = Math.min(fd.startCol, fd.targetCol);
      const hi = Math.max(fd.startCol, fd.targetCol);
      for (let c = lo; c <= hi; c++) {
        if (c === fd.startCol) continue;
        const td = this.tbodyEl.querySelector<HTMLElement>(`td.csv-cell[data-row="${fd.startRow}"][data-col="${c}"]`);
        td?.classList.add('is-fill-preview');
      }
    }
  }

  private cancelFillDrag(): void {
    if (!this.fillDrag) return;
    this.fillDrag = null;
    document.body.classList.remove('csv-fill-dragging');
    for (const el of this.tableHostEl.querySelectorAll('.is-fill-preview')) {
      el.classList.remove('is-fill-preview');
    }
  }

  private finishFillDrag(): void {
    const fd = this.fillDrag;
    this.cancelFillDrag();
    if (!fd || !this.editable) return;

    const sourceRaw = this.rows[fd.startRow]?.[fd.startCol] ?? '';
    const isFormula = sourceRaw.trimStart().startsWith('=');
    let changed = false;

    if (fd.axis === 'vertical') {
      if (fd.targetVisIdx === fd.startVisIdx) return;
      const lo = Math.min(fd.startVisIdx, fd.targetVisIdx);
      const hi = Math.max(fd.startVisIdx, fd.targetVisIdx);
      for (let vi = lo; vi <= hi; vi++) {
        const r = this.visibleRowIndices[vi];
        if (r === fd.startRow || !this.rows[r]) continue;
        const nextVal = isFormula ? shiftFormulaRefs(sourceRaw, r - fd.startRow, 0) : sourceRaw;
        if (this.rows[r][fd.startCol] !== nextVal) {
          this.rows[r][fd.startCol] = nextVal;
          changed = true;
        }
      }
      this.selectedRow = this.visibleRowIndices[fd.targetVisIdx] ?? fd.startRow;
    } else {
      if (fd.targetCol === fd.startCol) return;
      const lo = Math.min(fd.startCol, fd.targetCol);
      const hi = Math.max(fd.startCol, fd.targetCol);
      for (let c = lo; c <= hi; c++) {
        if (c === fd.startCol) continue;
        const nextVal = isFormula ? shiftFormulaRefs(sourceRaw, 0, c - fd.startCol) : sourceRaw;
        if (this.rows[fd.startRow][c] !== nextVal) {
          this.rows[fd.startRow][c] = nextVal;
          changed = true;
        }
      }
      this.selectedCol = fd.targetCol;
    }

    if (changed) {
      this.commitChanges();
    } else {
      this.updateSelectionHighlight();
    }
  }

  private autoFillDown(startRow: number, col: number): void {
    if (!this.editable || startRow < 1) return;
    const startVisIdx = this.visibleRowIndices.indexOf(startRow);
    if (startVisIdx === -1 || startVisIdx >= this.visibleRowIndices.length - 1) return;

    const sourceRaw = this.rows[startRow]?.[col] ?? '';
    if (!sourceRaw) return;
    const isFormula = sourceRaw.trimStart().startsWith('=');
    const numCols = this.rows[0]?.length ?? 1;

    // Find last contiguous row with data in an adjacent column (or fill to end of visible rows)
    const adjCol = col > 0 ? col - 1 : col + 1 < numCols ? col + 1 : -1;
    let endVisIdx = this.visibleRowIndices.length - 1;
    if (adjCol !== -1) {
      let lastNonEmpty = startVisIdx;
      for (let vi = startVisIdx + 1; vi < this.visibleRowIndices.length; vi++) {
        const r = this.visibleRowIndices[vi];
        if ((this.rows[r]?.[adjCol] ?? '').trim() !== '') {
          lastNonEmpty = vi;
        } else {
          break;
        }
      }
      if (lastNonEmpty > startVisIdx) endVisIdx = lastNonEmpty;
    }

    let changed = false;
    for (let vi = startVisIdx + 1; vi <= endVisIdx; vi++) {
      const r = this.visibleRowIndices[vi];
      if (!this.rows[r]) continue;
      const nextVal = isFormula ? shiftFormulaRefs(sourceRaw, r - startRow, 0) : sourceRaw;
      if (this.rows[r][col] !== nextVal) {
        this.rows[r][col] = nextVal;
        changed = true;
      }
    }

    if (changed) {
      this.selectedRow = this.visibleRowIndices[endVisIdx] ?? startRow;
      this.commitChanges();
    }
  }

  // -------------------------------------------------------------------------
  // Inline Editors
  // -------------------------------------------------------------------------

  private startInlineTextEdit(row: number, col: number, seedChar?: string): void {
    if (this.editingCell?.row === row && this.editingCell?.col === col) return;
    const cellEl = this.tableHostEl.querySelector<HTMLElement>(`[data-row="${row}"][data-col="${col}"]`);
    if (!cellEl) return;

    this.editingCell = { row, col };
    const origValue = this.rows[row]?.[col] ?? '';
    cellEl.classList.add('is-editing');
    cellEl.innerHTML = '';

    const useTextarea = row > 0 && (Boolean(this.schema.wrap) || origValue.includes('\n'));
    const input: HTMLInputElement | HTMLTextAreaElement = useTextarea
      ? document.createElement('textarea')
      : document.createElement('input');
    if (input instanceof HTMLInputElement) {
      input.type = 'text';
      input.className = 'csv-inline-input';
    } else {
      input.className = 'csv-inline-input csv-inline-textarea';
      input.rows = 1;
    }
    input.value = seedChar !== undefined ? seedChar : origValue;

    const autoResizeTextarea = () => {
      if (!(input instanceof HTMLTextAreaElement)) return;
      input.style.height = 'auto';
      input.style.height = `${Math.max(35, input.scrollHeight)}px`;
    };
    if (input instanceof HTMLTextAreaElement) {
      input.addEventListener('input', autoResizeTextarea);
    }

    let finished = false;
    const finish = (commit: boolean, moveDir: 'down' | 'right' | 'left' | 'none', fromBlur = false) => {
      if (finished) return;
      finished = true;
      this.editingCell = null;
      cellEl.classList.remove('is-editing');

      if (commit && input.value !== origValue) {
        this.commitCellValue(row, col, input.value);
      } else if (row === 0) {
        this.renderTable();
      } else {
        this.patchRenderedCell(row, col, this.getEffectiveColumnType(col));
      }

      if (moveDir === 'down') this.moveSelection(1, 0);
      else if (moveDir === 'right') this.moveSelection(0, 1);
      else if (moveDir === 'left') this.moveSelection(0, -1);
      else if (!fromBlur) this.tableHostEl.focus({ preventScroll: true });
    };

    input.addEventListener('keydown', (evt) => {
      const e = evt as KeyboardEvent;
      e.stopPropagation();
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') {
        if (e.shiftKey && input instanceof HTMLTextAreaElement) {
          // Shift+Enter inserts a newline inside wrapped cells
          return;
        }
        e.preventDefault();
        finish(true, 'down');
      } else if (e.key === 'Tab') {
        e.preventDefault();
        finish(true, e.shiftKey ? 'left' : 'right');
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false, 'none');
      }
    });

    input.addEventListener('blur', () => finish(true, 'none', true));

    cellEl.append(input);
    autoResizeTextarea();
    input.focus();
    if (seedChar === undefined) {
      input.select();
    } else {
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }

  private startInlineDateEdit(row: number, col: number): void {
    if (this.editingCell?.row === row && this.editingCell?.col === col) return;
    const cellEl = this.tableHostEl.querySelector<HTMLElement>(`[data-row="${row}"][data-col="${col}"]`);
    if (!cellEl) return;

    this.editingCell = { row, col };
    const origValue = (this.rows[row]?.[col] ?? '').trim();
    cellEl.classList.add('is-editing');
    cellEl.innerHTML = '';

    const input = document.createElement('input');
    input.type = 'date';
    input.className = 'csv-inline-input csv-inline-date';
    input.value = isIsoDateLiteral(origValue) ? origValue : '';

    let finished = false;
    const finish = (commit: boolean, fromBlur = false) => {
      if (finished) return;
      finished = true;
      this.editingCell = null;
      cellEl.classList.remove('is-editing');

      if (commit && input.value !== origValue) {
        this.commitCellValue(row, col, input.value);
      } else {
        this.patchRenderedCell(row, col, this.getEffectiveColumnType(col));
      }

      if (!fromBlur) this.tableHostEl.focus({ preventScroll: true });
    };

    input.addEventListener('keydown', (evt) => {
      const e = evt as KeyboardEvent;
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('change', () => finish(true));
    input.addEventListener('blur', () => finish(true, true));

    cellEl.append(input);
    input.focus();
    try {
      (input as HTMLInputElement & { showPicker?: () => void }).showPicker?.();
    } catch {
      // ignore browsers that restrict showPicker
    }
  }

  // -------------------------------------------------------------------------
  // Floating Popovers (Column Menu, Choice Pickers, Row Menu, Summary, Help)
  // -------------------------------------------------------------------------

  private clearDragIndicators(includeDragging = true): void {
    const classes = includeDragging
      ? ['is-dragging', 'is-drop-left', 'is-drop-right', 'is-drop-top', 'is-drop-bottom']
      : ['is-drop-left', 'is-drop-right', 'is-drop-top', 'is-drop-bottom'];
    for (const cls of classes) {
      for (const el of this.tableHostEl.querySelectorAll(`.${cls}`)) {
        el.classList.remove(cls);
      }
    }
  }

  private closePopover(): void {
    if (this.activePopover) {
      this.activePopover.remove();
      this.activePopover = null;
    }
  }

  private mountPopover(anchor: HTMLElement, content: HTMLElement): void {
    this.closePopover();
    content.classList.add('csv-popover');
    document.body.append(content);
    this.activePopover = content;

    const anchorRect = anchor.getBoundingClientRect();
    const popRect = content.getBoundingClientRect();
    const margin = 8;

    let left = anchorRect.left;
    if (left + popRect.width > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - popRect.width - margin);
    }
    let top = anchorRect.bottom + 4;
    if (top + popRect.height > window.innerHeight - margin) {
      top = Math.max(margin, anchorRect.top - popRect.height - 4);
    }

    content.style.left = `${Math.round(left)}px`;
    content.style.top = `${Math.round(top)}px`;
  }

  private openColumnMenuPopover(anchor: HTMLElement, colIdx: number): void {
    const pop = document.createElement('div');
    pop.className = 'csv-col-popover';

    const currentType = this.getEffectiveColumnType(colIdx);

    // Header rename input
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'csv-popover-input';
    nameInput.value = this.rows[0]?.[colIdx] ?? '';
    nameInput.placeholder = 'Column name';
    nameInput.disabled = !this.editable;
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        this.commitCellValue(0, colIdx, nameInput.value);
        this.closePopover();
      }
    });
    nameInput.addEventListener('change', () => {
      this.commitCellValue(0, colIdx, nameInput.value);
    });
    pop.append(nameInput);

    // Type selector section
    const typeLabel = document.createElement('div');
    typeLabel.className = 'csv-popover-section-label';
    typeLabel.textContent = 'Column Type';
    pop.append(typeLabel);

    const typeList = document.createElement('div');
    typeList.className = 'csv-popover-list';
    for (const t of COLUMN_TYPES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `csv-popover-item ${t.id === currentType ? 'is-active' : ''}`;
      btn.innerHTML = `<span class="csv-popover-icon">${t.icon}</span><span>${t.label}</span>`;
      btn.addEventListener('click', () => {
        this.setColMeta(colIdx, { type: t.id });
        this.closePopover();
        this.renderTable();
      });
      typeList.append(btn);
    }
    pop.append(typeList);

    // Actions section
    const sep = document.createElement('div');
    sep.className = 'csv-popover-sep';
    pop.append(sep);

    const actionList = document.createElement('div');
    actionList.className = 'csv-popover-list';

    const addAction = (label: string, onClick: () => void, opts?: { danger?: boolean; alwaysEnabled?: boolean }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `csv-popover-item ${opts?.danger ? 'is-danger' : ''}`;
      btn.textContent = label;
      btn.disabled = !opts?.alwaysEnabled && !this.editable;
      btn.addEventListener('click', () => {
        this.closePopover();
        onClick();
      });
      actionList.append(btn);
    };

    const numCols = this.rows[0]?.length ?? 1;
    addAction('Sort A → Z', () => this.setSort(colIdx, 'asc'), { alwaysEnabled: true });
    addAction('Sort Z → A', () => this.setSort(colIdx, 'desc'), { alwaysEnabled: true });
    addAction('Filter column…', () => this.openFilterBuilderPopover(anchor, colIdx), { alwaysEnabled: true });
    if (colIdx > 0) {
      addAction('Move column left', () => this.moveColumn(colIdx, colIdx - 1));
    }
    if (colIdx < numCols - 1) {
      addAction('Move column right', () => this.moveColumn(colIdx, colIdx + 1));
    }
    addAction('Insert column left', () => this.insertColumn(colIdx));
    addAction('Insert column right', () => this.insertColumn(colIdx + 1));
    if (numCols > 1) {
      addAction('Delete column', () => this.deleteColumn(colIdx), { danger: true });
    }

    pop.append(actionList);
    this.mountPopover(anchor, pop);
  }

  private openSingleSelectPopover(anchor: HTMLElement, row: number, col: number): void {
    const pop = document.createElement('div');
    pop.className = 'csv-select-popover';

    const meta = this.getColMeta(col);
    const options = collectColumnOptions(this.rows, col, false, meta.options ?? []);
    const current = (this.rows[row]?.[col] ?? '').trim();

    const addInput = document.createElement('input');
    addInput.type = 'text';
    addInput.className = 'csv-popover-input';
    addInput.placeholder = 'Search or add choice…';

    const list = document.createElement('div');
    list.className = 'csv-popover-list';

    const renderOptions = (filter: string) => {
      list.innerHTML = '';
      const q = filter.trim().toLowerCase();
      const filtered = q ? options.filter((o) => o.toLowerCase().includes(q)) : options;

      for (const opt of filtered) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `csv-popover-item ${opt === current ? 'is-active' : ''}`;

        const pill = document.createElement('span');
        pill.className = 'csv-pill';
        const style = getPillStyle(opt, meta.optionColors?.[opt]);
        pill.style.background = style.bg;
        pill.style.color = style.fg;
        pill.textContent = opt;

        btn.append(pill);
        if (opt === current) {
          const check = document.createElement('span');
          check.className = 'csv-popover-check';
          check.textContent = '✓';
          btn.append(check);
        }

        btn.addEventListener('click', () => {
          this.commitCellValue(row, col, opt);
          this.closePopover();
        });
        list.append(btn);
      }

      const trimmed = filter.trim();
      if (trimmed && !options.some((o) => o.toLowerCase() === trimmed.toLowerCase())) {
        const createBtn = document.createElement('button');
        createBtn.type = 'button';
        createBtn.className = 'csv-popover-item csv-popover-create';
        createBtn.textContent = `Create "${trimmed}"`;
        createBtn.addEventListener('click', () => {
          const nextOpts = [...(meta.options ?? []), trimmed];
          this.setColMeta(col, { options: nextOpts });
          this.commitCellValue(row, col, trimmed);
          this.closePopover();
        });
        list.append(createBtn);
      }

      if (current) {
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'csv-popover-item csv-popover-clear';
        clearBtn.textContent = 'Clear selection';
        clearBtn.addEventListener('click', () => {
          this.commitCellValue(row, col, '');
          this.closePopover();
        });
        list.append(clearBtn);
      }
    };

    addInput.addEventListener('input', () => renderOptions(addInput.value));
    addInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const trimmed = addInput.value.trim();
        if (!trimmed) return;
        if (!options.includes(trimmed)) {
          this.setColMeta(col, { options: [...(meta.options ?? []), trimmed] });
        }
        this.commitCellValue(row, col, trimmed);
        this.closePopover();
      } else if (e.key === 'Escape') {
        this.closePopover();
      }
    });

    renderOptions('');
    pop.append(addInput, list);
    this.mountPopover(anchor, pop);
    addInput.focus();
  }

  private openMultiSelectPopover(anchor: HTMLElement, row: number, col: number): void {
    const pop = document.createElement('div');
    pop.className = 'csv-select-popover';

    const meta = this.getColMeta(col);
    let options = collectColumnOptions(this.rows, col, true, meta.options ?? []);
    const selected = new Set(parseMultiChoices(this.rows[row]?.[col] ?? ''));

    const addInput = document.createElement('input');
    addInput.type = 'text';
    addInput.className = 'csv-popover-input';
    addInput.placeholder = 'Search or add choice…';

    const list = document.createElement('div');
    list.className = 'csv-popover-list';

    const syncCell = () => {
      this.commitCellValue(row, col, serializeMultiChoices(Array.from(selected)));
    };

    const renderOptions = (filter: string) => {
      list.innerHTML = '';
      const q = filter.trim().toLowerCase();
      const filtered = q ? options.filter((o) => o.toLowerCase().includes(q)) : options;

      for (const opt of filtered) {
        const isSel = selected.has(opt);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `csv-popover-item ${isSel ? 'is-active' : ''}`;

        const pill = document.createElement('span');
        pill.className = 'csv-pill';
        const style = getPillStyle(opt, meta.optionColors?.[opt]);
        pill.style.background = style.bg;
        pill.style.color = style.fg;
        pill.textContent = opt;

        const check = document.createElement('span');
        check.className = 'csv-popover-check';
        check.textContent = isSel ? '✓' : '';

        btn.append(pill, check);
        btn.addEventListener('click', () => {
          if (selected.has(opt)) selected.delete(opt);
          else selected.add(opt);
          syncCell();
          renderOptions(addInput.value);
        });
        list.append(btn);
      }

      const trimmed = filter.trim();
      if (trimmed && !options.some((o) => o.toLowerCase() === trimmed.toLowerCase())) {
        const createBtn = document.createElement('button');
        createBtn.type = 'button';
        createBtn.className = 'csv-popover-item csv-popover-create';
        createBtn.textContent = `Create "${trimmed}"`;
        createBtn.addEventListener('click', () => {
          options = [...options, trimmed];
          this.setColMeta(col, { options: [...(this.getColMeta(col).options ?? []), trimmed] });
          selected.add(trimmed);
          syncCell();
          addInput.value = '';
          renderOptions('');
        });
        list.append(createBtn);
      }
    };

    addInput.addEventListener('input', () => renderOptions(addInput.value));
    addInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const trimmed = addInput.value.trim();
        if (!trimmed) return;
        if (!options.includes(trimmed)) {
          options = [...options, trimmed];
          this.setColMeta(col, { options: [...(this.getColMeta(col).options ?? []), trimmed] });
        }
        selected.add(trimmed);
        syncCell();
        addInput.value = '';
        renderOptions('');
      } else if (e.key === 'Escape') {
        this.closePopover();
      }
    });

    renderOptions('');
    pop.append(addInput, list);
    this.mountPopover(anchor, pop);
    addInput.focus();
  }

  private openRowMenuPopover(anchor: HTMLElement, rowIdx: number): void {
    const pop = document.createElement('div');
    pop.className = 'csv-row-popover';
    const list = document.createElement('div');
    list.className = 'csv-popover-list';

    const addItem = (label: string, fn: () => void, danger = false) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `csv-popover-item ${danger ? 'is-danger' : ''}`;
      btn.textContent = label;
      btn.addEventListener('click', () => {
        this.closePopover();
        fn();
      });
      list.append(btn);
    };

    const canReorderRows = !this.activeSort && !this.hasActiveFilters();
    if (canReorderRows && rowIdx > 1) {
      addItem('Move row up', () => this.moveRow(rowIdx, rowIdx - 1));
    }
    if (canReorderRows && rowIdx < this.rows.length - 1) {
      addItem('Move row down', () => this.moveRow(rowIdx, rowIdx + 1));
    }
    addItem('Insert row above', () => this.insertRow(rowIdx));
    addItem('Insert row below', () => this.insertRow(rowIdx + 1));
    addItem('Duplicate row', () => this.insertRow(rowIdx + 1, [...this.rows[rowIdx]]));
    addItem('Delete row', () => this.deleteRow(rowIdx), true);

    pop.append(list);
    this.mountPopover(anchor, pop);
  }

  private openFilterBuilderPopover(anchor: HTMLElement, defaultColIdx: number): void {
    const pop = document.createElement('div');
    pop.className = 'csv-filter-popover';

    const title = document.createElement('div');
    title.className = 'csv-popover-section-label';
    title.textContent = 'Add Filter';

    const numCols = this.rows[0]?.length ?? 1;
    let selectedCol = Math.max(0, Math.min(defaultColIdx, numCols - 1));

    const colSelect = document.createElement('select');
    colSelect.className = 'csv-popover-select';
    for (let c = 0; c < numCols; c++) {
      const opt = document.createElement('option');
      opt.value = String(c);
      opt.textContent = this.rows[0]?.[c] || `Column ${colIndexToLetter(c)}`;
      if (c === selectedCol) opt.selected = true;
      colSelect.append(opt);
    }

    const opSelect = document.createElement('select');
    opSelect.className = 'csv-popover-select';

    const valHost = document.createElement('div');
    valHost.className = 'csv-filter-val-host';

    let currentValEl: HTMLInputElement | HTMLSelectElement | null = null;

    const rebuildValueControl = () => {
      valHost.innerHTML = '';
      currentValEl = null;
      const colType = this.getEffectiveColumnType(selectedCol);
      const ops = FILTER_OPS_BY_TYPE[colType] ?? FILTER_OPS_BY_TYPE.text;
      const activeOp = ops.find((o) => o.id === (opSelect.value as FilterOperator)) ?? ops[0];
      if (!activeOp.needsValue) return;

      if (colType === 'single-select' || colType === 'multi-select') {
        const meta = this.getColMeta(selectedCol);
        const choices = collectColumnOptions(this.rows, selectedCol, colType === 'multi-select', meta.options ?? []);
        if (choices.length > 0) {
          const sel = document.createElement('select');
          sel.className = 'csv-popover-select';
          for (const ch of choices) {
            const o = document.createElement('option');
            o.value = ch;
            o.textContent = ch;
            sel.append(o);
          }
          currentValEl = sel;
          valHost.append(sel);
          return;
        }
      }

      const inp = document.createElement('input');
      inp.className = 'csv-popover-input csv-filter-val-input';
      inp.type = colType === 'date' ? 'date' : colType === 'number' ? 'number' : 'text';
      inp.step = colType === 'number' ? 'any' : '';
      inp.placeholder = 'Value…';
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          applyFilter();
        }
      });
      currentValEl = inp;
      valHost.append(inp);
    };

    const rebuildOps = () => {
      const colType = this.getEffectiveColumnType(selectedCol);
      const ops = FILTER_OPS_BY_TYPE[colType] ?? FILTER_OPS_BY_TYPE.text;
      opSelect.innerHTML = '';
      for (const o of ops) {
        const opt = document.createElement('option');
        opt.value = o.id;
        opt.textContent = o.label;
        opSelect.append(opt);
      }
      rebuildValueControl();
    };

    colSelect.addEventListener('change', () => {
      selectedCol = Number(colSelect.value);
      rebuildOps();
    });
    opSelect.addEventListener('change', () => rebuildValueControl());

    const actionsRow = document.createElement('div');
    actionsRow.className = 'csv-filter-actions';

    const applyFilter = () => {
      const colType = this.getEffectiveColumnType(selectedCol);
      const ops = FILTER_OPS_BY_TYPE[colType] ?? FILTER_OPS_BY_TYPE.text;
      const op = (opSelect.value as FilterOperator) || ops[0].id;
      const opDef = ops.find((o) => o.id === op) ?? ops[0];
      const val = opDef.needsValue && currentValEl ? currentValEl.value.trim() : '';
      if (opDef.needsValue && !val) {
        currentValEl?.focus();
        return;
      }
      this.columnFilters.push({
        id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
        colIdx: selectedCol,
        op,
        value: val,
      });
      this.closePopover();
      this.renderTable();
    };

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'csv-filter-apply-btn';
    addBtn.textContent = 'Apply filter';
    addBtn.addEventListener('click', applyFilter);

    actionsRow.append(addBtn);

    rebuildOps();
    pop.append(title, colSelect, opSelect, valHost, actionsRow);
    this.mountPopover(anchor, pop);
    const focusTarget = currentValEl as HTMLElement | null;
    focusTarget?.focus();
  }

  private openSummaryMenuPopover(anchor: HTMLElement, colIdx: number): void {
    const pop = document.createElement('div');
    pop.className = 'csv-summary-popover';
    const current = this.getColMeta(colIdx).summary ?? 'none';

    const list = document.createElement('div');
    list.className = 'csv-popover-list';
    for (const s of SUMMARY_KINDS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `csv-popover-item ${s.id === current ? 'is-active' : ''}`;
      btn.textContent = s.label;
      btn.addEventListener('click', () => {
        this.setColMeta(colIdx, { summary: s.id });
        this.closePopover();
        this.renderTable();
      });
      list.append(btn);
    }
    pop.append(list);
    this.mountPopover(anchor, pop);
  }

  private openFormulaHelpPopover(anchor: HTMLElement): void {
    const pop = document.createElement('div');
    pop.className = 'csv-help-popover';
    pop.innerHTML = `
      <div class="csv-help-title">Formulas &amp; Functions</div>
      <div class="csv-help-desc">Start any cell with <code>=</code> to calculate values.</div>
      <ul class="csv-help-list">
        <li><code>=B2 * C2</code> <span>Basic math (+, -, *, /, ^)</span></li>
        <li><code>=SUM(B2:B10)</code> <span>Sum a range</span></li>
        <li><code>=AVERAGE(B2:B10)</code> <span>Average (or AVG)</span></li>
        <li><code>=MIN(B2:B10)</code> / <code>=MAX(...)</code> <span>Min &amp; max</span></li>
        <li><code>=COUNT(B2:B10)</code> / <code>=COUNTA(...)</code> <span>Count cells</span></li>
        <li><code>=COUNTIF(D2:D10, "true")</code> <span>Conditional count</span></li>
        <li><code>=SUMIF(C2:C10, "Done", B2:B10)</code> <span>Conditional sum</span></li>
        <li><code>=IF(B2&gt;100, "High", "Low")</code> <span>Conditionals</span></li>
        <li><code>=ROUND(B2, 2)</code> / <code>=TODAY()</code> <span>Rounding &amp; date</span></li>
      </ul>
    `;
    this.mountPopover(anchor, pop);
  }
}
