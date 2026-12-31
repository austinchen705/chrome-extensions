# 3D 地圖

- **開關與檔案**：設定頁「3D 地圖」（`popup.html` 的 `featureMap3d`，存在 `zapFeatures.map3d`，缺值＝關）。開著而且地圖視窗打開時，遊戲的地圖視窗改顯示目前所在區域的 3D 地圖。三支檔案（manifest 與 popup 備援注入的 `files` 都要載入，在 `force-cap.js` 之後、`content.js` 之前；`map-route.js` 要更早載入）加上打包的 three.js：
  - `map-3d.js`＝場景資料層，不碰 DOM、不碰 three.js。`CatworldMap3d.buildScene(html, { self, defaultChar, area })` 把區域那一塊（`m-區域`）的 innerHTML 轉成場景描述（房間座標、出口、單行道、標記字與顏色、通往別區的標記）；房間座標與出口沿用 `map-route.js` 的 `parseArea`（和巡怪同一份），標記與通往別區的標記（class `N6` 的 `<a>`）另掃一遍，格子的算法和 `parseArea` 一致（`tests/unit/map-3d.test.js` 用 `tests/fixtures/map/` 的真實樣本確認一致）。標記字＝格子上的字不是 `□` 也不是標題列 `data-default-grid` 的值；顏色取 class 裡的 `N0～N7`、`H0～H7`（class 可以有好幾個，像有玩家的 `B5`）。`routeTo(scene, from, to)` 與 `walkCommand(steps)` 算路線與指令（見「路線與走過去」）。
  - `map-3d-render.js`＝繪製層（three.js）。`CatworldMap3dRender = { loadThree, create }`；`create(container, THREE, { onHover, onSelect })` 回 `{ update(scene), setVisible(bool), setMode('over'|'first'), setFacing(方向, animate), setMotion(bool), refit(), dispose() }`。`loadThree` 在功能開著、第一次要畫時才 `import(chrome.runtime.getURL('vendor/three/three.module.min.js'))`（three.js r160 打包在 `vendor/three/`，附 LICENSE，列在 manifest 的 `web_accessible_resources`；沒開功能不載入）。three.js 是單一的 ES module，不能用 `three/addons`（裡面 import 裸的 `'three'` 解析不到），所以俯視的拖曳旋轉、滾輪縮放、右鍵平移自己寫。畫法見下一條「畫面」。
  - `map-3d-ui.js`＝接進遊戲（`CatworldMap3dUI.attach(deps)` 回 `{ setEnabled, destroy, facing }`）。`content.js` 的 `initPanel` 建立、`applyZapFeatures` 呼叫 `setEnabled`、`retire()` 呼叫 `destroy()`。
  - **整合測試換繪製器**：`map-3d-render.js` 開頭 `if (globalThis.CatworldMap3dRender) return;`，測試在載入腳本之前用 `preload` 先定義假的 `CatworldMap3dRender`（`loadThree`、`create` 可以丟錯模擬沒有 WebGL；假繪製器記下 `update` 收到的場景、`setVisible`、`setMode`、`setFacing`、`refit` 與 create 收到的 `options`，測試用 `options.onHover`／`onSelect` 模擬滑鼠）。

- **畫面**（`map-3d-render.js`，不開真陰影）：
  - **像素貼圖**：草、石板、土路、木頭、屋瓦、樹皮、樹葉、灰泥牆都在執行時用 canvas 畫成 16×16（`TEXTURES`，固定亂數），`NearestFilter` 放大、重複，快取在 `textures`，`dispose()` 時釋放；沒有任何圖檔。灰色的貼圖（屋瓦、灰泥）乘上色調（`textured(名稱, 色調)`）做出不同顏色的屋頂與牆，每種貼圖加色調只有一份材質。長長的路用 uv 倍數讓貼圖沿著路重複。
  - **天空與雲**：天空是很大的反面球（漸層貼圖，天頂的藍到天邊的淡色，跟著相機走），第一人稱的霧用天邊的顏色，遠處地面融進天空；雲是幾團白色方塊，**只在第一人稱**畫（俯視時相機高過雲，會擋住地圖），在自己頭頂的範圍內緩緩飄、飄出去從另一邊回來。光是半球光加一盞斜上方的平行光。
  - **假陰影**：小人（含自己）與樹腳下是圓形的漸層貼圖平面（`blob`，樹的用一個 InstancedMesh）。
  - **樹**：樹幹與兩層樹冠用 InstancedMesh（樹冠每棵綠得不太一樣，`setColorAt`），會輕輕搖：在頂點著色器裡依實例位置錯開相位、越高搖得越多（`swaying`，`onBeforeCompile` 加 `uTime`），不用每張更新矩陣。
  - **依標記字蓋的房子**（`buildHouse`，幾個方塊疊出階梯狀的屋頂，材質共用）：客（兩層樓、旗與燈籠）、藥（綠頂、藥罐）、當（灰石牆、大門）、錢（金頂、門上的銅錢）、武（寬矮的大廳、紅柱、旗）、驛（長屋、馬欄、乾草）、書（藍頂、台階）、廟（台基、紅柱、翹角金頂）、賭（紅牆黑頂、燈籠）、鑑（紫頂、水晶）、商（櫃台、紅白遮陽棚、木箱）、防（石牆、盾牌）、益、鏢，沒有對應的用一般的房子；標記字的看板掛在房子上方。第一人稱站在有標記字的房間時，眼睛往房子的反方向挪一點，不站在牆裡。
  - **小人**：自己（黃色，比別人大一圈、腳下有環）與其他玩家、怪物都有身體、頭、腿、手臂。
- **動態效果**：設定頁「3D 地圖動態效果（樹搖、雲飄）」（`featureMap3dMotion`，存在 `zapFeatures.map3dMotion`，**缺值＝開**，緊接在「3D 地圖」勾選後面），`content.js` 的 `applyZapFeatures` 呼叫 `map3d.setMotion`，`map-3d-ui.js` 記著、繪製器建好就套用（`renderer.setMotion`）。開著而且視窗看得到時，繪製器持續畫（每秒最多 30 張：樹搖靠時間、雲飄靠每張的時間差）；關掉時時間歸零、畫最後一張靜止的，之後閒置不排下一張（和以前一樣）；視窗關著、按了「2D」一張都不畫，不論開關。
- **怎麼取代地圖視窗**：3D 容器（`[data-catworld-map3d]`）是 `#map_table` 的子節點、絕對定位疊在 `#map_wrapper` 上（`#map_table` 是 static 時才改 `position: relative`，記著原本的 inline 值）。遊戲原本的文字地圖只用 `#map_wrapper` 的 `visibility: hidden` 藏起來，**絕對不能**移除它、改 `display`（會讓格子失去版面）、改它的 innerHTML：巡怪讀 `document.getElementById('m-區域').innerHTML`（`content.js` 的 `areaHtml`），`map-collect.js` 的 `currentRoom`（伺服器位置關掉時的後備）用格子的 `getBoundingClientRect` 找蓋住 `#map_anchor` 的房間，兩者都要照常。容器不蓋標題列（`#map_header` 是遊戲的拖曳把手，也放標怪物的選單）。藏起來之前 wrapper 的 inline `visibility` 原值存在 wrapper 的 `data-catworld-map3d-hidden` 屬性（值＝原值），關掉功能或按「2D」時照這個還原；新程式啟動時（`attach`）會移除舊程式（擴充功能重新載入後留在頁面上的孤兒，見 `orphan-instances.md`）留下的容器、把手，並照屬性還原 wrapper 的 `visibility`、`#map_table` 的大小與 `position`（`#map_table` 原本是 static 時才被改成 `relative`，原本的 inline 值存在它的 `data-catworld-map3d-position` 屬性，關掉功能時照這個還原）；`sync()` 與 `refresh()` 都先看 `alive()`，失效的孤兒自己 `setEnabled(false)`，不會再碰共用的屬性與節點；擴充功能的連線失效（`alive()` 為 false）時自己 `setEnabled(false)`。容器的 `mousedown` 會 `preventDefault` 並停止傳遞：不讓遊戲輸入框失去游標、事件不傳給遊戲的視窗。
- **「2D」按鈕**：容器右上角，臨時換回遊戲原本的文字地圖（`pointer-events: none` 讓點擊穿到遊戲的地圖），按鈕變成「3D」，再按回來；不存檔，關掉總開關也重設。

- **什麼時候畫**：只有開關開著、body 有 `display_map` class（遊戲的地圖視窗打開）、而且不在「2D」時才畫。body class 變動由 MutationObserver 看；視窗開著時另有 `#map_wrapper` 的 MutationObserver（子節點、文字、class）與 400 毫秒的定時器（靠捲動換格子的後備位置沒有任何 DOM 變動可看）；這些都合併成一次 `refresh()`。`refresh()` 算一個簽章（區域、自己的房間、文字地圖版本、玩家、怪物資料版本、目標房間、點選的房間與路線），沒變就什麼都不做，所以站著不動不重畫；文字地圖沒變時沿用上次解析的結果。視窗關掉、按「2D」、關掉功能時停掉所有觀察器與定時器，繪製器 `setVisible(false)` 停掉動畫迴圈。繪製器自己用 `requestAnimationFrame`，每秒最多 30 張，只有資料或視角變了、或有移動／轉向動畫時才排下一張；容器是 0×0 時等 100 毫秒重試一次，還是 0×0 就放棄，下次更新再畫。
- **畫不出來**：WebGL 建立失敗、three.js 載入失敗，容器顯示一句說明（警告色 `#ffb347`）；這一區的地圖畫布還沒出現也是（`NO_MAP`）。「2D」始終可用。失敗之後不再重試，要關掉再開功能。

- **資料來源**（都在 `content.js` 接 `CatworldMap3dUI.attach` 的地方）：
  - **自己的位置**：`CatworldMapCollect.currentRoom(document)`，全專案唯一的位置入口，伺服器位置（`room.location`）開著就用它，關掉或還沒收到就看蓋住 `#map_anchor` 的格子（見 `gmcp-log.md`「目前位置」）；沒有位置就用地圖視窗顯示的區域。
  - **其他玩家**：`mapPlayers(區域, 房間代號)`（`content.js`，巡怪也用它），伺服器整區名單（`map.sync`、`map.update`，換區作廢，自己已排除），沒有名單時看地圖格子的 `title`；沒有 ID 的空陣列丟掉。
  - **怪物**：`mapStore()` 的合併結果（蒐集到的加內建的，見 `map-collect.md`）依區域整理成 `{ 房間鍵: [名稱] }`，**蒐集到的名稱排前面（儲存裡 `mapMonsters` 的原樣），再接內建的**（`withBuiltin` 是內建在前，巡怪等共用它所以不改，3D 地圖在 `content.js` 的 `map3dLoad` 自己排；被 `gone` 拿掉的不算），第一次要用時才讀，讀不到在 console 記錄錯誤，`mapMonsters` 儲存一改就重讀；資料沒變回傳同一個物件（簽章靠它判斷）。
  - **目標房間**：`hunt.targetRooms()`（`map-hunt.js`，唯讀，回 `state.targets` 的複本，沒在巡怪是空陣列；巡怪行為不受影響），是還沒處理的目標，處理完就從標亮拿掉。
  - 場景描述 `{ area, rows, cols, rooms, roads, portals, self, players, mobs, targets, route }`：`players` 房間鍵 → ID、`mobs` 房間鍵 → 名稱、`targets` 房間鍵清單、`route` 點選的房間沿途的房間鍵（不含起點），都只含目前區域的房間。繪製：每間房的玩家一個藍色小人（多於一個標 `×n`）、怪物紅色小人（最多四個）、目標房間琥珀色底板加上方的箭頭、路線房間青色底板。
- **說明框**（左上，`[data-catworld-map3d-info]`）：滑過的房間（繪製器 `onHover` 回報，俯視才有）或沒滑過時自己站的房間：**平常只有一行**（房間代號與標記、`玩家 N`、`怪物 N`，沒有的省略，例如 `目前所在：0v（客）　玩家 3　怪物 7`），滑鼠移到說明框上才展開成完整名單（玩家 ID、怪物名稱〔去掉 `(ID)`〕各最多三個，再多寫「等 N 位／種」）；寬度上限容器的 45%，不遮住畫面中央；說明框本身收滑鼠事件（`mouseenter`／`mouseleave`），畫布上滑過房間仍照常更新那一行。第一人稱時自己房間的怪物名字另外畫成小標籤（只畫這一間，貼圖不便宜）。

- **路線與走過去**：俯視時點房間（繪製器 `onSelect`；按下到放開移動不超過 5 像素才算點，再多是拖曳；點的是地板或房子）。`CatworldMap3d.routeTo` 用 `CatworldMapRoute.route`（和巡怪同一份出口資料）算路線，回 `{ steps, rooms, command }`；`walkCommand` 把同方向連續合併成 `run 2s e` 的寫法，**只有一步就送方向本身**（`e`），沒有步驟是空字串。左下角的路線框顯示「目標：代號（標記）」、指令、「走過去」與「取消」；走不到（例如單行道的另一頭）顯示「走不到那裡」（警告色）、已經在目標房間顯示「你已經在這裡」、不知道自己在哪顯示「不知道你在哪，算不出路線」，這三種都沒有「走過去」。選取的房間不在目前區域就自動清掉。
- **送出與忙碌**：「走過去」按下當下重新讀位置、重算路線，經 `startMacro(指令, 'map3d')` 送出——**不用 `queueCommand`**：單一指令的佇列項目只有 `active()` 時才送，閒置時送不出去，`startMacro` 讓巨集在跑算 `active()`（和怪物面板的「走過去」同一條路）；來源 `map3d` 在巡怪紀錄的「送出」行顯示「3D 地圖」（`SOURCE_LABELS`）。不直接寫遊戲輸入框。忙碌判斷是 `content.js` 的 `automationBusy()`：巡怪、去鑑定、巨集、角色忙碌、驗證碼、真人驗證任一在進行（`huntRunning() || macroRuns.size > 0 || charBusy() || Boolean(captcha) || presenceOpen()`）；**定時、隨機不算**（它們本來就一直在送，不擋這個功能）。裝備列自動讀取與商人自動 list 共用同一個 `automationBusy`，忙碌時按鈕 `disabled`（每次 `refresh()` 都重算，忙碌狀態變了沒有事件），按下時也再擋一次；送出後選取清掉。

- **第一人稱與羅盤**：右上角「第一人稱／俯視」按鈕切換，選擇存在 `map3dView.mode`。第一人稱站在自己的房間裡（眼睛高度 0.42）看出去：天空色與霧（2～9）、視角 70°、移動時輕微上下晃（移動 0.45 秒）；俯視的小人隱藏。**面向由 UI 持有**（`facing`，初始朝南，`attach(...).facing()` 讀得到），繪製器只照 `setFacing` 播轉向動畫（0.22 秒、走最短的方向）。走到相鄰的房間（出口對得上）時面向轉到走的方向，被傳送（沒有出口對得上）維持原面向。第一人稱不點房間選路線（點、滑過、拖曳、滾輪都關），切過去時清掉選取。
  - **羅盤**（右下，`[data-catworld-map3d-compass]`，`data-facing`；每個方向的字 `[data-catworld-map3d-dir]` 有 `data-open`）：八個方向的字依面向轉位置、**只轉位置、字本身維持正的**（用累計角度，轉一格就轉 45°，不會倒轉一大圈），有出口的綠色、沒有的灰色，頂端有面向記號。路線框在左下，不和它重疊。
  - **鍵盤**：容器可聚焦（`tabindex=0`）；第一人稱時，在容器上按下滑鼠（或切到第一人稱）才把焦點給 3D 視窗；方向鍵只在第一人稱、事件目標就是容器時才攔（`preventDefault`）。焦點在遊戲輸入框時事件根本不會到容器，遊戲照常用方向鍵；俯視不攔。← → 每次轉 45°（八個方向），只動畫面、不送任何指令；↑ ↓ 見下面的試用。
- **方向鍵移動（試用）**：設定頁「第一人稱用方向鍵移動（試用）」（`featureMap3dKeys`，存在 `zapFeatures.map3dKeys`，缺值＝關，和 `whisper`、`scholar` 一樣是 `zapFeatures` 的子選項，所以已在 `helpers` 備份區塊）。勾了之後，第一人稱、焦點在 3D 視窗時，↑ 往面向的方向、↓ 往相反的方向：該方向沒有出口就顯示「這個方向沒有路」（警告色，1.8 秒）、不送；有出口就呼叫 `deps.step({ forward, facing, direction })`，`content.js` 在不忙碌（同一個 `map3dBusy`）時 `startMacro(direction, 'map3d')` 送一個方向，忙碌回 false（不送）。沒勾時 ↑ ↓ 什麼都不做、也不提示（勾選的判斷只在 `map-3d-ui.js` 的 `deps.keysOn()`）。**不先動小人**：新位置要等伺服器回報（`room.location`），畫面才跟著動。**防連送**：送出一步之後，位置還沒變就再按會用同一個房間的出口再送一次同一步，所以送出後記下出發的房間，那個房間仍是目前位置、而且 1.5 秒內（`STEP_WAIT_MS`）再按 ↑ ↓ 一律忽略；位置一變就恢復。

- **上下樓**：遊戲的 2D 地圖沒有上下樓的符號（只有單行道的 ↑↓），伺服器位置 `room.location` 也沒有出口，所以只能從走進房間時的出口行（「這裡明顯的出口是 …」「這裡唯一的出口是 …」，`hunt-parse.js` 的 `parseExits` 解析，已經把 northup、southdown 等全名轉成 nu、sd 等縮寫，其餘照原樣小寫）記下來，**去過的房間才有**。
  - **記錄**（`content.js` 的 `watchExits`／`recordMap3dExits`，每批新輸出都看，不論 3D 地圖開不開）：出口行出現後等 600 毫秒（讓位置跟上），用 `CatworldMapCollect.currentRoom` 的房間記；這段時間內出現不只一段出口行（`run` 連走好幾間）分不出是哪一間，整批不記。存在 `chrome.storage.local.map3dExits`＝`{ "區域/房間": [出口指令…] }`，**只記出口行裡有上下樓的房間**，記下那間房的全部出口（要分得出單純的 north 和 northup）；之後再走進去發現沒有上下樓了就拿掉。全域（地圖資料，和 `mapMonsters` 一樣不分角色）、最多 3000 間（超過丟最舊的），歸在設定備份的 `data` 區塊。
  - **場景**：`CatworldMap3d.withExits` 給每間房加 `recorded`（記下的全部出口，沒記錄是 null）與 `updown`（`[{ cmd, dir, up }]`，`upDownOf` 認短的 u、d、nu、sd、nwu… 與全名 up、northup…；`dir` 是帶的方向，單純的上下是 null）。`attach` 的 `deps.exits(區域)` 提供，資料沒變回同一個物件。
  - **畫面**：往上是房間上的石階（單純的 up 是木梯），往下是地板的洞加往下的階梯；帶方向的畫在房間那一側、朝那個方向，單純的上下畫在房間左上角。第一人稱羅盤中央多「上」「下」兩格（不跟著轉，`data-catworld-map3d-level`、`data-open`），房間有任何往上（往下）的出口就是綠色。
  - **走路**：地圖畫的是往 X 方向相連、但這間房記下的出口裡沒有單純的 X、卻有帶 X 的上下樓（northup 這類）時，`stepCommand` 改送記下來的那個指令（紅花會往陳家洛要 `nu`）。`routeTo` 的 `steps`／`command` 用實際要送的指令（`run eu e`、單步 `eu`），方向鍵的 `deps.step({ …, command })` 也一樣；第一人稱按 ↑ ↓ 時，地圖沒畫這個方向、但記下有帶這個方向的上下樓也算有路，不會誤報「這個方向沒有路」。沒有記錄照舊。
- **視窗大小**：右下角（`#map_table` 的子節點 `[data-catworld-map3d-handle]`）的把手，滑鼠移到哪裡右下角就跟到哪裡；**上緣釘在原地**：遊戲的視窗是 `position: fixed`，真實遊戲頁量到 `bottom` 來自遊戲的樣式表（沒有 inline top），視窗是靠 `bottom` 定位，不釘的話往下拖視窗會往上長、滑鼠永遠追不上、高度一路暴增（實際發生過）。所以開始調整時量一次視窗的位置（之後都用這個起點算，不用即時的矩形），把 inline `top` 設成那個位置、`bottom` 設 `auto`，視窗往右、往下長；大小 ＝ 滑鼠位置扣掉起點。大小夾在最小 300×220 與「瀏覽器視窗扣掉左緣、上緣」之間（記住的大小套用時同樣夾；夾過不為了這件事重寫儲存，下次拖曳結束才存）。遊戲若改用 inline 的 `right` 定位，`right` 跟著退。調整前把 `#map_table` 原本 inline 的 `width`、`height`、`right`、`top`、`bottom` 與我們釘上去的 `top` 存在它的 `data-catworld-map3d-size` 屬性（JSON），關掉功能時只還原記過的屬性；`top`、`bottom` 只在 `top` 還是我們釘的值、`bottom` 還是 `auto` 時才還原——玩家拖標題列搬動視窗（遊戲改了 `top`）之後就維持玩家放的位置，不蓋回去。調整過的視窗，容器改成填滿標題列以下的全部（文字地圖那一塊還是原本的大小，不去改它，遊戲自己的版面與後備位置不受影響）、並呼叫繪製器 `refit()`。放開滑鼠才存。
- **儲存鍵 `map3dView`**：`{ mode: 'over' | 'first', width, height }`，全域（不分角色），開關開著時讀一次（壞資料當作沒記過；讀回來之前玩家已經操作過就不蓋掉），視窗大小在地圖視窗出現後套用。和 `macroWindowSize`、`pipSize` 一樣是各裝置自己的版面偏好，**在 `settings-backup.js` 的 `EXCLUDED_KEYS`**，不匯出、不同步（`settings-backup.md` 的守門測試掃得到 `PREF_KEY`）。

- **限制**：
  - 沒有房間名稱（只有房間代號與標記字）；只畫目前所在的區域，不能切到別區查看。
  - 沒有用角色圖與怪物圖做成看板，小人都是方塊。
  - 俯視的點選與滑過靠 three.js 射線，第一人稱不支援點房間。
  - jsdom 排不出版、畫不出 WebGL：射線的命中、拖曳旋轉的手感、真實遊戲頁裡容器有沒有蓋對位置、遊戲怎麼定位 `#map_table`（只處理了左緣固定與 inline `right` 兩種）都只能在真實遊戲頁與 headless Chrome 截圖驗證。
  - 單一步直接送方向（`e`）而不是 `run e`；遊戲的 `run` 是否接受單一步沒有在文件裡找到依據。
- **測試**：
  - `tests/unit/map-3d.test.js`：場景層與 `parseArea` 在真實樣本上一致、標記與顏色、通往別區的標記、`walkCommand`、`routeTo`、`upDownOf`、`stepCommand`、`withExits`；`tests/unit/hunt-parse.test.js`：出口行的上下樓縮寫。
  - `tests/integration/game/map-3d.test.js`（整個 content script 在 jsdom，假繪製器）：開關與遊戲地圖的隱藏與還原（含 inline 原值、孤兒殘留）、「2D」、場景內容與換區、位置後備、視窗關著不畫、站著不動不重畫、WebGL／three.js 失敗、玩家與怪物與目標房間（含跑一次真的巡怪）、說明框、點房間與「走過去」（含忙碌、走不到、已經在、不知道位置、取消）、俯視與第一人稱切換與記住、轉向與羅盤、鍵盤與焦點、視窗大小與還原、方向鍵試用（該送與不該送各一組）。
  - `tests/integration/settings/map-3d-settings-ui.test.js`：「3D 地圖」、動態效果（缺值＝開）與試用勾選會存進 `zapFeatures`，動態效果勾選緊接在「3D 地圖」後面。
  - `tests/unit/settings-backup.test.js`：新的儲存鍵一定要分類。
  - 實際畫面用 headless Chrome（`--use-angle=swiftshader`）截圖確認，README 的截圖也是這樣產生的（用真實的 `map-route.js`、`map-3d*.js` 與 `tests/fixtures/map/` 的樣本）。
