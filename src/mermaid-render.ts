import { isActiveThemeDark } from './themes';

let mermaidModulePromise: Promise<typeof import('mermaid')['default']> | null = null;
let initializedDark: boolean | null = null;
let renderCounter = 0;

const svgCache = new Map<string, string>();

async function getMermaid() {
  mermaidModulePromise ??= import('mermaid').then((m) => m.default);
  const mermaid = await mermaidModulePromise;
  const dark = isActiveThemeDark();
  if (initializedDark !== dark) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: dark ? 'dark' : 'default',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    });
    initializedDark = dark;
  }
  return { mermaid, dark };
}

export function getCachedMermaidSvg(code: string): string | null {
  const key = `${isActiveThemeDark() ? 'dark' : 'light'}:${code}`;
  return svgCache.get(key) ?? null;
}

export async function renderMermaidSvg(code: string): Promise<string> {
  const trimmed = code.trim();
  if (!trimmed) return '';

  const { mermaid, dark } = await getMermaid();
  const key = `${dark ? 'dark' : 'light'}:${trimmed}`;
  const cached = svgCache.get(key);
  if (cached) return cached;

  const id = `mmd-${++renderCounter}-${Date.now()}`;
  const { svg } = await mermaid.render(id, trimmed);
  // Keep cache bounded
  if (svgCache.size > 100) {
    const firstKey = svgCache.keys().next().value;
    if (firstKey) svgCache.delete(firstKey);
  }
  svgCache.set(key, svg);
  return svg;
}

/**
 * Find rendered <pre><code class="language-mermaid"> blocks in Read/Preview mode
 * and replace them with rendered Mermaid SVG diagrams.
 */
export async function renderMermaidBlocksInContainer(container: HTMLElement): Promise<void> {
  const codeBlocks = container.querySelectorAll<HTMLElement>('pre > code.language-mermaid');
  if (codeBlocks.length === 0) return;

  for (const codeEl of codeBlocks) {
    const pre = codeEl.parentElement;
    if (!pre) continue;
    const source = codeEl.textContent ?? '';
    const wrapper = document.createElement('div');
    wrapper.className = 'mermaid-diagram';
    wrapper.innerHTML = '<span class="mermaid-loading">Rendering diagram…</span>';
    pre.replaceWith(wrapper);

    try {
      const svg = await renderMermaidSvg(source);
      wrapper.innerHTML = svg;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      wrapper.innerHTML = `<div class="mermaid-error">Mermaid error: ${msg.replace(/</g, '&lt;')}</div>`;
    }
  }
}
