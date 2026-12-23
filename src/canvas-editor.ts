import { marked } from 'marked';
import { parseEmbedUrl } from './embeds';
import { safeSetHTML } from './sanitize';
import { highlightCodeBlocksInContainer } from './syntax-highlight';
import type { Note } from './types';

export type CanvasSide = 'top' | 'right' | 'bottom' | 'left';
export type CanvasEnd = 'none' | 'arrow';
export type CanvasNodeType = 'text' | 'file' | 'link' | 'group' | 'frame';

export interface CanvasNode {
  id: string;
  type: CanvasNodeType;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  text?: string;
  label?: string;
  file?: string;
  subpath?: string;
  url?: string;
  [key: string]: unknown;
}

export interface CanvasEdge {
  id: string;
  fromNode?: string;
  fromSide?: CanvasSide;
  fromEnd?: CanvasEnd;
  toNode?: string;
  toSide?: CanvasSide;
  toEnd?: CanvasEnd;
  color?: string;
  label?: string;
  // Legacy field fallbacks
  from?: string;
  to?: string;
  source?: string;
  target?: string;
  [key: string]: unknown;
}

export interface CanvasData {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  [key: string]: unknown;
}

export interface CanvasEditorOptions {
  parent: HTMLElement;
  doc: string;
  editable?: boolean;
  onChange: (serializedJson: string) => void;
  onWikilinkClick?: (target: string) => void;
  resolveFileNote?: (filePath: string) => Note | null;
  resolveImageUrl?: (src: string) => Promise<string | null>;
  listVaultFiles?: () => Note[];
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;

const OBSIDIAN_COLOR_PRESETS: Record<string, string> = {
  '1': '#e05252', // Red
  '2': '#e08a3c', // Orange
  '3': '#d8b43b', // Yellow
  '4': '#52b26b', // Green
  '5': '#3ca8b8', // Cyan
  '6': '#9a6fe0', // Purple
};

const COLOR_SWATCHES: Array<{ code: string; label: string; hex: string }> = [
  { code: '', label: 'Default', hex: 'transparent' },
  { code: '1', label: 'Red', hex: OBSIDIAN_COLOR_PRESETS['1'] },
  { code: '2', label: 'Orange', hex: OBSIDIAN_COLOR_PRESETS['2'] },
  { code: '3', label: 'Yellow', hex: OBSIDIAN_COLOR_PRESETS['3'] },
  { code: '4', label: 'Green', hex: OBSIDIAN_COLOR_PRESETS['4'] },
  { code: '5', label: 'Cyan', hex: OBSIDIAN_COLOR_PRESETS['5'] },
  { code: '6', label: 'Purple', hex: OBSIDIAN_COLOR_PRESETS['6'] },
];

type ResizeDir = 'nw' | 'n' | 'ne' | 'w' | 'e' | 'sw' | 's' | 'se';

const RESIZE_HANDLES: Array<{ dir: ResizeDir; cursor: string }> = [
  { dir: 'nw', cursor: 'nwse-resize' },
  { dir: 'n', cursor: 'ns-resize' },
  { dir: 'ne', cursor: 'nesw-resize' },
  { dir: 'w', cursor: 'ew-resize' },
  { dir: 'e', cursor: 'ew-resize' },
  { dir: 'sw', cursor: 'nesw-resize' },
  { dir: 's', cursor: 'ns-resize' },
  { dir: 'se', cursor: 'nwse-resize' },
];

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
  }
  return el;
}

function generateCanvasId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function resolveCanvasColor(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (OBSIDIAN_COLOR_PRESETS[trimmed]) return OBSIDIAN_COLOR_PRESETS[trimmed];
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) return trimmed;
  return null;
}

function parseCanvasDocument(raw: string): { data: CanvasData; error: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { data: { nodes: [], edges: [] }, error: null };
  }
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { data: { nodes: [], edges: [] }, error: 'Canvas JSON must be an object.' };
    }
    const nodes = Array.isArray(parsed.nodes) ? (parsed.nodes as CanvasNode[]) : [];
    const edges = Array.isArray(parsed.edges)
      ? (parsed.edges as CanvasEdge[])
      : Array.isArray(parsed.connections)
        ? (parsed.connections as CanvasEdge[])
        : [];
    return {
      data: {
        ...parsed,
        nodes: nodes.map((n) => ({
          ...n,
          id: n.id || generateCanvasId(),
          type: (n.type as CanvasNodeType) || 'text',
          x: Number.isFinite(n.x) ? n.x : 0,
          y: Number.isFinite(n.y) ? n.y : 0,
          width: Number.isFinite(n.width) && n.width > 0 ? n.width : 240,
          height: Number.isFinite(n.height) && n.height > 0 ? n.height : 120,
        })),
        edges: edges.map((e) => ({
          ...e,
          id: e.id || generateCanvasId(),
        })),
      },
      error: null,
    };
  } catch (err) {
    return {
      data: { nodes: [], edges: [] },
      error: err instanceof Error ? err.message : 'Invalid JSON',
    };
  }
}

export function getCanvasCounts(raw: string): { nodes: number; edges: number } {
  const { data } = parseCanvasDocument(raw);
  return { nodes: data.nodes.length, edges: data.edges.length };
}

function getEdgeFromId(edge: CanvasEdge): string | undefined {
  return edge.fromNode ?? edge.from ?? edge.source;
}

function getEdgeToId(edge: CanvasEdge): string | undefined {
  return edge.toNode ?? edge.to ?? edge.target;
}

function isGroupNode(node: CanvasNode): boolean {
  return node.type === 'group' || node.type === 'frame';
}

function getCanvasBounds(nodes: CanvasNode[]): [number, number, number, number] {
  if (nodes.length === 0) return [-400, -300, 1200, 800];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    const w = node.width || 200;
    const h = node.height || 100;
    if (node.x < minX) minX = node.x;
    if (node.y < minY) minY = node.y;
    if (node.x + w > maxX) maxX = node.x + w;
    if (node.y + h > maxY) maxY = node.y + h;
  }
  const pad = 80;
  const width = Math.max(400, maxX - minX + pad * 2);
  const height = Math.max(300, maxY - minY + pad * 2);
  return [minX - pad, minY - pad, width, height];
}

function getSideAnchor(node: CanvasNode, side: CanvasSide): { x: number; y: number } {
  const w = node.width || 200;
  const h = node.height || 100;
  switch (side) {
    case 'top':
      return { x: node.x + w / 2, y: node.y };
    case 'bottom':
      return { x: node.x + w / 2, y: node.y + h };
    case 'left':
      return { x: node.x, y: node.y + h / 2 };
    case 'right':
      return { x: node.x + w, y: node.y + h / 2 };
  }
}

function pickBestSides(src: CanvasNode, tgt: CanvasNode): { fromSide: CanvasSide; toSide: CanvasSide } {
  const scx = src.x + (src.width || 200) / 2;
  const scy = src.y + (src.height || 100) / 2;
  const tcx = tgt.x + (tgt.width || 200) / 2;
  const tcy = tgt.y + (tgt.height || 100) / 2;
  const dx = tcx - scx;
  const dy = tcy - scy;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { fromSide: 'right', toSide: 'left' }
      : { fromSide: 'left', toSide: 'right' };
  }
  return dy >= 0
    ? { fromSide: 'bottom', toSide: 'top' }
    : { fromSide: 'top', toSide: 'bottom' };
}

function sideVector(side: CanvasSide): { x: number; y: number } {
  switch (side) {
    case 'top':
      return { x: 0, y: -1 };
    case 'bottom':
      return { x: 0, y: 1 };
    case 'left':
      return { x: -1, y: 0 };
    case 'right':
      return { x: 1, y: 0 };
  }
}

function computeEdgeGeometry(edge: CanvasEdge, src: CanvasNode, tgt: CanvasNode): {
  pathData: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  startAngle: number;
  endAngle: number;
  midX: number;
  midY: number;
} {
  const fallbackSides = pickBestSides(src, tgt);
  const fromSide = edge.fromSide ?? fallbackSides.fromSide;
  const toSide = edge.toSide ?? fallbackSides.toSide;

  const p1 = getSideAnchor(src, fromSide);
  const p2 = getSideAnchor(tgt, toSide);
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const offset = Math.max(40, Math.min(160, dist * 0.4));

  const v1 = sideVector(fromSide);
  const v2 = sideVector(toSide);

  const cx1 = p1.x + v1.x * offset;
  const cy1 = p1.y + v1.y * offset;
  const cx2 = p2.x + v2.x * offset;
  const cy2 = p2.y + v2.y * offset;

  const pathData = `M${p1.x},${p1.y} C${cx1},${cy1} ${cx2},${cy2} ${p2.x},${p2.y}`;
  const endAngle = Math.atan2(p2.y - cy2, p2.x - cx2);
  const startAngle = Math.atan2(p1.y - cy1, p1.x - cx1);

  // Cubic Bezier midpoint at t = 0.5
  const midX = 0.125 * p1.x + 0.375 * cx1 + 0.375 * cx2 + 0.125 * p2.x;
  const midY = 0.125 * p1.y + 0.375 * cy1 + 0.375 * cy2 + 0.125 * p2.y;

  return {
    pathData,
    x1: p1.x,
    y1: p1.y,
    x2: p2.x,
    y2: p2.y,
    startAngle,
    endAngle,
    midX,
    midY,
  };
}

function arrowPolygonPoints(x: number, y: number, angle: number, size = 10): string {
  const x1 = x - size * Math.cos(angle - Math.PI / 6);
  const y1 = y - size * Math.sin(angle - Math.PI / 6);
  const x2 = x - size * Math.cos(angle + Math.PI / 6);
  const y2 = y - size * Math.sin(angle + Math.PI / 6);
  return `${x1},${y1} ${x},${y} ${x2},${y2}`;
}

function preprocessCanvasMarkdown(md: string): string {
  if (!md) return '';
  let out = md.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
  // ==highlight==
  out = out.replace(
    /(?<!=)==(?!=)(?!\s)((?:[^=\n]|=(?!=))*?[^\s=])(?<!=)==(?!=)/g,
    '<mark>$1</mark>',
  );
  // Obsidian callouts > [!type] Title
  out = out.replace(/^> \[!([a-zA-Z0-9_-]+)\](.*)$/gim, (_m, type: string, rest: string) => {
    const label = type.charAt(0).toUpperCase() + type.slice(1).toLowerCase();
    const title = rest.trim();
    return title ? `> **${label}: ${title}**` : `> **${label}**`;
  });
  // Wikilinks [[target|alias]] and [[target]]
  out = out.replace(
    /\[\[([^\]|\n]+?)(?:\|([^\]\n]+?))?\]\]/g,
    (_m, rawTarget: string, rawAlias?: string) => {
      const target = rawTarget.trim();
      const display = (rawAlias ?? target).trim();
      return `[${display}](#wikilink:${encodeURIComponent(target)})`;
    },
  );
  return out;
}

function formatLinkHost(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    return u.hostname.replace(/^www\./, '');
  } catch {
    return rawUrl.trim() || 'Link';
  }
}

export class CanvasEditor {
  private readonly parent: HTMLElement;
  private readonly editable: boolean;
  private readonly onChange: (serializedJson: string) => void;
  private readonly onWikilinkClick?: (target: string) => void;
  private readonly resolveFileNote?: (filePath: string) => Note | null;
  private readonly resolveImageUrl?: (src: string) => Promise<string | null>;
  private readonly listVaultFiles?: () => Note[];

  private data: CanvasData;
  private parseError: string | null;

  private viewBox: [number, number, number, number];
  private baseViewWidth: number;
  private isFullscreen = false;

  private selectedNodeId: string | null = null;
  private selectedEdgeId: string | null = null;
  private editingNodeId: string | null = null;
  private connectMode = false;
  private connectSourceId: string | null = null;

  private isPanning = false;
  private lastMouse = { x: 0, y: 0 };
  private dragState: {
    nodeIds: Set<string>;
    startClientX: number;
    startClientY: number;
    initialPositions: Map<string, { x: number; y: number }>;
    moved: boolean;
  } | null = null;
  private resizeState: {
    nodeId: string;
    dir: ResizeDir;
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
    moved: boolean;
  } | null = null;

  private rootEl!: HTMLDivElement;
  private stageEl!: HTMLDivElement;
  private svgEl!: SVGSVGElement;
  private groupsLayer!: SVGGElement;
  private edgesLayer!: SVGGElement;
  private nodesLayer!: SVGGElement;
  private overlayLayer!: SVGGElement;
  private zoomReadoutEl!: HTMLSpanElement;
  private statusHintEl!: HTMLDivElement;
  private contextBarEl!: HTMLDivElement;
  private connectBtnEl: HTMLButtonElement | null = null;
  private fullscreenBtnEl!: HTMLButtonElement;
  private vaultDatalistId = `canvas-files-${generateCanvasId()}`;

  private readonly boundMouseMove: (e: MouseEvent) => void;
  private readonly boundMouseUp: () => void;
  private readonly boundKeyDown: (e: KeyboardEvent) => void;
  private destroyed = false;

  constructor(options: CanvasEditorOptions) {
    this.parent = options.parent;
    this.editable = options.editable ?? true;
    this.onChange = options.onChange;
    this.onWikilinkClick = options.onWikilinkClick;
    this.resolveFileNote = options.resolveFileNote;
    this.resolveImageUrl = options.resolveImageUrl;
    this.listVaultFiles = options.listVaultFiles;

    const parsed = parseCanvasDocument(options.doc);
    this.data = parsed.data;
    this.parseError = parsed.error;

    this.viewBox = getCanvasBounds(this.data.nodes);
    this.baseViewWidth = this.viewBox[2];

    this.boundMouseMove = this.handleWindowMouseMove.bind(this);
    this.boundMouseUp = this.handleWindowMouseUp.bind(this);
    this.boundKeyDown = this.handleWindowKeyDown.bind(this);

    this.mount();
  }

  private mount(): void {
    this.parent.innerHTML = '';

    this.rootEl = document.createElement('div');
    this.rootEl.className = 'canvas-root';

    if (this.parseError) {
      const errBox = document.createElement('div');
      errBox.className = 'canvas-error-state';
      errBox.innerHTML = `
        <h3>Could not parse Canvas JSON</h3>
        <p></p>
        <p class="canvas-error-hint">Switch to <strong>JSON</strong> mode in the toolbar to inspect or fix the file.</p>
      `;
      errBox.querySelector('p')!.textContent = this.parseError;
      this.rootEl.appendChild(errBox);
      this.parent.appendChild(this.rootEl);
      return;
    }

    this.stageEl = document.createElement('div');
    this.stageEl.className = 'canvas-stage';

    this.svgEl = createSvgEl('svg', {
      class: 'canvas-svg',
      width: '100%',
      height: '100%',
      viewBox: this.viewBox.join(' '),
    });

    this.groupsLayer = createSvgEl('g', { class: 'canvas-layer-groups' });
    this.edgesLayer = createSvgEl('g', { class: 'canvas-layer-edges' });
    this.nodesLayer = createSvgEl('g', { class: 'canvas-layer-nodes' });
    this.overlayLayer = createSvgEl('g', { class: 'canvas-layer-overlay' });

    this.svgEl.append(this.groupsLayer, this.edgesLayer, this.nodesLayer, this.overlayLayer);
    this.stageEl.appendChild(this.svgEl);

    // Floating zoom & view controls (top-right)
    const zoomControls = document.createElement('div');
    zoomControls.className = 'canvas-floating-panel canvas-zoom-controls';

    const zoomInBtn = this.makeControlButton('+', 'Zoom in', () => this.zoomBy(1 / 1.2));
    this.zoomReadoutEl = document.createElement('span');
    this.zoomReadoutEl.className = 'canvas-zoom-readout';
    this.zoomReadoutEl.textContent = '100%';
    const zoomOutBtn = this.makeControlButton('−', 'Zoom out', () => this.zoomBy(1.2));
    const fitBtn = this.makeControlButton('Fit', 'Fit canvas to view', () => this.fitToView());
    fitBtn.classList.add('canvas-btn-text');

    this.fullscreenBtnEl = this.makeControlButton('', 'Toggle fullscreen (Esc to exit)', () =>
      this.toggleFullscreen(),
    );
    this.fullscreenBtnEl.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>`;

    zoomControls.append(zoomInBtn, this.zoomReadoutEl, zoomOutBtn, fitBtn, this.fullscreenBtnEl);
    this.stageEl.appendChild(zoomControls);

    // Status hint banner (for connect mode)
    this.statusHintEl = document.createElement('div');
    this.statusHintEl.className = 'canvas-status-hint';
    this.statusHintEl.hidden = true;
    this.stageEl.appendChild(this.statusHintEl);

    // Contextual selection bar (top-left: color swatches + delete)
    this.contextBarEl = document.createElement('div');
    this.contextBarEl.className = 'canvas-floating-panel canvas-context-bar';
    this.contextBarEl.hidden = true;
    this.stageEl.appendChild(this.contextBarEl);

    // Bottom-left editing toolbar
    if (this.editable) {
      const toolbar = document.createElement('div');
      toolbar.className = 'canvas-floating-panel canvas-edit-toolbar';

      const addCardBtn = this.makeControlButton('+ Card', 'Add text card', () => this.addTextNode());
      addCardBtn.classList.add('canvas-btn-pill');

      const addGroupBtn = this.makeControlButton('+ Group', 'Add group container', () =>
        this.addGroupNode(),
      );
      addGroupBtn.classList.add('canvas-btn-pill');

      const addFileBtn = this.makeControlButton('+ File', 'Embed a vault note or image', () =>
        this.addFileNode(),
      );
      addFileBtn.classList.add('canvas-btn-pill');

      const addLinkBtn = this.makeControlButton('+ Link', 'Add a web link card', () =>
        this.addLinkNode(),
      );
      addLinkBtn.classList.add('canvas-btn-pill');

      this.connectBtnEl = this.makeControlButton('Draw Arrow', 'Connect two cards with an arrow', () =>
        this.toggleConnectMode(),
      );
      this.connectBtnEl.classList.add('canvas-btn-pill');

      toolbar.append(addCardBtn, addGroupBtn, addFileBtn, addLinkBtn, this.connectBtnEl);
      this.stageEl.appendChild(toolbar);

      // Datalist of vault files for File node inline editing
      if (this.listVaultFiles) {
        const datalist = document.createElement('datalist');
        datalist.id = this.vaultDatalistId;
        for (const note of this.listVaultFiles()) {
          const opt = document.createElement('option');
          opt.value = note.name;
          datalist.appendChild(opt);
        }
        this.rootEl.appendChild(datalist);
      }
    }

    this.rootEl.appendChild(this.stageEl);
    this.parent.appendChild(this.rootEl);

    // Wire stage events
    this.svgEl.addEventListener('wheel', (e) => this.handleWheel(e), { passive: false });
    this.stageEl.addEventListener('mousedown', (e) => this.handleStageMouseDown(e));

    window.addEventListener('mousemove', this.boundMouseMove);
    window.addEventListener('mouseup', this.boundMouseUp);
    window.addEventListener('keydown', this.boundKeyDown);

    this.renderScene();
    this.updateZoomReadout();
  }

  public destroy(): void {
    this.destroyed = true;
    window.removeEventListener('mousemove', this.boundMouseMove);
    window.removeEventListener('mouseup', this.boundMouseUp);
    window.removeEventListener('keydown', this.boundKeyDown);
    document.body.classList.remove('canvas-resizing');
    if (this.isFullscreen && this.rootEl.parentElement === document.body) {
      this.rootEl.remove();
    }
  }

  private makeControlButton(label: string, title: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'canvas-ctrl-btn';
    btn.textContent = label;
    btn.title = title;
    btn.addEventListener('mousedown', (e) => e.stopPropagation());
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    return btn;
  }

  private emitChange(): void {
    const serialized = JSON.stringify(this.data, null, 2);
    this.onChange(serialized);
  }

  private applyViewBox(): void {
    this.svgEl.setAttribute('viewBox', this.viewBox.join(' '));
    this.updateZoomReadout();
  }

  private updateZoomReadout(): void {
    if (!this.zoomReadoutEl) return;
    const pct = Math.round((this.baseViewWidth / this.viewBox[2]) * 100);
    this.zoomReadoutEl.textContent = `${pct}%`;
  }

  private zoomBy(scaleFactor: number): void {
    const [x, y, w, h] = this.viewBox;
    const nextW = w * scaleFactor;
    const nextH = h * scaleFactor;
    const zoom = this.baseViewWidth / nextW;
    if (zoom < 0.1 || zoom > 10) return;
    this.viewBox = [x + (w - nextW) / 2, y + (h - nextH) / 2, nextW, nextH];
    this.applyViewBox();
  }

  private fitToView(): void {
    this.viewBox = getCanvasBounds(this.data.nodes);
    this.baseViewWidth = this.viewBox[2];
    this.applyViewBox();
  }

  private toggleFullscreen(): void {
    this.isFullscreen = !this.isFullscreen;
    if (this.isFullscreen) {
      this.rootEl.classList.add('is-fullscreen');
      document.body.appendChild(this.rootEl);
    } else {
      this.rootEl.classList.remove('is-fullscreen');
      this.parent.appendChild(this.rootEl);
    }
  }

  private toggleConnectMode(forceOff = false): void {
    this.connectMode = forceOff ? false : !this.connectMode;
    this.connectSourceId = null;
    if (this.connectBtnEl) {
      this.connectBtnEl.classList.toggle('active', this.connectMode);
      this.connectBtnEl.textContent = this.connectMode ? 'Cancel Arrow' : 'Draw Arrow';
    }
    this.updateStatusHint();
    this.renderSelectionOverlay();
  }

  private updateStatusHint(): void {
    if (!this.connectMode) {
      this.statusHintEl.hidden = true;
      return;
    }
    this.statusHintEl.hidden = false;
    this.statusHintEl.textContent = this.connectSourceId
      ? 'Now click the target card to connect (Esc to cancel)'
      : 'Click a source card to start an arrow (Esc to cancel)';
  }

  private handleWheel(e: WheelEvent): void {
    e.preventDefault();
    const rect = this.svgEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const [x, y, w, h] = this.viewBox;
    if (e.ctrlKey || e.metaKey) {
      const scaleFactor = Math.exp(e.deltaY * 0.005);
      const nextW = w * scaleFactor;
      const nextH = h * scaleFactor;
      const zoom = this.baseViewWidth / nextW;
      if (zoom < 0.1 || zoom > 10) return;

      const mx = ((e.clientX - rect.left) / rect.width) * w + x;
      const my = ((e.clientY - rect.top) / rect.height) * h + y;
      this.viewBox = [mx - (mx - x) * scaleFactor, my - (my - y) * scaleFactor, nextW, nextH];
      this.applyViewBox();
    } else {
      const dx = (e.deltaX * w) / rect.width;
      const dy = (e.deltaY * h) / rect.height;
      this.viewBox = [x + dx, y + dy, w, h];
      this.applyViewBox();
    }
  }

  private handleStageMouseDown(e: MouseEvent): void {
    if (e.button !== 0) return;
    const target = e.target as Element | null;
    if (!target) return;
    // Ignore clicks on floating UI controls or inside active inputs
    if (target.closest('.canvas-floating-panel') || target.closest('.canvas-inline-editor')) {
      return;
    }
    // Only pan when clicking the SVG background itself (not a node/edge)
    if (target === this.svgEl || target === this.stageEl) {
      if (this.editingNodeId) {
        // Blur active input so it commits cleanly
        (document.activeElement as HTMLElement | null)?.blur?.();
      }
      this.selectedNodeId = null;
      this.selectedEdgeId = null;
      if (this.connectMode) {
        this.toggleConnectMode(true);
      }
      this.isPanning = true;
      this.lastMouse = { x: e.clientX, y: e.clientY };
      this.stageEl.classList.add('is-panning');
      this.updateSelectionVisuals();
    }
  }

  private handleWindowMouseMove(e: MouseEvent): void {
    if (this.destroyed) return;
    const rect = this.svgEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const scaleX = this.viewBox[2] / rect.width;
    const scaleY = this.viewBox[3] / rect.height;

    if (this.isPanning) {
      const dx = (e.clientX - this.lastMouse.x) * scaleX;
      const dy = (e.clientY - this.lastMouse.y) * scaleY;
      this.viewBox = [this.viewBox[0] - dx, this.viewBox[1] - dy, this.viewBox[2], this.viewBox[3]];
      this.lastMouse = { x: e.clientX, y: e.clientY };
      this.applyViewBox();
      return;
    }

    if (this.resizeState) {
      const st = this.resizeState;
      const node = this.data.nodes.find((n) => n.id === st.nodeId);
      if (!node) return;
      const dx = (e.clientX - st.startClientX) * scaleX;
      const dy = (e.clientY - st.startClientY) * scaleY;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) st.moved = true;

      const minW = isGroupNode(node) ? 140 : 100;
      const minH = isGroupNode(node) ? 90 : 50;
      let newW = st.startWidth;
      let newH = st.startHeight;
      let newX = st.startX;
      let newY = st.startY;

      if (st.dir.includes('e')) newW = Math.max(minW, st.startWidth + dx);
      if (st.dir.includes('w')) {
        const cand = st.startWidth - dx;
        if (cand >= minW) {
          newW = cand;
          newX = st.startX + dx;
        } else {
          newW = minW;
          newX = st.startX + (st.startWidth - minW);
        }
      }
      if (st.dir.includes('s')) newH = Math.max(minH, st.startHeight + dy);
      if (st.dir.includes('n')) {
        const cand = st.startHeight - dy;
        if (cand >= minH) {
          newH = cand;
          newY = st.startY + dy;
        } else {
          newH = minH;
          newY = st.startY + (st.startHeight - minH);
        }
      }

      node.x = Math.round(newX);
      node.y = Math.round(newY);
      node.width = Math.round(newW);
      node.height = Math.round(newH);

      this.syncNodeGeometryInDom(node);
      this.renderEdges();
      this.renderSelectionOverlay();
      return;
    }

    if (this.dragState) {
      const st = this.dragState;
      const dx = (e.clientX - st.startClientX) * scaleX;
      const dy = (e.clientY - st.startClientY) * scaleY;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) st.moved = true;

      for (const id of st.nodeIds) {
        const node = this.data.nodes.find((n) => n.id === id);
        const init = st.initialPositions.get(id);
        if (!node || !init) continue;
        node.x = Math.round(init.x + dx);
        node.y = Math.round(init.y + dy);
        this.syncNodeGeometryInDom(node);
      }
      this.renderEdges();
      this.renderSelectionOverlay();
    }
  }

  private handleWindowMouseUp(): void {
    if (this.destroyed) return;
    if (this.isPanning) {
      this.isPanning = false;
      this.stageEl.classList.remove('is-panning');
    }
    if (this.resizeState) {
      const moved = this.resizeState.moved;
      this.resizeState = null;
      document.body.classList.remove('canvas-resizing');
      if (moved) this.emitChange();
    }
    if (this.dragState) {
      const moved = this.dragState.moved;
      this.dragState = null;
      if (moved) this.emitChange();
    }
  }

  private handleWindowKeyDown(e: KeyboardEvent): void {
    if (this.destroyed) return;
    if (e.key === 'Escape') {
      if (this.connectMode) {
        this.toggleConnectMode(true);
        return;
      }
      if (this.isFullscreen) {
        this.toggleFullscreen();
        return;
      }
    }

    if (!this.editable) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.isContentEditable)
      ) {
        return;
      }
      if (this.selectedNodeId || this.selectedEdgeId) {
        e.preventDefault();
        this.deleteSelection();
      }
    }
  }

  private deleteSelection(): void {
    if (this.selectedNodeId) {
      const targetId = this.selectedNodeId;
      this.data.nodes = this.data.nodes.filter((n) => n.id !== targetId);
      this.data.edges = this.data.edges.filter(
        (ed) => getEdgeFromId(ed) !== targetId && getEdgeToId(ed) !== targetId,
      );
      this.selectedNodeId = null;
      this.editingNodeId = null;
      this.renderScene();
      this.emitChange();
    } else if (this.selectedEdgeId) {
      const targetEdgeId = this.selectedEdgeId;
      this.data.edges = this.data.edges.filter((ed) => ed.id !== targetEdgeId);
      this.selectedEdgeId = null;
      this.renderEdges();
      this.updateSelectionVisuals();
      this.emitChange();
    }
  }

  private setSelectionColor(colorCode: string): void {
    if (this.selectedNodeId) {
      const node = this.data.nodes.find((n) => n.id === this.selectedNodeId);
      if (!node) return;
      if (colorCode) node.color = colorCode;
      else delete node.color;
      this.renderScene();
      this.emitChange();
    } else if (this.selectedEdgeId) {
      const edge = this.data.edges.find((ed) => ed.id === this.selectedEdgeId);
      if (!edge) return;
      if (colorCode) edge.color = colorCode;
      else delete edge.color;
      this.renderEdges();
      this.updateSelectionVisuals();
      this.emitChange();
    }
  }

  private getViewportCenterOffset(): { x: number; y: number } {
    const jitter = Math.floor((Math.random() - 0.5) * 40);
    return {
      x: Math.round(this.viewBox[0] + this.viewBox[2] * 0.35 + jitter),
      y: Math.round(this.viewBox[1] + this.viewBox[3] * 0.3 + jitter),
    };
  }

  private addTextNode(): void {
    const pos = this.getViewportCenterOffset();
    const node: CanvasNode = {
      id: generateCanvasId(),
      type: 'text',
      x: pos.x,
      y: pos.y,
      width: 260,
      height: 130,
      text: 'Double-click to edit',
    };
    this.data.nodes.push(node);
    this.selectedNodeId = node.id;
    this.selectedEdgeId = null;
    this.editingNodeId = node.id;
    this.renderScene();
    this.emitChange();
  }

  private addGroupNode(): void {
    const pos = this.getViewportCenterOffset();
    const group: CanvasNode = {
      id: generateCanvasId(),
      type: 'group',
      x: pos.x - 40,
      y: pos.y - 40,
      width: 440,
      height: 300,
      label: 'New Group',
    };
    this.data.nodes.unshift(group);
    this.selectedNodeId = group.id;
    this.selectedEdgeId = null;
    this.editingNodeId = group.id;
    this.renderScene();
    this.emitChange();
  }

  private addFileNode(): void {
    const pos = this.getViewportCenterOffset();
    const firstFile = this.listVaultFiles?.().find((n) => !n.name.endsWith('.canvas'))?.name ?? '';
    const node: CanvasNode = {
      id: generateCanvasId(),
      type: 'file',
      x: pos.x,
      y: pos.y,
      width: 300,
      height: 200,
      file: firstFile,
    };
    this.data.nodes.push(node);
    this.selectedNodeId = node.id;
    this.selectedEdgeId = null;
    this.editingNodeId = node.id;
    this.renderScene();
    this.emitChange();
  }

  private addLinkNode(): void {
    const pos = this.getViewportCenterOffset();
    const node: CanvasNode = {
      id: generateCanvasId(),
      type: 'link',
      x: pos.x,
      y: pos.y,
      width: 280,
      height: 120,
      url: 'https://',
    };
    this.data.nodes.push(node);
    this.selectedNodeId = node.id;
    this.selectedEdgeId = null;
    this.editingNodeId = node.id;
    this.renderScene();
    this.emitChange();
  }

  private renderScene(): void {
    this.groupsLayer.innerHTML = '';
    this.nodesLayer.innerHTML = '';

    for (const node of this.data.nodes) {
      if (isGroupNode(node)) {
        this.groupsLayer.appendChild(this.buildGroupElement(node));
      } else {
        this.nodesLayer.appendChild(this.buildNodeElement(node));
      }
    }

    this.renderEdges();
    this.updateSelectionVisuals();
  }

  private syncNodeGeometryInDom(node: CanvasNode): void {
    const g = this.svgEl.querySelector<SVGGElement>(`g[data-node-id="${CSS.escape(node.id)}"]`);
    if (!g) return;
    const rect = g.querySelector<SVGRectElement>('.canvas-node-rect');
    if (rect) {
      rect.setAttribute('x', String(node.x));
      rect.setAttribute('y', String(node.y));
      rect.setAttribute('width', String(node.width));
      rect.setAttribute('height', String(node.height));
    }
    const fo = g.querySelector<SVGForeignObjectElement>('foreignObject');
    if (fo) {
      if (isGroupNode(node)) {
        fo.setAttribute('x', String(node.x + 12));
        fo.setAttribute('y', String(node.y + 8));
        fo.setAttribute('width', String(Math.max(80, node.width - 24)));
      } else {
        fo.setAttribute('x', String(node.x));
        fo.setAttribute('y', String(node.y));
        fo.setAttribute('width', String(node.width));
        fo.setAttribute('height', String(node.height));
      }
    }
    const groupLabel = g.querySelector<SVGTextElement>('.canvas-group-label');
    if (groupLabel) {
      groupLabel.setAttribute('x', String(node.x + 16));
      groupLabel.setAttribute('y', String(node.y + 28));
    }
  }

  private buildGroupElement(group: CanvasNode): SVGGElement {
    const g = createSvgEl('g', {
      class: 'canvas-group',
      'data-node-id': group.id,
    });

    const accent = resolveCanvasColor(group.color);
    const rect = createSvgEl('rect', {
      class: 'canvas-node-rect canvas-group-rect',
      x: group.x,
      y: group.y,
      width: group.width,
      height: group.height,
      rx: 14,
      ry: 14,
    });
    if (accent) {
      rect.style.fill = `color-mix(in srgb, ${accent} 11%, var(--bg-surface))`;
      rect.style.stroke = `color-mix(in srgb, ${accent} 55%, var(--border-strong))`;
    }
    g.appendChild(rect);

    if (this.editingNodeId === group.id && this.editable) {
      const fo = createSvgEl('foreignObject', {
        x: group.x + 12,
        y: group.y + 8,
        width: Math.max(120, group.width - 24),
        height: 36,
      });
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'canvas-inline-editor canvas-group-input';
      input.value = group.label || '';
      input.placeholder = 'Group label...';
      input.addEventListener('mousedown', (e) => e.stopPropagation());
      input.addEventListener('click', (e) => e.stopPropagation());
      const commit = () => {
        group.label = input.value.trim() || 'Group';
        this.editingNodeId = null;
        this.renderScene();
        this.emitChange();
      };
      input.addEventListener('blur', commit);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          input.blur();
        }
      });
      fo.appendChild(input);
      g.appendChild(fo);
      queueMicrotask(() => {
        input.focus();
        input.select();
      });
    } else {
      const label = createSvgEl('text', {
        class: 'canvas-group-label',
        x: group.x + 16,
        y: group.y + 28,
      });
      label.textContent = group.label || '';
      g.appendChild(label);
    }

    g.addEventListener('mousedown', (e) => this.handleNodeMouseDown(e, group));
    g.addEventListener('click', (e) => this.handleNodeClick(e, group));
    g.addEventListener('dblclick', (e) => {
      if (!this.editable) return;
      e.stopPropagation();
      e.preventDefault();
      this.selectedNodeId = group.id;
      this.editingNodeId = group.id;
      this.renderScene();
    });

    return g;
  }

  private buildNodeElement(node: CanvasNode): SVGGElement {
    const g = createSvgEl('g', {
      class: `canvas-node canvas-node-${node.type}`,
      'data-node-id': node.id,
    });

    const accent = resolveCanvasColor(node.color);
    const rect = createSvgEl('rect', {
      class: 'canvas-node-rect',
      x: node.x,
      y: node.y,
      width: node.width,
      height: node.height,
      rx: 10,
      ry: 10,
    });
    if (accent) {
      rect.style.fill = `color-mix(in srgb, ${accent} 14%, var(--bg-surface))`;
      rect.style.stroke = `color-mix(in srgb, ${accent} 60%, var(--border-strong))`;
    }
    g.appendChild(rect);

    const fo = createSvgEl('foreignObject', {
      x: node.x,
      y: node.y,
      width: node.width,
      height: node.height,
    });

    const card = document.createElement('div');
    card.className = `canvas-card canvas-card-${node.type}`;

    if (this.editingNodeId === node.id && this.editable) {
      this.renderInlineNodeEditor(card, node);
    } else if (node.type === 'file') {
      this.renderFileNodeContent(card, node);
    } else if (node.type === 'link') {
      this.renderLinkNodeContent(card, node);
    } else {
      this.renderTextNodeContent(card, node);
    }

    fo.appendChild(card);
    g.appendChild(fo);

    g.addEventListener('mousedown', (e) => this.handleNodeMouseDown(e, node));
    g.addEventListener('click', (e) => this.handleNodeClick(e, node));
    g.addEventListener('dblclick', (e) => {
      if (!this.editable) return;
      if ((e.target as Element | null)?.closest('a, button, input, textarea')) return;
      e.stopPropagation();
      e.preventDefault();
      this.selectedNodeId = node.id;
      this.editingNodeId = node.id;
      this.renderScene();
    });

    return g;
  }

  private renderTextNodeContent(container: HTMLElement, node: CanvasNode): void {
    const body = document.createElement('div');
    body.className = 'canvas-card-markdown';
    const raw = node.text ?? node.label ?? '';
    const html = marked.parse(preprocessCanvasMarkdown(raw), { async: false }) as string;
    void safeSetHTML(body, html).then(() => {
      if (this.destroyed) return;
      void highlightCodeBlocksInContainer(body);
      for (const link of body.querySelectorAll<HTMLAnchorElement>('a[href]')) {
        const href = link.getAttribute('href') ?? '';
        if (href.startsWith('#wikilink:')) {
          link.classList.add('wikilink');
          const target = decodeURIComponent(href.slice('#wikilink:'.length));
          link.addEventListener('mousedown', (e) => e.stopPropagation());
          link.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.onWikilinkClick?.(target);
          });
        } else if (/^https?:\/\//i.test(href)) {
          link.addEventListener('mousedown', (e) => e.stopPropagation());
          link.addEventListener('click', (e) => e.stopPropagation());
        }
      }
    });
    container.appendChild(body);
  }

  private renderFileNodeContent(container: HTMLElement, node: CanvasNode): void {
    const filePath = (node.file ?? '').trim();
    const fileName = filePath.split('/').pop() || filePath || 'Untitled file';

    const header = document.createElement('div');
    header.className = 'canvas-card-header';

    const titleSpan = document.createElement('span');
    titleSpan.className = 'canvas-card-header-title';
    titleSpan.title = filePath;
    titleSpan.textContent = node.subpath ? `${fileName}${node.subpath}` : fileName;
    header.appendChild(titleSpan);

    const isImage = IMAGE_EXT_RE.test(filePath);
    if (!isImage && filePath && this.onWikilinkClick) {
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'canvas-card-action';
      openBtn.textContent = 'Open ↗';
      openBtn.title = `Open ${fileName}`;
      openBtn.addEventListener('mousedown', (e) => e.stopPropagation());
      openBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onWikilinkClick?.(filePath);
      });
      header.appendChild(openBtn);
    }

    container.appendChild(header);

    const body = document.createElement('div');
    body.className = 'canvas-card-file-body';

    if (!filePath) {
      const empty = document.createElement('div');
      empty.className = 'canvas-card-placeholder';
      empty.textContent = 'Double-click to set a file path';
      body.appendChild(empty);
    } else if (isImage) {
      const imgWrap = document.createElement('div');
      imgWrap.className = 'canvas-card-image-wrap';
      const placeholder = document.createElement('div');
      placeholder.className = 'canvas-card-placeholder';
      placeholder.textContent = 'Loading image...';
      imgWrap.appendChild(placeholder);
      body.appendChild(imgWrap);

      if (this.resolveImageUrl) {
        void this.resolveImageUrl(filePath).then((url) => {
          if (this.destroyed) return;
          imgWrap.innerHTML = '';
          if (url) {
            const img = document.createElement('img');
            img.src = url;
            img.alt = fileName;
            img.className = 'canvas-card-image';
            img.draggable = false;
            imgWrap.appendChild(img);
          } else {
            const missing = document.createElement('div');
            missing.className = 'canvas-card-placeholder';
            missing.textContent = `Image not found: ${fileName}`;
            imgWrap.appendChild(missing);
          }
        });
      } else {
        placeholder.textContent = fileName;
      }
    } else {
      const resolvedNote = this.resolveFileNote?.(filePath) ?? null;
      if (resolvedNote) {
        const mdBody = document.createElement('div');
        mdBody.className = 'canvas-card-markdown';
        const snippetSource = resolvedNote.content.slice(0, 1800);
        const html = marked.parse(preprocessCanvasMarkdown(snippetSource), { async: false }) as string;
        void safeSetHTML(mdBody, html).then(() => {
          if (this.destroyed) return;
          for (const link of mdBody.querySelectorAll<HTMLAnchorElement>('a[href]')) {
            const href = link.getAttribute('href') ?? '';
            if (href.startsWith('#wikilink:')) {
              link.classList.add('wikilink');
              const target = decodeURIComponent(href.slice('#wikilink:'.length));
              link.addEventListener('mousedown', (e) => e.stopPropagation());
              link.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.onWikilinkClick?.(target);
              });
            }
          }
        });
        body.appendChild(mdBody);
      } else {
        const missing = document.createElement('div');
        missing.className = 'canvas-card-placeholder';
        missing.textContent = `Linked file not in current folder: ${filePath}`;
        body.appendChild(missing);
      }
    }

    container.appendChild(body);
  }

  private renderLinkNodeContent(container: HTMLElement, node: CanvasNode): void {
    const rawUrl = (node.url ?? '').trim();
    const isSafeUrl = /^https?:\/\//i.test(rawUrl);

    const header = document.createElement('div');
    header.className = 'canvas-card-header';

    const hostSpan = document.createElement('span');
    hostSpan.className = 'canvas-card-header-title';
    hostSpan.textContent = formatLinkHost(rawUrl);
    hostSpan.title = rawUrl;
    header.appendChild(hostSpan);

    if (isSafeUrl) {
      const openLink = document.createElement('a');
      openLink.href = rawUrl;
      openLink.target = '_blank';
      openLink.rel = 'noopener noreferrer';
      openLink.className = 'canvas-card-action';
      openLink.textContent = 'Open ↗';
      openLink.addEventListener('mousedown', (e) => e.stopPropagation());
      openLink.addEventListener('click', (e) => e.stopPropagation());
      header.appendChild(openLink);
    }

    container.appendChild(header);

    const body = document.createElement('div');
    body.className = 'canvas-card-link-body';

    const embed = isSafeUrl ? parseEmbedUrl(rawUrl) : null;
    if (embed && node.height >= 180) {
      const iframe = document.createElement('iframe');
      iframe.src = embed.embedUrl;
      iframe.title = embed.title;
      iframe.loading = 'lazy';
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      iframe.allowFullscreen = true;
      iframe.className = 'canvas-card-embed';
      body.appendChild(iframe);
    } else if (isSafeUrl) {
      const urlEl = document.createElement('a');
      urlEl.href = rawUrl;
      urlEl.target = '_blank';
      urlEl.rel = 'noopener noreferrer';
      urlEl.className = 'canvas-card-url';
      urlEl.textContent = rawUrl;
      urlEl.addEventListener('mousedown', (e) => e.stopPropagation());
      urlEl.addEventListener('click', (e) => e.stopPropagation());
      body.appendChild(urlEl);
    } else {
      const empty = document.createElement('div');
      empty.className = 'canvas-card-placeholder';
      empty.textContent = 'Double-click to set a URL';
      body.appendChild(empty);
    }

    container.appendChild(body);
  }

  private renderInlineNodeEditor(container: HTMLElement, node: CanvasNode): void {
    if (node.type === 'file' || node.type === 'link') {
      const wrap = document.createElement('div');
      wrap.className = 'canvas-inline-form';

      const label = document.createElement('label');
      label.className = 'canvas-inline-label';
      label.textContent = node.type === 'file' ? 'Vault file path' : 'Link URL';

      const input = document.createElement('input');
      input.type = node.type === 'link' ? 'url' : 'text';
      input.className = 'canvas-inline-editor canvas-inline-input';
      input.value = node.type === 'file' ? node.file ?? '' : node.url ?? '';
      input.placeholder =
        node.type === 'file' ? 'e.g. Welcome to Antler.md' : 'https://example.com';
      if (node.type === 'file' && this.listVaultFiles) {
        input.setAttribute('list', this.vaultDatalistId);
      }

      input.addEventListener('mousedown', (e) => e.stopPropagation());
      input.addEventListener('click', (e) => e.stopPropagation());

      const commit = () => {
        const val = input.value.trim();
        if (node.type === 'file') {
          node.file = val;
        } else {
          node.url = val;
        }
        this.editingNodeId = null;
        this.renderScene();
        this.emitChange();
      };

      input.addEventListener('blur', commit);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          input.blur();
        }
      });

      wrap.append(label, input);
      container.appendChild(wrap);
      queueMicrotask(() => {
        input.focus();
        input.select();
      });
      return;
    }

    // Text node multiline editor
    const textarea = document.createElement('textarea');
    textarea.className = 'canvas-inline-editor canvas-inline-textarea';
    textarea.value = node.text ?? node.label ?? '';
    textarea.placeholder = 'Write Markdown... (Enter to save, Shift+Enter for newline)';
    textarea.addEventListener('mousedown', (e) => e.stopPropagation());
    textarea.addEventListener('click', (e) => e.stopPropagation());

    const commit = () => {
      node.text = textarea.value;
      if ('label' in node && node.type === 'text') {
        delete node.label;
      }
      this.editingNodeId = null;
      this.renderScene();
      this.emitChange();
    };

    textarea.addEventListener('blur', commit);
    textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        textarea.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        textarea.blur();
      }
    });

    container.appendChild(textarea);
    queueMicrotask(() => {
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    });
  }

  private renderEdges(): void {
    this.edgesLayer.innerHTML = '';
    const nodeById = new Map(this.data.nodes.map((n) => [n.id, n]));

    for (const edge of this.data.edges) {
      const srcId = getEdgeFromId(edge);
      const tgtId = getEdgeToId(edge);
      if (!srcId || !tgtId) continue;
      const src = nodeById.get(srcId);
      const tgt = nodeById.get(tgtId);
      if (!src || !tgt) continue;

      const geom = computeEdgeGeometry(edge, src, tgt);
      const isSelected = this.selectedEdgeId === edge.id;
      const customColor = resolveCanvasColor(edge.color);
      const strokeColor = isSelected ? 'var(--accent)' : customColor ?? 'var(--text-muted)';

      const g = createSvgEl('g', {
        class: `canvas-edge ${isSelected ? 'selected' : ''}`,
        'data-edge-id': edge.id,
      });

      // Wide invisible hit area
      const hitPath = createSvgEl('path', {
        d: geom.pathData,
        fill: 'none',
        stroke: 'transparent',
        'stroke-width': 16,
        'pointer-events': 'stroke',
      });
      g.appendChild(hitPath);

      // Visible Bezier curve
      const path = createSvgEl('path', {
        d: geom.pathData,
        fill: 'none',
        stroke: strokeColor,
        'stroke-width': isSelected ? 2.6 : 1.8,
        'stroke-linecap': 'round',
      });
      g.appendChild(path);

      // Target arrowhead (default: 'arrow' per JSON Canvas spec)
      if (edge.toEnd !== 'none') {
        g.appendChild(
          createSvgEl('polygon', {
            points: arrowPolygonPoints(geom.x2, geom.y2, geom.endAngle),
            fill: strokeColor,
            'pointer-events': 'none',
          }),
        );
      }

      // Source arrowhead (optional)
      if (edge.fromEnd === 'arrow') {
        g.appendChild(
          createSvgEl('polygon', {
            points: arrowPolygonPoints(geom.x1, geom.y1, geom.startAngle),
            fill: strokeColor,
            'pointer-events': 'none',
          }),
        );
      }

      // Optional edge label
      if (edge.label && edge.label.trim()) {
        const text = edge.label.trim();
        const approxW = Math.max(44, text.length * 7.5 + 16);
        const labelBg = createSvgEl('rect', {
          class: 'canvas-edge-label-bg',
          x: geom.midX - approxW / 2,
          y: geom.midY - 12,
          width: approxW,
          height: 24,
          rx: 6,
        });
        const labelText = createSvgEl('text', {
          class: 'canvas-edge-label-text',
          x: geom.midX,
          y: geom.midY + 4,
          'text-anchor': 'middle',
        });
        labelText.textContent = text;
        g.append(labelBg, labelText);
      }

      if (this.editable) {
        g.addEventListener('mousedown', (e) => e.stopPropagation());
        g.addEventListener('click', (e) => {
          e.stopPropagation();
          this.selectedNodeId = null;
          this.selectedEdgeId = edge.id;
          this.updateSelectionVisuals();
        });
      }

      this.edgesLayer.appendChild(g);
    }
  }

  private renderSelectionOverlay(): void {
    this.overlayLayer.innerHTML = '';

    // Highlight connect source ring if in connect mode
    if (this.connectMode && this.connectSourceId) {
      const src = this.data.nodes.find((n) => n.id === this.connectSourceId);
      if (src) {
        this.overlayLayer.appendChild(
          createSvgEl('rect', {
            x: src.x - 4,
            y: src.y - 4,
            width: src.width + 8,
            height: src.height + 8,
            rx: 13,
            fill: 'none',
            stroke: 'var(--accent)',
            'stroke-width': 2.5,
            'stroke-dasharray': '6 4',
            'pointer-events': 'none',
          }),
        );
      }
    }

    if (!this.editable) return;

    // Selected edge square indicators (same .canvas-resize-handle squares as cards)
    if (this.selectedEdgeId) {
      const edge = this.data.edges.find((ed) => ed.id === this.selectedEdgeId);
      if (edge) {
        const srcId = getEdgeFromId(edge);
        const tgtId = getEdgeToId(edge);
        const src = srcId ? this.data.nodes.find((n) => n.id === srcId) : undefined;
        const tgt = tgtId ? this.data.nodes.find((n) => n.id === tgtId) : undefined;
        if (src && tgt) {
          const geom = computeEdgeGeometry(edge, src, tgt);
          const points: Array<{ x: number; y: number }> = [
            { x: geom.x1, y: geom.y1 },
            { x: geom.x2, y: geom.y2 },
          ];
          if (!edge.label || !edge.label.trim()) {
            points.push({ x: geom.midX, y: geom.midY });
          }
          for (const pt of points) {
            this.overlayLayer.appendChild(
              createSvgEl('rect', {
                class: 'canvas-resize-handle canvas-edge-handle',
                x: pt.x - 5,
                y: pt.y - 5,
                width: 10,
                height: 10,
                rx: 2.5,
                'pointer-events': 'none',
              }),
            );
          }
        }
      }
      return;
    }

    if (!this.selectedNodeId || this.editingNodeId === this.selectedNodeId) {
      return;
    }

    const node = this.data.nodes.find((n) => n.id === this.selectedNodeId);
    if (!node) return;

    // Floating edit button (top-right inside node)
    const editBtn = createSvgEl('g', {
      class: 'canvas-node-edit-btn',
      style: 'cursor: pointer;',
    });
    editBtn.appendChild(
      createSvgEl('rect', {
        x: node.x + node.width - 30,
        y: node.y + 6,
        width: 24,
        height: 24,
        rx: 5,
      }),
    );
    const editIcon = createSvgEl('text', {
      x: node.x + node.width - 18,
      y: node.y + 22,
      'text-anchor': 'middle',
      'font-size': 13,
      'pointer-events': 'none',
    });
    editIcon.textContent = '✎';
    editBtn.appendChild(editIcon);
    editBtn.addEventListener('mousedown', (e) => e.stopPropagation());
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.editingNodeId = node.id;
      this.renderScene();
    });
    this.overlayLayer.appendChild(editBtn);

    // 8-point resize handles
    const handleCoords: Record<ResizeDir, { x: number; y: number }> = {
      nw: { x: node.x, y: node.y },
      n: { x: node.x + node.width / 2, y: node.y },
      ne: { x: node.x + node.width, y: node.y },
      w: { x: node.x, y: node.y + node.height / 2 },
      e: { x: node.x + node.width, y: node.y + node.height / 2 },
      sw: { x: node.x, y: node.y + node.height },
      s: { x: node.x + node.width / 2, y: node.y + node.height },
      se: { x: node.x + node.width, y: node.y + node.height },
    };

    for (const h of RESIZE_HANDLES) {
      const pt = handleCoords[h.dir];
      const hg = createSvgEl('g', {
        class: 'canvas-resize-handle-group',
        style: `cursor: ${h.cursor};`,
      });
      // Larger invisible hit target
      hg.appendChild(
        createSvgEl('rect', {
          x: pt.x - 10,
          y: pt.y - 10,
          width: 20,
          height: 20,
          fill: 'transparent',
        }),
      );
      hg.appendChild(
        createSvgEl('rect', {
          class: 'canvas-resize-handle',
          x: pt.x - 5,
          y: pt.y - 5,
          width: 10,
          height: 10,
          rx: 2.5,
          'pointer-events': 'none',
        }),
      );
      hg.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        this.resizeState = {
          nodeId: node.id,
          dir: h.dir,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startX: node.x,
          startY: node.y,
          startWidth: node.width,
          startHeight: node.height,
          moved: false,
        };
        document.body.classList.add('canvas-resizing');
      });
      this.overlayLayer.appendChild(hg);
    }
  }

  private updateSelectionVisuals(): void {
    for (const el of this.svgEl.querySelectorAll<SVGGElement>('[data-node-id]')) {
      el.classList.toggle('selected', el.dataset.nodeId === this.selectedNodeId);
    }
    this.renderEdges();
    this.renderSelectionOverlay();
    this.renderContextBar();
  }

  private renderContextBar(): void {
    if (!this.editable || (!this.selectedNodeId && !this.selectedEdgeId)) {
      this.contextBarEl.hidden = true;
      return;
    }

    const selectedNode = this.selectedNodeId
      ? this.data.nodes.find((n) => n.id === this.selectedNodeId) ?? null
      : null;
    const selectedEdge = this.selectedEdgeId
      ? this.data.edges.find((ed) => ed.id === this.selectedEdgeId) ?? null
      : null;

    if (!selectedNode && !selectedEdge) {
      this.contextBarEl.hidden = true;
      return;
    }

    const currentColor = selectedNode?.color ?? selectedEdge?.color ?? '';
    this.contextBarEl.hidden = false;
    this.contextBarEl.innerHTML = '';

    for (const sw of COLOR_SWATCHES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `canvas-color-swatch ${currentColor === sw.code ? 'active' : ''}`;
      btn.title = sw.label;
      btn.setAttribute('aria-label', `Color: ${sw.label}`);
      if (sw.code) {
        btn.style.background = sw.hex;
      } else {
        btn.classList.add('canvas-color-swatch-default');
      }
      btn.addEventListener('mousedown', (e) => e.stopPropagation());
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.setSelectionColor(sw.code);
      });
      this.contextBarEl.appendChild(btn);
    }

    const sep = document.createElement('span');
    sep.className = 'canvas-bar-sep';
    this.contextBarEl.appendChild(sep);

    const delBtn = this.makeControlButton('Delete', 'Delete selected item (Backspace)', () =>
      this.deleteSelection(),
    );
    delBtn.classList.add('canvas-btn-danger');
    this.contextBarEl.appendChild(delBtn);
  }

  private handleNodeMouseDown(e: MouseEvent, node: CanvasNode): void {
    if (e.button !== 0) return;
    if ((e.target as Element | null)?.closest('a, button, input, textarea, iframe')) return;
    e.stopPropagation();

    if (this.connectMode) return;

    this.selectedNodeId = node.id;
    this.selectedEdgeId = null;
    this.updateSelectionVisuals();

    if (!this.editable || this.editingNodeId === node.id) return;

    const nodeIds = new Set<string>([node.id]);
    if (isGroupNode(node)) {
      for (const candidate of this.data.nodes) {
        if (
          candidate.id !== node.id &&
          candidate.x >= node.x &&
          candidate.x <= node.x + node.width &&
          candidate.y >= node.y &&
          candidate.y <= node.y + node.height
        ) {
          nodeIds.add(candidate.id);
        }
      }
    }

    const initialPositions = new Map<string, { x: number; y: number }>();
    for (const id of nodeIds) {
      const n = this.data.nodes.find((item) => item.id === id);
      if (n) initialPositions.set(id, { x: n.x, y: n.y });
    }

    this.dragState = {
      nodeIds,
      startClientX: e.clientX,
      startClientY: e.clientY,
      initialPositions,
      moved: false,
    };
  }

  private handleNodeClick(e: MouseEvent, node: CanvasNode): void {
    if ((e.target as Element | null)?.closest('a, button, input, textarea, iframe')) return;
    e.stopPropagation();

    if (this.editable && this.connectMode) {
      if (!this.connectSourceId) {
        this.connectSourceId = node.id;
        this.updateStatusHint();
        this.renderSelectionOverlay();
      } else if (this.connectSourceId !== node.id) {
        const src = this.data.nodes.find((n) => n.id === this.connectSourceId);
        if (src) {
          const { fromSide, toSide } = pickBestSides(src, node);
          const newEdge: CanvasEdge = {
            id: generateCanvasId(),
            fromNode: src.id,
            fromSide,
            toNode: node.id,
            toSide,
          };
          this.data.edges.push(newEdge);
          this.selectedEdgeId = newEdge.id;
          this.selectedNodeId = null;
          this.toggleConnectMode(true);
          this.renderEdges();
          this.updateSelectionVisuals();
          this.emitChange();
        }
      }
    }
  }
}
