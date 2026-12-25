import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../server/store.js';
import { Chat } from '../server/chat.js';
import { MissingContextError } from '../server/errors.js';

async function setup(t, script = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'butwhy-'));
  const store = new Store(dir);
  await store.load();
  const calls = [];
  const waiting = [];
  const fake = (id) => ({
    async run({ ref, prompt, onDelta, signal }) {
      calls.push({ id, ref, prompt });
      if (ref && script.missing) throw new MissingContextError('gone');
      onDelta('answer ');
      if (script.hang) await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
      onDelta(String(calls.length));
      return { ref: { n: calls.length }, model: 'm' };
    },
  });
  const chat = new Chat({
    store, providers: { claude: fake('claude'), codex: fake('codex') },
    emit: (e) => { if (e.type === 'message') waiting.shift()?.(); },
  });
  t.after(async () => { await chat.close(); await rm(dir, { recursive: true, force: true }); });
  const settle = async (action) => {
    const done = new Promise((r) => waiting.push(r));
    const result = await action();
    await done;
    return result;
  };
  return { dir, store, chat, calls, settle };
}
const ask = (text, provider = 'claude') => ({ text, provider, model: '' });

test('a side question branches from the selected answer and leaves the main thread alone', async (t) => {
  const { chat, calls, settle } = await setup(t);
  const s = await settle(() => chat.start(ask('one')));
  const first = s.threads.main.messages[1];
  await settle(() => chat.send(s.id, 'main', ask('two')));
  const { threadId } = await settle(() => chat.branch(s.id, {
    ...ask('why?'), parent: 'main', messageId: first.id, start: 0, end: 6, quote: 'answer',
  }));
  assert.deepEqual(calls[2].ref, { n: 1 }, 'must branch from the first answer, not the second');
  assert.match(calls[2].prompt, /> answer[\s\S]*why\?/);
  assert.equal(s.threads.main.messages.length, 4);

  await settle(() => chat.send(s.id, 'main', ask('three')));
  assert.deepEqual(calls[3].ref, { n: 2 }, 'the main thread must continue from its own answer');
  await settle(() => chat.send(s.id, threadId, ask('more')));
  assert.deepEqual(calls[4].ref, { n: 3 });
});

test('history travels as text when the provider changes or its session is gone', async (t) => {
  const script = {};
  const { chat, calls, settle } = await setup(t, script);
  const s = await settle(() => chat.start(ask('first question')));
  await settle(() => chat.send(s.id, 'main', ask('second', 'codex')));
  assert.equal(calls[1].ref, null);
  assert.match(calls[1].prompt, /first question[\s\S]*answer 1[\s\S]*second/);

  script.missing = true;
  await settle(() => chat.send(s.id, 'main', ask('third', 'codex')));
  assert.deepEqual(calls.slice(2).map((c) => c.ref), [{ n: 2 }, null]);
  assert.equal(s.threads.main.messages.at(-1).status, 'done');
});

test('a stopped answer is kept and survives a reload', async (t) => {
  const { dir, store, chat, settle } = await setup(t, { hang: true });
  const s = await chat.start(ask('long'));
  await assert.rejects(chat.send(s.id, 'main', ask('hurry')), { status: 409 });
  await settle(async () => chat.stop(s.id, s.threads.main.messages[1].id));
  await store.save(s);
  const again = new Store(dir);
  await again.load();
  const [, answer] = again.get(s.id).threads.main.messages;
  assert.equal(answer.status, 'stopped');
  assert.equal(answer.text, 'answer ');
});

test('deleting a side question deletes the ones inside it', async (t) => {
  const { chat, settle } = await setup(t);
  const s = await settle(() => chat.start(ask('one')));
  const branch = (parent, messageId) => settle(() => chat.branch(s.id, { ...ask('?'), parent, messageId, start: 0, end: 6, quote: 'answer' }));
  const a = await branch('main', s.threads.main.messages[1].id);
  await branch(a.threadId, s.threads[a.threadId].messages[1].id);
  await chat.removeThread(s.id, a.threadId);
  assert.deepEqual(Object.keys(s.threads), ['main']);
});
