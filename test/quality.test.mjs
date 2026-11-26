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

test('the wide route table is a positioned scroll container', async () => {
  // The table is wider than a phone viewport, and its cells hold absolutely
  // positioned visually hidden labels. Those labels take their containing block
  // from the nearest positioned ancestor, so the scroll wrapper must be
  // positioned or they escape its clip and widen the document.
  const css = await readFile(new URL('styles.css', root), 'utf8');
  const rule = /\.rt-table-wrap\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.match(rule, /position:\s*relative/);
  assert.match(rule, /overflow-x:\s*auto/);
});
