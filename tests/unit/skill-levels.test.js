const test = require('node:test');
const assert = require('node:assert/strict');
require('../../catworld-auto-command/skill-levels.js');

const S = globalThis.CatworldSkillLevels;
// 使用者貼的真實 enable 輸出
const ENABLE = `> enable
以下是你目前使用中的特殊技能。
  內功 (force)        ： 天邪心法              有效等級：311
  輕功 (dodge)        ： 般若行步              有效等級：311
  招架 (parry)        ： 飛燕穿雲鞭            有效等級：311
  鞭法 (whip)         ： 飛燕穿雲鞭            有效等級：357
  拳腳 (unarmed)      ： 無                    有效等級：102
`;
// sk 的行格式照 tests/integration/game/force-cap.test.js 的真實樣本
const SK = `你目前所學過的技能：(4)

ˇ般若行步 (banro-step)              - 初學乍練  18/   105 ( 29%)
　內功心法 (force)                   - 出神入化 156/     0 (  0%)
ˇ天邪心法 (tian-xie)                - 出神入化 166/  5059 ( 16%)
ˇ飛燕穿雲鞭 (feiyan-whip)           - 登峰造極 200/  9000 ( 10%)
`;

test('enable gives each category and the skill in use; 無 is left out; other text is not enable', () => {
  assert.deepEqual(S.parseEnable(ENABLE), [
    { label: '內功', type: 'force', skill: '天邪心法' },
    { label: '輕功', type: 'dodge', skill: '般若行步' },
    { label: '招架', type: 'parry', skill: '飛燕穿雲鞭' },
    { label: '鞭法', type: 'whip', skill: '飛燕穿雲鞭' },
  ]);
  assert.equal(S.parseEnable('  內功 (force)        ： 天邪心法              有效等級：311'), null, 'needs the enable heading');
});

test('sk gives each skill its level; the level-up line names the skill', () => {
  assert.deepEqual(S.parseSkills(SK), { 般若行步: 18, 內功心法: 156, 天邪心法: 166, 飛燕穿雲鞭: 200 });
  assert.deepEqual(S.parseLevelUps('你的「飛燕穿雲鞭」進步了！\n你的「般若行步」進步了！'), ['飛燕穿雲鞭', '般若行步']);
});

test('the line shows force, the main weapon skill and dodge, in that order; without a main weapon only force and dodge', () => {
  const enabled = S.parseEnable(ENABLE);
  assert.deepEqual(S.tracked(enabled, '鞭').map(row => row.skill), ['天邪心法', '飛燕穿雲鞭', '般若行步']);
  assert.deepEqual(S.tracked(enabled, '').map(row => row.skill), ['天邪心法', '般若行步']);
  assert.deepEqual(S.tracked(enabled, '劍').map(row => row.skill), ['天邪心法', '般若行步'], 'no 劍法 in enable');
});

test('a higher level from sk or a level-up line raises the level and shows the arrow for ten seconds', () => {
  let { state } = S.apply({ enabled: [], levels: {} }, ENABLE + SK);
  let view = S.view(state, '鞭', {}, 0);
  assert.deepEqual(view, [
    { skill: '天邪心法', level: 166, up: false },
    { skill: '飛燕穿雲鞭', level: 200, up: false },
    { skill: '般若行步', level: 18, up: false },
  ]);
  let result = S.apply(state, '你的「飛燕穿雲鞭」進步了！');
  assert.deepEqual(result.ups, ['飛燕穿雲鞭']);
  assert.equal(result.state.levels.飛燕穿雲鞭, 201);
  result = S.apply(result.state, SK.replace('天邪心法 (tian-xie)                - 出神入化 166', '天邪心法 (tian-xie)                - 出神入化 167'));
  assert.deepEqual(result.ups, ['天邪心法'], 'sk going up shows the arrow; the same level does not');
  assert.equal(result.state.levels.飛燕穿雲鞭, 200, 'sk is what the game says');
  const ups = { 天邪心法: 1000 };
  assert.equal(S.view(result.state, '鞭', ups, 1000 + S.UP_MS - 1)[0].up, true);
  assert.equal(S.view(result.state, '鞭', ups, 1000 + S.UP_MS)[0].up, false);
});

test('stored data with the wrong shape is dropped', () => {
  assert.deepEqual(S.normalize(null), { enabled: [], levels: {} });
  assert.deepEqual(S.normalize({ enabled: [{ label: '內功', type: 'force', skill: '天邪心法' }, { label: 1 }], levels: { a: 3, b: -1, c: '9' } }),
    { enabled: [{ label: '內功', type: 'force', skill: '天邪心法' }], levels: { a: 3 } });
});
