// 依角色換鍵的儲存層：facade 的外部行為（讀寫移除用原鍵名、實際存成「原鍵@角色名」、第一次讀到時補值、監聽只收目前角色）。
const test = require('node:test');
const assert = require('node:assert/strict');
require('../../catworld-auto-command/character-store.js');
const { create, PER_CHARACTER_KEYS } = globalThis.CatworldCharacterStore;

// 假 chrome.storage.local：和真的一樣 get 只回有值的鍵
const fakeStorage = initial => {
  const data = JSON.parse(JSON.stringify(initial));
  const listeners = [];
  return {
    data,
    storage: {
      get: async keys => Object.fromEntries([].concat(keys).filter(key => key in data).map(key => [key, JSON.parse(JSON.stringify(data[key]))])),
      set: async values => { Object.assign(data, JSON.parse(JSON.stringify(values))); },
      remove: async keys => { [].concat(keys).forEach(key => { delete data[key]; }); },
    },
    onChanged: { addListener: fn => listeners.push(fn) },
    fire: (changes, area = 'local') => listeners.forEach(fn => fn(changes, area)),
  };
};

const facade = (initial, who) => {
  const fake = fakeStorage(initial);
  return { ...fake, store: create({ storage: fake.storage, onChanged: fake.onChanged, character: () => who }) };
};

test('a per-character key is read and written under its own name but stored as key@character; other keys pass through', async () => {
  const { store, data } = facade({ mapHuntSettings: { a: 1 }, 'mapHuntSettings@小明': { a: 2 }, other: 5 }, '小明');
  assert.deepEqual(await store.get(['mapHuntSettings', 'other']), { mapHuntSettings: { a: 2 }, other: 5 });
  await store.set({ mapHuntSettings: { a: 3 }, other: 6 });
  assert.deepEqual(data['mapHuntSettings@小明'], { a: 3 });
  assert.deepEqual(data.mapHuntSettings, { a: 1 }, 'the shared key is never written');
  assert.equal(data.other, 6);
  await store.remove('mapHuntSettings');
  assert.equal('mapHuntSettings@小明' in data, false);
  assert.deepEqual(data.mapHuntSettings, { a: 1 });
});

test('the first read of a new character copies the most recently used character, and writes the copy', async () => {
  const { store, data } = facade({ lastCharacter: '小明', 'mapHuntSettings@小明': { fight: 'fa' }, mapHuntSettings: { fight: 'old' } }, '小華');
  assert.deepEqual(await store.get('mapHuntSettings'), { mapHuntSettings: { fight: 'fa' } });
  assert.deepEqual(data['mapHuntSettings@小華'], { fight: 'fa' });
  await store.set({ mapHuntSettings: { fight: 'fb' } });
  assert.deepEqual(data['mapHuntSettings@小明'], { fight: 'fa' }, 'the other character is untouched');
});

test('with no most recently used character, the first read copies the shared value from before the upgrade, which stays', async () => {
  const { store, data } = facade({ settings: { fixedItems: [1] } }, '小明');
  assert.deepEqual(await store.get('settings'), { settings: { fixedItems: [1] } });
  assert.deepEqual(data['settings@小明'], { fixedItems: [1] });
  assert.deepEqual(data.settings, { fixedItems: [1] });
});

test('a most recently used character that has no value of its own falls back to the shared value', async () => {
  const { store } = facade({ lastCharacter: '小明', mainWeapon: '劍' }, '小華');
  assert.deepEqual(await store.get('mainWeapon'), { mainWeapon: '劍' });
});

test('a key nobody has stays absent and nothing is written', async () => {
  const { store, data } = facade({}, '小明');
  assert.deepEqual(await store.get('mapHuntChain'), {});
  assert.deepEqual(data, {});
});

test('when the character cannot be read, reads show the most recently used character and writes to per-character keys are refused', async () => {
  const { store, data } = facade({ lastCharacter: '小明', 'mapHuntSettings@小明': { a: 2 }, mapHuntSettings: { a: 1 } }, '');
  assert.deepEqual(await store.get('mapHuntSettings'), { mapHuntSettings: { a: 2 } });
  await assert.rejects(store.set({ mapHuntSettings: { a: 9 } }), /讀不到角色名/);
  await assert.rejects(store.remove('mapHuntSettings'), /讀不到角色名/);
  await store.set({ other: 1 });
  assert.equal(data.other, 1, 'plain keys are still written');
  assert.equal(Object.keys(data).filter(key => key.includes('@')).length, 1, 'nothing was seeded');
});

test('touch fills every per-character key for the character and then records it as the most recently used', async () => {
  const seeded = Object.fromEntries(PER_CHARACTER_KEYS.map(key => [`${key}@小明`, { from: 'ming' }]));
  const { store, data } = facade({ ...seeded, lastCharacter: '小明' }, '小華');
  assert.equal(await store.touch(), true);
  PER_CHARACTER_KEYS.forEach(key => assert.deepEqual(data[`${key}@小華`], { from: 'ming' }, key));
  assert.equal(data.lastCharacter, '小華');
});

test('touch does nothing when the character cannot be read', async () => {
  const { store, data } = facade({ lastCharacter: '小明' }, '');
  assert.equal(await store.touch(), false);
  assert.equal(data.lastCharacter, '小明');
});

test('onChanged tells the listener about the current character\'s keys under their original names and about plain keys, nothing else', async () => {
  const { store, fire } = facade({}, '小明');
  const heard = [];
  store.onChanged((changes, area) => heard.push({ changes, area }));
  fire({ 'mapHuntSettings@小明': { newValue: 1 }, 'mapHuntSettings@小華': { newValue: 2 }, mapHuntSettings: { newValue: 3 }, other: { newValue: 4 } });
  assert.deepEqual(heard, [{ changes: { mapHuntSettings: { newValue: 1 }, other: { newValue: 4 } }, area: 'local' }]);
  fire({ 'mapHuntSettings@小華': { newValue: 2 } });
  fire({ other: { newValue: 5 } }, 'sync');
  assert.equal(heard.length, 1, 'other characters and other areas do not reach the listener');
});

test('a name with spaces and symbols is stored apart like any other', async () => {
  const { store, data } = facade({}, 'A B@c');
  await store.set({ mainWeapon: '刀' });
  assert.equal(data['mainWeapon@A B@c'], '刀');
});

test('a key removed from a character that still has other keys is not copied back on the next read', async () => {
  const { store, data } = facade({ lastCharacter: '阿華', 'mapHuntProfile@阿華': 'B', mapHuntProfile: 'LEGACY', 'mapHuntSettings@小明': { a: 1 }, 'mapHuntProfile@小明': 'A' }, '小明');
  await store.remove('mapHuntProfile');
  assert.deepEqual(await store.get('mapHuntProfile'), {});
  assert.equal('mapHuntProfile@小明' in data, false);
});

test('a new character copies the whole set from the most recently used character; keys that character lacks do not come from the shared keys', async () => {
  const { store, data } = facade({ lastCharacter: '阿華', 'mapHuntSettings@阿華': { a: 2 }, mapHuntChain: 'LEGACY' }, '小明');
  assert.deepEqual(await store.get(['mapHuntSettings', 'mapHuntChain']), { mapHuntSettings: { a: 2 } });
  assert.equal('mapHuntChain@小明' in data, false);
});

test('the shop settings are per character too, and the shop database stays shared', async () => {
  for (const key of ['shopAutoBuy', 'shopAutoBuyMax', 'shopBuyNames', 'shopInlayOff', 'shopSkipNames', 'shopMinPrice']) assert.ok(PER_CHARACTER_KEYS.includes(key), key);
  for (const key of ['shopItems', 'shopNonEquip', 'zapFeatures']) assert.ok(!PER_CHARACTER_KEYS.includes(key), key);
});

test('a character that already had its own settings before the shop keys became per character starts from the shared shop values, once', async () => {
  const { store, data } = facade({ 'mapHuntSettings@小明': { a: 1 }, shopAutoBuy: true, shopInlayOff: ['月耀石'] }, '小明');
  assert.deepEqual(await store.get(['shopAutoBuy', 'shopInlayOff', 'shopBuyNames']), { shopAutoBuy: true, shopInlayOff: ['月耀石'] });
  assert.equal(data['shopAutoBuy@小明'], true, 'the copy is written for the character');
  assert.deepEqual(data['shopInlayOff@小明'], ['月耀石']);
  await store.set({ shopAutoBuy: false });
  assert.equal(data.shopAutoBuy, true, 'the shared value stays');
  assert.deepEqual(await store.get('shopAutoBuy'), { shopAutoBuy: false }, 'the character\'s own value wins from then on');
});

test('the shared-value fallback is only for the shop keys: a removed hunt profile is still not copied back', async () => {
  const { store } = facade({ 'mapHuntSettings@小明': { a: 1 }, mapHuntProfile: { old: true } }, '小明');
  assert.deepEqual(await store.get(['mapHuntProfile']), {});
});

test('touch also fills the shop keys of an existing character from the shared values', async () => {
  const { store, data } = facade({ 'mapHuntSettings@小明': { a: 1 }, shopBuyNames: '甲劍' }, '小明');
  await store.touch();
  assert.equal(data['shopBuyNames@小明'], '甲劍');
});
