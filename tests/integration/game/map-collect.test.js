// 地圖怪物蒐集：進房間時遊戲印的怪物行，記給「蓋住 #map_anchor 中心點的房間」，只增不減。jsdom 算不出排版，
// 所以房間與 anchor 的位置用假的 getBoundingClientRect 擺。需要 jsdom
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ui, boot, waitFor } = require('../../helpers/game-page');

const load = name => fs.readFileSync(path.join(__dirname, '..', '..', '..', 'catworld-auto-command', name), 'utf8');
const MAP = `<div id="map_table"><span id="map_header">地圖 (<span data-default-grid="□">武當派</span>)</span><div id="map_wrapper">
<div id="m-wudon"><a id="m-wudon-2h">□</a><a id="m-wudon-2i">□</a></div>
<div class="invisible" id="m-godforest"><a id="m-godforest-w6">□</a></div></div><div id="map_anchor"></div></div>`;
const rect = (left, top) => ({ left, top, right: left + 30, bottom: top + 30, width: 30, height: 30 });

// 2h 在 x=0、2i 在 x=30；隱藏區域 godforest 的 w6 也擺在 2i 的位置；anchor 預設在 x=30（中心 45,15 蓋在 2i）
function setup(page, anchorLeft = 30) {
  const doc = page.w.document;
  doc.body.insertAdjacentHTML('beforeend', MAP);
  const at = { 'm-wudon-2h': rect(0, 0), 'm-wudon-2i': rect(30, 0), 'm-godforest-w6': rect(30, 0) };
  Object.entries(at).forEach(([id, r]) => { doc.getElementById(id).getBoundingClientRect = () => r; });
  doc.getElementById('map_anchor').getBoundingClientRect = () => rect(anchorLeft, 0);
}
const saved = async page => (await page.w.chrome.storage.local.get('mapMonsters')).mapMonsters;

ui('currentRoom is the visible room under the anchor center, or null', async () => {
  const page = await boot();
  try {
    setup(page);
    const spot = page.w.CatworldMapCollect.currentRoom(page.w.document);
    assert.equal(spot.key, 'wudon/2i', 'the hidden godforest room at the same spot is ignored');
    assert.equal(spot.areaName, '武當派');
    page.w.document.getElementById('map_anchor').getBoundingClientRect = () => rect(500, 500);
    assert.equal(page.w.CatworldMapCollect.currentRoom(page.w.document), null);
  } finally {
    page.close();
  }
});

ui('merge only adds: monsters are unioned and nothing new means no write', async () => {
  const page = await boot();
  try {
    const { merge } = page.w.CatworldMapCollect;
    const spot = { key: 'wudon/2i', area: 'wudon', room: '2i', areaName: '武當派' };
    const first = merge({}, spot, ['地痞(dipi)'], 1);
    assert.equal(first.changed, true);
    assert.equal(merge(first.store, spot, ['地痞(dipi)'], 2).changed, false);
    const more = merge(first.store, { ...spot, areaName: '' }, ['流氓(liumang)'], 3);
    assert.equal(more.store['wudon/2i'].mobs.join(), '地痞(dipi),流氓(liumang)');
    assert.equal(more.store['wudon/2i'].areaName, '武當派', 'a missing area name keeps the old one');
  } finally {
    page.close();
  }
});

ui('monster lines printed in a room are saved for the room under the anchor', async () => {
  const page = await boot({ scale: 10 });
  try {
    setup(page);
    page.output('<span>※</span><span>地痞(dipi)</span> <span>&lt;戰鬥中&gt;</span>\n<span>※</span><span>流氓(liumang)</span>\n<span>你看到一個房間。</span>');
    assert.ok(await waitFor(async () => (await saved(page))?.['wudon/2i'], 2000), 'saved under the room at the anchor');
    const room = (await saved(page))['wudon/2i'];
    assert.deepEqual([...room.mobs].sort(), ['地痞(dipi)', '流氓(liumang)']);
    assert.equal(room.areaName, '武當派');
  } finally {
    page.close();
  }
});

ui('walking through several rooms before the room is read saves nothing (the monsters could belong to any of them)', async () => {
  const page = await boot({ scale: 10 });
  try {
    setup(page);
    page.output('<span>練功房 - </span>\n<span>※</span><span>地痞(dipi)</span>\n<span>走廊 - </span>\n<span>※</span><span>流氓(liumang)</span>');
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(await saved(page), undefined);
  } finally {
    page.close();
  }
});

ui('one room title with its monster lines is saved for the room under the anchor', async () => {
  const page = await boot({ scale: 10 });
  try {
    setup(page);
    page.output('<span>練功房 - </span>\n<span>※</span><span>地痞(dipi)</span>\n<span>這裡明顯的出口是 north。</span>');
    assert.ok(await waitFor(async () => (await saved(page))?.['wudon/2i'], 2000), 'saved under the room at the anchor');
  } finally {
    page.close();
  }
});

ui('text without monster lines saves nothing, and walking on records the next room', async () => {
  const page = await boot({ scale: 10 });
  try {
    setup(page);
    page.output('<span>你走了一步。</span>');
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(await saved(page), undefined);
    page.output('<span>※地痞(dipi)</span>');
    assert.ok(await waitFor(async () => (await saved(page))?.['wudon/2i'], 2000));
    page.w.document.getElementById('map_anchor').getBoundingClientRect = () => rect(0, 0);
    page.output('<span>※高手(gaoshou)</span>');
    assert.ok(await waitFor(async () => (await saved(page))?.['wudon/2h'], 2000));
    assert.equal((await saved(page))['wudon/2h'].mobs.join(), '高手(gaoshou)');
    assert.equal((await saved(page))['wudon/2i'].mobs.join(), '地痞(dipi)');
  } finally {
    page.close();
  }
});

ui('rows keeps only name(ID) monsters, drops rooms left empty, and sorts', async () => {
  const page = await boot();
  try {
    const store = {
      'snow/0q': { area: 'snow', room: '0q', areaName: '長安', mobs: ['mahaha', 'abau'], seen: 1 },
      'snow/0u': { area: 'snow', room: '0u', areaName: '長安', mobs: ['biglp', '腳伕(liu)'], seen: 1 },
      'emei/06': { area: 'emei', room: '06', areaName: '峨嵋派', mobs: ['靜虛師太(Jing Shiu)'], seen: 1 },
    };
    const rows = page.w.CatworldMapCollect.rows(store);
    assert.equal(rows.length, 2, 'the room with only player ids is gone');
    assert.equal(rows[0].room, '06');
    assert.equal(rows[1].mobs.join(), '腳伕(liu)');
    assert.equal(page.w.CatworldMapCollect.rows(undefined).length, 0);
  } finally {
    page.close();
  }
});

const pick = (page, value) => {
  const select = page.w.document.getElementById('catworld-mark-select');
  select.value = value;
  select.dispatchEvent(new page.w.Event('change', { bubbles: true }));
};
const marked = page => [...page.w.document.querySelectorAll('[data-catworld-mark]')].map(node => node.id);
const MOBS = {
  'wudon/2h': { area: 'wudon', room: '2h', areaName: '武當派', mobs: ['地痞(dipi)'], seen: 1 },
  'wudon/2i': { area: 'wudon', room: '2i', areaName: '武當派', mobs: ['地痞(dipi)', '高手(gaoshou)'], seen: 1 },
  'godforest/w6': { area: 'godforest', room: 'w6', areaName: '天之叢林', mobs: ['老道(laodao)'], seen: 1 },
};

ui('the map header dropdown lists the mobs collected in the visible area and marks their rooms in red, and the first option clears it', async () => {
  const page = await boot({ scale: 10 });
  try {
    setup(page);
    await page.w.chrome.storage.local.set({ mapMonsters: MOBS });
    assert.ok(await waitFor(() => page.w.document.querySelector('#map_header #catworld-mark-select option:nth-child(3)'), 2000));
    const select = page.w.document.getElementById('catworld-mark-select');
    assert.deepEqual([...select.options].map(option => option.value), ['', '地痞(dipi)', '高手(gaoshou)'], 'only the visible area (wudon) is listed, not the hidden godforest');
    pick(page, '地痞(dipi)');
    assert.ok(await waitFor(() => marked(page).length === 2, 2000));
    assert.deepEqual(marked(page), ['m-wudon-2h', 'm-wudon-2i']);
    assert.equal(page.w.document.getElementById('m-wudon-2h').style.backgroundColor, 'rgb(229, 72, 77)');
    pick(page, '高手(gaoshou)');
    assert.ok(await waitFor(() => marked(page).join() === 'm-wudon-2i', 2000), 'only one mob is marked at a time');
    pick(page, '');
    assert.ok(await waitFor(() => marked(page).length === 0, 2000));
    assert.equal(page.w.document.getElementById('m-wudon-2i').style.backgroundColor, '');
  } finally {
    page.close();
  }
});

ui('the dropdown follows the visible area, re-marks after the game redraws the map, and hides when the area has no collected mobs', async () => {
  const page = await boot({ scale: 10 });
  try {
    setup(page);
    await page.w.chrome.storage.local.set({ mapMonsters: MOBS });
    assert.ok(await waitFor(() => page.w.document.getElementById('catworld-mark-select'), 2000));
    assert.ok(await waitFor(() => page.w.document.getElementById('catworld-mark-select').options.length === 3, 2000));
    pick(page, '地痞(dipi)');
    assert.ok(await waitFor(() => marked(page).length === 2, 2000));
    const doc = page.w.document;
    doc.getElementById('m-wudon-2h').removeAttribute('data-catworld-mark');
    doc.getElementById('m-wudon-2h').style.removeProperty('background-color');
    assert.ok(await waitFor(() => marked(page).includes('m-wudon-2h'), 2000), 'a redrawn room is marked again');
    doc.getElementById('m-wudon').classList.add('invisible');
    doc.getElementById('m-godforest').classList.remove('invisible');
    assert.ok(await waitFor(() => [...doc.getElementById('catworld-mark-select').options].map(option => option.value).join() === ',老道(laodao)', 2000));
    assert.deepEqual(marked(page), [], 'the old marking is dropped when the mob is not in the new area');
    doc.getElementById('m-godforest').classList.add('invisible');
    assert.ok(await waitFor(() => doc.getElementById('catworld-mark-select').style.display === 'none', 2000));
  } finally {
    page.close();
  }
});

ui('the built-in map monsters are merged with the player records at read time: they show up without any collected data, the player data adds to them, and nothing is written back', async () => {
  const page = await boot({ scale: 10, builtin: true });
  try {
    const { withBuiltin, builtinStore } = page.w.CatworldMapCollect;
    const built = builtinStore();
    assert.ok(Object.keys(built).length > 300, 'the TSV was generated into map-data.js');
    assert.ok(built['wudon/2c'].mobs.some(mob => mob.includes('宋青書')), 'a real built-in room');
    const own = { 'wudon/2c': { area: 'wudon', room: '2c', areaName: '', mobs: ['新怪(newmob)'], seen: 1 }, 'x/1': { area: 'x', room: '1', areaName: 'X', mobs: ['獨家(only)'], seen: 1 } };
    const merged = withBuiltin(own);
    assert.ok(merged['wudon/2c'].mobs.includes('新怪(newmob)') && merged['wudon/2c'].mobs.some(mob => mob.includes('宋青書')), 'same room: union of both');
    assert.equal(merged['wudon/2c'].areaName, '武當派', 'the area name falls back to the built-in one');
    assert.deepEqual(merged['x/1'].mobs, ['獨家(only)'], 'rooms only the player has are kept');
    assert.deepEqual(own['wudon/2c'].mobs, ['新怪(newmob)'], 'the input is not changed');
    assert.equal(Object.keys(withBuiltin({})).length, Object.keys(built).length);
    setup(page);
    assert.ok(await waitFor(() => page.w.document.querySelector('#map_header #catworld-mark-select option:nth-child(3)'), 2000), 'the dropdown has options with nothing collected');
    const values = [...page.w.document.getElementById('catworld-mark-select').options].map(option => option.value);
    assert.ok(values.some(value => value.includes('宋青書')), 'the visible area (wudon) lists the built-in mobs');
    assert.equal(await saved(page), undefined, 'nothing was written to storage');
  } finally {
    page.close();
  }
});

ui('visit: a new sighting is added, and a recorded monster that is not seen stays (killed by someone else or not respawned yet does not mean the place is wrong)', async () => {
  const page = await boot({ scale: 10 });
  try {
    const { visit } = page.w.CatworldMapCollect;
    const plain = value => JSON.parse(JSON.stringify(value));
    const spot = { key: 'x/1', area: 'x', room: '1' };
    const A = '甲怪(a)';
    const B = '乙怪(b)';
    let store = { 'x/1': { area: 'x', room: '1', areaName: 'X', mobs: [A, B], seen: 1, miss: { [A]: 2 } } };
    const go = seen => { const result = plain(visit(store, spot, seen, 9)); store = result.store; return result; };
    for (let i = 0; i < 5; i++) go([]);
    assert.deepEqual(store['x/1'].mobs, [A, B], 'never seen five times in a row: still recorded');
    go([A]);
    assert.equal(store['x/1'].miss, undefined, 'a miss count left by the old version is cleared when the monster is seen');
    const learned = go([B, '丙怪(c)']);
    assert.deepEqual(learned.added, ['丙怪(c)']);
    assert.deepEqual(store['x/1'].mobs, [A, B, '丙怪(c)']);
    assert.equal(go([B, '丙怪(c)']).changed, false, 'nothing new means no write');
    assert.equal(visit({}, spot, [], 1).changed, false, 'a room that was never recorded is not created from nothing');
  } finally {
    page.close();
  }
});

ui('visit: a built-in monster hidden with gone by the old version comes back when seen, and collecting by hand clears the marks', async () => {
  const page = await boot({ scale: 10, builtin: true });
  try {
    const { visit, withBuiltin, merge, builtinStore } = page.w.CatworldMapCollect;
    const mob = builtinStore()['wudon/2c'].mobs[0];
    const spot = { key: 'wudon/2c', area: 'wudon', room: '2c' };
    let store = { 'wudon/2c': { area: 'wudon', room: '2c', areaName: '', mobs: [], seen: 1, gone: [mob] } };
    assert.equal(withBuiltin(store)['wudon/2c'].mobs.includes(mob), false, 'hidden while gone');
    for (let i = 0; i < 5; i++) store = visit(store, spot, [], 5).store;
    assert.equal(withBuiltin(store)['wudon/2c'].mobs.includes(mob), false, 'not seen: nothing changes');
    store = visit(store, spot, [mob], 6).store;
    assert.equal(withBuiltin(store)['wudon/2c'].mobs.includes(mob), true, 'seen again: it is back');
    assert.equal(builtinStore()['wudon/2c'].mobs.includes(mob), true, 'the built-in data itself is untouched');
    store = { 'wudon/2c': { area: 'wudon', room: '2c', areaName: '', mobs: [], seen: 1, gone: [mob] } };
    store = merge(store, { ...spot, areaName: '' }, [mob], 8).store;
    assert.equal(store['wudon/2c'].gone, undefined, 'collecting by hand clears gone');
    assert.equal(withBuiltin(store)['wudon/2c'].mobs.includes(mob), true);
  } finally {
    page.close();
  }
});

// 可 ride 的格子（巡怪撤退用）：toggleRideRoom 加入或拿掉一格、normalizeRideRooms 讀回時過濾壞資料；地圖上用綠框標出，和選怪的紅底並存
ui('ride rooms: toggling adds and removes a room per area, bad data is dropped on read', async () => {
  const page = await boot();
  try {
    const C = page.w.CatworldMapCollect;
    let result = C.toggleRideRoom(undefined, 'wudon/2h');
    assert.deepEqual(JSON.parse(JSON.stringify(result)), { store: { wudon: ['wudon/2h'] }, added: true });
    result = C.toggleRideRoom(result.store, 'godforest/w6');
    result = C.toggleRideRoom(result.store, 'wudon/2i');
    assert.deepEqual(JSON.parse(JSON.stringify(result.store)), { wudon: ['wudon/2h', 'wudon/2i'], godforest: ['godforest/w6'] });
    result = C.toggleRideRoom(result.store, 'wudon/2h');
    assert.equal(result.added, false);
    result = C.toggleRideRoom(result.store, 'godforest/w6');
    assert.deepEqual(JSON.parse(JSON.stringify(result.store)), { wudon: ['wudon/2i'] }, 'an area left empty is removed');
    assert.deepEqual(JSON.parse(JSON.stringify(C.normalizeRideRooms({ wudon: ['wudon/2h', 'wudon/2h', 'other/x', 3, 'wudon/'], bad: 'x', empty: [] }))), { wudon: ['wudon/2h'] });
    assert.deepEqual(JSON.parse(JSON.stringify(C.normalizeRideRooms('junk'))), {});
  } finally {
    page.close();
  }
});

// 手動走路也記戶外格子：玩家自己送一個指令（走一步或 l）之後印出的房間描述記給地圖目前那一格；run 或用 ; 接的一串不記（好幾段描述連著印，地圖還在捲）
const scholarSample = name => fs.readFileSync(path.join(__dirname, '..', '..', 'fixtures', 'scholar', `${name}.txt`), 'utf8');
const typeIn = (page, text) => {
  const input = page.w.document.getElementById('input');
  input.value = text;
  input.form.requestSubmit();
};
const outdoorOf = async (page, key) => (await page.w.chrome.storage.local.get('mapOutdoor')).mapOutdoor?.[key];
ui('outdoor rooms: walking by hand records the room the map shows, one step or l at a time; run and chains are not recorded', async () => {
  const page = await boot({ scale: 10 });
  try {
    setup(page);
    typeIn(page, 'e');
    page.output(`<span>${scholarSample('look-outdoor-plaza-clear')}\n</span>`);
    assert.ok(await waitFor(async () => (await outdoorOf(page, 'wudon/2i'))?.outdoor === true, 3000), 'a step into an outdoor room is recorded');
    typeIn(page, 'l');
    page.output(`<span>${scholarSample('look-indoor-temple')}\n</span>`);
    assert.ok(await waitFor(async () => (await outdoorOf(page, 'wudon/2i'))?.outdoor === false, 3000), 'l in an indoor room overwrites it');
    await page.w.chrome.storage.local.set({ mapOutdoor: {} });
    for (const command of ['run e 5n', 'e;n']) {
      typeIn(page, command);
      page.output(`<span>${scholarSample('look-outdoor-street')}\n</span>`);
    }
    typeIn(page, 'say 天空中萬里無雲');
    await new Promise(resolve => setTimeout(resolve, 1500));
    assert.equal(await outdoorOf(page, 'wudon/2i'), undefined, 'run and ; chains are not recorded');
  } finally {
    page.close();
  }
});

ui('outdoor rooms: rooms recorded as outdoor in the visible area get a dashed blue outline, indoor and other areas do not, alongside the ride frame', async () => {
  const page = await boot({ scale: 10 });
  try {
    setup(page);
    await page.w.chrome.storage.local.set({
      mapMonsters: MOBS,
      mapHuntRideRooms: { wudon: ['wudon/2i'] },
      mapOutdoor: { 'wudon/2i': { outdoor: true, at: 1 }, 'wudon/2c': { outdoor: false, at: 1 }, 'godforest/w6': { outdoor: true, at: 1 } },
    });
    const outdoor = () => [...page.w.document.querySelectorAll('[data-catworld-outdoor]')].map(node => node.id);
    assert.ok(await waitFor(() => outdoor().length === 1, 2000));
    assert.deepEqual(outdoor(), ['m-wudon-2i'], 'only outdoor rooms of the visible area');
    assert.match(page.w.document.getElementById('m-wudon-2i').style.outline, /dashed/);
    assert.match(page.w.document.getElementById('m-wudon-2i').style.boxShadow, /inset/, 'the ride frame is still there');
    await page.w.chrome.storage.local.set({ mapOutdoor: {} });
    assert.ok(await waitFor(() => outdoor().length === 0, 2000));
    assert.equal(page.w.document.getElementById('m-wudon-2i').style.outline, '');
  } finally {
    page.close();
  }
});

ui('ride rooms: recorded rooms of the visible area get a green frame on the map, alongside the red monster mark', async () => {
  const page = await boot({ scale: 10 });
  try {
    setup(page);
    await page.w.chrome.storage.local.set({ mapMonsters: MOBS, mapHuntRideRooms: { wudon: ['wudon/2i'], godforest: ['godforest/w6'] } });
    const rides = () => [...page.w.document.querySelectorAll('[data-catworld-ride]')].map(node => node.id);
    assert.ok(await waitFor(() => rides().length === 1, 2000));
    assert.deepEqual(rides(), ['m-wudon-2i'], 'only the visible area');
    assert.match(page.w.document.getElementById('m-wudon-2i').style.boxShadow, /inset/);
    assert.ok(await waitFor(() => page.w.document.querySelector('#catworld-mark-select option:nth-child(3)'), 2000));
    pick(page, '高手(gaoshou)');
    assert.ok(await waitFor(() => marked(page).join() === 'm-wudon-2i', 2000));
    assert.deepEqual(rides(), ['m-wudon-2i'], 'both marks on the same room');
    await page.w.chrome.storage.local.set({ mapHuntRideRooms: {} });
    assert.ok(await waitFor(() => rides().length === 0, 2000));
    assert.equal(page.w.document.getElementById('m-wudon-2i').style.boxShadow, '');
  } finally {
    page.close();
  }
});
