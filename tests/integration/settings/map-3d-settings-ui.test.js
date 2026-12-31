// 設定頁「3D 地圖」功能開關（zapFeatures.map3d）與「第一人稱用方向鍵移動（試用）」（zapFeatures.map3dKeys）：預設關閉、存檔、讀回、位置。需要 jsdom；沒裝就跳過。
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

async function boot(store = {}, { game = null } = {}) {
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
            remove: async keys => { [].concat(keys).forEach(key => { delete store[key]; }); },
          },
          sync: { get: async () => ({}), set: async () => {} },
          session: { get: async () => ({}), set: async () => {} },
          onChanged: { addListener() {} },
        },
        tabs: game
          ? { query: async () => [{ id: 7, url: 'https://catworld.muds.tw/web' }], get: async () => ({ id: 7, url: 'https://catworld.muds.tw/web' }), sendMessage: async (id, message) => game(message), create: async () => {}, update: async () => {} }
          : { query: async () => [], get: async () => { throw new Error('no tab'); }, sendMessage: async () => { throw new Error('no tab'); }, create: async () => {}, update: async () => {} },
        permissions: { contains: async () => true, request: async () => true, remove: async () => true, onAdded: { addListener() {} }, onRemoved: { addListener() {} } },
        scripting: {},
        windows: { update: async () => {} },
      };
    },
  });
  const doc = dom.window.document;
  assert.ok(await waitFor(() => doc.getElementById('fold-hunt-scholar')), 'the settings page was initialised (the hunt groups were drawn)');
  return { dom, doc, store };
}


const fire = (doc, el) => el.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));

ui('the 3D 地圖 box is off when the key is missing, saves zapFeatures.map3d and keeps the other switches', async () => {
  const { dom, doc, store } = await boot({ zapFeatures: { hunt: true } });
  try {
    const map3d = doc.getElementById('featureMap3d');
    assert.equal(map3d.checked, false);
    map3d.checked = true;
    fire(doc, map3d);
    assert.ok(await waitFor(() => store.zapFeatures?.map3d === true));
    assert.equal(store.zapFeatures.hunt, true);
    map3d.checked = false;
    fire(doc, map3d);
    assert.ok(await waitFor(() => store.zapFeatures.map3d === false));
  } finally {
    dom.window.close();
  }
});

ui('the 3D 地圖 box reads back a saved true', async () => {
  const { dom, doc } = await boot({ zapFeatures: { map3d: true } });
  try {
    assert.equal(doc.getElementById('featureMap3d').checked, true);
  } finally {
    dom.window.close();
  }
});

ui('the 第一人稱用方向鍵移動 trial box sits next to the 3D 地圖 box, is off by default, saves zapFeatures.map3dKeys and keeps the other switches', async () => {
  const { dom, doc, store } = await boot({ zapFeatures: { map3d: true } });
  try {
    const keys = doc.getElementById('featureMap3dKeys');
    assert.equal(keys.checked, false);
    assert.equal(keys.closest('label').previousElementSibling, doc.getElementById('featureMap3dMotion').closest('label'));
    assert.equal(doc.getElementById('featureMap3dMotion').closest('label').previousElementSibling, doc.getElementById('featureMap3d').closest('label'), 'the motion box is right after the 3D 地圖 box');
    keys.checked = true;
    fire(doc, keys);
    assert.ok(await waitFor(() => store.zapFeatures?.map3dKeys === true));
    assert.equal(store.zapFeatures.map3d, true);
    keys.checked = false;
    fire(doc, keys);
    assert.ok(await waitFor(() => store.zapFeatures.map3dKeys === false));
  } finally {
    dom.window.close();
  }
});

ui('the trial box reads back a saved true', async () => {
  const { dom, doc } = await boot({ zapFeatures: { map3dKeys: true } });
  try {
    assert.equal(doc.getElementById('featureMap3dKeys').checked, true);
  } finally {
    dom.window.close();
  }
});

ui('the 3D 地圖動態效果 box is on when the key is missing, saves zapFeatures.map3dMotion and keeps the other switches', async () => {
  const { dom, doc, store } = await boot({ zapFeatures: { map3d: true } });
  try {
    const motion = doc.getElementById('featureMap3dMotion');
    assert.equal(motion.checked, true);
    motion.checked = false;
    fire(doc, motion);
    assert.ok(await waitFor(() => store.zapFeatures?.map3dMotion === false));
    assert.equal(store.zapFeatures.map3d, true);
    motion.checked = true;
    fire(doc, motion);
    assert.ok(await waitFor(() => store.zapFeatures.map3dMotion === true));
  } finally {
    dom.window.close();
  }
});

ui('the motion box reads back an explicit false', async () => {
  const { dom, doc } = await boot({ zapFeatures: { map3dMotion: false } });
  try {
    assert.equal(doc.getElementById('featureMap3dMotion').checked, false);
  } finally {
    dom.window.close();
  }
});
