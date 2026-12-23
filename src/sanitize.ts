const ALLOWED_ELEMENTS = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'br', 'hr', 'div', 'span', 'section',
  'strong', 'b', 'em', 'i', 'del', 's', 'mark', 'sup', 'sub',
  'code', 'pre', 'blockquote',
  'ul', 'ol', 'li',
  'a', 'img',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'input',
];

const ALLOWED_ATTRIBUTES = [
  'id', 'href', 'title', 'alt', 'src', 'class',
  'type', 'checked', 'disabled', 'start',
  'target', 'rel',
];

let domPurifyPromise: Promise<typeof import('dompurify')['default']> | null = null;

function loadDOMPurify() {
  domPurifyPromise ??= import('dompurify').then((mod) => mod.default ?? mod);
  return domPurifyPromise;
}

/**
 * Safely sanitize and insert HTML into an element.
 * Uses the native Sanitizer API (Element.prototype.setHTML) when available,
 * and lazily loads DOMPurify only in browsers that lack native support.
 */
export async function safeSetHTML(el: HTMLElement, html: string): Promise<void> {
  if ('setHTML' in Element.prototype) {
    (el as HTMLElement & { setHTML: (h: string, opts?: unknown) => void }).setHTML(html, {
      sanitizer: {
        elements: ALLOWED_ELEMENTS,
        attributes: ALLOWED_ATTRIBUTES,
      },
    });
  } else {
    const DOMPurify = await loadDOMPurify();
    el.innerHTML = DOMPurify.sanitize(html, {
      ALLOWED_TAGS: [...ALLOWED_ELEMENTS, '#text'],
      ALLOWED_ATTR: ALLOWED_ATTRIBUTES,
      ALLOW_ARIA_ATTR: false,
      ALLOW_DATA_ATTR: false,
      KEEP_CONTENT: false,
    });
  }

  // Ensure external links open safely in a new tab
  for (const link of el.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    const href = link.getAttribute('href') ?? '';
    if (/^https?:\/\//i.test(href)) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
  }
}
