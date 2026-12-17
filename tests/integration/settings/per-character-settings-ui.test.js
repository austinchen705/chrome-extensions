// 設定頁的角色下拉選單：選項與預設值、換選時分角色的欄位換成那個角色的值、改欄位只寫進選中的角色、從別的角色複製、刪除這個角色的設定。
// jsdom 載入真正的 popup.html 與 popup.js（Chrome API 與遊戲分頁都是假的）。需要 jsdom；沒裝就跳過。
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

const itemsOf = command => ({ fixedItems: [{ command, minSeconds: 5, maxSeconds: 9 }], randomItems: [{ command: `r-${command}`, minSeconds: 5, maxSeconds: 9 }], commandDelayMs: 300 });
const rulesOf = text => ({ combat: { rules: [{ enabled: true, stat: '精', op: 'le', unit: 'abs', value: 50, commands: [text], cooldown: 5, buffer: 0 }] } });

// tabTitle：?tab=7 那個遊戲分頁的標題（沒給就是 tabs.get 失敗）；confirmAnswer：確認對話的答案
async function boot({ store = {}, tabTitle = null, confirmAnswer = true, game = null } = {}) {
  const confirms = [];
  const sent = [];
  const listeners = [];
  const dom = await JSDOM.fromFile(path.join(root, 'popup.html'), {
    runScripts: 'dangerously',
    resources: 'usable',
    url: `file://${root.split(path.sep).join('/')}/popup.html${tabTitle === null ? '' : '?tab=7'}`,
    beforeParse(window) {
      window.confirm = message => { confirms.push(message); return confirmAnswer; };
      window.chrome = {
        runtime: { getManifest: () => ({ version: '9.9.9' }), getURL: file => file, onMessage: { addListener() {} }, sendMessage: async () => ({}) },
        storage: {
          local: {
            get: async keys => {
              const names = keys === null ? Object.keys(store) : [].concat(keys).filter(key => key in store);
              return Object.fromEntries(names.map(key => [key, JSON.parse(JSON.stringify(store[key]))]));
            },
            set: async values => { Object.assign(store, JSON.parse(JSON.stringify(values))); },
            remove: async keys => { [].concat(keys).forEach(key => { delete store[key]; }); },
          },
          sync: { get: async () => ({}), set: async () => {} },
          session: { get: async () => ({}), set: async () => {} },
          onChanged: { addListener: listener => listeners.push(listener) },
        },
        tabs: {
          query: async () => [],
          get: async () => {
            if (tabTitle === null) throw new Error('no tab');
            return { id: 7, url: 'https://catworld.muds.tw/web', title: tabTitle };
          },
          sendMessage: async (id, message) => {
            if (!game) throw new Error('no tab');
            sent.push(message);
            return game(message);
          },
          create: async () => {},
          update: async () => {},
        },
        permissions: { contains: async () => true, request: async () => true, remove: async () => true, onAdded: { addListener() {} }, onRemoved: { addListener() {} } },
        scripting: {},
        windows: { update: async () => {} },
      };
    },
  });
  const doc = dom.window.document;
  const $ = id => doc.getElementById(id);
  assert.ok(await waitFor(() => listeners.length > 0 && $('huntFields').children.length > 0), 'the settings page loaded');
  await sleep(50);
  const fire = (node, type = 'change') => node.dispatchEvent(new dom.window.Event(type, { bubbles: true }));
  const pick = async who => { $('characterSelect').value = who; fire($('characterSelect')); await sleep(50); };
  const edit = (node, value) => { node.value = value; fire(node); };
  const options = () => [...$('characterSelect').options].map(option => option.value);
  const fixedCommand = () => $('fixedItems').querySelector('input[title="指令"]').value;
  const click = id => $(id).dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  return { dom, doc, $, store, confirms, sent, fire, pick, edit, options, fixedCommand, click, close: () => dom.window.close() };
}

// 三個角色：A（最近用過）、B 各有一整套；穆寇達沒有任何分角色的鍵
const STORE = () => ({
  lastCharacter: 'A',
  'settings@A': itemsOf('aaa'),
  'settings@B': itemsOf('bbb'),
  'triggerGroupSettings@A': rulesOf('eat-a'),
  'triggerGroupSettings@B': rulesOf('eat-b'),
  'mainWeapon@A': '劍',
  'mainWeapon@B': '鞭',
  'mapHuntSettings@A': { eatCommand: 'eat a' },
  'mapHuntSettings@B': { eatCommand: 'eat b' },
  'mapHuntPicks@B': { 區域: ['怪'] },
  zapThresholds: { marker: 'shared' },
});

ui('the options are every character with a per-character key plus the game tab character, and the game tab character is the default', async () => {
  const page = await boot({ store: STORE(), tabTitle: 'C - CatWorld' });
  try {
    assert.deepEqual(page.options().sort(), ['A', 'B', 'C']);
    assert.equal(page.$('characterSelect').value, 'C');
    assert.match(page.$('characterRow').textContent, /目前角色/);
    assert.equal(page.$('characterSelect').closest('[inert]'), null, 'the fields are not locked');
  } finally { page.close(); }
});

ui('without a readable game tab character the default is the last used one; a character that is only the last used one is still listed', async () => {
  const store = { ...STORE(), lastCharacter: 'Z' };
  const page = await boot({ store, tabTitle: '沒有角色名' });
  try {
    assert.equal(page.$('characterSelect').value, 'Z');
    assert.deepEqual(page.options().sort(), ['A', 'B', 'Z']);
  } finally { page.close(); }
  const second = await boot({ store: STORE() });
  try {
    assert.equal(second.$('characterSelect').value, 'A', 'no game tab at all: the last used character');
    assert.equal(second.fixedCommand(), 'aaa');
  } finally { second.close(); }
});

ui('with no character at all the select is empty, the per-character fields are locked and a warning says why', async () => {
  const page = await boot({ store: { zapThresholds: { marker: 'shared' } } });
  try {
    assert.equal(page.$('characterSelect').value, '');
    assert.ok(page.$('mainWeapon').closest('[inert]') || page.$('mainWeapon').inert, 'main weapon is locked');
    assert.ok(page.$('fixedItems').closest('[inert]'), 'timer is locked');
    assert.ok(page.$('huntFields').closest('[inert]'), 'hunt fields are locked');
    assert.ok(page.$('rules-combat').closest('[inert]'), 'trigger rules are locked');
    assert.equal(page.$('characterMsg').hidden, false);
    assert.ok(page.$('characterMsg').classList.contains('msg-warn'));
    assert.equal(page.$('characterCopy').disabled, true);
    assert.equal(page.$('characterDelete').disabled, true);
  } finally { page.close(); }
});

ui('the per-character fields show the selected character and follow the select', async () => {
  const page = await boot({ store: STORE(), tabTitle: 'A - CatWorld' });
  try {
    assert.equal(page.fixedCommand(), 'aaa');
    assert.equal(page.$('randomItems').querySelector('input[title="指令"]').value, 'r-aaa');
    assert.equal(page.$('commandDelayMs').value, '300');
    assert.equal(page.$('mainWeapon').value, '劍');
    assert.equal(page.$('hunt-eatCommand').value, 'eat a');
    assert.match([...page.$('rules-combat').querySelectorAll('input,textarea')].map(i => i.value).join('|'), /eat-a/);
    await page.pick('B');
    assert.equal(page.fixedCommand(), 'bbb');
    assert.equal(page.$('randomItems').querySelector('input[title="指令"]').value, 'r-bbb');
    assert.equal(page.$('mainWeapon').value, '鞭');
    assert.equal(page.$('hunt-eatCommand').value, 'eat b');
    assert.match([...page.$('rules-combat').querySelectorAll('input,textarea')].map(i => i.value).join('|'), /eat-b/);
  } finally { page.close(); }
});

ui('a new character (no settings at all) starts from the last used character; one that already has some settings does not get the missing ones copied', async () => {
  const page = await boot({ store: STORE(), tabTitle: 'C - CatWorld' });
  try {
    assert.equal(page.fixedCommand(), 'aaa', 'C is new, so it copies the last used character A');
    assert.equal(page.$('mainWeapon').value, '劍');
  } finally { page.close(); }
  const store = STORE();
  delete store['settings@B'];
  const again = await boot({ store });
  try {
    await again.pick('B');
    assert.notEqual(again.fixedCommand(), 'aaa', 'B already has settings, so its missing timer settings are not copied from A');
    assert.equal(again.$('mainWeapon').value, '鞭');
    assert.equal(again.store['settings@B'], undefined);
  } finally { again.close(); }
});

ui('an edit is written only to the selected character, never to another character, a shared key or lastCharacter', async () => {
  const page = await boot({ store: STORE(), tabTitle: 'A - CatWorld' });
  try {
    await page.pick('B');
    const before = JSON.stringify(page.store);
    page.edit(page.$('fixedItems').querySelector('input[title="指令"]'), 'bbb2');
    assert.ok(await waitFor(() => page.store['settings@B'].fixedItems[0].command === 'bbb2'));
    page.edit(page.$('mainWeapon'), '杖');
    assert.ok(await waitFor(() => page.store['mainWeapon@B'] === '杖'));
    page.edit(page.$('hunt-eatCommand'), 'eat b2');
    assert.ok(await waitFor(() => page.store['mapHuntSettings@B']?.eatCommand === 'eat b2'));
    const ruleCommand = page.$('rules-combat').querySelector('[data-f="commands"]');
    page.edit(ruleCommand, 'eat-b2');
    assert.ok(await waitFor(() => JSON.stringify(page.store['triggerGroupSettings@B']).includes('eat-b2')));
    assert.equal(page.store['settings@A'].fixedItems[0].command, 'aaa');
    assert.equal(page.store['mainWeapon@A'], '劍');
    assert.equal(page.store['mapHuntSettings@A'].eatCommand, 'eat a');
    assert.ok(JSON.stringify(page.store['triggerGroupSettings@A']).includes('eat-a'));
    assert.equal(page.store.lastCharacter, 'A', 'the settings page never changes lastCharacter');
    assert.equal(page.store.settings, undefined, 'no shared key is written');
    assert.deepEqual(page.store.zapThresholds, { marker: 'shared' });
    assert.notEqual(JSON.stringify(page.store), before);
  } finally { page.close(); }
});

ui('copy: asks first naming the character that gets overwritten, then writes the whole source over the target and removes the keys the source lacks', async () => {
  const store = STORE();
  store['mapHuntPicks@A'] = { 區域: ['舊'] }; // B 有 picks、A 沒有；從 B 複製到 A 後 A 的 picks 要是 B 的
  store['mapHuntChain@A'] = { route: ['x'] }; // A 有 chain、B 沒有：複製後 A 的 chain 要被移除
  const page = await boot({ store, tabTitle: 'A - CatWorld' });
  try {
    assert.deepEqual([...page.$('characterSource').options].map(o => o.value).filter(Boolean).sort(), ['B'], 'the source list excludes the selected character');
    page.click('characterCopy');
    await sleep(30);
    assert.equal(page.confirms.length, 0, 'no source chosen: no confirm');
    assert.ok(page.$('characterMsg').classList.contains('msg-warn'));
    page.$('characterSource').value = 'B';
    page.click('characterCopy');
    assert.ok(await waitFor(() => page.confirms.length === 1));
    assert.match(page.confirms[0], /A/);
    assert.match(page.confirms[0], /B/);
    assert.ok(await waitFor(() => page.store['mainWeapon@A'] === '鞭'));
    assert.equal(page.store['settings@A'].fixedItems[0].command, 'bbb');
    assert.equal(page.store['mapHuntSettings@A'].eatCommand, 'eat b');
    assert.deepEqual(page.store['mapHuntPicks@A'], { 區域: ['怪'] });
    assert.ok(!('mapHuntChain@A' in page.store), 'a key the source lacks is removed from the target');
    assert.equal(page.store['mainWeapon@B'], '鞭', 'the source is untouched');
    assert.equal(page.fixedCommand(), 'bbb', 'the page now shows the copied values');
    assert.equal(page.$('mainWeapon').value, '鞭');
  } finally { page.close(); }
});

ui('copy: cancelling the confirm writes nothing', async () => {
  const page = await boot({ store: STORE(), tabTitle: 'A - CatWorld', confirmAnswer: false });
  try {
    const before = JSON.stringify(page.store);
    page.$('characterSource').value = 'B';
    page.click('characterCopy');
    assert.ok(await waitFor(() => page.confirms.length === 1));
    await sleep(50);
    assert.equal(JSON.stringify(page.store), before);
    assert.equal(page.fixedCommand(), 'aaa');
  } finally { page.close(); }
});

ui('delete: removes every per-character key of the selected character after the confirm, and the select and fields update', async () => {
  const page = await boot({ store: STORE(), tabTitle: 'A - CatWorld' });
  try {
    await page.pick('B');
    page.click('characterDelete');
    assert.ok(await waitFor(() => page.confirms.length === 1));
    assert.match(page.confirms[0], /B/);
    assert.ok(await waitFor(() => !Object.keys(page.store).some(key => key.endsWith('@B'))));
    assert.ok(Object.keys(page.store).some(key => key.endsWith('@A')), 'other characters stay');
    assert.ok(await waitFor(() => !page.options().includes('B')));
    assert.equal(page.$('characterSelect').value, 'A', 'the selection moves to the game tab character');
    assert.equal(page.fixedCommand(), 'aaa');
    assert.ok(!Object.keys(page.store).some(key => key.endsWith('@B')), 'B was not written back');
  } finally { page.close(); }
});

ui('delete: cancelling the confirm removes nothing', async () => {
  const page = await boot({ store: STORE(), tabTitle: 'A - CatWorld', confirmAnswer: false });
  try {
    await page.pick('B');
    const before = JSON.stringify(page.store);
    page.click('characterDelete');
    assert.ok(await waitFor(() => page.confirms.length === 1));
    await sleep(50);
    assert.equal(JSON.stringify(page.store), before);
    assert.ok(page.options().includes('B'));
  } finally { page.close(); }
});

ui('start sends the selected character along; a refusal from a game tab on another character is shown in red', async () => {
  const replies = { error: '設定頁選的是 B，這個分頁是 A' };
  const page = await boot({ store: STORE(), tabTitle: 'A - CatWorld', game: message => (replies.error && message.character !== 'A' ? { ok: false, error: replies.error } : { ok: true }) });
  try {
    await page.pick('B');
    page.click('start');
    assert.ok(await waitFor(() => /設定頁選的是 B，這個分頁是 A/.test(page.$('status').textContent)));
    assert.ok(page.$('status').classList.contains('msg-error'));
    page.click('randomStart');
    assert.ok(await waitFor(() => /設定頁選的是 B/.test(page.$('randomStatus').textContent)));
    assert.ok(page.$('randomStatus').classList.contains('msg-error'));
    page.click('tstart-combat');
    assert.ok(await waitFor(() => page.sent.some(message => message.type === 'START_TRIGGER')));
    assert.ok(await waitFor(() => /設定頁選的是 B/.test(page.$('trigStatus-combat').textContent)));
    assert.ok(page.$('trigStatus-combat').classList.contains('msg-error'));
    assert.deepEqual(page.sent.filter(message => message.type.startsWith('START')).map(message => [message.type, message.character]), [['START', 'B'], ['START_RANDOM', 'B'], ['START_TRIGGER', 'B']]);
    await page.pick('A');
    page.click('start');
    assert.ok(await waitFor(() => /執行中/.test(page.$('status').textContent)));
    assert.equal(page.sent.at(-1).character, 'A');
  } finally { page.close(); }
});

ui('the shop settings are per character: they follow the select, an edit goes to the selected character, and an old character starts from the shared values', async () => {
  const store = { ...STORE(), 'shopAutoBuy@A': true, 'shopBuyNames@A': '甲劍', shopAutoBuy: false, shopBuyNames: '共用' };
  const page = await boot({ store, tabTitle: 'A - CatWorld' });
  try {
    assert.equal(page.$('shopAutoBuy').checked, true);
    assert.equal(page.$('shopBuyNames').value, '甲劍');
    await page.pick('B');
    assert.equal(page.$('shopAutoBuy').checked, false, 'B had no shop keys: starts from the shared value');
    assert.equal(page.$('shopBuyNames').value, '共用');
    page.edit(page.$('shopBuyNames'), '乙劍');
    assert.ok(await waitFor(() => page.store['shopBuyNames@B'] === '乙劍'));
    page.$('shopAutoBuy').checked = true;
    page.$('shopAutoBuy').dispatchEvent(new page.dom.window.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => page.store['shopAutoBuy@B'] === true));
    assert.equal(page.store['shopBuyNames@A'], '甲劍');
    assert.equal(page.store.shopBuyNames, '共用', 'the shared key is never written');
    await page.pick('A');
    assert.equal(page.$('shopBuyNames').value, '甲劍');
  } finally { page.close(); }
});
