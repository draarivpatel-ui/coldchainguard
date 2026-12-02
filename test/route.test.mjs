import test from 'node:test';
import assert from 'node:assert/strict';
import { CARRIERS, CARRIER_ORDER, LEGS, ROUTE_LOTS, ROUTE_SCENARIOS, FREEZE_ALERT_C,
  assessRoute, compareRoutes, legTempAt, normalizeRouteInput, routeDefaults, routeTrace,
  vvmStage, wearCurve, SAMPLES_PER_HOUR } from '../src/route.js';
import { meanKineticTemp } from '../src/mkt.js';

const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('leg schedule spans depot, hub, last mile and clinic', () => {
  assert.deepEqual(LEGS.map(l => l.key), ['depot', 'hub', 'lastmile', 'clinic']);
  assert.equal(LEGS.reduce((h, l) => h + l.hours, 0), 72 - 16 + 16);
  assert.equal(ROUTE_LOTS.reduce((d, l) => d + l.doses, 0), 560);
  assert.equal(CARRIER_ORDER.length, 6);
  assert.equal(CARRIER_ORDER[0], 'coldbox');
});

for (const key of CARRIER_ORDER.slice(1)) {
  test(`${key} costs more than the baseline cold box`, () => {
    assert.ok(CARRIERS[key].costUsd > CARRIERS.coldbox.costUsd);
    assert.ok(CARRIERS[key].name.length > 4 && CARRIERS[key].summary.length > 20);
  });
}

for (const scenario of Object.keys(ROUTE_SCENARIOS)) {
  for (const carrier of CARRIER_ORDER) {
    test(`${scenario} ${carrier} trace is deterministic, bounded and leg-aligned`, () => {
      const input = routeDefaults(scenario);
      const a = routeTrace(input, carrier);
      const b = routeTrace(input, carrier);
      assert.deepEqual(a, b);
      assert.equal(a.segments.length, Math.round(a.bounds.at(-1).h1 * SAMPLES_PER_HOUR));
      assert.equal(a.segments[0].t0, 5);
      assert.ok(a.bounds.every((leg, i) => i === 0 || leg.h0 === a.bounds[i - 1].h1));
      assert.equal(a.bounds[0].h0, 0);
      assert.ok(a.segments.every(s => Number.isFinite(s.t1) && s.t1 > -20 && s.t1 < 60));
      const scaled = CARRIERS[carrier].legs.lastmile?.hoursScale ?? 1;
      close(a.bounds.find(l => l.key === 'lastmile').h1 - a.bounds.find(l => l.key === 'lastmile').h0,
        input.hours * scaled);
    });
  }
}

for (const [used, stage] of [[0, 1], [0.49, 1], [0.5, 2], [0.99, 2], [1, 3], [1.24, 3], [1.25, 4], [9, 4]]) {
  test(`VVM stage at wear fraction ${used} is ${stage}`, () => {
    assert.equal(vvmStage(used), stage);
  });
}
test('VVM stage rejects invalid wear', () => {
  for (const bad of [-0.1, NaN, Infinity, '0.5']) assert.throws(() => vvmStage(bad), RangeError);
});

test('leg temperature holds the set point then drifts toward equilibrium', () => {
  const p = { eq: 40, tau: 4, holdC: 5, holdH: 10 };
  close(legTempAt(p, 5, 0.001), 5, 0.02);
  assert.ok(legTempAt(p, 5, 9) < 7);
  assert.ok(legTempAt(p, 5, 16) > 20);
  const rising = legTempAt(p, 5, 11);
  assert.ok(rising > legTempAt(p, 5, 10.5) - 1e-9);
});

test('floor and ceiling clamps apply at every sampled instant', () => {
  const p = { eq: -14, tau: 2, holdC: 2, holdH: 4, floor: 0.5 };
  for (let t = 0; t <= 12; t += 0.125) assert.ok(legTempAt(p, 5, t) >= 0.5 - 1e-12);
  const q = { eq: 40, tau: 2, ceil: 9 };
  for (let t = 0; t <= 12; t += 0.125) assert.ok(legTempAt(q, 5, t) <= 9 + 1e-12);
});

test('a leg without holdover relaxes exponentially toward equilibrium', () => {
  const p = { eq: 30, tau: 5 };
  close(legTempAt(p, 5, 1), 30 + (5 - 30) * Math.exp(-0.2));
  close(legTempAt(p, 5, 10), 30 + (5 - 30) * Math.exp(-2));
});

for (const scenario of Object.keys(ROUTE_SCENARIOS)) {
  test(`${scenario} baseline trace samples the analytic curve from each leg start`, () => {
    const input = { ...routeDefaults(scenario), shift: 6, hours: 11 };
    const { segments, bounds } = routeTrace(input, 'coldbox');
    let tStart = 5;
    for (const bound of bounds) {
      const p = ROUTE_SCENARIOS[scenario].legs[bound.key];
      const eq = p.eq + (bound.key === 'depot' ? 0 : input.shift);
      const samples = segments.filter(s => s.h0 >= bound.h0 && s.h1 <= bound.h1);
      for (const s of samples) {
        close(s.t0, eq + (tStart - eq) * Math.exp(-(s.h0 - bound.h0) / p.tau));
        close(s.t1, eq + (tStart - eq) * Math.exp(-(s.h1 - bound.h0) / p.tau));
      }
      tStart = eq + (tStart - eq) * Math.exp(-(bound.h1 - bound.h0) / p.tau);
    }
    for (let i = 1; i < segments.length; i++) assert.equal(segments[i].t0, segments[i - 1].t1);
  });
}

for (const scenario of ['heatwave', 'freeze']) {
  for (const carrier of ['pcm5', 'iceguard', 'pqskit']) {
    test(`${scenario} ${carrier} trace preserves the holdover curve through expiry`, () => {
      const input = { ...routeDefaults(scenario), shift: 2, hours: 28 };
      const { segments, bounds } = routeTrace(input, carrier);
      const p = { ...ROUTE_SCENARIOS[scenario].legs.lastmile, ...CARRIERS[carrier].legs.lastmile };
      const eq = p.eq + input.shift;
      const settle = Math.max(0.2, p.tau * 0.5);
      const bound = bounds.find(b => b.key === 'lastmile');
      const samples = segments.filter(s => s.h0 >= bound.h0 && s.h1 <= bound.h1);
      const tStart = samples[0].t0;
      const atCut = p.holdC + (tStart - p.holdC) * Math.exp(-p.holdH / settle);
      assert.ok(samples.some(s => s.h1 - bound.h0 === p.holdH));
      assert.ok(samples.some(s => s.h0 - bound.h0 === p.holdH));
      for (const s of samples) {
        const elapsed = s.h1 - bound.h0;
        const expected = elapsed <= p.holdH
          ? p.holdC + (tStart - p.holdC) * Math.exp(-elapsed / settle)
          : eq + (atCut - eq) * Math.exp(-(elapsed - p.holdH) / p.tau);
        close(s.t1, Math.max(p.floor ?? -Infinity, expected));
      }
      const clinicStart = segments.find(s => s.h0 === bound.h1);
      assert.equal(clinicStart.t0, samples.at(-1).t1);
    });
  }
}

test('freeze scenario: baseline crosses 0 C but the guard and kit stay above it', () => {
  const input = routeDefaults('freeze');
  const alert = key => assessRoute(routeTrace(input, key).segments, ROUTE_LOTS, 0.8).freezeAlert;
  assert.equal(alert('coldbox'), true);
  assert.equal(alert('pcm5'), true);
  assert.equal(alert('telemetry'), true);
  assert.equal(alert('iceguard'), false);
  assert.equal(alert('pqskit'), false);
});

test('a freeze alert flags only freeze-sensitive fictional lots', () => {
  const input = routeDefaults('freeze');
  const a = assessRoute(routeTrace(input, 'coldbox').segments, ROUTE_LOTS, 0.8);
  assert.equal(a.minT <= FREEZE_ALERT_C, true);
  for (const lot of a.lots) {
    assert.equal(lot.freezeFlag, lot.freezeSensitive);
    assert.equal(lot.flagged, lot.freezeSensitive || lot.stage >= 3);
  }
  assert.equal(a.flagged, 300);
  assert.equal(a.preserved, 260);
});

for (const scenario of Object.keys(ROUTE_SCENARIOS)) {
  test(`${scenario} comparison ranks baseline worst on preserved doses or matches`, () => {
    const cmp = compareRoutes(routeDefaults(scenario));
    assert.equal(cmp.baseline.key, 'coldbox');
    assert.equal(cmp.options.length, 5);
    for (const o of cmp.options) {
      assert.ok(o.preserved >= cmp.baseline.preserved, `${o.key} preserves fewer`);
      assert.equal(o.doses, 560);
      assert.ok(o.mktC >= o.meanC - 1e-9);
      assert.ok(o.minT <= 6 && o.minT > -20);
    }
  });
}

test('heatwave baseline reaches stage 3 on the worst lot while pcm5 preserves all', () => {
  const cmp = compareRoutes(routeDefaults('heatwave'));
  const opv = cmp.baseline.lots.find(l => l.name === 'OPV');
  assert.equal(opv.stage >= 3, true);
  assert.ok(opv.heatAt > 36 && opv.heatAt < 60);
  const pcm = cmp.options.find(o => o.key === 'pcm5');
  assert.equal(pcm.flagged, 0);
  assert.equal(pcm.preservedPct, 100);
  assert.ok(pcm.mktC < cmp.baseline.mktC);
});

test('telemetry halves the last-mile leg and pqskit rescues the outage scenario', () => {
  const cmp = compareRoutes(routeDefaults('outage'));
  const tele = cmp.options.find(o => o.key === 'telemetry');
  const lm = tele.bounds.find(l => l.key === 'lastmile');
  close(lm.h1 - lm.h0, 8);
  assert.ok(tele.total < cmp.baseline.total - 7);
  const kit = cmp.options.find(o => o.key === 'pqskit');
  assert.equal(kit.flagged, 0);
  assert.ok(cmp.baseline.flagged > kit.flagged);
});

test('doses saved per $100 uses marginal cost against the cold box', () => {
  const cmp = compareRoutes(routeDefaults('freeze'));
  const guard = cmp.options.find(o => o.key === 'iceguard');
  const gain = guard.preserved - cmp.baseline.preserved;
  close(guard.savedPer100, Math.round(1000 * gain / (guard.costUsd - 45)) / 10);
  assert.equal(cmp.options.find(o => o.key === 'pcm5').savedPer100, null);
});

test('budget cap marks options without changing their physics', () => {
  const cheap = compareRoutes({ ...routeDefaults('heatwave'), budget: 100 });
  const all = compareRoutes({ ...routeDefaults('heatwave'), budget: 1200 });
  for (const key of CARRIER_ORDER.slice(1)) {
    const a = cheap.options.find(o => o.key === key);
    const b = all.options.find(o => o.key === key);
    assert.equal(a.withinBudget, CARRIERS[key].costUsd <= 100);
    assert.equal(b.withinBudget, true);
    assert.equal(a.preserved, b.preserved);
  }
});

test('ambient shift raises equilibrium and the excursion MKT', () => {
  const calm = compareRoutes(routeDefaults('heatwave'));
  const hot = compareRoutes({ ...routeDefaults('heatwave'), shift: 6 });
  for (const key of ['coldbox', 'pcm5']) {
    const a = key === 'coldbox' ? calm.baseline : calm.options.find(o => o.key === key);
    const b = key === 'coldbox' ? hot.baseline : hot.options.find(o => o.key === key);
    assert.ok(b.mktC > a.mktC);
    assert.ok(b.minT >= a.minT);
  }
  const lm = hot.baseline.segments;
  assert.ok(meanKineticTemp(lm) > meanKineticTemp(calm.baseline.segments));
});

test('last-mile hour slider stretches only the last-mile leg', () => {
  const base = routeTrace(routeDefaults('heatwave'), 'coldbox');
  const wide = routeTrace({ ...routeDefaults('heatwave'), hours: 26 }, 'coldbox');
  close(wide.bounds.find(l => l.key === 'lastmile').h1 - wide.bounds.find(l => l.key === 'lastmile').h0, 26);
  close(wide.bounds.at(-1).h1 - base.bounds.at(-1).h1, 10);
  assert.deepEqual(base.bounds.filter(b => b.key !== 'lastmile' && b.key !== 'clinic'),
    wide.bounds.filter(b => b.key !== 'lastmile' && b.key !== 'clinic'));
});

test('wear curve is nondecreasing and ends at the used fraction', () => {
  const input = routeDefaults('heatwave');
  const { segments } = routeTrace(input, 'coldbox');
  const curve = wearCurve(segments, 'VVM2', 0.85);
  assert.equal(curve.length, segments.length + 1);
  for (let i = 1; i < curve.length; i++) assert.ok(curve[i] >= curve[i - 1]);
  const a = assessRoute(segments, ROUTE_LOTS, 0.85);
  close(curve.at(-1), a.lots.find(l => l.vvm === 'VVM2').used);
});

test('assessment reports MKT, arithmetic mean, minT and per-lot detail', () => {
  const { segments } = routeTrace(routeDefaults('heatwave'), 'coldbox');
  const a = assessRoute(segments, ROUTE_LOTS, 0.85);
  assert.ok(a.mktC > a.meanC);
  assert.equal(a.total, 72);
  assert.equal(a.lots.length, 7);
  assert.ok(a.lots.every(l => l.used >= 0.85 && l.remaining >= 0 && l.remaining <= 0.15 + 1e-9));
  assert.equal(a.lots.filter(l => l.heatAt !== null).every(l => l.heatAt >= 0 && l.heatAt <= 72), true);
});

let seed = 0x720a7731;
const roll = max => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % max;
for (let i = 0; i < 28; i++) {
  test(`seeded route ${i} keeps model invariants`, () => {
    const scenario = Object.keys(ROUTE_SCENARIOS)[i % 3];
    const input = { scenario, budget: roll(13) * 100, shift: roll(17) - 6,
      hours: 8 + roll(21), carrier: CARRIER_ORDER[roll(6)] };
    const cmp = compareRoutes(input);
    for (const plan of [cmp.baseline, ...cmp.options]) {
      assert.equal(plan.preserved + plan.flagged, 560);
      assert.ok(plan.segments.every(s => Number.isFinite(s.t1)));
      assert.ok(plan.lots.every(l => l.stage >= 1 && l.stage <= 4));
      assert.ok(plan.mktC >= plan.meanC - 1e-9);
      if (plan.freezeAlert) {
        assert.ok(plan.minT <= 0);
        assert.ok(plan.lots.filter(l => l.freezeSensitive).every(l => l.flagged));
      }
      assert.equal(plan.bounds[0].h0, 0);
      assert.equal(plan.segments.at(-1).h1, plan.total);
    }
  });
}

for (const field of ['scenario', 'budget', 'shift', 'hours']) {
  for (const value of [null, undefined, {}, [], NaN, Infinity, 'x']) {
    test(`reject ${String(value)} as route ${field}`, () => {
      assert.throws(() => normalizeRouteInput({ ...routeDefaults(), [field]: value }), RangeError);
    });
  }
}
for (const [key, values] of Object.entries({
  scenario: ['constructor', 'monsoon', ''], budget: [-1, 1201, 0.5, '500'],
  shift: [-7, 11, 0.5, '0'], hours: [7, 29, 16.5, '16'], carrier: ['bogus', 'constructor']
})) {
  for (const value of values) {
    test(`reject out-of-range route ${key} ${JSON.stringify(value)}`, () => {
      assert.throws(() => normalizeRouteInput({ ...routeDefaults(), [key]: value }), RangeError);
    });
  }
}
test('route defaults reject an unknown scenario key', () => {
  assert.throws(() => routeDefaults('monsoon'), RangeError);
});
