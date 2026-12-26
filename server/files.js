import { readFileSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { HttpError } from './errors.js';

const inside = (root, path) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
const expand = (path) => (path === '~' || path.startsWith('~/') ? join(homedir(), path.slice(1)) : path);
const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true });

async function realFolder(path) {
  const bad = () => new HttpError(400, 'bad_folder', 'That folder cannot be opened');
  if (typeof path !== 'string' || !path.trim() || path.includes('\0')) throw bad();
  const full = expand(path.trim());
  if (!isAbsolute(full)) throw bad();
  const real = await realpath(full).catch(() => { throw bad(); });
  if (!(await stat(real)).isDirectory()) throw bad();
  return real;
}

// The home folder and everything above it hold keys, mail and browser data
const tooBroad = async (path) => inside(path, await realpath(homedir()).catch(homedir));

/** Checks a folder the learner wants to attach and returns its real path. */
export async function openFolder(path) {
  const real = await realFolder(path);
  if (await tooBroad(real)) throw new HttpError(400, 'broad_folder', 'Pick a folder inside your home folder, not all of it');
  return real;
}

/** The subfolders of a path, for the folder picker. */
export async function listFolders(path) {
  const real = await realFolder(path || homedir());
  const entries = await readdir(real, { withFileTypes: true })
    .catch(() => { throw new HttpError(400, 'bad_folder', 'That folder cannot be opened'); });
  return {
    path: real, parent: dirname(real) === real ? null : dirname(real), attachable: !(await tooBroad(real)),
    folders: entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort(byName),
  };
}

/** The folder's own instructions for assistants, if it has any. */
export async function folderGuide(root) {
  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    try {
      const text = await readFile(await locate(root, name), 'utf8');
      if (text.trim()) return { name, text: text.slice(0, 32000) };
    } catch { /* try the next one */ }
  }
  return null;
}

/** An image in the folder, for showing it inside an answer. */
export async function readImage(root, path) {
  const missing = () => new HttpError(404, 'not_found', 'Image not found');
  const type = typeof path === 'string' && { ...IMAGES, '.svg': 'image/svg+xml' }[extname(path).toLowerCase()];
  if (!root || !type) throw missing();
  const file = await locate(root, path).catch(() => { throw missing(); });
  const info = await stat(file);
  if (!info.isFile() || info.size > 2e7) throw missing();
  return { type, data: await readFile(file) };
}

// ---------- Tools for providers that have no file tools of their own ----------
const SKIP = new Set(['node_modules', '__pycache__', 'venv', 'target']);
const PROTECTED = new Set(['.git', '.claude', '.codex', '.husky', '.vscode', '.idea']); // can make other programs run code
const IMAGES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const MAX_FILE = 5e6, MAX_TEXT = 60000, MAX_ENTRIES = 400, MAX_HITS = 100;

/** Resolves a path, following links, and refuses anything that ends up outside the folder. */
export async function locate(root, path, { write = false, create = false } = {}) {
  if (typeof path !== 'string' || path.includes('\0')) throw new Error('Give a path inside the folder');
  const full = resolve(root, path);
  let existing = full, real;
  for (;;) {
    try { real = await realpath(existing); break; } catch (err) {
      // A dangling link would let a write land wherever it points
      if (err.code !== 'ENOENT' || (await readdir(dirname(existing)).catch(() => [])).includes(basename(existing))) throw new Error(`Cannot open ${path}`);
      existing = dirname(existing);
    }
  }
  const target = join(real, relative(existing, full));
  if (!inside(root, target)) throw new Error(`${path} is outside the attached folder`);
  if (!create && existing !== full) throw new Error(`${path} does not exist`);
  if (write && relative(root, target).split(sep).some((part) => PROTECTED.has(part.toLowerCase()))) throw new Error(`${path} is protected`);
  return target;
}

async function* walk(root, start) {
  const queue = [start];
  while (queue.length) {
    const dir = queue.shift();
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries.sort((a, b) => byName(a.name, b.name))) {
      const path = join(dir, e.name);
      const skipped = e.isDirectory() && (e.name.startsWith('.') || SKIP.has(e.name));
      if (e.isDirectory() && !skipped) queue.push(path);
      if (e.isDirectory() || e.isFile()) yield { path, name: relative(root, path) + (e.isDirectory() ? '/' : ''), isFile: e.isFile(), skipped };
    }
  }
}

async function readText(file, name) {
  const { size } = await stat(file);
  if (size > MAX_FILE) throw new Error(`${name} is too large to read (${size} bytes)`);
  const data = await readFile(file);
  if (/\.pdf$/i.test(name)) throw new Error(`${name} is a PDF: use search_pdf and read_pdf`);
  if (data.subarray(0, 8000).includes(0)) throw new Error(`${name} is not a text file`);
  return data.toString('utf8');
}

const text = (value) => ({ type: 'text', text: value });
export const string = (description) => ({ type: 'string', description });
export const spec = (name, description, properties, required) => ({
  name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false },
});

export const FILE_TOOLS = [
  spec('list_files', 'List files and folders, including subfolders. Hidden folders and dependencies are named but not opened.', {
    path: string('Folder to list, relative to the attached folder. Defaults to all of it.'),
  }, []),
  spec('search_files', 'Find lines containing a text in the text files. Ignores case; not a regular expression.', {
    query: string('Text to look for'), path: string('Folder to search in. Defaults to all of it.'),
  }, ['query']),
  spec('read_file', 'Read a text file with line numbers, or look at an image.', {
    path: string('File path'), offset: { type: 'integer', description: 'First line, from 1' }, limit: { type: 'integer', description: 'Number of lines' },
  }, ['path']),
  spec('edit_file', 'Replace one passage of a text file. Read the file first.', {
    path: string('File path'), old_text: string('Exact text to replace, without line numbers. It must occur exactly once.'), new_text: string('Replacement'),
  }, ['path', 'old_text', 'new_text']),
  spec('create_file', 'Create a new text file. Fails if it exists: use edit_file for that.', {
    path: string('File path'), content: string('The whole content'),
  }, ['path', 'content']),
];

const run = {
  async list_files(root, { path = '.' }) {
    const lines = [];
    for await (const { name, skipped } of walk(root, await locate(root, path))) {
      if (lines.length === MAX_ENTRIES) { lines.push('[More not shown. List a subfolder.]'); break; }
      lines.push(skipped ? `${name} [not opened]` : name);
    }
    return { result: text(lines.join('\n') || 'Empty') };
  },

  async search_files(root, { query, path = '.' }) {
    if (typeof query !== 'string' || !query.trim()) throw new Error('Give a text to look for');
    const wanted = query.toLowerCase(), hits = [];
    for await (const { path: file, name, isFile } of walk(root, await locate(root, path))) {
      if (!isFile) continue;
      const content = await readText(file, name).catch(() => '');
      if (!content.toLowerCase().includes(wanted)) continue;
      content.split('\n').forEach((line, i) => { if (line.toLowerCase().includes(wanted)) hits.push(`${name}:${i + 1}: ${line.trim().slice(0, 300)}`); });
      if (hits.length >= MAX_HITS) break;
    }
    return { result: text(hits.slice(0, MAX_HITS).join('\n') || 'Nothing found') };
  },

  async read_file(root, { path, offset = 1, limit = 2000 }) {
    const file = await locate(root, path);
    const seen = { action: 'read', path: relative(root, file) };
    const type = IMAGES[extname(file).toLowerCase()];
    if (type) {
      if ((await stat(file)).size > MAX_FILE) throw new Error(`${path} is too large to read`);
      return { result: { type: 'image', url: `data:${type};base64,${await readFile(file, 'base64')}` }, file: seen };
    }
    const lines = (await readText(file, path)).split('\n');
    const from = Math.max(1, offset);
    let out = '', n = from;
    for (; n <= lines.length && n < from + limit && out.length < MAX_TEXT; n++) out += `${n}\t${lines[n - 1].slice(0, MAX_TEXT)}\n`;
    if (n <= lines.length) out += `[${lines.length} lines in total. Continue with offset ${n}.]`;
    return { result: text(out || 'Empty'), file: seen };
  },

  async edit_file(root, { path, old_text: before, new_text: after }) {
    const file = await locate(root, path, { write: true });
    if (typeof before !== 'string' || !before || typeof after !== 'string') throw new Error('Give old_text and new_text');
    await readText(file, path); // refuses binary and very large files
    // Not interrupted between reading and writing, so answers running side by side don't undo each other
    const parts = readFileSync(file, 'utf8').split(before);
    if (parts.length !== 2) throw new Error(parts.length < 2 ? `old_text was not found in ${path}` : `old_text occurs ${parts.length - 1} times in ${path}`);
    writeFileSync(file, parts.join(after));
    return { result: text(`Changed ${path}`), file: { action: 'edit', path: relative(root, file) } };
  },

  async create_file(root, { path, content }) {
    const file = await locate(root, path, { write: true, create: true });
    if (typeof content !== 'string') throw new Error('Give the content');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content, { flag: 'wx' }).catch((err) => {
      throw err.code === 'EEXIST' ? new Error(`${path} already exists`) : err;
    });
    return { result: text(`Created ${path}`), file: { action: 'create', path: relative(root, file) } };
  },
};

/** Runs one tool. `file` says which file it read or changed, if any. Errors are written for the model. */
export async function callFileTool(root, name, args) {
  if (!Object.hasOwn(run, name)) throw new Error(`Unknown tool ${name}`);
  return run[name](root, args ?? {});
}
