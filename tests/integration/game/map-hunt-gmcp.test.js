// 位置改用伺服器資料（GMCP room.location）：整個 content script 在 jsdom 裡跑，用 window.postMessage 送與 gmcp-tap.js 相同格式的訊息（docs/claude/gmcp-log.md「目前位置」）。
// 巡怪用共用的假遊戲（tests/helpers/map-hunt-world.js），蒐集與戶外紀錄用 map-collect.test.js 那種假地圖；DOM 的 anchor 故意指向別格，才分得出位置從哪來。
const test = require('node:test');
const assert = require('node:assert/strict');
const { ui, boot: bootPage, sleep, waitFor } = require('../../helpers/game-page');
const { SCALE, boot, MOB, mobsAt, world, huntText, click, huntLog, panelRoot, pickBoxes, openPicker, alerts } = require('../../helpers/map-hunt-world');

const SOURCE = 'catworld-auto-command/gmcp';
const gmcp = (page, type, data) => page.w.dispatchEvent(new page.w.MessageEvent('message', {
  data: { source: SOURCE, type, data: typeof data === 'string' ? data : JSON.stringify(data), t: Date.now() }, source: page.w,
}));
// gmcp-tap.js 對隱藏的類型（auto-login.* 等）送的格式：只有類型與長度
const redacted = (page, type) => page.w.dispatchEvent(new page.w.MessageEvent('message', {
  data: { source: SOURCE, type, redacted: true, length: 6, t: Date.now() }, source: page.w,
}));
const located = (page, code, instance = 0, map = 't') => gmcp(page, 'room.location', { map, code, instance, timestamp: 1 });
const hide = page => page.w.document.querySelectorAll('#map_wrapper a[id]').forEach(node => { node.getBoundingClientRect = () => ({ left: -1000, top: -1000, width: 20, height: 20, right: -980, bottom: -980 }); });

// 假遊戲的位置從伺服器來：每走成一步就送 room.location（走不成不送）；DOM 的 anchor 仍照 world 擺，blind 為 true 時整張地圖看不到
function gmcpWorld(page, { at = 'a', blind = true, ...options } = {}) {
  let last = at;
  const game = world(page, {
    at,
    ...options,
    script: (command, ctx) => {
      if (page.gmcpSilent !== true && ctx.game.at !== last) { last = ctx.game.at; located(page, last); }
      return options.script?.(command, ctx) ?? false;
    },
  });
  if (blind) hide(page);
  located(page, at);
  return game;
}
const picks = page => { page.store.mapHuntPicks = { t: [MOB] }; };

ui('gmcp: hunt follows room.location and finishes a round although the map window shows nothing at the anchor', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    picks(page);
    const game = gmcpWorld(page);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 4000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l']);
    assert.match(await huntLog(page), /定位：伺服器（GMCP）/);
  } finally { page.close(); }
});

ui('gmcp: the hunt works with the map area hidden (no visible area) because the area comes from room.location', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    picks(page);
    const game = gmcpWorld(page);
    page.w.document.getElementById('m-t').classList.add('invisible');
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 4000), huntText(page));
    assert.equal(game.at, 'c');
  } finally { page.close(); }
});

ui('gmcp: before any room.location arrives the map window is used, and the log says so', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const game = world(page, { at: 'a' });
    picks(page);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 4000), huntText(page));
    assert.equal(game.at, 'c');
    assert.match(await huntLog(page), /定位：地圖視窗/);
    assert.doesNotMatch(await huntLog(page), /定位：伺服器/);
  } finally { page.close(); }
});

ui('gmcp: with the switch off the map window decides even though room.location disagrees', async () => {
  const page = await boot({ scale: SCALE, initialStore: { gmcpLocation: false } });
  try {
    page.store.mapMonsters = mobsAt('c');
    picks(page);
    const game = world(page, { at: 'a' });
    located(page, 'z'); // 伺服器說在別的房間；開關關著不該理它
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 4000), huntText(page));
    assert.equal(game.at, 'c');
    assert.match(await huntLog(page), /定位：地圖視窗/);
  } finally { page.close(); }
});

ui('gmcp: a new connection (auto-login.username) goes back to the map window until the first room.location arrives, and the hunt log records the drop once', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('d');
    picks(page);
    // 走到 b 之後模擬重連：送隱藏的 auto-login.username，之後不再送 room.location，巡怪靠地圖視窗走完
    const game = gmcpWorld(page, {
      blind: false,
      script: (command, ctx) => {
        if (command === 'e' && ctx.game.at === 'b' && page.gmcpSilent !== true) { page.gmcpSilent = true; redacted(page, 'auto-login.username'); }
        return false;
      },
    });
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 5000), huntText(page));
    assert.equal(game.at, 'd');
    const lines = (await huntLog(page)).split('\n').filter(line => /定位/.test(line));
    assert.equal(lines.length, 2, lines.join('\n'));
    assert.match(lines[0], /定位：伺服器（GMCP）$/);
    assert.match(lines[1], /不再啟用，改看地圖視窗（這次連線還沒收到 room\.location）/);
  } finally { page.close(); }
});

ui('gmcp: the real login order (room.location, map.update, char.id in one batch) keeps GMCP active, char.id resets nothing', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    picks(page);
    redacted(page, 'auto-login.username');
    redacted(page, 'auto-login.password');
    const game = gmcpWorld(page); // 內含登入後的第一筆 room.location
    gmcp(page, 'map.update', { map: 't' });
    gmcp(page, 'char.id', 'mukoda');
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 4000), huntText(page));
    assert.equal(game.at, 'c');
    const log = await huntLog(page);
    assert.match(log, /定位：伺服器（GMCP）/);
    assert.doesNotMatch(log, /定位：地圖視窗|不再啟用/);
  } finally { page.close(); }
});

ui('gmcp: turning the switch off in the middle of a hunt is logged as a drop back to the map window', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('d');
    picks(page);
    const game = gmcpWorld(page, {
      blind: false,
      script: (command, ctx) => {
        if (command === 'e' && ctx.game.at === 'b') page.changeListeners.forEach(listener => listener({ gmcpLocation: { newValue: false } }, 'local'));
        return false;
      },
    });
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 5000), huntText(page));
    assert.equal(game.at, 'd');
    assert.match(await huntLog(page), /不再啟用，改看地圖視窗（設定頁關掉了「使用伺服器資料」）/);
  } finally { page.close(); }
});

ui('gmcp: a non-zero instance is logged once per connection and value', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('b');
    picks(page);
    gmcpWorld(page, { blind: false });
    located(page, 'a', 2);
    click(page, '.hstart');
    await sleep(100);
    located(page, 'a', 2); // 同一連線同一個值
    await sleep(100);
    located(page, 'a', 3);
    await sleep(100);
    redacted(page, 'auto-login.username');
    located(page, 'a', 2); // 新的連線，同樣的值再記一次
    assert.ok(await waitFor(async () => ((await huntLog(page)).match(/instance 是/g) ?? []).length === 3, 4000), await huntLog(page));
    const log = await huntLog(page);
    assert.equal((log.match(/instance 是 2/g) ?? []).length, 2);
    assert.equal((log.match(/instance 是 3/g) ?? []).length, 1);
  } finally { page.close(); }
});

// 蒐集、戶外、可 ride：假地圖 anchor 指向 wudon/2i，伺服器說在 wudon/2h
const MAP = `<div id="map_table"><span id="map_header">地圖 (<span data-default-grid="□">武當派</span>)</span><div id="map_wrapper">
<div id="m-wudon"><a id="m-wudon-2h">□</a><a id="m-wudon-2i">□</a></div></div><div id="map_anchor"></div></div>`;
const rect = (left, top) => ({ left, top, right: left + 30, bottom: top + 30, width: 30, height: 30 });
function setup(page) {
  const doc = page.w.document;
  doc.body.insertAdjacentHTML('beforeend', MAP);
  const at = { 'm-wudon-2h': rect(0, 0), 'm-wudon-2i': rect(30, 0) };
  Object.entries(at).forEach(([id, r]) => { doc.getElementById(id).getBoundingClientRect = () => r; });
  doc.getElementById('map_anchor').getBoundingClientRect = () => rect(30, 0);
}
const saved = async (page, key) => (await page.w.chrome.storage.local.get(key))[key];
const typeIn = (page, text) => {
  const input = page.w.document.getElementById('input');
  input.value = text;
  input.form.requestSubmit();
};

ui('gmcp: monster collection and the manual outdoor record use the room the server gave, not the one under the anchor', async () => {
  const page = await bootPage({ scale: 10 });
  try {
    setup(page);
    gmcp(page, 'room.location', { map: 'wudon', code: '2h', instance: 0, timestamp: 1 });
    page.output('<span>※地痞(dipi)</span>');
    assert.ok(await waitFor(async () => (await saved(page, 'mapMonsters'))?.['wudon/2h'], 2000));
    assert.equal((await saved(page, 'mapMonsters'))['wudon/2i'], undefined);
    assert.equal((await saved(page, 'mapMonsters'))['wudon/2h'].areaName, '武當派', 'area name still comes from the map header when map.data has no title');

    gmcp(page, 'map.data', { name: 'wudon', title: '武當山', map: [[]] });
    typeIn(page, 'l');
    page.output(`<span>${require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', 'fixtures', 'scholar', 'look-outdoor-plaza-clear.txt'), 'utf8')}\n</span>`);
    assert.ok(await waitFor(async () => (await saved(page, 'mapOutdoor'))?.['wudon/2h']?.outdoor === true, 3000), JSON.stringify(await saved(page, 'mapOutdoor')));
    assert.equal((await saved(page, 'mapOutdoor'))['wudon/2i'], undefined);

    gmcp(page, 'room.location', { map: 'wudon', code: '2i', instance: 0, timestamp: 2 });
    page.output('<span>※高手(gaoshou)</span>');
    assert.ok(await waitFor(async () => (await saved(page, 'mapMonsters'))?.['wudon/2i'], 2000));
    assert.equal((await saved(page, 'mapMonsters'))['wudon/2i'].areaName, '武當山', 'map.data title wins when it is known');
  } finally { page.close(); }
});

ui('gmcp: the ride-cell button records the server room, and after auto-login.username (new connection) it falls back to the anchor', async () => {
  const page = await bootPage({ scale: 10 });
  try {
    setup(page);
    const root = page.hosts()[0].shadowRoot;
    gmcp(page, 'room.location', { map: 'wudon', code: '2h', instance: 0, timestamp: 1 });
    root.querySelector('.hride').click();
    assert.ok(await waitFor(() => page.store.mapHuntRideRooms?.wudon?.includes('wudon/2h'), 2000), JSON.stringify(page.store.mapHuntRideRooms));
    redacted(page, 'auto-login.username');
    root.querySelector('.hride').click();
    assert.ok(await waitFor(() => page.store.mapHuntRideRooms?.wudon?.includes('wudon/2i'), 2000), JSON.stringify(page.store.mapHuntRideRooms));
  } finally { page.close(); }
});

ui('gmcp: room.location is kept even when the GMCP log switch is off, and the log stays empty', async () => {
  const page = await bootPage({ scale: 10 });
  try {
    setup(page);
    gmcp(page, 'room.location', { map: 'wudon', code: '2h', instance: 0, timestamp: 1 });
    assert.equal(page.w.CatworldMapCollect.currentRoom(page.w.document).key, 'wudon/2h');
    await sleep(300);
    assert.equal('gmcpLog' in page.store, false);
  } finally { page.close(); }
});

// 走一步沒換房間的等待：測試底座把計時器縮小 SCALE 倍，所以 GMCP 的 2 秒是約 100 ms、地圖視窗的 5 秒是約 250 ms
// 假遊戲的 moves 是空的（e 走不動、人留在 a、不送 room.location），記下每個 e 送出的時間
async function stuckSteps(page, setupWorld) {
  const sent = [];
  page.store.mapMonsters = mobsAt('b');
  picks(page);
  setupWorld(command => { if (command === 'e') sent.push(Date.now()); return false; });
  click(page, '.hstart');
  assert.ok(await waitFor(async () => /走不過去/.test(await huntLog(page)), 6000), await huntLog(page));
  return { sent, log: await huntLog(page) };
}

ui('gmcp: a stuck step is sent again after about 2 s and given up after about 4 s, while the map window keeps the 5 s wait', async () => {
  const gap = async setupWorld => {
    const page = await boot({ scale: SCALE });
    try {
      const { sent, log } = await stuckSteps(page, setupWorld(page));
      assert.equal(sent.length, 2, 'sent once and resent once');
      assert.match(log, /重送 e 沒走成/);
      return { gap: sent[1] - sent[0], log };
    } finally { page.close(); }
  };
  const server = await gap(page => script => gmcpWorld(page, { moves: {}, script }));
  assert.match(server.log, /定位：伺服器（GMCP）/);
  const map = await gap(page => script => world(page, { at: 'a', moves: {}, script }));
  assert.match(map.log, /定位：地圖視窗/);
  // 計時器縮小 SCALE 倍：伺服器約 100 ms、地圖視窗約 250 ms；機器忙時兩邊一起變慢，比相對大小才不會偶發失敗
  assert.ok(server.gap * 1.5 < map.gap, `server ${server.gap} ms, map ${map.gap} ms`);
});

ui('without gmcp a hidden map area leaves the hunt unable to read its room and it stops', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    picks(page);
    world(page, { at: 'a' });
    page.w.document.getElementById('m-t').classList.add('invisible');
    click(page, '.hstart');
    await sleep(300);
    assert.doesNotMatch(huntText(page), /巡完了/);
  } finally { page.close(); }
});

// ---- 「選怪」清單與「有玩家就延後」讀伺服器的資料（map.sync、map.update、char.id）----
const MOB_LINE = `${MOB} 在這裡`;
const sync = (page, players, name = 't') => gmcp(page, 'map.sync', { players, name });
const update = (page, code, players, name = 't') => gmcp(page, 'map.update', { players, name, code });
const own = (page, id = 'me') => gmcp(page, 'char.id', id); // 真實的 char.id 是裸字串，不是 JSON

ui('gmcp: the picking list uses the area the server gave, so it works with the map window hidden', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    world(page, { at: 'a' });
    page.w.document.getElementById('m-t').classList.add('invisible');
    located(page, 'a');
    await openPicker(page, MOB);
  } finally { page.close(); }
});

ui('without gmcp a hidden map window leaves the picking list with the no-area message', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    world(page, { at: 'a' });
    page.w.document.getElementById('m-t').classList.add('invisible');
    click(page, '.hpick');
    assert.ok(await waitFor(() => /讀不到目前的區域/.test(panelRoot(page).querySelector('.hunt-pick-list').textContent), 2000));
    assert.equal(pickBoxes(page).length, 0);
  } finally { page.close(); }
});

// 地圖視窗看不到、位置與玩家都從伺服器來；d 是目標，b 是另一個目標（沒人）
const playersWorld = (page, extra = {}) => {
  page.store.mapMonsters = mobsAt('b', 'd');
  picks(page);
  return gmcpWorld(page, { looks: { b: { lines: [MOB_LINE] }, d: { lines: [MOB_LINE] } }, ...extra });
};

ui('gmcp: map.sync players in a target room defer it and the hunt log says so, with the map window hidden', async () => {
  const page = await boot({ scale: SCALE });
  try {
    const game = playersWorld(page);
    sync(page, { d: ['mahaha'], zz: ['x'] });
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 5000), huntText(page));
    assert.ok(!game.log.includes('gc') || game.at !== 'd', huntText(page));
    const log = await huntLog(page);
    assert.match(log, /t\/d 延後 地圖顯示有玩家 mahaha，這一輪最後再看/);
    assert.match(log, /t\/d 略過 地圖顯示有玩家 mahaha/);
  } finally { page.close(); }
});

ui('gmcp: map.update with an empty list clears the room, so it is not deferred', async () => {
  const page = await boot({ scale: SCALE });
  try {
    playersWorld(page);
    sync(page, { d: ['mahaha'] });
    update(page, 'd', []);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 5000), huntText(page));
    assert.doesNotMatch(await huntLog(page), /地圖顯示有玩家/);
  } finally { page.close(); }
});

ui('gmcp: map.update with players sets that room, and the own char.id is not counted as another player', async () => {
  const page = await boot({ scale: SCALE });
  try {
    playersWorld(page);
    sync(page, {});
    own(page, 'me');
    update(page, 'd', ['me']);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 5000), huntText(page));
    assert.doesNotMatch(await huntLog(page), /地圖顯示有玩家/);
  } finally { page.close(); }
});

ui('gmcp: players from map.update on top of an empty map.sync, and a snapshot of another area are treated correctly', async () => {
  const page = await boot({ scale: SCALE });
  try {
    playersWorld(page);
    sync(page, { b: ['someone'] }, 'other'); // 別的區域的人不影響這一區；這一區還沒有表，退回地圖視窗（沒有玩家）
    sync(page, {});
    update(page, 'd', ['me', 'mahaha']);
    own(page, 'me');
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 5000), huntText(page));
    const log = await huntLog(page);
    assert.match(log, /t\/d 延後 地圖顯示有玩家 mahaha，/);
    assert.doesNotMatch(log, /someone/);
  } finally { page.close(); }
});

ui('gmcp: a new connection (auto-login.username) drops the player tables and the map window decides again', async () => {
  const page = await boot({ scale: SCALE });
  try {
    playersWorld(page);
    sync(page, { d: ['mahaha'] });
    redacted(page, 'auto-login.username');
    located(page, 'a');
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 5000), huntText(page));
    assert.doesNotMatch(await huntLog(page), /地圖顯示有玩家/);
  } finally { page.close(); }
});

// 真實順序：進一區時 map.update（自己的房間）比 map.sync 早到，甚至比 room.location 早；重新進入已去過的區，舊表不能沿用
ui('gmcp: on entering an area a map.update before map.sync makes no table, so the map window decides until the map.sync arrives', async () => {
  const page = await boot({ scale: SCALE });
  try {
    const { markPlayers } = require('../../helpers/map-hunt-world');
    playersWorld(page);
    located(page, 'x', 0, 'other');
    update(page, 'a', ['me']); // 自己的房間，比 room.location 與 map.sync 早到
    located(page, 'a');
    markPlayers(page, 'd', 'domguy');
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 5000), huntText(page));
    assert.match(await huntLog(page), /t\/d 延後 地圖顯示有玩家 domguy，/);
  } finally { page.close(); }
});

ui('gmcp: the real entering order (map.update, room.location, map.sync with another player) defers the target room', async () => {
  const page = await boot({ scale: SCALE });
  try {
    playersWorld(page);
    located(page, 'x', 0, 'other');
    update(page, 'a', ['me']);
    located(page, 'a');
    sync(page, { a: ['me'], d: ['mahaha'] });
    own(page, 'me');
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 5000), huntText(page));
    assert.match(await huntLog(page), /t\/d 延後 地圖顯示有玩家 mahaha，/);
  } finally { page.close(); }
});

ui('gmcp: re-entering an area drops its old player table until a new map.sync arrives', async () => {
  const page = await boot({ scale: SCALE });
  try {
    playersWorld(page);
    sync(page, { d: ['mahaha'] });
    located(page, 'x', 0, 'other');
    located(page, 'a'); // 回到 t：舊表作廢，新的 map.sync 還沒到，改看地圖視窗（沒有玩家）
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 5000), huntText(page));
    assert.doesNotMatch(await huntLog(page), /地圖顯示有玩家/);
  } finally { page.close(); }
});

// 擋路的大石頭：走到 b 印出「大石塊」，觸發規則送幾次 move stone out 再 e；石頭沒移開前往 e 走不過去。
// 觸發規則還在送的時候，巡怪不送下一步、走不過去的計時也不算，等觸發做完再接著走
ui('hunt: while a trigger is still sending (moving a blocking stone), the hunt waits instead of giving up on the step', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    picks(page);
    let stones = 0;
    let arrived = false; // 已經站在 b（走進 b 的那個 e 不算被擋）
    const game = gmcpWorld(page, {
      at: 'a',
      moves: { a: { e: 'b' }, b: { w: 'a' }, c: { w: 'b' } },
      arrivals: { b: { lines: ['    前方有許多大石塊(stone) 擋在路中央。'] } },
      looks: { c: { lines: [MOB_LINE] } },
      script: (command, { game: g, say: tell }) => {
        if (command === 'move stone out') { stones += 1; tell('你用力推動大石頭。'); return true; }
        if (command === 'e' && g.at === 'b' && arrived) {
          if (stones >= 5) { g.at = 'c'; located(page, 'c'); page.output('<span>測試房間 - \n    這裡是房間。\n    這裡明顯的出口是 west。\n  ※測試怪(test mob) [fight][kill]\n</span>'); } else tell('大石塊擋住了你的去路。');
          return true;
        }
        arrived = g.at === 'b';
        return false;
      },
    });
    await page.ask({ type: 'START_TRIGGER', group: 'practice', config: { rules: [{ kind: 'keyword', enabled: true, pattern: '大石塊(stone)', commands: ['move stone out', 'move stone out', 'move stone out', 'move stone out', 'move stone out', 'e'], cooldown: 30 }], delayMax: 0, requireNormal: false } });
    click(page, '.hstart');
    assert.ok(await waitFor(() => game.log.includes('fight 1'), 20000), `${game.log.join('|')} ${huntText(page)}`);
    assert.doesNotMatch(await huntLog(page), /走不過去/);
  } finally {
    page.close();
  }
});

// 移開石頭前出口裡沒有往前的方向（只有 west）：路線要往 e，巡怪改成試出口；觸發規則在送的時候先不試、不算逾時，
// 觸發送 @等待 再 e 把人帶到 c，就從 c 接著做（不是「試不出路」）
ui('hunt: the blocked way is missing from the exits; while the trigger (with an @等待) moves the stone, the exit trial waits instead of giving up', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntExits = { 't/b': { exits: ['w'], to: { w: 't/a' } } };
    picks(page);
    let stones = 0;
    let arrived = false;
    const game = gmcpWorld(page, {
      at: 'a',
      moves: { a: { e: 'b' }, b: { w: 'a' }, c: { w: 'b' } },
      arrivals: { b: { exits: 'west', lines: ['    前方有許多大石塊(stone) 擋在路中央。'] } },
      looks: { b: { exits: 'west' }, c: { exits: 'west', lines: [MOB_LINE] } },
      script: (command, { game: g, say: tell }) => {
        if (command === 'move stone out') { stones += 1; tell('你用力推動大石頭。'); return true; }
        if (command === 'e' && g.at === 'b' && arrived) {
          if (stones >= 2) { g.at = 'c'; located(page, 'c'); page.output('<span>測試房間 - \n    這裡是房間。\n    這裡明顯的出口是 west。\n  ※測試怪(test mob) [fight][kill]\n</span>'); } else tell('大石塊擋住了你的去路。');
          return true;
        }
        arrived = g.at === 'b';
        return false;
      },
    });
    await page.ask({ type: 'START_TRIGGER', group: 'practice', config: { rules: [{ kind: 'keyword', enabled: true, pattern: '大石塊(stone)', commands: ['move stone out;move stone out;@等待 3;e'], cooldown: 30 }], delayMax: 0, requireNormal: false } });
    click(page, '.hstart');
    assert.ok(await waitFor(() => game.log.includes('fight 1'), 20000), `${game.log.join('|')} ${huntText(page)}`);
    assert.doesNotMatch(await huntLog(page), /試不出路/);
    const fought = game.log.indexOf('fight 1');
    assert.deepEqual(game.log.slice(0, fought).filter(command => command === 'w'), [], `it waits at b instead of trying other exits: ${game.log.join('|')}`);
  } finally {
    page.close();
  }
});

// 觸發規則命中後先隨機延遲才送（延遲中佇列還是空的）：巡怪也要等，不能在延遲期間判定走不過去
ui('hunt: while a matched trigger is still in its random delay, the hunt waits instead of giving up on the step', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.w.Math.random = () => 0.99; // 觸發的延遲取到接近上限
    page.store.mapMonsters = mobsAt('c');
    picks(page);
    let stones = 0;
    let arrived = false; // 已經站在 b（走進 b 的那個 e 不算被擋）
    const game = gmcpWorld(page, {
      at: 'a',
      moves: { a: { e: 'b' }, b: { w: 'a' }, c: { w: 'b' } },
      arrivals: { b: { lines: ['    前方有許多大石塊(stone) 擋在路中央。'] } },
      looks: { c: { lines: [MOB_LINE] } },
      script: (command, { game: g, say: tell }) => {
        if (command === 'move stone out') { stones += 1; tell('你用力推動大石頭。'); return true; }
        if (command === 'e' && g.at === 'b' && arrived) {
          if (stones >= 5) { g.at = 'c'; located(page, 'c'); page.output('<span>測試房間 - \n    這裡是房間。\n    這裡明顯的出口是 west。\n  ※測試怪(test mob) [fight][kill]\n</span>'); } else tell('大石塊擋住了你的去路。');
          return true;
        }
        arrived = g.at === 'b';
        return false;
      },
    });
    await page.ask({ type: 'START_TRIGGER', group: 'practice', config: { rules: [{ kind: 'keyword', enabled: true, pattern: '大石塊(stone)', commands: ['move stone out', 'move stone out', 'move stone out', 'move stone out', 'move stone out', 'e'], cooldown: 30 }], delayMax: 4, requireNormal: false } });
    click(page, '.hstart');
    assert.ok(await waitFor(() => game.log.includes('fight 1'), 20000), `${game.log.join('|')} ${huntText(page)}`);
    assert.doesNotMatch(await huntLog(page), /走不過去/);
  } finally {
    page.close();
  }
});

// 單行道：c→d 走得過去、d 往回走不了（石頭擋住回不來）。先打近的 d，從 d 要回 a 打時，往回那一步重送一次還是不行，
// 走過的 c 那一頭就記成這次巡怪走不通，a 判定走不到、這一輪結束；不算連續略過，不停止、不警報
ui('hunt: a one-way passage (no way back after crossing) marks the way back as blocked for this hunt and ends the round instead of stopping with an alert', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('a', 'd');
    picks(page);
    const game = gmcpWorld(page, { at: 'c', moves: { a: { e: 'b' }, b: { w: 'a', e: 'c' }, c: { w: 'b', e: 'd' }, d: {} } });
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 20000), `${game.log.join('|')} ${huntText(page)}`);
    const log = await huntLog(page);
    assert.equal(game.log[0], 'e', `it crossed to d first: ${game.log.join('|')}`);
    assert.equal(game.log.filter(command => command === 'w').length, 2, `the way back is sent, retried once, then given up: ${game.log.join('|')} ${log}`);
    assert.match(log, /走不通.*w 走不過去/);
    assert.match(log, /t\/a.*略過.*走不到/);
    assert.doesNotMatch(log, /連續 3 次走不到/);
    assert.equal(alerts(page).length, 0);
  } finally {
    page.close();
  }
});

// 觸發規則把人帶走：從 b 往 e 走（要到 d 打），一到 c 印出大石塊，觸發馬上接手、移開石頭再 e 把人帶到 d；巡怪在觸發做完才看到人在 d。
// 真的是從 c 走進 d（單行道記 c>d），b 送的 e 到的不是 d，不能記成「b 往 e 是 d」
ui('hunt: a step that the trigger carries on past the next room learns no edge from the room it was sent in', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('d');
    picks(page);
    page.store.mapHuntSettings = { ...page.store.mapHuntSettings, learnExits: 'on' };
    let stones = 0;
    let atC = false; // 已經站在 c（走進 c 的那個 e 不算被擋）
    const game = gmcpWorld(page, {
      at: 'b',
      moves: { a: { e: 'b' }, b: { w: 'a', e: 'c' }, c: { w: 'b' }, d: {} },
      arrivals: { c: { lines: ['    前方有許多大石塊(stone) 擋在路中央。'] } },
      looks: { d: { lines: [MOB_LINE] } },
      script: (command, { game: g, say: tell }) => {
        if (command === 'move stone out') { stones += 1; tell('你用力推動大石頭。'); return true; }
        if (command === 'e' && g.at === 'c' && atC) {
          if (stones >= 2) { g.at = 'd'; located(page, 'd'); page.output('<span>測試房間 - \n    這裡是房間。\n    這裡明顯的出口是 west。\n  ※測試怪(test mob) [fight][kill]\n</span>'); } else tell('大石塊擋住了你的去路。');
          return true;
        }
        atC = g.at === 'c';
        return false;
      },
    });
    await page.ask({ type: 'START_TRIGGER', group: 'practice', config: { rules: [{ kind: 'keyword', enabled: true, pattern: '大石塊(stone)', commands: ['move stone out', 'move stone out', 'e'], cooldown: 30 }], delayMax: 0, requireNormal: false } });
    click(page, '.hstart');
    assert.ok(await waitFor(() => game.log.includes('fight 1'), 20000), `${game.log.join('|')} ${huntText(page)} ${await huntLog(page)}`);
    const log = await huntLog(page);
    assert.match(log, /t\/d 走到 不是預期的 t\/c/, `the hunt only saw d after the trigger: ${log}`);
    assert.notEqual(page.store.mapHuntExits?.['t/b']?.to?.e, 't/d', JSON.stringify(page.store.mapHuntExits));
  } finally {
    page.close();
  }
});

// 觸發規則在巡怪沒走路時把人帶過單行道：一開始站在 b，l 印出大石塊，觸發移開石頭再 e 把人帶到 c（c 回不去）。
// 從 c 要回 a 時，往回那一步記成走不通、這一輪結束，不是連續略過
ui('hunt: a one-way passage crossed by a trigger while the hunt was not walking is still known as one-way on the way back', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('a', 'b', 'c'); // b 也是目標：一開始就在 b 看房間（l），觸發在這時接手
    picks(page);
    let stones = 0;
    const game = gmcpWorld(page, {
      at: 'b',
      moves: { a: { e: 'b' }, b: { w: 'a' }, c: {} },
      looks: { b: { lines: ['    前方有許多大石塊(stone) 擋在路中央。'] } },
      script: (command, { game: g, say: tell }) => {
        if (command === 'move stone out') { stones += 1; tell('你用力推動大石頭。'); return true; }
        if (command === 'e' && g.at === 'b') {
          if (stones >= 2) { g.at = 'c'; located(page, 'c'); page.output('<span>測試房間 - \n    這裡是房間。\n    這裡明顯的出口是 east。\n  ※測試怪(test mob) [fight][kill]\n</span>'); } else tell('大石塊擋住了你的去路。');
          return true;
        }
        return false;
      },
    });
    await page.ask({ type: 'START_TRIGGER', group: 'practice', config: { rules: [{ kind: 'keyword', enabled: true, pattern: '大石塊(stone)', commands: ['move stone out', 'move stone out', 'e'], cooldown: 30 }], delayMax: 0, requireNormal: false } });
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了|已停止/.test(huntText(page)), 30000), `${game.log.join('|')} ${huntText(page)}`);
    const log = await huntLog(page);
    assert.match(log, /走不通.*w 走不過去/, log);
    assert.doesNotMatch(log, /連續 3 次走不到/);
  } finally {
    page.close();
  }
});
