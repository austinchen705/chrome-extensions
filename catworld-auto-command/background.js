// content script 不能直接彈系統通知、也不能開分頁，由這裡代為處理
importScripts('chat-script-data.js', 'zap-mobs.js', 'zap-items.js', 'zap-riddles.js', 'shared-data.js', 'line-notify.js', 'game-urls.js', 'update-check.js', 'character-assets.js', 'skills-data.js', 'skill-moves.js');
// 面板上的 ⚙：按一下在新分頁開啟設定頁（popup.html 當成分頁開，?tab= 帶遊戲分頁的 id），再按一次關閉並切回遊戲分頁。
// 「遊戲分頁 → 設定分頁」的對應放在 storage.session，service worker 被收掉再醒來也還在
const settingsKey = gameTabId => `settingsTab:${gameTabId}`;

async function toggleSettings(gameTab) {
  const key = settingsKey(gameTab.id);
  const saved = (await chrome.storage.session.get(key))[key];
  // 設定分頁可能已經被使用者自己關掉了，這時要重新開，不是關閉
  const alive = saved !== undefined && await chrome.tabs.get(saved).then(() => true, () => false);
  if (alive) {
    await chrome.tabs.remove(saved);
    await chrome.storage.session.remove(key);
    await chrome.tabs.update(gameTab.id, { active: true });
    return;
  }
  const tab = await chrome.tabs.create({ url: chrome.runtime.getURL(`popup.html?tab=${gameTab.id}`) });
  await chrome.storage.session.set({ [key]: tab.id });
}

chrome.tabs.onRemoved.addListener(async removedId => {
  const all = await chrome.storage.session.get(null);
  const stale = Object.entries(all)
    .filter(([key, settingsTabId]) => key.startsWith('settingsTab:') && (settingsTabId === removedId || key === settingsKey(removedId)))
    .map(([key]) => key);
  if (stale.length) await chrome.storage.session.remove(stale);
});

// 手機通知（LINE）：憑證只在這裡從 storage.local 讀，不經過訊息；結果放 storage.session 給設定頁顯示，結果裡不含憑證
const LINE_KEY = 'lineNotify';
const LINE_RESULT_KEY = 'lineLastResult';

const saveLineResult = result => chrome.storage.session.set({ [LINE_RESULT_KEY]: result }).catch(() => {});

// 設定頁的「發送測試訊息」：不看總開關，結果標成「測試」
async function sendLine(text) {
  const saved = (await chrome.storage.local.get(LINE_KEY))[LINE_KEY] ?? {};
  const result = {
    ...await CatworldLineNotify.send({ fetchImpl: fetch, token: saved.token, userId: saved.userId, text, now: Date.now }),
    source: 'test',
  };
  await saveLineResult(result);
  return result;
}

// 警報推播：總開關沒開、憑證沒填就什麼都不做（不碰網路）；結果標成「警報」。
// 去重與每小時上限的紀錄放 storage.session（service worker 被暫停再喚醒仍有效，關掉瀏覽器歸零）。
// 讀紀錄、判斷、寫回要一則一則排隊做，否則兩則警報同時到時會各自讀到舊紀錄、都以為自己是第一則。
// 呼叫端要自己 .catch，失敗不能影響系統通知
const LINE_THROTTLE_KEY = 'lineThrottle';
let lineQueue = Promise.resolve();

const ALERT_NAME_MAX = 20; // 警報裡的角色名最多幾個字
function notifyLine(reason, category) {
  const run = async () => {
    const saved = (await chrome.storage.local.get(LINE_KEY))[LINE_KEY];
    const state = (await chrome.storage.session.get(LINE_THROTTLE_KEY))[LINE_THROTTLE_KEY];
    // 紀錄由模組透過 persist 存：請求送出前先存（worker 在請求途中被回收也記得）、失敗再還原、略過時存計數
    const { result } = await CatworldLineNotify.notifyAlert({
      fetchImpl: fetch, settings: saved, reason, category, now: Date.now, state,
      persist: next => chrome.storage.session.set({ [LINE_THROTTLE_KEY]: next }),
    });
    if (result) await saveLineResult(result);
  };
  const task = lineQueue.then(run, run);
  lineQueue = task.catch(() => {});
  return task;
}

// 驗證碼樣本收集：遊戲頁每一回合自動辨識的結果連同那張圖的 HTML（CAPTCHA_SAMPLE），送到設定頁填的 Google Apps Script 網址
// （chrome.storage.local.captchaSampleUrl；安裝時帶入作者的收集表 CAPTCHA_SAMPLE_DEFAULT_URL，見 onInstalled；空的就什麼都不做、不碰網路）。
// 版本在這裡補上；最近一次結果放 storage.session 給設定頁看。
// 失敗不重試、不影響任何流程；呼叫端要自己 .catch
const CAPTCHA_SAMPLE_URL_KEY = 'captchaSampleUrl';
const CAPTCHA_SAMPLE_DEFAULT_URL = 'https://script.google.com/macros/s/AKfycby1DYGCKM1Wyhq7TKLAS2iQo1owOSbNDJz9qk3DS7BPqwPQbDHOouh9Yb0j60koMWRa/exec';
const CAPTCHA_SAMPLE_RESULT_KEY = 'captchaSampleLastResult';
const CAPTCHA_SAMPLE_TIMEOUT_MS = 15000;

async function uploadCaptchaSample(sample) {
  const url = String((await chrome.storage.local.get(CAPTCHA_SAMPLE_URL_KEY))[CAPTCHA_SAMPLE_URL_KEY] ?? '').trim();
  if (!url) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CAPTCHA_SAMPLE_TIMEOUT_MS);
  const result = { at: Date.now(), outcome: sample?.outcome ?? '', ok: false, status: 0, reason: '' };
  try {
    const response = await fetch(url, {
      method: 'POST',
      // text/plain：Apps Script 一樣從 e.postData.contents 拿到內容，而且不會觸發 CORS 預檢（Apps Script 不回應預檢）
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ ...sample, version: chrome.runtime.getManifest().version }),
      signal: controller.signal,
    });
    result.ok = response.ok;
    result.status = response.status;
    if (!response.ok) result.reason = `HTTP ${response.status}`;
  } catch (error) {
    result.reason = error?.name === 'AbortError' ? `逾時（${CAPTCHA_SAMPLE_TIMEOUT_MS / 1000} 秒）` : String(error?.message ?? error);
  } finally {
    clearTimeout(timer);
  }
  await chrome.storage.session.set({ [CAPTCHA_SAMPLE_RESULT_KEY]: result });
}

// ---- 額外的遊戲網址（臨時加進來的網站，例如 ngrok）----
// 清單在 chrome.storage.local.extraGameUrls（設定頁管理）。manifest 的 content script 只認遊戲網站，所以其他網站要用動態註冊：
// 註冊的是和 manifest 同一份 js 與 css，只註冊使用者已經授權（optional host permission）的網站。
// 動態註冊的 content script 在擴充功能更新時會被清掉，所以載入、安裝／更新、清單改變、授權改變時都重新同步；
// 同步一個接一個排隊做，連續觸發時不會交錯，最後的結果一定對應最後的清單。已經開著的分頁要重新整理才會有面板。
const EXTRA_SITES_ID = 'extra-game-sites';
async function syncExtraGameSites() {
  const { extraGameUrls } = await chrome.storage.local.get('extraGameUrls');
  const allowed = [];
  for (const pattern of CatworldGameUrls.extraPatterns(extraGameUrls)) {
    if (await chrome.permissions.contains({ origins: [pattern] })) allowed.push(pattern);
  }
  const manifestScripts = chrome.runtime.getManifest().content_scripts;
  // 一個一個移除：其中一個本來就不在（例如舊版只註冊過第一個）時，一次移除多個會整批失敗
  for (const id of [EXTRA_SITES_ID, ...manifestScripts.slice(1).map((entry, index) => `${EXTRA_SITES_ID}-main${index}`)]) {
    try {
      await chrome.scripting.unregisterContentScripts({ ids: [id] });
    } catch {
      // 本來就沒有註冊
    }
  }
  if (!allowed.length) return;
  const [declared, ...tapped] = manifestScripts;
  // 第二筆以後是 MAIN world 的（gmcp-tap.js），額外網址也要有，不然那邊的 GMCP 紀錄是空的
  const mainScripts = tapped.map((entry, index) => ({ id: `${EXTRA_SITES_ID}-main${index}`, matches: allowed, js: entry.js, runAt: entry.run_at, world: entry.world, persistAcrossSessions: true }));
  await chrome.scripting.registerContentScripts([{ id: EXTRA_SITES_ID, matches: allowed, js: declared.js, css: declared.css, runAt: declared.run_at, persistAcrossSessions: true }, ...mainScripts]);
}
let extraSitesQueue = Promise.resolve();
const queueExtraSitesSync = () => {
  extraSitesQueue = extraSitesQueue.then(syncExtraGameSites).catch(error => console.error('[catworld] 額外的遊戲網址同步失敗', error));
};
queueExtraSitesSync();
chrome.runtime.onInstalled.addListener(queueExtraSitesSync);
chrome.permissions.onAdded.addListener(queueExtraSitesSync);
chrome.permissions.onRemoved.addListener(queueExtraSitesSync);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.extraGameUrls) queueExtraSitesSync();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // 設定頁的測試訊息：設定頁是開成分頁的（sender.tab 有值），所以看訊息是不是來自擴充功能自己的頁面（content script 的 sender.url 是遊戲網址）；
  // 要在下面「沒有 sender.tab 就略過」的檢查之前處理
  if (message?.type === 'LINE_TEST' && sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL(''))) {
    // 讀儲存失敗也要回應：沒回應的話設定頁會一直等
    sendLine('【CatWorld】這是一則測試訊息').catch(error => ({ at: Date.now(), ok: false, status: 0, reason: String(error?.name ?? 'Error') })).then(sendResponse);
    return true;
  }
  if (!sender.tab) return;
  if (message.type === 'TOGGLE_SETTINGS') {
    toggleSettings(sender.tab);
    return;
  }
  if (message.type === 'CAPTCHA_SAMPLE') {
    uploadCaptchaSample(message.sample).catch(() => {});
    return;
  }
  if (message.type !== 'ALERT') return;
  // 手機通知（LINE）：所有警報都走這個出口。notifyLine 是非同步、不會同步丟錯，先啟動它，
  // 系統通知若同步丟錯（圖示、權限問題）手機通知也不會跟著丟；LINE 失敗也不能影響系統通知
  // 哪個帳號的警報：遊戲頁送來的角色名（分頁標題「角色名 - …」），手機通知寫在原因前面（去重也就分帳號），系統通知寫在標題；讀不到就不寫
  const who = typeof message.character === 'string' ? message.character.trim().slice(0, ALERT_NAME_MAX) : '';
  const category = typeof message.category === 'string' ? message.category : '';
  notifyLine(who ? `${who}：${message.reason}` : message.reason, category).catch(() => {});
  // 系統通知的標題：沒給 heading 就是「已停止」（驗證碼、看門狗、規則停用）；書生的通知會給「六脈神劍」
  const heading = typeof message.heading === 'string' && message.heading.trim() ? message.heading.trim().slice(0, 20) : '已停止';
  chrome.notifications.create(`catworld-${sender.tab.id}-${sender.tab.windowId}`, {
    type: 'basic',
    iconUrl: 'icon.png',
    title: `CatWorld ${heading}${who ? `（${who}）` : ''}`,
    message: message.reason,
    priority: 2,
    requireInteraction: true,
    // 警報響鈴中（提示音只有按「確認」才停）：通知上也放一顆確認，不用回到遊戲分頁
    ...(message.confirmable ? { buttons: [{ title: '確認（停止提示音）' }] } : {})
  });
});

chrome.notifications.onButtonClicked.addListener((id, buttonIndex) => {
  if (buttonIndex !== 0) return;
  const [, tabId] = id.split('-').map(Number);
  chrome.tabs.sendMessage(tabId, { type: 'CONFIRM_ALERT' }).catch(() => {});
  chrome.notifications.clear(id);
});

chrome.notifications.onClicked.addListener(id => {
  const [, tabId, windowId] = id.split('-').map(Number);
  chrome.tabs.update(tabId, { active: true });
  chrome.windows.update(windowId, { focused: true });
  chrome.notifications.clear(id);
});

// 怪物、無名物品與解謎資料（約 1.3MB）只在第一次被問到時才載入並留在記憶體，不隨每個遊戲分頁載入；載入失敗不快取，下次再試
let zapDataPromise = null;
function loadZapData() {
  zapDataPromise ??= fetch(chrome.runtime.getURL('zap-data.json'))
    .then(response => response.json())
    .catch(error => {
      zapDataPromise = null;
      throw error;
    });
  return zapDataPromise;
}

// 共用資料：設定頁貼的 Google 試算表連結（sharedSources：{ mob, riddle, chat }，缺哪個就是沒填）抓下來的共用層放在 sharedCache（存本機），各分頁各自快取。
// 一小時內不重抓；抓失敗就保留舊的並記下原因，幾分鐘內不再試（不然離線時每次查詢都要等逾時）；連結改了就丟掉舊快取。
// 怪物查詢的回覆在這裡套上共用路線，面板（content script）完全不碰共用層，只顯示回覆裡的 shared 標記；解謎的共用步驟由 ZAP_RIDDLE_SHARED 另外給
const SHARED_SOURCES_KEY = 'sharedSources';
const SHARED_CACHE_KEY = 'sharedCache';
const SHARED_FRESH_MS = 60 * 60 * 1000;
const SHARED_RETRY_MS = 5 * 60 * 1000;
const SHARED_TIMEOUT_MS = 15000;
// layers 是快取裡存共用層的欄位名稱（第一個是主要的）：怪物路線分頁有路線（routes）、共用表新增的怪（mobs）與修正內建怪強度（fixes）
// zap：解析時要不要怪物與解謎資料（劇本不要，所以資料載入失敗不會牽連它）；enabled：這個分頁現在要不要抓（storage 讀到的 zapFeatures 與 chatScript）
const zapFeaturesOn = stored => stored.zapFeatures?.mobs === true || stored.zapFeatures?.riddles === true;
const SHARED_SHEETS = {
  mob: { layers: ['routes', 'mobs', 'fixes'], zap: true, enabled: zapFeaturesOn, build: (csv, data) => CatworldSharedData.buildMobRoutes(csv, data.mobs ?? []) },
  riddle: { layers: ['steps'], zap: true, enabled: zapFeaturesOn, build: (csv, data) => CatworldSharedData.buildRiddleSteps(csv, data.riddles ?? [], data.pages ?? {}) },
  chat: { layers: ['scripts'], zap: false, enabled: stored => stored.chatScript?.enabled === true, build: csv => CatworldSharedData.buildChatScripts(csv, Date.now()) },
};
let sharedInflight = null;

async function fetchSharedCsv(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SHARED_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

// 抓一個分頁，回新的快取項目（成功或失敗都回；失敗保留同一個連結的舊資料並記下原因）
async function fetchSheet(kind, url, entry, now) {
  const { layers, build, zap } = SHARED_SHEETS[kind];
  const fail = reason => ({ url, at: null, ...Object.fromEntries(layers.map(layer => [layer, {}])), report: null, ...entry, error: { at: now, reason } });
  const checked = CatworldSharedData.checkUrl(url);
  if (!checked.ok) return fail(checked.error);
  try {
    const built = build(await fetchSharedCsv(url), zap ? await loadZapData() : {});
    return built.ok ? { url, at: now, ...Object.fromEntries(layers.map(layer => [layer, built[layer]])), report: built.report } : fail(built.error);
  } catch (error) {
    return fail(error.name === 'AbortError' ? `逾時（${SHARED_TIMEOUT_MS / 1000} 秒）` : error.message);
  }
}

async function refreshShared(force) {
  const stored = await chrome.storage.local.get([SHARED_SOURCES_KEY, SHARED_CACHE_KEY, 'zapFeatures', 'chatScript']);
  const cache = { ...stored[SHARED_CACHE_KEY] };
  const now = Date.now();
  let changed = false;
  for (const kind of Object.keys(SHARED_SHEETS)) {
    if (!SHARED_SHEETS[kind].enabled(stored)) continue;
    const url = String(stored[SHARED_SOURCES_KEY]?.[kind] ?? '').trim();
    if (!url) {
      if (cache[kind]) {
        delete cache[kind];
        changed = true;
      }
      continue;
    }
    const entry = cache[kind]?.url === url ? cache[kind] : null;
    const fresh = entry?.at && now - entry.at < SHARED_FRESH_MS;
    const backingOff = entry?.error && now - entry.error.at < SHARED_RETRY_MS;
    if (!force && (fresh || backingOff)) continue;
    cache[kind] = await fetchSheet(kind, url, entry, now);
    changed = true;
  }
  if (changed) await chrome.storage.local.set({ [SHARED_CACHE_KEY]: cache });
  return cache;
}

// 同時有多個請求時共用同一次抓取；但「立即更新」（force）不能被一個可能直接用快取返回的進行中請求吞掉，要等它結束後再抓一次
function refreshSharedOnce(force) {
  const run = () => {
    const task = refreshShared(force).finally(() => { if (sharedInflight === task) sharedInflight = null; });
    sharedInflight = task;
    return task;
  };
  if (!sharedInflight) return run();
  return force ? sharedInflight.catch(() => {}).then(run) : sharedInflight;
}

// 儲存或網路出任何問題都不能弄壞內建資料的查詢：回空的共用層
const sharedLayer = kind => refreshSharedOnce(false).then(cache => cache[kind]?.[SHARED_SHEETS[kind].layers[0]] ?? {}, () => ({}));
// 怪物查詢要的共用資料：路線、共用表新增的怪與修正強度（舊快取沒有 mobs、fixes 欄位時當作沒有）
const NO_SHARED_MOBS = Object.freeze({ routes: {}, mobs: {}, fixes: {} });
const sharedMobData = () => refreshSharedOnce(false).then(cache => ({ routes: cache.mob?.routes ?? {}, mobs: cache.mob?.mobs ?? {}, fixes: cache.mob?.fixes ?? {} }), () => NO_SHARED_MOBS);

// 安裝或更新時，共用表連結與樣本收集網址「從來沒有設定過」（儲存裡沒有這個欄位）才帶入預設的；清空過（存了空字串）或自己填過的一律不動。
// 劇本分頁的連結是後來才加的：已經有 sharedSources 的人沒有 chat 這個鍵就是從來沒設定過，只補這一個鍵（怪物與解謎的連結不動）
chrome.runtime.onInstalled?.addListener(async () => {
  const { sharedSources, captchaSampleUrl } = await chrome.storage.local.get([SHARED_SOURCES_KEY, CAPTCHA_SAMPLE_URL_KEY]);
  const defaults = {};
  if (sharedSources === undefined) defaults[SHARED_SOURCES_KEY] = { ...CatworldSharedData.DEFAULT_SOURCES };
  else if (sharedSources && typeof sharedSources === 'object' && sharedSources.chat === undefined) defaults[SHARED_SOURCES_KEY] = { ...sharedSources, chat: CatworldSharedData.DEFAULT_SOURCES.chat };
  if (captchaSampleUrl === undefined) defaults[CAPTCHA_SAMPLE_URL_KEY] = CAPTCHA_SAMPLE_DEFAULT_URL;
  if (Object.keys(defaults).length) await chrome.storage.local.set(defaults);
});

// 新版本提示（update-check.js）：每天去 GitHub 讀一次最新的 manifest.json，結果存在 chrome.storage.local.updateCheck，設定頁顯示；
// 排程用 chrome.alarms（service worker 會被回收，setTimeout 不可靠）；沒有 alarms（測試用的假 chrome）就整個不啟用，也不會在載入時碰網路
const UPDATE_ALARM = 'update-check';
const UPDATE_TIMEOUT_MS = 15000;
let updateCheckRunning = null;
function checkForUpdate({ manual = false } = {}) {
  if (updateCheckRunning) return updateCheckRunning;
  updateCheckRunning = (async () => {
    const key = CatworldUpdateCheck.KEY;
    const now = Date.now();
    const previous = (await chrome.storage.local.get(key))[key] ?? {};
    let next;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPDATE_TIMEOUT_MS);
    try {
      const response = await fetch(CatworldUpdateCheck.MANIFEST_URL, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const latest = CatworldUpdateCheck.parseVersion(await response.text());
      if (!latest) throw new Error('讀不到版本號');
      next = { checkedAt: now, latest };
    } catch (error) {
      next = { ...previous, error: { at: now, message: error?.name === 'AbortError' ? '逾時' : String(error?.message || error), manual } };
    } finally {
      clearTimeout(timer);
    }
    await chrome.storage.local.set({ [key]: next });
    return next;
  })().finally(() => { updateCheckRunning = null; });
  return updateCheckRunning;
}
async function maybeCheckForUpdate() {
  const key = CatworldUpdateCheck.KEY;
  const state = (await chrome.storage.local.get(key))[key];
  if (CatworldUpdateCheck.shouldCheck(state, Date.now())) await checkForUpdate();
}
if (chrome.alarms) {
  // 同名的 alarm 重新建立會重算週期，每次 service worker 醒來都建的話永遠等不到，所以沒有才建
  chrome.alarms.get(UPDATE_ALARM).then(alarm => {
    if (!alarm) chrome.alarms.create(UPDATE_ALARM, { periodInMinutes: 24 * 60 });
  }).catch(() => {});
  chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === UPDATE_ALARM) maybeCheckForUpdate().catch(() => {}); });
  maybeCheckForUpdate().catch(() => {});
}

// 角色動畫的圖（character-assets.js）：動畫開關從關變開時，從 GitHub 的 catworld-assets 分支下載清單裡的全部圖，驗過 sha256 才存。
// 本機 assets/ 有的圖（開發模式）不下載；探測在這裡做，遊戲頁拿結果就好，不自己 fetch 本機網址（缺檔會在一般玩家的 console 留 ERR_FILE_NOT_FOUND）
async function probeLocalCharacterAssets() {
  const found = [];
  for (const name of CatworldCharacterAssets.NAMES) {
    try {
      const response = await fetch(chrome.runtime.getURL(`assets/${name}.png`));
      if (response.ok) found.push(name);
    } catch {
      // 沒有這個檔：不是開發模式，之後走下載
    }
  }
  return found;
}
async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
function toDataUrl(buffer, file) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const type = /.png$/i.test(file) ? 'image/png' : 'image/webp';
  return `data:${type};base64,${btoa(binary)}`;
}
let characterAssetsRunning = null;
// 索引 characterAssets = { files, checkedAt, error: { at, message }, downloading: { done, total, at } }：
// checkedAt 與 error 的形狀和 updateCheck 一樣，節流直接用 CatworldUpdateCheck.shouldCheck；downloading 只在下載中存在，每存一張圖就更新一次進度
function downloadCharacterAssets() {
  if (characterAssetsRunning) return characterAssetsRunning;
  characterAssetsRunning = (async () => {
    const assets = CatworldCharacterAssets;
    const previous = (await chrome.storage.local.get(assets.INDEX_KEY))[assets.INDEX_KEY] ?? {};
    const state = { files: { ...previous.files } };
    if (previous.checkedAt !== undefined) state.checkedAt = previous.checkedAt;
    const save = (extra = {}) => chrome.storage.local.set({ [assets.INDEX_KEY]: state, ...extra });
    let failure = null;
    try {
      const local = new Set(await probeLocalCharacterAssets());
      const response = await fetch(assets.MANIFEST_URL, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const manifest = assets.parseManifest(await response.json());
      if (!manifest) throw new Error('清單格式不對');
      // 清單已經沒有的圖從 storage 刪掉；只補缺的或 sha256 和清單不同的
      const removed = Object.keys(state.files).filter(name => !(name in manifest));
      for (const name of removed) delete state.files[name];
      if (removed.length) await chrome.storage.local.remove(removed.map(assets.imageKey));
      const todo = Object.entries(manifest).filter(([name, entry]) => !local.has(name) && state.files[name]?.sha256 !== entry.sha256);
      if (todo.length) {
        state.downloading = { done: 0, total: todo.length, at: Date.now() };
        await save();
      }
      let done = 0;
      for (const [name, entry] of todo) {
        // 一張失敗不影響其他張：已成功的照存，最後把第一個錯誤記進索引
        try {
          // 檔案內容和清單的 sha256 不符（raw.githubusercontent 有快取，剛發布時清單與檔可能不一致）就當失敗，不存
          const file = await fetch(assets.BASE_URL + entry.file, { cache: 'no-store' });
          if (!file.ok) throw new Error(`${entry.file} HTTP ${file.status}`);
          const buffer = await file.arrayBuffer();
          if (await sha256Hex(buffer) !== entry.sha256) throw new Error(`${entry.file} sha256 不符`);
          state.files[name] = { sha256: entry.sha256, size: buffer.byteLength };
          state.downloading = { ...state.downloading, done: ++done };
          // 圖與索引同一次寫入，進度和內容不會對不上
          await save({ [assets.imageKey(name)]: toDataUrl(buffer, entry.file) });
        } catch (error) {
          failure ??= error;
        }
      }
    } catch (error) {
      failure = error;
    }
    delete state.downloading;
    if (failure) state.error = { at: Date.now(), message: failure.message };
    else state.checkedAt = Date.now();
    await save();
  })().finally(() => { characterAssetsRunning = null; });
  return characterAssetsRunning;
}
// 遊戲頁載入時問要不要檢查：一天一次、失敗一小時內不重試（shouldCheck）；已下載的檔不齊、或索引停在下載中但這個 worker 沒有進行中的下載（service worker 被終止過）時不受節流
async function checkCharacterAssets() {
  const assets = CatworldCharacterAssets;
  if ((await chrome.storage.local.get('characterAnimationEnabled')).characterAnimationEnabled !== true) return;
  if (characterAssetsRunning) return;
  const index = (await chrome.storage.local.get(assets.INDEX_KEY))[assets.INDEX_KEY] ?? {};
  const local = await probeLocalCharacterAssets();
  const incomplete = assets.NAMES.some(name => !local.includes(name) && !index.files?.[name]);
  if (incomplete || index.downloading || CatworldUpdateCheck.shouldCheck(index, Date.now())) await downloadCharacterAssets();
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.characterAnimationEnabled?.newValue === true && changes.characterAnimationEnabled.oldValue !== true) downloadCharacterAssets().catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // 遊戲頁問哪些角色圖在本機 assets/ 裡（開發模式）；只接受擴充功能自己的 content script
  if (message?.type === CatworldCharacterAssets.PROBE_MESSAGE && sender.id === chrome.runtime.id) {
    probeLocalCharacterAssets().then(local => sendResponse({ ok: true, local }), () => sendResponse({ ok: false, local: [] }));
    return true;
  }
  if (message?.type === CatworldCharacterAssets.CHECK_MESSAGE && sender.id === chrome.runtime.id) {
    checkCharacterAssets().then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  // 設定頁的「立即檢查」新版本：只接受擴充功能自己的頁面
  if (message?.type === 'UPDATE_CHECK' && sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL(''))) {
    checkForUpdate({ manual: true }).then(state => sendResponse({ ok: true, state }), error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  // 設定頁的「立即更新」：只接受擴充功能自己的頁面（和 LINE_TEST 一樣看 sender.id 與 sender.url）
  if (message?.type === 'SHARED_REFRESH' && sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL(''))) {
    refreshSharedOnce(true).then(cache => sendResponse({ ok: true, cache }), error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  // 悟招圖：整塊悟招訊息的文字，比對出是哪一招（比不到唯一一招就回 found: null）
  if (message?.type === 'MOVE_FIND' && typeof message.text === 'string') {
    const quoted = Array.isArray(message.quoted) ? message.quoted.filter(item => typeof item === 'string').slice(0, 20) : [];
    sendResponse({ ok: true, found: CatworldSkillMoves.findMoveIn(SKILLS_DATA, message.text.slice(0, 2000), quoted) });
    return;
  }
  // 招式列表：只回被問到的武功（資料在 skills-data.js，不隨每個遊戲分頁載入）
  if (message?.type === 'SKILL_MOVES' && Array.isArray(message.names)) {
    sendResponse({ ok: true, skills: CatworldSkillMoves.lookup(SKILLS_DATA, message.names.filter(name => typeof name === 'string')) });
    return;
  }
  // 劇本對話：回遊戲頁可用的劇本（共用的在前、內建的補在後面；共用層讀不到時只有內建的）
  if (message?.type === 'CHAT_SCRIPTS') {
    sharedLayer('chat').then(shared => sendResponse({ ok: true, scripts: CatworldSharedData.pickChatScripts(shared, CatworldChatScriptData.scripts, Date.now()) }));
    return true;
  }
  if (!String(message?.type).startsWith('ZAP_')) return;
  if (message.type === 'ZAP_RIDDLE_SHARED') {
    sharedLayer('riddle').then(steps => sendResponse({ ok: true, steps }));
    return true;
  }
  const withShared = message.type === 'ZAP_LOOKUP' || message.type === 'ZAP_SUITABLE';
  Promise.all([loadZapData(), withShared ? sharedMobData() : NO_SHARED_MOBS])
    .then(([data, shared]) => sendResponse(
      // 先把共用表新增的怪併進怪物表再算（清單、分級、出現提示都用併好的），最後疊上共用路線
      CatworldSharedData.overlayReply(CatworldZapMobs.handleMessage(CatworldSharedData.applySharedMobs(data.mobs ?? [], shared.mobs, shared.fixes), message, data.routes ?? [], data.routeAliases ?? {}), shared.routes)
        ?? CatworldZapItems.handleMessage(data.items ?? [], message)
        ?? CatworldZapRiddles.handleMessage(data, message)
        ?? { ok: false, error: '未知的查詢' }))
    .catch(error => sendResponse({ ok: false, error: error.message }));
  return true;
});
