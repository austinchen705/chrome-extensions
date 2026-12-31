# 解謎

- 資料是 `zap-data.json` 的 `riddles`（總表）與 `pages`（步驟頁），由 `tools/zap-parse.js` 產生：總表沒有連結，靠選單名稱對應（`RIDDLE_ALIASES` 列出 6 個對不上的別名），共用頁面（玉蕭劍法／彈指神通／糖果等）整頁共用步驟；總表少於 40 個謎時產生腳本失敗、不覆寫。
- 步驟的指令抽取是保守的（`extractCommands`／`recognizeSegment`）：一步只要有任何一段不認得就整步為空，不給只有一半的指令。「不認得」包含：段首不是 `VERBS`（從真實頁面統計的動詞白名單）或方向；指令本身又出現別的動詞（兩個指令黏在一起，例如 `run … n give woman letter`）；指令後面的說明裡還有動詞、方向或 `about`（代表有東西被丟掉）；中文引數只在 `ask … about`、`buy/say/search/push/touch` 後面才算，其他動詞後面的中文是說明；`ps.` 以後都是說明。改規則要用真實頁面（唐門 `qu3-2` 第 7 步、`qu2-4` 第 3 步）驗證。
- 共用頁（同一頁有好幾個謎）用 `sectionSteps` 依步驟的 `heading` 分段，只顯示被點的謎自己的那一段；認不出分段就回傳整頁（寧可多顯示），步驟序號仍是該頁的位置（編輯與儲存用）。`startsAtInn` 判斷路徑是不是從醉仙樓出發（只認 `run e 5n o`／`2o` 開頭）。
- `parseRiddlePage` 另外輸出 `preamble`（第一步之前的文字）與步驟的 `heading`（「入古墓：」「男：」這類小標題或標籤，不接到上一步）；UI 兩者都要顯示。
- `zap-riddles.js` 不碰 DOM，要同時加進 manifest 與 popup 備援注入、且在 `zap-panel.js`／`zap-riddle-ui.js` 之前。條件分組：未達優先於需自行確認；讀不到的狀態要傳 `NaN`（不是 0，0 會被當成「不夠」）。
- 「送出」只能走 `content.js` 的 `startMacro`（`zap-riddle-ui.js` 的 `deps.startSteps`）：這樣才算 `active()`、驗證碼時被 `cancelMacros` 取消；不要另造送出通道、也不要直接操作 `#input`。
- 補的指令存在 `chrome.storage.local.riddleCommands`，以「頁面檔名＋步驟在該頁的位置」為鍵並逐步記錄存檔當時的步驟數（`ns`，舊資料用整頁的 `n`；不用頁面印的編號，共用頁會重新編號）；「步驟已變動」逐步判斷，改一步不能讓其他補過的步驟的警告消失。匯入先驗證形狀，不合法不能動既有資料；`storage.onChanged` 要同步另一個分頁的改動，否則會用舊資料蓋掉對方。`startMacro` 回傳是否真的啟動（格式錯誤回 `false`），UI 據此決定說不說「已送出」。UI 在 shadow DOM 內，輸入框要擋掉冒泡。
- 六脈神劍（頁面 `qu1-7.htm`，沒有步驟，網站原文是書生物品表）的詳情多一個「物品清單」分頁（`zap-riddle-ui.js` 的 `renderItems`），資料是內建的 `scholar-items-data.js`（見 `docs/claude/builtin-data.md`）：每樣顯示名稱、類別（買、撿、殺怪、鑑定、解謎）、各地區的取得方式。「讀身上」經 `deps.readInventory`（`content.js`：`askGame('i', 'inventory', …)`，走共用送出佇列、來源 `scholar`）取得 `i` 的輸出，用 `scholar.js` 的 `matchInventory`（依賴 `hunt-parse.js` 的 `parseInventory`／`quantityOf`）對照：身上的名稱要等於清單名，或是「數詞＋一個量詞」加清單名（「一顆玄鐵石」「四十四把竹劍」），多疊加總；沒有量詞的名稱不拆數詞（「三字經」不會被當成「三」＋「字經」）。有的標「✓ ×數量」，沒有的標「缺」。讀到的英文 id 依角色（`deps.characterName`，沿用 `content.js` 的 `characterName()`，讀不到角色名就不存）記在 `chrome.storage.local.scholarItemIds`（`{ 角色: { 中文名: 英文 id } }`，只合併這次讀到的，沒讀到的保留舊的），已加進設定備份。`i` 沒有回應（沒讀到「載重」）時顯示錯誤、不標任何東西。
- 物品清單每一列有「購買指令」欄（`;` 分隔，可寫 `@巨集 N`），存在 `chrome.storage.local.scholarBuyMacros`（`{ 中文名: 指令 }`，所有角色共用，已加進設定備份「累積資料」區塊，雲端同步跟著該區塊走），欄位有填才出現「執行」。執行 = `scholar.js` 的 `buyMacroText`（照那一列原樣，不自動加 `recall`）經 `deps.runMacro`（`content.js` 的 `runScholarMacro`：`expandHuntCommand` 展開 `@巨集 N` 後 `startMacro(…, 'scholar', { onEnd })`，來源 `scholar`，巡怪紀錄記成（書生））送出，巨集最後一個指令送出才算跑完（`onEnd(true)`；被取消回 `false`）；跑完才重讀 `i`。「把缺的都跑一遍」= `missingToRun`（最近一次讀身上缺的、有填指令的，照清單順序，沒填的不管哪一類都不跑）一樣一個接一個跑，全部跑完重讀 `i`；沒讀過身上時不跑。「停止」設旗標並呼叫 `deps.stopMacros`（`cancelMacros('scholar')`），停下後不再送任何指令也不重讀；巨集沒啟動（格式錯）或被別處取消（驗證碼、停止一切）時同樣中斷並顯示錯誤。

## 書生助手：遇到書生自動給

- 面板「書生助手」開著時（手動走路、巡怪、掃描都算），`content.js` 的 `scholarStep` 依 `CatworldScholar.classifyLine` 判讀新出現的遊戲文字（只認行首，頻道轉貼的不算）。狀態：idle → pending（送 `follow dire`，等「你決定開始跟隨…」）→ following → handling（`matchRequest` 認物品、必要時讀 `i`）→ giving（送 `give dire <ref>`，等結果）→ following。
- `matchRequest(句子, 物品名們)`：物品名每個字依序出現（中間可夾亂碼）就算命中，取字數最多的；一樣長的有好幾個或一個都沒中＝認不出。`findOwned(i 文字, 名稱)` 回 `parseInventory` 的那一筆，`give` 用它的 `ref`（同 ID 有好幾樣時是「armor 2」，不是只有 ID）。最近一次 `i` 超過 60 秒才重讀；給出去後就丟掉那份讀數。
- 結果：成功計入 `scholarSuccess[角色]`、面板「已成功 N／3」，滿 3 或「已經對六脈有相當的領悟」就關助手、`follow none`；沒解成不計次；書生消失送 `follow none`。認不出、身上沒有、各種逾時（跟隨 8 秒、給了 20 秒、出現後 3 分鐘沒說話也沒消失）是 warn：響鈴、閃標題、`ALERT`（系統與 LINE 通知）；遇到、成功、沒解成、解滿是 info：只送 `ALERT`，不響。逾時與 warn 都回 idle（逾時會送 `follow none`）。
- 出沒紀錄（`scholarSightings`）最後一筆補 `matched`（認成什麼，認不出是 null）與 `result`（`success`／`failed`／`already`／`unrecognised`／`missing`／`timeout`），補寫走 `annotateScholar`，和出沒事件同一條有順序的佇列（`CatworldScholar.annotateSighting`）。巡怪跑著時每個動作也寫進巡怪紀錄（`hunt.recordLine('書生', …)`）。
- 不處理：跟著書生時被怪打（遊戲角色自己還手）。測試：`tests/unit/scholar.test.js`（`matchRequest`、`findOwned`、`annotateSighting`）、`tests/integration/game/scholar.test.js`（假遊戲演整段流程）。

## 袋子（東西不在身上時）

- 設定頁「地圖巡怪」→「六脈神劍」組的「袋子」（`scholarBags`，文字，預設空＝不看袋子）：用、或逗號分開的袋子寫法，第一個袋子是 `bag`、第二個是 `bag 2`。`map-hunt.js` 的 `bagList` 在 `normalizeSettings` 整理：只留 `/^[a-z][a-z ]*( \d+)?$/i`（英文字母與空格、可接一個數字）、不分大小寫去重、最多 5 個，不合的靜默丟掉（和 `giveItems` 一樣，設定頁存檔時被整理掉）。遊戲的 help bag 說袋子和裡面的東西不會存檔，登出後東西可能不見。
- `scholar.js`：`parseBag(l 袋子的輸出)` 取「裡面有：」之後的行（格式和 `i` 一樣「中文名(english id)」，同 id 第 N 個的 ref 是「id N」，樣本 `tests/fixtures/scholar/look-bag.txt`），沒有「裡面有」（空袋、讀不到）回空陣列；`locateItem(名稱, i 文字, [{ bag, text }])` 身上優先、再依設定順序找各袋子，回 `{ where: 'body' | 'bag', bag?, ref, id }` 或 null；`matchInventory(清單, i 文字, 袋子們)` 有給袋子時每筆多 `bags: [{ bag, qty }]`，`have` 身上或袋子有一個就算。
- 給書生（`content.js` 的 `scholarRequest`）：先照以前在身上找；**身上沒有才**用 `readScholarBags` 對每個袋子送 `l <袋子>`（`ASK.bag`，走共用送出佇列、來源 `scholar`）。東西在袋子裡就送 `get <ref> from <袋子>`（`ASK.take`），等 `/^你從.+中拿出/`（論壇樣本「你從金毛黑皮男的白色布袋中拿出一顆玄鐵石。」；失敗的字樣沒有樣本，4 秒內沒看到就算失敗）；拿出後送 `give dire <id>`，只有身上本來就有同 id 的別樣東西時才重讀 `i`、改用 `findOwned` 的 ref。拿不出來是 warn（「從袋子拿不出 X」），什麼都不給、繼續跟著，紀錄 `result: 'missing'`；身上和袋子都沒有時 warn 寫「身上和袋子都沒有」（沒設定袋子仍是「身上沒有」）。
- 物品清單的「讀身上」（`readBody`）：`i` 之後經 `deps.readBags`（`content.js` 的 `readScholarBags`）依序讀各袋子；每列標「✓ ×數量」（身上）與「袋子 bag 2 ×數量」（各袋子），只有袋子有時是「✓ 袋子 bag ×N」；英文 id 身上沒有時取袋子裡的，照樣記進 `scholarItemIds`；某個袋子完全沒回應（空字串）時訊息用 warn 列出。測試：`tests/unit/scholar-bag.test.js`、`tests/integration/game/scholar.test.js` 的 `bag:`、`zap-riddle-ui.test.js` 的 `read body with…`。
