// 蒐集各個房間的怪物：玩家手動走，遊戲進房間時印出怪物行（「※名稱(ID)」，解析共用 zap-mobs.js 的 parseMobLines），
// 這裡把這些怪記給「目前所在的房間」。遊戲的地圖視窗（#map_wrapper）會把玩家所在的房間捲到 #map_anchor（和一格同大的空方塊）的位置，
// 所以蓋住 anchor 中心點的那個 <a id="m-區域-房間代號"> 就是目前的房間（房間格本身沒有任何「你在這裡」的樣式）。
// 手動蒐集只增不減（巡怪實際走進房間看過之後會修正，見 visit），存在 chrome.storage.local.mapMonsters，鍵是 `區域代號/房間代號`；區域名稱讀地圖標題（顯示中的那個區域）。
// 怪物行出現後等 SETTLE_MS 再判斷房間：遊戲捲動地圖與印文字不是同一瞬間；這段時間內印了不只一個房名行（又走到別間）就整批不記。
// 只走一步、位置卻晚於 SETTLE_MS 才更新（例如 ride 傳送）仍可能記錯房間（已知限制）。
(() => {
if (globalThis.CatworldMapCollect) return;

const STORAGE_KEY = 'mapMonsters';
const SETTLE_MS = 600;
const ROOM_ID = /^m-(.+)-([^-]+)$/;

// 伺服器的位置（GMCP room.location）：content.js 註冊，啟用時回 { area, room, areaName }，沒啟用回 null（規則見 docs/claude/gmcp-log.md「目前位置」）
let locationSource = () => null;
const setLocationSource = fn => { locationSource = typeof fn === 'function' ? fn : () => null; };

// 目前的房間，專案裡所有用到位置的功能都走這一個入口：伺服器位置啟用就用它；否則看蓋住 anchor 中心點的房間（只看顯示中的區域）。找不到回 null
function currentRoom(doc) {
  const server = locationSource();
  if (server) return { key: `${server.area}/${server.room}`, area: server.area, room: server.room, areaName: server.areaName || '' };
  const anchor = doc.getElementById('map_anchor');
  if (!anchor) return null;
  const c = anchor.getBoundingClientRect();
  const x = c.left + c.width / 2;
  const y = c.top + c.height / 2;
  for (const node of doc.querySelectorAll('#map_wrapper a[id]')) {
    const match = ROOM_ID.exec(node.id);
    if (!match || node.closest('.invisible')) continue;
    const r = node.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
      return { key: `${match[1]}/${match[2]}`, area: match[1], room: match[2], areaName: doc.querySelector('#map_header [data-default-grid]')?.textContent.trim() || '' };
    }
  }
  return null;
}

// 一個房間的紀錄多兩個選填欄位（巡怪走進房間實際看過 l 之後才會有）：gone＝已不在這間的怪（內建資料裡有、但實際沒看到，
// 讀取時扣掉）、miss＝連續幾次到訪沒看到（{ 怪: 次數 }）。玩家手動蒐集到的怪是親眼看到，會把它從 gone、miss 拿掉
const withExtras = (row, gone, miss) => ({ ...row, ...(gone.length ? { gone } : {}), ...(Object.keys(miss).length ? { miss } : {}) });

// 合併進已存的紀錄（回傳 { store, changed }，不改輸入）：怪物取聯集，區域名稱讀到才更新
function merge(store, spot, mobs, now) {
  const old = store[spot.key];
  const all = [...new Set([...(old?.mobs || []), ...mobs])];
  const areaName = spot.areaName || old?.areaName || '';
  const gone = (old?.gone || []).filter(mob => !mobs.includes(mob));
  const miss = Object.fromEntries(Object.entries(old?.miss || {}).filter(([mob]) => !mobs.includes(mob)));
  if (old && old.mobs.length === all.length && old.areaName === areaName
    && gone.length === (old.gone || []).length && Object.keys(miss).length === Object.keys(old.miss || {}).length) return { store, changed: false };
  return { store: { ...store, [spot.key]: withExtras({ area: spot.area, room: spot.room, areaName, mobs: all, seen: now }, gone, miss) }, changed: true };
}

// 巡怪走進房間、看過 l 之後補位置（回傳 { store, changed, added }，不改輸入）：seen＝房間裡現在有的怪（名稱(ID)），
// 看到沒記過的就補上，舊版留下的 gone、miss 看到就清掉。只補不刪：沒看到不代表位置錯（被別人打掉、還沒重生），
// 以前連續三次沒看到就拿掉，跨區巡怪的目標房間會一輪比一輪少（使用者的巡怪紀錄證實）。路線是遊戲實際走到的房間，不會有蒐集時「地圖還沒捲動」的誤判
function visit(store, spot, seen, now) {
  const old = store[spot.key];
  const listed = withBuiltin(store)[spot.key]?.mobs || [];
  const mobs = [...(old?.mobs || [])];
  let gone = [...(old?.gone || [])];
  const miss = { ...(old?.miss || {}) };
  const added = [];
  seen.filter(isMob).forEach(mob => {
    delete miss[mob];
    if (gone.includes(mob)) gone = gone.filter(known => known !== mob);
    else if (!listed.includes(mob)) { mobs.push(mob); added.push(mob); }
  });
  const row = withExtras({ area: spot.area, room: spot.room, areaName: old?.areaName || '', mobs, seen: added.length ? now : (old?.seen ?? now) }, gone, miss);
  if (JSON.stringify(row) === JSON.stringify(old ?? null) || (!old && !mobs.length && !gone.length && !Object.keys(miss).length)) return { store, changed: false, added };
  return { store: { ...store, [spot.key]: row }, changed: true, added };
}

// 清掉某一區自己蒐集的怪物紀錄（鍵是「區域/房間」），回 { store, removed }；內建資料不在 store 裡，清不到
function clearArea(store, area) {
  const keys = Object.keys(store || {}).filter(key => key.startsWith(`${area}/`));
  if (!keys.length) return { store: store || {}, removed: 0 };
  const out = { ...store };
  keys.forEach(key => delete out[key]);
  return { store: out, removed: keys.length };
}

// 怪物一律是「名稱(ID)」。舊版（讀地圖房間 title）記下的是房間裡的玩家，只有英文 ID、沒有括號，不能當怪物複製出去
const isMob = text => /\(.+\)$/.test(text);

// 內建的地圖怪物（map-data.js，由 tools/gen-map-data.js 從 docs/data/map-monsters.tsv 產生）和個人蒐集的紀錄取聯集；
// 只在讀取時合併、不寫回儲存，所以個人的「清除」清不掉內建資料，內建資料更新（升版本）後馬上生效
let builtinCache = null;
function builtinStore() {
  if (builtinCache) return builtinCache;
  builtinCache = {};
  (globalThis.CatworldMapData || []).forEach(([area, areaName, room, mobs]) => { builtinCache[`${area}/${room}`] = { area, room, areaName, mobs }; });
  return builtinCache;
}
function withBuiltin(store) {
  const base = builtinStore();
  const out = { ...base };
  Object.entries(store || {}).forEach(([key, row]) => {
    const built = base[key];
    const gone = row.gone || [];
    const all = built ? [...new Set([...built.mobs, ...(row.mobs || [])])] : (row.mobs || []);
    out[key] = { ...row, areaName: row.areaName || built?.areaName || '', mobs: gone.length ? all.filter(mob => !gone.includes(mob)) : all };
  });
  return out;
}

// 設定頁顯示與複製用：濾掉不是怪物的項目、沒怪的房間不列，依區域與房間排序
function rows(store) {
  return Object.values(store || {})
    .map(row => ({ ...row, mobs: (row.mobs || []).filter(isMob) }))
    .filter(row => row.mobs.length)
    .sort((a, b) => `${a.area}/${a.room}`.localeCompare(`${b.area}/${b.room}`));
}

// 蒐集到某隻怪（完整名稱「名稱(ID)」，不分大小寫、忽略多餘空白）的位置：[{ area, label, rooms }]，依區域代號排序；沒蒐集到回空陣列
function locate(store, name) {
  const normalize = globalThis.CatworldZapMobs?.normalizeName;
  if (!normalize) return [];
  const target = normalize(name);
  const byArea = new Map();
  rows(store).filter(row => row.mobs.some(mob => normalize(mob) === target)).forEach(row => {
    const entry = byArea.get(row.area) || { area: row.area, label: row.areaName || row.area, rooms: [] };
    entry.rooms.push(row.room);
    byArea.set(row.area, entry);
  });
  return [...byArea.values()];
}

// 位置文字：「武當派 2c、2e；終南山 c1」。同一區域最多列 perArea 間，其餘寫「…共 N 間」；沒蒐集到回空字串
function whereIs(store, name, perArea = 6) {
  return locate(store, name)
    .map(({ label, rooms }) => `${label} ${rooms.slice(0, perArea).join('、')}${rooms.length > perArea ? `…共 ${rooms.length} 間` : ''}`)
    .join('；');
}

// 在遊戲的地圖視窗直接標出房間（places 是 locate 的結果）：房間格加 inline 樣式（比遊戲樣式表優先）與記號屬性，
// 回傳標到幾間（該區域的地圖沒載入、找不到房間格就不計）。每次先清掉上一次的標記，同時只標一隻怪
const MARK_ATTR = 'data-catworld-mark';
function clearMarks(doc) {
  doc.querySelectorAll(`[${MARK_ATTR}]`).forEach(node => {
    node.style.removeProperty('background-color');
    node.style.removeProperty('color');
    node.removeAttribute(MARK_ATTR);
  });
}
function markRooms(doc, places) {
  clearMarks(doc);
  let count = 0;
  places.forEach(({ area, rooms }) => rooms.forEach(room => {
    const node = doc.getElementById(`m-${area}-${room}`);
    if (!node) return;
    node.style.setProperty('background-color', '#e5484d', 'important');
    node.style.setProperty('color', '#fff', 'important');
    node.setAttribute(MARK_ATTR, '');
    count++;
  }));
  return count;
}

// 可 ride 的格子（巡怪要整理或回家前先走過去，指令在不能 ride 的格子送不出去）：{ 區域: ["區域/房間"…] }，面板「可 ride」按鈕記錄。
// 讀回時只留文字、屬於那一區、不重複的鍵，空的區域拿掉
const RIDE_KEY = 'mapHuntRideRooms';
function normalizeRideRooms(raw) {
  const out = {};
  Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}).forEach(([area, list]) => {
    if (!Array.isArray(list)) return;
    const keys = [...new Set(list.filter(key => typeof key === 'string' && key.startsWith(`${area}/`) && key.length > area.length + 1))];
    if (keys.length) out[area] = keys;
  });
  return out;
}
// 這一格記過就拿掉、沒記過就加入；回 { store: 新的整份, added }
function toggleRideRoom(raw, key) {
  const store = normalizeRideRooms(raw);
  const area = key.slice(0, key.indexOf('/'));
  const list = store[area] || [];
  const added = !list.includes(key);
  const next = added ? [...list, key] : list.filter(item => item !== key);
  const out = { ...store };
  if (next.length) out[area] = next;
  else delete out[area];
  return { store: out, added };
}
// 地圖上用綠色內框標出（選怪用的是紅底，兩種標記可以在同一格）
const RIDE_ATTR = 'data-catworld-ride';
function markRideRooms(doc, keys) {
  doc.querySelectorAll(`[${RIDE_ATTR}]`).forEach(node => {
    node.style.removeProperty('box-shadow');
    node.removeAttribute(RIDE_ATTR);
  });
  keys.forEach(key => {
    const at = key.indexOf('/');
    const node = doc.getElementById(`m-${key.slice(0, at)}-${key.slice(at + 1)}`);
    if (!node) return;
    node.style.setProperty('box-shadow', 'inset 0 0 0 2px #2ea043', 'important');
    node.setAttribute(RIDE_ATTR, '');
  });
}

// 戶外格子（掃描、巡怪讀房間描述時記下的 mapOutdoor，見 scholar.js 的 isOutdoor）：地圖上用藍色虛線外框標出，
// 和可 ride 的綠色內框、選怪的紅底都能在同一格並存；記成室內或還沒記的格子不標
const OUTDOOR_ATTR = 'data-catworld-outdoor';
function markOutdoorRooms(doc, area, outdoor) {
  doc.querySelectorAll(`[${OUTDOOR_ATTR}]`).forEach(node => {
    node.style.removeProperty('outline');
    node.style.removeProperty('outline-offset');
    node.removeAttribute(OUTDOOR_ATTR);
  });
  Object.entries(outdoor && typeof outdoor === 'object' ? outdoor : {}).forEach(([key, row]) => {
    if (row?.outdoor !== true || !key.startsWith(`${area}/`)) return;
    const node = doc.getElementById(`m-${area}-${key.slice(area.length + 1)}`);
    if (!node) return;
    node.style.setProperty('outline', '1px dashed #4cc9f0', 'important');
    node.style.setProperty('outline-offset', '-1px', 'important');
    node.setAttribute(OUTDOOR_ATTR, '');
  });
}

// 巡怪、掃描進行中要暫停（content.js 注入）：這個觀察器等 SETTLE_MS 才看地圖捲到哪一間，巡怪走得快時會記錯房間；
// 巡怪自己走進房間看過 l 之後的記錄（visit）才準。暫停時看到的怪不記（也不留到之後）
let suspended = () => false;
const setSuspended = fn => { suspended = typeof fn === 'function' ? fn : () => false; };

globalThis.CatworldMapCollect = { setSuspended, setLocationSource, currentRoom, merge, visit, clearArea, withBuiltin, builtinStore, rows, isMob, locate, whereIs, markRooms, clearMarks, STORAGE_KEY, RIDE_KEY, normalizeRideRooms, toggleRideRoom };
const content = typeof document === 'undefined' ? null : document.getElementById('content');
if (!content || !globalThis.chrome?.storage?.local || !globalThis.CatworldZapMobs) return;

let pending = new Set();
let titles = 0; // 這一批（等 SETTLE_MS 期間）看到幾個房名行
let timer = null;
// 房名行（結尾 " -" 或 " --"，同 hunt-parse.js 的 ROOM_TITLE）：每進一間房遊戲先印一行
const ROOM_TITLES = /^[ \t]*[^\s※>][^\n]*?[ \t]-{1,2}[ \t\r]*$/gm;
async function flush() {
  const mobs = [...pending];
  const passed = titles;
  pending = new Set();
  titles = 0;
  timer = null;
  if (suspended()) return;
  // 等的這段時間走過不只一間（run、ride、巨集連走）：這批怪分不出是哪一間的，整批不記，寧可漏記也不記錯房間
  if (passed > 1) return;
  const spot = currentRoom(document);
  if (!spot || !mobs.length) return;
  try {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    const result = merge(data[STORAGE_KEY] || {}, spot, mobs, Date.now());
    if (result.changed) await chrome.storage.local.set({ [STORAGE_KEY]: result.store });
  } catch {
    // 擴充功能重新載入後留在頁面上的舊程式連不上儲存：不再收集，新程式會接手
    observer.disconnect();
  }
}
const observer = new MutationObserver(records => {
  const text = CatworldZapMobs.textFromAdded(records.flatMap(record => (record.type === 'characterData'
    ? [record.target.textContent || '']
    : Array.from(record.addedNodes, node => node.textContent || ''))));
  if (suspended()) return;
  const found = CatworldZapMobs.parseMobLines(text).filter(mob => isMob(mob.name));
  if (found.length || pending.size) titles += (text.match(ROOM_TITLES) || []).length;
  if (!found.length) return;
  found.forEach(mob => pending.add(mob.name));
  if (!timer) timer = setTimeout(flush, SETTLE_MS);
});
observer.observe(content, { subtree: true, childList: true, characterData: true });

// 地圖視窗標題列的「標記怪物」下拉選單：列出目前顯示的區域蒐集到的怪，選一隻就把它蒐集到的房間標紅，選第一項取消。
// 標題列是遊戲的拖曳把手（#map_header：cursor move、絕對定位、寬度整列），所以選單用絕對定位靠右，事件不傳給遊戲
// （否則按下去變成拖曳、click 會把游標搶回輸入框）。區域切換、遊戲重畫地圖、蒐集到新怪都靠定時重讀儲存處理，
// 每次都重新標一遍（重畫掉的標記會補回來）；這個區域沒蒐集到任何怪就把選單藏起來
const SELECT_ID = 'catworld-mark-select';
const MARK_TICK_MS = 1500;
let markedMob = '';
let lastSignature = '';
function ensureSelect(header) {
  let select = header.querySelector(`#${SELECT_ID}`);
  if (select) return select;
  select = document.createElement('select');
  select.id = SELECT_ID;
  select.title = '把這個區域蒐集到的怪標在地圖上';
  // 淺灰底深色字：遊戲視窗的文字色跟著色彩主題走、常常偏淺，沿用它在視窗底色上不夠清楚；colorScheme 讓展開的選項清單也是淺底深字
  Object.assign(select.style, {
    position: 'absolute', right: '4px', top: '5px', height: '22px', maxWidth: '45%', fontSize: '12px',
    background: '#d8d8d8', color: '#1a1a1a', fontFamily: 'inherit', border: '1px solid #888888', borderRadius: '0', colorScheme: 'light',
  });
  ['mousedown', 'click', 'keydown', 'keyup', 'keypress'].forEach(type => select.addEventListener(type, event => event.stopPropagation()));
  select.addEventListener('change', () => { markedMob = select.value; lastSignature = ''; refreshMarkUi(); });
  header.append(select);
  return select;
}
// 標題是置中的（區域名稱會變長變短），選單只佔「區域名稱右邊剩下的空間」，不蓋到標題；量不到（版面還沒算出來）退回標題列的 30%。
// 不去撐大地圖視窗：#map_anchor 是以 400 寬的視窗置中寫死的位置（left 186px），視窗寬度一變，目前房間就不在 anchor 下面了
function fitSelect(header, select) {
  const name = header.querySelector('[data-default-grid]');
  const bar = header.getBoundingClientRect();
  const room = name ? bar.right - name.getBoundingClientRect().right - 28 - 4 : 0;
  select.style.width = room > 40 ? `${Math.min(room, bar.width * 0.45)}px` : '30%';
}
async function refreshMarkUi() {
  const header = document.getElementById('map_header');
  if (!header) return;
  let store;
  let rides;
  let outdoor;
  try {
    const outdoorKey = globalThis.CatworldScholar?.OUTDOOR_KEY;
    const data = await chrome.storage.local.get([STORAGE_KEY, RIDE_KEY, ...(outdoorKey ? [outdoorKey] : [])]);
    store = withBuiltin(data[STORAGE_KEY]);
    rides = normalizeRideRooms(data[RIDE_KEY]);
    outdoor = outdoorKey ? data[outdoorKey] : null;
  } catch {
    clearInterval(markTimer);
    return;
  }
  const visible = document.querySelector('#map_wrapper > div[id^="m-"]:not(.invisible)');
  const area = visible ? visible.id.slice(2) : '';
  markRideRooms(document, rides[area] || []);
  markOutdoorRooms(document, area, outdoor);
  const mobs = [...new Set(rows(store).filter(row => row.area === area).flatMap(row => row.mobs))].sort((a, b) => a.localeCompare(b));
  const select = ensureSelect(header);
  select.style.display = mobs.length ? '' : 'none';
  fitSelect(header, select);
  if (!mobs.includes(markedMob)) markedMob = '';
  const signature = `${area}|${mobs.join('\n')}`;
  if (signature !== lastSignature) {
    lastSignature = signature;
    select.replaceChildren(...['', ...mobs].map(name => {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name || '標記怪物…';
      return option;
    }));
  }
  select.value = markedMob;
  if (markedMob) markRooms(document, locate(store, markedMob).filter(place => place.area === area));
  else clearMarks(document);
}
const markTimer = setInterval(refreshMarkUi, MARK_TICK_MS);
})();
