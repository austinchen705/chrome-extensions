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
  const setLog = [];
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
        set: async values => { Object.assign(store, structuredClone(values)); setLog.push(structuredClone(values)); },
        remove: async keys => { [].concat(keys).forEach(key => delete store[key]); },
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
  return { store, requested, setEnabled, ask, setLog };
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
  const page = await load({ local: ['characters', 'player-bamboo-tired'] });
  assert.deepEqual((await page.ask({ type: Assets.PROBE_MESSAGE })).local.sort(), ['characters', 'player-bamboo-tired']);
  const none = await load();
  assert.deepEqual((await none.ask({ type: Assets.PROBE_MESSAGE })).local, []);
});

// ---- 增量更新、每日檢查、進度、失敗 ----
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const fileEntry = name => ({ sha256: sha(bytes(name)), size: bytes(name).length });
const fullFiles = () => Object.fromEntries(NAMES.map(name => [name, fileEntry(name)]));
const fetchedFiles = page => page.requested.filter(url => url.startsWith(Assets.BASE_URL) && !url.endsWith('.json')).map(url => url.slice(Assets.BASE_URL.length));
// 遊戲頁載入時送的檢查訊息；背景只在動畫開著時才處理。本機有的圖不算缺，所以測試用 local 把清單外的名稱補齊
const OTHER_NAMES = Assets.NAMES.filter(name => !NAMES.includes(name));
const seeded = (index, extra = {}) => ({ stored: { characterAnimationEnabled: true, [Assets.INDEX_KEY]: index, ...Object.fromEntries(NAMES.map(name => [Assets.imageKey(name), dataUrl(name)])) }, local: OTHER_NAMES, ...extra });

test('only changed and new files are downloaded, and files the manifest no longer lists are removed', async () => {
  const files = { ...fullFiles(), monsters: { sha256: 'a'.repeat(64), size: 1 }, gone: fileEntry('gone') };
  const base = seeded({ files, checkedAt: 0 });
  const page = await load({ ...base, stored: { ...base.stored, [Assets.imageKey('gone')]: 'data:old', [Assets.imageKey('monsters')]: 'data:old' } });
  await page.ask({ type: Assets.CHECK_MESSAGE });
  assert.deepEqual(fetchedFiles(page), ['monsters.webp'], 'only the changed file is fetched');
  assert.equal(page.store[Assets.imageKey('monsters')], dataUrl('monsters'));
  assert.equal(Assets.imageKey('gone') in page.store, false);
  assert.deepEqual(page.store[Assets.INDEX_KEY].files, fullFiles());
});

test('a successful check records checkedAt, clears an earlier error and leaves no downloading state', async () => {
  const page = await load({ stored: { [Assets.INDEX_KEY]: { files: {}, error: { at: 1, message: 'old' } } } });
  const before = Date.now();
  await page.setEnabled(true);
  const index = page.store[Assets.INDEX_KEY];
  assert.ok(index.checkedAt >= before);
  assert.equal('error' in index, false);
  assert.equal('downloading' in index, false);
});

test('progress is written after every file: done goes up to total and the index keeps the downloaded files so far', async () => {
  const page = await load();
  await page.setEnabled(true);
  const steps = page.setLog.map(values => values[Assets.INDEX_KEY]).filter(index => index?.downloading).map(index => [index.downloading.done, index.downloading.total, Object.keys(index.files).length]);
  assert.deepEqual(steps, [[0, 3, 0], [1, 3, 1], [2, 3, 2], [3, 3, 3]]);
});

test('a failing file records the error, keeps the files that succeeded, and the other files still download', async () => {
  const page = await load({ manifest: { ...remoteManifest(), monsters: { file: 'monsters.webp', sha256: sha(Buffer.from('x')), size: 1 } } });
  await page.setEnabled(true);
  const index = page.store[Assets.INDEX_KEY];
  assert.deepEqual(Object.keys(index.files).sort(), ['characters', 'player-bear']);
  assert.match(index.error.message, /sha256/);
  assert.ok(index.error.at > 0);
  assert.equal('checkedAt' in index, false, 'checkedAt only moves on success');
  assert.equal('downloading' in index, false);
});

test('a failing manifest request records the error and keeps what was downloaded', async () => {
  const page = await load({ ...seeded({ files: fullFiles(), checkedAt: 0 }), manifest: null });
  globalThis.fetch = async url => (url === Assets.MANIFEST_URL ? { ok: false, status: 503 } : { ok: false, status: 404 });
  await page.ask({ type: Assets.CHECK_MESSAGE });
  const index = page.store[Assets.INDEX_KEY];
  assert.match(index.error.message, /503/);
  assert.deepEqual(index.files, fullFiles());
  assert.equal(index.checkedAt, 0);
});

test('the game page check does nothing while the animation is off', async () => {
  const page = await load({ stored: { characterAnimationEnabled: false } });
  await page.ask({ type: Assets.CHECK_MESSAGE });
  assert.equal(page.requested.some(url => url.startsWith(Assets.BASE_URL)), false);
});

test('the game page check runs when the last successful check is over a day old, not within a day', async () => {
  const fresh = await load(seeded({ files: fullFiles(), checkedAt: Date.now() - DAY + HOUR }));
  await fresh.ask({ type: Assets.CHECK_MESSAGE });
  assert.equal(fresh.requested.includes(Assets.MANIFEST_URL), false);
  const old = await load(seeded({ files: fullFiles(), checkedAt: Date.now() - DAY - HOUR }));
  await old.ask({ type: Assets.CHECK_MESSAGE });
  assert.equal(old.requested.includes(Assets.MANIFEST_URL), true);
  assert.ok(old.store[Assets.INDEX_KEY].checkedAt > Date.now() - HOUR);
});

test('after a failure the game page check waits an hour before trying again', async () => {
  const index = at => ({ files: fullFiles(), checkedAt: Date.now() - 2 * DAY, error: { at, message: 'x' } });
  const soon = await load(seeded(index(Date.now() - HOUR / 2)));
  await soon.ask({ type: Assets.CHECK_MESSAGE });
  assert.equal(soon.requested.includes(Assets.MANIFEST_URL), false);
  const later = await load(seeded(index(Date.now() - HOUR - 1000)));
  await later.ask({ type: Assets.CHECK_MESSAGE });
  assert.equal(later.requested.includes(Assets.MANIFEST_URL), true);
});

test('missing downloaded files bypass the throttle, including right after a failure', async () => {
  const { characters, ...rest } = fullFiles();
  const page = await load(seeded({ files: rest, checkedAt: Date.now(), error: { at: Date.now(), message: 'x' } }));
  await page.ask({ type: Assets.CHECK_MESSAGE });
  assert.deepEqual(fetchedFiles(page), ['characters.webp']);
});

test('an index stuck on downloading with no download running in this worker restarts the download', async () => {
  const page = await load(seeded({ files: {}, checkedAt: Date.now(), downloading: { done: 1, total: 3, at: Date.now() } }));
  await page.ask({ type: Assets.CHECK_MESSAGE });
  assert.deepEqual(fetchedFiles(page).sort(), NAMES.map(name => `${name}.webp`).sort());
  assert.equal('downloading' in page.store[Assets.INDEX_KEY], false);
});
