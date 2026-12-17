// 設定頁測試用的假儲存：整份設定只有一個角色（預設 T），測試的 store 裡仍用原鍵名（mapHuntSettings、settings…），
// 頁面看到的是「原鍵@T」，最近用過的角色一律是 T。讓不在測角色功能的測試照舊對原鍵名斷言。
const PER_CHARACTER_KEYS = ['mapHuntSettings', 'mapHuntPicks', 'mapHuntChain', 'mapHuntProfile', 'triggerGroupSettings', 'settings', 'mainWeapon', 'appraiseSettings', 'shopAutoBuy', 'shopAutoBuyMax', 'shopBuyNames', 'shopInlayOff', 'shopSkipNames', 'shopMinPrice'];
const copy = value => JSON.parse(JSON.stringify(value));

function singleCharacterStorage(store, { who = 'T', onSet } = {}) {
  const logical = key => (PER_CHARACTER_KEYS.some(own => key === `${own}@${who}`) ? key.slice(0, -(who.length + 1)) : key);
  return {
    get: async keys => {
      if (keys === null) {
        return Object.fromEntries([...Object.keys(store).map(key => [PER_CHARACTER_KEYS.includes(key) ? `${key}@${who}` : key, copy(store[key])]), ['lastCharacter', who]]);
      }
      return Object.fromEntries([].concat(keys).filter(key => key === 'lastCharacter' || logical(key) in store).map(key => [key, key === 'lastCharacter' ? who : copy(store[logical(key)])]));
    },
    set: async values => {
      Object.entries(values).forEach(([key, value]) => { store[logical(key)] = copy(value); });
      onSet?.(values);
    },
    remove: async keys => { [].concat(keys).forEach(key => { delete store[logical(key)]; }); },
  };
}

module.exports = { singleCharacterStorage };
