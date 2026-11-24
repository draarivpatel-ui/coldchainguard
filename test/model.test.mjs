import test from 'node:test';
import assert from 'node:assert/strict';
import { VVM, heatIntegral, rate, endpointFraction, freezeReport, excursions } from '../src/vvm.js';
import { defaults, normalize, simulate, assess, SCENARIOS, withTransfer } from '../src/model.js';
import { packFor, packTemperature, thermalStep, thermalTrace, ambientAt, doorSchedule } from '../src/thermal.js';

const close = (a, b, tol = 1e-10) => assert.ok(Math.abs(a - b) <= tol, `${a} differs from ${b} by more than ${tol}`);
const segment = (h0, h1, t0, t1 = t0) => ({ h0, h1, t0, t1 });
const pairs = { VVM2: [2, 5, 225], VVM7: [7, 25, 45], VVM14: [14, 25, 90], VVM30: [30, 25, 193] };

for (const [type, [days37, c2, days2]] of Object.entries(pairs)) {
  for (const [c, days] of [[37, days37], [c2, days2]]) {
    test(`${type} fits ${days} days at ${c} C`, () => {
      close(heatIntegral(type, c, c, days * 24), 1, 3e-14);
      close(rate(type, c), VVM[type].aPerHour * Math.exp(-VVM[type].ea / (8.31446261815324 * (c + 273.15))), 1e-14);
    });
  }
  for (const start of [-20, -5, 0, 2, 5, 8, 15, 25, 37, 50, 62, 75]) {
    test(`${type} is warmer-faster near ${start} C`, () => {
      assert.ok(rate(type, start + 0.5) > rate(type, start));
      const amount = heatIntegral(type, start, start, 12);
      close(amount, 2 * heatIntegral(type, start, start, 6), 1e-14);
    });
  }
  for (const [t0, t1] of [[-15, 2], [0, 8], [3, 20], [8, 44], [45, 12]]) {
    test(`${type} ramp ${t0} to ${t1} C matches independent Simpson integration`, () => {
      const n = 8192;
      let weighted = rate(type, t0) + rate(type, t1);
      for (let i = 1; i < n; i++) {
        weighted += (i % 2 ? 4 : 2) * rate(type, t0 + (t1 - t0) * i / n);
      }
      const integral = weighted / (3 * n);
      close(heatIntegral(type, t0, t1, 1), integral, integral * 1e-11);
      close(heatIntegral(type, t1, t0, 1), heatIntegral(type, t0, t1, 1));
      const partial = heatIntegral(type, t0, t0 + (t1 - t0) * 0.75, 0.75);
      close(endpointFraction(type, t0, t1, 1, partial), 0.75);
      assert.equal(endpointFraction(type, t0, t1, 1, 1), null);
    });
  }
}
for (const [type, years] of [['VVM7', 2], ['VVM14', 3], ['VVM30', 4]]) {
  test(`${type} extrapolation clears the 5 C lower bound`, () => {
    assert.ok(1 / rate(type, 5) / 24 > 365.25 * years);
    assert.equal(VVM[type].minYears5, years);
  });
}

for (const [scenario, preset] of Object.entries(SCENARIOS)) {
  for (const method of ['phase4', 'water', 'frozen']) {
    const pack = packFor(preset, method);
    for (const fraction of [-0.07, 0, 0.03, 0.5, 0.99, 1, 1.06]) {
      test(`${scenario} ${method} exchanges joules at enthalpy fraction ${fraction}`, () => {
        const h = pack.latent * fraction;
        const initial = { t: fraction < 0 ? 21 : 7, h };
        const packC = packTemperature(pack, h);
        if (fraction >= 0 && fraction <= 1) assert.equal(packC, pack.meltC);
        if (fraction < 0) assert.ok(packC < pack.meltC);
        if (fraction > 1) assert.ok(packC > pack.meltC);
        const chamber = { ...preset, pack };
        const end = thermalStep(initial, chamber, { ambient: 31, power: true, door: 2 });
        close((end.t - initial.t) * chamber.capacity + end.h - initial.h, end.shellJ - end.coolJ, 1e-8);
        close(end.pcmJ, pack.link * (packC - initial.t) * 300, 1e-8);
        assert.ok(end.coolJ >= 0 && end.coolJ <= 300 * chamber.cooling);
      });
    }
  }
  test(`${scenario} analytic ambient maximum and minimum`, () => {
    assert.equal(ambientAt(preset, 8, 0), preset.mean + preset.swing);
    assert.equal(ambientAt(preset, 20, 0), preset.mean - preset.swing);
  });
  test(`${scenario} discrete RC approaches analytic trajectory`, () => {
    const chamber = { ...preset, pack: null };
    let state = { t: 5, h: 0 };
    for (let i = 0; i < 360; i++) state = thermalStep(state, chamber, { ambient: 30, seconds: 10 });
    const analytic = 30 + (5 - 30) * Math.exp(-3600 * chamber.ua / chamber.capacity);
    close(state.t, analytic, 0.002);
  });
}

for (const duration of [0.01, 0.1, 0.25, 0.6, 0.99, 0.9999, 1, 1.0001, 1.01, 1.5, 2]) {
  for (const start of [0, 0.125, 8.5, 38, 60.125]) {
    test(`freeze clock at ${start} h with ${duration} h below threshold`, () => {
      const s = [segment(start, start + duration / 2, -1), segment(start + duration / 2, start + duration, -1)];
      const a = freezeReport(s);
      assert.equal(a.alarmAt, duration >= 1 ? start + 1 : null);
      assert.equal(a.alarmCount, duration >= 1 ? 1 : 0);
      close(a.longest, duration);
    });
  }
}
test('freeze reports interpolated downward and upward threshold crossings', () => {
  const report = freezeReport([segment(4, 5, 0.5, -1.5), segment(5, 6, -1.5, 0.5)]);
  assert.deepEqual(report.events, [{ start: 4.5, end: 5.5, hours: 1 }]);
  assert.equal(report.alarmAt, 5.5);
});
test('exact threshold stops the clock and does not itself count', () => {
  const trace = [segment(0, 0.6, -1, -0.5), segment(0.6, 1.2, -0.5, -1)];
  assert.equal(freezeReport(trace).alarmCount, 0);
  assert.equal(freezeReport(trace).events.length, 2);
  assert.equal(freezeReport([segment(0, 4, -0.5)]).alarmAt, null);
});
test('freeze qualification allowance absorbs grid rounding but not real misses', () => {
  // end minus start on doubles at hour ~60 carries up to ~1.4e-14 h of rounding;
  // the allowance must exceed that while staying far below any physical duration.
  const almost = freezeReport([segment(60, 61 - 4e-14, -1), segment(62, 62.9, -1)]);
  assert.equal(almost.alarmCount, 1);
  assert.equal(almost.alarmAt, 61);
  assert.equal(freezeReport([segment(60, 61 - 2e-13, -1)]).alarmCount, 0);
});
test('ramp integral stays accurate across extreme temperature spans', () => {
  // Independent check by exact additivity: the same integral summed over
  // narrow sub-ramps, which each sit well inside quadrature accuracy.
  const manual = (type, a, b) => {
    let sum = 0;
    for (let i = 0; i < 20; i++) {
      sum += heatIntegral(type, a + (b - a) * i / 20, a + (b - a) * (i + 1) / 20, 1 / 20);
    }
    return sum;
  };
  for (const [type, a, b] of [['VVM30', -100, 100], ['VVM2', -250, 300], ['VVM7', 0, 90]]) {
    const expected = manual(type, a, b);
    const actual = heatIntegral(type, a, b, 1);
    assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * 1e-12,
      `${type} ${a} to ${b}: ${actual} vs ${expected}`);
  }
});
test('transfer creates a discontinuity and does not spread pre-transfer heat into the receiving unit', () => {
  const unmoved = Array.from({ length: 864 }, (_, i) => segment(i / 12, (i + 1) / 12, 25));
  const moved = withTransfer(unmoved, 1);
  assert.deepEqual(moved.at(-1), segment(1, 72, 5));
  assert.deepEqual(excursions(moved, 8, 'above'), [{ start: 0, end: 1, hours: 1 }]);
  assert.throws(() => withTransfer(unmoved, 1.02), RangeError);
  assert.throws(() => withTransfer(unmoved, '1'), RangeError);
  for (const bad of [-0.25, 72.25, -Infinity, Infinity]) {
    assert.throws(() => withTransfer(unmoved, bad), RangeError);
  }
});
test('heat endpoint starts at zero for an exhausted lot', () => {
  const r = assess([segment(0, 72, 5)], [{ name: 'Example', vvm: 'VVM2', spent: 1, freezeSensitive: false, doses: 1 }]);
  assert.equal(r.lots[0].heatAt, 0);
  assert.equal(r.flagged, 1);
});
test('invalid temperature or time is rejected', () => {
  for (const c of [-273.15, -300, Infinity, NaN]) assert.throws(() => rate('VVM2', c));
  assert.throws(() => rate('constructor', 5));
  assert.throws(() => heatIntegral('VVM2', 5, 15, -1));
});

for (const field of ['scenario', 'outage', 'offset', 'doors', 'pcm', 'transfer']) {
  for (const value of [null, undefined, {}, [], NaN, Infinity]) {
    test(`reject ${String(value)} as ${field}`, () => assert.throws(() => normalize({ ...defaults(), [field]: value })));
  }
}
for (const [key, values] of Object.entries({ outage: [-1, 73, 0.5, '48'], doors: [-1, 37, 1.1, '12'],
  offset: [-9, 13, 0.5, '0'], pcm: ['dry', 'constructor'], scenario: ['constructor', 'unknown'], transfer: [0, 'true'] })) {
  for (const value of values) test(`reject out-of-range ${key} ${value}`, () => {
    assert.throws(() => normalize({ ...defaults(), [key]: value }), RangeError);
  });
}

let seed = 0xc0420513;
const roll = max => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % max;
for (let i = 0; i < 64; i++) {
  const scenario = Object.keys(SCENARIOS)[i % 3];
  const input = { ...defaults(scenario), outage: roll(73), offset: roll(21) - 8, doors: roll(37),
    pcm: ['phase4', 'water', 'frozen'][roll(3)] };
  test(`seeded plan ${i} preserves totals, candidate dominance and option monotonicity`, () => {
    const on = simulate(input);
    const off = simulate({ ...input, transfer: false });
    assert.ok(on.best.protected >= on.baseline.protected);
    assert.ok(on.best.protected >= off.best.protected);
    assert.equal(off.best.at, null);
    const p = SCENARIOS[scenario];
    const options = thermalTrace(p, normalize(input), { pcm: input.pcm, batched: true });
    const feasible = new Set([null, p.late]);
    for (let h = p.earliest; h <= p.latest; h += 0.5) feasible.add(h);
    assert.ok(feasible.has(on.best.at));
    if (i % 7 === 0) {
      for (const h of feasible) {
        if (h === p.late) continue;
        assert.ok(on.best.protected >= assess(withTransfer(options, h), p.lots).protected);
      }
    }
    for (const plan of [on.baseline, on.best, off.best]) {
      assert.equal(plan.protected + plan.flagged, 560);
      assert.ok(plan.holdover >= 0 && plan.holdover <= 72);
      assert.ok(plan.lots.every(l => l.remaining >= 0 && l.remaining <= 1 - l.spent + 1e-12));
      assert.equal(plan.trace[0].h0, 0);
      assert.equal(plan.trace.at(-1).h1, 72);
      assert.ok(plan.trace.every(s => Number.isFinite(s.t1) && s.t1 >= -14 && s.t1 < 80));
    }
  });
}
test('default presets span a heat endpoint, an alarm removed, and an unresolved case', () => {
  assert.equal(simulate(defaults('monsoon')).baseline.lots[0].flagged, true);
  const outreach = simulate(defaults('outreach'));
  assert.equal(outreach.baseline.freeze.alarmCount, 1);
  assert.equal(outreach.freezeEliminated, 1);
  assert.equal(outreach.best.freeze.alarmCount, 0);
  assert.ok(simulate(defaults('dome')).emergency);
});
test('batching the same tasks reduces cumulative door conductance in both modes', () => {
  for (const carrier of [true, false]) {
    const sum = rows => rows.reduce((a, b) => a + b, 0);
    for (let count = 1; count <= 36; count++) {
      assert.ok(sum(doorSchedule(count, true, carrier)) < sum(doorSchedule(count, false, carrier)));
    }
    assert.equal(sum(doorSchedule(0, false, carrier)), 0);
  }
});
