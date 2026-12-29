import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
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
    async run({ ref, folder, web, system, prompt, effort, onDelta, onFile, signal }) {
      calls.push({ id, ref, prompt, folder, web, system, effort });
      if (folder) for (const action of ['read', 'edit', 'read']) onFile({ action, path: 'a.py' });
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

test('highlights are saved, merge, and go away with their text', async (t) => {
  const { dir, chat, settle } = await setup(t);
  const s = await settle(() => chat.start(ask('one')));
  const messageId = s.threads.main.messages[1].id;
  const mark = (id, start, end) => chat.highlight(s.id, { messageId: id, start, end, quote: 'x' });
  await mark(messageId, 0, 3);
  await mark(messageId, 5, 6);
  await mark(messageId, 0, 4);
  assert.deepEqual(s.highlights.map((h) => [h.start, h.end]), [[5, 6], [0, 4]], 'a larger one replaces the one it covers');
  await chat.removeHighlight(s.id, s.highlights[0].id);
  await assert.rejects(chat.removeHighlight(s.id, 'nope'), { status: 404 });
  await assert.rejects(mark(s.threads.main.messages[0].id, 0, 1), { status: 404 }, 'only answers');
  await assert.rejects(mark(messageId, 4, 4), { code: 'bad_selection' });

  const { threadId } = await settle(() => chat.branch(s.id, { ...ask('why?'), parent: 'main', messageId, start: 0, end: 6, quote: 'answer' }));
  await mark(s.threads[threadId].messages[1].id, 0, 2);
  const again = new Store(dir);
  await again.load();
  assert.equal(again.get(s.id).highlights.length, 2);
  await chat.removeThread(s.id, threadId);
  assert.deepEqual(s.highlights.map((h) => h.messageId), [messageId]);
  await settle(() => chat.retry(s.id, messageId));
  assert.deepEqual(s.highlights, []);
});

test('groups are renamed and removed without touching their chats', async (t) => {
  const { dir, store, chat, settle } = await setup(t);
  const [a, b, c] = [await settle(() => chat.start(ask('a'))), await settle(() => chat.start(ask('b'))), await settle(() => chat.start(ask('c')))];
  await chat.setGroup(a.id, '  Physics   notes ');
  await chat.setGroup(b.id, 'Physics notes');
  await assert.rejects(chat.setGroup(c.id, '  '), { code: 'empty' });
  await chat.renameGroup('Physics notes', 'Physics');
  assert.deepEqual([a, b, c].map((s) => s.group ?? null), ['Physics', 'Physics', null]);
  await assert.rejects(chat.renameGroup('nope', 'x'), { status: 404 });
  await assert.rejects(chat.renameGroup(null, 'x'), { status: 404 }, 'chats without a group are not a group');
  await chat.renameGroup('Physics', null);
  const again = new Store(dir);
  await again.load();
  assert.deepEqual(again.list().map((s) => s.group), [null, null, null]);
  assert.equal(store.list().length, 3);
});

test('the thinking level is passed on, kept for a retry and remembered for the main chat', async (t) => {
  const { chat, calls, settle } = await setup(t);
  const s = await settle(() => chat.start({ ...ask('one'), effort: 'high' }));
  const messageId = s.threads.main.messages[1].id;
  await settle(() => chat.retry(s.id, messageId));
  await settle(() => chat.branch(s.id, { ...ask('why?'), effort: 'low', parent: 'main', messageId, start: 0, end: 6, quote: 'answer' }));
  assert.equal(s.effort, 'high', 'a side question does not change the main chat');
  await settle(() => chat.send(s.id, 'main', ask('two')));
  assert.deepEqual(calls.map((c) => c.effort), ['high', 'high', 'low', null]);
  assert.equal(s.effort, '');
  await assert.rejects(chat.send(s.id, 'main', { ...ask('x'), effort: '--evil' }), { status: 400 });
});

test('a folder belongs to the whole chat, and changing it starts from the text history', async (t) => {
  const { dir, chat, calls, settle } = await setup(t);
  const folder = await realpath(dir);
  await writeFile(join(folder, 'AGENTS.md'), 'Ask one question at a time');
  const s = await settle(() => chat.start({ ...ask('one'), folder }));
  const first = s.threads.main.messages[1];
  assert.equal(calls[0].folder, folder);
  assert.match(calls[0].system, /Ask one question at a time/);
  assert.deepEqual(first.files, [{ action: 'edit', path: 'a.py' }]);
  await settle(() => chat.branch(s.id, { ...ask('why?'), parent: 'main', messageId: first.id, start: 0, end: 6, quote: 'answer' }));
  assert.deepEqual([calls[1].folder, calls[1].ref], [folder, { n: 1 }]);

  await chat.setFolder(s.id, null);
  await settle(() => chat.send(s.id, 'main', ask('two')));
  assert.deepEqual([calls[2].folder, calls[2].ref], [null, null]);
  assert.match(calls[2].system, /You have no tools here/);
  assert.equal(calls[2].web, false);
  await chat.setWeb(s.id, true);
  await settle(() => chat.send(s.id, 'main', ask('three')));
  assert.equal(calls[3].web, true);
  assert.match(calls[3].system, /You can search the web/);
  assert.deepEqual(calls[3].ref, { n: 3 }, 'web search keeps the saved context');
  await assert.rejects(chat.setFolder(s.id, '/'), { code: 'broad_folder' });
});
