import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { runCommand } from '../server/command.js';
import { Chat } from '../server/chat.js';
import { Store } from '../server/store.js';

async function folder(t) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'butwhy-')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
const open = () => new AbortController().signal;

test('runs in the folder, keeps both ends of long output and reports failures', async (t) => {
  const cwd = await folder(t);
  assert.deepEqual(await runCommand('pwd; echo bad >&2; exit 3', { cwd, signal: open() }), { exitCode: 3, output: `${cwd}\nbad`, ended: null, limit: 120 });
  const { output } = await runCommand('echo FIRST; yes | head -c 200000; echo LAST', { cwd, signal: open() });
  assert.ok(output.length < 25000 && output.startsWith('FIRST') && output.endsWith('LAST') && output.includes('left out'));
});

test('time limit and stop also end what the command started', async (t) => {
  const cwd = await folder(t);
  const started = Date.now();
  assert.equal((await runCommand('(sleep 3; touch late) & sleep 30', { cwd, signal: open(), seconds: 1 })).ended, 'timeout');
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 100);
  assert.equal((await runCommand('sleep 30', { cwd, signal: controller.signal })).ended, 'stopped');
  assert.ok(Date.now() - started < 5000);
  await sleep(2500);
  await assert.rejects(stat(join(cwd, 'late')));
});

test('a command runs only when the terminal is on and the learner allows it', async (t) => {
  const dir = await folder(t), cwd = await folder(t);
  const store = new Store(dir);
  await store.load();
  const replies = [], events = [];
  const provider = { async run({ onCommand }) { replies.push(await onCommand({ command: 'echo hi >> ran; cat ran', reason: 'test' })); return { ref: null, model: 'm' }; } };
  const chat = new Chat({ store, providers: { claude: provider }, emit: (e) => events.push(e) });
  const ask = { text: 'go', provider: 'claude', model: '' };
  const until = async (check) => { for (let i = 0; i < 200 && !check(); i++) await sleep(10); assert.ok(check()); };
  const last = (s) => s.threads.main.messages.at(-1);
  const ended = (s) => until(() => last(s).status !== 'streaming');

  const s = await chat.start({ ...ask, folder: cwd });
  await ended(s);
  assert.match(replies[0], /terminal is off/);

  await chat.setTerminal(s.id, 'ask');
  await chat.send(s.id, 'main', ask);
  await until(() => last(s).commands[0]?.status === 'waiting');
  await assert.rejects(stat(join(cwd, 'ran')), undefined, 'nothing runs before permission');
  chat.decide(s.id, last(s).commands[0].id, false);
  await ended(s);
  assert.match(replies[1], /declined/);
  await assert.rejects(stat(join(cwd, 'ran')));

  await chat.send(s.id, 'main', ask);
  await until(() => last(s).commands[0]?.status === 'waiting');
  const { id } = last(s).commands[0];
  chat.decide(s.id, id, true);
  await ended(s);
  assert.equal(replies[2], 'Exit code 0\nhi');
  assert.throws(() => chat.decide(s.id, id, true), { status: 404 });

  await chat.send(s.id, 'main', ask);
  await until(() => last(s).commands[0]?.status === 'waiting');
  chat.stop(s.id, last(s).id);
  await until(() => last(s).commands[0].status === 'stopped');

  await chat.setTerminal(s.id, 'auto');
  await chat.send(s.id, 'main', ask);
  await ended(s);
  assert.equal(replies.at(-1), 'Exit code 0\nhi\nhi');

  await chat.setFolder(s.id, dir);
  assert.equal(s.terminal, 'off', 'another folder needs a new decision');
  await assert.rejects(chat.setTerminal(s.id, 'yes'), { status: 400 });
  await chat.close();
});
