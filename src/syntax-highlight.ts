import { HighlightStyle, LanguageDescription, type LanguageSupport } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { highlightTree, tagHighlighter, tags as t } from '@lezer/highlight';

const LANGUAGE_ALIASES: Record<string, string> = {
  py: 'python',
  py3: 'python',
  python3: 'python',
  rs: 'rust',
  golang: 'go',
  kt: 'kotlin',
  kts: 'kotlin',
  docker: 'dockerfile',
  md: 'markdown',
  mdx: 'markdown',
  console: 'shell',
  terminal: 'shell',
  shellsession: 'shell',
  jsonc: 'json',
  json5: 'json',
  mts: 'typescript',
  cts: 'typescript',
  mjs: 'javascript',
  cjs: 'javascript',
  h: 'c',
  hpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  ps1: 'powershell',
  pwsh: 'powershell',
  objc: 'objective-c',
  'objective-c': 'objective-c',
  rb: 'ruby',
  yml: 'yaml',
  cs: 'csharp',
  'c#': 'csharp',
  'f#': 'fsharp',
  tex: 'stex',
  latex: 'stex',
  makefile: 'cmake',
  patch: 'diff',
};

const SKIPPED_LANGUAGES = new Set(['mermaid', 'text', 'txt', 'plain', 'plaintext', 'none']);

/**
 * Resolve a Markdown fenced code info string (e.g. "ts", "py title=foo.py", "rust")
 * to a CodeMirror LanguageDescription for lazy syntax highlighting.
 */
export function resolveCodeLanguage(info: string): LanguageDescription | null {
  const token = info.trim().split(/[\s{,]/)[0]?.toLowerCase() ?? '';
  if (!token || SKIPPED_LANGUAGES.has(token)) return null;

  const canonical = LANGUAGE_ALIASES[token] ?? token;
  return (
    LanguageDescription.matchLanguageName(languages, canonical, true) ??
    LanguageDescription.matchFilename(languages, `file.${canonical}`) ??
    null
  );
}

/**
 * CodeMirror HighlightStyle for fenced code blocks in Live and Source modes.
 * Uses CSS custom properties so colors automatically adapt to every light/dark theme.
 */
export const codeHighlightStyle = HighlightStyle.define([
  {
    tag: [t.comment, t.lineComment, t.blockComment, t.docComment],
    color: 'var(--syn-comment)',
    fontStyle: 'italic',
  },
  {
    tag: [
      t.keyword,
      t.controlKeyword,
      t.operatorKeyword,
      t.definitionKeyword,
      t.moduleKeyword,
      t.modifier,
      t.self,
    ],
    color: 'var(--syn-keyword)',
  },
  {
    tag: [t.string, t.special(t.string), t.docString, t.character, t.attributeValue],
    color: 'var(--syn-string)',
  },
  {
    tag: [t.regexp, t.escape],
    color: 'var(--syn-property)',
  },
  {
    tag: [t.number, t.integer, t.float, t.bool, t.null, t.atom, t.unit, t.color, t.constant(t.variableName)],
    color: 'var(--syn-number)',
  },
  {
    tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName],
    color: 'var(--syn-function)',
  },
  {
    tag: [
      t.typeName,
      t.className,
      t.namespace,
      t.standard(t.typeName),
      t.definition(t.typeName),
      t.definition(t.className),
    ],
    color: 'var(--syn-type)',
  },
  {
    tag: [t.propertyName, t.definition(t.propertyName), t.special(t.propertyName)],
    color: 'var(--syn-property)',
  },
  {
    tag: [t.special(t.variableName), t.standard(t.variableName)],
    color: 'var(--syn-variable)',
  },
  {
    tag: t.tagName,
    color: 'var(--syn-tag)',
  },
  {
    tag: t.attributeName,
    color: 'var(--syn-attr)',
  },
  {
    tag: [
      t.operator,
      t.compareOperator,
      t.logicOperator,
      t.arithmeticOperator,
      t.bitwiseOperator,
      t.updateOperator,
      t.definitionOperator,
      t.typeOperator,
      t.derefOperator,
    ],
    color: 'var(--syn-operator)',
  },
  {
    tag: [t.meta, t.annotation],
    color: 'var(--syn-meta)',
  },
  {
    tag: t.inserted,
    color: 'var(--syn-inserted)',
  },
  {
    tag: t.deleted,
    color: 'var(--syn-deleted)',
  },
  {
    tag: t.invalid,
    color: 'var(--syn-invalid)',
  },
]);

/**
 * Matching Lezer tag highlighter for static rendered HTML code blocks
 * (Read/Preview mode, AI panel, Canvas cards).
 */
const codeTagHighlighter = tagHighlighter([
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], class: 'syn-comment' },
  {
    tag: [
      t.keyword,
      t.controlKeyword,
      t.operatorKeyword,
      t.definitionKeyword,
      t.moduleKeyword,
      t.modifier,
      t.self,
    ],
    class: 'syn-keyword',
  },
  { tag: [t.string, t.special(t.string), t.docString, t.character, t.attributeValue], class: 'syn-string' },
  { tag: [t.regexp, t.escape], class: 'syn-property' },
  {
    tag: [t.number, t.integer, t.float, t.bool, t.null, t.atom, t.unit, t.color, t.constant(t.variableName)],
    class: 'syn-number',
  },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], class: 'syn-function' },
  {
    tag: [
      t.typeName,
      t.className,
      t.namespace,
      t.standard(t.typeName),
      t.definition(t.typeName),
      t.definition(t.className),
    ],
    class: 'syn-type',
  },
  { tag: [t.propertyName, t.definition(t.propertyName), t.special(t.propertyName)], class: 'syn-property' },
  { tag: [t.special(t.variableName), t.standard(t.variableName)], class: 'syn-variable' },
  { tag: t.tagName, class: 'syn-tag' },
  { tag: t.attributeName, class: 'syn-attr' },
  {
    tag: [
      t.operator,
      t.compareOperator,
      t.logicOperator,
      t.arithmeticOperator,
      t.bitwiseOperator,
      t.updateOperator,
      t.definitionOperator,
      t.typeOperator,
      t.derefOperator,
    ],
    class: 'syn-operator',
  },
  { tag: [t.meta, t.annotation], class: 'syn-meta' },
  { tag: t.inserted, class: 'syn-inserted' },
  { tag: t.deleted, class: 'syn-deleted' },
  { tag: t.invalid, class: 'syn-invalid' },
]);

const loadedLanguageCache = new Map<string, Promise<LanguageSupport | null>>();

function loadLanguage(desc: LanguageDescription): Promise<LanguageSupport | null> {
  const key = desc.name.toLowerCase();
  const cached = loadedLanguageCache.get(key);
  if (cached) return cached;
  const promise = desc.load().catch(() => null);
  loadedLanguageCache.set(key, promise);
  return promise;
}

/**
 * Highlight a single `<pre><code class="language-...">` element in place using
 * Lezer / CodeMirror language grammars. Preserves exact text content safely.
 */
async function highlightCodeElement(codeEl: HTMLElement): Promise<void> {
  const match = codeEl.className.match(/\blanguage-([^\s]+)/i);
  if (!match) return;

  const rawLang = match[1];
  const preEl = codeEl.parentElement;
  if (preEl?.tagName === 'PRE' && rawLang.toLowerCase() !== 'mermaid') {
    preEl.dataset.lang = rawLang;
  }

  const desc = resolveCodeLanguage(rawLang);
  if (!desc) return;

  const source = codeEl.textContent ?? '';
  if (!source) return;

  const support = await loadLanguage(desc);
  if (!support || !codeEl.isConnected) return;
  // Guard against the element's text changing while the language module loaded
  if ((codeEl.textContent ?? '') !== source) return;

  const tree = support.language.parser.parse(source);
  const frag = document.createDocumentFragment();
  let pos = 0;

  highlightTree(tree, codeTagHighlighter, (from, to, classes) => {
    if (from > pos) {
      frag.appendChild(document.createTextNode(source.slice(pos, from)));
    }
    const span = document.createElement('span');
    span.className = classes;
    span.textContent = source.slice(from, to);
    frag.appendChild(span);
    pos = to;
  });

  if (pos < source.length) {
    frag.appendChild(document.createTextNode(source.slice(pos)));
  }

  codeEl.replaceChildren(frag);
}

/**
 * Syntax-highlight all fenced code blocks (`pre > code[class*="language-"]`)
 * inside a rendered Markdown container (Read view, AI panel, Canvas cards).
 */
export async function highlightCodeBlocksInContainer(container: HTMLElement): Promise<void> {
  const blocks = Array.from(container.querySelectorAll<HTMLElement>('pre > code[class*="language-"]'));
  if (blocks.length === 0) return;
  await Promise.all(blocks.map((el) => highlightCodeElement(el)));
}
