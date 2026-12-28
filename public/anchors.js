// Selections are stored as character positions in the visible text of an answer.

function walker(root) {
  return document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => {
      if (n.nodeType === Node.ELEMENT_NODE) return n.hasAttribute('data-skip') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
}

function* textNodes(root) {
  const w = walker(root);
  while (w.nextNode()) yield w.currentNode;
}

/** The [start, end) range of the selection inside body and its text, trimmed. */
export function rangeToOffsets(body, range) {
  let pos = 0, start = null, end = null, full = '';
  for (const node of textNodes(body)) {
    const len = node.data.length;
    if (range.intersectsNode(node)) {
      const from = node === range.startContainer ? range.startOffset : 0;
      const to = node === range.endContainer ? range.endOffset : len;
      if (to > from) {
        start ??= pos + from;
        end = pos + to;
      }
    }
    pos += len;
    full += node.data;
  }
  const text = full.slice(start ?? 0, end ?? 0);
  if (!text.trim()) return null;
  start += text.length - text.trimStart().length;
  end -= text.length - text.trimEnd().length;
  // Complete half-selected words
  const word = /[\p{L}\p{N}]/u;
  while (start > 0 && word.test(full[start - 1]) && word.test(full[start])) start--;
  while (end < full.length && word.test(full[end]) && word.test(full[end - 1])) end++;
  return { start, end, quote: full.slice(start, end) };
}

/** The visible text between two positions. */
export const textBetween = (body, start, end) => [...textNodes(body)].map((n) => n.data).join('').slice(start, end);

/** Wraps the range in <mark>: of a side question, or a plain highlight. With `only`, touches just that block. */
export function applyMark(body, { id, kind = 'thread', color, start, end }, only) {
  let pos = 0;
  const hits = [];
  for (const node of textNodes(body)) {
    const from = Math.max(start - pos, 0), to = Math.min(end - pos, node.data.length);
    if (to > from && node.data.slice(from, to).trim() && (!only || only.contains(node))) hits.push([node, from, to]);
    pos += node.data.length;
    if (pos >= end) break;
  }
  for (const [node, from, to] of hits) {
    if (node.parentElement.closest(`mark[data-${kind}="${id}"]`)) continue;
    if (to < node.data.length) node.splitText(to);
    const part = from ? node.splitText(from) : node;
    const mark = document.createElement('mark');
    mark.dataset[kind] = id;
    mark.dataset.color = color;
    part.replaceWith(mark);
    mark.append(part);
  }
}

export function removeMarks(body, keep) {
  for (const mark of body.querySelectorAll('mark[data-thread], mark[data-highlight]')) {
    if (!keep.has(mark.dataset.thread ?? mark.dataset.highlight)) mark.replaceWith(...mark.childNodes);
  }
}
