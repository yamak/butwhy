import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// A stray brace makes browsers skip the next rule without any error
test('the braces in the stylesheet match', async () => {
  const css = (await readFile(new URL('../public/styles.css', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/'[^'\n]*'/g, '');
  let depth = 0;
  css.split('\n').forEach((line, i) => {
    for (const c of line) depth += c === '{' ? 1 : c === '}' ? -1 : 0;
    assert.ok(depth >= 0, `a } too many in line ${i + 1}`);
  });
  assert.equal(depth, 0);
});
