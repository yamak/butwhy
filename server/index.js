import { readFileSync } from 'node:fs';
import http from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store.js';
import { Chat } from './chat.js';
import { HttpError } from './errors.js';
import { Limits } from './limits.js';
import { listFolders } from './files.js';
import { createClaude } from './providers/claude.js';
import { createCodex } from './providers/codex.js';

export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version;

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
};

// Resolved like any import, so it works wherever npm places the packages
const dirOf = (file) => dirname(fileURLToPath(import.meta.resolve(file)));
const VENDOR = {
  marked: dirOf('marked'),
  dompurify: dirOf('dompurify'),
  katex: dirOf('katex'),
  hljs: join(dirOf('@highlightjs/cdn-assets/package.json'), 'es'),
  literata: dirOf('@fontsource-variable/literata/package.json'),
  hanken: dirOf('@fontsource-variable/hanken-grotesk/package.json'),
  mono: dirOf('@fontsource-variable/jetbrains-mono/package.json'),
};

const HEADERS = {
  // Nothing loads from outside, so an image link in an answer cannot call out
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-cache',
};

// Model-written widgets run here: scripts allowed, but no origin, no network and no app access
const WIDGET_CSP = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

// An SVG opened on its own must not run scripts as part of the app
const IMAGE_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'";

const notFound = () => new HttpError(404, 'not_found', 'Not found');

async function serveFile(res, pathname) {
  const [, first, name, ...rest] = pathname.split('/');
  const isVendor = first === 'vendor' && Object.hasOwn(VENDOR, name);
  const base = isVendor ? VENDOR[name] : PUBLIC;
  const file = normalize(join(base, isVendor ? rest.join('/') : pathname === '/' ? 'index.html' : pathname));
  const type = TYPES[extname(file)];
  if (!file.startsWith(base + sep) || !type) throw notFound();
  const body = await readFile(file).catch(() => { throw notFound(); });
  const headers = { ...HEADERS, 'Content-Type': type };
  if (file === join(PUBLIC, 'widget.html')) headers['Content-Security-Policy'] = WIDGET_CSP;
  res.writeHead(200, headers).end(body);
}

async function readJson(req) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'bad_request', 'Expected JSON');
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1e6) throw new HttpError(413, 'too_long', 'Request too large');
  }
  try { return JSON.parse(body) ?? {}; } catch { throw new HttpError(400, 'bad_request', 'Invalid JSON'); }
}

/** Starts the app on 127.0.0.1. `providers` can be replaced in tests. */
export async function start({ port, dataDir, providers }) {
  if (!providers) {
    // Without an attached folder the CLIs run in an empty one and never see your files
    const cwd = join(dataDir, 'workspace');
    await mkdir(cwd, { recursive: true });
    providers = { claude: createClaude({ cwd }), codex: createCodex({ cwd }) };
  }
  const store = new Store(join(dataDir, 'sessions'));
  await store.load();

  const clients = new Set();
  const emit = (event) => {
    const line = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of clients) res.write(line);
  };
  const limits = new Limits({ providers, emit });
  const chat = new Chat({ store, providers, emit, onLimits: (id, windows) => limits.note(id, windows) });

  const routes = [
    ['GET', /^\/api\/app$/, () => ({ name: 'butwhy', version: VERSION })],
    ['GET', /^\/api\/folders$/, (_, { path }) => listFolders(path)],
    ['GET', /^\/api\/imports$/, () => chat.imports()],
    ['POST', /^\/api\/imports$/, (_, { id }) => chat.import(id)],
    ['GET', /^\/api\/sessions$/, () => store.list()],
    ['GET', /^\/api\/limits$/, () => limits.all()],
    ['POST', /^\/api\/groups$/, (_, { from, to }) => chat.renameGroup(from, to)],
    ['GET', /^\/api\/providers$/, async () => Object.fromEntries(
      await Promise.all(Object.values(providers).map(async (p) => [p.id, await p.status()])),
    )],
    ['POST', /^\/api\/sessions$/, (_, body) => chat.start(body)],
    ['GET', /^\/api\/sessions\/([\w-]+)$/, ([id]) => chat.open(id)],
    ['PATCH', /^\/api\/sessions\/([\w-]+)$/, ([id], body) => ('folder' in body ? chat.setFolder(id, body.folder) : 'web' in body ? chat.setWeb(id, body.web)
      : 'progress' in body ? chat.setProgress(id, body.progress)
      : 'group' in body ? chat.setGroup(id, body.group)
      : 'terminal' in body ? chat.setTerminal(id, body.terminal) : chat.rename(id, body.title))],
    ['DELETE', /^\/api\/sessions\/([\w-]+)$/, async ([id]) => { await chat.removeSession(id); return {}; }],
    ['POST', /^\/api\/sessions\/([\w-]+)\/threads$/, ([id], body) => chat.branch(id, body)],
    ['DELETE', /^\/api\/sessions\/([\w-]+)\/threads\/([\w-]+)$/, ([id, tid]) => chat.removeThread(id, tid)],
    ['POST', /^\/api\/sessions\/([\w-]+)\/threads\/([\w-]+)\/messages$/, ([id, tid], body) => chat.send(id, tid, body)],
    ['POST', /^\/api\/sessions\/([\w-]+)\/highlights$/, ([id], body) => chat.highlight(id, body)],
    ['DELETE', /^\/api\/sessions\/([\w-]+)\/highlights\/([\w-]+)$/, ([id, hid]) => chat.removeHighlight(id, hid)],
    ['POST', /^\/api\/sessions\/([\w-]+)\/commands\/([\w-]+)$/, ([id, cid], body) => { chat.decide(id, cid, body.allow); return {}; }],
    ['POST', /^\/api\/sessions\/([\w-]+)\/messages\/([\w-]+)\/stop$/, ([id, mid]) => { chat.stop(id, mid); return {}; }],
    ['POST', /^\/api\/sessions\/([\w-]+)\/messages\/([\w-]+)\/retry$/, ([id, mid]) => chat.retry(id, mid)],
  ];

  // Other websites must not reach this local server through the browser
  const guard = ({ headers: { host, origin } }) => {
    const allowed = [`localhost:${port}`, `127.0.0.1:${port}`];
    if (!allowed.includes(host) || (origin && !allowed.some((h) => origin === `http://${h}`))) {
      throw new HttpError(403, 'forbidden', 'Forbidden');
    }
  };

  const server = http.createServer(async (req, res) => {
    try {
      guard(req);
      const { pathname, searchParams } = new URL(req.url, 'http://localhost');
      if (pathname === '/api/events') {
        res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/event-stream' });
        res.write('retry: 1000\n\n');
        clients.add(res);
        res.on('close', () => clients.delete(res));
        return;
      }
      if (!pathname.startsWith('/api/')) return await serveFile(res, pathname);
      const image = req.method === 'GET' && /^\/api\/sessions\/([\w-]+)\/messages\/([\w-]+)\/image$/.exec(pathname);
      if (image) {
        const { type, data } = await chat.image(image[1], image[2], searchParams.get('path'));
        return res.writeHead(200, { ...HEADERS, 'Content-Type': type, 'Content-Security-Policy': IMAGE_CSP }).end(data);
      }
      for (const [method, pattern, handler] of routes) {
        const match = req.method === method && pattern.exec(pathname);
        if (!match) continue;
        const body = method === 'GET' ? Object.fromEntries(searchParams) : await readJson(req);
        const result = await handler(match.slice(1), body);
        return res.writeHead(200, { ...HEADERS, 'Content-Type': 'application/json' }).end(JSON.stringify(result));
      }
      throw notFound();
    } catch (err) {
      if (!err.status) console.error(err);
      if (res.headersSent) return res.end();
      const { status = 500, code = 'internal' } = err;
      res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json' })
        .end(JSON.stringify({ code, error: err.status ? err.message : 'Unexpected error' }));
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  port = server.address().port;

  return {
    url: `http://localhost:${port}`,
    async close() {
      await chat.close();
      for (const p of Object.values(providers)) p.close?.();
      for (const res of clients) res.end();
      server.close();
    },
  };
}
