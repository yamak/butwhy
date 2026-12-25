import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { messages } from '../public/i18n.js';

const slots = (v) => [...new Set(JSON.stringify(v).match(/\{\w+\}/g))].sort();

test('both languages have the same keys and placeholders', () => {
  assert.deepEqual(Object.keys(messages.tr).sort(), Object.keys(messages.en).sort());
  for (const key of Object.keys(messages.en)) assert.deepEqual(slots(messages.tr[key]), slots(messages.en[key]), key);
});

test('every key the interface uses exists', async () => {
  const read = (name) => readFile(new URL(`../public/${name}`, import.meta.url), 'utf8');
  const source = (await Promise.all(['app.js', 'markdown.js', 'widgets.js', 'index.html'].map(read))).join('\n');
  const used = [...source.matchAll(/\btr\('(\w+)'/g), ...source.matchAll(/data-i18n(?:-\w+)?="(\w+)"/g)].map((m) => m[1]);
  assert.ok(used.length > 40);
  for (const key of used) assert.ok(Object.hasOwn(messages.en, key), key);
});
