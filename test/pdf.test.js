import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPdf } from '../server/pdf.js';

let missing = false;
try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); } catch (err) { missing = err.code === 'ENOENT' && 'pdftotext is not installed'; }

function pdf(pages) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + 2 * i} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  pages.forEach((lines, i) => {
    const body = `BT /F1 12 Tf 14 TL 50 700 Td ${lines.map((l) => `(${l}) Tj T*`).join(' ')} ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + 2 * i} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
      `<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const at = objects.map((o, i) => { const pos = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return pos; });
  const xref = out.length;
  return `${out}xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size ${at.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
}

async function setup(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'butwhy-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'book.pdf'), pdf([['Contents'], ['The leakage', 'model is linear'], ['A model of leakage'], []]));
  await writeFile(join(root, 'empty.pdf'), pdf([[]]));
  return root;
}

test('finds pages in a PDF and reads them', { skip: missing }, async (t) => {
  const root = await setup(t);
  const call = async (name, args) => (await runPdf[name](root, { path: 'book.pdf', ...args })).result.text;
  assert.match(await call('search_pdf', { query: 'LEAKAGE model' }), /^Page 2: .*leakage model is linear/i);
  assert.match(await call('search_pdf', { query: 'linear leakage' }), /Not found as written.*pages 2\./);
  const text = await call('read_pdf', { from: 2, to: 3 });
  assert.match(text, /Page 2 of \d[\s\S]*Page 3 of \d[\s\S]*A model/);
  assert.doesNotMatch(text, /Contents/);
  await assert.rejects(call('read_pdf', { from: 99 }), /Give pages between/);
  await assert.rejects(call('search_pdf', { path: 'empty.pdf', query: 'x' }), /no text in it/);
  await assert.rejects(call('search_pdf', { path: '../x.pdf', query: 'x' }), /outside|does not exist/);
});

test('Claude Code can call the PDF tools', { skip: missing }, async (t) => {
  const root = await setup(t);
  const child = spawn(process.execPath, [fileURLToPath(new URL('../server/tools-mcp.js', import.meta.url)), root]);
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  const send = (msg) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  send({ method: 'notifications/initialized' });
  send({ id: 2, method: 'tools/list' });
  send({ id: 3, method: 'tools/call', params: { name: 'read_pdf', arguments: { path: '../../etc/passwd', from: 1 } } });
  send({ id: 4, method: 'tools/call', params: { name: 'search_pdf', arguments: { path: 'book.pdf', query: 'linear' } } });
  child.stdin.end();
  await once(child, 'close');
  const byId = Object.fromEntries(out.trim().split('\n').map((l) => JSON.parse(l)).map((m) => [m.id, m.result]));
  assert.deepEqual(byId[2].tools.map((x) => x.name), ['search_pdf', 'read_pdf']);
  assert.equal(byId[3].isError, true);
  assert.match(byId[4].content[0].text, /Page 2/);
});
