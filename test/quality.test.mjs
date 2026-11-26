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

test('form controls keep AA-visible borders and 44px touch targets', async () => {
  const css = await readFile(new URL('styles.css', root), 'utf8');
  const channel = value => {
    const srgb = value / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const luminance = hex => {
    const n = Number.parseInt(hex.slice(1), 16);
    return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
  };
  const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  assert.match(css, /--control-rule:\s*#687568/);
  assert.ok(ratio(luminance('#687568'), luminance('#ffffff')) >= 3);
  assert.match(css, /\.controls input\[type='range'\][^{]*\{[^}]*height:\s*44px[^}]*min-height:\s*44px/);
  assert.match(css, /\.scrub input[^{]*\{[^}]*height:\s*44px[^}]*min-height:\s*44px/);
  assert.match(css, /\.controls select,\s*\.controls input\[type='datetime-local'\]\s*\{[^}]*min-height:\s*44px/);
  assert.match(css, /\.rowbtn\s*\{[^}]*min-height:\s*44px/);
  assert.match(css, /\.exports-grid input:focus-within[^}]*box-shadow:\s*0 0 0 2px var\(--mint-ink\)/s);
});

test('the print safety block cannot split across a page break', async () => {
  const css = await readFile(new URL('styles.css', root), 'utf8');
  const rule = /#print-sheet \.print-safety\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.match(rule, /break-inside:\s*avoid/);
});
