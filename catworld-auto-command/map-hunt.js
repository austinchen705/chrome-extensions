// 地圖巡怪：把面板「選怪」勾選的怪（可以多隻），在目前顯示的區域裡蒐集到的房間一間一間走過去。
// 引擎不碰 DOM 與 chrome.*（路線用 map-route.js，蒐集資料用 map-collect.js 的 locate），讀房間、送指令、讀儲存都由呼叫端（content.js）傳入，
// 送出的指令走共用送出佇列，所以遵守指令間隔、驗證碼偵測與看門狗。
// 每一步：送一個方向指令 → 等目前房間（#map_anchor 蓋住的那一格）變成別間（逾時以 tick 數算，約 5 秒）；逾時沒變就重送一次，仍沒變就略過這間目標，連續略過 MAX_SKIPS 次停止並警報。
(() => {
if (globalThis.CatworldMapHunt) return;

const SETTINGS_KEY = 'mapHuntSettings';
// 自動學到的 NPC（finger 找不到的 ID，名稱陣列）；白名單是設定頁的 npcWhitelist（手動填）
const NPCS_KEY = 'mapHuntNpcs';
// 自動學習的出口與實測連線：{ "區域/房間": { exits: [指令…]|null, to: { 指令: "區域/房間" | "out" } } }，out＝走出這個區域（或到地圖上找不到的房間）
const EXITS_KEY = 'mapHuntExits';
const VISITED_KEY = 'mapVisited'; // 掃描走過的房間：{ "區域/房間": { at, state: 'seen' | 'blocked' } }
// 跨區路線：{ areas: [{ area, sortReturn }], moves: [指令…], back }；moves[i] 從 areas[i] 走到 areas[i+1]，back 從最後一區回到第一區
const CHAIN_KEY = 'mapHuntChain';
// 跨區路線的試跑結果（執行狀態，不匯出）
const CHAIN_TRIAL_KEY = 'mapHuntChainTrial';
const OPPOSITE = { n: 's', s: 'n', e: 'w', w: 'e', ne: 'sw', sw: 'ne', nw: 'se', se: 'nw', u: 'd', d: 'u', eu: 'wd', wd: 'eu', ed: 'wu', wu: 'ed', nu: 'sd', sd: 'nu', nd: 'su', su: 'nd' };
const splitPhrases = text => String(text ?? '').split('、').map(part => part.trim()).filter(Boolean); // 整句比對的關鍵句只用「、」分隔，句子本身可以有全形逗號
const splitIds = text => String(text ?? '').split(/[、,，;；\s]+/).filter(Boolean);
const TICK_MS = 200;
const MOVE_TIMEOUT_TICKS = 25; // 5 秒
const GMCP_STEP_TIMEOUT_TICKS = 10; // 位置從伺服器來時走一步的等待：房間一換伺服器馬上就說，約 2 秒沒換就是沒走成
const MAX_SKIPS = 3;
const MAX_WRONG = 3; // 同一個目標走錯房間幾次就略過
const SAFE_ID = /^[A-Za-z][A-Za-z0-9 _.'-]*$/;
const FINISH_LOOK_SEC = 3; // 打全體補刀：送出後、看到死亡的字後隔幾秒看一次房間
const MAX_STUCK = 3; // 連續幾次打完指令後怪的數量沒減少就略過這間
const LOG_MAX = 2000; // 巡怪紀錄最多留幾行
const JITTER_STOP_RATIO = 0.3; // 擬人化：重生前停打秒數每輪偏移 ±30%
const JITTER_STOP_MIN_SEC = 10; // 小於這個秒數不偏移（取整數會超過 ±30%，例如 2 秒變 1 或 3）
const JITTER_LINE_POINTS = 3; // 擬人化：吃藥線、休息線每輪偏移 ±3 個百分點
const TYPO_DELAY_MS = [1000, 3000]; // 擬人化：打錯字之後等多久才重打正確的（像人發現打錯）
const WRONG_WAY_MAX = 2; // 擬人化：每一輪最多故意走錯路幾次
const WRONG_WAY_MIN_QI = 60; // 擬人化：氣低於這個百分比不故意走錯路
const PAUSE_CHANCE = 0.05; // 擬人化：可以停的點約有這個機率多停一段
const PAUSE_MIN_MS = 3000;
// 上限一定要小於 content.js 的 NO_REPLY_MS（8 秒）：撿屍指令送出後遊戲若什麼都不印，8 秒看門狗會把停頓當成「疑似需要驗證」而停掉一切
const PAUSE_MAX_MS = 7000;
const ORDER_STEPS_CAP = 1.2; // 擬人化：洗牌後的目標順序，總步數最多是「最近的先」的這麼多倍
const SHORTEST_MAX = 12; // 整批排最短路線：目標超過這麼多間就不排（動態規劃是 2 的 N 次方），退回每次挑最近的
const SHORTEST_GAP = 1000; // 排最短路線時，兩間之間走不到算這麼多步（只用來把走不到的邊排到最後，不是真的步數）
const PASS_WAIT_TICKS = 2; // 走到房間後（路過的、目標的），最多等幾個 tick 讓抵達時的房間描述印出來
const ARRIVAL_QUIET_TICKS = 3; // 目標房間：出口行之後要這麼多個 tick（約 0.4～0.6 秒）沒有新輸出才算描述印完，不比 l 的回應等得短（content.js ASK 表 look 的 400 ms）
const ARRIVAL_WAIT_TICKS = PASS_WAIT_TICKS + 6; // 已經看到出口行時，等它印完（安靜）的上限，到了還沒印完就退回送 l；連出口行都沒有時只等 PASS_WAIT_TICKS
const MOVE_TEXT_PHASES = ['move', 'pass', 'look']; // 這幾個階段把遊戲的輸出接進 moveText
const TICKS_PER_SEC = 1000 / TICK_MS;
const OPENER_SPECIAL_WINDOW_TICKS = 3 * TICKS_PER_SEC; // openerHasSpecial：開打指令送出後這麼久內看特攻冷卻條有沒有跑起來
const LOOT_PART_TICKS = 2; // 撿屍指令送出一段後等遊戲回應（忙碌狀態跟著亮起來）這麼久，再看忙不忙、送下一段
const LOOT_REPLY_TICKS = 3; // 好幾隻打你的房間，撿屍送出後再等這麼久看會不會被拒（「你還在戰鬥中」）才離開
const CORPSE_WAIT_TICKS = 5 * TICKS_PER_SEC; // 打完最後一隻、不重數就離開時，最多等撿屍指令送完這麼久（巡怪結束會丟掉還沒送出的指令）
const PER_KILL_SETTLE_TICKS = 2 * TICKS_PER_SEC; // 每隻打死後送的指令送完，等遊戲回應（觸發規則看到輸出、狀態區的氣更新）這麼久，再看觸發忙不忙
const EAT_GAP_TICKS = 5 * TICKS_PER_SEC; // 吃藥指令至少間隔 5 秒
const SURRENDER_TRIES = 10; // 投降指令送幾次還沒看到「我投降」就不再送（原地等狀態消失）
const SURRENDER_DONE = '我投降'; // 只認自己的（「你說道：…我投降」），同房別人投降不算
const POISON_TRIES = 3; // 同一行狀態指令送幾次狀態欄還在，就不再送（原地繼續等）
const NO_TARGET = /你要對誰施展這個招式|只能對戰鬥中的對手使用|只能在戰鬥中使用/; // 特攻沒有對象：這一場不再送（「「飛燕十八擊」只能在戰鬥中使用。」是使用者貼的真實輸出）
// 補刀時昏迷的怪醒過來（使用者貼的真實輸出：「扶桑浪人慢慢睜開眼睛，清醒了過來。」「扶桑浪人一見到你，愣了一愣，大叫：「我宰了你！」」）；NFKC 之後比對，所以逗號寫半形
const WAKE_UP = /慢慢睜開眼睛,清醒了過來|一見到你,愣了一愣/;
const ENGAGE = /你對著(\S+?)(?:說道|喝道)/;
const ALREADY_DOWN = /已經無法戰鬥了/; // 開打前那隻已經昏了（使用者貼的真實輸出：被打時自動戰鬥把牠打昏，接著送的 f 2 回「扶桑浪人已經無法戰鬥了。」）
const NOT_ALIVE = /並不是活物/; // 順位數到屍體（使用者貼的真實輸出「看清楚一點，扶桑浪人的屍體並不是活物。」）
// 撿屍被拒（使用者貼的真實輸出）：還在打時「你還在戰鬥中！只能一次拿一樣」；撿屍指令前面的 edf 還沒做完時 gc 回「你上一個動作還沒有完成！」
// 特攻被忙碌擋下的「你上一個動作還沒有完成，不能施用外功。」（使用者貼的真實輸出）不是撿屍被拒，不算
const LOOT_REFUSED = /你還在戰鬥中[!！]?只能一次拿一樣|你上一個動作還沒有完成(?!，不能施用外功)/;
const NO_SUCH_TARGET = /你想(?:攻擊|殺)誰/; // fight 回「你想攻擊誰？」、kill 回「你想殺誰？」：順位上沒有東西（使用者貼的真實輸出），順位已經過期 // 開打時遊戲印的句子，名字是實際打到的那一隻
const LEAVE = /往\S{1,6}離開/; // 有東西離開房間，順位會變
const ARRIVE = /走了過來/; // 有東西走進房間（遊戲輸出「竹雞走了過來。」），順位也會變
const ATTACKED = /看起來(\S+?)想殺死你/; // 怪主動攻擊（使用者貼的真實輸出：「看起來腐屍想殺死你！」）；自己開打、補刀時對方也會回這句
const ATTACKED_ALL = new RegExp(ATTACKED.source, 'g');
// 說話、密語、頻道的行（「X說道：…」「X告訴你：…」「【閒聊】X：…」）：提到你和怪名不代表在打你。不比「道：「」，招式句也有（「你長聲嘯道：「杯弓蛇影」」）
const TALK_LINE = /說道[:：]|告訴你[:：]|】/; // onText 先做了 NFKC，全形冒號會變半形
const COUNTER_PHASES = ['plan', 'move', 'pass', 'look', 'slip']; // 這幾個階段（加上打怪中）看到被攻擊的句子才記下來；待命、休息、整理、換區不處理
const KNOCKED_OUT = '昏迷不醒';
const CHAIN_STUN = /被你攻了個措手不及/;
// 狀態指令（運功驅毒…）在戰鬥中被拒：「戰鬥中運功驅毒？找死嗎？」
const IN_FIGHT_REFUSED = /戰鬥中.{0,12}找死/; // 連開的「定到」：白蓮鞭法封蓮訣命中（使用者貼的真實輸出「結果他被你攻了個措手不及！」；怪定到你是「你被他攻了…」，不算）
const AWAKE_STATES = ['戰鬥中', '忙碌中']; // 醒著還在打的怪：<忙碌中> 是被特攻定住、仍在戰鬥（使用者貼的真實 l），和 <戰鬥中> 一樣算在打你
const awake = mob => AWAKE_STATES.includes(mob.state);
const BURIED = /你埋葬了[^。\n]*?的屍體/g; // 撿屍指令（gc）把屍體埋掉：房間裡不再有這具屍體
const RESPAWN_MS = 15 * 60 * 1000; // 怪在伺服器時間的每小時 00、15、30、45 分重生
const RECALIBRATE_LEAD_MS = 30 * 1000; // 距開始時間不到這麼久（或估計已經到了），而上次校準已經超過 RECALIBRATE_GAP_MS，就重新校準
const RECALIBRATE_GAP_MS = 20 * 1000;
const FRESH_MS = 60 * 1000; // 開始下一輪前，最近一次校準不能比這更舊
const QI_WAIT_TICKS = 60 * TICKS_PER_SEC; // 試出口前等氣回復最多等這麼久，等不到就略過這個目標
const RETURN_QI_WAIT_TICKS = 120 * TICKS_PER_SEC; // 休息結束要走回去時，氣沒回到「回到 %」最多等這麼久，再沒回到就停止並警報
const RETURN_WALK_TICKS = 60 * TICKS_PER_SEC; // 送出回程指令、巨集跑完之後，地圖房間還不在巡怪區最多等這麼久，再沒回到就停止並警報（不重送）
const RETURN_SETTLE_TICKS = 3 * TICKS_PER_SEC; // 回到巡怪區後再等這麼久，讓地圖的房間穩定下來（家在巡怪區的地圖上時，送出回程指令的當下房間還是舊的）
const SCHOLAR_LINE = /※落魄書生\(dire scholar\)/; // 房間描述裡書生的那一行
const SCHOLAR_GRACE_TICKS = 3 * TICKS_PER_SEC; // 讀到書生的描述後，等書生助手開始處理的寬限（它和引擎讀的是同一份輸出）
const SCAN_STALL_TICKS = 180 * TICKS_PER_SEC; // 掃描這麼久沒換過房間、沒處理完任何一間，就當成卡住，停下來並說明在等什麼
const SORT_STEP_TICKS = 120 * TICKS_PER_SEC; // 整理的單一步驟（走一趟、鑑定、回程）最久等這麼久
const SORT_QUIET_MS = 1000; // 鑑定的指令送完後，再等這麼久沒有新輸出才當成鑑定結束
const ASSIST_QUIET_TICKS = 2; // 只下 fight 模式：輸出靜止這麼多個 tick 才解析一次（一份 l 或 i 的輸出可能分批到）
const NO_MEDICINE_WINDOW_TICKS = 10 * TICKS_PER_SEC; // 吃藥指令真的送出後，這麼久內出現沒藥關鍵字才算

// 設定頁的欄位（也決定預設值與檢查）：type 是 text、number 或 select；label 是短標籤、hint 是標籤下的小字說明；
// group 是設定頁的分組（GROUPS），同一個 row 的欄位排在同一列；show(設定) 為 false 時設定頁藏起來（值照樣保留、照樣存）；
// required(設定) 為 true 而沒填時，開始巡怪會被擋下、設定頁用琥珀色標出來
const ON_OFF = [['on', '開'], ['off', '關']];
const full = s => s.fightMode === 'full';
const eatMode = s => s.healMode === 'eat';
// 巡完一輪就整理（沒開「等下一個重生」時整理完就停止）
const roundSorting = s => s.sortAfterRound === 'on';
const sorting = s => s.loadMaxPercent > 0 || roundSorting(s);
const FIELDS = [
  { key: 'commandGapMinMs', group: 'move', row: 'gap', label: '指令間隔最短（毫秒）', hint: '走路、看房間、打怪、補氣都算；和「指令間隔」取較大的，想更快兩個都要調小', type: 'number', default: 1000, min: 0, max: 3000 },
  { key: 'commandGapMaxMs', group: 'move', row: 'gap', label: '最長（毫秒）', hint: '每次在最短與最長之間隨機', type: 'number', default: 2000, min: 0, max: 3000 },
  { key: 'learnExits', group: 'move', label: '自動學習出口', hint: '記下看到的出口與實際走到的房間；路線不通時才試出口', type: 'select', options: [['off', '關'], ['on', '開']], default: 'off' },
  { key: 'prescan', group: 'move', label: '打怪前先補掃沒走過的房間', hint: '沒有圖資的房間才掃，走過的、走不到的不再掃；掃完再開始打', type: 'select', options: ON_OFF, default: 'on' },
  { key: 'shortestRoute', group: 'move', label: '整批排最短路線', hint: '關＝和以前一樣（每打完一間挑最近的）。開＝每一輪開始、換區、休息或整理回來時，從現在的位置替剩下的目標排一個總步數最少的順序（不用回起點），照順序走；目標超過 12 間退回挑最近的。擬人化開著時以擬人化的順序為主', type: 'select', options: ON_OFF, default: 'off' },
  { key: 'batchByMob', group: 'move', label: '依怪分批', hint: '關＝和以前一樣。開＝每間房歸給「選怪」勾選順序裡第一個在那間出現的怪，先把第一隻怪的房間全部處理完才換第二隻（同一間有兩種怪只進一次）；批內「整批排最短路線」開著就排最短的，沒開就挑最近的，下一批從上一批結束的位置接著排。擬人化開著時以擬人化的順序為主', type: 'select', options: ON_OFF, default: 'off' },
  { key: 'fightMode', group: 'fight', label: '戰鬥方式', wide: true, hint: '只下 fight：戰鬥、補氣、撿屍交給你的觸發規則，巡怪只看 i 與 l 的輸出；吃藥模式照樣吃藥，氣低於危險線回家', type: 'select', options: [['full', '完整（巡怪自己打、補氣、撿屍）'], ['assist', '只下 fight（交給你的觸發規則）']], default: 'full' },
  { key: 'fightCommand', group: 'fight', verify: 'fight', label: '開打用的指令', hint: '開打時送「這個指令 順位」，順位＝這隻怪在 l 列出的 ※ 怪物行裡是第幾個（例如 fight 3）。遊戲的 fight 順位數的是 look 顯示的所有東西，前面有玩家或物品時會偏；fight NPC 順位只數 NPC，比較準。可以填你的別名，例如 f 或 fn（不能有 ; 或 @等待，否則用 fight）', type: 'text', default: 'fight' },
  { key: 'fightAll', group: 'fight', show: full, label: '開打指令會打全體', hint: '開＝開打用的指令本身就打整間的怪（例如別名 do fight *,pss）：開打只送一次、不接順位，之後等到每一隻都倒下（只照間隔放特攻，不補刀、不撿屍、不送打完一隻後的習慣指令），全部昏了送一次「補刀用的指令 *」，全死了才照屍體數撿屍。怪不想打時送一次「怪不想打時用的指令」，也不接順位', type: 'select', options: ON_OFF, default: 'off' },
  { key: 'killCommand', group: 'fight', verify: 'kill', show: full, label: '怪不想打時用的指令', hint: '怪不想跟你打時改送「這個指令 順位」；可以填你的別名，例如 kx', type: 'text', default: 'kill' },
  { key: 'finishCommand', group: 'fight', verify: 'kill', show: full, label: '補刀用的指令', hint: '怪被打昏後送「這個指令 順位」把它殺掉；可以填你的別名，空白就用 k', type: 'text', default: 'k' },
  { key: 'finishDelayMinSec', group: 'fight', row: 'finishDelay', show: full, label: '補刀前等待最短（秒）', hint: '每次補刀前隨機等待，單隻與全體補刀都適用；開了「整間都打昏了再補刀」時不等，一隻接一隻補', type: 'number', default: 1, min: 0, max: 60 },
  { key: 'finishDelayMaxSec', group: 'fight', row: 'finishDelay', show: full, label: '最長（秒）', hint: '每次在最短與最長之間隨機；0～0＝不等', type: 'number', default: 3, min: 0, max: 60 },
  { key: 'afterKillCommand', group: 'fight', show: full, label: '撿屍的指令', hint: '例如 gc，可多個，用 ; 分隔。每具屍體送一次（怪打死了才有屍體），什麼時候送看下面的「撿屍時機」。「怪昏迷了就補打死再撿屍」關掉時打昏也會送（沒有屍體，可以清空）', type: 'text', default: 'gc' },
  { key: 'lootTiming', group: 'fight', show: full, label: '撿屍時機', hint: '整間打完才撿＝這間要打的怪都死了才一起送「撿屍的指令」；每隻打死就撿＝每隻死了馬上送，送完才打下一隻。打全體一律整間打完才撿', type: 'select', options: [['room', '整間打完才撿'], ['each', '每隻打死就撿']], default: 'room' },
  { key: 'perKillCommand', group: 'fight', show: full, label: '每隻打死後送的指令', hint: '例如 exercise double。每隻怪打死了馬上送一次（「怪昏迷了就補打死再撿屍」關掉時，打昏也算），可用 ; 分隔；送完等觸發規則與巨集都送完、補氣看過一次，才打下一隻。還有別的怪在打你時不送；打全體時不送。空白＝不送', type: 'text', default: '' },
  { key: 'mobCommands', group: 'fight', show: full, label: '依怪指定指令', hint: '一行一隻「怪名 = 開打 指令；kill 指令；特攻 指令」，例如「幫眾 = 開打 fs；kill kss；特攻 pss」。怪名只要包含在怪的名字裡就算（中文或英文 ID 都可以，用、分隔可寫好幾隻），對到好幾行用最上面那行；只寫要換的項目，沒寫的照上面的設定；「特攻 -」＝這隻不放特攻；行尾加「；連開」＝這間醒著要打的都是連開的怪時，開打一隻、定到（被你攻了個措手不及）或連擊放出來就開下一隻，全部開完等都昏了才補刀；寫成「；連開 關鍵字」（好幾個用、分隔）＝只看到這些字才開下一隻；「；成功 關鍵字」＝這隻的特攻成功的字（見「特攻成功的關鍵字」），只寫「連開」時也用它開下一隻。打全體時用這間第一隻要打的怪。留白＝都照上面的設定', type: 'text', multiline: true, default: '' },
  { key: 'buffRules', group: 'fight', label: '戰前加強技能', hint: '一行一組「狀態名稱 = 技能指令」，例如「天邪心法 = ep」。首次開打前用 stat 確認並記住剩餘秒數，有效期間不重查，到期或達補放門檻才再查；狀態消失才補放；戰鬥中、被怪攻擊時不施放。可填多行，每行一個技能指令或別名，不用 ; 或 @等待。留白＝關閉，完整與只下 fight 模式都適用', type: 'text', multiline: true, default: '', advise: s => parseBuffRules(s.buffRules).bad.length > 0, problems: s => parseBuffRules(s.buffRules).bad },
  { key: 'buffRefreshSec', group: 'fight', label: '加強狀態剩幾秒就補放', hint: '0＝狀態消失才補放；只在開打前檢查，戰鬥中到期不補放', type: 'number', default: 0, min: 0, max: 600 },
  { key: 'reactMinMs', group: 'fight', row: 'react', label: '看完房間到開打（毫秒）最短', hint: '看到房間裡有怪（l 或抵達描述）後，等這麼久才下開打的指令，像人的反應時間；完整與只下 fight 模式都用，重看房間後的補刀也會等；走路不受影響', type: 'number', default: 800, min: 0, max: 5000 },
  { key: 'reactMaxMs', group: 'fight', row: 'react', label: '最長（毫秒）', hint: '每次在最短與最長之間隨機；0～0＝不等', type: 'number', default: 1500, min: 0, max: 5000 },
  { key: 'fightTimeoutSec', group: 'fight', label: '等怪倒下最久（秒）', hint: '逾時就用 l 看一眼', type: 'number', default: 60, min: 5, max: 600 },
  { key: 'endKeywords', group: 'fight', label: '怪倒下的字', hint: '用、分隔', type: 'text', default: '一動也不動了、死了' },
  { key: 'knockoutKeywords', group: 'fight', label: '其中代表只是昏迷的字', hint: '用、分隔；昏迷的怪會再補打死', type: 'text', default: '一動也不動了' },
  { key: 'finishKnockedOut', group: 'fight', show: full, label: '怪昏迷了就補打死再撿屍', hint: '用 fight 開打的怪打到昏倒就停，要再送「補刀用的指令」才會死、才有屍體。關＝只打昏、不補刀，怪會一直昏在地上，也沒有屍體可撿', type: 'select', options: ON_OFF, default: 'on' },
  { key: 'finishAfterAll', group: 'fight', show: full, label: '整間都打昏了再補刀', hint: '有些怪看到同伴被補刀會圍攻你。開＝一隻一隻開打，昏了先不補，這間要打的怪都昏了才一隻一隻補刀（k 順位，每補一隻重 l）。要「怪昏迷了就補打死再撿屍」開著、開打指令要帶順位；「開打指令會打全體」開著時沒作用（那個本來就是全部昏了才補）', type: 'select', options: ON_OFF, default: 'off' },
  { key: 'counterAttack', group: 'fight', show: full, label: '被怪主動攻擊時反擊', hint: '看到「看起來X想殺死你」就停下來 l，房間裡標 <戰鬥中> 的怪（有沒有勾選都算）不送 fight／kill，只放特攻等牠們倒下，再補刀、撿屍，然後照原本的路線走；掃描不反擊', type: 'select', options: ON_OFF, default: 'on' },
  { key: 'refuseKeyword', group: 'fight', show: full, label: '怪不想打時遊戲回的字', hint: 'fight 被拒就改送「怪不想打時用的指令」', type: 'text', default: '並不想跟你較量' },
  { key: 'specialCommand', group: 'special', show: full, row: 'special', label: '特攻指令', hint: '可空，可以是你的別名；等特攻冷卻條跑完、角色不忙碌才送', type: 'text', default: '' },
  { key: 'specialIntervalSec', group: 'special', show: full, row: 'special', label: '最小間隔（秒）', type: 'number', default: 10, min: 1, max: 600 },
  { key: 'specialOnce', group: 'special', show: full, label: '每隻怪只放一次特攻', hint: '開＝每隻怪的一場戰鬥最多送一次特攻，下一隻再送一次；被圍攻（好幾隻在打你）不受這個限制，照最小間隔一直送；連開時開每一隻各放一次，全部開完等昏倒時不放。被拒或忙碌沒送出去不算，等到送得出去才送；關＝照最小間隔一直送', type: 'select', options: ON_OFF, default: 'off' },
  { key: 'specialSuccessKeywords', group: 'special', show: full, label: '特攻成功的關鍵字', hint: '可空，例如「被你攻了個措手不及」，好幾個用、分隔。填了之後「每隻怪只放一次特攻」要看到這些字才算放過，沒看到就照最小間隔再放；寫了「連開」沒寫連開關鍵字的怪也用它判斷開下一隻。「依怪指定指令」那一行寫「成功 關鍵字」的怪用那一行的。留白＝送出去就算放過', type: 'text', default: '' },
  { key: 'openerHasSpecial', group: 'special', show: full, label: '開打時一起放特攻', hint: '別名已含＝開打指令（例如別名裡帶 pf）本身會放特攻；自動包成 do＝開打時送「do 開打指令 順位,特攻指令」一次送出（逗號後面不能有空格），不用自己設別名（特攻冷卻條還在跑、或特攻指令含 ; 或 @等待 時不包，照一般開打，冷卻條跑完馬上補送特攻）。兩種都是：送出後 3 秒內看到特攻冷卻條在跑，就當這場特攻放過了；3 秒內沒跑，就補送一次上面的特攻指令（之後照「每場只放一次」或最小間隔）。補刀、拒戰改 kill、逾時重送、被圍攻都不包', type: 'select', options: [['off', '關'], ['on', '別名已含'], ['do', '自動包成 do']], default: 'off' },
  { key: 'specialPauseWords', group: 'special', show: full, label: '暫停放招的描述', hint: '遊戲輸出含這句就停止送特攻（戰鬥照常打），直到出現下面的恢復描述；用、分隔多句；空白＝不看', type: 'text', default: '一時拿捏不住，鬆手放下、把持不定，放了下來' },
  { key: 'specialResumeWords', group: 'special', show: s => full(s) && Boolean(s.specialPauseWords), row: 'specialResume', label: '恢復放招的描述', hint: '用、分隔；出現就恢復送特攻', type: 'text', default: '你從腰際抽出' },
  { key: 'specialPauseMaxSec', group: 'special', show: s => full(s) && Boolean(s.specialPauseWords), row: 'specialResume', label: '暫停多久沒恢復就回城（秒）', hint: '0＝不限時', type: 'number', default: 60, min: 0, max: 3600 },
  { key: 'disarmLeave', group: 'special', show: full, label: '武器被打掉時先離開這間', hint: '開＝正在這間打的時候看到暫停描述，先離開這間到別格等，看到下面「手不麻的描述」送拿起武器的指令，看到「恢復放招的描述」才走回原房間接著打；超過「暫停多久沒恢復就回城」還沒恢復就回城停止。關＝只停止送特攻、原地照常打。不在打的時候（走路、掃描）被打掉只停止送特攻，不離開', type: 'select', options: ON_OFF, default: 'off' },
  { key: 'disarmLeaveCommand', group: 'special', show: s => full(s) && s.disarmLeave === 'on', label: '離開用的指令', hint: '例如 ride。空白＝走回上一格，也就是巡怪走進這間之前站的那一格（巡怪紀錄的「走」那一行的出發點）；沒有上一格（例如巡怪開始的第一間）就原地等。指令把人帶出巡怪區時，恢復後會先送「回到巡怪區的指令」再走回原房間，沒填就停止並警報', type: 'text', default: '' },
  { key: 'disarmUnnumbWords', group: 'special', show: s => full(s) && s.disarmLeave === 'on', label: '手不麻的描述', hint: '遊戲輸出含這句就送一次「拿起武器的指令」；用、分隔多句', type: 'text', default: '沒有像先前那麼麻、好像已經不會麻' },
  { key: 'disarmWieldCommand', group: 'special', show: s => full(s) && s.disarmLeave === 'on', label: '拿起武器的指令', hint: '看到手不麻的描述送一次；空白＝不送（交給自己的觸發規則）', type: 'text', default: '' },
  { key: 'healMode', group: 'heal', label: '補氣方式', type: 'select', options: [['eat', '吃藥'], ['rest', '自己回']], default: 'eat' },
  { key: 'ginBelow', group: 'heal', row: 'gin', label: '精低於 %', hint: '0＝不看', type: 'number', default: 0, min: 0, max: 99 },
  { key: 'ginCommand', group: 'heal', row: 'gin', label: '精低時的指令', hint: '空白＝不看', type: 'text', default: '' },
  { key: 'ginHurtBelow', group: 'heal', row: 'ginHurt', label: '精內傷低於 %', hint: '狀態區的傷勢 %（有效÷最大），不到 100% 就是內傷；0＝不看', type: 'number', default: 0, min: 0, max: 100 },
  { key: 'ginHurtCommand', group: 'heal', row: 'ginHurt', label: '精內傷時的指令', hint: '空白＝不看', type: 'text', default: '' },
  { key: 'eatBelow', group: 'heal', show: eatMode, row: 'eat', label: '氣低於 %', type: 'number', default: 50, min: 1, max: 99 },
  { key: 'eatCommand', group: 'heal', show: eatMode, row: 'eat', label: '吃藥指令', hint: '可多個，用 ; 分隔', type: 'text', default: '', required: s => eatMode(s) && full(s) },
  { key: 'restBelow', group: 'heal', show: s => !eatMode(s), row: 'rest', label: '氣低於 % 休息', type: 'number', default: 50, min: 2, max: 99 },
  { key: 'restResume', group: 'heal', show: s => !eatMode(s), row: 'rest', label: '回到 % 才繼續', type: 'number', default: 80, min: 1, max: 100 },
  { key: 'keeHurtBelow', group: 'heal', row: 'keeHurt', label: '氣內傷低於 %', hint: '0＝不看', type: 'number', default: 0, min: 0, max: 100 },
  { key: 'keeHurtCommand', group: 'heal', row: 'keeHurt', label: '氣內傷時的指令', hint: '空白＝不看', type: 'text', default: '' },
  { key: 'senBelow', group: 'heal', row: 'sen', label: '神低於 %', hint: '0＝不看', type: 'number', default: 0, min: 0, max: 99 },
  { key: 'senCommand', group: 'heal', row: 'sen', label: '神低時的指令', hint: '空白＝不看', type: 'text', default: '' },
  { key: 'senHurtBelow', group: 'heal', row: 'senHurt', label: '神內傷低於 %', hint: '0＝不看', type: 'number', default: 0, min: 0, max: 100 },
  { key: 'senHurtCommand', group: 'heal', row: 'senHurt', label: '神內傷時的指令', hint: '空白＝不看', type: 'text', default: '' },
  { key: 'statusRules', group: 'heal', label: '狀態出現時的指令', hint: '一行一組「狀態名、狀態名 = 指令」，狀態欄含這個名字就送指令並暫停巡怪（不開打、不走路），等狀態消失才繼續；指令開頭寫「戰鬥中 」（後面空一格）的，戰鬥中也送，沒寫的等這場打完才送；可用 ; 串指令；同一行最多送 3 次，還在就原地等。名稱後面加「>數字」＝狀態欄那個名稱後面的數字大於它才送（例：忙碌>5 = 戰鬥中 ride 3；看「忙碌」的行忙碌中也照送、不先投降）。指令會把人帶離巡怪區時，要填「輪與重生」的「回到巡怪區的指令」。例：龍涎毒、蛇毒 = exert depoison', type: 'text', multiline: true, default: '', advise: s => parseStatusRules(s.statusRules).bad.length > 0, problems: s => parseStatusRules(s.statusRules).bad },
  { key: 'surrenderCommand', group: 'heal', label: '解毒前先投降的指令', hint: '可空，例如 surrender；填了之後，寫「戰鬥中」的狀態指令在打架中觸發時，先送這個（看到「沒空投降」每秒再送，最多 10 次），看到「我投降」才送那一行的指令，解完之後重看房間再打那隻；10 次都沒投降成功就原地等狀態消失', type: 'text', default: '' },
  { key: 'restCommand', group: 'heal', show: s => !eatMode(s), label: '休息時送的指令', hint: '可空；每次休息只送一次，角色忙碌時等忙碌結束才送', type: 'text', default: '' },
  { key: 'medicineItem', group: 'heal', show: eatMode, row: 'medicineCount', label: '藥的物品 id', hint: 'i 裡括號中的英文，例如 treasure ginseng；空白＝不數藥量。巡怪看負重的那次 i 順便數', type: 'text', default: '' },
  { key: 'medicineMinCount', group: 'heal', show: s => eatMode(s) && !!s.medicineItem, row: 'medicineCount', label: '藥少於幾個就回家停止', hint: '身上沒有這個物品算 0', type: 'number', default: 20, min: 1, max: 1000000 },
  { key: 'noMedicineKeyword', group: 'heal', show: s => eatMode(s) || TOP_UPS.some(item => s[`${item.key}Command`]), label: '沒藥時遊戲回的字', hint: '有填「藥的物品 id」時可空。吃藥、精神、內傷的指令送出後看到這個字就回家停止', type: 'text', default: '', required: s => eatMode(s) && full(s) && !s.medicineItem },
  { key: 'dangerBelow', group: 'heal', label: '危險線：氣低於 % 回家停止', hint: '自己回模式的戰鬥中、只下 fight 模式、掃描時都看；要小於「氣低於 % 休息」，否則自動改小', type: 'number', default: 20, min: 1, max: 99 },
  { key: 'homeCommand', group: 'heal', label: '回家指令', hint: '這一區有記可 ride 的格子（面板「可 ride」）時，休息、沒藥、危險線都會先走到最近的一格才送；格子要記在常打的地方附近', type: 'text', default: '', required: () => true },
  { key: 'loadMaxPercent', group: 'sort', label: '負重超過 % 就去整理', hint: 'i 的「載重」；0＝不檢查', type: 'number', default: 90, min: 0, max: 100 },
  { key: 'loadCheckEveryMin', group: 'sort', show: s => s.loadMaxPercent > 0, row: 'loadEvery', label: '每打完幾間看一次負重：最少', hint: '只算有打倒怪的房間；每次在最少與最多之間隨機；1～1＝每間都看', type: 'number', default: 3, min: 1, max: 20 },
  { key: 'loadCheckEveryMax', group: 'sort', show: s => s.loadMaxPercent > 0, row: 'loadEvery', label: '最多', type: 'number', default: 6, min: 1, max: 20 },
  { key: 'loadAlwaysPercent', group: 'sort', show: s => s.loadMaxPercent > 0, label: '負重到 % 以上就每間都看', hint: '上一次看到的負重到這條線就改回每間都看，免得超重撿不了屍體；0＝不用', type: 'number', default: 80, min: 0, max: 100 },
  { key: 'sortAfterRound', group: 'sort', label: '巡完一輪就整理', hint: '開＝每巡完一輪（跨區是整條路線）都去整理，不管負重多少：先走到可 ride 的格子，送前往整理處的指令、鑑定、標記、賣完，不送回程指令，直接送待命指令等重生。沒開「巡完一輪後等下一個重生」時，整理完就停止（這一輪什麼都沒處理就不整理）', type: 'select', options: ON_OFF, default: 'off' },
  { key: 'overloadAction', group: 'sort', show: s => s.loadMaxPercent > 0, label: '負重超標時', hint: '整理＝照下面的設定去整理再回來；停止巡怪＝直接停止並警報，不整理（例如在謎宮裡走不了固定路線，停下來自己騎車去整理）', type: 'select', options: [['sort', '整理'], ['stop', '停止巡怪']], default: 'sort' },
  { key: 'sortViaAppraise', group: 'sort', show: sorting, label: '用 waiter 鑑定流程', hint: '開＝整理改成「前往指令（從巡怪區走到 waiter）→ 去鑑定流程（鑑定無名裝備、無名物品，好的給小號（沒設小號就 secure），身上沒標記、沒穿著的其餘一次 sell all，只有 secure 過與穿著的留下，最後回 waiter）→ 回程指令（從 waiter 回巡怪區）」，不看「鑑定完留不留好裝備」；路線在上方「去鑑定」區塊設定，小號 ID、一律給小號的物品與補氣指令讀這裡的設定。巡完一輪的整理也一樣，整理完不送回程', type: 'select', options: ON_OFF, default: 'off' },
  { key: 'tripCommand', group: 'sort', show: sorting, label: '前往整理處的指令／巨集', hint: '路線、鑑定全寫在這裡，最後停在能 sell all 的地方；不要自己寫 sell all。前往與回程至少填一個才走自動整理；可用 ; 與 @等待。這一區有記可 ride 的格子時，會先走到最近的一格才送。開了「用 waiter 鑑定流程」時只寫從巡怪區走到 waiter 的路線（不寫鑑定、不寫 sell all）', type: 'text', default: '', required: s => roundSorting(s) && !s.tripCommand },
  { key: 'sortKeep', group: 'sort', show: s => sorting(s) && s.sortViaAppraise !== 'on', label: '鑑定完留不留好裝備', hint: '留＝好的 secure 或 give 給小號再賣其餘；全賣＝不看背包直接 sell all，只有你自己 secure 過的不會賣', type: 'select', options: [['keep', '留好裝備'], ['none', '全賣，不留']], default: 'keep' },
  { key: 'giveItems', group: 'sort', show: sorting, label: '整理時一律給小號的物品', hint: '填物品英文 ID，例如 unknown herb、unknown object（用、或逗號分開）；每件給一次，背包寫幾株／幾個就給幾次；沒填小號 ID 就 secure 留在身上；全賣模式也會先給', type: 'text', default: '' },
  { key: 'skipItems', group: 'sort', show: s => sorting(s) && s.sortViaAppraise === 'on', label: '鑑定後不留的雜物', hint: '填中文名稱，例如 照妖鏡（用、或逗號分開）；衰老頭鑑定出的雜物在無名物品表上有功能或鑲嵌效果就會留，填在這裡的一律跟著 sell all 賣掉', type: 'text', default: '' },
  { key: 'altId', group: 'sort', show: s => sorting(s) && (s.sortViaAppraise === 'on' || s.sortKeep !== 'none' || giveList(s).length > 0), label: '小號的英文 ID', hint: '好東西 give 給它；不填就只用 secure 標記留在身上', type: 'text', default: '' },
  { key: 'sortBag', group: 'sort', show: s => sorting(s) && (s.sortViaAppraise === 'on' || s.sortKeep !== 'none' || giveList(s).length > 0), label: '要留的東西放進的袋子', hint: '填袋子的英文 ID，例如 white bag（不要只填 bag，百寶袋的 ID 也有 bag）；有填就把要留的與一律給小號的東西 put 進袋子，不給小號也不 secure。身上沒有這個袋子或放不進去，剩下的改回給小號（沒填小號就 secure）。遊戲的 help bag 說袋子和裡面的東西不會存檔，下線前要自己拿出來', type: 'text', default: '' },
  { key: 'sortLookMinSec', group: 'sort', show: sorting, row: 'sortLook', label: '賣完後停留（秒）最短', hint: 'sell all 之後不馬上回去，先停一會、中間送一次 i 看看身上的裝備，像人在整理；0～0＝賣完馬上回去', type: 'number', default: 20, min: 0, max: 300 },
  { key: 'sortLookMaxSec', group: 'sort', show: sorting, row: 'sortLook', label: '最長（秒）', hint: '每次在最短與最長之間隨機', type: 'number', default: 60, min: 0, max: 300 },
  { key: 'returnCommand', group: 'sort', show: sorting, label: '回到巡怪地圖的指令／巨集', hint: '回來後要在原本這一區才會繼續。開了「用 waiter 鑑定流程」時寫從 waiter 回巡怪區的路線', type: 'text', default: '' },
  { key: 'sortPerHour', group: 'sort', show: sorting, label: '每小時最多整理幾次', hint: '超過就停止並警報', type: 'number', default: 6, min: 1, max: 60 },
  { key: 'loopRounds', group: 'rounds', label: '巡完一輪後等下一個重生', hint: '關＝巡完就停', type: 'select', options: ON_OFF, default: 'on' },
  { key: 'standbyCommand', group: 'rounds', show: s => s.loopRounds === 'on', label: '巡完一輪後的待命指令', hint: '可空；這一區有記可 ride 的格子時，會先走到最近的一格才送。把你帶離巡怪地圖的（例如 ride 回城），要填下面的「回到巡怪區的指令」', type: 'text', default: '' },
  { key: 'restReturnCommand', group: 'rounds', show: s => s.loopRounds === 'on', advise: s => s.humanize === 'on' && !s.restReturnCommand, label: '回到巡怪區的指令／巨集', hint: '等完重生、人不在巡怪地圖上時（待命指令帶你離開、巡完一輪整理完、或掛機休息回家）先送它走回巡怪區再開始下一輪；開跨區時要走到第一區，人在路線外（例如 waiter）按開始也會先送它走到第一區；可用 ; 與 @巨集 N。擬人化的掛機休息沒填就不會休息', type: 'text', default: '' },
  { key: 'chain', group: 'rounds', label: '跨區巡怪', hint: '照「跨區路線」的順序巡好幾區，最後一區巡完回到第一區等重生；要有兩區以上、每段換區指令都有填；從角色所在的那一區開始；關＝只巡地圖顯示的這一區', type: 'select', options: ON_OFF, default: 'off' },
  { key: 'timeSource', group: 'rounds', show: s => s.loopRounds === 'on' || s.stopBeforeSpawnSec > 0, label: '重生時間從哪裡讀', wide: true, hint: '讀畫面左下角的時間：不送任何指令（遊戲自己跟伺服器對時，一般模式與倒數模式都行）；讀不到才退回送 time。送 time 指令：每次校準都會送一次', type: 'select', options: [['screen', '畫面左下角的時間（不送指令）'], ['command', '送 time 指令']], default: 'screen' },
  { key: 'timeKeepMin', group: 'rounds', show: s => (s.loopRounds === 'on' || s.stopBeforeSpawnSec > 0) && s.timeSource === 'command', label: '伺服器時間沿用幾分鐘', hint: '量到伺服器時間後，這麼久之內不再送 time（實際在這個數字的 2/3～4/3 之間隨機）；0＝每次都送 time（較準，但每輪都會送）；電腦時鐘被調過就改成 0', type: 'number', default: 60, min: 0, max: 240 },
  { key: 'stopBeforeSpawnSec', group: 'rounds', label: '重生前幾秒停打', hint: '0＝不停；到了就不再開打新的一隻，打到一半的打完，等重生後接著巡；沒開「等下一個重生」就直接停', type: 'number', default: 0, min: 0, max: 600 },
  { key: 'humanize', group: 'human', label: '擬人化', hint: '關＝和以前完全一樣。開＝每一輪重排目標順序（近的優先）、等長的路線隨機挑一條、重生前停打秒數與吃藥線、休息線隨機偏移一點、偶爾在到房間後與打完一隻後多停幾秒、每跑幾輪（下面設定，預設 6～12）回家休息跳過幾輪（預設 1～3）（要填「輪與重生」的「回到巡怪區的指令」）；每輪摘要不受這個開關影響，一律寫在巡怪紀錄', type: 'select', options: ON_OFF, default: 'off' },
  { key: 'typoPercent', group: 'human', show: s => s.humanize === 'on', row: 'slips', label: '打錯字機率 %', hint: '走路的方向、l、finger 每次送出時，這個機率先送一個打錯的指令（遊戲回「什麼﹖」），隔 1～3 秒再送正確的；戰鬥與補氣的指令不會打錯；0＝不打錯', type: 'number', default: 2, min: 0, max: 20 },
  { key: 'wrongWayPercent', group: 'human', show: s => s.humanize === 'on', row: 'slips', label: '走錯路機率 %', hint: '每走一步，這個機率故意走進旁邊不在路線上的房間再走回來（每輪最多 2 次，氣太低、最後一步、掃描時不會）；0＝不走錯', type: 'number', default: 1, min: 0, max: 20 },
  { key: 'habitAfterArrive', group: 'human', show: s => s.humanize === 'on', label: '到房間後的習慣指令', hint: '擬人化開著時，每到一間房（看完房間之後）依百分比最多送一個，格式「指令 百分比」用 、 或逗號分開，例如 l 30、hp 10；只收 l、i、hp、sc、score、edf（不改變任何東西的指令），加總超過 100 會等比縮小；走路途中不送；空白＝不送', type: 'text', default: '' },
  { key: 'habitAfterKill', group: 'human', show: s => s.humanize === 'on', label: '打完一隻後的習慣指令', hint: '同上，在每打倒一隻（撿屍指令送出之後）依百分比最多送一個；空白＝不送', type: 'text', default: '' },
  { key: 'restEveryMin', group: 'human', show: s => s.humanize === 'on', row: 'restEvery', label: '每跑幾輪休息一次 最少', hint: '掛機休息的間隔，每次在最少與最多之間隨機抽（整數輪）', type: 'number', default: 6, min: 1, max: 100 },
  { key: 'restEveryMax', group: 'human', show: s => s.humanize === 'on', row: 'restEvery', label: '最多', hint: '要有填「輪與重生」的「回到巡怪區的指令」才會休息', type: 'number', default: 12, min: 1, max: 100 },
  { key: 'restSkipMin', group: 'human', show: s => s.humanize === 'on', row: 'restSkip', label: '一次休息跳過幾輪 最少', hint: '一輪＝一個 15 分鐘的重生，每次在最少與最多之間隨機抽（整數輪）', type: 'number', default: 1, min: 1, max: 20 },
  { key: 'restSkipMax', group: 'human', show: s => s.humanize === 'on', row: 'restSkip', label: '最多', hint: '休息大約是跳過的輪數 × 15 分鐘', type: 'number', default: 3, min: 1, max: 20 },
  { key: 'scholarWindowSec', group: 'scholar', label: '重生後找書生的時間窗（秒）', hint: '「找書生」從每個重生整點起，在這段時間內照最近的先走巡這一區記成戶外的格子；到了還沒遇到書生就送待命指令、等下一個重生', type: 'number', default: 180, min: 30, max: 900 },
  { key: 'scholarBags', group: 'scholar', label: '袋子', hint: '書生要的東西不在身上時，去這些袋子裡拿（get 物品 from 袋子）；第一個袋子填 bag、第二個填 bag 2，用、或逗號分開；空白＝不看袋子。遊戲的 help bag 說袋子和裡面的東西不會存檔，登出後可能不見', type: 'text', default: '' },
  { key: 'logCommands', group: 'advanced', label: '巡怪紀錄記下送出的指令', hint: '開＝巡怪進行中，每個送出的指令（巡怪、觸發、定時、隨機、巨集、手動…）都記一行「時間 房間 送出 指令（來源）」；走路的指令不記，聊天回覆、劇本、表情只記來源不記內容', type: 'select', options: ON_OFF, default: 'on' },
  { key: 'npcWhitelist', group: 'advanced', label: 'NPC 白名單', hint: '英文 ID，用、分隔', type: 'text', default: '' },
];
// 精、神（目前值）與精氣神內傷（傷勢 %）的補充：比照吃藥，各自一組「低於 %」與指令（設定鍵是 key＋Below／Command），沒填就不看。
// read 是讀哪個百分比：目前＝目前值÷有效值（deps.percent），傷勢＝有效值÷最大值（deps.injury，狀態區 #max_gin 等那格的數字，不到 100% 是內傷）
const TOP_UPS = [
  { key: 'gin', name: '精', read: deps => deps.percent('精') },
  { key: 'sen', name: '神', read: deps => deps.percent('神') },
  { key: 'ginHurt', name: '精內傷', read: deps => deps.injury('精') },
  { key: 'keeHurt', name: '氣內傷', read: deps => deps.injury('氣') },
  { key: 'senHurt', name: '神內傷', read: deps => deps.injury('神') },
];
// 設定頁的分組；summary 是收起時標題後面的重點
const gapText = s => `${s.commandGapMinMs}～${s.commandGapMaxMs}ms`;
const GROUPS = [
  { id: 'move', title: '走路與速度', summary: s => `${gapText(s)}｜學出口 ${s.learnExits === 'on' ? '開' : '關'}｜補掃 ${s.prescan === 'on' ? '開' : '關'}` },
  { id: 'fight', title: '戰鬥', summary: s => { const opener = s.fightCommand && s.fightCommand !== 'fight' ? `開打用 ${s.fightCommand}｜` : ''; return full(s) ? `完整｜${opener}不想打用 ${s.killCommand}｜補刀用 ${s.finishCommand}｜逾時 ${s.fightTimeoutSec} 秒` : `只下 fight｜${opener}逾時 ${s.fightTimeoutSec} 秒`; } },
  { id: 'special', title: '特攻', summary: s => (s.specialCommand ? `${s.specialCommand}，至少隔 ${s.specialIntervalSec} 秒` : '沒填') },
  { id: 'heal', title: '補氣與安全', summary: s => [eatMode(s) ? `吃藥 ${s.eatCommand || '（沒填）'} <${s.eatBelow}%` : `自己回 <${s.restBelow}%`, `回家 ${s.homeCommand || '（沒填）'}`, ...TOP_UPS.map(item => (s[`${item.key}Command`] && s[`${item.key}Below`] > 0 ? `${item.name} <${s[`${item.key}Below`]}%` : '')), parseStatusRules(s.statusRules).rules.length ? `狀態指令 ${parseStatusRules(s.statusRules).rules.length} 條` : ''].filter(Boolean).join('｜') },
  { id: 'sort', title: '負重與自動整理', summary: s => (sorting(s) ? (s.overloadAction === 'stop' ? `>${s.loadMaxPercent}% 停止巡怪` : `>${s.loadMaxPercent}% 整理｜${s.sortViaAppraise === 'on' ? 'waiter 鑑定流程' : s.sortKeep === 'none' ? '全賣' : '留好裝備'}`) : '不檢查') },
  { id: 'rounds', title: '輪與重生', summary: s => [s.loopRounds === 'on' ? '等重生' : '巡完就停', s.chain === 'on' ? '跨區' : '', s.stopBeforeSpawnSec > 0 ? `重生前 ${s.stopBeforeSpawnSec} 秒停打` : ''].filter(Boolean).join('｜') },
  { id: 'human', title: '擬人化', summary: s => (s.humanize === 'on' ? (s.restReturnCommand ? '開' : '開｜沒填回程指令，不會掛機休息') : '關') },
  { id: 'scholar', title: '六脈神劍', summary: s => `找書生時間窗 ${s.scholarWindowSec} 秒${s.scholarBags ? `｜袋子 ${s.scholarBags}` : ''}` },
  { id: 'advanced', title: '進階', summary: s => (s.npcWhitelist ? `白名單 ${s.npcWhitelist}` : '') },
];
const fieldShown = (field, settings) => !field.show || field.show(settings);
// 設定頁寬螢幕時佔整列的欄位：文字欄位，或欄位表標了 wide: true 的（選項字很長的下拉）
const isWideField = field => field.type === 'text' || field.wide === true;
const missingFields = settings => FIELDS.filter(field => field.required?.(settings) && !settings[field.key]);
// 設定頁「戰鬥」區塊的流程示意：房間有 3 隻要打的怪時，完整模式照這份設定依序送哪些指令（fightRoom、fightOne 的固定路線；拒戰、圍攻、吃藥這類臨時的寫在 notes）。
// 回 { rows: [{ label, steps: [{ cmd, times? } | { text }] }], notes, warns }；只下 fight 模式沒有固定流程，回 null
const FLOW_MOBS = 3;
function fightFlow(s) {
  if (!full(s)) return null;
  const opener = s.fightCommand || 'fight';
  const finisher = s.finishCommand || 'k';
  const special = s.specialCommand;
  // fightOne 的 isKillCommand：開打指令本身是 kill 類，怪昏倒後遊戲會自己殺下去，不補刀
  const viaKill = [s.killCommand || 'kill', finisher, 'kill', 'k'].map(word => word.toLowerCase()).includes(opener.toLowerCase());
  const aimed = command => (s.fightAll === 'on' ? command : `${command} 順位`);
  const wrap = s.openerHasSpecial === 'do' && special && !/[;；]|@等待/.test(special);
  const open = { cmd: wrap ? `do ${aimed(opener)},${special}` : aimed(opener) };
  const min = s.finishDelayMinSec;
  const max = s.finishDelayMaxSec;
  const wait = max > 0 ? [{ text: min === max ? `等 ${max} 秒` : `等 ${min}～${max} 秒` }] : [];
  const finishing = s.finishKnockedOut === 'on';
  const loot = s.afterKillCommand;
  const each = s.lootTiming === 'each' && s.fightAll !== 'on';
  const perKill = s.perKillCommand && s.fightAll !== 'on' ? [{ cmd: s.perKillCommand }, { text: '等觸發與補氣做完' }] : [];
  const afterKill = [...(each && loot ? [{ cmd: loot }] : []), ...perKill];
  const rows = [];
  const warns = [];
  const label = n => `第 ${n} 隻`;
  const mobs = Array.from({ length: FLOW_MOBS }, (_, i) => i + 1);
  if (s.fightAll === 'on') {
    rows.push({ label: '整間', steps: finishing
      ? [open, { text: '等全部昏倒' }, ...wait, { cmd: `${finisher} *` }, { text: '全部死了' }, ...(loot ? [{ cmd: loot, times: FLOW_MOBS }] : [])]
      : [open, { text: '等全部昏倒，不補刀' }] });
    if (s.perKillCommand) warns.push('開了「開打指令會打全體」：「每隻打死後送的指令」不會送');
    if (s.lootTiming === 'each') warns.push('開了「開打指令會打全體」：撿屍一律整間打完才撿');
  } else if (viaKill) {
    mobs.forEach(n => rows.push({ label: label(n), steps: [open, { text: '死了' }, ...afterKill] }));
  } else if (!finishing) {
    mobs.forEach(n => rows.push({ label: label(n), steps: [open, { text: '昏倒，不補刀' }, ...afterKill] }));
    if (loot) warns.push('「怪昏迷了就補打死再撿屍」關掉時怪不會死、沒有屍體，「撿屍的指令」只會白送，可以清空');
  } else if (s.finishAfterAll === 'on') {
    mobs.forEach(n => rows.push({ label: label(n), steps: [open, { text: '昏倒，先不補刀' }] }));
    mobs.forEach(n => rows.push({ label: `補刀 ${label(n)}`, steps: [{ cmd: `${finisher} 順位` }, { text: '死了' }, ...afterKill] }));
  } else {
    mobs.forEach(n => rows.push({ label: label(n), steps: [open, { text: '昏倒' }, ...wait, { cmd: `${finisher} 順位` }, { text: '死了' }, ...afterKill] }));
  }
  if (s.fightAll !== 'on' && !each && loot) rows.push({ label: '整間打完', steps: [{ cmd: loot, times: FLOW_MOBS }] });
  const notes = ['順位＝這隻在 l 裡是第幾個，巡怪自己算', '臨時才會發生的不畫在上面：怪不肯比試改送「怪不想打時用的指令」、被圍攻、戰鬥中放特攻、吃藥與狀態指令'];
  if (s.perKillCommand && s.fightAll !== 'on') notes.push('還有別的怪在打你時，「每隻打死後送的指令」那一隻先不送');
  if (s.mobCommands) notes.push('「依怪指定指令」有寫的怪，換成那一行的指令；寫了「連開」的怪會一隻開好就開下一隻，全部昏了才補刀');
  return { rows, notes, warns };
}

// 儲存的設定可能缺欄位或被改壞：每個欄位都檢查，不合法用預設
const FIGHT_COMMAND_MAX = 20; // 開打用的指令最多幾個字（別名通常很短）
// 「整理時一律給小號的物品」：用、或逗號分開，只留能放進指令的 ID，不分大小寫去重，最多 GIVE_ITEMS_MAX 個
const GIVE_ITEMS_MAX = 10;
const GIVE_ID_MAX = 30;
function giveList(settings) {
  const seen = new Set();
  const out = [];
  String(settings?.giveItems ?? '').split(/[、,，]/).map(part => part.trim()).forEach(id => {
    if (!id || id.length > GIVE_ID_MAX || !SAFE_ID.test(id) || seen.has(id.toLowerCase()) || out.length >= GIVE_ITEMS_MAX) return;
    seen.add(id.toLowerCase());
    out.push(id);
  });
  return out;
}

// 「鑑定後不留的雜物」：用、或逗號分開的中文名稱，不重複，最多 SKIP_ITEMS_MAX 個
const SKIP_ITEMS_MAX = 20;
function skipList(settings) {
  const out = [];
  String(settings?.skipItems ?? '').split(/[、,，]/).map(part => part.trim()).forEach(name => {
    if (name && name.length <= GIVE_ID_MAX && !out.includes(name) && out.length < SKIP_ITEMS_MAX) out.push(name);
  });
  return out;
}

// 六脈神劍的袋子：用、或逗號分開，只留「bag」「bag 2」「green bag」這種能放進指令的寫法（英文字母與空格、可接一個數字），不分大小寫去重，最多 BAGS_MAX 個
const BAGS_MAX = 5;
const BAG_REF = /^[a-z][a-z ]*( \d+)?$/i;
// 背包裡的這個袋子（沒有回 null）：比 ID（「white bag 2」比 white bag），穿著的不算
const bagItem = (items, bag) => (bag ? items.find(item => !item.worn && item.id.toLowerCase() === bag.replace(/ \d+$/, '').toLowerCase()) ?? null : null);
function bagList(settings) {
  const seen = new Set();
  const out = [];
  String(settings?.scholarBags ?? '').split(/[、,，]/).map(part => part.trim().replace(/\s+/g, ' ')).forEach(ref => {
    if (!BAG_REF.test(ref) || ref.length > GIVE_ID_MAX || seen.has(ref.toLowerCase()) || out.length >= BAGS_MAX) return;
    seen.add(ref.toLowerCase());
    out.push(ref);
  });
  return out;
}

// 習慣指令：「指令 百分比」用 、 或逗號分開。只收白名單（hunt-profile.js 的 HABIT_COMMANDS，不分大小寫、不帶引數）的指令、0～100 的整數百分比（0 不收），
// 同一個指令只收第一次；加總超過 100 就等比縮小（取整數往下）。回 [{ command, percent }]；白名單（hunt-profile.js）還沒載入時什麼都不收
function habitList(text) {
  const allowed = globalThis.CatworldHuntProfile?.HABIT_COMMANDS ?? [];
  const seen = new Set();
  const list = [];
  String(text ?? '').split(/[、,，]/).forEach(part => {
    const match = /^(\S+)\s+(\d+)$/.exec(part.trim());
    if (!match) return;
    const command = match[1].toLowerCase();
    const percent = Number(match[2]);
    if (!allowed.includes(command) || seen.has(command) || percent < 1 || percent > 100) return;
    seen.add(command);
    list.push({ command, percent });
  });
  const total = list.reduce((sum, item) => sum + item.percent, 0);
  return total > 100 ? list.map(item => ({ command: item.command, percent: Math.floor(item.percent * 100 / total) })).filter(item => item.percent > 0) : list;
}
const habitText = text => habitList(text).map(item => `${item.command} ${item.percent}`).join('、');

// 狀態出現時的指令（statusRules）：一行一組「狀態名、狀態名 = [戰鬥中 ]指令」。名稱用 splitIds 分隔，只切第一個 =（指令裡可以有 =）；
// 指令開頭是「戰鬥中」加空白的行，打架時也看（fight）。不生效的行（沒有 =、沒有名稱、名稱是「忙碌」「正常」、沒有指令）記在 bad，設定頁用琥珀色列出。
// 忙碌、正常是平常狀態欄就會寫的字，用它們當名稱會一直對到
const STATUS_NEVER = ['忙碌', '正常'];
function parseStatusRules(text) {
  const rules = [];
  const bad = [];
  String(text ?? '').split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;
    const label = `第 ${index + 1} 行「${line}」`;
    const at = line.search(/[=＝]/);
    if (at < 0) { bad.push(`${label}沒有「=」`); return; }
    // 名稱後面可加「>數字」：狀態欄那個名稱後面的數字大於它才算（例：忙碌>5）
    const conds = splitIds(line.slice(0, at)).map(item => {
      const over = /^(.+?)\s*[>＞]\s*(\d+)$/.exec(item);
      return over ? { name: over[1].trim(), over: Number(over[2]) } : { name: item, over: null };
    });
    const names = conds.map(cond => cond.name);
    const rest = line.slice(at + 1).trim();
    const fight = /^戰鬥中(\s|$)/.test(rest);
    const command = fight ? rest.replace(/^戰鬥中\s*/, '') : rest;
    const never = conds.find(cond => cond.over === null && STATUS_NEVER.includes(cond.name))?.name;
    if (!names.length) bad.push(`${label}「=」左邊沒有狀態名稱`);
    else if (never) bad.push(`${label}不能用「${never}」當狀態名稱（狀態欄平常就是這個字，會一直對到；要看數字可寫「${never}>5」）`);
    else if (!command) bad.push(`${label}沒有指令`);
    else rules.push({ names, conds, command, fight, line: index + 1 });
  });
  return { rules, bad };
}

function parseBuffRules(text) {
  const parsed = parseStatusRules(text);
  const rules = parsed.rules.filter(rule => {
    if (!rule.fight && !/[;；]|@/.test(rule.command) && rule.conds.every(cond => cond.over === null)) return true;
    parsed.bad.push(`第 ${rule.line} 行請填單一戰前技能指令，不加「戰鬥中」、; 、@等待或「>數字」`);
    return false;
  });
  return { rules, bad: parsed.bad };
}

// 依怪指定指令（mobCommands）：一行一組「怪名、怪名 = 開打 指令；kill 指令；特攻 指令」。只切第一個 =；項目之間的 ；;｜| 後面接「開打／kill／特攻」才算分隔，
// 特攻指令自己可以有 ;（巨集）。行尾的「連開」（前面用 ；分隔）是旗標：見 fightRoom 的連開；「連開 關鍵字、關鍵字」＝只認這些字開下一隻（chainWords）；「成功 關鍵字、關鍵字」＝特攻放成功的字（successWords）。開打與 kill 後面會接順位，只能是單一指令（和 fightCommand 同樣的限制）；「特攻 -」＝這隻不放特攻
// 關鍵字只用、分隔：遊戲句子常有逗號（「感到一陣噁心，龍形氣勁已灌入體內而造成」切開後「感到一陣噁心」也對到怪毒到你的那句）
const splitWords = text => String(text ?? '').split('、').map(word => word.trim()).filter(Boolean);
const MOB_COMMAND_KEYS = { 開打: 'fight', kill: 'kill', 特攻: 'special' };
function parseMobCommands(text) {
  const rules = [];
  const bad = [];
  String(text ?? '').split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;
    const label = `第 ${index + 1} 行「${line}」`;
    const at = line.search(/[=＝]/);
    if (at < 0) { bad.push(`${label}沒有「=」`); return; }
    const names = line.slice(0, at).split(/[、,，]/).map(name => name.trim()).filter(Boolean);
    if (!names.length) { bad.push(`${label}「=」左邊沒有怪名`); return; }
    const rule = { names, line: index + 1 };
    const parts = line.slice(at + 1).trim().split(/\s*[；;｜|]\s*(?=(?:開打|kill|特攻|成功)\s|連開(?:\s.*)?$)/i).map(part => part.trim()).filter(Boolean);
    const problems = [];
    parts.forEach(part => {
      const chainAt = /^連開(?:\s+(.+))?$/.exec(part);
      if (chainAt) {
        rule.chain = true;
        const words = splitWords(chainAt[1]);
        if (words.length) rule.chainWords = words;
        return;
      }
      const success = /^成功\s+(.+)$/.exec(part);
      if (success) { rule.successWords = splitWords(success[1]); return; }
      const match = /^(開打|kill|特攻)\s+(.+)$/i.exec(part);
      if (!match) { problems.push(`「${part}」要寫成「開打 指令」「kill 指令」或「特攻 指令」`); return; }
      const key = MOB_COMMAND_KEYS[match[1].toLowerCase() === 'kill' ? 'kill' : match[1]];
      const command = match[2].trim();
      if (key !== 'special' && (command.length > FIGHT_COMMAND_MAX || /[;；]|@等待/.test(command))) { problems.push(`${match[1]} 只能填一個指令（後面會接順位）`); return; }
      rule[key] = command;
    });
    if (problems.length) bad.push(`${label}${problems.join('；')}`);
    else if (!rule.fight && !rule.kill && !rule.special && !rule.chain && !rule.successWords) bad.push(`${label}沒有指令`);
    else rules.push(rule);
  });
  return { rules, bad };
}
// 這隻怪（全名，例如「紅花會 幫眾(red pupil)」）對到的那一行；名稱包含就算，最上面的優先
const mobCommandsFor = (rules, full) => rules.find(rule => rule.names.some(name => String(full ?? '').includes(name))) ?? null;

function normalizeSettings(rawSettings) {
  // 舊版的巡怪間隔單位是秒（commandGapMinSec／commandGapMaxSec），沒有新欄位時換算成毫秒
  const raw = rawSettings && typeof rawSettings === 'object' ? { ...rawSettings } : rawSettings;
  ['Min', 'Max'].forEach(which => {
    const old = raw?.[`commandGap${which}Sec`];
    if (raw && raw[`commandGap${which}Ms`] === undefined && old !== undefined && old !== '' && old !== null && Number.isFinite(Number(old))) raw[`commandGap${which}Ms`] = Number(old) * 1000;
  });
  // 舊版的「中毒時的指令」（poisonCommand、poisonNames）轉成一行狀態指令；已經有 statusRules 的不動，兩個舊鍵不再留
  if (raw && typeof raw === 'object' && raw.statusRules === undefined && typeof raw.poisonCommand === 'string' && raw.poisonCommand.trim()) {
    const names = splitIds(raw.poisonNames);
    raw.statusRules = `${(names.length ? names : ['蛇毒', '龍涎毒']).join('、')} = ${raw.poisonCommand.trim()}`;
  }
  const out = {};
  FIELDS.forEach(field => {
    const value = raw?.[field.key];
    if (field.type === 'number') {
      const number = Number(value);
      out[field.key] = Number.isFinite(number) && value !== '' && value !== null && number >= field.min && number <= field.max ? number : field.default;
    } else if (field.type === 'select') {
      out[field.key] = field.options.some(([id]) => id === value) ? value : field.default;
    } else {
      out[field.key] = typeof value === 'string' ? value.trim() : field.default;
    }
  });
  // 危險線要比休息線低，不然休息時永遠碰不到危險線
  if (out.dangerBelow >= out.restBelow) out.dangerBelow = Math.min(FIELDS.find(field => field.key === 'dangerBelow').default, out.restBelow - 1);
  if (out.commandGapMaxMs < out.commandGapMinMs) out.commandGapMaxMs = out.commandGapMinMs;
  if (out.reactMaxMs < out.reactMinMs) out.reactMaxMs = out.reactMinMs;
  if (out.finishDelayMaxSec < out.finishDelayMinSec) out.finishDelayMaxSec = out.finishDelayMinSec;
  if (out.sortLookMaxSec < out.sortLookMinSec) out.sortLookMaxSec = out.sortLookMinSec;
  out.giveItems = giveList(out).join('、');
  out.skipItems = skipList(out).join('、');
  out.scholarBags = bagList(out).join('、');
  const sortBag = out.sortBag.replace(/\s+/g, ' ');
  out.sortBag = BAG_REF.test(sortBag) && sortBag.length <= GIVE_ID_MAX ? sortBag : '';
  out.habitAfterArrive = habitText(out.habitAfterArrive);
  out.habitAfterKill = habitText(out.habitAfterKill);
  out.loadCheckEveryMin = Math.round(out.loadCheckEveryMin);
  out.loadCheckEveryMax = Math.max(Math.round(out.loadCheckEveryMax), out.loadCheckEveryMin);
  out.restEveryMin = Math.round(out.restEveryMin);
  out.restEveryMax = Math.max(Math.round(out.restEveryMax), out.restEveryMin);
  out.restSkipMin = Math.round(out.restSkipMin);
  out.restSkipMax = Math.max(Math.round(out.restSkipMax), out.restSkipMin);
  // 開打用的指令後面會接上怪的 ID 再送出：空的、含分號或 @等待（會被當成巨集）、換行、太長的都退回 fight
  if (!out.fightCommand || out.fightCommand.length > FIGHT_COMMAND_MAX || /[;；\r\n]|@等待/.test(out.fightCommand)) out.fightCommand = 'fight';
  return out;
}

// 巡怪送出的指令之間，除了共用的「指令間隔」，還要再隔最短～最長毫秒之間的隨機一段；random 可注入
function gapMs(settings, random = Math.random) {
  const min = settings.commandGapMinMs;
  const max = settings.commandGapMaxMs;
  return min + random() * (max - min);
}

// 讀回「走過的房間」：形狀不對的丟掉。seen＝走進去 l 看過；blocked＝試過但走不到（鎖著的門、要解謎的地方），掃描不會再試
// 跨區路線讀回時逐欄檢查：區域代號不是文字、空的、重複的區丟掉；指令不是文字當空字串；段數照區數補齊（多的丟掉）；
// 壞到讀不出就當成沒有路線（巡怪照單區跑）
function normalizeChain(raw) {
  const text = value => (typeof value === 'string' ? value.trim() : '');
  const areas = [];
  if (raw && typeof raw === 'object' && Array.isArray(raw.areas)) {
    raw.areas.forEach(item => {
      const area = text(item?.area);
      if (area && !areas.some(kept => kept.area === area)) areas.push({ area, sortReturn: text(item.sortReturn) });
    });
  }
  const moves = Array.isArray(raw?.moves) ? raw.moves : [];
  return { areas, moves: areas.slice(1).map((_, i) => text(moves[i])), back: areas.length ? text(raw.back) : '' };
}

// 路線的區換了順序、新增或拿掉之後（areas 是新的區清單）：換區指令跟著「從哪一區到哪一區」走——
// 原本有的那一對（含回到第一區那一段）沿用原本的指令，新出現的一對是空的
function rearrangeChain(chain, areas) {
  const old = normalizeChain(chain);
  const next = normalizeChain({ areas, moves: [], back: '' });
  const pairs = new Map();
  const pair = (from, to) => `${from.area}>${to.area}`;
  old.areas.slice(1).forEach((item, i) => pairs.set(pair(old.areas[i], item), old.moves[i]));
  if (old.areas.length > 1) pairs.set(pair(old.areas[old.areas.length - 1], old.areas[0]), old.back);
  next.moves = next.areas.slice(1).map((item, i) => pairs.get(pair(next.areas[i], item)) ?? '');
  next.back = next.areas.length > 1 ? pairs.get(pair(next.areas[next.areas.length - 1], next.areas[0])) ?? '' : '';
  return next;
}

// 面板巡怪列沒在巡時的跨區狀態（settings 是整理過的巡怪設定，names 是 { 區域代號: 區名 }）：只有開關開著才寫——
// 路線有兩區以上寫出整條路線，不到兩區寫「還沒設定路線」；開關關著回空字串
function chainStatus(settings, rawChain, names = {}) {
  const chain = normalizeChain(rawChain);
  const name = area => names[area] || area;
  if (settings.chain === 'on') {
    if (chain.areas.length < 2) return '跨區：還沒設定路線（要兩區以上），只巡這一區';
    return `跨區：${chain.areas.map(item => name(item.area)).join(' → ')} → ↺ ${name(chain.areas[0].area)}`;
  }
  return '';
}

function normalizeVisited(raw) {
  const out = {};
  Object.entries(raw && typeof raw === 'object' ? raw : {}).forEach(([key, row]) => {
    if (key.includes('/') && row && typeof row === 'object' && Number.isFinite(row.at) && (row.state === 'seen' || row.state === 'blocked')) out[key] = { at: row.at, state: row.state };
  });
  return out;
}

// 清掉某一區的掃描紀錄（鍵以 `${area}/` 開頭）；其他區原樣保留
function clearVisitedArea(stored, area) {
  const all = normalizeVisited(stored);
  const store = {};
  let removed = 0;
  Object.entries(all).forEach(([key, row]) => {
    if (key.startsWith(`${area}/`)) removed += 1;
    else store[key] = row;
  });
  return { store, removed };
}

// 讀回儲存的學習結果：形狀不對的丟掉
function normalizeLearned(raw) {
  const out = {};
  Object.entries(raw && typeof raw === 'object' ? raw : {}).forEach(([key, room]) => {
    const to = {};
    Object.entries(room?.to && typeof room.to === 'object' ? room.to : {}).forEach(([cmd, dest]) => { if (typeof dest === 'string') to[cmd] = dest; });
    out[key] = { exits: Array.isArray(room?.exits) ? room.exits.filter(cmd => typeof cmd === 'string') : null, to };
  });
  return out;
}

// out（走出本區）只在記下它的那一輪有效：誤判或有時失敗的門，下一輪重新來過
function forgetOut(learned) {
  Object.values(learned).forEach(room => {
    Object.keys(room.to).forEach(cmd => { if (room.to[cmd] === 'out') delete room.to[cmd]; });
  });
  return learned;
}

// 掃描用：地圖上的單向箭頭（→ ↓ 等）只畫去的方向，回來的路圖上沒有，但實際上多半走得回去（往下的 s 對應回來的 nu 之類）。
// 把每條邊的反方向也當成「猜的」邊補上（只補圖上沒有的；猜的邊走到時由試出口去找真正的指令）
function withReverse(graph) {
  const rooms = {};
  Object.entries(graph.rooms).forEach(([key, room]) => { rooms[key] = { ...room, exits: { ...room.exits } }; });
  Object.entries(graph.rooms).forEach(([key, room]) => Object.entries(room.exits).forEach(([cmd, to]) => {
    const back = OPPOSITE[cmd];
    // 那間已經有通往這裡的邊（不管用哪個指令，例如學到的 nu）就不再補猜的
    if (back && rooms[to] && rooms[to].exits[back] === undefined && !Object.values(rooms[to].exits).includes(key)) rooms[to].exits[back] = key;
  }));
  return { ...graph, rooms };
}

// 把走不通的邊（"房間|指令"）從圖裡拿掉（不改輸入）
function dropEdges(graph, bad) {
  const rooms = {};
  Object.entries(graph.rooms).forEach(([key, room]) => {
    rooms[key] = { ...room, exits: Object.fromEntries(Object.entries(room.exits).filter(([cmd]) => !bad.has(`${key}|${cmd}`))) };
  });
  return { ...graph, rooms };
}

// 路線（從 here 出發的指令清單）有沒有經過單行道：走過去的那一步，圖上從下一間走回來的邊全都被記成走不通（bad，"房間|指令"）。
// 圖上本來就沒有回頭的邊不算（學出口時還沒去過的房間沒有出口資料，不能當成回不來）。這種目標走過去就回不來，排到最後
function crossesOneWay(graph, here, way, bad) {
  let room = here;
  for (const cmd of way) {
    const next = graph.rooms[room]?.exits[cmd];
    if (!next) return false;
    const back = Object.entries(graph.rooms[next]?.exits ?? {}).filter(([, to]) => to === room).map(([backCmd]) => `${next}|${backCmd}`);
    if (back.length && back.every(edge => bad.has(edge))) return true;
    room = next;
  }
  return false;
}

// 每輪摘要的組字（巡怪的「輪摘要」與手動紀錄的「手動摘要」共用）：玩家的 ID 不記（finger、give 只留指令名）；連續重複的指令壓成「指令×次數」。
// startAt 是這一段開始的伺服器時間、sends 是 [{ at, command }]（at 是真正送出的時間）、path 是走到的房間鍵、tail 接在第一行最後
const SUMMARY_TEXT_MAX = 240;
const SUMMARY_ROOMS_MAX = 40;
const secText = ms => (ms / 1000).toFixed(1);
const compactCommands = sends => {
  const runs = [];
  sends.forEach(({ command }) => {
    const name = command.match(/^(finger|give)\b/)?.[1] ?? command;
    const last = runs[runs.length - 1];
    if (last?.name === name) last.count += 1; else runs.push({ name, count: 1 });
  });
  const text = runs.map(run => (run.count > 1 ? `${run.name}×${run.count}` : run.name)).join(' ');
  return text.length > SUMMARY_TEXT_MAX ? `${text.slice(0, SUMMARY_TEXT_MAX)}…` : text;
};
// keepArea：跨區巡怪的路線跨好幾區，房間前面留著區域代號才分得出是哪一區
function summaryLines({ startAt, sends, path, tail, keepArea = false }) {
  const rooms = keepArea ? path : path.map(key => key.split('/').pop());
  const route = rooms.length > SUMMARY_ROOMS_MAX ? `${rooms.slice(0, SUMMARY_ROOMS_MAX).join('→')}…` : rooms.join('→');
  const gaps = sends.slice(1).map((send, i) => send.at - sends[i].at);
  return [
    `開始時間在整點後 ${Math.round((startAt % RESPAWN_MS) / 1000)} 秒；路線 ${route || '（沒走）'}（共 ${path.length} 步）；${tail}`,
    `指令 ${sends.length} 個：${compactCommands(sends)}`,
    gaps.length ? `間隔 最短 ${secText(Math.min(...gaps))}／平均 ${secText(gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length)}／最長 ${secText(Math.max(...gaps))} 秒` : '間隔 不到兩個指令',
  ];
}

function create(deps) {
  const Route = globalThis.CatworldMapRoute;
  const Collect = globalThis.CatworldMapCollect;
  const Parse = globalThis.CatworldHuntParse;
  let state = null;
  let timer = null;
  // 擬人化的所有隨機都從這一個來源取（deps.random，預設在呼叫時才取 Math.random），測試注入固定值
  const random = deps.random ?? (() => Math.random());
  // min～max（含兩端）的整數；random() 回 1 也不會超過 max
  const randomInt = (min, max) => min + Math.min(Math.floor(random() * (max - min + 1)), max - min);
  let unwatch = null; // 取消「看遊戲輸出」的訂閱
  let note = '';
  let noteAlert = false;
  // 按下「開始」到讀完儲存、建好狀態之間（有 await）：這段時間算「在跑」，再按開始會被擋、按停止會取消這次開始
  let starting = false;
  let cancelled = false;

  // 巡怪紀錄：每間房一行（看到什麼、做了什麼、為什麼略過），只放記憶體、最多 LOG_MAX 行，設定頁「複製巡怪紀錄」用；
  // 別人的 ID 一律不記（只記人數），貼給別人看才不會洩漏其他玩家
  const logLines = [];
  // 定位方式的紀錄：deps.locating() 回 { via: 'gmcp' | 'map', why, instance, conn }；GMCP 中途掉回地圖視窗記一行，instance 非 0 每次連線每個值記一次（房間鍵不含 instance）
  const instanceLogged = new Set();
  // 走一步沒換房間要等多久才算沒走成：用伺服器位置（GMCP）約 2 秒，看地圖視窗約 5 秒；多步移動（換區、回程）與讀不到房間的等待不看這個
  const stepTimeoutTicks = () => (deps.locating?.()?.via === 'gmcp' ? GMCP_STEP_TIMEOUT_TICKS : MOVE_TIMEOUT_TICKS);
  const noteLocating = () => {
    const loc = deps.locating?.();
    if (!loc || !state) return;
    if (state.via === 'gmcp' && loc.via !== 'gmcp') record('-', `定位：伺服器（GMCP）不再啟用，改看地圖視窗（${loc.why}）`);
    state.via = loc.via;
    const mark = `${loc.conn}:${loc.instance}`;
    if (loc.via === 'gmcp' && loc.instance && !instanceLogged.has(mark)) {
      instanceLogged.add(mark);
      record('-', `定位：伺服器給的 instance 是 ${loc.instance}（不是 0）`);
    }
  };
  const record = (where, event, text = '') => {
    const at = new Date(deps.now?.() ?? Date.now());
    const pad = n => String(n).padStart(2, '0');
    logLines.push(`${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())} ${where || '-'} ${event}${text ? ' ' + text : ''}`);
    if (logLines.length > LOG_MAX) logLines.shift();
  };
  // 巡怪自己停下來等的時間：超過 0 才記一行「等待 X 秒（為什麼）」
  const recordWait = (ms, why) => { if (ms > 0) record(deps.room?.() ?? '-', '等待', `${(ms / 1000).toFixed(1)} 秒（${why}）`); };
  const lookText = info => `看到 ${info.monsters.length ? info.monsters.map(mob => `${mob.full}${mob.state ? `<${mob.state}>` : ''}${state.mobs.includes(mob.full) ? '✓' : ''}`).join('、') : '沒有怪'}；別人 ${info.people.length} 位；出口 ${info.exits.length}`;

  const skippedNote = list => {
    if (!list.length) return '';
    return `（略過 ${list.length} 間：${list.slice(0, 3).map(item => `${item.key} ${item.why}`).join('、')}${list.length > 3 ? '…' : ''}）`;
  };

  // 巡怪進行中面板那一行用的短版：只有間數，細節放在 detail（滑鼠移上去看）
  const skippedShort = list => (list.length ? `（略過 ${list.length} 間）` : '');
  const skippedDetail = list => list.map(item => `${item.key} ${item.why}`).join('\n');

  // 巡怪時修正了哪些怪的位置（learnVisit 的結果）：只在停止時提一句
  const fixedNote = list => (list.length ? `（修正位置：${list.slice(0, 3).join('、')}${list.length > 3 ? '…' : ''}）` : '');

  const finish = (reason, { alert = false } = {}) => {
    noteAlert = alert;
    clearInterval(timer);
    timer = null;
    const was = state;
    if (was) record('-', '停止', reason);
    state = null;
    unwatch?.();
    unwatch = null;
    was?.fight?.resolve('stopped');
    was?.wake?.();
    if (was?.sortStage === 'appraise') deps.appraiseStop?.();
    note = reason + skippedNote(was?.skipped ?? []) + fixedNote(was?.fixed ?? []);
    deps.dropQueue();
    if (alert && was) deps.alert(reason);
    deps.notify();
  };

  // 掃描模式：記下這間走不到（下次掃描不再試）；讀不到房間可能只是慢，不記
  const markScan = (key, kind) => {
    if (!state?.scan || !deps.markVisited) return;
    Promise.resolve().then(() => deps.markVisited(key, kind)).catch(() => {});
  };

  // 掃描時走不到的房間：走不過去、走錯房間、門後算不出路的，當場記成走不到（同一步已經重送過一次；使用者要求不再整輪重試，
  // 以前第二輪再試一次，同一道門要等約 20 秒）；只有「試不出路」（從這裡找不到出口通往目標，別的房間學到出口後可能就有路）放進 deferred，掃完一輪後再試一次（endRound）
  const blockScan = (key, why) => {
    if (!state?.scan) return;
    if (why === '試不出路' && !state.retried) state.deferred.add(key);
    else markScan(key, 'blocked');
  };

  const skipTarget = (key, why) => {
    if (state.retreat) { failRetreat(deps.room(), why); return; }
    state.progressAt = state.ticks;
    record(key, '略過', why);
    // 診斷：目標、原因、現在在哪、上一步指令、這間讀到的出口（卡住時請把 console 這幾行貼出來）
    if (state.scan) console.warn('[catworld] 掃描略過', key, why, '現在在', deps.room(), '上一步', state.cmd, '出口', JSON.stringify(state.learned?.[deps.room()]?.exits ?? null));
    // 掃描時走不過去的那一步（鎖著的門）從圖裡拿掉，門後面的房間一下子就判定走不到，不必一間一間等逾時
    if (state.scan) {
      if ((why === '走不過去' || why === '走錯房間') && state.from && state.cmd) state.badEdges.add(`${state.from}|${state.cmd}`);
      if (why !== '讀不到房間') blockScan(key, why);
    }
    state.targets.delete(key);
    state.skipped.push({ key, why });
    state.skips += 1;
    state.tries = 0;
    state.wrong = 0;
    state.phase = 'plan';
    // 掃描時「試不出路」只是從這裡找不到出口通往目標（第二輪再試），不算連續走不到
    // 跨區巡怪：這一區連續走不到就放棄這一區剩下的目標，照一輪巡完的流程換到下一區（最後一區就照常回第一區、待命），不停止
    if (state.skips >= MAX_SKIPS && !state.scan && state.chain) {
      const rest = [...state.targets];
      rest.forEach(room => state.skipped.push({ key: room, why: '這一區走不過去，換下一區' }));
      record(key, '放棄這一區', `連續 ${MAX_SKIPS} 次走不到目標房間${rest.length ? `，剩下 ${rest.join(' ')} 不打了` : ''}，照一輪巡完換區`);
      state.targets.clear();
      state.skips = 0;
      return;
    }
    if (state.skips >= MAX_SKIPS && !(state.scan && why === '試不出路')) finish(`連續 ${MAX_SKIPS} 次走不到目標房間，已停止（最後一間 ${key}）`, { alert: true });
  };

  // 巡怪（不是掃描、不是撤退）走不過去、或試出口試不出路：這一步在這次巡怪內當成走不通（單行道、石頭擋住回不來），
  // 從路線圖拿掉、重新規劃；不略過目標、不算連續走不到。目標都走不到時 plan 照「走不到」略過、結束這一輪（有下一區就換區）。
  // 不存：換區或重新開始巡怪會再試一次（多等幾秒），只是剛好走不過去的不會被永遠記成走不通
  const blockEdge = (room, cmd, why) => {
    state.badEdges.add(`${room}|${cmd}`);
    state.progressAt = state.ticks;
    record(room, '走不通', `${cmd} ${why}，這次巡怪不再走這條路`);
    Object.assign(state, { tries: 0, wrong: 0, phase: 'plan' });
  };
  // 這次巡怪「從 to 直接走進 from」過，才算單行道（過來了、回不去）；其他的（一開始就打不開的門、石頭還沒移開的往前那一步）照舊略過、連續 3 次停止並警報
  const blocksEdge = (from, to) => !state.scan && !state.retreat && Boolean(from && to) && state.arrivals.has(`${to}>${from}`);
  const noteArrival = (from, to) => { if (from && to && from !== to) state.arrivals.add(`${from}>${to}`); };

  // 這間目標處理完了（不管有沒有打）：從目標拿掉，接著走向下一間
  const doneWith = (key, visit) => {
    state.progressAt = state.ticks;
    record(key, '處理完');
    state.targets.delete(key);
    state.handled += 1;
    if (visit) state.visited.push(visit);
    state.phase = 'plan';
  };

  // 走進房間看過 l：房間裡看到、還沒記過的怪交給 deps.learnVisit 補進蒐集到的位置（只補不刪，見 map-collect.js 的 visit），
  // 補了就記進 state.fixed。存不進去不影響巡怪
  async function learnPlaces(token, here, info) {
    if (!deps.learnVisit) return;
    try {
      const result = await deps.learnVisit(here, info.monsters.map(mob => mob.full));
      if (state !== token || !result) return;
      (result.added || []).forEach(mob => state.fixed.push(`${here} 有 ${mob}`));
    } catch {
      // 讀寫儲存失敗（例如孤兒程式）：只是沒學到
    }
  }

  // 看房間：走進來的目標房間，遊戲在抵達時已經印了房間描述（和 l 一樣的內容，路過的房間也是用它判斷），所以先用那份、不多送 l；
  // 描述沒及時印出來（沒有出口行）、一開始就站在這間（沒有走進來）、掃描（每間都要確認）才送 l。回傳 { info, source }，巡怪停了或換了回 null
  async function lookRoom(token, here, walked) {
    if (walked && !token.scan) {
      // 出口行在怪物行前面，描述可能分好幾個封包到：要有出口行、而且 ARRIVAL_QUIET_TICKS 個 tick 沒有新輸出才算印完，不能拿半份描述就判斷
      // 上限與安靜都用 tick 數算（睡眠的計時器和 tick 的計時器各自漂移，混著算會不同步）；
      // 連出口行都還沒有時只等 PASS_WAIT_TICKS（遊戲沒印描述就不要拖慢），有出口行之後才等它印完
      const begin = state.ticks;
      for (;;) {
        const info = Parse.parseLook(state.moveText);
        const waited = state.ticks - begin;
        if (info.exits.length) {
          if (state.ticks - state.moveTextTick >= ARRIVAL_QUIET_TICKS) { state.readTick = state.ticks; return { info, source: '抵達描述', text: state.moveText }; }
          if (waited > ARRIVAL_WAIT_TICKS) break;
        } else if (waited > PASS_WAIT_TICKS) break;
        await sleepTick();
        if (state !== token) return null;
      }
    }
    const text = await askHuman(token, 'l', 'look');
    const info = Parse.parseLook(text);
    if (state !== token) return null;
    state.readTick = state.ticks;
    return { info, source: 'l', text };
  }

  // 到了目標房間：看房間（見 lookRoom）。沒有勾選的怪就直接換下一間（不必問人）；有別人就略過這間；沒見過的 ID 用 finger 分辨
  // 玩家與 NPC（NPC 記下來，下次不再問）；看不到房間（l 沒回應或讀不懂）當成走不過去；其餘進 fightRoom 打怪。
  // 每個 await 之後都要確認這一次巡怪還在（停止或重新開始後，舊的檢查不能再動新的狀態、也不能再送指令）
  async function inspect(token, here) {
    const walked = state.walkedTo === here; // 走進來的：抵達時印的描述還在 moveText 裡
    state.walkedTo = null;
    await humanPause(here, '到房間後');
    if (state !== token) return;
    const seen = await lookRoom(token, here, walked);
    if (!seen) return;
    const { info, source, text } = seen;
    // 回應回來時人已經不在這間了（例如自己手動跑掉）：這份輸出是別間的，不能記給這間，丟掉、重新規劃
    const now = deps.room();
    if (now && now !== here) { state.phase = 'plan'; return; }
    if (!info.seen) { skipTarget(here, '讀不到房間'); return; }
    record(here, '看房間', `${lookText(info)}（來源 ${source}）`);
    if (deps.markOutdoor) Promise.resolve().then(() => deps.markOutdoor(here, text)).catch(() => {}); // 戶外／室內是附帶紀錄，存不進去不影響巡怪
    if (state.scholar) {
      // 找書生：只看描述，不 finger、不打、不撿
      learnExits(here, info.exits);
      state.skips = 0;
      if (SCHOLAR_LINE.test(text.normalize('NFKC'))) scholarFound(here, '房間描述有書生');
      else record(here, '找書生', '這間沒有書生');
      doneWith(here, here);
      return;
    }
    await humanHabit(token, here, '到房間後');
    if (state !== token) return;
    const wanted = info.monsters.some(mob => token.mobs.includes(mob.full));
    state.stats.lookedCount += 1;
    if (wanted) state.stats.mobRooms += 1;
    learnExits(here, info.exits);
    await learnPlaces(token, here, info);
    if (state !== token) return;
    if (token.scan) {
      try { await deps.markVisited?.(here, 'seen'); } catch { /* 存不進去只是下次還會再走一次 */ }
      if (state !== token) return;
      state.skips = 0;
      doneWith(here, here);
      return;
    }
    if (!wanted) { state.skips = 0; doneWith(here, here); return; }
    const npcs = await deps.npcs();
    if (state !== token) return;
    const unknown = [...new Set(info.people.map(person => person.id))].filter(id => !npcs.has(id.toLowerCase()));
    for (const id of unknown) {
      // ID 會被放進 finger 指令：不是普通英數的（可能夾帶指令）不送，直接當玩家
      const kind = SAFE_ID.test(id) ? Parse.parseFinger(await askHuman(token, `finger ${id}`, 'finger')) : 'player';
      if (state !== token) return;
      if (kind === 'npc') {
        await deps.learnNpc(id);
        if (state !== token) return;
        continue;
      }
      // 玩家，或 finger 沒回應、讀不懂（一律當玩家）
      state.skipped.push({ key: here, why: `有別人 ${id}` });
      record(here, '略過', '有別人');
      doneWith(here);
      return;
    }
    state.skips = 0;
    // 書生助手正在處理書生：不開打，回規劃、等 tick 的暫停（scholarHoldTick）放行後再從頭看這間
    if (scholarBusyInHunt()) { state.phase = 'plan'; return; }
    if (state.settings.fightMode === 'assist') { assistStart(here, info); return; }
    state.inRoom = true;
    await fightRoom(token, here, info);
    if (state === token) state.inRoom = false;
  }

  // ---- 只下 fight 模式（fightMode 為 assist）----
  // 戰鬥、補氣、撿屍都由玩家自己的觸發規則處理，這裡只：到房間有勾選的怪就送一次 fight，之後被動看遊戲輸出——
  // 看到 i 的輸出且負重超標就去整理；看到 l 的輸出沒怪了就換格、還有怪而且沒人在戰鬥中就再送一次 fight。逾時沒看到 l 就自己送一次
  // 只下 fight 模式要等的「死了」：結束字扣掉代表昏迷的（昏迷不算死，你的觸發會去補刀）
  const deathWords = () => {
    const knockout = splitIds(state.settings.knockoutKeywords);
    return splitIds(state.settings.endKeywords).filter(word => !knockout.includes(word));
  };
  function assistStart(here, info) {
    state.assist = { here, buffer: '', quietTicks: 0, waited: 0, asking: false, stuck: 0, count: Infinity, silent: 0, sent: false, dead: false, tail: '', loadTail: '' };
    state.phase = 'assist';
    assistJudge(info, true);
  }
  // 依一份 l 的內容決定下一步（輪到第一次、被動看到、逾時自己看都用這個）。fresh＝第一次看到、或逾時自己看的：
  // 這種情況不再等昏迷的怪（沒有人在補刀就不會有下一份 l，等下去會卡到逾時）
  function assistJudge(info, fresh = false) {
    const a = state.assist;
    if (a.reacting) return; // 已經決定要開打、正在等反應時間
    const picked = info.monsters.filter(mob => state.mobs.includes(mob.full));
    const mine = picked.filter(mob => mob.state !== KNOCKED_OUT);
    // 診斷：每次決定都印一行，使用者回報「怪還沒死就下 fight」時看這行就知道當時看到什麼、為什麼送
    const trace = action => record(a.here, '只下fight', `${fresh ? '剛到房間或逾時自己看' : '被動看到'}：${lookText(info)} → ${action}`) || console.log('[catworld] 只下 fight：', a.here, `看到 ${picked.length} 隻、昏迷 ${picked.length - mine.length}、戰鬥中 ${mine.filter(awake).length}`, fresh ? '〔剛到房間或逾時自己看的 l〕' : '〔被動看到的 l〕', '→', action);
    const leave = why => {
      state.assist = null;
      if (why) { state.skipped.push({ key: a.here, why }); record(a.here, '略過', why); }
      doneWith(a.here, why ? undefined : a.here);
    };
    // 下過 fight 之後要看到死亡的字才再對下一隻下（只靠 l 的狀態判斷，怪沒標 <戰鬥中>、或在逃時，會變成第一隻還沒死就打第二隻）；剛到房間、逾時自己看的不等（沒有死亡的字可等）
    if (a.sent && !a.dead && !fresh && picked.length) { trace('等死亡的字'); return; }
    // 勾選的怪有昏迷但還沒死的：玩家的觸發規則會去補刀（k），這時對別隻下 fight 會變成第一隻還沒死就打第二隻，先等它死了
    if (picked.length > mine.length && !fresh) { a.waited = 0; trace('等昏迷的怪死掉'); return; }
    if (!mine.length) { trace('沒有可打的怪，換格'); leave(); return; }
    a.waited = 0;
    if (mine.some(awake)) { trace('有怪在戰鬥中，繼續等'); return; } // 在打，繼續等（戰鬥中不休息）
    // 自己回：每次要下 fight 之前（剛打死一隻、或剛到房間）先看氣，低於休息線就先休息等回氣，回到繼續線才下 fight
    if (state.settings.healMode === 'rest') {
      const percent = deps.kee();
      if (Number.isFinite(percent)) restStep(percent);
      if (state.resting) { a.restWait = true; trace(`氣 ${Math.round(percent)}% 低於 ${state.settings.restBelow}%，先休息等回到 ${state.settings.restResume}%`); return; }
    }
    a.stuck = mine.length < a.count ? 0 : a.stuck + 1;
    a.count = mine.length;
    if (a.stuck >= MAX_STUCK) { trace('怪數一直沒減少，略過這間'); leave('打不動'); return; }
    const target = mine.find(mob => SAFE_ID.test(mob.id));
    if (!target) { leave('怪的 ID 不能用'); return; }
    if (spawnPause()) { trace('重生前停打'); return; }
    useMobCommands(target);
    trace(`送 ${aimText(fightCmd(), target)}`);
    const token = state;
    const send = async () => {
      if (state === token && state.statusHold) { setTimeout(send, TICK_MS); return; } // 狀態暫停中：等解除再下 fight
      if (state !== token || state.assist !== a || state.retreat || state.retreatPending) return;
      if (state.settings.buffRules && !(await prepareBuffs(token, a.here, info))) return;
      a.reacting = false;
      if (state.assist !== a || state.retreat || state.retreatPending) return;
      a.sent = true;
      a.target = target;
      a.dead = false;
      a.tail = '';
      if (!deps.send(aim(fightCmd(), target))) finish('指令送不出去，已停止', { alert: true });
    };
    const ms = reactMs();
    a.reacting = true;
    if (ms > 0) setTimeout(send, ms); else send();
  }
  // 玩家的觸發送了 i 而且負重超標：結束這間的等待，下一次規劃時走既有的負重檢查與整理
  function assistOverweight(load) {
    if (load === null || !(state.settings.loadMaxPercent > 0) || load < state.settings.loadMaxPercent) return false;
    console.log(`[catworld] 只下 fight：看到 i 的載重 ${load}%，達到 ${state.settings.loadMaxPercent}%，結束這間的等待去整理`);
    state.load = load;
    state.assist = null;
    state.loadDue = true;
    state.phase = 'plan';
    deps.notify();
    return true;
  }
  function assistTick() {
    const a = state.assist;
    if (state.retreat || state.retreatPending) { state.assist = null; state.phase = 'plan'; return; } // 要撤退（含正在讀格子）：不再等這間
    if (a.asking || a.reacting) return;
    const room = deps.room();
    if (room && room !== a.here) { state.assist = null; state.phase = 'plan'; return; } // 人已經不在這間（手動走掉了）：重新規劃
    if (a.restWait) return; // 休息中：回氣的判斷在 vitals（每秒），等回到繼續線才再看一次房間
    a.waited += 1;
    if (a.buffer) {
      a.quietTicks += 1;
      if (a.quietTicks >= ASSIST_QUIET_TICKS) {
        const text = a.buffer;
        a.buffer = '';
        a.quietTicks = 0;
        if (assistOverweight(Parse.parseLoad(text))) return;
        const info = Parse.parseLook(text);
        if (info.exits.length) { assistJudge(info); return; }
      }
    }
    if (a.waited >= state.settings.fightTimeoutSec * TICKS_PER_SEC) assistCheck(a);
  }
  // 等太久沒看到 l：自己送一次 l（期間不收被動輸出，免得同一份處理兩次）
  function assistCheck(a) {
    const token = state;
    a.asking = true;
    deps.ask('l', 'look').then(text => {
      if (state !== token || state.assist !== a) return;
      a.asking = false;
      a.waited = 0;
      a.buffer = '';
      const info = Parse.parseLook(text);
      if (!info.seen) {
        if ((a.silent += 1) >= MAX_STUCK) { state.assist = null; skipTarget(a.here, '讀不到房間'); }
        return;
      }
      assistJudge(info, true);
    }).catch(() => { if (state === token) finish('看房間時出錯，已停止', { alert: true }); });
  }

  // 整間都打昏了再補刀（finishAfterAll）生效：要補刀開著、開打指令不是打全體
  const finishAfterAll = () => state.settings.finishAfterAll === 'on' && state.settings.finishKnockedOut === 'on' && state.settings.fightAll !== 'on';

  // 被圍攻＝l 看到醒著、標 <戰鬥中> 的怪（反擊開著時有沒有勾選都算，關著只算勾選的）：不對牠們送 fight／kill，由 siegeWait 等牠們倒下
  // 在打你的怪：<戰鬥中>、<忙碌中>。但特攻回過「只能在戰鬥中使用」或剛投降（state.calmAt，之後聽到「想殺死你」或自己開打就清掉）時，
  // <忙碌中> 只是被定住、沒在打你（使用者貼的真實輸出：投降解毒後 l 有一隻 <忙碌中>，pss 回只能在戰鬥中使用），當成沒在打的怪
  const fighting = mob => awake(mob) && !(state.calmAt != null && mob.state === '忙碌中');
  // 連開開過的怪（state.chainOpened 記順位）還沒昏就算在打你，不靠 l 有沒有標 <戰鬥中>；全部打昏時清掉（補刀後順位會變）
const besiegers = (info, token) => info.monsters.filter(mob => (fighting(mob) && (state.settings.counterAttack === 'on' || token.mobs.includes(mob.full))) || (mob.state !== KNOCKED_OUT && state.chainOpened?.has(mob.position)));

  // 這間要打的怪（不含被圍攻的）：勾選的 → 昏迷沒打死的（補刀開著時；
  // 這間打過、或打過你的同名怪（l 看過 <戰鬥中>、或這間聽到「看起來X想殺死你」的 X 同名）：被打昏的不一定是你正在打的那隻，自動戰鬥會一起打所有打你的怪，
  // 打你到被打昏之間 l 可能一次都沒看到 <戰鬥中>；剛到就昏迷、也沒聽到有誰打你的不算，可能是別人打的）。
  // 昏迷的用「補刀用的指令」補刀。圍攻處理完（finishFirst）先補刀、再打勾選但沒在打你的怪
  const roomTargets = (info, token, seen, finishFirst = false) => {
    const s = state.settings;
    const picked = info.monsters.filter(mob => mob.state !== KNOCKED_OUT && !fighting(mob) && token.mobs.includes(mob.full));
    const out = s.finishKnockedOut === 'on' ? info.monsters.filter(mob => mob.state === KNOCKED_OUT && (seen.has(mob.full) || state.attackers.has(shortName(mob)))) : [];
    return finishFirst && !finishAfterAll() ? [...out, ...picked] : [...picked, ...out]; // 整間都打昏了再補刀開著：圍攻之後也先打醒著要打的
  };

  // 把房間裡要打的怪（roomTargets）一隻一隻打完：開打（被拒就 kill；昏迷的直接補刀）→ 倒下就記一份撿屍。
  // 被圍攻（besiegers）時先不開打、不補刀：siegeWait 只放特攻、等牠們倒下，l 看不到醒著在打你的了才補刀，補完、撿完才打勾選但沒在打你的怪。
  // 打你的怪可能比打倒的多（「看起來X想殺死你」的次數 state.hostile 比倒下的次數多）時，撿屍要等 l 看到房間裡沒有 <戰鬥中> 的怪才送
  // （還在打時遊戲回「你還在戰鬥中」、edf 回「戰鬥中不能練內功」，使用者貼的真實輸出），倒下幾隻就送幾次；其他時候照舊打完就撿。
  // 還有下一隻要打、或可能還有別隻在打你，才 l 重數（位置會變）；否則不重數、直接換下一間。
  // 重數時連續 MAX_STUCK 次數量沒減少就略過這間（只有一隻時不會重數，所以不會判成打不動，下一輪再來）。
  // counter 為真＝被主動攻擊、不是目標房間（counterAttack 呼叫）：打完回到原本的路線，不算處理這間、不略過
  async function fightRoom(token, here, first, { counter = false } = {}) {
    const epoch = state.statusAbandons; // 狀態暫停期間人換了房間就不再動這一間（holdGate）
    let info = first;
    let stuck = 0;
    let recounts = 0;
    let stale = 0; // 連續幾次遊戲回「你想攻擊誰」
    let loot = 0; // 倒下了、還沒撿屍的隻數
    let downs = 0; // 這間倒下（打倒與補刀）的次數，和 state.hostile 比
    let lastLoot = { done: true }; // 最近一次撿屍的送出旗標
    let looted = 0; // 這間送出、沒被拒的撿屍次數
    let lootRetries = 0;
    let lootChain = Promise.resolve(); // 撿屍指令一段一段送的進度（sendLoot）
    let lootSending = false;
    let allLeft = null; // 打全體：上一次開打時還沒昏的怪數（沒減少就算一次打不動，下一次改用怪不想打時用的指令）
    let allTries = 0;
    let allFinishes = 0; // 打全體：連續送了幾次「補刀用的指令 *」還有怪躺著
    const corpsesAtStart = first.corpses ?? 0;
    state.lootRefused = 0;
    state.buried = 0;
    // 這間打過的怪：只認自己開打過的（target）；打過你的另外看 state.attackers（「看起來X想殺死你」，或戰鬥訊息同一行有「你」和牠的名字，見 onText 的 watchMobs）。
    // l 看到 <戰鬥中> 不算：可能是在打別人，別人打昏的怪會被搶補刀（使用者回報的真實情況：剛到時那位玩家還沒列在 l 裡）；
    // 「想殺死你」可能在按開始之前就印了（手動 ride 進來被打），所以還要靠戰鬥訊息認出在打你的
    const seen = new Set();
    state.watchMobs = new Set(info.monsters.filter(awake).map(shortName).filter(Boolean));
    let sieged = false; // 這間被圍攻過：之後先補刀、再打勾選的
    let siegeOpen = false; // 正在圍攻中（記過「被圍攻」、還沒記「全部打昏」）
    state.chainOpened = null;
    // 離開這間：why 是略過的原因（反擊時只記一行、不略過）
    const leave = why => {
      if (state.statusAbandons !== epoch) return;
      if (counter) {
        record(here, '反擊', why ? `不再打：${why}` : '打完了，照原本的路線');
        state.attacked = null;
        state.phase = 'plan';
        deps.notify();
        return;
      }
      if (why) { state.skipped.push({ key: here, why }); record(here, '略過', why); doneWith(here); } else doneWith(here, here);
    };
    // 撿屍：送 loot 次，回傳的旗標在最後一段真的送出時變成 true。
    // 指令用 ; 拆開一段一段送，每段之前等角色不忙碌（朋友回報的真實輸出：er;gc 的 er 運氣讓角色忙碌，緊接著的 gc 回「你上一個動作還沒有完成！」）
    const sendLoot = () => {
      if (!loot) return lastLoot; // 沒有要撿的：不換掉前一次的旗標，離開前才等得到它送完
      const command = state.settings.afterKillCommand;
      const sent = { done: !command };
      lastLoot = sent;
      if (command) {
        // 有 @（@等待、@巨集）的整串交給巨集執行器照舊送：拆開送 @等待 就不會擋住後面那段
        const parts = command.includes('@') ? [command] : command.split(';').map(part => part.trim()).filter(Boolean);
        const all = Array.from({ length: loot }, () => parts).flat();
        // 前一次還沒送完才等它；不忙時第一段當下就送（async 函式在第一個 await 之前是同步的），順序才不會落在接著送的習慣指令後面
        const previous = lootSending ? lootChain : null;
        lootSending = true;
        lootChain = (async () => {
          if (previous) await previous;
          for (const [i, part] of all.entries()) {
            // 整間都打昏了再補刀：同一個指令連送（gc;gc;gc）不另外等，前一段不一樣（例如 edf 運氣會讓角色忙碌）才等忙碌亮起來
            if (i > 0 && !(finishAfterAll() && part === all[i - 1])) for (let t = 0; t < LOOT_PART_TICKS; t += 1) { await sleepTick(); if (state !== token) return; }
            if (deps.busy?.() && !(await notBusy(token, undefined, `撿屍 ${part} 前等不忙碌`))) return;
            if (i === all.length - 1) { if (!deps.send(part, () => { sent.done = true; })) sent.done = true; break; }
            await new Promise(resolve => { if (!deps.send(part, resolve)) resolve(); });
            if (state !== token) return;
          }
        })().finally(() => { if (lootChain === chain) lootSending = false; });
        const chain = lootChain;
      }
      sent.any = !!command && loot > 0;
      looted += loot;
      loot = 0;
      return sent;
    };
    // 重新 l 一次：讀不到房間就略過這間，回 null
    const takeLook = text => {
      const again = Parse.parseLook(text);
      state.readTick = state.ticks;
      state.attacked = null; // 這份 l 已經看過誰在打你
      if (!again.seen) { if (counter) leave('讀不到房間'); else skipTarget(here, '讀不到房間'); return null; }
      again.monsters.filter(awake).map(shortName).filter(Boolean).forEach(name => state.watchMobs?.add(name));
      return again;
    };
    const lookAgain = async () => {
      if (!(await holdGate(token, epoch))) return null;
      const text = await deps.ask('l', 'look');
      return state === token ? takeLook(text) : null;
    };
    // 撿屍送完再離開：等指令（或巨集）送完；好幾隻打你的房間再等一下遊戲的回應。被拒（還在打）回 false，由呼叫端重看房間再撿
    const lootSettled = async () => {
      const sent = lastLoot;
      let waited = 0;
      for (; !(sent.done && !deps.macroRunning()) && waited < CORPSE_WAIT_TICKS; waited += 1) {
        await sleepTick();
        if (state !== token) return null;
      }
      recordWait(waited * TICK_MS, '等撿屍指令送完');
      if (sent.any && state.hostile > 1) {
        for (let i = 0; i < LOOT_REPLY_TICKS; i += 1) {
          await sleepTick();
          if (state !== token) return null;
        }
        recordWait(LOOT_REPLY_TICKS * TICK_MS, '好幾隻打你，看撿屍會不會被拒');
      }
      return !state.lootRefused || lootRetries >= MAX_STUCK;
    };
    // 放棄這間（打不動、補刀打不死…）：先把攢著的屍體撿完再走（撿屍要等這間都死了才送，放棄時可能攢了好幾具）
    // 每隻打死後送的指令：撿屍送完才送，一段一段送（每段之前等不忙碌）；送完等遊戲回應，再等觸發規則與巨集都送完（每秒的補氣也在這段時間看過），才回去打下一隻
    const afterEachKill = async () => {
      const command = state.settings.perKillCommand;
      record(here, '每隻打死後', command);
      await lootChain;
      if (state !== token) return false;
      const parts = command.includes('@') ? [command] : command.split(';').map(part => part.trim()).filter(Boolean);
      for (const [i, part] of parts.entries()) {
        if (i > 0) for (let t = 0; t < LOOT_PART_TICKS; t += 1) { await sleepTick(); if (state !== token) return false; }
        if (deps.busy?.() && !(await notBusy(token))) return false;
        await new Promise(resolve => { if (!deps.send(part, resolve)) resolve(); });
        if (state !== token) return false;
      }
      let settled = 0;
      for (; settled < PER_KILL_SETTLE_TICKS || deps.triggerBusy?.() || deps.macroRunning(); settled += 1) {
        await sleepTick();
        if (state !== token) return false;
      }
      recordWait(settled * TICK_MS, '每隻打死後的指令送完，等遊戲回應和觸發');
      return true;
    };
    const giveUp = async why => {
      sendLoot();
      if ((await lootSettled()) === null) return;
      leave(why);
    };
    room: for (;;) {
      // 被拒的撿屍還回來，最多還到剛看的房間裡還躺著的屍體數（被拒的屍體一定還在；「你上一個動作還沒有完成」是通用的忙碌回覆，
      // 撿屍指令前面的 er 運氣時別的指令也會收到，gc 其實撿到了——朋友回報的真實 log：之後多送一次 er;gc 回「你找不到 corpse 這樣東西」）。
      // 房間裡比進來時多出來的屍體＝這間打倒的（倒下時不一定在打它，例如自動戰鬥打死的別隻），沒撿的補上
      if (state.lootRefused) {
        // 上限只看還躺著的屍體，不加埋掉的：埋掉的已經撿過，加回來會讓手動指令的忙碌回覆又多送一次撿屍（使用者的真實 log：gc 埋完屍體後 ca 回「你上一個動作還沒有完成！」）
        const back = Math.min(state.lootRefused, Math.max(0, (info.corpses ?? 0) - corpsesAtStart - loot));
        if (back) { record(here, '撿屍被拒', `${back} 次，等打完再撿`); loot += back; looted -= back; }
        state.lootRefused = 0;
      }
      const owed = (info.corpses ?? 0) + state.buried - corpsesAtStart - looted - loot;
      if (owed > 0) loot += owed;
      // 撿屍時機是「整間打完才撿」（預設）時等這間要打的都死了才一起撿（沒有目標時、最後一隻打完、離開前），打全體一律這樣；「撿屍的指令」照屍體數送
      const attackers = besiegers(info, token);
      if (attackers.length) {
        sieged = true;
        if (!siegeOpen) { siegeOpen = true; record(here, '被圍攻', `${attackers.map(mob => mob.name).join('、')}，等全部打昏`); }
        if (state.retreat || state.retreatPending) { sendLoot(); state.phase = 'plan'; deps.notify(); return; }
        if (spawnPause()) { sendLoot(); return; }
        if (!(await holdGate(token, epoch))) return;
        const text = await siegeWait(token, attackers);
        if (state !== token || text === 'stopped') return;
        info = text ? takeLook(text) : await lookAgain();
        if (!info) return;
        continue;
      }
      const mine = roomTargets(info, token, seen, sieged);
      if (siegeOpen) {
        siegeOpen = false;
        state.chainOpened = null;
        downs = Math.max(downs, state.hostile); // 圍攻裡倒下的沒經過 fightOne、沒算進 downs：l 已經看不到醒著在打你的，聽到的「想殺死你」都算處理掉了
        if (mine.some(mob => mob.state === KNOCKED_OUT)) record(here, '全部打昏', '開始補刀');
      }
      if (!mine.length) {
        sendLoot();
        const settled = await lootSettled();
        if (settled === null) return;
        if (!settled) { lootRetries += 1; info = await lookAgain(); if (!info) return; continue; }
        leave();
        return;
      }
      // ID 會被放進 fight 指令，和 finger 一樣只收普通英數
      const target = mine.find(mob => SAFE_ID.test(mob.id));
      if (!target) { await giveUp('怪的 ID 不能用'); return; }
      if (state.retreat || state.retreatPending) { sendLoot(); state.phase = 'plan'; deps.notify(); return; } // 要撤退（含正在讀格子）：不打下一隻，這間留著不算處理過
      if (spawnPause()) { sendLoot(); return; }
      // 房間裡有怪在 <戰鬥中>（正在打你）時不能原地休息：氣回不來、只會一直被打；先打，戰鬥中的危險線照樣擋。沒人在打了才休息。
      // 下一隻要補刀（剩下的都昏了，例如被打時自動戰鬥把牠打昏）也先補完再休息：等回氣的期間牠會醒過來（使用者要求）
      if (!info.monsters.some(fighting) && target.state !== KNOCKED_OUT) {
        const gate = await restGate(token, sendLoot); // 真的要休息時先撿：休息可能很久，屍體會不見
        if (!gate) return;
        if (gate === 'attacked') { record(here, '重數', '休息、開打前聽到有怪打你，先看房間'); info = await lookAgain(); if (!info) return; continue; }
      }
      if (!(await reactWait(token))) return;
      if (!(await notBusy(token, epoch))) return;
      // 撿屍指令還沒送完（一段一段等不忙碌）就先不打，免得 fight 夾在 er 和 gc 中間、gc 變成戰鬥中被拒
      await lootChain;
      if (state !== token) return;
      if (state.settings.buffRules && target.state !== KNOCKED_OUT && !(await prepareBuffs(token, here, info))) return;
      // 看完房間之後有東西離開或走進來（同一份輸出裡、或等反應時間的期間）、或停下來休息過：順位已經不準，先重看一次再下 fight／kill（最多連續 MAX_STUCK 次）
      const rested = state.restedTick >= state.readTick;
      const arrived = info.arrived || state.arrivedTick >= state.readTick;
      if ((info.moved || state.leftTick >= state.readTick || arrived || rested || state.attacked) && recounts < MAX_STUCK) {
        recounts += 1;
        record(here, '重數', state.attacked ? '看完房間後聽到有怪打你，先看房間' : rested ? '休息過，順位可能變了' : arrived ? '有東西走進來，順位可能變了' : '有東西離開房間，順位可能變了');
        info = await lookAgain();
        if (!info) return;
        continue;
      }
      recounts = 0;
      seen.add(target.full);
      const knocked = target.state === KNOCKED_OUT;
      // 打全體：開打指令一次打整間（不接順位），等每一隻都倒下；全部昏了送一次「補刀用的指令 *」，全死了才撿屍（迴圈開頭照屍體數撿）
      if (state.settings.fightAll === 'on') {
        const up = mine.filter(mob => mob.state !== KNOCKED_OUT);
        const down = mine.filter(mob => mob.state === KNOCKED_OUT);
        const progress = info.monsters.filter(mob => mob.state !== KNOCKED_OUT).length;
        if (knocked && (allFinishes += 1) > MAX_STUCK) { await giveUp('補刀打不死'); return; }
        if (!knocked) {
          allFinishes = 0;
          if (allLeft === null || progress < allLeft) allTries = 0;
          else if ((allTries += 1) >= MAX_STUCK) { await giveUp('打不動'); return; }
          allLeft = progress;
        }
        mine.forEach(mob => seen.add(mob.full));
        record(here, knocked ? '補刀' : counter ? '反擊' : '開打', `全體 ${knocked ? down.length : up.length} 隻`);
        if (!(await holdGate(token, epoch))) return;
        useMobCommands((knocked ? down : up)[0]);
        const text = await siegeWait(token, knocked ? down : up, knocked ? { finishing: true, need: down.length } : { opener: allTries > 0 || up.some(mob => deps.noFight?.(mob.full)) ? killCmd() : fightCmd() });
        if (state !== token || text === 'stopped') return;
        if (knocked) { downs = Math.max(downs, state.hostile); if (state.settings.loadMaxPercent > 0) state.loadFought = true; }
        info = text ? takeLook(text) : await lookAgain();
        if (!info) return;
        continue;
      }
      // 連開：這間醒著要打的（至少 2 隻）都對到寫了「連開」的那一行，就一隻一隻開打，定到或連擊放出來就開下一隻，全部開完交給被圍攻的流程等都昏了再補刀
      const up = mine.filter(mob => mob.state !== KNOCKED_OUT);
      const chainRule = mob => mobCommandsFor(mobRules(), mob.full)?.chain;
      if (!knocked && !counter && state.settings.finishKnockedOut === 'on' && up.length >= 2 && up.every(mob => chainRule(mob) && SAFE_ID.test(mob.id) && !deps.noFight?.(mob.full))) {
        up.forEach(mob => seen.add(mob.full));
        state.chainOpened = new Set();
        for (const [index, mob] of up.entries()) {
          if (index && (state.leftTick >= state.readTick || state.arrivedTick >= state.readTick)) { record(here, '連開', '有東西進出，順位可能變了，不再開下一隻'); break; }
          if (!(await holdGate(token, epoch))) return;
          if (index && !state.chainOpened) break; // 等狀態的期間投降了（或有怪死了）：不再開下一隻，重看房間
          record(here, '開打', `${mob.full}（連開 第 ${index + 1}／${up.length} 隻）`);
          state.chainOpened.add(mob.position);
          state.chainStep = null;
          const text = await siegeWait(token, up.slice(0, index + 1), { chain: { mob, last: index === up.length - 1, words: chainWordsFor(mobCommandsFor(mobRules(), mob.full)) } });
          if (state !== token || text === 'stopped') return;
          // 不是定到／連擊放出來結束的（順位沒有東西、有一隻倒下或死了、投降、逾時看房間）：順位可能已經變了，不再開下一隻，重看房間；
          // 這次開打沒打到的不算在打你，其他開過的交給 l 的 <戰鬥中> 判斷
          if (state.chainStep !== 'ready') { if (state.chainStep === 'miss' || index < up.length - 1) state.chainOpened = null; break; }
        }
        info = await lookAgain();
        if (!info) return;
        continue;
      }
      record(here, counter ? '反擊' : '開打', `${target.full}${knocked ? '（補刀）' : ''}`);
      // calm：補刀時剛看的 l 沒有 <戰鬥中>（沒有醒著在打你的），氣低於危險線也先補完（見 fightOne）
      if (!(await holdGate(token, epoch))) return;
      let outcome = await fightOne(token, target, knocked ? { finishing: true, calm: !info.monsters.some(fighting) } : {});
      if (state !== token || outcome === 'stopped') return;
      record(here, '打完', outcome);
      // 那個順位沒有東西（遊戲回「你想攻擊誰」）：馬上重看房間再打；連續 MAX_STUCK 次就略過這間，免得一直來回
      if (outcome === 'missing') {
        stale += 1;
        if (stale >= MAX_STUCK) { await giveUp('打不到（順位對不上）'); return; }
        info = await lookAgain();
        if (!info) return;
        continue;
      }
      stale = 0;
      // 打到的不是這一隻（順位偏了）：那一隻倒下後重看房間再打，不補刀、不撿屍、不算打不動
      if (outcome === 'wrong' || outcome === 'surrendered') {
        info = await lookAgain();
        if (!info) return;
        continue;
      }
      downs += 1;
      // 整間都打昏了再補刀：自己 fight 打昏的先不補，l 重數回外圈；roomTargets 把醒著要打的排在昏迷的前面，下一隻是醒著的，都昏了才挑到昏迷的走補刀
      if (outcome === 'knockedOut' && !knocked && finishAfterAll()) {
        record(here, '先不補刀', `打昏 ${target.full}，這間要打的都昏了再補`);
        info = await lookAgain();
        if (!info) return;
        continue;
      }
      let downed = target;
      // 自己開打的這隻昏了、但聽到的「想殺死你」比倒下的多：l 確認還有醒著的在打你，就不補刀，改走圍攻的流程；
      // 沒有就用這份新 l 的順位補刀（打的途中有東西離開，順位可能變了），找不到昏迷的就回外圈重新挑
      if (outcome === 'knockedOut' && state.settings.finishKnockedOut === 'on' && (state.hostile > downs || state.attacked)) {
        info = await lookAgain();
        if (!info) return;
        if (besiegers(info, token).length) continue;
        downed = info.monsters.find(mob => mob.state === KNOCKED_OUT && mob.full === target.full && SAFE_ID.test(mob.id));
        if (!downed) continue;
      }
      // 打到昏迷（不是死）：補一個 kill 確實打死，出現死亡的字才算數；然後才撿屍
      // 補刀時醒過來又被打昏（fightOne 回 knockedOut）就再補一次
      while (outcome === 'knockedOut' && state.settings.finishKnockedOut === 'on') {
        // 打的途中有東西離開或走進來：順位已經變了（朋友貼的真實輸出：f 2 途中「雪鼠往北離開。」，補刀 k 2 殺到醒著的另一隻），
        // 先重看房間，用新的順位補第一隻昏迷的同種怪；沒看到昏迷的就回外圈重新挑
        if (state.leftTick >= state.readTick || state.arrivedTick >= state.readTick) {
          record(here, '重數', '打的途中有東西進出，補刀前重看順位');
          info = await lookAgain();
          if (!info) return;
          if (besiegers(info, token).length) continue room; // 看的時候又有醒著在打你的：回圍攻的流程
          downed = info.monsters.find(mob => mob.state === KNOCKED_OUT && mob.full === target.full && SAFE_ID.test(mob.id));
          if (!downed) continue room;
        }
        // 打這一隻時聽到的「想殺死你」比倒下的多，就是還有別隻在打你，不算 calm
        if (!(await holdGate(token, epoch))) return;
        outcome = await fightOne(token, downed, { finishing: true, calm: !info.monsters.some(fighting) && state.hostile <= downs && !state.attacked });
        if (state !== token || outcome === 'stopped') return;
        // 補刀沒打到（順位上沒有東西、數到屍體、打到別隻）：怪還昏迷著，重看房間，回到外圈用新的順位補刀；不算倒下、不撿屍
        // （只跳出這個 while 會接著算一次撿屍，最後一隻時還會直接離開、把昏迷的留在原地）
        if (outcome === 'missing' || outcome === 'wrong') {
          info = await lookAgain();
          if (!info) return;
          continue room;
        }
        downs += 1;
      }
      if (!(await notBusy(token, epoch, '怪倒下後等不忙碌'))) return;
      loot += 1;
      if (state.settings.loadMaxPercent > 0) state.loadFought = true;
      // 聽到的「想殺死你」比倒下的多（或有別的名字打你）＝可能還有別隻在打你：先 l 看，沒有 <戰鬥中> 的才撿屍；否則照舊馬上撿屍
      const attackedStill = state.hostile > downs || !!state.attacked;
      // 撿屍時機選「每隻打死就撿」就馬上撿；有「每隻打死後送的指令」就送完、等觸發做完才打下一隻。還有別的怪在打你時都先不做（戰鬥中撿屍、回內力會被拒）
      if (!attackedStill) {
        if (state.settings.lootTiming === 'each') sendLoot();
        if (state.settings.perKillCommand && !(await afterEachKill())) return;
      }
      if (mine.length <= 1 && !attackedStill) {
        sendLoot();
        // 不重數就離開：撿屍指令（或巨集）還在排隊時先等它送完，不然這一輪剛好結束時會被一起丟掉；習慣指令排在撿屍全部送完之後
        await humanPause(here, '打完一隻後');
        if (state !== token) return;
        const settled = await lootSettled();
        if (settled === null) return;
        await humanHabit(token, here, '打完一隻後');
        if (state !== token) return;
        if (!settled) { lootRetries += 1; info = await lookAgain(); if (!info) return; continue; }
        if (!counter) record(here, '打完這間', '最後一隻，不重數');
        leave();
        return;
      }
      await humanPause(here, '打完一隻後');
      if (state !== token) return;
      if (!attackedStill) { await humanHabit(token, here, '打完一隻後', { mergeLook: true }); if (state !== token) return; }
      const before = mine.length;
      info = await lookAgain();
      if (!info) return;
      const left = roomTargets(info, token, seen, sieged).length;
      stuck = left < before ? 0 : stuck + 1;
      if (stuck >= MAX_STUCK) { await giveUp('打不動'); return; }
      record(here, '重數', lookText(info));
    }
  }

  // 被怪主動攻擊（state.attacked，onText 記的）：停下來 l，有 <戰鬥中> 的怪就照 fightRoom 的圍攻流程等牠們倒下、補刀、撿屍（有沒有勾選都算）；
  // 沒有戰鬥中的怪（例如攻擊的是別人、或已經跑掉）就照原本的路線，這間有勾選的怪、又不是目標，照路過的規則加進目標
  async function counterAttack(token, here) {
    record(here, '被攻擊', state.attacked);
    state.attacked = null;
    state.phase = 'counter';
    state.counterRoom = here;
    state.walkedTo = null;
    deps.notify();
    const info = Parse.parseLook(await askHuman(token, 'l', 'look'));
    if (state !== token) return;
    state.readTick = state.ticks;
    const now = deps.room();
    if (now && now !== here) { state.phase = 'plan'; return; } // 人已經不在這間（被打跑、或手動走掉）：重新規劃
    if (info.monsters.some(fighting)) {
      state.inRoom = true;
      await fightRoom(token, here, info, { counter: true });
      if (state === token) state.inRoom = false;
      return;
    }
    record(here, '反擊', 'l 沒看到戰鬥中的怪，照原本的路線');
    if (info.exits.length && wantsPassCheck(here) && info.monsters.some(mob => token.mobs.includes(mob.full) && mob.state !== KNOCKED_OUT)) {
      state.targets.add(here);
      state.allTargets.add(here);
      record(here, '路過', '看到勾選的怪，加進目標');
    }
    state.attacked = null;
    state.phase = 'plan';
    deps.notify();
  }

  const sleepTick = () => new Promise(resolve => setTimeout(resolve, TICK_MS));
  // 狀態暫停（state.statusHold）中就等到解除；停了或換了一次回 false，人換了房間（暫停期間 statusAbandons 變了，epoch 是呼叫端開始時的值）這一間作廢也回 false
  async function holdGate(token, epoch = state.statusAbandons) {
    // 開打、補刀、重看之前先看一次狀態欄：每秒一次的檢查（statusStep）可能還沒輪到，兩隻之間太快就會先打下一隻
    if (state.inRoom && !state.fight) statusAtDecision();
    while (state.statusHold) {
      await sleepTick();
      if (state !== token) return false;
    }
    return state.statusAbandons === epoch;
  }
  // 角色忙碌（狀態欄「忙碌」或忙碌冷卻條在跑）就等到不忙；巡怪停了或換了一次回 false
  // why：有填就把等了多久記進巡怪紀錄（沒等就不記）
  async function notBusy(token, epoch, why) {
    if (!(await holdGate(token, epoch))) return false;
    let ticks = 0;
    while (deps.busy?.()) {
      await sleepTick();
      ticks += 1;
      if (state !== token) return false;
    }
    if (why) recordWait(ticks * TICK_MS, why);
    return true;
  }

  // 戰前才讀 stat、補加強技能；送出佇列也要再確認，避免排隊期間被怪攻擊後仍施放。
  async function prepareBuffs(token, here, info) {
    const rules = parseBuffRules(state.settings.buffRules).rules;
    if (!rules.length || info.monsters.some(fighting)) return state === token;
    const hostile = state.hostile;
    const idle = () => state === token && deps.room() === here && !state.fight && !state.attacked
      && state.hostile === hostile && !state.statusHold && !state.specialPaused
      && !state.retreat && !state.retreatPending && !deps.busy?.() && !/戰鬥中/.test(deps.status?.() ?? '');
    if (!idle()) return state === token;
    const read = async () => {
      const at = deps.now();
      const buffs = Parse.parseBuffs(await deps.ask('stat', 'buffs'));
      if (state === token) state.buffCache = buffs ? { at, buffs } : null;
      return buffs;
    };
    const cache = state.buffCache;
    const elapsed = cache ? (deps.now() - cache.at) / 1000 : 0;
    let buffs = cache?.buffs.map(buff => ({ ...buff, seconds: buff.seconds === null ? null : buff.seconds - elapsed }));
    // 只有每個設定的狀態都有尚未到期的秒數，才沿用這次巡怪讀到的資料。
    const fresh = buffs && elapsed >= 0 && rules.every(rule => buffs.some(buff => rule.names.includes(buff.name)
      && buff.seconds !== null && buff.seconds > state.settings.buffRefreshSec));
    if (!fresh) buffs = await read();
    if (state !== token) return false;
    if (!buffs) { record(here, '戰前加強', '讀不到 stat，這次不施放'); return true; }
    for (const rule of rules) {
      if (!idle()) break;
      const active = buffs.find(buff => rule.names.includes(buff.name));
      if (active && (state.settings.buffRefreshSec === 0 || active.seconds === null || active.seconds > state.settings.buffRefreshSec)) {
        record(here, '戰前加強', `${active.name} ${active.seconds === null ? '有效' : `剩 ${Math.ceil(active.seconds)} 秒`}，不補放`);
        continue;
      }
      let sent = null;
      deps.sendBuff(rule.command, idle, result => { sent = result !== false; });
      while (sent === null && state === token) await sleepTick();
      if (state !== token) return false;
      if (!sent || !idle()) break;
      record(here, '戰前加強', `送 ${rule.command}`);
      buffs = await read();
      if (state !== token) return false;
      if (!buffs) { record(here, '戰前加強', '施放後讀不到 stat，停止這次補放'); break; }
      if (!buffs.some(buff => rule.names.includes(buff.name))) record(here, '戰前加強', `${rule.names.join('、')} 尚未出現，這次不重試`);
    }
    return state === token;
  }

  // 打一隻：送 fight，之後由 onText（拒戰句、結束句）與 fightTick（特攻、補氣、逾時看 l）推進；結束時回 'ended'，被停止回 'stopped'，
  // 打到別隻回 'wrong'，那個順位沒有東西（「你想攻擊誰」）回 'missing'
  // finishing 為真＝補刀：直接送 kill，只認死亡的字（結束字裡扣掉代表昏迷的），不送特攻；結束時回 'ended'、昏迷結束回 'knockedOut'
  // 依怪指定指令：每場開打前 useMobCommands 換成這隻怪那一行（沒有就清掉），開打、kill、特攻先看它
  const mobRules = () => {
    const text = state.settings.mobCommands;
    if (state.mobParsed?.text !== text) state.mobParsed = { text, rules: parseMobCommands(text).rules };
    return state.mobParsed.rules;
  };
  const useMobCommands = mob => {
    const rule = mob ? mobCommandsFor(mobRules(), mob.full) : null;
    state.mobCmds = rule;
    const key = rule ? `${mob.full}|${rule.line}` : null;
    if (rule && state.mobCmdsLogged !== key) record(deps.room() ?? '-', '依怪指令', `${shortName(mob)} 用第 ${rule.line} 行：${[['開打', rule.fight], ['kill', rule.kill], ['特攻', rule.special], ['成功', rule.successWords?.join('、')]].filter(([, command]) => command).map(([name, command]) => `${name} ${command}`).join('；')}`);
    state.mobCmdsLogged = key;
  };
  // 特攻成功的字：那一行的「成功」優先，沒寫用共用欄位；空陣列＝送出去就算放過
  const successWords = rule => rule?.successWords ?? splitWords(state.settings.specialSuccessKeywords);
  // 連開判斷開下一隻的字：連開自己寫的 → 特攻成功的字 → 沒有（undefined：照定到的句子或冷卻條）
  const chainWordsFor = rule => rule?.chainWords ?? (successWords(rule).length ? successWords(rule) : undefined);
  const specialCmd = () => (state.mobCmds?.special === '-' ? '' : state.mobCmds?.special || state.settings.specialCommand);
  const killCmd = () => state.mobCmds?.kill || state.settings.killCommand || 'kill';
  const finishCmd = () => state.settings.finishCommand || 'k';
  // 這一場現在該送的攻擊指令：補刀用補刀的、被拒戰過用怪不想打時的、其他用開打的
  const attackCmd = fight => (fight.finishing ? finishCmd() : fight.killSent ? killCmd() : fightCmd());
  // 用 kill 類指令打的那一場：怪昏倒後遊戲會自己殺下去，不必等昏迷再補刀；開打用的指令就是 kill 類（和另外兩個指令或 k、kill 相同）也一樣
  const isKillCommand = command => [killCmd(), finishCmd(), 'kill', 'k'].map(word => word.toLowerCase()).includes(String(command).toLowerCase());
  const withoutKnockout = (words, knockout) => words.filter(word => !knockout.includes(word));
  const fightCmd = () => state.mobCmds?.fight || state.settings.fightCommand || 'fight';
  // 指令後面接順位：這份 l／抵達描述裡第幾個 ※ 怪物行。不用怪的 ID：遊戲的別名 $1 只帶第一個字，
  // 「f soldier 2」會變成 fight soldier（打到第一隻），ID 有空格的怪也打不到（使用者實測）；順位只有一個字，別名照樣帶得進去
  // 順位預設只數 ※ 怪物行；遊戲回「…的屍體並不是活物」（使用者貼的真實輸出：f 1 打到排在怪前面的屍體）＝這個指令連屍體、物品一起數，
  // 之後這次巡怪這個指令改用 slot（parseLook 算的，房間裡所有東西的第幾個）。別名寫成 fight NPC $1 的不會遇到，照舊只數怪
  const targetOf = (mob, command) => String((state.slotCmds.has(command) ? mob.slot : null) ?? mob.position ?? mob.ref ?? mob.id);
  const aimText = (command, mob) => `${command} ${targetOf(mob, command)}`;
  const aim = (command, mob) => { state.lastAim = command; return aimText(command, mob); };
  // calm 為真＝補刀時房間裡沒有醒著的在打你：自己回模式戰鬥中不看危險線（補完才休息，回家會把昏迷的留在原地），補刀途中有別隻說要殺你（state.attacked，或同名的醒過來：state.hostile 比開始時多了不只 1 次——補的那隻自己會回一次）就照常看
  async function fightOne(token, mob, { finishing = false, calm = false } = {}) {
    if (finishing && !(await finishWait(token))) return 'stopped';
    useMobCommands(mob);
    return new Promise(resolve => {
      const knockout = splitIds(state.settings.knockoutKeywords);
      // 標成不能 fight 的怪（拒戰過自動標、或在選怪清單手動標）直接用怪不想打時用的指令開打，省掉一次被拒
      const noFight = !finishing && Boolean(deps.noFight?.(mob.full));
      const viaKill = finishing || noFight || isKillCommand(fightCmd());
      const endWords = viaKill ? withoutKnockout(splitIds(state.settings.endKeywords), knockout) : splitIds(state.settings.endKeywords);
      // 特攻從開打算起隔一個間隔才送第一次，免得緊跟在 fight 後面被拒戰時得到「你要對誰施展這個招式」
      state.fight = { mob, name: shortName(mob), engaged: false, wrong: false, resolve, finishing, calm, hostileAt: state.hostile, knockout, knockedOut: false, killSent: viaKill, buffer: '', noTarget: false, waited: 0, lastSpecial: state.ticks, checking: false, silentChecks: 0, endWords, reKills: 0 };
      deps.notify();
      // 自動包成 do：開打和特攻一個指令送出，中間沒有時間差。特攻冷卻條還在跑（包進去會被拒）或特攻是巨集（; 或 @等待 塞不進 do）就不包，冷卻條跑完馬上補送（topUp）
      const special = specialCmd();
      const doMode = !finishing && state.settings.openerHasSpecial === 'do' && Boolean(special) && !state.specialPaused;
      const wrap = doMode && !/[;；]|@等待/.test(special) && !deps.cooling?.('perform');
      const opener = aim(finishing ? finishCmd() : noFight ? killCmd() : fightCmd(), mob);
      state.calmAt = null;
      state.surrendered = false;
      if (!deps.send(wrap ? `do ${opener},${special}` : opener)) finish('指令送不出去，已停止', { alert: true });
      else if (wrap || (!finishing && state.settings.openerHasSpecial === 'on' && special)) { state.fight.openerAt = state.ticks; state.fight.openerPending = true; state.fight.openerBarRunning = Boolean(deps.cooling?.('perform')); }
      else if (doMode) state.fight.topUp = '冷卻條還在跑或特攻是巨集，開打沒包特攻';
    });
  }
  // 被圍攻時的等待：不送 fight／kill（角色被打時自動還手），只靠 fightTick 放特攻、逾時 l；任一隻打你的怪的結束字出現（onText）或逾時 l 看不到醒著在打你的（lookCheck）就結束。
  // 回 l 的原文（逾時那次看的；沒有就由呼叫端重看）、被停止回 'stopped'。特攻的間隔接著上一次算（state.lastSpecialTick），不會每次重新等一個間隔
  // 打全體（fightAll）也用它：opener＝開打指令（不接順位，送出後才開始等，特攻從這時起算間隔）；finishing＝送「補刀用的指令 *」、只認死亡的字、不放特攻，
  // need＝要看到幾行死亡的字才結束（一次補刀殺好幾隻）
  // chain＝連開：{ mob, last } 送這隻的開打指令（接順位）；不是最後一隻時，定到（CHAIN_STUN）或冷卻條停過又重新跑（連擊放出來）就結束這次等待（回 null），由 fightRoom 開下一隻
  async function siegeWait(token, attackers, { opener = null, finishing = false, need = 0, chain = null } = {}) {
    if (finishing && !(await finishWait(token))) return 'stopped';
    if (!opener && !finishing) useMobCommands(chain?.mob ?? attackers[0]); // 打全體的開打指令在呼叫前就照第一隻選好了
    return new Promise(resolve => {
      const knockout = splitIds(state.settings.knockoutKeywords);
      const fight = {
        mob: chain?.mob ?? attackers[0], name: '', names: attackers.map(shortName), siege: true, all: Boolean(opener || finishing), engaged: true, wrong: false, finishing, calm: false, hostileAt: state.hostile,
        knockout, knockedOut: false, killSent: !opener && !chain, chainMob: chain?.mob ?? null, busyOnly: attackers.every(mob => mob.state === '忙碌中'), chain: chain && !chain.last ? { words: chain.words, bar: state.chainAfterStun ? 'waitRun' : deps.cooling?.('perform') ? 'waitStop' : 'armed', at: state.ticks } : null, buffer: '', noTarget: false, lastSpecial: opener || chain ? state.ticks : state.lastSpecialTick ?? state.ticks,
        checking: false, silentChecks: 0, endWords: finishing ? withoutKnockout(splitIds(state.settings.endKeywords), knockout) : splitIds(state.settings.endKeywords), reKills: 0, need, deaths: 0,
        waited: finishing ? Math.max(0, (state.settings.fightTimeoutSec - FINISH_LOOK_SEC) * TICKS_PER_SEC) : 0,
        resolve: outcome => resolve(outcome === 'stopped' ? 'stopped' : fight.lookText ?? null),
      };
      state.fight = fight;
      deps.notify();
      const command = finishing ? `${finishCmd()} *` : chain ? aim(fightCmd(), chain.mob) : opener;
      if (!command) return;
      state.calmAt = null;
      state.surrendered = false;
      // 開打指令照「開打時一起放特攻」：自動包成 do 的照樣包，別名已含的照樣看冷卻條
      const special = specialCmd();
      const wrap = !finishing && !chain && state.settings.openerHasSpecial === 'do' && Boolean(special) && !state.specialPaused && !/[;；]|@等待/.test(special) && !deps.cooling?.('perform');
      state.chainAfterStun = false;
      if (!deps.send(wrap ? `do ${command},${special}` : command)) { finish('指令送不出去，已停止', { alert: true }); return; }
      if (!finishing && special && (wrap || state.settings.openerHasSpecial === 'on')) { fight.openerAt = state.ticks; fight.openerPending = true; fight.openerBarRunning = Boolean(deps.cooling?.('perform')); }
    });
  }
  // 同一行有這隻怪的短名稱、而且符合 pattern（醒來的句子用）
  const nameLineMatches = (buffer, name, pattern) => buffer.normalize('NFKC').split(/\r?\n/).some(line => pattern.test(line) && (!name || line.includes(name)));
  // 遊戲的戰鬥訊息只寫短名稱（「蒙古兵死了。」），不帶稱號：取最後一個空白或」之後的那一段（千夫長 蒙古兵→蒙古兵、落第才子「…」衰老頭→衰老頭）
  const shortName = mob => String(mob?.name ?? '').split(/[\s」]/).filter(Boolean).pop() ?? '';
  // 遊戲訊息裡的名字可能多帶最內層稱號（怪「玉衡閣」「下等」狗腿幫眾，開打句與「想殺死你」寫「下等」狗腿幫眾）：短名稱相同，帶稱號時還要是這隻怪全名的一部分
  const tailName = text => shortName({ name: text });
  const sameMob = (text, mob) => !!shortName(mob) && tailName(text) === shortName(mob) && String(mob.name).includes(text);
  // 結束的字要和這隻怪的名字出現在同一行才算：只看字的話，同房間別的怪或別人的戰鬥印出「某某死了」會被當成這隻死了，
  // 就去打下一隻、或最後一隻時直接離開（使用者實際遇到）。同名的怪（同一間好幾隻蒙古兵）分不出來，這是遊戲訊息本身的限制
  const endWordFor = (buffer, words, mob) => {
    const name = shortName(mob);
    const lines = buffer.normalize('NFKC').split(/\r?\n/);
    return words.find(word => lines.some(line => line.includes(word) && (!name || line.includes(name))));
  };
  // 每次補刀前等待隨機秒數；等待中停止或暫停換房間，就不再送補刀。
  const finishWait = async token => {
    const epoch = state.statusAbandons;
    const { finishDelayMinSec: min, finishDelayMaxSec: max } = state.settings;
    // 整間都打昏了再補刀：昏的一隻接一隻補，不等
    const ms = finishAfterAll() ? 0 : (min + random() * (max - min)) * 1000;
    if (ms > 0) { recordWait(ms, '補刀前等待'); await new Promise(resolve => setTimeout(resolve, ms)); }
    return state === token && await holdGate(token, epoch);
  };
  // 看完房間到開打的反應時間（reactMinMs～reactMaxMs 隨機，毫秒）；0 就不等
  const reactMs = () => {
    const { reactMinMs: min, reactMaxMs: max } = state.settings;
    return min + random() * (max - min);
  };
  const reactWait = async token => {
    const ms = reactMs();
    if (ms > 0) { recordWait(ms, '看完房間到開打'); await new Promise(resolve => setTimeout(resolve, ms)); }
    return state === token;
  };
  const endFight = fight => {
    if (state?.fight !== fight) return;
    state.fight = null;
    fight.resolve(fight.missing ? 'missing' : fight.wrong ? 'wrong' : fight.knockedOut ? 'knockedOut' : 'ended');
  };

  // 遊戲新增的輸出（content.js 以 deps.watch 餵進來）：只在打的時候看。拒戰句→改送 kill；結束句（怪死、昏迷）→這一隻打完；
  // 「你要對誰施展這個招式」→這場不再送特攻。忙碌拒絕句不用處理：被拒的特攻不重排，等下一次間隔
  // 武器被打掉（specialPauseWords）：看到暫停描述就停送特攻（含開打包 do 的特攻、補送），看到恢復描述才恢復；換怪、換房間不解除。暫停描述沒填就不看
  function watchSpecialPause(text) {
    const settings = state.settings;
    const plain = text.normalize('NFKC');
    const has = words => splitPhrases(words).some(word => plain.includes(word.normalize('NFKC')));
    if (!state.specialPaused && has(settings.specialPauseWords)) {
      // 正在打的時候被打掉、又開了「先離開這間」：statusStep 會在下一個 tick 開始離開（leave）
      state.specialPaused = { since: state.ticks, leave: settings.disarmLeave === 'on' && full(settings) && Boolean(state.fight) && !state.statusHold && !state.scan };
      record(deps.room() ?? '-', '放招', '武器被打掉，暫停放招');
    } else if (state.specialPaused && has(settings.specialResumeWords)) {
      state.specialPaused = null;
      record(deps.room() ?? '-', '放招', '恢復放招');
    }
    const hold = state.statusHold;
    if (hold?.kind === 'disarm' && !hold.unnumbed && has(settings.disarmUnnumbWords)) hold.unnumbed = true;
    // 以為沒在打（兩場之間、連開中途）就送了狀態指令，遊戲回「戰鬥中…找死嗎」：其實還在打，改成先投降、投降成功再送一次
    if (hold && hold.kind !== 'disarm' && !hold.surrender && settings.surrenderCommand && IN_FIGHT_REFUSED.test(plain)) {
      hold.surrender = { tries: 0, last: -Infinity, done: false, given: false, refused: true };
      record(deps.room() ?? '-', '投降', `狀態指令回「戰鬥中」不能用，先投降再解`);
    }
    // 投降成功：這場結束（fightRoom 當成沒打到這隻，狀態消失後重看房間再打），接著送狀態那一行的指令
    if (hold?.surrender && !hold.surrender.done && /你說道.*我投降/.test(plain)) {
      hold.surrender.done = true;
      state.calmAt = state.ticks;
      state.surrendered = true; // 投降後第一次被圍攻的等待：特攻被拒就重看（重看前送出的 l 可能還是投降前的 <戰鬥中>）
      state.chainOpened = null; // 投降＝開過的怪都不打了；連開不再接著開，重看房間
      state.chainStep = 'surrendered';
      Object.assign(state.statusSend, { tries: {}, last: {} });
      record(deps.room() ?? '-', '投降', '投降成功，接著送狀態指令');
      const fight = state.fight;
      if (fight) { deps.dropQueue(); state.fight = null; fight.resolve('surrendered'); }
    }
  }
  function onText(text) {
    if (state && LEAVE.test(text)) state.leftTick = state.ticks;
    if (state) watchSpecialPause(text);
    if (state && ARRIVE.test(text)) state.arrivedTick = state.ticks;
    // 被怪主動攻擊：記下來，由 tick 在能停下來的時候反擊。正在打的那一隻也會印這句（自己下 kill 後對方回殺），名字相同的不算
    const plain = state ? text.normalize('NFKC') : '';
    if (state && state.lastAim && !state.slotCmds.has(state.lastAim) && NOT_ALIVE.test(plain)) { state.slotCmds.add(state.lastAim); record(deps.room() ?? '-', '順位數到屍體', `${state.lastAim} 之後連屍體一起數`); }
    if (state) state.buried += (plain.match(BURIED) || []).length;
    if (state) state.lootRefused += (plain.match(new RegExp(LOOT_REFUSED.source, 'g')) || []).length;
    if (state) state.hostile += (plain.match(ATTACKED_ALL) || []).length;
    if (state && ATTACKED.test(plain)) { state.calmAt = null; state.surrendered = false; } // 這間聽到幾次「看起來X想殺死你」：fightRoom 用它判斷是不是還有別隻在打你
    const attacked = state && ATTACKED.exec(plain);
    if (attacked && !state.scan && state.settings.fightMode === 'full' && state.settings.counterAttack === 'on'
      && (state.fight ? !(state.fight.names ?? [state.fight.name]).includes(tailName(attacked[1])) : COUNTER_PHASES.includes(state.phase))) state.attacked = attacked[1];
    if (state) for (const [, name] of plain.matchAll(ATTACKED_ALL)) state.attackers.add(tailName(name));
    // 這間醒著的怪：戰鬥訊息同一行有「你」和牠的名字（牠打你、你打牠）就算在打你；別人在打的怪只會出現別人的名字
    if (state?.watchMobs?.size) for (const line of plain.split('\n')) if (line.includes('你') && !TALK_LINE.test(line)) for (const name of state.watchMobs) if (line.includes(name)) state.attackers.add(name);
    if (state?.attacked && state.gate) state.wake?.(); // 原地休息時被打：馬上結束休息
    if (state && MOVE_TEXT_PHASES.includes(state.phase)) { // 走這一步到看完房間為止：抵達時印的描述可能比房間判斷晚一點到
      state.moveText = (state.moveText + text).slice(-3000);
      state.moveTextTick = state.ticks;
    }
    const eating = state?.eating;
    if (eating?.sent && state.ticks <= eating.until && state.settings.noMedicineKeyword) {
      eating.buffer = (eating.buffer + text).slice(-500);
      if (eating.buffer.includes(state.settings.noMedicineKeyword)) { retreatHome('medicine', '沒藥了'); return; }
    }
    const assist = state?.assist;
    if (assist && !assist.asking) {
      assist.buffer = (assist.buffer + text).slice(-6000);
      assist.quietTicks = 0;
      // 載重行一出現就判斷，不等輸出靜止：戰鬥中觸發送 i，輸出一直來、永遠不會靜止，等的話這行早被擠出緩衝
      assist.loadTail = (assist.loadTail + text).slice(-200);
      if (assistOverweight(Parse.parseLoad(assist.loadTail))) return;
    }
    if (assist?.sent && !assist.dead) {
      assist.tail = (assist.tail + text).slice(-500);
      if (endWordFor(assist.tail, deathWords(), assist.target)) {
        assist.dead = true;
        // 死了之後如果一直沒有新的 l（你的觸發沒送），過幾秒自己看一次，才不會等到整個逾時
        assist.waited = Math.max(assist.waited, state.settings.fightTimeoutSec * TICKS_PER_SEC - 3 * TICKS_PER_SEC);
      }
    }
    if (state?.chainOpened && deathWords().some(word => plain.includes(word))) state.chainOpened = null; // 有怪死了：順位往前移，記的順位不準了
    const fight = state?.fight;
    if (!fight) return;
    fight.buffer = (fight.buffer + text).slice(-500);
    const settings = state.settings;
    const landed = successWords(state.mobCmds).find(word => plain.includes(word));
    if (landed && !fight.specialLanded && !fight.finishing) { fight.specialLanded = true; record(deps.room() ?? '-', '特攻成功', `看到「${landed}」`); }
    // 連開寫了關鍵字：只認關鍵字；沒寫：認定到的句子（CHAIN_STUN）
    if (fight.chain?.words) {
      const word = fight.chain.words.find(item => plain.includes(item));
      if (word) { chainReady(fight, `看到「${word}」`); return; }
    } else if (fight.chain && CHAIN_STUN.test(plain)) { chainReady(fight, '定到'); return; }
    // 連開這次的開打沒打到（順位上沒有東西、數到屍體）：這次等待結束，fightRoom 重看房間
    if (fight.chainMob && (NO_SUCH_TARGET.test(fight.buffer) || NOT_ALIVE.test(fight.buffer))) {
      record(deps.room() ?? '-', '連開', `順位沒有東西 ${aimText(fightCmd(), fight.chainMob)}，重看房間`);
      state.chainOpened?.delete(fight.chainMob.position);
      state.chainStep = 'miss';
      state.fight = null;
      fight.resolve(null);
      return;
    }
    if (NO_TARGET.test(fight.buffer)) fight.noTarget = true;
    // 被圍攻的等待（沒送開打）、特攻卻回「只能在戰鬥中使用」：打你的都是 <忙碌中>，或剛投降過（看到的 <戰鬥中> 是投降前的），
    // 其實沒有怪在打你，結束等待、重看房間，<忙碌中> 的當成沒在打的怪去打
    if (fight.siege && !fight.all && !fight.chainMob && fight.noTarget && ((fight.busyOnly && state.calmAt == null) || state.surrendered)) {
      state.calmAt = state.ticks;
      state.surrendered = false;
      record(deps.room() ?? '-', '被圍攻', '特攻回只能在戰鬥中使用，沒有怪在打你，重看房間');
      fight.buffer = '';
      endFight(fight);
      return;
    }
    if (!fight.killSent && settings.refuseKeyword && fight.buffer.includes(settings.refuseKeyword)) {
      fight.killSent = true;
      if (!fight.all) fight.endWords = withoutKnockout(fight.endWords, fight.knockout); // 改用 kill 打：昏倒不算結束，等它死（打全體的照舊，昏了就回去看房間）
      record(deps.room() ?? '-', '拒戰', `${fight.name || shortName(fight.mob)} 拒戰，這場改用 ${killCmd()}`); // 只改這一場，不記成不能 fight（要不要直接 kill 由玩家在選怪清單自己標）
      fight.noTarget = false; // 前面的特攻對著還沒開打的怪，不算這場沒有目標
      fight.buffer = '';
      deps.send(fight.all ? killCmd() : aim(killCmd(), fight.mob));
      return;
    }
    // 還沒開打就回「你想攻擊誰」：那個順位沒有東西，結束這一場（回 missing），由 fightRoom 重看房間；不然要等到逾時才看
    if (!fight.engaged && (NO_SUCH_TARGET.test(fight.buffer) || NOT_ALIVE.test(fight.buffer))) {
      fight.missing = true;
      record(deps.room() ?? '-', '順位沒有東西', aimText(attackCmd(fight), fight.mob));
      endFight(fight);
      return;
    }
    // 還沒開打那隻就已經昏了（「X已經無法戰鬥了」）：昏迷的字早就印過、不會再來，當成這一場打到昏迷結束，由 fightRoom 補刀；不然要等到逾時才看
    if (!fight.engaged && !fight.finishing && nameLineMatches(fight.buffer, fight.name, ALREADY_DOWN)) {
      fight.knockedOut = true;
      fight.buffer = '';
      endFight(fight);
      return;
    }
    // 開打的句子寫的是別隻（順位偏了）：改看那一隻的結束字，那一隻倒下就結束這一場（回 wrong），不然會一直以為還在打
    const engaged = !fight.engaged && ENGAGE.exec(fight.buffer);
    if (engaged) {
      fight.engaged = true;
      if (fight.name && !sameMob(engaged[1], fight.mob)) {
        fight.wrong = true;
        fight.name = engaged[1];
        record(deps.room() ?? '-', '打到別隻', engaged[1]);
      }
    }
    if (fight.need) {
      // 打全體的補刀：一次殺好幾隻，數這一批新的輸出裡有幾行死亡的字（同一行要有其中一隻的短名稱）
      fight.deaths += text.normalize('NFKC').split(/\r?\n/).filter(line => fight.endWords.some(word => line.includes(word)) && fight.names.some(name => line.includes(name))).length;
      if (fight.deaths >= fight.need) { fight.buffer = ''; endFight(fight); }
      else if (fight.deaths) fight.waited = Math.max(fight.waited, (state.settings.fightTimeoutSec - FINISH_LOOK_SEC) * TICKS_PER_SEC);
      return;
    }
    if (fight.finishing) {
      // 補刀時這隻醒過來：改成一般的打（結束字含昏迷的字、可以放特攻，間隔從醒來算起），又被打昏就由 fightRoom 再補刀
      if (nameLineMatches(fight.buffer, fight.name, WAKE_UP)) {
        fight.finishing = false;
        fight.endWords = splitIds(settings.endKeywords);
        fight.lastSpecial = state.ticks;
        record(deps.room() ?? '-', '醒來', `${fight.name} 補刀時醒過來，改一般的打`);
      } else if (fight.reKills < MAX_STUCK && endWordFor(fight.buffer, fight.knockout, { name: fight.name })) {
        // 沒看到醒來就又被打昏：馬上再補一刀，不等逾時（每次昏迷只補一次，最多 MAX_STUCK 次）
        fight.reKills += 1;
        fight.buffer = '';
        deps.send(aim(finishCmd(), fight.mob));
        return;
      }
    }
    const hit = fight.names ? fight.names.some(name => endWordFor(fight.buffer, fight.endWords, { name })) : endWordFor(fight.buffer, fight.endWords, { name: fight.name });
    if (hit) {
      fight.knockedOut = !fight.finishing && fight.knockout.includes(hit);
      fight.buffer = '';
      endFight(fight);
    }
  }

  // 等太久沒看到結束句：送 l 看一眼。還有怪在 <戰鬥中> 就繼續等；怪昏迷或不見了就當結束；怪還在但沒在打（指令沒送到？）重送 fight（已改 kill 就重送 kill），最多 3 次
  function lookCheck(fight) {
    const token = state;
    fight.checking = true;
    deps.ask('l', 'look').then(text => {
      if (state !== token || state.fight !== fight) return;
      fight.checking = false;
      fight.waited = 0;
      const info = Parse.parseLook(text);
      if (!info.seen) { if ((fight.silentChecks += 1) >= MAX_STUCK) endFight(fight); return; }
      if (fight.siege) {
        const attackers = besiegers(info, token);
        if (attackers.length) { record(deps.room() ?? '-', '還在打', attackers.map(mob => mob.name).join('、')); return; } // 沒有上限地等，要不要撤退交給危險線
        // 打全體的補刀：還有目標躺著就再送一次「補刀用的指令 *」繼續等；連續 MAX_STUCK 次就交回 fightRoom（它會再補刀，有上限）
        if (fight.need && info.monsters.some(mob => mob.state === KNOCKED_OUT && fight.names.includes(shortName(mob))) && (fight.silentChecks += 1) < MAX_STUCK) { deps.send(`${finishCmd()} *`); return; }
        fight.lookText = text;
        endFight(fight);
        return;
      }
      // 這場打的那一隻也算（沒勾選、但主動攻擊我們的怪：反擊、補刀的對象）
      const mine = info.monsters.filter(mob => token.mobs.includes(mob.full) || mob.full === fight.mob.full);
      if (mine.some(fighting)) return;
      // 重送時用這次 l 看到的位置（前面的怪倒下後，第幾個會變）。補刀時找的是還昏迷著的同一種怪：補刀沒打到（例如順位數到屍體）
      // 怪還躺著，不能當成打死了
      const again = mine.find(mob => (fight.finishing ? mob.state === KNOCKED_OUT && mob.full === fight.mob.full : mob.state !== KNOCKED_OUT) && SAFE_ID.test(mob.id));
      if (again && (fight.silentChecks += 1) < MAX_STUCK) { deps.send(aim(attackCmd(fight), again)); return; }
      fight.knockedOut = !fight.finishing && mine.some(mob => mob.id === fight.mob.id && mob.state === KNOCKED_OUT);
      if (fight.finishing && mine.some(mob => mob.full === fight.mob.full && mob.state === KNOCKED_OUT)) fight.missing = true; // 補刀一直沒打到
      endFight(fight);
    }).catch(() => { if (state === token) finish('看房間時出錯，已停止', { alert: true }); });
  }

  // 送吃藥指令，並開始聽「沒藥」關鍵字
  // 窗口從指令真的送出才開始算（佇列可能塞住），不然慢送出時遊戲的回應會落在窗口外
  function eat() {
    state.lastEat = state.ticks;
    swallow(state.settings.eatCommand);
  }
  function swallow(command) {
    const eating = { sent: false, until: 0, buffer: '' };
    state.eating = eating;
    deps.send(command, () => {
      if (state?.eating !== eating) return;
      eating.sent = true;
      eating.until = state.ticks + NO_MEDICINE_WINDOW_TICKS;
    });
  }
  // 精、神、內傷（TOP_UPS）：比照吃藥，低於門檻送指令（同一項至少隔 5 秒），送出後一樣聽「沒藥關鍵字」；沒填、讀不到都不看（選填的，不能因此停）
  function topUp() {
    for (const { key, read } of TOP_UPS) {
      const below = state.settings[`${key}Below`];
      const command = state.settings[`${key}Command`];
      if (!command || !(below > 0)) continue;
      const percent = read(deps);
      if (!Number.isFinite(percent) || percent >= below || state.ticks - (state.lastTopUp[key] ?? -Infinity) < EAT_GAP_TICKS) continue;
      state.lastTopUp[key] = state.ticks;
      swallow(command);
    }
  }
  // ---- 狀態觸發（設定 statusRules，一行一組「狀態名 = [戰鬥中 ]指令」，解析見 parseStatusRules）----
  // 狀態欄（deps.status）含某一行的狀態名就送那一行的指令，並暫停巡怪（state.statusHold）：不開打、不走路、不看房間、戰鬥逾時不算，
  // 等狀態欄不再對到觸發過的名稱才接著做（releaseHold）。指令開頭有「戰鬥中」的行打架時也看，其他行只在不在戰鬥中的決策點看（plan 之前）。
  // 同一行至少隔 EAT_GAP_TICKS 才再送，最多 POISON_TRIES 次，還在就原地繼續等；清單外的毒只記一次、不送
  const statusRules = () => {
    const text = state.settings.statusRules;
    if (state.statusParsed?.text !== text) state.statusParsed = { text, rules: parseStatusRules(text).rules };
    return state.statusParsed.rules;
  };
  const statusCond = (status, cond) => {
    if (cond.over === null) return status.includes(cond.name);
    const value = new RegExp(`${cond.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[:：xX×]?\\s*(\\d+)`).exec(status);
    return Boolean(value) && Number(value[1]) > cond.over;
  };
  const statusHas = (status, rule) => rule.conds.some(cond => statusCond(status, cond));
  // 看「忙碌」的行：忙碌中也照送（不然永遠等不到不忙），也不先投降
  const busyRule = rule => rule.conds.some(cond => cond.name === '忙碌');
  const condLabel = (status, rule) => { const cond = rule.conds.find(item => statusCond(status, item)); return cond ? (cond.over === null ? cond.name : `${cond.name}>${cond.over}`) : rule.names[0]; };
  // 對到的行都送一次（各自的間隔與次數）；hold.keys 記這次暫停在等哪幾行。角色忙碌時先不送
  function statusSends(rules, status, hold, opening = false) {
    const sent = state.statusSend;
    const where = deps.room() ?? '-';
    const surrender = hold.surrender;
    // 投降還沒成功這場就自己結束了（怪死了、昏了）：不用再投降，直接送那一行的指令
    if (surrender && !surrender.done && !surrender.refused && !inCombat()) surrender.done = true;
    if (surrender && !surrender.done) {
      // 先投降：對到的行記進 hold.keys（狀態消失時放掉暫停），那一行的指令等看到「我投降」才送（onText 把 done 設起來、結束這場）
      rules.forEach((rule, key) => { if (statusHas(status, rule)) hold.keys.add(key); });
      if (surrender.tries >= SURRENDER_TRIES) {
        if (!surrender.given) { surrender.given = true; record(where, '投降失敗', `送 ${SURRENDER_TRIES} 次 ${state.settings.surrenderCommand} 沒看到「${SURRENDER_DONE}」，不再送，原地等狀態消失`); }
        return;
      }
      if (state.ticks - surrender.last < TICKS_PER_SEC || deps.busy?.()) return;
      surrender.tries += 1;
      surrender.last = state.ticks;
      record(where, '投降', `送 ${state.settings.surrenderCommand}（第 ${surrender.tries} 次），投降成功才解`);
      sendOrStop(state.settings.surrenderCommand);
      return;
    }
    rules.forEach((rule, key) => {
      if (!state || !statusHas(status, rule) || (inCombat() && !rule.fight)) return;
      hold.keys.add(key);
      const name = condLabel(status, rule);
      const tries = sent.tries[key] ?? 0;
      // 指令把人帶離原房間（騎馬、逃走…）：送過一次就夠，不再重送，原地等狀態消失再走回去；讀不到房間（走到一半）先不送
      if (tries && where !== hold.room) {
        if (where !== '-' && !sent.given.has(key)) { sent.given.add(key); record(where, '狀態未解', `${name} 還在，人已離開原房間 ${hold.room}，不再送 ${rule.command}，等狀態消失再走回去`); }
        return;
      }
      if (tries >= POISON_TRIES) {
        if (!sent.given.has(key)) { sent.given.add(key); record(where, '狀態未解', `${name} 送 ${POISON_TRIES} 次還在，不再送 ${rule.command}，原地等狀態消失`); }
        return;
      }
      if (state.ticks - (sent.last[key] ?? -Infinity) < EAT_GAP_TICKS || (deps.busy?.() && !busyRule(rule))) return;
      sent.tries[key] = tries + 1;
      sent.last[key] = state.ticks;
      record(where, '狀態', `${name}，送 ${rule.command}（第 ${tries + 1} 次）${opening && !tries ? '，暫停巡怪' : ''}`);
      sendOrStop(rule.command);
    });
  }
  // 有對到的行（打架時只看有「戰鬥中」的）就送指令、開始暫停，回傳是否開始了；對不到時，清單外的毒只記一次。人在哪讀不到、角色忙碌時先不開始
  // 在戰鬥中：正在打一場，或連開開過怪（兩次開打之間沒有那一場，但開過的怪還在打你）
  const inCombat = () => Boolean(state.fight || state.chainOpened?.size);
  function statusTrigger(rules) {
    const status = deps.status?.() ?? '';
    const combat = inCombat();
    if (!rules.some(rule => (!combat || rule.fight) && statusHas(status, rule))) {
      const other = /(\S*毒)/.exec(status)?.[1];
      if (other && !rules.some(rule => statusHas(status, rule)) && !state.statusSend.logged.has(other)) {
        state.statusSend.logged.add(other);
        record(deps.room() ?? '-', '中毒', `中了 ${other}，不在狀態指令的清單，不送指令`);
      }
      return false;
    }
    const room = deps.room();
    const matched = rules.filter(rule => (!combat || rule.fight) && statusHas(status, rule));
    const busyOnly = matched.some(busyRule);
    if (!room || (deps.busy?.() && !busyOnly)) return false;
    const hold = { room, keys: new Set(), resolved: false, blind: 0 };
    if (combat && state.settings.surrenderCommand && !busyOnly) hold.surrender = { tries: 0, last: -Infinity, done: false, given: false };
    state.statusHold = hold;
    statusSends(rules, status, hold, true);
    if (state) deps.notify();
    return true;
  }
  // tick 的決策點（走到、處理完一間，下一步規劃之前）：沒在打架、手上沒有進行到一半的事，這時開始暫停最安全
  function statusAtDecision() {
    const rules = statusRules();
    if (!rules.length || state.statusHold || state.retreat || state.retreatPending || state.trial || state.trialRun) return false;
    return statusTrigger(rules);
  }
  // 每個 tick：打架中或只下 fight 時每秒看一次（決策點之外沒有別的機會看）；暫停中每秒送指令、看狀態解除了沒，補氣照常。
  // 回傳這個 tick 要不要就此結束：暫停中不在打架時結束（不走路、不看房間），打架中交給 fightTick（它看到 statusHold 不送特攻、不算逾時）
  function statusStep() {
    if (state.statusHold?.kind === 'disarm') return disarmStep(state.statusHold);
    if (state.specialPaused?.leave && !state.trial && !state.trialRun && state.phase !== 'area' && disarmBegin()) return true;
    const rules = statusRules();
    if (!rules.length || state.phase === 'area' || state.trial || state.trialRun) return false;
    const hold = state.statusHold;
    const second = (state.ticks - 1) % TICKS_PER_SEC === 0;
    if (!hold) {
      // 在房間裡、兩場之間（補刀、撿屍、休息、重看）也看：沒寫「戰鬥中」的指令這時就能送，不必等整間打完（statusTrigger 在打架中只認「戰鬥中」的）
      if (second && (state.fight || state.assist)) statusTrigger(rules);
      else if (second && state.inRoom) statusAtDecision();
      return false;
    }
    // 氣到危險線（或沒藥）要撤退：撤退優先，不再等狀態
    if (state.retreat || state.retreatPending) { state.statusHold = null; record(deps.room() ?? '-', '狀態', '要撤退，不再等狀態消失'); return false; }
    if (state.scan) state.progressAt = state.ticks;
    if (second) {
      const status = deps.status?.() ?? '';
      statusSends(rules, status, hold);
      if (!state) return true;
      hold.resolved = ![...hold.keys].some(key => statusHas(status, rules[key]));
      if (!state.fight) {
        vitals();
        if (!state || state.retreat || state.retreatPending) return true;
      }
    }
    if (hold.resolved && !deps.macroRunning?.()) releaseHold(hold);
    return !state || !state.fight;
  }
  // ---- 武器被打掉先離開這間（disarmLeave）：用狀態暫停的機制（state.statusHold，kind 'disarm'），不開打、不走路、不看房間、不送特攻，補氣照常 ----
  // 開始：正在打（state.fight）時看到暫停描述（watchSpecialPause 設 specialPaused.leave）、下一個 tick 在這裡開始：記下原房間，
  // 送離開用的指令；空白就走回上一格（state.from：走進這間之前站的那一格，一步走得到才走）；沒有上一格就原地等。
  // 打到一半的戰鬥留著，人換了房間由 releaseHold 作廢（和狀態指令把人帶走一樣）。回傳是否開始了；打完了、撤退中、讀不到房間、角色忙碌時先不開始
  function disarmBegin() {
    const paused = state.specialPaused;
    if (!state.fight || state.statusHold || state.retreat || state.retreatPending) { paused.leave = false; return false; }
    const room = deps.room();
    if (!room || deps.busy?.()) return false;
    paused.leave = false;
    const hold = { kind: 'disarm', room, keys: new Set(), resolved: false, blind: 0, unnumbed: false };
    state.statusHold = hold;
    let command = state.settings.disarmLeaveCommand;
    let text = `送 ${command}`;
    if (!command) {
      const back = state.from;
      const graph = state.learn ? buildGraph(true) : state.graph;
      const way = back && back !== room && state.graph.rooms[back] ? Route.route(graph, room, back) ?? Route.route(state.graph, room, back) : null;
      if (way?.length === 1) { command = way[0]; text = `走回上一格 ${back}（送 ${command}）`; } else text = '沒有上一格，原地等';
    }
    record(room, '武器被打掉', `離開 ${room}，${text}`);
    if (command) sendOrStop(command);
    if (state) deps.notify();
    return true;
  }
  // 暫停中每個 tick：撤退（危險線、沒藥）優先放掉暫停；看到手不麻的描述送一次拿起武器的指令；
  // 恢復描述清掉 specialPaused 之後交給 releaseHold。回傳這個 tick 要不要就此結束（打架中交給 fightTick，它看到 statusHold 不送特攻、不算逾時）
  function disarmStep(hold) {
    if (state.retreat || state.retreatPending) { state.statusHold = null; record(deps.room() ?? '-', '武器被打掉', '要撤退，不再等武器'); return false; }
    if (state.scan) state.progressAt = state.ticks;
    if (hold.unnumbed && !hold.wielded) {
      hold.wielded = true;
      const command = state.settings.disarmWieldCommand;
      record(deps.room() ?? '-', '武器被打掉', command ? `手不麻了，送 ${command}` : '手不麻了，沒填拿起武器的指令，不送');
      if (command) {
        hold.wieldPending = true;
        sendOrStop(command, () => { hold.wieldPending = false; });
      }
      if (!state) return true;
    }
    if ((state.ticks - 1) % TICKS_PER_SEC === 0 && !state.fight) {
      vitals();
      if (!state || state.retreat || state.retreatPending) return true;
    }
    // 拿武器仍在佇列時不能解除，否則返回原房間會把這個指令一起清掉。
    if (!state.specialPaused && !hold.wieldPending && !deps.macroRunning?.()) releaseHold(hold);
    return !state || !state.fight;
  }
  // 狀態消失：次數歸零，看人在哪。還在原房間就接著原本的事；在巡怪區的別格就走回原房間（撤退的走法，到了照一般流程看房間）；
  // 不在巡怪區送回到巡怪區的指令再走回去，沒填就停止並警報。人換了房間，這間打到一半的戰鬥、只下 fight 的等待作廢（statusAbandons 讓停在等待點的 fightRoom 直接結束）
  function releaseHold(hold) {
    const here = deps.room();
    if (!here && (hold.blind += 1) <= MOVE_TIMEOUT_TICKS) return; // 地圖捲動中讀不到：再等一下
    state.statusHold = null;
    Object.assign(state.statusSend, { tries: {}, last: {} });
    state.statusSend.given.clear();
    if (here && here === hold.room) { record(here, '狀態解除', '還在原房間，接著原本的事'); deps.notify(); return; }
    const cause = hold.kind === 'disarm' ? '武器被打掉後的離開' : '狀態指令';
    state.statusAbandons += 1;
    if (state.fight || state.assist) deps.dropQueue();
    const fight = state.fight;
    state.fight = null;
    fight?.resolve('stopped');
    state.assist = null;
    state.attacked = null;
    if (!here || awayFromHunt() || !state.graph.rooms[here]) {
      if (!state.baseSettings.restReturnCommand) { finish(`${cause}讓人離開了巡怪區，沒填回到巡怪區的指令，已停止`, { alert: true }); return; }
      record(here ?? '-', '狀態解除', '人不在巡怪區，送回到巡怪區的指令');
      const token = state;
      returnFromScholar(token, { label: `${cause}讓人離開巡怪區後`, event: '狀態解除', room: hold.room }).catch(() => { if (state === token) finish(`${cause}讓人離開巡怪區後走回巡怪區時出錯，已停止`, { alert: true }); });
      return;
    }
    record(here, '狀態解除', `人在 ${here}，走回原房間 ${hold.room}`);
    walkBack(hold.room);
  }
  // 走回原房間：照撤退的走法走過去，到了回 plan（目標房間照一般流程看房間、打）；原房間不在地圖上就從現在的位置重新規劃
  function walkBack(room) {
    const here = deps.room();
    if (room && here !== room && state.graph.rooms[room]) {
      state.retreat = { why: 'status', rooms: new Set([room]), then: () => { state.phase = 'plan'; deps.notify(); } };
      state.goal = null;
      state.tries = 0;
      state.wrong = 0;
    } else if (!state.graph.rooms[room]) replan();
    Object.assign(state, { phase: 'plan', moveText: '', walkedTo: null, detour: null });
    deps.notify();
  }
  // 吃藥後遊戲回「沒藥」：回家（停止後才送，不會被取消）、停止、警報
  function goHomeAndStop(reason) {
    const home = state.settings.homeCommand;
    finish(`${reason}，${home ? '已回家並' : ''}停止`, { alert: true });
    if (home) deps.sendAfterStop(home);
  }
  // 自己回模式：低於「開始休息 %」就閒置，等回到「繼續 %」；每次休息只送一次休息指令（例如打坐，一次就會坐到被打斷）
  function restStep(percent) {
    const settings = state.settings;
    state.restPercent = percent;
    if (!state.resting && percent < settings.restBelow) {
      state.resting = true;
      state.restSent = false;
      record(deps.room() ?? '-', '休息', `氣 ${Math.round(percent)}% 低於休息線 ${settings.restBelow}%，停下來等回到 ${settings.restResume}%${settings.restCommand ? '' : '（沒填休息時送的指令，原地等）'}`);
    } else if (state.resting && percent >= settings.restResume) {
      state.resting = false;
      record(deps.room() ?? '-', '休息結束', `氣回到 ${Math.round(percent)}%（要 ${settings.restResume}%）`);
      state.wake?.();
    }
    // 看房間（l、finger 在等回應）時不送，免得休息指令的輸出混進回應；角色忙碌時也先不送（會被遊戲拒絕），等忙碌結束；
    // 走路時與 restGate 等待時才送
    if (state.resting && settings.restCommand && !state.restSent && (state.phase !== 'look' || state.gate) && !deps.busy?.()) {
      state.restSent = true;
      record(deps.room() ?? '-', '休息', `送 ${settings.restCommand}`);
      deps.send(settings.restCommand);
    }
  }
  // 走路與看房間時每秒補氣：讀不到氣就停（不能在不知道氣的情況下亂走）
  function vitals() {
    topUp();
    const percent = deps.kee();
    if (!Number.isFinite(percent)) { finish('讀不到氣，已停止', { alert: true }); return; }
    // 試跑走在換區的路上：氣掉到危險線就回家停止（不管補氣方式）
    if (state.trialRun && percent < state.settings.dangerBelow) { goHomeAndStop(`試跑中氣只剩 ${Math.round(percent)}%（低於 ${state.settings.dangerBelow}%）`); return; }
    // 掃描時整區走動，被主動攻擊的怪打到的機會比巡怪多：氣掉到危險線就回家停止（不管補氣方式，沒有在打架也一樣）
    if (state.scan && percent < state.settings.dangerBelow) { retreatHome('danger', `掃描中氣只剩 ${Math.round(percent)}%（低於 ${state.settings.dangerBelow}%）`); return; }
    // 只下 fight：休息是玩家的觸發規則的事；危險線照樣回家停止，吃藥模式有填吃藥指令時照樣吃（戰鬥中也每秒看，因為這個模式沒有 fightTick）
    if (state.settings.fightMode === 'assist') {
      if (percent < state.settings.dangerBelow) { retreatHome('danger', `氣只剩 ${Math.round(percent)}%（低於 ${state.settings.dangerBelow}%）`); return; }
      if (state.settings.healMode === 'eat' && state.settings.eatCommand && percent < state.settings.eatBelow && state.ticks - state.lastEat >= EAT_GAP_TICKS) eat();
      // 自己回：assistJudge 判斷氣太低而等回氣時，這裡每秒看一次，回到繼續線就重新看房間（l）再決定下 fight
      const waiting = state.assist;
      if (state.settings.healMode === 'rest' && waiting?.restWait) {
        restStep(percent);
        if (!state.resting) { waiting.restWait = false; assistCheck(waiting); }
      }
      return;
    }
    // 自己回模式在換區（含試跑）的路上不休息：休息指令會打斷換區的巨集，走不到下一區
    if (state.settings.healMode === 'rest') { if (state.phase !== 'area' && !fleeingDanger()) restStep(percent); return; }
    if (percent < state.settings.eatBelow && state.ticks - state.lastEat >= EAT_GAP_TICKS) eat();
  }
  // 打下一隻之前：自己回模式氣太低就在這裡等到回復（打完這一隻再休息）
  // 聽到有怪打你（state.attacked）就不休息、不等，回 'attacked' 由呼叫端重看房間走圍攻的流程
  async function restGate(token, beforeRest) {
    if (state.attacked) return 'attacked';
    if (state.settings.healMode === 'rest' && state.settings.fightMode === 'full') {
      const percent = deps.kee();
      if (Number.isFinite(percent)) restStep(percent);
    }
    state.gate = state.resting;
    const rested = state.resting;
    if (rested) beforeRest?.();
    while (state.resting) {
      await new Promise(resolve => { state.wake = resolve; });
      if (state !== token) return false;
      if (state.attacked) { state.gate = false; return 'attacked'; }
    }
    state.gate = false;
    if (rested) state.restedTick = state.ticks; // 休息過：之前看的順位可能已經不準（休息的時候怪被別人打死、走掉）
    return true;
  }

  // 戰鬥中補氣（每秒看一次）：吃藥模式低於門檻就送吃藥指令（至少間隔 5 秒）；自己回模式戰鬥中沒辦法閒置，掉到危險線就回家、停止、警報
  function healInFight() {
    topUp();
    const settings = state.settings;
    const percent = deps.kee();
    if (!Number.isFinite(percent)) { finish('讀不到氣，已停止', { alert: true }); return; }
    if (settings.healMode === 'rest') {
      if (percent < settings.dangerBelow && !(state.fight?.calm && !state.attacked && state.hostile <= state.fight.hostileAt + 1)) retreatHome('danger', `戰鬥中氣只剩 ${Math.round(percent)}%（低於 ${settings.dangerBelow}%）`);
      return;
    }
    if (percent < settings.eatBelow && settings.eatCommand && state.ticks - state.lastEat >= EAT_GAP_TICKS) eat();
  }

  // 連開：這隻開好了（定到或連擊放出來），結束等待、開下一隻
  const chainReady = (fight, why) => {
    if (state?.fight !== fight) return;
    record(deps.room() ?? '-', '連開', `${why}，開下一隻`);
    state.chainStep = 'ready';
    state.chainAfterStun = why === '定到'; // 定到的那一下多半同時放出連擊：冷卻條可能下一隻開打後才跑起來，下一隻要看到停過再跑才算
    state.fight = null;
    fight.resolve(null);
  };
  function fightTick() {
    const fight = state.fight;
    const settings = state.settings;
    // 連開：冷卻條從停著變成在跑才算這隻的連擊放出來。送開打時已經在跑（上一隻的連擊）＝先等它停（waitStop）；
    // 上一隻是定到才開這隻的＝那一下的冷卻條可能稍後才跑起來，先等它跑（waitRun，最多 OPENER_SPECIAL_WINDOW_TICKS）再等它停
    const chain = fight.chain;
    if (chain && !chain.words) { // 寫了關鍵字的連開不看冷卻條
      const running = Boolean(deps.cooling?.('perform'));
      if (chain.bar === 'waitRun' && (running || state.ticks - chain.at >= OPENER_SPECIAL_WINDOW_TICKS)) chain.bar = 'waitStop';
      if (chain.bar === 'waitStop' && !running) chain.bar = 'armed';
      if (chain.bar === 'armed' && running) { chainReady(fight, '連擊放出來'); return; }
    }
    if (state.ticks % TICKS_PER_SEC === 0) {
      healInFight();
      if (!state || state.fight !== fight) return;
    }
    // 開打指令含特攻（openerHasSpecial）：視窗內看到冷卻條開始跑＝開打指令的特攻放出去了（當這場送過）；視窗結束還沒看到＝沒放出去，補一次。冷卻條在忙碌檢查之前看，因為放特攻時角色多半正忙。
    // 送開打指令時冷卻條本來就在跑（上一場的特攻）＝開打指令的特攻會被遊戲拒絕，那條冷卻條不算；要先看到它停下來、再重新跑起來才算放出去（openerBarStopped）
    if (fight.openerPending) {
      const running = Boolean(deps.cooling?.('perform'));
      if (!running) fight.openerBarStopped = true;
      if (running && (!fight.openerBarRunning || fight.openerBarStopped)) {
        fight.openerPending = false;
        fight.lastSpecial = state.ticks;
        state.lastSpecialTick = state.ticks;
        fight.specialSent = true;
      } else if (state.ticks - fight.openerAt >= OPENER_SPECIAL_WINDOW_TICKS) {
        fight.openerPending = false;
        fight.topUp = true;
      }
    }
    // 角色忙碌時不送特攻，等候逾時也不算（忙碌中送的會被遊戲拒絕）；補氣照常
    if (deps.busy?.() || state.statusHold) return;
    fight.waited += 1;
    // 特攻：怪還活著、這場沒被告知沒有目標、距離上次已過最小間隔、而且遊戲的特攻冷卻條（#perform）跑完了才送；
    // 每隻怪只放一次（specialOnce）開著時，這場送過就不再送；被圍攻不受限制（使用者要求：三隻一起打你只放一次不夠），照最小間隔送。
    // 連開例外（使用者要求）：開每一隻的那場（chainMob）各放一次，全部開完等昏倒的被圍攻（chainOpened 還有順位）不放
    const chainWait = fight.siege && !fight.chainMob && state.chainOpened?.size;
    // 有特攻成功的字：看到才算放過（specialLanded），沒看到照間隔再放
    const placed = successWords(state.mobCmds).length ? fight.specialLanded : fight.specialSent;
    const onceDone = settings.specialOnce === 'on' && ((placed && (!fight.siege || fight.chainMob)) || chainWait);
    const special = specialCmd();
    if (special && !onceDone && !fight.finishing && !fight.noTarget && !fight.openerPending && !state.specialPaused && (fight.topUp || state.ticks - fight.lastSpecial >= settings.specialIntervalSec * TICKS_PER_SEC) && !deps.cooling?.('perform')) {
      if (fight.topUp) { record(deps.room() ?? '-', '特攻補放', typeof fight.topUp === 'string' ? fight.topUp : '開打指令的特攻沒放出去'); fight.topUp = false; }
      fight.lastSpecial = state.ticks;
      state.lastSpecialTick = state.ticks;
      fight.specialSent = true;
      deps.send(special);
    }
    if (!fight.checking && fight.waited >= settings.fightTimeoutSec * TICKS_PER_SEC) lookCheck(fight);
  }

  function arrive(here) {
    const token = state;
    state.phase = 'look';
    state.goal = here;
    deps.notify();
    inspect(token, here).catch(() => { if (state === token) finish('看房間時出錯，已停止', { alert: true }); });
  }

  // ---- 自動學習出口（設定 learnExits 開著才作用）----
  // 存檔：重讀儲存、只把這一輪改過的房間合併進去（多個分頁同時巡怪不會互相蓋掉）；一個接一個排隊
  const save = key => {
    state.dirty.add(key);
    const learned = state.learned;
    const dirty = state.dirty;
    state.saving = state.saving.then(async () => {
      const keys = [...dirty];
      dirty.clear();
      const merged = normalizeLearned(await deps.exits());
      keys.forEach(room => {
        const mine = learned[room];
        merged[room] = { exits: mine.exits ?? merged[room]?.exits ?? null, to: { ...merged[room]?.to, ...mine.to } };
      });
      await deps.saveExits(merged);
    }).catch(() => {});
  };
  const learnedAt = key => (state.learned[key] ??= { exits: null, to: {} });
  // 送指令；送不出去就停止並警報
  // quiet：走路的指令（巡怪紀錄已經有「走 X → 目標…」那一行），送出佇列不再另記一行「送出」
  function sendOrStop(command, onSent, quiet = false) {
    if (deps.send(command, onSent, quiet)) return true;
    finish('指令送不出去，已停止', { alert: true });
    return false;
  }
  function learnExits(key, exits) {
    if (!state.learn || !exits.length) return;
    state.looked.add(key);
    const room = learnedAt(key);
    if (JSON.stringify(room.exits) === JSON.stringify(exits)) return;
    room.exits = exits;
    save(key);
  }
  function learnEdge(from, cmd, to) {
    const room = learnedAt(from);
    if (room.to[cmd] === to) return;
    room.to[cmd] = to;
    save(from);
  }
  // 路線用的圖：地圖圖示的邊，加上學到的。strict 時，已知出口的房間只留出口裡有的指令；實測的邊一律優先（覆蓋圖示、可以是圖示上沒有的 eu／ed），走出區域的邊拿掉
  function buildGraph(strict) {
    const rooms = {};
    Object.entries(state.graph.rooms).forEach(([key, room]) => {
      const learned = state.learned[key];
      const exits = {};
      Object.entries(room.exits).forEach(([cmd, to]) => {
        if (learned?.to[cmd] === 'out') return;
        if (strict && learned?.exits && !learned.exits.includes(cmd)) return;
        exits[cmd] = to;
      });
      Object.entries(learned?.to ?? {}).forEach(([cmd, to]) => { if (to !== 'out' && state.graph.rooms[to]) exits[cmd] = to; });
      // 實測的邊取代圖上畫的、通往同一間卻不在出口裡的邊（圖上往 s、實際是 su）：兩條都留著，路線會挑到走不通的 s
      if (learned?.exits) {
        Object.entries(room.exits).forEach(([cmd, to]) => {
          if (!(cmd in learned.to) && !learned.exits.includes(cmd) && Object.values(learned.to).includes(to)) delete exits[cmd];
        });
      }
      rooms[key] = { ...room, exits };
    });
    return { rooms };
  }
  // 要走的邊還沒驗證、房間的出口也沒讀過：先 l 看一次（每個房間每次最多一次）
  function learnHere(here) {
    state.walkedTo = null;
    const token = state;
    state.looked.add(here);
    state.phase = 'look';
    state.learning = true;
    deps.notify();
    deps.ask('l', 'look').then(text => {
      if (state !== token) return;
      state.learning = false;
      learnExits(here, Parse.parseLook(text).exits);
      state.phase = 'plan';
      deps.notify();
    }).catch(() => { if (state === token) finish('看房間時出錯，已停止', { alert: true }); });
  }
  // 路線需要的邊在這個房間的出口裡找不到：把沒試過的出口一個一個試（每個房間每個指令只試一次）
  // want＝路線要走、但出口裡沒有的那個指令（圖上畫的方向）：試出口時先試和它相符的（圖上往 s，實際是 su／sd 這種上下坡）
  function startTrial(here, want) {
    state.walkedTo = null;
    state.trial = { room: here, cmd: null, want, stage: 'pick', waited: 0 };
    state.phase = 'trial';
    deps.notify();
  }
  // 氣夠才試：吃藥模式看吃藥門檻，自己回模式看有沒有在休息
  const enoughQi = () => (state.settings.healMode === 'rest' ? !state.resting : deps.kee() >= state.settings.eatBelow);
  // 走到地圖外：記成 out，用反方向走回來（走回來之前也要氣夠）；不知道反方向就停止並警報。
  // exploring 為真＝是試出口走出去的，走回來之後接著試下一個；否則走回來就結束
  function backOut(room, cmd, { exploring }) {
    state.walkedTo = null;
    learnEdge(room, cmd, 'out');
    const back = OPPOSITE[cmd];
    if (!back) { finish(`走到地圖外的房間，而且不知道怎麼走回來（${cmd}），已停止`, { alert: true }); return; }
    state.trial = { room, cmd, back, stage: 'back-send', waited: 0, exploring };
    state.phase = 'trial';
    deps.notify();
  }
  function trialTick() {
    const trial = state.trial;
    const here = deps.room();
    // 觸發規則還在送（像移開擋路的大石頭、再往前走）：先不試下一個出口、也不算逾時。觸發把人帶到別格就從那裡重新規劃，
    // 這一步不記成哪個出口的路（送出的方向是觸發的，不一定是這次試的那個）
    if (deps.triggerBusy?.()) { trial.triggered = true; return; }
    if (trial.triggered && here && here !== trial.room && state.graph.rooms[here] && (trial.stage === 'pick' || trial.stage === 'moving')) {
      // 觸發把人帶到路線要去的那一間：當成這一步走得通記下來，下次走到這裡直接送它（等觸發移石頭），不再試出口
      if (trial.want && buildGraph(false).rooms[trial.room]?.exits[trial.want] === here) learnEdge(trial.room, trial.want, here);
      noteArrival(trial.room, here);
      state.trial = null;
      state.phase = 'plan';
      return;
    }
    trial.waited += 1;
    if (trial.stage === 'pick') {
      if (!enoughQi()) {
        if (trial.waited > QI_WAIT_TICKS) { state.trial = null; skipTarget(state.goal, '氣一直太低，沒辦法試出口'); }
        return;
      }
      const learned = state.learned[trial.room];
      const tried = (state.tried[trial.room] ??= new Set());
      const fresh = (learned?.exits ?? []).filter(exit => !tried.has(exit) && !learned.to[exit]);
      const rank = exit => (trial.want && exit.startsWith(trial.want) ? (/^[ud]$/.test(exit.slice(trial.want.length)) ? 2 : 1) : 0);
      const cmd = [...fresh].sort((a, b) => rank(b) - rank(a))[0]; // 穩定排序：同級照 l 印的順序
      if (!cmd) { state.trial = null; if (trial.want && blocksEdge(trial.room, buildGraph(false).rooms[trial.room]?.exits[trial.want])) blockEdge(trial.room, trial.want, '試不出路'); else skipTarget(state.goal, '試不出路'); return; }
      tried.add(cmd);
      trial.cmd = cmd;
      trial.stage = 'moving';
      trial.waited = 0;
      sendOrStop(cmd, undefined, true);
    } else if (trial.stage === 'moving') {
      if (here && here !== trial.room) {
        if (!state.graph.rooms[here]) { backOut(trial.room, trial.cmd, { exploring: true }); return; }
        learnEdge(trial.room, trial.cmd, here);
        noteArrival(trial.room, here);
        state.trial = null; // 不論是不是預期的那一間，都用學到的邊重算
        state.phase = 'plan';
      } else if (here === trial.room) {
        if (trial.waited > stepTimeoutTicks()) { trial.stage = 'pick'; trial.waited = 0; } // 沒走成，換下一個
      } else if (trial.waited > 2 * MOVE_TIMEOUT_TICKS) {
        backOut(trial.room, trial.cmd, { exploring: true }); // 一直讀不到房間：多等一倍的時間才當成走進地圖上沒有的房間（地圖捲動可能慢）
      }
    } else if (trial.stage === 'back-send') {
      if (!enoughQi()) return;
      if (!sendOrStop(trial.back, undefined, true)) return;
      trial.stage = 'back';
      trial.waited = 0;
    } else if (here === trial.room) {
      if (trial.exploring) { trial.stage = 'pick'; trial.waited = 0; } else { state.trial = null; state.phase = 'plan'; }
    } else if (trial.waited > MOVE_TIMEOUT_TICKS) {
      finish('走到地圖外之後走不回來，已停止', { alert: true });
    }
  }

  // ---- 負重 ----
  // 打完怪撿了東西，下一次規劃前先用 i 看負重（loadMaxPercent，0＝不檢查）；超過就自動整理（sortOut）；前往與回程指令都沒填就停止並提醒去填
  // 打完一間（倒下至少一隻）算一間：還不知道負重、上次負重到保險線以上、或數到這次抽到的間數才看
  function countLoadRoom() {
    state.loadFought = false;
    state.loadRooms += 1;
    const { loadAlwaysPercent } = state.settings;
    const atSafetyLine = loadAlwaysPercent > 0 && state.load !== null && state.load >= loadAlwaysPercent;
    if (state.load === null || atSafetyLine || state.loadRooms >= state.loadEvery) state.loadDue = true;
  }
  const drawLoadEvery = () => randomInt(state.settings.loadCheckEveryMin, state.settings.loadCheckEveryMax);
  // 藥量（吃藥模式、有填藥的物品 id）：看負重的那次 i 順便數藥還剩幾個（同一個 id 的每一行加起來，身上沒有算 0），
  // 少於門檻就和吃藥後看到沒藥關鍵字一樣：先走到可 ride 格子，回家、停止、警報
  function medicineLow(text, here) {
    const { healMode, medicineItem, medicineMinCount } = state.settings;
    const id = String(medicineItem ?? '').trim().toLowerCase();
    if (healMode !== 'eat' || !id) return false;
    const count = Parse.parseInventory(text).filter(item => item.id.toLowerCase() === id).reduce((sum, item) => sum + Parse.quantityOf(item.name.replace(/^[*ˇ\s]+/, '')), 0);
    record(here, '藥量', `${medicineItem} 剩 ${count} 個（少於 ${medicineMinCount} 個就回家停止）`);
    if (count >= medicineMinCount) return false;
    state.phase = 'plan';
    retreatHome('medicine', `${medicineItem} 只剩 ${count} 個（少於 ${medicineMinCount} 個）`);
    return true;
  }
  function checkLoad(here) {
    const token = state;
    state.loadRooms = 0;
    state.loadEvery = drawLoadEvery();
    state.phase = 'look';
    state.checkingLoad = true;
    deps.notify();
    deps.ask('i', 'inventory').then(text => {
      if (state !== token) return;
      state.checkingLoad = false;
      const percent = Parse.parseLoad(text);
      if (percent === null) { console.warn('[catworld] 巡怪：讀不到負重（i 的輸出沒有「載重 N%」），這次不檢查'); record(here, '負重', '讀不到（i 的輸出沒有「載重 N%」），這次不檢查'); state.phase = 'plan'; deps.notify(); return; }
      state.load = percent;
      if (medicineLow(text, here)) return;
      const settings = state.settings;
      const loadText = `${percent}%（上限 ${settings.loadMaxPercent}%）`;
      if (percent < settings.loadMaxPercent) {
        const always = settings.loadAlwaysPercent > 0 && percent >= settings.loadAlwaysPercent;
        record(here, '負重', `${loadText}，繼續；${always ? `到 ${settings.loadAlwaysPercent}% 以上，每打完一間都看` : `打完 ${state.loadEvery} 間再看`}`);
        state.sorted = false;
        state.phase = 'plan';
        deps.notify();
        return;
      }
      record(here, '負重', `${loadText}，${settings.overloadAction === 'stop' ? '停止巡怪' : sortConfigured(settings) ? (state.sorted ? '整理過了還是超過，停止' : '去整理') : '沒填整理的指令，停止'}`);
      if (settings.overloadAction === 'stop') { finish(`負重 ${percent}% 已經超過 ${settings.loadMaxPercent}%，已停止（設定是超過就停止巡怪）`, { alert: true }); return; }
      if (sortConfigured(settings)) {
        if (state.sorted) { finish(`整理完負重還是 ${percent}%（要小於 ${settings.loadMaxPercent}%），已停止`, { alert: true }); return; }
        retreat('sort', token, at => sortOut(at, token));
        return;
      }
      finish(`負重 ${percent}% 已經超過 ${settings.loadMaxPercent}%，請先到設定頁「地圖巡怪」填好「整理：前往整理處」與「整理：回程」的指令`, { alert: true });
    }).catch(() => { if (state === token) finish('讀取負重時出錯，已停止', { alert: true }); });
  }
  // ---- 自動整理（永動機）----
  // 前往（路線與鑑定都寫在裡面，抓輸出裡的裝備區塊）、回程兩個指令只要填了任何一個就走這條：前往 → i → 把好東西 secure 標記或 give 給小號 → sell all → 回程 →
  // 確認還在這一區 → 回去繼續巡怪（下一次 plan 會再看一次負重）。任何一步沒成功就停止並警報，不賣東西
  // 跨區時這一區有填自己的整理回程指令就用它，沒填用原本的
  const sortReturn = settings => state.chain?.areas[state.chain.index].sortReturn || settings.returnCommand;
  const sortConfigured = settings => Boolean(settings.tripCommand || sortReturn(settings));
  const SORT_PHASE_TEXT = { trip: '前往整理處與鑑定', inventory: '看背包', keep: '標記或轉給小號', sell: '賣東西', look: '賣完看一下裝備', appraise: '去鑑定流程', back: '回到巡怪地圖' };
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const SORT_REPLY = { secure: /標記完成/, give: /你給/, put: /你將.+放進/ };
  // 送一個指令／巨集並等它送完；null＝巡怪已經停了或換了一次，false＝等太久
  function runStep(command, token) {
    return new Promise(resolve => {
      if (!command) { resolve(true); return; }
      let sent = false;
      let waited = 0;
      deps.send(command, () => { sent = true; });
      const poll = () => {
        if (state !== token) { resolve(null); return; }
        if (sent && !deps.macroRunning()) { resolve(true); return; }
        if ((waited += 1) > SORT_STEP_TICKS) { resolve(false); return; }
        setTimeout(poll, TICK_MS);
      };
      poll();
    });
  }
  // then：巡完一輪的整理，賣完不送回程指令，交給 then（送待命指令）；不算負重整理（不設 sorted、loadDue）
  async function sortOut(here, token, { then = null } = {}) {
    const settings = state.settings;
    const stage = name => { if (state === token) { state.phase = 'sort'; state.sortStage = name; deps.notify(); } };
    const fail = reason => { if (state === token) finish(reason, { alert: true }); };
    const now = deps.now();
    state.sortTimes = state.sortTimes.filter(at => now - at < 3600 * 1000);
    if (state.sortTimes.length >= settings.sortPerHour) { fail(`一小時內已經整理 ${state.sortTimes.length} 次，超過上限 ${settings.sortPerHour}，已停止`); return; }
    if (settings.altId && !SAFE_ID.test(settings.altId)) { fail(`小號 ID「${settings.altId}」不合法（只能英文、數字、空白、底線、點、單引號、連字號），已停止`); return; }
    state.sortTimes.push(now);
    // 整理做完之後：巡完一輪的整理交給 then；負重整理送回程指令、等回到這一區、設 sorted 與 loadDue
    const wrapUp = async () => {
      if (then) {
        record('-', '整理', '巡完一輪的整理做完，不回程');
        state.sortStage = null;
        then();
        return;
      }
      stage('back');
      const back = await runStep(sortReturn(settings), token);
      if (back === null) return;
      if (!back) { fail('回程的指令沒有送完，已停止'); return; }
      // 回到這一區才繼續（地圖捲動可能慢，多等一會）
      const inArea = () => deps.room()?.startsWith(`${state.area}/`);
      for (let waited = 0; waited <= 2 * MOVE_TIMEOUT_TICKS && !inArea(); waited += 1) {
        await pause(TICK_MS);
        if (state !== token) return;
      }
      if (!inArea()) { fail(`整理完回程後不在 ${state.area} 這一區（目前 ${deps.room() ?? '讀不到房間'}），已停止`); return; }
      state.sorted = true;
      state.loadDue = true;
      replan();
      state.phase = 'plan';
      state.sortCount += 1;
      deps.notify();
    };
    try {
      // 前往指令跑完前印出的輸出都抓下來（鑑定的裝備區塊在裡面）：好幾個地方要鑑定時，路線與鑑定指令全寫在前往指令裡
      let captured = '';
      const unwatchOut = deps.watch(text => { captured += text; });
      let ok;
      try {
        stage('trip');
        ok = await runStep(settings.tripCommand, token);
        if (ok === null) return;
        if (!ok) { fail('前往整理處的指令沒有送完，已停止'); return; }
        await pause(SORT_QUIET_MS);
      } finally { unwatchOut(); }
      if (ok === null || state !== token) return;
      // 用 waiter 鑑定流程：前往指令把人帶到 waiter，之後的鑑定、給小號、賣都交給去鑑定引擎，成功才回程（或交給 then）
      if (settings.sortViaAppraise === 'on') {
        stage('appraise');
        const result = await deps.appraise();
        if (state !== token) return;
        record('-', '整理', `用 waiter 鑑定流程${result.ok ? '' : ' 失敗'}：${result.reason}`);
        if (!result.ok) { fail(`整理（waiter 鑑定流程）失敗：${result.reason}`); return; }
        await wrapUp();
        return;
      }
      // 全賣模式：不看背包、不標記、不轉給小號，鑑定完直接 sell all（已手動標記的仍不會賣）
      let keep = [];
      const giveIds = giveList(settings);
      let items = [];
      let keepers = new Set();
      if (settings.sortKeep === 'none' && giveIds.length) {
        stage('inventory');
        items = Parse.parseInventory(await deps.ask('i', 'inventory'));
        if (state !== token) return;
      }
      if (settings.sortKeep !== 'none') {
        stage('inventory');
        items = Parse.parseInventory(await deps.ask('i', 'inventory'));
        if (state !== token) return;
        if (!items.length) { fail('讀不到背包（i 的輸出沒有物品），已停止，沒有賣東西'); return; }
        const picked = await deps.keepers(captured);
        if (state !== token) return;
        const keptText = picked.kept.length ? picked.kept.map(item => `${item.name}（${item.category}，${item.why}）`).join('、') : '無';
        record('-', '整理', `鑑定 ${picked.total} 件，主要武器 ${picked.mainWeapon || '未設定'}；留下：${keptText}`);
        keepers = new Set(picked.kept.map(item => item.name.replace(/\s+/g, '')));
        // 要留的：名稱對得上鑑定出的好裝備，而且還沒標記、不是穿著中的
        keep = items.filter(item => !item.marked && !item.worn && keepers.has(item.name.replace(/\s+/g, '')));
        stage('keep');
      }
      // 有填袋子：要留的與一律給小號的先 put 進袋子（從後往前、一次一件）；身上沒有袋子就照原本給小號或 secure。
      // 放不進去（袋子滿了或遊戲回別的）就不再放，重看背包，剩下的往下照原本給小號或 secure
      const giveLines = id => items.filter(item => !item.marked && !item.worn && item.id.toLowerCase() === id.toLowerCase());
      const otherwise = settings.altId ? '給小號' : '用 secure 標記';
      const toStash = keep.length || giveIds.some(id => giveLines(id).length);
      const bag = settings.sortBag && toStash ? bagItem(items, settings.sortBag) : null;
      if (settings.sortBag && toStash && !bag) record('-', '整理', `身上沒有袋子 ${settings.sortBag}，改${otherwise}`);
      let bagSafe = Boolean(bag?.marked);
      if (bag && !bag.marked) {
        // 袋子沒標記的話最後的 sell all 會連袋子帶裡面的東西一起賣掉，先 secure 它；標記不了就不用袋子
        const reply = await deps.ask(`secure ${settings.sortBag}`, 'secure');
        if (state !== token) return;
        record('-', '整理', `secure ${settings.sortBag}（袋子）→ ${reply.trim().split('\n')[0].slice(0, 40) || '沒有回應'}`);
        bagSafe = SORT_REPLY.secure.test(reply);
        if (!bagSafe) record('-', '整理', `袋子 ${settings.sortBag} 標記不了，不放袋子，改${otherwise}`);
      }
      if (bagSafe) {
        stage('bag');
        const puts = [
          ...[...keep].reverse().map(item => ({ ref: item.ref, name: item.name })),
          ...giveIds.flatMap(id => Array.from({ length: giveLines(id).reduce((sum, item) => sum + Parse.quantityOf(item.name), 0) }, () => ({ ref: id, name: id }))),
        ];
        for (const put of puts) {
          if (!SAFE_ID.test(put.ref)) { fail(`物品 ID「${put.ref}」不能放進指令，已停止，沒有賣東西`); return; }
          const command = `put ${put.ref} in ${settings.sortBag}`;
          const reply = await deps.ask(command, 'put');
          if (state !== token) return;
          record('-', '整理', `${command}（${put.name}）→ ${reply.trim().split('\n')[0].slice(0, 40) || '沒有回應'}`);
          if (!SORT_REPLY.put.test(reply)) { record('-', '整理', `袋子放不進去，剩下的改${otherwise}`); break; }
        }
        stage('inventory');
        items = Parse.parseInventory(await deps.ask('i', 'inventory'));
        if (state !== token) return;
        keep = items.filter(item => !item.marked && !item.worn && keepers.has(item.name.replace(/\s+/g, '')));
      }
      // 從背包後面往前送：give 掉的那件不在身上了，同 ID 排在後面的「ID N」會變成 N-1，倒著送前面的編號才不會跑
      for (const item of [...keep].reverse()) {
        if (!SAFE_ID.test(item.id)) { fail(`物品 ID「${item.id}」不能放進指令，已停止，沒有賣東西`); return; }
        const kind = settings.altId ? 'give' : 'secure';
        const command = settings.altId ? `give ${item.ref} to ${settings.altId}` : `secure ${item.ref}`;
        const reply = await deps.ask(command, kind);
        if (state !== token) return;
        // 送了哪個 ref、遊戲回什麼：物品常有好幾個 ID、i 只顯示第一個，同一個 ID 可能對到別件
        record('-', '整理', `${command}（${item.name}）→ ${reply.trim().split('\n')[0].slice(0, 40) || '沒有回應'}`);
        if (!SORT_REPLY[kind].test(reply)) { fail(`${kind === 'give' ? '轉給小號' : '標記'} ${item.name} 沒成功（遊戲回：${reply.trim().slice(0, 40) || '沒有回應'}），已停止，沒有賣東西`); return; }
      }
      // 一律給小號的物品：沒標記、沒穿著、ID 對得上的，有小號就一件給一次（遊戲的 give 一次一件，每次都送單純的 ID），沒小號就逐行 secure
      for (const id of giveIds) {
        const lines = items.filter(item => !item.marked && !item.worn && item.id.toLowerCase() === id.toLowerCase());
        const sends = settings.altId
          ? Array.from({ length: lines.reduce((sum, item) => sum + Parse.quantityOf(item.name), 0) }, () => ({ kind: 'give', command: `give ${id} to ${settings.altId}`, name: id }))
          : lines.map(item => ({ kind: 'secure', command: `secure ${item.ref}`, name: item.name }));
        for (const send of sends) {
          const reply = await deps.ask(send.command, send.kind);
          if (state !== token) return;
          record('-', '整理', `${send.command}（一律給小號：${send.name}）→ ${reply.trim().split('\n')[0].slice(0, 40) || '沒有回應'}`);
          if (!SORT_REPLY[send.kind].test(reply)) { fail(`${send.kind === 'give' ? '轉給小號' : '標記'} ${send.name} 沒成功（遊戲回：${reply.trim().slice(0, 40) || '沒有回應'}），已停止，沒有賣東西`); return; }
        }
      }
      stage('sell');
      await deps.ask('sell all', 'sell');
      if (state !== token) return;
      // 賣完不馬上回去：停 sortLookMinSec～sortLookMaxSec 秒（隨機），停到一部分時送一次 i 看身上的裝備。
      // 停的期間不送別的指令（看門狗只在送出指令後才計時），補氣照常（vitals 在 sort 階段也跑）
      const lookMs = (settings.sortLookMinSec + random() * (settings.sortLookMaxSec - settings.sortLookMinSec)) * 1000;
      if (lookMs > 0) {
        stage('look');
        record('-', '整理', `賣完停留 ${Math.round(lookMs / 1000)} 秒`);
        const before = lookMs * (0.2 + 0.3 * random());
        await pause(before);
        if (state !== token) return;
        await deps.ask('i', 'inventory');
        if (state !== token) return;
        await pause(lookMs - before);
        if (state !== token) return;
      }
      await wrapUp();
    } catch {
      fail('整理時出錯，已停止');
    }
  }

  // ---- 輪與輪之間 ----
  // 時間都用伺服器時間（毫秒）：deps.now()＋偏差。state.after 是「這一輪打下來的怪從什麼時候起重生」：
  // 等待之後開始的那一輪＝它等的那個重生本身（精確的整點，不能用算出來的時間，否則偏差差一點就會把同一個重生又算一次）；
  // 馬上開始的（按開始、或掃描太久而已過）＝現在。下一個重生＝after 之後的第一個 15 分鐘整點
  const nextSpawn = after => (Math.floor(after / RESPAWN_MS) + 1) * RESPAWN_MS;
  const hhmm = ms => {
    const date = new Date(ms + 8 * 3600 * 1000);
    return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`;
  };
  // 用 time 讀伺服器時間，回偏差（伺服器時間 − 電腦時鐘）；讀不到回 null。
  // timeKeepMin > 0 時量到的偏差沿用一段時間（隨機 2/3～4/3 倍），期間不再送 time；電腦時鐘被往回撥（現在比量的時候早）就當作過期
  let clock = null; // { offset, at, until }
  async function readOffset(settings) {
    // 先讀畫面左下角的時間（deps.uptimePhase：距上一個重生的毫秒，不送指令）。伺服器時間只有「在每個 15 分鐘裡的位置」可靠，
    // 所以回的是讓 (電腦時間 + 偏差) 對 15 分鐘取餘數等於它的最小偏差（落在 ±7.5 分鐘內），其餘程式照舊用 電腦時間 + 偏差
    if (settings?.timeSource !== 'command') {
      const phase = deps.uptimePhase?.();
      if (Number.isFinite(phase)) {
        const shift = (((phase - (deps.now() % RESPAWN_MS)) % RESPAWN_MS) + RESPAWN_MS) % RESPAWN_MS;
        return shift > RESPAWN_MS / 2 ? shift - RESPAWN_MS : shift;
      }
    }
    const keep = Number(settings?.timeKeepMin) || 0;
    const before = deps.now();
    if (keep > 0 && clock && before >= clock.at && before < clock.until) return clock.offset;
    const server = Parse.parseTime(await deps.ask('time', 'time'));
    if (server === null) return null;
    const offset = server - deps.now();
    clock = keep > 0 ? { offset, at: before, until: before + keep * 60 * 1000 * (2 / 3 + (random() * 2) / 3) } : null;
    return offset;
  }
  // 勾選的怪在這個區域記錄的房間（要在地圖上）；不在地圖上的列進略過清單
  // batch：房間 → 第幾批（0 起算）。mobs 是勾選的先後，每間房歸給第一個在那間出現的怪，所以同一間有兩種怪也只算一個目標
  function huntTargets(store, mobs, area, graph) {
    const found = mobs.map(mob => Collect.locate(store, mob).filter(place => place.area === area));
    const rooms = [...new Set(found.flatMap(places => places.flatMap(place => place.rooms.map(room => `${place.area}/${room}`))))];
    const batch = new Map();
    found.forEach((places, index) => places.forEach(place => place.rooms.forEach(room => { if (!batch.has(`${place.area}/${room}`)) batch.set(`${place.area}/${room}`, index); })));
    return { targets: new Set(rooms.filter(key => graph.rooms[key])), baseSkipped: rooms.filter(key => !graph.rooms[key]).map(key => ({ key, why: '不在地圖上' })), batch };
  }
  // 打怪前的補掃做完：用補掃之後的資料重新算目標房間，轉成一般的巡怪
  async function startHuntAfterPrescan() {
    const token = state;
    state.phase = 'look'; // 重讀資料的這一下不規劃路線
    deps.notify();
    let store;
    try { store = await deps.readStore(); } catch { if (state === token) finish('讀不到蒐集的怪物資料，已停止', { alert: true }); return; }
    if (state !== token) return;
    const { targets, baseSkipped, batch } = huntTargets(store, state.mobs, state.area, state.graph);
    if (!targets.size && !state.chain) { finish(`掃描完成（走過 ${state.visited.length} 間），但這一區沒有勾選的怪的房間`); return; }
    // 跨區時路線中途的補掃（resume）：這一輪照舊，只換回這一區的目標；按開始時的補掃：掃完才算第一輪開始
    const resume = state.resume;
    Object.assign(state, {
      scan: false, prescan: false, learn: state.baseSettings.learnExits === 'on', progressAt: state.ticks, resume: null,
      targets, batch, allTargets: new Set(targets), baseSkipped, skipped: [...baseSkipped], badEdges: new Set(), arrivals: new Set(), deferred: new Set(), retried: false,
      ...(resume ?? { round: 1, after: deps.now() + state.offset, waiting: null, ...roundFields(state.offset) }),
    });
    if (!targets.size) record(state.area, '略過區', '補掃完，這一區沒有勾選的怪的房間');
    if (resume) state.order = routeOrder(deps.room());
    else humanizeRound(deps.room());
    state.phase = 'plan';
    deps.notify();
  }
  // stats 是每輪摘要用的統計（startAt 是這一輪開始的伺服器時間）：sends 的時間是指令真正送出的那一刻（content.js 的送出佇列送完才呼叫 noteSent），
  // 不是引擎決定要送的時間，所以排隊等指令間隔、巨集拆出來的每一步都量得到
  const roundFields = offset => ({ late: new Set(), lateDone: new Set(), slips: { typos: 0, wrongWays: 0 }, detour: null, attacked: null, counterRoom: null, hostile: 0, attackers: new Set(), skips: 0, tries: 0, wrong: 0, blind: 0, handled: 0, visited: [], stats: { startAt: deps.now() + offset, sends: [], path: [], lookedCount: 0, mobRooms: 0 } });
  const noteSent = command => { state?.stats?.sends.push({ at: deps.now(), command }); };
  // 巡怪紀錄的「送出」行：送出佇列真的送出（或玩家自己送出）的每個指令；只在巡怪進行中、設定開著時記。
  // 聊天回覆、劇本、表情的內容可能含別人的 ID 或對話，只記來源
  const NO_TEXT_SOURCES = ['聊天回覆', '劇本', '表情'];
  // finger、give、tell 只留指令名（後面是玩家 ID 或密語內容，和每輪摘要一樣不記）
  const noteCommand = (command, source) => {
    if (!state || state.baseSettings.logCommands !== 'on') return;
    const where = deps.room() ?? '-';
    if (NO_TEXT_SOURCES.includes(source)) record(where, `送出（${source}）`);
    else record(where, '送出', `${command.replace(/^(finger|give|tell)\b.*$/i, '$1')}（${source}）`);
  };
  // 每輪摘要：寫進巡怪紀錄（組字在模組層的 summaryLines，手動紀錄也用它）
  function logRound() {
    const { startAt, sends, path, lookedCount, mobRooms } = state.stats;
    const routeKey = path.join('>');
    const lines = summaryLines({ startAt, sends, path, tail: `看了 ${lookedCount} 間，有怪 ${mobRooms} 間${state.baseSettings.humanize === 'on' ? `；打錯字 ${state.slips.typos} 次、走錯路 ${state.slips.wrongWays} 次` : ''}`, keepArea: !!state.chain });
    if (state.restReturn) {
      lines.push(`休息回來：跳過 ${state.restReturn.skip} 輪，回程花了 ${secText(state.restReturn.walkMs)} 秒`);
      state.restReturn = null;
    }
    if (state.lastRoute !== null) lines.push(`路線和上一輪${routeKey === state.lastRoute ? '相同' : '不同'}`);
    state.lastRoute = routeKey;
    lines.forEach(text => record('-', '輪摘要', `第 ${state.round} 輪：${text}`));
  }
  // ---- 擬人化：每輪的設定抖動與目標順序（humanize 開著、不是掃描才作用；關著 state.settings 就是原本的設定物件）----
  const clampTo = (value, min, max) => Math.min(max, Math.max(min, value));
  const swing = spread => (random() * 2 - 1) * spread;
  // 吃藥線、休息線在欄位的範圍內偏移 ±JITTER_LINE_POINTS 個百分點；floor 是不能低於的值
  const jitterLine = (key, value, floor = 0) => {
    const { min, max } = FIELDS.find(field => field.key === key);
    return clampTo(Math.round(value + swing(JITTER_LINE_POINTS)), Math.max(min, floor), max);
  };
  function roundSettings(base) {
    const out = { ...base };
    if (base.stopBeforeSpawnSec >= JITTER_STOP_MIN_SEC) out.stopBeforeSpawnSec = Math.round(base.stopBeforeSpawnSec * (1 + swing(JITTER_STOP_RATIO)));
    if (base.healMode === 'eat') {
      // 吃藥線原本高於危險線的話要維持，不然會先回家、永遠吃不到藥
      out.eatBelow = jitterLine('eatBelow', base.eatBelow, base.eatBelow > base.dangerBelow ? base.dangerBelow + 1 : 0);
    } else {
      out.restBelow = jitterLine('restBelow', base.restBelow);
      // 不能高過「回到 %」（設定的休息線已經等於或高過它時不往上抖），不然休息與繼續會來回跳
      out.restBelow = Math.min(out.restBelow, base.restBelow < base.restResume ? base.restResume - 1 : base.restBelow);
      if (out.dangerBelow >= out.restBelow) out.dangerBelow = out.restBelow - 1; // 危險線一定低於休息線
    }
    return out;
  }
  // 兩間房之間的步數（走不到是 null），結果記起來；擬人化與最短路線排順序都用它
  function stepsBetween(graph) {
    const memo = new Map();
    return (a, b) => {
      if (a === b) return 0;
      const id = `${a}|${b}`;
      if (!memo.has(id)) { const way = Route.route(graph, a, b); memo.set(id, way ? way.length : null); }
      return memo.get(id);
    };
  }
  // 這一輪的目標順序：從現在的位置起，每次在剩下的目標裡抽一個，越近機率越高（權重 1/(步數+1)²）；
  // 開了整批排最短路線或依怪分批時，基準是 routeParts 排的順序，抽籤只在每一批裡面做、不跨批，下一批從上一批最後走得到的那間接著抽；
  // 都沒開時整批是一批，基準是「最近的先」。排出來的總步數超過基準的 ORDER_STEPS_CAP 倍就不用（有開關回基準順序，沒開關回 null，照原本最近的先走）
  function planOrder(from) {
    const graph = state.graph;
    const keys = [...state.targets];
    if (keys.length < 2 || !from || !graph.rooms[from]) return null;
    const dist = stepsBetween(graph);
    const parts = shortestOn() || batchOn() ? routeParts(from) : null;
    const groups = parts ?? [keys];
    const walk = choose => {
      const order = [];
      let at = from;
      let total = 0;
      groups.forEach(group => {
        const left = [...group];
        let reach = at;
        while (left.length) {
          const reachable = left.filter(key => dist(at, key) !== null);
          const key = reachable.length ? choose(at, reachable) : left[0];
          total += dist(at, key) ?? 0;
          order.push(key);
          left.splice(left.indexOf(key), 1);
          if (dist(at, key) !== null) reach = key;
          at = key;
        }
        at = reach;
      });
      return { order, total };
    };
    const baseOrder = parts?.flat();
    const nearest = walk(baseOrder
      ? (at, list) => list.reduce((best, key) => (baseOrder.indexOf(key) < baseOrder.indexOf(best) ? key : best))
      : (at, list) => list.reduce((best, key) => (dist(at, key) < dist(at, best) ? key : best)));
    const drawn = walk((at, list) => {
      const sorted = [...list].sort((a, b) => dist(at, a) - dist(at, b));
      const weights = sorted.map(key => 1 / (dist(at, key) + 1) ** 2);
      let rest = random() * weights.reduce((sum, weight) => sum + weight, 0);
      return sorted.find((key, i) => (rest -= weights[i]) < 0) ?? sorted[sorted.length - 1];
    });
    return drawn.total > nearest.total * ORDER_STEPS_CAP ? (baseOrder ? nearest.order : null) : drawn.order;
  }
  const humanizeOn = () => state.baseSettings.humanize === 'on' && !state.scan && !state.scholar;
  const shortestOn = () => state.baseSettings.shortestRoute === 'on' && !state.scan && !state.scholar;
  const batchOn = () => state.baseSettings.batchByMob === 'on' && !state.scan && !state.scholar;
  // 從 from 出發、不用回起點，對 keys 找總步數最少的順序（Held-Karp 動態規劃）；從 from 走不到的排最後
  function shortestOrder(from, keys, dist) {
    const gap = (a, b) => dist(a, b) ?? SHORTEST_GAP;
    const list = keys.filter(key => dist(from, key) !== null);
    const lost = keys.filter(key => !list.includes(key));
    const n = list.length;
    if (!n) return lost;
    const cost = Array.from({ length: 1 << n }, () => new Array(n).fill(Infinity));
    const prev = Array.from({ length: 1 << n }, () => new Array(n).fill(-1));
    list.forEach((key, i) => { cost[1 << i][i] = dist(from, key); });
    for (let mask = 1; mask < 1 << n; mask += 1) {
      for (let last = 0; last < n; last += 1) {
        if (!(mask & (1 << last)) || cost[mask][last] === Infinity) continue;
        for (let next = 0; next < n; next += 1) {
          if (mask & (1 << next)) continue;
          const total = cost[mask][last] + gap(list[last], list[next]);
          const bigger = mask | (1 << next);
          if (total < cost[bigger][next]) { cost[bigger][next] = total; prev[bigger][next] = last; }
        }
      }
    }
    const full = (1 << n) - 1;
    let last = cost[full].reduce((best, value, i) => (value < cost[full][best] ? i : best), 0);
    const order = [];
    for (let mask = full; last >= 0; ) { order.unshift(list[last]); const before = prev[mask][last]; mask &= ~(1 << last); last = before; }
    return [...order, ...lost];
  }
  // 每次挑最近的（走不到的排最後）：分批但沒開最短路線時，每一批內部的順序
  function nearestOrder(from, keys, dist) {
    const left = [...keys];
    const order = [];
    for (let at = from; left.length; ) {
      const next = left.reduce((best, key) => ((dist(at, key) ?? Infinity) < (dist(at, best) ?? Infinity) ? key : best), left[0]);
      order.push(next);
      left.splice(left.indexOf(next), 1);
      if (dist(at, next) !== null) at = next;
    }
    return order;
  }
  // 整批排最短路線與依怪分批共用的排法：沒分批就是全部目標一批；分批時照 state.batch 的批號，一批排完換下一批，
  // 下一批從上一批「最後走得到的那間」接著排（走不到的排在批內最後，會被略過，人不會停在那裡）。
  // 沒分批時目標不到兩間不排、超過 SHORTEST_MAX 間退回挑最近的（回 null）；分批時某一批超過 SHORTEST_MAX 間只有那一批退回挑最近的
  function routeParts(from) {
    const graph = state.graph;
    const keys = [...state.targets];
    if (keys.length < 2 || !from || !graph.rooms[from]) return null;
    const batched = batchOn();
    const shortest = shortestOn();
    if (!batched && keys.length > SHORTEST_MAX) { record(state.area, '路線', `目標 ${keys.length} 間，超過 ${SHORTEST_MAX} 間，算不出最短路線，每次挑最近的`); return null; }
    const groups = batched ? [...new Set(keys.map(key => state.batch.get(key) ?? 0))].sort((a, b) => a - b).map(number => keys.filter(key => (state.batch.get(key) ?? 0) === number)) : [keys];
    const dist = stepsBetween(graph);
    const parts = [];
    let at = from;
    groups.forEach(group => {
      let part;
      if (shortest && group.length <= SHORTEST_MAX) part = shortestOrder(at, group, dist);
      else {
        if (shortest) record(state.area, '路線', `這一批目標 ${group.length} 間，超過 ${SHORTEST_MAX} 間，算不出最短路線，這一批每次挑最近的`);
        part = nearestOrder(at, group, dist);
      }
      parts.push(part);
      at = [...part].reverse().find(key => dist(at, key) !== null) ?? at;
    });
    return parts;
  }
  function planRoute(from) {
    const parts = routeParts(from);
    if (!parts) return null;
    const text = parts.map(part => part.map(key => key.split('/').pop()).join('→')).join('｜');
    record(state.area, '路線', `目標順序 ${text}${shortestOn() ? '（最短）' : '（依怪分批）'}`);
    return parts.flat();
  }
  // 擬人化紀錄裡的目標順序：分批時一批一批用「｜」隔開（批號看 state.batch，順序本來就是一批排完才換下一批）
  function orderText(order) {
    if (!order) return '最近的先';
    const name = key => key.split('/').pop();
    if (!batchOn()) return order.map(name).join('→');
    const parts = [];
    order.forEach((key, i) => {
      if (i && (state.batch.get(key) ?? 0) === (state.batch.get(order[i - 1]) ?? 0)) parts[parts.length - 1].push(name(key));
      else parts.push([name(key)]);
    });
    return parts.map(part => part.join('→')).join('｜');
  }
  // 這一輪（或這一區）開始時排目標順序：擬人化開著照擬人化的，否則整批排最短路線或依怪分批開著就照 planRoute 排，都沒開是 null（每次挑最近的）
  const routeOrder = from => (humanizeOn() ? planOrder(from) : shortestOn() || batchOn() ? planRoute(from) : null);
  // 離開路線又回來（整理、跟書生）之後人的位置變了：從現在的房間把剩下的目標重排。
  // 擬人化只有在整批排最短路線或依怪分批開著時才重排（重抽一次，基準跟著新位置走）；都沒開的擬人化順序不重抽
  function replan() {
    if (!shortestOn() && !batchOn()) return;
    state.order = routeOrder(deps.room());
    if (humanizeOn()) record(state.area, '擬人化', `重排：目標順序 ${orderText(state.order)}`);
  }
  // 每一輪開始時呼叫（按開始、打怪前補掃完、等完重生）：換這一輪用的設定、排這一輪的順序，寫一行紀錄。
  // state.settings 是這一輪用的設定：擬人化開著時是 baseSettings（使用者存的）抖動過的副本，關著時就是 baseSettings 本身
  function humanizeRound(from) {
    const base = state.baseSettings;
    const on = humanizeOn();
    state.settings = on ? roundSettings(base) : base;
    state.order = routeOrder(from);
    if (!on) return;
    const now = state.settings;
    const line = base.healMode === 'eat' ? `吃藥線 ${now.eatBelow}%` : `休息線 ${now.restBelow}%`;
    record('-', '擬人化', `本輪：目標順序 ${orderText(state.order)}；重生前停打 ${now.stopBeforeSpawnSec} 秒；${line}；危險線 ${now.dangerBelow}%`);
  }
  // 可以停的點偶爾（PAUSE_CHANCE）在送下一個指令前多停 PAUSE_MIN_MS～PAUSE_MAX_MS（3～7 秒）。只放在「到房間後、看房間之前」和「打完一隻後、重數之前」
  // （撿屍指令已經先送出），走路途中絕不停（移動逾時只有 5 秒）；停頓在引擎裡等，所以指令真正送出的時間（每輪摘要用的）自然包含它。
  // 呼叫端在 await 之後要確認這一次巡怪還在
  async function humanPause(here, when) {
    if (!humanizeOn()) return;
    const roll = random(); // 一次抽籤：小於機率才停，同一個值縮放到 0～1 就是這次停多久
    if (roll >= PAUSE_CHANCE) return;
    const ms = PAUSE_MIN_MS + (roll / PAUSE_CHANCE) * (PAUSE_MAX_MS - PAUSE_MIN_MS);
    record(here, '停頓', `${(ms / 1000).toFixed(1)} 秒（${when}）`);
    await new Promise(resolve => setTimeout(resolve, ms));
  }
  // 習慣指令（habitAfterArrive／habitAfterKill）：humanize 開著、不是掃描、兩個欄位有填才作用，在長停頓的兩個點各抽一次，依百分比最多送一個白名單內的無害指令（走 deps.send，來源 hunt）。
  // 到房間後的那一個放在「看完房間之後」而不是之前：habit l 的回應會被房間判斷（抵達描述的緩衝、自己的 l）當成房間描述；打完一隻後的放在撿屍指令之後。
  // 打完一隻後還要重數時（mergeLook）抽到 l 不另外送：緊接著的重數本來就會送 l，連送兩個 l 太不自然；只記「l 併入重數」，抽籤照常消耗，其他指令照送。
  // 送出後再等 ARRIVAL_QUIET_TICKS 個 tick 讓回應印完，免得它混進下一步走路的描述緩衝；走路途中絕不送。呼叫端在 await 之後要確認這一次巡怪還在
  async function humanHabit(token, here, when, { mergeLook = false } = {}) {
    if (!humanizeOn()) return;
    const list = habitList(state.baseSettings[when === '到房間後' ? 'habitAfterArrive' : 'habitAfterKill']);
    if (!list.length) return;
    const roll = random() * 100;
    let upto = 0;
    const hit = list.find(item => { upto += item.percent; return roll < upto; });
    if (!hit) return;
    if (mergeLook && hit.command === 'l') { record(here, '習慣指令', `l 併入重數（${when}）`); return; }
    const sent = { done: false };
    if (!deps.send(hit.command, () => { sent.done = true; })) return;
    record(here, '習慣指令', `${hit.command}（${when}）`);
    let waited = 0;
    for (; !sent.done && waited < CORPSE_WAIT_TICKS; waited += 1) {
      await sleepTick();
      if (state !== token) return;
    }
    for (let quiet = 0; quiet < ARRIVAL_QUIET_TICKS; quiet += 1) {
      await sleepTick();
      if (state !== token) return;
    }
    recordWait((waited + ARRIVAL_QUIET_TICKS) * TICK_MS, `送出習慣的 ${hit.command} 後等回應`);
  }
  // ---- 擬人化的失誤：打錯字、故意走錯路（humanize 開著、不是掃描才作用；機率 0＝不作用）----
  // 打錯字：把指令最後一個字母重複一次（ee、ll、fingerr：不是任何方向或常用指令，遊戲回「什麼﹖」）；只用在走路、l、finger，戰鬥與補氣的指令不打錯
  const typoOf = command => command + command.slice(-1);
  const typoDelay = () => TYPO_DELAY_MS[0] + random() * (TYPO_DELAY_MS[1] - TYPO_DELAY_MS[0]);
  const typoRoll = () => humanizeOn() && random() * 100 < (state.baseSettings.typoPercent || 0);
  // l、finger 用：先送打錯的、等一下才真的送（呼叫端在 await 之後要確認這一次巡怪還在；送不出去回空字串）
  async function askHuman(token, command, kind) {
    if (typoRoll()) {
      const [verb, ...rest] = command.split(' ');
      const typo = [typoOf(verb), ...rest].join(' ');
      if (!sendOrStop(typo)) return '';
      state.slips.typos += 1;
      record(deps.room() ?? '-', '擬人化', `打錯字 ${typo} → ${command}`);
      await new Promise(resolve => setTimeout(resolve, typoDelay()));
      if (state !== token) return '';
    }
    return deps.ask(command, kind);
  }
  // 故意走錯路：挑一個旁邊不在路線上的出口（在地圖上、不是目標、那間有路回來），走進去再走回來。回 { cmd, to, back } 或 null
  function wrongWayPick(here, graph, route, goalCmd) {
    if (!humanizeOn() || !(state.baseSettings.wrongWayPercent > 0) || state.slips.wrongWays >= WRONG_WAY_MAX) return null;
    if (route.way.length < 2 || state.resting) return null;
    const percent = deps.kee();
    if (!Number.isFinite(percent) || percent < WRONG_WAY_MIN_QI) return null;
    if (random() * 100 >= state.baseSettings.wrongWayPercent) return null;
    const options = Object.entries(graph.rooms[here].exits)
      .filter(([cmd, to]) => cmd !== goalCmd && to !== here && !state.targets.has(to) && graph.rooms[to])
      .map(([cmd, to]) => ({ cmd, to, back: Object.entries(graph.rooms[to].exits).find(([, target]) => target === here)?.[0] }))
      .filter(option => option.back);
    return options.length ? options[Math.floor(random() * options.length)] : null;
  }
  // 最短路線不只一條時，第一步在「走完全程一樣長」的出口裡隨機挑一個；關著、掃描時走原本那條
  function firstStep(route, here) {
    if (!humanizeOn()) return route.way[0];
    const steps = Object.entries(route.graph.rooms[here].exits).filter(([, to]) => {
      if (to === route.key) return route.way.length === 1;
      const rest = Route.route(route.graph, to, route.key);
      return rest && rest.length === route.way.length - 1;
    }).map(([cmd]) => cmd);
    return steps.length > 1 ? steps[Math.floor(random() * steps.length)] : route.way[0];
  }

  // ---- 擬人化：掛機休息（跳過整輪）。擬人化開著、輪與輪之間開著、有填「休息後回到巡怪區的指令」才作用 ----
  // 輪數讀 baseSettings（每輪抖動的 state.settings 不動它，但休息是跨輪的事）
  const drawRestAfter = () => { const { restEveryMin, restEveryMax } = state.baseSettings; return randomInt(restEveryMin, restEveryMax); };
  // 每個跑完的一輪算一次（會動 sinceRest、第一次還會抽輪數），數到抽好的輪數就休息（第一次抽在第一輪跑完時，所以一定要先跑滿 restEveryMin 輪）。
  // 回程指令一律讀 baseSettings：它不是每輪抖動的設定，休息與否也和這一輪的 state.settings 無關
  const countRoundForRest = () => {
    if (!humanizeOn() || !state.baseSettings.restReturnCommand) return false;
    state.sinceRest += 1;
    state.restAfter ??= drawRestAfter();
    return state.sinceRest >= state.restAfter;
  };
  // 開始休息：抽要跳過幾輪。回家指令在待命指令（可能是巨集）跑完之後才送（waitTick），免得兩個交錯；
  // 回家指令和待命指令一樣就不再送一次，待命指令這一輪結束時已經送過了
  function beginRest() {
    const { restSkipMin, restSkipMax } = state.baseSettings;
    const skip = randomInt(restSkipMin, restSkipMax);
    const { homeCommand, standbyCommand } = state.settings;
    state.rest = { skip, homed: !homeCommand || homeCommand === standbyCommand };
    record('-', '休息', `跳過 ${skip} 輪`);
  }
  // 休息結束時等氣到哪裡才送回程指令：吃藥模式是吃藥線（在家 vitals 低於它會吃藥），自己回模式是休息線（低於它在家會休息、
  // 休息中要等回到「回到 %」才解除）；兩種都只看設定頁上看得到的欄位
  const returnQiLine = () => {
    const settings = state.settings;
    if (settings.healMode === 'eat') return settings.eatBelow;
    return state.resting ? settings.restResume : settings.restBelow;
  };
  const qiBack = () => {
    const percent = deps.kee();
    return percent >= returnQiLine() && !(state.settings.healMode === 'rest' && state.resting);
  };
  // 等到的那個重生：休息中就先走回巡怪區（再開始下一輪），否則直接開始下一輪
  // 不在休息、但人不在巡怪地圖上（待命指令帶你離開，例如 ride 回城）：也先送「回到巡怪區的指令」走回去；沒填就停止並警報
  // 跨區整理完在整理處等的那一輪（chain.toFirst）：下一輪的巡怪區是第一區
  const huntHome = () => (state.chain?.toFirst ? state.chain.areas[0].area : state.area);
  const awayFromHunt = () => !deps.room()?.startsWith(`${huntHome()}/`);
  // 回到第一區之後才讀它的地圖、換過去（人在那一區時地圖一定讀得到）；不是這種情況直接回 true
  async function landFirst(token) {
    if (!state.chain?.toFirst) return true;
    state.chain.toFirst = false;
    return enterArea(token, 0, { defer: true });
  }
  function startRound(after, offset) {
    if (!state.rest && !awayFromHunt()) {
      const token = state;
      landFirst(token).then(ok => { if (ok && state === token) beginRound(after, offset); }).catch(() => { if (state === token) finish('換區時出錯，已停止', { alert: true }); });
      return;
    }
    if (!state.rest && !state.baseSettings.restReturnCommand) { finish(`等完重生，人不在巡怪區（${huntHome()}；目前 ${deps.room() ?? '讀不到房間'}），沒填「回到巡怪區的指令」，已停止`, { alert: true }); return; }
    const token = state;
    returnFromRest(token, after, offset).catch(() => { if (state === token) finish('休息後走回巡怪區時出錯，已停止', { alert: true }); });
  }
  // 休息結束（或待命時人離開了巡怪地圖）的那個重生整點：等氣回到「回到 %」（在家補氣照常，vitals 每秒都在跑）→ 送回程指令 → 等到地圖房間回到巡怪區（巨集跑完）→ 一般的開始一輪。
  // 氣一直沒回到、或回程後一直回不到巡怪區就停止並警報，不重送回程指令；每個 await 之後要確認這一次巡怪還在
  async function returnFromRest(token, after, offset) {
    state.waiting = null;
    state.phase = 'return';
    state.returnStage = 'qi';
    const when = state.rest ? '休息結束後' : '等完重生後';
    for (let waited = 0; !qiBack(); waited += 1) {
      if (waited >= RETURN_QI_WAIT_TICKS) { finish(`${when}氣一直沒回到 ${returnQiLine()}%，已停止（回程指令沒有送）`, { alert: true }); return; }
      await sleepTick();
      if (state !== token) return;
    }
    state.returnStage = 'walk';
    const secs = RETURN_WALK_TICKS / TICKS_PER_SEC;
    const walkMs = await walkToArea(token, state.baseSettings.restReturnCommand, huntHome(), {
      unsent: `${when}回到巡怪區的指令 ${secs} 秒內沒有送出（指令被擋住，或 @巨集 讀不到），已停止`,
      missed: `${when}送出回到巡怪區的指令，${secs} 秒內沒有回到巡怪區（${huntHome()}），已停止`,
    });
    if (walkMs === null) return;
    if (!await landFirst(token) || state !== token) return;
    record('-', state.rest ? '休息' : '待命', `回到巡怪區，回程花了 ${secText(walkMs)} 秒`);
    if (state.rest) state.restReturn = { skip: state.rest.skip, walkMs };
    Object.assign(state, { rest: null, sinceRest: 0, restAfter: null, returnStage: null }); // 下一次休息的輪數重新抽
    beginRound(after, offset);
  }

  // 送出一個指令（可以是巨集）走到某一區：等指令真的送出、巨集跑完、地圖房間在那一區，到了再等 RETURN_SETTLE_TICKS 讓地圖穩定。
  // 休息回程與跨區換區用。逾時分兩段：指令還沒送出（被佇列擋住、或參照的巨集讀不到而什麼都沒送）另外算；
  // 送出之後只算巨集跑完的 tick（巨集自己的 @等待 不算）。沒送出、沒走到都停止並警報（texts.unsent／texts.missed），不重送；
  // 停止之前先把原因交給 texts.failed（選填，寫紀錄用）
  // 回傳花的毫秒數（量到第一次到那一區為止）；停止了或這一次巡怪已經不在就回 null
  async function walkToArea(token, command, area, texts) {
    const sentAt = deps.now();
    let sent = false;
    let arrivedAt = null;
    if (!sendOrStop(command, () => { sent = true; })) return null;
    const inArea = () => !!deps.room()?.startsWith(`${area}/`);
    let unsent = 0;
    for (let waited = 0; !(sent && !deps.macroRunning() && inArea()); ) {
      if (sent && arrivedAt === null && inArea()) arrivedAt = deps.now();
      if (!sent) unsent += 1;
      else if (!deps.macroRunning()) waited += 1;
      const reason = unsent >= RETURN_WALK_TICKS ? texts.unsent : waited >= RETURN_WALK_TICKS ? texts.missed : null;
      if (reason) {
        // 沒走到：寫出人在哪一格，指令把人帶到別的地方（例如跨區時回到巡怪區的指令帶到別區）一看就知道
        const where = reason === texts.missed ? deps.room() : null;
        const text = where && !where.startsWith(`${area}/`) ? `${reason}（人在 ${where}，不是 ${area}，請檢查這個指令會不會走到 ${area}）` : reason;
        texts.failed?.(text);
        finish(text, { alert: true });
        return null;
      }
      await sleepTick();
      if (state !== token) return null;
    }
    arrivedAt ??= deps.now();
    for (let i = 0; i < RETURN_SETTLE_TICKS; i += 1) {
      await sleepTick();
      if (state !== token) return null;
    }
    return arrivedAt - sentAt;
  }

  // ---- 跨區巡怪（state.chain：路線、現在是第幾區 index、正在走向第幾區 to）----
  // 進入路線的第 index 區（角色已經在那一區）：讀那一區的地圖與那一區勾的怪（面板「選怪」那一份），換成那一區的目標房間。
  // 「打怪前補掃」開著、這一區有沒有圖資的房間（mapVisited 沒有的）就先補掃它們，掃完（startHuntAfterPrescan）再打這一區；
  // defer＝回到第一區之後要先待命等重生，補掃留到下一輪開始（beginRound）才做。
  // 這一輪處理過幾間（handled）、每輪摘要的統計不重設，一輪是整條路線；回傳是否成功（停止了回 false）
  async function enterArea(token, index, { defer = false } = {}) {
    const area = state.chain.areas[index].area;
    const graph = Route.parseArea(deps.areaHtml(area));
    const [target, store, known] = await Promise.all([deps.target(area), deps.readStore(), state.baseSettings.prescan === 'on' ? deps.visited?.() : null]);
    if (state !== token) return false;
    if (!Object.keys(graph.rooms).length) { finish(`讀不到 ${area} 的地圖，已停止`, { alert: true }); return false; }
    const mobs = target?.mobs ?? [];
    const { targets, baseSkipped, batch } = huntTargets(store, mobs, area, graph);
    Object.assign(state, {
      area, graph, mobs, targets, batch, allTargets: new Set(targets), baseSkipped, skipped: [...baseSkipped],
      // 走不通的邊與走進過的路（鍵都帶區域）整次巡怪都留著：跨區回到同一區時，單行道不用再試一次
      badEdges: state.scan ? new Set() : state.badEdges, arrivals: state.scan ? new Set() : state.arrivals,
      walkedTo: null, goal: null, expected: null, from: null, waited: 0, skips: 0, tries: 0, wrong: 0, blind: 0,
    });
    state.chain.index = index;
    state.order = routeOrder(deps.room());
    if (humanizeOn()) record(area, '擬人化', `本區：目標順序 ${orderText(state.order)}`);
    record(area, '目標房間', `${[...targets].join(' ') || '（沒有）'}；怪 ${mobs.join('、') || '（沒勾）'}`);
    baseSkipped.forEach(item => record(item.key, '略過', item.why));
    const unscanned = known ? Object.keys(graph.rooms).filter(key => !normalizeVisited(known)[key]) : [];
    if (unscanned.length) {
      if (defer) state.chain.pendingScan = unscanned;
      else scanArea(unscanned);
    } else if (!targets.size) record(area, '略過區', '這一區沒有勾選的怪的房間');
    return true;
  }
  // 跨區時一區的補掃：照街景模式走這些房間（照實際出口、不打、不問人），掃完 startHuntAfterPrescan 轉回打這一區；
  // 補掃走過的房間不算這一輪處理過的、也不進每輪摘要（resume 記下補掃前的 handled、visited 與統計的複本，掃完放回去）
  function scanArea(rooms) {
    Object.assign(state, {
      scan: true, prescan: true, learn: true, targets: new Set(rooms), baseSkipped: [], skipped: [], deferred: new Set(), retried: false,
      resume: { handled: state.handled, visited: [...state.visited], stats: { ...state.stats, sends: [...state.stats.sends], path: [...state.stats.path] } }, progressAt: state.ticks, lastRoom: null, order: null,
    });
    record(state.area, '補掃', `${rooms.length} 間沒有圖資的房間：${rooms.join(' ')}`);
  }
  // 送換區指令走到路線的第 to 區（共用 walkToArea：沒送出、沒走到都停止並警報，不重送），到了就進入那一區
  async function changeArea(token, to, command, options) {
    const from = state.area;
    const area = state.chain.areas[to].area;
    state.phase = 'area';
    state.chain.to = to;
    deps.notify();
    const secs = RETURN_WALK_TICKS / TICKS_PER_SEC;
    const walkMs = await walkToArea(token, command, area, {
      unsent: `換區指令（${from} → ${area}）${secs} 秒內沒有送出（指令被擋住，或 @巨集 讀不到），已停止`,
      missed: `送出換區指令，${secs} 秒內沒有走到下一區（${area}），已停止`,
      failed: reason => record('-', '換區', `${from} → ${area} 沒有成功：${reason}`),
    });
    if (walkMs === null) return false;
    record('-', '換區', `${from} → ${area}，花了 ${secText(walkMs)} 秒`);
    const entered = await enterArea(token, to, options);
    if (entered) state.chain.to = null; // 讀完那一區才清掉：讀的期間面板仍寫「換區，走向…」
    return entered;
  }
  // 跨區時一區巡完：還有下一區就換過去接著巡；最後一區巡完就回到第一區，再照單區的方式待命、等重生（after 是之後要做的事）
  // home＝不管在第幾區，直接送回到第一區的指令（重生前停打）
  function nextArea(after, { home = false } = {}) {
    const token = state;
    const { index, areas, moves, back } = state.chain;
    const last = home || index >= areas.length - 1;
    changeArea(token, last ? 0 : index + 1, last ? back : moves[index], { defer: last })
      .then(ok => { if (ok && state === token) after(); })
      .catch(() => { if (state === token) finish('換區時出錯，已停止', { alert: true }); });
  }
  const huntArea = () => { state.phase = 'plan'; deps.notify(); };
  // 一輪結束（含重生前停打）：這一區有記可 ride 的格子就先走到最近的一格（retreat；人不在巡怪地圖上就原地），
  // 「巡完一輪就整理」開著就從那裡去整理、賣完不回程，接著送待命指令（是巨集的話等它跑完）；
  // countRest：跑完的一輪才數要不要掛機休息（重生前停打不算）。之後 waitTick 校準、等重生
  // firstArea：跨區時整理完不走回第一區，記下下一輪從第一區開始（chain.toFirst，重生時走回第一區才換過去，見 startRound）再待命
  function standbyAfterRound({ countRest = true, firstArea = false } = {}) {
    const token = state;
    const standby = () => {
      if (state !== token) return;
      if (state.settings.standbyCommand && !sendOrStop(state.settings.standbyCommand)) return;
      if (countRest && countRoundForRest()) beginRest();
      state.phase = 'standby';
      deps.notify();
    };
    const settle = () => {
      if (state !== token) return;
      if (firstArea) state.chain.toFirst = true;
      standby();
    };
    const sortFirst = roundSorting(state.settings) && sortConfigured(state.settings);
    const next = () => {
      if (state !== token) return;
      if (!sortFirst) { settle(); return; }
      sortOut(deps.room(), token, { then: settle });
    };
    if (!state.graph.rooms[deps.room()]) { next(); return; }
    retreat(sortFirst ? 'roundSort' : 'standby', token, next);
  }

  // 沒開「等下一個重生」、這一輪處理過房間，而且「巡完一輪就整理」開著並有設定整理：走到可 ride 的格子（沒記就原地）整理，賣完不回程，直接停止（正常結束，不警報）
  function sortThenStop() {
    const token = state;
    const done = () => { if (state === token) finish('巡完、整理完，已停止'); };
    const next = () => { if (state === token) sortOut(deps.room(), token, { then: done }); };
    if (!state.graph.rooms[deps.room()]) { next(); return; }
    retreat('roundSort', token, next);
  }

  // ---- 找書生模式（start({ scholar: true })）----
  // 每個重生整點起的時間窗內，照最近的先走巡這一區記成戶外的格子，只讀描述；遇到書生（描述有他、或書生助手在處理）就停步，等助手處理完；
  // 時間窗到了（或遇到書生處理完）就送待命指令、等下一個重生。跟隨、給物品是 content.js 的書生助手，這裡不重做
  function beginScholarWindow(after, offset) {
    const sc = state.scholar;
    Object.assign(sc, { active: true, found: null, idle: false, busySeen: false, offset, startAt: Math.floor(after / RESPAWN_MS) * RESPAWN_MS });
    sc.endAt = sc.startAt + state.baseSettings.scholarWindowSec * 1000;
    record(state.area, '找書生', `時間窗開始（${state.baseSettings.scholarWindowSec} 秒，從 ${hhmm(sc.startAt)} 重生起）；戶外格子 ${state.allTargets.size} 間：${[...state.allTargets].join(' ')}`);
  }
  function scholarFound(where, why) {
    const sc = state.scholar;
    if (sc.found) return;
    sc.found = { tick: state.ticks };
    record(where, '找書生', `遇到書生（${why}），停止走路，等書生助手處理完`);
    deps.notify();
  }
  function endScholarWindow(found) {
    const sc = state.scholar;
    sc.active = false;
    sc.idle = false;
    state.walkedTo = null;
    state.detour = null;
    record('-', '找書生', found ? `這次重生遇到書生，處理完了（看過 ${state.visited.length} 間），送待命指令` : `這次重生沒遇到書生（時間窗 ${state.baseSettings.scholarWindowSec} 秒，看過 ${state.visited.length} 間），送待命指令`);
    standbyAfterRound({ countRest: false });
  }
  // 每個 tick 的檢查；回 true＝這個 tick 不再走路
  function scholarTick() {
    const sc = state.scholar;
    if (deps.scholarOn && !deps.scholarOn()) { finish('書生助手關了（解滿六脈或手動關閉），已停止找書生'); return true; }
    if (!sc.active) return false;
    const busy = deps.scholarBusy?.() ?? false;
    if (busy) { sc.busySeen = true; scholarFound(deps.room() ?? '-', '書生助手正在處理'); }
    // 現在不在走路、看房間、試出口的半途，才能收尾（收尾會改 phase）
    const quiet = !state.trial && !state.learning && !state.retreat && !state.retreatPending && (state.phase === 'plan' || state.phase === 'move');
    if (sc.found) {
      if (busy) return true;
      if (!sc.busySeen && state.ticks - sc.found.tick < SCHOLAR_GRACE_TICKS) return true;
      if (!quiet) return false;
      endScholarWindow(true);
      return true;
    }
    if (quiet && deps.now() + sc.offset >= sc.endAt) { endScholarWindow(false); return true; }
    return sc.idle;
  }
  // ---- 一般巡怪與掃描中遇到書生（書生助手開著）----
  // 書生助手（content.js）一看到書生就跟隨、認物品、給；它處理的時候（deps.scholarBusy）巡怪不開始新的動作：不走路、不開打、不撿屍，
  // 打到一半的戰鬥照原本的流程打完。處理完（助手回到閒置）才接著巡；跟著書生可能被帶出巡怪區，回來的方式和等完重生時人不在巡怪區一樣
  const scholarBusyInHunt = () => !state.scholar && !!deps.scholarOn?.() && !!deps.scholarBusy?.();
  function scholarHoldTick() {
    if (state.scholar) return false;
    const hold = state.scholarHold;
    if (!hold) {
      // 只在還沒開始下一個動作的階段暫停；戰鬥、整理、回程這類一段一段進行的流程不打斷
      if (!['plan', 'move', 'pass', 'wait', 'standby'].includes(state.phase) || state.trial || !scholarBusyInHunt()) return false;
      state.scholarHold = { tick: state.ticks, blind: 0 };
      record(deps.room() ?? '-', '書生', '書生出現，暫停巡怪');
      deps.notify();
      return true;
    }
    if (deps.scholarBusy?.()) return true;
    // 處理完了：人在哪裡要讀得到才能決定接著巡還是走回巡怪區（地圖捲動中讀不到就再等一下）
    const here = deps.room();
    if (!here && (hold.blind += 1) <= MOVE_TIMEOUT_TICKS) return true;
    state.scholarHold = null;
    record(here ?? '-', '書生', '書生處理完，繼續巡怪');
    if (state.phase === 'wait' || state.phase === 'standby') return false; // 待命中：等重生時 startRound 自己會看人在不在巡怪區
    if (!here || awayFromHunt() || !state.graph.rooms[here]) {
      if (!state.baseSettings.restReturnCommand) { finish('跟著書生離開了巡怪區，沒填回到巡怪區的指令，已停止', { alert: true }); return true; }
      const token = state;
      returnFromScholar(token).catch(() => { if (state === token) finish('跟著書生離開後走回巡怪區時出錯，已停止', { alert: true }); });
      return true;
    }
    // 還在巡怪區：從現在的房間重新規劃（走到一半被帶走的那一步不算數）
    replan();
    state.phase = 'plan';
    state.moveText = '';
    state.walkedTo = null;
    state.detour = null;
    deps.notify();
    return true;
  }
  // label、event、room 給狀態指令讓人離開巡怪區時用（回來後再走回原房間 room）
  async function returnFromScholar(token, { label = '跟著書生離開後', event = '書生', room = null } = {}) {
    state.phase = 'return';
    state.returnStage = 'walk';
    const secs = RETURN_WALK_TICKS / TICKS_PER_SEC;
    const walkMs = await walkToArea(token, state.baseSettings.restReturnCommand, state.area, {
      unsent: `${label}，回到巡怪區的指令 ${secs} 秒內沒有送出（指令被擋住，或 @巨集 讀不到），已停止`,
      missed: `${label}，送出回到巡怪區的指令，${secs} 秒內沒有回到巡怪區（${state.area}），已停止`,
    });
    if (walkMs === null) return;
    record('-', event, `回到巡怪區，回程花了 ${secText(walkMs)} 秒`);
    Object.assign(state, { returnStage: null, moveText: '', walkedTo: null, detour: null, phase: 'plan' });
    if (room) walkBack(room);
    else replan();
    deps.notify();
  }
  // 每個目標房間都處理過一次＝一輪（跨區時是整條路線的每一區）。沒開「等下一個重生」或這一輪什麼都沒處理（沒有走得到的目標）就停（第 2 輪以後警報）；
  // 否則送待命指令（是巨集的話等它跑完），用 time 校準，等到下一個重生再開始下一輪
  function endRound() {
    if (state.scholar) {
      // 戶外格子都看過了（或剩下的走不到）：不再走，等時間窗結束
      if (state.scholar.active && !state.scholar.idle) { state.scholar.idle = true; record('-', '找書生', '戶外格子都看過了，等時間窗結束'); deps.notify(); }
      return;
    }
    // 因為地圖上有玩家而延後的房間：最後再看一次（plan 會重新讀那一格，人走了就正常去打，還有人才略過）
    if (state.late?.size) {
      state.targets = new Set(state.late);
      state.late.clear();
      state.phase = 'plan';
      deps.notify();
      return;
    }
    // 第一輪走不到的房間再試一次（門還是過不去才記成走不到）
    if (state.scan && !state.retried && state.deferred.size) {
      state.retried = true;
      state.badEdges.clear();
      state.skipped = state.skipped.filter(item => !state.deferred.has(item.key));
      state.targets = new Set(state.deferred);
      state.deferred.clear();
      Object.assign(state, { skips: 0, tries: 0, wrong: 0 });
      state.phase = 'plan';
      deps.notify();
      return;
    }
    if (state.scan && state.prescan) { startHuntAfterPrescan(); return; }
    if (state.scan) { finish(state.handled ? `掃描完成（走過 ${state.visited.length} 間）` : '沒有走得到的房間了'); return; }
    if (state.chain && state.chain.index < state.chain.areas.length - 1) { nextArea(huntArea); return; }
    if (state.handled) logRound();
    const message = state.handled ? `這一輪巡完了（到過 ${state.visited.length} 間）` : '沒有走得到的目標房間了';
    if (state.settings.loopRounds !== 'on' && state.handled && roundSorting(state.settings) && sortConfigured(state.settings)) { sortThenStop(); return; }
    // 跨區時從第一區以外開始的第一輪只巡了半條路線，什麼都沒處理也回第一區、等重生從頭巡
    if (state.settings.loopRounds !== 'on' || (!state.handled && !state.chain?.partial)) { finish(message, { alert: !state.handled && state.round > 1 }); return; }
    // 跨區又要整理：從最後這一區直接去整理，在整理處等重生，不先回第一區（下一輪從第一區開始，重生時人不在巡怪區就送「回到巡怪區的指令」）
    if (state.chain && roundSorting(state.settings) && sortConfigured(state.settings)) { standbyAfterRound({ firstArea: true }); return; }
    if (state.chain) { nextArea(standbyAfterRound); return; }
    standbyAfterRound();
  }
  // 重生前停打：離下一個重生（伺服器時間每 15 分鐘）不到設定的秒數，就不再開打新的一隻（打到一半的由呼叫端打完才會走到這裡）；
  // 這一輪已經算進那個重生（after ≥ 它，例如等完重生才開始的這一輪）就不停，否則會一直停。停了之後和一輪結束一樣待命、等那個重生
  function spawnPause() {
    const sec = state.settings.stopBeforeSpawnSec;
    if (!(sec > 0) || state.scan || state.scholar) return false;
    const now = deps.now() + state.offset;
    const spawn = nextSpawn(now);
    if (state.after >= spawn || spawn - now > sec * 1000) return false;
    if (state.stats.sends.length) logRound();
    state.assist = null;
    if (state.settings.loopRounds !== 'on') { finish(`重生前 ${sec} 秒停打（${hhmm(spawn)} 重生），已停止`); return true; }
    console.log(`[catworld] 巡怪：重生前 ${sec} 秒停打，等 ${hhmm(spawn)} 的重生`);
    state.after = spawn - 1; // calibrate 用 nextSpawn(after) 決定等哪一個重生
    const standby = () => standbyAfterRound({ countRest: false });
    // 跨區時停打後回到第一區等重生，下一輪從第一區開始
    if (state.chain && state.chain.index !== 0) nextArea(standby, { home: true });
    else standby();
    return true;
  }
  function calibrate() {
    const token = state;
    state.phase = 'wait';
    state.calibrating = true;
    deps.notify();
    readOffset(state.baseSettings).then(offset => {
      if (state !== token) return;
      state.calibrating = false;
      if (offset === null) { finish('讀不到伺服器時間（time 的輸出），已停止', { alert: true }); return; }
      const now = deps.now() + offset;
      // 上一輪跑得比一個週期還久時 after 之後的整點早就過了，所以休息從「現在之後的第一個整點」起算
      const spawn = nextSpawn(state.rest ? Math.max(state.after, now) : state.after) + (state.rest ? state.rest.skip * RESPAWN_MS : 0);
      if (now >= spawn) { startRound(now, offset); return; }
      if (state.rest) record('-', '休息', `約 ${hhmm(spawn)} 回來`);
      else record('-', '待命', `等 ${hhmm(spawn)} 的重生${state.chain?.toFirst ? `，之後回第一區 ${state.chain.areas[0].area}` : ''}`);
      state.waiting = { startAt: spawn, spawn, offset, calibratedAt: deps.now(), asking: false, rounds: state.round, visited: state.visited.length };
      deps.notify();
    }).catch(() => { if (state === token) finish('讀取伺服器時間時出錯，已停止', { alert: true }); });
  }
  function beginRound(after, offset) {
    state.walkedTo = null; // 新的一輪：上一輪走進哪間的描述已經過期
    state.round += 1;
    state.waiting = null;
    if (state.chain) state.chain.partial = false;
    state.after = after;
    state.targets = new Set(state.allTargets);
    state.skipped = [...state.baseSkipped];
    Object.assign(state, roundFields(offset));
    humanizeRound(deps.room()); // 先決定這一輪的設定（補掃中不抖動，掃完照這一份打）
    const pending = state.chain?.pendingScan;
    if (pending) { state.chain.pendingScan = null; scanArea(pending); }
    if (state.scholar) beginScholarWindow(after, offset);
    state.phase = 'plan';
    deps.notify();
  }
  // 等待中：快到時（或電腦時鐘被調過、估計已經到了）先重新校準，確認剛校準過（一分鐘內）才開始；校準讀不到也停止
  function waitTick() {
    if (state.phase === 'standby') {
      if (deps.macroRunning()) return;
      // 待命指令（巨集）跑完了才回家，回家也是巨集的話下一個 tick 再等它跑完；這一區有記可 ride 格子就先走過去，到了才送回家
      if (state.rest && !state.rest.homed) {
        if (state.retreatPending) return;
        retreat('rest', state, () => {
          state.phase = 'standby';
          state.rest.homed = true;
          sendOrStop(state.settings.homeCommand);
          deps.notify();
        });
        return;
      }
      calibrate();
      return;
    }
    const waiting = state.waiting;
    if (!waiting || waiting.asking) return;
    const now = deps.now();
    const estimate = now + waiting.offset;
    if (estimate >= waiting.startAt - RECALIBRATE_LEAD_MS && now - waiting.calibratedAt > RECALIBRATE_GAP_MS) {
      const token = state;
      waiting.asking = true;
      readOffset(state.baseSettings).then(offset => {
        if (state !== token) return;
        if (offset === null) { finish('讀不到伺服器時間（time 的輸出），已停止', { alert: true }); return; }
        waiting.offset = offset;
        waiting.calibratedAt = deps.now();
        waiting.asking = false;
      }).catch(() => { if (state === token) finish('讀取伺服器時間時出錯，已停止', { alert: true }); });
      return;
    }
    if (estimate >= waiting.startAt && now - waiting.calibratedAt <= FRESH_MS) startRound(waiting.spawn, waiting.offset);
  }

  // ---- 撤退：先走到這一區最近的可 ride 格子再做事 ----
  // 打怪的地圖有些格子不能 ride，整理的前往指令、回家指令在那裡送不出去。這一區有記可 ride 的格子（面板「可 ride」，deps.rideRooms）
  // 而人不在格子上時，照地圖路線走到最近的一格（不看路過、不反擊、不擬人化；補氣照常），到了才做 then；走不到就停止並警報、不做 then。
  // 沒記格子或已經站在格子上直接做 then。
  // 讀格子要等，這段期間 state.retreatPending 擋住重複開始（休息的 standby 每個 tick 都會再進來）；沒藥、危險線可以在讀的期間或走的途中改掉 why 與 then（retreatHome）。
  // takeOver：人站著不動（整理、休息、等重生）或剛結束打架時馬上從 plan 開始走；正在走一步、看房間時不搶階段，等它回到 plan 再走
  const RETREAT_TEXT = { status: '回到原房間', sort: '整理', rest: '休息', medicine: '沒藥回家', danger: '危險線回家', standby: '待命', roundSort: '巡完整理' };
  async function retreat(why, token, then, { takeOver = true } = {}) {
    const pending = { why, then };
    state.retreatPending = pending;
    let rooms = [];
    try { rooms = Collect.normalizeRideRooms(await deps.rideRooms())[state?.area] || []; } catch { rooms = []; }
    if (state !== token) return;
    state.retreatPending = null;
    ({ why, then } = pending);
    const here = deps.room();
    if (!rooms.length || rooms.includes(here)) { then(here); return; }
    state.retreat = { why, rooms: new Set(rooms), then };
    state.goal = null;
    state.tries = 0;
    state.wrong = 0;
    record(here ?? '-', '撤退', `為了${RETREAT_TEXT[why]}，走向可 ride 格子（${rooms.join('、')}）`);
    if (takeOver) state.phase = 'plan';
    deps.notify();
  }
  // 沒藥（吃藥、精神、內傷的指令送出後看到沒藥關鍵字）與氣到危險線：先走到可 ride 格子再回家停止。
  // 已經在撤退就改成回家（同一個原因再來不重記）；整理途中、換區、休息回程（各有自己的流程）、試跑、掛機休息已經回家、人不在巡怪區地圖上時照舊原地回家。
  // 打架中（含只下 fight）：丟掉巡怪還沒送出的指令，結束這場的狀態（不再送打怪指令）馬上走；一輪結束後等重生（wait、standby）人還在巡怪區，也馬上走；其他階段不搶，等回到 plan。
  // 危險線撤退途中不休息（休息會停在原地，氣只會更低）
  const HOME_IN_PLACE = ['sort', 'area', 'return'];
  function retreatHome(why, reason) {
    if (why === 'medicine') state.eating = null;
    const home = () => goHomeAndStop(reason);
    const current = state.retreat || state.retreatPending;
    if (current?.why === why || current?.why === 'danger') return; // 危險線最優先，之後的沒藥不改它
    if (!current && (state.trialRun || HOME_IN_PLACE.includes(state.phase) || state.rest?.homed || !state.graph.rooms[deps.room()])) { home(); return; }
    if (why === 'danger') state.resting = false;
    if (current) { current.why = why; current.then = home; return; }
    const fight = state.fight;
    if (fight || state.assist) deps.dropQueue(); // 改送的 kill、重送的 fight、特攻、只下 fight 的 fight 都可能還在排隊
    if (fight) {
      record(deps.room() ?? '-', '打完', `不打了：${RETREAT_TEXT[why]}`);
      state.fight = null;
      fight.resolve('stopped');
      state.phase = 'plan';
    }
    retreat(why, state, home, { takeOver: !!fight || state.phase === 'wait' || state.phase === 'standby' });
  }
  const fleeingDanger = () => (state.retreat || state.retreatPending)?.why === 'danger';
  function retreatStep(here) {
    const { why, rooms, then } = state.retreat;
    if (rooms.has(here)) {
      state.retreat = null;
      state.attacked = null;
      state.hostile = 0;
      state.attackers.clear();
      state.chainOpened = null;
      state.calmAt = null;
      state.surrendered = false;
      record(here, '撤退', `到了可 ride 格子 ${here}，接著${RETREAT_TEXT[why]}`);
      then(here);
      return;
    }
    // 先找實測的路線（嚴格圖），都沒有才用圖示猜的；同一張圖裡挑最近的格子；這次巡怪記成走不通的邊（單行道）不走
    const clean = graph => (state.badEdges.size ? dropEdges(graph, state.badEdges) : graph);
    const strict = clean(state.learn ? buildGraph(true) : state.graph);
    const graphs = state.learn ? [strict, clean(buildGraph(false))] : [strict];
    let best = null;
    for (const graph of graphs) {
      rooms.forEach(key => {
        const way = Route.route(graph, here, key);
        if (way?.length && (!best || way.length < best.way.length)) best = { key, way, graph };
      });
      if (best) break;
    }
    if (!best && state.badEdges.size) {
      // 過了單行道、回不到可 ride 的格子：和沒記可 ride 的格子一樣，在這裡直接送
      state.retreat = null;
      record(here, '撤退', `過了走不通的路，走不到可 ride 的格子，在這裡${RETREAT_TEXT[why]}`);
      then(here);
      return;
    }
    if (!best) { failRetreat(here, '沒有路線'); return; }
    const cmd = best.way[0];
    state.goal = best.key;
    if (state.learn) {
      const learned = state.learned[here];
      if (!state.looked.has(here) && !learned?.exits && !learned?.to[cmd]) { learnHere(here); return; }
      if (strict.rooms[here]?.exits[cmd] === undefined) { startTrial(here, cmd); return; }
    }
    walk(here, cmd, best.key, best.graph.rooms[here].exits[cmd], `${cmd} → 可 ride 格子 ${best.key}（${RETREAT_TEXT[why]}，還要 ${best.way.length} 步）`);
  }
  function failRetreat(where, why) {
    const text = RETREAT_TEXT[state.retreat.why];
    state.retreat = null;
    record(where ?? '-', '撤退', `失敗：${why}`);
    finish(`要${text}，但走不到可 ride 的格子（${why}，目前在 ${where ?? '讀不到房間'}），已停止`, { alert: true });
  }
  // 規劃下一步：到了目標就看房間；否則挑路線最短的目標，送出路線的第一個指令
  // 學習開著時分兩張圖：嚴格圖（已知出口的房間只走出口裡有的）優先；只有寬鬆圖（純地圖圖示）走得到時，圖示的猜測可能走不通
  // 送一步移動指令並進入 move 階段（plan 與故意走錯路共用）
  function walk(here, cmd, goal, expected, text) {
    if (!sendOrStop(cmd, () => { if (state) { state.moveText = ''; state.walkedTo = null; state.hostile = 0; state.attackers.clear(); state.watchMobs = null; state.chainOpened = null; state.calmAt = null; state.surrendered = false; } }, true)) return; // hostile：換房間，重新數這間有幾隻打你 // 指令真的送出時才開始收這一步的輸出（抵達時印的房間描述）
    record(here, '走', text);
    state.goal = goal;
    state.expected = expected;
    state.cmd = cmd;
    state.phase = 'move';
    state.from = here;
    state.stepSeen = here;
    state.stepPrev = here;
    state.waited = 0;
    deps.notify();
  }
  function plan(here) {
    if (state.retreat) { retreatStep(here); return; }
    if (state.retreatPending) return; // 正在讀可 ride 格子：先別往目標走
    // 故意走錯路的半途：走到那間就馬上走回來；走回來了（或人在別處）就照一般流程
    if (state.detour) {
      const detour = state.detour;
      if (detour.stage === 'out' && here === detour.via) {
        state.detour = { ...detour, stage: 'back' };
        walk(here, detour.back, state.goal, detour.home, `故意走錯後走回 ${detour.home}`);
        return;
      }
      state.detour = null;
      if (detour.stage !== 'back' || here !== detour.home) record(here, '擬人化', '故意走錯路的途中位置不對，放棄走回，照一般流程');
    }
    if (state.loadFought) countLoadRoom();
    if (state.loadDue) { state.loadDue = false; checkLoad(here); return; }
    if (state.targets.has(here)) { arrive(here); return; }
    const clean = graph => (state.badEdges.size ? dropEdges(graph, state.badEdges) : graph);
    const strictGraph = clean(state.learn ? buildGraph(true) : state.graph);
    // 先補猜的反方向，再拿掉走不通的邊（順序反過來，剛拿掉的邊會被另一頭的反方向補回來）
    const looseBase = state.learn ? buildGraph(false) : state.graph;
    const looseGraph = clean(state.scan ? withReverse(looseBase) : looseBase);
    if (state.learn && !looseGraph.rooms[here]) { finish('走到地圖外的房間，已停止', { alert: true }); return; }
    let best = null;
    let guess = null;
    const routes = new Map();
    [...state.targets].forEach(key => {
      // 地圖上那一格有玩家（粉紅底）：這間先延後到這一輪最後（每間每輪只延後一次，見 endRound），最後再看一次，還有人才略過。
      // 每走一步都重算，所以走到半途出現玩家也會改走下一間。自己站的那間不看，掃描不看
      const players = state.scan || state.scholar || key === here ? null : deps.mapPlayers?.(...key.split('/'));
      if (players) {
        const who = `地圖顯示有玩家${players.length ? ` ${players.join('、')}` : ''}`;
        if (state.lateDone.has(key)) {
          state.skipped.push({ key, why: who });
          record(key, '略過', who);
          doneWith(key);
        } else {
          state.lateDone.add(key);
          state.late.add(key);
          state.targets.delete(key);
          record(key, '延後', `${who}，這一輪最後再看`);
        }
        return;
      }
      const way = Route.route(strictGraph, here, key);
      const loose = way ?? Route.route(looseGraph, here, key);
      if (!loose) { state.targets.delete(key); state.skipped.push({ key, why: '走不到' }); record(key, '略過', '走不到'); blockScan(key, '走不到'); return; }
      const route = way ? { key, way, graph: strictGraph, strict: true } : { key, way: loose, graph: looseGraph, strict: false };
      route.oneWay = !state.scan && state.badEdges.size > 0 && crossesOneWay(looseBase, here, route.way, state.badEdges);
      routes.set(key, route);
    });
    // 要經過單行道（過去就回不來）的目標排到最後：還有不用經過的就先在那些裡面挑
    const twoWay = [...routes.values()].filter(route => !route.oneWay);
    const pool = twoWay.length ? twoWay : [...routes.values()];
    pool.forEach(route => {
      if (route.strict) { if (!best || route.way.length < best.way.length) best = route; }
      else if (!guess || route.way.length < guess.way.length) guess = route;
    });
    let chosen = best ?? guess;
    if (!chosen) { endRound(); return; }
    // 擬人化排好的順序：下一個還在、走得到的目標（有嚴格圖的路線時只在那些裡面挑，和原本「嚴格的優先」一樣）
    if (state.order) {
      const next = state.order.find(key => pool.includes(routes.get(key)) && (routes.get(key).strict || !best));
      if (next) chosen = routes.get(next);
    }
    const cmd = firstStep(chosen, here);
    state.goal = chosen.key;
    state.expected = chosen.graph.rooms[here].exits[cmd];
    const slip = state.learn ? null : wrongWayPick(here, strictGraph, chosen, cmd);
    if (state.learn) {
      const learned = state.learned[here];
      if (!state.looked.has(here) && !learned?.exits && !learned?.to[cmd]) { learnHere(here); return; }
      if (strictGraph.rooms[here].exits[cmd] === undefined) { startTrial(here, cmd); return; }
    }
    if (slip) {
      state.slips.wrongWays += 1;
      state.detour = { stage: 'out', via: slip.to, back: slip.back, home: here };
      record(here, '擬人化', `故意走錯 ${slip.cmd}（進 ${slip.to}），再走回來`);
      walk(here, slip.cmd, chosen.key, slip.to, `${slip.cmd} → 故意走錯 ${slip.to}`);
      return;
    }
    const go = () => walk(here, cmd, chosen.key, state.expected, `${cmd} → 目標 ${chosen.key}（還要 ${chosen.way.length} 步，剩 ${state.targets.size} 間）`);
    if (typoRoll()) {
      const typo = typoOf(cmd);
      if (!sendOrStop(typo, undefined, true)) return;
      state.slips.typos += 1;
      record(here, '擬人化', `打錯字 ${typo} → ${cmd}`);
      const token = state;
      state.phase = 'slip'; // 等一下才重打正確的，這段時間 tick 什麼都不做（移動逾時從真正送出才算）
      deps.notify();
      setTimeout(() => { if (state === token) go(); }, typoDelay());
      return;
    }
    go();
  }

  // 路過的房間：走路時房間裡新刷的怪（重生、或這一輪已經處理過的房間又有怪）不在目標裡，原本不會停下來。
  // 到了不是目標的房間，看抵達時遊戲印的描述（走這一步時收的輸出，不多送 l）：有勾選的怪（不是昏迷的）就把這間加進目標（也加進每一輪的目標）、照一般流程看房間與打；
  // 這一輪已經略過的房間（有別人、打不動）不再加，免得每次路過都問一次；掃描不做
  const wantsPassCheck = here => !state.retreat && !state.scan && !state.targets.has(here) && !!state.graph.rooms[here] && !state.skipped.some(item => item.key === here);
  function passTick() {
    const here = deps.room();
    if (here !== state.passRoom) { state.phase = 'plan'; return; } // 手動走掉了：照一般流程重新規劃
    const info = Parse.parseLook(state.moveText);
    if (!info.exits.length && (state.arriveWait += 1) <= PASS_WAIT_TICKS) return; // 房間描述還沒印出來：再等一下
    if (info.exits.length && info.monsters.some(mob => state.mobs.includes(mob.full) && mob.state !== KNOCKED_OUT)) {
      state.targets.add(here);
      state.allTargets.add(here);
      record(here, '路過', '看到勾選的怪，加進目標');
    }
    state.phase = 'plan';
  }

  function tick() {
    if (!state) return;
    state.ticks += 1;
    noteLocating();
    // 不管在做什麼（剛開始、處理完一間、等觸發），人換了房間就記「從哪間走進哪間」：觸發規則在巡怪沒走路時把人帶過單行道，回頭走不了也認得出來
    if (!state.scan) {
      const seen = deps.room();
      if (seen && state.seenRoom && seen !== state.seenRoom) noteArrival(state.seenRoom, seen);
      if (seen) state.seenRoom = seen;
    }
    const paused = state.specialPaused;
    if (paused && state.settings.specialPauseMaxSec > 0 && state.ticks - paused.since >= state.settings.specialPauseMaxSec * TICKS_PER_SEC) { goHomeAndStop(`武器被打掉 ${state.settings.specialPauseMaxSec} 秒沒裝回`); return; }
    // 掃描的卡住偵測：房間沒換、也沒處理完或略過任何一間，超過 SCAN_STALL_TICKS 就停下來（不管卡在哪個階段，包括一直在休息）
    if (state.scan) {
      const room = deps.room();
      if (room !== state.lastRoom) { state.lastRoom = room; state.progressAt = state.ticks; }
      else if (state.ticks - state.progressAt > SCAN_STALL_TICKS) {
        finish(`掃描 ${SCAN_STALL_TICKS / TICKS_PER_SEC} 秒沒有進展，已停止（${describe().text}）`, { alert: true });
        return;
      }
    }
    if (statusStep()) return;
    if (state.fight) { fightTick(); return; }
    if ((state.ticks - 1) % TICKS_PER_SEC === 0) {
      vitals();
      if (!state) return;
    }
    // 角色忙碌時（狀態欄「忙碌」或忙碌冷卻條在跑）走路、看房間、下 fight 都先停，逾時也不算；補氣（上面的 vitals）照常
    if (deps.busy?.() && state.phase !== 'wait' && state.phase !== 'standby' && state.phase !== 'sort') return;
    if (state.assist) { assistTick(); return; }
    // 被怪主動攻擊：在規劃、路過、或這一步沒走成（還在原來那間）時停下來反擊；這一步走到了別間就先照常記下抵達，下一個 tick 再反擊
    if (state.attacked && !state.retreat && !state.retreatPending && (state.phase === 'plan' || state.phase === 'pass' || (state.phase === 'move' && deps.room() === state.from))) {
      const here = deps.room();
      if (here) {
        const token = state;
        counterAttack(token, here).catch(() => { if (state === token) finish('反擊時出錯，已停止', { alert: true }); });
        return;
      }
    }
    if (state.scholar && scholarTick()) return;
    if (scholarHoldTick()) return;
    if (state.phase === 'wait' || state.phase === 'standby') { waitTick(); return; }
    if (state.phase === 'sort' || state.phase === 'return' || state.phase === 'area' || state.phase === 'slip' || state.phase === 'counter') return;
    if (state.trial) { trialTick(); return; }
    if (state.phase === 'pass') { passTick(); return; }
    if (state.phase === 'look') return;
    // 這一步途中看到的房間（觸發規則接手時人可能先到中間那間、再被觸發帶到別間）：stepPrev 是抵達那間之前最後看到的房間
    if (state.phase === 'move') {
      const seen = deps.room();
      if (seen && seen !== state.stepSeen) { state.stepPrev = state.stepSeen; state.stepSeen = seen; }
    }
    // 觸發規則還在送指令（像移開擋路的大石頭再走過去）：先不看走到沒、不送下一步，走不過去的計時也不算，等觸發做完再接著走
    if (deps.triggerBusy?.()) return;
    const here = deps.room();
    state.waited += 1;
    let arrived = false;
    if (state.phase === 'move') {
      if (here && here !== state.from) {
        arrived = true;
        state.walkedTo = here;
        record(here, '走到', here === state.expected ? '' : `不是預期的 ${state.expected ?? '?'}`);
        // 單行道用「真的從哪間走進來」記：途中經過別間（觸發帶過去的）就是那間，不是送出這一步時的那間
        const via = state.stepSeen === here ? state.stepPrev : state.from;
        noteArrival(via, here);
        state.stats.path.push(here);
        state.phase = 'plan';
        if (state.learn) {
          // 走到地圖上沒有的區域：記下來、走回來；走到地圖上的房間：記下實測的連線
          if (!state.graph.rooms[here]) { backOut(state.from, state.cmd, { exploring: false }); return; }
          // 重送過的移動，第一次可能只是慢到：到的房間不一定是這一步的結果，不記
          // 途中經過別間（觸發規則接手）時到的不是這個指令的結果，也不記
          if (state.tries === 0 && via === state.from) learnEdge(state.from, state.cmd, here);
        }
        if (here === state.expected) { state.skips = 0; state.tries = 0; }
        // 走到的不是路線上的下一間：重算；同一個目標一直走錯（門把人送回去）就略過它，不然會在兩間之間來回
        else if ((state.wrong += 1) >= MAX_WRONG) { skipTarget(state.goal, '走錯房間'); return; }
      } else if (state.waited > stepTimeoutTicks()) {
        // 第一次沒走成就重送一次，再沒走成就略過這間目標
        if (state.tries < 1) { state.tries += 1; record(state.from, '重送', `${state.cmd} 沒走成`); state.phase = 'plan'; } else if (state.cmd && !state.detour && blocksEdge(state.from, state.expected)) { blockEdge(state.from, state.cmd, '走不過去'); return; } else { skipTarget(state.goal, '走不過去'); return; }
      } else return;
    }
    // 剛走到一間不是目標的房間（路過、或這一輪已經處理過的）：看一下抵達時遊戲印的描述裡有沒有勾選的怪，有就插隊打
    if (arrived && !state.detour && wantsPassCheck(here)) { state.phase = 'pass'; state.passRoom = here; state.arriveWait = 0; return; }
    if (!here) {
      // 地圖捲動中的一兩個 tick 讀不到不算：連續讀不到超過逾時才停
      state.blind += 1;
      if (state.blind > MOVE_TIMEOUT_TICKS) {
        if (state.retreat) failRetreat(null, '讀不到房間');
        else finish('讀不到目前所在的房間，已停止', { alert: true });
      }
      return;
    }
    state.blind = 0;
    // 狀態指令先看：休息中也送（原地休息沒送指令，送了不會打斷；先解毒，氣也回得比較快）
    if (statusAtDecision()) return;
    // 每走下一步之前都再看一次氣（每秒一次的檢查可能晚一步）；休息中不走路（危險線撤退不休息）
    if (state.settings.healMode === 'rest' && !fleeingDanger()) {
      const percent = deps.kee();
      if (Number.isFinite(percent)) restStep(percent);
    }
    if (state.resting) return;
    plan(here);
  }

  // 巡怪（與試跑）一開始的狀態：fields 蓋過預設值（settings 同時是 baseSettings）
  function freshState(fields) {
    const offset = fields.offset ?? 0;
    return {
      round: 1, after: deps.now() + offset, allTargets: new Set(), batch: new Map(), baseSkipped: [], waiting: null, calibrating: false,
      buffCache: null,
      mobs: [], area: '', offset, scholar: null, scan: false, prescan: false, progressAt: 0, lastRoom: null, badEdges: new Set(), arrivals: new Set(), deferred: new Set(), retried: false, graph: { rooms: {} }, targets: new Set(), skipped: [], fixed: [],
      baseSettings: fields.settings, chain: null, trialRun: false, resume: null, order: null, retreat: null, retreatPending: null, slotCmds: new Set(), lastAim: null, lootRefused: 0, buried: 0, loadDue: false, loadFought: false, loadRooms: 0, loadEvery: 1, load: null, assist: null, sorted: false, sortTimes: [], sortCount: 0, sortStage: null, checkingLoad: false, learn: false, learned: {}, dirty: new Set(), saving: Promise.resolve(), looked: new Set(), tried: {}, trial: null, cmd: null, learning: false, ticks: 0, moveText: '', moveTextTick: 0, walkedTo: null, passRoom: null, arriveWait: 0, lastEat: -Infinity, lastTopUp: {}, statusSend: { tries: {}, last: {}, given: new Set(), logged: new Set() }, statusHold: null, specialPaused: null, statusAbandons: 0, statusParsed: null, restSent: false, resting: false, restPercent: NaN, wake: null, gate: false, eating: null, fight: null, lastRoute: null, sinceRest: 0, restAfter: null, rest: null, restReturn: null, returnStage: null,
      ...roundFields(offset), phase: 'plan', goal: null, expected: null, from: null, waited: 0,
      ...fields,
    };
  }
  // 跨區路線開始前的檢查（巡怪與試跑共用）：每段換區指令與回到第一區的指令都要有填；回傳錯誤文字或 null
  const chainProblem = chain => {
    const blank = chain.moves.findIndex(command => !command);
    if (blank >= 0) return `跨區路線第 ${blank + 1} 段（${chain.areas[blank].area} → ${chain.areas[blank + 1].area}）的換區指令沒填`;
    return chain.back ? null : '跨區路線回到第一區的指令沒填';
  };

  // 試跑：照跨區路線只走不打（不送 l、不打怪），從第一區逐段送換區指令、用 walkToArea 確認走到，最後送回到第一區的指令。
  // 角色要在第一區。每段結果（試跑當時的指令與從哪區到哪區、成功與毫秒數，或失敗原因與當時在哪一間）交給 deps.saveTrial，第一個失敗就停、之後的段沒有結果。
  // 算巡怪進行中（on()），停止、驗證碼、停止一切都會停它；補氣照常，氣低於危險線回家停止（vitals）。回傳 { ok, error }（開始了就回，不等走完）
  async function trialRun() {
    if (state || starting) return { ok: false, error: '巡怪或試跑進行中' };
    starting = true;
    cancelled = false;
    note = '試跑準備中…';
    noteAlert = false;
    deps.notify();
    try {
      if (deps.character && !deps.character()) return fail('讀不到角色名');
      const settings = await deps.settings();
      const chain = normalizeChain(await deps.chain?.());
      if (cancelled) return fail('已取消', false);
      if (chain.areas.length < 2) return fail('跨區路線要有兩區以上才能試跑');
      const problem = chainProblem(chain);
      if (problem) return fail(problem);
      const missing = missingFields(settings).map(field => field.label);
      if (missing.length) return fail(`請先到設定頁「地圖巡怪」填：${missing.join('、')}`);
      const first = chain.areas[0].area;
      const here = deps.room();
      if (!here?.startsWith(`${first}/`)) return fail(`試跑要從第一區（${first}）開始，目前在 ${here ?? '讀不到房間'}，請先走到第一區`);
      state = freshState({ settings, area: first, trialRun: true, phase: 'area', chain: { ...chain, index: 0, to: 1, pendingScan: null, partial: false } });
      note = '';
      record(first, '試跑', `開始，共 ${chain.areas.length} 段`);
      unwatch = deps.watch(onText);
      timer = setInterval(tick, TICK_MS);
      const token = state;
      runTrial(token).catch(() => { if (state === token) finish('試跑時出錯，已停止', { alert: true }); });
      deps.notify();
      return { ok: true };
    } finally {
      starting = false;
      deps.notify();
    }
  }
  async function runTrial(token) {
    const { areas, moves, back } = state.chain;
    const secs = RETURN_WALK_TICKS / TICKS_PER_SEC;
    const results = areas.map(() => null);
    for (let i = 0; i < areas.length; i += 1) {
      const next = (i + 1) % areas.length;
      const from = areas[i].area;
      const to = areas[next].area;
      const command = i < moves.length ? moves[i] : back;
      state.chain.to = next;
      deps.notify();
      const leg = { command, from, to };
      const walkMs = await walkToArea(token, command, to, {
        unsent: `試跑：換區指令（${from} → ${to}）${secs} 秒內沒有送出（指令被擋住，或 @巨集 讀不到），已停止`,
        missed: `試跑：送出換區指令，${secs} 秒內沒有走到 ${to}，已停止`,
        failed: reason => {
          results[i] = { ...leg, ok: false, why: reason, where: deps.room() ?? '', at: deps.now() };
          record('-', '試跑', `${from} → ${to} 沒有成功：${reason}`);
        },
      });
      if (walkMs === null) {
        // 走到一半被警報停下（例如氣低於危險線回家）也算這一段失敗；按停止中斷的不算（沒試完）
        if (!results[i] && noteAlert) results[i] = { ...leg, ok: false, why: note, where: deps.room() ?? '', at: deps.now() };
        break;
      }
      results[i] = { ...leg, ok: true, ms: walkMs, at: deps.now() };
      record('-', '試跑', `${from} → ${to}，花了 ${secText(walkMs)} 秒`);
      state.chain.index = next;
    }
    try { await deps.saveTrial?.(results); } catch { /* 存不進去不影響試跑 */ }
    if (state === token) finish(`試跑完成：${areas.length} 段都走得到`);
  }

  // 按「開始」：把勾選的怪與目前顯示的區域固定下來；回傳 { ok, error }
  // options.scan＝街景模式：不用勾怪，走這一區還沒走過的每一間，每間 l 一次記下怪與走過（不打、不問人、不等重生）
  async function start(options = {}) {
    const scan = options.scan === true;
    const scholar = options.scholar === true;
    if (state || starting) return { ok: false, error: '已經在巡怪' };
    starting = true;
    cancelled = false;
    note = '準備中…';
    noteAlert = false;
    deps.notify();
    try {
      if (deps.character && !deps.character()) return fail('讀不到角色名');
      let target = await deps.target();
      if (scan && !target?.area) return fail('讀不到地圖目前顯示的區域（地圖視窗沒有開？）');
      let here = deps.room();
      if (!here) return fail('讀不到目前所在的房間（地圖視窗沒開，或房間不在地圖上）');
      // 跨區巡怪、人不在路線上的任何一區（例如在 waiter）：先送「回到巡怪區的指令」走到第一區，到了再照常開始
      if (!scan && !scholar) {
        const early = await deps.settings();
        const route = early.chain === 'on' ? normalizeChain(await deps.chain?.()) : null;
        if (cancelled) return fail('已取消', false);
        if (route?.areas.length >= 2 && !route.areas.some(item => here.startsWith(`${item.area}/`))) {
          const first = route.areas[0].area;
          if (!early.restReturnCommand) return fail(`目前在 ${here}，不在跨區路線裡；在「輪與重生」填「回到巡怪區的指令」，按開始就會先走到第一區（${first}）`);
          const problem = await walkToFirst(early.restReturnCommand, first);
          if (problem) return fail(problem, problem !== '已取消');
          target = await deps.target();
          here = deps.room();
        }
      }
      if (!here.startsWith(`${target.area}/`)) return fail('目前所在的房間不在地圖顯示的區域，請先把地圖切到你所在的區域');
      const graph = Route.parseArea(deps.areaHtml(target.area));
      if (!Object.keys(graph.rooms).length) return fail('讀不到這個區域的地圖');
      const store = await deps.readStore();
      const settings = scan ? { ...await deps.settings(), loopRounds: 'off' } : scholar ? { ...await deps.settings(), loopRounds: 'on', stopBeforeSpawnSec: 0, chain: 'off' } : await deps.settings();
      if (cancelled) return fail('已取消', false);
      const missing = missingFields(settings).map(field => field.label);
      if (missing.length) return fail(`請先到設定頁「地圖巡怪」填：${missing.join('、')}`);
      // 跨區巡怪：開關開著、路線有兩區以上才作用；從角色所在的那一區開始，每段換區指令都要有填（空的指令送不出去，走到一半才停）
      const route = !scan && !scholar && settings.chain === 'on' ? normalizeChain(await deps.chain?.()) : null;
      if (cancelled) return fail('已取消', false);
      const chain = route?.areas.length >= 2 ? route : null;
      if (chain) {
        const problem = chainProblem(chain);
        if (problem) return fail(problem);
      }
      // 跨區時這一區沒勾怪也照樣開始（這一區略過，走下一段）
      if (!scan && !scholar && !chain && !target?.mobs?.length) return fail('請先按「選怪」勾選要巡的怪');
      // 找書生：沒有戶外紀錄的區域不開始（放在讀伺服器時間之前，免得白送 time）
      let outdoorTargets = null;
      if (scholar) {
        const outdoor = await deps.outdoor?.();
        if (cancelled) return fail('已取消', false);
        outdoorTargets = new Set(Object.keys(graph.rooms).filter(key => outdoor?.[key]?.outdoor === true));
        if (!outdoorTargets.size) return fail('這一區還沒有戶外格子的紀錄，先掃描這一區');
      }
      const learn = settings.learnExits === 'on' || scan; // 掃描一定會碰到圖上畫不準的房間（圖上往 s、實際是 su），所以一律照 l 的出口行走
      const learned = learn || settings.prescan === 'on' ? forgetOut(normalizeLearned(await deps.exits())) : {};
      if (cancelled) return fail('已取消', false);
      let offset = 0;
      if (settings.loopRounds === 'on' || (!scan && settings.stopBeforeSpawnSec > 0)) {
        const read = await readOffset(settings);
        if (cancelled) return fail('已取消', false);
        if (read === null) return fail('讀不到伺服器時間（time 的輸出），沒有開始');
        offset = read;
      }
      let targets;
      let baseSkipped = [];
      let batch = new Map();
      let prescan = false;
      if (scan) {
        const visited = normalizeVisited(await deps.visited?.());
        if (cancelled) return fail('已取消', false);
        // 走過（seen）與走不到（blocked）的都不再走；要重掃這一區按「掃描」旁的 ↺，要全部重掃到設定頁清除「已走過的房間」
        targets = new Set(Object.keys(graph.rooms).filter(key => !visited[key]));
        if (!targets.size) return fail('這一區的房間都走過了（要重掃這一區，按「掃描」旁的 ↺ 兩次；要全部重掃，到設定頁清除「已走過的房間」）', false);
      } else if (scholar) {
        targets = outdoorTargets;
      } else {
        ({ targets, baseSkipped, batch } = huntTargets(store, target.mobs, target.area, graph));
        // 這一區有還沒走過、也沒記成走不到的房間＝沒有圖資：先掃它們，掃完再用補好的資料打（資料還沒補，勾選的怪可能一間都找不到，所以先不擋）
        if (settings.prescan === 'on') {
          const known = normalizeVisited(await deps.visited?.());
          if (cancelled) return fail('已取消', false);
          const missing = Object.keys(graph.rooms).filter(key => !known[key]);
          if (missing.length) { prescan = true; targets = new Set(missing); baseSkipped = []; }
        }
        if (!prescan && !targets.size && !chain) return fail('這個區域沒有蒐集到勾選的怪的房間（或那些房間不在地圖上）');
      }
      state = freshState({
        after: deps.now() + offset, allTargets: new Set(targets), baseSkipped, batch,
        mobs: scan ? [] : target.mobs ?? [], area: target.area, offset, scan: scan || prescan, prescan, graph, targets, skipped: [...baseSkipped],
        scholar: scholar ? { active: false, found: null, idle: false, busySeen: false, offset, startAt: 0, endAt: 0 } : null,
        settings, chain: chain ? { ...chain, index: chain.areas.findIndex(item => item.area === target.area), to: null, pendingScan: null, partial: target.area !== chain.areas[0].area } : null, learn: learn || prescan, learned,
      });
      humanizeRound(here);
      note = '';
      const loc = deps.locating?.();
      if (loc) { state.via = loc.via; record('-', loc.via === 'gmcp' ? '定位：伺服器（GMCP）' : '定位：地圖視窗'); }
      record(target.area, '目標房間', `${[...targets].join(' ') || '（沒有）'}`);
      baseSkipped.forEach(item => record(item.key, '略過', item.why));
      if (chain && !prescan && !targets.size) record(target.area, '略過區', '這一區沒有勾選的怪的房間');
      parseMobCommands(settings.mobCommands).bad.forEach(text => record('-', '依怪指令', `${text}，這行不用`));
      record(target.area, prescan ? '開始（打怪前補掃）' : scan ? '開始（掃描）' : scholar ? '開始（找書生）' : '開始', `${deps.character?.() ? `角色 ${deps.character()}；` : ''}怪 ${scan || scholar ? '-' : state.mobs.join('、')}；目標 ${targets.size} 間；從 ${here}；${['fightMode', 'loopRounds', 'stopBeforeSpawnSec', 'healMode', 'prescan', 'learnExits', 'finishKnockedOut', 'humanize'].map(key => `${key}=${settings[key]}`).join(' ')}`);
      if (scholar) {
        // 現在還在這個重生的時間窗內就馬上開始，否則等下一個重生
        const server = deps.now() + offset;
        const boundary = Math.floor(server / RESPAWN_MS) * RESPAWN_MS;
        if (server - boundary < settings.scholarWindowSec * 1000) { state.after = boundary; beginScholarWindow(boundary, offset); }
        else {
          const spawn = nextSpawn(server);
          state.after = server;
          state.phase = 'wait';
          state.waiting = { startAt: spawn, spawn, offset, calibratedAt: deps.now(), asking: false, rounds: state.round, visited: 0 };
          record('-', '找書生', `不在時間窗內，等 ${hhmm(spawn)} 的重生`);
        }
      }
      unwatch = deps.watch(onText);
      timer = setInterval(tick, TICK_MS);
      tick();
      deps.notify();
      return { ok: true };
    } finally {
      starting = false;
      deps.notify(); // 失敗時 fail() 通知的當下還算「在跑」，開始鈕會停用到下一次重畫，這裡再通知一次
    }
  }
  function fail(error, alert = true) {
    note = error;
    noteAlert = alert;
    deps.notify();
    return { ok: false, error };
  }

  // 開始前走到跨區路線的第一區（start 用，這時還沒有 state）：等指令送出、巨集跑完、房間在第一區，再等地圖穩定；回傳問題文字，成功回 null
  async function walkToFirst(command, area) {
    note = `走到第一區 ${area}…`;
    deps.notify();
    let sent = false;
    deps.send(command, () => { sent = true; });
    const inArea = () => !!deps.room()?.startsWith(`${area}/`);
    for (let unsent = 0, waited = 0; !(sent && !deps.macroRunning() && inArea()); ) {
      if (cancelled) { deps.dropQueue(); return '已取消'; }
      if (!sent) unsent += 1;
      else if (!deps.macroRunning()) waited += 1;
      if (unsent >= RETURN_WALK_TICKS) return `回到巡怪區的指令 ${RETURN_WALK_TICKS / TICKS_PER_SEC} 秒內沒有送出（指令被擋住，或 @巨集 讀不到），沒有開始`;
      if (waited >= RETURN_WALK_TICKS) return `送出回到巡怪區的指令，${RETURN_WALK_TICKS / TICKS_PER_SEC} 秒內沒有走到第一區（${area}；人在 ${deps.room() ?? '讀不到房間'}），沒有開始`;
      await sleepTick();
    }
    for (let i = 0; i < RETURN_SETTLE_TICKS; i += 1) {
      await sleepTick();
      if (cancelled) return '已取消';
    }
    return null;
  }

  function stop(reason = '已停止') {
    if (starting) cancelled = true;
    if (state) finish(reason);
    else if (starting) fail('已取消', false);
  }

  const on = () => starting || state !== null;
  const describe = () => {
    if (!state) return { text: note || '未啟動', alert: noteAlert };
    // 面板那一行要短：怪只寫名稱（拿掉括號 ID），房間只寫房間代號（區域在地圖上看得到）；完整的放在 title
    const chainAt = state.chain ? `（第 ${state.chain.index + 1}／${state.chain.areas.length} 區）` : '';
    const who = (state.prescan ? '打怪前先掃描' : state.scan ? '掃描' : state.scholar ? '找書生' : state.mobs.length === 1 ? state.mobs[0].replace(/\s*\([^()]*\)\s*$/, '') : `${state.mobs.length} 種怪`) + chainAt;
    const room = key => (typeof key === 'string' ? key.split('/').pop() : key);
    if (state.trialRun) return { text: `試跑（第 ${state.chain.index + 1}／${state.chain.areas.length} 段）：走向 ${state.chain.areas[state.chain.to].area}…`, alert: noteAlert };
    // 到了那一區、讀完地圖（chain.to 已清掉）到下一步（撤退到可 ride 格子、待命）之間 phase 還是 area：寫到了哪一區
    if (state.phase === 'area') return { text: state.chain.to === null ? `${who}：換區，到了 ${state.area}…` : `${who}：換區，走向 ${state.chain.areas[state.chain.to].area}…`, alert: noteAlert };
    if (state.retreat && !state.resting) return { text: `${who}：為了${RETREAT_TEXT[state.retreat.why]}，走向可 ride 格子${state.goal ? ` ${room(state.goal)}` : ''}…`, alert: noteAlert };
    if (state.rest) {
      if (state.phase === 'return') return { text: `${who}：休息結束，${state.returnStage === 'walk' ? '走回巡怪區…' : `等氣回到 ${returnQiLine()}%（現在 ${Number.isFinite(deps.kee()) ? `${Math.round(deps.kee())}%` : '—'}）`}`, alert: noteAlert };
      return { text: `${who}：休息中，${state.waiting ? `約 ${hhmm(state.waiting.spawn)} 回來` : '等待指令送完…'}（跳過 ${state.rest.skip} 輪）${skippedShort(state.skipped)}`, alert: noteAlert };
    }
    if (state.resting) return { text: `${who}：休息中 ${Math.round(state.restPercent)}%→${state.settings.restResume}%${skippedShort(state.skipped)}`, alert: noteAlert };
    if (state.scholar?.active && state.scholar.found) return { text: `${who}：遇到書生，等書生助手處理完…`, alert: noteAlert };
    if (state.scholar?.active && state.scholar.idle) return { text: `${who}：戶外格子都看過了，等時間窗結束`, alert: noteAlert };
    if (state.waiting) return { text: `${who}：等下一個重生 ${hhmm(state.waiting.spawn)}（第 ${state.waiting.rounds} 輪到過 ${state.waiting.visited} 間）${skippedShort(state.skipped)}`, alert: noteAlert };
    if (state.phase === 'sort') return { text: `${who}：負重 ${state.load}%，整理中（${SORT_PHASE_TEXT[state.sortStage] ?? '…'}，第 ${state.sortCount + 1} 次）${skippedShort(state.skipped)}`, alert: noteAlert };
    if (state.checkingLoad) return { text: `${who}：看負重…${skippedShort(state.skipped)}`, alert: noteAlert };
    if (state.phase === 'standby') return { text: `${who}：等待指令送完，再校準伺服器時間…${skippedShort(state.skipped)}`, alert: noteAlert };
    if (state.calibrating) return { text: `${who}：校準伺服器時間…${skippedShort(state.skipped)}`, alert: noteAlert };
    if (state.trial) return { text: `${who}：在 ${room(state.trial.room)} 試出口${skippedShort(state.skipped)}`, alert: noteAlert };
    if (state.learning) return { text: `${who}：看 ${room(state.goal) ?? '房間'} 的出口…${skippedShort(state.skipped)}`, alert: noteAlert };
    if (state.assist) return { text: `${who}：在 ${room(state.assist.here)} 已下 fight，等你的觸發規則打完（看 l 與 i 的輸出）${skippedShort(state.skipped)}`, alert: noteAlert };
    if (state.phase === 'counter') return { text: `${who}：在 ${room(state.counterRoom)} 被攻擊，反擊${state.fight ? ` ${state.fight.mob.name}` : '，看房間…'}${skippedShort(state.skipped)}`, alert: noteAlert };
    if (state.fight) return { text: `${who}：在 ${room(state.goal)} 打 ${state.fight.mob.name}${skippedShort(state.skipped)}`, alert: noteAlert };
    if (state.phase === 'look') return { text: `${who}：到了 ${room(state.goal)}，看房間…${skippedShort(state.skipped)}`, alert: noteAlert };
    return { text: `${who}：走向 ${room(state.goal) ?? '…'}（剩 ${state.targets.size} 間）${skippedShort(state.skipped)}`, alert: noteAlert };
  };
  // 面板那一行只寫略過幾間（要看是哪幾間、為什麼，滑鼠移到那一行；停止時的訊息也會列）
  const summary = () => {
    const info = describe();
    return state ? { ...info, detail: [state.mobs.join('、'), state.goal ? `目標房間 ${state.goal}` : '', skippedDetail(state.skipped)].filter(Boolean).join('\n') } : info;
  };
  // 只公開遊戲已確認開戰的對手；打錯順位時使用回應中的實際名稱。
  const opponent = () => {
    const fight = state?.fight;
    if (!fight?.engaged) return null;
    return fight.wrong ? { name: fight.name, id: '' }
      : { name: fight.mob.name, id: fight.mob.id };
  };
  // 3D 地圖標亮用（唯讀）：巡怪進行中還沒處理的目標房間鍵，沒在巡怪時是空陣列
  const targetRooms = () => (state ? [...state.targets] : []);
  // 3D 地圖標紅箭頭用（唯讀）：巡怪現在打的那一隻（名稱(ID) 與它是房間畫面第幾個 ※ 怪物行），沒在打是 null
  const fightTarget = () => (state?.fight ? { full: state.fight.mob.full, position: state.fight.mob.position } : null);
  const snapshot = () => ({ on: on(), note, targets: state ? [...state.targets] : [], skipped: state ? state.skipped : [] });

  const exportLog = () => logLines.join('\n');

  // 別的功能（手動紀錄）寫一行到同一份巡怪紀錄，和巡怪自己的紀錄共用上限
  const recordLine = (event, text) => record('-', event, text);

  return { start, trialRun, stop, on, summary, snapshot, targetRooms, fightTarget, opponent, exportLog, noteSent, noteCommand, recordLine };
}

// 動畫與巡怪共用開戰句型；只接受行首，避免聊天引用造成誤判。
function combatStart(text) {
  const match = ENGAGE.exec(text) || ATTACKED.exec(text);
  return match?.index === 0 ? match[1] : null;
}
globalThis.CatworldMapHunt = { combatStart, SETTINGS_KEY, NPCS_KEY, EXITS_KEY, VISITED_KEY, CHAIN_KEY, CHAIN_TRIAL_KEY, FIELDS, GROUPS, fieldShown, isWideField, missingFields, fightFlow, parseStatusRules, parseBuffRules, parseMobCommands, mobCommandsFor, normalizeSettings, splitPhrases, bagList, bagItem, habitList, habitText, normalizeVisited, clearVisitedArea, normalizeChain, rearrangeChain, chainStatus, gapMs, giveList, skipList, SAFE_ID, splitIds, summaryLines, RESPAWN_MS, create };
})();
