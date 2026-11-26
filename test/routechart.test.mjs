import test from 'node:test';
import assert from 'node:assert/strict';
import { compareRoutes, routeDefaults } from '../src/route.js';
import { routeChart } from '../src/routechart.js';

const count = (text, needle) => text.split(needle).length - 1;

test('cursor does not extrapolate an intervention after its route ends', () => {
  const comparison = compareRoutes(routeDefaults('outage'));
  const telemetry = comparison.options.find(o => o.key === 'telemetry');
  assert.ok(telemetry.total < comparison.baseline.total);
  const graphic = routeChart(comparison, 'telemetry', Math.max(70, telemetry.total + 1), false);
  assert.match(graphic.caption, /complete at h/);
  assert.doesNotMatch(graphic.caption, /NaN|undefined/);
  assert.equal(count(graphic.svg, 'cursor-best'), 0);
});

test('cursor still reads both interventions inside the shorter route horizon', () => {
  const comparison = compareRoutes(routeDefaults('outage'));
  const telemetry = comparison.options.find(o => o.key === 'telemetry');
  const graphic = routeChart(comparison, 'telemetry', telemetry.total - 0.5, false);
  assert.doesNotMatch(graphic.caption, /NaN|undefined/);
  assert.equal(count(graphic.svg, 'cursor-best'), 2);
});

test('compact route chart leaves left margin for the 100 percent wear label', () => {
  const graphic = routeChart(compareRoutes(routeDefaults('outage')), 'pcm5', 12, true);
  assert.match(graphic.svg, /<text class="axis-text" x="52\.00" y="[^"]+" text-anchor="end">100%<\/text>/);
  assert.doesNotMatch(graphic.svg, /<text class="axis-text" x="40\.00"[^>]*>100%<\/text>/);
});
