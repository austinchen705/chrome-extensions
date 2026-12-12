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
  MOB_B,
  mobsIn,
  characterKey,
  chainPage,
  chainWorld,
  trialOf,
  typeIn,
  sortPage,
  sortScript,
  sortState,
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
  const page = await bootAs(MING, { 'mapHuntSettings@小明': own('fa'), 'mapHuntSettings@小華': own('fb'), 'mapHuntPicks@小華': { t: [MOB] } });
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
  const page = await bootAs('', { lastCharacter: MING, 'mapHuntSettings@小明': own('fa'), 'mapHuntPicks@小明': { t: [MOB] } });
  try {
    page.store.mapMonsters = mobsAt('c');
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: killAlias });
    click(page, '.hstart');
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
  const page = await bootAs(MING, { 'mapHuntSettings@小明': own('fa', { fightTimeoutSec: 600 }), 'mapHuntSettings@小華': own('fb'), 'mapHuntPicks@小華': { t: [MOB] } });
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

// ---- 巡怪勾選的怪、跨區路線、手動紀錄、不想打的怪（共用）、主要武器類型 ----

const MOB_ROW = { ...mobsIn(MOB, 'd'), ...mobsIn(MOB_B, 'c') };

ui('character: the ticked monsters are per character, so each one hunts only the rooms of its own ticks, and ticking in one tab does not touch the other', async () => {
  for (const [name, expected] of [[HUA, ['e', 'e', 'l']], [MING, ['e', 'e', 'e', 'l']]]) {
    const page = await bootAs(name, { 'mapHuntPicks@小明': { t: [MOB] }, 'mapHuntPicks@小華': { t: [MOB_B] }, 'mapHuntSettings@小明': REQUIRED, 'mapHuntSettings@小華': REQUIRED });
    try {
      page.store.mapMonsters = MOB_ROW;
      const game = world(page, { at: 'a' });
      click(page, '.hstart');
      assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 4000), huntText(page));
      assert.deepEqual(game.log, expected, `${name} hunts the room of its own tick`);
      if (name === HUA) {
        await pick(page, MOB);
        assert.deepEqual(JSON.parse(JSON.stringify(page.store[characterKey(page, 'mapHuntPicks')])), { t: [MOB_B, MOB] });
        assert.deepEqual(JSON.parse(JSON.stringify(page.store['mapHuntPicks@小明'])), { t: [MOB] }, 'the other character\'s ticks are untouched');
        assert.equal(page.store.mapHuntPicks, undefined, 'nothing is written under the shared key');
      }
    } finally {
      page.close();
    }
  }
});

ui('character: each character has its own cross-area route, and the trial walks the current character\'s', async () => {
  const page = await chainPage();
  try {
    page.store['mapHuntChain@小明'] = { areas: [{ area: 't', sortReturn: '' }, { area: 'u', sortReturn: '' }], moves: ['go-x'], back: 'go-w' };
    page.store['mapHuntChain@小華'] = { areas: [{ area: 't', sortReturn: '' }, { area: 'u', sortReturn: '' }], moves: ['go-u'], back: 'go-t' };
    // 已經有路線的角色就不是新角色，其他設定不會再從別處補，要自己有一份
    for (const who of ['小明', '小華']) { page.store['mapHuntSettings@' + who] = page.store.mapHuntSettings; page.store['mapHuntPicks@' + who] = page.store.mapHuntPicks; }
    const game = chainWorld(page, { move: { 'go-x': ['u', 'p'], 'go-w': ['t', 'a'], 'go-u': ['u', 'p'], 'go-t': ['t', 'a'] } });
    assert.equal((await page.ask({ type: 'HUNT_CHAIN_TRIAL' })).ok, true);
    assert.ok(await waitFor(() => /試跑完成/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['go-x', 'go-w']);
    setTitle(page, HUA);
    assert.ok(await waitFor(() => lastOf(page)() === HUA, 2000));
    game.log.length = 0;
    game.area = 't';
    game.at = 'a';
    assert.equal((await page.ask({ type: 'HUNT_CHAIN_TRIAL' })).ok, true);
    assert.ok(await waitFor(() => game.log.length === 2, 6000), game.log.join(','));
    assert.deepEqual(game.log, ['go-u', 'go-t']);
    await page.ask({ type: 'STOP' });
  } finally {
    page.close();
  }
});

ui('character: the cross-area trial refuses to start when the character name cannot be read', async () => {
  const page = await bootAs('', { lastCharacter: MING });
  try {
    page.store['mapHuntChain@小明'] = { areas: [{ area: 't', sortReturn: '' }, { area: 'u', sortReturn: '' }], moves: ['go-u'], back: 'go-t' };
    const game = chainWorld(page);
    const reply = await page.ask({ type: 'HUNT_CHAIN_TRIAL' });
    assert.equal(reply.ok, false);
    assert.match(reply.error, /讀不到角色名/);
    assert.deepEqual(game.log, []);
  } finally {
    page.close();
  }
});

ui('character: the manual record accumulates into the current character\'s profile only', async () => {
  const page = await bootAs(HUA);
  try {
    world(page, { at: 'a' });
    await sleep(100);
    click(page, '.hmanual');
    typeIn(page, 'e');
    await sleep(120);
    typeIn(page, 'k 1');
    page.output('<span>蒙古兵死了。\n</span>');
    await sleep(30);
    typeIn(page, 'e');
    await sleep(120);
    click(page, '.hmanual');
    assert.ok(await waitFor(() => page.store['mapHuntProfile@小華'], 1000), 'the segment was accumulated for the current character');
    assert.equal(JSON.parse(JSON.stringify(page.store['mapHuntProfile@小華'])).segments, 1);
    assert.equal(page.store['mapHuntProfile@小明'], undefined);
    assert.equal(page.store.mapHuntProfile, undefined);
  } finally {
    page.close();
  }
});

ui('character: the no-fight list stays shared, so another character opens a marked monster with the refusal command, and a new refusal is saved to the shared key', async () => {
  const page = await bootAs(HUA, { mapHuntNoFight: [MOB], 'mapHuntSettings@小華': { ...REQUIRED, fightCommand: 'fx', killCommand: 'kx' } });
  try {
    page.store.mapMonsters = mobsAt('c');
    const room = { lines: mobsLines(1) };
    const script = (command, { say: tell }) => {
      if (command === 'kx 1') { room.lines = []; tell('測試怪死了。'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: room }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', 'kx 1', 'gc']);
    assert.deepEqual(Object.keys(page.store).filter(key => key.startsWith('mapHuntNoFight')), ['mapHuntNoFight']);
  } finally {
    page.close();
  }
});

ui('character: the main weapon type is the current character\'s for sorting and for the character animation, and follows a change of character', async () => {
  const stored = { 'mainWeapon@小明': '劍', 'mainWeapon@小華': '拳套', characterAnimationEnabled: true };
  const animation = async name => {
    const page = await bootAs(name, stored);
    try {
      const box = await (async () => { assert.ok(await waitFor(() => page.w.document.getElementById('catworld-character-panel')?.shadowRoot?.querySelector('.cw-character select'), 3000)); return page.w.document.getElementById('catworld-character-panel').shadowRoot.querySelector('.cw-character'); })();
      assert.ok(await waitFor(() => box.querySelector('select').value === (name === MING ? '劍' : '拳套'), 2000), box.querySelector('select').value);
      setTitle(page, name === MING ? HUA : MING);
      assert.ok(await waitFor(() => box.querySelector('select').value === (name === MING ? '拳套' : '劍'), 3000), 'the weapon follows the new character');
    } finally {
      page.close();
    }
  };
  await animation(MING);
  await animation(HUA);
});

ui('character: sorting keeps the weapon type of the current character\'s main weapon', async () => {
  const page = await sortPage();
  try {
    setTitle(page, HUA);
    assert.ok(await waitFor(() => lastOf(page)() === HUA, 2000), 'the new character is noticed');
    page.store['mainWeapon@小明'] = '劍';
    page.store['mainWeapon@小華'] = '拳套';
    page.store.wornEquipment = { 小華: { 拳套類武器: [{ name: '舊拳套', primary: 10, attrs: [], needExp: null, readAt: 1 }] } };
    const state = sortState({ block: '此物名曰 ：牛皮拳套，拳套類武器\n    傷害力：30/30\n    佩帶條件：經驗 100\n' });
    world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: sortScript(page, state) });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.match(await huntLog(page), /整理 鑑定 1 件，主要武器 拳套；留下：牛皮拳套/);
  } finally {
    page.close();
  }
});

// ---- 狀態觸發、定時、隨機 ----

const panel = page => panelRoot(page);
const keyword = (pattern, commands) => ({ kind: 'keyword', enabled: true, pattern, commands, cooldown: 3 });
const groups = command => ({ practice: { rules: [keyword('口渴', [command])], delayMax: 0, requireNormal: false } });
const plain = value => JSON.parse(JSON.stringify(value));
const triggerOn = async (page, id) => (await page.ask({ type: 'STATUS' })).triggerGroups[id].on;

ui('character: each character\'s trigger rules fire their own commands, and a changed character stops them and then uses the new rules', async () => {
  const page = await bootAs(MING, { 'triggerGroupSettings@小明': groups('drink'), 'triggerGroupSettings@小華': groups('eat') });
  try {
    panel(page).querySelector('[data-group="practice"] .tstart').click();
    assert.ok(await waitFor(() => triggerOn(page, 'practice'), 1000));
    page.output('<span>你覺得口渴。</span>');
    assert.ok(await waitFor(() => page.sent.includes('drink'), 1000));
    setTitle(page, HUA);
    assert.ok(await waitFor(async () => !(await triggerOn(page, 'practice')), 3000), 'the group stopped when the character changed');
    panel(page).querySelector('[data-group="practice"] .tstart').click();
    assert.ok(await waitFor(() => triggerOn(page, 'practice'), 1000));
    page.output('<span>你覺得口渴。</span>');
    assert.ok(await waitFor(() => page.sent.includes('eat'), 1000), 'the new character\'s rule fires');
    assert.equal(page.sent.filter(command => command === 'drink').length, 1, 'the old character\'s rule does not fire again');
  } finally {
    page.close();
  }
});

ui('character: the timer and the random send follow the current character\'s settings', async () => {
  const timer = name => ({ fixedItems: [{ command: `fixed-${name}`, minSeconds: 1, maxSeconds: 1 }], randomItems: [{ command: `random-${name}`, minSeconds: 1, maxSeconds: 1 }], commandDelayMs: 0 });
  const page = await bootAs(MING, { 'settings@小明': timer('a'), 'settings@小華': timer('b') });
  try {
    panel(page).querySelector('.start').click();
    assert.ok(await waitFor(() => page.sent.includes('fixed-a'), 2000), page.sent.join(','));
    panel(page).querySelector('.rstart').click();
    assert.ok(await waitFor(() => page.sent.includes('random-a'), 2000), page.sent.join(','));
    setTitle(page, HUA);
    assert.ok(await waitFor(async () => !(await page.running()), 3000), 'the timer stopped when the character changed');
    page.sent.length = 0;
    panel(page).querySelector('.start').click();
    assert.ok(await waitFor(() => page.sent.includes('fixed-b'), 2000), page.sent.join(','));
    panel(page).querySelector('.rstart').click();
    assert.ok(await waitFor(() => page.sent.includes('random-b'), 2000), page.sent.join(','));
    await sleep(1200);
    assert.equal(page.sent.some(command => /-a$/.test(command)), false, `only the new character's commands are sent (${page.sent.join(',')})`);
  } finally {
    page.close();
  }
});

ui('character: starting a trigger group from the settings page saves the rules only for the current character', async () => {
  const page = await bootAs(HUA, { 'triggerGroupSettings@小明': groups('drink'), 'triggerGroupSettings@小華': groups('eat') });
  try {
    const reply = await page.ask({ type: 'START_TRIGGER', group: 'practice', config: groups('new').practice });
    assert.equal(reply.ok, true, JSON.stringify(reply));
    assert.ok(await waitFor(() => plain(page.store['triggerGroupSettings@小華']).practice.rules[0].commands[0] === 'new', 1000));
    assert.equal(plain(page.store['triggerGroupSettings@小明']).practice.rules[0].commands[0], 'drink', 'the other character is untouched');
    assert.equal(page.store.triggerGroupSettings, undefined, 'nothing is written under the shared key');
  } finally {
    page.close();
  }
});

ui('character: with only the old single-group triggerSettings saved, the first character gets it in the practice group', async () => {
  const page = await bootAs(MING, { triggerSettings: groups('drink').practice });
  try {
    panel(page).querySelector('[data-group="practice"] .tstart').click();
    assert.ok(await waitFor(() => triggerOn(page, 'practice'), 1000), 'practice starts from the old settings');
    page.output('<span>你覺得口渴。</span>');
    assert.ok(await waitFor(() => page.sent.includes('drink'), 1000));
    panel(page).querySelector('[data-group="combat"] .tstart').click();
    await sleep(100);
    assert.equal(await triggerOn(page, 'combat'), false, 'the combat group starts empty');
  } finally {
    page.close();
  }
});

ui('character: a start message that names another character than this tab is refused, writes nothing and starts nothing', async () => {
  const page = await bootAs(HUA, { lastCharacter: HUA, 'settings@小華': { fixedItems: [{ command: 'mine', minSeconds: 5, maxSeconds: 9 }] }, 'triggerGroupSettings@小華': groups('eat') });
  try {
    await sleep(100);
    const before = JSON.stringify(page.store);
    for (const message of [{ type: 'START', settings: START.settings }, { type: 'START_RANDOM', settings: START.settings }, { type: 'START_TRIGGER', group: 'practice', config: groups('new').practice }]) {
      const reply = await page.ask({ ...message, character: MING });
      assert.equal(reply.ok, false, message.type);
      assert.equal(reply.error, `設定頁選的是 ${MING}，這個分頁是 ${HUA}`, message.type);
    }
    assert.equal(await page.running(), false);
    assert.equal((await page.ask({ type: 'STATUS' })).randomRunning, false);
    assert.equal(await triggerOn(page, 'practice'), false);
    await sleep(100);
    assert.equal(JSON.stringify(page.store), before, 'nothing is written to the storage');
    assert.equal((await page.ask({ type: 'START', settings: START.settings, character: HUA })).ok, true, 'the same character starts');
    assert.equal((await page.ask({ type: 'START', settings: START.settings })).ok, true, 'a message without a character keeps working');
  } finally {
    page.close();
  }
});
