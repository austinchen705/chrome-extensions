// 設定依角色自動套用（遊戲頁）：分頁標題的角色名決定巡怪用哪一份設定；新角色複製最近用過的；讀不到角色名不能開始；同一分頁換角色全部停止。
// 共用底座在 tests/helpers/map-hunt-world.js，整個 content script 在 jsdom 裡跑；分頁標題預設是「小明 - 貓的世界」。
const test = require('node:test');
const assert = require('node:assert/strict');
const { ui, sleep, waitFor, START } = require('../../helpers/game-page');
const {
  SCALE,
  REQUIRED,
  boot,
  MOB,
  mobsAt,
  world,
  pick,
  huntText,
  click,
  hunting,
  mobsLines,
  panelRoot,
  setHuntFeature,
  huntLog,
  countOf,
} = require('../../helpers/map-hunt-world');

const MING = '小明';
const HUA = '小華';
const title = name => (name ? `${name} - 貓的世界` : '貓的世界');
const setTitle = (page, name) => { page.w.document.title = title(name); };
const own = (command, extra = {}) => ({ ...REQUIRED, fightCommand: command, ...extra });
// 在載入腳本之前就把標題設好（腳本啟動時就讀得到角色名），initialStore 是啟動前已經存在的儲存
const bootAs = (name, initialStore = {}) => boot({ scale: SCALE, initialStore, preload: `document.title = ${JSON.stringify(title(name))};` });
const lastOf = page => () => page.store.lastCharacter;

// 開打指令是各角色自己的別名（fa、fb、fs），假遊戲只認 fight／kill，所以這裡讓別名也打得死
const killAlias = (command, { say: tell }) => {
  if (!/^f[abs] 1$/.test(command)) return false;
  tell('測試怪死了。');
  return true;
};

const huntOnce = async page => {
  page.store.mapMonsters = mobsAt('c');
  const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: killAlias });
  await pick(page, MOB);
  click(page, '.hstart');
  return game;
};

ui('character: each character hunts with its own fight command, taken from the tab title', async () => {
  for (const [name, command] of [[MING, 'fa'], [HUA, 'fb']]) {
    const page = await bootAs(name, { 'mapHuntSettings@小明': own('fa'), 'mapHuntSettings@小華': own('fb') });
    try {
      const game = await huntOnce(page);
      assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
      assert.equal(countOf(game, `${command} 1`), 1, `${name} fights with ${command} (${game.log.join(',')})`);
      assert.equal(game.log.filter(item => /^f[ab] /.test(item)).length, 1, 'only that character\'s command is sent');
    } finally {
      page.close();
    }
  }
});

ui('character: the same tab after it changes character hunts with the new character\'s settings', async () => {
  const page = await bootAs(MING, { 'mapHuntSettings@小明': own('fa'), 'mapHuntSettings@小華': own('fb') });
  try {
    const looks = { c: { lines: mobsLines(1) } };
    page.store.mapMonsters = mobsAt('c');
    const game = world(page, { at: 'a', looks, script: killAlias });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    setTitle(page, HUA);
    assert.ok(await waitFor(() => lastOf(page)() === HUA, 2000), 'the new character is noticed');
    game.at = 'a';
    looks.c.lines = mobsLines(1);
    game.log.length = 0;
    click(page, '.hstart');
    assert.ok(await waitFor(() => game.log.includes('fb 1'), 6000), game.log.join(','));
    assert.equal(game.log.includes('fa 1'), false);
  } finally {
    page.close();
  }
});

ui('character: a character with no settings yet gets a copy of the most recently used character\'s, and the other character keeps its own', async () => {
  const page = await bootAs(HUA, { lastCharacter: MING, 'mapHuntSettings@小明': own('fa') });
  try {
    assert.ok(await waitFor(() => page.store['mapHuntSettings@小華'], 2000), 'the copy is written when the character is first seen');
    assert.deepEqual(page.store['mapHuntSettings@小華'], own('fa'));
    assert.deepEqual(page.store['mapHuntSettings@小明'], own('fa'));
    assert.equal(page.store.lastCharacter, HUA, 'the tab\'s character is now the most recently used');
    const game = await huntOnce(page);
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.equal(countOf(game, 'fa 1'), 1);
  } finally {
    page.close();
  }
});

ui('character: with no character recorded yet, the first one gets the shared settings from before the upgrade, which stay', async () => {
  const page = await bootAs(MING);
  try {
    page.store.mapHuntSettings = own('fs');
    const game = await huntOnce(page);
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.equal(countOf(game, 'fs 1'), 1, game.log.join(','));
    assert.deepEqual(page.store['mapHuntSettings@小明'], own('fs'));
    assert.deepEqual(page.store.mapHuntSettings, own('fs'), 'the shared value is not deleted');
  } finally {
    page.close();
  }
});

ui('character: the hunt log says which character started the hunt', async () => {
  const page = await bootAs(HUA, { 'mapHuntSettings@小華': own('fb') });
  try {
    await huntOnce(page);
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.match(await huntLog(page), /開始 角色 小華；怪/);
  } finally {
    page.close();
  }
});

ui('character: the hunt panel shows the current character, or that it cannot be read', async () => {
  const page = await bootAs(MING);
  try {
    setHuntFeature(page, true);
    const shown = () => panelRoot(page).querySelector('.hunt-char').textContent;
    assert.ok(await waitFor(() => shown() === '目前角色：小明', 2000), shown());
    setTitle(page, '');
    assert.ok(await waitFor(() => shown() === '目前角色：讀不到', 2000), shown());
  } finally {
    page.close();
  }
});

ui('character: with no character name readable, hunt, timer, random and both trigger groups refuse to start and say so', async () => {
  const page = await bootAs('', { lastCharacter: MING, 'mapHuntSettings@小明': own('fa') });
  try {
    const game = await huntOnce(page);
    assert.ok(await waitFor(() => /讀不到角色名/.test(huntText(page)), 2000), huntText(page));
    assert.ok(panelRoot(page).querySelector('.hunt-text').classList.contains('alert'), 'shown as an error');
    assert.equal(await hunting(page), false);
    for (const message of [{ type: 'START', settings: START.settings }, { type: 'START_RANDOM', settings: START.settings }, { type: 'START_TRIGGER', group: 'combat', config: {} }, { type: 'START_TRIGGER', group: 'practice', config: {} }]) {
      const reply = await page.ask(message);
      assert.equal(reply.ok, false, message.type);
      assert.match(reply.error, /讀不到角色名/, message.type);
    }
    const status = await page.ask({ type: 'STATUS' });
    assert.equal(status.running, false);
    assert.equal(status.randomRunning, false);
    assert.deepEqual(game.log, [], 'nothing was sent to the game');
  } finally {
    page.close();
  }
});

ui('character: when the tab changes character while things run, all of them stop with a notice, and pressing start again uses the new character', async () => {
  const page = await bootAs(MING, { 'mapHuntSettings@小明': own('fa', { fightTimeoutSec: 600 }), 'mapHuntSettings@小華': own('fb') });
  try {
    const flow = { hang: true };
    const looks = { c: { lines: mobsLines(1) } };
    page.store.mapMonsters = mobsAt('c');
    const script = (command, { say: tell }) => {
      if (!/^f[ab] 1$/.test(command)) return false;
      tell(flow.hang ? '你對著測試怪說道：請指教。' : '測試怪死了。');
      return true;
    };
    const game = world(page, { at: 'a', looks, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => game.log.includes('fa 1'), 4000), 'fighting');
    assert.equal((await page.ask({ type: 'START', settings: START.settings })).ok, true);
    assert.equal(await page.running(), true);
    setTitle(page, HUA);
    assert.ok(await waitFor(async () => !(await hunting(page)) && !(await page.running()), 3000), 'the hunt and the timer stopped');
    assert.match(huntText(page), /換角色了，已停止/);
    assert.equal((await page.ask({ type: 'STATUS' })).stopReason, '換角色了，已停止');
    flow.hang = false;
    game.at = 'a';
    looks.c.lines = mobsLines(1);
    game.log.length = 0;
    click(page, '.hstart');
    assert.ok(await waitFor(() => game.log.includes('fb 1'), 6000), game.log.join(','));
    assert.equal(game.log.includes('fa 1'), false);
    await sleep(50);
  } finally {
    page.close();
  }
});
