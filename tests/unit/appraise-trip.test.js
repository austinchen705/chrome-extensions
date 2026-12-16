// 去鑑定的純函式：背包數無名物品、衰老頭回應的判讀、設定的預設值。樣本字樣是使用者貼的真實輸出
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..', '..', 'catworld-auto-command');
require(path.join(root, 'hunt-parse.js'));
require(path.join(root, 'appraise-trip.js'));
const A = globalThis.CatworldAppraise;

const HEAD = '你身上帶著下列這些東西( 載重 23% ):';

test('countUnknownObjects: adds up the Chinese numerals of every line whose ID is unknown object', () => {
  assert.equal(A.countUnknownObjects(`${HEAD}\n  二件奇形怪狀的物品(unknown object)\n  普洱茶(puer tea)`), 2);
  assert.equal(A.countUnknownObjects(`${HEAD}\n  奇形怪狀的物品(unknown object)\n  十二件奇形怪狀的物品(Unknown Object)`), 13, 'no numeral is one, the ID is not case sensitive');
  assert.equal(A.countUnknownObjects(`${HEAD}\n  普洱茶(puer tea)`), 0);
});

test('countUnknownObjects: judges by the ID, not by the name, and skips what is worn', () => {
  assert.equal(A.countUnknownObjects(`${HEAD}\n  三件神秘的東西(unknown object)`), 3, 'any name');
  assert.equal(A.countUnknownObjects(`${HEAD}\n  二件奇形怪狀的物品(strange thing)`), 0, 'the real-looking name with another ID');
  assert.equal(A.countUnknownObjects(`${HEAD}\n  ˇ奇形怪狀的物品(unknown object) [view][remove]`), 0, 'worn');
});

test('classifyAppraisal: the old man gives something, refuses, or says nothing we know', () => {
  assert.deepEqual(A.classifyAppraisal('你拿著特殊物品給衰老頭看了一下...\n衰老頭給你一隻奶茶兔吊飾。'), { kind: 'ok', name: '奶茶兔吊飾' });
  assert.deepEqual(A.classifyAppraisal('衰老頭給你二十個黃銅鑄模。'), { kind: 'ok', name: '黃銅鑄模' }, 'a numeral and a measure word before the name');
  assert.deepEqual(A.classifyAppraisal('衰老頭說道：給我看這個幹嘛...'), { kind: 'refused' });
  assert.equal(A.classifyAppraisal('你拿著特殊物品給衰老頭看了一下...'), null);
  assert.equal(A.classifyAppraisal('衰老頭給你一隻奶茶兔吊飾'), null, 'the sentence is not finished yet');
});

test('normalizeSettings: missing, blank or non-text routes fall back to the defaults', () => {
  assert.deepEqual(A.normalizeSettings(undefined), A.DEFAULTS);
  assert.deepEqual(A.normalizeSettings({ oldmanTrip: '  ', oldmanBack: 5 }), A.DEFAULTS);
  assert.deepEqual(A.normalizeSettings({ oldmanTrip: ' run n ', oldmanBack: 'run s' }), { oldmanTrip: 'run n', oldmanBack: 'run s' });
  assert.equal(A.DEFAULTS.oldmanTrip, 'run e 5n 2o sw t su 3w t 3n 2w;push 牆壁');
  assert.equal(A.DEFAULTS.oldmanBack, 'run o 2e 3s o 3e nd o ne 2t 5s w');
});
