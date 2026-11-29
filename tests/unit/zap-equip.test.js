// zap 治裝篇的內建裝備：產生工具的解析（網站 eq1-5、eq3-1 的存檔）、產生的檔案格式，以及和商人資料庫的優先順序
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..');
const { parseZapEquip, mergeZapEquip } = require(path.join(root, 'tools', 'gen-zap-equip-data.js'));
const fixture = name => fs.readFileSync(path.join(root, 'tests/fixtures/zap-equip', name), 'utf8');
const byName = list => Object.fromEntries(list.map(item => [item[0], item]));

test('whip page: columns come from the header, a non-numeric damage cell (硬度 row) becomes null, the category gets 類武器', () => {
  const whips = byName(parseZapEquip(fixture('eq1-5.htm'), '類武器'));
  assert.deepEqual(whips['小皮鞭'], ['小皮鞭', '鞭類武器', 21, 0]);
  assert.deepEqual(whips['青蛇鞭'], ['青蛇鞭', '鞭類武器', 40, 60000]);
  assert.equal(whips['鐵鞭'][2], null);
});

test('duplicate names keep the higher exp (鐵鞭 appears twice on eq1-5)', () => {
  const rows = parseZapEquip(fixture('eq1-5.htm'), '類武器');
  assert.equal(rows.filter(item => item[0] === '鐵鞭').length, 1);
  assert.ok(byName(rows)['鐵鞭'][3] >= 18000);
  const merged = mergeZapEquip([[['甲', '劍類武器', 1, 100]], [['甲', '劍類武器', 2, 300], ['乙', '刀類武器', null, 5]]]);
  assert.deepEqual(byName(merged)['甲'], ['甲', '劍類武器', 2, 300]);
  assert.equal(merged.length, 2);
});

test('shop weapon page: every weapon kind maps to its game category, bracket names are kept, 硬度 rows have null primary', () => {
  const rows = byName(parseZapEquip(fixture('eq3-1.htm'), '類武器'));
  const categories = new Set(Object.values(rows).map(item => item[1]));
  ['劍類武器', '刀類武器', '拳套類武器', '杖類武器', '鞭類武器', '暗器類武器', '匕首類武器', '鎚類武器', '斧類武器'].forEach(category => assert.ok(categories.has(category), category));
  assert.deepEqual(rows['八角圓鏢'], ['八角圓鏢', '暗器類武器', null, 250000]);
  assert.equal(rows['鐵斧'][2], null);
  assert.equal(rows['鐵斧'][3], 0);
});

test('armour pages use the 類防具 suffix; bracket names and the whole HTML structure survive', () => {
  const html = '<table><tr><td>類別</td><td>名稱</td><td>經驗</td><td>評價</td><td>實際防禦力</td></tr>'
    + '<tr><td> 項鍊</td><td>強大的[玄靈珠]</td><td>5000000</td><td>0</td><td>12 </td></tr>'
    + '<tr><td> 護腕</td><td>鐵護腕</td><td>1000</td><td>0</td><td>硬度</td></tr>'
    + '<tr><td> 護腕</td><td>壞列</td><td>?</td><td>0</td><td>1</td></tr></table>';
  assert.deepEqual(parseZapEquip(html, '類防具'), [['強大的[玄靈珠]', '項鍊類防具', 12, 5000000], ['鐵護腕', '護腕類防具', null, 1000]]);
});

test('zap-equip-data.js is well-formed: enough rows, unique names, game category strings', () => {
  const sandbox = { globalThis: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'catworld-auto-command/zap-equip-data.js'), 'utf8'), sandbox);
  const data = JSON.parse(JSON.stringify(sandbox.globalThis.CatworldZapEquipData));
  assert.ok(data.length >= 400);
  assert.equal(new Set(data.map(item => item[0])).size, data.length);
  data.forEach(([name, category, primary, needExp]) => {
    assert.ok(name && /類(武器|防具)$/.test(category), `${name} ${category}`);
    assert.ok(primary === null || Number.isFinite(primary), name);
    assert.ok(Number.isInteger(needExp) && needExp >= 0, name);
  });
  // 商人資料沒有匕首、鎚、斧、護腕這四類，遊戲裡的寫法沒有證據，照「zap 類別＋類武器／類防具」的規則推出來
  const categories = new Set(data.map(item => item[1]));
  ['劍類武器', '刀類武器', '拳套類武器', '杖類武器', '鞭類武器', '頭盔類防具', '項鍊類防具', '盔甲類防具', '手套類防具', '戒指類防具', '腰帶類防具', '鞋子類防具', '披風類防具', '盾牌類防具', '衣物類防具'].forEach(category => assert.ok(categories.has(category), category));
});

test('built-in precedence is personal > shop-data.js > zap, and evaluate suggests an item known only from zap', () => {
  globalThis.CatworldZapEquipData = [['甲劍', '劍類武器', 10, 900000], ['乙劍', '劍類武器', 10, 800000], ['丙劍', '劍類武器', null, 700000]];
  globalThis.CatworldShopData = [['甲劍', '劍類武器', 20, 500000, []]];
  require(path.join(root, 'catworld-auto-command', 'shop-collect.js'));
  const Shop = globalThis.CatworldShopCollect;
  const personal = { 乙劍: { name: '乙劍', category: '劍類武器', kind: 'weapon', primary: 5, attrs: [], needExp: 100000 } };
  const db = Shop.withBuiltin(personal);
  assert.equal(db['甲劍'].needExp, 500000, 'shop-data.js beats zap');
  assert.equal(db['乙劍'].needExp, 100000, 'personal beats zap');
  assert.equal(db['丙劍'].needExp, 700000);
  assert.equal(db['丙劍'].builtin, 'zap');
  assert.deepEqual(db['丙劍'].attrs, []);
  const items = [{ no: 1, name: '丙劍', price: '30S' }, { no: 2, name: '丁劍', price: '30S' }];
  const baseline = { 劍類武器: [{ name: '舊劍', needExp: 0 }] };
  const out = Shop.evaluate(items, db, { exp: 1000000, baseline });
  assert.deepEqual(out.suggest.map(item => item.no), [1]);
  assert.deepEqual(out.unknown, [2], 'an item not on zap either stays unknown');
});
