// 面板的「定時／隨機／Idle／觸發」摘要列：收合時隱藏原本那幾列，只留一列寫現在在跑什麼；狀態存在 panelUi.controlsCollapsed
const assert = require('node:assert/strict');
const { ui, boot, waitFor } = require('../../helpers/game-page');

const SCALE = 10;
const panel = page => page.hosts()[0].shadowRoot;
const rows = root => root.querySelector('.controls');
const settings = { fixedItems: [{ command: 'fx', minSeconds: 1, maxSeconds: 1 }], commandDelayMs: 0 };

ui('the summary row collapses the timer, random, idle and trigger rows, and keeps macro and hunt rows', async () => {
  const page = await boot({ scale: SCALE });
  try {
    const root = panel(page);
    const toggle = root.querySelector('.ctl-toggle');
    assert.equal(toggle.textContent, '▾', 'expanded by default');
    assert.equal(root.querySelector('.panel').classList.contains('controls-collapsed'), false);
    for (const selector of ['.timer-text', '.random-text', '.idle-text', '[data-group]']) assert.ok(rows(root).querySelector(selector), `${selector} lives inside the collapsible rows`);
    assert.equal(rows(root).querySelector('.macro-text'), null);
    assert.equal(rows(root).querySelector('.hunt-text'), null);
    toggle.click();
    assert.equal(toggle.textContent, '▸');
    assert.equal(root.querySelector('.panel').classList.contains('controls-collapsed'), true);
    assert.match(root.querySelector('style').textContent, /\.controls-collapsed\s+\.controls\s*\{\s*display:\s*none/);
    assert.ok(root.querySelector('.macro-text') && root.querySelector('.hunt-text'));
  } finally {
    page.close();
  }
});

ui('the summary text lists only what is running', async () => {
  const page = await boot({ scale: SCALE, initialStore: { autoReward: false } });
  try {
    const root = panel(page);
    const text = () => root.querySelector('.sum-text').textContent;
    assert.equal(text(), '都沒在跑');
    await page.ask({ type: 'START', settings });
    assert.ok(await waitFor(() => text() === '定時 執行中', 2500), text());
    await page.ask({ type: 'START_TRIGGER', group: 'combat', config: { rules: [{ kind: 'keyword', enabled: true, pattern: 'x', commands: ['y'], cooldown: 1 }], delayMax: 0, requireNormal: false } });
    assert.ok(await waitFor(() => text() === '定時、戰鬥 執行中', 2500), text());
    await page.ask({ type: 'STOP' });
    assert.ok(await waitFor(() => !text().startsWith('定時'), 2500), text());
  } finally {
    page.close();
  }
});

ui('a trigger alert colours the summary text red and the colour goes away when cleared', async () => {
  const page = await boot({ scale: SCALE });
  try {
    const root = panel(page);
    const sum = root.querySelector('.sum-text');
    assert.equal(sum.classList.contains('alert'), false);
    const rule = { kind: 'keyword', enabled: true, pattern: 'x', commands: ['@巨集 99'], cooldown: 1 };
    await page.ask({ type: 'START_TRIGGER', group: 'practice', config: { rules: [rule], delayMax: 0, requireNormal: false } });
    assert.ok(await waitFor(() => sum.classList.contains('alert'), 2500), 'unreadable @巨集 raises the trigger alert');
    await page.ask({ type: 'STOP_TRIGGER', group: 'practice' });
    assert.ok(await waitFor(() => !sum.classList.contains('alert'), 2500), 'the colour is cleared with the alert');
  } finally {
    page.close();
  }
});

ui('the collapsed state is saved in panelUi and restored after a reload', async () => {
  const page = await boot({ scale: SCALE });
  try {
    panel(page).querySelector('.ctl-toggle').click();
    assert.equal(page.store.panelUi.controlsCollapsed, true);
    assert.equal(page.store.panelUi.collapsed, false, 'the other panelUi fields are kept');
  } finally {
    page.close();
  }
  const again = await boot({ scale: SCALE, initialStore: { panelUi: { left: null, top: null, collapsed: false, controlsCollapsed: true } } });
  try {
    const root = panel(again);
    assert.ok(await waitFor(() => root.querySelector('.panel').classList.contains('controls-collapsed'), 1000), 'restored collapsed');
    assert.equal(root.querySelector('.ctl-toggle').textContent, '▸');
  } finally {
    again.close();
  }
});
