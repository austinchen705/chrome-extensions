(() => {
if (globalThis.__catworldAutoCommandInstalled) return;
globalThis.__catworldAutoCommandInstalled = true;
let running = false;
// 隨機指令獨立於定時（固定指令）：各自開始、停止
let randomRunning = false;
// idle（全域暫停）：idleState 是 { phase: 'idling' | 'working', at, timer }，idlePaused 在 idle 中為 true；
// idle 中定時、隨機、兩組觸發都不送指令，結束後自動繼續
let idleState = null;
let idlePaused = false;
let idleSettings = null;
let queueTimer = null;
let randomTimer = null;
const queue = [];
let lastSentAt = 0;
let lastSentChat = false; // 上一個從佇列送出的是不是聊天指令
let stopReason = '';
// 固定指令每一項各自循環：{ item, timer, at }，at 是下一次送出的時間
let fixedRuns = [];
let nextRandomAt = null;
let nextRandomCommand = null;
// 狀態觸發與定時循環各有獨立開關；看門狗、送出佇列、關鍵字在任一個開著時都要作用；驗證碼偵測與自動辨識閒置時也作用
// 觸發有兩組（戰鬥、練功），各有自己的規則、開關、引擎與計時器，功能完全一樣
const triggerGroups = Object.fromEntries(CatworldTriggerEngine.GROUPS.map(({ id, name }) =>
  [id, { id, name, on: false, timer: null, engine: null, config: null, note: '' }]));
const groupList = Object.values(triggerGroups);
const anyTriggerOn = () => groupList.some(group => group.on);
// 遊戲巨集（含 @等待）正在執行的清單；執行中算「在跑」，驗證碼偵測與看門狗才會作用
const macroRuns = new Set();
let macroNote = null;
// 地圖巡怪（map-hunt.js）：在 startMacro 之後建立；執行中算 active()
let hunt = null;
let appraise = null; // 去鑑定引擎（appraise-trip.js）：從 waiter 走到衰老頭鑑定無名物品再走回來
let equipmentUI = null; // 「裝備」列：送出的指令要通知它（登入或換裝後自動讀取穿著）
let map3d = null; // 3D 地圖（map-3d-ui.js）：retire 時要還原遊戲的地圖視窗
// 設定頁開在背景分頁時自己的每秒更新會被 Chrome 降頻，所以任何功能開始或停止（面板、置頂面板裡按的也算）就主動通知它
let panelHost = null;
// 擴充功能重新載入後留在頁面上的舊程式（chrome.runtime.id 失效）：停掉所有計時器與送出、拿掉面板與置頂視窗，
// 不然它會繼續送指令、留著一個不同步的面板，設定頁備援注入的新程式也會和它重複送
let retired = false;
function retire() {
  if (retired) return;
  retired = true;
  running = false;
  randomRunning = false;
  cancelIdle({ resume: false });
  clearTimers();
  groupList.forEach(group => stopTriggers(group, ''));
  hunt?.stop('');
  appraise?.stop('');
  if (manualRecord) clearInterval(manualRecord.timer);
  manualRecord = null;
  cancelMacros();
  cancelChatReplies();
  cancelScript();
  queue.length = 0;
  if (watchdogTimer) clearTimeout(watchdogTimer);
  cancelReward();
  captchaObserver.disconnect();
  presenceObserver?.disconnect();
  cancelPresenceAttempt();
  stopRepeatBeep();
  try {
    globalThis.documentPictureInPicture?.window?.close();
  } catch {
    // 沒有置頂視窗
  }
  panelHost?.remove();
  characterAnimation?.destroy();
  map3d?.destroy();
}
let lastStateKey = null;
function notifyStateChanged() {
  try {
    chrome.runtime.sendMessage({ type: 'STATE_CHANGED' }).catch(() => {});
  } catch {
    // 擴充功能剛重新載入，這個頁面的連線已失效
  }
}
// 左下角的 #uptime（遊戲的計時器每秒更新並跟伺服器對時）：一般模式（class H7）顯示開機時間的「分:秒」（除以一小時的餘數），
// 倒數模式（H1）顯示距下一個 15 分鐘整點的倒數；兩種都換算成「距上一個 15 分鐘整點過了幾毫秒」（只看得到整秒，取整秒，所以估計只會晚、不會早）。
// 讀不到（沒有元素、還沒對時而是空的、class 不是這兩種、格式不對）回 null，呼叫端退回送 time
function readUptimePhase() {
  const element = document.getElementById('uptime');
  const match = /^(\d{2}):(\d{2})$/.exec((element?.textContent || '').trim());
  if (!match) return null;
  const countdown = element.classList.contains('H1');
  if (!countdown && !element.classList.contains('H7')) return null;
  const seconds = Number(match[1]) * 60 + Number(match[2]);
  return ((countdown ? 900 - seconds : seconds) % 900 + 900) % 900 * 1000;
}
function active() { return running || randomRunning || anyTriggerOn() || macroRuns.size > 0 || (hunt?.on() ?? false) || (appraise?.on() ?? false); }

// 在線獎勵：看到「在線獎勵： N分鐘後可領取」（自己打 sc 的輸出）就排一個 N+1 分鐘後的計時，已經排著的就不再排；時間到先下 sc，隔 REWARD_AFTER_SC_MS 的隨機時間才下 reward。
// 閒置時也作用（不走送出佇列，佇列只在 active() 時送）；開關是設定頁的 autoReward（缺值＝開）。
// 送不出去（驗證碼辨識中、因驗證停止）隔 REWARD_RETRY_MS 再試，最多 REWARD_TRIES 次，之後放棄；等的期間（含 sc 之後等 reward 的那段）rewardTimer 一直有值，所以再打 sc 也不會重複排
const REWARD_PATTERN = /在線獎勵[：:]\s*(\d+)\s*分鐘後可領取/;
const REWARD_RETRY_MS = 10000;
const REWARD_TRIES = 3;
const REWARD_AFTER_SC_MS = [5000, 10000]; // 時間到先下 sc，隔這個範圍的隨機時間才下 reward
// 巡怪在跑時自動領獎（sc、reward）暫停：到點發現巡怪還開著，每 REWARD_HUNT_RECHECK_MS 再看一次（不算重試次數），巡怪停了才送
const REWARD_HUNT_RECHECK_MS = 5000;
// 巡怪或去鑑定在跑：自動領獎、面板忙碌判斷都要讓路
const huntRunning = () => (hunt?.on() ?? false) || (appraise?.on() ?? false);
let autoReward = true;
let rewardTimer = null;
// 面板「獎勵」那一行的資料：at＝預定送出的時間，retry＝正在第幾次重試（兩者都沒有就不顯示）
let rewardView = null;
function cancelReward() {
  clearTimeout(scTimer);
  scTimer = null;
  clearTimeout(rewardTimer);
  rewardTimer = null;
  rewardView = null;
}
function watchReward(text) {
  if (!autoReward || rewardTimer) return;
  const match = REWARD_PATTERN.exec(text);
  if (!match) return;
  const wait = (Number(match[1]) + 1) * 60 * 1000;
  rewardTimer = setTimeout(() => rewardDue(1), wait);
  rewardView = { at: Date.now() + wait };
  renderPanel();
}
// 倒數到了：先下 sc，隨機 REWARD_AFTER_SC_MS 後才下 reward（sc 的回應若還寫著幾分鐘，因為 rewardTimer 有值，不會再排第二個）；sc 送不出去的重試規則和 reward 一樣
function rewardDue(attempt) {
  rewardTimer = null;
  rewardView = null;
  if (retired) return;
  if (huntRunning()) {
    rewardTimer = setTimeout(() => rewardDue(attempt), REWARD_HUNT_RECHECK_MS);
    rewardView = { huntWait: true };
    renderPanel();
    return;
  }
  const result = sendCommand('sc');
  if (result.ok) {
    lastScAt = Date.now();
    const gap = Math.round(REWARD_AFTER_SC_MS[0] + (REWARD_AFTER_SC_MS[1] - REWARD_AFTER_SC_MS[0]) * Math.random());
    rewardTimer = setTimeout(() => sendReward(1), gap);
    rewardView = { at: Date.now() + gap };
  } else if (attempt >= REWARD_TRIES) {
    console.info('[catworld] 在線獎勵：sc 送不出去，放棄', result.error);
  } else {
    rewardTimer = setTimeout(() => rewardDue(attempt + 1), REWARD_RETRY_MS);
    rewardView = { retry: attempt + 1 };
  }
  renderPanel();
}
function sendReward(attempt) {
  rewardTimer = null;
  rewardView = null;
  if (retired) return;
  if (huntRunning()) {
    rewardTimer = setTimeout(() => sendReward(attempt), REWARD_HUNT_RECHECK_MS);
    rewardView = { huntWait: true };
    renderPanel();
    return;
  }
  const result = sendCommand('reward');
  if (result.ok) scheduleSc(SC_AFTER_REWARD_MS);
  if (!result.ok) {
    if (attempt >= REWARD_TRIES) console.info('[catworld] 在線獎勵：reward 送不出去，放棄', result.error);
    else {
      rewardTimer = setTimeout(() => sendReward(attempt + 1), REWARD_RETRY_MS);
      rewardView = { retry: attempt + 1 };
    }
  }
  renderPanel();
}
// 自動下 sc 取得下一次獎勵倒數（不是人觸發）：領完獎（送出 reward）後等 SC_AFTER_REWARD_MS，驗證碼還在處理就每 SC_RECHECK_MS 再看一次（最多 SC_MAX_TRIES 次）；
// 開始定時或隨機時若還沒有倒數也下一次。只在「在線獎勵自動領取」開著時；SC_MIN_GAP_MS 內不重複下，已經有倒數排程就不下
const SC_AFTER_REWARD_MS = 20000;
const SC_RECHECK_MS = 10000;
const SC_MAX_TRIES = 12;
const SC_MIN_GAP_MS = 30000;
let scTimer = null;
let lastScAt = -Infinity;
function scheduleSc(delay, tries = 0) {
  clearTimeout(scTimer);
  scTimer = setTimeout(() => {
    scTimer = null;
    if (retired || !autoReward) return;
    if (huntRunning()) { scheduleSc(REWARD_HUNT_RECHECK_MS, tries); return; }
    if (captcha || checkCaptcha()) {
      if (tries < SC_MAX_TRIES) scheduleSc(SC_RECHECK_MS, tries + 1);
      return;
    }
    if (!rewardTimer) sendCommand('sc');
    lastScAt = Date.now();
  }, delay);
}
// 開始定時／隨機時：沒有倒數、最近也沒下過 sc 才下一次，走送出佇列（遵守指令間隔）
function requestScAtStart(owner) {
  if (!autoReward || rewardTimer || scTimer || huntRunning() || Date.now() - lastScAt < SC_MIN_GAP_MS) return;
  lastScAt = Date.now();
  queueCommand('sc', owner);
}
function rewardSummary() {
  if (!rewardView) return '';
  if (rewardView.huntWait) return '巡怪中，自動領獎先暫停，巡怪停了再領';
  if (rewardView.retry) return `領獎指令送不出去，重試中（第 ${rewardView.retry} 次）`;
  const seconds = Math.max(0, Math.ceil((rewardView.at - Date.now()) / 1000));
  return `在線獎勵 ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} 後自動領取`;
}
// 提示要在行首才算：收集表裡 259 筆真正的提示都在行首，「> 請輸入上面的數字」是有人把提示文字當指令送進遊戲的回聲，不是遊戲出的題
const captchaPattern = /(?:^|\n)[ \t]*請輸入上(?:方|面)的數字/g;
function hasCaptchaText(text) { return /(?:^|\n)[ \t]*請輸入上(?:方|面)的數字/.test(text || ''); }
let captchaCount = 0;
const NO_REPLY_MS = 8000;
const REPEAT_BEEP_MS = 10 * 1000;
const REPEAT_BEEP_MAX_MS = 5 * 60 * 1000;
// popup 的開關「警報提示音一直響，按確認才停」，預設關閉；存在 storage，改了馬上生效
let persistentAlert = false;
// 停止關鍵字（設定頁，缺值＝開、清單 jrealm）：遊戲輸出含清單裡的詞就停掉所有功能並警報；同一個命中後 STOP_KEYWORD_COOLDOWN_MS 內不重複
let stopKeywords = CatworldStopKeywords.normalize(undefined);
let lastStopKeywordAt = -Infinity;
// 輸出常分批到、也會在行中間換行：和驗證碼偵測一樣把最近幾秒的新增文字接起來比對，比對時忽略空白與換行
const stopKeywordWatcher = CatworldStopKeywords.createWatcher();
const STOP_KEYWORD_COOLDOWN_MS = 10000;
// 聊天回覆：別人對我說的話與我的回覆配成一筆筆存進 chatPairs（一律記錄，不受自動回覆開關影響）。
// 自動回覆（設定 chatReply，預設關）：別人對我說的話和資料集裡某句夠相似，就隨機等幾秒後送 reply 加我以前的回覆；
// 走 startMacro（巨集在跑算 active()，閒置時也送得出去）。等待中的回覆記在 chatTimers，關掉開關、停止一切（含驗證碼）、retire 都會取消
const chatTimers = new Map(); // 計時器 → 限流的票（取消時額度還回去）
const cancelChatReplies = () => {
  chatTimers.forEach((ticket, timer) => {
    clearTimeout(timer);
    chatLimiter.refund(ticket);
  });
  chatTimers.clear();
};
let chatReply = CatworldChatReply.normalizeSettings(undefined);
const chatLimiter = CatworldChatReply.createLimiter();
// 置頂浮窗的「密語」區塊（whisper-block.js），initPanel 建立；有人私聊就先交給它顯示，再看要不要自動回覆
let whisperBlock = null;
// 置頂浮窗的「技能等級」一行（skill-levels.js），initPanel 建立；遊戲新增的文字每批餵給它
let skillLevels = null;
const onIncomingChat = info => {
  console.log('[catworld] 密語：收到私聊', info.name);
  try {
    whisperBlock?.add(info);
  } catch (error) {
    console.error('[catworld] 密語區塊更新失敗', error);
  }
  return answerChat(info);
};
const chatRecorder = CatworldChatReply.createRecorder({ onIncoming: onIncomingChat, isOwn: chatLimiter.isOwn, claim: hearScript });
let chatSave = Promise.resolve();
async function answerChat({ name, text }) {
  if (!chatReply.enabled || !CatworldChatReply.worthAnswering(text)) return;
  try {
    const stored = (await chrome.storage.local.get(CatworldChatReply.KEY))[CatworldChatReply.KEY];
    const hit = CatworldChatReply.bestReply(Array.isArray(stored) ? stored : [], text, chatReply.threshold);
    const ticket = hit && chatLimiter.take(name, text, chatReply);
    if (!ticket) return;
    const timer = setTimeout(() => {
      chatTimers.delete(timer);
      // 驗證碼辨識中、或因驗證停止：這句回覆過時了，不送
      if (captcha || /驗證/.test(stopReason) || !startMacro(`reply ${hit.reply}`, 'chat')) {
        chatLimiter.refund(ticket);
        return;
      }
      chatLimiter.confirm(ticket);
      chatLimiter.noteSent(hit.reply);
    }, CatworldChatReply.replyDelayMs(chatReply));
    chatTimers.set(timer, ticket);
  } catch {
    // 連不上儲存（孤兒程式）：這次不回
  }
}
function recordChat(pairs) {
  if (!pairs.length) return;
  chatSave = chatSave.then(async () => {
    const stored = (await chrome.storage.local.get(CatworldChatReply.KEY))[CatworldChatReply.KEY];
    let all = Array.isArray(stored) ? stored : [];
    pairs.forEach(pair => { all = CatworldChatReply.addPair(all, pair); });
    await chrome.storage.local.set({ [CatworldChatReply.KEY]: all });
  }).catch(() => {}); // 連不上儲存（孤兒程式）就是沒記到
}
// 輸出分批到、行要收到換行才算完整；最後一行如果沒有換行，等 CHAT_QUIET_MS 沒有新輸出就當完整的一行（不然最後一句私聊要等下一批輸出才出現）
const CHAT_QUIET_MS = 1500;
let chatQuietTimer = null;
const feedChat = text => {
  recordChat(chatRecorder.feed(text));
  clearTimeout(chatQuietTimer);
  chatQuietTimer = setTimeout(() => recordChat(chatRecorder.flush()), CHAT_QUIET_MS);
};
// 劇本對話（chat-script.js，設定 chatScript，預設關）：A 按「現在開一場」先說第一輪，B 看到對方傳來的 tell 像某份劇本的第一輪就接話，之後一人一輪。
// 劇本由 background 回（共用加內建），這裡快取 SCRIPT_CACHE_MS；每一輪用 tell 送出，走 startMacro（來源 script，算 active()、遵守指令間隔、
// 驗證碼與停止一切會取消）。聊天記錄器先問 hearScript：被劇本認領的來訊不記成資料、不進密語區、不觸發自動回覆；
// 送出的台詞登記在 chatLimiter.noteSent，遊戲回印的「你告訴…」行才會被認成自己送的（不配成我的回覆）。
let chatScript = CatworldChatScript.normalizeSettings(undefined);
let scriptCache = { scripts: [], at: 0 };
let scriptLoading = null;
let scriptSession = null;
let scriptWaitTimer = null; // 等對方下一輪的逾時
let scriptState = CatworldChatScript.normalizeState(undefined); // 今天開了幾場、最近用過的劇本（存在 chatScriptState）
const scriptTimers = new Set();
const SCRIPT_CACHE_MS = 5 * 60 * 1000;
const SCRIPT_WAIT_MS = 3 * 60 * 1000; // 等對方下一輪等這麼久就放棄這一場
const CORRECTION_WINDOW_MS = 15 * 1000; // 劇本剛收到對方一則的這段時間內，對方的「*字」更正算這一場的
let scriptHeardAt = 0;
const characterName = () => (/ - /.test(document.title) ? document.title.split(' - ')[0].trim() : '');
// 目前位置（伺服器的 GMCP room.location）：CatworldMapCollect.currentRoom 是全專案唯一的入口，開關開著、而且這次連線收過 room.location 才用它，
// 否則看地圖視窗。連線界線＝收到 auto-login.username（登入提示時送，早於登入後的 room.location；實際順序 auto-login.username → room.location → map.update → char.id）；規則見 docs/claude/gmcp-log.md「目前位置」。不論「GMCP 紀錄」開關都要維持，所以在這裡收
const GMCP_LOCATION_KEY = 'gmcpLocation';
let gmcpLocationOn = true; // 儲存裡缺值＝開
let gmcpPlace = null; // 這次連線最近一筆 room.location：{ area, room, instance }
let gmcpConn = 0; // 連線序號：每收到 auto-login.username 加一
let gmcpPlayers = {}; // 這次連線 map.sync／map.update 給的玩家：{ 區域: { 房間: [ID…] } }（收過的區域才有表）
let gmcpOwnId = ''; // char.id：自己的 ID，map.update 的名單裡也有自己，要排除
const gmcpTitles = {}; // map.data 的 name → title（區域名稱）
function gmcpTrackLocation(entry) {
  if (entry.type === 'auto-login.username') { gmcpConn += 1; gmcpPlace = null; gmcpPlayers = {}; gmcpOwnId = ''; return; } // 隱藏的訊息只有類型，界線只需要類型
  if (entry.redacted || typeof entry.data !== 'string') return;
  if (entry.type === 'char.id') { gmcpOwnId = entry.data.trim(); return; } // 裸字串，不是 JSON
  if (entry.type !== 'room.location' && entry.type !== 'map.data' && entry.type !== 'map.sync' && entry.type !== 'map.update') return;
  let data;
  try { data = JSON.parse(entry.data); } catch { return; }
  if (entry.type === 'map.sync' || entry.type === 'map.update') {
    const name = data?.name;
    if (typeof name !== 'string' || !name) return;
    const idsOf = list => (Array.isArray(list) ? list.filter(id => typeof id === 'string' && id) : []);
    if (entry.type === 'map.sync') { // 整區的快照：換掉這一區的表
      gmcpPlayers[name] = Object.fromEntries(Object.entries(data.players && typeof data.players === 'object' ? data.players : {}).map(([room, list]) => [room, idsOf(list)]));
    } else if (typeof data.code === 'string' || typeof data.code === 'number') { // 單一房間目前完整的名單，空陣列＝沒人了
      if (gmcpPlayers[name]) gmcpPlayers[name][String(data.code)] = idsOf(data.players); // 沒有這一區的快照就不建表（進區時 map.update 比 map.sync 早到，半張表不能當完整的）
    }
    return;
  }
  if (entry.type === 'map.data') {
    if (typeof data?.name === 'string' && typeof data.title === 'string' && data.title) gmcpTitles[data.name] = data.title;
    return;
  }
  const area = data?.map;
  const room = data?.code;
  if ((typeof area !== 'string' && typeof area !== 'number') || (typeof room !== 'string' && typeof room !== 'number') || area === '' || room === '') return;
  if (gmcpPlace && gmcpPlace.area !== String(area)) delete gmcpPlayers[String(area)]; // 換區：這一區的舊表作廢，只有進來之後收到的 map.sync 才算
  gmcpPlace = { area: String(area), room: String(room), instance: Number(data.instance) || 0 };
}
function gmcpLocation() {
  if (!gmcpLocationOn || !gmcpPlace) return null;
  const { area, room } = gmcpPlace;
  const header = CatworldMapHuntUI.visibleArea(document) === area ? document.querySelector('#map_header [data-default-grid]')?.textContent.trim() : '';
  return { area, room, areaName: gmcpTitles[area] || header || '' };
}
function mapPlayers(area, room) {
  if (area == null || room == null || area === '' || room === '') return null;
  const areaKey = String(area), roomKey = String(room);
  if (gmcpLocation()?.area === areaKey && gmcpPlayers[areaKey]) {
    const ids = (gmcpPlayers[areaKey][roomKey] ?? []).filter(id => id !== gmcpOwnId);
    return ids.length ? ids : null;
  }
  const cell = document.getElementById(`m-${areaKey}-${roomKey}`);
  if (!cell || cell.closest('.invisible')) return null;
  const ids = (cell.getAttribute('title') ?? '').split(',').map(id => id.trim()).filter(id => id && id !== gmcpOwnId);
  return ids.length || cell.classList.contains('B5') ? ids : null;
}
// 巡怪引擎要寫進巡怪紀錄的定位資訊
const gmcpLocating = () => (gmcpLocation()
  ? { via: 'gmcp', instance: gmcpPlace.instance, conn: gmcpConn }
  : { via: 'map', why: gmcpLocationOn ? '這次連線還沒收到 room.location' : '設定頁關掉了「使用伺服器資料」', instance: 0, conn: gmcpConn });
CatworldMapCollect.setLocationSource(gmcpLocation);
// 警報帶的帳號（角色名）：警報閃標題時標題會輪流換成提示字，讀不到角色名，所以記住上一次讀到的
let knownCharacter = '';
const alertAccount = () => (knownCharacter = characterName() || knownCharacter);
// 目前角色：分頁標題的角色名；警報閃標題時標題讀不到，沿用閃之前記住的
const currentCharacter = () => characterName() || (titleTimer ? knownCharacter : '');
// 依角色換鍵的儲存：分角色的鍵（見 character-store.js）用原鍵名讀寫，實際存成「原鍵@角色名」
const characterStore = CatworldCharacterStore.bindGame(currentCharacter);
const NO_CHARACTER = '讀不到角色名';
const CHARACTER_SWITCHED = '換角色了，已停止';
let activeCharacter = ''; // 這個分頁上次讀到的角色
// 讀得到角色名時：補齊這個角色的設定並記成最近用過的角色；和上次讀到的不同就是換角色，全部停下（之後的讀寫已經是新角色的）
function watchCharacter() {
  const who = characterName();
  if (!who) return;
  knownCharacter = who;
  if (who === activeCharacter) return;
  const switched = activeCharacter !== '';
  activeCharacter = who;
  characterStore.touch().then(CatworldCharacterStore.announce).catch(() => {});
  if (switched) stopEverything(CHARACTER_SWITCHED);
}
// 開始前的檢查：讀不到角色名就不能開始（會用到別的角色的設定）；回傳不能開始的原因，空字串＝可以。先過一次 watchCharacter，剛換角色的舊流程要先停
function characterBlock() {
  watchCharacter();
  return currentCharacter() ? '' : NO_CHARACTER;
}
// 設定頁開始時帶 character（它選中的角色）：和這個分頁登入的角色不同就不能開始，不然設定頁的那份會寫進分頁的角色；
// 沒帶或讀不到角色名時回空字串（讀不到由各個開始函式的 characterBlock 擋）
function characterMismatch(expected) {
  if (!expected) return '';
  watchCharacter();
  const who = currentCharacter();
  return who && who !== expected ? `設定頁選的是 ${expected}，這個分頁是 ${who}` : '';
}
// 靜默結束這一場：清掉等待中的計時器、排在佇列裡還沒送出的台詞，不補送任何收尾
function cancelScript() {
  clearTimeout(scriptWaitTimer);
  scriptWaitTimer = null;
  scriptTimers.forEach(clearTimeout);
  scriptTimers.clear();
  scriptSession = null;
  cancelMacros('script');
}
// 向 background 要劇本；同時只有一個請求在跑（快取過期時一句接一句的來訊不會每句都要一次）
function loadScripts() {
  scriptLoading ??= (async () => {
    try {
      const reply = await chrome.runtime.sendMessage({ type: 'CHAT_SCRIPTS' });
      // 背景沒答好（沒回應、ok 不是 true）：沿用手上的、時間不更新，下一句來訊會再問；不能把「沒拿到」記成「沒有劇本」
      if (reply?.ok !== true) return;
      scriptCache = { scripts: CatworldChatScript.usableScripts(reply?.scripts), at: Date.now() };
    } catch {
      // 連不上背景（孤兒程式）：沒有劇本就不開場也不接話
    }
  })().finally(() => { scriptLoading = null; });
  return scriptLoading;
}
const scriptToday = () => CatworldChatScript.dayKey(Date.now());
const scriptPlayedToday = () => CatworldChatScript.todayCount(scriptState, scriptToday());
// 開了一場（A 開場、B 開始接話）就記一場，連同用的劇本
function recordScriptStart(scriptId) {
  scriptState = CatworldChatScript.recordStart(scriptState, scriptToday(), scriptId, Date.now());
  try {
    chrome.storage.local.set({ [CatworldChatScript.STATE_KEY]: scriptState }).catch(() => {});
  } catch {
    // 連不上儲存（孤兒程式）：這一頁的記憶體裡還是有計數
  }
}
// 一輪的每一則各排一個計時器（出錯字時那一則後面多一則更正）：每一則都比前一個動作（收到對方的訊息、或上一則送出）晚 sendDelayMs（依這一則的字數）才送，錯字後補的更正只晚 correctionDelayMs；finalTurn：這是我說的最後一輪，
// 最後一則送出之後這一場才算結束（等待送出的這段時間場次還在，不會被當成沒有進行中）
function sayTurn(parts, finalTurn) {
  const name = chatScript.partnerName || chatScript.partner;
  const texts = CatworldChatScript.addTypo(parts.map(part => CatworldChatScript.fill(part, name)), chatScript.typoRate);
  let at = 0;
  texts.forEach((text, index) => {
    at += index > 0 && CatworldChatScript.isCorrection(text) ? CatworldChatScript.correctionDelayMs() : CatworldChatScript.sendDelayMs(text);
    const timer = setTimeout(() => {
      scriptTimers.delete(timer);
      sendPart(text, index === texts.length - 1, finalTurn);
    }, at);
    scriptTimers.add(timer);
  });
}
function sendPart(text, lastPart, finalTurn) {
  // 驗證碼辨識中、或因驗證停止：這一輪過時了，整場放棄
  if (captcha || /驗證/.test(stopReason) || !startMacro(CatworldChatScript.tellCommand(chatScript.partner, text), 'script')) {
    cancelScript();
    return;
  }
  chatLimiter.noteSent(text);
  if (!lastPart) return;
  if (finalTurn) {
    scriptSession = null;
    return;
  }
  scriptWaitTimer = setTimeout(cancelScript, SCRIPT_WAIT_MS);
}
// 這句來訊是不是劇本的下一句：是就回 true（並排好我要說的下一輪）；不是（或功能沒開、不是對方）回 false，交給一般私聊的流程
function hearScript({ name, text }) {
  if (!chatScript.enabled || !chatScript.partner || CatworldChatScript.partnerIdOf(name) !== chatScript.partner.toLowerCase()) return false;
  // 對方的更正（*字）：這一場進行中、或剛收到對方一則的幾秒內，收下就好（不回、不動計時）
  if (CatworldChatScript.isCorrection(text) && (scriptSession || Date.now() - scriptHeardAt < CORRECTION_WINDOW_MS)) return true;
  if (Date.now() - scriptCache.at > SCRIPT_CACHE_MS) loadScripts();
  const ownName = characterName();
  let session = scriptSession;
  let step = session ? session.hear(text) : null;
  let isNew = false;
  if (!step) {
    // 沒有進行中的一場，或這句不是目前這場的下一句：B 看這句像不像哪份劇本的開場。A 重新開了一場時 B 可能還停在上一場
    // （最久等 SCRIPT_WAIT_MS），新的開場句要當作新場的開頭，不能被舊的那場擋掉
    if (chatScript.role !== 'B') return false;
    if (scriptPlayedToday() >= chatScript.perDay) { console.log('[catworld] 劇本：對方的來訊沒接話（今天的場數用完了）'); return false; } // 今天的場數用完了：不接新場
    const script = CatworldChatScript.bestStart(scriptCache.scripts, chatScript.role, text, ownName);
    if (!script) { console.log(`[catworld] 劇本：對方的來訊沒接話（和 ${scriptCache.scripts.length} 份劇本的開場都對不上${scriptCache.scripts.length ? '' : '，可能還沒載入劇本'}）`); return false; }
    const fresh = CatworldChatScript.createSession({ script, role: chatScript.role, ownName });
    step = fresh.hear(text);
    if (!step) return false;
    if (session) cancelScript(); // 舊的一場作廢：計時器與排隊中的台詞
    session = fresh;
    isNew = true;
  }
  if (isNew) recordScriptStart(session.scriptId);
  scriptHeardAt = Date.now();
  clearTimeout(scriptWaitTimer);
  if (step.partial) {
    // 對方這一輪還沒說完的前幾則：收下、不回，繼續等後面的
    scriptSession = session;
    scriptWaitTimer = setTimeout(cancelScript, SCRIPT_WAIT_MS);
    return true;
  }
  scriptSession = step.send.length ? session : null;
  if (step.send.length) sayTurn(step.send, step.done);
  return true;
}
// 自動開場（autoEveryMin > 0、這台是 A、有對方 ID、「練功」觸發組開著才作用）：開始後先暖機 AUTO_WARMUP_MS，之後每 AUTO_ROLL_MS 擲一次骰子，
// 機率 1÷autoEveryMin；抽中就等於按了「現在開一場」（startScript 自己會擋已有一場在進行、今天場數用完、沒有劇本）。
// 兩場開始（手動或自動、這個分頁或別的分頁，看 scriptState.lastAt）之間至少隔 AUTO_MIN_GAP_MS；Idle 暫停、驗證碼處理中或因驗證停止時這次放棄，下一次照常再抽。
// 條件消失（停止練功、關功能、改角色或對方 ID、autoEveryMin 改成 0）時 syncScriptAuto 就把計時器清掉，再開始會重新暖機
let scriptAutoWarm = null;
let scriptAutoRoll = null;
let scriptAutoWarmAt = 0; // 暖機開始的時間（只給 STATUS 算還剩幾秒）
const scriptAutoWanted = () => chatScript.enabled && scriptAutoEligible() && chatScript.autoEveryMin > 0 && triggerGroups.practice?.on === true;
function stopScriptAuto() {
  clearTimeout(scriptAutoWarm);
  clearInterval(scriptAutoRoll);
  scriptAutoWarm = null;
  scriptAutoRoll = null;
}
function rollScriptAuto() {
  if (!scriptAutoWanted()) { stopScriptAuto(); return; }
  if (Math.random() >= CatworldChatScript.autoChance(chatScript.autoEveryMin)) return;
  if (Date.now() - scriptState.lastAt < CatworldChatScript.AUTO_MIN_GAP_MS) return;
  if (idlePaused || captcha || /驗證/.test(stopReason) || presenceOpen()) return;
  startScript().catch(() => {}); // 載入劇本等出了任何錯都只是放棄這次，下一分鐘再抽
}
function syncScriptAuto() {
  if (!scriptAutoWanted()) { stopScriptAuto(); return; }
  if (scriptAutoWarm || scriptAutoRoll) return;
  scriptAutoWarmAt = Date.now();
  scriptAutoWarm = setTimeout(() => {
    scriptAutoWarm = null;
    scriptAutoRoll = setInterval(rollScriptAuto, CatworldChatScript.AUTO_ROLL_MS);
  }, CatworldChatScript.AUTO_WARMUP_MS);
}
// 目前這一場、自動開場的排程（STATUS 與面板的「劇本」列共用）；沒有就是 null
const scriptSessionStatus = () => (scriptSession ? { ...scriptSession.status(), phase: scriptTimers.size ? 'say' : 'wait' } : null);
const scriptAutoStatus = () => (scriptAutoWarm
  ? { phase: 'warmup', secondsLeft: Math.max(0, Math.round((scriptAutoWarmAt + CatworldChatScript.AUTO_WARMUP_MS - Date.now()) / 1000)) }
  : scriptAutoRoll ? { phase: 'rolling' } : null);
// 面板「劇本」列的文字：功能沒開是空字串（整列隱藏）；和設定頁狀態行同一份文字
const scriptSummary = () => (chatScript.enabled
  ? CatworldChatScript.describeStatus({ session: scriptSessionStatus(), state: scriptState, perDay: chatScript.perDay, today: scriptToday(), auto: scriptAutoStatus(), everyMin: chatScript.autoEveryMin, autoEligible: scriptAutoEligible() })
  : '');
const scriptAutoEligible = () => chatScript.role === 'A' && !!chatScript.partner;
// 現在不能開場的原因（可以開回 null）
function startBlock() {
  if (!chatScript.enabled) return '劇本對話沒有開';
  if (chatScript.role !== 'A') return '這台的角色不是 A（開場）';
  if (!chatScript.partner) return '還沒填對方的英文 ID';
  if (scriptSession) return '已經有一場在進行';
  const played = scriptPlayedToday();
  return played >= chatScript.perDay ? `今天已經開了 ${played} 場，到上限了（每天 ${chatScript.perDay} 場）` : null;
}
async function startScript() {
  let blocked = startBlock();
  if (blocked) return { ok: false, error: blocked };
  if (!scriptCache.scripts.length || Date.now() - scriptCache.at > SCRIPT_CACHE_MS) await loadScripts();
  blocked = startBlock(); // 等劇本的時候設定或場次可能變了
  if (blocked) return { ok: false, error: blocked };
  const choices = scriptCache.scripts.filter(script => script.lines[0].who === 'A');
  if (!choices.length) return { ok: false, error: '沒有可用的劇本' };
  const script = CatworldChatScript.pickScript(choices, scriptState.recent);
  recordScriptStart(script.id);
  const session = CatworldChatScript.createSession({ script, role: 'A', ownName: characterName() });
  const step = session.start();
  scriptSession = session;
  sayTurn(step.send, step.done);
  return { ok: true, scriptId: script.id };
}
let watchdogTimer = null;
let lastCommand = '';
// 驗證碼自動辨識（閒置時也作用，手動打 reward 領獎也會幫忙輸入）：偵測到圖或提示後暫停送出佇列，等圖印完（CAPTCHA_QUIET_MS 內沒有新輸出）
// 用 CatworldCaptchaGrid 解出數字，再隨機等 CAPTCHA_SEND_DELAY_MS 範圍內的時間才送出（像人看完圖再打字、每次快慢不同；等的期間的一般輸出只接進樣本、照原定時間送出，又偵測到一張新圖才取消重來）。
// 答錯時遊戲不會有任何回應，所以「送出答案後 NO_REPLY_MS 沒有新輸出」就是答錯：重送同一個答案，滿 CAPTCHA_MAX_ATTEMPTS 次才停止並警報；
// 送出後任何新輸出（不是驗證碼、不是回聲）就當作通過，恢復送出。解不出來（沒看過的字形、沒有數字）直接停止並警報，
// 字形矩陣印在 console（[catworld]），貼進 captcha-grid.js 的 LIBRARY 就能擴充
const CAPTCHA_QUIET_MS = 1000;
const CAPTCHA_SEND_DELAY_MS = [3000, 10000]; // [最短, 最長]
const CAPTCHA_MAX_ATTEMPTS = 3;
let captcha = null; // { html, read, sendSeconds, answer, attempts, quietTimer, sendTimer }：answer 為空表示圖還在收或還沒送；read 是讀到、等著送的數字，sendSeconds 是這次抽到要等幾秒
const { artText, createWatcher, describeBatch, isArtLike } = globalThis.CatworldCaptchaArt;
const { HOST_ATTR, contextAlive, removeStalePanels } = globalThis.CatworldInstanceGuard;
// 驗證碼圖形偵測的緩衝：新增文字分批到達時要接在一起判斷（見 captcha-art.js）
const artWatcher = createWatcher();
// 自動停止時提醒使用者：系統通知（由 background 建立）、提示音、分頁標題閃爍
let titleTimer = null;
let repeatBeepTimer = null;
// 回傳是否真的發聲；頁面尚無使用者互動時，瀏覽器的自動播放限制會讓 AudioContext 停在 suspended
async function beep() {
  const ctx = new AudioContext();
  await Promise.race([ctx.resume(), new Promise(resolve => setTimeout(resolve, 200))]);
  if (ctx.state !== 'running') {
    ctx.close();
    return false;
  }
  [0, 0.3, 0.6].forEach(offset => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.2;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime + offset);
    osc.stop(ctx.currentTime + offset + 0.2);
  });
  setTimeout(() => ctx.close(), 1500);
  return true;
}
// 首響之後每 REPEAT_BEEP_MS 再響一次。
// 開關「一直響到確認」關閉（預設，原本的行為）：最多持續 REPEAT_BEEP_MAX_MS，使用者回到頁面互動或按「開始」就停；
// 開啟：沒有時間上限、點頁面或按「開始」都不會停，只有按「確認」（面板標題列或系統通知上的按鈕）才會停
function startRepeatBeep(untilConfirm) {
  const startedAt = Date.now();
  repeatBeepTimer = setInterval(() => {
    if (!untilConfirm && Date.now() - startedAt >= REPEAT_BEEP_MAX_MS) stopRepeatBeep();
    else beep();
  }, REPEAT_BEEP_MS);
}
function stopRepeatBeep() {
  clearInterval(repeatBeepTimer);
  repeatBeepTimer = null;
}
// untilConfirm：驗證碼警報的閃爍要一直閃到按「確認」；一般的提醒（例如規則被停用）使用者回到頁面互動就停
let stopFlash = null;
// 玩家的互動來源：遊戲視窗，加上面板所在的置頂浮窗（面板在浮窗裡時，玩家的操作只發生在那裡）
const interactionHub = CatworldPip.createInteractionHub(window);
function flashTitle(text, untilConfirm = false) {
  if (titleTimer) {
    if (!untilConfirm) return;
    stopFlash();
  }
  const original = document.title;
  let on = false;
  titleTimer = setInterval(() => {
    on = !on;
    document.title = on ? text : original;
  }, 800);
  let stopWatching = null;
  const clear = () => {
    clearInterval(titleTimer);
    titleTimer = null;
    stopFlash = null;
    // 原本的行為：使用者回到頁面互動，提示音也跟著停；「一直響到確認」開著（ringing）時不停
    if (!ringing) stopRepeatBeep();
    document.title = original;
    stopWatching?.();
    document.removeEventListener('visibilitychange', onVisible);
  };
  const onVisible = () => { if (!document.hidden) clear(); };
  stopFlash = clear;
  if (!untilConfirm) {
    stopWatching = interactionHub.watch(['focus', 'pointerdown', 'keydown'], clear);
    document.addEventListener('visibilitychange', onVisible);
  }
}
// 驗證碼警報響鈴中（提示音與標題閃爍都還沒被「確認」）
let ringing = false;
function confirmAlert() {
  stopRepeatBeep();
  if (stopFlash) stopFlash();
  ringing = false;
  renderPanel();
}
function stopAndAlert(reason) {
  const character = alertAccount(); // 要在閃標題之前讀
  stopRepeatBeep();
  beep();
  startRepeatBeep(persistentAlert);
  flashTitle('⚠ 需要驗證', persistentAlert);
  ringing = persistentAlert;
  try {
    chrome.runtime.sendMessage({ type: 'ALERT', reason, confirmable: persistentAlert, character, category: 'verify' });
  } catch {
    // 擴充功能剛重新載入，通知送不出去：停止絕對不能因此被跳過
  }
  return stopEverything(reason);
}
// 只有某條觸發規則被停用：響一次、閃標題、跳通知，其他功能照常；原因文字不含「驗證」，不會被當成驗證碼停止。silent：只送通知，不響、不閃
// heading：系統通知標題「CatWorld ＿＿」，沒給就是「已停止」（書生的成功、遇到等通知並沒有停止任何東西）
// category：手機通知的類別（verify、takeover、keyword、trigger、hunt、appraise、scholarWarn、scholarInfo），設定頁可以逐類關掉不推 LINE
function alertOnly(reason, title = '⚠ 觸發已停用', { silent = false, heading, category = 'trigger' } = {}) {
  const character = alertAccount(); // 要在閃標題之前讀
  if (!silent) {
    beep();
    flashTitle(title);
  }
  try {
    chrome.runtime.sendMessage({ type: 'ALERT', reason, character, category, ...(heading ? { heading } : {}) });
  } catch {
    // 擴充功能剛重新載入，通知送不出去
  }
}
// 有人從別處連線取代目前的人物：這個分頁已經不是在控制角色，全部停下並提醒一次（原因不含「驗證」，之後可以直接再按開始）
const takeoverPattern = /有人從別處[\s\S]{0,40}?連線取代你所控制的人物/;
function stopForTakeover() {
  const reason = '遊戲顯示有人從別處連線取代你所控制的人物，已停止';
  alertOnly(reason, '⚠ 連線被取代', { category: 'takeover' });
  return stopEverything(reason);
}
// 輸出裡出現停止關鍵字：全部停下並提醒一次（原因不含「驗證」，之後可以直接再按開始）
function stopForKeyword(word) {
  const shown = word.replace(/\s+/g, ' ');
  const reason = `遊戲輸出出現關鍵字「${shown.length > 40 ? `${shown.slice(0, 40)}…` : shown}」，已全部停止`;
  alertOnly(reason, '⚠ 命中關鍵字', { category: 'keyword' });
  return stopEverything(reason);
}
// 指令送出後遊戲通常會回覆；超時沒新輸出視為需要驗證。送的是驗證碼答案時，沒回應＝答錯，交給重送
function armWatchdog() {
  if (watchdogTimer) clearTimeout(watchdogTimer);
  watchdogTimer = setTimeout(() => {
    watchdogTimer = null;
    if (captcha?.answer) retryCaptcha();
    else if (active()) stopAndAlert(`送出指令後 ${NO_REPLY_MS / 1000} 秒沒有收到遊戲回應，疑似需要驗證，已停止；請完成驗證後再按開始`);
  }, NO_REPLY_MS);
}
function isCommandEcho(text) {
  return text.replace(/^[>\s]+/, '').trim() === lastCommand;
}
function countCaptcha() {
  const text = document.body?.textContent || '';
  return (text.match(captchaPattern) || []).length;
}
// 畫面上的提示文字變多＝新的驗證碼：開始自動辨識（圖的內容取偵測器最近看到的文字）
function checkCaptcha() {
  const count = countCaptcha();
  if (count > captchaCount) {
    beginCaptcha(artWatcher.recentHtml());
    return true;
  }
  captchaCount = count;
  return false;
}
// 開始或延續一輪自動辨識：圖還在收就把新批次接上去並重新等靜默；答完又來一張就換新圖、次數延續。
// 讀到數字等著送的期間，聊天、房間訊息、領獎提示那行都只接進樣本，不動送出時間（忙碌的房間每幾秒就有輸出，重抽會一直送不出去）；
// 只有偵測器又看到一張圖（newImage）才取消送出、重新辨識
// 畫面上的提示數量在這裡就當成新基準，答案送出後遊戲回應時 checkCaptcha 才不會把同一個提示再當成新的驗證碼
function beginCaptcha(html, { newImage = false } = {}) {
  cancelScript();
  cancelMacros('emote');
  captchaCount = countCaptcha();
  if (captcha?.answer) {
    captcha.html = '';
    captcha.answer = '';
  }
  captcha ??= { html: '', read: '', sendSeconds: 0, answer: '', attempts: 0, quietTimer: null, sendTimer: null };
  captcha.html += html;
  if (captcha.sendTimer) {
    if (!newImage) {
      renderPanel();
      return;
    }
    clearTimeout(captcha.sendTimer);
    captcha.sendTimer = null;
    captcha.read = '';
  }
  if (captcha.quietTimer) clearTimeout(captcha.quietTimer);
  captcha.quietTimer = setTimeout(solveCaptcha, CAPTCHA_QUIET_MS);
  renderPanel();
}
function solveCaptcha() {
  captcha.quietTimer = null;
  const result = CatworldCaptchaGrid.decodeHtml(captcha.html);
  if (!result.text || result.digits.some(digit => !digit.confident)) {
    console.info('[catworld] 驗證碼自動辨識失敗，字形矩陣（確認後可貼進 captcha-grid.js 的 LIBRARY）：\n' + CatworldCaptchaGrid.describeDigits(result.digits));
    // 原始 HTML 一起印：新版面的樣本要靠這個放進 tests/fixtures/captcha/
    console.info('[catworld] 這次收到的驗證碼 HTML：\n' + captcha.html);
    reportSample('unknown', result.text);
    stopAndAlert(`驗證碼自動辨識失敗（${result.text || '沒有讀到數字'}），已停止；請完成驗證後再按開始`);
    return;
  }
  // 成功也印矩陣：模糊比對猜中的字形可以從 console 核對、貼進模板庫，不用等它哪天猜錯
  const [minDelay, maxDelay] = CAPTCHA_SEND_DELAY_MS;
  const delay = minDelay + Math.random() * (maxDelay - minDelay);
  captcha.read = result.text;
  captcha.sendSeconds = Math.round(delay / 1000);
  console.info(`[catworld] 驗證碼自動辨識：讀到 ${result.text}，${captcha.sendSeconds} 秒後送出，字形矩陣：\n` + CatworldCaptchaGrid.describeDigits(result.digits));
  captcha.sendTimer = setTimeout(() => {
    captcha.sendTimer = null;
    captcha.answer = captcha.read;
    submitCaptcha();
  }, delay);
  renderPanel();
}
function submitCaptcha() {
  captcha.attempts += 1;
  console.info(`[catworld] 驗證碼自動辨識：送出 ${captcha.answer}（第 ${captcha.attempts} 次）`);
  const result = sendCommand(captcha.answer, { answer: true });
  if (!result.ok) {
    stopEverything(result.error);
    return;
  }
  lastSentAt = Date.now();
  // 偵測器的視窗清掉：答完若再來一張圖，從它自己的第一行開始接，不會接到這張的尾巴
  artWatcher.clear();
  renderPanel();
}
// 答案送出後 NO_REPLY_MS 沒有任何回應＝答錯：同一個答案再送，滿次數才停
function retryCaptcha() {
  if (captcha.attempts >= CAPTCHA_MAX_ATTEMPTS) {
    reportSample('silent');
    stopAndAlert(`驗證碼自動辨識送出 ${captcha.answer} ${CAPTCHA_MAX_ATTEMPTS} 次都沒有收到遊戲回應，已停止；請完成驗證後再按開始`);
    return;
  }
  submitCaptcha();
}
// 答案送出後遊戲有新輸出＝通過：以現在畫面上的提示數量當新基準，恢復送出佇列
function endCaptcha() {
  console.info(`[catworld] 驗證碼自動辨識：${captcha.answer} 通過`);
  reportSample('passed');
  clearCaptcha();
  captchaCount = countCaptcha();
  artWatcher.clear();
  renderPanel();
  pumpQueue();
}
function clearCaptcha() {
  if (captcha?.quietTimer) clearTimeout(captcha.quietTimer);
  if (captcha?.sendTimer) clearTimeout(captcha.sendTimer);
  captcha = null;
}
// 每一回合的結果連同這張圖的 HTML 交給 background 送去收集（設定頁填了收集網址才會送出，網址 content script 不讀）：
// passed＝通過、silent＝送滿次數都沒回應（答案猜錯）、unknown＝讀不出數字（answer 是帶 ? 的結果）。送不出去不影響任何流程
function reportSample(outcome, answer = captcha.answer) {
  try {
    chrome.runtime.sendMessage({ type: 'CAPTCHA_SAMPLE', sample: { outcome, answer, attempts: captcha.attempts, html: captcha.html } }).catch(() => {});
  } catch {
    // 擴充功能剛重新載入，孤兒 content script 送不出訊息
  }
}
// 遊戲回覆只在輸出區 #content 裡。頁面上其他一直在變的東西（右上角每秒跳的時鐘 #uptime、狀態 #monitor、地圖、巨集、設定視窗、
// 重連倒數 #notice）都不是遊戲回覆，不能拿來清掉看門狗、當驗證碼內容，也不能當關鍵字來源；時鐘每秒一跳，漏掉它看門狗永遠不會響
function closestOf(node, selector) {
  const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  return Boolean(element?.closest(selector));
}
const escapeHtml = text => text.replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]);
const inContent = node => closestOf(node, '#content');
// 關鍵字觸發只看遊戲輸出區（#content）裡「新出現」的文字
function feedKeywords(records) {
  const text = records
    .filter(record => inContent(record.target))
    .flatMap(record => (record.type === 'characterData'
      ? [record.target.textContent || '']
      : Array.from(record.addedNodes, node => node.textContent || '')))
    .join('');
  if (text.trim() && !idlePaused) groupList.forEach(group => { if (group.on) group.engine.onText(text); });
}
// 書生出沒紀錄（不管在做什麼都記，不送指令）：畫面出現書生的房間行、說話、消失，等 SCHOLAR_SETTLE_MS 再讀目前房間（地圖捲動比印文字晚），依序併進 chrome.storage.local.scholarSightings；
// 距重生的秒數在看到那一行當下讀（readUptimePhase，讀不到留空）。判讀與合併規則在 scholar.js
const SCHOLAR_SETTLE_MS = 600;
let scholarEvents = [];
let scholarTimer = null;
let scholarWrite = Promise.resolve();
function watchScholar(text) {
  if (!text.includes('落魄書生')) return;
  for (const line of text.split(/\r?\n/)) {
    const hit = CatworldScholar.classifyLine(line);
    if (!hit || !['appear', 'request', 'vanish'].includes(hit.kind)) continue;
    const phase = readUptimePhase();
    scholarEvents.push({ ...hit, at: Date.now(), sinceSpawnSec: phase === null ? null : Math.floor(phase / 1000) });
  }
  if (scholarEvents.length && !scholarTimer) scholarTimer = setTimeout(flushScholar, SCHOLAR_SETTLE_MS);
}
// 助手認出書生要什麼、給了之後的結果：照順序排進同一條佇列，補在出沒紀錄最後一筆
function annotateScholar(fields) {
  scholarEvents.push({ kind: 'annotate', fields });
  if (!scholarTimer) scholarTimer = setTimeout(flushScholar, SCHOLAR_SETTLE_MS);
}
function flushScholar() {
  const events = scholarEvents;
  scholarEvents = [];
  scholarTimer = null;
  const spot = CatworldMapCollect.currentRoom(document);
  const key = CatworldScholar.SIGHTINGS_KEY;
  scholarWrite = scholarWrite.then(async () => {
    let records = (await chrome.storage.local.get(key))[key];
    for (const event of events) {
      if (event.kind === 'annotate') {
        records = CatworldScholar.annotateSighting(records, event.fields);
        continue;
      }
      records = event.kind === 'vanish'
        ? CatworldScholar.endSighting(records)
        : CatworldScholar.addSighting(records, { ...event, area: spot?.area, areaName: spot?.areaName, room: spot?.room }, event.at);
    }
    await chrome.storage.local.set({ [key]: records });
  }).catch(() => {});
}
const captchaObserver = new MutationObserver(allRecords => {
  if (!contextAlive(chrome)) {
    retire();
    return;
  }
  const records = allRecords.filter(record => inContent(record.target));
  if (!records.length) return;
  const addedTexts = records.flatMap(record => record.type === 'characterData'
    ? [record.target.textContent || '']
    : Array.from(record.addedNodes, artText));
  const meaningful = addedTexts.some(text => text.trim() && !isCommandEcho(text.trim()));
  if (meaningful && watchdogTimer) { clearTimeout(watchdogTimer); watchdogTimer = null; }
  const addedText = addedTexts.join('');
  const previousInn = animationInn;
  animationInn = readInnScene(addedText, animationInn);
  watchSpring(addedText);
  const combatChanged = animationCombat?.feed(addedText);
  map3d?.feed(addedText);
  const faintChanged = animationFaint?.feed(addedText);
  const mountChanged = animationMount?.feed(addedText);
  if (mountChanged) characterAnimation?.setMount(animationMount.mount());
  if (animationInn !== previousInn || combatChanged || faintChanged || mountChanged) renderPanel();
  watchReward(addedText);
  watchScholar(addedText);
  if (scholarHelper.on) scholarStep(addedText);
  noteManualOutput(addedText);
  watchManualOutdoor(addedText);
  watchExits(addedText);
  // 停止關鍵字閒置時也作用（只看新出現的、不是自己打的回聲）
  const keywordHit = stopKeywords.enabled ? stopKeywordWatcher.feed(addedText, stopKeywords.words) : null;
  if (keywordHit && Date.now() - lastStopKeywordAt > STOP_KEYWORD_COOLDOWN_MS) {
    lastStopKeywordAt = Date.now();
    stopForKeyword(keywordHit);
  }
  feedChat(addedText);
  skillLevels?.feed(addedText);
  // 自動辨識要原始 HTML（背景色 span 裡的亂碼文字也是方塊）：元素取 outerHTML，文字節點照 HTML 規則跳脫
  const addedHtml = records.map(record => (record.type === 'characterData'
    ? escapeHtml(record.target.textContent || '')
    : Array.from(record.addedNodes, node => (node.nodeType === Node.ELEMENT_NODE ? node.outerHTML : escapeHtml(node.textContent || ''))).join(''))).join('');
  const artHit = artWatcher.feed(addedText, addedHtml);
  if (artHit || isArtLike(addedText)) console.info('[catworld] 疑似驗證碼的批次', describeBatch(addedText), artHit ? '→ 偵測到，交給自動辨識' : '→ 規則還不成立（可能分批，會和前幾秒的新增文字一起判斷）');
  const addedPrompt = records.some(record => {
    if (record.type === 'characterData') {
      return hasCaptchaText(record.target.textContent) &&
        !hasCaptchaText(record.oldValue);
    }
    return Array.from(record.addedNodes).some(node =>
      hasCaptchaText(node.textContent));
  });
  // 圖還在收時每一批都接上去（偵測器命中那一刻已含這一批，不能再接一次）；新的一張圖從偵測器看到的文字開始
  if (artHit || addedPrompt) {
    beginCaptcha(captcha && !captcha.answer ? addedHtml : artHit ? artWatcher.lastHitHtml() : artWatcher.recentHtml(), { newImage: artHit });
    return;
  }
  if (checkCaptcha()) return;
  if (captcha) {
    if (meaningful) {
      if (captcha.answer) endCaptcha();
      else beginCaptcha(addedHtml);
    }
    return;
  }
  // 驗證碼的偵測與自動辨識到這裡為止，閒置時也作用（手動打 reward 領獎也會幫忙輸入）；連線被取代與關鍵字只在有功能在跑時才看
  if (!active()) return;
  if (takeoverPattern.test(addedText)) {
    stopForTakeover();
    return;
  }
  // 驗證碼檢查放在前面：同一批含驗證碼時已交給自動辨識（送出佇列暫停），不會再比對關鍵字或送指令
  if (anyTriggerOn()) feedKeywords(records);
});
// 遊戲的「真人驗證」（點選和左側範例相同的圖形，60 秒內）：伺服器推 presence.challenge 後，遊戲把 #presence 的 invisible 拿掉。
// 驗證出現時暫停送出、讀圖後點選一次；未能解除就沿用全部停止與警報。
const presenceElement = document.getElementById('presence');
const presenceOpen = () => !!presenceElement && !presenceElement.classList.contains('invisible');
// 真人驗證一出現，把那一塊（#presence）的內容收進樣本表（結果欄 presence，和驗證碼樣本同一個收集網址與分頁）。
// 樣本內的圖：<img> 或 <canvas> 能轉成 data URL 就嵌進去（圖是遊戲另外要的，只存網址事後多半打不開），轉不了（跨來源）就留原本的網址；
// 試算表一格最多 50000 字，太大就退回不嵌圖的版本。遊戲是先拿掉 invisible、圖才載入，所以等圖載好（最多 PRESENCE_IMAGE_WAIT_MS）再收。
const PRESENCE_SAMPLE_MAX = 45000;
const PRESENCE_IMAGE_WAIT_MS = 5000;
function presenceSampleHtml(embed) {
  const clone = presenceElement.cloneNode(true);
  if (!embed) return clone.outerHTML;
  const copies = [...clone.querySelectorAll('img, canvas')];
  [...presenceElement.querySelectorAll('img, canvas')].forEach((node, index) => {
    try {
      let url;
      if (node.tagName === 'CANVAS') {
        url = node.toDataURL('image/png');
        copies[index].setAttribute('data-catworld-image', url);
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.width = node.naturalWidth;
      canvas.height = node.naturalHeight;
      canvas.getContext('2d').drawImage(node, 0, 0);
      url = canvas.toDataURL('image/png');
      if (typeof url === 'string' && url.startsWith('data:')) {
        copies[index].setAttribute('data-catworld-src', node.getAttribute('src') ?? '');
        copies[index].setAttribute('src', url);
      }
    } catch (error) {
      console.log('[catworld] 真人驗證樣本：圖轉不成資料網址，留原本的網址', error?.name ?? error);
    }
  });
  return clone.outerHTML;
}
function reportPresenceSample() {
  const started = Date.now();
  const imagesReady = () => [...presenceElement.querySelectorAll('img')].every(img => img.getAttribute('src') && img.complete && img.naturalWidth > 0);
  const attempt = () => {
    if (!contextAlive(chrome)) return;
    if (!imagesReady() && Date.now() - started < PRESENCE_IMAGE_WAIT_MS) {
      setTimeout(attempt, 200);
      return;
    }
    let html = presenceSampleHtml(true);
    if (html.length > PRESENCE_SAMPLE_MAX) html = presenceSampleHtml(false);
    if (html.length > PRESENCE_SAMPLE_MAX) {
      console.log(`[catworld] 真人驗證樣本太大（${html.length} 字），不收`);
      return;
    }
    console.log(`[catworld] 真人驗證樣本：送出 ${html.length} 字`);
    try {
      chrome.runtime.sendMessage({ type: 'CAPTCHA_SAMPLE', sample: { outcome: 'presence', answer: '', attempts: 0, html } }).catch(() => {});
    } catch {
      // 擴充功能剛重新載入，孤兒 content script 送不出訊息
    }
  };
  attempt();
}
// 每輪只點一次；關閉、停止或換輪後，舊計時器不得再點選或警報。
let presenceAttempt = null;
function cancelPresenceAttempt() {
  if (presenceAttempt) clearTimeout(presenceAttempt.timer);
  presenceAttempt = null;
}
function solvePresence() {
  cancelPresenceAttempt();
  const attempt = { timer: null, waited: 0, clicked: false };
  presenceAttempt = attempt;
  if (watchdogTimer) clearTimeout(watchdogTimer);
  watchdogTimer = null;
  const fail = () => {
    cancelPresenceAttempt();
    stopAndAlert('遊戲要求點選圖形的真人驗證（60 秒內），已全部停止；請自己完成驗證後再按開始');
  };
  const tick = () => {
    if (presenceAttempt !== attempt) return;
    if (!contextAlive(chrome)) { retire(); return; }
    if (!presenceOpen()) {
      cancelPresenceAttempt();
      pumpQueue();
      return;
    }
    try {
      if (!attempt.clicked) {
        const img = document.getElementById('presence_image');
        if (!img) { fail(); return; }
        if (!img.getAttribute('src') || !img.complete || !img.naturalWidth) {
          if (attempt.waited >= PRESENCE_IMAGE_WAIT_MS) { fail(); return; }
          attempt.waited += 200;
          attempt.timer = setTimeout(tick, 200);
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const { best } = CatworldPresenceShape.matchImage(ctx.getImageData(0, 0, canvas.width, canvas.height));
        const [x, y] = best.center;
        const rect = img.getBoundingClientRect();
        if (!rect.width || !rect.height || !Number.isFinite(x) || !Number.isFinite(y)
          || x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) { fail(); return; }
        attempt.clicked = true;
        attempt.waited = 0;
        img.dispatchEvent(new MouseEvent('click', {
          bubbles: true, cancelable: true, view: window,
          clientX: rect.left + x * rect.width / canvas.width,
          clientY: rect.top + y * rect.height / canvas.height
        }));
      } else if (attempt.waited >= NO_REPLY_MS) { fail(); return; }
      attempt.waited += 200;
      attempt.timer = setTimeout(tick, 200);
    } catch (error) {
      console.log('[catworld] 真人驗證自動辨識失敗', error?.message ?? error);
      fail();
    }
  };
  // 遊戲可能在顯示區塊之後才設定圖片網址。
  attempt.timer = setTimeout(tick, 0);
}
let presenceShown = false;
const presenceObserver = presenceElement ? new MutationObserver(() => {
  if (!contextAlive(chrome)) {
    retire();
    return;
  }
  const shown = !presenceElement.classList.contains('invisible');
  if (shown && !presenceShown) {
    reportPresenceSample();
    solvePresence();
  }
  if (!shown && presenceAttempt) { cancelPresenceAttempt(); pumpQueue(); }
  presenceShown = shown;
}) : null;
if (presenceElement) {
  presenceShown = !presenceElement.classList.contains('invisible'); // 載入時就顯示著的不算新出現
  presenceObserver.observe(presenceElement, { attributes: true, attributeFilter: ['class'] });
}
// 歷史紀錄裡已有的提示不是新的驗證碼：先以載入時畫面上的數量當基準
captchaCount = countCaptcha();
captchaObserver.observe(document.body, {
  subtree: true, childList: true, characterData: true, characterDataOldValue: true
});
let settings = {
  commandDelayMs: 500
  // fixedItems、randomItems 不放預設值：沒有這個欄位時，normalizeFixedItems／normalizeRandomItems 才會去讀舊格式
  //（commands + minSeconds／maxSeconds、randomCommands），預設成空陣列會蓋掉升級前存下的指令；固定指令從沒設定過時由 normalizeFixedItems 給預設的 ps;px
};
const fixedItems = () => CatworldTimer.normalizeFixedItems(settings);
const randomItems = () => CatworldTimer.normalizeRandomItems(settings);

// answer：送的是驗證碼答案，不受「辨識中暫停送出」和「因驗證停止後不送指令」限制（停止後手動打 reward 的圖也要幫忙答）
function sendCommand(command, { answer = false } = {}) {
  if (!contextAlive(chrome)) {
    retire();
    return { ok: false, error: '擴充功能已重新載入，請重新整理遊戲頁' };
  }
  if (!answer && (captcha || checkCaptcha())) return { ok: false, error: '驗證碼自動辨識中，先不送出指令' };
  if (!answer && /驗證/.test(stopReason)) return { ok: false, error: stopReason };
  // 真人驗證還開著（例如驗證倒數中重新整理頁面、載入時就顯示著，不會有「出現」的那一刻）：任何入口都不送，送出被拒會讓 pumpQueue 停下一切
  if (!answer && presenceOpen()) return { ok: false, error: '遊戲正在要求真人驗證，先不送出指令；請完成驗證後再按開始' };
  const input = document.querySelector('#input');
  if (!input || !input.form) {
    return { ok: false, error: '找不到 CatWorld 指令輸入框 #input' };
  }
  const typed = input.value;
  const selection = [input.selectionStart, input.selectionEnd];
  // 自動送指令需要遊戲輸入框，但不能打斷面板搜尋或編輯（含置頂視窗），也不能打斷頁面上其他輸入框（遊戲巨集視窗的編輯）。
  const focusedHost = [panelHost, document.getElementById('catworld-character-panel')]
    .find(host => host && host.ownerDocument.activeElement === host);
  const focused = focusedHost ? focusedHost.shadowRoot?.activeElement : document.activeElement !== input ? document.activeElement : null;
  const restoreFocus = focused?.matches('input, textarea, select') ? focused : null;
  const restoreSelection = restoreFocus && typeof restoreFocus.selectionStart === 'number'
    ? [restoreFocus.selectionStart, restoreFocus.selectionEnd, restoreFocus.selectionDirection] : null;
  if (!restoreFocus) input.focus();
  input.value = CatworldTimer.commandText(command);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  sendingOwn = true;
  // 原生下拉選單失焦就會關閉，事後 focus 無法復原；送出期間也阻止遊戲的全選動作搶焦點。
  // disabled 是跨 isolated/main world 共用的 DOM 狀態；遊戲仍直接讀取 input.value 送出。
  const inputDisabled = input.disabled;
  if (restoreFocus) input.disabled = true;
  try { input.form.requestSubmit(); } finally {
    input.disabled = inputDisabled;
    sendingOwn = false;
  }
  // 遊戲送出後會清空輸入框或全選剛送出的指令，把使用者原本正在輸入的文字還回去
  if (typed) {
    input.value = typed;
    input.setSelectionRange(selection[0], selection[1]);
  }
  if (restoreFocus?.isConnected) {
    restoreFocus.focus({ preventScroll:true });
    if (restoreSelection) restoreFocus.setSelectionRange(...restoreSelection);
  }
  lastCommand = command.trim();
  // 驗證碼答案閒置時也送，看門狗同樣要上（沒回應＝答錯）。送出的是空白行（Enter：指令結尾多的 ;、<enter>）時不上：
  // 遊戲對空白行只回一個「> 」回聲，沒有真正的回應，上了會在 8 秒後誤判成需要驗證而停掉一切
  if ((active() || answer) && CatworldTimer.commandText(command).trim() !== '') armWatchdog();
  return { ok: true };
}

function clearFixedTimers() {
  fixedRuns.forEach(run => clearTimeout(run.timer));
  fixedRuns = [];
}
function clearRandomTimers() {
  nextRandomAt = null;
  nextRandomCommand = null;
  if (randomTimer) clearTimeout(randomTimer);
  randomTimer = null;
}
function clearTimers() {
  clearFixedTimers();
  clearRandomTimers();
  if (queueTimer) clearTimeout(queueTimer);
  if (watchdogTimer) clearTimeout(watchdogTimer);
  watchdogTimer = null;
  clearCaptcha();
  queueTimer = null;
  dropQueue('timer');
  dropQueue('random');
  cancelMacros('timer');
  cancelMacros('random');
  // 上面清掉了送出佇列的計時器；佇列裡若還有觸發的指令，要重新排程
  pumpQueue();
}

// 固定、隨機兩條循環與狀態觸發共用同一個送出佇列，任兩次送出至少間隔 commandDelayMs；
// 每個項目記下來源，停掉定時時只丟掉定時的項目，不影響還在跑的觸發
function enqueue(command, source = 'timer', run = null, onSent = null, quiet = false, guard = null) {
  queue.push({ command, source, run, onSent, quiet, guard });
  pumpQueue();
}

// 定時、隨機、觸發的指令入口：單一指令照舊直接排進佇列；含 ; 或 @等待 的交給巨集執行器拆開依序送，
// 並記下是誰啟動的（owner），停止那個功能時才能只取消它自己的巨集
// onSent：指令真的送出時呼叫（巨集沒有單一的送出時刻，開始時就呼叫）
function queueCommand(command, owner, onSent = null, quiet = false) {
  if (CatworldMacro.isSequence(command)) {
    startMacro(command, owner);
    onSent?.();
  } else enqueue(command, owner, null, onSent, quiet);
}

function dropQueue(source) {
  for (let i = queue.length - 1; i >= 0; i--) {
    if (queue[i].source === source) queue.splice(i, 1);
  }
}

// 最優先：命中時勾了「最優先」的規則，指令包成 priority 巨集。最前面那個（先命中的）放行，
// 其他來源排隊的指令不送、等待中的巨集暫停（剩餘的等待時間凍結），它整段做完（含 @等待）才一起繼續；已經送出的收不回來
const currentPriority = () => [...macroRuns].find(run => run.priority) ?? null;
const isHeld = run => {
  const current = currentPriority();
  return current !== null && run !== current;
};
function startWait(run, ms) {
  run.waitUntil = Date.now() + ms;
  run.timer = setTimeout(() => advanceMacro(run), ms);
}
// 最優先的巨集開始或結束後呼叫：被壓住的巨集凍結等待，放行後接著把剩下的等待時間算完
function syncHold() {
  macroRuns.forEach(run => {
    if (isHeld(run) && run.timer) {
      clearTimeout(run.timer);
      run.timer = null;
      run.frozen = true;
      run.remaining = Math.max(0, run.waitUntil - Date.now());
      run.waitUntil = null;
    } else if (!isHeld(run) && run.frozen) {
      run.frozen = false;
      startWait(run, run.remaining);
    }
  });
}
function nextQueued() {
  const current = currentPriority();
  return current ? queue.findIndex(entry => entry.run === current) : (queue.length ? 0 : -1);
}

// 聊天指令（自動回覆 reply、劇本 tell，來源或巨集 owner 是 chat／script）與其他指令之間，再隔一段隨機的「切換間隔」，
// 和下面的間隔取較大的：真人不會在半秒內從打一句話切到下一個練功指令。聊天接聊天、其他接其他維持原本的間隔。
// 上限一定要小於 NO_REPLY_MS（8 秒無回應看門狗），不開放設定
const CHAT_OWNERS = ['chat', 'script'];
const SWITCH_GAP_MS = [1500, 4000];
const isChatEntry = entry => CHAT_OWNERS.includes(entry.source) || CHAT_OWNERS.includes(entry.run?.owner);
const switchGapMs = () => Math.round(SWITCH_GAP_MS[0] + (SWITCH_GAP_MS[1] - SWITCH_GAP_MS[0]) * Math.random());
// 巡怪的指令（單一指令或巡怪巨集拆出來的）另外再隔巡怪自己設的隨機間隔，和共用的 commandDelayMs 取較大的
let huntSettings = CatworldMapHunt.normalizeSettings(undefined);
// 巡怪紀錄「送出」行的來源；對不到的照原字串
const SOURCE_LABELS = { hunt: '巡怪', 'hunt-home': '巡怪回家', timer: '定時', random: '隨機', macro: '巨集', user: '巨集', manual: '手動', chat: '聊天回覆', script: '劇本', emote: '表情', alias: '別名', shop: '商人', scholar: '書生', appraise: '去鑑定', map3d: '3D 地圖' };
// 觸發規則送的指令（佇列裡的單一指令或觸發巨集拆出來的）；巡怪看 triggerBusy 決定要不要先等觸發做完再走
const isTriggerEntry = entry => String(entry.run?.owner ?? entry.source).startsWith('trigger:');
const TRIGGER_SETTLE_MS = 2000; // 觸發最後一個指令送出後，遊戲的結果（像房間換了）還要一點時間才回來
let lastTriggerSentAt = 0;
const sourceLabel = source => (String(source).startsWith('trigger:') ? '觸發' : SOURCE_LABELS[source] ?? source);
const isHuntEntry = entry => entry.source === 'hunt' || entry.run?.owner === 'hunt';
function pumpQueue() {
  if (queueTimer || nextQueued() < 0) return;
  const next = queue[nextQueued()];
  const switched = lastSentChat !== isChatEntry(next);
  const gap = Math.max(0, Number(settings.commandDelayMs) || 0, isHuntEntry(next) ? CatworldMapHunt.gapMs(huntSettings) : 0, switched ? switchGapMs() : 0);
  const wait = Math.max(0, lastSentAt + gap - Date.now());
  queueTimer = setTimeout(() => {
    queueTimer = null;
    // 驗證碼辨識中先不送（通過後 endCaptcha 會再 pumpQueue）
    if (!active() || presenceAttempt || captcha || checkCaptcha()) return;
    const at = nextQueued();
    if (at < 0) return;
    const [entry] = queue.splice(at, 1);
    if (entry.guard && !entry.guard()) { entry.onSent?.(false); pumpQueue(); return; }
    const result = sendCommand(entry.command);
    if (!result.ok) { stopEverything(result.error); return; }
    lastSentAt = Date.now();
    lastSentChat = isChatEntry(entry);
    if (isTriggerEntry(entry)) lastTriggerSentAt = Date.now();
    if (isHuntEntry(entry)) hunt?.noteSent(entry.command);
    equipmentUI?.noteSent(entry.command);
    gmcpNoteSent(entry.command);
    // 按下的遊戲巨集（pressed）由 noteManualSend 記成手動，其餘照來源記進巡怪紀錄；quiet 是巡怪的走路指令
    if (entry.run?.owner === PRESSED_MACRO_OWNER) noteManualSend(entry.command);
    else if (!entry.quiet) hunt?.noteCommand(entry.command, sourceLabel(entry.run?.owner ?? entry.source));
    entry.onSent?.();
    if (entry.run) {
      entry.run.pending -= 1;
      finishMacroIfDone(entry.run);
    }
    pumpQueue();
  }, wait);
}

// 固定指令：每一項各自循環，開始時先送一次，之後在「它自己的」最短～最長秒數之間隨機等一段時間再送，彼此不等
function startFixedItems() {
  if (idlePaused) return;
  fixedRuns = fixedItems().map(item => ({ item, timer: null, at: null }));
  fixedRuns.forEach(runFixedItem);
}

function runFixedItem(run) {
  if (!running) return;
  queueCommand(run.item.command, 'timer');
  const delay = CatworldTimer.delayMs(run.item);
  run.timer = setTimeout(() => runFixedItem(run), delay);
  run.at = Date.now() + delay;
}

// 隨機指令：先均勻隨機挑一個，再在「它自己的」最短～最長秒數之間隨機等一段時間，到時間才送出，然後再挑下一個
function scheduleRandomCommand() {
  if (!randomRunning || idlePaused) return;
  const item = CatworldTimer.pickRandomItem(randomItems());
  if (!item) return;
  const delay = CatworldTimer.delayMs(item);
  randomTimer = setTimeout(() => runRandomCommand(item.command), delay);
  nextRandomAt = Date.now() + delay;
  nextRandomCommand = item.command;
}

function runRandomCommand(command) {
  if (!randomRunning) return;
  queueCommand(command, 'random');
  scheduleRandomCommand();
}

// 開始任何一個功能前：停掉重複提示音（「一直響到確認」響鈴中除外，那只有「確認」能停）、清掉上一次的停止原因；沒有任何功能在跑時，
// 以目前畫面上的驗證碼數量當基準，歷史紀錄裡的提示不會被當成新的
function armDetection() {
  if (!ringing) stopRepeatBeep();
  if (!active()) {
    captchaObserver.takeRecords();
    artWatcher.clear();
    captchaCount = countCaptcha();
  }
  stopReason = '';
}

// 定時（固定指令）：只管固定指令；隨機指令是獨立的 startRandom／stopRandom
async function start(newSettings) {
  const blocked = characterBlock();
  if (blocked) {
    stopReason = blocked;
    renderPanel();
    return { ok: false, error: blocked };
  }
  clearFixedTimers();
  dropQueue('timer');
  cancelMacros('timer');
  settings = { ...settings, ...newSettings };
  armDetection();
  running = true;
  await characterStore.set({ running: true, settings, stopReason: '' });
  requestScAtStart('timer');
  startFixedItems();
  renderPanel();
  return { ok: true };
}

// 定時或隨機停止：只停自己的；兩個都沒在跑、也沒有觸發等功能時才清共用的計時器與驗證碼狀態（和以前一個開關時一樣）
function finishStop() {
  if (active()) pumpQueue();
  else clearTimers();
}
async function stop(reason = '已停止') {
  stopReason = reason;
  running = false;
  clearFixedTimers();
  dropQueue('timer');
  cancelMacros('timer');
  finishStop();
  renderPanel();
  await chrome.storage.local.set({ running: false, stopReason });
}

async function startRandom(newSettings) {
  const blocked = characterBlock();
  if (blocked) {
    stopReason = blocked;
    renderPanel();
    return { ok: false, error: blocked };
  }
  clearRandomTimers();
  dropQueue('random');
  cancelMacros('random');
  settings = { ...settings, ...newSettings };
  armDetection();
  randomRunning = true;
  await characterStore.set({ randomRunning: true, settings, stopReason: '' });
  requestScAtStart('random');
  scheduleRandomCommand();
  renderPanel();
  return { ok: true };
}

async function stopRandom(reason = '已停止') {
  stopReason = reason;
  randomRunning = false;
  clearRandomTimers();
  dropQueue('random');
  cancelMacros('random');
  finishStop();
  renderPanel();
  await chrome.storage.local.set({ randomRunning: false, stopReason });
}

// idle：進入時暫停定時、隨機與兩組觸發（只是不再送新指令，已經在跑的巨集照做完），idle 持續 durMin～durMax 分鐘後自動繼續，
// 再隔 everyMin～everyMax 分鐘又 idle。按「開始」就先 idle 一次
function pauseForIdle() {
  idlePaused = true;
  clearFixedTimers();
  clearRandomTimers();
}
function resumeFromIdle() {
  idlePaused = false;
  if (running) startFixedItems();
  if (randomRunning) scheduleRandomCommand();
  groupList.forEach(group => { if (group.on) group.engine.tick(); });
}
function beginIdling() {
  const ms = CatworldTimer.idleMs(idleSettings.durMin, idleSettings.durMax);
  pauseForIdle();
  idleState = { phase: 'idling', at: Date.now() + ms, timer: setTimeout(endIdling, ms) };
  renderPanel();
}
function endIdling() {
  if (retired || !idleState) return;
  resumeFromIdle();
  const ms = CatworldTimer.idleMs(idleSettings.everyMin, idleSettings.everyMax);
  idleState = { phase: 'working', at: Date.now() + ms, timer: setTimeout(beginIdling, ms) };
  renderPanel();
}
function startIdle(raw) {
  cancelIdle();
  idleSettings = CatworldTimer.normalizeIdle(raw);
  armDetection();
  beginIdling();
}
// resume：停止 idle 時是否讓暫停的功能繼續（全部停止或頁面作廢時不繼續）
function cancelIdle({ resume = true } = {}) {
  if (idleState) clearTimeout(idleState.timer);
  idleState = null;
  if (idlePaused) {
    idlePaused = false;
    if (resume && !retired) resumeFromIdle();
  }
  renderPanel();
}

// 狀態觸發：每秒讀一次 #monitor 的數值交給規則引擎判斷，要送的指令走共用佇列
// 氣 ÷ 最大氣 × 100（巡怪的 kee 與 3D 地圖的血條同一個算法）；讀不到回 NaN
function keePercent() {
  const stat = readStat('氣');
  return stat && stat.max > 0 ? (stat.value / stat.max) * 100 : NaN;
}

function readStat(name) {
  const ids = CatworldTriggerEngine.STATS[name];
  if (!ids) return null;
  if (ids.injury) {
    const value = readGameNumber(ids.injury);
    return Number.isFinite(value) ? { value, max: 100 } : null;
  }
  const read = id => {
    const element = document.getElementById(id);
    return element ? Number(element.textContent.replace(/[,\s]/g, '')) : NaN;
  };
  const value = read(ids.cur);
  return Number.isFinite(value) ? { value, max: read(ids.max) } : null;
}
// 遊戲狀態視窗裡的數字（逗號、空白去掉）；讀不到是 NaN
function readGameNumber(id) {
  const text = (document.getElementById(id)?.textContent || '').replace(/[,\s]/g, '');
  return text ? Number(text) : NaN;
}
// 遊戲狀態視窗裡包住每一項「目前值／上限」的元素：遊戲的 vitals.js 依滿度替它們換顏色
const STAT_COLOR_IDS = { 精: 'gin_w1', 氣: 'kee_w1', 神: 'sen_w1', 靈力: 'atman_w', 內力: 'force_w', 法力: 'mana_w', 食物: 'food_w', 飲水: 'water_w' };
// 遊戲狀態視窗（#monitor）與經驗（#exp）實際生效的顏色：數值區塊用它，隨遊戲設定的色彩主題與半透明一起變；
// 找不到元素就給空的，由 themeFrom 回到預設值，不能因此讓更新出錯
function readMonitorTheme() {
  const monitor = document.getElementById('monitor');
  const exp = document.getElementById('exp');
  // 每一項數字在遊戲裡此刻的顏色（遊戲依滿度換色）：讀對應那個包住「目前值／上限」的元素
  const statStyles = Object.fromEntries(Object.entries(STAT_COLOR_IDS).map(([name, id]) => {
    const element = document.getElementById(id);
    return [name, element && getComputedStyle(element)];
  }));
  return CatworldStatsBlock.themeFrom(monitor && getComputedStyle(monitor), exp && getComputedStyle(exp), statStyles);
}
// 遊戲的冷卻條（#perform 特攻、#busy 忙碌）：伺服器送 GMCP cooldown 時，遊戲 web.js 的 cooldown() 把元素的 innerHTML 換成一個新的子 div，
// 帶 animation-duration（web.css 的 @keyframes cooldown 從寬 100% 跑到 0，跑一次）。子 div 的 CSS 動畫還在跑＝冷卻中；讀不到元素或動畫＝不在冷卻
function cooldownRunning(id) {
  const inner = document.getElementById(id)?.firstElementChild;
  try { return Boolean(inner?.getAnimations?.().some(animation => animation.playState === 'running')); } catch { return false; }
}
function watchSpecialAttackCooldown() {
  const perform = document.getElementById('perform');
  if (!perform) return;
  perform.addEventListener('animationstart', event => {
    if (event.target === perform.firstElementChild && event.animationName === 'cooldown' && cooldownRunning('perform')) { characterAnimation?.specialAttack(); map3d?.special(); }
  });
}
// 角色忙碌：狀態欄（#status）是「忙碌」開頭（遊戲可能寫「忙碌:3」），或忙碌冷卻條（#busy）在跑
const charBusy = () => /^忙碌/.test(readStatus() ?? '') || cooldownRunning('busy');
// 「自動流程在跑」：巡怪、去鑑定、巨集、角色忙碌、驗證碼、真人驗證任一在進行（定時、隨機不算：它們本來就一直在送，要擋的是會和自動流程搶著送指令的功能）；裝備列自動讀取、商人自動 list、3D 地圖的「走過去」與方向鍵共用
const automationBusy = () => huntRunning() || macroRuns.size > 0 || charBusy() || Boolean(captcha) || presenceOpen();
function readAllStats() {
  return Object.fromEntries(Object.keys(CatworldTriggerEngine.STATS).map(name => [name, readStat(name)]));
}
// 角色狀態（#status）的文字；讀不到回 null，引擎一律當作不能觸發。哪些狀態可以觸發由規則組的 allowedStatuses 決定（預設只有「正常」）
function readStatus() {
  const element = document.getElementById('status');
  return element ? element.textContent.trim() : null;
}

// 遊戲存的巨集原文（localStorage.MACROS）；讀不到（沒有權限、頁面剛換）當作沒存過
function readGameMacros() {
  try {
    return window.localStorage.getItem('MACROS');
  } catch {
    return null;
  }
}

// 那一格的巨集文字能不能被巨集執行器解析（例如 @等待 寫錯）：不能回說明，可以回 null
const macroProblem = text => CatworldMacro.parseSteps(text).error ?? null;
// 這一組現在讀不到的 @巨集 N（規則啟用中才算），給面板的觸發列一直顯示；沒有任何 @巨集 時完全不讀遊戲存的巨集
function macroWarnings(group) {
  if (!group.on) return [];
  const rules = group.engine.snapshot().rules.filter(rule => rule.phase !== 'off' && rule.commands.some(command => CatworldMacroIO.containsMacroRef(command)));
  if (!rules.length) return [];
  const raw = readGameMacros();
  return rules.flatMap(rule => CatworldMacroIO.expandMacroRefs(rule.commands, raw, macroProblem).errors.map(error => `規則「${rule.label}」${error}`));
}

// 巡怪的指令欄（打完後、回家、吃藥、待命、整理…）也能寫「@巨集 N」：送出的當下才讀遊戲存的那一格換成它的指令；
// 讀不到的拿掉並在面板的巨集列說明原因，其他指令照送。沒有 @巨集 時原樣回傳、完全不讀遊戲存的巨集
function expandHuntCommand(command) {
  if (!CatworldMacroIO.containsMacroRef(command)) return command;
  const expanded = CatworldMacroIO.expandMacroRefs([command], readGameMacros(), macroProblem);
  if (expanded.errors.length) {
    macroNote = { text: `巡怪的指令有讀不到的 @巨集：${expanded.errors.join('；')}`, until: Date.now() + 8000 };
    renderPanel();
  }
  return expanded.commands.join(';');
}

// 兩組觸發各自獨立；送出佇列的來源記成 trigger:<組>，停掉某一組只丟掉那一組還沒送的指令
async function startTriggers(group, config) {
  const blocked = characterBlock();
  if (blocked) {
    group.note = blocked;
    renderPanel();
    return { ok: false, error: blocked };
  }
  if (!CatworldTriggerEngine.hasActiveRules(config)) {
    group.note = '沒有可用的觸發規則（項目、門檻、指令都要填）';
    renderPanel();
    return { ok: false, error: group.note };
  }
  stopTriggers(group, '');
  armDetection();
  group.config = config;
  group.note = '';
  group.engine = CatworldTriggerEngine.createEngine(config, {
    now: () => Date.now(),
    readStat,
    status: readStatus,
    send: (rawCommands, index) => {
      // 指令欄的「@巨集 N」在命中的當下才讀遊戲存的那一格換成它的指令（讀不到的拿掉、在面板的巨集列說明原因，其他指令照送）；隨機數字加在換完之後的最後一個指令
      const expanded = CatworldMacroIO.expandMacroRefs(rawCommands, readGameMacros(), macroProblem);
      if (expanded.errors.length) {
        macroNote = { text: `規則「${group.engine.snapshot().rules[index]?.label ?? ''}」的指令沒有送出：${expanded.errors.join('；')}`, until: Date.now() + 8000 };
        renderPanel();
      }
      // 最後一個指令是 @巨集 時不加隨機數字（加在整格巨集的結尾可能弄壞 @等待，要加就寫在規則自己的最後一個指令）
      const lastIsRef = rawCommands.length > 0 && CatworldMacroIO.containsMacroRef(rawCommands[rawCommands.length - 1]);
      const commands = lastIsRef ? expanded.commands : CatworldTriggerEngine.withNumber(expanded.commands, config.rules[index]?.number);
      const hasMacroRef = expanded.used > 0;
      const stops = config.rules[index]?.stopGroup === true;
      const priority = config.rules[index]?.priority === true;
      if (!stops && group.on) {
        if (priority && commands.length) startMacro(commands.join(';'), `trigger:${group.id}`, { priority: true });
        // 有 @巨集 的規則整條接成一個巨集依序送（格子裡的 ; 與 @等待 才會讓後面的指令等它做完）；沒有的照舊一個指令一個指令排
        else if (hasMacroRef) { if (commands.length) startMacro(commands.join(';'), `trigger:${group.id}`); }
        else commands.forEach(command => queueCommand(command, `trigger:${group.id}`));
        return;
      }
      // 規則勾了「命中送出後停止全部功能」：先 stopEverything（定時、隨機、兩組觸發、巡怪、巨集、Idle 全停，會丟掉還沒送的指令，所以要在排指令之前停；
      // 在線獎勵的自動領取走自己的計時器，不受影響），再把這次的指令當巨集送出：巨集執行中算 active()，其他都停了最後一個指令才送得出去。
      // 同一輪有好幾條規則一起送出時只停一次（再停會把前一條剛啟動的巨集取消掉），
      // 停了之後同一輪才送出的其他規則也走巨集，它們的指令才送得出去；只勾停止、沒填指令的規則就只停止
      if (group.on) {
        const note = `規則「${group.engine.snapshot().rules[index].label}」命中，已依設定停止全部功能（在線獎勵照常自動領取）`;
        stopEverything(note);
        group.note = note;
      }
      if (commands.length) startMacro(commands.join(';'), `trigger:${group.id}`, { priority });
    },
    onDisable: (index, label, reason) => alertOnly(`${group.name}觸發規則「${label}」已停用：${reason}`),
  });
  group.on = true;
  syncScriptAuto();
  syncEmote();
  await saveGroupConfig(group.id, config);
  if (!idlePaused) group.engine.tick();
  group.timer = setInterval(() => { if (!idlePaused) group.engine.tick(); }, 1000);
  renderPanel();
  return { ok: true };
}

// 兩組的設定存在同一個 storage key，各寫各的那一組，不覆蓋另一組
async function saveGroupConfig(id, config) {
  const { triggerGroupSettings } = await characterStore.get('triggerGroupSettings');
  await characterStore.set({ triggerGroupSettings: { ...triggerGroupSettings, [id]: config } });
}

function stopTriggers(group, note = '已停止') {
  group.on = false;
  syncScriptAuto();
  syncEmote();
  if (group.id === 'practice') cancelMacros('emote');
  clearInterval(group.timer);
  group.timer = null;
  dropQueue(`trigger:${group.id}`);
  cancelMacros(`trigger:${group.id}`);
  group.note = note;
  renderPanel();
}

// 驗證碼或送出失敗：定時與兩組觸發、巨集一起停
function stopEverything(reason) {
  cancelPresenceAttempt();
  stopCount += 1;
  cancelIdle({ resume: false });
  groupList.forEach(group => stopTriggers(group));
  hunt?.stop(reason);
  appraise?.stop(reason);
  cancelMacros();
  cancelChatReplies();
  cancelScript();
  stopRandom(reason);
  return stop(reason);
}

// 遊戲巨集的 @等待：按下有等待的巨集鍵時，在遊戲處理之前攔下來，自己照順序執行。
// 指令走同一個送出佇列（遵守指令間隔、驗證碼偵測、看門狗），等待時不擋住其他功能，別的來源的指令可以插進來。
// 一個巨集的「執行」要到最後一個指令真的送出才算結束（active() 才不會在最後一個指令還在排隊時就變成 false）
function startMacro(text, owner = 'user', { priority = false, onEnd = null } = {}) {
  const parsed = CatworldMacro.parseSteps(text);
  if (parsed.error) {
    macroNote = { text: `巨集沒有執行：${parsed.error}`, until: Date.now() + 8000 };
    renderPanel();
    return false;
  }
  armDetection();
  macroNote = null;
  const run = { owner, priority, steps: parsed.steps, index: 0, pending: 0, timer: null, waitUntil: null, nextCommand: null, frozen: false, remaining: 0, onEnd };
  macroRuns.add(run);
  syncHold();
  advanceMacro(run);
  renderPanel();
  return true;
}

function advanceMacro(run) {
  run.timer = null;
  run.waitUntil = null;
  run.frozen = false;
  while (run.index < run.steps.length) {
    const step = run.steps[run.index++];
    if (step.wait) {
      const ms = CatworldMacro.waitMs(step.wait);
      run.waitUntil = Date.now() + ms;
      run.nextCommand = run.steps.slice(run.index).find(next => next.command !== undefined)?.command ?? null;
      if (isHeld(run)) {
        run.frozen = true;
        run.remaining = ms;
      } else {
        startWait(run, ms);
      }
      return;
    }
    run.pending += 1;
    enqueue(step.command, 'macro', run);
  }
  finishMacroIfDone(run);
}

function finishMacroIfDone(run) {
  if (run.index >= run.steps.length && run.pending === 0 && !run.timer && !run.frozen) {
    macroRuns.delete(run);
    syncHold();
    pumpQueue();
    run.onEnd?.(true);
  }
}

// 不帶 owner 就全部取消（驗證碼、停止一切）；帶 owner 只取消那個功能啟動的（停止定時時不能順手取消使用者按的巨集）
function cancelMacros(owner) {
  const gone = [...macroRuns].filter(run => owner === undefined || run.owner === owner);
  gone.forEach(run => { clearTimeout(run.timer); macroRuns.delete(run); });
  syncHold();
  for (let i = queue.length - 1; i >= 0; i--) {
    if (queue[i].run && gone.includes(queue[i].run)) queue.splice(i, 1);
  }
  if (owner === undefined) dropQueue('macro');
  pumpQueue();
  gone.forEach(run => run.onEnd?.(false));
}

// 隨機表情（emote-pick.js）：一組 1～3 個相關的表情接成一個巨集送出（owner emote，停止一切、驗證碼、retire 都會取消）。
// 上一組（emoteLast，STATUS 回給設定頁）與前兩組做過的（emoteRecent，下一組不用）只存在頁面記憶體裡
let emoteLast = null;
let emoteRecent = [];
// 回 { commands } 或 { error }
function doEmote() {
  const group = CatworldEmote.pick({ recent: emoteRecent.flat() });
  if (!group.commands.length) return { error: '沒有可以做的表情（表情資料是空的）' };
  if (!startMacro(CatworldEmote.macroText(group.commands), 'emote')) return { error: '沒有送出（巨集格式不對）' };
  emoteLast = { at: Date.now(), commands: group.commands };
  emoteRecent = [group.commands, ...emoteRecent].slice(0, 2);
  console.info(`[catworld] 隨機表情：${group.commands.join('、')}`);
  return { commands: group.commands };
}
// 驗證碼或真人驗證正在處理：不做表情（回原因，沒有就是 null）
const emoteBlocked = () => (captcha || presenceOpen() || /驗證/.test(stopReason || '') ? '驗證碼或真人驗證處理中，不做表情' : null);
// 練功時自動做（emoteSettings 開著、「練功」觸發組開著才作用）：開始後先暖機 WARMUP_MS，之後每 ROLL_MS 擲一次，chance％ 中；
// 距上一組（自動或試做）不到 MIN_GAP_MS、巡怪在跑、Idle、驗證碼或真人驗證、角色狀態不在練功組允許的狀態裡，這次就放棄，下一次照常再擲。
// 條件消失（停止練功、關掉開關）時 syncEmote 清掉計時器，再開始會重新暖機
const EMOTE_KEY = CatworldEmote.SETTINGS_KEY;
let emoteSettings = CatworldEmote.normalizeSettings();
let emoteWarm = null;
let emoteRoll = null;
const emoteWanted = () => emoteSettings.enabled && triggerGroups.practice?.on === true;
function stopEmoteAuto() {
  clearTimeout(emoteWarm);
  clearInterval(emoteRoll);
  emoteWarm = null;
  emoteRoll = null;
}
function rollEmote() {
  if (!emoteWanted()) { stopEmoteAuto(); return; }
  if (Math.random() * 100 >= emoteSettings.chance) return;
  if (emoteLast && Date.now() - emoteLast.at < CatworldEmote.MIN_GAP_MS) return;
  if (idlePaused || hunt?.on() || emoteBlocked() || triggerGroups.practice.engine?.statusBlock()) return;
  doEmote();
}
function syncEmote() {
  if (!emoteWanted()) { stopEmoteAuto(); return; }
  if (emoteWarm || emoteRoll) return;
  emoteWarm = setTimeout(() => {
    emoteWarm = null;
    emoteRoll = setInterval(rollEmote, CatworldEmote.ROLL_MS);
  }, CatworldEmote.WARMUP_MS);
}

// 蒐集到的怪物位置：內建加個人（只在讀取時合併）
const mapStore = async () => CatworldMapCollect.withBuiltin((await chrome.storage.local.get('mapMonsters')).mapMonsters);
// 面板巡怪列沒在巡時的跨區狀態文字（CatworldMapHunt.chainStatus）：面板每秒重畫時最多每 HUNT_CHAIN_NOTE_MS 重讀一次設定、路線與區名
const HUNT_CHAIN_NOTE_MS = 2000;
let huntChainNote = '';
// 可 ride 的格子（CatworldMapCollect.RIDE_KEY）：面板按鈕用，顯示目前這一格記過沒有；按了之後的訊息在巡怪列顯示 RIDE_NOTE_MS
const RIDE_NOTE_MS = 4000;
let rideStore = {};
let rideNote = null;
let rideWrite = Promise.resolve();
function toggleRideHere() {
  const key = CatworldMapCollect.currentRoom(document)?.key;
  const say = text => { rideNote = { text, until: Date.now() + RIDE_NOTE_MS }; renderPanel(); };
  if (!key) { say('讀不到目前的房間，要開著地圖視窗'); return; }
  const K = CatworldMapCollect.RIDE_KEY;
  // 讀改寫排成一條：連按兩次不會互相蓋掉
  rideWrite = rideWrite.then(async () => {
    const result = CatworldMapCollect.toggleRideRoom((await chrome.storage.local.get(K))[K], key);
    await chrome.storage.local.set({ [K]: result.store });
    rideStore = result.store;
    say(result.added ? `已記 ${key} 為可 ride 格子` : `已取消 ${key} 的可 ride`);
  }).catch(() => say('存不進去，沒有記錄'));
}
const rideHere = () => {
  const key = CatworldMapCollect.currentRoom(document)?.key;
  return !!key && (rideStore[key.slice(0, key.indexOf('/'))] || []).includes(key);
};
let huntChainNoteAt = 0;
// 清本區掃描紀錄與怪物紀錄（自己蒐集的，內建的清不到）：第一次按只報數量並待命 RIDE_NOTE_MS，窗內同一區再按才清；
// 寫入排進 visitedWrite，和掃描的寫入不會互相蓋掉。怪物紀錄一起清，清完按「掃描」才會照實際看到的重記（掃描只補不刪）
let visitedClearArmed = null;
function clearVisitedHere() {
  const say = text => { rideNote = { text, until: Date.now() + RIDE_NOTE_MS }; renderPanel(); };
  const area = gmcpLocation()?.area ?? CatworldMapHuntUI.visibleArea(document);
  if (!area) { visitedClearArmed = null; say('讀不到目前的區域'); return; }
  const armed = visitedClearArmed?.area === area && Date.now() <= visitedClearArmed.until;
  visitedClearArmed = null;
  const K = CatworldMapHunt.VISITED_KEY;
  const M = CatworldMapCollect.STORAGE_KEY;
  visitedWrite = visitedWrite.catch(() => {}).then(async () => {
    const data = await chrome.storage.local.get([K, M]);
    const result = CatworldMapHunt.clearVisitedArea(data[K], area);
    const mobs = CatworldMapCollect.clearArea(data[M], area);
    if (!result.removed && !mobs.removed) { say('這一區沒有掃描紀錄，也沒有自己蒐集的怪物紀錄'); return; }
    const what = `${area} 的 ${result.removed} 間掃描紀錄與 ${mobs.removed} 間怪物紀錄`;
    if (!armed) {
      visitedClearArmed = { area, until: Date.now() + RIDE_NOTE_MS };
      say(`再按一次清除 ${what}`);
      return;
    }
    await chrome.storage.local.set({ ...(result.removed ? { [K]: result.store } : {}), ...(mobs.removed ? { [M]: mobs.store } : {}) });
    say(`已清除 ${what}`);
  }).catch(() => say('存不進去，沒有清除'));
}
function refreshHuntChainNote() {
  if (Date.now() - huntChainNoteAt < HUNT_CHAIN_NOTE_MS) return;
  huntChainNoteAt = Date.now();
  const H = CatworldMapHunt;
  // 孤兒程式（擴充功能重新載入後）讀儲存會直接丟例外：包起來，面板重畫不能因此中斷
  Promise.resolve().then(() => Promise.all([characterStore.get([H.SETTINGS_KEY, H.CHAIN_KEY]), mapStore()])).then(([data, store]) => {
    const names = {};
    CatworldMapCollect.rows(store).forEach(row => { names[row.area] ||= row.areaName || ''; });
    const text = H.chainStatus(H.normalizeSettings(data[H.SETTINGS_KEY]), data[H.CHAIN_KEY], names);
    if (text !== huntChainNote) { huntChainNote = text; renderPanel(); }
  }).catch(() => {});
}
// 送一個指令給遊戲並收它的回應文字（巡怪的 l 與 finger 用）：收集 #content 新增的文字，出現 ASK_PATTERN 的內容之後再安靜
// ASK_QUIET_MS 就交出去；一直等不到就在 ASK_MAX_MS 後交出目前收到的（可能是空的）。指令走共用送出佇列（來源 hunt）
const ASK = {
  buffs: { pattern: /你目前的特殊狀態如下/, quietMs: 600 },
  look: { pattern: /出口是/, quietMs: 400, fallback: { pattern: CatworldHuntParse.ROOM_TITLE, quietMs: 1500 } }, // 沒有出口行的房間（祕洞）：有標題、安靜 1.5 秒就交出去，不等到 ASK_MAX_MS
  finger: { pattern: /權限等級|沒有這個玩家/, quietMs: 250 },
  time: { pattern: /台北時間為/, quietMs: 250 },
  inventory: { pattern: /載重\s*\d+/, quietMs: 400 },
  ids: { pattern: /別稱如下/, quietMs: 400 },
  bag: { pattern: /裡面有\s*[：:]|[(（][^()（）]*bag[^()（）]*[)）]|沒有|找不到|看不到/i, quietMs: 400 }, // l <袋子>：有東西時是「裡面有：」之後一行一樣；空袋或沒這個袋子的字樣沒有樣本，靠表頭那行的 (… bag) 與常見的否定字
  take: { pattern: /(^|\n)\s*你從.+?中拿出/, quietMs: 100, maxMs: 4000 }, // get <物品> from <袋子> 成功的字樣（論壇樣本）；失敗的字樣不知道，4 秒內沒看到就算失敗
  secure: { pattern: /標記|沒有|找不到|什麼/, quietMs: 250 },
  give: { pattern: /你給|沒有|找不到|什麼|不在|太重/, quietMs: 250 },
  put: { pattern: /放進|裝不下|滿|放不|只能|沒有|找不到|什麼|不能/, quietMs: 250 },
  sell: { pattern: /賣掉|沒有|什麼|不能/, quietMs: 1000 },
  alias: { pattern: /你目前設定的 alias 有/, quietMs: 600 },
  sc: { pattern: /靈性\s*[：:]\s*\d+/, quietMs: 250 },
  sk: { pattern: /你目前所學過的技能/, quietMs: 600 },
  aliasPage: { pattern: /\s=\s|未完繼續/, quietMs: 600 }, // 別名列表的第二頁以後：沒有標題，有別名行或分頁提示就算到了
  skPage: { pattern: /\(\s*[\w.-]+\s*\)\s*-|未完繼續/, quietMs: 600 }, // sk 的第二頁以後：有技能行或分頁提示就算到了
};
const ASK_MAX_MS = 8000;
const addedText = records => CatworldZapMobs.textFromAdded(records.flatMap(record => (record.type === 'characterData'
  ? [record.target.textContent || '']
  : Array.from(record.addedNodes, node => node.textContent || ''))));
// send(onSent)：怎麼送出（預設排進巡怪的佇列；送出那一刻要呼叫 onSent，之後的輸出才算這個指令的回應）
let stopCount = 0; // 停止一切的次數：進行中的多步流程（驗證按鈕翻頁）每送下一步前比對，停過就不再送
function askGame(command, kind, send = onSent => enqueue(command, 'hunt', null, onSent)) {
  return new Promise(resolve => {
    let text = '';
    let sent = false;
    let quiet = null;
    let limit = null;
    const done = () => {
      observer.disconnect();
      clearTimeout(quiet);
      clearTimeout(limit);
      resolve(text);
    };
    const observer = new MutationObserver(records => {
      if (!sent) return;
      text += addedText(records);
      const rule = ASK[kind].pattern.test(text) ? ASK[kind] : ASK[kind].fallback?.pattern.test(text) ? ASK[kind].fallback : null;
      if (rule) {
        clearTimeout(quiet);
        quiet = setTimeout(done, rule.quietMs);
      }
    });
    observer.observe(document.getElementById('content'), { subtree: true, childList: true, characterData: true });
    limit = setTimeout(done, ASK[kind].maxMs ?? ASK_MAX_MS);
    send(() => { sent = true; });
  });
}
// 設定頁的驗證按鈕：送 alias 讀遊戲的別名列表。列表長時遊戲每頁最後印「== 未完繼續 N% ==」並等 Enter（分頁位置會隨列表長度變，只看這個提示，不數行數）：
// 有提示就送 Enter（空白行）讀下一頁，最多 ALIAS_MAX_PAGES 頁；讀到最後一頁（沒有提示）遊戲自己結束分頁，什麼都不多送；
// 滿頁數還有提示才送 q 離開。每送下一步前確認這段期間沒有停止一切、驗證碼、真人驗證，有就不再送（停在分頁裡由玩家自己處理）
const ALIAS_MAX_PAGES = 10;
const ALIAS_PAGE_PROMPT = /未完繼續/;
const sendAliasStep = command => onSent => { if (startMacro(command, 'alias')) onSent(); };
async function readAliasList() {
  const startedAt = stopCount;
  const interrupted = () => stopCount !== startedAt || !!captcha || presenceOpen();
  let page = await askGame('alias', 'alias', sendAliasStep('alias'));
  let text = page;
  for (let pages = 1; ALIAS_PAGE_PROMPT.test(page); pages += 1) {
    if (interrupted()) return { text, tooLong: false };
    if (pages >= ALIAS_MAX_PAGES) {
      startMacro('q', 'alias');
      return { text, tooLong: true };
    }
    page = await askGame('<enter>', 'aliasPage', sendAliasStep('<enter>'));
    text += `\n${page}`;
  }
  return { text, tooLong: false };
}
// 面板「書生助手」開關：打開時做一次開始前檢查（sc 讀靈性、sk 第一行的技能數；有沒有六脈要看全部技能，six-vein-sword 照字母排在後面的頁，所以和 alias 一樣送 Enter 讀到最後一頁，滿頁數才送 q），技能數超過上限就不開並警告，不自動 abandon。
// 每次重新整理頁面都是關的，要再打開才會再檢查；用巨集送（和 alias 一樣閒置時也送得出去）
const SCHOLAR_SUCCESS_KEY = 'scholarSuccess';
const SCHOLAR_GOAL = 3;
let scholarHelper = { on: false, checking: false, text: '', level: '' };
const sendScholarStep = command => onSent => { if (startMacro(command, 'scholar')) onSent(); };
// 書生的購買指令（解謎面板物品清單）：整串當一個巨集送（@巨集 N 送出當下展開），等到最後一個指令送出才回 true；沒有啟動或被取消（停止、驗證碼）回 false
const runScholarMacro = text => new Promise(resolve => { if (!startMacro(expandHuntCommand(text), 'scholar', { onEnd: resolve })) resolve(false); });
async function checkScholarStart() {
  const S = CatworldScholar;
  const spirit = S.parseSpirit(await askGame('sc', 'sc', sendScholarStep('sc')));
  if (spirit === null) return { ok: false, text: '讀不到 sc 的靈性，沒有開啟' };
  let page = await askGame('sk', 'sk', sendScholarStep('sk'));
  let skText = page;
  for (let pages = 1; ALIAS_PAGE_PROMPT.test(page); pages += 1) {
    if (pages >= ALIAS_MAX_PAGES) { startMacro('q', 'scholar'); break; }
    page = await askGame('<enter>', 'skPage', sendScholarStep('<enter>'));
    skText += `\n${page}`;
  }
  const skills = S.parseSkillCount(skText);
  if (!skills) return { ok: false, text: '讀不到 sk 的技能數，沒有開啟' };
  const verdict = S.canStart({ spirit, skills: skills.count, hasSixVein: skills.hasSixVein });
  if (!verdict.ok) return { ok: false, text: `技能數 ${skills.count}、靈性 ${spirit}，要先 abandon ${verdict.abandon} 個技能` };
  return { ok: true };
}
async function toggleScholarHelper() {
  if (scholarHelper.checking) return;
  if (scholarHelper.on) {
    scholarHelper = { on: false, checking: false, text: '', level: '' };
    scholarStop();
    renderPanel();
    return;
  }
  scholarHelper = { on: false, checking: true, text: '檢查技能數與靈性…', level: '' };
  renderPanel();
  try {
    const result = await checkScholarStart();
    if (!result.ok) {
      scholarHelper = { on: false, checking: false, text: result.text, level: 'warn' };
    } else {
      const done = (await chrome.storage.local.get(SCHOLAR_SUCCESS_KEY))[SCHOLAR_SUCCESS_KEY]?.[characterName()] ?? 0;
      scholarHelper = { on: true, checking: false, text: `已成功 ${done}／${SCHOLAR_GOAL}`, level: '' };
    }
  } catch (error) {
    scholarHelper = { on: false, checking: false, text: '檢查失敗，沒有開啟', level: 'warn' };
  }
  renderPanel();
}
// 書生助手開著時（手動走路、巡怪、掃描都算）遇到書生就自動處理，狀態：idle → pending（送了 follow dire，等「跟隨」）→ following → handling（認東西、讀 i）→ giving（送了 give，等結果）→ following。
// 判讀在 scholar.js（classifyLine、matchRequest、findOwned）；只看行首的書生句，頻道轉貼不算。逾時：跟隨 8 秒沒回應、給了 20 秒沒結果、出現後 3 分鐘沒說話也沒消失，都記錄、警報、回 idle。
// 巡怪中被怪打時的處理不在這裡（遊戲角色自己會還手）
const SCHOLAR_FOLLOW_MS = 8000;
const SCHOLAR_GIVE_MS = 20000;
const SCHOLAR_SILENT_MS = 3 * 60 * 1000;
const SCHOLAR_BODY_FRESH_MS = 60 * 1000;
let scholarFlow = { state: 'idle', request: null, lastLine: null, timers: {} };
let scholarBody = { at: 0, text: '' };
const scholarSend = command => startMacro(command, 'scholar', { priority: true });
function scholarClear(...names) {
  names.forEach(name => { clearTimeout(scholarFlow.timers[name]); delete scholarFlow.timers[name]; });
}
function scholarStop() {
  scholarClear('follow', 'give', 'silent');
  if (scholarFlow.state !== 'idle') scholarSend('follow none');
  scholarFlow = { state: 'idle', request: null, lastLine: null, timers: {} };
}
// 紀錄（巡怪跑著才寫進巡怪紀錄）、面板那一行、警報：warn 響鈴＋閃標題＋系統與 LINE 通知；info 只送通知（不響）
function scholarNotify(text, level = '', panelText = text) {
  console.log('[catworld] 書生：', text);
  if (hunt?.on()) hunt.recordLine('書生', text);
  scholarHelper = { ...scholarHelper, text: panelText, level };
  renderPanel();
  alertOnly(`書生：${text}`, '⚠ 書生', { silent: level !== 'warn', heading: '六脈神劍', category: level === 'warn' ? 'scholarWarn' : 'scholarInfo' });
}
function scholarTimeout(text) {
  annotateScholar({ result: 'timeout' });
  scholarNotify(text, 'warn');
  scholarStop();
}
function scholarFollow() {
  scholarFlow.state = 'pending';
  scholarSend('follow dire');
  scholarFlow.timers.follow = setTimeout(() => scholarTimeout('送了 follow dire，8 秒沒看到跟隨的回應'), SCHOLAR_FOLLOW_MS);
  scholarFlow.timers.silent = setTimeout(() => scholarTimeout('書生出現 3 分鐘沒說話也沒消失，不等了'), SCHOLAR_SILENT_MS);
}
function scholarStep(text) {
  if (!/書生|六脈/.test(text)) return;
  text.split(/\r?\n/).forEach(line => {
    const hit = CatworldScholar.classifyLine(line);
    if (hit) scholarEvent(hit);
  });
}
function scholarEvent(hit) {
  const flow = scholarFlow;
  if (hit.kind === 'appear') {
    if (flow.state !== 'idle') return;
    scholarNotify('遇到落魄書生，跟上去');
    scholarFollow();
  } else if (hit.kind === 'followed') {
    if (flow.state !== 'pending') return;
    scholarClear('follow');
    flow.state = 'following';
    if (flow.request) scholarRequest(flow.request);
    flow.request = null;
  } else if (hit.kind === 'request') {
    if (flow.state === 'idle') scholarFollow();
    if (flow.state === 'pending') flow.request = hit;
    else if (flow.state === 'following') scholarRequest(hit);
  } else if (hit.kind === 'success') {
    scholarSucceeded(); // 「恭喜你對六脈神劍有所領悟了」只對自己說：玩家手動給的也算一次
  } else if (hit.kind === 'failed') {
    if (flow.state !== 'giving') return;
    scholarClear('give');
    flow.state = 'following';
    flow.lastLine = null;
    annotateScholar({ result: 'failed' });
    scholarNotify('沒解成（有緣無份），不算次數');
  } else if (hit.kind === 'already') {
    scholarHelper = { on: false, checking: false, text: '', level: '' };
    scholarStop();
    annotateScholar({ result: 'already' });
    scholarNotify('已經解滿六脈，助手關閉', '', '已解滿');
  } else if (hit.kind === 'vanish') {
    if (flow.state !== 'idle') scholarStop();
  }
}
// 設定「袋子」裡每個袋子的 l 輸出 [{ bag, text }]（沒設定回 []）；袋子沒回應 text 是空字串
const SCHOLAR_TAKEN = ASK.take.pattern;
async function readScholarBags() {
  const key = CatworldMapHunt.SETTINGS_KEY;
  const refs = CatworldMapHunt.bagList(CatworldMapHunt.normalizeSettings((await characterStore.get(key))[key]));
  const bags = [];
  for (const bag of refs) bags.push({ bag, text: await askGame(`l ${bag}`, 'bag', sendScholarStep(`l ${bag}`)) });
  return bags;
}
async function scholarRequest(hit) {
  const flow = scholarFlow;
  if (hit.line === flow.lastLine) return;
  flow.lastLine = hit.line;
  flow.state = 'handling';
  scholarClear('silent');
  const match = CatworldScholar.matchRequest(hit.item, CatworldScholarItems.map(item => item[0]));
  if (!match.name) {
    flow.state = 'following';
    annotateScholar({ matched: null, result: 'unrecognised' });
    scholarNotify(`認不出書生要什麼（${hit.item}），沒有給`, 'warn');
    return;
  }
  if (Date.now() - scholarBody.at > SCHOLAR_BODY_FRESH_MS) {
    const read = await askGame('i', 'inventory', sendScholarStep('i'));
    if (/載重\s*\d+/.test(read)) scholarBody = { at: Date.now(), text: read };
  }
  const stale = () => scholarFlow !== flow || flow.state !== 'handling';
  if (stale()) return;
  let found = CatworldScholar.locateItem(match.name, scholarBody.text, []);
  let bagCount = 0;
  if (!found) { // 身上沒有才去讀袋子
    const bags = await readScholarBags();
    if (stale()) return;
    bagCount = bags.length;
    found = CatworldScholar.locateItem(match.name, scholarBody.text, bags);
  }
  if (!found) {
    flow.state = 'following';
    annotateScholar({ matched: match.name, result: 'missing' });
    scholarNotify(`書生要${match.name}，${bagCount ? '身上和袋子都沒有' : '身上沒有'}，沒有給`, 'warn');
    return;
  }
  let ref = found.ref;
  if (found.where === 'bag') {
    const take = `get ${found.ref} from ${found.bag}`;
    const out = await askGame(take, 'take', sendScholarStep(take));
    if (stale()) return;
    if (!SCHOLAR_TAKEN.test(out)) {
      flow.state = 'following';
      annotateScholar({ matched: match.name, result: 'missing' });
      scholarNotify(`從袋子拿不出${match.name}（${take}），沒有給`, 'warn');
      return;
    }
    // 拿出來後用單純的 id 給；身上本來就有同 id 的別樣東西時，重讀 i 用它算出的 ref
    ref = found.id;
    if (CatworldHuntParse.parseInventory(scholarBody.text).some(item => item.id.toLowerCase() === found.id.toLowerCase())) {
      const read = await askGame('i', 'inventory', sendScholarStep('i'));
      if (stale()) return;
      const again = /載重\s*\d+/.test(read) ? CatworldScholar.findOwned(read, match.name) : null;
      if (again) ref = again.ref;
    }
  }
  annotateScholar({ matched: match.name });
  scholarBody.at = 0; // 給出去之後背包的順序會變，下次重讀
  flow.state = 'giving';
  scholarSend(`give dire ${ref}`);
  scholarNotify(`書生要${match.name}（${hit.item}），${found.where === 'bag' ? `從${found.bag}拿出來，` : ''}give dire ${ref}`, '', scholarHelper.text);
  flow.timers.give = setTimeout(() => scholarTimeout(`給了${match.name}，20 秒沒有結果`), SCHOLAR_GIVE_MS);
}
async function scholarSucceeded() {
  const flow = scholarFlow;
  scholarClear('give');
  flow.state = 'following';
  flow.lastLine = null;
  annotateScholar({ result: 'success' });
  const who = characterName();
  const all = (await chrome.storage.local.get(SCHOLAR_SUCCESS_KEY))[SCHOLAR_SUCCESS_KEY] ?? {};
  const done = (all[who] ?? 0) + 1;
  await chrome.storage.local.set({ [SCHOLAR_SUCCESS_KEY]: { ...all, [who]: done } });
  if (done >= SCHOLAR_GOAL) {
    scholarHelper = { on: false, checking: false, text: '', level: '' };
    scholarStop();
    scholarNotify(`成功 ${done}／${SCHOLAR_GOAL}，六脈解滿，助手關閉`, '', `已成功 ${done}／${SCHOLAR_GOAL}`);
  } else {
    scholarNotify(`成功 ${done}／${SCHOLAR_GOAL}`, '', `已成功 ${done}／${SCHOLAR_GOAL}`);
  }
}
// 不算「別人」的 ID：設定頁的白名單加上自動學到的 NPC
async function learnedNpcs() {
  const list = (await chrome.storage.local.get(CatworldMapHunt.NPCS_KEY))[CatworldMapHunt.NPCS_KEY];
  return Array.isArray(list) ? list.filter(id => typeof id === 'string') : [];
}
// 回傳小寫的 ID 集合（英文 ID 不分大小寫）
async function huntNpcs() {
  const { [CatworldMapHunt.SETTINGS_KEY]: saved } = await characterStore.get(CatworldMapHunt.SETTINGS_KEY);
  return new Set([...CatworldMapHunt.splitIds(CatworldMapHunt.normalizeSettings(saved).npcWhitelist), ...await learnedNpcs()].map(id => id.toLowerCase()));
}
async function learnHuntNpc(id) {
  const learned = await learnedNpcs();
  const name = id.toLowerCase();
  if (!learned.some(known => known.toLowerCase() === name)) await chrome.storage.local.set({ [CatworldMapHunt.NPCS_KEY]: [...learned, name] });
}
// 掃描走過的房間：讀改寫排成一條佇列（連續幾間很快，各自先讀再寫會互相蓋掉）
let visitedWrite = Promise.resolve();
function markHuntVisited(key, state) {
  visitedWrite = visitedWrite.catch(() => {}).then(async () => {
    const stored = CatworldMapHunt.normalizeVisited((await chrome.storage.local.get(CatworldMapHunt.VISITED_KEY))[CatworldMapHunt.VISITED_KEY]);
    await chrome.storage.local.set({ [CatworldMapHunt.VISITED_KEY]: { ...stored, [key]: { at: Date.now(), state } } });
  });
  return visitedWrite;
}
// 巡怪、掃描讀到的房間描述 → 戶外／室內（見 scholar.js 的 isOutdoor）：{ "區域/房間": { outdoor, at } }，後讀的蓋掉先讀的；讀不出來（null）不記。讀改寫同樣排成一條佇列
let outdoorWrite = Promise.resolve();
function markHuntOutdoor(key, lookText) {
  const outdoor = CatworldScholar.isOutdoor(lookText);
  if (outdoor === null) return Promise.resolve();
  outdoorWrite = outdoorWrite.catch(() => {}).then(async () => {
    const storageKey = CatworldScholar.OUTDOOR_KEY;
    const stored = (await chrome.storage.local.get(storageKey))[storageKey];
    const rows = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
    await chrome.storage.local.set({ [storageKey]: { ...rows, [key]: { outdoor, at: Date.now() } } });
  });
  return outdoorWrite;
}
// 手動走路也記戶外格子：玩家自己從輸入框（或遊戲巨集按鍵）送出「一個指令」（不是用 ; 接的一串、沒有空白，所以 run、enter crack 都不算）之後
// MANUAL_OUTDOOR_WINDOW_MS 內出現出口行，就把這段期間的輸出交給 isOutdoor，等地圖捲到那一格（MANUAL_OUTDOOR_SETTLE_MS）再用目前那一格記。
// 一次只有一段描述、地圖也停在那一格，不會記錯格子；巡怪、掃描進行中不記（它們自己會記）。先看有沒有「出口是」，大部分輸出在這一步就跳過
const MANUAL_OUTDOOR_WINDOW_MS = 4000;
const MANUAL_OUTDOOR_SETTLE_MS = 600;
const MANUAL_OUTDOOR_TEXT_MAX = 6000;
let manualOutdoor = null; // { at, text, exits, timer }
function armManualOutdoor(raw) {
  const command = String(raw ?? '').trim();
  if (manualOutdoor) clearTimeout(manualOutdoor.timer);
  manualOutdoor = command && !/[;\s]/.test(command) ? { at: Date.now(), text: '', exits: false, timer: null } : null;
}
function watchManualOutdoor(text) {
  const watch = manualOutdoor;
  if (!watch || !text) return;
  if (hunt?.on() || (!watch.exits && Date.now() - watch.at > MANUAL_OUTDOOR_WINDOW_MS)) { manualOutdoor = null; return; }
  watch.text = (watch.text + text).slice(-MANUAL_OUTDOOR_TEXT_MAX);
  if (!watch.exits && !/出口是/.test(text)) return;
  watch.exits = true;
  clearTimeout(watch.timer);
  watch.timer = setTimeout(() => {
    if (manualOutdoor !== watch) return;
    manualOutdoor = null;
    const key = CatworldMapCollect.currentRoom(document)?.key;
    if (key && !hunt?.on()) markHuntOutdoor(key, watch.text).catch(() => {});
  }, MANUAL_OUTDOOR_SETTLE_MS);
}
// 走進房間時出口行（「這裡明顯的出口是 …」「這裡唯一的出口是 …」）有上下樓（up、down、帶方向的 northup…），記給目前的房間：map3dExits＝{ "區域/房間": [出口指令…] }，
// 記下那間房的全部出口（要分得出單純的 north 和 northup，3D 地圖才知道地圖上往北的路要送 nu），出口行裡沒有上下樓的房間不記（原本記過的拿掉）。
// 全域（地圖資料，和 mapMonsters 一樣不分角色）。和手動記戶外格子一樣等 MAP3D_EXITS_SETTLE_MS，讓位置跟上；這段時間內出現好幾段出口行（run 連走、打字快）只用最後一段：那就是最後停下來、等完時所在的那間
const MAP3D_EXITS_KEY = 'map3dExits';
const MAP3D_EXITS_MAX = 3000; // 最多記這麼多間，超過就丟最舊的
const MAP3D_EXITS_SETTLE_MS = 600;
const MAP3D_EXIT_LINE = /^[ \t]*這裡(?:明顯的出口是|唯一的出口是)[^\n]*/gm;
// 同一段房間畫面也記「這間房真的看到的怪物」（只放記憶體，不存檔）：map3dSeen＝{ roomKey, names（名稱(ID)）, mobs（每隻的 full、state〔<…> 裡的字〕、position〔第幾個 ※ 怪物行〕） }，3D 地圖只在自己還在那間房時畫成小人；
// 之後再有房間畫面（走進來、l）就整個換掉，所以打死的下一次 l 就沒了。解析沿用巡怪的 parseLook（出口行之後的怪物行）
let map3dSeen = null;
let exitWatch = null; // { line（最後一段出口行）, text（最後一段出口行起到現在的輸出）, timer }
function watchExits(text) {
  if (!text) return;
  const lines = text.match(MAP3D_EXIT_LINE) ?? [];
  if (!exitWatch && !lines.length) return;
  exitWatch ??= { line: '', text: '', timer: null, rowsOpen: false };
  noteRiders(text, exitWatch); // 連走時每一間都記，不等下面的定時器
  if (lines.length) { exitWatch.line = lines[lines.length - 1]; exitWatch.text = text.slice(text.lastIndexOf(exitWatch.line)); } else exitWatch.text = (exitWatch.text + text).slice(0, 6000);
  clearTimeout(exitWatch.timer);
  const watch = exitWatch;
  watch.timer = setTimeout(() => {
    exitWatch = null;
    const key = CatworldMapCollect.currentRoom(document)?.key;
    const seenMobs = key ? CatworldHuntParse.parseLook(watch.text).monsters.map(({ full, state, position }) => ({ full, state, position })) : [];
    map3dSeen = key ? { roomKey: key, names: seenMobs.map(mob => mob.full), mobs: seenMobs } : null;
    if (key) recordMap3dExits(key, CatworldHuntParse.parseExits(watch.line)).catch(error => console.error('[catworld] 記錄出口失敗', error));
  }, MAP3D_EXITS_SETTLE_MS);
}
// 房間描述列出的每個人：騎什麼馬或沒騎（玩家 ID → 馬的代號，只放記憶體；最後一次看到的為準，走到別格照樣畫）。自己的那一列交給坐騎偵測
let map3dRiders = {};
function noteRiders(text, watch) {
  if (!globalThis.CatworldMap3d) return;
  const { rows, open } = CatworldMap3d.roomRows(text, watch.rowsOpen);
  watch.rowsOpen = open;
  const own = gmcpOwnId.toLowerCase();
  for (const { id, mount } of CatworldMap3d.ridersOf(rows)) {
    if (id === own) {
      if (animationMount?.set(mount)) { characterAnimation?.setMount(mount); renderPanel(); }
      continue;
    }
    if ((map3dRiders[id] ?? null) === mount) continue;
    const next = { ...map3dRiders };
    if (mount) next[id] = mount; else delete next[id];
    map3dRiders = next;
  }
}
let map3dExitWrite = Promise.resolve();
function recordMap3dExits(key, exits) {
  if (!exits.length) return Promise.resolve();
  const leveled = exits.some(cmd => CatworldMap3d.upDownOf(cmd));
  map3dExitWrite = map3dExitWrite.catch(() => {}).then(async () => {
    const stored = (await chrome.storage.local.get(MAP3D_EXITS_KEY))[MAP3D_EXITS_KEY];
    const table = stored && typeof stored === 'object' && !Array.isArray(stored) ? { ...stored } : {};
    if (!leveled && !(key in table)) return;
    if (leveled && JSON.stringify(table[key]) === JSON.stringify(exits)) return;
    delete table[key]; // 重新放到最後，最舊的在最前面
    if (leveled) table[key] = exits;
    Object.keys(table).slice(0, Math.max(0, Object.keys(table).length - MAP3D_EXITS_MAX)).forEach(old => { delete table[old]; });
    await chrome.storage.local.set({ [MAP3D_EXITS_KEY]: table });
    setMap3dExitTable(table);
  });
  return map3dExitWrite;
}
// 3D 地圖用的出口表（依區域整理，同一份資料回同一個物件，3D 地圖靠它判斷有沒有變）：第一次要用時才讀，儲存一改（別的分頁、自己剛寫的）就換
let map3dExitAreas = null; // Map<區域, { 房間鍵: [出口指令] }>
let map3dExitLoading = false;
function setMap3dExitTable(table) {
  const byArea = new Map();
  Object.entries(table && typeof table === 'object' ? table : {}).forEach(([key, exits]) => {
    if (!Array.isArray(exits)) return;
    const area = key.slice(0, key.indexOf('/'));
    if (!byArea.has(area)) byArea.set(area, {});
    byArea.get(area)[key] = exits.filter(cmd => typeof cmd === 'string');
  });
  map3dExitAreas = byArea;
}
const map3dNoExits = {};
function map3dExitsOf(area) {
  if (!map3dExitAreas) {
    if (!map3dExitLoading) {
      map3dExitLoading = true;
      chrome.storage.local.get(MAP3D_EXITS_KEY).then(data => { if (!map3dExitAreas) setMap3dExitTable(data[MAP3D_EXITS_KEY]); }).catch(error => console.error('[catworld] 3D 地圖讀出口資料失敗', error)).finally(() => { map3dExitLoading = false; });
    }
    return map3dNoExits;
  }
  return map3dExitAreas.get(area) ?? map3dNoExits;
}
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area === 'local' && changes[MAP3D_EXITS_KEY]) setMap3dExitTable(changes[MAP3D_EXITS_KEY].newValue);
});
// 手動蒐集的觀察器在巡怪、掃描進行中暫停（見 map-collect.js 的 setSuspended）
CatworldMapCollect.setSuspended(() => hunt?.on() ?? false);
// 不能 fight 的怪：巡怪開打時同步查這份；儲存改了（選怪清單手動標、別的分頁）就換掉
let huntNoFight = new Set();
// 選怪清單（CatworldMapHuntUI.attach 的回傳）：標記改了（別的分頁）要重畫，不然開著的清單還顯示舊的
let huntPicker = null;
chrome.storage.local.get(CatworldMapHuntUI.NO_FIGHT_KEY).then(data => { huntNoFight = new Set(CatworldMapHuntUI.noFightList(data[CatworldMapHuntUI.NO_FIGHT_KEY])); }).catch(() => {});
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area === 'local' && changes[CatworldMapHuntUI.NO_FIGHT_KEY]) {
    huntNoFight = new Set(CatworldMapHuntUI.noFightList(changes[CatworldMapHuntUI.NO_FIGHT_KEY].newValue));
    huntPicker?.refresh().catch(() => {});
  }
});
// 地圖巡怪：目標是面板「選怪」勾選的怪（map-hunt-ui.js，依區域記在 mapHuntPicks）與地圖目前顯示的區域；指令走共用送出佇列（來源 hunt）
hunt = CatworldMapHunt.create({
  // 要巡的區域與那一區勾的怪：沒指定區域＝地圖目前顯示的那一區（跨區巡怪換區後指定下一區）
  target: async (area = gmcpLocation()?.area ?? CatworldMapHuntUI.visibleArea(document)) => {
    const { mapHuntPicks } = await characterStore.get(CatworldMapHuntUI.PICKS_KEY);
    // 儲存裡留著、但這個區域已經沒有蒐集到的怪（資料清掉了）不算
    const here = CatworldMapHuntUI.mobsOfArea(await mapStore(), area);
    return { area, mobs: CatworldMapHuntUI.pickedFor(mapHuntPicks, area).filter(mob => here.includes(mob)) };
  },
  room: () => CatworldMapCollect.currentRoom(document)?.key ?? null,
  // 不能 fight 的怪（mapHuntNoFight）：開打時同步查，所以讀記憶體裡的那份（huntNoFight，載入時讀、改了就更新）
  noFight: name => huntNoFight.has(name),
  locating: gmcpLocating,
  // 地圖視窗上那一格有玩家（B5 粉紅底、title 是玩家 ID 以逗號隔開）：回 ID 陣列（可能是空的）；沒有玩家、找不到那一格、那一區沒顯示都回 null（沒有資訊不算有人）
  mapPlayers,
  rideRooms: async () => (await chrome.storage.local.get(CatworldMapCollect.RIDE_KEY))[CatworldMapCollect.RIDE_KEY],
  areaHtml: area => document.getElementById(`m-${area}`)?.innerHTML ?? '',
  readStore: mapStore,
  chain: async () => (await characterStore.get(CatworldMapHunt.CHAIN_KEY))[CatworldMapHunt.CHAIN_KEY],
  saveTrial: results => chrome.storage.local.set({ [CatworldMapHunt.CHAIN_TRIAL_KEY]: results }),
  learnVisit: async (key, seen) => {
    const storageKey = CatworldMapCollect.STORAGE_KEY;
    const at = key.indexOf('/');
    const store = (await chrome.storage.local.get(storageKey))[storageKey] || {};
    const result = CatworldMapCollect.visit(store, { key, area: key.slice(0, at), room: key.slice(at + 1) }, seen, Date.now());
    if (result.changed) {
      await chrome.storage.local.set({ [storageKey]: result.store });
      if (result.added.length) console.log('[catworld] 巡怪補上位置：', key, result.added.join('、'));
    }
    return result;
  },
  visited: async () => (await chrome.storage.local.get(CatworldMapHunt.VISITED_KEY))[CatworldMapHunt.VISITED_KEY] ?? {},
  markVisited: markHuntVisited,
  markOutdoor: markHuntOutdoor,
  outdoor: async () => (await chrome.storage.local.get(CatworldScholar.OUTDOOR_KEY))[CatworldScholar.OUTDOOR_KEY] ?? {},
  scholarOn: () => scholarHelper.on,
  scholarBusy: () => scholarFlow.state !== 'idle',
  ask: askGame,
  keepers: keepEquipment,
  // 整理選「用 waiter 鑑定流程」：同一個去鑑定引擎跑一趟（不響它自己的警報，失敗由巡怪警報）；巡怪停止時一起停它
  appraise: () => appraise.runFor(),
  appraiseStop: () => appraise.stop(),
  npcs: huntNpcs,
  learnNpc: learnHuntNpc,
  // 遊戲的冷卻條（#perform 特攻、#busy 忙碌）：伺服器送 GMCP cooldown 時，遊戲 web.js 的 cooldown() 把元素的 innerHTML 換成一個新的子 div，
  // 帶 animation-duration（web.css 的 @keyframes cooldown 從寬 100% 跑到 0，跑一次）。子 div 的 CSS 動畫還在跑＝冷卻中；讀不到元素或動畫＝不在冷卻
  cooling: cooldownRunning,
  busy: charBusy,
  status: readStatus,
  now: () => Date.now(),
  uptimePhase: readUptimePhase,
  macroRunning: () => [...macroRuns].some(run => run.owner === 'hunt'),
  // 觸發規則命中後先隨機延遲才送（延遲中佇列還是空的）、指令在佇列或巨集裡、或最後一個觸發指令剛送出：巡怪先在原地等
  triggerBusy: () => Object.values(triggerGroups).some(group => group.on && group.engine?.snapshot().rules.some(rule => rule.pendingSeconds !== null)) || queue.some(isTriggerEntry) || [...macroRuns].some(run => String(run.owner).startsWith('trigger:')) || Date.now() - lastTriggerSentAt < TRIGGER_SETTLE_MS,
  exits: async () => (await chrome.storage.local.get(CatworldMapHunt.EXITS_KEY))[CatworldMapHunt.EXITS_KEY] ?? {},
  saveExits: learned => chrome.storage.local.set({ [CatworldMapHunt.EXITS_KEY]: learned }),
  // 巡怪開始時讀的設定，間隔也在這時更新（送出佇列用 huntSettings）
  settings: async () => (huntSettings = CatworldMapHunt.normalizeSettings((await characterStore.get(CatworldMapHunt.SETTINGS_KEY))[CatworldMapHunt.SETTINGS_KEY])),
  character: currentCharacter,
  watch: handler => {
    const observer = new MutationObserver(records => handler(addedText(records)));
    observer.observe(document.getElementById('content'), { subtree: true, childList: true, characterData: true });
    return () => observer.disconnect();
  },
  sendBuff: (command, guard, done) => enqueue(command, 'hunt', null, done, false, guard),
  // 精、神這類讀數的百分比（和觸發規則讀同一份）；讀不到回 NaN
  percent: name => {
    const stat = readStat(name);
    return stat && stat.max > 0 ? (stat.value / stat.max) * 100 : NaN;
  },
  // 精氣神的傷勢 %（有效÷最大）：遊戲狀態區 #max_gin、#max_kee、#max_sen 那格顯示的就是這個百分比（遊戲 vitals.js 的 get_percent）；讀不到回 NaN
  injury: name => readGameNumber({ 精: 'max_gin', 氣: 'max_kee', 神: 'max_sen' }[name]),
  kee: keePercent,
  send: (command, onSent, quiet) => {
    const text = expandHuntCommand(command);
    if (text.trim()) queueCommand(text, 'hunt', onSent, quiet);
    return true;
  },
  // 停止後才送的回家指令：用巨集（執行中算 active()，佇列才送得出去），owner 不是 hunt，所以停止巡怪時不會被一起取消
  sendAfterStop: command => {
    const text = expandHuntCommand(command);
    return text.trim() ? startMacro(text, 'hunt-home') : false;
  },
  dropQueue: () => { dropQueue('hunt'); cancelMacros('hunt'); },
  alert: reason => alertOnly(reason, '⚠ 巡怪已停止', { category: 'hunt' }),
  notify: () => renderPanel(),
});

// 整理用（巡怪的整理與去鑑定共用）：從鑑定輸出裡挑出要留的裝備（規則在 zap-equipment.js 的 keepReason）。
// 回 { total: 鑑定出幾件, mainWeapon, kept: [{ name, category, why }] }，巡怪紀錄寫留了什麼、為什麼
async function keepEquipment(text) {
  const E = CatworldZapEquipment;
  const data = await characterStore.get(['wornEquipment', 'mainWeapon', 'equipmentKeep', 'equipmentScore']);
  const worn = data.wornEquipment?.[characterName()];
  const options = { mainWeapon: data.mainWeapon, exp: readGameNumber('exp'), keep: E.normalizeKeepRule(data.equipmentKeep), score: E.normalizeScoreRule(data.equipmentScore) };
  const blocks = E.parseEquipmentBlocks(text);
  const kept = E.pickKeepers(blocks, { ...options, baselineOf: category => worn?.[category] })
    .map(block => ({ name: block.name, category: block.category, why: E.keepReason(block, worn?.[block.category], options) }));
  return { total: blocks.length, mainWeapon: data.mainWeapon || '', kept };
}

// 去鑑定：指令用巨集（owner appraise）送，執行中算 active()，佇列才送得出去；巡怪沒開也能用。停止一切、驗證碼、換角色、孤兒實例都走 stopEverything／retire 停它
appraise = CatworldAppraise.create({
  settings: async () => (await characterStore.get(CatworldAppraise.SETTINGS_KEY))[CatworldAppraise.SETTINGS_KEY],
  ask: command => askGame(command, 'inventory', onSent => { if (startMacro(command, 'appraise')) onSent(); }),
  // id：每件東西的所有別名（括號裡的 ID 遊戲不認時換別名用）
  askIds: () => askGame('id', 'ids', onSent => { if (startMacro('id', 'appraise')) onSent(); }),
  // 送一段指令或路線，整段送完（或被取消、送不出去）才回；回 true 才是送完
  send: command => new Promise(resolve => { if (!startMacro(command, 'appraise', { onEnd: resolve })) resolve(false); }),
  watch: handler => {
    const observer = new MutationObserver(records => handler(addedText(records)));
    observer.observe(document.getElementById('content'), { subtree: true, childList: true, characterData: true });
    return () => observer.disconnect();
  },
  location: () => CatworldMapCollect.currentRoom(document)?.key ?? null,
  // 小號 ID、「整理時一律給小號的物品」與袋子讀巡怪設定；物品 ID 能不能放進指令的規則也和巡怪整理同一個
  giveSettings: async () => {
    const hunting = CatworldMapHunt.normalizeSettings((await characterStore.get(CatworldMapHunt.SETTINGS_KEY))[CatworldMapHunt.SETTINGS_KEY]);
    return { altId: hunting.altId, giveIds: CatworldMapHunt.giveList(hunting), bagId: hunting.sortBag, skipNames: CatworldMapHunt.skipList(hunting) };
  },
  safeId: id => CatworldMapHunt.SAFE_ID.test(id),
  // 走路線前檢查氣；補氣指令讀巡怪設定：吃藥模式用吃藥指令、自己回模式用休息時送的指令
  qi: () => readStat('氣'),
  healCommand: async () => {
    const hunting = CatworldMapHunt.normalizeSettings((await characterStore.get(CatworldMapHunt.SETTINGS_KEY))[CatworldMapHunt.SETTINGS_KEY]);
    return hunting.healMode === 'eat' ? hunting.eatCommand : hunting.restCommand;
  },
  keepers: keepEquipment,
  // 衰老頭鑑定出的雜物去無名物品表查（和浮層同一個 ZAP_ITEM）
  lookupItems: async sentences => chrome.runtime.sendMessage({ type: 'ZAP_ITEM', sentences, mainWeapon: (await characterStore.get('mainWeapon')).mainWeapon }),
  cancel: () => cancelMacros('appraise'),
  alert: reason => alertOnly(reason, '⚠ 去鑑定已停止', { category: 'appraise' }),
  // 每一步（看背包、放進袋子、袋子放不進去、給小號…）巡怪跑著時也寫進巡怪紀錄（巡怪整理走 waiter 鑑定流程時）
  notify: text => { if (text && hunt?.on()) hunt.recordLine('去鑑定', text); renderPanel(); },
});

// 捕獲階段（比遊戲掛在 body 上的處理早）：條件和遊戲一樣，只在焦點在指令輸入框或 body 時處理；
// 沒有等待的巨集、不是巨集的按鍵一律不碰，交給遊戲（手動紀錄開著時只把那一格的指令記下來）。
// 有等待的巨集自己跑，owner 是 PRESSED_MACRO_OWNER：手動紀錄在它的每一步真正送出時記（pumpQueue）
const PRESSED_MACRO_OWNER = 'pressed';
window.addEventListener('keydown', event => {
  if (event.target !== document.querySelector('#input') && event.target !== document.body) return;
  const value = CatworldMacro.keyValue(event);
  if (!value) return;
  const command = CatworldMacro.findMacroCommand(document, value);
  if (!command) return;
  if (!CatworldMacro.hasWait(command)) { noteManualMacro(command); return; }
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!event.repeat) startMacro(command, PRESSED_MACRO_OWNER);
}, true);

// 浮動狀態面板：放在 shadow DOM 並掛在 <html> 下，頁面層級的 MutationObserver 與 body.textContent 都看不到它，
// 面板更新文字不會被誤當成遊戲輸出或驗證碼提示
const PANEL_UI_KEY = 'panelUi';
// 置頂浮窗上次調整後的大小：只存在這台瀏覽器的本機儲存
const PIP_SIZE_KEY = 'pipSize';
let panel = null;

// ---- 手動紀錄（面板「巡怪」列的「● 記錄手動」）：開著時記下玩家自己從輸入框送出的指令與送出那一刻的時間、走過的房間；
// 擴充功能自己送的（sendCommand 送出表單前設 sendingOwn）不記，所以巡怪、觸發、定時、劇本、驗證碼答案、驗證按鈕的 alias、校準用的 time 都不算。
// 不靠輸出的回聲：遊戲的回聲有時是「> 指令」、有時是單獨一行的「指令」，單獨一行的和一般輸出分不開（使用者貼的真實輸出）。
// 開始時用巨集送一次 time 校準伺服器時間（閒置時佇列不送，和驗證按鈕一樣用巨集）；之後按 15 分鐘重生整點（巡怪的 RESPAWN_MS）分段：
// 每記一個指令、每秒看房間時、關掉時，伺服器時間跨過這一段的整點就把這一段寫成一段「手動摘要」（巡怪輪摘要同一套組字 summaryLines），
// 段落編號只算寫出來的；一個指令都沒有的段落不寫。讀不到 time 時偏差當 0，摘要第一行註明「伺服器時間沒校準」。只在這個頁面的記憶體裡，不存儲存
let manualRecord = null; // { sends: [{ at, command }], events: [{ at, kind: 'send' | 'room' | 'down' | 'knockout', … }], path: [房間鍵], room, timer, offset, calibrated, segmentEnd, written }
let sendingOwn = false;
const MANUAL_ROOM_MS = 1000;
const currentRoomKey = () => CatworldMapCollect.currentRoom(document)?.key ?? null;
const nextRespawnMark = serverMs => (Math.floor(serverMs / CatworldMapHunt.RESPAWN_MS) + 1) * CatworldMapHunt.RESPAWN_MS;
function noteManualRoom() {
  const record = manualRecord;
  const room = currentRoomKey();
  if (!record || !room || room === record.room) return;
  record.room = room;
  record.path.push(room);
  record.events.push({ at: Date.now(), kind: 'room', room });
}
// 手動紀錄中看遊戲輸出：「X死了。」一行是怪倒下、有巡怪設定的昏迷字（knockoutKeywords）是打昏；回聲（> 開頭）不算。事件只給 hunt-profile.js 算累積資料用
function noteManualOutput(text) {
  const record = manualRecord;
  if (!record) return;
  const words = String(huntSettings.knockoutKeywords || '').split(/[、,，;；\s]+/).filter(Boolean);
  String(text || '').split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('>')).forEach(line => {
    const kind = /死了。$/.test(line) ? 'down' : words.some(word => line.includes(word)) ? 'knockout' : null;
    if (!kind) return;
    rollManual(record);
    record.events.push({ at: Date.now(), kind });
  });
}
// 累積進 mapHuntProfile：讀改寫排成一條佇列，存不進去不影響記錄
let profileWrite = Promise.resolve();
function accumulateProfile(events) {
  let extracted;
  try { extracted = CatworldHuntProfile.extract(events, huntSettings); } catch (error) { return; }
  profileWrite = profileWrite.then(async () => {
    const key = CatworldHuntProfile.PROFILE_KEY;
    const stored = (await characterStore.get(key))[key];
    await characterStore.set({ [key]: CatworldHuntProfile.merge(stored, extracted) });
  }).catch(() => {});
}
// 這一段寫成摘要（有指令才寫），然後清空，下一段從頭記
function writeManualSegment(record) {
  if (record.sends.length) {
    record.written += 1;
    const looks = record.sends.filter(send => send.command === 'l').length;
    const lines = CatworldMapHunt.summaryLines({ startAt: record.sends[0].at + record.offset, sends: record.sends, path: record.path, tail: `l 了 ${looks} 次` });
    if (!record.calibrated) lines[0] = `（伺服器時間沒校準）${lines[0]}`;
    lines.forEach(text => hunt.recordLine('手動摘要', `第 ${record.written} 段：${text}`));
    accumulateProfile(record.events);
  }
  record.sends = [];
  record.events = [];
  record.path = [];
}
// 伺服器時間跨過這一段的整點：寫出這一段、換下一段（中間隔了好幾個整點都沒有指令就一次跳過，不寫空的）
function rollManual(record = manualRecord) {
  if (!record?.segmentEnd) return;
  const server = Date.now() + record.offset;
  if (server < record.segmentEnd) return;
  writeManualSegment(record);
  record.segmentEnd = nextRespawnMark(server);
}
function startManual() {
  const record = { sends: [], events: [], path: [], room: currentRoomKey(), timer: null, offset: 0, calibrated: false, segmentEnd: null, written: 0 };
  record.timer = setInterval(() => { rollManual(record); noteManualRoom(); }, MANUAL_ROOM_MS);
  manualRecord = record;
  const startedAt = Date.now();
  askGame('time', 'time', onSent => { if (startMacro('time', 'manual')) onSent(); }).then(text => {
    if (manualRecord !== record) return;
    const server = CatworldHuntParse.parseTime(text);
    if (server !== null) Object.assign(record, { offset: server - Date.now(), calibrated: true });
    record.segmentEnd = nextRespawnMark(startedAt + record.offset);
    rollManual(record);
  });
}
// 停止記錄並寫出進行中的這一段；原本就沒在記錄回 false
function stopManual() {
  const record = manualRecord;
  if (!record) return false;
  clearInterval(record.timer);
  rollManual(record);
  noteManualRoom();
  manualRecord = null;
  writeManualSegment(record);
  return true;
}
// 記一個玩家的指令（空白行與 <enter> 不算）
function noteManualSend(raw) {
  const command = CatworldTimer.commandText(String(raw ?? '')).trim();
  if (!command) return;
  hunt?.noteCommand(command, '手動'); // 巡怪紀錄的「送出」行，不管手動紀錄有沒有開
  if (!manualRecord) return;
  rollManual();
  noteManualRoom();
  const send = { at: Date.now(), command };
  manualRecord.sends.push(send);
  manualRecord.events.push({ ...send, kind: 'send' });
}
// 遊戲巨集按鍵（沒有 @等待，遊戲自己一次全部送出）：那一格用 ; 分開的每一段都記成一個指令，時間都是按下的這一刻；
// 不靠回聲（巨集送出的指令在輸出裡是單獨一行，和一般輸出分不開；使用者貼的真實樣本）
function noteManualMacro(text) {
  equipmentUI?.noteSent(text);
  gmcpNoteSent(text);
  armManualOutdoor(text);
  text.split(/\s*;\s*/).forEach(noteManualSend);
}
// 捕獲階段：在遊戲處理送出（清空輸入框）之前讀輸入框的值
document.addEventListener('submit', event => {
  if (sendingOwn) return;
  const input = document.querySelector('#input');
  if (!input || event.target !== input.form) return;
  equipmentUI?.noteSent(input.value);
  gmcpNoteSent(input.value);
  armManualOutdoor(input.value);
  if (!manualRecord && !hunt?.on()) return;
  noteManualSend(input.value);
}, true);
// 面板最上方的「數值」區塊（stats-block.js）
let statsBlock = null;
let characterAnimation = null;
let map3dFeatureOn = false; // 設定頁「3D 地圖」有沒有勾：開著時角色動畫面板收起來（3D 的立牌照樣用角色圖）
let characterAnimationOn = false; // 設定頁「顯示角色動畫」有沒有勾（3D 地圖的立牌只在勾了時用角色圖）
let mainWeaponName = ''; // 設定頁「主要武器類型」（3D 地圖第一人稱畫這把武器；和角色動畫、裝備比較讀同一個 mainWeapon 鍵）
const ROOM_TITLE_RE = /^(?:>[ \t]*)?([^\s<>]{1,40})[ \t]+-[ \t]*\r?$/gm;
function readInnScene(text, scene) {
  for (const match of text.matchAll(ROOM_TITLE_RE)) {
    scene = { '天福樓': 'tianfu-hall', '天福樓二樓': 'tianfu-upstairs', '客店': 'roadside-inn', '客房': 'guest-room', '窩夫樓': 'inn-spring', '窩夫樓二樓': 'inn-spring' }[match[1]];
  }
  return scene;
}
// 窩夫樓（溫泉）、天福樓一樓（木桶浴池）：這批輸出裡最後一個房間標題剛好是窩夫樓／天福樓（二樓的標題不算），等位置跟上（MAP3D_EXITS_SETTLE_MS）後把當下的房間鍵記進
// map3dSprings／map3dTubs（只放記憶體，重新整理就忘），3D 地圖把那一格畫成溫泉／木桶浴池；map3dInteriors 是房間標題剛好是客房（guest-room）、客店（roadside-inn）的房間鍵，第一人稱站進去換成那種室內；等的這段時間裡又換了標題就不記。陣列、物件只在新增時換成新的，3D 地圖靠它判斷有沒有變
let map3dSprings = [];
let map3dTubs = [];
let map3dInteriors = {};
let lastRoomTitle = null;
let springTimer = 0;
function watchSpring(text) {
  for (const match of text.matchAll(ROOM_TITLE_RE)) lastRoomTitle = match[1];
  const title = lastRoomTitle;
  const interior = ['客房', '窩夫樓二樓', '天福樓二樓', '臥房'].includes(title) ? 'guest-room' : title === '客店' ? 'roadside-inn' : ''; // 窩夫樓、天福樓的二樓和天福樓樓上的臥房都是客房
  if (title !== '窩夫樓' && title !== '天福樓' && !interior) return;
  clearTimeout(springTimer);
  springTimer = setTimeout(() => {
    if (lastRoomTitle !== title) return;
    const key = CatworldMapCollect.currentRoom(document)?.key;
    if (!key) return;
    if (title === '窩夫樓' && !map3dSprings.includes(key)) map3dSprings = [...map3dSprings, key];
    if (title === '天福樓' && !map3dTubs.includes(key)) map3dTubs = [...map3dTubs, key];
    if (interior && map3dInteriors[key] !== interior) map3dInteriors = { ...map3dInteriors, [key]: interior };
  }, MAP3D_EXITS_SETTLE_MS);
}
const roomHistory = document.getElementById('content');
let animationInn = roomHistory && readInnScene(artText(roomHistory));
const animationCombat = globalThis.CatworldCharacterAnimation?.createCombatTracker(
  CatworldMapHunt.combatStart, CatworldMapHunt.normalizeSettings({}).endKeywords.split('、'));
const animationFaint = globalThis.CatworldCharacterAnimation?.createFaintTracker();
const animationMount = globalThis.CatworldCharacterAnimation?.createMountTracker(() => gmcpOwnId);
animationMount?.feed(document.querySelector('#content')?.textContent || '');
let statsRenderFailed = false;
function initPanel() {
  // 頁面上殘留的面板（舊程式留下的孤兒）先拿掉，不要疊出第二個；它如果把面板搬進了置頂視窗，那個視窗也關掉
  removeStalePanels(document);
  try {
    globalThis.documentPictureInPicture?.window?.close();
  } catch {
    // 沒有置頂視窗
  }
  const host = document.createElement('div');
  host.setAttribute(HOST_ATTR, '');
  panelHost = host;
  host.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      :host { all: initial; }
      .panel { width: 310px; background: rgba(28,28,30,.93); color: #eee; border-radius: 12px;
        font: 16px/1.5 system-ui, -apple-system, "Microsoft JhengHei", sans-serif;
        box-shadow: 0 4px 16px rgba(0,0,0,.4); user-select: none;
        display: flex; flex-direction: column; max-height: calc(100vh - 24px); }
      .head { display: flex; align-items: center; gap: 10px; padding: 9px 12px; cursor: move; }
      .dot { width: 12px; height: 12px; border-radius: 50%; background: #777; flex: none; }
      .dot.on { background: #3ecf6e; }
      .dot.alert { background: #ff5c4d; }
      .label { flex: 1; font-weight: 600; white-space: nowrap; }
      .toggle, .gear, .pip { all: unset; cursor: pointer; padding: 0 6px; color: #aaa; font-size: 20px; line-height: 1; }
      /* 置頂按鈕是「彈出」圖示（方框加往右上的箭頭）；面板在浮窗裡時換成箭頭往回的圖示 */
      .pip { display: inline-flex; }
      .pip svg { width: 16px; height: 16px; display: block; }
      .pip .in, .pip[data-open] .out { display: none; }
      .pip[data-open] .in { display: block; }
      .pip[hidden] { display: none; }
      .confirm { all: unset; cursor: pointer; padding: 2px 12px; border-radius: 6px; background: #d9382c; color: #fff; font-size: 14px; font-weight: 700; }
      .confirm:hover { background: #ef4a3d; }
      .confirm[hidden] { display: none; }
      .gear { font-size: 18px; }
      .gear:hover, .toggle:hover, .pip:hover { color: #fff; }
      /* 面板比視窗高時標題列固定、內容捲動（動畫、裝備比較、怪清單展開都可能超過一個畫面） */
      .body { padding: 0 12px 12px; overflow-y: auto; min-height: 0; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: #666 transparent; }
      .line { display: flex; align-items: flex-start; gap: 8px; padding: 4px 0; }
      .line .t { font-weight: 600; min-width: 40px; padding-top: 3px; }
      .line .s { flex: 1; min-width: 0; color: #bbb; font-size: 15px; overflow-wrap: anywhere; white-space: pre-line; padding-top: 4px; }
      .line .s.alert { color: #ff8a7a; }
      .line .s.warn { color: #ffb347; }
      /* 巨集這一行有按鈕：文字跟按鈕擠在同一列會被擠成又窄又高的一條，所以標籤與按鈕在第一列、狀態文字獨佔下面一整列 */
      .line.hunt-line, .line.macro-line { flex-wrap: wrap; row-gap: 2px; }
      .macro-line .s { order: 3; flex: 1 1 100%; padding-top: 0; }
      .macro-line .mini { margin-left: auto; }
      /* 巡怪：標籤與狀態文字在第一列（和其他列一樣），五顆按鈕（選怪、開始、掃描、停止、記錄）排成下面一整列：
         前四顆一樣寬、記錄照字的長度（「● 記錄中」比較長），面板只有 310px，不會再換行 */
      .line.hunt-line { row-gap: 6px; }
      .hunt-line .mini { order: 3; flex: 1 1 100%; display: grid; grid-template-columns: 1fr 1fr 30px 30px 1fr 30px auto; gap: 6px; }
      .hunt-line .mini button { padding: 3px 0; white-space: nowrap; }
      .hunt-line .mini button.hmanual, .hunt-line .mini button.happ { padding: 3px 6px; }
      .hunt-line .mini button.hscanclear, .hunt-line .mini button.hscholar, .hunt-line .mini button.hride { padding: 3px 0; font-size: 15px; line-height: 20px; }
      .hunt-line .mini button.happhelp { padding: 3px 0; }
      .hunt-line .mini button.hride.on { background: #2f7d4a; }
      .hunt-line .mini button.hscanclear.armed { background: #8a5a00; font-size: 12px; }
      .hunt-line .mini button.hscanclear { margin-left: -2px; }
      .mini button.hmanual.on { background: #8a2b2b; }
      .macro-line .s:empty { display: none; }
      .line.scholar-line { flex-wrap: wrap; row-gap: 2px; }
      .scholar-line .s { order: 3; flex: 1 1 100%; padding-top: 0; }
      .scholar-line .s:empty { display: none; }
      .mini button.sbtn.on { background: #2f7d4a; }
      .mini { display: flex; gap: 6px; flex: none; }
      .mini button { all: unset; text-align: center; padding: 3px 12px; border-radius: 6px;
        background: #3a3a3e; cursor: pointer; font-size: 14px; font-weight: 600; }
      .mini button.start, .mini button.tstart, .mini button.rstart, .mini button.istart, .mini button.hstart { background: #2f7d4a; }
      .mini button[disabled] { opacity: .35; cursor: default; }
      .line[hidden] { display: none; }
      .hunt-pick-list { max-height: 150px; overflow-y: auto; font-size: 14px; }
      .hunt-pick-list label { display: block; cursor: pointer; flex: 1; min-width: 0; }
      .hunt-pick-row { display: flex; align-items: center; gap: 6px; }
      .hunt-pick-row .hnofight { flex: none; font-size: 12px; padding: 0 4px; }
      .hunt-pick-row .hnofight.on { color: #ffb347; }
      /* 去鑑定說明視窗：蓋在面板旁邊，內容太長就捲動；指令用等寬字 */
      .app-help { position: fixed; top: 60px; right: 340px; width: 420px; max-width: calc(100vw - 24px); max-height: calc(100vh - 80px); overflow-y: auto;
        background: rgba(28,28,30,.97); color: #eee; border-radius: 12px; box-shadow: 0 4px 16px rgba(0,0,0,.5); padding: 10px 14px 14px; font: 14px/1.5 system-ui, -apple-system, "Microsoft JhengHei", sans-serif; user-select: text; }
      .app-help[hidden] { display: none; }
      .app-help-head { display: flex; align-items: center; justify-content: space-between; font-weight: 600; font-size: 16px; }
      .app-help-close { all: unset; cursor: pointer; padding: 0 6px; color: #aaa; font-size: 18px; }
      .app-help-close:hover { color: #fff; }
      .app-help ol { margin: 6px 0 0; padding-left: 22px; }
      .app-help li { margin: 4px 0; }
      .app-help code { display: block; font: 12px/1.4 ui-monospace, Consolas, monospace; color: #9fd7ff; overflow-wrap: anywhere; }
      .app-help .meta { color: #bbb; font-size: 12px; }
      .collapsed .body { display: none; }
      .controls-collapsed .controls { display: none; }
      .sum-line .ctl-toggle { all: unset; cursor: pointer; width: 18px; text-align: center; padding-top: 3px; }
      /* 面板在置頂浮窗裡（宿主帶 data-pip）：拖曳與收合沒有意義（視窗可以自己縮放），而且收合過的面板在浮窗裡不能卡在收合 */
      :host([data-pip]) .panel { width: auto; }
      :host([data-pip]) .toggle { display: none; }
      :host([data-pip]) .head { cursor: default; }
      :host([data-pip]) .collapsed .body { display: block; }
    </style>
    <div class="panel">
      <div class="head"><span class="dot"></span><span class="label"></span><button class="confirm" hidden title="停止提示音與標題閃爍">確認</button><button class="pip" title="用永遠置頂的小視窗顯示面板" aria-label="置頂"><svg class="out" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3H3.5a.5.5 0 0 0-.5.5v9a.5.5 0 0 0 .5.5h9a.5.5 0 0 0 .5-.5V9"/><path d="M9.5 2.5h4v4M13.5 2.5l-6 6"/></svg><svg class="in" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3H3.5a.5.5 0 0 0-.5.5v9a.5.5 0 0 0 .5.5h9a.5.5 0 0 0 .5-.5V9"/><path d="M11.5 8.5h-4v-4M7.5 8.5l6-6"/></svg></button><button class="gear" title="開啟／關閉設定頁">⚙</button><button class="toggle" title="收合／展開">–</button></div>
      <div class="body">
        <div class="line sum-line"><button class="ctl-toggle" title="收合／展開定時、隨機、Idle、觸發">▾</button><span class="t">定時／隨機／Idle／觸發</span><span class="s sum-text"></span></div>
        <div class="controls">
        <div class="line"><span class="t">定時</span><span class="s timer-text"></span>
          <span class="mini"><button class="start">開始</button><button class="stop">停止</button></span></div>
        <div class="line"><span class="t">隨機</span><span class="s random-text"></span>
          <span class="mini"><button class="rstart">開始</button><button class="rstop">停止</button></span></div>
        <div class="line"><span class="t">Idle</span><span class="s idle-text"></span>
          <span class="mini"><button class="istart">開始</button><button class="istop">停止</button></span></div>
        ${groupList.map(group => `<div class="line" data-group="${group.id}"><span class="t">${group.name}</span><span class="s trigger-text"></span>
          <span class="mini"><button class="tstart">開始</button><button class="tstop">停止</button></span></div>`).join('\n        ')}
        </div>
        <div class="line macro-line"><span class="t">巨集</span><span class="s macro-text"></span>
          <span class="mini"><button class="mstop">停止</button></span></div>
        <div class="line hunt-line"><span class="t">巡怪</span><span class="s hunt-text"></span>
          <span class="mini"><button class="hstart" title="巡視勾選的怪出現過的房間">開始</button><button class="hscan" title="街景模式：不用選怪，走這一區還沒走過的每一間，看一眼並記下有哪些怪（不打）">掃描</button><button class="hscanclear" title="清掉這一區的掃描紀錄（已走過／走不到）與自己蒐集的怪物紀錄，再按「掃描」會重新走這一區、照實際看到的重記；其他區域與內建資料不受影響（按兩次）">↺</button><button class="hscholar" title="找書生：每個重生整點起，在時間窗內（設定頁「六脈神劍」）照最近的先走巡這一區記成戶外的格子；遇到書生交給書生助手，沒遇到就送待命指令等下一個重生。不打怪、不撿屍；要先掃描過這一區">📖</button><button class="hstop">停止</button><button class="hride" title="可 ride：把角色現在站的這一格記成可以 ride 的格子（再按一次取消；綠底＝這一格已記過）。巡怪要整理時先走到這一區最近的可 ride 格子才送前往指令">🐴</button><button class="hmanual" title="記錄手動：記下你自己送出的指令（輸入框打的、遊戲巨集鍵送出的），每個重生整點與關掉時寫一段「手動摘要」到巡怪紀錄，和巡怪的輪摘要對照">● 記錄</button><button class="happ" title="去鑑定：站在 waiter 按，無名裝備找高級鑑定師、無名物品（unknown object）找衰老頭逐件鑑定，好的給小號、身上沒標記沒穿著的其餘一次 sell all 賣掉，最後回 waiter；路線在設定頁「去鑑定」，旁邊的「?」列出每一步。巡怪進行中不能按，進行中按「停止」中斷">鑑定</button><button class="happhelp" title="去鑑定會做什麼">?</button></span></div>
        <div class="line hunt-char-line"><span class="s hunt-char"></span></div>
        <div class="line scholar-line"><span class="t">書生</span><span class="mini"><button class="sbtn" title="書生助手：打開時先檢查技能數有沒有超過靈性上限（只檢查這一次，不會自動 abandon）">書生助手</button></span><span class="s scholar-text"></span></div>
        <div class="line reward-line" hidden><span class="t">獎勵</span><span class="s reward-text"></span></div>
        <div class="line script-line" hidden><span class="t">劇本</span><span class="s script-text"></span></div>
      </div>
    </div>
    <div class="app-help" hidden><div class="app-help-head"><span>去鑑定會做什麼</span><button class="app-help-close" title="關閉（Esc）">✕</button></div><ol></ol></div>`;
  const $ = selector => root.querySelector(selector);
  panel = {
    box: $('.panel'), dot: $('.dot'), label: $('.label'),
    timerText: $('.timer-text'), sumText: $('.sum-text'),
    groups: Object.fromEntries(groupList.map(group => {
      const row = $(`[data-group="${group.id}"]`);
      return [group.id, { text: row.querySelector('.trigger-text'), start: row.querySelector('.tstart'), stop: row.querySelector('.tstop') }];
    })),
    start: $('.start'), stop: $('.stop'),
    randomText: $('.random-text'), rstart: $('.rstart'), rstop: $('.rstop'),
    idleText: $('.idle-text'), istart: $('.istart'), istop: $('.istop'),
    macroText: $('.macro-text'), mstop: $('.mstop'),
    huntText: $('.hunt-text'), huntChar: $('.hunt-char'), hstart: $('.hstart'), hscan: $('.hscan'), hscanclear: $('.hscanclear'), hscholar: $('.hscholar'), hstop: $('.hstop'), hride: $('.hride'), hmanual: $('.hmanual'), happ: $('.happ'), happhelp: $('.happhelp'), appHelp: $('.app-help'), appHelpList: $('.app-help ol'), appHelpClose: $('.app-help-close'),
    sbtn: $('.sbtn'), scholarText: $('.scholar-text'),
    rewardLine: $('.reward-line'), rewardText: $('.reward-text'),
    scriptLine: $('.script-line'), scriptText: $('.script-text'),
    confirm: $('.confirm'),
  };
  try {
    // 圖片網址：本機 assets/ 有就用本機（開發模式，由 background 探測），否則用 background 下載存進 storage 的 data URL，都沒有就不給（顯示外觀待補）。
    // 動畫沒開就不讀圖鍵；打開或下載完成（索引變動）時重新建一次動畫
    let mountSeq = 0;
    let mountedUrls = null;
    let localNames = null;
    const mountCharacterAnimation = async () => {
      const assets = globalThis.CatworldCharacterAssets;
      const seq = ++mountSeq;
      let local = [];
      let stored = {};
      characterAnimationOn = (await chrome.storage.local.get('characterAnimationEnabled')).characterAnimationEnabled === true;
      if (characterAnimationOn) {
        // 本機有哪些圖整個分頁生命週期不會變，問一次就好（下載中每存一張索引都會觸發這裡）
        if (!localNames) localNames = (await chrome.runtime.sendMessage({ type: assets.PROBE_MESSAGE }).catch(() => null))?.local ?? null;
        local = localNames ?? [];
        stored = await chrome.storage.local.get([assets.INDEX_KEY, ...assets.NAMES.filter(name => !local.includes(name)).map(assets.imageKey)]);
      }
      if (seq !== mountSeq) return;
      const url = name => assets.resolveUrl(name, { local, stored, getURL: file => chrome.runtime.getURL(file) });
      // 圖沒變就不重建（重建會丟掉拖曳中的狀態，也不必每次開關都重畫），只更新下載狀態文字
      const urls = assets.NAMES.map(url).join('|');
      const index = stored[assets.INDEX_KEY];
      const status = index?.downloading ? { text: `角色圖下載中 ${Math.floor(100 * index.downloading.done / Math.max(1, index.downloading.total))}%` }
        : index?.error ? { text: '角色圖下載失敗，稍後重試', level: 'warn' } : {};
      if (characterAnimation && urls === mountedUrls) { characterAnimation.setStatus(status.text, status.level); return; }
      mountedUrls = urls;
      characterAnimation?.destroy();
      const mountSkin = name => { const image = url(name); return { practice:image, combat:image, frames:4 }; };
      characterAnimation = globalThis.CatworldCharacterAnimation?.attachFloating(root, url('characters'), url('monsters'), url('monsters-extra'), url('monsters-batch3'), url('monsters-common'), url('monsters-wild'), url('monsters-tomb'), url('monsters-factions'), url('battle-forest'), { '猴大':{practice:url('player-monkey-cute'),combat:url('player-monkey-cute'),tired:{practice:url('player-monkey-tired-practice'),combat:url('player-monkey-tired-combat')},faint:{practice:url('player-monkey-faint-practice'),combat:url('player-monkey-faint-combat')}}, '小馬怪':{practice:url('player-horse'),combat:url('player-horse'),tired:{practice:url('player-horse-tired-practice'),combat:url('player-horse-tired-combat')},faint:{practice:url('player-horse-faint-practice'),combat:url('player-horse-faint-combat')}}, '筍大':{practice:url('player-bamboo'),combat:url('player-bamboo'),frames:4,tired:{practice:url('player-bamboo-tired'),combat:url('player-bamboo-tired')},faint:{practice:url('player-bamboo-faint'),combat:url('player-bamboo-faint')}}, 'Fenrir':{practice:url('player-fenrir-practice'),combat:url('player-fenrir-combat'),bath:url('player-fenrir-bath')}, 'Mukoda':{practice:url('player-mukoda-practice'),combat:url('player-mukoda-practice'),bath:url('player-mukoda-bath'),whipPractice:url('player-mukoda-whip-practice'),whipCombat:url('player-mukoda-whip-combat'),special:{'劍':url('player-mukoda-special-sword')},tired:{practice:url('player-mukoda-tired-practice'),combat:url('player-mukoda-tired-combat')},faint:{practice:url('player-mukoda-faint-practice'),combat:url('player-mukoda-faint-combat')}}, 'Mukoda・騎白馬':{practice:url('player-mukoda-mount-white-practice'),combat:url('player-mukoda-mount-white-combat'),frames:8}, 'Mukoda・騎烏黑駒':{practice:url('player-mukoda-mount-black-practice'),combat:url('player-mukoda-mount-black-combat'),frames:8}, 'Mukoda・騎赤兔馬':{practice:url('player-mukoda-mount-redhare-practice'),combat:url('player-mukoda-mount-redhare-combat'),frames:8}, 'Mukoda・騎聖獸斯雷普尼爾':{practice:url('player-mukoda-mount-holy-practice'),combat:url('player-mukoda-mount-holy-combat'),frames:8}, '猴大・騎白馬':mountSkin('player-monkey-cute-mount-white'), '猴大・騎烏黑駒':mountSkin('player-monkey-cute-mount-black'), '猴大・騎赤兔馬':mountSkin('player-monkey-cute-mount-redhare'), '猴大・騎聖獸斯雷普尼爾':mountSkin('player-monkey-cute-mount-holy'), '小馬怪・騎白馬':mountSkin('player-horse-mount-white'), '小馬怪・騎烏黑駒':mountSkin('player-horse-mount-black'), '小馬怪・騎赤兔馬':mountSkin('player-horse-mount-redhare'), '小馬怪・騎聖獸斯雷普尼爾':mountSkin('player-horse-mount-holy'), '筍大・騎白馬':mountSkin('player-bamboo-mount-white'), '筍大・騎烏黑駒':mountSkin('player-bamboo-mount-black'), '筍大・騎赤兔馬':mountSkin('player-bamboo-mount-redhare'), '筍大・騎聖獸斯雷普尼爾':mountSkin('player-bamboo-mount-holy'), 'Fenrir・騎白馬':mountSkin('player-fenrir-mount-white'), 'Fenrir・騎烏黑駒':mountSkin('player-fenrir-mount-black'), 'Fenrir・騎赤兔馬':mountSkin('player-fenrir-mount-redhare'), 'Fenrir・騎聖獸斯雷普尼爾':mountSkin('player-fenrir-mount-holy') }, { scenes:Object.fromEntries(['forest','town','mountain','indoor','cave','ginkgo','inn-spring','roadside-inn','guest-room','tianfu-hall','tianfu-upstairs'].map(name => [name,url('battle-' + name)])), unknownMonsterUrl:url('enemy-unknown'), nearbyPlayersUrl:url('nearby-players'), redFlowerHenchmanUrl:url('red-flower-henchman'), redFlowerMemberUrl:url('red-flower-member'), redFlowerSeniorUrl:url('red-flower-senior') });
      characterAnimation?.setMount(animationMount?.mount());
      characterAnimation?.setSuppressed?.(map3dFeatureOn);
      characterAnimation?.setStatus(status.text, status.level);
      characterStore.get('mainWeapon').then(data => characterAnimation?.setWeapon(data.mainWeapon)).catch(() => {});
    };
    const loadMainWeapon = () => characterStore.get('mainWeapon').then(data => { mainWeaponName = data.mainWeapon ?? ''; }).catch(() => {});
    loadMainWeapon();
    // 動畫開著時遊戲頁一載入就請 background 檢查角色圖要不要更新（節流與補檔由 background 判斷）
    chrome.storage.local.get('characterAnimationEnabled').then(data => {
      if (data.characterAnimationEnabled === true) chrome.runtime.sendMessage({ type: globalThis.CatworldCharacterAssets.CHECK_MESSAGE }).catch(() => {});
    }).catch(() => {});
    mountCharacterAnimation().catch(error => console.error('[catworld] 角色動畫初始化失敗', error));
    watchSpecialAttackCooldown();
    CatworldCharacterStore.onCharacter(() => { loadMainWeapon(); characterStore.get('mainWeapon').then(data => characterAnimation?.setWeapon(data.mainWeapon)).catch(() => {}); });
    characterStore.onChanged((changes, area) => {
      if (area !== 'local') return;
      if (changes.mainWeapon) { mainWeaponName = changes.mainWeapon.newValue ?? ''; characterAnimation?.setWeapon(changes.mainWeapon.newValue); }
      if (changes.characterAnimationEnabled) characterAnimationOn = changes.characterAnimationEnabled.newValue === true;
      if (changes.characterAssets || changes.characterAnimationEnabled?.newValue === true) mountCharacterAnimation().catch(() => {});
    });
  } catch (error) {
    console.error('[catworld] 角色動畫初始化失敗', error);
  }
  // 「數值」區塊放在面板最上方；壞了不能牽連後面開始／停止按鈕的綁定
  try {
    statsBlock = CatworldStatsBlock.attach(root);
  } catch (error) {
    console.error('[catworld] 數值區塊初始化失敗', error);
  }
  // 「密語」區塊（只在置頂浮窗顯示）放在數值區塊上面；壞了一樣不能牽連後面的綁定
  try {
    whisperBlock = CatworldWhisperBlock.attach(root);
    // 配色（設定頁選，缺值＝橘）：啟動時讀一次，之後設定頁改了馬上跟著變
    chrome.storage.local.get('whisperColor').then(data => whisperBlock?.setColor(data.whisperColor)).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.whisperColor) whisperBlock?.setColor(changes.whisperColor.newValue);
    });
  } catch (error) {
    console.error('[catworld] 密語區塊初始化失敗', error);
  }
  // 「技能等級」一行（只在置頂浮窗顯示）放在數值區塊下面；壞了一樣不能牽連後面的綁定
  try {
    skillLevels = CatworldSkillLevels.attach(root);
  } catch (error) {
    console.error('[catworld] 技能等級初始化失敗', error);
  }
  // 「怪物」列：讀 #exp 列出適合打的怪、怪物出現時顯示資訊（資料由 background 提供）
  // 怪物列壞了不能牽連後面開始／停止按鈕的綁定
  let zapPanel = null;
  try {
    zapPanel = CatworldZapPanel.attach(root, { startSteps: text => startMacro(text), readExp: () => Number((document.getElementById('exp')?.textContent || '').replace(/[,\s]/g, '')) });
  } catch (error) {
    console.error('[catworld] 怪物列初始化失敗', error);
  }
  // 「解謎」列：狀態讀不到要給 NaN（不是 0），否則會被當成「經驗／內力不夠」；「送出」走巨集（算 active()、驗證碼時取消）
  const readNumber = readGameNumber;
  let riddleUI = null;
  try {
    riddleUI = CatworldZapRiddleUI.attach(root, {
      readStats: () => ({ exp: readNumber('exp'), force: readNumber('max_force') }),
      startSteps: text => startMacro(text),
      readInventory: () => askGame('i', 'inventory', sendScholarStep('i')),
      readBags: readScholarBags,
      runMacro: runScholarMacro,
      stopMacros: () => cancelMacros('scholar'),
      characterName,
    });
  } catch (error) {
    console.error('[catworld] 解謎列初始化失敗', error);
  }
  // 「拜師」列：搜導師、功法、心法（資料內建，不經 background）；壞了不能牽連後面按鈕的綁定
  let mentorUI = null;
  try {
    mentorUI = CatworldMentorUI.attach(root, { startSteps: text => startMacro(text) });
  } catch (error) {
    console.error('[catworld] 拜師列初始化失敗', error);
  }
  // 「裝備」列：借用怪物列的浮層區段；讀取目前穿著送的 i／view 也走巨集
  try {
    if (!zapPanel) throw new Error('怪物列沒有初始化，裝備列借用不到浮層');
    equipmentUI = CatworldZapEquipmentUI.attach(root, {
      overlay: { section: zapPanel.sections.equipment, touchHint: zapPanel.touchHint, el: zapPanel.el },
      readExp: () => readNumber('exp'),
      startSteps: text => startMacro(text),
      // 自動讀取穿著要避開：巡怪、遊戲巨集在跑、角色忙碌、驗證碼或真人驗證開著
      isBusy: automationBusy,
    });
  } catch (error) {
    console.error('[catworld] 裝備列初始化失敗', error);
  }
  // 3D 地圖的怪物表：第一次要用時才讀（含內建資料的合併不便宜），蒐集資料一改就作廢重讀；同一份資料回傳同一個物件，3D 地圖靠它判斷有沒有變
  let map3dRows = null; // 合併後的怪物表依區域整理：Map<區域, { 房間鍵: [怪物] }>
  let map3dLoading = false;
  let map3dStale = false; // 讀的途中蒐集資料又改了：讀完再讀一次
  const map3dLoad = () => {
    if (map3dLoading) return;
    map3dLoading = true;
    // 蒐集到的名稱排前面（儲存裡的原樣），再接內建的（withBuiltin 是內建在前，巡怪等共用它，不改；這裡自己排）
    Promise.resolve(chrome.storage.local.get('mapMonsters')).then(data => {
      const own = data.mapMonsters || {};
      const byArea = new Map();
      CatworldMapCollect.rows(CatworldMapCollect.withBuiltin(own)).forEach(row => {
        if (!byArea.has(row.area)) byArea.set(row.area, {});
        const key = `${row.area}/${row.room}`;
        const mine = (own[key]?.mobs ?? []).filter(name => row.mobs.includes(name));
        byArea.get(row.area)[key] = [...mine, ...row.mobs.filter(name => !mine.includes(name))];
      });
      map3dRows = byArea;
    }).catch(error => console.error('[catworld] 3D 地圖讀怪物資料失敗', error)).finally(() => { map3dLoading = false; if (map3dStale) { map3dStale = false; map3dLoad(); } });
  };
  const map3dNone = {};
  const map3dMobsOf = area => {
    if (!map3dRows) { map3dLoad(); return map3dNone; }
    return map3dRows.get(area) ?? map3dNone;
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.mapMonsters && (map3dRows || map3dLoading)) { map3dStale = map3dLoading; if (!map3dLoading) map3dLoad(); }
  });
  let map3dKeysOn = false; // zapFeatures.map3dKeys：第一人稱用方向鍵移動（試用）
  // 設定頁「玩家外觀」清單（map3dPlayerLooks，原樣的文字）解析後的 玩家ID → 外觀名；壞的行略過
  let map3dPlayerLooks = new Map();
  Promise.resolve(chrome.storage.local.get(CatworldPlayerLooks.KEY)).then(data => { map3dPlayerLooks = CatworldPlayerLooks.parse(data?.[CatworldPlayerLooks.KEY]).map; }).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[CatworldPlayerLooks.KEY]) map3dPlayerLooks = CatworldPlayerLooks.parse(changes[CatworldPlayerLooks.KEY].newValue).map;
  });
  // 3D 地圖：位置與巡怪同一個入口（伺服器位置，伺服器資料關掉時退回地圖視窗上自己那一格）
  try {
    map3d = CatworldMap3dUI.attach({
      location: () => CatworldMapCollect.currentRoom(document),
      visibleArea: () => CatworldMapHuntUI.visibleArea(document),
      alive: () => contextAlive(chrome),
      // 每間房的其他玩家（房間鍵 → ID；伺服器名單與地圖視窗後備都在 mapPlayers 裡，自己已排除）、怪物（蒐集到的加內建的）、巡怪還沒處理的目標房間
      players: (area, codes) => Object.fromEntries(codes.map(code => [`${area}/${code}`, mapPlayers(area, code)]).filter(([, ids]) => ids?.length)),
      mobs: map3dMobsOf, // 資料上常出沒的怪（只給說明框，滑過別間房時列出）
      seen: () => map3dSeen, // 自己這間房最近一次房間畫面裡真的看到的怪（畫成小人的只有這個）
      targets: () => hunt?.targetRooms() ?? [],
      fightTarget: () => hunt?.fightTarget() ?? null, // 巡怪現在打的那一隻（{ full, position }），3D 地圖標紅箭頭
      // 正在打的對手（角色動畫同一個判斷：巡怪已確認開戰的，沒有就看戰鬥追蹤器；animationCombat 不論角色動畫開不開都在吃輸出）與主要武器
      combat: () => hunt?.opponent() || animationCombat?.opponent() || null,
      weapon: () => mainWeaponName,
      selfHealth: keePercent, // 自己的氣條（繪製器每一幀讀一次）
      exits: map3dExitsOf,
      springs: () => map3dSprings,
      tubs: () => map3dTubs,
      interiors: () => map3dInteriors,
      // 俯視的騎馬：自己的馬（沒騎 null）、玩家 ID 的馬、清單指定外觀的騎馬圖集（通用角色或圖沒下載回 null，繪製器畫方塊人坐在馬上）
      selfMount: () => animationMount?.mount() ?? null,
      playerMount: id => map3dRiders[String(id).toLowerCase()] ?? null,
      mountArt: (id, mount) => {
        const { skin } = CatworldPlayerLooks.spriteTarget(id, map3dPlayerLooks);
        return characterAnimationOn && skin ? characterAnimation?.playerSprite?.({ skin, mount }) ?? null : null;
      },
      // 自己的立牌：角色動畫現在的外觀與武器的待機圖（同一個來源，不另外下載）；動畫關著或沒有圖回 null，3D 地圖就畫方塊小人
      selfSprite: () => (characterAnimationOn ? characterAnimation?.selfSprite?.() ?? null : null),
      // 怪物立牌：怪名（加 ID）對應的角色動畫怪物圖，規則和面板的對手圖同一份；動畫關著或沒有圖回 null，那隻怪就畫方塊小人
      enemySprite: (name, id) => (characterAnimationOn ? characterAnimation?.enemySprite?.(name, id) ?? null : null),
      // 其他玩家的立牌：清單上寫的外觀，沒寫的依 ID 固定落在三個通用角色之一，圖取角色動畫已有的（只畫待機）；動畫關著或圖還沒下載回 null，那個玩家就畫方塊小人
      playerArt: id => (characterAnimationOn ? characterAnimation?.playerSprite?.(CatworldPlayerLooks.spriteTarget(id, map3dPlayerLooks)) ?? null : null),
      // 「走過去」：巡怪、去鑑定、巨集、角色忙碌、驗證碼、真人驗證任一在進行就停用（定時、隨機不算；automationBusy，裝備列自動讀取與商人自動 list 也用它）；送出走 startMacro，閒置時佇列不送單一指令，巨集在跑才算 active()
      isBusy: automationBusy,
      send: command => startMacro(command, 'map3d'),
      // 第一人稱的方向鍵（試用，設定頁勾了才有）：有出口的方向走一步，走法和「走過去」一樣；忙碌（同一個 automationBusy）就不送
      keysOn: () => map3dKeysOn,
      step: ({ direction, command }) => (!automationBusy() ? startMacro(command ?? direction, 'map3d') : false),
    });
  } catch (error) {
    console.error('[catworld] 3D 地圖初始化失敗', error);
  }
  // 怪物／鑑定（含裝備比較）／解謎三組功能的開關，預設全關；popup 設定頁改了馬上生效
  const applyZapFeatures = features => {
    zapPanel?.setEnabled({ mobs: features?.mobs === true, items: features?.items === true });
    equipmentUI?.setEnabled(features?.items === true);
    riddleUI?.setEnabled(features?.riddles === true);
    mentorUI?.setEnabled(features?.masters === true);
    map3d?.setEnabled(features?.map3d === true);
    map3dFeatureOn = features?.map3d === true;
    characterAnimation?.setSuppressed?.(map3dFeatureOn);
    map3dKeysOn = features?.map3dKeys === true;
    map3d?.setMotion(features?.map3dMotion !== false);
    whisperBlock?.setEnabled(features?.whisper !== false);
    // 書生助手那一列：缺值＝顯示；藏起來時助手開著就一起關掉（和按鈕的關閉同一條路），免得看不見卻還在跑
    const scholarShown = features?.scholar !== false;
    root.querySelector('.scholar-line').hidden = !scholarShown;
    if (!scholarShown && scholarHelper.on) toggleScholarHelper();
    panel.replace?.();
    // 地圖巡怪：預設關閉，關著時整個「巡怪」列（含選怪清單）藏起來；關掉時正在巡就停下來
    const huntOn = features?.hunt === true;
    root.querySelector('.hunt-line').hidden = !huntOn;
    root.querySelector('.hunt-char-line').hidden = !huntOn;
    if (!huntOn) {
      const pickBox = root.querySelector('.hunt-pick');
      if (pickBox) pickBox.hidden = true;
      if (hunt.on()) hunt.stop('巡怪功能已在設定頁關閉，已停止');
      if (appraise.on()) appraise.stop('巡怪功能已在設定頁關閉，已停止');
      if (stopManual()) renderPanel();
    }
  };
  applyZapFeatures(null);
  chrome.storage.local.get('zapFeatures').then(data => applyZapFeatures(data.zapFeatures)).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.zapFeatures) applyZapFeatures(changes.zapFeatures.newValue);
  });

  // 點面板不要讓遊戲輸入框失去游標
  root.addEventListener('mousedown', e => e.preventDefault());
  // 面板的「開始」每次都重新讀儲存的設定：設定頁每改一個欄位就存，但這裡的 settings 與 group.config 只在頁面載入時讀過一次，
  // 直接用會跑到改之前的舊設定
  panel.start.addEventListener('click', async () => {
    if (running) return;
    const { settings: saved } = await characterStore.get('settings');
    if (saved) settings = { ...settings, ...saved };
    if (running) return;
    if (!fixedItems().length) {
      stop('尚未設定固定指令，請先在 popup 設定');
      return;
    }
    start(settings);
  });
  panel.stop.addEventListener('click', () => { if (running) stop(); });
  panel.rstart.addEventListener('click', async () => {
    if (randomRunning) return;
    const { settings: saved } = await characterStore.get('settings');
    if (saved) settings = { ...settings, ...saved };
    if (randomRunning) return;
    if (!randomItems().length) {
      stopRandom('尚未設定隨機指令，請先在 popup 設定');
      return;
    }
    startRandom(settings);
  });
  panel.rstop.addEventListener('click', () => { if (randomRunning) stopRandom(); });
  panel.istart.addEventListener('click', async () => {
    if (idleState) return;
    const { idleSettings: saved } = await chrome.storage.local.get('idleSettings');
    if (!idleState) startIdle(saved);
  });
  panel.istop.addEventListener('click', () => { if (idleState) cancelIdle(); });
  groupList.forEach(group => {
    const row = panel.groups[group.id];
    row.start.addEventListener('click', async () => {
      if (group.on) return;
      const saved = CatworldTriggerEngine.loadGroupSettings(await characterStore.get(['triggerGroupSettings', 'triggerSettings']));
      if (saved[group.id]) group.config = saved[group.id];
      if (group.on) return;
      if (!group.config) {
        group.note = '尚未設定觸發規則，請先在 popup 設定';
        renderPanel();
        return;
      }
      startTriggers(group, group.config);
    });
    row.stop.addEventListener('click', () => { if (group.on) stopTriggers(group); });
  });
  panel.mstop.addEventListener('click', () => { cancelMacros(); renderPanel(); });
  // 「選怪」：勾選清單；壞了不能牽連後面按鈕的綁定
  try {
    huntPicker = CatworldMapHuntUI.attach(root, {
      readStore: mapStore,
      readPicks: async () => (await characterStore.get(CatworldMapHuntUI.PICKS_KEY))[CatworldMapHuntUI.PICKS_KEY],
      writePicks: picks => characterStore.set({ [CatworldMapHuntUI.PICKS_KEY]: picks }),
      readNoFight: async () => (await chrome.storage.local.get(CatworldMapHuntUI.NO_FIGHT_KEY))[CatworldMapHuntUI.NO_FIGHT_KEY],
      writeNoFight: names => chrome.storage.local.set({ [CatworldMapHuntUI.NO_FIGHT_KEY]: names }),
      readBatch: async () => CatworldMapHunt.normalizeSettings((await characterStore.get(CatworldMapHunt.SETTINGS_KEY))[CatworldMapHunt.SETTINGS_KEY]).batchByMob === 'on',
      relayout: () => panel.replace(),
      currentArea: () => gmcpLocation()?.area,
    });
  } catch (error) {
    console.error('[catworld] 選怪清單初始化失敗', error);
  }
  // 去鑑定進行中不能開始巡怪或掃描（兩邊會同時送指令）
  const appraiseBusy = () => {
    if (!appraise.on()) return false;
    rideNote = { text: '去鑑定進行中，先按「停止」', until: Date.now() + RIDE_NOTE_MS };
    renderPanel();
    return true;
  };
  panel.hstart.addEventListener('click', async () => {
    if (hunt.on() || appraiseBusy()) return;
    watchCharacter();
    armDetection();
    await hunt.start();
  });
  panel.hscan.addEventListener('click', async () => {
    if (hunt.on() || appraiseBusy()) return;
    watchCharacter();
    armDetection();
    await hunt.start({ scan: true });
  });
  // 找書生：書生助手沒開就先走開啟流程（檢查不過就不開始）
  panel.hscholar.addEventListener('click', async () => {
    if (hunt.on() || appraiseBusy() || scholarHelper.checking) return;
    if (!scholarHelper.on) await toggleScholarHelper();
    if (!scholarHelper.on || hunt.on()) return;
    watchCharacter();
    armDetection();
    await hunt.start({ scholar: true });
  });
  panel.hscanclear.addEventListener('click', clearVisitedHere);
  panel.hstop.addEventListener('click', () => {
    if (hunt.on()) hunt.stop();
    if (appraise.on()) appraise.stop();
  });
  panel.happ.addEventListener('click', async () => {
    if (hunt.on() || appraise.on() || captcha || presenceOpen()) return;
    watchCharacter();
    armDetection();
    await appraise.start();
  });
  // 說明視窗：開啟時才讀設定（去鑑定設定與巡怪設定），內容由 CatworldAppraise.helpSteps 組出；去鑑定進行中也能開
  const closeAppraiseHelp = () => { panel.appHelp.hidden = true; document.removeEventListener('keydown', onHelpKey, true); };
  const onHelpKey = event => { if (event.key === 'Escape') { event.stopPropagation(); closeAppraiseHelp(); } };
  panel.happhelp.addEventListener('click', async () => {
    const key = CatworldAppraise.SETTINGS_KEY;
    const hunting = CatworldMapHunt.normalizeSettings((await characterStore.get(CatworldMapHunt.SETTINGS_KEY))[CatworldMapHunt.SETTINGS_KEY]);
    const steps = CatworldAppraise.helpSteps((await characterStore.get(key))[key], {
      altId: hunting.altId, giveIds: CatworldMapHunt.giveList(hunting), bagId: hunting.sortBag, healMode: hunting.healMode,
      healCommand: hunting.healMode === 'eat' ? hunting.eatCommand : hunting.restCommand,
    });
    panel.appHelpList.replaceChildren(...steps.map(step => {
      const item = document.createElement('li');
      item.append(step.text);
      if (step.steps) {
        const meta = document.createElement('div');
        meta.className = 'meta';
        meta.textContent = `${step.steps} 步，出發前要 ${step.qi} 氣`;
        item.append(meta);
      }
      if (step.command) {
        const code = document.createElement('code');
        code.textContent = step.command;
        item.append(code);
      }
      return item;
    }));
    panel.appHelp.hidden = false;
    document.addEventListener('keydown', onHelpKey, true);
  });
  panel.appHelpClose.addEventListener('click', closeAppraiseHelp);
  panel.hride.addEventListener('click', toggleRideHere);
  chrome.storage.local.get(CatworldMapCollect.RIDE_KEY).then(data => { rideStore = CatworldMapCollect.normalizeRideRooms(data[CatworldMapCollect.RIDE_KEY]); }).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[CatworldMapCollect.RIDE_KEY]) rideStore = CatworldMapCollect.normalizeRideRooms(changes[CatworldMapCollect.RIDE_KEY].newValue);
  });
  panel.hmanual.addEventListener('click', () => {
    if (manualRecord) stopManual();
    else startManual();
    renderPanel();
  });
  panel.sbtn.addEventListener('click', toggleScholarHelper);
  panel.confirm.addEventListener('click', confirmAlert);
  // ⚙：交給背景腳本在新分頁開啟設定頁，再按一次關閉
  $('.gear').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'TOGGLE_SETTINGS' }));

  const saveUi = ui => chrome.storage.local.set({ [PANEL_UI_KEY]: { ...ui } });
  const ui = { left: null, top: null, collapsed: false, controlsCollapsed: false };
  const showControls = () => {
    panel.box.classList.toggle('controls-collapsed', ui.controlsCollapsed);
    $('.ctl-toggle').textContent = ui.controlsCollapsed ? '▸' : '▾';
  };
  // 依面板目前的實際大小夾在可視範圍內（收合後尺寸會變）
  const place = (left, top) => {
    const { width, height } = host.getBoundingClientRect();
    const maxLeft = Math.max(0, (document.documentElement.clientWidth || window.innerWidth) - width);
    const maxTop = Math.max(0, (document.documentElement.clientHeight || window.innerHeight) - height);
    host.style.left = `${Math.min(Math.max(0, left), maxLeft)}px`;
    host.style.top = `${Math.min(Math.max(0, top), maxTop)}px`;
    host.style.right = 'auto';
  };
  const replace = () => {
    // 面板在置頂浮窗裡時，主頁面的視窗大小與位置計算都不能碰它
    if (host.ownerDocument !== document) return;
    if (ui.left !== null && ui.top !== null) place(ui.left, ui.top);
  };
  panel.replace = replace;
  // 遊戲自己的浮動視窗（地圖、狀態、巨集、設定）是玩家拖到哪就固定在哪，沒打開時是 visibility:hidden 但仍佔位置。
  // 使用者沒有自己拖過面板時，只避開「現在看得見、而且在畫面內」的視窗：先試預設位置，
  // 重疊就排到它們下方，放不下再排到左邊，都放不下才留在原位
  panel.avoidMap = () => {
    if (host.ownerDocument !== document) return;
    if (ui.left !== null && ui.top !== null) return;
    const viewW = document.documentElement.clientWidth || window.innerWidth;
    const viewH = document.documentElement.clientHeight || window.innerHeight;
    const { width, height } = host.getBoundingClientRect();
    const MARGIN = 12;
    const visible = ['map_table', 'monitor', 'macro_table', 'setting_table']
      .map(id => document.getElementById(id))
      .filter(el => el && getComputedStyle(el).visibility === 'visible')
      .map(el => el.getBoundingClientRect())
      .filter(r => r.width > 0 && r.height > 0 && r.right > 0 && r.left < viewW && r.bottom > 0 && r.top < viewH);
    const hits = (right, top) => visible.filter(r =>
      r.left < viewW - right && r.right > viewW - right - width && r.top < top + height && r.bottom > top);
    let right = MARGIN;
    let top = MARGIN;
    if (hits(right, top).length) {
      for (let guard = 0; guard <= visible.length; guard++) {
        const hit = hits(right, top);
        if (!hit.length) break;
        top = Math.ceil(Math.max(...hit.map(r => r.bottom))) + 8;
      }
      if (top + height > viewH - MARGIN) {
        top = MARGIN;
        const leftmost = Math.min(...hits(right, top).map(r => r.left));
        const candidate = viewW - leftmost + 8;
        if (viewW - candidate - width >= 0 && !hits(candidate, top).length) right = candidate;
      }
    }
    host.style.top = `${top}px`;
    host.style.right = `${right}px`;
  };
  window.addEventListener('resize', () => { replace(); panel.avoidMap(); });
  // 置頂浮窗：把整個面板搬進永遠置頂的小視窗（Document Picture-in-Picture），關掉就搬回來。
  // 沒有這個 API（舊瀏覽器、或擴充功能環境不給）就隱藏按鈕；開不了的原因顯示在巨集列的提示區
  let pipWindow = null;
  const pip = CatworldPip.create({
    host,
    pipApi: globalThis.documentPictureInPicture,
    sizeStore: {
      load: async () => (await chrome.storage.local.get(PIP_SIZE_KEY))[PIP_SIZE_KEY],
      save: size => chrome.storage.local.set({ [PIP_SIZE_KEY]: size }),
    },
    notify: text => { macroNote = { text, until: Date.now() + 8000 }; renderPanel(); },
    onChange: (open, win) => {
      $('.pip').toggleAttribute('data-open', open);
      $('.pip').title = open ? '收回面板到遊戲頁' : '用永遠置頂的小視窗顯示面板';
      $('.pip').setAttribute('aria-label', open ? '收回' : '置頂');
      // 浮窗裡的互動也算玩家有互動（警報提示靠它停止）；關掉時把它拿掉
      if (open) { pipWindow = win; interactionHub.addWindow(win); }
      else if (pipWindow) { interactionHub.removeWindow(pipWindow); pipWindow = null; }
      // 搬回來之後重新排：面板在浮窗期間主視窗可能被縮小過，不重排會跑到畫面外或蓋住遊戲視窗
      if (!open) { replace(); panel.avoidMap(); }
    },
  });
  $('.pip').hidden = !pip.supported;
  if (!pip.supported) console.info('[catworld] 這個環境沒有 documentPictureInPicture，已隱藏「置頂」按鈕');
  $('.pip').addEventListener('click', () => { pip.toggle(); });
  $('.toggle').addEventListener('click', () => {
    ui.collapsed = !ui.collapsed;
    panel.box.classList.toggle('collapsed', ui.collapsed);
    $('.toggle').textContent = ui.collapsed ? '+' : '–';
    replace();
    saveUi(ui);
  });
  $('.ctl-toggle').addEventListener('click', () => {
    ui.controlsCollapsed = !ui.controlsCollapsed;
    showControls();
    replace();
    saveUi(ui);
  });
  $('.head').addEventListener('pointerdown', e => {
    if (e.target.closest('.toggle, .gear, .confirm, .pip')) return;
    // 面板在置頂浮窗裡時不能拖：座標是浮窗的，會被存成面板位置、之後主頁面的位置就壞了
    if (host.ownerDocument !== document) return;
    const rect = host.getBoundingClientRect();
    const offsetX = e.clientX - rect.left;
    const offsetY = e.clientY - rect.top;
    const head = e.currentTarget;
    head.setPointerCapture(e.pointerId);
    const move = ev => place(ev.clientX - offsetX, ev.clientY - offsetY);
    const up = () => {
      head.removeEventListener('pointermove', move);
      head.removeEventListener('pointerup', up);
      const moved = host.getBoundingClientRect();
      ui.left = moved.left;
      ui.top = moved.top;
      saveUi(ui);
    };
    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', up);
  });

  chrome.storage.local.get(PANEL_UI_KEY).then(data => {
    Object.assign(ui, data[PANEL_UI_KEY]);
    if (ui.left !== null && ui.top !== null) place(ui.left, ui.top);
    panel.box.classList.toggle('collapsed', ui.collapsed);
    $('.toggle').textContent = ui.collapsed ? '+' : '–';
    showControls();
  });

  document.documentElement.append(host);
  setInterval(() => { watchCharacter(); renderPanel(); }, 1000);
  watchCharacter();
  renderPanel();
}

// 這一組有讀不到的 @巨集 N 時，把警告放在觸發列最前面（紅字，一直顯示；每秒重算，巨集修好就消失）
function triggerSummary(group) {
  const summary = triggerSummaryBase(group);
  const warnings = macroWarnings(group);
  return warnings.length ? { ...summary, text: `⚠ ${warnings.join('；')}\n${summary.text}`, alert: true } : summary;
}
function triggerSummaryBase(group) {
  if (!group.on) return { text: group.note || '未啟動', alert: false, disabled: 0 };
  const rules = group.engine.snapshot().rules.filter(rule => rule.phase !== 'off');
  const disabled = rules.filter(rule => rule.phase === 'disabled');
  if (disabled.length) return { text: `「${disabled[0].label}」${disabled[0].text}`, alert: true, disabled: disabled.length };
  // 命中後等待延遲的規則：每條一行，顯示還有幾秒、要執行哪些指令
  const pending = rules.filter(rule => rule.pendingSeconds !== null);
  if (pending.length) {
    return { text: pending.map(rule => `${rule.label} → ${rule.pendingSeconds} 秒後：${rule.commands.join(' → ')}`).join('\n'), alert: false, disabled: 0 };
  }
  const waiting = rules.find(rule => rule.phase === 'waiting');
  if (waiting) return { text: `${waiting.label} → ${waiting.text}`, alert: false, disabled: 0 };
  return { text: `${rules.length} 條待命`, alert: false, disabled: 0 };
}

// 巨集列：有巨集在跑就顯示「還有幾秒、下一個指令」，格式錯誤沒有執行時顯示原因 8 秒；都沒有就只剩列上的按鈕（匯出等），狀態文字是空的
function macroSummary() {
  if (!macroRuns.size) {
    if (macroNote && Date.now() < macroNote.until) return { text: macroNote.text, alert: true };
    macroNote = null;
    return null;
  }
  const run = [...macroRuns][0];
  const more = macroRuns.size > 1 ? `（共 ${macroRuns.size} 個巨集）` : '';
  if (run.frozen) return { text: `暫停中（最優先的指令執行中）${more}`, alert: false };
  if (run.waitUntil) {
    const left = Math.max(0, Math.ceil((run.waitUntil - Date.now()) / 1000));
    return { text: `等待 ${left} 秒後${run.nextCommand === null ? '結束' : `：${run.nextCommand}`}${more}`, alert: false };
  }
  return { text: `送出中…${more}`, alert: false };
}

function renderPanel() {
  if (!panel) return;
  if (!contextAlive(chrome)) {
    retire();
    return;
  }
  // 數值區塊：和觸發規則讀的是同一份（readAllStats 用的就是引擎的 readStat）；壞了不能影響面板其他部分
  try {
    if (statsBlock) {
      statsBlock.setTheme(readMonitorTheme());
      statsBlock.render(readAllStats(), readGameNumber('exp'));
    }
  } catch (error) {
    // 每秒都會跑：出錯只印第一次，不要洗版
    if (!statsRenderFailed) console.error('[catworld] 數值區塊更新失敗', error);
    statsRenderFailed = true;
  }
  const animationOpponent = hunt?.opponent() || animationCombat?.opponent();
  const animationRoom = CatworldMapCollect.currentRoom(document);
  characterAnimation?.render({
    combat: Boolean(animationOpponent),
    practice: triggerGroups.practice.on && !idlePaused,
    fainted: animationFaint?.fainted(),
    opponent: animationOpponent,
    room: animationInn ? { ...animationRoom, innScene: animationInn } : animationRoom,
    nearbyPlayers: mapPlayers(animationRoom?.area, animationRoom?.room) ?? [],
    qi: readStat('氣'),
    paused: retired,
  });
  const captchaStopped = !active() && /驗證/.test(stopReason);
  const summaries = groupList.map(group => triggerSummary(group));
  const anyAlert = summaries.some(summary => summary.alert);
  const disabledTotal = summaries.reduce((total, summary) => total + summary.disabled, 0);
  panel.dot.className = `dot ${anyAlert || captchaStopped ? 'alert' : active() ? 'on' : ''}`;
  const label = anyAlert ? `觸發已停用 ${disabledTotal} 條` : active() ? '執行中' : '已停止';
  panel.label.textContent = ringing ? `${label}・響鈴中` : label;
  panel.confirm.hidden = !ringing;
  let timerText = stopReason || '未啟動';
  let randomText = timerText;
  const left = at => `${Math.max(0, Math.ceil((at - Date.now()) / 1000))} 秒後`;
  if (running) {
    // 倒數與「到時候要執行哪些指令」：固定指令每一項一行
    timerText = idlePaused ? 'Idle 中，暫停' : fixedRuns.map(run => `固定 ${left(run.at)}：${run.item.command}`).join('\n') || '執行中';
  }
  if (randomRunning) randomText = idlePaused ? 'Idle 中，暫停' : nextRandomAt ? `隨機 ${left(nextRandomAt)}：${nextRandomCommand}` : '執行中';
  const idleText = !idleState ? '未啟動' : idleState.phase === 'idling' ? `Idle 中，${left(idleState.at)}繼續` : `${left(idleState.at)}進入 idle`;
  if (captcha) {
    timerText = captcha.answer ? `驗證碼：已送出 ${captcha.answer}（第 ${captcha.attempts} 次），等遊戲回應…`
      : captcha.sendTimer ? `驗證碼：讀到 ${captcha.read}，${captcha.sendSeconds} 秒後送出…`
        : '驗證碼：等圖印完再自動辨識…';
  }
  let changed = panel.timerText.textContent !== timerText;
  panel.timerText.textContent = timerText;
  if (panel.randomText.textContent !== randomText) changed = true;
  panel.randomText.textContent = randomText;
  if (panel.idleText.textContent !== idleText) changed = true;
  panel.idleText.textContent = idleText;
  groupList.forEach((group, index) => {
    const row = panel.groups[group.id];
    if (row.text.textContent !== summaries[index].text) changed = true;
    row.text.textContent = summaries[index].text;
    row.text.classList.toggle('alert', summaries[index].alert);
    row.start.disabled = group.on;
    row.stop.disabled = !group.on;
  });
  // 摘要列：沿用上面各列的「在跑」判斷（running、randomRunning、idleState、group.on），警報沿用觸發摘要的 anyAlert
  const runningNames = [running && '定時', randomRunning && '隨機', idleState && 'Idle', ...groupList.filter(group => group.on).map(group => group.name)].filter(Boolean);
  const sumText = runningNames.length ? `${runningNames.join('、')} 執行中` : '都沒在跑';
  if (panel.sumText.textContent !== sumText) changed = true;
  panel.sumText.textContent = sumText;
  panel.sumText.classList.toggle('alert', anyAlert);
  if (changed) panel.replace();
  const macro = macroSummary();
  const macroText = macro?.text ?? '';
  if (panel.macroText.textContent !== macroText) {
    panel.macroText.textContent = macroText;
    panel.replace();
  }
  panel.macroText.classList.toggle('alert', Boolean(macro?.alert));
  const rewardText = rewardSummary();
  if (panel.rewardText.textContent !== rewardText) {
    panel.rewardText.textContent = rewardText;
    panel.rewardLine.hidden = !rewardText;
    panel.replace();
  }
  const scriptInfo = scriptSummary();
  if (panel.scriptText.textContent !== scriptInfo) {
    panel.scriptText.textContent = scriptInfo;
    panel.scriptLine.hidden = !scriptInfo;
    panel.replace();
  }
  const huntInfo = hunt.summary();
  // 沒在巡時附上跨區的狀態（巡怪中「第 N／M 區」由引擎自己寫）
  if (!hunt.on()) refreshHuntChainNote();
  const baseHuntText = !hunt.on() && huntChainNote ? `${huntInfo.text}｜${huntChainNote}` : huntInfo.text;
  if (rideNote && Date.now() > rideNote.until) rideNote = null;
  // 去鑑定的步驟、結果（失敗是 error 色、提醒是 warn 色）；巡怪開始後換回巡怪自己的文字
  const appraiseInfo = appraise.status();
  const appraiseShown = Boolean(appraiseInfo.text) && !hunt.on();
  const huntLineText = appraiseShown ? `去鑑定：${appraiseInfo.text}` : rideNote ? `${rideNote.text}｜${baseHuntText}` : baseHuntText;
  if (panel.huntText.textContent !== huntLineText) {
    panel.huntText.textContent = huntLineText;
    panel.replace();
  }
  const charText = `目前角色：${currentCharacter() || '讀不到'}`;
  if (panel.huntChar.textContent !== charText) panel.huntChar.textContent = charText;
  panel.huntText.classList.toggle('alert', appraiseShown ? appraiseInfo.level === 'error' : huntInfo.alert);
  panel.huntText.classList.toggle('warn', appraiseShown && appraiseInfo.level === 'warn');
  panel.huntText.title = huntInfo.detail || '';
  panel.hstart.disabled = hunt.on() || appraise.on();
  panel.hscan.disabled = hunt.on() || appraise.on();
  panel.hscanclear.disabled = hunt.on();
  panel.happ.disabled = hunt.on() || appraise.on();
  const clearArmed = !!visitedClearArmed && Date.now() <= visitedClearArmed.until;
  panel.hscanclear.textContent = clearArmed ? '確定' : '↺';
  panel.hscanclear.classList.toggle('armed', clearArmed);
  panel.hscholar.disabled = hunt.on() || appraise.on() || scholarHelper.checking;
  panel.hstop.disabled = !hunt.on() && !appraise.on();
  panel.hride.textContent = '🐴';
  panel.hride.classList.toggle('on', rideHere());
  panel.hmanual.textContent = manualRecord ? '● 記錄中' : '● 記錄';
  panel.hmanual.classList.toggle('on', !!manualRecord);
  panel.sbtn.classList.toggle('on', scholarHelper.on);
  panel.sbtn.textContent = scholarHelper.on ? '書生助手 ✓' : '書生助手';
  panel.sbtn.disabled = scholarHelper.checking;
  if (panel.scholarText.textContent !== scholarHelper.text) {
    panel.scholarText.textContent = scholarHelper.text;
    panel.replace();
  }
  panel.scholarText.classList.toggle('warn', scholarHelper.level === 'warn');
  panel.mstop.disabled = !macroRuns.size;
  panel.avoidMap();
  panel.timerText.classList.toggle('alert', captchaStopped || (!running && [NO_CHARACTER, CHARACTER_SWITCHED].includes(stopReason)));
  panel.start.disabled = running;
  panel.stop.disabled = !running;
  panel.rstart.disabled = randomRunning;
  panel.rstop.disabled = !randomRunning;
  panel.istart.disabled = Boolean(idleState);
  panel.istop.disabled = !idleState;
  const stateKey = [running, randomRunning, idleState?.phase, ...groupList.map(group => group.on), macroRuns.size > 0, hunt.on(), appraise.on()].join();
  if (lastStateKey !== null && stateKey !== lastStateKey) notifyStateChanged();
  lastStateKey = stateKey;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // 設定頁的巨集匯入匯出：遊戲把巨集存在這個頁面的 localStorage.MACROS，設定頁（擴充功能自己的頁面）讀不到，由這裡代讀代寫。
  // 寫入不檢查內容：還原上一份時要原樣寫回遊戲讀不懂的備份（設定頁已經先警告過）。閒置時也要能用，所以不看 active()
  // 設定頁「複製巡怪紀錄」：紀錄在這個頁面的巡怪引擎裡，由這裡代讀
  if (message.type === 'HUNT_LOG') {
    sendResponse({ ok: true, text: hunt?.exportLog?.() ?? '' });
    return;
  }
  // 設定頁「跨區路線」的試跑：只走不打，逐段確認換區指令走得到（結果存進 mapHuntChainTrial）；巡怪或試跑進行中、驗證碼或真人驗證開著時不接受。
  // 開始了就回（不等走完），設定頁從儲存讀逐段結果
  if (message.type === 'HUNT_CHAIN_TRIAL') {
    if (!hunt) { sendResponse({ ok: false, error: '巡怪還沒準備好，請重新整理遊戲頁' }); return; }
    if (hunt.on() || appraise.on()) { sendResponse({ ok: false, error: '巡怪、試跑或去鑑定進行中，停下來才能試跑' }); return; }
    if (captcha || presenceOpen()) { sendResponse({ ok: false, error: '驗證碼或真人驗證還開著，處理完才能試跑' }); return; }
    hunt.trialRun().then(sendResponse);
    return true;
  }
  // 設定頁「開打／打死用的指令」旁的驗證：送 alias 讀別名列表，回這個指令展開後是什麼與判斷（CatworldHuntParse.judgeAlias）。
  // 巡怪或掃描在跑時不送（別名列表會分頁，卡在分頁時巡怪的指令會被遊戲當成翻頁吃掉）；用巨集送，閒置時也送得出去，停止一切與驗證碼會取消它
  if (message.type === 'HUNT_VERIFY_ALIAS') {
    if (hunt?.on() || appraise?.on()) { sendResponse({ ok: false, error: '巡怪、掃描或去鑑定進行中，停下來才能驗證（別名列表會分頁，會吃掉巡怪的指令）' }); return; }
    readAliasList().then(({ text, tooLong }) => {
      const verdict = CatworldHuntParse.judgeAlias(CatworldHuntParse.parseAliases(text), message.command, { verb: message.verb });
      sendResponse({ ok: true, ...verdict, text: `${tooLong ? `別名列表超過 ${ALIAS_MAX_PAGES} 頁，只讀了前 ${ALIAS_MAX_PAGES} 頁：` : ''}${verdict.text}` });
    });
    return true;
  }
  // 從別名挑：和驗證同一套（巡怪在跑時拒絕、readAliasList 讀整份別名列表），回適合這個動詞的別名清單
  if (message.type === 'HUNT_SUGGEST_ALIAS') {
    if (hunt?.on()) { sendResponse({ ok: false, error: '巡怪或掃描進行中，停下來才能讀別名（別名列表會分頁，會吃掉巡怪的指令）' }); return; }
    readAliasList().then(({ text, tooLong }) => {
      const aliases = CatworldHuntParse.parseAliases(text);
      sendResponse({ ok: true, items: CatworldHuntParse.suggestAliases(aliases, message.verb), tooLong: !!tooLong, empty: !aliases.size });
    });
    return true;
  }
  if (message.type === 'MACRO_READ') {
    try {
      sendResponse({ ok: true, raw: window.localStorage.getItem('MACROS') });
    } catch (error) {
      sendResponse({ ok: false, error: String(error?.message || error) });
    }
    return;
  }
  if (message.type === 'MACRO_WRITE') {
    if (typeof message.raw !== 'string') { sendResponse({ ok: false, error: '沒有要寫的巨集文字' }); return; }
    try {
      window.localStorage.setItem('MACROS', message.raw);
      sendResponse({ ok: true });
    } catch (error) {
      sendResponse({ ok: false, error: String(error?.message || error) });
    }
    return;
  }
  if (['START', 'START_RANDOM', 'START_TRIGGER'].includes(message.type)) {
    const mismatch = characterMismatch(message.character);
    if (mismatch) { sendResponse({ ok: false, error: mismatch }); return; }
  }
  if (message.type === 'START') {
    start(message.settings).then(sendResponse);
    return true;
  }
  if (message.type === 'STOP') {
    stop().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (message.type === 'START_RANDOM') {
    startRandom(message.settings).then(sendResponse);
    return true;
  }
  if (message.type === 'STOP_RANDOM') {
    stopRandom().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (message.type === 'START_IDLE') {
    startIdle(message.settings);
    sendResponse({ ok: true });
    return;
  }
  if (message.type === 'STOP_IDLE') {
    cancelIdle();
    sendResponse({ ok: true });
    return;
  }
  if (message.type === 'START_CHAT_SCRIPT') {
    // 只接受擴充功能自己的頁面（設定頁是開成分頁的，所以看 sender.id 與 sender.url，不能看 sender.tab）
    if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) { sendResponse({ ok: false, error: '不接受這個來源的訊息' }); return; }
    startScript().then(sendResponse);
    return true;
  }
  if (message.type === 'EMOTE_TRY') {
    if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) { sendResponse({ ok: false, error: '不接受這個來源的訊息' }); return; }
    const blocked = emoteBlocked();
    if (blocked) { sendResponse({ ok: false, error: blocked }); return; }
    const done = doEmote();
    sendResponse(done.error ? { ok: false, error: done.error } : { ok: true, commands: done.commands });
    return;
  }
  // 觸發相關的訊息都要帶 group（combat／practice）
  const group = triggerGroups[message.group];
  if (message.type === 'START_TRIGGER') {
    if (!group) { sendResponse({ ok: false, error: '未知的觸發組' }); return; }
    startTriggers(group, message.config).then(sendResponse);
    return true;
  }
  if (message.type === 'STOP_TRIGGER') {
    if (group) stopTriggers(group);
    sendResponse({ ok: Boolean(group) });
  }
  if (message.type === 'REARM_RULE') {
    if (group?.engine) group.engine.rearm(message.index);
    renderPanel();
    sendResponse({ ok: Boolean(group) });
  }
  if (message.type === 'CONFIRM_ALERT') {
    confirmAlert();
    sendResponse({ ok: true });
  }
  if (message.type === 'STATUS') {
    sendResponse({
      running,
      randomRunning,
      idle: idleState ? { phase: idleState.phase, at: idleState.at } : null,
      ringing,
      settings,
      stopReason,
      fixed: fixedRuns.map(run => ({ command: run.item.command, at: run.at })),
      nextRandomAt,
      nextRandomCommand,
      macros: macroRuns.size,
      hunt: hunt.snapshot(),
      chatScript: scriptSessionStatus(),
      chatScriptAuto: scriptAutoStatus(),
      emote: emoteLast,
      stats: readAllStats(),
      triggerGroups: Object.fromEntries(groupList.map(item => [item.id, { on: item.on, note: item.note, warning: macroWarnings(item).join('；'), rules: item.on ? item.engine.snapshot().rules : [] }])),
    });
  }
  if (message.type === 'TEST') {
    sendResponse(sendCommand(message.command || 'ps'));
  }
  if (message.type === 'TEST_BEEP') {
    beep().then(played => sendResponse({ played }));
    return true;
  }
});

// 裝備資料庫的「批次 check」：玩家在 list 摘要按了確認之後，shop-collect.js 才會呼叫這個，交給巨集執行器依序送出
globalThis.CatworldShopCollect?.setSender?.(text => startMacro(text, 'shop'));
globalThis.CatworldShopCollect?.setNotify?.(info => whisperBlock?.add(info)); // 自動購買送出後在置頂浮窗的訊息區塊加一行
globalThis.CatworldShopCollect?.setBusy?.(automationBusy); // 自動 list：這些在跑時不送

// popup 改了「一直響到確認」開關，不用重新整理遊戲頁就生效
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area === 'local' && changes.persistentAlert) persistentAlert = changes.persistentAlert.newValue === true;
  if (area === 'local' && changes[CatworldStopKeywords.KEY]) stopKeywords = CatworldStopKeywords.normalize(changes[CatworldStopKeywords.KEY].newValue);
  if (area === 'local' && changes[CatworldChatReply.SETTINGS_KEY]) {
    chatReply = CatworldChatReply.normalizeSettings(changes[CatworldChatReply.SETTINGS_KEY].newValue);
    if (!chatReply.enabled) cancelChatReplies();
  }
  if (area === 'local' && changes[CatworldChatScript.SETTINGS_KEY]) {
    const before = chatScript;
    chatScript = CatworldChatScript.normalizeSettings(changes[CatworldChatScript.SETTINGS_KEY].newValue);
    // 關掉、換角色、換對方：進行中的一場作廢
    if (!chatScript.enabled || chatScript.role !== before.role || chatScript.partner.toLowerCase() !== before.partner.toLowerCase()) cancelScript();
    if (chatScript.enabled) loadScripts();
    // 換了對方：排程重新暖機（和重新開始練功一樣）；角色或功能不成立時 syncScriptAuto 自己會清掉
    if (chatScript.partner.toLowerCase() !== before.partner.toLowerCase()) stopScriptAuto();
    syncScriptAuto();
  }
  if (area === 'local' && changes[CatworldChatScript.STATE_KEY]) scriptState = CatworldChatScript.normalizeState(changes[CatworldChatScript.STATE_KEY].newValue); // 別的遊戲分頁開了一場
  if (area === 'local' && changes[EMOTE_KEY]) {
    emoteSettings = CatworldEmote.normalizeSettings(changes[EMOTE_KEY].newValue);
    syncEmote();
  }
  if (area === 'local' && changes.autoReward) {
    autoReward = changes.autoReward.newValue !== false;
    if (!autoReward) cancelReward();
  }
});

// 分角色的設定（定時、隨機與觸發兩組）：載入時讀一次，讀到角色名或換角色後重讀；跑著的不動
async function loadCharacterSettings() {
  const data = await characterStore.get(['settings', 'triggerGroupSettings', 'triggerSettings']);
  if (data.settings && !running && !randomRunning) settings = { ...settings, ...data.settings };
  // 規則設定會留著，但開關不會：重新整理遊戲頁後觸發不會自己恢復。舊版只有一組設定，升級時放進練功
  const savedGroups = CatworldTriggerEngine.loadGroupSettings(data);
  groupList.forEach(item => { if (!item.on) item.config = savedGroups[item.id]; });
}
CatworldCharacterStore.onCharacter(() => loadCharacterSettings().then(renderPanel).catch(() => {}));
chrome.storage.local.get(['running', 'randomRunning', 'persistentAlert', 'autoReward', CatworldStopKeywords.KEY, CatworldChatReply.SETTINGS_KEY, CatworldChatScript.SETTINGS_KEY, CatworldChatScript.STATE_KEY, EMOTE_KEY]).then(async data => {
  persistentAlert = data.persistentAlert === true;
  emoteSettings = CatworldEmote.normalizeSettings(data[EMOTE_KEY]);
  chatReply = CatworldChatReply.normalizeSettings(data[CatworldChatReply.SETTINGS_KEY]);
  chatScript = CatworldChatScript.normalizeSettings(data[CatworldChatScript.SETTINGS_KEY]);
  scriptState = CatworldChatScript.normalizeState(data[CatworldChatScript.STATE_KEY]);
  if (chatScript.enabled) loadScripts();
  stopKeywords = CatworldStopKeywords.normalize(data[CatworldStopKeywords.KEY]);
  autoReward = data.autoReward !== false;
  // Safety choice: a page reload does not silently resume automation.
  running = false;
  randomRunning = false;
  await loadCharacterSettings();
  if (data.running) chrome.storage.local.set({ running: false, stopReason });
  if (data.randomRunning) chrome.storage.local.set({ randomRunning: false, stopReason });
  renderPanel();
});

// GMCP 紀錄（分析用）：gmcp-tap.js（MAIN world）把伺服器送的 GMCP 轉成 window message；開關（gmcpLogEnabled）開著才累計，節流存進 gmcpLog（docs/claude/gmcp-log.md）
const GMCP_FLUSH_MS = 5000;
let gmcpOn = false;
let gmcpState = null;
let gmcpDirty = false;
let gmcpTimer = null;
function gmcpFlush() {
  clearTimeout(gmcpTimer);
  gmcpTimer = null;
  if (!gmcpDirty || !gmcpState) return;
  gmcpDirty = false;
  try {
    Promise.resolve(chrome.storage.local.set({ [CatworldGmcpLog.KEY]: gmcpState })).catch(() => {});
  } catch {
    // 存不進去這次就不存，下一次有新事件再試
  }
}
function gmcpMark() {
  gmcpDirty = true;
  if (!gmcpTimer) gmcpTimer = setTimeout(gmcpFlush, GMCP_FLUSH_MS);
}
async function gmcpSetEnabled(on) {
  if (on === gmcpOn) return;
  if (!on) {
    gmcpOn = false;
    gmcpFlush();
    return;
  }
  const stored = (await chrome.storage.local.get(CatworldGmcpLog.KEY))?.[CatworldGmcpLog.KEY];
  gmcpState = CatworldGmcpLog.normalize(stored);
  gmcpOn = true;
}
// 工具自己送出的指令也記進時間線；還沒有角色名（登入階段，可能在回密碼）不記
function gmcpNoteSent(text) {
  if (!gmcpOn || !gmcpState || !characterName()) return;
  CatworldGmcpLog.addSent(gmcpState, text, Date.now());
  gmcpMark();
}
window.addEventListener('message', event => {
  if (event.source !== window) return;
  const entry = CatworldGmcpLog.fromMessage(event.data);
  if (!entry) return;
  const previousPlace = gmcpPlace;
  gmcpTrackLocation(entry);
  if (entry.type === 'auto-login.username' || (previousPlace && (gmcpPlace?.area !== previousPlace.area || gmcpPlace?.room !== previousPlace.room || gmcpPlace?.instance !== previousPlace.instance))) animationCombat?.clear();
  if (!gmcpOn || !gmcpState) return;
  CatworldGmcpLog.addEvent(gmcpState, entry);
  gmcpMark();
});
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes[GMCP_LOCATION_KEY]) gmcpLocationOn = changes[GMCP_LOCATION_KEY].newValue !== false;
  if (changes[CatworldGmcpLog.ENABLED_KEY]) gmcpSetEnabled(changes[CatworldGmcpLog.ENABLED_KEY].newValue === true).catch(() => {});
  // 設定頁按了清除：記憶體裡的也清掉，不然下一次存檔又把舊的寫回去
  if (changes[CatworldGmcpLog.KEY] && changes[CatworldGmcpLog.KEY].newValue === undefined && gmcpOn) {
    gmcpState = CatworldGmcpLog.emptyState();
    gmcpDirty = false;
  }
});
Promise.resolve(chrome.storage.local.get(CatworldGmcpLog.ENABLED_KEY)).then(data => gmcpSetEnabled(data?.[CatworldGmcpLog.ENABLED_KEY] === true)).catch(() => {});
Promise.resolve(chrome.storage.local.get(GMCP_LOCATION_KEY)).then(data => { gmcpLocationOn = data?.[GMCP_LOCATION_KEY] !== false; }).catch(() => {});

initPanel();

})();
