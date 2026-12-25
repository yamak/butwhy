import { Marked } from '/vendor/marked/marked.esm.js';
import DOMPurify from '/vendor/dompurify/purify.es.mjs';
import katex from '/vendor/katex/katex.mjs';
import { mountWidget } from '/widgets.js';
import { tr } from '/i18n.js';
import hljs from '/vendor/hljs/highlight.min.js';

const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const math = (tex, displayMode) => katex.renderToString(tex, { displayMode, output: 'html', throwOnError: false });

const blockMath = {
  name: 'blockMath', level: 'block',
  start: (src) => src.match(/^ {0,3}(\$\$|\\\[)/m)?.index,
  tokenizer(src) {
    const m = /^ {0,3}(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])[ \t]*(?:\n|$)/.exec(src);
    if (m) return { type: 'blockMath', raw: m[0], tex: (m[1] ?? m[2]).trim() };
  },
  renderer: (token) => `<div class="math">${math(token.tex, true)}</div>\n`,
};
const inlineMath = {
  name: 'inlineMath', level: 'inline',
  start: (src) => src.match(/\$|\\\(/)?.index,
  tokenizer(src) {
    // Prices such as "$5 to $10" are not math
    const m = /^\$\$([^$\n]+?)\$\$/.exec(src) ?? /^\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/.exec(src) ?? /^\\\(([\s\S]+?)\\\)/.exec(src);
    if (m) return { type: 'inlineMath', raw: m[0], tex: m[1] };
  },
  renderer: (token) => math(token.tex, false),
};

const marked = new Marked({
  gfm: true,
  extensions: [blockMath, inlineMath],
  renderer: {
    code({ text, lang }) {
      const name = (lang ?? '').trim().split(/\s+/)[0];
      const html = hljs.getLanguage(name) ? hljs.highlight(text, { language: name }).value : escape(text);
      return `<div class="code"><div class="code-bar" data-skip><span>${escape(name)}</span><button data-act="copy-code">${escape(tr('copy'))}</button></div><pre><code>${html}\n</code></pre></div>\n`;
    },
    table(token) {
      const row = (cells, tag) => `<tr>${cells.map((c) => `<${tag}${c.align ? ` align="${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</${tag}>`).join('')}</tr>`;
      return `<div class="table"><table><thead>${row(token.header, 'th')}</thead><tbody>${token.rows.map((r) => row(r, 'td')).join('')}</tbody></table></div>\n`;
    },
  },
});

const clean = (html) => DOMPurify.sanitize(html, {
  ADD_ATTR: ['data-act', 'data-skip'], FORBID_TAGS: ['style', 'form', 'input', 'textarea', 'select', 'img', 'video', 'audio'],
});
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') { node.target = '_blank'; node.rel = 'noopener noreferrer'; }
});

/**
 * Renders top-level blocks and only replaces the ones that changed, so a text selection in an
 * earlier paragraph survives while the answer streams. onBlock runs for every new block.
 * A finished ```interactive block becomes a running widget.
 */
export function renderMarkdown(root, text, { streaming, onBlock }) {
  const tokens = marked.lexer(text);
  const blocks = tokens.filter(({ type }) => type !== 'space' && type !== 'def');
  let changed = false;
  blocks.forEach((token, i) => {
    let el = root.children[i];
    const isWidget = token.type === 'code' && token.lang?.trim() === 'interactive';
    const complete = isWidget && /\n {0,3}(`{3,}|~{3,})\s*$/.test(token.raw);
    // While its code streams in, a widget is just a placeholder that needs no updates
    const key = isWidget && !complete && streaming ? 'widget-wait' : token.raw;
    if (el && el._key === key) return;
    if (!el) { el = document.createElement('div'); el.className = 'blk'; root.append(el); }
    el._key = key;
    if (complete || key === 'widget-wait') mountWidget(el, token.text, complete);
    else el.innerHTML = clean(marked.parser(Object.assign([token], { links: tokens.links })));
    changed = true;
    onBlock?.(el);
  });
  while (root.children.length > blocks.length) { root.lastChild.remove(); changed = true; }
  return changed;
}
