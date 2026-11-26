import test from 'node:test';
import assert from 'node:assert/strict';
import { chart } from '../src/chart.js';
import { defaults, simulate } from '../src/model.js';

test('temperature chart reserves enough lower axis room for the hours label', () => {
  for (const [compact, width, height] of [[false, 840, 312], [true, 475, 326]]) {
    const svg = chart(simulate(defaults()), 12, compact).svg;
    assert.match(svg, new RegExp(`viewBox="0 0 ${width} ${height}"`));
    const [, labelY] = /<text class="axis-text" x="[^"]+" y="([^"]+)" text-anchor="end">hours<\/text>/.exec(svg) ?? [];
    assert.ok(Number(labelY) > 0, 'hours label exists');
    assert.ok(height - Number(labelY) >= 8, `only ${height - Number(labelY)} units below the hours baseline`);
  }
});
