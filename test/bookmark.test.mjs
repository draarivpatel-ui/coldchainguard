import test from 'node:test';
import assert from 'node:assert/strict';
import { decodePreset, encodePreset } from '../src/bookmark.js';
import { CARRIER_ORDER } from '../src/route.js';

const cases = [
  { scenario: 'heatwave', budget: 500, shift: 0, hours: 16, carrier: 'pcm5' },
  { scenario: 'outage', budget: 0, shift: -6, hours: 8, carrier: 'coldbox' },
  { scenario: 'freeze', budget: 1200, shift: 10, hours: 28, carrier: 'pqskit' },
  { scenario: 'freeze', budget: 320, shift: -3, hours: 20, carrier: 'iceguard' },
  { scenario: 'heatwave', budget: 45, shift: 4, hours: 12, carrier: 'telemetry' }
];
for (const input of cases) {
  test(`preset round-trips ${input.scenario} b${input.budget} a${input.shift} h${input.hours}`, () => {
    const hash = encodePreset(input);
    assert.match(hash, /^#ccg=/);
    assert.deepEqual(decodePreset(hash), input);
    assert.equal(encodePreset(decodePreset(hash)), hash);
  });
}

test('canonical preset form', () => {
  assert.equal(encodePreset({ scenario: 'outage', budget: 600, shift: 2, hours: 18, carrier: 'solar' }),
    '#ccg=outage.b600.a2.h18.csolar');
  assert.deepEqual(decodePreset('#ccg=outage.b600.a2.h18.csolar'),
    { scenario: 'outage', budget: 600, shift: 2, hours: 18, carrier: 'solar' });
});

test('carrier defaults to pcm5 when omitted from the hash', () => {
  const v = decodePreset('#ccg=heatwave.b500.a0.h16');
  assert.equal(v.carrier, 'pcm5');
});

test('non-canonical leading zeroes are rejected instead of aliasing a preset', () => {
  for (const hash of [
    '#ccg=heatwave.b0500.a0.h16.cpcm5',
    '#ccg=heatwave.b500.a00.h16.cpcm5',
    '#ccg=heatwave.b500.a-03.h16.cpcm5',
    '#ccg=heatwave.b500.a-0.h16.cpcm5',
    '#ccg=heatwave.b500.a0.h016.cpcm5'
  ]) assert.equal(decodePreset(hash), null);
  assert.deepEqual(decodePreset('#ccg=heatwave.b0.a0.h8.cpcm5'), {
    scenario: 'heatwave', budget: 0, shift: 0, hours: 8, carrier: 'pcm5'
  });
});

for (const carrier of CARRIER_ORDER) {
  test(`every carrier key is bookmarkable: ${carrier}`, () => {
    const v = decodePreset(encodePreset({ scenario: 'freeze', budget: 999, shift: 0, hours: 16, carrier }));
    assert.equal(v.carrier, carrier);
  });
}

for (const bad of ['', '#ccg=', '#ccg=heatwave', '#ccg=heatwave.b500.a0.h16.extra.junk',
  '#ccg=HEATWAVE.b500.a0.h16', '#ccg=heatwave.b-50.a0.h16', '#ccg=heatwave.b500.a0.h16.cbad',
  '#ccg=heatwave.b500.a0', '#ccg=bogus.b500.a0.h16', '#ccg=heatwave.b1201.a0.h16',
  '#ccg=heatwave.b500.a-7.h16', '#ccg=heatwave.b500.a11.h16', '#ccg=heatwave.b500.a0.h7',
  '#ccg=heatwave.b500.a0.h29', '#ccg=heatwave.b5.5.a0.h16', '#ccg=heatwave.b500.a0.h16.',
  '#handoff=v1.x.y', '#ccg=heatwave.a0.b500.h16', null, undefined, 42, '#ccg=' + 'x'.repeat(80)]) {
  test(`reject malformed preset ${JSON.stringify(bad)?.slice(0, 52)}`, () => {
    assert.equal(decodePreset(bad), null);
  });
}

test('encode rejects out-of-range input rather than emitting a dead link', () => {
  for (const bad of [
    { scenario: 'heatwave', budget: 2000, shift: 0, hours: 16, carrier: 'pcm5' },
    { scenario: 'nope', budget: 500, shift: 0, hours: 16, carrier: 'pcm5' },
    { scenario: 'heatwave', budget: 500, shift: 0, hours: 16, carrier: 'x' }
  ]) assert.throws(() => encodePreset(bad), RangeError);
});
