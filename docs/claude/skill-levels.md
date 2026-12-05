# 技能等級（置頂浮窗）

- `skill-levels.js`（manifest 與 popup 備援注入的 `files` 都要載入，在 `whisper-block.js` 之後、`content.js` 之前；`content.js` 的 `initPanel` 用 `attach(root)` 建立，要包 try/catch）在數值區塊（`.stats`）下面加一行 `.skill-levels`，只在置頂浮窗顯示（`:host(:not([data-pip]))` 隱藏，和數值、密語區塊一樣）。顯示 sk 裡打勾（`ˇ`，目前 enable 的）技能與等級，照 sk 列出的順序，不分內功、輕功等類別，例如「飛燕穿雲鞭 274｜般若行步 211｜天邪心法 211」；等級讀不到寫「—」，sk 沒讀過（或沒有打勾的）就整行 `hidden`。
- **不自己送指令**：`content.js` 的輸出觀察器每批把新增文字餵給 `feed`，靜止 300 毫秒（或累積滿 2 秒）解析一次。`parseChecked` 要有 sk 的標題「你目前所學過的技能」才算，取行首是 `ˇ` 的技能名稱（沒有標題的零星幾行不換掉原本的清單）；`parseSkills` 讀 sk 的每一行「名稱 (id) - 描述 等級/」（不看標題）；`parseLevelUps` 讀「你的「X」進步了！」（使用者貼的練功輸出），已知等級就加一。sk 讀到比記的高、或看到進步了，那門技能在等級後面顯示 `↑` `UP_MS`（10 秒）。
- 記在 `chrome.storage.local.skillLevels`（`{ checked: [技能名稱], levels: { 技能名稱: 等級 } }`，讀回用 `normalize` 丟掉形狀不對的），設定備份的「累積資料」區塊；晚到的讀取不蓋掉這次已經讀到的輸出。
- sk 的格式來自使用者貼的真實 `sk -r` 輸出（打勾的行首是 `ˇ`，沒勾的是全形空白）。測試：`tests/unit/skill-levels.test.js`（解析、打勾清單的更換、箭頭時間、壞資料）、`tests/integration/game/skill-levels.test.js`（整個 content script，輸出進來後那一行的文字、升級、儲存、重新整理後沿用）。jsdom 算不出 `:host` 樣式，「只在置頂浮窗看得到」只能手動驗證。
