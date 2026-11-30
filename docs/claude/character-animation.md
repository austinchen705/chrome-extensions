# 六系角色動畫

`character-animation.js` 的 `attach(root, imageUrl, monsterUrl, extraMonsterUrl)` 建立可收合的面板區塊，回傳 `setWeapon`、`render`、`setMotion`。沿用主要武器設定，區塊內的切換只影響本次顯示，不改裝備設定。素材 `assets/characters.png` 為八欄六列，六列依序是劍、刀、杖、鞭、拳套、暗器；前四欄練功，後四欄戰鬥，用 CSS steps 播放。

`content.js` 在 renderPanel 讀 `hunt.opponent()`：只有巡怪引擎的 fight.engaged 成立才回傳對手名稱與 ID；被圍攻顯示第一個已確認的對手，打錯順位時使用遊戲回應中的實際名稱。走路、等重生、只送出開打指令但還沒收到回應都待機。戰鬥／練功觸發開關是 timer，不可當角色行為。未有巡怪目標時，改讀 createCombatTracker 的新輸出追蹤：沿用 map-hunt.js 公開的 combatStart 句型，行首「你對著…說道／喝道」或「看起來…想殺死你」確認開戰，對手行首且含預設倒下字清除該對手。支援分段封包、多對手與無換行回覆，不靠 timer；只讀新輸出，不回放歷史，戰鬥途中才重新載入時須等下一次開戰訊號。收到登入提示或 GMCP 換房間清除追蹤。未辨識的結束句仍可能殘留到換房間，實際練功仍僅供預覽播放。這不是遊戲逐擊同步。收合會停止播放；系統減少動態效果只影響播放開關的初始值，使用者可勾選「播放動畫」啟用。預覽頁點練功或戰鬥會呼叫 setMotion(true)，停止仍回待機。樣式與事件跟著 shadow DOM 搬到浮窗，不依賴主頁的動畫計時器。

對手圖 `assets/monsters.png` 是三欄兩列：野狼、老虎、蛇、山賊、道士、士兵。`assets/monsters-extra.png` 是三欄四列：野狗、蝙蝠、腐屍／藍蜘、夜梟、巨鼠／年輕弟子、資深弟子、戰士／蒙古兵、霍都、隊長。ENEMIES 每筆是類型、名稱正規式、圖格索引、是否第二張圖集；具名角色與隊長先比對，再比對通用兵種。第四代以後的常見代數用年輕弟子，其他弟子用資深弟子；完整名稱仍顯示原文。這些是外觀示意，不是每隻 NPC 的專屬立繪；不認得的顯示外觀待補。名稱用 textContent，戰鬥結束清空；怪物的晃動僅為循環表現，不代表實際命中。

三張素材透過 web_accessible_resources 供內建與額外遊戲網站載入；只有圖片公開，不增加網站存取權限。載入清單同步 manifest 與 popup 備援注入。

測試：`tests/integration/game/character-animation.test.js` 驗證六系選擇、模式優先與暫停；`tests/unit/injection-lists.test.js` 驗證載入順序。預覽在 `output/imagegen/animation-preview.html`。圖片為生成素材，四格動作有姿勢跳動，並非骨架動畫。
