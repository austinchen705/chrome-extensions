const assert = require('node:assert/strict');
const { ui, boot, waitFor } = require('../../helpers/game-page');

const ENABLE = `以下是你目前使用中的特殊技能。
  內功 (force)        ： 天邪心法              有效等級：311
  輕功 (dodge)        ： 般若行步              有效等級：311
  鞭法 (whip)         ： 飛燕穿雲鞭            有效等級：357
`;
const SK = `你目前所學過的技能：(3)

ˇ般若行步 (banro-step)              - 初學乍練  18/   105 ( 29%)
ˇ天邪心法 (tian-xie)                - 出神入化 166/  5059 ( 16%)
ˇ飛燕穿雲鞭 (feiyan-whip)           - 登峰造極 200/  9000 ( 10%)
`;

ui('skill levels: enable and sk output fill the line under the stats, a level-up adds a level and an arrow, and it is saved', async () => {
  const page = await boot({ initialStore: { mainWeapon: '鞭' } });
  try {
    const root = page.hosts()[0].shadowRoot;
    const line = () => root.querySelector('.skill-levels');
    assert.ok(line(), 'the line exists');
    assert.equal(line().hidden, true, 'nothing read yet');
    assert.ok(root.querySelector('.stats + .skill-levels'), 'right under the stats block');
    page.output(`<span>${ENABLE}</span>`);
    page.output(`<span>${SK}</span>`);
    assert.ok(await waitFor(() => line().textContent === '天邪心法 166｜飛燕穿雲鞭 200｜般若行步 18'), line().textContent);
    assert.equal(line().hidden, false);
    page.output('<span>你的「飛燕穿雲鞭」進步了！\n</span>');
    assert.ok(await waitFor(() => line().textContent === '天邪心法 166｜飛燕穿雲鞭 201↑｜般若行步 18'), line().textContent);
    assert.ok(await waitFor(() => page.store.skillLevels?.levels?.飛燕穿雲鞭 === 201), 'saved');
  } finally {
    page.close();
  }
});

ui('skill levels: what was read before comes back after a reload', async () => {
  const page = await boot({ initialStore: { mainWeapon: '鞭', skillLevels: { enabled: [{ label: '內功', type: 'force', skill: '天邪心法' }, { label: '鞭法', type: 'whip', skill: '飛燕穿雲鞭' }], levels: { 天邪心法: 166 } } } });
  try {
    const root = page.hosts()[0].shadowRoot;
    assert.ok(await waitFor(() => root.querySelector('.skill-levels').textContent === '天邪心法 166｜飛燕穿雲鞭 —'), root.querySelector('.skill-levels').textContent);
  } finally {
    page.close();
  }
});
