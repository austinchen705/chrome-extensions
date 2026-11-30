// 發布腳本的清單：從 WebP 內容算出 sha256 與大小，鍵是不含副檔名的邏輯名稱
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildManifest, targetSize } = require('../../tools/publish-assets.js');

test('buildManifest：固定 buffer 得到已知 sha256、大小與檔名', () => {
  const manifest = buildManifest([
    { name: 'a', buffer: Buffer.from('abc') },
    { name: 'player-bear', buffer: Buffer.alloc(0) },
  ]);
  assert.deepEqual(manifest, {
    a: { file: 'a.webp', sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', size: 3 },
    'player-bear': { file: 'player-bear.webp', sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', size: 0 },
  });
});

test('targetSize：monsters、monsters-*、山林背景有尺寸，其餘維持原尺寸', () => {
  assert.deepEqual(targetSize('monsters'), { width: 768, height: 512 });
  assert.deepEqual(targetSize('monsters-wild'), { width: 768, height: 1024 });
  assert.deepEqual(targetSize('battle-forest'), { width: 960, height: 540 });
  for (const n of ['characters', 'player-bear', 'players-special']) assert.equal(targetSize(n), null);
});
