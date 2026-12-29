import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Chat } from '../server/chat.js';
import { hideBlocks } from '../server/progress.js';
import { Store } from '../server/store.js';

const block = (report) => `\n\`\`\`progress\n${JSON.stringify(report)}\n\`\`\``;

test('the block never shows, however the answer is cut into pieces', () => {
  const cases = [
    [`Hello\n\nworld${block({ current: 1 })}`, 'Hello\n\nworld'],
    [`Before${block({ current: 1 })}\nafter`, 'Before\nafter'],
    [`${block({ current: 1 }).slice(1)}\nafter`, '\nafter'],
    ['Code:\n```js\nlet a;\n```\ndone\n', 'Code:\n```js\nlet a;\n```\ndone\n'],
    ['A bar ```progress in a line and\n```progressive\nx\n```', 'A bar ```progress in a line and\n```progressive\nx\n```'],
    ['Cut off\n```progress\n{"cur', 'Cut off'],
  ];
  for (const [raw, expected] of cases) {
    for (const size of [1, 2, 3, 7, 1000]) {
      const blocks = hideBlocks();
      let text = '';
      for (let i = 0; i < raw.length; i += size) {
        text += blocks.push(raw.slice(i, i + size));
        assert.ok(expected.startsWith(text), `${JSON.stringify(text)} was shown`);
      }
      assert.equal(text + blocks.end(), expected);
    }
  }
});

test('the outline follows the main chat and keeps the learner\'s edits', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'butwhy-'));
  const store = new Store(dir);
  await store.load();
  const calls = [], replies = [], waiting = [];
  const run = async ({ prompt, system, onDelta }) => { calls.push({ prompt, system }); onDelta(replies.shift()); return { ref: { n: calls.length }, model: 'm' }; };
  const chat = new Chat({ store, providers: { claude: { run } }, emit: (e) => { if (e.type === 'message') waiting.shift()?.(e); } });
  t.after(async () => { await chat.close(); await rm(dir, { recursive: true, force: true }); });
  const say = async (reply, action) => { replies.push(reply); const done = new Promise((r) => waiting.push(r)); const s = await action(); await done; return s; };
  const ask = { text: 'q', provider: 'claude', model: '' };

  const s = await say(`One${block({ steps: ['A', 'B', ' C ', 'B'], covered: [1], current: 2 })}`, () => chat.start({ ...ask, progress: true }));
  const [, first] = s.threads.main.messages;
  assert.equal(first.text, 'One');
  assert.match(calls[0].prompt, /no outline yet/);
  assert.match(calls[0].system, /`progress`/);
  const view = () => s.progress.steps.map((x) => `${x.title}${x.seen ? '+' : ''}${x.id === s.progress.current ? '*' : ''}`).join(' ');
  assert.equal(view(), 'A+ B+* C');
  assert.deepEqual(s.progress.steps.map((x) => x.messageId), [null, first.id, null], 'A was covered earlier, not in this answer');

  const { threadId } = await say(`Side${block({ current: 3 })}`, () => chat.branch(s.id, { ...ask, parent: 'main', messageId: first.id, start: 0, end: 3, quote: 'One' }));
  assert.equal(s.threads[threadId].messages[1].text, 'Side');
  assert.equal(view(), 'A+ B+* C', 'a side question does not move it');
  assert.doesNotMatch(calls[1].system, /`progress`/);

  const [a, b, c] = s.progress.steps;
  await chat.setProgress(s.id, { steps: [b, { ...c, title: 'See' }, { title: 'D' }] });
  assert.equal(view(), 'B+* See D');
  await say(`Two${block({ covered: [2, 99], current: 2 })}`, () => chat.send(s.id, 'main', ask));
  assert.match(calls[2].prompt, /1\. B \(here now\)\n2\. See\n3\. D\n/);
  assert.equal(view(), 'B+ See+* D');
  await say(`Three${block({ steps: ['See', 'E'], current: 2 })}`, () => chat.send(s.id, 'main', ask));
  assert.equal(view(), 'B+ See+ E+*', 'steps already covered stay');
  await say('Four, with a broken report\n```progress\n{oops\n```', () => chat.send(s.id, 'main', ask));
  assert.equal(view(), 'B+ See+ E+*');

  await say(`Six${block({ new: true, steps: ['X', 'E'], current: 1 })}`, () => chat.send(s.id, 'main', ask));
  assert.equal(view(), 'X+* E+', 'another topic starts a new outline');

  await assert.rejects(chat.setProgress(s.id, { steps: [{ title: ' ' }] }), { code: 'empty' });
  await assert.rejects(chat.setProgress(s.id, { steps: 'x' }), { status: 400 });
  await chat.setProgress(s.id, false);
  await say('Five', () => chat.send(s.id, 'main', ask));
  assert.equal(calls.at(-1).prompt, 'q');
  assert.equal(s.progress.steps.length, 2, 'turning it off keeps the steps');
  assert.equal(a.title, 'A');
});

test('the outline shows while the answer is written, and older chats get one when it is turned on', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'butwhy-'));
  const store = new Store(dir);
  await store.load();
  const calls = [], events = [], waiting = [];
  let reply;
  const run = async (options) => { calls.push(options); await reply(options.onDelta); return { ref: { n: calls.length }, model: 'm' }; };
  const chat = new Chat({ store, providers: { claude: { run } }, emit: (e) => { events.push(structuredClone(e)); if (['message', 'progress'].includes(e.type)) waiting.shift()?.(); } });
  t.after(async () => { await chat.close(); await rm(dir, { recursive: true, force: true }); });
  const next = () => new Promise((r) => waiting.push(r));
  const ask = { text: 'q', provider: 'claude', model: '' };

  let release;
  reply = async (onDelta) => { onDelta(`${block({ steps: ['A', 'B'], current: 1 }).slice(1)}\nHel`); await new Promise((r) => { release = r; }); onDelta(`lo${block({ covered: [2], current: 2 })}`); };
  let done = next();
  const s = await chat.start({ ...ask, progress: true });
  await done;
  assert.equal(s.threads.main.messages[1].status, 'streaming');
  assert.deepEqual(s.progress.steps.map((x) => x.title), ['A', 'B']);
  next(); done = next(); release(); await done;
  assert.equal(s.threads.main.messages[1].text.trim(), 'Hello');
  assert.equal(s.progress.current, s.progress.steps[1].id);

  reply = async (onDelta) => onDelta('Just an answer');
  done = next();
  const old = await chat.start(ask);
  await done;
  assert.equal(old.progress, null);
  reply = async (onDelta) => onDelta(block({ steps: ['C', 'D', 'E'], covered: [1, 2], current: 2 }));
  done = next();
  await chat.setProgress(old.id, true);
  await done;
  const { ref, folder, prompt } = calls.at(-1);
  assert.deepEqual([ref, folder], [null, null]);
  assert.match(prompt, /Just an answer/);
  assert.match(prompt, /Not from the learner/);
  assert.deepEqual(old.progress.steps.map((x) => x.seen), [true, true, false]);
  assert.equal(old.progress.working, false);
  assert.equal(old.threads.main.messages.length, 2, 'the conversation stays as it was');

  await chat.setProgress(old.id, { steps: [] });
  await chat.setProgress(old.id, false);
  reply = async (onDelta) => onDelta(block({ steps: [] }));
  done = next();
  await chat.setProgress(old.id, true);
  await done;
  assert.deepEqual(old.progress.steps, [], 'no topic, no outline');

  t.mock.method(console, 'error', () => {});
  reply = async () => { throw new Error('offline'); };
  done = next();
  await chat.setProgress(old.id, true);
  await done;
  assert.deepEqual([events.findLast((e) => e.type === 'progress').failed, old.progress.working], [true, false], 'it can be tried again');
});
