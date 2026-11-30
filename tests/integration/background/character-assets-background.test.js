// 角色動畫的圖在 background 的下載：在記憶體裡實際執行 background.js，假的 chrome 與假的 fetch，
// 檢查動畫開關打開後 chrome.storage.local 的結果（索引與每張圖的 data URL 鍵）、本機有圖不下載、sha256 不符不存。
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');

const extensionDir = path.join(__dirname, '..', '..', '..', 'catworld-auto-command');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const sha = buffer => crypto.createHash('sha256').update(buffer).digest('hex');

globalThis.importScripts = (...names) => names.forEach(name => require(path.join(extensionDir, name)));
const Assets = require(path.join(extensionDir, 'character-assets.js')) && globalThis.CatworldCharacterAssets;

// 遠端的檔：每個名稱一個小內容；manifest 照 { 名稱: { file, sha256, size } }
const NAMES = ['characters', 'monsters', 'player-bear'];
const bytes = name => Buffer.from(`image-of-${name}`);
const remoteManifest = () => Object.fromEntries(NAMES.map(name => [name, { file: `${name}.webp`, sha256: sha(bytes(name)), size: bytes(name).length }]));

async function load({ local = [], remote = {}, manifest = remoteManifest(), stored = {} } = {}) {
  const store = structuredClone(stored);
  const requested = [];
  const hooks = { storage: [] };
  const noop = { addListener() {} };
  const messageListeners = [];
  globalThis.fetch = async url => {
    requested.push(String(url));
    const asset = String(url).match(/^assets\/(.+)\.png$/);
    if (asset) {
      if (!local.includes(asset[1])) throw new TypeError('Failed to fetch');
      return { ok: true, status: 200, arrayBuffer: async () => Buffer.alloc(1) };
    }
    if (url === Assets.MANIFEST_URL) return { ok: true, status: 200, json: async () => manifest };
    const file = String(url).slice(Assets.BASE_URL.length);
    const name = file.replace(/\.webp$/, '');
    const content = name in remote ? remote[name] : NAMES.includes(name) ? bytes(name) : null;
    if (!content) return { ok: false, status: 404 };
    return { ok: true, status: 200, arrayBuffer: async () => content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength) };
  };
  globalThis.chrome = {
    runtime: { id: 'me', onMessage: { addListener: fn => messageListeners.push(fn) }, onInstalled: noop, getURL: file => file, getManifest: () => ({}) },
    tabs: { onRemoved: noop },
    notifications: { onButtonClicked: noop, onClicked: noop },
    storage: {
      session: {},
      local: {
        get: async keys => Object.fromEntries([].concat(keys).filter(key => key in store).map(key => [key, structuredClone(store[key])])),
        set: async values => { Object.assign(store, structuredClone(values)); },
      },
      onChanged: { addListener: fn => hooks.storage.push(fn) },
    },
    permissions: { contains: async () => false, onAdded: noop, onRemoved: noop },
    scripting: {},
  };
  delete require.cache[require.resolve(path.join(extensionDir, 'background.js'))];
  require(path.join(extensionDir, 'background.js'));
  await sleep(30);
  const setEnabled = async value => {
    const oldValue = store.characterAnimationEnabled;
    store.characterAnimationEnabled = value;
    hooks.storage.forEach(fn => fn({ characterAnimationEnabled: { oldValue, newValue: value } }, 'local'));
    await sleep(150);
  };
  const ask = message => new Promise(resolve => {
    const handled = messageListeners.map(fn => fn(message, { id: 'me' }, resolve)).some(result => result === true);
    if (!handled) resolve(undefined);
  });
  return { store, requested, setEnabled, ask };
}

const dataUrl = name => `data:image/webp;base64,${bytes(name).toString('base64')}`;

test('turning the animation on downloads every image into storage and writes the index', async () => {
  const page = await load();
  assert.equal(page.requested.some(url => url.startsWith(Assets.BASE_URL)), false, 'nothing is fetched while the animation is off');
  await page.setEnabled(true);
  for (const name of NAMES) assert.equal(page.store[Assets.imageKey(name)], dataUrl(name), name);
  assert.deepEqual(page.store[Assets.INDEX_KEY].files, Object.fromEntries(NAMES.map(name => [name, { sha256: sha(bytes(name)), size: bytes(name).length }])));
});

test('an image that exists in the local assets folder is not downloaded and not stored', async () => {
  const page = await load({ local: ['monsters'] });
  await page.setEnabled(true);
  assert.equal(page.requested.includes(`${Assets.BASE_URL}monsters.webp`), false);
  assert.equal(Assets.imageKey('monsters') in page.store, false);
  assert.deepEqual(Object.keys(page.store[Assets.INDEX_KEY].files).sort(), ['characters', 'player-bear']);
});

test('a file whose sha256 differs from the manifest is not stored and the rest still are', async () => {
  const page = await load({ remote: { monsters: Buffer.from('stale cached content') } });
  await page.setEnabled(true);
  assert.equal(Assets.imageKey('monsters') in page.store, false);
  assert.equal(page.store[Assets.imageKey('characters')], dataUrl('characters'));
  assert.equal('monsters' in page.store[Assets.INDEX_KEY].files, false);
});

test('turning the animation off does not start a download', async () => {
  const page = await load();
  await page.setEnabled(false);
  assert.equal(page.requested.some(url => url.startsWith(Assets.BASE_URL)), false);
});

test('the game page asks which images are local and gets the names that exist in assets/', async () => {
  const page = await load({ local: ['characters', 'player-bear'] });
  assert.deepEqual((await page.ask({ type: Assets.PROBE_MESSAGE })).local.sort(), ['characters', 'player-bear']);
  const none = await load();
  assert.deepEqual((await none.ask({ type: Assets.PROBE_MESSAGE })).local, []);
});
