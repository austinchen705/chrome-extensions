// 去鑑定的純函式：背包數無名物品、衰老頭回應的判讀、設定的預設值。樣本字樣是使用者貼的真實輸出
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..', '..', 'catworld-auto-command');
require(path.join(root, 'hunt-parse.js'));
require(path.join(root, 'zap-items.js'));
require(path.join(root, 'appraise-trip.js'));
const A = globalThis.CatworldAppraise;

const HEAD = '你身上帶著下列這些東西( 載重 23% ):';

test('countUnknownObjects: adds up the Chinese numerals of every line whose ID is unknown object', () => {
  assert.equal(A.countUnknownObjects(`${HEAD}\n  二件奇形怪狀的物品(unknown object)\n  普洱茶(puer tea)`), 2);
  assert.equal(A.countUnknownObjects(`${HEAD}\n  奇形怪狀的物品(unknown object)\n  十二件奇形怪狀的物品(Unknown Object)`), 13, 'no numeral is one, the ID is not case sensitive');
  assert.equal(A.countUnknownObjects(`${HEAD}\n  普洱茶(puer tea)`), 0);
});

test('countUnknownObjects: judges by the ID, not by the name, and skips what is worn', () => {
  assert.equal(A.countUnknownObjects(`${HEAD}\n  三件神秘的東西(unknown object)`), 3, 'any name');
  assert.equal(A.countUnknownObjects(`${HEAD}\n  二件奇形怪狀的物品(strange thing)`), 0, 'the real-looking name with another ID');
  assert.equal(A.countUnknownObjects(`${HEAD}\n  ˇ奇形怪狀的物品(unknown object) [view][remove]`), 0, 'worn');
});

test('unknownEquipment: a line that is not worn and whose name (without numeral and measure word) starts with 無名', () => {
  assert.deepEqual(A.unknownEquipment(`${HEAD}\n  無名手套(unknown hands)\n  二件無名戒指(unknown ring)`).map(item => item.name), ['無名手套', '二件無名戒指']);
  assert.deepEqual(A.unknownEquipment(`${HEAD}\n  奇形怪狀的物品(unknown object)\n  二株不知名藥草(unknown herb)\n  普洱茶(puer tea)`), [], 'unknown object and unknown herb are not equipment');
  assert.deepEqual(A.unknownEquipment(`${HEAD}\n  ˇ無名手套(unknown hands) [view][remove]`), [], 'worn');
  assert.equal(A.unknownEquipment(`${HEAD}\n  * 無名手套(unknown hands)`).length, 1, 'marked but not worn still counts');
});

test('hasBarley: an item whose ID is roasted barley, in any quantity', () => {
  assert.equal(A.hasBarley(`${HEAD}\n  六份糌粑(roasted barley)`), true);
  assert.equal(A.hasBarley(`${HEAD}\n  普洱茶(puer tea)`), false);
});

test('classifyAppraisal: the old man gives something, refuses, or says nothing we know', () => {
  assert.deepEqual(A.classifyAppraisal('你拿著特殊物品給衰老頭看了一下...\n衰老頭給你一隻奶茶兔吊飾。'), { kind: 'ok', raw: '一隻奶茶兔吊飾', name: '奶茶兔吊飾' });
  assert.deepEqual(A.classifyAppraisal('衰老頭給你二十個黃銅鑄模。'), { kind: 'ok', raw: '二十個黃銅鑄模', name: '黃銅鑄模' }, 'a numeral and a measure word before the name');
  assert.deepEqual(A.classifyAppraisal('衰老頭給你一尊明朝古董木雕。'), { kind: 'ok', raw: '一尊明朝古董木雕', name: '明朝古董木雕' }, 'a measure word not in any list');
  assert.deepEqual(A.classifyAppraisal('衰老頭說道：給我看這個幹嘛...'), { kind: 'refused' });
  assert.equal(A.classifyAppraisal('你拿著特殊物品給衰老頭看了一下...'), null);
  assert.equal(A.classifyAppraisal('衰老頭給你一隻奶茶兔吊飾'), null, 'the sentence is not finished yet');
});

test('normalizeSettings: missing, blank or non-text routes fall back to the defaults', () => {
  assert.deepEqual(A.normalizeSettings(undefined), A.DEFAULTS);
  assert.deepEqual(A.normalizeSettings({ oldmanTrip: '  ', oldmanBack: 5 }), A.DEFAULTS);
  assert.deepEqual(A.normalizeSettings({ oldmanTrip: ' run n ', oldmanBack: 'run s' }), { ...A.DEFAULTS, oldmanTrip: 'run n', oldmanBack: 'run s' });
  assert.equal(A.DEFAULTS.barleyTrip, 'run e 5n 2o sw 2w t w 2n nd ne nd e t e s w n');
  assert.equal(A.DEFAULTS.barleyBack, 'run s e n w o w su sw su 2s e o 2e ne 2t 5s w');
  assert.equal(A.DEFAULTS.identifyTrip, 'run e 5n 2o se t 2e nd 3n t 6s e 2n;push 櫃子;identify all');
  assert.equal(A.DEFAULTS.identifyBack, 'run w 5n o 3s su 2w o nw 2t 5s w');
  assert.equal(A.DEFAULTS.oldmanTrip, 'run e 5n 2o sw t su 3w t 3n 2w;push 牆壁');
  assert.equal(A.DEFAULTS.oldmanBack, 'run o 2e 3s o 3e nd o ne 2t 5s w');
});

test('normalizeSettings: the alt and merchant routes; the alt routes are blank by default and stay blank', () => {
  assert.equal(A.DEFAULTS.altTrip, '');
  assert.equal(A.DEFAULTS.altBack, '');
  assert.equal(A.DEFAULTS.sellTrip, 'run 2e');
  assert.equal(A.DEFAULTS.sellBack, 'run 2w');
  assert.deepEqual(A.normalizeSettings({ altTrip: '  ', altBack: undefined, sellTrip: '', sellBack: ' ' }), A.DEFAULTS);
  assert.deepEqual(A.normalizeSettings({ altTrip: ' run 3n ', altBack: 'run 3s', sellTrip: 'run 4e' }), { ...A.DEFAULTS, altTrip: 'run 3n', altBack: 'run 3s', sellTrip: 'run 4e' });
});

const bag = (...lines) => `${HEAD}\n${lines.map(line => `  ${line}`).join('\n')}`;
const summary = items => items.map(item => [item.ref, item.take]);

test('newItems: only what is more after than before, by (ID, name without numeral and measure word), counted by quantity', () => {
  const before = bag('一顆錮元石(inlay stone)', '一顆彈珠(marble)');
  assert.deepEqual(summary(A.newItems(before, bag('二顆錮元石(inlay stone)', '一顆彈珠(marble)'))), [['inlay stone', 1]], 'one more of the same line');
  assert.deepEqual(A.newItems(before, before), [], 'nothing new');
  assert.deepEqual(A.newItems(before, bag('一顆彈珠(marble)')), [], 'fewer is not new');
  assert.deepEqual(summary(A.newItems(before, bag('一顆錮元石(inlay stone)', '三顆彈珠(marble)'))), [['marble', 2]]);
  assert.deepEqual(summary(A.newItems(before, bag('一顆錮元石(inlay stone)', '一顆彈珠(other id)'))), [['other id', 1]], 'the ID is part of the key');
});

test('newItems: marked and worn lines are never picked; the order is from the back of the bag; ref counts every line of the ID', () => {
  const lines = newItems => newItems.map(item => [item.ref, item.take]);
  assert.deepEqual(lines(A.newItems(bag('錮元石(stone)', '* 照妖鏡(stone)'), bag('錮元石(stone)', '* 照妖鏡(stone)', '二面照妖鏡(stone)'))), [['stone 3', 2]], 'the marked one is skipped but still counts for the ref');
  assert.deepEqual(lines(A.newItems(bag(), bag('錮元石(stone)', '照妖鏡(stone)'))), [['stone 2', 1], ['stone', 1]], 'back to front');
  assert.deepEqual(lines(A.newItems(bag(), bag('ˇ無名手套(unknown hands) [view][remove]'))), [], 'worn');
});

test('newItems: take is capped by what is new, the rest of a stack was there before', () => {
  assert.deepEqual(summary(A.newItems(bag('一顆彈珠(marble)'), bag('四顆彈珠(marble)'))), [['marble', 3]]);
  assert.deepEqual(summary(A.newItems(bag('五顆彈珠(marble)'), bag('六顆彈珠(marble)'))), [['marble', 1]]);
});

test('routeSteps: counts the steps of the run segments only (a leading number is the count, none is one)', () => {
  assert.equal(A.routeSteps('run e n s'), 3);
  assert.equal(A.routeSteps('run 5n 2o sw'), 8);
  assert.equal(A.routeSteps('run 2e'), 2);
  assert.equal(A.routeSteps('run e 5n;push 牆壁;identify all'), 6, 'push and identify are not steps');
  assert.equal(A.routeSteps('run e 2n;push 櫃子;run 3s w'), 7, 'every run segment counts');
  assert.equal(A.routeSteps('run 10n'), 10);
  assert.equal(A.routeSteps(''), 0);
  assert.equal(A.routeSteps('push 牆壁;identify all'), 0);
  assert.equal(A.routeSteps('  run  e   2n  '), 3, 'extra spaces');
  assert.equal(A.routeSteps(';;run e;'), 1, 'empty segments');
});

// helpSteps：說明頁的步驟清單（純函式，設定頁之後也用）
const defaultHelp = (context = {}) => A.helpSteps(A.normalizeSettings({}), { altId: '', giveIds: [], healMode: 'eat', healCommand: '', ...context });
const stepOf = (steps, command) => steps.find(step => step.command === command);

test('helpSteps: with the default settings every route shows its steps and the qi it needs (steps x 3), same as routeSteps', () => {
  const steps = defaultHelp();
  const D = A.DEFAULTS;
  const expected = [[D.identifyTrip, 26, 78], [D.identifyBack, 23, 69], [D.barleyTrip, 24, 72], [D.barleyBack, 24, 72], [D.oldmanTrip, 20, 60], [D.oldmanBack, 21, 63], [D.sellTrip, 2, 6], [D.sellBack, 2, 6]];
  expected.forEach(([command, count, qi]) => {
    const step = stepOf(steps, command);
    assert.ok(step, `a step for ${command}`);
    assert.equal(step.steps, count, command);
    assert.equal(step.qi, count * 3, command);
    assert.equal(step.steps, A.routeSteps(command), 'same count as the real check');
    assert.equal(step.qi, qi);
  });
});

test('helpSteps: lists the commands the trip sends', () => {
  const commands = defaultHelp().map(step => step.command);
  ['i', 'identify all', 'buy 6', 'treasure unknown object', 'give oldman barley'].forEach(command => assert.ok(commands.includes(command), command));
  assert.ok(defaultHelp().some(step => /sell all/.test(step.command ?? '')), 'sell all');
});

test('helpSteps: an empty altTrip says the alt stands at the waiter; a filled one lists the way there and back with steps and qi', () => {
  const blank = defaultHelp({ altId: 'bob' });
  assert.ok(blank.some(step => /小號在 waiter/.test(step.text)), blank.map(step => step.text).join('\n'));
  assert.ok(blank.some(step => /give <ref> to bob/.test(step.command ?? '')), 'the give command with the alt ID');
  const walk = A.helpSteps(A.normalizeSettings({ altTrip: 'run 3n', altBack: 'run 3s' }), { altId: 'bob', giveIds: [], healMode: 'eat', healCommand: '' });
  assert.equal(stepOf(walk, 'run 3n').qi, 9);
  assert.equal(stepOf(walk, 'run 3s').steps, 3);
  assert.ok(!walk.some(step => /小號在 waiter/.test(step.text)));
});

test('helpSteps: no alt ID says what is kept goes secure on the body; always-give IDs are listed', () => {
  const none = defaultHelp({ giveIds: ['stone'] });
  assert.ok(none.some(step => /secure/.test(step.text) && /沒設小號/.test(step.text)), none.map(step => step.text).join('\n'));
  assert.ok(none.some(step => /unknown herb/.test(step.text) && /stone/.test(step.text)), 'herb and giveIds');
});

test('helpSteps: no heal command says stand and wait; a heal command is listed with where it comes from', () => {
  const none = defaultHelp();
  assert.ok(none.some(step => /站著等氣回來/.test(step.text)), none.map(step => step.text).join('\n'));
  const eat = defaultHelp({ healCommand: 'eat pill', healMode: 'eat' });
  const eatStep = eat.find(step => step.command === 'eat pill');
  assert.ok(eatStep && /吃藥/.test(eatStep.text));
  assert.ok(!eat.some(step => /站著等氣回來/.test(step.text)));
  const rest = defaultHelp({ healCommand: 'sleep', healMode: 'rest' });
  assert.ok(/休息/.test(rest.find(step => step.command === 'sleep').text));
});

test('helpSteps: says where each setting lives: routes in 去鑑定, alt ID and always-give in 負重與自動整理, the heal command in 補氣與安全 by heal mode', () => {
  const text = steps => steps.map(step => step.text).join('\n');
  const eat = text(defaultHelp({ altId: 'bob' }));
  assert.match(eat, /設定在哪裡/);
  assert.match(eat, /「設定」分頁 →「去鑑定」/);
  assert.match(eat, /小號的英文 ID.*「地圖巡怪」→「負重與自動整理」/);
  assert.match(eat, /「補氣與安全」的「吃藥指令」/);
  assert.match(text(defaultHelp({ healMode: 'rest' })), /「補氣與安全」的「休息時送的指令」/);
  assert.match(text(defaultHelp()), /沒設小號（到「地圖巡怪」→「負重與自動整理」填「小號的英文 ID」）/);
});

test('helpSteps and normalizeSettings: the repair fields are blank by default (no repair step); filled, the repair walk, command and walk back are listed', () => {
  assert.equal(A.DEFAULTS.repairTrip, '');
  assert.ok(!defaultHelp().some(step => /修理/.test(step.text)));
  const steps = A.helpSteps(A.normalizeSettings({ repairTrip: ' run 4n ', repairCommand: 'repair all', repairBack: 'run 4s' }), { altId: '', giveIds: [], healMode: 'eat', healCommand: '' });
  assert.equal(stepOf(steps, 'run 4n').qi, 12);
  assert.ok(stepOf(steps, 'repair all'));
  assert.equal(stepOf(steps, 'run 4s').steps, 4);
});

// id 指令的真實輸出（節錄）；黃金拳套用 golden glove 叫不到、GLOVE 叫得到
const IDS = `你(妳)身上攜帶物品的別稱如下(右方):
在線獎勵禮盒             = reward box, box, ITEM
黃金拳套                 = golden glove, glove, EQUIP, WEAPON, GLOVE
鋼鐵拳套                 = iron glove, glove, EQUIP, WEAPON, GLOVE
神祕腰帶                 = belt, EQUIP, ARMORS, WAIST`;
test('parseIds: reads the name and every alias of each line of id, in the game order', () => {
  assert.deepEqual(globalThis.CatworldHuntParse.parseIds(IDS)[1], { name: '黃金拳套', ids: ['golden glove', 'glove', 'EQUIP', 'WEAPON', 'GLOVE'] });
  assert.equal(globalThis.CatworldHuntParse.parseIds(IDS).length, 4);
});

test('aliasRefs: the other aliases of the thing, numbered by how many things before it share the alias; category words come last', () => {
  const entries = globalThis.CatworldHuntParse.parseIds(IDS);
  assert.deepEqual(A.aliasRefs(entries, '黃金拳套', 'golden glove'), ['glove', 'GLOVE', 'EQUIP', 'WEAPON']);
  assert.deepEqual(A.aliasRefs(entries, '鋼鐵拳套', 'iron glove'), ['glove 2', 'GLOVE 2', 'EQUIP 2', 'WEAPON 2']);
  assert.deepEqual(A.aliasRefs(entries, '沒有的東西', 'x'), []);
});
