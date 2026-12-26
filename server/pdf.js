import { execFile } from 'node:child_process';
import { relative } from 'node:path';
import { stat } from 'node:fs/promises';
import { locate, spec, string } from './files.js';

const MAX_PAGES = 10, MAX_TEXT = 60000, MAX_HITS = 40;
const cache = new Map(); // path -> { key, pages }; a book is asked about many times in a row

function convert(file) {
  return new Promise((resolve, reject) => {
    execFile('pdftotext', ['-layout', '-enc', 'UTF-8', file, '-'], { maxBuffer: 2e8, timeout: 90000 }, (err, stdout) => {
      if (err?.code === 'ENOENT') return reject(new Error('Reading PDFs needs pdftotext. Ask the learner to install Poppler (apt install poppler-utils, or brew install poppler).'));
      if (err) return reject(new Error('This PDF could not be read. It may be damaged or locked with a password.'));
      resolve(stdout.replace(/\f$/, '').split('\f'));
    });
  });
}

async function pagesOf(root, path) {
  const file = await locate(root, path);
  const { size, mtimeMs } = await stat(file);
  if (!/\.pdf$/i.test(file)) throw new Error(`${path} is not a PDF`);
  const key = `${size}:${mtimeMs}`;
  let entry = cache.get(file);
  if (entry?.key !== key) {
    entry = { key, pages: await convert(file) };
    cache.delete(file);
    cache.set(file, entry);
    if (cache.size > 4) cache.delete(cache.keys().next().value);
  }
  if (!entry.pages.some((p) => p.trim())) throw new Error(`${path} has no text in it, only images of pages (${entry.pages.length} pages)`);
  return { pages: entry.pages, file: { action: 'read', path: relative(root, file) } };
}

const flat = (s) => s.toLowerCase().replace(/\s+/g, ' ');

export const PDF_TOOLS = [
  spec('search_pdf', 'Find a word or phrase in a PDF. Gives the page numbers with the text around each match. Ignores case and line breaks.', {
    path: string('PDF path in the attached folder'), query: string('Word or phrase, in the language of the PDF'),
  }, ['path', 'query']),
  spec('read_pdf', `Read the text of some pages of a PDF, at most ${MAX_PAGES} at a time. Search first to find the right ones.`, {
    path: string('PDF path in the attached folder'), from: { type: 'integer', description: 'First page, counted from 1 in the file' }, to: { type: 'integer', description: 'Last page' },
  }, ['path', 'from']),
];

export const runPdf = {
  async search_pdf(root, { path, query }) {
    if (typeof query !== 'string' || !query.trim()) throw new Error('Give a text to look for');
    const { pages, file } = await pagesOf(root, path);
    const wanted = flat(query.trim()), words = wanted.split(' ');
    const hits = [];
    let count = 0;
    pages.forEach((page, i) => {
      const clean = page.replace(/\s+/g, ' '), text = flat(clean);
      for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + wanted.length)) {
        if (count++ < MAX_HITS) hits.push(`Page ${i + 1}: …${clean.slice(Math.max(0, at - 120), at + wanted.length + 160)}…`);
      }
    });
    let result = hits.join('\n');
    if (count > MAX_HITS) result += `\n[${count} matches in total. Use a longer phrase to narrow it down.]`;
    if (!count) {
      const near = words.length > 1 ? pages.flatMap((p, i) => (words.every((w) => flat(p).includes(w)) ? [i + 1] : [])) : [];
      result = `Not found as written in ${pages.length} pages.${near.length ? ` All of its words appear on pages ${near.slice(0, 40).join(', ')}.` : ''}`;
    }
    return { result: { type: 'text', text: result }, file };
  },

  async read_pdf(root, { path, from, to = from }) {
    const { pages, file } = await pagesOf(root, path);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || from > pages.length) throw new Error(`Give pages between 1 and ${pages.length}`);
    const last = Math.min(to, from + MAX_PAGES - 1, pages.length);
    let out = '';
    for (let n = from; n <= last; n++) out += `--- Page ${n} of ${pages.length} ---\n${pages[n - 1].trimEnd()}\n`;
    if (out.length > MAX_TEXT) out = `${out.slice(0, MAX_TEXT)}\n[Cut short. Read fewer pages.]`;
    else if (last < Math.min(to, pages.length)) out += `[Continue from page ${last + 1}.]`;
    return { result: { type: 'text', text: out }, file };
  },
};
