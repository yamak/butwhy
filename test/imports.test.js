import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importId, listImports, readImport } from '../server/imports.js';
import { withTranscript } from '../server/prompts.js';

const time = '2026-01-02T03:04:05.000Z';
async function setup(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'butwhy-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const dirs = { claude: join(base, 'claude'), codex: join(base, 'codex') };
  const folder = join(base, 'course');
  await mkdir(folder);
  const write = async (dir, name, entries) => {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, name), entries.map((e) => (typeof e === 'string' ? e : JSON.stringify({ timestamp: time, ...e }))).join('\n'));
  };
  return { dirs, folder, write };
}
const talk = (session) => session.threads.main.messages.map((m) => m.text);

test('ids are stable version 5 UUIDs', () => {
  assert.equal(importId('rollout-2026-01-02T03-04-05-example.jsonl'), '7a87f4bb-829c-5b43-be5e-16dd3f61c543');
});

test('Codex chats: final answers, replies and files; helper sessions are skipped', async (t) => {
  const { dirs, folder, write } = await setup(t);
  const meta = (extra) => ({ type: 'session_meta', payload: { id: 'x', cwd: folder, source: 'cli', thread_source: 'user', originator: 'codex-tui', ...extra } });
  const item = (i) => ({ type: 'event_msg', payload: { type: 'item_completed', item: i } });
  const user = (text) => item({ type: 'UserMessage', content: [{ type: 'text', text }] });
  const agent = (text, phase) => item({ type: 'AgentMessage', phase, content: [{ type: 'Text', text }] });
  const day = join(dirs.codex, 'sessions', '2026');
  await write(day, 'a.jsonl', [
    meta(), { type: 'turn_context', payload: { model: 'gpt' } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ text: '# AGENTS.md instructions for x' }] } },
    user('one'), user('one'), agent('looking', 'commentary'), 'broken line',
    item({ type: 'FileChange', status: 'completed', changes: { [join(folder, 'a.py')]: { type: 'add' }, '/etc/x': { type: 'update' } } }),
    agent('done', 'final_answer'),
    user('<send_user_message_question_reply>\n[{"answer":"yes"}]\n</send_user_message_question_reply>'), agent('ok', 'final_answer'),
  ]);
  await write(day, 'old.jsonl', [
    meta({ id: 'old' }), { type: 'event_msg', payload: { type: 'user_message', message: 'legacy' } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ text: 'legacy' }] } },
    { type: 'event_msg', payload: { type: 'agent_message', message: 'fine' } },
  ]);
  await write(day, 'review.jsonl', [meta({ source: { subagent: {} }, thread_source: 'guardian_review' }), user('no')]);
  await write(day, 'own.jsonl', [meta({ originator: 'butwhy' }), user('no')]);
  await writeFile(join(dirs.codex, 'session_index.jsonl'), '{"id":"x","thread_name":"First"}\n{"id":"x","thread_name":"Named"}\n');

  assert.deepEqual((await listImports(dirs)).map((i) => i.title).sort(), ['Named', 'legacy']);
  const session = await readImport(importId('a.jsonl'), dirs);
  assert.deepEqual(talk(session), ['one', 'done', 'yes', 'ok']);
  assert.equal(session.folder, folder);
  assert.equal(session.model, 'gpt');
  assert.deepEqual(session.threads.main.messages[1].files, [{ action: 'create', path: 'a.py' }]);
  assert.deepEqual(talk(await readImport(importId('old.jsonl'), dirs)), ['legacy', 'fine']);
  await assert.rejects(readImport('nope', dirs), { status: 404 });
});

test('Claude Code chats: tool noise, summaries and abandoned branches are left out', async (t) => {
  const { dirs, folder, write } = await setup(t);
  const entry = (uuid, parentUuid, type, content, extra) => ({ uuid, parentUuid, type, cwd: folder, entrypoint: 'cli', message: { model: 'claude-x', content }, ...extra });
  const say = (text) => [{ type: 'text', text }];
  const path = join(folder, 'b.py');
  await write(join(dirs.claude, 'p'), 'c.jsonl', [
    entry('1', null, 'user', 'first'),
    entry('2', '1', 'assistant', say('let me look')),
    entry('3', '2', 'assistant', [{ type: 'tool_use', id: 't', name: 'Edit', input: { file_path: path } }]),
    entry('4', '3', 'user', [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }], { toolUseResult: { type: 'update' } }),
    entry('5', '4', 'assistant', say('changed')),
    entry('6', '5', 'user', 'abandoned'), entry('7', '6', 'assistant', say('old way')),
    entry('8', '5', 'user', 'better'), entry('9', '8', 'assistant', say('new way')),
    entry('10', '9', 'user', 'summary text', { isCompactSummary: true }),
    entry('11', '10', 'user', '<command-name>/clear</command-name><command-args></command-args>'),
    entry('12', '11', 'user', '<command-name>/explain</command-name><command-args>noise</command-args>'), entry('13', '12', 'assistant', say('noise is')),
    { type: 'ai-title', aiTitle: 'Title' },
  ]);
  await write(join(dirs.claude, 'p'), 'sdk.jsonl', [entry('1', null, 'user', 'hi', { entrypoint: 'sdk-cli' })]);
  await write(join(dirs.claude, 'p', 'c', 'subagents'), 'agent.jsonl', [entry('1', null, 'user', 'hi')]);
  assert.deepEqual((await listImports(dirs)).map((i) => i.title), ['Title']);
  const session = await readImport(importId('c.jsonl'), dirs);
  assert.deepEqual(talk(session), ['first', 'changed', 'better', 'new way', '/explain noise', 'noise is']);
  assert.deepEqual(session.threads.main.messages[1].files, [{ action: 'edit', path: 'b.py' }]);
});

test('a very long history keeps its newest part', () => {
  const turns = [['user', 'OLDEST'], ['assistant', 'x'.repeat(200000)], ['user', 'y'.repeat(150000)], ['assistant', 'NEWEST']].map(([role, text]) => ({ role, text }));
  const text = withTranscript(turns, 'next');
  assert.ok(text.length < 301000 && text.includes('NEWEST') && text.includes('left out') && !text.includes('OLDEST'));
  assert.ok(withTranscript([{ role: 'user', text: 'z'.repeat(900000) }], 'next').length < 301000);
  assert.doesNotMatch(withTranscript(turns.slice(3), 'next'), /left out/);
});
