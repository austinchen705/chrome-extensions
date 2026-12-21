const test = require('node:test');
const assert = require('node:assert/strict');
require('../../catworld-auto-command/hunt-parse');
require('../../catworld-auto-command/map-hunt');
const { parseBuffs } = globalThis.CatworldHuntParse;
const { parseBuffRules, normalizeSettings } = globalThis.CatworldMapHunt;

test('buff stat parses the supplied timed status and full-width punctuation', () => {
  assert.deepEqual(parseBuffs('你目前的特殊狀態如下:\n經驗加成 20% (網頁版)\n天邪心法 : +35 武器強度, -175 攻擊能力 (154 秒)'), [{ name: '天邪心法', seconds: 154 }]);
  assert.deepEqual(parseBuffs('你目前的特殊狀態如下：\n天邪心法：強化（０ 秒）'), [{ name: '天邪心法', seconds: 0 }]);
  assert.deepEqual(parseBuffs('你目前的特殊狀態如下:\n天邪心法 : 強化'), [{ name: '天邪心法', seconds: null }]);
  assert.deepEqual(parseBuffs('你目前的特殊狀態如下:\n'), []);
  assert.equal(parseBuffs(''), null);
});

test('buff settings reuse the status rule syntax, allow multiple skills and report invalid lines', () => {
  const parsed = parseBuffRules('天邪心法 = ep\n寒冰真氣 = ec\n壞設定\n狀態 = 戰鬥中 ep\n狀態 = ep;fight 1');
  assert.equal(parsed.rules.length, 2);
  assert.equal(parsed.rules[0].command, 'ep');
  assert.equal(parsed.bad.length, 3);
  assert.equal(normalizeSettings({}).buffRules, '');
  assert.equal(normalizeSettings({}).buffRefreshSec, 0);
});
