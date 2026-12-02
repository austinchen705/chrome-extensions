const test = require('node:test');
const assert = require('node:assert/strict');
require('../../catworld-auto-command/map-hunt.js');
const { clearVisitedArea } = globalThis.CatworldMapHunt;

const row = state => ({ at: 1, state });

test('clearVisitedArea: removes only that area, keeps others, counts removed', () => {
  const stored = { 'wu/a': row('seen'), 'wu/b': row('blocked'), 'nan/a': row('seen') };
  const { store, removed } = clearVisitedArea(stored, 'wu');
  assert.equal(removed, 2);
  assert.deepEqual(store, { 'nan/a': row('seen') });
});

test('clearVisitedArea: an area whose name is a prefix of another is not touched', () => {
  const stored = { 'wu/a': row('seen'), 'wudang/a': row('seen') };
  const { store, removed } = clearVisitedArea(stored, 'wu');
  assert.equal(removed, 1);
  assert.deepEqual(store, { 'wudang/a': row('seen') });
});

test('clearVisitedArea: empty and garbage input remove nothing', () => {
  for (const raw of [undefined, null, 5, 'x', [], {}, { 'wu/a': { at: 'x', state: 'seen' } }]) {
    const result = clearVisitedArea(raw, 'wu');
    assert.equal(result.removed, 0);
    assert.deepEqual(result.store, {});
  }
});
