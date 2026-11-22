import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sha256Bytes, sha256Hex } from '../src/sha256.js';

// FIPS 180-4 known-answer vectors.
for (const [name, msg, want] of [
  ['empty', '', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
  ['abc', 'abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  ['448-bit', 'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
  ['million a', 'a'.repeat(1000000),
    'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0'],
  ['896-bit', 'abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmno' +
    'ijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu',
    'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1']
]) {
  test(`FIPS ${name} vector`, () => assert.equal(sha256Hex(msg), want));
}

// Boundary lengths around the 55/56-byte padding edge and the 64-byte block edge.
for (const len of [0, 1, 54, 55, 56, 57, 63, 64, 65, 118, 119, 120, 127, 128, 129, 200, 1000]) {
  test(`matches Node crypto at ${len} bytes`, () => {
    const s = Array.from({ length: len }, (_, i) => String.fromCharCode(33 + (i * 7) % 90)).join('');
    assert.equal(sha256Hex(s), createHash('sha256').update(s).digest('hex'));
    const bytes = Uint8Array.from({ length: len }, (_, i) => (i * 31 + len) % 256);
    assert.equal(sha256Hex(bytes), createHash('sha256').update(bytes).digest('hex'));
  });
}

for (const s of ['ColdChainGuard excursion', '°C ΔH/R 2-8', 'κρυός冷链🧊', 'a'.repeat(7777)]) {
  test(`UTF-8 agreement for ${JSON.stringify(s.slice(0, 24))}`, () => {
    assert.equal(sha256Hex(s), createHash('sha256').update(s, 'utf8').digest('hex'));
  });
}

test('output shape is 32 raw bytes and 64 lowercase hex', () => {
  const raw = sha256Bytes('x');
  assert.ok(raw instanceof Uint8Array);
  assert.equal(raw.length, 32);
  assert.match(sha256Hex('x'), /^[0-9a-f]{64}$/);
});

test('input must be text or bytes', () => {
  for (const bad of [null, undefined, 42, {}, [], new ArrayBuffer(8)]) {
    assert.throws(() => sha256Hex(bad), TypeError);
  }
});

test('hash is avalanche sensitive to one flipped byte', () => {
  const a = sha256Hex('coldchainguard-monsoon');
  const b = sha256Hex('coldchainguard-monsooN');
  assert.notEqual(a, b);
  let diff = 0;
  for (let i = 0; i < 64; i++) diff += a[i] !== b[i] ? 1 : 0;
  assert.ok(diff > 20, `only ${diff} hex digits differ`);
});
