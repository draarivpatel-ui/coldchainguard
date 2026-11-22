import test from 'node:test';
import assert from 'node:assert/strict';
import { MKT_DELTA_H, MKT_SLOPE, mktKernelIntegral, meanKineticTemp, arithmeticMeanTemp,
  traceHours } from '../src/mkt.js';
import { GAS_CONSTANT } from '../src/vvm.js';

const seg = (h0, h1, t0, t1 = t0) => ({ h0, h1, t0, t1 });
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('MKT slope matches the disclosed activation energy', () => {
  assert.equal(MKT_SLOPE, MKT_DELTA_H / GAS_CONSTANT);
  assert.ok(MKT_SLOPE > 9990 && MKT_SLOPE < 10020, `slope ${MKT_SLOPE}`);
});

for (const c of [-20, -3, 0, 2, 5, 8, 20, 37, 50]) {
  test(`constant ${c} C trace gives MKT exactly ${c} C`, () => {
    const trace = [seg(0, 24, c), seg(24, 60, c), seg(60, 72, c)];
    close(meanKineticTemp(trace), c, 1e-10);
    close(arithmeticMeanTemp(trace), c);
  });
}

for (const [a, b, ha, hb] of [[2, 30, 12, 60], [0, 40, 36, 36], [-10, 25, 20, 30], [5, 45, 8, 8]]) {
  test(`Jensen gap is strict for mixed ${a}/${b} C exposure`, () => {
    const trace = [seg(0, ha, a), seg(ha, ha + hb, b)];
    const mkt = meanKineticTemp(trace);
    const mean = arithmeticMeanTemp(trace);
    assert.ok(mkt > mean, `MKT ${mkt} should exceed mean ${mean}`);
    assert.ok(mkt < Math.max(a, b) && mkt > Math.min(a, b));
  });
}

let seed = 0x4d4b5453;
const roll = max => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % max;
for (let i = 0; i < 24; i++) {
  test(`seeded profile ${i} keeps MKT between the mean and the max`, () => {
    const temps = [roll(50) - 10, roll(50) - 10, roll(50) - 10, roll(50) - 10];
    const cuts = [8 + roll(20), 8 + roll(20), 8 + roll(20)];
    const trace = [seg(0, cuts[0], temps[0]), seg(cuts[0], cuts[0] + cuts[1], temps[1], temps[2]),
      seg(cuts[0] + cuts[1], cuts[0] + cuts[1] + cuts[2], temps[2], temps[3])];
    const mkt = meanKineticTemp(trace);
    const mean = arithmeticMeanTemp(trace);
    assert.ok(mkt >= mean - 1e-9, `MKT ${mkt} below mean ${mean}`);
    assert.ok(mkt <= Math.max(...temps) + 1e-9);
    assert.ok(mkt >= Math.min(...temps) - 1e-9);
  });
}

test('duration weights shift MKT toward the longer leg', () => {
  const short = meanKineticTemp([seg(0, 4, 40), seg(4, 72, 4)]);
  const long = meanKineticTemp([seg(0, 60, 40), seg(60, 72, 4)]);
  assert.ok(long > short);
  const mean = arithmeticMeanTemp([seg(0, 4, 40), seg(4, 72, 4)]);
  close(mean, (40 * 4 + 4 * 68) / 72);
});

test('MKT kernel integral is symmetric on a ramp and additive across panels', () => {
  for (const [t0, t1] of [[-10, 40], [2, 30], [5, 5], [-30, 60]]) {
    close(mktKernelIntegral(t0, t1, 3), mktKernelIntegral(t1, t0, 3), 1e-14);
    close(mktKernelIntegral(t0, t1, 2), 2 * mktKernelIntegral(t0, t1, 1), 1e-14);
  }
});

test('MKT kernel matches independent Simpson integration', () => {
  const kernel = c => Math.exp(-MKT_SLOPE / (c + 273.15));
  for (const [t0, t1] of [[-15, 35], [0, 60], [10, 12]]) {
    const n = 4096;
    let w = kernel(t0) + kernel(t1);
    for (let i = 1; i < n; i++) w += (i % 2 ? 4 : 2) * kernel(t0 + (t1 - t0) * i / n);
    close(mktKernelIntegral(t0, t1, 1), w / (3 * n), w / (3 * n) * 1e-11 + 1e-18);
  }
});

test('a hotter excursion always raises MKT', () => {
  for (const peak of [12, 20, 30, 44]) {
    const calm = meanKineticTemp([seg(0, 36, 5), seg(36, 72, 5)]);
    const hot = meanKineticTemp([seg(0, 36, 5), seg(36, 72, 5, peak)]);
    assert.ok(hot > calm);
  }
});

test('traceHours sums durations and validates the trace', () => {
  close(traceHours([seg(0, 1.5, 5), seg(1.5, 72, 4, 9)]), 72);
});

for (const bad of [undefined, null, [], [seg(0, 0, 5)], [seg(0, 2, -300)],
  [seg(0, 2, NaN)], [{ h0: 0, h1: -1, t0: 5, t1: 5 }], [seg(3, 2, 5)]]) {
  test(`reject malformed trace ${JSON.stringify(bad)?.slice(0, 48)}`, () => {
    assert.throws(() => meanKineticTemp(bad), RangeError);
    assert.throws(() => arithmeticMeanTemp(bad), RangeError);
  });
}
for (const [t0, t1, h] of [[-273.15, 5, 1], [5, -300, 1], [5, 10, -1], [NaN, 4, 1]]) {
  test(`reject kernel integral ${t0} to ${t1} C for ${h} h`, () => {
    assert.throws(() => mktKernelIntegral(t0, t1, h), RangeError);
  });
}
