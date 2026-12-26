const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('../../catworld-auto-command/zap-equipment.js');

const E = globalThis.CatworldZapEquipment;
const fixture = name => fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'equipment', name), 'utf8');
const identify = () => E.parseEquipmentBlocks(fixture('identify-sample.txt'));
const byName = name => identify().find(block => block.name === name);

test('parseEquipmentBlocks reads the real identify sample', () => {
  assert.deepEqual(identify().map(block => block.name),
    ['霧起時', '鋼盔甲', '時光的河流', '銅棒', '鉗鐵護手', '星河', '護身符', '粗麻拳套', '殘缺的白鐵刀', '骷髏戒指']);
});

test('parseEquipmentBlocks reads an armor block with attributes and potential', () => {
  const mist = byName('霧起時');
  assert.equal(mist.category, '披風類防具');
  assert.equal(mist.kind, 'armor');
  assert.equal(mist.primary, 21);
  assert.equal(mist.needExp, 100000);
  assert.deepEqual(mist.attrs, [{ name: '精傷害減少', value: 1 }]);
});

test('parseEquipmentBlocks keeps several attributes including negative ones', () => {
  assert.deepEqual(byName('鋼盔甲').attrs, [
    { name: '行動', value: 2 }, { name: '攻擊', value: 5 }, { name: '重量', value: -8 },
  ]);
  assert.equal(byName('鋼盔甲').primary, 37);
});

test('parseEquipmentBlocks handles a block without rank or attributes', () => {
  const river = byName('時光的河流');
  assert.equal(river.primary, 23);
  assert.deepEqual(river.attrs, []);
  assert.equal(river.needExp, 150000);
});

test('parseEquipmentBlocks reads a weapon', () => {
  const club = byName('銅棒');
  assert.equal(club.category, '杖類武器');
  assert.equal(club.kind, 'weapon');
  assert.equal(club.primary, 48);
  assert.equal(club.needExp, 0);
});

test('parseEquipmentBlocks normalises attribute names', () => {
  assert.deepEqual(byName('殘缺的白鐵刀').attrs, [{ name: '輔助精恢復', value: 5 }, { name: '招架', value: 2 }]);
  const old = E.parseEquipmentBlocks('此物名曰 ：甲，盔甲類防具\n防 禦 力 ：9 / 9\n屬    性 ：+3   補助精回復\n佩帶條件 ：經驗 0');
  assert.deepEqual(old[0].attrs, [{ name: '輔助精恢復', value: 3 }]);
});

test('parseEquipmentBlocks ignores noise between blocks', () => {
  assert.deepEqual(byName('護身符').attrs, [], 'the 特殊物品 line is not an attribute');
  assert.deepEqual(byName('粗麻拳套').attrs, [], 'the picture after it is not an attribute');
  assert.equal(byName('骷髏戒指').primary, 5);
  assert.equal(identify().length, 10, 'no block is made out of the pictures or the closing lines');
});

test('parseEquipmentBlocks reads the view samples', () => {
  const [cloak] = E.parseEquipmentBlocks(fixture('view-samples.txt'));
  assert.equal(cloak.name, '暮歌');
  assert.equal(cloak.category, '披風類防具');
  assert.equal(cloak.primary, 31);
  assert.deepEqual(cloak.attrs, [{ name: '棒法', value: 4 }, { name: '拳腳', value: 9 }]);
  assert.equal(cloak.needExp, 400000, 'the 使用者 prefix is skipped');
  const [armor] = E.parseEquipmentBlocks(fixture('view-sample-armor.txt'));
  assert.equal(armor.name, '黑羽長風鎧');
  assert.equal(armor.primary, 48);
  assert.deepEqual(armor.attrs, [{ name: '攻擊', value: 22 }]);
  assert.equal(armor.needExp, 150000);
});

test('normalizeAttrName', () => {
  assert.equal(E.normalizeAttrName('補助精回復'), '輔助精恢復');
  assert.equal(E.normalizeAttrName('輔助氣恢復'), '輔助氣恢復');
  assert.equal(E.normalizeAttrName(' 劍術 '), '劍術');
});

test('parseEquipmentBlocks returns nothing for plain text', () => {
  assert.deepEqual(E.parseEquipmentBlocks('你拿著無名物品給衰老頭看了一下...'), []);
  assert.deepEqual(E.parseEquipmentBlocks(''), []);
});

const piece = (name, primary, attrs = [], extra = {}) => ({
  name, category: '披風類防具', kind: 'armor', primary, attrs, needExp: 0, ...extra,
});
const base = (name, primary, attrs = []) => ({ name, primary, attrs, needExp: 0, readAt: 0 });
const stats = { mainWeapon: '劍', exp: 414748 };

const ALWAYS_RELATED = ['攻擊', '輔助氣恢復', '內功'];

test('relatedAttrNames: attack, assist qi recovery and inner power count for everyone, the weapon skill follows the main weapon type', () => {
  assert.deepEqual(E.relatedAttrNames('劍'), [...ALWAYS_RELATED, '劍術']);
  assert.deepEqual(E.relatedAttrNames('刀'), [...ALWAYS_RELATED, '刀法']);
  assert.deepEqual(E.relatedAttrNames('拳套'), [...ALWAYS_RELATED, '拳術']);
  ['', undefined, '法師'].forEach(value => assert.deepEqual(E.relatedAttrNames(value), ALWAYS_RELATED));
});

test('scoreAttrs weights related attributes double and ignores weight and hardness', () => {
  assert.equal(E.scoreAttrs([{ name: '攻擊', value: 5 }, { name: '行動', value: 2 }, { name: '重量', value: -8 }], ['攻擊']), 12);
  assert.equal(E.scoreAttrs([{ name: '抵抗', value: -3 }], ['攻擊']), -3);
  assert.equal(E.scoreAttrs([{ name: '硬度', value: 50 }], ['攻擊']), 0);
});

test('compareEquipment says worse when the primary value is much lower', () => {
  const result = E.compareEquipment(piece('霧起時', 21, [{ name: '精傷害減少', value: 1 }]),
    [base('暮歌', 31, [{ name: '棒法', value: 4 }, { name: '拳腳', value: 9 }])], stats);
  assert.equal(result.verdict, 'worse');
  assert.equal(result.against, '暮歌');
  assert.ok(result.reasons.includes('防禦 -10'));
});

test('compareEquipment says worse for the real steel armor against the black armor', () => {
  const steel = piece('鋼盔甲', 37, [{ name: '行動', value: 2 }, { name: '攻擊', value: 5 }, { name: '重量', value: -8 }], { category: '盔甲類防具' });
  assert.equal(E.compareEquipment(steel, [base('黑羽長風鎧', 48, [{ name: '攻擊', value: 22 }])], stats).verdict, 'worse');
});

test('compareEquipment says better when the primary value is much higher', () => {
  const result = E.compareEquipment(piece('新披風', 40), [base('暮歌', 31)], stats);
  assert.equal(result.verdict, 'better');
  assert.equal(result.text, '比現在好，建議留下');
});

test('compareEquipment decides by attributes when the primary values are close', () => {
  const plus = [{ name: '攻擊', value: 5 }];
  const better = E.compareEquipment(piece('甲', 31, plus), [base('乙', 30)], stats);
  assert.equal(better.verdict, 'better');
  assert.ok(better.reasons.includes('多了 攻擊 +5'));
  const worse = E.compareEquipment(piece('甲', 30), [base('乙', 31, plus)], stats);
  assert.equal(worse.verdict, 'worse');
  assert.ok(worse.reasons.includes('少了 攻擊 5'));
  const equal = E.compareEquipment(piece('甲', 30, plus), [base('乙', 30, plus)], stats);
  assert.equal(equal.verdict, 'equal');
  assert.equal(equal.text, '相當');
});

// 真實裝備（使用者貼的鑑定輸出）：黑羽長風鎧 防 48／攻擊 +22；烈陽戰甲 防 44／內功 +3、防禦 +9、攻擊 +9；血玉手套 防 23／輔助氣恢復 +5、氣上限 +16
const BLACK = base('黑羽長風鎧', 48, [{ name: '攻擊', value: 22 }]);
const armor = (name, primary, attrs) => piece(name, primary, attrs, { category: '盔甲類防具' });

test('compareEquipment recommends a piece whose primary value is a bit lower when its attributes make up for it', () => {
  const result = E.compareEquipment(armor('近似甲', 44, [{ name: '攻擊', value: 40 }, { name: '內功', value: 5 }]), [BLACK], stats);
  assert.equal(result.verdict, 'better');
  assert.equal(result.text, '比現在好，建議留下');
  assert.ok(result.reasons.includes('防禦 -4'));
  assert.ok(result.reasons.some(reason => reason.startsWith('屬性補回')), result.reasons.join('｜'));
});

test('compareEquipment: assist qi recovery and inner power are worth double like attack', () => {
  const lowerBy4 = (attrs) => E.compareEquipment(armor('甲', 44, attrs), [BLACK], stats).verdict;
  // 基準的攻擊 +22 值 44 分，主要數值少 4 值 16 分：候選的屬性要剛好 60 分才打平
  assert.equal(lowerBy4([{ name: '攻擊', value: 22 }, { name: '輔助氣恢復', value: 5 }, { name: '內功', value: 4 }]), 'better', '44 + 10 + 8 = 62');
  assert.equal(lowerBy4([{ name: '攻擊', value: 22 }, { name: '輔助氣恢復', value: 4 }, { name: '內功', value: 4 }]), 'equal', '44 + 8 + 8 = 60');
  assert.equal(lowerBy4([{ name: '攻擊', value: 22 }, { name: '行動', value: 15 }]), 'worse', '不相關的屬性每點只算 1 分：44 + 15 = 59');
});

test('compareEquipment: the weapon skill of the main weapon type is worth double, another weapon type is not', () => {
  const candidate = piece('劍衣', 27, [{ name: '劍術', value: 12 }]);
  const baseline = [base('舊衣', 31, [{ name: '攻擊', value: 1 }])];
  assert.equal(E.compareEquipment(candidate, baseline, { mainWeapon: '劍', exp: 0 }).verdict, 'better');
  assert.equal(E.compareEquipment(candidate, baseline, { mainWeapon: '刀', exp: 0 }).verdict, 'worse');
});

test('compareEquipment still says worse when the primary value is much lower and the attributes do not make up for it', () => {
  const result = E.compareEquipment(armor('烈陽戰甲', 20, [{ name: '內功', value: 3 }, { name: '防禦', value: 9 }, { name: '攻擊', value: 9 }]), [BLACK], stats);
  assert.equal(result.verdict, 'worse');
  assert.ok(!result.reasons.some(reason => reason.startsWith('屬性補回')));
});

test('compareEquipment: the real 烈陽戰甲 (44, with attributes) against the black armor (48, attack +22) is worse', () => {
  const sun = armor('烈陽戰甲', 44, [{ name: '內功', value: 3 }, { name: '防禦', value: 9 }, { name: '攻擊', value: 9 }]);
  assert.equal(E.compareEquipment(sun, [BLACK], stats).verdict, 'worse');
});

test('compareEquipment: a much higher primary value no longer wins when its attributes are far worse', () => {
  const candidate = piece('高防低屬', 34, [{ name: '攻擊', value: -10 }]);
  assert.equal(E.compareEquipment(candidate, [base('原本', 31, [{ name: '攻擊', value: 5 }])], stats).verdict, 'worse');
});

test('compareEquipment has no baseline to compare with', () => {
  const none = E.compareEquipment(piece('甲', 30), [], stats);
  assert.deepEqual([none.verdict, none.text, none.against], ['none', '沒有基準可比', null]);
  assert.equal(E.compareEquipment(piece('甲', null), [base('乙', 30)], stats).verdict, 'none');
  assert.equal(E.compareEquipment(piece('甲', 30), [base('乙', null)], stats).verdict, 'none');
});

test('compareEquipment compares against the weakest of several worn pieces', () => {
  const rings = [base('戒指 A', 5), base('戒指 B', 20)];
  const better = E.compareEquipment(piece('新戒指', 12), rings, stats);
  assert.deepEqual([better.verdict, better.against], ['better', '戒指 A']);
  assert.equal(E.compareEquipment(piece('新戒指', 1), rings, stats).verdict, 'worse');
  assert.equal(E.compareEquipment(piece('新戒指', 4), rings, stats).verdict, 'equal');
});

test('compareEquipment flags an item the user cannot wear yet', () => {
  const heavy = piece('重甲', 50, [], { needExp: 500000 });
  assert.equal(E.compareEquipment(heavy, [base('暮歌', 31)], stats).blocked, true);
  assert.equal(E.compareEquipment(heavy, [base('暮歌', 31)], { mainWeapon: '劍', exp: NaN }).blocked, false);
  assert.equal(E.compareEquipment(piece('輕甲', 50, [], { needExp: 100 }), [base('暮歌', 31)], stats).blocked, false);
});

test('compareEquipment copes with an unset main weapon', () => {
  const result = E.compareEquipment(piece('甲', 31, [{ name: '攻擊', value: 5 }]), [base('乙', 30)], { exp: 1000 });
  assert.equal(result.verdict, 'better');
});

test('parseWornHtml reads the real inventory', () => {
  const worn = E.parseWornHtml(fixture('inventory.html'));
  assert.equal(worn.length, 11);
  assert.deepEqual(worn.find(item => item.name === '吳鉤劍').weapon, true);
  assert.equal(worn.find(item => item.name === '金線手套').weapon, false, 'a name split across spans is joined');
  assert.ok(worn.some(item => item.name === '青絲頭巾'));
  assert.ok(worn.every(item => /^\d+$/.test(item.id)));
  assert.ok(!worn.some(item => item.name.includes('蜆精') || item.name.includes('禮盒')), 'unworn items are left out');
});

test('parseWornHtml pairs the mark and the view link on the same line only', () => {
  const html = [
    '<span> *</span><span>ˇ</span><span>勁衣</span>(power cloth) [<a target="view #111">view</a>][<a target="remove #111">remove</a>]',
    '<span> *</span>  三瓶<span>蜆精</span>(clam essence) [<a target="view #222">view</a>]',
  ].join('\n');
  assert.deepEqual(E.parseWornHtml(html), [{ name: '勁衣', id: '111', weapon: false }]);
});

test('parseWornHtml lists each worn id once even when the inventory appears twice in the buffer', () => {
  // 介面的 HTML 緩衝是滑動視窗：玩家先前自己打過 i、房間一直有人說話讓緩衝不清，新舊兩份清單會接在一起
  const html = fixture('inventory.html');
  const worn = E.parseWornHtml(html + '\n' + html);
  assert.equal(worn.length, 11);
  assert.equal(new Set(worn.map(item => item.id)).size, 11);
});

const worn = (name, id = '1', weapon = false) => ({ name, id, weapon });

test('baseline helpers group by category and never mutate', () => {
  const [cloak] = E.parseEquipmentBlocks(fixture('view-samples.txt'));
  const [armor] = E.parseEquipmentBlocks(fixture('view-sample-armor.txt'));
  const store = E.replaceBaseline([cloak, armor], 5000);
  assert.deepEqual(Object.keys(store).sort(), ['披風類防具', '盔甲類防具']);
  assert.deepEqual(store['披風類防具'][0], { name: '暮歌', primary: 31, attrs: cloak.attrs, needExp: 400000, readAt: 5000 });
  const before = JSON.stringify(store);
  const updated = E.upsertBaseline(store, { ...cloak, primary: 33 }, 6000);
  assert.equal(updated['披風類防具'].length, 1, 'same category and name replaces');
  assert.equal(updated['披風類防具'][0].primary, 33);
  assert.equal(updated['披風類防具'][0].readAt, 6000);
  const added = E.upsertBaseline(store, { ...cloak, name: '另一件' }, 6000);
  assert.equal(added['披風類防具'].length, 2, 'a different name is added');
  assert.equal(JSON.stringify(store), before, 'the input store is untouched');
});

test('tracker splits an identify run into candidates and later view blocks into passive ones', () => {
  const tracker = E.createTracker();
  tracker.feed(fixture('identify-sample.txt'), 1000);
  const first = tracker.flush(1100);
  assert.equal(first.candidates.length, 10);
  assert.deepEqual(first.passive, []);
  tracker.feed(fixture('view-samples.txt'), 2000);
  const second = tracker.flush(2100);
  assert.deepEqual(second.candidates, []);
  assert.deepEqual(second.passive.map(block => block.name), ['暮歌']);
});

test('tracker joins a block that arrives in two feeds', () => {
  const tracker = E.createTracker();
  tracker.feed('> 你想請馬鑑定師鑑定所有無名物。\n此物名曰 ：星河，項鍊類防具\n硬    度 ：64\n防 禦 力 ：10 / 10\n', 1000);
  tracker.feed('屬    性 ：+5   抵抗\n佩帶條件 ：經驗 150000\n馬鑑定師說道：共鑑定一樣無名物，歡迎再次光臨。\n', 1200);
  const { candidates } = tracker.flush(1300);
  assert.equal(candidates.length, 1);
  assert.deepEqual(candidates[0].attrs, [{ name: '抵抗', value: 5 }]);
  assert.equal(candidates[0].needExp, 150000);
});

test('tracker knows when an identify run is open', () => {
  const tracker = E.createTracker();
  assert.equal(tracker.running(0), false);
  tracker.feed('> 你想請馬鑑定師鑑定所有無名物。\n', 0);
  assert.equal(tracker.running(1000), true);
  tracker.feed('馬鑑定師說道：共鑑定十樣無名物，歡迎再次光臨。\n', 2000);
  assert.equal(tracker.running(2500), false);
});

test('tracker closes a run that never ends after the timeout', () => {
  const tracker = E.createTracker({ runTimeoutMs: 30000 });
  tracker.feed('> 你想請馬鑑定師鑑定所有無名物。\n', 0);
  tracker.feed('此物名曰 ：星河，項鍊類防具\n防 禦 力 ：10 / 10\n', 1000);
  assert.equal(tracker.running(30000), true);
  assert.equal(tracker.running(31001), false);
});

test('tracker only allows a passive update for a uniquely named worn piece', () => {
  const tracker = E.createTracker();
  tracker.setWorn([worn('暮歌'), worn('暮歌', '2'), worn('勁衣', '3')]);
  assert.equal(tracker.isPassiveUpdatable('勁衣'), true);
  assert.equal(tracker.isPassiveUpdatable('暮歌'), false, 'two worn pieces share the name');
  assert.equal(tracker.isPassiveUpdatable('銅棒'), false, 'not worn at all');
  assert.deepEqual(tracker.wornNames().sort(), ['勁衣', '暮歌', '暮歌']);
});

test('tracker recognises an end line that is split across two feeds', () => {
  const tracker = E.createTracker();
  tracker.feed('> 你想請馬鑑定師鑑定所有無名物。\n此物名曰 ：星河，項鍊類防具\n防 禦 力 ：10 / 10\n馬鑑定師說道：共鑑定一', 1000);
  tracker.feed('樣無名物，歡迎再次光臨。\n', 1200);
  assert.equal(tracker.flush(1300).candidates.length, 1);
  assert.equal(tracker.running(1500), false, 'the run is closed by the split end line');
  tracker.feed('此物名曰 ：吳鉤劍，劍類武器\n傷 害 力 ：66 / 66\n', 120000);
  const later = tracker.flush(120100);
  assert.deepEqual([later.candidates.length, later.passive.length], [0, 1], 'a later view block is passive');
});

test('tracker recognises a start line that is split across two feeds', () => {
  const tracker = E.createTracker();
  tracker.feed('> 你想請馬鑑定師鑑', 1000);
  tracker.feed('定所有無名物。\n此物名曰 ：星河，項鍊類防具\n防 禦 力 ：10 / 10\n', 1100);
  assert.equal(tracker.running(1200), true);
  assert.equal(tracker.flush(1300).candidates.length, 1);
});

test('tracker closes a run that timed out even when no end line ever arrives', () => {
  const tracker = E.createTracker({ runTimeoutMs: 30000 });
  tracker.feed('> 你想請馬鑑定師鑑定所有無名物。\n此物名曰 ：星河，項鍊類防具\n防 禦 力 ：10 / 10\n', 1000);
  assert.equal(tracker.flush(1100).candidates.length, 1);
  tracker.feed('此物名曰 ：吳鉤劍，劍類武器\n傷 害 力 ：66 / 66\n', 100000);
  const later = tracker.flush(100100);
  assert.deepEqual([later.candidates.length, later.passive.length], [0, 1]);
});

test('mergeBaseline keeps the old entry of a piece that was expected but not read', () => {
  const [cloak] = E.parseEquipmentBlocks(fixture('view-samples.txt'));
  const [armor] = E.parseEquipmentBlocks(fixture('view-sample-armor.txt'));
  const old = E.replaceBaseline([cloak, armor], 1000);
  const [fresh] = E.parseEquipmentBlocks(fixture('view-samples.txt'));
  const merged = E.mergeBaseline(old, [{ ...fresh, primary: 33 }], ['暮歌', '黑羽長風鎧'], 5000);
  assert.equal(merged['披風類防具'][0].primary, 33, 'the freshly read piece is updated');
  assert.equal(merged['披風類防具'][0].readAt, 5000);
  assert.equal(merged['盔甲類防具'][0].name, '黑羽長風鎧', 'the piece that did not answer is kept');
  assert.equal(merged['盔甲類防具'][0].readAt, 1000, 'with its old timestamp');
});

test('mergeBaseline drops pieces that are no longer worn', () => {
  const [cloak] = E.parseEquipmentBlocks(fixture('view-samples.txt'));
  const old = E.replaceBaseline([cloak], 1000);
  assert.deepEqual(E.mergeBaseline(old, [], ['勁衣'], 5000), {}, 'not in the worn list and not read');
});

test('compareEquipment phrases a missing attribute without a misleading plus sign', () => {
  const candidate = piece('甲', 30, [{ name: '攻擊', value: -20 }]);
  const result = E.compareEquipment(candidate, [base('乙', 30)], stats);
  assert.ok(result.reasons.includes('少了 攻擊 20'));
  const gone = E.compareEquipment(piece('甲', 30), [base('乙', 30, [{ name: '攻擊', value: 5 }])], stats);
  assert.ok(gone.reasons.includes('少了 攻擊 5'));
});

// ---- 附屬能力門檻（設定頁「附屬能力達到門檻就建議留下」）----
test('normalizeKeepRule: off with the default threshold when unset or broken, a valid rule is kept as is', () => {
  assert.deepEqual(E.normalizeKeepRule(undefined), { enabled: false, min: 10, equal: false, other: false });
  assert.deepEqual(E.normalizeKeepRule({ other: true }), { enabled: false, min: 10, equal: false, other: true });
  assert.deepEqual(E.normalizeKeepRule({ other: 'yes' }).other, false);
  assert.deepEqual(E.normalizeKeepRule({ enabled: true, min: 15 }), { enabled: true, min: 15, equal: false, other: false }, 'an old save without equal is off');
  assert.deepEqual(E.normalizeKeepRule({ enabled: 'yes', min: 0 }), { enabled: false, min: 10, equal: false, other: false });
  assert.deepEqual(E.normalizeKeepRule({ enabled: true, min: 2.5 }), { enabled: true, min: 10, equal: false, other: false });
  assert.deepEqual(E.normalizeKeepRule({ enabled: true, min: '8' }), { enabled: true, min: 10, equal: false, other: false });
  assert.deepEqual(E.normalizeKeepRule({ equal: true }), { enabled: false, min: 10, equal: true, other: false });
  assert.deepEqual(E.normalizeKeepRule({ equal: 'yes' }), { enabled: false, min: 10, equal: false, other: false });
});

const KEEP = { enabled: true, min: 10 };

test('keep equal: off by default an equal piece stays equal; on, it is keep with its own text and kept by pickKeepers, worse and none are not touched', () => {
  const same = piece('同品', 31);
  const off = E.compareEquipment(same, [base('暮歌', 31)], stats);
  assert.deepEqual([off.verdict, off.text], ['equal', '相當']);
  const on = E.compareEquipment(same, [base('暮歌', 31)], { ...stats, keep: { enabled: false, min: 10, equal: true } });
  assert.deepEqual([on.verdict, on.text], ['keep', '相當，建議留下']);
  assert.equal(E.compareEquipment(piece('薄品', 20), [base('暮歌', 31)], { ...stats, keep: { equal: true } }).verdict, 'worse');
  assert.equal(E.compareEquipment(same, [], { ...stats, keep: { equal: true } }).verdict, 'none');
  assert.equal(E.compareEquipment(piece('新披風', 40), [base('暮歌', 31)], { ...stats, keep: { equal: true } }).verdict, 'better');
  const blocks = [same];
  const baselineOf = () => [base('暮歌', 31)];
  assert.equal(E.pickKeepers(blocks, { baselineOf, ...stats }).length, 0);
  assert.equal(E.pickKeepers(blocks, { baselineOf, ...stats, keep: { equal: true } }).length, 1);
});

test('keep equal: an attribute at the threshold still gives the threshold reason first', () => {
  const result = E.compareEquipment(piece('同品', 31, [{ name: '攻擊', value: 12 }]), [base('暮歌', 31, [{ name: '攻擊', value: 12 }])], { ...stats, keep: { enabled: true, min: 10, equal: true } });
  assert.deepEqual([result.verdict, result.text], ['keep', '屬性達門檻，建議留下']);
});

test('keep rule: a worse piece with one attribute at the threshold is marked keep, the comparison reasons stay', () => {
  const result = E.compareEquipment(armor('薄甲', 20, [{ name: '行動', value: 10 }]), [BLACK], { ...stats, keep: KEEP });
  assert.equal(result.verdict, 'keep');
  assert.equal(result.text, '屬性達門檻，建議留下');
  assert.equal(result.reasons[0], '行動 +10 達門檻 10');
  assert.ok(result.reasons.includes('防禦 -28'), result.reasons.join('｜'));
  assert.equal(result.against, '黑羽長風鎧');
  const two = E.compareEquipment(armor('薄甲', 20, [{ name: '行動', value: 10 }, { name: '攻擊', value: 25 }]), [BLACK], { ...stats, keep: KEEP });
  assert.equal(two.reasons[0], '攻擊 +25 達門檻 10', 'the reason names the strongest qualifying attribute');
});

test('keep rule: off by default; an attribute just under the threshold, an ignored attribute or a negative one does not keep', () => {
  const thin = attrs => E.compareEquipment(armor('薄甲', 20, attrs), [BLACK], { ...stats, keep: KEEP }).verdict;
  assert.equal(E.compareEquipment(armor('薄甲', 20, [{ name: '行動', value: 10 }]), [BLACK], stats).verdict, 'worse');
  assert.equal(E.compareEquipment(armor('薄甲', 20, [{ name: '行動', value: 10 }]), [BLACK], { ...stats, keep: { enabled: false, min: 10 } }).verdict, 'worse');
  assert.equal(thin([{ name: '行動', value: 9 }]), 'worse');
  assert.equal(thin([{ name: '硬度', value: 80 }, { name: '潛能', value: 30 }, { name: '重量', value: 12 }]), 'worse');
  assert.equal(thin([{ name: '行動', value: -12 }]), 'worse');
});

test('keep rule: applies with a baseline and when the piece cannot be worn yet; a better piece stays better; without a baseline it stays none', () => {
  const alone = E.compareEquipment(piece('孤品', 5, [{ name: '攻擊', value: 12 }]), [], { ...stats, keep: KEEP });
  assert.deepEqual([alone.verdict, alone.against], ['none', null], 'no baseline: the threshold does not turn none into keep');
  const unread = E.compareEquipment(piece('孤品', 5, [{ name: '攻擊', value: 12 }]), [base('乙', null)], { ...stats, keep: KEEP });
  assert.equal(unread.verdict, 'none', 'worn but never read: also none');
  const worse = E.compareEquipment(piece('薄品', 5, [{ name: '攻擊', value: 12 }]), [base('暮歌', 31)], { ...stats, keep: KEEP });
  assert.deepEqual([worse.verdict, worse.reasons[0]], ['keep', '攻擊 +12 達門檻 10'], 'with a baseline the threshold still keeps a worse piece');
  const blocked = E.compareEquipment(piece('重品', 5, [{ name: '攻擊', value: 12 }], { needExp: 999999999 }), [base('暮歌', 31)], { ...stats, keep: KEEP });
  assert.deepEqual([blocked.verdict, blocked.blocked], ['keep', true]);
  assert.equal(E.compareEquipment(piece('新披風', 40, [{ name: '攻擊', value: 12 }]), [base('暮歌', 31)], { ...stats, keep: KEEP }).verdict, 'better');
});

// ---- 比較的計分規則可以調（設定頁「裝備比較計分」，存在 equipmentScore）----
const DEFAULT_SCORE = { primaryGap: 3, primaryWeight: 4, skillWeight: 3, relatedWeight: 2, otherWeight: 1, ignored: ['重量', '硬度', '潛能', '損修'], related: ['攻擊', '輔助氣恢復', '內功'] };

test('normalizeScoreRule: nothing stored is the built-in rule, bad numbers fall back or are clamped, lists are cleaned', () => {
  assert.deepEqual(E.normalizeScoreRule(undefined), DEFAULT_SCORE);
  assert.deepEqual(E.normalizeScoreRule(null), DEFAULT_SCORE);
  assert.deepEqual(E.normalizeScoreRule({ primaryGap: 0, primaryWeight: 2.5 }), { ...DEFAULT_SCORE, primaryGap: 0, primaryWeight: 2.5 }, 'zero and decimals are fine');
  const bad = E.normalizeScoreRule({ primaryGap: 'x', primaryWeight: -1, relatedWeight: 1e9, otherWeight: NaN });
  assert.deepEqual([bad.primaryGap, bad.primaryWeight, bad.relatedWeight, bad.otherWeight], [3, 0, 1000, 1], 'text and NaN fall back, negatives go to 0, huge values are capped');
  assert.equal(E.normalizeScoreRule({ primaryGap: 2.7 }).primaryGap, 2, 'whole points only');
});

test('normalizeScoreRule: a list can be text or an array, names are normalised and de-duplicated, an empty list stays empty', () => {
  assert.deepEqual(E.normalizeScoreRule({ related: '補助氣回復、 攻擊 ,攻擊\n內功' }).related, ['輔助氣恢復', '攻擊', '內功']);
  assert.deepEqual(E.normalizeScoreRule({ ignored: ['重量', '  ', '重量', '硬度'] }).ignored, ['重量', '硬度']);
  assert.deepEqual(E.normalizeScoreRule({ ignored: '' }).ignored, [], 'ignore nothing');
  assert.deepEqual(E.normalizeScoreRule({ related: [] }).related, [], 'nothing counts double');
  assert.deepEqual(E.normalizeScoreRule({ ignored: 5 }).ignored, DEFAULT_SCORE.ignored, 'not a list: the default');
  const many = E.normalizeScoreRule({ ignored: Array.from({ length: 40 }, (_, i) => `屬性` + i).concat(['長'.repeat(30)]) }).ignored;
  assert.equal(many.length, 30, 'at most 30 names');
  assert.ok(many.every(name => name.length <= 20), 'and no very long ones');
});

test('compareEquipment without a score rule is exactly the built-in rule', () => {
  const candidate = armor('近似甲', 44, [{ name: '攻擊', value: 40 }, { name: '內功', value: 5 }]);
  assert.deepEqual(E.compareEquipment(candidate, [BLACK], stats), E.compareEquipment(candidate, [BLACK], { ...stats, score: E.normalizeScoreRule(undefined) }));
  assert.deepEqual(E.compareEquipment(candidate, [BLACK], { ...stats, score: {} }), E.compareEquipment(candidate, [BLACK], stats), 'an empty stored object is the default too');
});

test('compareEquipment: the gap decides when the primary value starts to count, so a gap of 1 counts every point', () => {
  const verdict = score => E.compareEquipment(armor('甲', 31), [base('乙', 30)], { ...stats, score }).verdict;
  assert.equal(verdict(undefined), 'equal', 'one point is below the default gap of 3');
  assert.equal(verdict({ primaryGap: 1 }), 'better');
  assert.equal(verdict({ primaryGap: 1, primaryWeight: 0 }), 'equal', 'a weight of 0 turns the primary value off');
});

test('compareEquipment: the weights of related and other attributes change the verdict', () => {
  // 主要數值少 4（−16 分）；候選的攻擊 +9：預設相關每點 2 分＝18，總分 +2，比較好
  const candidate = armor('甲', 44, [{ name: '攻擊', value: 9 }]);
  const verdict = score => E.compareEquipment(candidate, [base('乙', 48)], { ...stats, score }).verdict;
  assert.equal(verdict(undefined), 'better');
  assert.equal(verdict({ relatedWeight: 1 }), 'worse', '9 − 16 < 0');
  assert.equal(verdict({ related: [] }), 'worse', 'attack is not related any more: 9 × 1');
  assert.equal(verdict({ related: [], otherWeight: 2 }), 'better', 'but 9 × 2 = 18 again');
});

test('compareEquipment: the ignored list decides which attributes are left out, including for the keep threshold', () => {
  const heavy = armor('甲', 30, [{ name: '重量', value: 20 }]);
  const verdict = score => E.compareEquipment(heavy, [base('乙', 30)], { ...stats, score }).verdict;
  assert.equal(verdict(undefined), 'equal', 'weight is ignored by default');
  assert.equal(verdict({ ignored: [] }), 'better', 'ignore nothing: weight +20 counts');
  const keep = { enabled: true, min: 10 };
  // 主要數值少 10（−40 分）：重量 +20 補不回來，所以不會先變成「比較好」，只剩門檻能留下它
  assert.equal(E.compareEquipment(heavy, [base('乙', 40)], { ...stats, keep }).verdict, 'worse', 'an ignored attribute never reaches the threshold');
  assert.equal(E.compareEquipment(heavy, [base('乙', 40)], { ...stats, keep, score: { ignored: [] } }).verdict, 'keep');
});

test('pickKeepers follows the score rule too', () => {
  const blocks = [armor('甲', 44, [{ name: '攻擊', value: 9 }])];
  const baselineOf = () => [base('乙', 48)];
  assert.equal(E.pickKeepers(blocks, { baselineOf, mainWeapon: '劍', exp: 414748 }).length, 1);
  assert.equal(E.pickKeepers(blocks, { baselineOf, mainWeapon: '劍', exp: 414748, score: { relatedWeight: 1 } }).length, 0);
});

test('pickKeepers: a piece with no baseline is not kept, even with the keep threshold on; weapons are still filtered by main weapon', () => {
  const blocks = [armor('甲', 30, [{ name: '攻擊', value: 12 }]), { ...piece('劍', 30, [], { category: '劍類武器' }), kind: 'weapon' }];
  const none = baselineOf => E.pickKeepers(blocks, { baselineOf, mainWeapon: '劍', exp: 414748, keep: KEEP });
  assert.equal(none(() => undefined).length, 0, 'category not worn');
  assert.equal(none(() => [base('乙', null)]).length, 0, 'worn but never read');
  assert.deepEqual(none(category => (category === '盔甲類防具' ? [base('乙', 10)] : undefined)).map(block => block.name), ['甲'], 'with a baseline it is judged normally');
  const axe = { ...piece('斧', 99, [], { category: '斧類武器' }), kind: 'weapon' };
  assert.equal(E.pickKeepers([axe], { baselineOf: () => [base('乙', 1)], mainWeapon: '劍' }).length, 0, 'other weapon type');
});

test('keep other: off by default, a piece with nothing to compare against stays out (the old rule)', () => {
  const sword = { ...piece('劍', 30, [{ name: '攻擊', value: 12 }], { category: '劍類武器' }), kind: 'weapon' };
  const cloak = armor('披', 30, [{ name: '攻擊', value: 12 }]);
  assert.equal(E.pickKeepers([sword, cloak], { baselineOf: () => undefined, mainWeapon: '鞭', exp: 414748, keep: KEEP }).length, 0);
});

test('keep other: on, an off-type weapon or a piece with no baseline is kept when one attribute reaches the threshold, with its own reason', () => {
  const keep = { ...KEEP, other: true };
  const sword = { ...piece('劍', 30, [{ name: '攻擊', value: 12 }], { category: '劍類武器' }), kind: 'weapon' };
  const cloak = armor('披', 30, [{ name: '攻擊', value: 12 }]);
  const opts = { baselineOf: () => undefined, mainWeapon: '鞭', exp: 414748, keep };
  assert.deepEqual(E.pickKeepers([sword, cloak], opts).map(block => block.name), ['劍', '披']);
  assert.equal(E.keepReason(sword, undefined, opts), '不是主要武器，攻擊 +12 達門檻 10，建議留下');
  assert.equal(E.keepReason(cloak, undefined, opts), '沒有基準可比，攻擊 +12 達門檻 10，建議留下');
});

test('keep other: on, still needs an attribute at the threshold, the threshold switch on, and leaves pieces that have a baseline to the normal rule', () => {
  const low = { ...piece('劍', 30, [{ name: '攻擊', value: 9 }], { category: '劍類武器' }), kind: 'weapon' };
  const hit = { ...piece('劍', 30, [{ name: '攻擊', value: 12 }], { category: '劍類武器' }), kind: 'weapon' };
  const opts = keep => ({ baselineOf: () => undefined, mainWeapon: '鞭', exp: 414748, keep });
  assert.equal(E.pickKeepers([low], opts({ ...KEEP, other: true })).length, 0, 'below the threshold');
  assert.equal(E.pickKeepers([hit], opts({ enabled: false, min: 10, other: true })).length, 0, 'threshold switch off');
  const whip = { ...piece('鞭', 20, [{ name: '攻擊', value: 1 }], { category: '鞭類武器' }), kind: 'weapon' };
  assert.equal(E.pickKeepers([whip], { ...opts({ ...KEEP, other: true }), baselineOf: () => [base('舊鞭', 40)] }).length, 0, 'a worse main weapon with a baseline is still not kept');
  assert.equal(E.keepReason(whip, [base('舊鞭', 40)], opts({ ...KEEP, other: true })), null);
});

test('keepReason gives the compare text for normally kept pieces', () => {
  const better = armor('甲', 44, [{ name: '攻擊', value: 3 }]);
  assert.equal(E.keepReason(better, [base('乙', 30)], { mainWeapon: '劍', exp: 414748 }), '比現在好，建議留下');
});

test('skill attributes weigh 3, the related list 2, everything else 1', () => {
  const rule = E.normalizeScoreRule(undefined);
  const related = E.relatedAttrNames('劍');
  const skills = E.skillAttrNames('劍');
  assert.deepEqual(skills, ['劍術']);
  assert.deepEqual(E.skillAttrNames('鞭'), ['鞭法']);
  assert.deepEqual(E.skillAttrNames(undefined), []);
  assert.equal(E.scoreAttrs([{ name: '劍術', value: 4 }], related, rule, skills), 12, '4 × 3');
  assert.equal(E.scoreAttrs([{ name: '攻擊', value: 4 }], related, rule, skills), 8, '4 × 2');
  assert.equal(E.scoreAttrs([{ name: '行動', value: 4 }], related, rule, skills), 4, '4 × 1');
  assert.equal(E.scoreAttrs([{ name: '鞭法', value: 4 }], related, rule, skills), 4, 'another weapon skill is just other for a sword user');
  assert.equal(E.scoreAttrs([{ name: '鞭法', value: 4 }], E.relatedAttrNames('鞭'), rule, E.skillAttrNames('鞭')), 12, 'but 3 per point for a whip user');
  assert.equal(E.scoreAttrs([{ name: '劍術', value: 4 }], [...related, '劍術'], rule, skills), 12, 'in both lists: the skill weight wins');
  assert.equal(E.scoreAttrs([{ name: '劍術', value: 4 }], related, E.normalizeScoreRule({ skillWeight: 5 }), skills), 20);
  assert.equal(E.scoreAttrs([{ name: '劍術', value: 4 }], related, E.normalizeScoreRule({ ignored: ['劍術'] }), skills), 0, 'ignored is not scored');
  // 主要數值少 3（−12 分）：劍術 +5 在權重 3 時 15 − 12 = +3 比較好，權重 2 時 10 − 12 = −2 比較差
  const verdict = score => E.compareEquipment(armor('甲', 27, [{ name: '劍術', value: 5 }]), [base('乙', 30)], { ...stats, score }).verdict;
  assert.equal(verdict(undefined), 'better');
  assert.equal(verdict({ skillWeight: 2 }), 'worse');
});

test('normalizeScoreRule: an old saved rule without skillWeight gets 3; the weight is clamped like the others', () => {
  assert.equal(E.normalizeScoreRule({ primaryGap: 3, primaryWeight: 4, relatedWeight: 2, otherWeight: 1 }).skillWeight, 3);
  assert.equal(E.normalizeScoreRule({ skillWeight: 1e9 }).skillWeight, 1000);
  assert.equal(E.normalizeScoreRule({ skillWeight: -2 }).skillWeight, 0);
  assert.equal(E.normalizeScoreRule({ skillWeight: 'x' }).skillWeight, 3);
  assert.equal(E.normalizeScoreRule({ skillWeight: 0 }).skillWeight, 0);
});

test('diffWorn keeps what is still worn, drops what is not, and lists only unseen names to view', () => {
  const item = name => ({ name, primary: 1, attrs: [], needExp: 0, readAt: 1 });
  const store = { 戒指類防具: [item('甲戒'), item('乙戒')], 劍類武器: [item('舊劍')] };
  const worn = [{ name: '甲戒', id: '1' }, { name: '新戒', id: '2' }];
  const { kept, toView } = E.diffWorn(store, worn);
  assert.deepEqual(kept, { 戒指類防具: [item('甲戒')] });
  assert.deepEqual(toView, [{ name: '新戒', id: '2' }]);
});

test('diffWorn pairs same-name pieces one by one', () => {
  const item = { name: '銅戒', primary: 1, attrs: [], needExp: 0, readAt: 1 };
  const twice = [{ name: '銅戒', id: '1' }, { name: '銅戒', id: '2' }];
  assert.deepEqual(E.diffWorn({ 戒指類防具: [item] }, twice).toView, [{ name: '銅戒', id: '2' }], 'the second copy is new');
  assert.deepEqual(E.diffWorn({ 戒指類防具: [item, item] }, twice.slice(0, 1)).kept, { 戒指類防具: [item] }, 'one copy taken off');
  assert.deepEqual(E.diffWorn({ 戒指類防具: [item, item] }, twice).toView, []);
  assert.deepEqual(E.diffWorn(undefined, twice).toView, twice, 'no baseline: everything is new');
});

test('addBaseline appends new readings without replacing a same-name piece', () => {
  const old = { 戒指類防具: [{ name: '銅戒', primary: 1, attrs: [], needExp: 0, readAt: 1 }] };
  const next = E.addBaseline(old, [{ name: '銅戒', category: '戒指類防具', primary: 2, attrs: [], needExp: 0 }], 9);
  assert.equal(next['戒指類防具'].length, 2);
  assert.equal(old['戒指類防具'].length, 1, 'the old store is not mutated');
});

test('normalizeAutoRead: off by default, command list cleaned, empty means the default', () => {
  assert.deepEqual(E.normalizeAutoRead(undefined), { enabled: false, commands: ['wear', 'wield', 'remove', 'unwield'] });
  assert.deepEqual(E.normalizeAutoRead({ enabled: true, commands: ' Wear、we, WE  wi' }), { enabled: true, commands: ['wear', 'we', 'wi'] });
  assert.deepEqual(E.normalizeAutoRead({ enabled: 'yes', commands: ['un', 'un', ''] }), { enabled: false, commands: ['un'] });
  assert.deepEqual(E.normalizeAutoRead({ enabled: true, commands: '、 ' }).commands, ['wear', 'wield', 'remove', 'unwield']);
});

test('isEquipCommand looks at the first word of every ; segment', () => {
  const commands = ['wear', 'we'];
  assert.equal(E.isEquipCommand('wear ring', commands), true);
  assert.equal(E.isEquipCommand('  WE all', commands), true);
  assert.equal(E.isEquipCommand('look;wear sword', commands), true);
  assert.equal(E.isEquipCommand('wearing x', commands), false);
  assert.equal(E.isEquipCommand('say wear', commands), false);
  assert.equal(E.isEquipCommand('', commands), false);
  assert.equal(E.isEquipCommand(undefined, commands), false);
});
