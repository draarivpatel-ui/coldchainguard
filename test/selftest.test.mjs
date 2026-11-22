import test from 'node:test';
import assert from 'node:assert/strict';
import { SELF_TESTS } from '../src/selftest.js';

test('self-test list is uniquely keyed and browser-safe', () => {
  const ids = new Set(SELF_TESTS.map(t => t.id));
  assert.equal(ids.size, SELF_TESTS.length);
  assert.ok(SELF_TESTS.every(t => typeof t.name === 'string' && t.name.length > 10));
  assert.ok(SELF_TESTS.every(t => t.run.constructor.name !== 'AsyncFunction'),
    'self-tests must run synchronously for the in-page panel');
});

for (const t of SELF_TESTS) {
  test(`self-test ${t.id}`, () => assert.equal(t.run(), true));
}
