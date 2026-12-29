import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import { join } from 'node:path';

// The outline of a folder the learner studies in, as a checklist that people and other assistants can read and edit too.
export const PLAN_FILE = '.butwhy/progress.md';

const ITEM = /^(\s*)[-*+] \[([ xX])\]\s+(.*?)\s*$/;
const HERE = /\s*<!--\s*here\s*-->/i;
const HEADER = `# Progress

<!-- ButWhy shows this list next to the chat and keeps it up to date. You can edit it.
     [x] is done, an indented line is a part of the step above it, and "here" in a comment behind a step marks where you are. -->

`;

/** Links are not followed: they could lead out of the folder. */
const kind = (path) => { try { const s = lstatSync(path); return s.isFile() ? 'file' : s.isDirectory() ? 'folder' : 'other'; } catch { return null; } };

/** The text above the list and its items. Lines that are not items stay with the one above them. */
function parse(text) {
  const items = [];
  let before = '';
  for (const line of text.split(/(?<=\n)/)) {
    const m = ITEM.exec(line.replace(/\r?\n$/, ''));
    const title = m?.[3].replace(HERE, '').trim().replace(/\s+/g, ' ').slice(0, 80).trim();
    if (title) items.push({ title, sub: items.length > 0 && m[1].length > 0, done: m[2] !== ' ', here: HERE.test(m[3]), after: '' });
    else if (items.length) items.at(-1).after += line;
    else before += line;
  }
  return { before, items };
}

function load(folder) {
  const path = join(folder, PLAN_FILE);
  if (kind(join(folder, '.butwhy')) !== 'folder' || kind(path) !== 'file' || lstatSync(path).size > 200000) return null;
  try { return parse(readFileSync(path, 'utf8')); } catch { return null; }
}

/** Takes the steps over from the folder's file, if it has one. Steps with the same name keep what the chat knows about them. */
export function readPlan(folder, progress) {
  const items = folder ? load(folder)?.items : null;
  progress.file = !!items?.length;
  if (!progress.file) return;
  const known = new Map(progress.steps.map((s) => [s.title.toLowerCase(), s]));
  const used = new Set();
  progress.steps = items.map(({ title, sub, done, here }, i) => {
    const old = known.get(title.toLowerCase());
    const id = old && !used.has(old.id) ? old.id : `${i}-${title}`.replace(/[^\p{L}\p{N}]+/gu, '-');
    used.add(id);
    return { id, title, sub, seen: done || here, messageId: old?.messageId ?? null };
  });
  progress.current = progress.steps[items.findIndex((i) => i.here)]?.id ?? null;
}

export function writePlan(folder, progress) {
  const dir = join(folder, '.butwhy'), path = join(folder, PLAN_FILE);
  if (![null, 'folder'].includes(kind(dir)) || ![null, 'file'].includes(kind(path))) throw new Error(`${PLAN_FILE} is not a normal file`);
  const old = load(folder);
  const notes = new Map(old?.items.map((i) => [i.title.toLowerCase(), i.after]));
  const list = progress.steps.map((s) => {
    const here = s.id === progress.current;
    return `${s.sub ? '  ' : ''}- [${s.seen && !here ? 'x' : ' '}] ${s.title}${here ? ' <!-- here -->' : ''}\n${notes.get(s.title.toLowerCase()) ?? ''}`;
  }).join('');
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${path}.tmp`, (old?.before || HEADER) + list);
  renameSync(`${path}.tmp`, path);
  progress.file = true;
}

const LIKELY = /road|plan|progress|syllab|curric|m[uü]fredat|i[cç]indekiler|contents|toc|todo/i;

/** The start of the text files at the top of the folder, where a study plan usually is. Likely names come first. */
export async function planSources(folder) {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const names = entries.filter((e) => e.isFile() && /\.(md|txt)$/i.test(e.name) && !/^(license|changelog|requirements)/i.test(e.name)).map((e) => e.name)
    .sort((a, b) => LIKELY.test(b) - LIKELY.test(a) || a.localeCompare(b));
  const files = [];
  let left = 60000;
  for (const name of names) {
    if (left < 500) break;
    const file = await open(join(folder, name)).catch(() => null);
    if (!file) continue;
    try {
      const { bytesRead, buffer } = await file.read(Buffer.alloc(Math.min(left, 24000)), 0);
      files.push({ name, text: buffer.toString('utf8', 0, bytesRead) });
      left -= bytesRead;
    } catch { /* leave it out */ } finally { await file.close(); }
  }
  return files;
}
