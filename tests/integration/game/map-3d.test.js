// 3D 地圖取代遊戲的地圖視窗（docs 之外的規格在 .scratch/map-3d/）：整個 content script 在 jsdom 裡跑，three.js 繪製器換成假的
// （載入腳本之前先定義 globalThis.CatworldMap3dRender，map-3d-render.js 看到已存在就跳過）：假繪製器記下收到的場景描述與被呼叫的動作，
// 也能讓 loadThree 或 create 丟錯（模擬沒有 WebGL）。位置用 window.postMessage 送與 gmcp-tap.js 相同格式的 room.location。
const test = require('node:test');
const assert = require('node:assert/strict');
const { ui, boot: bootPage, waitFor, sleep } = require('../../helpers/game-page');
const huntWorld = require('../../helpers/map-hunt-world');

const SOURCE = 'catworld-auto-command/gmcp';
const gmcp = (page, type, data) => page.w.dispatchEvent(new page.w.MessageEvent('message', {
  data: { source: SOURCE, type, data: typeof data === 'string' ? data : JSON.stringify(data), t: Date.now() }, source: page.w,
}));
const located = (page, code, map = 't') => gmcp(page, 'room.location', { map, code, instance: 0, timestamp: 1 });

// 假繪製器：記在頁面的 __map3d 裡，測試從外面讀（JSON 複製一份，才不會碰到 jsdom 視窗的 Array 原型）
const PRELOAD = `
globalThis.__map3d = { imports: 0, creates: 0, scenes: [], calls: [], failLoad: false, failCreate: false };
globalThis.CatworldMap3dRender = {
  loadThree: async () => { __map3d.imports += 1; if (__map3d.failLoad) throw new Error('no three'); return {}; },
  create: (container, THREE, options) => {
    __map3d.options = options;
    if (__map3d.failCreate) throw new Error('WebGL');
    __map3d.creates += 1;
    return {
      update: scene => { __map3d.scenes.push(JSON.stringify(scene)); __map3d.calls.push('update'); },
      setVisible: visible => __map3d.calls.push('visible:' + visible),
      dispose: () => __map3d.calls.push('dispose'),
    };
  },
};`;
const fake = page => page.w.__map3d;
const scenes = page => fake(page).scenes.map(text => JSON.parse(text));
const lastScene = page => scenes(page).at(-1);

// a ─ b(客) → c，右邊隔兩格是通往別區的標記；區域 u 是另一張圖（沒顯示）
const AREA_T = '<a class="H7" id="m-t-a">□</a>─<a class="H3 B5" id="m-t-b">客</a>→<a class="H7" id="m-t-c">□</a>　<a class="N6" id="m-t-z0">出</a>';
const AREA_U = '<a class="H7" id="m-u-x">□</a>─<a class="H7" id="m-u-y">□</a>';

// 遊戲的地圖視窗：標題列、文字地圖（每區一塊）、anchor。anchorAt＝後備位置用的房間：anchor 的矩形在 100,100，那間房的矩形蓋住它
function mapWindow(page, { areas = `<div id="m-t">${AREA_T}</div><div id="m-u" class="invisible">${AREA_U}</div>`, anchorAt = 'a' } = {}) {
  const doc = page.w.document;
  doc.body.insertAdjacentHTML('beforeend', `<div id="map_table" style="right:10px"><span id="map_header">地圖 (<span data-default-grid="□">測試區</span>)</span><div id="map_wrapper">${areas}</div><div id="map_anchor"></div></div>`);
  const rect = (left, top) => ({ left, top, width: 20, height: 20, right: left + 20, bottom: top + 20 });
  doc.getElementById('map_anchor').getBoundingClientRect = () => rect(100, 100);
  const state = { at: anchorAt };
  doc.querySelectorAll('#map_wrapper a[id]').forEach(node => {
    node.getBoundingClientRect = () => (node.id === `m-t-${state.at}` ? rect(100, 100) : rect(-1000, -1000));
  });
  return state;
}
const openMap = page => page.w.document.body.classList.add('display_map');
const closeMap = page => page.w.document.body.classList.remove('display_map');
const box = page => page.w.document.querySelector('[data-catworld-map3d]');
const toggle = page => page.w.document.querySelector('[data-catworld-map3d-toggle]');
const notice = page => page.w.document.querySelector('[data-catworld-map3d-notice]');
const wrapper = page => page.w.document.getElementById('map_wrapper');
const features = (page, value) => {
  page.store.zapFeatures = value;
  page.changeListeners.forEach(listener => listener({ zapFeatures: { newValue: value } }, 'local'));
};
const info = page => page.w.document.querySelector('[data-catworld-map3d-info]');
const infoText = page => (info(page).hidden ? '' : [...info(page).children].map(line => line.textContent).join('\n'));
const BUILTIN = "globalThis.CatworldMapData = [['t', '測試區', 'b', ['內建怪(built in)']], ['t', '測試區', 'c', ['內建怪二(built two)']]];";
const boot = (initialStore = {}, preload = '') => bootPage({ preload: PRELOAD + preload, initialStore: { zapFeatures: { map3d: true }, ...initialStore } });

ui('3d map: with the switch off (the default) nothing is added, the game map stays as it is and three.js is never imported', async () => {
  const page = await bootPage({ preload: PRELOAD });
  try {
    mapWindow(page);
    openMap(page);
    located(page, 'a');
    await sleep(700);
    assert.equal(box(page), null);
    assert.equal(wrapper(page).style.visibility, '');
    assert.equal(wrapper(page).hasAttribute('data-catworld-map3d-hidden'), false);
    assert.equal(fake(page).imports, 0);
  } finally { page.close(); }
});

ui('3d map: switch on and the map window open puts the 3D container in the window; the game map is hidden but stays in the page, content unchanged', async () => {
  const page = await boot();
  try {
    mapWindow(page);
    const before = page.w.document.getElementById('m-t').innerHTML;
    const table = page.w.document.getElementById('map_table');
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => fake(page).scenes.length > 0));
    assert.ok(table.contains(box(page)), 'the container is inside the map window');
    assert.ok(!wrapper(page).contains(box(page)), 'and not inside the game map block');
    assert.equal(wrapper(page).style.visibility, 'hidden');
    assert.ok(page.w.document.getElementById('m-t'), 'the game area block is still in the page');
    assert.equal(page.w.document.getElementById('m-t').innerHTML, before);
    assert.equal(fake(page).imports, 1);
    assert.equal(toggle(page).textContent, '2D');
  } finally { page.close(); }
});

ui('3d map: with the switch on but the map window never opened three.js is not imported and nothing is added', async () => {
  const page = await boot();
  try {
    mapWindow(page);
    located(page, 'a');
    await sleep(700);
    assert.equal(fake(page).imports, 0);
    assert.equal(box(page), null);
    assert.equal(wrapper(page).style.visibility, '');
  } finally { page.close(); }
});

ui('3d map: turning the switch off removes the container and puts the game map back exactly as it was', async () => {
  const page = await boot();
  try {
    mapWindow(page);
    const table = page.w.document.getElementById('map_table');
    const wrapperBefore = wrapper(page).outerHTML.replace(/<div id="m-t">[\s\S]*$/, '');
    const tableStyle = table.getAttribute('style');
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => fake(page).scenes.length > 0));
    features(page, { map3d: false });
    assert.equal(box(page), null);
    assert.equal(wrapper(page).style.visibility, '');
    assert.equal(wrapper(page).hasAttribute('data-catworld-map3d-hidden'), false);
    assert.equal(wrapper(page).outerHTML.replace(/<div id="m-t">[\s\S]*$/, ''), wrapperBefore);
    assert.equal(table.getAttribute('style'), tableStyle);
    assert.ok(fake(page).calls.includes('dispose'));
    features(page, { map3d: true });
    assert.ok(await waitFor(() => box(page) !== null && wrapper(page).style.visibility === 'hidden'), 'switching it on again brings the 3D back');
  } finally { page.close(); }
});

ui('3d map: an inline visibility the game had on the map block is restored when the switch goes off', async () => {
  const page = await boot();
  try {
    mapWindow(page);
    wrapper(page).style.visibility = 'visible';
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => wrapper(page).style.visibility === 'hidden'));
    features(page, {});
    assert.equal(wrapper(page).style.visibility, 'visible');
  } finally { page.close(); }
});

ui('3d map: the 2D button shows the game map again, the same button goes back to 3D', async () => {
  const page = await boot();
  try {
    mapWindow(page);
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => fake(page).scenes.length > 0));
    const updates = fake(page).scenes.length;
    toggle(page).click();
    assert.equal(wrapper(page).style.visibility, '', 'the game map is visible again');
    assert.equal(toggle(page).textContent, '3D');
    assert.equal(box(page).style.pointerEvents, 'none', 'clicks go through to the game map');
    assert.equal(fake(page).calls.at(-1), 'visible:false', 'nothing is drawn while the game map shows');
    located(page, 'b');
    await sleep(700);
    assert.equal(fake(page).scenes.length, updates, 'no scene is built in 2D');
    toggle(page).click();
    assert.equal(wrapper(page).style.visibility, 'hidden');
    assert.equal(toggle(page).textContent, '2D');
    assert.ok(await waitFor(() => lastScene(page).self === 't/b'), 'back in 3D the scene is current');
    assert.equal(fake(page).calls.at(-1), 'update');
  } finally { page.close(); }
});

ui('3d map: the scene has room coordinates, exits, one-way roads, marks with colour, portals and the own room, and follows moves and area changes', async () => {
  const page = await boot();
  try {
    mapWindow(page);
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => fake(page).scenes.length > 0));
    const scene = lastScene(page);
    assert.equal(scene.area, 't');
    assert.deepEqual(scene.rooms.map(room => [room.key, room.row, room.col, room.mark, room.color, room.exits]), [
      ['t/a', 0, 0, '', 'H7', { e: 't/b' }],
      ['t/b', 0, 2, '客', 'H3', { w: 't/a', e: 't/c' }],
      ['t/c', 0, 4, '', 'H7', {}],
    ]);
    assert.deepEqual(scene.roads, [{ from: 't/a', to: 't/b', oneWay: false }, { from: 't/b', to: 't/c', oneWay: true }]);
    assert.deepEqual(scene.portals.map(portal => [portal.row, portal.col, portal.mark]), [[0, 6, '出']]);
    assert.equal(scene.self, 't/a');
    assert.equal(scene.rooms[1].x - scene.rooms[0].x, 2, 'one cell is one unit');

    located(page, 'b');
    assert.ok(await waitFor(() => lastScene(page).self === 't/b'), 'moving updates the scene');
    assert.equal(lastScene(page).area, 't');

    located(page, 'x', 'u');
    assert.ok(await waitFor(() => lastScene(page).area === 'u'), 'a new area replaces the map');
    assert.deepEqual(lastScene(page).rooms.map(room => room.key), ['u/x', 'u/y']);
    assert.equal(lastScene(page).self, 'u/x');
    assert.equal(wrapper(page).style.visibility, 'hidden');
  } finally { page.close(); }
});

ui('3d map: a room code that is not in the drawn area leaves the own room empty instead of throwing', async () => {
  const page = await boot();
  try {
    mapWindow(page);
    located(page, 'nope');
    openMap(page);
    assert.ok(await waitFor(() => fake(page).scenes.length > 0));
    assert.equal(lastScene(page).self, null);
  } finally { page.close(); }
});

ui('3d map: with the server position switched off the own room comes from the cell under the map anchor', async () => {
  const page = await boot({ gmcpLocation: false });
  try {
    const anchor = mapWindow(page, { anchorAt: 'b' });
    located(page, 'c'); // 伺服器說在 c，但開關關著，不能用
    openMap(page);
    assert.ok(await waitFor(() => fake(page).scenes.length > 0));
    assert.equal(lastScene(page).area, 't');
    assert.equal(lastScene(page).self, 't/b');
    anchor.at = 'c';
    assert.ok(await waitFor(() => lastScene(page).self === 't/c'), 'scrolling the game map moves the own room');
  } finally { page.close(); }
});

ui('3d map: nothing is drawn while the map window is closed, and drawing resumes with the current scene when it opens', async () => {
  const page = await boot();
  try {
    mapWindow(page);
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => fake(page).scenes.length > 0));
    closeMap(page);
    assert.ok(await waitFor(() => fake(page).calls.at(-1) === 'visible:false'));
    const count = fake(page).calls.length;
    located(page, 'b');
    await sleep(900);
    assert.equal(fake(page).calls.length, count, 'no draw call while closed');
    openMap(page);
    assert.ok(await waitFor(() => lastScene(page).self === 't/b'));
    assert.equal(fake(page).calls.at(-1), 'update');
  } finally { page.close(); }
});

ui('3d map: standing still does not draw again', async () => {
  const page = await boot();
  try {
    mapWindow(page);
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => fake(page).scenes.length > 0));
    await sleep(100);
    const count = fake(page).calls.length;
    await sleep(1100);
    assert.equal(fake(page).calls.length, count);
  } finally { page.close(); }
});

ui('3d map: when the area map is not there yet it says so, keeps the 2D button working and draws once the map appears', async () => {
  const page = await boot();
  try {
    mapWindow(page, { areas: '' });
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => notice(page)?.hidden === false));
    assert.match(notice(page).textContent, /地圖還沒出現/);
    assert.equal(notice(page).style.color, 'rgb(255, 179, 71)', 'warning colour');
    assert.equal(fake(page).creates, 0);
    toggle(page).click();
    assert.equal(wrapper(page).style.visibility, '');
    assert.equal(notice(page).hidden, true, 'the line only belongs to 3D');
    toggle(page).click();
    wrapper(page).insertAdjacentHTML('beforeend', `<div id="m-t">${AREA_T}</div>`);
    assert.ok(await waitFor(() => fake(page).scenes.length > 0), 'the map arrives later');
    assert.equal(notice(page).hidden, true);
  } finally { page.close(); }
});

ui('3d map: when the renderer cannot be created (no WebGL) a line explains it and the 2D button still works', async () => {
  const page = await boot();
  try {
    page.w.__map3d.failCreate = true;
    mapWindow(page);
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => notice(page)?.hidden === false));
    assert.match(notice(page).textContent, /WebGL/);
    assert.equal(fake(page).scenes.length, 0);
    toggle(page).click();
    assert.equal(wrapper(page).style.visibility, '');
    assert.equal(toggle(page).textContent, '3D');
    assert.equal(notice(page).hidden, true);
    toggle(page).click();
    assert.equal(notice(page).hidden, false, 'back in 3D the explanation is still there');
  } finally { page.close(); }
});

ui('3d map: when three.js cannot be loaded the same line is shown', async () => {
  const page = await boot();
  try {
    page.w.__map3d.failLoad = true;
    mapWindow(page);
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => notice(page)?.hidden === false));
    assert.equal(fake(page).creates, 0);
    toggle(page).click();
    assert.equal(wrapper(page).style.visibility, '');
  } finally { page.close(); }
});

ui('3d map: a container left by an old (orphaned) instance is removed and the game map it hid is restored when the new script starts', async () => {
  const page = await boot({ zapFeatures: {} });
  try {
    mapWindow(page);
    wrapper(page).setAttribute('data-catworld-map3d-hidden', 'visible');
    wrapper(page).style.visibility = 'hidden';
    page.w.document.getElementById('map_table').insertAdjacentHTML('beforeend', '<div data-catworld-map3d></div>');
    const ui2 = page.w.CatworldMap3dUI.attach({ doc: page.w.document, location: () => null, visibleArea: () => '' });
    assert.equal(box(page), null);
    assert.equal(wrapper(page).style.visibility, 'visible');
    ui2.destroy();
  } finally { page.close(); }
});

ui('3d map: players per room come from the server lists (snapshot, single-room update, area change), without the own ID, and show in the info box', async () => {
  const page = await boot();
  try {
    mapWindow(page);
    gmcp(page, 'char.id', 'me');
    located(page, 'a');
    gmcp(page, 'map.sync', { name: 't', players: { a: ['p1', 'p2'], b: ['me', 'p3'], c: [] } });
    openMap(page);
    assert.ok(await waitFor(() => lastScene(page)?.players['t/a']));
    assert.deepEqual(lastScene(page).players, { 't/a': ['p1', 'p2'], 't/b': ['p3'] });
    assert.equal(infoText(page), '目前所在：a\n玩家 2：p1、p2\n沒有已知的怪物');

    gmcp(page, 'map.update', { name: 't', code: 'a', players: ['p1'] });
    gmcp(page, 'map.update', { name: 't', code: 'c', players: ['p4', 'p5', 'p6'] });
    assert.ok(await waitFor(() => lastScene(page).players['t/c']));
    assert.deepEqual(lastScene(page).players, { 't/a': ['p1'], 't/b': ['p3'], 't/c': ['p4', 'p5', 'p6'] });

    located(page, 'x', 'u');
    assert.ok(await waitFor(() => lastScene(page).area === 'u'));
    assert.deepEqual(lastScene(page).players, {}, 'the old area list does not leak into the new area');
    gmcp(page, 'map.sync', { name: 'u', players: { y: ['q1'] } });
    assert.ok(await waitFor(() => lastScene(page).players['u/y']));
    assert.deepEqual(lastScene(page).players, { 'u/y': ['q1'] });
    // 回到 t 區：換區時 t 的舊表作廢，在收到新的 map.sync 之前不顯示
    located(page, 'a');
    assert.ok(await waitFor(() => lastScene(page).area === 't'));
    assert.deepEqual(lastScene(page).players, {});
    gmcp(page, 'map.sync', { name: 't', players: { c: ['p7'] } });
    assert.ok(await waitFor(() => lastScene(page).players['t/c']));
    assert.deepEqual(lastScene(page).players, { 't/c': ['p7'] });
  } finally { page.close(); }
});

ui('3d map: hovering a room shows its player IDs and mob names, leaving goes back to the room you stand in', async () => {
  const page = await boot({ mapMonsters: { 't/b': { area: 't', room: 'b', areaName: '測試區', mobs: ['測試怪(test mob)'], seen: 1 } } });
  try {
    mapWindow(page);
    gmcp(page, 'map.sync', { name: 't', players: { c: ['p1', 'p2'] } });
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => fake(page).options && lastScene(page)?.mobs['t/b']));
    assert.equal(infoText(page), '目前所在：a\n沒有其他玩家\n沒有已知的怪物');
    fake(page).options.onHover('t/b');
    assert.equal(infoText(page), '滑過：b（客）\n沒有其他玩家\n怪物：測試怪');
    fake(page).options.onHover('t/c');
    assert.equal(infoText(page), '滑過：c\n玩家 2：p1、p2\n沒有已知的怪物');
    fake(page).options.onHover(null);
    assert.equal(infoText(page), '目前所在：a\n沒有其他玩家\n沒有已知的怪物');
    located(page, 'b');
    assert.ok(await waitFor(() => /怪物：測試怪/.test(infoText(page))), 'standing in the room shows its mob list without hovering');
    toggle(page).click();
    assert.equal(infoText(page), '', 'the box belongs to 3D only');
  } finally { page.close(); }
});

ui('3d map: mobs per room merge the collected ones with the built-in ones and follow changes of the collected data', async () => {
  const page = await boot({ mapMonsters: { 't/b': { area: 't', room: 'b', areaName: '測試區', mobs: ['測試怪(test mob)'], seen: 1 } } }, BUILTIN);
  try {
    mapWindow(page);
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => lastScene(page)?.mobs['t/c']));
    assert.deepEqual(lastScene(page).mobs, { 't/b': ['內建怪(built in)', '測試怪(test mob)'], 't/c': ['內建怪二(built two)'] });
    const value = { 't/a': { area: 't', room: 'a', areaName: '測試區', mobs: ['新怪(new mob)'], seen: 2 } };
    page.store.mapMonsters = value;
    page.changeListeners.forEach(listener => listener({ mapMonsters: { newValue: value } }, 'local'));
    assert.ok(await waitFor(() => lastScene(page).mobs['t/a']));
    assert.deepEqual(lastScene(page).mobs['t/a'], ['新怪(new mob)']);
    assert.deepEqual(lastScene(page).mobs['t/b'], ['內建怪(built in)'], 'the built-in ones stay');
    located(page, 'x', 'u');
    assert.ok(await waitFor(() => lastScene(page).area === 'u'));
    assert.deepEqual(lastScene(page).mobs, {}, 'only the shown area');
  } finally { page.close(); }
});

ui('3d map: the target rooms of a running hunt are in the scene and cleared when it stops', async () => {
  const { SCALE, boot: bootHunt, MOB, mobsAt, world, huntText, click } = huntWorld;
  const page = await bootHunt({ scale: SCALE, preload: PRELOAD, initialStore: { zapFeatures: { map3d: true } } });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntPicks = { t: [MOB] };
    const game = world(page, { at: 'a' });
    openMap(page);
    assert.ok(await waitFor(() => fake(page).scenes.length > 0));
    assert.deepEqual(lastScene(page).targets, [], 'not hunting: nothing is lit');
    click(page, '.hstart');
    assert.ok(await waitFor(() => lastScene(page).targets.length > 0), 'the target room is lit while hunting');
    assert.deepEqual(lastScene(page).targets, ['t/c']);
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 4000), huntText(page));
    assert.equal(game.at, 'c');
    assert.ok(await waitFor(() => lastScene(page).targets.length === 0), 'cleared once the hunt is over');
  } finally { page.close(); }
});

// ---------- 點房間、顯示路線、按「走過去」才送出 ----------
const panel = page => page.w.document.querySelector('[data-catworld-map3d-route]');
const go = page => page.w.document.querySelector('[data-catworld-map3d-go]');
const clear = page => page.w.document.querySelector('[data-catworld-map3d-clear]');
const panelText = page => (panel(page) && !panel(page).hidden ? panel(page).textContent : '');
const select = (page, key) => fake(page).options.onSelect(key);
// 3D 已經畫出來、站在 area t 的 a（或指定的房間）
async function ready(page, at = 'a') {
  mapWindow(page);
  located(page, at);
  openMap(page);
  assert.ok(await waitFor(() => fake(page).options && lastScene(page)?.self === `t/${at}`));
}

ui('3d walk: clicking a room shows the run command and the 走過去 button, and sends nothing', async () => {
  const page = await boot();
  try {
    await ready(page);
    select(page, 't/c');
    assert.match(panelText(page), /c/);
    assert.match(panelText(page), /run 2e/);
    assert.equal(go(page).disabled, false);
    await sleep(500);
    assert.deepEqual(page.sent, [], 'clicking only selects');
    assert.deepEqual(lastScene(page).route, ['t/b', 't/c'], 'the route is in the scene for the highlight');
  } finally { page.close(); }
});

ui('3d walk: pressing 走過去 sends the run command through the send queue, once', async () => {
  const page = await boot();
  try {
    await ready(page);
    select(page, 't/c');
    go(page).click();
    assert.ok(await waitFor(() => page.sent.length > 0));
    await sleep(300);
    assert.deepEqual(page.sent, ['run 2e']);
    assert.ok(await waitFor(() => panelText(page) === ''), 'the selection is cleared after sending');
  } finally { page.close(); }
});

ui('3d walk: a single step is sent as the bare direction, same directions in a row are merged', async () => {
  const page = await boot();
  try {
    await ready(page);
    select(page, 't/b');
    assert.match(panelText(page), /\be\b/);
    assert.doesNotMatch(panelText(page), /run/);
    go(page).click();
    assert.ok(await waitFor(() => page.sent.length === 1));
    assert.deepEqual(page.sent, ['e']);
  } finally { page.close(); }
});

ui('3d walk: a room that cannot be reached (one-way the other way) says 走不到那裡 in the warning colour, has no button and sends nothing', async () => {
  const page = await boot();
  try {
    await ready(page, 'c');
    select(page, 't/a');
    assert.match(panelText(page), /走不到那裡/);
    assert.equal(go(page), null);
    assert.equal(panel(page).querySelector('[data-catworld-map3d-warn]').style.color, 'rgb(255, 179, 71)');
    await sleep(500);
    assert.deepEqual(page.sent, []);
    assert.deepEqual(lastScene(page).route ?? [], []);
  } finally { page.close(); }
});

ui('3d walk: the room you stand in and an unknown own position have no button either', async () => {
  const page = await boot();
  try {
    await ready(page);
    select(page, 't/a');
    assert.match(panelText(page), /已經在這裡/);
    assert.equal(go(page), null);
  } finally { page.close(); }
  const lost = await boot({ gmcpLocation: false });
  try {
    mapWindow(lost, { anchorAt: 'nowhere' });
    openMap(lost);
    assert.ok(await waitFor(() => lost.w.__map3d.options));
    select(lost, 't/c');
    assert.match(panelText(lost), /不知道你在哪/);
    assert.equal(go(lost), null);
    assert.deepEqual(lost.sent, []);
  } finally { lost.close(); }
});

ui('3d walk: the clear button drops the selection, a new area drops it too', async () => {
  const page = await boot();
  try {
    await ready(page);
    select(page, 't/c');
    clear(page).click();
    assert.equal(panelText(page), '');
    assert.deepEqual(lastScene(page).route ?? [], []);
    select(page, 't/c');
    located(page, 'x', 'u');
    assert.ok(await waitFor(() => lastScene(page).area === 'u'));
    assert.equal(panelText(page), '');
  } finally { page.close(); }
});

ui('3d walk: while the hunt runs the button is disabled and pressing it sends nothing; it works again afterwards', async () => {
  const { SCALE, boot: bootHunt, MOB, mobsAt, world, huntText, click } = huntWorld;
  const page = await bootHunt({ scale: SCALE, preload: PRELOAD, initialStore: { zapFeatures: { map3d: true } } });
  try {
    page.store.mapMonsters = mobsAt('d');
    page.store.mapHuntPicks = { t: [MOB] };
    const game = world(page, { at: 'a' });
    openMap(page);
    assert.ok(await waitFor(() => fake(page).options && lastScene(page)?.self === 't/a'));
    select(page, 't/c');
    assert.equal(go(page).disabled, false, 'idle: the button works');
    click(page, '.hstart');
    assert.ok(await waitFor(() => go(page).disabled === true), 'busy: disabled');
    go(page).click();
    assert.ok(!game.log.some(command => command.startsWith('run')), 'nothing from the 3D map reaches the game');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    select(page, 't/b');
    assert.ok(await waitFor(() => go(page).disabled === false), 'enabled again');
  } finally { page.close(); }
});
