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
globalThis.__map3d = { imports: 0, creates: 0, scenes: [], calls: [], modes: [], facings: [], motions: [], hits: [], specials: [], loots: [], mobHealth: [], shops: 0, refits: 0, failLoad: false, failCreate: false };
globalThis.CatworldMap3dRender = {
  loadThree: async () => { __map3d.imports += 1; if (__map3d.failLoad) throw new Error('no three'); return {}; },
  create: (container, THREE, options) => {
    __map3d.options = options;
    if (__map3d.failCreate) throw new Error('WebGL');
    __map3d.creates += 1;
    return {
      update: scene => { __map3d.scenes.push(JSON.stringify(scene)); __map3d.calls.push('update'); },
      setVisible: visible => __map3d.calls.push('visible:' + visible),
      setMode: mode => __map3d.modes.push(mode),
      setFacing: (dir, animate) => __map3d.facings.push(dir + (animate === false ? '!' : '')),
      setMotion: on => __map3d.motions.push(on),
      hit: event => __map3d.hits.push(JSON.stringify(event)),
      setMobHealth: event => __map3d.mobHealth.push(JSON.stringify(event)),
      special: event => __map3d.specials.push(JSON.stringify(event)),
      loot: event => __map3d.loots.push(JSON.stringify(event)),
      shopPop: () => { __map3d.shops += 1; },
      refit: () => { __map3d.refits += 1; },
      dispose: () => __map3d.calls.push('dispose'),
    };
  },
};`;
const fake = page => page.w.__map3d;
const scenes = page => fake(page).scenes.map(text => JSON.parse(text));
const lastScene = page => scenes(page).at(-1);
const specials = page => Array.from(fake(page).specials, text => JSON.parse(text));
const loots = page => Array.from(fake(page).loots, text => JSON.parse(text));
const hits = page => Array.from(fake(page).hits, text => JSON.parse(text)); // 頁面的 Array 和測試的不同個，deepEqual 要先換成這邊的

// a ─ b(客) → c，右邊隔兩格是通往別區的標記；區域 u 是另一張圖（沒顯示）
const AREA_T = '<a class="H7" id="m-t-a">□</a>─<a class="H3 B5" id="m-t-b">客</a>→<a class="H7" id="m-t-c">□</a>　<a class="N6" id="m-t-z0">出</a>';
const AREA_U = '<a class="H7" id="m-u-x">□</a>─<a class="H7" id="m-u-y">□</a>';

// 遊戲的地圖視窗：標題列、文字地圖（每區一塊）、anchor。anchorAt＝後備位置用的房間：anchor 的矩形在 100,100，那間房的矩形蓋住它
function mapWindow(page, { tableStyle = 'right:10px', areas = `<div id="m-t">${AREA_T}</div><div id="m-u" class="invisible">${AREA_U}</div>`, anchorAt = 'a' } = {}) {
  const doc = page.w.document;
  doc.body.insertAdjacentHTML('beforeend', `<div id="map_table" style="${tableStyle}"><span id="map_header">地圖 (<span data-default-grid="□">測試區</span>)</span><div id="map_wrapper">${areas}</div><div id="map_anchor"></div></div>`);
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
// 遊戲印出的房間畫面：出口行加後面的怪物行（※名稱(ID)）；3D 地圖只把這裡看到的怪畫成小人
const roomView = (page, exits, mobs = []) => page.output(`<span>測試房間 - \n    這裡是房間。\n    這裡明顯的出口是 ${exits}。\n${mobs.map(mob => `  ※${mob}\n`).join('')}</span>`);
const info = page => page.w.document.querySelector('[data-catworld-map3d-info]');
const hoverInfo = (page, on) => info(page).dispatchEvent(new page.w.MouseEvent(on ? 'mouseenter' : 'mouseleave'));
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
    assert.equal(infoText(page), '目前所在：a　玩家 2', 'one line, no mob part when there are none');
    hoverInfo(page, true);
    assert.equal(infoText(page), '目前所在：a\n玩家 2：p1、p2', 'the full list on hover');
    hoverInfo(page, false);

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
    assert.ok(await waitFor(() => fake(page).options && lastScene(page)?.knownMobs['t/b']));
    assert.equal(infoText(page), '目前所在：a', 'nothing here: just the room');
    fake(page).options.onHover('t/b');
    assert.equal(infoText(page), '滑過：b（客）　常出沒 1', 'hovering other rooms on the canvas updates the one line, with the data mobs as 常出沒');
    assert.equal(info(page).querySelector('span').style.color, 'rgb(139, 148, 158)', 'in grey');
    fake(page).options.onHover('t/c');
    assert.equal(infoText(page), '滑過：c　玩家 2');
    hoverInfo(page, true);
    assert.equal(infoText(page), '滑過：c\n玩家 2：p1、p2');
    hoverInfo(page, false);
    fake(page).options.onHover('t/b');
    hoverInfo(page, true);
    assert.equal(infoText(page), '滑過：b（客）\n沒有其他玩家\n常出沒：測試怪');
    assert.equal(info(page).lastElementChild.style.color, 'rgb(139, 148, 158)');
    hoverInfo(page, false);
    fake(page).options.onHover(null);
    assert.equal(infoText(page), '目前所在：a');
    located(page, 'b');
    assert.ok(await waitFor(() => lastScene(page).self === 't/b'));
    roomView(page, 'west 和 east', ['測試怪(test mob)']);
    assert.ok(await waitFor(() => /怪物 1/.test(infoText(page))), 'standing in the room counts the mobs it printed');
    hoverInfo(page, true);
    assert.match(infoText(page), /怪物：測試怪/);
    hoverInfo(page, false);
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
    assert.ok(await waitFor(() => lastScene(page)?.knownMobs['t/c']));
    assert.deepEqual(lastScene(page).knownMobs, { 't/b': ['測試怪(test mob)', '內建怪(built in)'], 't/c': ['內建怪二(built two)'] }, 'collected first, then the built-in ones');
    assert.deepEqual(lastScene(page).mobs, {}, 'but none of them is drawn: only mobs seen in your own room are');
    const value = { 't/a': { area: 't', room: 'a', areaName: '測試區', mobs: ['新怪(new mob)'], seen: 2 } };
    page.store.mapMonsters = value;
    page.changeListeners.forEach(listener => listener({ mapMonsters: { newValue: value } }, 'local'));
    assert.ok(await waitFor(() => lastScene(page).knownMobs['t/a']));
    assert.deepEqual(lastScene(page).knownMobs['t/a'], ['新怪(new mob)']);
    assert.deepEqual(lastScene(page).knownMobs['t/b'], ['內建怪(built in)'], 'the built-in ones stay');
    located(page, 'x', 'u');
    assert.ok(await waitFor(() => lastScene(page).area === 'u'));
    assert.deepEqual(lastScene(page).knownMobs, {}, 'only the shown area');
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

// ---------- 第一人稱、羅盤、記住視角、視窗大小 ----------
const modeButton = page => page.w.document.querySelector('[data-catworld-map3d-mode]');
const compass = page => page.w.document.querySelector('[data-catworld-map3d-compass]');
const dirLabel = (page, dir) => compass(page).querySelector(`[data-catworld-map3d-dir="${dir}"]`);
const key = (page, target, name) => {
  const event = new page.w.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
};
const handle = page => page.w.document.querySelector('[data-catworld-map3d-handle]');
const mouse = (page, target, type, x, y) => target.dispatchEvent(new page.w.MouseEvent(type, { clientX: x, clientY: y, buttons: type === 'mouseup' ? 0 : 1, bubbles: true, cancelable: true }));
async function firstPerson(page, at = 'a') {
  await ready(page, at);
  modeButton(page).click();
  assert.equal(compass(page).hidden, false);
}

ui('first person: the corner button switches between overhead and first person, the choice is saved and a new page starts with it', async () => {
  const page = await boot();
  let store;
  try {
    await ready(page);
    assert.equal(modeButton(page).textContent, '第一人稱');
    assert.equal(compass(page).hidden, true, 'no compass overhead');
    modeButton(page).click();
    assert.equal(modeButton(page).textContent, '俯視');
    assert.equal(compass(page).hidden, false);
    assert.equal(fake(page).modes.at(-1), 'first');
    assert.ok(await waitFor(() => page.store.map3dView?.mode === 'first'));
    store = JSON.parse(JSON.stringify(page.store));
    modeButton(page).click();
    assert.equal(fake(page).modes.at(-1), 'over');
    assert.ok(await waitFor(() => page.store.map3dView?.mode === 'over'));
  } finally { page.close(); }
  const again = await boot({ map3dView: store.map3dView });
  try {
    await ready(again);
    assert.ok(await waitFor(() => again.w.__map3d.modes.at(-1) === 'first'), 'the renderer is told to start in first person');
    assert.equal(modeButton(again).textContent, '俯視');
    assert.equal(compass(again).hidden, false);
  } finally { again.close(); }
});

ui('first person: left and right turn 45 degrees among the eight directions and send nothing; up and down send nothing for now', async () => {
  const page = await boot();
  try {
    await firstPerson(page);
    const box = page.w.document.querySelector('[data-catworld-map3d]');
    assert.equal(compass(page).dataset.facing, 's', 'starts facing south');
    assert.equal(key(page, box, 'ArrowRight').defaultPrevented, true);
    assert.equal(compass(page).dataset.facing, 'sw');
    assert.equal(fake(page).facings.at(-1), 'sw');
    key(page, box, 'ArrowLeft'); key(page, box, 'ArrowLeft'); key(page, box, 'ArrowLeft');
    assert.equal(compass(page).dataset.facing, 'e', 'sw -> s -> se -> e');
    for (let i = 0; i < 8; i += 1) key(page, box, 'ArrowRight');
    assert.equal(compass(page).dataset.facing, 'e', 'a full turn comes back');
    key(page, box, 'ArrowUp'); key(page, box, 'ArrowDown');
    await sleep(500);
    assert.deepEqual(page.sent, []);
  } finally { page.close(); }
});

ui('first person: the arrow keys are not taken while the focus is in the game input, nor overhead', async () => {
  const page = await boot();
  try {
    await firstPerson(page);
    const box = page.w.document.querySelector('[data-catworld-map3d]');
    page.w.document.getElementById('input').focus();
    const event = key(page, page.w.document.getElementById('input'), 'ArrowLeft');
    assert.equal(event.defaultPrevented, false, 'the game keeps its arrow key');
    assert.equal(compass(page).dataset.facing, 's');
    modeButton(page).click(); // 回俯視
    modeButton(page).click(); // 再回第一人稱（會把焦點給 3D 視窗）
    page.w.document.getElementById('input').focus();
    assert.notEqual(page.w.document.activeElement, box);
    assert.equal(key(page, page.w.document.getElementById('input'), 'ArrowRight').defaultPrevented, false);
    modeButton(page).click();
    assert.equal(key(page, box, 'ArrowRight').defaultPrevented, false, 'overhead does not take keys');
    assert.equal(compass(page).dataset.facing, 's');
  } finally { page.close(); }
});

ui('first person: focus goes to the 3D window on a click and the arrows work there', async () => {
  const page = await boot();
  try {
    await firstPerson(page);
    const box = page.w.document.querySelector('[data-catworld-map3d]');
    page.w.document.getElementById('input').focus();
    box.dispatchEvent(new page.w.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    assert.equal(page.w.document.activeElement, box);
    key(page, box, 'ArrowLeft');
    assert.equal(compass(page).dataset.facing, 'se');
  } finally { page.close(); }
});

// 遊戲的 window.onclick：點了任何不是文字框的地方，焦點不在輸入框就用 setTimeout 搶回輸入框（catworld.js）
ui('first person: the game\'s click handler does not take the focus back from the 3D window', async () => {
  const page = await boot();
  try {
    await firstPerson(page);
    const doc = page.w.document;
    const input = doc.getElementById('input');
    page.w.onclick = event => { if (event.target.type === 'text') return; if (doc.activeElement !== input) page.w.setTimeout(() => input.focus(), 0); };
    const box = doc.querySelector('[data-catworld-map3d]');
    input.focus();
    box.dispatchEvent(new page.w.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    box.dispatchEvent(new page.w.MouseEvent('click', { bubbles: true, cancelable: true }));
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(doc.activeElement, box, 'the 3D window keeps the focus after the click');
    key(page, box, 'ArrowLeft');
    assert.equal(compass(page).dataset.facing, 'se');
  } finally { page.close(); }
});

ui('first person: the compass shows the exits of your room in green, and moving to a neighbour turns you towards it', async () => {
  const page = await boot();
  try {
    await firstPerson(page);
    assert.deepEqual(['n', 'e', 'w'].map(dir => dirLabel(page, dir).dataset.open), ['false', 'true', 'false'], 'a has only an exit east');
    assert.equal(dirLabel(page, 'e').style.color, 'rgb(123, 216, 143)');
    assert.equal(dirLabel(page, 'w').style.color, 'rgb(72, 79, 88)');
    located(page, 'b');
    assert.ok(await waitFor(() => compass(page).dataset.facing === 'e'), 'walking east faces east');
    assert.equal(fake(page).facings.at(-1), 'e');
    assert.deepEqual(['w', 'e', 's'].map(dir => dirLabel(page, dir).dataset.open), ['true', 'true', 'false']);
    // 字維持正的：只有位置在變，沒有任何 rotate
    assert.doesNotMatch(dirLabel(page, 'n').style.transform, /rotate/);
    assert.notEqual(dirLabel(page, 'n').style.transform, dirLabel(page, 'e').style.transform);
  } finally { page.close(); }
});

ui('first person: selecting rooms is off and a standing selection is dropped', async () => {
  const page = await boot();
  try {
    await ready(page);
    select(page, 't/c');
    assert.notEqual(panelText(page), '');
    modeButton(page).click();
    assert.equal(panelText(page), '');
  } finally { page.close(); }
});

// 視窗大小：測試替 #map_table 補上矩形（jsdom 不排版）
function stubRect(page, left, top) {
  const table = page.w.document.getElementById('map_table');
  table.getBoundingClientRect = () => {
    const width = parseFloat(table.style.width) || 400, height = parseFloat(table.style.height) || 300;
    return { left, top, width, height, right: left + width, bottom: top + height };
  };
  return table;
}

ui('resize: dragging the bottom-right handle resizes the map window, the size is saved, the 3D container follows and the renderer is told', async () => {
  const page = await boot();
  try {
    mapWindow(page, { tableStyle: 'left:100px;top:50px' });
    const table = stubRect(page, 100, 50);
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => handle(page) && fake(page).scenes.length > 0));
    const refits = fake(page).refits;
    mouse(page, handle(page), 'mousedown', 500, 350);
    mouse(page, page.w.document, 'mousemove', 700, 450);
    assert.equal(table.style.width, '600px');
    assert.equal(table.style.height, '400px');
    assert.ok(fake(page).refits > refits);
    const box = page.w.document.querySelector('[data-catworld-map3d]');
    assert.equal(box.style.right, '0px', 'the container fills the enlarged window');
    assert.equal(box.style.bottom, '0px');
    assert.equal(page.store.map3dView?.width, undefined, 'saved when the mouse is released');
    mouse(page, page.w.document, 'mouseup', 700, 450);
    assert.ok(await waitFor(() => page.store.map3dView?.width === 600));
    assert.deepEqual([page.store.map3dView.width, page.store.map3dView.height], [600, 400]);
  } finally { page.close(); }
});

ui('resize: a saved size is applied when the feature is on, and switching it off gives the game window its own inline size and right back', async () => {
  const page = await boot({ map3dView: { mode: 'over', width: 405, height: 380 } });
  try {
    mapWindow(page, { tableStyle: 'right:10px' });
    const table = stubRect(page, 100, 50);
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => table.style.width === '405px'), 'the saved size is applied');
    assert.equal(table.style.height, '380px');
    assert.equal(table.style.right, '5px', 'the right edge moved with it, the left edge stays');
    table.style.top = '77px'; // 遊戲自己搬動視窗
    features(page, { map3d: false });
    assert.equal(table.style.width, '');
    assert.equal(table.style.height, '');
    assert.equal(table.style.right, '10px');
    assert.equal(table.style.top, '77px', 'what the game moved is left alone');
    assert.equal(table.hasAttribute('data-catworld-map3d-size'), false);
    assert.equal(handle(page), null);
  } finally { page.close(); }
});

ui('resize: a window the game had not sized and a bad saved size are left alone', async () => {
  const page = await boot({ map3dView: { mode: 'over', width: -5, height: 'x' } });
  try {
    mapWindow(page);
    const table = stubRect(page, 100, 50);
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => fake(page).scenes.length > 0));
    assert.equal(table.style.width, '');
    assert.equal(table.hasAttribute('data-catworld-map3d-size'), false);
  } finally { page.close(); }
});

// ---------- 第一人稱用方向鍵移動（試用）：zapFeatures.map3dKeys ----------
const keysOn = { map3d: true, map3dKeys: true };
const keyNote = page => page.w.document.querySelector('[data-catworld-map3d-keynote]');
const container3d = page => page.w.document.querySelector('[data-catworld-map3d]');
// 第一人稱、焦點在 3D 視窗、面向東（初始面向南，← 兩次：南 → 東南 → 東）
async function walker(page, at = 'a') {
  await firstPerson(page, at);
  container3d(page).dispatchEvent(new page.w.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  key(page, container3d(page), 'ArrowLeft');
  key(page, container3d(page), 'ArrowLeft');
  assert.equal(compass(page).dataset.facing, 'e');
}
// 「真的有送」的對照：站在 a 面向東按 ↑ 送出 e；之後 located 到 b，讓後面的按鍵不被「等位置更新」擋住
async function proveSending(page) {
  key(page, container3d(page), 'ArrowUp');
  assert.ok(await waitFor(() => page.sent.length === 1), 'the control press sends');
  assert.deepEqual(page.sent, ['e']);
  located(page, 'b');
  assert.ok(await waitFor(() => lastScene(page).self === 't/b'));
  await sleep(100);
}

ui('arrow keys: with the trial on, in first person with focus in the 3D window, up sends the direction you face once and does not move the figure by itself', async () => {
  const page = await boot({ zapFeatures: keysOn });
  try {
    await walker(page);
    assert.equal(key(page, container3d(page), 'ArrowUp').defaultPrevented, true);
    assert.ok(await waitFor(() => page.sent.length > 0));
    key(page, container3d(page), 'ArrowUp'); // 位置還沒更新就再按：不重複送
    await sleep(400);
    assert.deepEqual(page.sent, ['e']);
    assert.equal(lastScene(page).self, 't/a', 'the move only shows when the server reports the new room');
    assert.equal(compass(page).dataset.facing, 'e');
  } finally { page.close(); }
});

ui('arrow keys: down sends the opposite direction, and a press after the server reported the move goes through again', async () => {
  const page = await boot({ zapFeatures: keysOn });
  try {
    await walker(page);
    await proveSending(page); // 在 b，面向東（走過來）
    key(page, container3d(page), 'ArrowDown');
    assert.ok(await waitFor(() => page.sent.length === 2));
    assert.deepEqual(page.sent, ['e', 'w']);
  } finally { page.close(); }
});

ui('arrow keys: with the trial off up and down send nothing, and the box can be switched on and off while the page is open', async () => {
  const page = await boot({ zapFeatures: { map3d: true } });
  try {
    await walker(page);
    key(page, container3d(page), 'ArrowUp');
    await sleep(400);
    assert.deepEqual(page.sent, [], 'trial off');
    assert.equal(keyNote(page).hidden, true, 'and no message either');
    features(page, keysOn);
    await proveSending(page);
    features(page, { map3d: true });
    key(page, container3d(page), 'ArrowUp');
    key(page, container3d(page), 'ArrowDown');
    await sleep(400);
    assert.deepEqual(page.sent, ['e'], 'switched off again: nothing more');
  } finally { page.close(); }
});

ui('arrow keys: focus in the game input leaves the keys to the game', async () => {
  const page = await boot({ zapFeatures: keysOn });
  try {
    await walker(page);
    await proveSending(page);
    const input = page.w.document.getElementById('input');
    input.focus();
    assert.equal(key(page, input, 'ArrowUp').defaultPrevented, false);
    assert.equal(key(page, input, 'ArrowDown').defaultPrevented, false);
    await sleep(400);
    assert.deepEqual(page.sent, ['e']);
  } finally { page.close(); }
});

ui('arrow keys: a direction without an exit says 這個方向沒有路 in the warning colour, briefly, and sends nothing', async () => {
  const page = await boot({ zapFeatures: keysOn });
  try {
    await walker(page);
    await proveSending(page); // 在 b
    located(page, 'c'); // c 沒有任何出口
    assert.ok(await waitFor(() => lastScene(page).self === 't/c'));
    key(page, container3d(page), 'ArrowUp');
    assert.equal(keyNote(page).hidden, false);
    assert.match(keyNote(page).textContent, /這個方向沒有路/);
    assert.equal(keyNote(page).style.color, 'rgb(255, 179, 71)');
    key(page, container3d(page), 'ArrowDown');
    await sleep(400);
    assert.deepEqual(page.sent, ['e']);
    assert.ok(await waitFor(() => keyNote(page).hidden === true, 4000), 'the message goes away by itself');
  } finally { page.close(); }
});

ui('arrow keys: left and right only turn, even with the trial on', async () => {
  const page = await boot({ zapFeatures: keysOn });
  try {
    await walker(page);
    await proveSending(page);
    key(page, container3d(page), 'ArrowRight');
    key(page, container3d(page), 'ArrowLeft');
    key(page, container3d(page), 'ArrowLeft');
    await sleep(400);
    assert.deepEqual(page.sent, ['e']);
  } finally { page.close(); }
});

ui('arrow keys: overhead never sends, even with the trial on', async () => {
  const page = await boot({ zapFeatures: keysOn });
  try {
    await walker(page);
    await proveSending(page);
    modeButton(page).click(); // 俯視
    key(page, container3d(page), 'ArrowUp');
    key(page, container3d(page), 'ArrowDown');
    await sleep(400);
    assert.deepEqual(page.sent, ['e']);
  } finally { page.close(); }
});

ui('arrow keys: while the character is busy (status 忙碌) up and down send nothing, and work again afterwards', async () => {
  const page = await boot({ zapFeatures: keysOn });
  try {
    await walker(page);
    await proveSending(page); // 在 b，面向東
    // 狀態欄寫「忙碌」就是 charBusy()；用它而不用真人驗證視窗，因為視窗開著時送出佇列本來就不送，測不出 3D 這一層有沒有擋
    const status = page.w.document.body.appendChild(Object.assign(page.w.document.createElement('div'), { id: 'status', textContent: '忙碌' }));
    key(page, container3d(page), 'ArrowUp');
    await sleep(400);
    assert.deepEqual(page.sent, ['e'], 'busy: nothing');
    status.textContent = '正常';
    key(page, container3d(page), 'ArrowUp');
    assert.ok(await waitFor(() => page.sent.length === 2), 'idle again');
    assert.deepEqual(page.sent, ['e', 'e']);
  } finally { page.close(); }
});

ui('3d map: collected mobs come first, built-in ones after them, nothing twice, and a name the player removed (gone) stays out', async () => {
  const page = await boot({ mapMonsters: {
    't/b': { area: 't', room: 'b', areaName: '測試區', mobs: ['內建怪(built in)', '測試怪(test mob)'], seen: 1 },
    't/c': { area: 't', room: 'c', areaName: '測試區', mobs: ['新怪(new mob)'], gone: ['內建怪二(built two)'], seen: 1 },
  } }, BUILTIN);
  try {
    mapWindow(page);
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => lastScene(page)?.knownMobs['t/c']));
    assert.deepEqual(lastScene(page).knownMobs, { 't/b': ['內建怪(built in)', '測試怪(test mob)'], 't/c': ['新怪(new mob)'] });
  } finally { page.close(); }
});

// ---------- 孤兒（擴充功能重新載入後留在頁面上的舊程式） ----------
ui('3d map: an instance whose extension context died tears itself down on the next window change instead of hiding the game map again', async () => {
  const page = await bootPage({ preload: PRELOAD });
  try {
    mapWindow(page);
    let alive = true;
    const orphan = page.w.CatworldMap3dUI.attach({ doc: page.w.document, location: () => ({ key: 't/a', area: 't', room: 'a' }), visibleArea: () => 't', alive: () => alive });
    orphan.setEnabled(true);
    alive = false;
    const touched = [];
    new page.w.MutationObserver(records => touched.push(...records)).observe(wrapper(page), { attributes: true });
    openMap(page);
    await sleep(300);
    assert.deepEqual(touched, [], 'the shared attributes were never touched, not even briefly');
    assert.equal(wrapper(page).style.visibility, '', 'the orphan did not hide the game map');
    assert.equal(box(page), null);
    assert.equal(wrapper(page).hasAttribute('data-catworld-map3d-hidden'), false);
    assert.equal(fake(page).imports, 0);
  } finally { page.close(); }
});

ui('3d map: #map_table gets position relative only when it was static, the original inline value is kept in an attribute and comes back when the switch goes off', async () => {
  const page = await boot();
  try {
    mapWindow(page, { tableStyle: 'right:10px;position:static' });
    const table = page.w.document.getElementById('map_table');
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => table.style.position === 'relative'));
    assert.equal(table.getAttribute('data-catworld-map3d-position'), 'static');
    features(page, { map3d: false });
    assert.equal(table.style.position, 'static');
    assert.equal(table.hasAttribute('data-catworld-map3d-position'), false);
    assert.equal(table.style.right, '10px');
  } finally { page.close(); }
});

ui('3d map: the position an orphan left on #map_table is restored when a new script starts', async () => {
  const page = await bootPage({ preload: PRELOAD });
  try {
    mapWindow(page, { tableStyle: 'right:10px;position:relative' });
    const table = page.w.document.getElementById('map_table');
    table.setAttribute('data-catworld-map3d-position', '');
    page.w.CatworldMap3dUI.attach({ doc: page.w.document, location: () => null, visibleArea: () => '' });
    assert.equal(table.style.position, '');
    assert.equal(table.hasAttribute('data-catworld-map3d-position'), false);
    assert.equal(table.style.right, '10px');
  } finally { page.close(); }
});

// ---------- 真實遊戲的視窗：position fixed、用 bottom 定位（往下拖，視窗會往上長） ----------
// 測試替 #map_table 補上矩形：top 有 inline 值就用它，否則從 bottom 算（和瀏覽器排版一樣）；視窗高 768
function stubBottomAnchored(page) {
  const table = page.w.document.getElementById('map_table');
  table.getBoundingClientRect = () => {
    const width = parseFloat(table.style.width) || 400, height = parseFloat(table.style.height) || 300;
    const top = table.style.top !== '' ? parseFloat(table.style.top) : 768 - parseFloat(table.style.bottom) - height;
    return { left: 100, top, width, height, right: 100 + width, bottom: top + height };
  };
  return table;
}
const FIXED = 'position:fixed;left:100px;bottom:100px';

ui('resize: a bottom-anchored fixed window does not run away: the top edge is pinned, the size grows by exactly the pointer movement, and top and bottom come back on switch-off', async () => {
  const page = await boot();
  try {
    mapWindow(page, { tableStyle: FIXED });
    const table = stubBottomAnchored(page);
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => handle(page) && fake(page).scenes.length > 0));
    mouse(page, handle(page), 'mousedown', 500, 668); // 右下角：left 100 + 400、top 368 + 300
    for (const [x, y] of [[700, 700], [700, 700], [700, 700]]) mouse(page, page.w.document, 'mousemove', x, y);
    assert.equal(table.style.height, '332px', 'grew by exactly the 32px the pointer moved down, however many events');
    assert.equal(table.style.width, '600px');
    assert.equal(table.style.top, '', 'no inline top: the game moves this window by its bottom');
    assert.equal(table.style.bottom, '68px', 'the top edge stayed where it was: bottom shrank by what the height grew');
    assert.equal(table.getBoundingClientRect().top, 368, 'the top edge is where it was');
    mouse(page, page.w.document, 'mouseup', 700, 700);
    assert.ok(await waitFor(() => page.store.map3dView?.height === 332));
    features(page, { map3d: false });
    assert.equal(table.style.top, '');
    assert.equal(table.style.bottom, '100px');
    assert.equal(table.style.width, '');
    assert.equal(table.style.height, '');
    assert.equal(table.style.position, 'fixed');
  } finally { page.close(); }
});

ui('resize: a saved size that is bigger than the screen is clamped to the viewport and storage is not rewritten for that', async () => {
  const page = await boot({ map3dView: { mode: 'over', width: 5000, height: 3295 } });
  try {
    mapWindow(page, { tableStyle: FIXED });
    const table = stubBottomAnchored(page);
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => table.style.height !== ''));
    assert.equal(table.style.top, '');
    assert.equal(table.style.bottom, '0px', 'the top edge is where it was, the window ends at the bottom of the screen');
    assert.equal(table.style.height, '400px', 'innerHeight 768 - top 368');
    assert.equal(table.style.width, '924px', 'innerWidth 1024 - left 100');
    assert.equal(page.store.map3dView.height, 3295);
  } finally { page.close(); }
});

ui('resize: a window that the game anchors by an inline top and left is left where it is', async () => {
  const page = await boot();
  try {
    mapWindow(page, { tableStyle: 'position:fixed;left:100px;top:50px' });
    const table = stubBottomAnchored(page);
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => handle(page)));
    mouse(page, handle(page), 'mousedown', 500, 350);
    mouse(page, page.w.document, 'mousemove', 600, 400);
    assert.equal(table.style.top, '50px');
    assert.equal(table.style.height, '350px');
    mouse(page, page.w.document, 'mouseup', 600, 400);
    features(page, { map3d: false });
    assert.equal(table.style.top, '50px', 'the original inline top is back');
  } finally { page.close(); }
});

ui('resize: a bottom the game moved after our resize is not undone on switch-off', async () => {
  const page = await boot();
  try {
    mapWindow(page, { tableStyle: FIXED });
    const table = stubBottomAnchored(page);
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => handle(page)));
    mouse(page, handle(page), 'mousedown', 500, 668);
    mouse(page, page.w.document, 'mousemove', 600, 700);
    mouse(page, page.w.document, 'mouseup', 600, 700);
    table.style.bottom = '20px'; // 玩家拖標題列搬動視窗（遊戲改的是 bottom）
    features(page, { map3d: false });
    assert.equal(table.style.bottom, '20px', 'where the player put the window stays');
    assert.equal(table.style.top, '');
  } finally { page.close(); }
});

// ---------- 說明框不遮住畫面中央 ----------
ui('info box: one line by default (code, mark, player count, mob count), the full list only on hover, at most three names then how many', async () => {
  const page = await boot({ mapMonsters: { 't/a': { area: 't', room: 'a', areaName: '測試區', mobs: ['甲(a)', '乙(b)', '丙(c)', '丁(d)', '戊(e)'], seen: 1 } } });
  try {
    mapWindow(page);
    gmcp(page, 'map.sync', { name: 't', players: { a: ['p1', 'p2', 'p3', 'p4', 'p5'] } });
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => lastScene(page)?.knownMobs['t/a'] && lastScene(page).players['t/a']));
    roomView(page, 'east', ['甲(a)', '乙(b)', '丙(c)', '丁(d)', '戊(e)']);
    assert.ok(await waitFor(() => /怪物 5/.test(infoText(page))));
    assert.equal(infoText(page), '目前所在：a　玩家 5　怪物 5');
    assert.equal(info(page).style.maxWidth, '45%');
    assert.notEqual(info(page).style.pointerEvents, 'none', 'the box can be hovered');
    hoverInfo(page, true);
    assert.equal(infoText(page), '目前所在：a\n玩家 5：p1、p2、p3 等 5 位\n怪物：甲、乙、丙 等 5 種');
    hoverInfo(page, false);
    assert.equal(infoText(page), '目前所在：a　玩家 5　怪物 5');
  } finally { page.close(); }
});

ui('info box: a room with a mark shows it in the one line, and a room with up to three names lists them all when expanded', async () => {
  const page = await boot({ mapMonsters: { 't/b': { area: 't', room: 'b', areaName: '測試區', mobs: ['甲(a)', '乙(b)', '丙(c)'], seen: 1 } } });
  try {
    mapWindow(page);
    located(page, 'b');
    openMap(page);
    assert.ok(await waitFor(() => lastScene(page)?.knownMobs['t/b']));
    assert.equal(infoText(page), '目前所在：b（客）', 'the data mobs are not claimed for the room you stand in');
    roomView(page, 'west 和 east', ['甲(a)', '乙(b)', '丙(c)']);
    assert.ok(await waitFor(() => /怪物 3/.test(infoText(page))));
    assert.equal(infoText(page), '目前所在：b（客）　怪物 3');
    hoverInfo(page, true);
    assert.equal(infoText(page), '目前所在：b（客）\n沒有其他玩家\n怪物：甲、乙、丙');
  } finally { page.close(); }
});

// ---------- 上下樓：出口行裡的 up、down 與帶方向的（northup 等） ----------
const exitsLine = (page, words) => page.output(`<span>測試房間 - \n    這裡是房間。\n    這裡明顯的出口是 ${words}。\n</span>`);
const levelCell = (page, which) => compass(page).querySelector(`[data-catworld-map3d-level="${which}"]`);
const updown = (page, key) => lastScene(page).rooms.find(room => room.key === key).updown;

ui('up/down: arriving in a room records its exits when it has an up or down one, and the scene carries them', async () => {
  const page = await boot();
  try {
    await ready(page);
    exitsLine(page, 'east、northup 和 down');
    assert.ok(await waitFor(() => page.store.map3dExits?.['t/a'], 3000), 'recorded under the room you stand in');
    assert.deepEqual(JSON.parse(JSON.stringify(page.store.map3dExits['t/a'])), ['e', 'nu', 'd'], 'all exits, so a plain one can be told from the compound one');
    assert.ok(await waitFor(() => updown(page, 't/a').length === 2));
    assert.deepEqual(updown(page, 't/a'), [{ cmd: 'nu', dir: 'n', up: true }, { cmd: 'd', dir: null, up: false }]);
    assert.deepEqual(updown(page, 't/b'), [], 'other rooms have none');
  } finally { page.close(); }
});

ui('up/down: a room with only plain exits records nothing, and a room that lost its stairs is forgotten', async () => {
  const page = await boot({ map3dExits: { 't/a': ['e', 'u'] } });
  try {
    await ready(page);
    assert.equal(updown(page, 't/a').length, 1);
    exitsLine(page, 'east');
    assert.ok(await waitFor(() => page.store.map3dExits['t/a'] === undefined, 3000));
    assert.ok(await waitFor(() => updown(page, 't/a').length === 0));
    located(page, 'b');
    assert.ok(await waitFor(() => lastScene(page).self === 't/b'));
    exitsLine(page, 'west 和 east');
    await sleep(900);
    assert.deepEqual(JSON.parse(JSON.stringify(page.store.map3dExits)), {});
  } finally { page.close(); }
});

ui('up/down: several exit lines inside the settle window (run, or typing fast) record only the last one, for the room you end in', async () => {
  const page = await boot();
  try {
    await ready(page);
    exitsLine(page, 'east 和 up');
    exitsLine(page, 'west 和 down');
    assert.ok(await waitFor(() => page.store.map3dExits?.['t/a'], 3000));
    assert.deepEqual([...page.store.map3dExits['t/a']], ['w', 'd'], 'the last view wins');
  } finally { page.close(); }
});

ui('up/down: the first-person compass has 上 and 下 cells, green when the room has any up or down exit', async () => {
  const page = await boot({ map3dExits: { 't/a': ['e', 'nd'] } });
  try {
    await firstPerson(page);
    assert.equal(levelCell(page, 'up').dataset.open, 'false');
    assert.equal(levelCell(page, 'down').dataset.open, 'true', 'a compound down exit counts');
    assert.equal(levelCell(page, 'down').style.color, 'rgb(123, 216, 143)');
    assert.equal(levelCell(page, 'up').style.color, 'rgb(72, 79, 88)');
    located(page, 'b');
    assert.ok(await waitFor(() => levelCell(page, 'down').dataset.open === 'false'));
  } finally { page.close(); }
});

ui('up/down walking: when the map joins two rooms eastward but the room only has eastup, the run text and the sent command use eu', async () => {
  const page = await boot({ map3dExits: { 't/a': ['eu'] } });
  try {
    await ready(page);
    select(page, 't/b');
    assert.match(panelText(page), /\beu\b/);
    assert.doesNotMatch(panelText(page), /run/);
    select(page, 't/c');
    assert.match(panelText(page), /run eu e/);
    go(page).click();
    assert.ok(await waitFor(() => page.sent.length === 1));
    assert.deepEqual(page.sent, ['run eu e']);
  } finally { page.close(); }
});

ui('up/down walking: a single step sends the compound exit bare', async () => {
  const page = await boot({ map3dExits: { 't/a': ['eu'] } });
  try {
    await ready(page);
    select(page, 't/b');
    go(page).click();
    assert.ok(await waitFor(() => page.sent.length === 1));
    assert.deepEqual(page.sent, ['eu']);
  } finally { page.close(); }
});

ui('up/down walking: with no record, a record of another room, or a plain east exit next to the compound one, the plain direction is sent', async () => {
  for (const exits of [{}, { 't/b': ['eu'] }, { 't/a': ['e', 'eu'] }]) {
    const page = await boot({ map3dExits: exits });
    try {
      await ready(page);
      select(page, 't/b');
      assert.match(panelText(page), /\be\b/);
      assert.doesNotMatch(panelText(page), /eu/);
      go(page).click();
      assert.ok(await waitFor(() => page.sent.length === 1));
      assert.deepEqual(page.sent, ['e'], JSON.stringify(exits));
    } finally { page.close(); }
  }
});

ui('up/down walking: the arrow keys send the compound exit too, and in a room whose only northward exit is northup there is a step and no warning', async () => {
  const page = await boot({ zapFeatures: keysOn, map3dExits: { 't/a': ['eu', 'nu'] } });
  try {
    await walker(page); // 面向東
    key(page, container3d(page), 'ArrowUp');
    assert.ok(await waitFor(() => page.sent.length === 1));
    assert.deepEqual(page.sent, ['eu']);
    located(page, 'b');
    assert.ok(await waitFor(() => lastScene(page).self === 't/b'));
    located(page, 'a');
    assert.ok(await waitFor(() => lastScene(page).self === 't/a'));
    await sleep(1600); // 等過「剛送出一步」的保護時間
    key(page, container3d(page), 'ArrowRight'); // 從 b 走回 a 之後面向西：西 → 西北 → 北
    key(page, container3d(page), 'ArrowRight');
    assert.equal(compass(page).dataset.facing, 'n');
    key(page, container3d(page), 'ArrowUp');
    assert.ok(await waitFor(() => page.sent.length === 2));
    assert.deepEqual(page.sent, ['eu', 'nu']);
    assert.equal(keyNote(page).hidden, true, 'no 這個方向沒有路 for a way that exists');
  } finally { page.close(); }
});

// ---------- 動態效果（樹搖、雲飄）：zapFeatures.map3dMotion，缺值＝開 ----------
ui('motion: the renderer is told to animate by default and the setting is followed live', async () => {
  const page = await boot();
  try {
    await ready(page);
    assert.equal(fake(page).motions.at(-1), true, 'missing key = on');
    features(page, { map3d: true, map3dMotion: false });
    assert.equal(fake(page).motions.at(-1), false);
    features(page, { map3d: true, map3dMotion: true });
    assert.equal(fake(page).motions.at(-1), true);
    features(page, { map3d: true });
    assert.equal(fake(page).motions.at(-1), true, 'back to missing = on');
  } finally { page.close(); }
});

ui('motion: switched off in the settings before the renderer exists, the renderer starts without motion', async () => {
  const page = await boot({ zapFeatures: { map3d: true, map3dMotion: false } });
  try {
    await ready(page);
    assert.equal(fake(page).motions[0], false);
    assert.ok(!fake(page).motions.includes(true), 'never animated');
  } finally { page.close(); }
});

ui('motion: a change made while the map window was never opened is applied when the renderer is created later', async () => {
  const page = await boot();
  try {
    mapWindow(page);
    located(page, 'a');
    features(page, { map3d: true, map3dMotion: false });
    openMap(page);
    assert.ok(await waitFor(() => fake(page).options));
    assert.equal(fake(page).motions.at(-1), false);
  } finally { page.close(); }
});

// ---------- 自己的立牌（角色動畫的圖） ----------
const localAssets = names => message => (message?.type === 'CHARACTER_ASSETS_PROBE' ? { ok: true, local: names } : {});
const spriteOf = page => { const sprite = lastScene(page).selfSprite; return sprite ? JSON.parse(JSON.stringify(sprite)) : null; };
const animationRoot = page => page.w.document.getElementById('catworld-character-panel').shadowRoot;
const bootWithArt = (store, local) => bootPage({ preload: PRELOAD, initialStore: { zapFeatures: { map3d: true }, ...store }, respond: localAssets(local) });

ui('self sprite: with the character animation on and the image available the scene gets the idle cell of the current weapon row, null otherwise', async () => {
  const page = await bootWithArt({ characterAnimationEnabled: true }, ['characters']);
  try {
    await ready(page);
    assert.ok(await waitFor(() => spriteOf(page) !== null), 'the sprite arrives');
    assert.deepEqual(spriteOf(page), { url: 'assets/characters.png', cols: 8, rows: 6, col: 0, row: 0, combat: { from: 4, count: 4, ms: 720 } }); // 戰鬥時播的格子：後四欄，和角色動畫面板的 cw-combat 一樣的速度
  } finally { page.close(); }
  const off = await bootWithArt({}, ['characters']);
  try {
    await ready(off);
    await sleep(500);
    assert.equal(spriteOf(off), null, 'animation off: the block figure');
  } finally { off.close(); }
  const none = await bootWithArt({ characterAnimationEnabled: true }, []);
  try {
    await ready(none);
    await sleep(500);
    assert.equal(spriteOf(none), null, 'no image there: the block figure');
  } finally { none.close(); }
});

ui('self sprite: it follows the weapon and the switch of the character animation while the page is open', async () => {
  const page = await bootWithArt({ characterAnimationEnabled: true }, ['characters']);
  try {
    await ready(page);
    assert.ok(await waitFor(() => spriteOf(page) !== null));
    const select = animationRoot(page).querySelector('select[aria-label="武器"]');
    select.value = '刀';
    select.dispatchEvent(new page.w.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => spriteOf(page)?.row === 1), 'another weapon is another row');
    page.changeListeners.forEach(listener => listener({ characterAnimationEnabled: { newValue: false } }, 'local'));
    assert.ok(await waitFor(() => spriteOf(page) === null), 'animation switched off: back to the block figure');
  } finally { page.close(); }
});

// ---------- 怪物小人只畫自己這間房真的看到的 ----------
const DATA_MOBS = { 't/a': { area: 't', room: 'a', areaName: '測試區', mobs: ['資料怪甲(d1)', '資料怪乙(d2)'], seen: 1 }, 't/b': { area: 't', room: 'b', areaName: '測試區', mobs: ['資料怪丙(d3)'], seen: 1 } };

ui('real mobs: data-only mobs draw no figures anywhere, in your room before a room view or in other rooms', async () => {
  const page = await boot({ mapMonsters: DATA_MOBS });
  try {
    await ready(page);
    assert.ok(await waitFor(() => lastScene(page).knownMobs['t/a']));
    await sleep(700);
    assert.deepEqual(lastScene(page).mobs, {});
    assert.deepEqual(Object.keys(lastScene(page).knownMobs).sort(), ['t/a', 't/b'], 'the data is still there for the info box');
  } finally { page.close(); }
});

ui('real mobs: your room shows exactly the mobs the room view printed', async () => {
  const page = await boot({ mapMonsters: DATA_MOBS });
  try {
    await ready(page);
    roomView(page, 'east', ['真怪甲(r1)', '真怪乙(r2)', '真怪丙(r3)']);
    assert.ok(await waitFor(() => lastScene(page).mobs['t/a']));
    assert.deepEqual(lastScene(page).mobs, { 't/a': ['真怪甲(r1)', '真怪乙(r2)', '真怪丙(r3)'] }, 'not the data ones, and no other room');
  } finally { page.close(); }
});

ui('real mobs: a later look with fewer mobs replaces the list, and an empty room view clears it', async () => {
  const page = await boot();
  try {
    await ready(page);
    roomView(page, 'east', ['真怪甲(r1)', '真怪乙(r2)']);
    assert.ok(await waitFor(() => lastScene(page).mobs['t/a']?.length === 2));
    roomView(page, 'east', ['真怪乙(r2)']);
    assert.ok(await waitFor(() => lastScene(page).mobs['t/a']?.length === 1));
    assert.deepEqual(lastScene(page).mobs, { 't/a': ['真怪乙(r2)'] });
    roomView(page, 'east', []);
    assert.ok(await waitFor(() => lastScene(page).mobs['t/a'] === undefined));
  } finally { page.close(); }
});

ui('real mobs: moving to another room clears them until that room prints its own view', async () => {
  const page = await boot({ mapMonsters: DATA_MOBS });
  try {
    await ready(page);
    roomView(page, 'east', ['真怪甲(r1)']);
    assert.ok(await waitFor(() => lastScene(page).mobs['t/a']));
    located(page, 'b');
    assert.ok(await waitFor(() => lastScene(page).self === 't/b'));
    assert.deepEqual(lastScene(page).mobs, {}, 'nothing in the new room until it shows its view');
    roomView(page, 'west 和 east', ['真怪丁(r4)']);
    assert.ok(await waitFor(() => lastScene(page).mobs['t/b']));
    assert.deepEqual(lastScene(page).mobs, { 't/b': ['真怪丁(r4)'] });
  } finally { page.close(); }
});

ui('real mobs: several room views in a row (run, or typing fast) draw the mobs of the last view, in the room you end in', async () => {
  const page = await boot();
  try {
    await ready(page);
    roomView(page, 'east', ['真怪甲(r1)']);
    roomView(page, 'west 和 east', ['真怪乙(r2)']);
    assert.ok(await waitFor(() => lastScene(page).mobs['t/a']));
    assert.deepEqual(lastScene(page).mobs['t/a'], ['真怪乙(r2)'], 'only the last view, not the rooms passed through');
  } finally { page.close(); }
});

ui('real mobs: other rooms list the data mobs as grey 常出沒, truncated like the rest, and nothing when there is no data', async () => {
  const page = await boot({ mapMonsters: { 't/b': { area: 't', room: 'b', areaName: '測試區', mobs: ['甲(a)', '乙(b)', '丙(c)', '丁(d)'], seen: 1 } } });
  try {
    await ready(page);
    assert.ok(await waitFor(() => lastScene(page).knownMobs['t/b']));
    fake(page).options.onHover('t/b');
    assert.equal(infoText(page), '滑過：b（客）　常出沒 4');
    hoverInfo(page, true);
    assert.equal(infoText(page), '滑過：b（客）\n沒有其他玩家\n常出沒：甲、乙、丙 等 4 種');
    hoverInfo(page, false);
    fake(page).options.onHover('t/c');
    assert.equal(infoText(page), '滑過：c', 'no data: nothing about mobs');
  } finally { page.close(); }
});

// ---------- 打怪時：每隻的狀態與巡怪正在打的那一隻 ----------
ui('fight marks: the scene carries the state of every mob the room view printed, and nobody is the target when no hunt fights', async () => {
  const page = await boot();
  try {
    await ready(page);
    roomView(page, 'east', ['真怪甲(r1) <忙碌中>', '真怪乙(r2) <昏迷不醒>', '真怪丙(r3)']);
    assert.ok(await waitFor(() => lastScene(page).mobs['t/a']));
    assert.deepEqual(lastScene(page).mobs, { 't/a': ['真怪甲(r1)', '真怪乙(r2)', '真怪丙(r3)'] }, 'the names stay as they were');
    assert.deepEqual(lastScene(page).mobStates, { 't/a': [{ state: '忙碌中', target: false }, { state: '昏迷不醒', target: false }, { state: '', target: false }] });
  } finally { page.close(); }
});

ui('fight marks: the mob the hunt is fighting is the target, matched by position and name, and the mark goes when the fight is over', async () => {
  const { SCALE, boot: bootHunt, MOB, mobsAt, world, huntText, click, say, FIGHT, MOB_LINE } = huntWorld;
  const page = await bootHunt({ scale: SCALE, preload: PRELOAD, initialStore: { zapFeatures: { map3d: true } } });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntPicks = { t: [MOB] };
    const game = world(page, { at: 'a', looks: { c: { lines: ['  ※另一隻怪(other mob) [fight][kill]', MOB_LINE] } }, script: (command, { say: tell }) => {
      if (command.startsWith('fight')) { tell('你對著測試怪喝道：「看招！」'); return true; } // 開打了，怪不倒
      return false;
    } });
    openMap(page);
    assert.ok(await waitFor(() => fake(page).scenes.length > 0));
    click(page, '.hstart');
    assert.ok(await waitFor(() => lastScene(page).mobStates?.['t/c']?.some(mob => mob.target), 6000), `${huntText(page)} ${game.log.join('|')}`);
    assert.deepEqual(lastScene(page).mobs['t/c'], ['另一隻怪(other mob)', '測試怪(test mob)']);
    assert.deepEqual(lastScene(page).mobStates['t/c'].map(mob => mob.target), [false, true], 'the second line is the one being fought');
    say(page, '測試怪死了。');
    assert.ok(await waitFor(() => !lastScene(page).mobStates?.['t/c']?.some(mob => mob.target), 6000), 'the mark is gone after the fight');
  } finally { page.close(); }
});

// ---------- 遊戲自己的拖曳（標題列）要一直能用：遊戲的程式用 inline 的 bottom 定位地圖視窗，從不設 top ----------
// 照遊戲 catworld.js 的寫法：#map_header 按下去記 bottom 與 left，window 的 mousemove 在 target.top 有值時算 top，否則算 bottom
function installGameDrag(page) {
  const w = page.w, doc = w.document;
  const view = doc.getElementById('map_table');
  let target = null, bottom = 0, left = 0, top = 0;
  doc.getElementById('map_header').onmousedown = event => {
    target = view.style;
    bottom = parseInt(target.bottom) + event.clientY;
    left = parseInt(target.left) - event.clientX;
    top = parseInt(target.top) - event.clientY; // 遊戲沒有替地圖設過 top：有值就是別人（我們）寫的，算出來會是 NaN 或舊值
  };
  w.onmousemove = event => {
    if (!target) return;
    if (target.top) target.top = `${top + event.clientY}px`;
    else target.bottom = `${Math.max(0, bottom - event.clientY)}px`;
    target.left = `${left + event.clientX}px`;
  };
  w.onmouseup = () => { target = null; };
  return view;
}
// 在標題列按下、移到 y2：回傳遊戲讓視窗動到哪（inline bottom 與 top）
function dragTitle(page, view, y1, y2) {
  const header = page.w.document.getElementById('map_header');
  header.dispatchEvent(new page.w.MouseEvent('mousedown', { clientX: 300, clientY: y1, bubbles: true }));
  page.w.dispatchEvent(new page.w.MouseEvent('mousemove', { clientX: 300, clientY: y2 }));
  page.w.dispatchEvent(new page.w.MouseEvent('mouseup', { clientX: 300, clientY: y2 }));
  return { bottom: view.style.bottom, top: view.style.top };
}

ui('game drag: the title bar still moves the window before a resize, after a resize and after a saved size was applied; no inline top is ever left', async () => {
  const page = await boot();
  try {
    mapWindow(page, { tableStyle: FIXED });
    const table = stubBottomAnchored(page);
    installGameDrag(page);
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => handle(page) && fake(page).scenes.length > 0));
    assert.deepEqual(dragTitle(page, table, 500, 450), { bottom: '150px', top: '' }, 'before: the game moves it by its bottom');
    mouse(page, handle(page), 'mousedown', 500, 668);
    mouse(page, page.w.document, 'mousemove', 700, 700);
    mouse(page, page.w.document, 'mouseup', 700, 700);
    assert.equal(table.style.top, '', 'our resize does not pin a top');
    const afterResize = table.style.bottom;
    const moved = dragTitle(page, table, 500, 450);
    assert.equal(moved.top, '', 'after the resize the game still has no top');
    assert.equal(moved.bottom, `${parseInt(afterResize) + 50}px`, 'and its drag moved the window');
    features(page, { map3d: false });
    assert.equal(table.style.top, '');
    assert.equal(table.style.bottom, moved.bottom, 'what the game moved is kept');
  } finally { page.close(); }
});

ui('game drag: with a saved size applied on load the title bar moves the window too', async () => {
  const page = await boot({ map3dView: { mode: 'over', width: 500, height: 330 } });
  try {
    mapWindow(page, { tableStyle: FIXED });
    const table = stubBottomAnchored(page);
    installGameDrag(page);
    located(page, 'a');
    openMap(page);
    assert.ok(await waitFor(() => table.style.height === '330px'));
    assert.equal(table.style.top, '');
    const before = parseInt(table.style.bottom);
    assert.deepEqual(dragTitle(page, table, 500, 450), { bottom: `${before + 50}px`, top: '' });
  } finally { page.close(); }
});

ui('game drag: an old pinned top from 1.232.x (recorded in the size attribute) is undone when the script starts', async () => {
  const page = await bootPage({ preload: PRELOAD });
  try {
    mapWindow(page, { tableStyle: 'position:fixed;left:100px;top:368px;bottom:auto;width:600px;height:332px' });
    const table = page.w.document.getElementById('map_table');
    table.setAttribute('data-catworld-map3d-size', JSON.stringify({ width: '', height: '', right: '', top: '', bottom: '100px', pinnedTop: '368px' }));
    page.w.CatworldMap3dUI.attach({ doc: page.w.document, location: () => null, visibleArea: () => '' });
    assert.equal(table.style.top, '', 'no top any more');
    assert.equal(table.style.bottom, '100px', 'the game anchoring is back');
    assert.equal(table.style.width, '');
    assert.equal(table.hasAttribute('data-catworld-map3d-size'), false);
  } finally { page.close(); }
});

// ---------- 打鬥動作：對手、武器、傷害事件 ----------
ui('combat: the scene names the opponent and which mob it is (the first awake one with that name), with the character animation off', async () => {
  const page = await boot();
  try {
    await ready(page);
    roomView(page, 'east', ['真怪(r1) <昏迷不醒>', '真怪(r2)', '真怪(r3)']);
    assert.ok(await waitFor(() => lastScene(page).mobs['t/a']));
    assert.equal(lastScene(page).combat, null, 'no fight yet');
    page.output('<span>看起來真怪想殺死你！\n</span>');
    assert.ok(await waitFor(() => lastScene(page).combat), 'the tracker feeds the 3D map even though the character animation is off');
    assert.deepEqual(lastScene(page).combat, { opponent: '真怪', index: 1 }, 'the knocked-out one is skipped');
    page.output('<span>真怪死了。\n</span>');
    assert.ok(await waitFor(() => lastScene(page).combat === null, 3000));
  } finally { page.close(); }
});

ui('combat: a fight with nobody in the room view to match still gives the opponent, with no mob', async () => {
  const page = await boot();
  try {
    await ready(page);
    page.output('<span>看起來真怪想殺死你！\n</span>');
    assert.ok(await waitFor(() => lastScene(page).combat));
    assert.deepEqual(lastScene(page).combat, { opponent: '真怪', index: -1 });
  } finally { page.close(); }
});

ui('combat: the mob the hunt fights is the one in motion, not the first mob with the same name', async () => {
  const { SCALE, boot: bootHunt, MOB, mobsAt, world, huntText, click, MOB_LINE } = huntWorld;
  const page = await bootHunt({ scale: SCALE, preload: PRELOAD, initialStore: { zapFeatures: { map3d: true } } });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntPicks = { t: [MOB] };
    const game = world(page, { at: 'a', looks: { c: { lines: ['  ※測試怪(test mob 1) [fight][kill]', MOB_LINE] } }, script: (command, { say: tell }) => {
      if (command.startsWith('fight')) { tell('你對著測試怪喝道：「看招！」'); return true; }
      return false;
    } });
    openMap(page);
    assert.ok(await waitFor(() => fake(page).scenes.length > 0));
    click(page, '.hstart');
    assert.ok(await waitFor(() => lastScene(page).combat && lastScene(page).mobStates?.['t/c']?.some(mob => mob.target), 6000), `${huntText(page)} ${game.log.join('|')}`);
    assert.deepEqual(lastScene(page).combat, { opponent: '測試怪', index: 1 }, 'the target (second line), not the first mob of that name');
  } finally { page.close(); }
});

ui('combat: the main weapon is in the scene and follows the setting', async () => {
  const page = await boot({ mainWeapon: '劍' });
  try {
    await ready(page);
    assert.ok(await waitFor(() => lastScene(page).weapon === '劍'));
    page.store['mainWeapon@小明'] = '鞭';
    page.changeListeners.forEach(listener => listener({ 'mainWeapon@小明': { newValue: '鞭' } }, 'local'));
    assert.ok(await waitFor(() => lastScene(page).weapon === '鞭'));
  } finally { page.close(); }
  const none = await boot();
  try {
    await ready(none);
    assert.equal(lastScene(none).weapon, '', 'not set: empty');
  } finally { none.close(); }
});

ui('damage: the renderer is told about the hits you deal and take, with the fighting mob, and the same line is not sent twice', async () => {
  const page = await boot();
  try {
    await ready(page);
    roomView(page, 'east', ['野狼(w1)']);
    assert.ok(await waitFor(() => lastScene(page).mobs['t/a']));
    page.output('<span>看起來野狼想殺死你！\n\n</span>'); // 真實輸出裡每一招之間有空行
    assert.ok(await waitFor(() => lastScene(page).combat?.index === 0));
    page.output('<span>你一招「春風拂柳」纏繞住野狼的前腳！\n結果只聽見野狼一聲慘嚎！\n造成了 667 點割傷。\n( 野狼受傷過重。 )\n</span>');
    assert.ok(await waitFor(() => hits(page).length === 1));
    assert.deepEqual(hits(page), [{ side: 'out', amount: 667, index: 0 }]);
    page.output('<span>\n野狼撲上來張嘴往你的左肩狠狠地一咬！\n造成了 90 點咬傷。\n</span>');
    assert.ok(await waitFor(() => hits(page).length === 2));
    assert.deepEqual(hits(page)[1], { side: 'in', amount: 90, index: 0 });
    await sleep(700);
    assert.equal(hits(page).length, 2, 'the refresh timer does not replay them');
  } finally { page.close(); }
});

ui('damage: a hit line whose attacker is unclear sends nothing, and with the motion switch off the hits are still sent (the renderer is the one that does not play them)', async () => {
  const page = await boot({ zapFeatures: { map3d: true, map3dMotion: false } });
  try {
    await ready(page);
    page.output('<span>老虎撲了過來！\n造成了 50 點咬傷。\n</span>');
    await sleep(500);
    assert.deepEqual(hits(page), []);
    page.output('<span>你一劍刺出！\n造成了 70 點刺傷。\n</span>');
    assert.ok(await waitFor(() => hits(page).length === 1));
    assert.equal(fake(page).motions.at(-1), false);
  } finally { page.close(); }
});

// ---------- 血條：正在打的那隻怪的血量（狀態句）與自己的氣（selfHealth，繪製器自己每幀讀） ----------
const mobHealth = page => Array.from(fake(page).mobHealth, text => JSON.parse(text)); // null＝清掉
const startFight = async (page, mobs, opponent, index) => {
  roomView(page, 'east', mobs);
  assert.ok(await waitFor(() => lastScene(page).mobs['t/a']));
  page.output(`<span>看起來${opponent}想殺死你！\n\n</span>`);
  assert.ok(await waitFor(() => lastScene(page).combat?.index === index));
};
const wound = (page, name, pct) => page.output(`<span>\n你一劍刺出！\n( ${name}看起來已經力不從心了。 )${pct === undefined ? '' : ` [${pct}%]`}\n</span>`);

ui('hp: the status line of the mob you fight is sent with its index and percentage, or the table value when the line has no percentage', async () => {
  const page = await boot();
  try {
    await ready(page);
    await startFight(page, ['野狼(w1)', '老虎(t1)'], '老虎', 1);
    wound(page, '老虎', 39.3);
    assert.ok(await waitFor(() => mobHealth(page).length === 1));
    assert.deepEqual(mobHealth(page)[0], { index: 1, pct: 39.3 });
    wound(page, '老虎');
    assert.ok(await waitFor(() => mobHealth(page).length === 2));
    assert.deepEqual(mobHealth(page)[1], { index: 1, pct: 35 });
  } finally { page.close(); }
});

ui('hp: a status line of a mob you are not fighting, or of somebody outside the room, sends nothing', async () => {
  const page = await boot();
  try {
    await ready(page);
    await startFight(page, ['野狼(w1)', '老虎(t1)'], '老虎', 1);
    wound(page, '野狼', 20.5);
    wound(page, '獅子', 20.5);
    page.output('<span>( 你看起來已經力不從心了。 )\n</span>');
    await sleep(600);
    assert.deepEqual(mobHealth(page), []);
  } finally { page.close(); }
});

ui('hp: the health is dropped when the opponent or its index changes, and the next status line starts over', async () => {
  const page = await boot();
  try {
    await ready(page);
    await startFight(page, ['野狼(w1)', '老虎(t1)'], '老虎', 1);
    wound(page, '老虎', 50.2);
    assert.ok(await waitFor(() => mobHealth(page).length === 1));
    page.output('<span>老虎死了。\n看起來野狼想殺死你！\n\n</span>');
    assert.ok(await waitFor(() => lastScene(page).combat?.opponent === '野狼'));
    assert.ok(await waitFor(() => mobHealth(page).at(-1) === null), 'the tiger health is dropped once the opponent changes');
    wound(page, '野狼', 90.1);
    assert.ok(await waitFor(() => mobHealth(page).at(-1)?.pct === 90.1));
    assert.deepEqual(mobHealth(page).at(-1), { index: 0, pct: 90.1 });
  } finally { page.close(); }
});

ui('hp: with three mobs of the same name the status line cannot tell which one it is about, so the health only goes down: 74.9, 79.5, 89.6 keeps 74.9', async () => {
  const page = await boot();
  try {
    await ready(page);
    await startFight(page, ['玄．蜂(b1)', '玄．蜂(b2)', '玄．蜂(b3)'], '玄．蜂', 0);
    wound(page, '玄．蜂', 74.9);
    assert.ok(await waitFor(() => mobHealth(page).length === 1));
    wound(page, '玄．蜂', 79.5);
    wound(page, '玄．蜂', 89.6);
    await sleep(600);
    assert.deepEqual(mobHealth(page), [{ index: 0, pct: 74.9 }], 'the higher values are dropped');
    wound(page, '玄．蜂', 60.3);
    assert.ok(await waitFor(() => mobHealth(page).length === 2));
    assert.deepEqual(mobHealth(page)[1], { index: 0, pct: 60.3 });
  } finally { page.close(); }
});

// 房間畫面的名字帶門派頭銜（「紅花會 幫眾」），戰鬥訊息與狀態句只寫「幫眾」：同名與否要照頭銜後面的名字比
ui('hp: three titled mobs (紅花會 幫眾) whose status lines only say 幫眾 still count as the same name, so the health only goes down', async () => {
  const page = await boot();
  try {
    await ready(page);
    await startFight(page, ['紅花會 幫眾(red pupil)', '紅花會 幫眾(red pupil)', '紅花會 幫眾(red pupil)'], '幫眾', 0);
    wound(page, '幫眾', 74.9);
    assert.ok(await waitFor(() => mobHealth(page).length === 1));
    wound(page, '幫眾', 89.6);
    await sleep(600);
    assert.deepEqual(mobHealth(page), [{ index: 0, pct: 74.9 }], 'the higher value is another 幫眾 and is dropped');
  } finally { page.close(); }
});

// 巡怪給的對手名是房間畫面的名字（帶門派頭銜「紅花會 高級幫眾」），狀態句與招式只寫「高級幫眾」：照名字結尾對得上
ui('hp: while the hunt fights a titled mob (紅花會 高級幫眾) its status lines (高級幫眾…) still give the health', async () => {
  const { SCALE, boot: bootHunt, mobsIn, world, huntText, click } = huntWorld;
  const page = await bootHunt({ scale: SCALE, preload: PRELOAD, initialStore: { zapFeatures: { map3d: true } } });
  try {
    const titled = '紅花會 高級幫眾(red pupil)';
    page.store.mapMonsters = mobsIn(titled, 'c');
    page.store.mapHuntPicks = { t: [titled] };
    const game = world(page, { at: 'a', looks: { c: { lines: [`  ※${titled} [fight][kill]`] } }, script: (command, { say: tell }) => {
      if (command.startsWith('fight')) { tell('你對著高級幫眾說道：在下領教壯士的高招！'); return true; }
      return false;
    } });
    openMap(page);
    assert.ok(await waitFor(() => fake(page).scenes.length > 0));
    click(page, '.hstart');
    assert.ok(await waitFor(() => lastScene(page).combat?.index === 0, 6000), `${huntText(page)} ${game.log.join('|')} ${JSON.stringify(lastScene(page).combat)}`);
    page.output('<span>\n高級幫眾感到一陣噁心，龍形氣勁已灌入體內而造成 375 傷害！！！\n( 高級幫眾氣喘吁吁，看起來狀況並不太好。 ) [63.5%]\n</span>');
    assert.ok(await waitFor(() => mobHealth(page).length > 0), JSON.stringify(lastScene(page).combat));
    assert.deepEqual(mobHealth(page).at(-1), { index: 0, pct: 63.5 });
    // 怪打你的傷害句也一樣只寫「高級幫眾」：算成被打（紅字）
    page.output('<span>\n高級幫眾使出一招「游龍穿雲」，浪極嘯一挺撞向你胸口！\n結果造成一處嚴重傷口。\n造成了 142 點挫傷。\n</span>');
    assert.ok(await waitFor(() => hits(page).some(hit => hit.side === 'in' && hit.amount === 142)), JSON.stringify(hits(page)));
  } finally { page.close(); }
});

ui('death: while the hunt fights a titled mob (紅花會 高級幫眾) the line 高級幫眾死了。 lays that mob down', async () => {
  const { SCALE, boot: bootHunt, mobsIn, world, huntText, click } = huntWorld;
  const page = await bootHunt({ scale: SCALE, preload: PRELOAD, initialStore: { zapFeatures: { map3d: true } } });
  try {
    const titled = '紅花會 高級幫眾(red pupil)';
    page.store.mapMonsters = mobsIn(titled, 'c');
    page.store.mapHuntPicks = { t: [titled] };
    const game = world(page, { at: 'a', looks: { c: { lines: [`  ※${titled} [fight][kill]`] } }, script: (command, { say: tell }) => {
      if (command.startsWith('fight')) { tell('你對著高級幫眾說道：在下領教壯士的高招！'); return true; }
      return false;
    } });
    openMap(page);
    assert.ok(await waitFor(() => fake(page).scenes.length > 0));
    click(page, '.hstart');
    assert.ok(await waitFor(() => lastScene(page).combat?.index === 0, 6000), `${huntText(page)} ${game.log.join('|')} ${JSON.stringify(lastScene(page).combat)}`);
    page.output('<span>\n高級幫眾死了。\n</span>');
    assert.ok(await waitFor(() => Object.values(lastScene(page).mobStates ?? {}).some(list => list[0]?.dead === true)), JSON.stringify(lastScene(page).mobStates));
  } finally { page.close(); }
});

ui('hp: with one mob of that name the latest line wins, so 40 then 60 follows up to 60', async () => {
  const page = await boot();
  try {
    await ready(page);
    await startFight(page, ['玄．蜂(b1)', '野狼(w1)'], '玄．蜂', 0);
    wound(page, '玄．蜂', 40);
    assert.ok(await waitFor(() => mobHealth(page).length === 1));
    wound(page, '玄．蜂', 60);
    assert.ok(await waitFor(() => mobHealth(page).length === 2));
    assert.deepEqual(mobHealth(page).at(-1), { index: 0, pct: 60 });
  } finally { page.close(); }
});

ui('hp: the renderer is given selfHealth, which reads the game kee over its maximum each time it is called, and NaN when the game shows none', async () => {
  const page = await boot();
  try {
    await ready(page);
    const read = () => fake(page).options.selfHealth();
    assert.ok(Number.isNaN(read()), 'no kee on the page yet');
    page.w.document.body.insertAdjacentHTML('beforeend', '<span id="kee">50</span><span id="eff_kee">200</span>');
    assert.equal(read(), 25);
    page.w.document.getElementById('kee').textContent = '200';
    assert.equal(read(), 100, 'read again on every call, not only when new output arrives');
  } finally { page.close(); }
});

// ---------- 死亡：正在打的那隻「<名字>死了。」就倒在地上（mobStates 的 dead），下一次房間畫面才換 ----------
const deadOf = page => (lastScene(page).mobStates?.['t/a'] ?? []).map(mob => Boolean(mob.dead));

ui('death: the line "<opponent>死了。" marks the fought mob (by index) dead, and it stays dead after the fight is gone', async () => {
  const page = await boot();
  try {
    await ready(page);
    await startFight(page, ['野狼(w1)', '老虎(t1)'], '老虎', 1);
    assert.deepEqual(deadOf(page), [false, false]);
    page.output('<span>\n  老虎死了。  \n</span>');
    assert.ok(await waitFor(() => deadOf(page)[1]), JSON.stringify(lastScene(page).mobStates));
    assert.deepEqual(deadOf(page), [false, true], 'only the tiger');
    await sleep(700);
    assert.deepEqual(deadOf(page), [false, true], 'still dead when the refresh timer runs again');
    assert.ok(await waitFor(() => lastScene(page).combat === null), 'the fight is over');
    assert.deepEqual(deadOf(page), [false, true]);
  } finally { page.close(); }
});

ui('death: a death line that is not the fought mob (another name, another mob in the room, 你, an echoed command, inside a sentence) marks nobody', async () => {
  const page = await boot();
  try {
    await ready(page);
    await startFight(page, ['野狼(w1)', '老虎(t1)'], '老虎', 1);
    page.output('<span>\n獅子死了。\n野狼死了。\n你死了。\n&gt; 老虎死了。\n他說老虎死了。\n</span>');
    await sleep(700);
    assert.deepEqual(deadOf(page), [false, false]);
    assert.equal(lastScene(page).combat?.index, 1, 'the fight goes on');
  } finally { page.close(); }
});

ui('death: a death line with no fight going on marks nobody', async () => {
  const page = await boot();
  try {
    await ready(page);
    roomView(page, 'east', ['野狼(w1)']);
    assert.ok(await waitFor(() => lastScene(page).mobs['t/a']));
    page.output('<span>\n野狼死了。\n</span>');
    await sleep(700);
    assert.deepEqual(deadOf(page), [false]);
  } finally { page.close(); }
});

ui('death: a new room view (l) or walking to another room clears the dead mark', async () => {
  const page = await boot();
  try {
    await ready(page);
    await startFight(page, ['野狼(w1)', '老虎(t1)'], '老虎', 1);
    page.output('<span>\n老虎死了。\n</span>');
    assert.ok(await waitFor(() => deadOf(page)[1]));
    roomView(page, 'east', ['野狼(w1)', '老虎(t1)']);
    assert.ok(await waitFor(() => deadOf(page).length === 2 && !deadOf(page)[1], 4000), 'l again: the tiger is listed again and stands');
  } finally { page.close(); }
});

ui('death: the dead mob is not the one you fight next when another mob has the same name', async () => {
  const page = await boot();
  try {
    await ready(page);
    await startFight(page, ['玄．蜂(b1)', '玄．蜂(b2)'], '玄．蜂', 0);
    page.output('<span>\n玄．蜂死了。\n看起來玄．蜂想殺死你！\n\n</span>');
    assert.ok(await waitFor(() => deadOf(page)[0]));
    assert.ok(await waitFor(() => lastScene(page).combat?.index === 1), JSON.stringify(lastScene(page).combat));
    assert.deepEqual(deadOf(page), [true, false]);
  } finally { page.close(); }
});

ui('death: a titled opponent (紅花會 高級幫眾) dies with the line 高級幫眾死了。', async () => {
  const page = await boot();
  try {
    await ready(page);
    await startFight(page, ['紅花會 高級幫眾(red pupil)', '野狼(w1)'], '高級幫眾', 0);
    page.output('<span>\n高級幫眾死了。\n</span>');
    assert.ok(await waitFor(() => deadOf(page)[0]), JSON.stringify(lastScene(page).mobStates));
    assert.deepEqual(deadOf(page), [true, false]);
  } finally { page.close(); }
});

// 商人的 list：印出商品清單時繪製器彈出貨品卷軸（一批輸出只彈一次），一般輸出不彈；什麼指令都不送
ui('shop: a list output pops the goods scroll once, ordinary output does not, and nothing is sent', async () => {
  const page = await boot();
  try {
    await ready(page);
    page.output('<span>你對店小二說道：你好。\n</span>');
    await sleep(300);
    assert.equal(fake(page).shops, 0);
    const sent = page.sent.length;
    page.output('<span>商人現在有賣以下貨物：\n 1 黃金鎖鍊              價格：60S       2 虹色項鍊              價格：22S     \n 3 笨重的金刀            價格：32S\n</span>');
    assert.ok(await waitFor(() => fake(page).shops === 1));
    await sleep(500);
    assert.equal(fake(page).shops, 1, 'the refresh timer does not pop it again');
    assert.equal(page.sent.length, sent);
  } finally { page.close(); }
});

// ---------- 怪物立牌（角色動畫的怪物圖） ----------
const MOB_ART_ASSETS = ['characters', 'monsters', 'enemy-unknown', 'red-flower-member'];
const mobArtOf = (page, key = 't/a') => { const art = lastScene(page).mobArt?.[key]; return art ? JSON.parse(JSON.stringify(art)) : null; };

ui('mob art: with the character animation on every mob in your room gets the animation art of its name, unknown names the generic image, in the order of scene.mobs', async () => {
  const page = await bootWithArt({ characterAnimationEnabled: true }, MOB_ART_ASSETS);
  try {
    await ready(page);
    roomView(page, 'east', ['野狼(wolf)', '紅花會 幫眾(red pupil)', '無名怪(nobody)']);
    assert.ok(await waitFor(() => mobArtOf(page)));
    assert.deepEqual(mobArtOf(page), [
      { url: 'assets/monsters.png', col: 0, row: 0, cols: 3, rows: 2 },
      { url: 'assets/red-flower-member.png', col: 0, row: 0, cols: 1, rows: 1 },
      { url: 'assets/enemy-unknown.png', col: 0, row: 0, cols: 1, rows: 1 },
    ]);
  } finally { page.close(); }
});

ui('mob art: animation off or no image means no art (null for each mob, so the renderer keeps the block figures), and it follows the switch while the page is open', async () => {
  const off = await bootWithArt({}, MOB_ART_ASSETS);
  try {
    await ready(off);
    roomView(off, 'east', ['野狼(wolf)', '無名怪(nobody)']);
    assert.ok(await waitFor(() => lastScene(off).mobs['t/a']));
    assert.deepEqual(mobArtOf(off), [null, null]);
  } finally { off.close(); }
  const none = await bootWithArt({ characterAnimationEnabled: true }, []);
  try {
    await ready(none);
    roomView(none, 'east', ['野狼(wolf)']);
    assert.ok(await waitFor(() => lastScene(none).mobs['t/a']));
    await sleep(500);
    assert.deepEqual(mobArtOf(none), [null]);
  } finally { none.close(); }
  const page = await bootWithArt({ characterAnimationEnabled: true }, MOB_ART_ASSETS);
  try {
    await ready(page);
    roomView(page, 'east', ['野狼(wolf)']);
    assert.ok(await waitFor(() => mobArtOf(page)?.[0]));
    page.changeListeners.forEach(listener => listener({ characterAnimationEnabled: { newValue: false } }, 'local'));
    assert.ok(await waitFor(() => mobArtOf(page)?.[0] === null), 'switched off: back to the block figures');
  } finally { page.close(); }
});

// ---------- 窩夫樓的溫泉 ----------
const titleView = (page, title) => page.output(`<span>${title} - \n    這裡是房間。\n    這裡明顯的出口是 east。\n</span>`);
const springsOf = page => JSON.parse(JSON.stringify(lastScene(page).springs));

ui('spring: the room where the 窩夫樓 title was printed is in scene.springs, stays after you leave, and other titles or none add nothing', async () => {
  const page = await boot();
  try {
    await ready(page);
    assert.deepEqual(springsOf(page), [], 'never saw the inn: empty');
    titleView(page, '客店');
    await sleep(900);
    assert.deepEqual(springsOf(page), [], 'another title adds nothing');
    titleView(page, '窩夫樓');
    assert.ok(await waitFor(() => springsOf(page).length === 1, 3000), 'the room you stand in');
    assert.deepEqual(springsOf(page), ['t/a']);
    located(page, 'b');
    assert.ok(await waitFor(() => lastScene(page).self === 't/b'));
    titleView(page, '客店');
    await sleep(900);
    assert.deepEqual(springsOf(page), ['t/a'], 'still there after you left');
    located(page, 'c');
    assert.ok(await waitFor(() => lastScene(page).self === 't/c'));
    titleView(page, '窩夫樓');
    assert.ok(await waitFor(() => springsOf(page).length === 2, 3000), 'the ground floor title counts');
    assert.deepEqual(springsOf(page).sort(), ['t/a', 't/c']);
  } finally { page.close(); }
});

const tubsOf = page => JSON.parse(JSON.stringify(lastScene(page).tubs));

ui('tub: the room where the 天福樓 title was printed is in scene.tubs (not springs); the two upstairs titles add to neither', async () => {
  const page = await boot();
  try {
    await ready(page);
    assert.deepEqual(tubsOf(page), [], 'never saw the inn: empty');
    titleView(page, '窩夫樓二樓');
    await sleep(900);
    assert.deepEqual(springsOf(page), [], '窩夫樓二樓 is not a spring');
    assert.deepEqual(tubsOf(page), []);
    titleView(page, '天福樓二樓');
    await sleep(900);
    assert.deepEqual(tubsOf(page), [], '天福樓二樓 is not a tub');
    assert.deepEqual(springsOf(page), []);
    titleView(page, '天福樓');
    assert.ok(await waitFor(() => tubsOf(page).length === 1, 3000), 'the room you stand in');
    assert.deepEqual(tubsOf(page), ['t/a']);
    assert.deepEqual(springsOf(page), [], 'a tub is not a spring');
    titleView(page, '窩夫樓');
    await sleep(100);
    titleView(page, '客店');
    await sleep(900);
    assert.deepEqual(springsOf(page), [], 'the title changed before the wait ended: nothing recorded');
  } finally { page.close(); }
});

// ---------- 店裡的室內（有標記的格子、客店、客房） ----------
const interiorsOf = page => JSON.parse(JSON.stringify(lastScene(page).interiors));

ui('interior: marked rooms get their shop kind; the 客房 / 客店 title records the room (only exactly those), upstairs or other titles and a title that changed before the wait record nothing', async () => {
  const page = await boot();
  try {
    await ready(page);
    assert.deepEqual(interiorsOf(page), { 't/b': '客' }, 'the marked room only');
    titleView(page, '客房二樓');
    await sleep(900);
    titleView(page, '客店二樓');
    await sleep(900);
    assert.deepEqual(interiorsOf(page), { 't/b': '客' }, 'upstairs and other titles add nothing');
    titleView(page, '客房');
    assert.ok(await waitFor(() => interiorsOf(page)['t/a'], 3000), 'the room you stand in');
    assert.deepEqual(interiorsOf(page), { 't/a': 'guest-room', 't/b': '客' });
    located(page, 'c');
    assert.ok(await waitFor(() => lastScene(page).self === 't/c'));
    titleView(page, '客店');
    assert.ok(await waitFor(() => interiorsOf(page)['t/c'], 3000));
    assert.deepEqual(interiorsOf(page), { 't/a': 'guest-room', 't/b': '客', 't/c': 'roadside-inn' });
    located(page, 'b');
    assert.ok(await waitFor(() => lastScene(page).self === 't/b'));
    titleView(page, '客房');
    await sleep(100);
    titleView(page, '大街');
    await sleep(900);
    assert.equal(interiorsOf(page)['t/b'], '客', 'the title changed before the wait ended: the mark stays');
    assert.equal(interiorsOf(page)['t/a'], 'guest-room', 'still there after you left');
  } finally { page.close(); }
});

ui('interior: 窩夫樓二樓 (upstairs of the hot spring inn) is a guest room; 窩夫樓 itself stays the hot spring', async () => {
  const page = await boot();
  try {
    await ready(page);
    titleView(page, '窩夫樓二樓');
    assert.ok(await waitFor(() => interiorsOf(page)['t/a'], 3000), JSON.stringify(interiorsOf(page)));
    assert.equal(interiorsOf(page)['t/a'], 'guest-room');
    assert.deepEqual(JSON.parse(JSON.stringify(lastScene(page).springs ?? [])), [], 'upstairs is not a spring');
  } finally { page.close(); }
});

ui('interior: 天福樓二樓 and its bedroom 臥房 are guest rooms; 天福樓 itself stays the tub', async () => {
  const page = await boot();
  try {
    await ready(page);
    titleView(page, '天福樓二樓');
    assert.ok(await waitFor(() => interiorsOf(page)['t/a'], 3000), JSON.stringify(interiorsOf(page)));
    assert.equal(interiorsOf(page)['t/a'], 'guest-room');
    assert.deepEqual(JSON.parse(JSON.stringify(lastScene(page).tubs ?? [])), [], 'upstairs is not a tub');
    located(page, 'c');
    assert.ok(await waitFor(() => lastScene(page).self === 't/c'));
    titleView(page, '臥房');
    assert.ok(await waitFor(() => interiorsOf(page)['t/c'], 3000), JSON.stringify(interiorsOf(page)));
    assert.equal(interiorsOf(page)['t/c'], 'guest-room');
  } finally { page.close(); }
});

ui('interior: a hot spring or tub room keeps its pool even with a 客房 / 客店 title', async () => {
  const page = await boot();
  try {
    await ready(page);
    titleView(page, '客房');
    assert.ok(await waitFor(() => interiorsOf(page)['t/a'], 3000));
    titleView(page, '窩夫樓');
    assert.ok(await waitFor(() => springsOf(page).length === 1, 3000));
    assert.equal(interiorsOf(page)['t/a'], undefined, 'the spring wins');
    located(page, 'c');
    assert.ok(await waitFor(() => lastScene(page).self === 't/c'));
    titleView(page, '天福樓');
    assert.ok(await waitFor(() => tubsOf(page).length === 1, 3000));
    titleView(page, '客店');
    await sleep(900);
    assert.deepEqual(tubsOf(page), ['t/c']);
    assert.equal(interiorsOf(page)['t/c'], undefined, 'recorded as a tub first; the tub still wins when the room is also titled 客店');
  } finally { page.close(); }
});

ui('interior: in first person in a room with an interior only that room\'s players reach the renderer (mobs are only ever your room\'s); overhead and plain rooms get everyone', async () => {
  const page = await boot();
  try {
    await ready(page, 'b');
    gmcp(page, 'map.sync', { name: 't', players: { a: ['p1'], b: ['p3'], c: ['p4'] } });
    roomView(page, 'east', ['野狼(wolf)']);
    assert.ok(await waitFor(() => Object.keys(lastScene(page).players).length === 3 && lastScene(page).mobs['t/b']));
    modeButton(page).click();
    assert.ok(await waitFor(() => fake(page).modes.at(-1) === 'first' && Object.keys(lastScene(page).players).length === 1));
    assert.deepEqual(Object.keys(lastScene(page).players), ['t/b'], 'first person in the 客 room: only this room');
    assert.deepEqual(lastScene(page).mobs['t/b'], ['野狼(wolf)'], 'your own room\'s mob stays');
    located(page, 'a');
    assert.ok(await waitFor(() => lastScene(page).self === 't/a' && Object.keys(lastScene(page).players).length === 3), 'a room without an interior: everyone');
    located(page, 'b');
    assert.ok(await waitFor(() => lastScene(page).self === 't/b' && Object.keys(lastScene(page).players).length === 1));
    modeButton(page).click();
    assert.ok(await waitFor(() => fake(page).modes.at(-1) === 'over' && Object.keys(lastScene(page).players).length === 3), 'overhead: everyone again');
  } finally { page.close(); }
});

// ---------- 其他玩家的立牌（設定頁「玩家外觀」清單＋角色動畫的圖） ----------
const PLAYER_ART_ASSETS = ['characters', 'nearby-players', 'player-fenrir-practice', 'player-bamboo'];
const playerArtOf = (page, key = 't/a') => { const art = lastScene(page).playerArt?.[key]; return art ? JSON.parse(JSON.stringify(art)) : null; };
const GENERIC_SHEET = col => ({ url: 'assets/nearby-players.png', cols: 3, rows: 1, col, row: 0 });
async function withPlayers(page, players) {
  await ready(page);
  gmcp(page, 'map.sync', { name: 't', players });
  assert.ok(await waitFor(() => lastScene(page).players['t/a']));
}

ui('player art: players nobody listed get a generic character by their own ID (same every time, whoever else is in the room), in the order of scene.players', async () => {
  const page = await bootWithArt({ characterAnimationEnabled: true }, PLAYER_ART_ASSETS);
  try {
    await withPlayers(page, { a: ['p1', 'p2', 'p3'], b: ['p3'] });
    assert.ok(await waitFor(() => playerArtOf(page)?.[0]));
    assert.deepEqual(playerArtOf(page), [GENERIC_SHEET(1), GENERIC_SHEET(2), GENERIC_SHEET(0)]);
    assert.deepEqual(playerArtOf(page, 't/b'), [GENERIC_SHEET(0)], 'p3 alone looks like p3 with company');
  } finally { page.close(); }
  const again = await bootWithArt({ characterAnimationEnabled: true }, PLAYER_ART_ASSETS);
  try {
    await withPlayers(again, { a: ['p2'] });
    assert.ok(await waitFor(() => playerArtOf(again)?.[0]));
    assert.deepEqual(playerArtOf(again), [GENERIC_SHEET(2)], 'another page load, another list: still the same one for p2');
  } finally { again.close(); }
});

ui('player art: a listed ID gets the look the list says (animation skins take their idle cell, generic names their column); bad lines and unlisted players do not', async () => {
  const list = 'p1 = Fenrir\np2＝竹筍\np3 = 女俠\np4 = 熊\nnot a line';
  const page = await bootWithArt({ characterAnimationEnabled: true, map3dPlayerLooks: list }, PLAYER_ART_ASSETS);
  try {
    await withPlayers(page, { a: ['p1', 'p2', 'p3', 'p4', 'p5'] });
    assert.ok(await waitFor(() => playerArtOf(page)?.[0]));
    assert.deepEqual(playerArtOf(page), [
      { url: 'assets/player-fenrir-practice.png', cols: 8, rows: 6, col: 0, row: 0 },
      { url: 'assets/player-bamboo.png', cols: 8, rows: 6, col: 0, row: 0 },
      GENERIC_SHEET(2),
      GENERIC_SHEET(1), // p4: 熊 is not a look, so the hash decides (和尚)
      GENERIC_SHEET(2), // p5
    ]);
  } finally { page.close(); }
});

ui('player art: animation off, or the image of a look not downloaded, means null for that player (the renderer keeps the block figure)', async () => {
  const off = await bootWithArt({ map3dPlayerLooks: 'p1 = Fenrir' }, PLAYER_ART_ASSETS);
  try {
    await withPlayers(off, { a: ['p1', 'p2'] });
    await sleep(500);
    assert.deepEqual(playerArtOf(off), [null, null]);
  } finally { off.close(); }
  const partial = await bootWithArt({ characterAnimationEnabled: true, map3dPlayerLooks: 'p1 = Fenrir' }, ['characters', 'nearby-players']);
  try {
    await withPlayers(partial, { a: ['p1', 'p2'] });
    assert.ok(await waitFor(() => playerArtOf(partial)?.[1]));
    assert.deepEqual(playerArtOf(partial), [null, GENERIC_SHEET(2)], 'Fenrir sheet missing: p1 is a block figure, p2 still has its generic one');
  } finally { partial.close(); }
});

ui('player art: changing the list while the page is open changes the art without a reload, and clearing it goes back to the generic characters', async () => {
  const page = await bootWithArt({ characterAnimationEnabled: true }, PLAYER_ART_ASSETS);
  try {
    await withPlayers(page, { a: ['p1'] });
    assert.ok(await waitFor(() => playerArtOf(page)?.[0]));
    assert.deepEqual(playerArtOf(page), [GENERIC_SHEET(1)]);
    page.changeListeners.forEach(listener => listener({ map3dPlayerLooks: { newValue: 'p1 = 竹筍' } }, 'local'));
    assert.ok(await waitFor(() => playerArtOf(page)?.[0]?.url === 'assets/player-bamboo.png'), 'now a bamboo shoot');
    page.changeListeners.forEach(listener => listener({ map3dPlayerLooks: { oldValue: 'p1 = 竹筍' } }, 'local'));
    assert.ok(await waitFor(() => playerArtOf(page)?.[0]?.url === 'assets/nearby-players.png'), 'list removed: generic again');
  } finally { page.close(); }
});

// ---------- 特攻特效：放招冷卻圈（#perform 裡的 div 開始跑 cooldown 動畫）開始時，繪製器收到一個事件帶正在打的那隻 ----------
const PERFORM = `document.body.insertAdjacentHTML('beforeend', '<div id=perform><div></div></div>'); document.getElementById('perform').firstElementChild.getAnimations = () => [{ playState: 'running' }];`;
const fireSpecial = page => {
  const event = new page.w.Event('animationstart', { bubbles: true });
  Object.defineProperty(event, 'animationName', { value: 'cooldown' });
  page.w.document.getElementById('perform').firstElementChild.dispatchEvent(event);
};

ui('special: the cooldown starting while you fight sends one event with the fought mob index (and again for the next special)', async () => {
  const page = await boot({}, PERFORM);
  try {
    await ready(page);
    await startFight(page, ['野狼(w1)', '老虎(t1)'], '老虎', 1);
    fireSpecial(page);
    assert.ok(await waitFor(() => specials(page).length === 1));
    assert.deepEqual(specials(page), [{ index: 1 }]);
    fireSpecial(page);
    assert.ok(await waitFor(() => specials(page).length === 2));
  } finally { page.close(); }
});

ui('special: a mob in the room but no fight sends nothing', async () => {
  const page = await boot({}, PERFORM);
  try {
    await ready(page);
    roomView(page, 'east', ['野狼(w1)']);
    assert.ok(await waitFor(() => lastScene(page).mobs['t/a']));
    fireSpecial(page);
    await sleep(400);
    assert.deepEqual(specials(page), []);
  } finally { page.close(); }
});

ui('special: while the 3D map is not drawing (map window closed) or the switch is off nothing is sent', async () => {
  const page = await boot({}, PERFORM);
  try {
    await ready(page);
    await startFight(page, ['野狼(w1)'], '野狼', 0);
    closeMap(page);
    assert.ok(await waitFor(() => fake(page).calls.at(-1) === 'visible:false'));
    fireSpecial(page);
    await sleep(400);
    assert.deepEqual(specials(page), [], 'not drawing');
  } finally { page.close(); }
  const off = await bootPage({ preload: PRELOAD + PERFORM });
  try {
    await sleep(300);
    fireSpecial(off);
    await sleep(300);
    assert.deepEqual(specials(off), [], 'switch off');
  } finally { off.close(); }
});

// ---------- 撿屍：「你從<名字>的屍體身上搜出<東西>。」一整行一個事件，帶東西名字、是不是錢、倒下那隻的序號，沒有就 -1 ----------
ui('loot: each 搜出 line is one event (three lines, three events)', async () => {
  const page = await boot();
  try {
    await ready(page);
    page.output('<span>\n你從暴風魔龜的屍體身上搜出一些黃金。\n你從暴風魔龜的屍體身上搜出一件魔龜甲。\n你從高級幫眾的屍體身上搜出一些銀子。\n</span>');
    assert.ok(await waitFor(() => loots(page).length === 3));
    assert.deepEqual(loots(page), [
      { index: -1, item: '一些黃金', money: true },
      { index: -1, item: '一件魔龜甲', money: false },
      { index: -1, item: '一些銀子', money: true },
    ], 'no dead mob: at your own feet, item name without the 。, money flag');
  } finally { page.close(); }
});

ui('loot: with a dead mob in the room the event carries its index', async () => {
  const page = await boot();
  try {
    await ready(page);
    await startFight(page, ['野狼(w1)', '老虎(t1)'], '老虎', 1);
    page.output('<span>\n老虎死了。\n</span>');
    assert.ok(await waitFor(() => deadOf(page)[1]));
    page.output('<span>\n你從老虎的屍體身上搜出一些黃金。\n</span>');
    assert.ok(await waitFor(() => loots(page).length === 1));
    assert.deepEqual(loots(page), [{ index: 1, item: '一些黃金', money: true }]);
  } finally { page.close(); }
});

ui('loot: other lines, echoed commands and half sentences send nothing', async () => {
  const page = await boot();
  try {
    await ready(page);
    page.output('<span>\n&gt; 你從老虎的屍體身上搜出一些黃金。\n他說你從老虎的屍體身上搜出一些黃金。\n你從老虎的屍體身上搜不出什麼。\n你撿起一把劍。\n你從背包裡拿出一些黃金。\n</span>');
    await sleep(500);
    assert.deepEqual(loots(page), []);
  } finally { page.close(); }
});

ui('weather: starts clear, each weather line sets the scene weather, unrelated output keeps the last one', async () => {
  const page = await boot();
  try {
    await ready(page);
    assert.equal(lastScene(page).weather, 'clear', 'no weather line yet');
    const cases = [
      ['    天空雷電交加，嘩啦嘩啦地下著傾盆大雨。', 'storm'],
      ['    天空落下斑斑白雪。', 'snow'],
      ['    蔚藍的天上，白色的雲徐徐的伸著懶腰。', 'cloudy'],
      ['    一輪明月掛在夜空中，灑下銀色的月光。', 'night'],
      ['    天空下著淅瀝瀝的小雨。', 'rain'],
      ['    天空中萬里無雲。', 'clear'],
    ];
    for (const [text, weather] of cases) {
      page.output(`<span>\n這裡是一條石板路。\n${text}\n這裡明顯的出口是 east。\n</span>`);
      assert.ok(await waitFor(() => lastScene(page).weather === weather), `${text} → ${weather}`);
    }
    page.output('<span>\n    天空雷電交加，嘩啦嘩啦地下著傾盆大雨。\n</span>');
    assert.ok(await waitFor(() => lastScene(page).weather === 'storm'));
    page.output('<span>\n你撿起一把劍。\n    這裡是一條石板路。\n</span>');
    await sleep(300);
    assert.equal(lastScene(page).weather, 'storm', 'unrelated output keeps the previous weather');
  } finally { page.close(); }
});

ui('weather: echoed commands and chat that mention the sky are not weather', async () => {
  const page = await boot();
  try {
    await ready(page);
    page.output('<span>\n&gt;     天空雷電交加，下著傾盆大雨。\n小明說：天空落下斑斑白雪。\n天空落下斑斑白雪。\n</span>');
    await sleep(300);
    assert.equal(lastScene(page).weather, 'clear');
  } finally { page.close(); }
});

// ---------- 騎馬（俯視）：房間描述的人物列記下誰騎什麼馬 ----------
const plainOf = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const persons = (page, lines) => page.output(`<span>測試房間 - \n    這裡是房間。\n    這裡明顯的出口是 east。\n${lines.map(line => `  ${line}\n`).join('')}</span>`);
const RIDER_ASSETS = [...PLAYER_ART_ASSETS, 'player-fenrir-mount-redhare', 'player-fenrir-mount-holy'];

ui('mount: riders seen in a room description are remembered per ID (wherever they go) and forgotten when seen on foot; combat lines change nothing', async () => {
  const page = await boot();
  try {
    await ready(page);
    gmcp(page, 'map.sync', { name: 't', players: { a: ['p1', 'p2'], b: ['p3'] } });
    assert.ok(await waitFor(() => lastScene(page).players['t/b']));
    assert.deepEqual(plainOf(lastScene(page).playerMounts), {}, 'nobody seen yet');
    persons(page, ['「稱號」甲騎著白馬(P1)', '普通百姓 乙(p2)']);
    assert.ok(await waitFor(() => lastScene(page).playerMounts?.['t/a']));
    assert.deepEqual(plainOf(lastScene(page).playerMounts), { 't/a': [{ horse: 'white', art: null }, null] });
    gmcp(page, 'map.sync', { name: 't', players: { a: ['p2'], b: ['p1', 'p3'] } });
    assert.ok(await waitFor(() => lastScene(page).playerMounts?.['t/b']), 'still mounted in another room');
    assert.deepEqual(plainOf(lastScene(page).playerMounts), { 't/b': [{ horse: 'white', art: null }, null] });
    page.output('<span>甲騎著聖獸斯雷普尼爾運起內力\n丙騎著赤兔馬突然出現在這個地方。\n</span>');
    await sleep(900);
    assert.deepEqual(plainOf(lastScene(page).playerMounts), { 't/b': [{ horse: 'white', art: null }, null] });
    persons(page, ['「稱號」甲(p1)']);
    assert.ok(await waitFor(() => !lastScene(page).playerMounts?.['t/b']), 'seen on foot: forgotten');
  } finally { page.close(); }
});

ui('mount: a listed look gets that look\'s riding atlas, generic characters and missing atlases get none (block figure on a horse); the on-foot art is untouched', async () => {
  const page = await bootWithArt({ characterAnimationEnabled: true, map3dPlayerLooks: 'p1 = Fenrir\np3 = 竹筍' }, RIDER_ASSETS);
  try {
    await withPlayers(page, { a: ['p1', 'p2', 'p3'] });
    assert.ok(await waitFor(() => playerArtOf(page)?.[0]));
    const onFoot = playerArtOf(page);
    persons(page, ['甲騎著赤兔馬(p1)', '乙騎著白馬(p2)', '丙騎著白馬(p3)']);
    assert.ok(await waitFor(() => lastScene(page).playerMounts?.['t/a']?.[2]));
    assert.deepEqual(plainOf(lastScene(page).playerMounts['t/a']), [
      { horse: 'redhare', art: { url: 'assets/player-fenrir-mount-redhare.png', cols: 8, rows: 6, col: 0, row: 0 } },
      { horse: 'white', art: null },
      { horse: 'white', art: null },
    ]);
    assert.deepEqual(playerArtOf(page), onFoot, 'first person keeps using playerArt');
    persons(page, ['甲騎著聖獸斯雷普尼爾(p1)']);
    assert.ok(await waitFor(() => lastScene(page).playerMounts['t/a'][0].horse === 'holy'), 'another horse');
    assert.match(lastScene(page).playerMounts['t/a'][0].art.url, /fenrir-mount-holy/);
  } finally { page.close(); }
});

ui('mount: your own horse comes from your own room line, `l <own id>` and the mount sentences, not from others', async () => {
  const page = await boot();
  try {
    await ready(page);
    gmcp(page, 'char.id', 'Me');
    await sleep(100);
    assert.equal(lastScene(page).selfMount, null);
    persons(page, ['甲騎著白馬(p1)']);
    await sleep(900);
    assert.equal(lastScene(page).selfMount, null);
    persons(page, ['「稱號」我騎著烏黑駒(me)']);
    assert.ok(await waitFor(() => lastScene(page).selfMount === 'black'));
    assert.deepEqual(plainOf(lastScene(page).playerMounts), {});
    page.output('<span>你從烏黑駒的背上跳了下來\n</span>');
    assert.ok(await waitFor(() => lastScene(page).selfMount === null));
    page.output('<span>&gt; l me\n「稱號」我騎著聖獸斯雷普尼爾(me)\n</span>');
    assert.ok(await waitFor(() => lastScene(page).selfMount === 'holy'));
    // 進房後緊接著的 sc／ca 畫面有自己的名字列（樣本格式），不是房間的列；列完人物後的其他輸出也不算
    persons(page, ['普通百姓 乙(p2)']);
    page.output('<span>【 真  人 】鑄劍師第二代弟子「傳說的魔獸」愛吃肉的緋爾(me)\n\n 你是一位十六歲的男性人類。\n「稱號」我(me)\n  「稱號」我(me)\n</span>');
    await sleep(900);
    assert.equal(lastScene(page).selfMount, 'holy');
    // 房間的列分兩批到也算
    page.output('<span>測試房間 - \n    這裡明顯的出口是 east。\n    當你下次連線進來時，會從這裡開始。\n</span>');
    page.output('<span>  「稱號」我(me)\n</span>');
    assert.ok(await waitFor(() => lastScene(page).selfMount === null));
  } finally { page.close(); }
});
