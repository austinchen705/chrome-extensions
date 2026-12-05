const assert = require('node:assert/strict');
const { ui, boot, waitFor } = require('../../helpers/game-page');

// 行格式照使用者貼的 sk -r 輸出
const SK = `你目前所學過的技能：(4)

ˇ飛燕穿雲鞭 (feiyanwhip)            - 出神入化 274/112668 ( 81%)
ˇ般若行步 (banro-step)              - 深不可測 211/  5489 (  8%)
ˇ天邪心法 (skyevilforce)            - 深不可測 211/     0 (  0%)
　意寒神功 (iceforce)                - 深不可測 211/     0 (  0%)
`;

ui('skill levels: sk output fills the line under the stats with the checked skills, a level-up adds a level and an arrow, and it is saved', async () => {
  const page = await boot();
  try {
    const root = page.hosts()[0].shadowRoot;
    const line = () => root.querySelector('.skill-levels');
    assert.ok(line(), 'the line exists');
    assert.equal(line().hidden, true, 'nothing read yet');
    assert.ok(root.querySelector('.stats + .skill-levels'), 'right under the stats block');
    page.output(`<span>${SK}</span>`);
    assert.ok(await waitFor(() => line().textContent === '飛燕穿雲鞭 274｜般若行步 211｜天邪心法 211'), line().textContent);
    assert.equal(line().hidden, false);
    page.output('<span>你的「飛燕穿雲鞭」進步了！\n</span>');
    assert.ok(await waitFor(() => line().textContent === '飛燕穿雲鞭 275↑｜般若行步 211｜天邪心法 211'), line().textContent);
    assert.ok(await waitFor(() => page.store.skillLevels?.levels?.飛燕穿雲鞭 === 275), 'saved');
  } finally {
    page.close();
  }
});

ui('skill levels: what was read before comes back after a reload', async () => {
  const page = await boot({ initialStore: { skillLevels: { checked: ['天邪心法', '飛燕穿雲鞭'], levels: { 天邪心法: 166 } } } });
  try {
    const root = page.hosts()[0].shadowRoot;
    assert.ok(await waitFor(() => root.querySelector('.skill-levels').textContent === '天邪心法 166｜飛燕穿雲鞭 —'), root.querySelector('.skill-levels').textContent);
  } finally {
    page.close();
  }
});
