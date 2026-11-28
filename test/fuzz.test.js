import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { decodePreset, encodePreset } from '../src/bookmark.js';
import { canonical, csvCell } from '../src/exports.js';
import { arithmeticMeanTemp, meanKineticTemp, traceHours } from '../src/mkt.js';
import { CARRIERS, ROUTE_SCENARIOS } from '../src/route.js';
import { heatIntegral, rate, VVM } from '../src/vvm.js';

const DEFAULT_FUZZ_SEED = 20261127;

function fuzzSeed() {
  const raw = process.env.FUZZ_SEED;
  if (raw === undefined) return DEFAULT_FUZZ_SEED;
  if (!/^-?\d+$/.test(raw)) throw new Error('FUZZ_SEED must be an integer');
  const seed = Number(raw);
  if (!Number.isSafeInteger(seed)) throw new Error('FUZZ_SEED must be a safe integer');
  return seed;
}

function close(actual, expected, tolerance = 1e-10) {
  const span = Math.max(1, Math.abs(actual), Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= tolerance * span, `${actual} differs from ${expected}`);
}

const temperature = fc.integer({ min: -20, max: 45 });
const segmentSpec = fc.tuple(fc.integer({ min: 1, max: 18 }), temperature, temperature);
const traceArbitrary = fc.array(segmentSpec, { minLength: 1, maxLength: 4 }).map((specs) => {
  let hour = 0;
  return specs.map(([duration, t0, t1]) => {
    const segment = { h0: hour, h1: hour + duration, t0, t1 };
    hour += duration;
    return segment;
  });
});
const vvmType = fc.constantFrom(...Object.keys(VVM));

test('fast-check generated traces keep MKT finite, bounded and Jensen-consistent', () => {
  fc.assert(fc.property(traceArbitrary, (trace) => {
    const mkt = meanKineticTemp(trace);
    const mean = arithmeticMeanTemp(trace);
    const endpoints = trace.flatMap((segment) => [segment.t0, segment.t1]);
    assert.ok(Number.isFinite(mkt));
    assert.ok(Number.isFinite(mean));
    assert.ok(traceHours(trace) > 0);
    assert.ok(mkt >= mean - 1e-9, `MKT ${mkt} below arithmetic mean ${mean}`);
    assert.ok(mkt >= Math.min(...endpoints) - 1e-9, `MKT ${mkt} below trace minimum`);
    assert.ok(mkt <= Math.max(...endpoints) + 1e-9, `MKT ${mkt} above trace maximum`);
  }), { seed: fuzzSeed(), numRuns: 100 });
});

test('fast-check VVM decay rates increase with temperature and constant integrals scale linearly', () => {
  fc.assert(fc.property(
    vvmType,
    fc.integer({ min: -40, max: 60 }),
    fc.integer({ min: 1, max: 72 }),
    (type, celsius, hours) => {
      const cooler = rate(type, celsius);
      const warmer = rate(type, celsius + 1);
      assert.ok(Number.isFinite(cooler) && cooler > 0);
      assert.ok(Number.isFinite(warmer) && warmer > 0);
      assert.ok(warmer > cooler, `${type} rate did not increase at ${celsius} C`);
      close(heatIntegral(type, celsius, celsius, hours), cooler * hours, 1e-13);
    }
  ), { seed: fuzzSeed(), numRuns: 100 });
});

test('fast-check VVM ramp integrals are symmetric and additive across a midpoint', () => {
  fc.assert(fc.property(
    vvmType,
    temperature,
    temperature,
    fc.integer({ min: 1, max: 99 }),
    fc.integer({ min: 1, max: 24 }),
    (type, start, end, percent, hours) => {
      const fraction = percent / 100;
      const midpoint = start + (end - start) * fraction;
      const forward = heatIntegral(type, start, end, hours);
      const reverse = heatIntegral(type, end, start, hours);
      close(forward, reverse, 1e-12);
      const split = heatIntegral(type, start, midpoint, hours * fraction)
        + heatIntegral(type, midpoint, end, hours * (1 - fraction));
      assert.ok(Number.isFinite(forward) && forward >= 0);
      assert.ok(Number.isFinite(split) && split >= 0);
      close(forward, split, 1e-10);
    }
  ), { seed: fuzzSeed(), numRuns: 100 });
});

test('fast-check route bookmarks round-trip only canonical validated inputs', () => {
  fc.assert(fc.property(
    fc.constantFrom(...Object.keys(ROUTE_SCENARIOS)),
    fc.integer({ min: 0, max: 1200 }),
    fc.integer({ min: -6, max: 10 }),
    fc.integer({ min: 8, max: 28 }),
    fc.constantFrom(...Object.keys(CARRIERS)),
    (scenario, budget, shift, hours, carrier) => {
      const input = { scenario, budget, shift, hours, carrier };
      const hash = encodePreset(input);
      assert.match(hash, /^#ccg=/);
      assert.deepEqual(decodePreset(hash), input);
      assert.equal(encodePreset(decodePreset(hash)), hash);
    }
  ), { seed: fuzzSeed(), numRuns: 100 });
});

test('fast-check bookmark parser never throws on hostile strings and returns only validated shapes', () => {
  fc.assert(fc.property(fc.string({ maxLength: 120 }), (input) => {
    const decoded = decodePreset(input);
    assert.ok(decoded === null || typeof decoded === 'object');
    if (decoded !== null) {
      assert.ok(Object.hasOwn(ROUTE_SCENARIOS, decoded.scenario));
      assert.ok(Object.hasOwn(CARRIERS, decoded.carrier));
      assert.ok(Number.isInteger(decoded.budget));
      assert.ok(Number.isInteger(decoded.shift));
      assert.ok(Number.isInteger(decoded.hours));
    }
  }), { seed: fuzzSeed(), numRuns: 100 });
});

test('fast-check canonical export is key-order invariant and formula-like CSV cells are neutralized', () => {
  const keyText = fc.string({
    unit: fc.constantFrom('a', 'b', 'c', 'k', 'x', 'y', 'z', '0', '1', '2'),
    minLength: 1,
    maxLength: 10,
  });
  const prefixUnit = fc.constantFrom('', ' ', '\t', '\n', '\r', '\0');
  fc.assert(fc.property(
    fc.uniqueArray(keyText, { minLength: 2, maxLength: 10 }),
    fc.string({ unit: prefixUnit, maxLength: 3 }),
    fc.constantFrom('=', '+', '-', '@', '＝', '＋', '－', '＠'),
    (keys, prefix, marker) => {
      const forward = {};
      const reverse = {};
      keys.forEach((key, index) => { forward[key] = index; });
      [...keys].reverse().forEach((key) => { reverse[key] = forward[key]; });
      assert.equal(canonical(forward), canonical(reverse));

      const output = csvCell(prefix + marker + 'payload');
      assert.ok(output.startsWith('"\''), `formula-like cell was not neutralized: ${JSON.stringify(output)}`);
    }
  ), { seed: fuzzSeed(), numRuns: 100 });
});
