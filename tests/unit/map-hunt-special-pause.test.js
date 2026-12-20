// 武器被打掉暫停放招的設定：預設值、「、」分隔不切全形逗號、秒數範圍
const test = require('node:test');
const assert = require('node:assert/strict');
require('../../catworld-auto-command/map-hunt.js');
const { normalizeSettings, splitPhrases } = globalThis.CatworldMapHunt;

test('special pause settings: defaults', () => {
  const settings = normalizeSettings({});
  assert.equal(settings.specialPauseWords, '一時拿捏不住，鬆手放下');
  assert.equal(settings.specialResumeWords, '你從腰際抽出');
  assert.equal(settings.specialPauseMaxSec, 60);
});

test('special pause settings: an empty pause text is kept empty, seconds out of range fall back, 0 means no limit', () => {
  assert.equal(normalizeSettings({ specialPauseWords: '' }).specialPauseWords, '');
  assert.equal(normalizeSettings({ specialPauseMaxSec: 0 }).specialPauseMaxSec, 0);
  assert.equal(normalizeSettings({ specialPauseMaxSec: 90 }).specialPauseMaxSec, 90);
  assert.equal(normalizeSettings({ specialPauseMaxSec: -1 }).specialPauseMaxSec, 60);
  assert.equal(normalizeSettings({ specialPauseMaxSec: 99999 }).specialPauseMaxSec, 60);
});

test('splitPhrases: splits on 、 only, so the full-width comma stays inside a phrase', () => {
  assert.deepEqual(splitPhrases('一時拿捏不住，鬆手放下、 另一句 、'), ['一時拿捏不住，鬆手放下', '另一句']);
  assert.deepEqual(splitPhrases(''), []);
});
