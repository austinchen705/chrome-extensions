// 設定頁「六脈神劍」組的「面板顯示書生助手」勾選框（zapFeatures.scholar，缺值＝勾選）：預設、存檔、讀回，位置在六脈神劍組裡。需要 jsdom；沒裝就跳過。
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
  assert.ok(await waitFor(() => doc.getElementById('fold-hunt-scholar')), 'the hunt groups were drawn');
  return { dom, doc, store };
}


const box = doc => doc.getElementById('featureScholar');
const fire = (doc, el) => el.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));

ui('角色動畫預設關閉，輔助功能開關可保存開啟與關閉', async () => {
  const { dom, doc, store } = await boot();
  try {
    const animation = doc.getElementById('characterAnimationEnabled');
    assert.equal(animation.checked, false);
    animation.checked = true; fire(doc, animation);
    assert.ok(await waitFor(() => store.characterAnimationEnabled === true));
    animation.checked = false; fire(doc, animation);
    assert.ok(await waitFor(() => store.characterAnimationEnabled === false));
  } finally { dom.window.close(); }
});

ui('the checkbox sits in the 六脈神劍 group and is on when the key is missing', async () => {
  const { dom, doc } = await boot();
  try {
    assert.ok(doc.getElementById('fold-hunt-scholar').contains(box(doc)));
    assert.equal(box(doc).checked, true);
  } finally {
    dom.window.close();
  }
});

ui('only an explicit false unchecks it', async () => {
  const { dom, doc } = await boot({ zapFeatures: { scholar: false, whisper: true } });
  try {
    assert.equal(box(doc).checked, false);
  } finally {
    dom.window.close();
  }
});

ui('unchecking saves zapFeatures.scholar false and checking again saves true, keeping the other switches', async () => {
  const { dom, doc, store } = await boot({ zapFeatures: { hunt: true } });
  try {
    box(doc).checked = false;
    fire(doc, box(doc));
    assert.ok(await waitFor(() => store.zapFeatures?.scholar === false));
    assert.equal(store.zapFeatures.hunt, true);
    box(doc).checked = true;
    fire(doc, box(doc));
    assert.ok(await waitFor(() => store.zapFeatures.scholar === true));
  } finally {
    dom.window.close();
  }
});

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
    assert.equal(keys.closest('label').previousElementSibling, doc.getElementById('featureMap3d').closest('label'));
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
