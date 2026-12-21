// 設定搜尋：在 jsdom 載入真正的 popup.html 與 popup.js（Chrome API 用假的），從畫面建索引、列結果、點了跳到那一格。需要 jsdom；沒裝就跳過。
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { singleCharacterStorage } = require('../../helpers/single-character-storage');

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
    if (await condition()) return true;
    await sleep(10);
  }
  return Boolean(await condition());
};

async function boot(stored = {}) {
  const store = JSON.parse(JSON.stringify(stored));
  const changeListeners = [];
  const dom = await JSDOM.fromFile(path.join(root, 'popup.html'), {
    runScripts: 'dangerously',
    resources: 'usable',
    url: `file://${root.split(path.sep).join('/')}/popup.html`,
    beforeParse(window) {
      window.chrome = {
        runtime: { getManifest: () => ({ version: '0.0.0' }), getURL: file => file, onMessage: { addListener() {} }, sendMessage: async () => ({}) },
        storage: {
          local: {
            ...singleCharacterStorage(store, { onSet: values => {
            changeListeners.forEach(listener => listener(Object.fromEntries(Object.keys(values).map(key => [key, { newValue: values[key] }])), 'local'));
            } }),
          },
          sync: { get: async () => ({}), set: async () => {} },
          session: { get: async () => ({}), set: async () => {} },
          onChanged: { addListener: fn => changeListeners.push(fn) },
        },
        permissions: { contains: async () => true, request: async () => true, remove: async () => true, onAdded: { addListener() {} }, onRemoved: { addListener() {} } },
        tabs: { query: async () => [], get: async () => { throw new Error('no tab'); }, sendMessage: async () => ({ running: false }), create: async () => {}, update: async () => {} },
        scripting: {},
        windows: { update: async () => {} },
      };
    },
  });
  const doc = dom.window.document;
  if (!await waitFor(() => doc.getElementById('summaryFixed') && doc.querySelector('#rules-combat'), 1500)) {
    dom.window.close();
    assert.fail('the settings page is built');
  }
  await sleep(80);
  const fire = (node, type) => node.dispatchEvent(new dom.window.Event(type, { bubbles: true }));
  const toggle = (id, on) => { const box = doc.getElementById(id); box.checked = on; fire(box, 'change'); };
  return { dom, doc, store, fire, toggle, close: () => dom.window.close() };
}

// 打字、列結果、選取的小工具
function searcher(page) {
  const { doc, dom } = page;
  const box = doc.getElementById('settingsSearch');
  const list = doc.getElementById('settingsSearchResults');
  const type = text => { box.value = text; box.dispatchEvent(new dom.window.Event('input', { bubbles: true })); };
  const key = name => box.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  const items = () => [...list.querySelectorAll('.sres')];
  const names = () => items().map(item => item.querySelector('.sname').textContent);
  const paths = () => items().map(item => item.querySelector('.spath').textContent);
  return { box, list, type, key, items, names, paths };
}
const selectedTab = doc => doc.querySelector('.tabs [aria-selected="true"]').dataset.tab;
const stubScroll = page => { const calls = []; page.dom.window.Element.prototype.scrollIntoView = function scroll(options) { calls.push([this, options]); }; return calls; };

ui('the search box sits right above the tabs and shows nothing while empty', async () => {
  const page = await boot();
  try {
    const { doc } = page;
    const box = doc.getElementById('settingsSearch');
    assert.ok(box.placeholder.includes('搜尋設定'));
    assert.equal(box.nextElementSibling.id, 'settingsSearchResults');
    assert.equal(box.nextElementSibling.nextElementSibling.className.split(' ')[0], 'tabs');
    const s = searcher(page);
    s.type('   ');
    assert.equal(s.items().length, 0);
    assert.equal(s.list.hidden, true);
  } finally {
    page.close();
  }
});

ui('a map-hunt field is found, and clicking it opens the folds, selects the tab, focuses the input and marks the cell', async () => {
  const page = await boot();
  try {
    const { doc } = page;
    const scrolls = stubScroll(page);
    const s = searcher(page);
    s.type('吃藥指令');
    assert.deepEqual(s.names().slice(0, 1), ['吃藥指令']);
    assert.match(s.paths()[0], /^設定 › 遊戲輔助.* › 地圖巡怪 › 補氣與安全/);
    assert.equal(selectedTab(doc), 'timer');
    s.items()[0].click();
    assert.equal(selectedTab(doc), 'settings');
    assert.equal(doc.getElementById('grp-assist').open, true);
    assert.equal(doc.getElementById('sec-hunt').open, true);
    assert.equal(doc.getElementById('fold-hunt-heal').open, true);
    assert.equal(doc.activeElement, doc.getElementById('hunt-eatCommand'));
    const cell = doc.getElementById('hunt-eatCommand').closest('.hfield');
    assert.ok(cell.classList.contains('search-hit'));
    assert.ok(scrolls.some(([node, options]) => node === cell && options.block === 'center'));
    assert.equal(s.list.hidden, true, 'the list closes');
    assert.equal(s.box.value, '吃藥指令', 'the text stays');
    assert.ok(await waitFor(() => page.store.popupFolds?.['fold-hunt-heal'] === true), 'the toggle listener remembers the fold');
  } finally {
    page.close();
  }
});

ui('the hit mark goes away after 2 seconds', async () => {
  const page = await boot();
  try {
    stubScroll(page);
    const s = searcher(page);
    s.type('吃藥指令');
    s.items()[0].click();
    const cell = page.doc.getElementById('hunt-eatCommand').closest('.hfield');
    assert.ok(cell.classList.contains('search-hit'));
    assert.ok(await waitFor(() => !cell.classList.contains('search-hit'), 2600));
  } finally {
    page.close();
  }
});

ui('a timer-tab label jumps to the timer tab', async () => {
  const page = await boot();
  try {
    const { doc } = page;
    stubScroll(page);
    const s = searcher(page);
    page.dom.window.document.querySelector('[data-tab="settings"]').click();
    assert.equal(selectedTab(doc), 'settings');
    s.type('指令間隔');
    const index = s.paths().findIndex(text => text.startsWith('定時送出'));
    assert.ok(index >= 0, `a result under 定時送出: ${s.paths().join(' | ')}`);
    s.items()[index].click();
    assert.equal(selectedTab(doc), 'timer');
    assert.equal(doc.activeElement, doc.getElementById('commandDelayMs'));
  } finally {
    page.close();
  }
});

ui('a trigger-tab label shows up once per group, told apart by the path', async () => {
  const page = await boot();
  try {
    const { doc } = page;
    stubScroll(page);
    const s = searcher(page);
    s.type('命中後隨機延遲');
    assert.equal(s.items().length, 2, s.paths().join(' | '));
    assert.deepEqual(s.paths().map(text => text.split(' › ')[0]).sort(), ['戰鬥觸發', '練功觸發']);
    const practice = s.paths().findIndex(text => text.startsWith('練功觸發'));
    s.items()[practice].click();
    assert.equal(selectedTab(doc), 'practice');
    assert.equal(doc.getElementById('fold-delay-practice').open, true);
    assert.equal(doc.activeElement, doc.getElementById('delayMax-practice'));
    assert.equal(doc.getElementById('fold-delay-combat').open, false);
  } finally {
    page.close();
  }
});

ui('a details block is found by its summary and opens when picked', async () => {
  const page = await boot();
  try {
    const { doc } = page;
    stubScroll(page);
    const s = searcher(page);
    s.type('隨機表情');
    assert.ok(s.items().length >= 1);
    s.items()[0].click();
    assert.equal(selectedTab(doc), 'practice');
    assert.ok(doc.querySelector('[data-pane="practice"] details[open]'));
  } finally {
    page.close();
  }
});

ui('several keywords all have to match; hint text is searched too; the name match comes first', async () => {
  const page = await boot();
  try {
    const s = searcher(page);
    s.type('氣 指令');
    assert.ok(s.names().length > 0);
    const wide = s.names().length;
    s.type('氣');
    assert.ok(s.names().length > wide, 'one keyword matches more than two');
    s.type('吃藥指令 不存在的字');
    assert.equal(s.items().length, 0);
    s.type('用 ; 分隔');
    assert.ok(s.names().includes('吃藥指令'), 'found by the small text under the label');
    s.type('吃藥');
    assert.equal(s.names()[0].includes('吃藥'), true, 'a name match leads');
  } finally {
    page.close();
  }
});

ui('no result says 找不到 without a colour class', async () => {
  const page = await boot();
  try {
    const s = searcher(page);
    s.type('完全不存在的設定名稱');
    assert.equal(s.items().length, 0);
    assert.equal(s.list.hidden, false);
    assert.equal(s.list.textContent.trim(), '找不到');
    assert.equal(s.list.querySelector('.msg-error, .msg-warn'), null);
  } finally {
    page.close();
  }
});

ui('more than 30 results are cut with a count of the rest', async () => {
  const page = await boot();
  try {
    const s = searcher(page);
    s.type('的');
    const shown = s.items().length;
    assert.ok(shown <= 30);
    if (shown === 30) assert.match(s.list.textContent, /還有 \d+ 筆，請多打幾個字/);
  } finally {
    page.close();
  }
});

ui('Esc clears the box and closes the list', async () => {
  const page = await boot();
  try {
    const s = searcher(page);
    s.type('吃藥');
    assert.ok(s.items().length > 0);
    s.key('Escape');
    assert.equal(s.box.value, '');
    assert.equal(s.list.hidden, true);
    assert.equal(s.items().length, 0);
  } finally {
    page.close();
  }
});

ui('arrow keys move the selection and Enter jumps to it', async () => {
  const page = await boot();
  try {
    const { doc } = page;
    stubScroll(page);
    const s = searcher(page);
    s.type('命中後隨機延遲');
    s.key('ArrowDown');
    assert.ok(s.items()[0].classList.contains('active'));
    s.key('ArrowDown');
    assert.ok(s.items()[1].classList.contains('active'));
    assert.ok(!s.items()[0].classList.contains('active'));
    s.key('ArrowDown');
    assert.ok(s.items()[0].classList.contains('active'), 'wraps around');
    s.key('ArrowUp');
    assert.ok(s.items()[1].classList.contains('active'));
    const pane = s.paths()[1].startsWith('練功觸發') ? 'practice' : 'combat';
    s.key('Enter');
    assert.equal(selectedTab(doc), pane);
    assert.equal(s.list.hidden, true);
  } finally {
    page.close();
  }
});

ui('fields the page logic hides are not searchable, and neither is the search box itself', async () => {
  const page = await boot();
  try {
    const { doc } = page;
    const s = searcher(page);
    const rest = doc.getElementById('hunt-restBelow').closest('.hfield');
    assert.equal(rest.hidden, true, 'precondition: the rest field is hidden while healing by eating');
    s.type('氣低於 休息');
    assert.ok(!s.names().includes('氣低於 % 休息'));
    const mode = doc.getElementById('hunt-healMode');
    mode.value = 'rest';
    page.fire(mode, 'change');
    assert.equal(rest.hidden, false);
    s.type('氣低於 休息');
    assert.ok(s.names().includes('氣低於 % 休息'), 'it shows once the page logic shows it');
    s.type('搜尋設定');
    assert.ok(!s.names().some(name => name.includes('搜尋設定')));
  } finally {
    page.close();
  }
});

ui('results are plain text, nothing in a label is parsed as HTML', async () => {
  const page = await boot();
  try {
    const { doc } = page;
    const s = searcher(page);
    s.type('<img');
    assert.equal(s.items().length, 0);
    s.type('吃藥指令');
    assert.equal(s.list.querySelector('img, b, script'), null);
    assert.equal(doc.querySelectorAll('#settingsSearchResults *').length, s.items().length * 3, 'one row = row + name + path');
  } finally {
    page.close();
  }
});
