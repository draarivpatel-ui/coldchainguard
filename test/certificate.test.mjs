import test from 'node:test';
import assert from 'node:assert/strict';
import { CERT_MODEL, certificateCsv, certificateMarkdown, certificateView,
  signCertificate, verifyCertificate } from '../src/certificate.js';
import { canonical } from '../src/exports.js';
import { sha256Hex } from '../src/sha256.js';
import { CARRIER_ORDER, compareRoutes, routeDefaults } from '../src/route.js';

const fixtures = Object.fromEntries(Object.keys({ heatwave: 1, outage: 1, freeze: 1 })
  .map(s => [s, compareRoutes(routeDefaults(s))]));

for (const scenario of Object.keys(fixtures)) {
  test(`${scenario} certificate signs, verifies, and survives JSON serialization`, () => {
    const bundle = signCertificate(fixtures[scenario]);
    assert.match(bundle.sha256, /^[a-f0-9]{64}$/);
    assert.equal(bundle.payload.model, CERT_MODEL);
    assert.equal(verifyCertificate(bundle), true);
    assert.equal(verifyCertificate(JSON.parse(canonical(bundle))), true);
    assert.equal(verifyCertificate(JSON.parse(JSON.stringify(bundle))), true);
  });
}

test('signature covers the canonical payload exactly', () => {
  const bundle = signCertificate(fixtures.heatwave);
  assert.equal(bundle.sha256, sha256Hex(canonical(bundle.payload)));
  assert.deepEqual(signCertificate(fixtures.heatwave), bundle);
});

for (const mutate of [
  b => { b.payload.options[0].mktC += 0.25; },
  b => { b.payload.options[1].preserved += 1; },
  b => { b.payload.baseline.minT = -0.4; },
  b => { b.payload.baseline.lots[0].stage = 1; },
  b => { b.payload.baseline.lots[2].heatAt = 10; },
  b => { b.payload.input.budget = 0; },
  b => { b.payload.scenario = 'freeze'; },
  b => { b.payload.options[4].withinBudget = true; },
  b => { b.payload.options[2].savedPer100 = 999; },
  b => { b.payload.disclosure = 'real product'; },
  b => { b.payload.baseline.legs[2].h1 += 0.5; },
  b => { delete b.payload.exerciseOnly; }
]) {
  test(`tamper detection: ${mutate.toString().slice(8, 60)}`, async () => {
    const bundle = signCertificate(fixtures.heatwave);
    mutate(bundle);
    assert.equal(await Promise.resolve(verifyCertificate(bundle)), false);
  });
}

test('a valid digest on tampered data still fails the deterministic replay', () => {
  const bundle = signCertificate(fixtures.outage);
  bundle.payload.options[0].preserved += 40;
  bundle.sha256 = sha256Hex(canonical(bundle.payload));
  assert.equal(verifyCertificate(bundle), false);
});

for (const invalid of [null, 42, 'x', {}, { payload: null }, { sha256: 'a'.repeat(64) },
  { payload: {}, sha256: 'a'.repeat(64) }, { payload: { model: 'wrong' }, sha256: 'a'.repeat(64) },
  { payload: { model: CERT_MODEL }, sha256: 'nothex' }, { payload: { model: CERT_MODEL }, sha256: 'A'.repeat(64) },
  { payload: { model: CERT_MODEL }, sha256: 'a'.repeat(63) }]) {
  test(`reject malformed bundle ${JSON.stringify(invalid)?.slice(0, 56)}`, () => {
    assert.equal(verifyCertificate(invalid), false);
  });
}

for (const scenario of Object.keys(fixtures)) {
  test(`${scenario} certificate CSV is quoted, CRLF and injection safe`, () => {
    const csv = certificateCsv(signCertificate(fixtures[scenario]));
    const lines = csv.split('\r\n');
    assert.ok(csv.endsWith('\r\n'));
    assert.equal(lines.length, CARRIER_ORDER.length + 2);
    assert.equal(lines[0], '"scenario","carrier","cost_usd","within_budget","mkt_c","mean_c","min_c","freeze_alert","potent_doses","preserved_pct","saved_per_100usd","OPV stage","Measles (unopened) stage","BCG (unopened) stage","DTP stage","HepB stage","IPV stage","TT stage","OPV discard_h","Measles (unopened) discard_h","BCG (unopened) discard_h","DTP discard_h","HepB discard_h","IPV discard_h","TT discard_h"');
    assert.ok(lines.every(l => l === '' || l.split(',').every(cell => cell.startsWith('"') && cell.endsWith('"'))));
    assert.ok(csv.includes(`"${scenario}","coldbox"`));
    assert.ok(csv.includes('"pqskit"'));
  });
}

test('certificate markdown carries the table, disclosure and digest', () => {
  const bundle = signCertificate(fixtures.freeze);
  const md = certificateMarkdown(bundle);
  assert.match(md, /^# ColdChainGuard excursion certificate\n/);
  assert.ok(md.includes('Synthetic planning model'));
  assert.ok(md.includes('| Baseline cold box | 45 |'));
  assert.ok(md.includes('| Combined WHO PQS last-mile kit | 560 |'));
  assert.ok(md.includes(`SHA-256 ${bundle.sha256}`));
  assert.equal(md.split('\n').filter(l => l.startsWith('| ')).length, 8);
});

test('certificate view omits raw traces but keeps replayable metrics', () => {
  const view = certificateView(fixtures.heatwave);
  const keys = Object.keys(view.baseline).sort();
  assert.ok(!keys.includes('segments'));
  for (const k of ['costUsd', 'mktC', 'minT', 'freezeAlert', 'preserved', 'lots', 'legs']) {
    assert.ok(keys.includes(k), `missing ${k}`);
  }
  assert.equal(view.options.length, 5);
  assert.equal(view.exerciseOnly, true);
});

test('verification is false when the input itself is out of range', () => {
  const bundle = signCertificate(fixtures.heatwave);
  bundle.payload.input.hours = 200;
  bundle.sha256 = sha256Hex(canonical(bundle.payload));
  assert.equal(verifyCertificate(bundle), false);
});
