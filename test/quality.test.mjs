import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url);

test('shipped UI source contains no em or en dash characters', async () => {
  const names = ['index.html', 'styles.css', 'sw.js',
    ...(await readdir(new URL('src/', root))).filter(name => name.endsWith('.js')).map(name => `src/${name}`)];
  const dashes = new RegExp('[\u2013\u2014]');
  for (const name of names) {
    const source = await readFile(new URL(name, root), 'utf8');
    assert.equal(dashes.test(source), false, name);
  }
});
