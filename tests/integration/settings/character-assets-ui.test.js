// 設定頁角色動畫旁的「已下載 X MB」與「刪除已下載的圖」：顯示索引大小、沒下載顯示「尚未下載」、按刪除清掉索引與圖鍵。需要 jsdom；沒裝就跳過。
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

let JSDOM = null;
try {
  ({ JSDOM } = require('jsdom'));
} catch {
  // 沒裝 jsdom：整批跳過
}
const ui = JSDOM ? test : test.skip;

const root = path.join(__dirname, '..', '..', '..', 'catworld-auto-command');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (condition, ms = 3000) => {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (condition()) return true;
    await sleep(5);
  }
  return condition();
};

async function boot(store = {}) {
  const listeners = [];
  const dom = await JSDOM.fromFile(path.join(root, 'popup.html'), {
    runScripts: 'dangerously',
    resources: 'usable',
    url: `file://${root.split(path.sep).join('/')}/popup.html`,
    beforeParse(window) {
      window.chrome = {
        runtime: { getManifest: () => ({ version: '0.0.0' }), getURL: file => file, onMessage: { addListener() {} }, sendMessage: async () => ({}) },
        storage: {
          local: {
            get: async keys => Object.fromEntries([].concat(keys).filter(key => key in store).map(key => [key, JSON.parse(JSON.stringify(store[key]))])),
            set: async values => { Object.assign(store, JSON.parse(JSON.stringify(values))); },
            remove: async keys => {
              const changes = {};
              [].concat(keys).forEach(key => { if (key in store) changes[key] = { oldValue: store[key] }; delete store[key]; });
              listeners.forEach(fn => fn(changes, 'local'));
            },
          },
          sync: { get: async () => ({}), set: async () => {} },
          session: { get: async () => ({}), set: async () => {} },
          onChanged: { addListener: fn => listeners.push(fn) },
        },
        tabs: { query: async () => [], get: async () => { throw new Error('no tab'); }, sendMessage: async () => { throw new Error('no tab'); }, create: async () => {}, update: async () => {} },
        permissions: { contains: async () => true, request: async () => true, remove: async () => true, onAdded: { addListener() {} }, onRemoved: { addListener() {} } },
        scripting: {},
        windows: { update: async () => {} },
      };
    },
  });
  const doc = dom.window.document;
  assert.ok(await waitFor(() => doc.getElementById('fold-hunt-scholar')), 'popup finished drawing');
  return { dom, doc, store };
}

const text = doc => doc.getElementById('characterAssetsSize').textContent;

ui('shows the downloaded size in MB from the index', async () => {
  const { dom, doc } = await boot({ characterAssets: { files: { a: { sha256: 'x', size: 1048576 }, b: { sha256: 'y', size: 524288 } } } });
  assert.ok(await waitFor(() => text(doc) === '已下載 1.5 MB'), text(doc));
  dom.window.close();
});

ui('shows 尚未下載 when nothing is downloaded', async () => {
  const { dom, doc } = await boot({});
  await sleep(50);
  assert.equal(text(doc), '尚未下載');
  dom.window.close();
});

ui('delete clears the index and every image key and updates the text', async () => {
  const { dom, doc, store } = await boot({
    characterAssets: { files: { characters: { sha256: 'x', size: 2097152 }, extra: { sha256: 'y', size: 10 } } },
    'characterAsset:characters': 'data:a', 'characterAsset:monsters': 'data:b', 'characterAsset:extra': 'data:c',
    characterAnimationEnabled: true, settings: { keep: 1 },
  });
  assert.ok(await waitFor(() => /已下載/.test(text(doc))));
  doc.getElementById('characterAssetsDelete').click();
  assert.ok(await waitFor(() => text(doc) === '尚未下載'));
  assert.deepEqual(Object.keys(store).filter(key => key.startsWith('characterAsset')), [], '索引與圖鍵都清掉');
  assert.equal(store.characterAnimationEnabled, true, '刪圖不動動畫開關');
  assert.deepEqual(store.settings, { keep: 1 });
  dom.window.close();
});
