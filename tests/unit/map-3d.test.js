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

// 第一人稱同格的小人排在面前（鏡頭座標：前方是 -z）：最多 9 個（8 隻怪加 1 個玩家小人），超過 5 個分前後兩排；每個都在畫面裡（左右不超過 35°，視窗比 1.6:1 寬時畫面左右各約 54°，立牌半寬再加約 13°）、
// 前排夠近、腳也看得到（眼睛 0.42、地板 0.16，視角 80°，上下看得到約 40°），後排更遠，彼此不重疊
test('front slots: up to nine figures stand in front of the first-person camera in two rows, inside the view and apart', () => {
  const { frontSlots } = globalThis.CatworldMap3d;
  assert.equal(frontSlots(0).length, 0);
  assert.equal(frontSlots(12).length, 9);
  for (let count = 1; count <= 9; count++) {
    const slots = frontSlots(count);
    assert.equal(slots.length, count);
    slots.forEach(({ x, z, row }) => {
      assert.ok(z < 0, 'in front');
      const dist = Math.hypot(x, z);
      assert.ok(dist >= 0.45 && dist <= 1.6, `distance ${dist}`);
      assert.ok(Math.abs(Math.atan2(x, -z)) <= (35 * Math.PI) / 180, `angle of ${x},${z}`);
      if (row === 0) assert.ok(Math.atan2(0.26, -z) <= (40 * Math.PI) / 180, `feet of ${x},${z} are in the view`);
    });
    for (let i = 0; i < slots.length; i++) for (let j = i + 1; j < slots.length; j++) {
      assert.ok(Math.hypot(slots[i].x - slots[j].x, slots[i].z - slots[j].z) >= 0.13, `${count}: ${i} and ${j} apart`);
    }
    if (count <= 5) assert.ok(slots.every(slot => slot.row === 0), 'up to five stand in one row');
    else {
      assert.ok(slots.some(slot => slot.row === 1), 'more than five use a second row');
      const front = Math.max(...slots.filter(slot => slot.row === 0).map(slot => slot.z));
      const back = Math.min(...slots.filter(slot => slot.row === 1).map(slot => slot.z));
      assert.ok(back < front - 0.2, 'the back row is farther than the front row');
    }
  }
  assert.deepEqual(frontSlots(1), [{ x: 0, z: frontSlots(1)[0].z, y: 0, row: 0 }], 'one figure stands straight ahead');
});

// ---------- 傷害句（parseDamage）：只認「造成了 N 點」，主詞是你＝你打出去的、是怪＝你被打的，認不出的不算 ----------
const WOLF = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'hunt', 'wolf-fight.txt'), 'utf8'); // 遊戲真實輸出：你砍野狼三次
const { parseDamage } = globalThis.CatworldMap3d;

test('damage: the real wolf fight gives the three hits you dealt, in order, and none of the wolf\'s attacks', () => {
  const { events } = parseDamage(WOLF, ['野狼']);
  assert.deepEqual(events, [{ side: 'out', amount: 667 }, { side: 'out', amount: 608 }, { side: 'out', amount: 652 }]);
});

test('damage: a hit whose attack description starts with the mob name is a hit on you (same shape as the real lines, the mob as the subject)', () => {
  const text = '野狼撲上來張嘴往你的左肩狠狠地一咬！\n結果你被咬個正著！\n造成了 123 點咬傷。\n( 你受傷不輕。 )\n';
  assert.deepEqual(parseDamage(text, ['野狼']).events, [{ side: 'in', amount: 123 }]);
});

test('damage: unsure cases are skipped — unknown subject, no attack line in front, other damage wording', () => {
  assert.deepEqual(parseDamage('老虎撲了過來！\n造成了 50 點咬傷。\n', ['野狼']).events, [], 'a subject that is neither you nor a known mob');
  assert.deepEqual(parseDamage('造成了 50 點割傷。\n', ['野狼']).events, [], 'nothing in front to tell who hit');
  assert.deepEqual(parseDamage('你一劍刺出！\n你受到 50 點傷害。\n', ['野狼']).events, [], 'other wording is not read');
  assert.deepEqual(parseDamage('你一劍刺出！\n\n野狼哼了一聲。\n造成了 50 點割傷。\n', ['野狼']).events, [{ side: 'in', amount: 50 }], 'the block after the blank line decides');
});

test('damage: the attack block ends at the previous damage or status line, so back-to-back blocks are not mixed up', () => {
  const text = '你一劍刺出！\n造成了 10 點刺傷。\n( 野狼受傷。 )\n野狼撲上來一咬！\n造成了 20 點咬傷。\n';
  assert.deepEqual(parseDamage(text, ['野狼']).events, [{ side: 'out', amount: 10 }, { side: 'in', amount: 20 }]);
});

test('damage: a block split across two chunks is read when the rest is carried to the next call, and is not counted twice', () => {
  const first = parseDamage('你一劍刺出！\n結果只聽見野狼一聲慘嚎！\n造成了 6', ['野狼']);
  assert.deepEqual(first.events, []);
  const second = parseDamage(first.rest + '7 點刺傷。\n', ['野狼']);
  assert.deepEqual(second.events, [{ side: 'out', amount: 67 }]);
  assert.deepEqual(parseDamage(second.rest, ['野狼']).events, [], 'the carried rest holds no damage line any more');
});

test('damage: prompt marks in front of a line are ignored and a comma in the number is read', () => {
  assert.deepEqual(parseDamage('> 你一劍刺出！\n> 造成了 1,234 點刺傷。\n', []).events, [{ side: 'out', amount: 1234 }]);
});

const COMBO = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'hunt', 'combo-fight.txt'), 'utf8'); // 遊戲真實輸出：特攻連擊（每段前面一行招式標題），之後補刀一下
test('damage: a combo special whose every part starts with a move title line still gives each hit you dealt, in order', () => {
  assert.deepEqual(parseDamage(COMBO, ['無塵道人']).events.map(event => [event.side, event.amount]), [['out', 178], ['out', 163], ['out', 139], ['out', 180], ['out', 307]]);
});
test('damage: after a title line the mob\'s own attack is still a hit on you', () => {
  assert.deepEqual(parseDamage('牛蛇奧義擊之 ☆★☆★ 牛蹄式 ★☆★☆\n無塵道人身形一轉，一招「拂塵」掃向你的左肩！\n造成了 88 點瘀傷。\n', ['無塵道人']).events, [{ side: 'in', amount: 88 }]);
});

// ---------- 狀態句（parseMobStatus）：「( 名字描述 ) [39.3%]」，有百分比用百分比，沒有用描述對照表 ----------
const { parseMobStatus } = globalThis.CatworldMap3d;

test('status: a line with a percentage uses that number and is not an estimate', () => {
  assert.deepEqual(parseMobStatus('( 幫眾看起來已經力不從心了。 ) [39.3%]\n', ['幫眾']), [{ name: '幫眾', pct: 39.3, estimated: false }]);
  assert.deepEqual(parseMobStatus('> ( 幫眾看起來可能有些累了。 ) [85.8%]', ['幫眾']), [{ name: '幫眾', pct: 85.8, estimated: false }], 'prompt marks in front are ignored');
  assert.equal(parseMobStatus('( 幫眾看起來已經力不從心了。 ) [139%]', ['幫眾'])[0].pct, 100, 'clamped to 0~100');
});

test('status: without a percentage the description table gives the middle of the range, and the real combo fight gives the last bit of health', () => {
  const lines = [
    ['充滿活力，一點也不累', 100], ['有些疲憊，但是仍然十分有活力', 95], ['看起來可能有些累了', 85], ['動作似乎開始有點不太靈光，但是仍然有條不紊', 75], ['受了幾處傷，不過似乎並不礙事', 75],
    ['氣喘噓噓，看起來狀況並不太好', 65], ['十分疲憊，看來需要好好休息', 55], ['頭重腳輕，搖搖欲墜', 45], ['已經傷痕累累，正在勉力支撐著不倒下去', 45], ['看起來已經力不從心了', 35],
    ['搖頭晃腦、歪歪斜斜地站都站不穩，眼看就要倒在地上', 25], ['已經陷入半昏迷狀態，隨時都可能摔倒暈去', 15], ['受傷過重，已經有如風中殘燭', 5],
  ];
  for (const [text, pct] of lines) assert.deepEqual(parseMobStatus(`( 侍衛${text}。 )\n`, ['侍衛']), [{ name: '侍衛', pct, estimated: true }], text);
  const combo = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'hunt', 'combo-fight.txt'), 'utf8');
  assert.deepEqual(parseMobStatus(combo, ['無塵道人']), [{ name: '無塵道人', pct: 5, estimated: true }, { name: '無塵道人', pct: 5, estimated: true }]);
});

test('status: the longer name wins, your own status line and lines that are not statuses are not read, an unknown description gives nothing', () => {
  assert.deepEqual(parseMobStatus('( 高級幫眾看起來已經力不從心了。 ) [30.5%]', ['幫眾', '高級幫眾']), [{ name: '高級幫眾', pct: 30.5, estimated: false }]);
  assert.deepEqual(parseMobStatus('( 你看起來已經力不從心了。 )\n( 載重 88% )\n( 你上一個動作還沒有完成，不能施用外功。 )\n', ['幫眾']), []);
  assert.deepEqual(parseMobStatus('( 老虎看起來已經力不從心了。 ) [39.3%]', ['幫眾']), [], 'not a known name');
  assert.deepEqual(parseMobStatus('( 幫眾正在打瞌睡。 )', ['幫眾']), [], 'no percentage and not in the table');
});

test('status: several lines in one chunk come back in order', () => {
  assert.deepEqual(parseMobStatus('( 玄．蜂看起來可能有些累了。 ) [74.9%]\n你一劍刺出！\n( 玄．蜂看起來可能有些累了。 ) [79.5%]\n', ['玄．蜂']).map(item => item.pct), [74.9, 79.5]);
});

// ---- 天氣句 ----
const { weatherOf } = globalThis.CatworldMap3d;
const line = text => `    ${text}`;

test('weather: every known sentence maps to its weather', () => {
  const known = [
    ['太陽掛在東方蔚藍的天空中，散射著金色的光芒，溫暖的照在身上。', 'clear'],
    ['太陽正高掛在西方的天空中。', 'clear'],
    ['天空中萬里無雲。', 'clear'],
    ['晨光下，白石峻峭，縱橫拱立，上面苔蘚斑駁，藤蘿抱映。', 'clear'],
    ['蔚藍的天上，白色的雲徐徐的伸著懶腰。', 'cloudy'],
    ['幾朵淡淡的雲彩妝點著清朗的天空。', 'cloudy'],
    ['天空雷電交加，嘩啦嘩啦地下著傾盆大雨。', 'storm'],
    ['天空落下斑斑白雪。', 'snow'],
  ];
  known.forEach(([text, weather]) => assert.equal(weatherOf(line(text)), weather, text));
});

test('weather: rain, night and other key phrases', () => {
  assert.equal(weatherOf(line('天空下著淅瀝瀝的小雨。')), 'rain');
  assert.equal(weatherOf(line('天空中飄著細雨。')), 'rain');
  assert.equal(weatherOf(line('一輪明月掛在夜空中，灑下銀色的月光。')), 'night');
  assert.equal(weatherOf(line('滿天繁星閃爍著。')), 'night');
});

test('weather: 萬里無雲 is clear, not cloudy', () => {
  assert.equal(weatherOf(line('天空中萬里無雲。')), 'clear');
  assert.notEqual(weatherOf(line('天空中萬里無雲。')), 'cloudy');
});

test('weather: unrelated lines, echoes and chat are null', () => {
  assert.equal(weatherOf(line('這裡是一條寬闊的石板路，兩旁種滿了楊柳。')), null);
  assert.equal(weatherOf(line('這裡明顯的出口是 east 和 west。')), null);
  assert.equal(weatherOf(line('你的雲南白藥用完了。')), null);
  assert.equal(weatherOf(''), null);
  assert.equal(weatherOf(undefined), null);
  assert.equal(weatherOf('> 天空中萬里無雲。'), null, 'echo');
  assert.equal(weatherOf('天空中萬里無雲。'), null, 'not an indented description line');
  assert.equal(weatherOf('小明說：天空雷電交加，下著傾盆大雨。'), null, 'chat');
});

test('weather: several lines in one chunk give the last weather line', () => {
  assert.equal(weatherOf(`${line('天空中萬里無雲。')}\n${line('天空落下斑斑白雪。')}\n${line('他站在這裡。')}`), 'snow');
  assert.equal(weatherOf(`\n這裡是石板路。\n${line('天空雷電交加，下著傾盆大雨。')}\n`), 'storm');
});

// ---------- 店裡的室內（第一人稱站在有標記的格子、客店、客房） ----------
const room = (key, mark = '') => ({ key, mark, x: 0, z: 0, row: 0, col: 0, exits: {} });

test('interiorsOf: each shop mark gets its own kind, unmarked rooms and unknown marks get none', () => {
  const { interiorsOf } = globalThis.CatworldMap3d;
  const marks = [...'驛藥當武商錢客廟賭鑑防修書雜馬練寵占'];
  const result = interiorsOf([...marks.map((mark, i) => room(`t/${i}`, mark)), room('t/plain'), room('t/unknown', '酒')]);
  assert.deepEqual(result, Object.fromEntries(marks.map((mark, i) => [`t/${i}`, mark])));
});

test('interiorsOf: 棧 is a roadside inn; 碼 is a pier outdoors, not an interior', () => {
  const { interiorsOf, inInterior } = globalThis.CatworldMap3d;
  const result = interiorsOf([room('t/zhan', '棧'), room('t/dock', '碼')]);
  assert.deepEqual(result, { 't/zhan': 'roadside-inn' });
  assert.equal(inInterior({ self: 't/dock', interiors: result }, 'first'), '', 'the pier is not first-person-only');
});

test('interiorsOf: a recorded 客房 / 客店 title beats the mark; other kinds are ignored', () => {
  const { interiorsOf } = globalThis.CatworldMap3d;
  const rooms = [room('t/a'), room('t/b', '客'), room('t/c', '藥'), room('t/d')];
  assert.deepEqual(interiorsOf(rooms, { 't/a': 'guest-room', 't/b': 'roadside-inn', 't/c': 'guest-room', 't/d': 'tianfu-hall', 't/zzz': 'guest-room' }), {
    't/a': 'guest-room', 't/b': 'roadside-inn', 't/c': 'guest-room',
  });
  assert.deepEqual(interiorsOf([room('t/x')], { 't/x': 'constructor', 'constructor': 'guest-room' }), {}, 'names off Object.prototype are not kinds');
});

test('interiorsOf: hot spring and tub rooms keep their pool, even with a shop mark or a recorded title', () => {
  const { interiorsOf } = globalThis.CatworldMap3d;
  const rooms = [room('t/spring', '客'), room('t/tub', '藥'), room('t/both'), room('t/shop', '驛')];
  assert.deepEqual(interiorsOf(rooms, { 't/both': 'roadside-inn', 't/spring': 'roadside-inn' }, ['t/spring', 't/tub', 't/both']), { 't/shop': '驛' });
});

test('inInterior: the interior kind of your room, only in first person', () => {
  const { inInterior } = globalThis.CatworldMap3d;
  const scene = { self: 't/a', interiors: { 't/a': '藥', 't/b': 'guest-room' } };
  assert.equal(inInterior(scene, 'first'), '藥');
  assert.equal(inInterior(scene, 'over'), '', 'overhead shows the small house');
  assert.equal(inInterior({ ...scene, self: 't/c' }, 'first'), '', 'a room without an interior');
  assert.equal(inInterior({ ...scene, self: null }, 'first'), '');
  assert.equal(inInterior({ self: 't/a' }, 'first'), '', 'no interiors field');
});

test('hereOnly: keeps only your own room\'s mobs and players, leaves everything else and does not change the scene', () => {
  const { hereOnly } = globalThis.CatworldMap3d;
  const scene = {
    self: 't/a', weather: 'rain', route: ['t/b'],
    mobs: { 't/a': ['狼'], 't/b': ['虎'] }, mobArt: { 't/a': [null], 't/b': [null] }, mobStates: { 't/a': [{}], 't/b': [{}] },
    players: { 't/a': ['x'], 't/c': ['y'] }, playerArt: { 't/a': [null], 't/c': [null] },
  };
  const before = JSON.stringify(scene);
  assert.deepEqual(hereOnly(scene), {
    self: 't/a', weather: 'rain', route: ['t/b'],
    mobs: { 't/a': ['狼'] }, mobArt: { 't/a': [null] }, mobStates: { 't/a': [{}] },
    players: { 't/a': ['x'] }, playerArt: { 't/a': [null] },
  });
  assert.equal(JSON.stringify(scene), before);
  assert.deepEqual(hereOnly({ self: 't/a', mobs: { 't/b': ['虎'] } }), { self: 't/a', mobs: {} }, 'nobody here: empty, missing fields stay missing');
});

// ---------- 碼頭：水往哪一邊伸 ----------
const at = (key, row, col, exits = {}) => ({ key, row, col, exits });

test('dockSide: the water goes the first of n e s w that has no neighbouring room, portal or exit', () => {
  const { dockSide } = globalThis.CatworldMap3d;
  const dock = (exits = {}) => at('t/dock', 6, 6, exits);
  const side = (exits, others = [], portals = []) => { const d = dock(exits); return dockSide(d, [d, ...others], portals); };
  assert.equal(side({}), 'n');
  assert.equal(side({}, [at('t/n', 4, 6)]), 'e', 'a room north, even with no road to it');
  assert.equal(side({ n: 't/x' }), 'e', 'an exit north');
  assert.equal(dockSide({ ...dock(), updown: [{ dir: 'n' }] }, [dock()], []), 'e', 'a recorded up or down exit north');
  assert.equal(side({}, [], [{ row: 4, col: 6 }]), 'e', 'a portal north');
  assert.equal(side({ n: 't/a' }, [at('t/e', 6, 8)]), 's');
  assert.equal(side({ n: 't/a', e: 't/b', s: 't/c' }), 'w');
  assert.equal(side({ ne: 't/a' }), 's', 'a diagonal road crosses the water of both its sides');
  assert.equal(side({ u: 't/a', d: 't/b' }), 'n', 'stairs are not a side');
});

test('dockSide: all four sides taken gives an empty string (the pier stays in its tile)', () => {
  const { dockSide } = globalThis.CatworldMap3d;
  const dock = at('t/dock', 6, 6);
  assert.equal(dockSide(dock, [dock, at('t/n', 4, 6), at('t/e', 6, 8), at('t/s', 8, 6), at('t/w', 6, 4)], []), '');
});

// ---------- 騎馬（房間描述的人物列） ----------
const riders = text => globalThis.CatworldMap3d.ridersOf(text);

test('ridersOf: a person line with 騎著<馬>(id) is mounted, one without is on foot; ids are lower-cased', () => {
  assert.deepEqual(riders('  穆寇達騎著白馬(Mukoda)\n  「玉衡閣」小明騎著烏黑駒(ming) <發呆中>\n  阿肥騎著赤兔馬(fat)\n  「稱號」肉肉騎著聖獸斯雷普尼爾(rou) [fight]\n  普通百姓 阿呆(dummy)\n  「掌門」老王(wang) <戰鬥中>\n'), [
    { id: 'mukoda', mount: 'white' },
    { id: 'ming', mount: 'black' },
    { id: 'fat', mount: 'redhare' },
    { id: 'rou', mount: 'holy' },
    { id: 'dummy', mount: null },
    { id: 'wang', mount: null },
  ]);
});

test('roomRows: only what follows an exit line, up to the first line that is not indented; the open state carries to the next chunk', () => {
  const { roomRows } = globalThis.CatworldMap3d;
  const first = roomRows('廣場 - \n    這裡明顯的出口是 east。\n    當你下次連線進來時，會從這裡開始。\n  甲(a)');
  assert.deepEqual([riders(first.rows).map(r => r.id), first.open], [['a'], true]);
  const second = roomRows('  乙(b)\n> sc\n  丙(c)', first.open);
  assert.deepEqual([riders(second.rows).map(r => r.id), second.open], [['b'], false]);
  assert.equal(roomRows('  丁(d)').rows, '', 'no exit line yet');
});

test('ridersOf: real room looks (player rows end with <發呆中>) read 崑崙 and 極狐 on 聖獸斯雷普尼爾, the others on foot', () => {
  const read = name => fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'hunt', name), 'utf8');
  const career = riders(read('look-career.txt'));
  assert.equal(career.find(r => r.id === 'fanfist')?.mount, 'holy');
  assert.equal(career.find(r => r.id === 'kenpi')?.mount, null);
  assert.equal(career.find(r => r.id === 'sxd')?.mount, null);
  assert.deepEqual(riders(read('look-valley.txt')).find(r => r.id === 'geats'), { id: 'geats', mount: 'holy' });
});

test('ridersOf: sentences without (id), monsters, corpses and the sc name line say nothing about anyone', () => {
  assert.deepEqual(riders([
    '愁雲騎著聖獸斯雷普尼爾運起內力',
    '羅伊鼓手騎著白馬突然出現在這個地方。',
    '黃泉月露娜騎著赤兔馬走了過來。',
    '「駕！」的一聲，蘆屋道滿騎著赤兔馬瞬間消失於無際的草原。',
    '  ※羅伊鼓手(drummer) [fight][kill]',
    '  小明騎著白馬的屍體(corpse) [sac]',
    '  人物名稱：「稱號」穆寇達(mukoda)',
    '( 穆寇達騎著白馬 ) [75.1%]',
  ].join('\n')), []);
  // 遊戲輸出樣本裡的 ca 畫面開頭，不是房間的人物列（房間的列縮排兩格）
  assert.deepEqual(riders('【 真  人 】鑄劍師第二代弟子「傳說的魔獸」愛吃肉的緋爾(fenrir)'), []);
  assert.deepEqual(riders(''), []);
  assert.deepEqual(riders(undefined), []);
});
