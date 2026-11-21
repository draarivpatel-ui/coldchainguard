import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { defaults, simulate } from '../src/model.js';
import { canonical, sha256, makeAudit, verifyAudit, csvCell, excursionCsv, parseUtc, foldICS,
  checkInCalendar, handoffSummary, openHandoff, sealHandoff } from '../src/exports.js';

const result = simulate(defaults('outreach'));
test('canonical JSON sorts keys, including nested ones, without changing arrays', () => {
  assert.equal(canonical({ y: [{ b: 1, a: 'x' }, 2], a: true, z: null }), '{"a":true,"y":[{"a":"x","b":1},2],"z":null}');
  for (const value of [NaN, Infinity, undefined, 1n, [,,], new Date()]) assert.throws(() => canonical(value));
});
for (const value of ['', 'abc', 'ColdChainGuard', 'vacunación', '\r\n', '{"a":1,"b":null}']) {
  test(`SHA-256 agrees with Node hashing for ${JSON.stringify(value)}`, async () => {
    assert.equal(await sha256(value), createHash('sha256').update(value).digest('hex'));
  });
}
for (const scenario of ['monsoon', 'dome', 'outreach']) {
  test(`${scenario} audit survives JSON serialization and verifies twice`, async () => {
    const r = simulate(defaults(scenario));
    const first = await makeAudit(r);
    assert.deepEqual(first, await makeAudit(simulate(defaults(scenario))));
    assert.ok(await verifyAudit(JSON.parse(canonical(first))));
  });
}
test('changed result fails even if attacker recomputes the digest', async () => {
  const bundle = await makeAudit(result);
  bundle.payload.best.flagged += 1;
  assert.equal(await verifyAudit(bundle), false);
  bundle.sha256 = await sha256(canonical(bundle.payload));
  assert.equal(await verifyAudit(bundle), false);
});
test('audit rejects wrong version, malformed boundaries or digest', async () => {
  for (const invalid of [null, { payload: null }, { payload: [], sha256: 'x' },
    { payload: { model: 'wrong' }, sha256: '0'.repeat(64) }]) {
    assert.equal(await verifyAudit(invalid), false);
  }
});
for (const evil of ['=1+1', '@SUM(1)', '+3', '-1', ' =1', '\uFEFF\t-2', '\r\n=RUN', '\ttext',
  '\u001b @sum', '\nstring', '  \ttext', '\uff1d1+1', '\uff20SUM(1)']) {
  test(`spreadsheet prefix neutralized for ${JSON.stringify(evil)}`, () => assert.equal(csvCell(evil), `"\'${evil}"`));
}
test('CSV doubles quotes, keeps legitimate numeric negatives and uses CRLF', () => {
  assert.equal(csvCell('a"b,c'), '"a""b,c"');
  assert.equal(csvCell(-1), '"-1"');
  assert.throws(() => csvCell(Infinity));
  const actual = excursionCsv(result);
  assert.ok(actual.endsWith('\r\n'));
  assert.ok(actual.split('\r\n').some(s => s.includes('"unmanaged","freeze_alarm","DTP"')));
  assert.ok(actual.split('\r\n').every(s => !s.includes('\n')));
});
for (const invalid of ['', '2026-02-30T04:03', '2026-13-01T04:03', '2026-02-03T24:00',
  '2026-02-03T01:23Z', '2026-02-03T01:23:59', '2026-02-03 01:23', '2026-2-03T01:23',
  '0000-01-01T00:00']) {
  test(`invalid UTC date ${JSON.stringify(invalid)} rejected`, () => assert.throws(() => parseUtc(invalid)));
}
test('calendar rejects year-zero stamps and emits no raw control characters', async () => {
  await assert.rejects(checkInCalendar(result, '2024-02-29T22:00', new Date('0000-06-01T00:00:00Z')));
  const file = await checkInCalendar(result, '2024-02-29T22:00');
  assert.ok(!/[\u0000-\u0008\u000B-\u001F\u007F]/.test(file.replaceAll('\r\n', '')));
});
test('calendar UTC times, stable uid, and display alarm are present', async () => {
  const made = new Date('2024-01-01T23:02:09Z');
  const file = await checkInCalendar(result, '2024-02-29T22:00', made);
  assert.match(file, /^BEGIN:VCALENDAR\r\n/);
  assert.ok(file.includes('DTSTAMP:20240101T230209Z\r\n'));
  assert.ok(file.includes('DTSTART:20240301T050000Z\r\n'));
  assert.ok(file.includes('BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT15M\r\n'));
  assert.ok(file.endsWith('END:VCALENDAR\r\n'));
  assert.equal(file, await checkInCalendar(result, '2024-02-29T22:00', made));
});
test('calendar escalation check-in precedes modeled heat endpoint', async () => {
  const dome = simulate(defaults('dome'));
  const file = await checkInCalendar(dome, '2024-01-01T08:00');
  assert.ok(file.includes('DTSTART:20240101T200000Z\r\n'));
  assert.match(file, /escalation check-in/);
});
for (const char of ['a', 'é', '冷', '🧊']) {
  for (const size of [0, 33, 67, 75, 168]) {
    test(`calendar folding at ${size} codepoints of ${JSON.stringify(char)}`, () => {
      const line = 'DESCRIPTION:' + char.repeat(size);
      const folded = foldICS(line);
      assert.equal(folded.replaceAll('\r\n ', ''), line);
      assert.ok(folded.split('\r\n').every(p => Buffer.byteLength(p) <= 75));
    });
  }
}
test('AES-GCM round trip and nonce/key uniqueness', async () => {
  const summary = handoffSummary(result);
  const a = await sealHandoff(summary);
  const b = await sealHandoff(summary);
  assert.deepEqual(await openHandoff(a.fragment, a.key), summary);
  assert.notEqual(a.key, b.key);
  assert.notEqual(a.fragment.split('.')[1], b.fragment.split('.')[1]);
  assert.equal(a.key.length, 43);
  assert.ok(!a.fragment.includes(a.key));
});
test('wrong AES key never yields a result', async () => {
  const a = await sealHandoff(handoffSummary(result));
  const b = await sealHandoff(handoffSummary(result));
  await assert.rejects(openHandoff(a.fragment, b.key));
});
for (const [field, offset] of [[1, 0], [1, 7], [2, 0], [2, 16], [2, 60], [2, -3]]) {
  test(`AES-GCM rejects mutation in field ${field} at offset ${offset}`, async () => {
    const { fragment, key } = await sealHandoff(handoffSummary(result));
    const parts = fragment.split('.');
    const i = offset < 0 ? parts[field].length + offset : offset;
    const old = parts[field][i];
    parts[field] = parts[field].slice(0, i) + (old === 'A' ? 'B' : 'A') + parts[field].slice(i + 1);
    await assert.rejects(openHandoff(parts.join('.'), key));
  });
}
test('invalid, oversized, or unversioned handoffs fail safely', async () => {
  const { fragment, key } = await sealHandoff(handoffSummary(result));
  for (const invalid of ['', 'http://example.com/', fragment.replace('v1', 'v2'), fragment + '.junk',
    fragment.replace(/(\.[^.]+)$/, '.a'), fragment + 'a'.repeat(4000)]) {
    await assert.rejects(openHandoff(invalid, key));
  }
  await assert.rejects(openHandoff(fragment, key + '='));
  await assert.rejects(sealHandoff({ x: 'a'.repeat(3000) }));
});
