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

// ---------- 玩家外觀清單（map3dPlayerLooks） ----------
const typeLooks = (doc, text, type) => {
  const box = doc.getElementById('map3dPlayerLooks');
  box.value = text;
  box.dispatchEvent(new doc.defaultView.Event(type, { bubbles: true }));
};
const looksMessages = doc => [...doc.getElementById('map3dPlayerLooksMsg').children].map(node => ({ text: node.textContent, warn: node.classList.contains('msg-warn'), error: node.classList.contains('msg-error') }));

ui('the 玩家外觀 list sits right after the 第一人稱用方向鍵移動 box, is empty by default and shows no message', async () => {
  const { dom, doc } = await boot({ zapFeatures: { map3d: true } });
  try {
    const box = doc.getElementById('map3dPlayerLooks');
    assert.equal(box.value, '');
    assert.equal(box.previousElementSibling.tagName, 'LABEL');
    assert.equal(box.previousElementSibling.previousElementSibling, doc.getElementById('featureMap3dKeys').closest('label'));
    assert.deepEqual(looksMessages(doc), []);
  } finally {
    dom.window.close();
  }
});

ui('the 玩家外觀 list saves its raw text under map3dPlayerLooks on change (not per character, other keys kept) and reads it back', async () => {
  const { dom, doc, store } = await boot({ zapFeatures: { map3d: true } });
  try {
    typeLooks(doc, 'p1 = Fenrir\n\n熊 = 熊', 'change');
    assert.ok(await waitFor(() => store.map3dPlayerLooks === 'p1 = Fenrir\n\n熊 = 熊'));
    assert.equal(store.zapFeatures.map3d, true);
    assert.deepEqual(Object.keys(store).filter(key => key.startsWith('map3dPlayerLooks@')), []);
  } finally {
    dom.window.close();
  }
  const again = await boot({ map3dPlayerLooks: 'a＝猴\nb = 少俠' });
  try {
    assert.equal(again.doc.getElementById('map3dPlayerLooks').value, 'a＝猴\nb = 少俠');
    assert.deepEqual(looksMessages(again.doc), [], 'a good list has nothing to say');
  } finally {
    again.dom.window.close();
  }
});

ui('the 玩家外觀 list marks each bad line in the warning colour while typing, and the old colours and lines go away once they are fixed', async () => {
  const { dom, doc } = await boot({ map3dPlayerLooks: 'p1 = 熊\np2 = 馬\np3' });
  try {
    const before = looksMessages(doc);
    assert.equal(before.length, 2, 'shown on load');
    assert.ok(before.every(line => line.warn && !line.error), 'warn amber, not error red');
    assert.match(before[0].text, /第 1 行.*p1 = 熊.*熊/);
    assert.match(before[1].text, /第 3 行.*p3/);
    typeLooks(doc, 'p1 = 猴\np2 = 馬\np2 = Fenrir', 'input');
    const dup = looksMessages(doc);
    assert.equal(dup.length, 1);
    assert.match(dup[0].text, /第 2 行.*重複/);
    assert.ok(dup[0].warn);
    typeLooks(doc, 'p1 = 猴', 'input');
    assert.deepEqual(looksMessages(doc), []);
  } finally {
    dom.window.close();
  }
});
