# 技能等級（置頂浮窗）

- `skill-levels.js`（manifest 與 popup 備援注入的 `files` 都要載入，在 `whisper-block.js` 之後、`content.js` 之前；`content.js` 的 `initPanel` 用 `attach(root)` 建立，要包 try/catch）在數值區塊（`.stats`）下面加一行 `.skill-levels`，只在置頂浮窗顯示（`:host(:not([data-pip]))` 隱藏，和數值、密語區塊一樣）。顯示內功、主技能、輕功目前 enable 的那門技能與等級，例如「天邪心法 166｜飛燕穿雲鞭 201↑｜般若行步 18」；等級讀不到寫「—」，enable 沒讀過就整行 `hidden`。
- **不自己送指令**：`content.js` 的輸出觀察器每批把新增文字餵給 `feed`，靜止 300 毫秒（或累積滿 2 秒）解析一次。`parseEnable` 要有「以下是你目前使用中的特殊技能」才算，每行取類別、英文類型、技能名稱，技能是「無」的不算；`parseSkills` 讀 sk 的每一行「名稱 (id) - 描述 等級/」（不看標題，分頁的後幾頁也讀得到）；`parseLevelUps` 讀「你的「X」進步了！」（使用者貼的練功輸出），已知等級就加一。sk 讀到比記的高、或看到進步了，那門技能在等級後面顯示 `↑` `UP_MS`（10 秒）。
- 主技能：enable 裡類別第一個字和設定頁的主要武器（`mainWeapon`，劍、刀、鞭、杖、拳套、暗器）第一個字相同的那一行（鞭→鞭法、拳套→拳腳）；沒設定或 enable 沒有那一類就只顯示內功與輕功。杖、暗器在 enable 的類別名稱沒有樣本。
- 記在 `chrome.storage.local.skillLevels`（`{ enabled: [{ label, type, skill }], levels: { 技能名稱: 等級 } }`，讀回用 `normalize` 丟掉形狀不對的），設定備份的「累積資料」區塊；晚到的讀取不蓋掉這次已經讀到的輸出。
- enable 與 sk 的格式來自使用者貼的真實輸出（sk 用 `tests/integration/game/force-cap.test.js` 的樣本）。測試：`tests/unit/skill-levels.test.js`（解析、挑哪三門、箭頭時間、壞資料）、`tests/integration/game/skill-levels.test.js`（整個 content script，輸出進來後那一行的文字、升級、儲存、重新整理後沿用）。jsdom 算不出 `:host` 樣式，「只在置頂浮窗看得到」只能手動驗證。
