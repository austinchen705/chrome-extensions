// 設定頁「GMCP 紀錄（分析用）」：jsdom 載入真正的 popup.html 與 popup.js（Chrome API、下載用假的）。開關、狀態、匯出、清除。
// 需要 jsdom（devDependency）；沒裝就跳過。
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
  const downloads = [];
  const dom = await JSDOM.fromFile(path.join(root, 'popup.html'), {
    runScripts: 'dangerously',
    resources: 'usable',
    url: `file://${root.split(path.sep).join('/')}/popup.html`,
    beforeParse(window) {
      window.URL.createObjectURL = blob => { downloads.push({ blob }); return 'blob:fake'; };
      window.URL.revokeObjectURL = () => {};
      window.chrome = {
        runtime: { getManifest: () => ({ version: '9.9.9' }), getURL: file => file, onMessage: { addListener() {} }, sendMessage: async () => ({}) },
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
        tabs: { query: async () => [], get: async () => { throw new Error('no tab'); }, sendMessage: async () => { throw new Error('no tab'); }, create: async () => {}, update: async () => {} },
        permissions: { contains: async () => true, request: async () => true, remove: async () => true, onAdded: { addListener() {} }, onRemoved: { addListener() {} } },
        scripting: {},
        windows: { update: async () => {} },
      };
    },
  });
  const doc = dom.window.document;
  assert.ok(await waitFor(() => doc.getElementById('gmcpStatus').textContent !== ''), 'the settings page loaded the section');
  const $ = id => doc.getElementById(id);
  doc.addEventListener('click', event => {
    const link = event.target.closest?.('a[download]');
    if (link) { downloads.at(-1).name = link.getAttribute('download'); event.preventDefault(); }
  }, true);
  const readBlob = blob => new Promise((resolve, reject) => {
    const reader = new dom.window.FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsText(blob);
  });
  return { dom, $, downloads, readBlob, store, close: () => dom.window.close() };
}

const LOG = { since: Date.UTC(2026, 10, 29), total: 7, types: { 'room.location': { count: 7, first: 1, last: 2, samples: [{ t: 1, data: '{}', length: 2 }] } }, maps: {}, timeline: [] };

ui('the section is a fold in the data group, the toggle is off by default, and an empty log says so with export and clear disabled', async () => {
  const page = await boot({});
  try {
    assert.equal(page.$('sec-gmcp').tagName, 'DETAILS');
    assert.equal(page.$('sec-gmcp').parentElement.id, 'grp-data');
    assert.equal(page.$('gmcpEnabled').checked, false);
    assert.equal(page.$('gmcpStatus').textContent, '還沒有紀錄');
    assert.deepEqual([page.$('gmcpExport').disabled, page.$('gmcpClear').disabled], [true, true]);
  } finally { page.close(); }
});

ui('the toggle writes gmcpLogEnabled and reads back as checked', async () => {
  const page = await boot({});
  try {
    page.$('gmcpEnabled').click();
    assert.ok(await waitFor(() => page.store.gmcpLogEnabled === true));
    page.$('gmcpEnabled').click();
    assert.ok(await waitFor(() => page.store.gmcpLogEnabled === false));
  } finally { page.close(); }
  const on = await boot({ gmcpLogEnabled: true });
  try { assert.equal(on.$('gmcpEnabled').checked, true); } finally { on.close(); }
});

ui('the status line shows the total and the type count; export downloads catworld-gmcp-log.json with the whole log; clear removes it', async () => {
  const page = await boot({ gmcpLog: LOG });
  try {
    assert.match(page.$('gmcpStatus').textContent, /共 7 筆、1 種類型/);
    page.$('gmcpExport').click();
    assert.ok(await waitFor(() => page.downloads.length === 1 && page.downloads[0].name));
    assert.equal(page.downloads[0].name, 'catworld-gmcp-log.json');
    const file = JSON.parse(await page.readBlob(page.downloads[0].blob));
    assert.deepEqual([file.format, file.exportedWith, file.total, Object.keys(file.types)], ['catworld-gmcp-log', '9.9.9', 7, ['room.location']]);
    page.$('gmcpClear').click();
    assert.ok(await waitFor(() => !('gmcpLog' in page.store)));
    assert.ok(await waitFor(() => page.$('gmcpStatus').textContent === '還沒有紀錄'));
    assert.equal(page.$('gmcpExport').disabled, true);
  } finally { page.close(); }
});

ui('the location switch is a fold in the data group, on when the key is missing, and writes gmcpLocation', async () => {
  const page = await boot({});
  try {
    assert.equal(page.$('sec-gmcp-location').tagName, 'DETAILS');
    assert.equal(page.$('sec-gmcp-location').parentElement.id, 'grp-data');
    assert.equal(page.$('gmcpLocation').checked, true);
    page.$('gmcpLocation').click();
    assert.ok(await waitFor(() => page.store.gmcpLocation === false));
    page.$('gmcpLocation').click();
    assert.ok(await waitFor(() => page.store.gmcpLocation === true));
  } finally { page.close(); }
  const off = await boot({ gmcpLocation: false });
  try { assert.equal(off.$('gmcpLocation').checked, false); } finally { off.close(); }
});
