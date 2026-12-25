import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { start } from '../server/index.js';
import { childEnv } from '../server/providers/env.js';

const freePort = () => new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

const request = (port, path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path, method, headers: { host: `localhost:${port}`, ...headers } }, (res) => {
    let text = '';
    res.on('data', (d) => { text += d; }).on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
  });
  req.on('error', reject);
  req.end(body);
});

test('serves the app and refuses other origins and paths', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'butwhy-'));
  const port = await freePort();
  const app = await start({ port, dataDir, providers: { claude: { id: 'claude', status: () => ({ ready: true, models: [] }) } } });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });

  for (const path of ['/', '/app.js', '/i18n.js', '/vendor/marked/marked.esm.js', '/vendor/dompurify/purify.es.mjs', '/vendor/katex/katex.mjs',
    '/vendor/katex/katex.min.css', '/vendor/hljs/highlight.min.js', '/vendor/literata/opsz.css', '/vendor/hanken/wght.css', '/vendor/mono/wght.css']) {
    assert.equal((await request(port, path)).status, 200, path);
  }
  for (const path of ['/../package.json', '/vendor/marked/../../package.json', '/nope.js', '/api/sessions/nope']) {
    assert.equal((await request(port, path)).status, 404, path);
  }
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(JSON.parse((await request(port, '/api/app')).text), { name: 'butwhy', version });
  const csp = async (path) => (await request(port, path)).headers['content-security-policy'];
  assert.match(await csp('/widget.html'), /^sandbox allow-scripts; default-src 'none'/);
  assert.doesNotMatch(await csp('/'), /script-src[^;]*unsafe-inline/);
  const json = { 'content-type': 'application/json' };
  assert.equal((await request(port, '/api/sessions', { headers: { host: 'evil.example' } })).status, 403);
  assert.equal((await request(port, '/api/sessions', { method: 'POST', headers: { ...json, origin: 'http://evil.example' }, body: '{}' })).status, 403);
  assert.equal((await request(port, '/api/sessions', { method: 'POST', body: '{}' })).status, 415);
  const empty = await request(port, '/api/sessions', { method: 'POST', headers: json, body: '{}' });
  assert.deepEqual([empty.status, JSON.parse(empty.text).code], [400, 'empty']);
});

test('API keys reach the CLIs only when opted in', () => {
  const env = { PATH: '/bin', ANTHROPIC_API_KEY: 'x', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'y', CLAUDE_CONFIG_DIR: '/c' };
  assert.deepEqual(childEnv(env), { PATH: '/bin', CLAUDE_CONFIG_DIR: '/c' });
  assert.equal(childEnv({ ...env, BUTWHY_USE_API_KEY: '1' }).ANTHROPIC_API_KEY, 'x');
});
