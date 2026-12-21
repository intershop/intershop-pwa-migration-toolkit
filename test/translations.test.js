const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mergeTranslations } = require('../scripts/_translations');

test('merges keys changed on one side only', () => {
  const base = { a: 'A', b: 'B', c: 'C' };
  const ours = { a: 'A custom', b: 'B', c: 'C', d: 'D' };
  const theirs = { a: 'A', b: 'B new', e: 'E' };

  assert.deepEqual(mergeTranslations(base, ours, theirs), {
    merged: { a: 'A custom', b: 'B new', d: 'D', e: 'E' },
    conflicts: [],
  });
});

test('keeps the project value of keys changed on both sides and reports them', () => {
  const { merged, conflicts } = mergeTranslations({ a: 'A' }, { a: 'A custom' }, { a: 'A new' });

  assert.deepEqual(merged, { a: 'A custom' });
  assert.deepEqual(conflicts, [{ key: 'a', base: 'A', ours: 'A custom', theirs: 'A new' }]);
});

test('accepts identical changes on both sides', () => {
  assert.deepEqual(mergeTranslations({}, { a: 'A' }, { a: 'A' }), { merged: { a: 'A' }, conflicts: [] });
});
