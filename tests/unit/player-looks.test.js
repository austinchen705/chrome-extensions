// 3D 地圖的「玩家外觀」清單（player-looks.js）：一行 `玩家ID = 外觀` 的解析、沒寫的玩家用 ID 雜湊固定落在三個通用角色之一。
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

require(path.join(__dirname, '..', '..', 'catworld-auto-command', 'player-looks.js'));
const { parse, lookOf, spriteTarget, GENERIC, SKINS } = globalThis.CatworldPlayerLooks;

test('the looks you can pick are the five animation skins and the three generic characters', () => {
  assert.deepEqual(GENERIC, ['少俠', '和尚', '女俠']);
  assert.deepEqual(SKINS, { Fenrir: 'Fenrir', Mukoda: 'Mukoda', 竹筍: '筍大', 馬: '小馬怪', 猴: '猴大' });
});

test('parse: one line per player, ID = look, spaces around are ignored', () => {
  const { map, problems } = parse('p1 = Fenrir\n  p2=竹筍  \np3 =  少俠');
  assert.deepEqual([...map], [['p1', 'Fenrir'], ['p2', '竹筍'], ['p3', '少俠']]);
  assert.deepEqual(problems, []);
});

test('parse: the full-width ＝ works like =, CRLF lines and blank lines are fine', () => {
  const { map, problems } = parse('p1＝馬\r\n\r\n   \r\np2 ＝ 猴\r\n');
  assert.deepEqual([...map], [['p1', '馬'], ['p2', '猴']]);
  assert.deepEqual(problems, []);
});

test('parse: a look name that is not on the list is reported with its line number and not kept', () => {
  const { map, problems } = parse('p1 = Fenrir\np2 = 熊\np3 = fenrir');
  assert.deepEqual([...map], [['p1', 'Fenrir']]);
  assert.deepEqual(problems.map(p => [p.line, p.text]), [[2, 'p2 = 熊'], [3, 'p3 = fenrir']]);
  assert.match(problems[0].reason, /熊/);
});

test('parse: a line with no =, no ID or no look is reported', () => {
  const { map, problems } = parse('p1 Fenrir\n= Fenrir\np3 =\n=');
  assert.equal(map.size, 0);
  assert.deepEqual(problems.map(p => p.line), [1, 2, 3, 4]);
});

test('parse: the same ID twice keeps the later line and reports the earlier one is overridden; a bad later line does not replace a good earlier one', () => {
  const twice = parse('p1 = Fenrir\np1 = 猴');
  assert.equal(twice.map.get('p1'), '猴');
  assert.deepEqual(twice.problems.map(p => p.line), [1]);
  assert.match(twice.problems[0].reason, /重複/);
  const bad = parse('p1 = Fenrir\np1 = 熊');
  assert.equal(bad.map.get('p1'), 'Fenrir');
  assert.deepEqual(bad.problems.map(p => p.line), [2]);
});

test('parse: anything that is not a string is an empty list', () => {
  for (const value of [undefined, null, 5, {}]) assert.deepEqual(parse(value), { map: new Map(), problems: [] });
});

test('parse: an ID like __proto__ or constructor is an ordinary key', () => {
  const { map } = parse('__proto__ = 猴\nconstructor = 馬');
  assert.equal(lookOf('__proto__', map), '猴');
  assert.equal(lookOf('constructor', map), '馬');
});

test('lookOf: a listed ID gets its look', () => {
  assert.equal(lookOf('p1', new Map([['p1', 'Mukoda']])), 'Mukoda');
});

test('lookOf: an ID that is not listed gets one of the three generic characters, always the same one for that ID', () => {
  const none = new Map();
  assert.deepEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map(id => lookOf(id, none)), ['和尚', '女俠', '少俠', '和尚', '女俠', '少俠']);
  assert.equal(lookOf('austin', none), '少俠');
  for (const id of ['p1', 'p2', 'p3']) assert.equal(lookOf(id, none), lookOf(id, new Map([['other', '馬']])), 'does not depend on the rest of the list');
});

test('lookOf: the list is not consulted for an ID that is not in it, even when another ID is', () => {
  assert.equal(lookOf('p2', new Map([['p1', '馬']])), '女俠');
});

test('spriteTarget: a generic look is its column in the three-character sheet, a skin look is the animation skin name', () => {
  assert.deepEqual(spriteTarget('p1', new Map()), { generic: 1 });
  assert.deepEqual(spriteTarget('p1', new Map([['p1', '少俠']])), { generic: 0 });
  assert.deepEqual(spriteTarget('p1', new Map([['p1', '女俠']])), { generic: 2 });
  assert.deepEqual(spriteTarget('p1', new Map([['p1', '竹筍']])), { skin: '筍大' });
  assert.deepEqual(spriteTarget('p1', new Map([['p1', 'Fenrir']])), { skin: 'Fenrir' });
});

test('parse: game player IDs are lower case, so an ID typed with capitals matches the same player and counts as a repeat', () => {
  const { map, problems } = parse('Fenrir99 = 竹筍\nabc = 和尚\nABC = 女俠');
  assert.equal(lookOf('fenrir99', map), '竹筍');
  assert.equal(lookOf('abc', map), '女俠');
  assert.equal(problems.length, 1);
  assert.match(problems[0].reason, /重複/);
});
