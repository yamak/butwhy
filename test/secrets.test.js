import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/check-secrets.js', import.meta.url));

test('a commit with personal details is stopped, without printing them', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'butwhy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // A hook runs with GIT_* variables that would point back at the real repository
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))), HOME: '/home/somebody' };
  const git = (...args) => execFileSync('git', args, { cwd: dir, env, stdio: 'ignore' });
  git('init');
  git('config', 'user.email', 'me@private.example');
  const check = async (name, text) => {
    await writeFile(join(dir, name), text);
    git('add', '-A');
    const { status, stderr } = spawnSync(process.execPath, [script, '--staged'], { cwd: dir, env, encoding: 'utf8' });
    return { status, stderr };
  };
  assert.equal((await check('a.txt', 'somebodyelse, /home/other')).status, 0);
  assert.equal((await check('LICENSE', 'Copyright Somebody')).status, 0);
  for (const text of ['see /home/somebody/work', 'by Somebody', 'ME@private.example']) {
    const { status, stderr } = await check('a.txt', text);
    assert.equal(status, 1, text);
    assert.match(stderr, /a\.txt:1 {2}your/);
    assert.ok(!stderr.includes('private.example') && !stderr.includes('/home/somebody'));
  }
});
