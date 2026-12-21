// 武器被打掉暫停放招的設定：預設值、「、」分隔不切全形逗號、秒數範圍
const test = require('node:test');
const assert = require('node:assert/strict');
require('../../catworld-auto-command/map-hunt.js');
const { normalizeSettings, splitPhrases } = globalThis.CatworldMapHunt;

test('special pause settings: defaults', () => {
  const settings = normalizeSettings({});
  assert.equal(settings.specialPauseWords, '一時拿捏不住，鬆手放下、把持不定，放了下來');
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

test('disarm leave settings: defaults, and the default pause words match both disarm lines', () => {
  const settings = normalizeSettings({});
  assert.equal(settings.disarmLeave, 'off');
  assert.equal(settings.disarmLeaveCommand, '');
  assert.equal(settings.disarmUnnumbWords, '沒有像先前那麼麻、好像已經不會麻');
  assert.equal(settings.disarmWieldCommand, '');
  const words = splitPhrases(settings.specialPauseWords);
  assert.ok(words.some(word => '只覺得手中的斬天鞭把持不定，放了下來！'.includes(word)));
  assert.ok(words.some(word => '龍泉劍一時拿捏不住，鬆手放下！'.includes(word)));
  assert.ok(splitPhrases(settings.disarmUnnumbWords).some(word => '你甩了甩雙手，發現已經沒有像先前那麼麻了。'.includes(word)));
  assert.ok(splitPhrases(settings.disarmUnnumbWords).some(word => '你把雙手甩了一甩，發現好像已經不會麻了。'.includes(word)));
});
