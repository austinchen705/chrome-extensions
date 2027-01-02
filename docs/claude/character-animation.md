# 六系角色動畫

`character-animation.js` 的 `attach(root, imageUrl, monsterUrl, extraMonsterUrl, batchMonsterUrl, commonMonsterUrl, wildMonsterUrl, tombMonsterUrl, factionMonsterUrl, sceneUrl, appearances, { scenes, unknownMonsterUrl, nearbyPlayersUrl })` 建立可收合的面板區塊，回傳 `setWeapon`、`setAppearance`、`render`、`setMotion`。沿用主要武器設定，區塊內的切換不改裝備設定；浮動面板將外觀、武器、播放選擇保存到 characterAnimationPreferences，重新整理後恢復，尚未手動選武器時沿用主要武器。素材 `assets/characters.png` 為八欄六列，六列依序是劍、刀、杖、鞭、拳套、暗器；前四欄練功，後四欄戰鬥，用 CSS steps 播放。

待機與練功時，`renderPanel` 以 `CatworldMapCollect.currentRoom` 取得所在房間，再用巡怪共用的 `mapPlayers` 讀同房玩家；戰鬥時隱藏。最多畫三個等比例顯示的武林小角色，主角維持原本大小，人數超出時顯示 `+N`；角色標籤只在滑鼠移入或鍵盤／觸控聚焦時出現。遊戲目前的 map 名單只有玩家 ID，沒有名稱，因此標籤暫時顯示 ID；render 傳入 `{ id, name }` 時優先顯示名稱。`assets/nearby-players.png` 是三個概念角色的橫向圖集。

區域名稱含「銀杏」或依房間鍵分配到銀杏林的森林格子使用 `battle-ginkgo.png`，圖片尚未取得時回退森林。銀杏林在待機或練功且動畫開啟時飄落銀杏葉。紅花會囉嘍使用 `red-flower-henchman.png`，素材未取得時沿用紅花會幫眾圖。一般特攻維持角色原有比例和位置。

紅花會幫眾與高級幫眾各使用 `red-flower-member.png` 和 `red-flower-senior.png`，依名稱區分階級；兩者共用 ID，缺少名稱時保留原先的通用紅花會圖。

自己的坐騎由 `createMountTracker(自己的ID)` 判斷（ID 是 GMCP `char.id`，還不知道時只認上下馬的句子）：「你翻身騎到○○的背上。」「你從○○的背上跳了下來」、`l 自己的ID` 輸出裡自己的角色列（要有「」稱號，sc 的「人物名稱」列不算）、房間描述裡自己那一列（`content.js` 的 `noteRiders` 呼叫 `set`，判斷同別的玩家，見 `map-3d.md`「騎馬」）。Mukoda、猴大、小馬怪、筍大與 Fenrir 都會在選中的外觀下切到對應的四種坐騎八欄六列圖集，沿用六種武器列順序；預設外觀不切換騎乘圖。Mukoda 的黃色中等狀態與紅色快昏倒圖保留站立姿勢並使用清晰圖集，沒有支援的坐騎或 `l` 輸出顯示下馬時回到步行圖集；`sc` 的人物名稱列不會更新坐騎狀態。四種坐騎不顯示為外觀選項；preview 的「騎乘預覽」控制只模擬偵測結果。圖集列入 `character-assets.js` 下載清單與 `manifest.json` web-accessible 資源，發布到 `catworld-assets` 分支。

`content.js` 在 renderPanel 讀 `hunt.opponent()`：只有巡怪引擎的 fight.engaged 成立才回傳對手名稱與 ID；被圍攻顯示第一個已確認的對手，打錯順位時使用遊戲回應中的實際名稱。走路、等重生、只送出開打指令但還沒收到回應都待機。戰鬥 timer 不代表真正開戰；練功 timer 開啟且未全域閒置暫停時播放練功示意動畫，真正戰鬥優先。未有巡怪目標時，改讀 createCombatTracker 的新輸出追蹤：沿用 map-hunt.js 公開的 combatStart 句型，行首「你對著…說道／喝道」或「看起來…想殺死你」確認開戰，對手行首且含預設倒下字清除該對手。支援分段封包、多對手與無換行回覆，不靠 timer；只讀新輸出，不回放歷史，戰鬥途中才重新載入時須等下一次開戰訊號。收到登入提示或 GMCP 換房間清除追蹤。未辨識的結束句仍可能殘留到換房間，練功動畫表示練功 timer 已啟動，不是伺服器逐次練功回報。這不是遊戲逐擊同步。收合會停止播放；系統減少動態效果只影響播放開關的初始值，使用者可勾選「播放動畫」啟用。預覽頁點練功或戰鬥會呼叫 setMotion(true)，停止仍回待機。角色由 attachFloating 包裝 attach，建立獨立的 #catworld-character-panel shadow DOM，固定在遊戲頁右下角。主面板不放開啟按鈕，收合或移入 Document Picture-in-Picture 不會帶走角色；角色的戰鬥狀態仍由 renderPanel 更新。標題列拖曳，details 收合，× 關閉；關閉也收起 details 以停止動畫。設定頁輔助功能使用 chrome.storage.local.characterAnimationEnabled 控制顯示，只有 true 才開啟；× 同步設為 false，設定頁監聽儲存變更同步勾選。chrome.storage.local.characterPanelUi 保存 left、top、collapsed、dock 與 width（260–600px）；面板大小滑桿按比例縮放整個浮動面板，並在重新整理後恢復；視窗縮小與重新展開時將位置限制在可視範圍。每次 render 都會重新 place，所以面板高度一變，貼底或被限制在底部的面板就會上下跳；角色與怪物那一塊（`.cw-character-stage`）因此固定高度，對手名字最多兩行（`title` 放全名），不隨待機、戰鬥或對手名字長短改變面板高度。吸附：放開拖曳時離遊戲的 `#monitor` 或 `#map_table`（看得見的）某一邊 16px 以內就貼齊那一邊，`characterPanelUi.dock` 記住 `{ id, side, offset }`（offset 是沿著那一邊的位移，靠近左緣或上緣時為 0），之後每次 place 都依那個視窗的位置重算，所以視窗被移動時角色面板跟著走；那個視窗沒打開就用最後的 left/top；拖到不靠近任何視窗的地方放開就把 dock 清掉。

對手圖 `assets/monsters.png` 是三欄兩列：野狼、老虎、蛇、山賊、道士、士兵。`assets/monsters-extra.png` 是三欄四列：野狗、蝙蝠、腐屍／藍蜘、夜梟、巨鼠／年輕弟子、資深弟子、戰士／蒙古兵、霍都、隊長。`assets/monsters-batch3.png` 是三欄四列：和尚、忍者、骷髏人／黑熊、花豹、蠍子／蜈蚣、鱷魚、螃蟹／樹精、岩石怪、食人花；同類變種共用外觀。骷髏人優先於士兵與弟子；鱷魚不匹配人物稱號，螃蟹不匹配寄居蟹。`assets/monsters-common.png` 是三欄四列：獅子、猿猴、山豬／鹿、兔、蜂／蛾、蜥蜴、龜／蛙、龍蝦、寄居蟹。這批依名稱結尾配對，避免人物稱號或獸人誤套動物。`assets/monsters-wild.png` 是三欄四列：禿鷹、鸛鳥、天堂鳥／怨靈、食屍鬼、獸人／狼頭人、狗頭人、虎頭人／毒蘑菇、仙人掌、螳螂。`assets/monsters-tomb.png` 是三欄兩列：神鵰、隱魚、惡魔蛇／白猿、玉蜂、劉正風；劉正風依名字配對，其餘依指定物種名稱配對。`assets/monsters-factions.png` 是三欄五列：闖軍、獨眼獸、暗黑貓／隱屍、大蛞蝓、沙漠變形蟲／吸血水蛭、紅花會幫眾、蒙古將軍／石像、俠客島僕人、桃谷六仙代表、穿雲堂幫眾／武當七俠代表、神龍教教徒；同 ID 或同組成員共用一格。圖集索引為 0 至 6。獸人規則優先於普通動物，怨靈與普通鬼怪共用圖，具名鬼王不套用。ENEMIES 每筆是類型、名稱正規式、圖格索引、圖集索引（0 至 6）；具名角色與隊長先比對，再比對通用兵種。第四代以後的常見代數用年輕弟子，其他弟子用資深弟子；完整名稱仍顯示原文。這些是外觀示意，不是每隻 NPC 的專屬立繪；不認得的使用 enemy-unknown.png 通用可愛小怪，保留實際名稱；通用圖也尚未下載時才顯示外觀待補。名稱用 textContent，戰鬥結束清空；怪物的晃動僅為循環表現，不代表實際命中。

背景使用 assets/battle-{forest,town,mountain,indoor,cave}.png，場景背景與角色圖分開載入。render 接收共用 currentRoom 的 room：依 areaName 選擇場景，無地形線索以 room.key 固定分配森林／山地；這是區域與格子的外觀示意，不是精確逐格地形。缺少新背景時回退森林。render 的 qi 使用 readStat「氣」的 value/有效上限：90% 以上活力、30%～未滿90% 吃力、低於30% 快昏倒，搭配頭頂表情標籤與傾斜、降飽和疲態；Mukoda、小馬怪、猴大使用 lively 原圖與獨立 tired/faint 練功、戰鬥圖集直接改變臉部，每種武器列在各狀態保持相同順序；尚未取得狀態圖時回退 lively 圖與頭頂提示。筍大與 Fenrir 使用頭頂提示及 CSS 疲態，無有效數值時隱藏並清除疲態。場景裝飾不接收滑鼠事件；同房玩家小圖可聚焦，以顯示名稱或 ID。獨立面板攔下冒泡 click，避免遊戲 window.onclick 強制聚焦指令列而關閉選單。四位玩家使用 assets/player-bear.png、player-monkey.png、player-horse.png、player-bamboo.png，每張八欄六列，列順序同 WEAPONS，前四欄練功、後四欄戰鬥，共 24 組 192 格，單格保留透明間距，武器與特效不得越過圖格邊界；熊大為無服裝的圓頭棕熊、米色口鼻與無表情造型；小馬怪為奶油黃色圓嘴短腿造型，杖系為長槍。特殊外觀在單格裁切後以 transform 放大，Mukoda 重繪步行圖集以原尺寸顯示，Fenrir 為 1.6 倍，猴大、筍大為 1.4 倍，熊大與小馬怪因新圖構圖較大為 1.1 倍，縮放以底部為基準，預設六系外觀維持原尺寸；不得以放大背景圖集的方式改動圖格間距。appearances 將外觀名稱對應到圖片 URL；切換外觀保留武器，切換武器保留外觀，浮動面板的選擇會保存，預覽頁只影響本次顯示。Fenrir 使用 player-fenrir-practice.png 與 player-fenrir-combat.png；Mukoda 練功與戰鬥共用重繪的 player-mukoda-practice.png，都是八欄六列；appearances 中這兩個項目使用 { practice, combat } URL 物件，待機使用練功圖第一格，依模式切換圖集，CSS steps(8) 播放整列；舊字串 URL 項目仍是四格。動畫素材透過 web_accessible_resources 供內建與額外遊戲網站載入；只有圖片公開，不增加網站存取權限。載入清單同步 manifest 與 popup 備援注入。

怪名（加 ID）對應到哪張圖哪一格，面板的對手圖與 3D 地圖的怪物立牌共用 `enemyArtOf`（`ENEMIES` 的比對、紅花會專用圖的特例、對不到用通用小怪圖 `unknownMonsterUrl` 都在裡面；`sheetRows` 是每張圖集的列數）。`attach` 的回傳多一個唯讀的 `enemySprite(名稱, ID)`（3D 地圖的怪物立牌用，見 `map-3d.md`）：回 `{ url, cols, rows, col, row }`，圖集的格子是 `cols: 3`、`rows` 依 `sheetRows`，專用圖與通用圖是單張（1×1），連通用圖都沒有回 null。

`attach` 的回傳多一個唯讀的 `selfSprite()`（3D 地圖的自己立牌用，見 `map-3d.md`）：目前外觀與武器那一列的待機圖 `{ url, cols: 8, rows: 6, col: 0, row, combat }`，沒有圖或是單張的特殊圖（鞭、疲態）回 null；Fenrir、Mukoda 在窩夫樓或天福樓一樓（`room.innScene` 是 `inn-spring` 或 `tianfu-hall`；天福樓二樓 `tianfu-upstairs` 不換）顯示泡湯圖時回 `{ url: 泡湯圖, cols: 1, rows: 1, col: 0, row: 0, bath: true, combat: null }`（3D 地圖的溫泉用，見 `map-3d.md`）；`combat`＝戰鬥時播的格子 `{ from, count, ms }`：`data-frames="8"` 的圖整列（0、8、960 毫秒），其他後四欄（4、4、720 毫秒），單張圖（`data-frames="1"`）是 null。

`attach` 的回傳還有唯讀的 `playerSprite({ generic } | { skin })`（3D 地圖的其他玩家立牌用，見 `map-3d.md`「玩家立牌」）：`generic` 是 `nearby-players` 圖的欄，回 `{ url, cols: 3, rows: 1, col, row: 0 }`；`skin` 是外觀名（`skins` 的鍵，如 `筍大`），回該外觀 `practice` 圖的待機格 `{ url, cols: 8, rows: 6, col: 0, row: 0 }`；加 `mount`（`white` 等）回該外觀騎那匹馬的圖集；圖沒下載或外觀名不認得回 null。不看面板目前選的外觀與武器。

測試：`tests/integration/game/character-animation.test.js` 驗證六系選擇、模式優先與暫停、下載狀態提示；`tests/integration/background/character-assets-background.test.js` 驗證下載、增量、節流與失敗；`tests/unit/injection-lists.test.js` 驗證載入順序。預覽在 `output/imagegen/animation-preview.html`。圖片為生成素材，四格動作有姿勢跳動，並非骨架動畫。

## 角色圖：開發、發布與下載

圖（角色表、怪物表、山林背景）不放在擴充功能與主幹裡：主幹的 `.gitignore` 排除 `catworld-auto-command/assets/`，安裝腳本抓的 zip 不含圖。玩家打開角色動畫時才從 GitHub 的 orphan 分支 `catworld-assets`（只有 WebP 與 `assets-manifest.json`，不含程式碼）下載。

### 開發者（git clone 的本機）

1. 原始 PNG 放在本機 `catworld-auto-command/assets/<名稱>.png`，直接改這裡；**不要 commit 圖檔**（已被 gitignore）。
2. 本機有某張圖時擴充功能就用本機那張（開發模式），不下載；改完到 `chrome://extensions` 重新載入、重新整理遊戲分頁就看得到。
3. 新增一張圖：檔名就是邏輯名稱；把名稱加進 `character-assets.js` 的 `NAMES`，在 `content.js` 的 `mountCharacterAnimation` 接上（傳給 `attachFloating`），並加進 manifest 的 `web_accessible_resources`（開發模式讀本機圖要用）。
4. 想在本機看真正的下載流程：暫時把 `assets` 改名（例如 `assets-off`），重新載入擴充功能，設定頁取消再勾「顯示角色動畫」；看完改回名稱、再重新載入。

### 預覽（不用載入擴充功能）

- `output/imagegen/animation-preview.html`：用瀏覽器直接打開（file://，不用伺服器），載入真正的 `character-animation.js` 與本機 `assets/` 的 PNG，可切全部外觀、六種武器、練功／戰鬥／待機、氣量綠黃紅。改了圖或動畫程式，重新整理頁面就看得到。外觀與圖的對應寫在同資料夾的 `animation-preview.js`，新增外觀或新圖時要一起加。
- 同資料夾的 `four-player-preview.html`（四位玩家外觀）、`all-characters-weapon-position-preview.html`（各外觀武器位置對照）是調圖時用的專題預覽，打開方式相同。
- 預覽讀的是本機原始 PNG，不是玩家下載的 WebP；要確認 WebP 壓縮後的樣子，用 `node tools/publish-assets.js --out <資料夾>` 輸出後直接看檔案。

### 發布給玩家

1. `npm install`（需要 devDependency `sharp`）。
2. `node tools/publish-assets.js --publish`：把本機 assets 的 PNG 轉 WebP 品質 85（`monsters` 縮到 768×512、其他 `monsters-*` 768×1024、`battle-forest` 960×540 cover，角色表維持原尺寸只轉格式），算 sha256 與大小寫成 `assets-manifest.json`（`{ 名稱: { file, sha256, size } }`），在暫存 worktree 把 `catworld-assets` 分支的內容整個換成這次的輸出並 commit；圖沒變就不 commit。只想看輸出不碰 git：`--out <資料夾>`。
3. 確認後 `git push origin catworld-assets`。玩家的擴充功能最晚一天內（遊戲頁載入時的檢查）只補下載 sha256 變了或新增的圖。
4. 程式端也有改（例如新增名稱、接線）時，主幹照一般流程升版、寫 CHANGELOG、push；圖片分支要先 push，否則新版會一直顯示下載失敗。

### 玩家端的下載與更新（程式行為）

圖不在擴充功能裡，打開動畫（characterAnimationEnabled 從關變開）時 background 從 https://raw.githubusercontent.com/austinchen705/chrome-extensions/catworld-assets/ 讀 assets-manifest.json（{ 名稱: { file, sha256, size } }）並逐檔下載，sha256 不符視為失敗、不存；每張圖存成 chrome.storage.local[`characterAsset:<名稱>`] 的 data URL，需要 unlimitedStorage 權限。索引 chrome.storage.local.characterAssets 是 { files: { 名稱: { sha256, size } }, checkedAt, error: { at, message }, downloading: { done, total, at } }：checkedAt 是上次成功檢查的時間，error 只在最近一次檢查失敗時存在（成功就清掉），downloading 只在下載中存在；每存一張圖就連同索引一起寫一次，所以進度看得到，一張失敗不影響其他張，已成功的保留。更新是增量的：只下載索引沒有或 sha256 和清單不同的圖，清單已經沒有的連同圖鍵一起刪除；本機 assets/ 有的圖不下載。節流沿用新版本檢查的 CatworldUpdateCheck.shouldCheck（欄位名 checkedAt、error.at 就是為了共用）：動畫開著的遊戲頁載入時送訊息 CHARACTER_ASSETS_CHECK，background 在距上次成功超過一天、且上次失敗已過一小時時才檢查；已下載的圖缺任何一張（不含本機有的）時不受節流；索引停在 downloading 但這個 service worker 沒有進行中的下載（worker 被終止過）時重新開始。動畫從關變開一律立刻下載，不節流。網址、鍵名、名稱清單與 resolveUrl 在 character-assets.js（background 用 importScripts，遊戲頁在 manifest 與 popup 備援注入的清單裡）。本機 assets/<名稱>.png 存在（開發模式）就用本機網址、background 不下載那張；探測由 background 做（訊息 CHARACTER_ASSETS_PROBE 回 { ok, local: [名稱] }），遊戲頁不自己 fetch 本機網址。遊戲頁只在動畫開著時才問與讀圖鍵，拿不到的圖不給（attach 對沒有網址的角色圖用 none、對手顯示「外觀待補」）；動畫開啟或索引變動時重讀，圖有變才重新建立面板；索引只有進度變動時只更新狀態文字。attachFloating 回傳的 setStatus(text, level) 控制面板標題下的 .cw-asset-status：下載中顯示「角色圖下載中 NN%」（不上色），失敗顯示「角色圖下載失敗，稍後重試」（level 'warn'，琥珀 #ffb347，換訊息時用 classList.toggle 清掉舊上色），完成或動畫沒開就隱藏。

## 單張角色素材

`appearances` 可提供 `bath`、`whipPractice` 和 `whipCombat` 單張素材。浴湯圖依房間場景切換；鞭法素材依練功或戰鬥模式選取，並以 CSS 動作保持角色動態；騎馬時一律用騎馬圖集（它有六系武器列），鞭的單張圖只在沒騎馬時用，所以騎馬時 3D 地圖的 `selfSprite()` 也拿得到騎馬圖；沒騎馬、面板顯示鞭的單張圖時，`selfSprite()` 改回 Mukoda 圖集（練功或戰鬥那張）的鞭那一列，3D 地圖才不會退回方塊小人。

- **3D 地圖開著時收起面板**：`attachFloating` 回傳的 `setSuppressed(on)` 讓面板藏起來（`host.hidden = !enabled || suppressed`），圖與狀態照常更新，3D 的 `selfSprite`／`enemySprite` 照樣拿得到；content.js 在 `applyZapFeatures` 依 `zapFeatures.map3d` 呼叫，重建面板時也補套一次。測試：`character-animation.test.js` 的「3D 地圖開著時角色面板收起…」。
