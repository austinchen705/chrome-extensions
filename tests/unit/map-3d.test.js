// 3D 地圖的場景資料層（map-3d.js）：用真實的地圖樣本確認格子的算法和 map-route.js 的 parseArea 一致（座標、出口、單行道）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..', 'catworld-auto-command');
require(path.join(root, 'map-route.js'));
require(path.join(root, 'map-3d.js'));
const fixtures = path.join(__dirname, '..', 'fixtures', 'map');

for (const file of fs.readdirSync(fixtures).filter(name => name.endsWith('.html'))) {
  test(`scene of ${file} has the same rooms, coordinates and exits as parseArea, and every road is listed once`, () => {
    const html = fs.readFileSync(path.join(fixtures, file), 'utf8');
    const graph = globalThis.CatworldMapRoute.parseArea(html);
    const scene = globalThis.CatworldMap3d.buildScene(html);
    assert.deepEqual(scene.rooms.map(room => [room.key, room.row, room.col, room.exits]), Object.values(graph.rooms).map(room => [room.key, room.row, room.col, room.exits]));
    const pairs = scene.roads.map(road => [road.from, road.to].sort().join('|'));
    assert.equal(new Set(pairs).size, pairs.length);
    const exitCount = Object.values(graph.rooms).reduce((sum, room) => sum + Object.keys(room.exits).length, 0);
    assert.equal(scene.roads.reduce((sum, road) => sum + (road.oneWay ? 1 : 2), 0), exitCount, 'a two-way road is two exits, a one-way road one');
  });
}

test('marks are the cell character unless it is the default one; the colour is the N/H class among several', () => {
  const scene = globalThis.CatworldMap3d.buildScene('<a class="H3 B5" id="m-t-a">客</a>─<a class="H7" id="m-t-b">□</a>─<a class="H7" id="m-t-c">▫</a>', { defaultChar: '▫' });
  assert.deepEqual(scene.rooms.map(room => [room.mark, room.color]), [['客', 'H3'], ['', 'H7'], ['', 'H7']]);
});

test('class N6 anchors are portals with their cell position, not rooms', () => {
  const scene = globalThis.CatworldMap3d.buildScene('<a class="H7" id="m-t-a">□</a>─<a class="H7" id="m-t-b">□</a>\n　　　　<a class="N6" id="m-t-z0">出</a>');
  assert.deepEqual(scene.portals.map(portal => [portal.row, portal.col, portal.mark]), [[1, 4, '出']]);
  assert.equal(scene.rooms.length, 2);
});

test('self must be a room of this area', () => {
  const html = '<a class="H7" id="m-t-a">□</a>';
  assert.equal(globalThis.CatworldMap3d.buildScene(html, { self: 't/a' }).self, 't/a');
  assert.equal(globalThis.CatworldMap3d.buildScene(html, { self: 'u/a' }).self, null);
});

test('walkCommand merges same directions in a row, sends one step bare and nothing for no step', () => {
  const { walkCommand } = globalThis.CatworldMap3d;
  assert.equal(walkCommand(['s', 's', 'e']), 'run 2s e');
  assert.equal(walkCommand(['e', 'e', 'e', 'e', 'e']), 'run 5e');
  assert.equal(walkCommand(['n', 'e', 'n']), 'run n e n');
  assert.equal(walkCommand(['se']), 'se');
  assert.equal(walkCommand([]), '');
});

test('routeTo follows the exits of the scene: rooms on the way without the start, one-way roads respected', () => {
  const scene = globalThis.CatworldMap3d.buildScene('<a class="H7" id="m-t-a">□</a>─<a class="H7" id="m-t-b">□</a>→<a class="H7" id="m-t-c">□</a>');
  const { routeTo } = globalThis.CatworldMap3d;
  assert.deepEqual(routeTo(scene, 't/a', 't/c'), { steps: ['e', 'e'], rooms: ['t/b', 't/c'], command: 'run 2e' });
  assert.deepEqual(routeTo(scene, 't/a', 't/a'), { steps: [], rooms: [], command: '' });
  assert.equal(routeTo(scene, 't/c', 't/a'), null);
  assert.equal(routeTo(scene, 't/a', 't/zzz'), null);
});

test('upDownOf reads short and full up and down exits, with or without a compass direction', () => {
  const { upDownOf } = globalThis.CatworldMap3d;
  assert.deepEqual(upDownOf('u'), { cmd: 'u', dir: null, up: true });
  assert.deepEqual(upDownOf('d'), { cmd: 'd', dir: null, up: false });
  assert.deepEqual(upDownOf('nu'), { cmd: 'nu', dir: 'n', up: true });
  assert.deepEqual(upDownOf('sd'), { cmd: 'sd', dir: 's', up: false });
  assert.deepEqual(upDownOf('nwu'), { cmd: 'nwu', dir: 'nw', up: true });
  assert.deepEqual(upDownOf('northup'), { cmd: 'northup', dir: 'n', up: true });
  assert.deepEqual(upDownOf('southeastdown'), { cmd: 'southeastdown', dir: 'se', up: false });
  assert.deepEqual(upDownOf('up'), { cmd: 'up', dir: null, up: true });
  for (const plain of ['n', 'ne', 'e', 'out', 'enter', 'ud', '', 'nn']) assert.equal(upDownOf(plain), null, plain);
});

test('stepCommand swaps a grid direction for the recorded compound exit only when the room has no plain exit that way', () => {
  const { buildScene, stepCommand, routeTo } = globalThis.CatworldMap3d;
  const html = '<a class="H7" id="m-t-a">□</a>─<a class="H7" id="m-t-b">□</a>─<a class="H7" id="m-t-c">□</a>';
  const scene = exits => buildScene(html, { exits });
  const roomA = sc => sc.rooms.find(room => room.key === 't/a');
  assert.equal(stepCommand(roomA(scene({})), 'e'), 'e', 'no record');
  assert.equal(stepCommand(roomA(scene({ 't/a': ['eu'] })), 'e'), 'eu');
  assert.equal(stepCommand(roomA(scene({ 't/a': ['east', 'eastup'] })), 'e'), 'e', 'a plain exit is there too (full name)');
  assert.equal(stepCommand(roomA(scene({ 't/a': ['e', 'eu'] })), 'e'), 'e');
  assert.equal(stepCommand(roomA(scene({ 't/a': ['eastup'] })), 'e'), 'eastup', 'the recorded spelling is what gets sent');
  assert.equal(stepCommand(roomA(scene({ 't/a': ['nu'] })), 'e'), 'e', 'another direction');
  assert.deepEqual(routeTo(scene({ 't/a': ['eu'], 't/b': ['wd', 'e'] }), 't/a', 't/c'), { steps: ['eu', 'e'], rooms: ['t/b', 't/c'], command: 'run eu e' });
  assert.equal(routeTo(scene({ 't/a': ['eu'] }), 't/a', 't/b').command, 'eu');
});

test('a scene room carries its recorded exits as up and down entries and null when nothing is recorded', () => {
  const scene = globalThis.CatworldMap3d.buildScene('<a class="H7" id="m-t-a">□</a>─<a class="H7" id="m-t-b">□</a>', { exits: { 't/a': ['e', 'nu', 'd'] } });
  assert.deepEqual(scene.rooms[0].updown, [{ cmd: 'nu', dir: 'n', up: true }, { cmd: 'd', dir: null, up: false }]);
  assert.deepEqual(scene.rooms[0].recorded, ['e', 'nu', 'd']);
  assert.deepEqual(scene.rooms[1].updown, []);
  assert.equal(scene.rooms[1].recorded, null);
});

// 第一人稱同格的小人排在面前（鏡頭座標：前方是 -z）：最多 5 個，每個都在畫面裡（左右不超過 30°）、夠遠讓腳也看得到（眼睛 0.42、地板 0.16，上下只看得到約 30°），彼此不重疊
test('front slots: up to five figures stand in front of the first-person camera, inside the view and apart', () => {
  const { frontSlots } = globalThis.CatworldMap3d;
  assert.equal(frontSlots(0).length, 0);
  assert.equal(frontSlots(9).length, 5);
  for (let count = 1; count <= 5; count++) {
    const slots = frontSlots(count);
    assert.equal(slots.length, count);
    slots.forEach(({ x, z }) => {
      assert.ok(z < 0, 'in front');
      const dist = Math.hypot(x, z);
      assert.ok(dist >= 0.45 && dist <= 0.9, `distance ${dist}`);
      assert.ok(Math.abs(Math.atan2(x, -z)) <= Math.PI / 6, `angle of ${x},${z}`);
    });
    for (let i = 1; i < slots.length; i++) assert.ok(Math.hypot(slots[i].x - slots[i - 1].x, slots[i].z - slots[i - 1].z) >= 0.13, 'apart');
  }
  assert.deepEqual(frontSlots(1), [{ x: 0, z: frontSlots(1)[0].z }], 'one figure stands straight ahead');
});
