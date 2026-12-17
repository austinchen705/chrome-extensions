// 依角色換鍵的儲存層：分角色的設定實際存成「原鍵@角色名」，呼叫端照舊用原鍵名讀寫與監聽。
// 不碰 DOM、不改 chrome.storage 本身：create 收一個和 chrome.storage.local 同形的 storage（get／set／remove）、
// chrome.storage.onChanged、取得「目前角色」的函式，回傳同形的 facade。content script 與設定頁共用，角色的來源各自給：
// 遊戲頁讀自己的分頁標題，設定頁用下拉選單選中的角色。
// 新角色（分角色的鍵一個「原鍵@角色名」都沒有）第一次讀到時，整組複製「最近用過的角色」（lastCharacter）的那一份；
// 沒有最近用過的角色（或他一個鍵都沒有）才整組複製舊的共用鍵（升級前的值，保留不刪）。複製時寫入儲存。
// 只看「整個角色是不是新的」：已經有任何一個鍵的角色缺某個鍵就是沒有（清掉的手動紀錄、複製時來源沒有的鍵不能被補回來）；例外是 LATE_KEYS（商人設定），缺了就補共用的值。
// 讀不到角色名（character() 回空字串）：讀取給「最近用過的角色」的值（只供顯示），寫入與移除分角色的鍵直接丟錯。
(() => {
// 商人設定（自動購買、購買名單…）後來才分角色：已經有自己設定的角色缺這幾個鍵時，補一次共用的值（升級前的值），見 seed
const LATE_KEYS = ['shopAutoBuy', 'shopAutoBuyMax', 'shopBuyNames', 'shopInlayOff', 'shopSkipNames', 'shopMinPrice'];
const PER_CHARACTER_KEYS = ['mapHuntSettings', 'mapHuntPicks', 'mapHuntChain', 'mapHuntProfile', 'triggerGroupSettings', 'settings', 'mainWeapon', 'appraiseSettings', ...LATE_KEYS];
const LAST_KEY = 'lastCharacter';
const SEP = '@';

const keyFor = (key, who) => `${key}${SEP}${who}`;
const isPerCharacter = key => PER_CHARACTER_KEYS.includes(key);
const listOf = keys => (typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : []);

function create({ storage, onChanged, character }) {
  // 所有讀寫排成一條：補值是讀了再寫，和別的寫入交錯會把剛寫進去的蓋成舊值
  let chain = Promise.resolve();
  const queued = job => {
    const run = chain.then(job);
    chain = run.catch(() => {});
    return run;
  };

  // who 是新角色就整組補上；回傳 keys 的 { 原鍵: 值 }（沒有值的鍵不出現）
  async function seed(who, keys) {
    const mine = await storage.get([LAST_KEY, ...PER_CHARACTER_KEYS.map(key => keyFor(key, who))]);
    const pick = (data, owner) => {
      const values = {};
      PER_CHARACTER_KEYS.forEach(key => { const value = data[owner ? keyFor(key, owner) : key]; if (value !== undefined) values[key] = value; });
      return values;
    };
    let own = pick(mine, who);
    if (!Object.keys(own).length) {
      const last = typeof mine[LAST_KEY] === 'string' && mine[LAST_KEY] !== who ? mine[LAST_KEY] : '';
      const source = await storage.get([...(last ? PER_CHARACTER_KEYS.map(key => keyFor(key, last)) : []), ...PER_CHARACTER_KEYS]);
      const fromLast = last ? pick(source, last) : {};
      own = Object.keys(fromLast).length ? fromLast : pick(source, '');
      if (Object.keys(own).length) await storage.set(Object.fromEntries(Object.entries(own).map(([key, value]) => [keyFor(key, who), value])));
    }
    // 後來才分角色的鍵：角色自己沒有就補共用的值（這幾個鍵設定頁只寫不刪，補回來不會蓋掉使用者清掉的值）
    const late = LATE_KEYS.filter(key => own[key] === undefined);
    if (late.length) {
      const shared = await storage.get(late);
      if (Object.keys(shared).length) {
        await storage.set(Object.fromEntries(Object.entries(shared).map(([key, value]) => [keyFor(key, who), value])));
        own = { ...own, ...shared };
      }
    }
    return Object.fromEntries(keys.filter(key => own[key] !== undefined).map(key => [key, own[key]]));
  }

  // 讀不到角色名：只讀、不補值，給最近用過的角色的值，沒有就給舊的共用值
  async function peek(keys) {
    const last = (await storage.get(LAST_KEY))[LAST_KEY];
    const data = await storage.get([...keys, ...(last ? keys.map(key => keyFor(key, last)) : [])]);
    const result = {};
    keys.forEach(key => {
      const value = last && data[keyFor(key, last)] !== undefined ? data[keyFor(key, last)] : data[key];
      if (value !== undefined) result[key] = value;
    });
    return result;
  }

  const get = keys => queued(async () => {
    const list = listOf(keys);
    const own = list.filter(isPerCharacter);
    const result = list.length > own.length ? await storage.get(list.filter(key => !isPerCharacter(key))) : {};
    if (!own.length) return result;
    const who = character();
    return { ...result, ...(who ? await seed(who, own) : await peek(own)) };
  });

  // 把 { 原鍵: 值 } 換成實際寫進儲存的鍵
  const actual = (values, who) => Object.fromEntries(Object.entries(values).map(([key, value]) => [isPerCharacter(key) ? keyFor(key, who) : key, value]));
  const needCharacter = keys => {
    const who = character();
    if (!who && keys.some(isPerCharacter)) throw new Error('讀不到角色名');
    return who;
  };

  const set = values => queued(async () => storage.set(actual(values, needCharacter(Object.keys(values)))));

  const remove = keys => queued(async () => {
    const list = listOf(keys);
    const who = needCharacter(list);
    return storage.remove(list.map(key => (isPerCharacter(key) ? keyFor(key, who) : key)));
  });

  // 遊戲頁讀到角色名時呼叫：把這個角色全部分角色的鍵補齊，再記成「最近用過的角色」（順序不能反，不然新角色會看到自己是最近用過的）
  const touch = () => queued(async () => {
    const who = character();
    if (!who) return false;
    await seed(who, PER_CHARACTER_KEYS);
    if ((await storage.get(LAST_KEY))[LAST_KEY] !== who) await storage.set({ [LAST_KEY]: who });
    return true;
  });

  // listener 收到的 changes 用原鍵名，只含目前角色的分角色鍵與一般鍵（別的角色的、舊的共用鍵都不通知）
  const listen = listener => onChanged?.addListener((changes, area) => {
    if (area !== 'local') return;
    const who = character();
    const mine = {};
    Object.entries(changes).forEach(([name, change]) => {
      const owner = PER_CHARACTER_KEYS.find(key => name === key || name.startsWith(key + SEP));
      if (!owner) mine[name] = change;
      else if (who && name === keyFor(owner, who)) mine[owner] = change;
    });
    if (Object.keys(mine).length) listener(mine, area);
  });

  return { get, set, remove, touch, onChanged: listen };
}

// 遊戲頁共用的一份：content script 的各模組都從 gameStore() 拿同一個 facade，角色由 content.js 用 bindGame 給（讀自分頁標題）。
// 模組載入時 content.js 還沒綁定，讀不到角色名時 facade 給最近用過的角色的值；content.js 讀到角色名或換角色時呼叫 announce，
// 快取了分角色的值的模組用 onCharacter 登記重讀。
let gameCharacter = () => '';
let game = null;
const gameListeners = [];
const gameStore = () => (game ||= create({ storage: chrome.storage.local, onChanged: chrome.storage.onChanged, character: () => gameCharacter() }));
const bindGame = character => {
  gameCharacter = character;
  return gameStore();
};
const onCharacter = listener => { gameListeners.push(listener); };
const announce = () => gameListeners.forEach(listener => { try { listener(); } catch (error) { console.error('[catworld] 換角色後重讀失敗', error); } });

globalThis.CatworldCharacterStore = { PER_CHARACTER_KEYS, LAST_KEY, SEP, keyFor, create, gameStore, bindGame, onCharacter, announce };
})();
