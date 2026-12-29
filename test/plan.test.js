import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Chat } from '../server/chat.js';
import { readPlan, writePlan } from '../server/plan.js';
import { Store } from '../server/store.js';

const block = (report) => `\n\`\`\`progress\n${JSON.stringify(report)}\n\`\`\``;
const view = (p) => p.steps.map((x) => `${x.sub ? '-' : ''}${x.title}${x.seen ? '+' : ''}${x.id === p.current ? '*' : ''}`).join(' ');

test('the plan of a folder is written only when asked for, and shared through its file', async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'butwhy-')));
  const folder = join(dir, 'study'), file = join(folder, '.butwhy/progress.md');
  await mkdir(folder);
  await writeFile(join(folder, 'ROADMAP.md'), 'M1, M2 and M3');
  const store = new Store(join(dir, 'data'));
  await store.load();
  const calls = [], waiting = [];
  let reply;
  const run = async (o) => { calls.push(o); o.onDelta(reply); return { ref: null, model: 'm' }; };
  const chat = new Chat({ store, providers: { claude: { run } }, emit: (e) => { if (e.type === 'message' || (e.type === 'progress' && !e.messageId)) waiting.shift()?.(); } });
  t.after(async () => { await chat.close(); await rm(dir, { recursive: true, force: true }); });
  const say = async (text, action) => { reply = text; const done = new Promise((r) => waiting.push(r)); const s = await action(); await done; return s; };
  const ask = { text: 'q', provider: 'claude', model: '' };

  const s = await say(`Hi${block({ steps: ['M1'], current: 1 })}`, () => chat.start({ ...ask, folder, progress: true }));
  await chat.setProgress(s.id, false);
  await chat.setProgress(s.id, true);
  await assert.rejects(access(file), 'nothing is written without being asked');

  await say(block({ steps: ['M1', 'M2', '- a', '- b', 'M3'], covered: [1, 3], current: 4 }), () => chat.setProgress(s.id, 'renew'));
  assert.match(calls.at(-1).prompt, /M1, M2 and M3/);
  assert.equal(calls.at(-1).folder, null);
  assert.equal(view(s.progress), 'M1+ M2 -a+ -b+* M3');
  const text = await readFile(file, 'utf8');
  assert.ok(text.endsWith('- [x] M1\n- [ ] M2\n  - [x] a\n  - [ ] b <!-- here -->\n- [ ] M3\n'), text);

  await writeFile(file, text.replace('- [ ] M3\n', '- [ ] M3\n  a note\n- [ ] M4\n'));
  assert.equal(view(chat.open(s.id).progress), 'M1+ M2 -a+ -b+* M3 M4', 'edits in the file show');
  await say(`Next${block({ new: true, steps: ['M3', '- c'], covered: [], current: 2 })}`, () => chat.send(s.id, 'main', ask));
  assert.match(calls.at(-1).prompt, /plan of the whole folder/);
  assert.match(await readFile(file, 'utf8'), /- \[ \] M3\n {2}a note\n/, 'notes stay');
  for (const title of ['M1', 'M2', 'M3', 'M4']) assert.ok(s.progress.steps.some((x) => x.title === title), `${title} stays in the plan`);

  const other = await say('Hello', () => chat.start({ ...ask, folder, progress: true }));
  assert.equal(view(other.progress), view(s.progress), 'another chat in the folder sees the same plan');
});

test('the plan does not leave the folder through a link', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'butwhy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'in')); await mkdir(join(dir, 'out'));
  await writeFile(join(dir, 'out/progress.md'), '- [ ] secret\n');
  await symlink(join(dir, 'out'), join(dir, 'in/.butwhy'));
  const progress = { steps: [], current: null };
  readPlan(join(dir, 'in'), progress);
  assert.deepEqual([progress.file, progress.steps.length], [false, 0]);
  assert.throws(() => writePlan(join(dir, 'in'), progress));
});
