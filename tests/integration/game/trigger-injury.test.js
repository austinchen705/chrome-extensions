// 觸發的內傷條件（精內傷、氣內傷、神內傷）：讀遊戲狀態區 #max_gin、#max_kee、#max_sen 那格的傷勢百分比（100 是沒有內傷），只能用 ％。
// 純函式（trigger-engine.js 整理規則）與整個 content script 在 jsdom 裡實際觸發；需要 jsdom 的部分沒裝就跳過
const test = require('node:test');
const assert = require('node:assert/strict');
require('../../../catworld-auto-command/trigger-engine.js');

const E = globalThis.CatworldTriggerEngine;
const rule = extra => ({ kind: 'stat', enabled: true, stat: '氣內傷', op: 'le', value: 80, unit: 'abs', commands: ['eat pill'], cooldown: 1, buffer: 0, ...extra });

test('the three injury conditions are stats, and an injury rule is always in percent', () => {
  assert.ok(['精內傷', '氣內傷', '神內傷'].every(name => E.STATS[name]));
  const [normalized] = E.normalizeConfig({ rules: [rule()] }).rules;
  assert.equal(normalized.enabled, true);
  assert.equal(normalized.unit, 'pct', 'saved as a number, used as percent');
  assert.equal(E.normalizeConfig({ rules: [rule({ stat: '氣' })] }).rules[0].unit, 'abs', 'other stats keep their unit');
});

let JSDOM = null;
try {
  ({ JSDOM } = require('jsdom'));
} catch {
  // 沒裝 jsdom
}
const ui = JSDOM ? test : test.skip;
const gamePage = JSDOM ? require('../../helpers/game-page') : null;

ui('in the game page an injury rule fires when the injury percent drops to the line, and not above it', async () => {
  const { boot, waitFor, sleep } = gamePage;
  const page = await boot({ scale: 10 });
  try {
    page.w.document.body.insertAdjacentHTML('beforeend', '<div id="status">正常</div><span id="max_kee">95</span>');
    await page.ask({ type: 'START_TRIGGER', group: 'combat', config: { rules: [rule()], delayMax: 0, requireNormal: true } });
    await sleep(400);
    assert.equal(page.sent.length, 0, '95% is above the 80% line');
    page.w.document.getElementById('max_kee').textContent = '70';
    assert.ok(await waitFor(() => page.sent.includes('eat pill'), 3000), page.sent.join(','));
  } finally {
    page.close();
  }
});
