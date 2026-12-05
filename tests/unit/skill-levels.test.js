const test = require('node:test');
const assert = require('node:assert/strict');
require('../../catworld-auto-command/skill-levels.js');

const S = globalThis.CatworldSkillLevels;
// 使用者貼的真實 sk -r 輸出：打勾（ˇ）的是目前 enable 的技能
const SK = `> sk -r
你目前所學過的技能：(15)

　牛蛇生死搏 (cs-whip)               - 出神入化 281/ 43386 ( 29%)
　白蓮鞭法 (whitewhip)               - 出神入化 278/ 31612 ( 21%)
　毒龍鞭法 (dragonwhip)              - 出神入化 278/  5577 (  3%)
ˇ飛燕穿雲鞭 (feiyanwhip)            - 出神入化 274/112668 ( 81%)
　基礎鞭術 (whip)                    - 出神入化 272/     0 (  0%)
ˇ般若行步 (banro-step)              - 深不可測 211/  5489 (  8%)
ˇ天邪心法 (skyevilforce)            - 深不可測 211/     0 (  0%)
　六合童子功 (six-of-force)          - 深不可測 211/  1743 (  2%)
　意寒神功 (iceforce)                - 深不可測 211/     0 (  0%)
　峨嵋心法 (emeiforce)               - 深不可測 211/     0 (  0%)
　縱躍閃躲之術 (dodge)               - 深不可測 200/     0 (  0%)
　拆招卸力之法 (parry)               - 深不可測 200/     0 (  0%)
　內功心法 (force)                   - 深不可測 200/     0 (  0%)
　撲擊格鬥之技 (unarmed)             - 出類拔萃 200/     0 (  0%)
　讀書識字 (literate)                - 深不可測 150/     0 (  0%)
`;

test('sk gives the checked skills in its order; without the sk heading there is no list', () => {
  assert.deepEqual(S.parseChecked(SK), ['飛燕穿雲鞭', '般若行步', '天邪心法']);
  assert.equal(S.parseChecked('ˇ般若行步 (banro-step)              - 深不可測 211/  5489 (  8%)'), null, 'needs the sk heading');
});

test('sk gives each skill its level; the level-up line names the skill', () => {
  const levels = S.parseSkills(SK);
  assert.equal(Object.keys(levels).length, 15);
  assert.equal(levels.飛燕穿雲鞭, 274);
  assert.equal(levels.讀書識字, 150);
  assert.deepEqual(S.parseLevelUps('你的「飛燕穿雲鞭」進步了！\n你的「般若行步」進步了！'), ['飛燕穿雲鞭', '般若行步']);
});

test('a higher level from sk or a level-up line raises the level and shows the arrow for ten seconds', () => {
  let { state } = S.apply({ checked: [], levels: {} }, SK);
  assert.deepEqual(S.view(state, {}, 0), [
    { skill: '飛燕穿雲鞭', level: 274, up: false },
    { skill: '般若行步', level: 211, up: false },
    { skill: '天邪心法', level: 211, up: false },
  ]);
  let result = S.apply(state, '你的「飛燕穿雲鞭」進步了！');
  assert.deepEqual(result.ups, ['飛燕穿雲鞭']);
  assert.equal(result.state.levels.飛燕穿雲鞭, 275);
  result = S.apply(result.state, SK.replace('天邪心法 (skyevilforce)            - 深不可測 211', '天邪心法 (skyevilforce)            - 深不可測 212'));
  assert.deepEqual(result.ups, ['天邪心法'], 'sk going up shows the arrow; the same level does not');
  assert.equal(result.state.levels.飛燕穿雲鞭, 274, 'sk is what the game says');
  const ups = { 天邪心法: 1000 };
  assert.equal(S.view(result.state, ups, 1000 + S.UP_MS - 1)[2].up, true);
  assert.equal(S.view(result.state, ups, 1000 + S.UP_MS)[2].up, false);
});

test('a new sk with other checks replaces the list; sk lines without the heading keep it', () => {
  const { state } = S.apply({ checked: [], levels: {} }, SK);
  const swapped = SK.replace('　意寒神功', 'ˇ意寒神功').replace('ˇ天邪心法', '　天邪心法');
  assert.deepEqual(S.apply(state, swapped).state.checked, ['飛燕穿雲鞭', '般若行步', '意寒神功']);
  assert.deepEqual(S.apply(state, '　意寒神功 (iceforce)                - 深不可測 212/     0 (  0%)').state.checked, ['飛燕穿雲鞭', '般若行步', '天邪心法']);
});

test('stored data with the wrong shape is dropped', () => {
  assert.deepEqual(S.normalize(null), { checked: [], levels: {} });
  assert.deepEqual(S.normalize({ checked: ['天邪心法', 1, ''], levels: { a: 3, b: -1, c: '9' } }), { checked: ['天邪心法'], levels: { a: 3 } });
});
