// 地圖巡怪用的輸出解析（純函式）：l、finger、time。樣本是遊戲的真實輸出（tests/fixtures/hunt/）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

require(path.join(__dirname, '..', '..', 'catworld-auto-command', 'hunt-parse.js'));
const P = globalThis.CatworldHuntParse;

const sample = name => fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'hunt', `${name}.txt`), 'utf8');

test('time: the Taipei time line is read as UTC+8 and given back as epoch milliseconds', () => {
  // 2026-11-04 09:55:01 台北時間 = 01:55:01 UTC
  assert.equal(P.parseTime(sample('time')), Date.UTC(2026, 10, 4, 1, 55, 1));
});

test('time: no Taipei time line means failure (null)', () => {
  assert.equal(P.parseTime('[小貓的世界]\n小貓時間為丙寅年八月十八日午時。'), null);
  assert.equal(P.parseTime(''), null);
  assert.equal(P.parseTime(undefined), null);
});

test('finger: a player record is a player', () => {
  assert.equal(P.parseFinger(sample('finger-player')), 'player');
});

test('finger: "no such player" is an NPC (real output of finger guard)', () => {
  assert.equal(P.parseFinger('> finger guard\n沒有這個玩家。'), 'npc');
});

test('finger: other text that says something cannot be found is not an NPC (a reply from another command can land in the finger window)', () => {
  assert.equal(P.parseFinger('> finger gvt\n你找不到這樣東西。'), 'unknown');
});

test('finger: anything else is unknown, and the caller treats unknown as a player', () => {
  assert.equal(P.parseFinger(''), 'unknown');
  assert.equal(P.parseFinger('> finger abau\n你的動作太快了。'), 'unknown');
  assert.equal(P.parseFinger(undefined), 'unknown');
});

const exitsOf = text => [...P.parseLook(text).exits];

test('look exits: full direction names become commands, one or several exits', () => {
  assert.deepEqual(exitsOf(sample('look-garden')), ['s', 'w']);
  assert.deepEqual(exitsOf(sample('look-valley')), ['e', 'nw']);
  assert.deepEqual(exitsOf(sample('look-treetop-fighting')), ['d', 'u']);
  assert.deepEqual(exitsOf(sample('look-career')), ['u'], '「這裡唯一的出口是 up」');
});

test('look exits: the combined up/down directions, an unknown word is kept as it is, no exit line means none', () => {
  assert.deepEqual(exitsOf('這裡明顯的出口是 eastup、westdown 和 enter。'), ['eu', 'wd', 'enter']);
  assert.deepEqual(exitsOf('這裡明顯的出口是 southeast, northeast 和 north。'), ['se', 'ne', 'n']);
  assert.deepEqual(exitsOf('沒有出口的一段文字'), []);
  assert.deepEqual(exitsOf(undefined), []);
});

const monstersOf = text => JSON.parse(JSON.stringify(P.parseLook(text).monsters));

test('look monsters: one entry per ※ line, same-name monsters are not merged', () => {
  const three = monstersOf(sample('look-garden'));
  assert.equal(three.length, 3);
  three.forEach((mob, i) => assert.deepEqual(mob, { name: '峨嵋派 第五代弟子', id: 'emei pupil', full: '峨嵋派 第五代弟子(emei pupil)', state: '', ref: ['emei pupil', 'emei pupil 2', 'emei pupil 3'][i], position: i + 1, slot: i + 1 }));
});

test('look monsters: the state tag is kept, corpses and the prompt are not monsters', () => {
  // 兩具屍體排在怪前面：只數怪是第 1 個，連屍體一起數是第 3 個
  assert.deepEqual(monstersOf(sample('look-treetop-fighting')), [{ name: '炎蛛', id: 'fire spider', full: '炎蛛(fire spider)', state: '戰鬥中', ref: 'fire spider', position: 1, slot: 3 }]);
  assert.deepEqual(monstersOf(sample('look-treetop-ko')), [{ name: '炎蛛', id: 'fire spider', full: '炎蛛(fire spider)', state: '昏迷不醒', ref: 'fire spider', position: 1, slot: 3 }]);
  assert.equal(P.parseLook(sample('look-treetop-ko')).corpses, 2);
  assert.equal(P.parseLook(sample('look-garden')).corpses, 0);
});

test('look monsters: slot counts every thing in the room, and combat lines with brackets are not things', () => {
  // 使用者貼的礦坑甬道：屍體在前，後面接著戰鬥訊息
  const text = ['    這裡唯一的出口是 southeast。', '  扶桑浪人的屍體(corpse) [sac]', '  紙皮水袋(waterskin)', '  ※「牙修羅」扶桑浪人(bakayaro) <戰鬥中> [fight][kill]', '  ※「牙修羅」扶桑浪人(bakayaro) <昏迷不醒> [fight][kill]', '> f 1', '( 扶桑浪人看起來已經力不從心了。 ) [31.0%]'].join('\n');
  assert.deepEqual(monstersOf(text).map(mob => [mob.position, mob.slot]), [[1, 3], [2, 4]]);
  assert.equal(P.parseLook(text).corpses, 1);
});

test('look monsters: ids shared by several monsters get their place in the room as ref (fight guard would hit the first one)', () => {
  const refs = monstersOf(sample('look-parade')).map(mob => [mob.name, mob.ref]);
  assert.deepEqual(refs, [['襄陽守軍 小隊長', 'guard'], ['襄陽守軍 中隊長', 'guard 2'], ['襄陽守軍 中隊長', 'guard 3'], ['「郭家女婿」耶律齊', 'ya lu chi']]);
});

test('look monsters: each monster has its position among the monster lines, counted from 1 whatever its id', () => {
  const positions = monstersOf(sample('look-parade')).map(mob => [mob.ref, mob.position]);
  assert.deepEqual(positions, [['guard', 1], ['guard 2', 2], ['guard 3', 3], ['ya lu chi', 4]]);
});

test('look monsters: rooms with only people and items have none', () => {
  assert.deepEqual(monstersOf(sample('look-career')), []);
  assert.deepEqual(monstersOf(sample('look-valley')), []);
});

const peopleOf = text => JSON.parse(JSON.stringify(P.parseLook(text).people));

test('look people: every line with an ID and a <state> that is not a monster, nine players in the career room', () => {
  const ids = peopleOf(sample('look-career')).map(person => person.id);
  assert.deepEqual(ids, ['sxd', 'kenpi', 'fanfist', 'fanwhip', 'fansword', 'fffantisy', 'fanew', 'ffantisy', 'kikky']);
  assert.equal(peopleOf(sample('look-career'))[1].state, '發呆六分鐘');
});

test('look people: a lone player in the valley, and the long title line is still one person', () => {
  assert.deepEqual(peopleOf(sample('look-valley')), [{ id: 'geats', state: '發呆四分鐘', ref: 'geats' }]);
});

test('look people: items without a state, corpses, monsters, the door in the description and the prompt are not people', () => {
  assert.deepEqual(peopleOf(sample('look-garden')), []);
  assert.deepEqual(peopleOf(sample('look-treetop-fighting')), []);
  assert.deepEqual(peopleOf(sample('look-treetop-ko')), []);
  const career = peopleOf(sample('look-career')).map(person => person.id);
  assert.ok(!career.includes('waterskin') && !career.includes('meat'));
});

test('look exits: a word with a hyphen or a digit is kept whole as the command', () => {
  assert.deepEqual(exitsOf('這裡明顯的出口是 north-east 和 door2。'), ['north-east', 'door2']);
});

test('look monsters: full is the same text the map collector stores for the same line', () => {
  require(path.join(__dirname, '..', '..', 'catworld-auto-command', 'zap-mobs.js'));
  const line = '  ※「縣城官兵」 官兵(Soldier) <戰鬥中> [fight][kill]';
  const stored = globalThis.CatworldZapMobs.parseMobLines(line)[0].name;
  assert.equal(P.parseLook(line).monsters[0].full, stored);
  const garden = sample('look-garden');
  assert.equal(P.parseLook(garden).monsters[0].full, globalThis.CatworldZapMobs.parseMobLines(garden)[0].name);
});

test('look: when the text holds two room descriptions (the one printed on arrival, then the l), only the last one counts', () => {
  const both = `${sample('look-garden')}\n${sample('look-career')}`;
  const info = P.parseLook(both);
  assert.deepEqual([...info.exits], ['u']);
  assert.deepEqual(JSON.parse(JSON.stringify(info.monsters)), [], 'the monsters of the first room are not counted');
  assert.equal(info.people.length, 9);
});

test('look: a player whose title or name contains the exits sentence does not cut the people list before it', () => {
  const text = [
    '    這裡明顯的出口是 east。',
    '  普通百姓 甲(alpha) <發呆中>',
    '  某人說「這裡明顯的出口是 west」乙(beta) <發呆中>',
  ].join('\n');
  const info = P.parseLook(text);
  assert.deepEqual([...info.exits], ['e']);
  assert.deepEqual(info.people.map(person => person.id), ['alpha', 'beta']);
});

test('parseLoad reads the load percentage from the first line of i, and nothing when it is not there', () => {
  assert.equal(P.parseLoad(sample('inventory')), 23);
  assert.equal(P.parseLoad('你身上帶著下列這些東西( 載重 95% ):'), 95);
  assert.equal(P.parseLoad('你身上帶著下列這些東西( 載重 100％ ):'), 100, 'a full-width percent sign');
  assert.equal(P.parseLoad('你身上沒有帶任何東西。'), null);
  assert.equal(P.parseLoad(''), null);
  assert.equal(P.parseLoad(undefined), null);
});

test('parseInventory reads name, ID, the * mark and the worn ˇ mark, and numbers items that share an ID', () => {
  const items = P.parseInventory(sample('inventory-marked'));
  assert.equal(items.length, 14);
  assert.deepEqual(items[1], { name: '一瓶普洱茶', id: 'puer tea', ref: 'puer tea', marked: true, worn: false });
  assert.deepEqual(items[4], { name: '黑羽長風鎧', id: 'black armor', ref: 'black armor', marked: false, worn: false });
  assert.deepEqual(items.filter(item => item.worn).map(item => item.id), ['cloth', 'rusty ring']);
  assert.deepEqual(items.filter(item => item.id === 'small stone').map(item => item.ref), ['small stone', 'small stone 2'], 'the second of two same-ID items is "ID 2"');
  assert.deepEqual(P.parseInventory('你身上帶著下列這些東西( 載重 29% ):\n> give ring to x\n你給某人一枚銀戒指。'), [], 'the header, echoes and replies are not items');
});

// 玩家沒在發呆時，名字後面沒有 <狀態>：真實輸出（玩家的稱號、名字已換成假的）
test('a player without any status tag is a person, because the line carries a title; a lone item name is not', () => {
  const people = peopleOf(sample('look-player-no-state'));
  assert.deepEqual(people, [{ id: 'somebody', state: '', ref: 'somebody' }]);
  const monsters = monstersOf(sample('look-player-no-state'));
  assert.deepEqual(monsters.map(mob => mob.ref), ['guard', 'guard 2', 'guard 3'], 'the three guards are still counted among themselves');
  const items = ['這裡明顯的出口是 east。', '  紙皮水袋(waterskin)', '  狗肉(meat)', '  炎蛛的屍體(corpse) [sac]'].join('\n');
  assert.deepEqual(peopleOf(items), [], 'items and corpses are not people');
  const titled = ['這裡明顯的出口是 east。', '  普通百姓 店小二(waiter)'].join('\n');
  assert.deepEqual(peopleOf(titled).map(person => person.id), ['waiter'], 'a title and a name with a space between is a person to ask about');
});

// ---- alias：遊戲列出的別名（樣本是真實輸出，兩頁中間夾著分頁提示）與「開打／打死用的指令」的檢查 ----
const aliasesOf = text => Object.fromEntries(P.parseAliases(text));

test('aliases: every "name = expansion" line is read, and the header, the paging prompt and the echo are not aliases', () => {
  const aliases = aliasesOf(sample('alias-list'));
  assert.equal(aliases.f, 'fight $1');
  assert.equal(aliases.fn, 'fight NPC $1');
  assert.equal(aliases.le, 'learn $1 from $2');
  assert.equal(aliases.runto1, 'run e 5n o 2s e s t 3sw 2su wu 2su wu w n 3w nw 2wu n', 'a long line is kept whole');
  assert.equal(aliases.runto11, 'run e 5n 2o sw nw t e ne se ne e t', 'the first alias after the paging prompt is read');
  assert.equal(aliases.wi, 'wield $1', 'and the last one');
  assert.equal(Object.keys(aliases).length, 38, '23 on the first page and 15 on the second');
  assert.ok(!Object.keys(aliases).some(name => name.includes('=') || name === 'alias' || name.startsWith('你')), Object.keys(aliases).join(','));
});

test('aliases: names are matched whatever the case, and no output means no aliases', () => {
  assert.equal(P.parseAliases('F               = fight $1').get('f'), 'fight $1');
  assert.equal(P.parseAliases('').size, 0);
  assert.equal(P.parseAliases(undefined).size, 0);
});

const judge = (command, { verb = 'fight', list = null } = {}) => P.judgeAlias(P.parseAliases(list ?? sample('alias-list')), command, { verb });

test('alias verdict: each row of the table', () => {
  const cases = [
    ['fight', {}, 'info', /不是別名.*fight 順位/],
    ['f', {}, 'info', /「f」＝「fight \$1」，巡怪送「f 順位」，遊戲執行「fight 順位」/],
    ['fn', {}, 'info', /遊戲執行「fight NPC 順位」$/],
    ['f', {}, 'info', /順位可能偏掉.*fight NPC \$1/],
    ['ar', {}, 'warn', /不是 fight 的別名/],
    ['le', {}, 'warn', /參數位置不對/],
    ['pd', {}, 'warn', /參數位置不對/],
    ['ca', {}, 'warn', /參數位置不對/],
    ['x', { list: 'x               = fight $1;gc' }, 'warn', /多個指令/],
    ['x', { list: 'x               = fight *' }, 'warn', /全部的 NPC/],
    ['x', { list: 'x               = fight $1 $1' }, 'warn', /參數位置不對/],
    ['x', { list: 'x               = fight hard $1' }, 'info', /中間有多出來的字（hard）/],
    ['k', { verb: 'kill', list: 'k               = kill $1' }, 'info', /「k」＝「kill \$1」/],
    ['k', { verb: 'kill', list: 'k               = fight $1' }, 'warn', /不是 kill 的別名/],
  ];
  cases.forEach(([command, options, level, pattern]) => {
    const verdict = judge(command, options);
    const label = command + ' ' + JSON.stringify(options) + ': ' + verdict.text;
    assert.equal(verdict.level, level, label);
    assert.match(verdict.text, pattern, label);
  });
});

test('alias verdict: no alias list at all is an error that says so', () => {
  const verdict = P.judgeAlias(new Map(), 'f', { verb: 'fight' });
  assert.equal(verdict.level, 'error');
  assert.match(verdict.text, /讀不到別名列表/);
});

test('suggest: with the real alias list fight gives fn (best) before f (ok) and nothing else; kill gives nothing', () => {
  const aliases = P.parseAliases(sample('alias-list'));
  assert.deepEqual(P.suggestAliases(aliases, 'fight').map(item => ({ ...item })), [
    { name: 'fn', expansion: 'fight NPC $1', rank: 'best' },
    { name: 'f', expansion: 'fight $1', rank: 'ok' },
  ]);
  assert.deepEqual(P.suggestAliases(aliases, 'kill'), []);
});

test('suggest: semicolons, *, a misplaced $1, extra words and other verbs are not suggested; same rank sorts by name length then name', () => {
  const aliases = P.parseAliases([
    'aaa = fight $1;look',
    'bbb = fight *',
    'ccc = fight $1 now',
    'ddd = fight foo $1',
    'eee = kill $1',
    'fff = fight $1 $2',
    'zz = fight $1',
    'bbbb = fight $1',
    'aaaa = fight $1',
    'long = fight npc $1',
    'xyz = fight NPC $1',
  ].join('\n'));
  assert.deepEqual(P.suggestAliases(aliases, 'fight').map(item => item.name + ':' + item.rank), ['xyz:best', 'long:best', 'zz:ok', 'aaaa:ok', 'bbbb:ok']);
  assert.deepEqual(P.suggestAliases(aliases, 'kill').map(item => item.name), ['eee']);
});

test('quantityOf reads the Chinese numeral in front of an item name, 1 when there is none or it cannot be read', () => {
  const expected = { 二株不知名藥草: 2, 三個石頭: 3, 兩把刀: 2, 十二個蛋: 12, 十個蛋: 10, 二十個蛋: 20, 二十五個蛋: 25, 一瓶普洱茶: 1, 不知名物品: 1, 十二十: 1, 二三個蛋: 1, '': 1 };
  Object.entries(expected).forEach(([name, n]) => assert.equal(P.quantityOf(name), n, name));
  assert.equal(P.quantityOf(undefined), 1);
});

test('quantityOf reads hundreds, thousands and ten-thousands, with 零 for a skipped place', () => {
  const expected = { '八百一十六根珍品．人蔘': 816, 九百三十九根: 939, 一百根: 100, 一百零五根: 105, 兩百個: 200, 三百二十個: 320, 一千零二十個: 1020, 一萬二千個: 12000, 一萬零三個: 10003, 百個: 1, 八百八百個: 1 };
  Object.entries(expected).forEach(([name, n]) => assert.equal(P.quantityOf(name), n, name));
});

test('quantityOf: a numeral not followed by a measure word is part of the name (九龍鞭, 八卦道袍, 百寶袋), so one piece', () => {
  const expected = { 九龍鞭: 1, 五毒鞭: 1, 八卦道袍: 1, 百寶袋: 1, 十香軟筋散: 1, 九節亮銀鞭: 1, 三十顆天王保命丹: 30, 七個在線獎勵禮盒: 7, 一尊明朝古董木雕: 1, 四十四瓶蠻牛: 44 };
  Object.entries(expected).forEach(([name, n]) => assert.equal(P.quantityOf(name), n, name));
});

test('stripCount drops only a numeral followed by a measure word', () => {
  const expected = { 九龍鞭: '九龍鞭', 八卦道袍: '八卦道袍', 一顆貓眼: '貓眼', 二株不知名藥草: '不知名藥草', '九十四根珍品．人蔘': '珍品．人蔘', 照妖鏡: '照妖鏡' };
  Object.entries(expected).forEach(([name, want]) => assert.equal(P.stripCount(name), want, name));
});

test('look: an inventory (i) printed after the room is not read as people or monsters in the room', () => {
  const text = [
    '武道場 - ',
    '    這裡明顯的出口是 north 和 east。',
    '  ※紅花會 嘍囉(red pupil) [fight][kill]',
    '> i',
    '你身上帶著下列這些東西( 載重 44% ):',
    '    二株不知名藥草(unknown herb)',
    ' *  穆寇達的赤兔馬(red horse)',
    ' *  三瓶高麗人蔘茶(ginseng tea)',
    ' *ˇ紅花(nokill flower) [view][remove]',
  ].join('\n');
  const info = P.parseLook(text);
  assert.deepEqual(info.people, []);
  assert.deepEqual(info.monsters.map(mob => mob.id), ['red pupil']);
  assert.deepEqual([...info.exits].sort(), ['e', 'n']);
});

test('parseLook turns the compound up and down exits into their short commands and keeps the plain ones', () => {
  const exits = text => P.parseLook(text).exits;
  assert.deepEqual(exits('這裡明顯的出口是 north、northup 和 down。\n'), ['n', 'nu', 'd']);
  assert.deepEqual(exits('這裡明顯的出口是 southdown、eastup、westdown、up 和 southup。\n'), ['sd', 'eu', 'wd', 'u', 'su']);
  assert.deepEqual(exits('這裡唯一的出口是 northdown。\n'), ['nd']);
});
