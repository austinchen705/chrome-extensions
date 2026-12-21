// 設定搜尋的比對：正規化、多關鍵字 AND、名稱優先、30 筆上限。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

require(path.join(__dirname, '..', '..', 'catworld-auto-command', 'settings-search.js'));
const S = globalThis.CatworldSettingsSearch;

const entry = (name, hint = '') => ({ name, hint });

test('normalize: NFKC, lowercase, trimmed', () => {
  assert.equal(S.normalize('  ＨＰ　Ａ１ '), 'hp a1');
  assert.equal(S.normalize('Alias'), 'alias');
  assert.equal(S.normalize(undefined), '');
});

test('full-width and upper-case keywords match half-width lower-case text', () => {
  const list = [entry('Drink 指令'), entry('別的')];
  assert.deepEqual(S.search(list, 'ＤＲＩＮＫ').results, [list[0]]);
  assert.deepEqual(S.search(list, 'drink').results, [list[0]]);
});

test('every keyword has to appear, in the name or the hint (AND)', () => {
  const list = [entry('解毒', '中毒時送出'), entry('休息', '中毒也休息'), entry('解毒劑')];
  assert.deepEqual(S.search(list, '解毒 中毒').results, [list[0]]);
  assert.deepEqual(S.search(list, '中毒　休息').results, [list[1]]);
  assert.deepEqual(S.search(list, '解毒 不存在').results, []);
});

test('name matches come before hint-only matches, same level keeps the page order', () => {
  const list = [entry('甲', '休息一下'), entry('休息 A'), entry('乙', '休息'), entry('休息 B')];
  assert.deepEqual(S.search(list, '休息').results.map(item => item.name), ['休息 A', '休息 B', '甲', '乙']);
});

test('an empty query shows nothing', () => {
  assert.deepEqual(S.search([entry('a')], '   '), { results: [], more: 0 });
});

test('at most 30 results, the rest is counted', () => {
  const list = Array.from({ length: 45 }, (_, i) => entry(`項目 ${i}`));
  const found = S.search(list, '項目');
  assert.equal(found.results.length, 30);
  assert.equal(found.more, 15);
  assert.equal(found.results[0], list[0]);
  assert.equal(S.search(list.slice(0, 30), '項目').more, 0);
});

// 設定頁專用：只由 popup.html 載入，不進 content script 與 popup 的備援注入
test('settings-search.js is loaded by the settings page before popup.js and by no game page', () => {
  const root = path.join(__dirname, '..', '..', 'catworld-auto-command');
  const html = fs.readFileSync(path.join(root, 'popup.html'), 'utf8');
  const tag = html.indexOf('<script src="settings-search.js"></script>');
  assert.ok(tag >= 0 && tag < html.indexOf('<script src="popup.js"></script>'));
  assert.ok(!fs.readFileSync(path.join(root, 'manifest.json'), 'utf8').includes('settings-search.js'), 'not a manifest content script');
  assert.ok(!fs.readFileSync(path.join(root, 'popup.js'), 'utf8').includes("'settings-search.js'"), 'not in the popup fallback injection');
});
