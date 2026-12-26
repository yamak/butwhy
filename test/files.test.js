import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { callFileTool, folderGuide, listFolders, openFolder, readImage } from '../server/files.js';

async function setup(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'butwhy-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, 'course');
  await mkdir(join(root, '.git'), { recursive: true });
  await mkdir(join(root, 'node_modules'));
  await mkdir(join(base, 'course-private'));
  await writeFile(join(base, 'course-private', 'key.txt'), 'SECRET');
  await writeFile(join(root, 'a.py'), 'gain = 1\nprint(gain)\n');
  await writeFile(join(root, 'node_modules', 'x.js'), 'gain');
  const call = async (name, args) => (await callFileTool(root, name, args)).result.text;
  return { base, root, call };
}

test('lists, searches, reads and changes files', async (t) => {
  const { root, call } = await setup(t);
  assert.equal(await call('list_files', {}), '.git/ [not opened]\na.py\nnode_modules/ [not opened]');
  assert.equal(await call('search_files', { query: 'GAIN' }), 'a.py:1: gain = 1\na.py:2: print(gain)');
  assert.equal(await call('read_file', { path: 'a.py', offset: 2, limit: 1 }), '2\tprint(gain)\n[3 lines in total. Continue with offset 3.]');
  const { file } = await callFileTool(root, 'edit_file', { path: 'a.py', old_text: 'gain = 1', new_text: 'gain = $&' });
  assert.deepEqual(file, { action: 'edit', path: 'a.py' });
  assert.equal(await readFile(join(root, 'a.py'), 'utf8'), 'gain = $&\nprint(gain)\n');
  await assert.rejects(call('edit_file', { path: 'a.py', old_text: 'gain', new_text: 'x' }), /occurs 2 times/);
  await call('create_file', { path: 'labs/new.py', content: 'x' });
  assert.equal(await readFile(join(root, 'labs/new.py'), 'utf8'), 'x');
  await assert.rejects(call('create_file', { path: 'a.py', content: 'x' }), /already exists/);
  await assert.rejects(call('read_file', { path: 'nope.py' }), /does not exist/);
  await assert.rejects(call('constructor', {}), /Unknown tool/);
});

test('nothing outside the folder can be reached', async (t) => {
  const { base, root, call } = await setup(t);
  const outside = join(base, 'course-private');
  await symlink(outside, join(root, 'dir'));
  await symlink(join(outside, 'key.txt'), join(root, 'key.txt'));
  await symlink(join(outside, 'later.txt'), join(root, 'dangling.txt'));
  for (const path of ['../course-private/key.txt', join(outside, 'key.txt'), 'key.txt', 'dir/key.txt']) {
    await assert.rejects(call('read_file', { path }), /outside/, path);
    await assert.rejects(call('edit_file', { path, old_text: 'SECRET', new_text: 'x' }), /outside/, path);
  }
  for (const path of ['../new.txt', 'dir/new.txt', 'dir/deep/new.txt', 'dangling.txt']) {
    await assert.rejects(call('create_file', { path, content: 'x' }), /outside|Cannot open/, path);
  }
  await assert.rejects(call('list_files', { path: '..' }), /outside/);
  await assert.rejects(call('create_file', { path: '.git/hooks/pre-commit', content: 'x' }), /protected/);
  assert.doesNotMatch(await call('search_files', { query: 'SECRET' }), /SECRET/);
  assert.equal((await listFolders(outside)).folders.length, 0);
});

test('the home folder and everything above it cannot be attached', async (t) => {
  const { root } = await setup(t);
  assert.equal(await openFolder(root), root);
  for (const path of ['~', homedir(), dirname(homedir()), '/']) await assert.rejects(openFolder(path), { code: 'broad_folder' }, path);
  for (const path of ['', 'relative', join(root, 'a.py'), join(root, 'nope'), 5]) await assert.rejects(openFolder(path), { code: 'bad_folder' }, String(path));
  assert.equal((await listFolders('')).attachable, false);
});

test("the folder's own guide is found, but not through a link to the outside", async (t) => {
  const { base, root } = await setup(t);
  assert.equal(await folderGuide(root), null);
  await writeFile(join(root, 'CLAUDE.md'), 'Teach in Turkish');
  await symlink(join(base, 'course-private', 'key.txt'), join(root, 'AGENTS.md'));
  assert.deepEqual(await folderGuide(root), { name: 'CLAUDE.md', text: 'Teach in Turkish' });
});

test('only images inside the folder are shown', async (t) => {
  const { base, root } = await setup(t);
  await writeFile(join(root, 'plot 1.png'), 'png');
  await writeFile(join(base, 'course-private', 'p.png'), 'SECRET');
  await symlink(join(base, 'course-private', 'p.png'), join(root, 'link.png'));
  assert.equal((await readImage(root, 'plot 1.png')).type, 'image/png');
  assert.equal((await readImage(root, join(root, 'plot 1.png'))).data.toString(), 'png');
  for (const path of ['link.png', '../course-private/p.png', 'a.py', 'nope.png', null]) await assert.rejects(readImage(root, path), { status: 404 }, String(path));
  await assert.rejects(readImage(null, 'plot 1.png'), { status: 404 });
});
