// 內建悟招圖：每一筆都要過 checkEntry、鍵等於 skill/move，且不含任何玩家名。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..', 'catworld-auto-command');
require(path.join(root, 'move-arts.js'));
require(path.join(root, 'move-arts-data.js'));
const DATA = globalThis.CatworldMoveArtsData;
const NAMES = ['自由行走的花', '有氣質', '馬哈哈', '丞相起飛了', '穆寇達', '李菁', '人妖無敵', '謝謝不必了', '驗證碼', '妮姬', '自由自在', '蘆屋道滿'];

test('the built-in move arts are 78 valid entries keyed skill/move', () => {
  assert.equal(Object.keys(DATA).length, 78);
  for (const [key, entry] of Object.entries(DATA)) {
    assert.equal(key, `${entry.skill}/${entry.move}`);
    const checked = globalThis.CatworldMoveArts.checkEntry(key, entry);
    assert.ok(checked.ok, checked.error);
  }
});

test('no built-in art carries a player name', () => {
  const text = fs.readFileSync(path.join(root, 'move-arts-data.js'), 'utf8');
  NAMES.forEach(name => assert.ok(!text.includes(name), name));
});
