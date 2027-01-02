// 3D 地圖的繪製層（three.js）：吃 map-3d.js 的場景描述，畫出像素風的方塊世界（草地、石板房間、土路、單行道箭頭、依標記字蓋的各種小房子與標記字、
// 通往別區的環、固定亂數的樹與石頭、方塊小人、上下樓的階梯與洞）。自己在俯視時用角色動畫的圖（scene.selfSprite）做成面向鏡頭的立牌，沒有圖就用方塊小人。貼圖全部執行時用 canvas 畫成 16×16 再用最近點取樣放大，沒有任何圖檔；
// 天空是漸層的大球、第一人稱時有緩緩飄動的方塊雲；不開真陰影，小人與樹腳下用圓形的假陰影；樹會輕輕搖（頂點著色器裡算，不用每張更新矩陣）。
// 介面是 create(container, THREE, { onHover(房間鍵或 null), onSelect(房間鍵), selfHealth() → 自己的氣 0～100 或 NaN }) → { update(scene), setVisible(visible), setMode('over'|'first'), setFacing(方向, animate), setMotion(bool), hit({ side, amount, index }), special({ index }), loot({ index, item, money }), setMobHealth({ index, pct } 或 null), refit(), dispose() }，
// 滑鼠指到的房間用 onHover 回報、點一下（移動不超過 5 像素，和拖曳旋轉分開）某間房用 onSelect 回報（說明與路線由 map-3d-ui.js 畫），
// map-3d-ui.js 只靠這個介面與 loadThree() 接，整合測試在載入腳本之前先定義 globalThis.CatworldMap3dRender 換成假的（這份檔案看到已存在就跳過）。
// three.js 是單一的 ES module（vendor/three/three.module.min.js），不用 addons，所以俯視的拖曳旋轉、滾輪縮放、右鍵平移自己寫在這裡。
// 怪物用角色動畫的怪物圖（scene.mobArt，和 scene.mobs 同順序，沒有圖的那隻畫方塊小人）做成面向鏡頭的立牌：同一個網址只載入一份，格子靠 repeat／offset 切。
// 打鬥（scene.combat 有對手時）：對手的手臂來回揮、身體往前撲，自己在俯視時播立牌的攻擊格子（沒有圖就揮方塊小人的手臂、朝對手轉身），第一人稱右下角依 scene.weapon 畫一把方塊武器、揮一下；
// hit() 收到傷害事件：打出去的對手閃白、頭上跳黃色數字，被打的畫面下方跳紅色數字、第一人稱畫面晃一下。special() 收到放特攻：正在打的那隻身上播約半秒的刀光與光爆（俯視與第一人稱）。loot() 收到撿屍：搜到的東西名字（錢是金色、其他白色）從倒下那隻（index 是 -1 就在自己腳邊）身上往上飄，跟傷害數字同一種字與動作。這些全部只在動態效果開著時播。
// 血條：正在打的那隻怪（setMobHealth）頭上一條，自己的氣（selfHealth，每一幀與每半秒讀一次）俯視只在打鬥中畫在頭上、第一人稱是畫面下方正中間一條 HTML；減少時被扣掉的那段淡色留著慢慢縮（動態效果關掉直接跳）。
// 最多每秒 30 張；動態效果（樹搖、雲飄、打鬥動作）關掉、而且沒有移動或轉向動畫、視角沒變時不排下一張；視窗關著（setVisible(false)）一張都不畫。
// 室內（scene.interiors＝房間鍵 → 種類，見 CatworldMap3d.interiorsOf）：第一人稱站在那格時畫那間店（或客店、客房）的室內（FURNITURE 表，第一次站進去才蓋）；站在裡面時範圍內別格的房子、招牌、樹、石頭與雨雪不畫，俯視照舊。
(() => {
if (globalThis.CatworldMap3dRender) return;

const THREE_FILE = 'vendor/three/three.module.min.js';
const FRAME_MS = 1000 / 30;
const MOVE_SEC = 0.22;
const TURN_SEC = 0.22;
const EYE = 0.42; // 第一人稱的眼睛高度
const HORIZON = '#d6ebfa'; // 天邊的顏色，第一人稱的霧也用它，遠處的地面才會融進天空
const NIGHT = '#0d1117';
// 六種天氣（場景的 weather，見 CatworldMap3d.weatherOf）：天空漸層（天頂、半空、天邊）、半球光（天空色、地面色、強度）、平行光（太陽或月光）、雲的顏色與不透明度、雨雪粒子；
// 天邊的顏色同時是霧色（第一人稱的霧、俯視非晴天的遠霧），clear 就是原本的樣子
const WEATHERS = {
  clear: { top: '#3d82d4', mid: '#7fb6ea', horizon: HORIZON, hemi: ['#eef6ff', '#6b7b50', 1.2], sun: ['#fff1d2', 1.15], cloud: ['#ffffff', 0.93], fog: null, fall: '' },
  cloudy: { top: '#7f90a3', mid: '#a3b1bf', horizon: '#c3ccd5', hemi: ['#dfe4ea', '#7a8272', 1.2], sun: ['#dcdcd8', 0.5], cloud: ['#d3d9df', 0.95], fog: [10, 48], fall: '' },
  rain: { top: '#4f5a66', mid: '#6d7985', horizon: '#8a949e', hemi: ['#bcc8d4', '#4f5850', 0.9], sun: ['#b8c4d0', 0.22], cloud: ['#8f98a2', 0.97], fog: [14, 55], fall: 'rain' },
  storm: { top: '#20262e', mid: '#38414c', horizon: '#525b66', hemi: ['#8f9bab', '#3a4238', 0.6], sun: ['#8e9aab', 0.12], cloud: ['#4c545e', 0.98], fog: [10, 44], fall: 'storm' },
  snow: { top: '#aebccb', mid: '#cdd8e3', horizon: '#e6edf3', hemi: ['#ffffff', '#c8d2dc', 1.6], sun: ['#f4f2ee', 0.6], cloud: ['#f3f6f9', 0.95], fog: [6, 34], fall: 'snow' },
  night: { top: '#060a16', mid: '#101a38', horizon: '#1d2a4e', hemi: ['#7f97e0', '#39446e', 0.78], sun: ['#8fa8ff', 0.6], cloud: ['#27314f', 0.9], fog: [18, 65], fall: '' },
};
const FALL = { rain: { count: 900, speed: 15, opacity: 0.6 }, storm: { count: 1300, speed: 22, opacity: 0.7 }, snow: { count: 800, speed: 1.6, opacity: 0.95 } };
const FALL_HEIGHT = 16;
const FLASH_SEC = 0.2;
const FLOOR = 0.16; // 房間地板的頂面高度
const WATER_TOP = FLOOR + 0.04; // 溫泉水面的高度
const SOAK_SINK = 0.16; // 泡在溫泉裡：一般的立牌與第一人稱那一組往下沉這麼多（露出胸口以上）
const SOAK_BATH = 0.05; // 泡湯圖自己畫了水面，只放低一點浮在池面上
const INTERIOR_HALF = 2.6; // 室內的半邊長（四面牆在 ±2.6）
const INTERIOR_CLEAR = 3.1; // 站在室內時，離那格這麼近（每軸）的樹與石頭不畫
const INTERIOR_HIDE = 3.5; // 站在室內時，離那格這麼近的別格房子與招牌不畫
const POOL_RADIUS = 1.7; // 第一人稱的大池子：圈住同格站位最遠的那一排（約 1.35）
const DIRS = { n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0], nw: [-1, -1] };
const yawOf = dir => Math.atan2(-DIRS[dir][0], -DIRS[dir][1]);
const CLICK_PX = 5; // 按下到放開移動不超過這麼多像素才算點一下，再多就是拖曳旋轉或平移
// ansi.css 的 XTerm 色碼
const ANSI = { N0: '#666666', N1: '#cd0000', N2: '#00cd00', N3: '#cdcd00', N4: '#0000ee', N5: '#cd00cd', N6: '#00cdcd', N7: '#e5e5e5', H0: '#7f7f7f', H1: '#ff0000', H2: '#00ff00', H3: '#ffff00', H4: '#5c5cff', H5: '#ff00ff', H6: '#00ffff', H7: '#ffffff' };
const MAX_MOBS = 8; // 同格的怪最多畫幾隻，超過標「×總數」
const MAX_PLAYER_ART = 3; // 同格的玩家有立牌圖時最多畫幾個，超過標「×總數」
const artSig = art => (art ? `${art.url.length}:${art.url.slice(-40)}:${art.col}:${art.row}` : ''); // 網址可能是很長的 data URL，簽章只放頭尾的特徵
const KNOCKED_OUT = '昏迷不醒'; // 房間畫面裡怪的 <狀態>：小人倒在地上
const ART_FIRST = 0.34; // 第一人稱怪物立牌的邊長（圖集每格與單張圖都是正方形）
const ART_OVER = 0.5; // 俯視的立牌畫大一點（鏡頭遠）
const FONT = '600 64px "Microsoft JhengHei", "PingFang TC", sans-serif';

// 像素貼圖的畫法：[基色 r,g,b, 雜訊幅度, 加上去的細節（g＝2D 畫筆、px(x,y,色)、rnd）]
const TEXTURES = {
  grass: [[84, 138, 58], 26, (g, px, rnd) => { for (let i = 0; i < 26; i += 1) px(rnd() * 16 | 0, rnd() * 16 | 0, rnd() < 0.5 ? '#6aa84a' : '#3f7a35'); }],
  stone: [[168, 164, 154], 14, g => { g.fillStyle = '#8a857b'; for (let i = 0; i < 16; i += 1) { g.fillRect(i, 0, 1, 1); g.fillRect(0, i, 1, 1); g.fillRect(i, 8, 1, 1); g.fillRect(8, i, 1, 1); } }],
  road: [[206, 186, 140], 18, (g, px, rnd) => { for (let i = 0; i < 10; i += 1) px(rnd() * 16 | 0, rnd() * 16 | 0, '#a58f66'); }],
  wood: [[146, 98, 54], 10, g => { g.fillStyle = '#6e4724'; for (let y = 0; y < 16; y += 4) g.fillRect(0, y, 16, 1); }],
  roof: [[226, 226, 226], 12, g => { g.fillStyle = '#9c9c9c'; for (let y = 0; y < 16; y += 4) { g.fillRect(0, y, 16, 1); for (let x = (y / 4) % 2 ? 2 : 6; x < 16; x += 8) g.fillRect(x, y + 1, 1, 3); } }],
  bark: [[104, 74, 46], 16, g => { g.fillStyle = '#4a321d'; for (let x = 1; x < 16; x += 4) g.fillRect(x, 0, 1, 16); }],
  leaves: [[64, 146, 62], 40, (g, px, rnd) => { for (let i = 0; i < 30; i += 1) px(rnd() * 16 | 0, rnd() * 16 | 0, rnd() < 0.5 ? '#8fcf6a' : '#2f6a33'); }],
  plaster: [[236, 226, 204], 9, (g, px, rnd) => { for (let i = 0; i < 8; i += 1) px(rnd() * 16 | 0, rnd() * 16 | 0, '#cfc2a2'); }],
};

// 每種室內的家具（第一人稱站在那格才顯示）：種類 → (kit) => 擺家具。種類是標記字（驛 藥 當 武 商 錢 客 廟 賭 鑑 防 書，客＝客店）或 'roadside-inn'（客店）、'guest-room'（客房）；
// kit 由 create 裡的 interiorKit 給：big(寬, 高, 深, 材質或顏色, 離格子中心的 x, 離地板的高, 離格子中心的 z)、em(色, 發光色)＝自發光材質、glassMat、wood、dark、sign(字, 色, 大小, x, y, z)、
// lamp(x, z, 高, 色, 發光色)＝吊著的燈籠、shell({ wall, ceil, floor, ... })＝共用的房間殼（地板、四面牆、樑柱、天花板）、S＝房間的半邊長；座標都是相對格子中心，房間殼在 ±S
const FURNITURE = {
  '驛'({ big, dark, wood, sign, lamp, shell, S }) {
    shell({ wall: '#d8c49a', ceil: '#7a5a3a', floor: '#a8946a', beam: '#6a4a2a' });
    big(1.8, 0.02, 1.4, '#d9b44a', -0.6, 0.0, 1.9); big(1.4, 0.02, 1.0, '#c9a43a', 1.0, 0.0, 0.4); // 地上的乾草
    // 公告板
    big(2.0, 1.05, 0.06, dark, 0, 0.4, -S + 0.08); big(1.86, 0.91, 0.02, '#c9a36a', 0, 0.47, -S + 0.12);
    [[-0.7, 0.9, '#f4efe4'], [-0.3, 0.55, '#f4efe4'], [0.15, 0.85, '#efe0b8'], [0.6, 0.6, '#f4efe4'], [0.0, 0.5, '#f4efe4'], [-0.65, 0.5, '#efe0b8'], [0.7, 0.95, '#efe0b8']].forEach(([x, y, c]) => { big(0.3, 0.38, 0.01, c, x, y, -S + 0.14); big(0.04, 0.04, 0.012, '#c0392b', x, y + 0.27, -S + 0.145); });
    sign('驛', '#ffd27a', 0.55, 0, 1.22, -S + 0.14);
    // 馬鞍架（北）：兩根柱子一根橫桿，上面的馬鞍
    for (const [cx, cz] of [[-1.6, -2.1], [-0.5, -2.15]]) {
      big(0.06, 0.85, 0.06, dark, cx - 0.4, 0, cz); big(0.06, 0.85, 0.06, dark, cx + 0.4, 0, cz); big(0.9, 0.05, 0.08, dark, cx, 0.8, cz);
      big(0.55, 0.08, 0.26, '#7a4a2a', cx, 0.85, cz); big(0.14, 0.1, 0.2, '#5a3218', cx + 0.2, 0.93, cz); big(0.14, 0.08, 0.2, '#5a3218', cx - 0.2, 0.93, cz); big(0.52, 0.02, 0.22, '#a83a2a', cx, 0.93, cz);
      big(0.04, 0.3, 0.04, '#3a2a20', cx, 0.5, cz + 0.15);
    }
    // 乾草堆（東北）
    for (const [x, y, z] of [[1.75, 0, -2.0], [2.15, 0, -2.0], [1.75, 0, -1.55], [1.95, 0.38, -1.85], [2.2, 0, -1.55]]) { big(0.6, 0.38, 0.42, '#d9b44a', x, y, z); big(0.62, 0.04, 0.44, '#a88a2a', x, y + 0.12, z); big(0.62, 0.04, 0.44, '#a88a2a', x, y + 0.26, z); }
    // 馬槽（西）：深色木槽、水面、草料
    big(0.5, 0.34, 2.0, dark, -2.15, 0, 0.5); big(0.4, 0.02, 1.9, '#4a7fb0', -2.15, 0.33, 0.5); big(0.3, 0.08, 0.5, '#d9b44a', -2.15, 0.33, -0.1);
    for (const z of [-0.5, 1.5]) big(0.08, 0.5, 0.08, dark, -2.15, 0, z);
    big(0.08, 0.06, 2.2, dark, -1.8, 0.5, 0.5);
    // 驛卒的桌子（東）：信件、印章、墨
    big(0.55, 0.05, 1.3, wood, 2.05, 0.6, 0.7); for (const z of [0.15, 1.25]) big(0.06, 0.6, 0.06, dark, 2.05, 0, z);
    big(0.3, 0.02, 0.22, '#f4efe4', 2.05, 0.65, 0.45); big(0.3, 0.02, 0.22, '#efe0b8', 2.05, 0.67, 0.5); big(0.08, 0.08, 0.08, '#c0392b', 2.0, 0.65, 0.95); big(0.08, 0.06, 0.08, '#2a2a30', 2.1, 0.65, 1.1);
    // 包裹與信筒（南）
    for (const [x, z, s] of [[-1.7, 2.0, 0.5], [-1.1, 2.1, 0.4], [1.5, 2.0, 0.55]]) { big(s, s * 0.8, s, '#b08a58', x, 0, z); big(s + 0.02, 0.04, 0.06, '#7a4a2a', x, s * 0.4, z); big(0.06, s * 0.8 + 0.02, s + 0.02, '#7a4a2a', x, 0, z); }
    big(0.18, 0.5, 0.18, '#9a2a24', 0.9, 0, 2.2); big(0.2, 0.05, 0.2, '#ffd27a', 0.9, 0.5, 2.2);
    for (const dx of [-1.6, 1.6]) lamp(dx, 1.0, 1.1, '#ffd27a', '#c98a1e');
    lamp(0, -1.0, 1.15, '#ffd27a', '#c98a1e');
  },
  '藥'({ big, dark, wood, sign, lamp, shell, S }) {
    shell({ wall: '#cfe3c6', ceil: '#6a5238', floor: '#b8a47a', beam: '#6a4a2a' });
    // 百子櫃：滿牆的小抽屜
    big(3.9, 1.4, 0.22, dark, 0, 0.05, -S + 0.17);
    for (let r = 0; r < 6; r += 1) for (let c = 0; c < 11; c += 1) {
      const x = -1.7 + c * 0.34, y = 0.1 + r * 0.22;
      big(0.3, 0.18, 0.03, (r + c) % 2 ? '#b98a56' : '#a87848', x, y, -S + 0.3); big(0.05, 0.04, 0.02, c % 3 ? '#e8c04a' : '#efe9da', x, y + 0.08, -S + 0.32);
    }
    sign('藥', '#9fe29f', 0.45, 0, 1.2, -S + 0.4);
    // 櫃台、天平、藥臼
    big(3.0, 0.52, 0.5, dark, 0, 0, -1.55); big(3.1, 0.05, 0.56, wood, 0, 0.52, -1.55);
    big(0.04, 0.4, 0.04, dark, -0.6, 0.57, -1.55); big(0.6, 0.025, 0.025, '#c9a33c', -0.6, 0.93, -1.55);
    for (const x of [-0.88, -0.32]) { big(0.01, 0.16, 0.01, '#3a2a20', x, 0.78, -1.55); big(0.16, 0.02, 0.16, '#c9a33c', x, 0.76, -1.55); }
    big(0.12, 0.1, 0.12, '#8a8a90', 0.5, 0.57, -1.55); big(0.03, 0.16, 0.03, '#d9cdb4', 0.52, 0.6, -1.55);
    [[1.0, '#efe9da'], [1.2, '#a0623a'], [1.4, '#5f9e6a']].forEach(([x, c]) => { big(0.14, 0.18, 0.14, c, x, 0.57, -1.55); big(0.1, 0.03, 0.1, '#3a2a20', x, 0.75, -1.55); });
    big(0.26, 0.02, 0.2, '#f4efe4', -1.2, 0.57, -1.55);
    // 兩側牆：三層架子擺藥罐
    for (const side of [-1, 1]) {
      const x = side * (S - 0.2);
      [0.4, 0.85, 1.3].forEach((y, i) => {
        big(0.3, 0.04, 2.2, wood, x, y, 0.3);
        for (let j = 0; j < 7; j += 1) { const c = ['#efe9da', '#a0623a', '#5f9e6a', '#c8a45a'][(i + j) % 4]; const hh = 0.18 + (j % 2) * 0.06; big(0.17, hh, 0.17, c, x, y + 0.04, -0.65 + j * 0.32); big(0.13, 0.03, 0.13, '#3a2a20', x, y + 0.04 + hh, -0.65 + j * 0.32); }
      });
      for (const z of [-0.8, 1.4]) big(0.06, 1.4, 0.06, dark, x, 0, z);
    }
    // 屋樑下吊的藥草
    for (const [x, z] of [[-1.6, 0], [1.6, 0], [-1.6, 1.7], [1.6, 1.7]]) for (let i = 0; i < 3; i += 1) { big(0.01, 0.25, 0.01, '#3a2a20', x + i * 0.12 - 0.12, 1.17, z); big(0.08, 0.22, 0.08, ['#6fbf73', '#8a7a3a', '#5f9e6a'][i], x + i * 0.12 - 0.12, 0.95, z); }
    big(0.7, 0.3, 0.4, '#a0623a', 1.5, 0, 1.9); big(0.5, 0.2, 0.3, '#b98a56', 1.5, 0.3, 1.9);
    lamp(-1.2, -0.9, 1.15, '#fff1b0', '#c9a23a'); lamp(1.2, -0.9, 1.15, '#fff1b0', '#c9a23a');
  },
  '當'({ big, dark, wood, sign, lamp, shell, S }) {
    shell({ wall: '#b9b9c6', wallTex: 'stone', ceil: '#4a3f38', floor: '#8a8a90', floorTex: 'stone', h: 1.6, beam: '#3a2a20' });
    // 高櫃台加鐵欄杆：中間留一個小窗口
    big(3.6, 0.62, 0.4, dark, 0, 0, -1.7); big(3.7, 0.06, 0.46, wood, 0, 0.62, -1.7);
    for (let i = 0; i < 15; i += 1) { const x = -1.68 + i * 0.24; if (Math.abs(x) < 0.4) continue; big(0.035, 0.9, 0.035, '#2a2a30', x, 0.68, -1.7); }
    big(3.7, 0.05, 0.05, '#2a2a30', 0, 1.56, -1.7); big(0.9, 0.05, 0.05, '#2a2a30', 0, 0.98, -1.7);
    big(0.4, 0.02, 0.3, '#e8d6b0', 0.0, 0.68, -1.6); big(0.06, 0.05, 0.06, '#7a1f1f', -0.2, 0.68, -1.6); big(0.04, 0.06, 0.04, '#e8c04a', 0.25, 0.68, -1.6);
    // 後牆架子：各種典當品
    [0.6, 1.0, 1.4].forEach((y, i) => {
      big(3.4, 0.04, 0.3, wood, 0, y, -S + 0.2);
      [-1.5, -0.9, -0.3, 0.3, 0.9, 1.5].forEach((x, j) => {
        const kind = (i + j) % 4;
        if (kind === 0) { big(0.2, 0.26, 0.2, '#4f9a94', x, y + 0.04, -S + 0.2); big(0.1, 0.06, 0.1, '#4f9a94', x, y + 0.3, -S + 0.2); }
        else if (kind === 1) { big(0.3, 0.16, 0.22, '#7a4a2a', x, y + 0.04, -S + 0.2); big(0.3, 0.03, 0.22, '#e8c04a', x, y + 0.14, -S + 0.2); }
        else if (kind === 2) { big(0.05, 0.3, 0.05, '#c9c9d2', x, y + 0.04, -S + 0.2); big(0.16, 0.04, 0.05, '#e8c04a', x, y + 0.08, -S + 0.2); }
        else { big(0.14, 0.14, 0.14, '#6fbf73', x, y + 0.04, -S + 0.2); big(0.1, 0.1, 0.1, '#efe9da', x + 0.14, y + 0.04, -S + 0.2); }
      });
    });
    sign('當', '#ffd27a', 0.5, 1.5, 0.3, -S + 0.2);
    // 保險箱（東）、木箱
    big(0.7, 0.5, 0.5, '#2a2a30', 1.9, 0, 1.7); big(0.72, 0.06, 0.52, '#e8c04a', 1.9, 0.22, 1.7); big(0.1, 0.12, 0.02, '#e8c04a', 1.9, 0.3, 1.43); big(0.7, 0.05, 0.5, '#3a3a40', 1.9, 0.5, 1.7);
    big(0.6, 0.45, 0.45, '#2a2a30', 1.9, 0, 0.9); big(0.62, 0.06, 0.47, '#e8c04a', 1.9, 0.2, 0.9);
    big(0.5, 0.4, 0.4, '#7a4a2a', -1.9, 0, 1.8); big(0.44, 0.3, 0.36, '#8a5a34', -1.9, 0.4, 1.8); big(0.36, 0.4, 0.4, '#b08a58', -1.9, 0, 1.1);
    lamp(-1.0, -0.6, 1.25, '#ff9a3a', '#b85a10'); lamp(1.0, -0.6, 1.25, '#ff9a3a', '#b85a10');
  },
  '武'({ big, dark, sign, lamp, shell, S }) {
    shell({ wall: '#f0e2c4', ceil: '#7a3a30', floor: '#a8906a', beam: '#6a2a24', h: 1.55 });
    const red = '#9a2a24';
    big(3.6, 0.02, 3.6, '#d8c28e', 0, 0, 0); big(3.6, 0.03, 0.1, red, 0, 0, 1.85); big(3.6, 0.03, 0.1, red, 0, 0, -1.85); big(0.1, 0.03, 3.6, red, -1.85, 0, 0); big(0.1, 0.03, 3.6, red, 1.85, 0, 0); // 練功墊與紅邊
    for (const [x, z] of [[-1.9, -1.9], [1.9, -1.9], [-1.9, 1.9], [1.9, 1.9]]) { big(0.24, 1.5, 0.24, red, x, 0, z); big(0.3, 0.08, 0.3, '#e8c04a', x, 1.42, z); big(0.3, 0.06, 0.3, '#e8c04a', x, 0, z); }
    // 木人樁
    for (const x of [-1.0, 1.0]) {
      big(0.34, 0.9, 0.34, '#b07a48', x, 0, -1.9); big(0.3, 0.3, 0.3, '#c08a58', x, 0.9, -1.9); big(0.5, 0.06, 0.1, '#8a5a34', x, 0.55, -1.7);
      big(0.09, 0.09, 0.4, '#8a5a34', x - 0.22, 0.6, -1.75); big(0.09, 0.09, 0.4, '#8a5a34', x + 0.22, 0.4, -1.75); big(0.36, 0.1, 0.36, '#6a4a2a', x, 0, -1.9);
    }
    big(0.5, 0.42, 0.5, '#9a2a24', 0, 0, -2.0); big(0.54, 0.05, 0.54, '#e8c04a', 0, 0.37, -2.0); big(0.54, 0.05, 0.54, '#e8c04a', 0, 0.1, -2.0); big(0.44, 0.04, 0.44, '#efe0b8', 0, 0.42, -2.0);
    big(1.6, 0.6, 0.02, '#b8322a', 0, 0.85, -S + 0.09); sign('武', '#ffd27a', 0.6, 0, 1.15, -S + 0.14);
    // 兵器架（西：長槍棍棒，東：刀劍）
    for (const side of [-1, 1]) {
      const x = side * (S - 0.25);
      big(0.14, 0.12, 2.2, dark, x, 0.3, 0.1); big(0.14, 0.08, 2.2, dark, x, 0.9, 0.1); for (const z of [-0.95, 1.15]) big(0.1, 1.0, 0.08, dark, x, 0, z);
      for (let i = 0; i < 6; i += 1) {
        const z = -0.7 + i * 0.36;
        if (side < 0) { big(0.04, 1.35, 0.04, i % 2 ? '#b07a48' : '#8a5a34', x + 0.04, 0.1, z); if (i % 2 === 0) big(0.05, 0.16, 0.05, '#c9c9d2', x + 0.04, 1.4, z); }
        else { big(0.04, 0.72, 0.09, '#d4d4dc', x - 0.04, 0.35, z); big(0.05, 0.2, 0.05, '#3a2a20', x - 0.04, 0.15, z); big(0.05, 0.05, 0.16, '#e8c04a', x - 0.04, 0.3, z); }
      }
    }
    big(0.4, 0.6, 0.4, '#e8d6b0', 1.9, 0, 1.3); big(0.4, 0.6, 0.4, '#e8d6b0', 1.9, 0, 0.8); lamp(-1.2, -0.3, 1.2); lamp(1.2, -0.3, 1.2);
  },
  '商'({ big, dark, wood, sign, lamp, shell, S }) {
    shell({ wall: '#f0e4c8', ceil: '#8a6a4a', floor: '#c4ab88', beam: '#8a5a34' });
    // 紅白條紋遮棚（北）
    for (let i = 0; i < 16; i += 1) big(0.25, 0.03, 0.9, i % 2 ? '#f4efe4' : '#c0392b', -1.9 + i * 0.25, 1.33, -2.05);
    sign('商', '#ffd27a', 0.3, 0, 1.2, -S + 0.14);
    // 布匹架：彩色的布捲
    big(3.6, 0.04, 0.4, wood, 0, 0.5, -S + 0.25); big(3.6, 0.04, 0.4, wood, 0, 0.85, -S + 0.25); for (const x of [-1.8, 0, 1.8]) big(0.06, 0.9, 0.06, dark, x, 0, -S + 0.25);
    ['#c0392b', '#2e6bb5', '#e8c04a', '#5f9e6a', '#8a5cc4', '#e87aa0', '#f4efe4', '#2e9aa5', '#c0392b', '#e8c04a', '#2e6bb5', '#5f9e6a'].forEach((c, i) => { big(0.24, 0.24, 0.34, c, -1.65 + (i % 6) * 0.66, i < 6 ? 0.54 : 0.89, -S + 0.25); });
    // 櫃台加算盤
    big(2.4, 0.5, 0.45, dark, 0.2, 0, -1.55); big(2.5, 0.05, 0.5, wood, 0.2, 0.5, -1.55);
    big(0.34, 0.03, 0.16, '#5a3218', 0.6, 0.55, -1.55); for (let r = 0; r < 3; r += 1) for (let c = 0; c < 6; c += 1) big(0.03, 0.04, 0.03, c % 2 ? '#e8c04a' : '#c0392b', 0.47 + c * 0.05, 0.58, -1.6 + r * 0.05);
    big(0.3, 0.02, 0.22, '#f4efe4', -0.3, 0.55, -1.55); big(0.12, 0.12, 0.12, '#a0623a', -0.8, 0.55, -1.55);
    // 兩側牆貨架與木箱
    for (const side of [-1, 1]) {
      const x = side * (S - 0.22);
      [0.35, 0.8, 1.25].forEach((y, i) => { big(0.34, 0.04, 2.4, wood, x, y, 0.3); for (let j = 0; j < 6; j += 1) { const c = ['#b08a58', '#efe9da', '#a0623a', '#5f9e6a', '#c0392b'][(i + j + (side > 0 ? 2 : 0)) % 5]; big(0.22, 0.2 + (j % 3) * 0.04, 0.26, c, x, y + 0.04, -0.75 + j * 0.42); } });
      for (const z of [-0.95, 1.55]) big(0.06, 1.4, 0.06, dark, x, 0, z);
    }
    for (const [x, z, y] of [[-1.6, 1.9, 0], [-1.05, 1.9, 0], [-1.3, 1.9, 0.42], [1.6, 2.0, 0]]) big(0.5, 0.42, 0.5, '#b08a58', x, y, z);
    big(0.5, 0.42, 0.5, '#8a5a34', 1.5, 0, 1.2);
    lamp(-1.2, 0.4, 1.15, '#ffd27a', '#c98a1e'); lamp(1.2, 0.4, 1.15, '#ffd27a', '#c98a1e');
  },
  '錢'({ big, em, dark, wood, sign, lamp, shell, S }) {
    shell({ wall: '#efe3b8', ceil: '#8a6a2a', floor: '#d8ccaa', floorTex: 'stone', h: 1.6, beam: '#6a4a18' });
    const gold = em('#e8c04a', '#6a4a08');
    // 大銅錢
    big(1.0, 1.0, 0.05, gold, 0, 0.4, -S + 0.08); big(0.32, 0.32, 0.06, '#3a2a18', 0, 0.74, -S + 0.1);
    sign('錢', '#ffe58a', 0.5, 0, 1.3, -S + 0.14);
    // 金色櫃台加金色欄杆與小窗
    big(3.6, 0.6, 0.4, '#c9a33c', 0, 0, -1.6); big(3.7, 0.06, 0.46, '#e8c04a', 0, 0.6, -1.6);
    for (let i = 0; i < 15; i += 1) { const x = -1.68 + i * 0.24; if (Math.abs(x) < 0.4) continue; big(0.035, 0.85, 0.035, '#e8c04a', x, 0.66, -1.6); }
    big(3.7, 0.05, 0.05, '#e8c04a', 0, 1.51, -1.6);
    // 櫃台上的銅錢堆與元寶
    [[-1.3, 5], [-1.15, 3], [-1.0, 4], [-0.85, 6], [1.0, 4], [1.15, 7], [1.3, 3]].forEach(([x, n]) => { for (let i = 0; i < n; i += 1) big(0.13, 0.03, 0.13, i % 2 ? '#e8c04a' : '#d9b13a', x, 0.66 + i * 0.03, -1.5); });
    for (const x of [-0.7, 0.7]) { big(0.2, 0.07, 0.12, gold, x, 0.66, -1.5); big(0.13, 0.06, 0.1, gold, x, 0.73, -1.5); }
    // 帳房桌（東）：帳本、算盤、墨
    big(0.7, 0.05, 1.3, wood, 2.0, 0.65, 0.7); for (const z of [0.15, 1.25]) big(0.06, 0.65, 0.06, dark, 2.0, 0, z);
    big(0.3, 0.02, 0.4, '#f4efe4', 2.0, 0.7, 0.5); big(0.02, 0.025, 0.4, '#7a1f1f', 2.0, 0.7, 0.5); big(0.3, 0.03, 0.16, '#5a3218', 1.85, 0.7, 1.05); big(0.08, 0.06, 0.08, '#2a2a30', 2.1, 0.7, 1.0);
    // 保險箱（西）：三個疊起來
    [[-2.0, 0, 0.8, 0.7], [-2.0, 0, 1.6, 0.7], [-2.0, 0.5, 1.6, 0.6]].forEach(([x, y, z, s]) => { big(0.6, 0.5, s, '#2a2a30', x, y, z); big(0.62, 0.06, s + 0.02, '#e8c04a', x, y + 0.2, z); big(0.1, 0.12, 0.02, '#e8c04a', x + 0.3, y + 0.2, z); });
    // 地上的木箱與一袋袋銀子
    big(0.45, 0.32, 0.45, '#8a5a34', 0.6, 0, 2.1); for (const [x, z] of [[1.3, 2.0], [1.7, 1.9], [1.5, 2.25]]) { big(0.28, 0.3, 0.28, '#efe9da', x, 0, z); big(0.14, 0.06, 0.14, '#7a5a3a', x, 0.3, z); }
    lamp(-1.0, -0.5, 1.2, '#ffd27a', '#c98a1e'); lamp(1.0, -0.5, 1.2, '#ffd27a', '#c98a1e');
  },
  '廟'({ big, em, sign, lamp, shell, S }) {
    shell({ wall: '#f3dcc0', ceil: '#8a2a20', floor: '#cfc6b0', floorTex: 'stone', h: 1.8, beam: '#c9a33c' });
    const red = '#9a2a24', gold = em('#e8c04a', '#7a5a10');
    for (const [x, z] of [[-1.8, -1.0], [1.8, -1.0], [-1.8, 1.4], [1.8, 1.4]]) { big(0.26, 1.8, 0.26, red, x, 0, z); big(0.34, 0.08, 0.34, '#e8c04a', x, 1.7, z); big(0.34, 0.08, 0.34, '#d8d0c0', x, 0, z); }
    // 佛龕：石台、蓮花座、金色坐佛
    big(2.6, 0.3, 0.6, '#d8d0c0', 0, 0, -2.25); big(2.0, 0.08, 0.5, '#b8322a', 0, 0.3, -2.25);
    big(0.9, 0.12, 0.5, '#e87aa0', 0, 0.38, -2.3); big(0.7, 0.1, 0.42, '#f0a0c0', 0, 0.5, -2.3);
    big(0.7, 0.5, 0.36, gold, 0, 0.6, -2.35); big(0.22, 0.4, 0.2, gold, -0.42, 0.62, -2.3); big(0.22, 0.4, 0.2, gold, 0.42, 0.62, -2.3); big(0.5, 0.1, 0.26, gold, 0, 0.6, -2.18);
    big(0.36, 0.36, 0.3, gold, 0, 1.1, -2.35); big(0.14, 0.12, 0.14, gold, 0, 1.46, -2.35); big(0.05, 0.04, 0.02, '#3a2a18', -0.08, 1.27, -2.19); big(0.05, 0.04, 0.02, '#3a2a18', 0.08, 1.27, -2.19);
    big(1.5, 1.2, 0.04, '#b8322a', 0, 0.3, -S + 0.08); big(1.3, 1.0, 0.02, '#8a1f1f', 0, 0.4, -S + 0.11);
    sign('佛', '#ffe58a', 0.4, 1.0, 1.0, -S + 0.14); sign('廟', '#ffe58a', 0.4, -1.0, 1.0, -S + 0.14);
    // 供桌：紅布、香爐、兩根蠟燭、供果
    big(2.0, 0.42, 0.34, red, 0, 0, -1.85); big(2.1, 0.05, 0.4, '#e8c04a', 0, 0.42, -1.85);
    big(0.3, 0.2, 0.26, '#7a5a2a', 0, 0.47, -1.85); big(0.32, 0.04, 0.28, '#5a3a10', 0, 0.67, -1.85); for (const dx of [-0.08, 0, 0.08]) big(0.012, 0.22, 0.012, '#b8322a', dx, 0.67, -1.85);
    for (const dx of [-0.7, 0.7]) { big(0.08, 0.2, 0.08, '#f4efe4', dx, 0.47, -1.85); big(0.05, 0.07, 0.05, em('#ffd27a', '#ff9a1e'), dx, 0.67, -1.85); }
    for (const dx of [-0.4, 0.4]) { big(0.12, 0.09, 0.12, '#e87a3a', dx, 0.47, -1.85); big(0.1, 0.08, 0.1, '#c0392b', dx + 0.13, 0.47, -1.85); }
    // 蒲團
    for (const dx of [-0.55, 0.55]) { big(0.5, 0.1, 0.5, '#e8c04a', dx, 0, -1.45); big(0.42, 0.04, 0.42, '#c0392b', dx, 0.1, -1.45); }
    // 兩側：大燭台與掛著的燈籠
    for (const dx of [-2.1, 2.1]) { big(0.3, 0.7, 0.3, '#7a5a2a', dx, 0, -1.9); big(0.22, 0.1, 0.22, gold, dx, 0.7, -1.9); big(0.07, 0.25, 0.07, '#f4efe4', dx, 0.8, -1.9); big(0.05, 0.07, 0.05, em('#ffd27a', '#ff9a1e'), dx, 1.05, -1.9); }
    for (const dx of [-1.6, -0.55, 0.55, 1.6]) lamp(dx, -0.9, 1.35, '#e0392b', '#a0180c');
    for (const dx of [-1.6, 1.6]) lamp(dx, 0.3, 1.35, '#ffd27a', '#c98a1e');
  },
  '賭'({ big, dark, sign, lamp, shell, S }) {
    shell({ wall: '#7a2a2a', ceil: '#2a1e1e', floor: '#6a4a40', h: 1.5, beam: '#3a1a18' });
    const felt = '#2f6b4a';
    const table = (x, z) => {
      big(1.1, 0.07, 0.8, felt, x, 0.5, z); big(1.16, 0.05, 0.86, dark, x, 0.45, z); for (const lx of [-0.5, 0.5]) for (const lz of [-0.35, 0.35]) big(0.08, 0.45, 0.08, dark, x + lx, 0, z + lz);
      big(0.09, 0.09, 0.09, '#f4efe4', x - 0.15, 0.57, z); big(0.09, 0.09, 0.09, '#f4efe4', x + 0.02, 0.57, z + 0.1); big(0.09, 0.09, 0.09, '#f4efe4', x + 0.2, 0.57, z - 0.08);
      for (const [dx, dz] of [[-0.15, 0], [0.02, 0.1], [0.2, -0.08]]) big(0.025, 0.025, 0.01, '#2a2a30', x + dx, 0.62, z + dz + 0.05);
      for (let i = 0; i < 4; i += 1) big(0.13, 0.025, 0.13, i % 2 ? '#e8c04a' : '#c0392b', x - 0.4, 0.57 + i * 0.025, z + 0.2);
      for (let i = 0; i < 3; i += 1) big(0.13, 0.025, 0.13, '#f4efe4', x + 0.38, 0.57 + i * 0.025, z - 0.2);
      for (const [sx, sz] of [[0, -0.7], [0, 0.7], [-0.85, 0]]) big(0.26, 0.3, 0.26, '#6a3a26', x + sx, 0, z + sz);
    };
    table(-1.7, -1.1); table(1.7, -1.1); table(-1.7, 1.2); table(1.7, 1.2);
    // 北牆：大骰子、金色賭字
    big(0.9, 0.9, 0.12, '#f4efe4', 0, 0.3, -S + 0.12); for (const x of [-0.2, 0.2]) for (const y of [0.42, 0.75, 1.08]) big(0.14, 0.14, 0.02, '#2a2a30', x, y - 0.07, -S + 0.19);
    sign('賭', '#ffd27a', 0.55, 0, 1.3, -S + 0.14);
    // 莊家的長桌（北）
    big(1.8, 0.5, 0.5, dark, 0, 0, -2.0); big(1.9, 0.05, 0.56, felt, 0, 0.5, -2.0); big(0.5, 0.2, 0.22, '#3a1a18', 0.6, 0.55, -2.0); for (let i = 0; i < 5; i += 1) big(0.13, 0.025, 0.13, '#e8c04a', -0.5, 0.55 + i * 0.025, -2.0);
    // 滿滿的紅燈籠
    for (const x of [-2.0, -1.0, 0, 1.0, 2.0]) for (const z of [-0.2, 1.7]) lamp(x, z, 1.15, '#ff3a2a', '#c0180c');
    for (const x of [-1.2, 1.2]) lamp(x, -2.0, 1.15, '#ffd27a', '#c98a1e');
  },
  '鑑'({ big, em, dark, wood, glassMat, sign, lamp, shell, S }) {
    shell({ wall: '#e4d8f4', ceil: '#4a3a6a', floor: '#6a5a80', h: 1.5, beam: '#3a2a5a' });
    const glow = em('#c7a6ff', '#7a4ad0');
    // 展示櫃：深色底座加玻璃罩，裡面的物品
    const caseAt = (x, z, item) => {
      big(0.9, 0.4, 0.7, '#3a2a5a', x, 0, z); big(0.92, 0.05, 0.72, '#5a4a7a', x, 0.4, z);
      big(0.86, 0.5, 0.66, glassMat, x, 0.45, z); big(0.9, 0.03, 0.7, '#8a7aa8', x, 0.95, z);
      if (item === 0) { big(0.2, 0.2, 0.2, glow, x, 0.45, z); big(0.1, 0.1, 0.1, '#ffffff', x + 0.22, 0.45, z + 0.1); }
      else if (item === 1) { big(0.05, 0.55, 0.05, '#d4d4dc', x, 0.45, z); big(0.16, 0.05, 0.05, '#e8c04a', x, 0.55, z); }
      else if (item === 2) { big(0.22, 0.3, 0.22, '#4f9a94', x, 0.45, z); big(0.12, 0.08, 0.12, '#4f9a94', x, 0.75, z); }
      else { big(0.3, 0.14, 0.2, '#6fbf73', x, 0.45, z); big(0.14, 0.18, 0.14, '#e8c04a', x + 0.2, 0.45, z); }
    };
    caseAt(-1.5, -1.0, 0); caseAt(-1.9, 0.8, 1); caseAt(1.5, -1.0, 2); caseAt(1.9, 0.8, 3); caseAt(-1.9, 2.0, 2); caseAt(1.9, 2.0, 0);
    // 鑑定桌：大放大鏡、水晶
    big(2.0, 0.55, 0.6, dark, 0, 0, -1.7); big(2.1, 0.05, 0.66, '#5a4a7a', 0, 0.55, -1.7);
    big(0.03, 0.34, 0.03, '#c9a33c', 0.0, 0.6, -1.6); big(0.03, 0.03, 0.34, '#c9a33c', 0.0, 0.92, -1.76);
    for (const [w, d, dx, dz] of [[0.3, 0.03, 0, -1.93], [0.3, 0.03, 0, -1.59], [0.03, 0.3, -0.15, -1.76], [0.03, 0.3, 0.15, -1.76]]) big(w, 0.03, d, '#c9a33c', dx, 0.86, dz);
    big(0.28, 0.02, 0.28, glassMat, 0, 0.87, -1.76);
    big(0.18, 0.3, 0.18, glow, -0.7, 0.6, -1.7); big(0.24, 0.05, 0.24, '#3a2a5a', -0.7, 0.55, -1.7); big(0.2, 0.2, 0.2, '#e8d6b0', 0.7, 0.6, -1.7);
    // 北牆架子：發光水晶
    big(3.2, 0.04, 0.3, wood, 0, 1.0, -S + 0.2); big(3.2, 0.04, 0.3, wood, 0, 1.35, -S + 0.2);
    [-1.3, -0.65, 0, 0.65, 1.3].forEach((x, i) => { big(0.2, 0.24 + (i % 2) * 0.08, 0.2, glow, x, 1.04, -S + 0.2); big(0.14, 0.1, 0.14, '#e4d8f4', x + 0.3, 1.39, -S + 0.2); });
    sign('鑑', '#e0c8ff', 0.45, 1.8, 0.95, -S + 0.14);
    lamp(-1.0, -0.7, 1.2, '#b68aff', '#6a3ad0'); lamp(1.0, -0.7, 1.2, '#b68aff', '#6a3ad0'); lamp(0, 1.0, 1.2, '#b68aff', '#6a3ad0');
  },
  '防'({ big, em, dark, wood, sign, lamp, shell, S }) {
    shell({ wall: '#bdbdc6', wallTex: 'stone', ceil: '#3a3a48', floor: '#6a6a72', floorTex: 'stone', h: 1.6, beam: '#3a2a20' });
    // 盔甲架
    const armor = (x, z, body, trim) => {
      big(0.08, 1.0, 0.08, dark, x, 0, z); big(0.44, 0.08, 0.3, dark, x, 0, z);
      big(0.5, 0.5, 0.3, body, x, 0.45, z); big(0.68, 0.14, 0.3, trim, x, 0.8, z); big(0.5, 0.1, 0.32, trim, x, 0.5, z);
      big(0.3, 0.28, 0.3, body, x, 1.0, z); big(0.34, 0.05, 0.34, trim, x, 1.28, z); big(0.04, 0.12, 0.04, '#c0392b', x, 1.33, z); big(0.2, 0.04, 0.02, '#2a2a30', x, 1.12, z + 0.16);
      big(0.5, 0.3, 0.26, body, x, 0.15, z);
    };
    armor(-1.6, -2.0, '#a8a8b4', '#c9a33c'); armor(0, -2.05, '#7a8aa8', '#e8e8f0'); armor(1.6, -2.0, '#8a3a32', '#c9a33c');
    // 盾牌掛在牆上
    [[-1.6, '#4a6fa5'], [-0.8, '#8a3a32'], [0.8, '#4a6fa5'], [1.6, '#3a6a4a']].forEach(([x, c]) => { big(0.55, 0.65, 0.05, c, x, 0.8, -S + 0.08); big(0.4, 0.5, 0.02, '#c9a33c', x, 0.88, -S + 0.11); big(0.08, 0.42, 0.02, c, x, 0.92, -S + 0.12); big(0.3, 0.08, 0.02, c, x, 1.02, -S + 0.12); });
    sign('防', '#dfe6ff', 0.45, 0, 1.38, -S + 0.14);
    for (const side of [-1, 1]) {
      const x = side * (S - 0.08);
      [0.0, 0.9, -0.9].forEach((z, i) => { const c = ['#4a6fa5', '#8a3a32', '#3a6a4a'][i]; big(0.05, 0.6, 0.5, c, x, 0.7, z); big(0.02, 0.44, 0.36, '#c9a33c', x - side * 0.03, 0.78, z); });
      big(0.3, 0.04, 1.6, wood, side * (S - 0.22), 1.1, 1.5); for (let i = 0; i < 4; i += 1) { big(0.2, 0.16, 0.2, '#a8a8b4', side * (S - 0.22), 1.14, 0.95 + i * 0.4); big(0.04, 0.06, 0.2, '#c0392b', side * (S - 0.22), 1.3, 0.95 + i * 0.4); }
    }
    // 鐵砧與鍛爐（南）
    big(0.4, 0.4, 0.4, '#4a3a2a', 1.9, 0, 1.8); big(0.5, 0.1, 0.26, '#2a2a30', 1.9, 0.4, 1.8); big(0.2, 0.08, 0.2, '#2a2a30', 1.9, 0.5, 1.8); big(0.3, 0.05, 0.1, '#2a2a30', 1.62, 0.44, 1.8);
    big(0.7, 0.5, 0.6, '#5a5a62', -1.9, 0, 1.9); big(0.5, 0.05, 0.4, em('#ff7a1a', '#c0400a'), -1.9, 0.5, 1.9);
    big(0.05, 0.45, 0.05, '#7a4a2a', 1.4, 0, 1.6); big(0.22, 0.12, 0.1, '#7a7a82', 1.4, 0.45, 1.6);
    lamp(-1.0, -0.5, 1.25, '#ff9a3a', '#b85a10'); lamp(1.0, -0.5, 1.25, '#ff9a3a', '#b85a10');
  },
  '書'({ big, dark, wood, sign, lamp, shell, S }) {
    shell({ wall: '#f6efe0', ceil: '#3a4a6a', floor: '#a88e6c', h: 1.55, beam: '#4a3a2a' });
    const bookCols = ['#3a5a9a', '#f4efe4', '#8a5a34', '#5f9e6a', '#c0392b', '#e8d6a0', '#4a6fa5'];
    // 書架：背板、層板、一本本書；along = 'x' 沿 x 排（靠北牆），'z' 沿 z 排（靠東西牆）
    const shelf = (cx, cz, along, len) => {
      const n = Math.floor(len / 0.1), x = along === 'x', front = x ? (cz < 0 ? 1 : -1) : (cx < 0 ? 1 : -1);
      const at = (w, h, d, mat, off, y, depthOff) => big(x ? w : d, h, x ? d : w, mat, x ? cx + off : cx + depthOff, y, x ? cz + depthOff : cz + off);
      at(len, 1.4, 0.04, dark, 0, 0, -0.14 * front);
      for (let r = 0; r < 5; r += 1) {
        const y = 0.1 + r * 0.27;
        at(len, 0.03, 0.3, wood, 0, y - 0.03, 0);
        for (let i = 0; i < n; i += 1) at(0.08, 0.18 + ((i * 7 + r * 3) % 4) * 0.02, 0.24, bookCols[(i * 3 + r) % bookCols.length], -len / 2 + 0.05 + i * 0.1, y, -0.02 * front);
      }
      at(0.05, 1.4, 0.3, dark, -len / 2, 0, 0); at(0.05, 1.4, 0.3, dark, len / 2, 0, 0);
    };
    shelf(0, -S + 0.2, 'x', 3.6); shelf(-S + 0.2, 0.2, 'z', 3.4); shelf(S - 0.2, 0.2, 'z', 3.4);
    big(2.2, 0.5, 0.02, '#4a6fa5', 0, 1.0, -S + 0.38); sign('書', '#dfe9ff', 0.5, 0, 1.2, -S + 0.42);
    // 矮書桌加蒲團：捲軸、硯台、毛筆
    const desk = (x, z) => {
      big(0.95, 0.06, 0.55, wood, x, 0.3, z); for (const lx of [-0.4, 0.4]) for (const lz of [-0.22, 0.22]) big(0.05, 0.3, 0.05, dark, x + lx, 0, z + lz);
      big(0.3, 0.05, 0.08, '#f4efe4', x - 0.2, 0.36, z); big(0.04, 0.05, 0.1, '#c0392b', x - 0.37, 0.36, z); big(0.3, 0.02, 0.22, '#efe0b8', x + 0.15, 0.36, z - 0.05); big(0.1, 0.04, 0.08, '#2a2a30', x + 0.3, 0.36, z + 0.12); big(0.01, 0.01, 0.18, '#7a4a2a', x + 0.15, 0.4, z + 0.16);
      big(0.5, 0.08, 0.4, '#3a5a9a', x, 0, z + 0.6); big(0.42, 0.04, 0.32, '#e8d6a0', x, 0.08, z + 0.6);
    };
    desk(-1.4, -0.3); desk(1.4, -0.3); desk(-1.4, 1.3); desk(1.4, 1.3);
    for (const [x, z] of [[-0.6, 2.1], [0.2, 2.15]]) { big(0.6, 0.3, 0.4, dark, x, 0, z); big(0.5, 0.2, 0.3, '#f4efe4', x, 0.3, z); }
    lamp(-1.0, 0.5, 1.2, '#bcd4ff', '#4a6fa5'); lamp(1.0, 0.5, 1.2, '#bcd4ff', '#4a6fa5'); lamp(0, -0.9, 1.2, '#bcd4ff', '#4a6fa5');
  },
  '客'(k) { FURNITURE['roadside-inn'](k); },
  'roadside-inn'({ big, dark, wood, lamp, shell, S }) {
    shell({ wall: '#e6d2a8', ceil: '#8a6a4a', floor: '#c4ab88' });
    big(3.0, 0.3, 0.3, dark, 0, 0, -S + 0.4); // 櫃台
    big(3.0, 0.04, 0.36, wood, 0, 0.3, -S + 0.4);
    big(3.0, 0.04, 0.2, wood, 0, 0.75, -S + 0.18); big(3.0, 0.04, 0.2, wood, 0, 1.15, -S + 0.18); // 後牆酒架
    for (const dx of [-1.1, -0.55, 0, 0.55, 1.1]) { big(0.2, 0.26, 0.2, '#8a3b2a', dx, 0.79, -S + 0.18); big(0.2, 0.2, 0.2, '#efe9da', dx + 0.27, 1.19, -S + 0.18); }
    for (const dx of [-0.9, 0.2, 1.0]) big(0.18, 0.12, 0.18, '#efe9da', dx, 0.34, -S + 0.4);
    for (const dx of [-2.2, 2.2]) for (const dz of [-1.9, -1.45]) { big(0.42, 0.5, 0.42, '#8a3b2a', dx, 0, dz); big(0.34, 0.06, 0.34, '#c0392b', dx, 0.5, dz); } // 兩邊的大酒甕
    for (const [dx, dz] of [[-1.6, -0.5], [1.6, -0.5], [-1.5, 1.6], [1.5, 1.6]]) { // 四張桌子配長凳
      big(0.9, 0.06, 0.55, wood, dx, 0.34, dz);
      for (const lx of [-0.4, 0.4]) for (const lz of [-0.22, 0.22]) big(0.06, 0.34, 0.06, dark, dx + lx, 0, dz + lz);
      big(0.12, 0.1, 0.12, '#efe9da', dx - 0.15, 0.4, dz); big(0.14, 0.12, 0.14, '#3a2a20', dx + 0.2, 0.4, dz + 0.05);
      big(0.9, 0.05, 0.22, wood, dx, 0.2, dz - 0.5); big(0.9, 0.05, 0.22, wood, dx, 0.2, dz + 0.5);
      for (const lx of [-0.4, 0.4]) for (const sz of [-0.5, 0.5]) big(0.05, 0.2, 0.05, dark, dx + lx, 0, dz + sz);
    }
    for (const dx of [-1.8, -0.6, 0.6, 1.8]) { lamp(dx, -S + 1.0, 1.15); lamp(dx, S - 1.0, 1.15); } // 橫樑下一排紅燈籠
  },
  'guest-room'({ big, em, dark, wood, shell, S }) {
    shell({ wall: '#6a6488', ceil: '#5a4a40', floor: '#b09a80' });
    const windowGlow = em('#7f9bdc', '#3a5aa8'), flame = em('#ffd27a', '#c98a1e');
    for (const [dx, dz, across] of [[0, -S + 0.06, true], [0, S - 0.06, true], [-S + 0.06, 0, false], [S - 0.06, 0, false]]) { // 每面牆一扇月光窗
      big(across ? 0.9 : 0.04, 0.55, across ? 0.04 : 0.9, windowGlow, dx, 0.6, dz);
      big(across ? 0.95 : 0.06, 0.04, across ? 0.06 : 0.95, dark, dx, 0.6 + 0.26, dz); big(across ? 0.95 : 0.06, 0.04, across ? 0.06 : 0.95, dark, dx, 0.6 - 0.02, dz);
      big(across ? 0.04 : 0.07, 0.55, across ? 0.07 : 0.04, dark, dx, 0.6, dz);
    }
    const fills = ['#7a5a4a', '#5a6a55', '#4e5a78', '#6a4e5a'];
    for (const side of [-1, 1]) { // 左右兩排床（床頭靠外牆）、床間的油燈
      [-1.5, -0.5, 0.5, 1.5].forEach((dz, i) => {
        const cx = side * 1.75;
        big(0.95, 0.17, 0.5, wood, cx, 0, dz);
        big(0.9, 0.05, 0.46, '#d9cdb4', cx, 0.17, dz);
        big(0.55, 0.07, 0.46, fills[(i + (side > 0 ? 1 : 0)) % 4], cx - side * 0.15, 0.22, dz);
        big(0.22, 0.07, 0.34, '#e8d6a0', cx + side * 0.33, 0.22, dz);
        big(0.06, 0.32, 0.5, dark, cx + side * 0.49, 0, dz);
      });
      for (const dz of [-1.0, 0, 1.0]) { big(0.2, 0.18, 0.2, dark, side * 2.3, 0, dz); big(0.1, 0.12, 0.1, flame, side * 2.3, 0.18, dz); }
    }
    big(0.9, 0.32, 0.45, dark, 0, 0, -S + 0.35); big(0.92, 0.04, 0.47, wood, 0, 0.32, -S + 0.35); // 北牆前的大箱子
    big(0.7, 0.3, 0.3, dark, 0.0, 0, S - 0.35);
  },
};

// 只有功能開著、第一次要畫時才載入（不從 CDN 載入，打包在擴充功能裡）
const loadThree = () => import(chrome.runtime.getURL(THREE_FILE));

function create(container, THREE, options = {}) {
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(win.devicePixelRatio || 1, 2));
  const canvas = renderer.domElement;
  canvas.style.cssText = 'display:block;width:100%;height:100%';
  container.append(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(NIGHT);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 800);
  // 柔和的光：天空與地面反光的半球光加一盞斜上方的平行光，方塊各面深淺不同就有立體感；不開陰影
  const hemi = new THREE.HemisphereLight('#eef6ff', '#6b7b50', 1.2);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff1d2', 1.15);
  sun.position.set(20, 40, 15);
  scene.add(sun);

  const materials = new Map(); // 每種顏色、貼圖加色調各一份的共用材質
  const textures = new Map(); // 像素貼圖
  let houseParts = new Map(); // 房間鍵 → 那間房的房子與看板（第一人稱站在裡面時不畫，不然牆佔滿整個畫面）
  let pickables = []; // 滑鼠可以指到的房間地板與房子（userData.room＝房間鍵）
  let own = []; // 只屬於這一次建出來的世界的材質與貼圖（環、文字看板），重建時一起釋放
  let springKeys = new Set(); // 這一次建出來的世界裡是溫泉的房間鍵（場景的 springs 加上 tubs）
  let tubKeys = new Set(); // 其中是室內木桶浴池的（場景的 tubs，天福樓）
  let springPools = new Map(); // 溫泉房間鍵 → 第一人稱才顯示的大池子
  let interiorMake = new Map(); // 有室內的房間鍵 → 蓋出那間室內的函式（第一次站進去才蓋）
  let interiorGroups = new Map(); // 房間鍵 → 蓋好的室內（第一人稱站在那格才顯示）
  let interiorScenery = []; // { keys, meshes }：這些房間室內範圍內的樹與石頭，站在其中一間時不畫
  let indoors = false; // 第一人稱站在室內：雨雪不畫（有天花板）
  let steamWorld = []; // 溫泉上的白煙（Sprite，userData 是飄升的狀態）
  let steamFront = []; // 第一人稱面前那一組的白煙（跟著 buildTags 重建）
  let steamMap = null; // 白煙共用的柔邊圓點貼圖（第一次要畫時才做，dispose 時放掉）
  const timeUniform = { value: 0 }; // 樹搖用的時間（動態效果關掉時固定是 0）

  // 16×16 的像素貼圖（執行時畫，快取），最近點取樣、重複
  function pixelTexture(name) {
    if (textures.has(name)) return textures.get(name);
    const [[r, gr, b], amp, detail] = TEXTURES[name];
    const c = doc.createElement('canvas');
    c.width = c.height = 16;
    const g = c.getContext('2d');
    let seed = 1000 + [...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let y = 0; y < 16; y += 1) for (let x = 0; x < 16; x += 1) {
      const j = (rnd() - 0.5) * amp;
      g.fillStyle = `rgb(${Math.max(0, Math.min(255, r + j))},${Math.max(0, Math.min(255, gr + j))},${Math.max(0, Math.min(255, b + j))})`;
      g.fillRect(x, y, 1, 1);
    }
    detail(g, (x, y, color) => { g.fillStyle = color; g.fillRect(x, y, 1, 1); }, rnd);
    const texture = new THREE.CanvasTexture(c);
    texture.magFilter = texture.minFilter = THREE.NearestFilter;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.SRGBColorSpace;
    textures.set(name, texture);
    return texture;
  }
  const material = color => {
    const key = `c|${color}`;
    if (!materials.has(key)) materials.set(key, new THREE.MeshLambertMaterial({ color }));
    return materials.get(key);
  };
  // 貼圖加色調（色調乘上貼圖的顏色，同一張貼圖可以做出不同顏色的屋頂與牆）
  const textured = (name, tint = '#ffffff') => {
    const key = `t|${name}|${tint}`;
    if (!materials.has(key)) materials.set(key, new THREE.MeshLambertMaterial({ map: pixelTexture(name), color: tint }));
    return materials.get(key);
  };
  // 樹與樹葉會搖：在頂點著色器裡依實例的位置錯開相位，越高搖得越多；不用每張更新矩陣
  const swaying = (mat, amp) => {
    mat.onBeforeCompile = shader => {
      shader.uniforms.uTime = timeUniform;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
float ph = instanceMatrix[3][0] * 1.7 + instanceMatrix[3][2] * 1.3;
#else
float ph = 0.0;
#endif
transformed.x += sin(uTime * 1.5 + ph) * ${amp.toFixed(3)} * (position.y + 0.5);
transformed.z += cos(uTime * 1.2 + ph) * ${(amp * 0.6).toFixed(3)} * (position.y + 0.5);`);
    };
    return mat;
  };
  const sway = { trunk: swaying(new THREE.MeshLambertMaterial({ map: pixelTexture('bark') }), 0.035), leaf: swaying(new THREE.MeshLambertMaterial({ map: pixelTexture('leaves') }), 0.07) };

  // 圓形的假陰影：中間深、邊緣透明的貼圖，貼在地上的平面
  const blobTexture = (() => {
    const c = doc.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
    grad.addColorStop(0, 'rgba(0,0,0,.45)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  })();
  const blobMaterial = new THREE.MeshBasicMaterial({ map: blobTexture, transparent: true, depthWrite: false });
  const blobGeometry = new THREE.PlaneGeometry(1, 1);
  blobGeometry.rotateX(-Math.PI / 2);
  const blob = (x, y, z, radius) => {
    const mesh = new THREE.Mesh(blobGeometry, blobMaterial);
    mesh.position.set(x, y, z);
    mesh.scale.set(radius * 2, 1, radius * 2);
    return mesh;
  };

  // 天空：很大的反面球，漸層從天頂的藍到天邊的淡色；跟著相機走，永遠在最遠處
  const paintSky = (g, weather) => {
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, weather.top);
    grad.addColorStop(0.35, weather.mid);
    grad.addColorStop(0.5, weather.horizon);
    grad.addColorStop(1, weather.horizon);
    g.fillStyle = grad;
    g.fillRect(0, 0, 2, 256);
  };
  const sky = (() => {
    const c = doc.createElement('canvas');
    c.width = 2;
    c.height = 256;
    const g = c.getContext('2d');
    paintSky(g, WEATHERS.clear);
    const texture = new THREE.CanvasTexture(c);
    texture.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(300, 24, 16), new THREE.MeshBasicMaterial({ map: texture, side: THREE.BackSide, fog: false, depthWrite: false }));
    mesh.renderOrder = -1;
    mesh.userData.repaint = weather => { paintSky(g, weather); texture.needsUpdate = true; };
    scene.add(mesh);
    return mesh;
  })();

  // 雨、雪：一個 LineSegments（雨絲）與一個 Points（雪花），放在自己（第一人稱）或視線中心（俯視）周圍一個方盒裡，落到底從上面回來；
  // 粒子位置在 CPU 上每張更新，只在動態效果開著時畫（關著只換顏色）
  const fallMax = Math.max(...Object.values(FALL).map(item => item.count));
  const fallSpots = new Float32Array(fallMax * 3); // 每個粒子在方盒裡的 x、y、z
  (() => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < fallMax; i += 1) fallSpots.set([(rnd() - 0.5), rnd() * FALL_HEIGHT, (rnd() - 0.5)], i * 3);
  })();
  const rainGeometry = new THREE.BufferGeometry();
  rainGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fallMax * 6), 3));
  const rainMaterial = new THREE.LineBasicMaterial({ color: '#c6d4e2', transparent: true, opacity: 0.5, fog: false, depthWrite: false });
  const rain = new THREE.LineSegments(rainGeometry, rainMaterial);
  const snowGeometry = new THREE.BufferGeometry();
  snowGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fallMax * 3), 3));
  const snowMaterial = new THREE.PointsMaterial({ color: '#ffffff', size: 0.24, transparent: true, opacity: 0.95, fog: false, depthWrite: false });
  const snow = new THREE.Points(snowGeometry, snowMaterial);
  [rain, snow].forEach(item => { item.frustumCulled = false; item.visible = false; item.renderOrder = 5; scene.add(item); });
  let weatherName = 'clear';
  let fallTime = 0;
  const lightning = { next: 3, flash: 0 };

  // 雲：幾團白色方塊（只在第一人稱看得到，俯視時在相機下面會擋住地圖），在自己頭頂的範圍內緩緩飄、飄出去從另一邊回來
  const cloudMaterial = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.93, fog: false });
  const cloudGeometry = new THREE.BoxGeometry(1, 1, 1);
  const clouds = new THREE.Group();
  clouds.visible = false;
  (() => {
    let seed = 99;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 12; i += 1) {
      const cloud = new THREE.Group();
      const puffs = 3 + (rnd() * 3 | 0);
      for (let k = 0; k < puffs; k += 1) {
        const puff = new THREE.Mesh(cloudGeometry, cloudMaterial);
        puff.scale.set(2.2 + rnd() * 2, 0.8 + rnd() * 0.5, 1.6 + rnd() * 1.4);
        puff.position.set((k - puffs / 2) * 2, (rnd() - 0.5) * 0.4, (rnd() - 0.5) * 1.5);
        cloud.add(puff);
      }
      cloud.position.set((rnd() - 0.5) * 80, 8 + rnd() * 5, (rnd() - 0.5) * 80);
      cloud.userData.speed = 0.25 + rnd() * 0.35;
      clouds.add(cloud);
    }
    scene.add(clouds);
  })();

  // 場景裡隨區域重建的東西都放在 world；自己的小人常駐在 me
  let world = null;
  // 自己：比別的小人高大一圈的黃色方塊人（腿、手臂、頭），腳下一圈黃環與圓形假陰影（俯視時在一群紅色怪物裡也找得到）
  const me = new THREE.Group();
  const meVoxel = new THREE.Group(); // 方塊小人；有角色圖時換成立牌（meCard）
  me.add(meVoxel);
  const meParts = [
    [0.2, 0.3, 0.14, '#f2cc60', 0, 0.36, 0], [0.17, 0.17, 0.17, '#ffe08a', 0, 0.6, 0],
    [0.07, 0.2, 0.07, '#9a7b25', -0.06, 0.26, 0], [0.07, 0.2, 0.07, '#9a7b25', 0.06, 0.26, 0],
    [0.06, 0.24, 0.07, '#f2cc60', -0.14, 0.38, 0], [0.06, 0.24, 0.07, '#f2cc60', 0.14, 0.38, 0],
  ];
  const meArms = []; // 兩隻手臂繞肩膀轉（打鬥時揮動）
  meParts.forEach(([w, h, d, color, x, y, z], i) => {
    const part = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material(color));
    if (i >= 4) {
      const pivot = new THREE.Group();
      pivot.position.set(x, y + 0.02 + h / 2, z);
      part.position.set(0, -h / 2, 0);
      pivot.add(part);
      meVoxel.add(pivot);
      meArms.push(pivot);
    } else {
      part.position.set(x, y + 0.02, z);
      meVoxel.add(part);
    }
  });
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.4, 32), new THREE.MeshBasicMaterial({ color: '#f2cc60', side: THREE.DoubleSide }));
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.17;
  me.add(halo, blob(0, FLOOR + 0.004, 0, 0.3));
  me.visible = false;
  scene.add(me);

  // 自己的立牌：角色動畫的圖（八欄六列的圖集）裁出一格，貼在面向鏡頭的 Sprite 上，腳底站在房間地板。
  // 圖的網址可能是擴充功能的檔案或存下來的 data URL：先 fetch 成 blob 再畫到 canvas（直接當材質會因為跨來源讓 WebGL 拒收），都是本機資料，不碰網路
  const bitmaps = new Map(); // 網址 → Promise<ImageBitmap>
  let card = null; // { sprite, texture, material, info, bitmap, cell, col }：cell 是貼圖的畫布，戰鬥時每隔一格重畫成下一格
  let soak = ''; // 自己在溫泉那格：'bath'＝立牌是泡湯圖、'sink'＝其他立牌與方塊小人往下沉，不在溫泉是 ''
  function placeSelf() {
    if (card) card.sprite.position.y = soak === 'sink' ? FLOOR - SOAK_SINK : soak === 'bath' ? FLOOR - SOAK_BATH : FLOOR;
    meVoxel.position.y = soak ? -0.25 : 0;
  }
  let cardKey = '';
  let cardToken = 0;
  function clearCard() {
    if (!card) return;
    me.remove(card.sprite);
    card.texture.dispose();
    card.material.dispose();
    card = null;
  }
  function setSelfSprite(info) {
    const key = info ? `${info.url}|${info.col}|${info.row}` : '';
    if (key === cardKey) return;
    cardKey = key;
    const token = ++cardToken;
    if (!info) { clearCard(); meVoxel.visible = true; return; }
    if (!bitmaps.has(info.url)) bitmaps.set(info.url, fetch(info.url).then(response => response.blob()).then(blob => win.createImageBitmap(blob)));
    bitmaps.get(info.url).then(bitmap => {
      if (token !== cardToken) return;
      const cw = bitmap.width / info.cols, ch = bitmap.height / info.rows;
      const cell = doc.createElement('canvas');
      cell.width = Math.round(cw);
      cell.height = Math.round(ch);
      cell.getContext('2d').drawImage(bitmap, info.col * cw, info.row * ch, cw, ch, 0, 0, cell.width, cell.height);
      clearCard();
      const texture = new THREE.CanvasTexture(cell);
      texture.colorSpace = THREE.SRGBColorSpace;
      const spriteMaterial = new THREE.SpriteMaterial({ map: texture, transparent: true });
      const sprite = new THREE.Sprite(spriteMaterial);
      sprite.center.set(0.5, 0.06);
      sprite.scale.set(1.3, 1.3, 1);
      sprite.position.y = FLOOR;
      me.add(sprite);
      card = { sprite, texture, material: spriteMaterial, info, bitmap, cell, col: info.col };
      placeSelf();
      meVoxel.visible = false;
      invalidate();
    }).catch(error => {
      if (token !== cardToken) return;
      console.warn('[catworld] 3D 地圖的角色圖載入失敗，改用方塊小人', error);
      clearCard();
      meVoxel.visible = true;
      bitmaps.delete(info.url);
    });
  }

  // 立牌換成圖集的第 col 欄（戰鬥時播攻擊格子，收手回待機格）
  function showCardCol(col) {
    if (!card || card.col === col) return;
    card.col = col;
    const { info, bitmap, cell } = card;
    const cw = bitmap.width / info.cols, ch = bitmap.height / info.rows;
    const ctx = cell.getContext('2d');
    ctx.clearRect(0, 0, cell.width, cell.height);
    ctx.drawImage(bitmap, col * cw, info.row * ch, cw, ch, 0, 0, cell.width, cell.height);
    card.texture.needsUpdate = true;
  }

  // 文字貼圖（看板）
  function label(text, color, size, sink = own) {
    const textCanvas = doc.createElement('canvas');
    const ctx = textCanvas.getContext('2d');
    ctx.font = FONT;
    const width = Math.ceil(ctx.measureText(text).width) + 24;
    textCanvas.width = width;
    textCanvas.height = 84;
    ctx.font = FONT;
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.strokeStyle = 'rgba(0,0,0,.8)';
    ctx.lineWidth = 8;
    ctx.strokeText(text, width / 2, 44);
    ctx.fillText(text, width / 2, 44);
    const map = new THREE.CanvasTexture(textCanvas);
    const spriteMaterial = new THREE.SpriteMaterial({ map, depthWrite: false });
    sink.push(map, spriteMaterial);
    const sprite = new THREE.Sprite(spriteMaterial);
    sprite.scale.set(size * width / 84, size, 1);
    return sprite;
  }

  // 溫泉的白煙：柔邊的白色圓點 Sprite，從水面往上飄、變大、淡出，循環；group 裡放一團，list 收起來讓 riseSteam 更新，材質放進 sink 讓呼叫端釋放
  function steamPuff(group, list, sink, x, z, baseY, scale, peak) {
    if (!steamMap) {
      const canvas = doc.createElement('canvas');
      canvas.width = canvas.height = 64;
      const ctx = canvas.getContext('2d');
      const gradient = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
      gradient.addColorStop(0, 'rgba(255,255,255,0.85)');
      gradient.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 64, 64);
      steamMap = new THREE.CanvasTexture(canvas);
    }
    const puffMaterial = new THREE.SpriteMaterial({ map: steamMap, transparent: true, depthWrite: false, opacity: 0 });
    sink.push(puffMaterial);
    const puff = new THREE.Sprite(puffMaterial);
    puff.userData = { x, z, baseY, scale, peak, t: Math.random() };
    group.add(puff);
    list.push(puff);
  }
  // 白煙往前飄 dt 秒（動態效果關掉時只在建好時呼叫一次 dt＝0，煙停在原地）
  function riseSteam(dt) {
    const rise = puff => {
      const u = puff.userData;
      u.t = (u.t + dt * 0.25) % 1;
      puff.position.set(u.x + Math.sin(u.t * 6 + u.x * 9) * 0.05, u.baseY + u.t * 0.9, u.z);
      const size = (0.15 + u.t * 0.35) * u.scale;
      puff.scale.set(size, size, 1);
      puff.material.opacity = u.peak * Math.sin(Math.PI * u.t);
    };
    steamWorld.forEach(rise);
    steamFront.forEach(rise);
  }

  function disposeWorld() {
    if (!world) return;
    scene.remove(world);
    world.traverse(node => { if (!node.isSprite && node.geometry !== blobGeometry) node.geometry?.dispose(); }); // Sprite 的幾何是 three.js 共用的，假陰影的幾何是常駐的，都不能放
    own.forEach(item => item.dispose());
    own = [];
    world = null;
  }

  // 依場景描述重建整個世界（區域或地圖畫面變了才呼叫）
  function build(data) {
    disposeWorld();
    pickables = [];
    houseParts = new Map();
    tubKeys = new Set(data.tubs ?? []);
    const interiorOf = data.interiors ?? {}; // 房間鍵 → 室內種類（見 CatworldMap3d.interiorsOf）
    springKeys = new Set([...(data.springs ?? []), ...tubKeys]);
    springPools = new Map();
    interiorMake = new Map();
    interiorGroups = new Map();
    interiorScenery = [];
    steamWorld = [];
    world = new THREE.Group();
    const geometries = new Map();
    // uv 的倍數：長長的路要讓貼圖沿著路重複，不然會被拉得很糊
    const geometry = (w, h, d, uMul = 1, vMul = 1) => {
      const key = `${w}|${h}|${d}|${uMul}|${vMul}`;
      if (!geometries.has(key)) {
        const geo = new THREE.BoxGeometry(w, h, d);
        if (uMul !== 1 || vMul !== 1) {
          const uv = geo.attributes.uv;
          for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) * uMul, uv.getY(i) * vMul);
        }
        geometries.set(key, geo);
      }
      return geometries.get(key);
    };
    // mat 可以是材質，或顏色字串（舊寫法，單色材質）
    const box = (w, h, d, mat, x, y, z, uMul, vMul) => {
      const mesh = new THREE.Mesh(geometry(w, h, d, uMul, vMul), typeof mat === 'string' ? material(mat) : mat);
      mesh.position.set(x, y, z);
      world.add(mesh);
      return mesh;
    };
    const grass = pixelTexture('grass').clone();
    grass.repeat.set(data.cols + 240, data.rows + 240);
    grass.needsUpdate = true;
    const grassMaterial = new THREE.MeshLambertMaterial({ map: grass });
    own.push(grass, grassMaterial);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(data.cols + 240, data.rows + 240), grassMaterial);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    world.add(ground);

    const kindOf = room => (!springKeys.has(room.key) && Object.hasOwn(FURNITURE, interiorOf[room.key]) ? interiorOf[room.key] : ''); // 溫泉、木桶浴池的格子優先，不畫室內
    const used = new Set(); // 房間、路、出口標記佔掉的格子，不擺裝飾
    const byKey = Object.fromEntries(data.rooms.map(room => [room.key, room]));
    const floorOf = textured('stone');
    const markedFloor = textured('stone', '#e0d6bd');
    data.rooms.forEach(room => {
      used.add(`${room.row},${room.col}`);
      const floor = box(0.86, FLOOR, 0.86, room.mark ? markedFloor : floorOf, room.x, FLOOR / 2, room.z);
      floor.userData.room = room.key;
      pickables.push(floor);
      const spring = springKeys.has(room.key);
      const kind = kindOf(room);
      if (spring) (tubKeys.has(room.key) ? buildTub : buildSpring)(room);
      else if (kind && !room.mark) buildOverheadInterior(room, kind); // 客店、客房：俯視就是室內的樣子（有標記的店俯視照舊是小房子）
      if (kind) interiorMake.set(room.key, () => buildInterior(room, kind));
      if (room.mark) {
        if (spring && !houseParts.has(room.key)) houseParts.set(room.key, []); // 溫泉那格不畫房子，標記字照樣留著
        const top = spring ? 0.1 : buildHouse(room);
        const sign = label(room.mark, ANSI[room.color] ?? '#ffffff', 0.42);
        sign.position.set(room.x + 0.18, FLOOR + top + 0.32, room.z - 0.18);
        world.add(sign);
        houseParts.get(room.key).push(sign);
      }
    });

    // 室內（第一人稱站在那格才顯示，第一次站進去才蓋）：四面牆的房間殼加 FURNITURE[kind] 的家具，大件的比例按第一人稱的視野做
    function buildInterior(room, kind) {
      const fp = new THREE.Group();
      const S = INTERIOR_HALF;
      const emissives = new Map();
      const em = (color, glow) => {
        const id = color + glow;
        if (!emissives.has(id)) { const mat = new THREE.MeshLambertMaterial({ color, emissive: glow }); own.push(mat); emissives.set(id, mat); }
        return emissives.get(id);
      };
      const glassMat = new THREE.MeshLambertMaterial({ color: '#cfe8ff', transparent: true, opacity: 0.4, depthWrite: false });
      own.push(glassMat);
      const big = (w, h, d, mat, dx, y, dz) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), typeof mat === 'string' ? material(mat) : mat);
        mesh.position.set(room.x + dx, FLOOR + y + h / 2, room.z + dz);
        fp.add(mesh);
        return mesh;
      };
      const wood = textured('wood', '#ffffff'), dark = textured('wood', '#8a5a34');
      const sign = (text, color, size, dx, y, dz) => { const sprite = label(text, color, size); sprite.position.set(room.x + dx, FLOOR + y, room.z + dz); fp.add(sprite); return sprite; };
      const lamp = (dx, dz, y, color = '#e0392b', glow = '#a0180c') => { big(0.012, 0.3, 0.012, dark, dx, y + 0.15, dz); big(0.11, 0.15, 0.11, em(color, glow), dx, y, dz); };
      const shell = ({ wall, wallTex = 'plaster', ceil, floor, floorTex = 'wood', h = 1.5, beam = '#8a5a34' }) => {
        big(S * 2, 0.02, S * 2, textured(floorTex, floor), 0, -0.018, 0);
        const wallMat = textured(wallTex, wall), beamMat = textured('wood', beam);
        big(S * 2 + 0.2, h, 0.1, wallMat, 0, 0, -S); big(S * 2 + 0.2, h, 0.1, wallMat, 0, 0, S);
        big(0.1, h, S * 2, wallMat, -S, 0, 0); big(0.1, h, S * 2, wallMat, S, 0, 0);
        for (const [dx, dz] of [[-S, -S], [S, -S], [-S, S], [S, S]]) big(0.14, h, 0.14, beamMat, dx, 0, dz);
        big(S * 2 + 0.2, 0.08, 0.1, beamMat, 0, h - 0.08, -S); big(S * 2 + 0.2, 0.08, 0.1, beamMat, 0, h - 0.08, S);
        big(0.1, 0.08, S * 2, beamMat, -S, h - 0.08, 0); big(0.1, 0.08, S * 2, beamMat, S, h - 0.08, 0);
        big(S * 2 + 0.2, 0.08, S * 2 + 0.2, textured('wood', ceil), 0, h, 0);
        for (const dz of [-1.7, 0, 1.7]) big(S * 2 + 0.2, 0.12, 0.14, beamMat, 0, h - 0.12, dz);
      };
      FURNITURE[kind]({ big, em, glassMat, wood, dark, sign, lamp, shell, S });
      fp.visible = false;
      world.add(fp);
      interiorGroups.set(room.key, fp);
    }

    // 客店、客房的俯視（沒有標記字的房間）：木板地加幾件小家具，第一人稱站進去時藏起來（和房子一樣放進 houseParts）
    function buildOverheadInterior(room, kind) {
      const parts = houseParts.get(room.key) ?? [];
      houseParts.set(room.key, parts);
      const emissive = (color, glow) => { const mat = new THREE.MeshLambertMaterial({ color, emissive: glow }); own.push(mat); return mat; };
      const wood = textured('wood', '#ffffff'), dark = textured('wood', '#8a5a34');
      const part = (w, h, d, mat, dx, y, dz) => { const mesh = box(w, h, d, mat, room.x + dx, FLOOR + y + h / 2, room.z + dz); parts.push(mesh); return mesh; };
      part(0.84, 0.012, 0.84, '#e2c79a', 0, 0, 0);
      if (kind === 'roadside-inn') { // 後面一道櫃台、兩個大酒甕，兩張桌子各配長凳，兩根柱子掛紅燈籠
        const lantern = emissive('#e0392b', '#a0180c');
        part(0.7, 0.1, 0.1, dark, 0, 0, -0.33);
        part(0.14, 0.03, 0.06, '#e8d6b0', -0.15, 0.1, -0.33); part(0.05, 0.05, 0.05, '#efe9da', 0.12, 0.1, -0.33);
        for (const [dx, dz] of [[-0.34, -0.22], [0.34, -0.22]]) { part(0.13, 0.15, 0.13, '#8a3b2a', dx, 0, dz); part(0.09, 0.03, 0.09, '#c0392b', dx, 0.15, dz); }
        for (const [dx, dz] of [[-0.2, 0.0], [0.2, 0.2]]) {
          part(0.3, 0.05, 0.2, wood, dx, 0.08, dz);
          for (const lx of [-0.12, 0.12]) for (const lz of [-0.07, 0.07]) part(0.025, 0.08, 0.025, dark, dx + lx, 0, dz + lz);
          part(0.05, 0.03, 0.05, '#efe9da', dx - 0.05, 0.13, dz); part(0.04, 0.04, 0.04, '#3a2a20', dx + 0.06, 0.13, dz + 0.03);
          part(0.32, 0.04, 0.07, wood, dx, 0.05, dz - 0.16); part(0.32, 0.04, 0.07, wood, dx, 0.05, dz + 0.16);
        }
        for (const dx of [-0.39, 0.39]) {
          part(0.035, 0.42, 0.035, dark, dx, 0, 0.39);
          part(0.1, 0.02, 0.02, dark, dx * 0.82, 0.4, 0.39);
          part(0.08, 0.11, 0.08, lantern, dx * 0.74, 0.3, 0.39);
        }
      } else { // 客房：北邊一整排三張床（床頭靠北），床間兩盞油燈
        const flame = emissive('#ffd27a', '#c98a1e');
        const blankets = ['#7a5a4a', '#5a6a55', '#4e5a78'];
        [-0.27, 0, 0.27].forEach((dx, i) => {
          part(0.22, 0.05, 0.6, wood, dx, 0.01, -0.08);
          part(0.19, 0.03, 0.56, '#d9cdb4', dx, 0.06, -0.08);
          part(0.19, 0.04, 0.32, blankets[i], dx, 0.09, 0.04);
          part(0.15, 0.04, 0.1, '#e8d6a0', dx, 0.09, -0.3);
          part(0.22, 0.09, 0.03, dark, dx, 0.01, -0.39);
        });
        for (const dx of [-0.135, 0.135]) { part(0.05, 0.06, 0.05, dark, dx, 0, 0.33); part(0.04, 0.05, 0.04, flame, dx, 0.06, 0.33); }
        for (const dx of [-0.4, 0.4]) { part(0.04, 0.05, 0.04, flame, dx, 0.16, -0.38); part(0.025, 0.16, 0.025, dark, dx, 0, -0.38); }
      }
    }

    // 溫泉：半透明淺藍綠的水面、一圈石頭、往上飄的白煙；另外有一片大池子（第一人稱站在這格才顯示，見 applySprings），圈住同格的人
    function buildSpring(room) {
      const waterMaterial = new THREE.MeshLambertMaterial({ color: '#5cc8c4', transparent: true, opacity: 0.88, emissive: '#1a5f5c' });
      own.push(waterMaterial);
      const water = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.02, 0.74), waterMaterial);
      water.position.set(room.x, WATER_TOP - 0.01, room.z);
      water.userData.room = room.key;
      pickables.push(water);
      world.add(water);
      const pool = new THREE.Mesh(new THREE.CylinderGeometry(POOL_RADIUS, POOL_RADIUS, 0.02, 40), waterMaterial);
      pool.position.set(room.x, WATER_TOP, room.z);
      pool.visible = false;
      world.add(pool);
      springPools.set(room.key, pool);
      const rock = textured('stone', '#9a948a');
      [[-0.38, -0.38], [-0.1, -0.4], [0.2, -0.39], [0.39, -0.3], [0.4, 0.05], [0.38, 0.36], [0.08, 0.4], [-0.25, 0.39], [-0.4, 0.15], [-0.39, -0.12]].forEach(([dx, dz], i) => {
        const size = 0.1 + (i % 3) * 0.025;
        box(size, 0.06 + (i % 2) * 0.03, size, rock, room.x + dx, FLOOR + 0.04, room.z + dz);
      });
      for (let i = 0; i < 14; i += 1) steamPuff(world, steamWorld, own, room.x + (Math.random() - 0.5) * 0.6, room.z + (Math.random() - 0.5) * 0.6, FLOOR + 0.05, 1, 0.55);
      riseSteam(0);
    }

    // 室內木桶浴池（天福樓）：木地板、方形木桶圍住暖色的水、兩根柱子掛紅燈籠、白煙比較濃；第一人稱的大池子是方的
    function buildTub(room) {
      const waterMaterial = new THREE.MeshLambertMaterial({ color: '#f4cfa6', transparent: true, opacity: 0.8, emissive: '#5a3418' });
      own.push(waterMaterial);
      const wood = textured('wood', '#b07a48');
      const rim = textured('wood', '#7a4a26');
      box(0.84, 0.012, 0.84, textured('wood', '#d9b48a'), room.x, FLOOR + 0.006, room.z);
      const water = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.02, 0.56), waterMaterial);
      water.position.set(room.x, WATER_TOP + 0.03, room.z);
      water.userData.room = room.key;
      pickables.push(water);
      world.add(water);
      const parts = houseParts.get(room.key) ?? [];
      houseParts.set(room.key, parts);
      const part = (...args) => { const mesh = box(...args); parts.push(mesh); return mesh; };
      const h = 0.1, side = 0.62, thick = 0.04;
      part(side, h, thick, wood, room.x, FLOOR + h / 2, room.z - side / 2 + thick / 2);
      part(side, h, thick, wood, room.x, FLOOR + h / 2, room.z + side / 2 - thick / 2);
      part(thick, h, side, wood, room.x - side / 2 + thick / 2, FLOOR + h / 2, room.z);
      part(thick, h, side, wood, room.x + side / 2 - thick / 2, FLOOR + h / 2, room.z);
      for (const y of [0.025, 0.075]) { // 兩道深色的箍
        const out = side / 2 + 0.004;
        part(side + 0.01, 0.012, 0.008, rim, room.x, FLOOR + y, room.z - out);
        part(side + 0.01, 0.012, 0.008, rim, room.x, FLOOR + y, room.z + out);
        part(0.008, 0.012, side + 0.01, rim, room.x - out, FLOOR + y, room.z);
        part(0.008, 0.012, side + 0.01, rim, room.x + out, FLOOR + y, room.z);
      }
      const pool = new THREE.Group(); // 第一人稱：方形的大池子、四邊一圈木頭邊框
      const poolWater = new THREE.Mesh(new THREE.BoxGeometry(POOL_RADIUS * 2, 0.02, POOL_RADIUS * 2), waterMaterial);
      poolWater.position.set(room.x, WATER_TOP, room.z);
      pool.add(poolWater);
      for (const [w, d, dx, dz] of [[POOL_RADIUS * 2 + 0.2, 0.1, 0, -POOL_RADIUS - 0.05], [POOL_RADIUS * 2 + 0.2, 0.1, 0, POOL_RADIUS + 0.05], [0.1, POOL_RADIUS * 2, -POOL_RADIUS - 0.05, 0], [0.1, POOL_RADIUS * 2, POOL_RADIUS + 0.05, 0]]) {
        const edge = new THREE.Mesh(new THREE.BoxGeometry(w, 0.12, d), rim);
        edge.position.set(room.x + dx, WATER_TOP + 0.02, room.z + dz);
        pool.add(edge);
      }
      const glow = new THREE.MeshLambertMaterial({ color: '#e0392b', emissive: '#a0180c' });
      own.push(glow);
      const beam = new THREE.Mesh(new THREE.BoxGeometry(POOL_RADIUS * 2 + 0.2, 0.08, 0.08), rim); // 第一人稱：前面一根橫樑，下面掛一排紅燈籠
      beam.position.set(room.x, FLOOR + 1.12, room.z - POOL_RADIUS - 0.05);
      pool.add(beam);
      for (const dx of [-1.1, -0.4, 0.4, 1.1]) { // 第一人稱：前面一排掛著的紅燈籠
        const hang = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.22, 0.16), glow);
        hang.position.set(room.x + dx, FLOOR + 0.95, room.z - POOL_RADIUS - 0.05);
        const string = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.06, 0.015), rim);
        string.position.set(room.x + dx, FLOOR + 1.08, room.z - POOL_RADIUS - 0.05);
        pool.add(string);
        pool.add(hang);
      }
      pool.visible = false;
      world.add(pool);
      springPools.set(room.key, pool);
      const post = textured('wood', '#6b3a1e');
      for (const [dx, dz] of [[-0.39, -0.39], [0.39, -0.39]]) {
        part(0.035, 0.42, 0.035, post, room.x + dx, FLOOR + 0.21, room.z + dz);
        part(0.12, 0.02, 0.02, post, room.x + dx * 0.8, FLOOR + 0.41, room.z + dz);
        const lantern = part(0.09, 0.12, 0.09, new THREE.MeshLambertMaterial({ color: '#e0392b', emissive: '#a0180c' }), room.x + dx * 0.72, FLOOR + 0.34, room.z + dz);
        own.push(lantern.material);
      }
      for (let i = 0; i < 20; i += 1) steamPuff(world, steamWorld, own, room.x + (Math.random() - 0.5) * 0.5, room.z + (Math.random() - 0.5) * 0.5, FLOOR + 0.08, 1.1, 0.7);
      riseSteam(0);
    }

    // 標記字 → 房子的種類：每種用共用的貼圖材質、幾個方塊疊出來（階梯狀的屋頂），回傳房子的高度（掛標記字用）
    function buildHouse(room) {
      const bx = room.x + 0.18, bz = room.z - 0.18;
      const parts = houseParts.get(room.key) ?? [];
      houseParts.set(room.key, parts);
      const pick = mesh => { mesh.userData.room = room.key; pickables.push(mesh); parts.push(mesh); return mesh; };
      // 相對房子中心、相對地板頂面的方塊
      const part = (w, h, d, mat, x, y, z) => pick(box(w, h, d, mat, bx + x, FLOOR + y + h / 2, bz + z));
      const wall = (w, h, d, tint) => part(w, h, d, textured('plaster', tint), 0, 0, 0);
      const roofStack = (w, d, y0, tint, levels = 3) => {
        for (let i = 0; i < levels; i += 1) part(w - i * 0.15, 0.07, d - i * 0.15, textured('roof', tint), 0, y0 + i * 0.07, 0);
        return y0 + levels * 0.07;
      };
      const door = (w, h, color = '#4a2f1a', z = 0.26) => part(w, h, 0.02, color, 0, 0, z - 0.01);
      const wood = textured('wood');
      const gold = '#e8c04a', red = '#b8322a', darkRed = '#7a1f1f';
      switch (room.mark) {
        case '客': { // 客棧：兩層樓、掛旗的招牌竿與兩盞燈籠
          wall(0.5, 0.42, 0.5, '#ffffff');
          part(0.54, 0.03, 0.54, wood, 0, 0.21, 0);
          door(0.12, 0.2);
          const top = roofStack(0.62, 0.62, 0.42, '#b8322a');
          part(0.03, 0.42, 0.03, wood, 0.3, 0, 0.26);
          part(0.02, 0.14, 0.12, red, 0.3, 0.28, 0.2);
          part(0.06, 0.08, 0.06, '#d9402e', -0.22, 0.3, 0.28);
          part(0.06, 0.08, 0.06, '#d9402e', 0.1, 0.3, 0.28);
          return top;
        }
        case '藥': { // 藥鋪：綠色屋頂、門口幾個藥罐
          wall(0.5, 0.3, 0.5, '#d6ecd0');
          door(0.12, 0.16);
          const top = roofStack(0.6, 0.6, 0.3, '#7ec27f');
          part(0.07, 0.1, 0.07, '#a0623a', -0.2, 0, 0.3);
          part(0.07, 0.12, 0.07, '#efe9da', -0.1, 0, 0.3);
          part(0.07, 0.1, 0.07, '#a0623a', 0.0, 0, 0.3);
          return top;
        }
        case '當': { // 當鋪：灰石牆、大門與兩顆銅釘
          part(0.5, 0.34, 0.5, textured('stone', '#c9c9d2'), 0, 0, 0);
          part(0.2, 0.26, 0.02, darkRed, 0, 0, 0.26);
          part(0.03, 0.03, 0.03, gold, -0.05, 0.12, 0.28);
          part(0.03, 0.03, 0.03, gold, 0.05, 0.12, 0.28);
          return roofStack(0.6, 0.6, 0.34, '#6c6c80');
        }
        case '錢': { // 錢莊：石牆、金色屋頂、門上的大銅錢
          part(0.5, 0.32, 0.5, textured('stone', '#efe3b8'), 0, 0, 0);
          door(0.14, 0.18);
          part(0.16, 0.16, 0.02, gold, 0, 0.2, 0.26);
          return roofStack(0.6, 0.6, 0.32, '#f2cf55');
        }
        case '武': { // 武館：寬寬矮矮的大廳、四根紅柱、兩面旗
          part(0.56, 0.22, 0.36, textured('plaster', '#f3e6c8'), 0, 0, -0.04);
          for (const x of [-0.24, -0.08, 0.08, 0.24]) part(0.04, 0.22, 0.04, darkRed, x, 0, 0.18);
          part(0.62, 0.05, 0.44, textured('roof', '#9a4034'), 0, 0.22, -0.02);
          const top = roofStack(0.5, 0.34, 0.27, '#9a4034', 2);
          part(0.02, 0.34, 0.02, wood, -0.27, 0, 0.26);
          part(0.1, 0.08, 0.01, red, -0.22, 0.26, 0.26);
          part(0.02, 0.34, 0.02, wood, 0.27, 0, 0.26);
          part(0.1, 0.08, 0.01, '#2e6bb5', 0.22, 0.26, 0.26);
          return top + 0.1;
        }
        case '驛': { // 驛站：長屋、前面的馬欄與乾草
          part(0.5, 0.22, 0.26, textured('plaster', '#e8d6b0'), 0, 0, -0.12);
          const top = roofStack(0.58, 0.36, 0.22, '#9b6a45', 2);
          for (const x of [-0.24, -0.08, 0.08, 0.24]) part(0.03, 0.12, 0.03, wood, x, 0, 0.26);
          part(0.52, 0.025, 0.025, wood, 0, 0.1, 0.26);
          part(0.12, 0.1, 0.12, '#d9b44a', -0.18, 0, 0.14);
          part(0.02, 0.36, 0.02, wood, 0.28, 0, -0.1);
          part(0.1, 0.07, 0.01, '#c0392b', 0.23, 0.29, -0.1);
          return top;
        }
        case '書': { // 書院：藍色屋頂、前面兩級台階與窗
          wall(0.5, 0.32, 0.46, '#f6efe0');
          part(0.3, 0.04, 0.1, textured('stone'), 0, 0, 0.28);
          part(0.22, 0.04, 0.08, textured('stone'), 0, 0.04, 0.27);
          door(0.12, 0.18, '#4a2f1a', 0.24);
          part(0.1, 0.08, 0.02, '#5a8fd0', -0.16, 0.16, 0.24);
          part(0.1, 0.08, 0.02, '#5a8fd0', 0.16, 0.16, 0.24);
          return roofStack(0.6, 0.56, 0.32, '#4b7fc4');
        }
        case '廟': { // 廟：台基、紅柱、翹角的金紅屋頂與寶頂
          part(0.56, 0.06, 0.56, textured('stone', '#d8d0c0'), 0, 0, 0);
          wall(0.36, 0.26, 0.36, '#f3dcc0');
          for (const [x, z] of [[-0.24, 0.24], [0.24, 0.24], [-0.24, -0.24], [0.24, -0.24]]) part(0.04, 0.26, 0.04, darkRed, x, 0.06, z);
          part(0.6, 0.05, 0.6, textured('roof', '#c9a33c'), 0, 0.32, 0);
          part(0.46, 0.05, 0.46, textured('roof', '#c9a33c'), 0, 0.37, 0);
          part(0.32, 0.05, 0.32, textured('roof', '#c9a33c'), 0, 0.42, 0);
          for (const [x, z] of [[-0.3, 0.3], [0.3, 0.3], [-0.3, -0.3], [0.3, -0.3]]) part(0.06, 0.05, 0.06, gold, x, 0.36, z); // 翹起來的四個角
          part(0.06, 0.1, 0.06, gold, 0, 0.47, 0);
          return 0.57;
        }
        case '賭': { // 賭坊：紅牆黑頂、金色大門與兩盞燈籠
          wall(0.5, 0.32, 0.5, '#c24a4a');
          part(0.16, 0.2, 0.02, gold, 0, 0, 0.26);
          part(0.06, 0.08, 0.06, gold, -0.2, 0.2, 0.28);
          part(0.06, 0.08, 0.06, gold, 0.2, 0.2, 0.28);
          return roofStack(0.6, 0.6, 0.32, '#3a3a48');
        }
        case '鑑': { // 鑑定所：紫色屋頂，頂上一顆轉了 45° 的水晶
          wall(0.5, 0.3, 0.5, '#e4d8f4');
          door(0.12, 0.16);
          const top = roofStack(0.6, 0.6, 0.3, '#8a5cc4');
          const crystal = part(0.12, 0.12, 0.12, '#c7a6ff', 0, top, 0);
          crystal.rotation.set(Math.PI / 4, Math.PI / 4, 0);
          return top + 0.12;
        }
        case '商': { // 商鋪：木櫃台、紅白條紋的遮陽棚、幾個木箱
          part(0.44, 0.13, 0.2, wood, 0, 0, 0.06);
          for (const x of [-0.22, 0.22]) part(0.03, 0.3, 0.03, wood, x, 0, -0.1);
          part(0.5, 0.2, 0.04, textured('plaster', '#f0e4c8'), 0, 0, -0.22);
          for (let i = 0; i < 5; i += 1) part(0.1, 0.03, 0.34, i % 2 ? '#f4efe4' : '#c0392b', -0.2 + i * 0.1, 0.3, 0.02);
          part(0.1, 0.1, 0.1, wood, -0.2, 0, 0.26);
          part(0.08, 0.07, 0.08, wood, -0.08, 0, 0.27);
          return 0.33;
        }
        case '防': { // 防具店：灰石牆、深色屋頂、門前的盾牌
          part(0.5, 0.32, 0.5, textured('stone', '#bdbdc6'), 0, 0, 0);
          door(0.12, 0.18, '#3a2a1c');
          part(0.16, 0.2, 0.02, '#c9a33c', 0.17, 0.04, 0.265);
          part(0.13, 0.17, 0.02, '#4a6fa5', 0.17, 0.055, 0.28);
          return roofStack(0.6, 0.6, 0.32, '#55556a');
        }
        case '益': { // 益：藥草色的小鋪
          wall(0.46, 0.3, 0.46, '#dbeed0');
          door(0.12, 0.16);
          part(0.08, 0.08, 0.08, '#6fbf73', -0.18, 0, 0.28);
          return roofStack(0.56, 0.56, 0.3, '#4fa39b');
        }
        case '鏢': { // 鏢局：木牆、深紅屋頂、一面大鏢旗
          part(0.5, 0.3, 0.5, textured('wood', '#c9a37a'), 0, 0, 0);
          door(0.14, 0.18);
          const top = roofStack(0.6, 0.6, 0.3, '#7d2a2a');
          part(0.02, 0.5, 0.02, wood, 0.3, 0, 0.26);
          part(0.14, 0.2, 0.01, '#c0392b', 0.24, 0.3, 0.26);
          return Math.max(top, 0.5);
        }
        default: { // 其他標記：一般的房子
          wall(0.5, 0.3, 0.5, '#ffffff');
          door(0.12, 0.16);
          return roofStack(0.6, 0.6, 0.3, '#b84a3a');
        }
      }
    }

    // 上下樓（出口行記下來的 up、down、帶方向的 northup 等）：往上是房間上的石階（單純的 up 是木梯），往下是地板的洞加往下的階梯；
    // 帶方向的畫在房間那一側、朝那個方向，單純的上下畫在房間左上角
    data.rooms.forEach(room => (room.updown ?? []).forEach(item => {
      const [dx, dz] = item.dir ? DIRS[item.dir] : [0, -1];
      const length = Math.hypot(dx, dz);
      const ux = dx / length, uz = dz / length;
      const cx = item.dir ? room.x + ux * 0.27 : room.x - 0.24, cz = item.dir ? room.z + uz * 0.27 : room.z - 0.2;
      const yaw = Math.atan2(ux, uz);
      const part = (width, height, depth, mat, along, y) => {
        const mesh = box(width, height, depth, mat, cx + ux * along, y, cz + uz * along);
        mesh.rotation.y = yaw;
        mesh.userData.room = room.key;
        pickables.push(mesh);
      };
      if (item.up) {
        const mat = item.dir ? textured('stone', '#e6dcc2') : textured('wood');
        for (let i = 0; i < 4; i += 1) part(0.3, 0.06 * (i + 1), 0.1, mat, (i - 1.5) * 0.1, FLOOR + 0.03 * (i + 1));
      } else {
        part(0.34, 0.012, 0.34, '#120f0b', 0, FLOOR + 0.006);
        [['#4a4338', 0.3], ['#322d25', 0.22], ['#1d1a15', 0.14]].forEach(([color, width], i) => part(width, 0.012, 0.09, color, (i - 1) * 0.1, FLOOR + 0.013));
      }
    }));
    const roadMaterial = textured('road');
    data.roads.forEach(({ from, to, oneWay }) => {
      const a = byKey[from], b = byKey[to];
      if (!a || !b) return;
      const dx = b.x - a.x, dz = b.z - a.z;
      const dist = Math.hypot(dx, dz);
      const length = Math.max(0.1, dist - 0.8);
      const road = box(0.24, 0.06, length, roadMaterial, (a.x + b.x) / 2, 0.03, (a.z + b.z) / 2, 1, Math.max(1, Math.round(length)));
      road.rotation.y = Math.atan2(dx, dz);
      const steps = Math.max(1, Math.round(dist));
      for (let k = 0; k <= steps; k += 1) used.add(`${Math.round(a.row + (b.row - a.row) * k / steps)},${Math.round(a.col + (b.col - a.col) * k / steps)}`);
      if (oneWay) {
        const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.3, 12), material('#ff8a7a'));
        arrow.position.set((a.x + b.x) / 2, 0.2, (a.z + b.z) / 2);
        arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx / dist, 0, dz / dist));
        world.add(arrow);
      }
    });
    data.portals.forEach(portal => {
      used.add(`${portal.row},${portal.col}`);
      const ringMaterial = new THREE.MeshBasicMaterial({ color: '#00cdcd' });
      own.push(ringMaterial);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.07, 10, 24), ringMaterial);
      ring.position.set(portal.x, 0.4, portal.z);
      world.add(ring);
    });

    // 空的格子擺樹與石頭（固定亂數，每次長得一樣）：用 InstancedMesh，一大片也只有幾個繪製呼叫；樹幹與兩層樹冠會搖（見 swaying），樹腳下是圓形假陰影
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const lists = () => ({ trunks: [], crownsLow: [], crownsHigh: [], rocks: [], shadows: [] });
    const rest = lists();
    const nearInterior = new Map(); // 有室內的房間（離它們每軸 INTERIOR_CLEAR 以內）附近的樹與石頭，另外放：站在那間室內時不畫
    const interiorRooms = data.rooms.filter(room => kindOf(room));
    const listsAt = (x, z) => {
      const owners = interiorRooms.filter(room => Math.abs(x - room.x) < INTERIOR_CLEAR && Math.abs(z - room.z) < INTERIOR_CLEAR).map(room => room.key);
      if (!owners.length) return rest;
      const id = owners.join('|');
      if (!nearInterior.has(id)) nearInterior.set(id, { keys: new Set(owners), lists: lists() });
      return nearInterior.get(id).lists;
    };
    for (let r = -6; r < data.rows + 6; r += 1) for (let c = -6; c < data.cols + 6; c += 1) {
      if (used.has(`${r},${c}`)) continue;
      const near = [-1, 0, 1].some(dr => [-1, 0, 1].some(dc => used.has(`${r + dr},${c + dc}`)));
      const roll = rand();
      const x = c - data.cols / 2, z = r - data.rows / 2;
      if (roll < (near ? 0.12 : 0.22)) {
        const h = 0.3 + rand() * 0.3;
        const shade = rand();
        const at = listsAt(x, z);
        at.trunks.push([x, h / 2, z, 0.13, h, 0.13, 0]);
        at.crownsLow.push([x, h + 0.14, z, 0.52, 0.32, 0.52, shade]);
        at.crownsHigh.push([x, h + 0.38, z, 0.34, 0.26, 0.34, shade]);
        at.shadows.push([x, 0.004, z, 0.7, 1, 0.7, 0]);
      } else if (roll < (near ? 0.16 : 0.27)) {
        listsAt(x, z).rocks.push([x, 0.1, z, 0.3, 0.2, 0.3, 0]);
      }
    }
    const matrix = new THREE.Matrix4(), quaternion = new THREE.Quaternion(), tint = new THREE.Color();
    const instanced = (list, geo, mat, tinted, into) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach(([x, y, z, w, h, d, shade], i) => {
        mesh.setMatrixAt(i, matrix.compose(new THREE.Vector3(x, y, z), quaternion, new THREE.Vector3(w, h, d)));
        if (tinted) mesh.setColorAt(i, tint.setHSL(0.3 + shade * 0.06, 0.45 + shade * 0.15, 0.62 + shade * 0.22)); // 樹冠每棵綠得不太一樣
      });
      world.add(mesh);
      into?.push(mesh);
    };
    const plant = (at, into) => {
      instanced(at.trunks, geometry(1, 1, 1), sway.trunk, false, into);
      instanced(at.crownsLow, geometry(1, 1, 1), sway.leaf, true, into);
      instanced(at.crownsHigh, geometry(1, 1, 1), sway.leaf, true, into);
      instanced(at.rocks, geometry(1, 1, 1), textured('stone', '#a8a8a8'), false, into);
      if (at.shadows.length) {
        const mesh = new THREE.InstancedMesh(blobGeometry, blobMaterial, at.shadows.length);
        at.shadows.forEach(([x, y, z, w, , d], i) => mesh.setMatrixAt(i, matrix.compose(new THREE.Vector3(x, y, z), quaternion, new THREE.Vector3(w, 1, d))));
        world.add(mesh);
        into?.push(mesh);
      }
    };
    plant(rest);
    nearInterior.forEach(({ keys, lists: at }) => { const meshes = []; plant(at, meshes); interiorScenery.push({ keys, meshes }); });
    scene.add(world);
  }

  // 玩家、怪物、目標房間：資料變了就整批重建（數量不多）
  let crowd = null;
  let crowdOwn = [];
  const crowdGeometries = new Map();
  const crowdGeometry = (w, h, d) => {
    const key = `${w}|${h}|${d}`;
    if (!crowdGeometries.has(key)) crowdGeometries.set(key, new THREE.BoxGeometry(w, h, d));
    return crowdGeometries.get(key);
  };
  function disposeCrowd() {
    if (!crowd) return;
    scene.remove(crowd);
    crowdOwn.forEach(item => item.dispose());
    crowdOwn = [];
    bobbing.crowd = [];
    figs.crowd = [];
    crowd = null;
  }
  // 其他玩家與怪物的方塊小人：身體、頭、兩條腿、兩隻手臂、兩顆眼睛（臉朝南，預設的相機看得到），腳下有圓形假陰影；
  // 衣服的顏色依 ID／名稱雜湊在一組色裡挑（玩家偏藍、怪物偏紅，一眼分得出來，同一個人每次都一樣）
  const PLAYER_CLOTHES = ['#4aa3ff', '#3b82d6', '#5fb0e8', '#6a8fe0', '#2f9bb0', '#7a9be8'];
  const MOB_CLOTHES = ['#c0392b', '#d35a2f', '#a93226', '#b5473a', '#cf4a4a', '#e0623a'];
  const hashOf = text => [...String(text)].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) >>> 0, 7);
  // lying：昏迷不醒的小人躺在地上（繞腳底倒下，臉朝上，頭朝 heading 方向：0＝遠離鏡頭的北邊、π＝南邊），縮成 0.8 倍；y 是墊高（第一人稱後排）
  const FOOT = 0.13; // 小人的腳底高度
  function figure(x, z, bodyColor, headColor, group = crowd, { lying = false, y = 0, heading = 0, dead = false, fall = false } = {}) {
    const parts = [[0.1, 0.16, 0.08, bodyColor, 0, 0.24, 0], [0.09, 0.09, 0.09, headColor, 0, 0.37, 0], [0.035, 0.1, 0.045, '#3a3040', -0.03, 0.17, 0], [0.035, 0.1, 0.045, '#3a3040', 0.03, 0.17, 0],
      [0.03, 0.13, 0.04, bodyColor, -0.075, 0.25, 0], [0.03, 0.13, 0.04, bodyColor, 0.075, 0.25, 0],
      [0.018, 0.02, 0.01, '#241a1a', -0.022, 0.385, 0.048], [0.018, 0.02, 0.01, '#241a1a', 0.022, 0.385, 0.048]];
    const body = new THREE.Group();
    const arms = []; // 手臂繞肩膀轉（對手打鬥時揮動）
    const meshes = []; // 閃白時整隻換材質
    parts.forEach(([w, h, d, color, dx, partY, dz], i) => {
      const mesh = new THREE.Mesh(crowdGeometry(w, h, d), material(color));
      mesh.userData.original = mesh.material;
      meshes.push(mesh);
      if (i === 4 || i === 5) {
        const pivot = new THREE.Group();
        pivot.position.set(dx, partY + 0.01 - FOOT + h / 2, dz);
        mesh.position.set(0, -h / 2, 0);
        pivot.add(mesh);
        body.add(pivot);
        arms.push(pivot);
      } else {
        mesh.position.set(dx, partY + 0.01 - FOOT, dz);
        body.add(mesh);
      }
    });
    body.position.set(x, lying ? FLOOR + 0.05 + y : FOOT + y, z);
    if (lying) {
      body.rotation.order = 'YXZ';
      body.rotation.set(-Math.PI / 2, heading, 0);
      body.scale.setScalar(0.8);
    }
    group.add(body);
    group.add(blob(x, FLOOR + y + 0.004, z, lying ? 0.2 : 0.13));
    const rec = { body, arms, meshes, x, y, z, lying, heading, dead, fall: fall ? { age: 0 } : null, flash: 0 };
    if (fall) poseFall(rec, 0);
    return rec;
  }
  // 小人頭上的記號：忙碌中標「戰」，巡怪正在打的那一隻再加一個紅箭頭（動態效果開著時上下跳）；高度與大小由呼叫端依俯視或第一人稱給
  let battle = null; // 「戰」的共用貼圖與材質
  let battleOwn = [];
  let arrowShape = null;
  const bobbing = { crowd: [], tags: [] };
  const figs = { crowd: [], tags: [] }; // 自己這間房的怪：序號（和 scene.mobs 同一個順序）→ figure() 的紀錄，打鬥動作與閃白用
  const ARROW_RED = '#ff3b30';
  // ---------- 怪物立牌 ----------
  const artSheets = new Map(); // 網址 → { base, state: 'loading'|'ready'|'failed', watchers }：同一個網址只載入一次
  const artCells = new Map(); // 網址|格 → 貼圖：clone 自該網址的貼圖，共用同一份圖（GPU 上也只有一份），只差 repeat／offset；整個繪製器壽命共用，dispose 才釋放
  function rebuildMobs() {
    crowdKey = '';
    if (lastData) buildCrowd(lastData);
    buildTags();
    invalidate();
  }
  function artSheet(url) {
    if (artSheets.has(url)) return artSheets.get(url);
    const sheet = { base: null, state: 'loading', watchers: [] };
    artSheets.set(url, sheet);
    sheet.base = new THREE.TextureLoader().load(url, () => {
      sheet.state = 'ready';
      sheet.watchers.splice(0).forEach(run => run());
      invalidate();
    }, undefined, error => {
      console.warn('[catworld] 3D 地圖的怪物圖載入失敗，改用方塊小人', error);
      sheet.state = 'failed';
      sheet.watchers.length = 0;
      rebuildMobs();
    });
    return sheet;
  }
  function artCell(art, sheet) {
    const key = `${art.url}|${art.col}|${art.row}|${art.cols}|${art.rows}`;
    if (artCells.has(key)) return artCells.get(key);
    const texture = sheet.base.clone();
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.repeat.set(1 / art.cols, 1 / art.rows);
    texture.offset.set(art.col / art.cols, 1 - (art.row + 1) / art.rows);
    const ready = () => { texture.needsUpdate = true; };
    if (sheet.state === 'ready') ready(); else sheet.watchers.push(ready);
    artCells.set(key, texture);
    return texture;
  }
  const LYING_TINT = '#777777'; // 躺下的立牌變暗
  // 材質多一個 uFlash：1 時整張變白（保留透明度的輪廓），SpriteMaterial 的顏色乘不過 1，所以用著色器混白
  function artMaterial(texture, lying) {
    const material = new THREE.SpriteMaterial({ map: texture, color: lying ? LYING_TINT : '#ffffff' });
    material.userData.flash = { value: 0 };
    material.onBeforeCompile = shader => {
      shader.uniforms.uFlash = material.userData.flash;
      shader.fragmentShader = shader.fragmentShader
        .replace('uniform vec3 diffuse;', 'uniform vec3 diffuse;\nuniform float uFlash;')
        .replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\n\tdiffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), uFlash);');
    };
    material.customProgramCacheKey = () => 'mob-flash';
    return material;
  }
  // 怪物立牌：永遠面向鏡頭，腳下有假陰影；圖載入完才顯示（之前不畫，免得出現白方塊）。回和 figure() 一樣的紀錄（多了 sprite、size、top＝頭頂的高度），
  // 圖載入失敗回 null，呼叫端畫方塊小人。y 是墊高（第一人稱後排）
  function mobSprite(art, group, sink, x, z, { size, lying = false, y = 0, dead = false, fall = false }) {
    const sheet = artSheet(art.url);
    if (sheet.state === 'failed') return null;
    const material = artMaterial(artCell(art, sheet), lying && !fall);
    sink.push(material);
    const sprite = new THREE.Sprite(material);
    sprite.scale.setScalar(size);
    sprite.position.set(x, y + FLOOR + size * (lying ? 0.42 : 0.48), z);
    sprite.renderOrder = 1;
    const show = () => { sprite.visible = sheet.state === 'ready'; };
    show();
    if (sheet.state === 'loading') sheet.watchers.push(show);
    material.rotation = lying ? Math.PI / 2 : 0;
    group.add(sprite);
    group.add(blob(x, FLOOR + y + 0.004, z, size * 0.3));
    const rec = { sprite, size, x, y, z, lying, dead, fall: fall ? { age: 0 } : null, flash: 0, top: FLOOR + size * (lying ? 0.8 : 1) };
    if (fall) poseFall(rec, 0);
    return rec;
  }
  function battleSprite(size) {
    if (!battle) {
      const proto = label('戰', '#ffb14a', 1, battleOwn);
      battle = { material: proto.material, ratio: proto.scale.x };
    }
    const sprite = new THREE.Sprite(battle.material);
    sprite.scale.set(size * battle.ratio, size, 1);
    return sprite;
  }
  function arrowMark(group, sink, x, y, z, k) {
    arrowShape ??= new THREE.ConeGeometry(0.5, 1, 4);
    const key = `b|${ARROW_RED}`;
    if (!materials.has(key)) materials.set(key, new THREE.MeshBasicMaterial({ color: ARROW_RED }));
    const mesh = new THREE.Mesh(arrowShape, materials.get(key));
    mesh.scale.set(k, k, k);
    mesh.rotation.x = Math.PI;
    mesh.position.set(x, y, z);
    mesh.userData.bob = { base: y, amp: 0.3 * k };
    group.add(mesh);
    bobbing[sink].push(mesh);
  }
  function bobArrows(seconds) {
    const wave = Math.sin(seconds * 6);
    [...bobbing.crowd, ...bobbing.tags].forEach(mesh => { mesh.position.y = mesh.userData.bob.base + wave * mesh.userData.bob.amp; });
  }
  // ---------- 打鬥動作（全部只在動態效果開著時播，見 frame 與 setMotion） ----------
  const SWING_SEC = 0.8; // 手臂來回一次
  const FLASH_SEC = 0.16;
  const FLOAT_SEC = 1;
  const MAX_FLOATS = 24;
  const FLOAT_GAP = 0.2; // 連擊的數字一個接一個跳出來的間隔（秒）
  const flashMaterial = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  // 死掉的怪倒下：p 從 0（站著）到 1（躺著，跟昏迷一樣的躺法）；立牌轉成橫的並變暗，方塊小人繞腳底往後倒
  const FALL_SEC = 0.4;
  const fallen = new Set(); // 已經倒下（或動態效果關著直接躺下）的 房間#序號：重建小人、換視角不重播，那隻不再死著（下一次房間畫面）就拿掉
  const dimColor = new THREE.Color(LYING_TINT);
  function poseFall(rec, p) {
    if (rec.sprite) {
      rec.sprite.material.rotation = Math.PI / 2 * p;
      rec.sprite.position.y = rec.y + FLOOR + rec.size * (0.48 - 0.06 * p);
      rec.sprite.material.color.set('#ffffff').lerp(dimColor, p);
    } else {
      rec.body.rotation.set(-Math.PI / 2 * p, rec.heading * p, 0);
      rec.body.position.y = FOOT + rec.y + (FLOOR + 0.05 - FOOT) * p;
      rec.body.scale.setScalar(1 - 0.2 * p);
    }
  }
  function deathFall(room, i, info) {
    if (!info.dead) return false;
    const key = `${room}#${i}`;
    const fresh = !fallen.has(key);
    fallen.add(key);
    return fresh && motion;
  }
  // 手臂與身體：active 時兩隻手臂輪流往前揮、身體跟著往前撲一下；收手回到原位
  function poseFigure(rec, t, active) {
    const wave = active ? Math.sin(t * Math.PI * 2 / SWING_SEC) : 0;
    if (rec.sprite) { // 立牌：往前撲、放大一點、左右晃；閃白靠材質的 uFlash；昏迷的躺著不動
      const k = Math.max(0, wave);
      rec.sprite.position.z = rec.z + 0.16 * rec.size * k;
      rec.sprite.scale.setScalar(rec.size * (1 + 0.08 * k));
      rec.sprite.material.rotation = rec.lying ? Math.PI / 2 : 0.14 * wave;
      rec.sprite.material.userData.flash.value = rec.flash > 0 ? 1 : 0;
      return;
    }
    rec.arms[0].rotation.x = -1.4 * Math.max(0, -wave);
    rec.arms[1].rotation.x = -1.4 * Math.max(0, wave);
    rec.body.position.z = rec.z + 0.05 * Math.max(0, wave);
    const white = rec.flash > 0;
    rec.meshes.forEach(mesh => { mesh.material = white ? flashMaterial : mesh.userData.original; });
  }
  // 自己（俯視）：有立牌就播圖集的攻擊格子；方塊小人揮手臂、朝對手轉身
  function poseSelf(t, active, opponent) {
    const wave = active ? Math.sin(t * Math.PI * 2 / SWING_SEC) : 0;
    meArms[0].rotation.x = -1.4 * Math.max(0, -wave);
    meArms[1].rotation.x = -1.4 * Math.max(0, wave);
    meVoxel.rotation.y = active && opponent ? Math.atan2(opponent.x - me.position.x, opponent.z - me.position.z) : 0;
    if (card) {
      const combat = card.info.combat;
      showCardCol(active && combat ? combat.from + Math.floor(t * 1000 / (combat.ms / combat.count)) % combat.count : card.info.col);
    }
  }
  function animateFight(t, dt) {
    const combat = lastData?.combat ?? null;
    const moving = combat ? combat.index : -1;
    [figs.crowd, figs.tags].forEach(list => list.forEach((rec, i) => {
      if (!rec) return;
      rec.flash = Math.max(0, rec.flash - dt);
      if (rec.fall) {
        rec.fall.age += dt;
        const p = Math.min(1, rec.fall.age / FALL_SEC);
        poseFall(rec, p);
        if (p >= 1) rec.fall = null;
        if (rec.fall) return;
      }
      poseFigure(rec, t, i === moving && !rec.lying);
    }));
    poseSelf(t, Boolean(combat) && mode === 'over', figs.crowd[moving]);
    poseWeapon(t, Boolean(combat) && mode === 'first');
    shake = Math.max(0, shake - dt);
    floats = floats.filter(item => {
      item.age += dt;
      item.sprite.visible = item.age >= 0;
      const k = Math.max(0, item.age) / FLOAT_SEC;
      if (k >= 1) { dropFloat(item); return false; }
      item.sprite.position.y = item.y + item.rise * Math.sqrt(k);
      item.sprite.material.opacity = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
      return true;
    });
  }
  // 動態效果關掉：所有打鬥動作回到靜止的樣子
  function settleFight() {
    [figs.crowd, figs.tags].forEach(list => list.forEach(rec => {
      if (!rec) return;
      if (rec.fall) { poseFall(rec, 1); rec.fall = null; }
      rec.flash = 0;
      poseFigure(rec, 0, false);
    }));
    poseSelf(0, false, null);
    poseWeapon(0, false);
    shake = 0;
    floats.forEach(dropFloat);
    floats = [];
    specials.forEach(dropSpecial);
    specials = [];
  }

  // 第一人稱右下角的方塊武器（掛在相機上）：依主要武器畫，攻擊時揮一下
  const rig = new THREE.Group();
  const REST = { x: 0.3, y: -0.4, z: -0.62 };
  rig.position.set(REST.x, REST.y, REST.z);
  rig.visible = false;
  camera.add(rig);
  scene.add(camera);
  let weaponName = null;
  let weaponOwn = [];
  let rigPose = { lean: 0.3, pitch: -0.3, jab: 0, lift: 0 }; // jab＝往前戳的程度（不是大幅揮）、lift＝整把往上抬（短的拳套、暗器、空手不然會掉出畫面）
  function buildWeapon(name) {
    weaponName = name;
    [...rig.children].forEach(child => rig.remove(child));
    weaponOwn.forEach(item => item.dispose());
    weaponOwn = [];
    const piece = (w, h, d, color, x, y, z, rotZ = 0) => {
      const mesh = new THREE.Mesh(crowdGeometry(w, h, d), material(color));
      mesh.position.set(x, y, z);
      mesh.rotation.z = rotZ;
      rig.add(mesh);
      return mesh;
    };
    const SKIN = '#f0c27b', WOOD = '#6e4724', STEEL = '#dfe6ee', GOLD = '#d4af37';
    rigPose = { lean: 0.3, pitch: -0.3, jab: 0, lift: 0 };
    if (name === '劍') {
      piece(0.035, 0.14, 0.035, WOOD, 0, 0, 0); piece(0.15, 0.03, 0.055, GOLD, 0, 0.09, 0);
      piece(0.055, 0.46, 0.014, STEEL, 0, 0.34, 0); piece(0.035, 0.06, 0.014, STEEL, 0, 0.6, 0);
    } else if (name === '刀') {
      piece(0.035, 0.14, 0.035, WOOD, 0, 0, 0); piece(0.09, 0.025, 0.06, '#8a6a2a', 0, 0.09, 0);
      piece(0.075, 0.38, 0.014, '#cfd6de', 0, 0.3, 0); piece(0.014, 0.38, 0.035, '#98a2ad', -0.034, 0.3, 0); piece(0.05, 0.07, 0.014, '#cfd6de', 0.012, 0.54, 0);
    } else if (name === '杖') {
      piece(0.04, 1.1, 0.04, '#8a5a2b', 0, 0.3, 0); piece(0.05, 0.04, 0.05, '#4a321d', 0, 0.2, 0); piece(0.05, 0.04, 0.05, '#4a321d', 0, 0.55, 0);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.16, 4), material(STEEL));
      weaponOwn.push(tip.geometry);
      tip.position.set(0, 0.93, 0);
      rig.add(tip);
      rigPose = { lean: 0.22, pitch: -0.2, jab: 0.1, lift: 0 };
    } else if (name === '鞭') {
      piece(0.04, 0.16, 0.04, '#3b2a1a', 0, 0, 0);
      for (let i = 0; i < 7; i += 1) piece(0.022, 0.1, 0.022, '#8a5a2b', 0.07 * Math.sin(i * 0.8), 0.14 + 0.08 * i, 0.03 * Math.cos(i * 0.8), -0.5 * Math.cos(i * 0.8));
    } else if (name === '拳套') {
      [-0.09, 0.09].forEach(x => { piece(0.105, 0.105, 0.13, '#c0392b', x, 0.02, 0); piece(0.115, 0.04, 0.115, '#f4f4f4', x, -0.05, 0.02); });
      rigPose = { lean: 0, pitch: 0, jab: 0.3, lift: 0.26 };
    } else if (name === '暗器') {
      piece(0.07, 0.07, 0.07, SKIN, 0, 0, 0);
      [-0.5, 0, 0.5].forEach(angle => piece(0.025, 0.13, 0.014, STEEL, 0.09 * Math.sin(angle), 0.13 + 0.03 * Math.cos(angle), 0, -angle));
      rigPose = { lean: 0.2, pitch: -0.2, jab: 0.2, lift: 0.22 };
    } else {
      piece(0.09, 0.09, 0.12, SKIN, 0, 0.02, 0); // 沒設主要武器：空手
      rigPose = { lean: 0, pitch: 0, jab: 0.22, lift: 0.26 };
    }
    poseWeapon(0, false);
  }
  // 攻擊時揮一下：每 0.9 秒一次，很快揮出去、慢慢收回來；收手就是放鬆的姿勢
  function poseWeapon(t, active) {
    const phase = active ? (t % 0.9) / 0.9 : 1;
    const s = phase < 0.25 ? phase / 0.25 : Math.max(0, 1 - (phase - 0.25) / 0.45);
    rig.rotation.set(rigPose.pitch - 0.5 * s * (rigPose.jab ? 0.4 : 1), 0, rigPose.lean + 0.9 * s * (rigPose.jab ? 0.3 : 1));
    rig.position.set(REST.x - 0.08 * s, REST.y + rigPose.lift + 0.05 * s, REST.z - (0.12 + rigPose.jab) * s);
  }

  // 傷害數字：打出去的在對手頭上（世界座標，跟著畫面不動）、被打的在畫面下方（掛在相機上），往上飄、淡掉
  let floats = [];
  let shake = 0; // 被打時第一人稱畫面晃動的剩餘秒數
  const floatLayer = new THREE.Group();
  scene.add(floatLayer);
  const hud = new THREE.Group();
  camera.add(hud);
  function dropFloat(item) {
    item.parent.remove(item.sprite);
    item.sink.forEach(thing => thing.dispose());
  }
  // 同一個位置（anchor）還沒跳完的數字後面排隊，一個接一個隔 FLOAT_GAP 秒跳出來、左右交錯：連擊一次印出好幾段傷害，同時跳會疊成一串
  function spawnFloat(text, color, parent, size, x, y, z, rise, anchor) {
    const queued = floats.filter(item => item.anchor === anchor && item.age < FLOAT_GAP);
    const age = queued.length ? Math.min(...queued.map(item => item.age)) - FLOAT_GAP : 0;
    x += (queued.length % 2 ? 1 : -1) * Math.min(queued.length, 1) * size * 0.5;
    const sink = [];
    const sprite = label(text, color, size, sink);
    sprite.material.depthTest = false;
    sprite.material.fog = false;
    sprite.renderOrder = 10;
    sprite.position.set(x, y, z);
    parent.add(sprite);
    sprite.visible = age >= 0;
    floats.push({ sprite, sink, parent, age, y, rise, anchor });
    while (floats.length > MAX_FLOATS) { dropFloat(floats[0]); floats.shift(); }
  }
  // 傷害事件：side 'out' 是你打出去的（index＝被打的怪在 scene.mobs 的序號，-1 不畫），'in' 是你被打的
  function hit({ side, amount, index }) {
    if (!motion || !visible || !lastData) return;
    const text = String(amount);
    if (side === 'out') {
      const rec = (mode === 'first' ? figs.tags : figs.crowd)[index];
      if (!rec) return;
      if (!rec.dead) rec.flash = FLASH_SEC;
      const spot = new THREE.Vector3(rec.x, mode === 'first' ? 0.66 : 0.78, rec.z);
      if (mode === 'first' && tags) { tags.updateMatrixWorld(true); tags.localToWorld(spot); }
      spawnFloat(text, '#ffe14a', floatLayer, mode === 'first' ? 0.07 : 0.3, spot.x, spot.y, spot.z, mode === 'first' ? 0.24 : 0.9, `out:${index}`);
    } else {
      const half = Math.tan(camera.fov * Math.PI / 360);
      spawnFloat(text, '#ff4d4d', hud, 0.13 * half, 0, -0.62 * half, -1, 0.34 * half, 'in');
      if (mode === 'first') shake = 0.3;
    }
    invalidate();
  }

  // 特攻特效：放招時在正在打的那隻身上播 SPECIAL_SEC 秒的三道交叉刀光加一圈往外擴的光爆，面向鏡頭；位置在觸發時換成世界座標，之後不跟著小人重建。動態效果關著不播
  const SPECIAL_SEC = 0.5;
  let specials = []; // { group, age, own, slashes, ring, core }
  const specialMaterial = (color, own) => {
    const item = new THREE.MeshBasicMaterial({ color, transparent: true, depthTest: false, depthWrite: false, fog: false, side: THREE.DoubleSide });
    own.push(item);
    return item;
  };
  function dropSpecial(fx) {
    fx.group.removeFromParent();
    fx.own.forEach(item => item.dispose());
  }
  function special({ index }) {
    if (!motion || !visible || !lastData) return;
    const first = mode === 'first';
    const rec = (first ? figs.tags : figs.crowd)[index];
    if (!rec) return;
    // 畫在身體中間：立牌用它的中心高度，方塊小人用軀幹的高度
    const spot = new THREE.Vector3(rec.x, rec.sprite ? rec.sprite.position.y : (rec.y ?? 0) + (first ? 0.4 : 0.45), rec.z);
    if (first && tags) { tags.updateMatrixWorld(true); tags.localToWorld(spot); }
    const own = [];
    const group = new THREE.Group();
    group.position.copy(spot);
    const place = (geometry, material, order) => {
      own.push(geometry);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.renderOrder = order;
      group.add(mesh);
      return mesh;
    };
    const unit = first ? 0.3 : 0.9;
    const slashes = [-0.6, 0.35, 0.95].map((angle, i) => {
      const mesh = place(new THREE.PlaneGeometry(unit * 2.2, unit * 0.14), specialMaterial(i === 1 ? '#ffffff' : '#bfe8ff', own), 11);
      mesh.rotation.z = angle;
      mesh.position.set((i - 1) * unit * 0.18, (1 - i) * unit * 0.1, 0);
      return mesh;
    });
    const ring = place(new THREE.RingGeometry(0.8, 1, 24), specialMaterial('#ffe9a8', own), 12);
    const core = place(new THREE.CircleGeometry(0.5, 16), specialMaterial('#ffffff', own), 12);
    scene.add(group);
    specials.push({ group, age: 0, own, slashes, ring, core, unit });
    invalidate();
  }
  function animateSpecials(dt) {
    specials = specials.filter(fx => {
      fx.age += dt;
      const k = fx.age / SPECIAL_SEC;
      if (k >= 1) { dropSpecial(fx); return false; }
      fx.group.quaternion.copy(camera.quaternion);
      fx.slashes.forEach((mesh, i) => {
        const local = Math.min(1, Math.max(0, (k - i * 0.12) / 0.4)); // 三道依序劈下：先從長度 0 劈到全長，再淡出
        mesh.scale.set(Math.max(0.001, local), 1, 1);
        mesh.material.opacity = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
      });
      fx.ring.scale.setScalar(fx.unit * (0.3 + 1.5 * k));
      fx.ring.material.opacity = 1 - k;
      fx.core.scale.setScalar(fx.unit * 0.7 * Math.sin(Math.PI * Math.min(1, k * 1.6)));
      fx.core.material.opacity = 0.9 * (1 - k);
      return true;
    });
  }

  // 撿屍效果：遊戲印出「你從…屍體身上搜出<東西>。」時，那個東西的名字（錢是金色、其他白色）從倒下那隻身上往上飄，畫法與傷害數字同一條路（spawnFloat）；index 是 -1 就在自己腳邊
  // （俯視在自己那格，第一人稱在面前偏下）。連續幾行在同一處排隊一個接一個飄。位置在觸發時換成世界座標，之後不跟著小人重建。動態效果關著不播
  function loot({ index, item, money }) {
    if (!motion || !visible || !lastData?.self || !item) return;
    const first = mode === 'first';
    const rec = index >= 0 ? (first ? figs.tags : figs.crowd)[index] : null;
    const spot = new THREE.Vector3();
    if (rec) spot.set(rec.x, first ? 0.2 : 0.4, rec.z);
    else if (first) spot.set(me.position.x - Math.sin(yaw) * 0.7, 0.2, me.position.z - Math.cos(yaw) * 0.7);
    else spot.set(me.position.x, 0.4, me.position.z);
    if (rec && first && tags) { tags.updateMatrixWorld(true); tags.localToWorld(spot); }
    spawnFloat(String(item), money ? '#ffd34d' : '#ffffff', floatLayer, first ? 0.06 : 0.26, spot.x, spot.y, spot.z, first ? 0.24 : 0.9, `loot:${index}`);
    invalidate();
  }

  // 商人的貨品卷軸：遊戲印出 list 的商品清單時彈出，SHOP_SEC 秒後消失。同格剛好一個 NPC 就在他頭上，不然第一人稱在面前、俯視在自己那格上面；
  // 位置在彈出時換成世界座標掛在場景上（面前那組小人每次 update 都重建），換房間就收掉。動態效果開著時彈出放大、上下晃，關著靜靜擺著
  const SHOP_SEC = 5;
  let shopIcon = null; // { group, age, base, size, timer }
  function dropShop() {
    if (!shopIcon) return;
    scene.remove(shopIcon.group);
    win.clearTimeout(shopIcon.timer);
    shopIcon = null;
    invalidate();
  }
  function shopPop() {
    const room = lastData?.self ? rooms[lastData.self] : null;
    if (!visible || !room) return;
    dropShop();
    const group = new THREE.Group();
    const part = (w, h, d, color, y, z = 0) => {
      const mesh = new THREE.Mesh(crowdGeometry(w, h, d), material(color));
      mesh.position.set(0, y, z);
      group.add(mesh);
    };
    part(0.16, 0.12, 0.012, '#e8d3a2', 0); // 紙
    part(0.19, 0.026, 0.026, '#6b4423', 0.066); // 上下的軸
    part(0.19, 0.026, 0.026, '#6b4423', -0.066);
    [0.03, 0, -0.03].forEach(y => part(0.11, 0.008, 0.004, '#8a6a3a', y, 0.008)); // 字
    const first = mode === 'first';
    const size = first ? 1 : 4; // 俯視的鏡頭遠，放大才看得到
    const list = first ? figs.tags : figs.crowd;
    const rec = (lastData.mobs?.[room.key] ?? []).length === 1 ? list[0] : null;
    const spot = new THREE.Vector3();
    if (rec) {
      spot.set(rec.x, first ? 0.66 : 1.2, rec.z);
      if (first && tags) { tags.updateMatrixWorld(true); tags.localToWorld(spot); }
    } else if (first) {
      spot.set(me.position.x - Math.sin(yaw) * 0.7, 0.62, me.position.z - Math.cos(yaw) * 0.7);
    } else {
      spot.set(room.x, 1.35, room.z);
    }
    group.position.copy(spot);
    group.rotation.y = first ? yaw : 0;
    group.scale.setScalar(motion ? 0.01 : size);
    scene.add(group);
    shopIcon = { group, age: 0, base: spot.y, size, timer: win.setTimeout(dropShop, SHOP_SEC * 1000) };
    invalidate();
  }
  function animateShop(dt) {
    if (!shopIcon) return;
    const item = shopIcon;
    item.age += dt;
    const k = Math.min(1, item.age / 0.3);
    const pop = k < 1 ? 1 + 0.25 * Math.sin(k * Math.PI) : 1; // 彈出時先放大一點再回來
    item.group.scale.setScalar(item.size * Math.max(0.01, k) * pop);
    item.group.position.y = item.base + Math.sin(item.age * 3) * 0.02 * item.size;
    item.group.rotation.z = Math.sin(item.age * 2.2) * 0.08;
  }

  function markFigure(group, sink, x, z, { battleY, battleSize, arrowY, arrowSize }, info) {
    if (info.state === '忙碌中') {
      const fight = battleSprite(battleSize);
      fight.position.set(x, battleY, z);
      group.add(fight);
    }
    if (info.target) arrowMark(group, sink, x, arrowY, z, arrowSize);
  }
  // 俯視的怪物立牌站位（相對房間中心）：左右兩側各兩排，一左一右輪流，不擋在自己（鏡頭那一側）前面
  const SIDE_SLOTS = [[-0.42, 0.12], [0.42, 0.12], [-0.42, 0.4], [0.42, 0.4], [-0.68, 0], [0.68, 0], [-0.68, 0.28], [0.68, 0.28]];
  function buildCrowd(data) {
    disposeCrowd();
    crowd = new THREE.Group();
    const byKey = Object.fromEntries(data.rooms.map(room => [room.key, room]));
    const front = mode === 'first' ? data.self : null; // 第一人稱時自己這格的小人改排在面前（見 buildTags）
    // 怪最多畫 8 隻（方塊小人 2 排 ×4 列，前排的躺下頭朝北、後排朝南；立牌排在自己左右兩側，見 SIDE_SLOTS），超過標「×總數」；玩家小人站右下
    Object.entries(data.mobs ?? {}).forEach(([key, names]) => {
      const room = key === front ? null : byKey[key];
      if (!room) return;
      const wide = (data.mobArt?.[key] ?? []).some(Boolean); // 立牌比方塊小人寬，站位拉開才不會疊成一團
      names.slice(0, MAX_MOBS).forEach((name, i) => {
        const info = data.mobStates?.[key]?.[i] ?? {};
        const row = Math.floor(i / 4);
        const x = wide ? room.x + SIDE_SLOTS[i][0] : room.x - 0.3 + (i % 4) * 0.2;
        const z = wide ? room.z + SIDE_SLOTS[i][1] : room.z - 0.2 + row * 0.25;
        const dead = Boolean(info.dead);
        const lying = info.state === KNOCKED_OUT || dead;
        const fall = deathFall(key, i, info);
        const art = data.mobArt?.[key]?.[i] ?? null;
        const rec = (art && mobSprite(art, crowd, crowdOwn, x, z, { size: ART_OVER, lying, dead, fall })) || figure(x, z, MOB_CLOTHES[hashOf(name) % MOB_CLOTHES.length], '#f0c27b', crowd, { lying, dead, fall, heading: row ? Math.PI : 0 });
        if (key === data.self) figs.crowd[i] = rec;
        const head = rec.top ?? (lying ? 0.35 : 0.72);
        markFigure(crowd, 'crowd', x, z, { battleY: rec.sprite ? head - 0.08 : 0.52, battleSize: 0.16, arrowY: rec.sprite ? head + 0.12 : head, arrowSize: 0.2 }, lying ? { target: info.target } : info);
      });
      if (names.length > MAX_MOBS) {
        const count = label(`×${names.length}`, '#ffb347', 0.22, crowdOwn);
        if (wide) count.position.set(room.x, 0.5, room.z + 0.55); else count.position.set(room.x - 0.3, 0.6, room.z + 0.34);
        crowd.add(count);
      }
    });
    Object.entries(data.players ?? {}).forEach(([key, ids]) => {
      const room = key === front ? null : byKey[key];
      if (!room || !ids.length) return;
      const arts = data.playerArt?.[key] ?? []; // 每個玩家的立牌圖（和 ids 同順序）；完全沒有圖時維持整間房一個方塊小人
      if (arts.some(Boolean)) {
        // 玩家站房間前緣（靠鏡頭那一側）一排，每個人各自一張立牌（圖載入失敗的那個畫方塊小人）
        const shown = Math.min(ids.length, MAX_PLAYER_ART);
        ids.slice(0, shown).forEach((id, i) => {
          const x = room.x + (i - (shown - 1) / 2) * 0.34;
          const z = room.z + 0.44;
          (arts[i] && mobSprite(arts[i], crowd, crowdOwn, x, z, { size: ART_OVER })) || figure(x, z, PLAYER_CLOTHES[hashOf(id) % PLAYER_CLOTHES.length], '#f0d2b0');
        });
        if (ids.length > shown) {
          const count = label(`×${ids.length}`, '#9ecbff', 0.22, crowdOwn);
          count.position.set(room.x, FLOOR + ART_OVER + 0.12, room.z + 0.44);
          crowd.add(count);
        }
        return;
      }
      figure(room.x + 0.26, room.z + 0.34, PLAYER_CLOTHES[hashOf(ids.join(',')) % PLAYER_CLOTHES.length], '#f0d2b0');
      if (ids.length > 1) {
        const count = label(`×${ids.length}`, '#9ecbff', 0.22, crowdOwn);
        count.position.set(room.x + 0.26, 0.58, room.z + 0.34);
        crowd.add(count);
      }
    });
    const glow = new THREE.MeshBasicMaterial({ color: '#ffb347' }); // 目標房間不受光影響，一直是亮的
    crowdOwn.push(glow);
    (data.targets ?? []).forEach(key => {
      const room = byKey[key];
      if (!room) return;
      const slab = new THREE.Mesh(crowdGeometry(1.06, 0.05, 1.06), glow);
      slab.position.set(room.x, 0.03, room.z);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.34, 4), glow);
      crowdOwn.push(cone.geometry);
      cone.rotation.x = Math.PI;
      cone.position.set(room.x, 1.45, room.z);
      crowd.add(slab, cone);
    });
    const trail = new THREE.MeshBasicMaterial({ color: '#4ad1ff' });
    crowdOwn.push(trail);
    (data.route ?? []).forEach(key => {
      const room = byKey[key];
      if (!room) return;
      const slab = new THREE.Mesh(crowdGeometry(0.98, 0.04, 0.98), trail);
      slab.position.set(room.x, 0.025, room.z);
      crowd.add(slab);
    });
    scene.add(crowd);
  }

  // ---------- 血條 ----------
  // 條是三張面向鏡頭的 Sprite（底、留白、血），左邊對齊、用 scale 的長度表示血量；不看深度，不會被立牌蓋住。
  // 血減少時血那段立刻到位，被扣掉的那段（ghost，淡色）HP_CATCH_SEC 內縮到新長度；動態效果關掉時直接跳
  const HP_CATCH_SEC = 0.6;
  const hpColor = (pct, gray) => (gray ? '#8a8f98' : pct > 50 ? '#3ddc84' : pct >= 20 ? '#ffd23f' : '#ff4d4d');
  function makeBar(width, height) {
    const group = new THREE.Group();
    const own = [];
    const part = (color, opacity, order) => {
      const spriteMaterial = new THREE.SpriteMaterial({ color, opacity, transparent: true, depthTest: false, depthWrite: false, fog: false });
      const sprite = new THREE.Sprite(spriteMaterial);
      sprite.center.set(0, 0.5);
      sprite.renderOrder = order;
      group.add(sprite);
      own.push(spriteMaterial);
      return sprite;
    };
    const pad = height * 0.3;
    const back = part('#141414', 0.78, 20);
    back.scale.set(width + 2 * pad, height + 2 * pad, 1);
    back.position.x = -width / 2 - pad;
    const bar = { group, width, height, own, back, ghost: part('#ffffff', 0.65, 21), fill: part('#3ddc84', 1, 22), pct: 0, shown: 0, from: 0, t: 1 };
    bar.ghost.position.x = bar.fill.position.x = -width / 2;
    group.visible = false;
    return bar;
  }
  function drawBar(bar, gray) {
    bar.fill.scale.set(Math.max(1e-4, bar.width * bar.pct / 100), bar.height, 1);
    bar.fill.material.color.set(hpColor(bar.pct, gray));
    bar.ghost.scale.set(Math.max(1e-4, bar.width * bar.shown / 100), bar.height, 1);
  }
  // pct＝新的血量（0～100）；fresh 為 true（第一次、換了一隻）或動態效果關掉、血變多時直接跳
  function setBar(bar, pct, { fresh = false, gray = false } = {}) {
    const next = Math.min(100, Math.max(0, pct));
    if (fresh || !motion || next >= bar.pct) { bar.shown = next; bar.t = 1; } else { bar.from = Math.max(bar.shown, bar.pct); bar.shown = bar.from; bar.t = 0; }
    bar.pct = next;
    drawBar(bar, gray);
  }
  function tickBar(bar, dt, gray) {
    if (bar.t < 1) {
      bar.t = Math.min(1, bar.t + dt / HP_CATCH_SEC);
      bar.shown = bar.from + (bar.pct - bar.from) * bar.t;
    }
    drawBar(bar, gray);
  }
  const disposeBar = bar => { bar.group.removeFromParent(); bar.own.forEach(item => item.dispose()); };

  // 正在打的那隻怪（UI 用 setMobHealth 給序號與血量）：俯視在立牌（方塊小人）頭上，第一人稱在面前那一組的頭上；昏迷是灰色，那隻不見了就不畫
  const mobBar = makeBar(0.4, 0.05);
  const mobBarFirst = makeBar(0.2, 0.018);
  let mobHp = null; // { index, pct }
  const mobLying = () => { const info = lastData?.mobStates?.[lastData.self]?.[mobHp.index]; return info?.state === KNOCKED_OUT || Boolean(info?.dead); };
  function placeMobBar() {
    const first = mode === 'first';
    const bar = first ? mobBarFirst : mobBar;
    (first ? mobBar : mobBarFirst).group.visible = false;
    const rec = mobHp && lastData ? (first ? figs.tags : figs.crowd)[mobHp.index] : null;
    if (!rec) { bar.group.visible = false; return; }
    const parent = first ? tags : crowd;
    if (!parent) { bar.group.visible = false; return; }
    const head = rec.top ?? (rec.lying ? 0.35 : first ? 0.5 : 0.72);
    bar.group.position.set(rec.x, rec.y + head + (first ? -0.06 : 0.3), rec.z);
    if (bar.group.parent !== parent) parent.add(bar.group);
    bar.group.visible = true;
    drawBar(bar, mobLying());
  }
  function setMobHealth(value) {
    if (!value) { mobHp = null; placeMobBar(); invalidate(); return; }
    const fresh = !mobHp || mobHp.index !== value.index;
    mobHp = { index: value.index, pct: value.pct };
    [mobBar, mobBarFirst].forEach(bar => setBar(bar, value.pct, { fresh, gray: mobLying() }));
    placeMobBar();
    invalidate();
  }

  // 自己的氣（selfHealth() 回 0～100 或 NaN＝不畫）：俯視只在打鬥中畫在自己頭上，第一人稱是畫面下方正中間一條長的（HTML，ghost 用 CSS 轉場縮）；每一幀與每半秒讀一次
  const selfBar = makeBar(0.7, 0.07);
  selfBar.group.visible = false;
  const selfHud = doc.createElement('div');
  selfHud.setAttribute('data-catworld-map3d-hp', '');
  selfHud.style.cssText = 'position:absolute;left:50%;bottom:18px;width:min(60%,420px);height:12px;transform:translateX(-50%);background:rgba(20,20,20,.78);border:1px solid rgba(255,255,255,.4);border-radius:3px;overflow:hidden;pointer-events:none;display:none';
  const hudGhost = doc.createElement('div');
  const hudFill = doc.createElement('div');
  hudGhost.style.cssText = hudFill.style.cssText = 'position:absolute;left:0;top:0;bottom:0;width:0';
  hudGhost.style.background = 'rgba(255,255,255,.65)';
  selfHud.append(hudGhost, hudFill);
  container.append(selfHud);
  let selfPct = NaN;
  function showSelfBar() {
    const ok = Number.isFinite(selfPct);
    selfHud.style.display = ok && mode === 'first' ? 'block' : 'none';
    selfBar.group.visible = ok && mode === 'over' && me.visible && Boolean(lastData?.combat);
    if (!selfBar.group.visible) return;
    selfBar.group.position.set(me.position.x, card ? 1.5 : 0.9, me.position.z);
    if (selfBar.group.parent !== scene) scene.add(selfBar.group);
    drawBar(selfBar, false);
  }
  function pollSelf() {
    if (!visible) return;
    const next = Number(options.selfHealth?.());
    const value = Number.isFinite(next) ? Math.min(100, Math.max(0, next)) : NaN;
    if (Object.is(value, selfPct)) return;
    const fresh = !Number.isFinite(selfPct);
    selfPct = value;
    if (Number.isFinite(value)) {
      setBar(selfBar, value, { fresh });
      hudGhost.style.transition = motion && !fresh ? `width ${HP_CATCH_SEC}s ease-out` : 'none';
      hudGhost.style.width = `${value}%`;
      hudFill.style.width = `${value}%`;
      hudFill.style.background = hpColor(value, false);
    }
    showSelfBar();
    invalidate();
  }
  const hpTimer = win.setInterval(pollSelf, 500);
  // 每一幀：留白往新長度縮、自己的條跟著小人走
  function animateBars(dt) {
    if (mobHp && mobBar.group.visible) tickBar(mobBar, dt, mobLying());
    if (mobHp && mobBarFirst.group.visible) tickBar(mobBarFirst, dt, mobLying());
    tickBar(selfBar, dt, false);
  }

  // ---------- 狀態與視角 ----------
  let layoutKey = '';
  let motion = true; // 動態效果（樹搖、雲飄）：設定頁「3D 地圖動態效果」，關掉就完全靜止
  let crowdKey = '';
  let rooms = {};
  let visible = false;
  let dirty = true;
  let raf = 0;
  let last = 0;
  let sizeRetried = false;
  let size = { width: 0, height: 0 };
  let mode = 'over';
  let yaw = yawOf('s'); // 第一人稱現在朝的方向
  let turning = null; // { from, to, t }：轉向的短動畫
  let lastData = null;
  let clock = 0; // 動態效果開著時每張更新的時間（秒），第一人稱的晃動用
  let tween = null; // { from, to, t }：小人走到新房間的短動畫
  const pan = new THREE.Vector3();
  const orbit = { theta: Math.atan2(8, 12), phi: Math.acos(14 / Math.hypot(8, 14, 12)), radius: Math.hypot(8, 14, 12) };
  const target = new THREE.Vector3();

  function placeCamera() {
    if (mode === 'first') {
      const bob = tween ? Math.sin(tween.t * Math.PI * 2) * 0.015 : 0;
      camera.position.set(me.position.x, EYE + bob, me.position.z);
      camera.rotation.set(-0.06, yaw, 0, 'YXZ');
      if (shake > 0) {
        const k = shake / 0.3;
        camera.position.x += Math.sin(clock * 70) * 0.012 * k;
        camera.position.y += Math.cos(clock * 55) * 0.01 * k;
        camera.rotation.z = Math.sin(clock * 60) * 0.015 * k;
      }
      if (tags) tags.position.set(me.position.x, 0, me.position.z);
      sky.position.copy(camera.position);
      rain.position.set(me.position.x, 0, me.position.z);
      snow.position.copy(rain.position);
      return;
    }
    target.copy(me.position).add(pan);
    const s = Math.sin(orbit.phi);
    camera.position.set(target.x + orbit.radius * s * Math.sin(orbit.theta), target.y + orbit.radius * Math.cos(orbit.phi), target.z + orbit.radius * s * Math.cos(orbit.theta));
    camera.lookAt(target);
    sky.position.copy(camera.position);
    rain.position.set(target.x, 0, target.z);
    snow.position.copy(rain.position);
  }

  function resize() {
    const width = container.clientWidth, height = container.clientHeight;
    if (!width || !height) return false;
    if (width !== size.width || height !== size.height) {
      size = { width, height };
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }
    return true;
  }

  const invalidate = () => {
    dirty = true;
    if (visible && !raf) raf = win.requestAnimationFrame(frame);
  };

  function frame(now) {
    raf = 0;
    if (!visible) return;
    if (now - last < FRAME_MS - 1) { raf = win.requestAnimationFrame(frame); return; }
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    // 容器還是 0×0（剛從 display:none 出來）：等 100 毫秒再試一次，還是 0×0 就放棄，下一次 update 或顯示時再畫
    if (!resize()) {
      if (!sizeRetried) { sizeRetried = true; win.setTimeout(invalidate, 100); }
      return;
    }
    sizeRetried = false;
    if (tween) {
      tween.t = Math.min(1, tween.t + dt / (mode === 'first' ? 0.45 : MOVE_SEC));
      const k = tween.t < 0.5 ? 2 * tween.t * tween.t : 1 - (-2 * tween.t + 2) ** 2 / 2;
      me.position.lerpVectors(tween.from, tween.to, k);
      if (tween.t === 1) tween = null;
      dirty = true;
    }
    if (turning) {
      turning.t = Math.min(1, turning.t + dt / TURN_SEC);
      yaw = turning.from + (turning.to - turning.from) * turning.t;
      if (turning.t === 1) turning = null;
      dirty = true;
    }
    // 動態效果開著就一直畫（每秒最多 30 張）：樹搖靠時間、雲在第一人稱時才飄；關掉時時間固定在 0，閒置就不再排下一張
    if (motion) {
      timeUniform.value = now / 1000;
      clock = now / 1000;
      bobArrows(now / 1000);
      riseSteam(dt);
      animateFight(now / 1000, dt);
      animateSpecials(dt);
      animateShop(dt);
      animateBars(dt);
      animateWeather(dt);
      if (mode === 'first') {
        clouds.children.forEach(cloud => {
          cloud.position.x += cloud.userData.speed * dt;
          if (cloud.position.x > 45) cloud.position.x -= 90;
        });
        clouds.position.set(me.position.x, 0, me.position.z);
      }
      dirty = true;
    }
    pollSelf();
    if (dirty) {
      dirty = false;
      showSelfBar();
      placeCamera();
      renderer.render(scene, camera);
    }
    if (tween || turning || motion) raf = win.requestAnimationFrame(frame);
  }

  // 第一人稱那一組（自己這格的小人與名字）
  let tags = null;
  let tagsOwn = [];
  let frontRoom = null; // 這一組排好時所在的房間與當時的面向：換房間或切回第一人稱才重排，轉向時小人站著不動
  let frontYaw = 0;
  // 第一人稱：自己這格的怪與玩家排在走進來時面向的前方（CatworldMap3d.frontSlots），名字浮在頭上；整組跟著人走（placeCamera），不跟著轉
  function buildTags() {
    if (tags) { scene.remove(tags); tagsOwn.forEach(item => item.dispose()); tagsOwn = []; bobbing.tags = []; figs.tags = []; steamFront = []; tags = null; }
    const room = lastData?.self ? rooms[lastData.self] : null;
    if (mode !== 'first' || !room) { frontRoom = null; return; }
    if (room.key !== frontRoom) { frontRoom = room.key; frontYaw = turning ? turning.to : yaw; } // 走到相鄰的房間時 UI 先轉向再更新，用轉完的方向
    tags = new THREE.Group();
    const names = lastData.mobs?.[room.key] ?? [];
    const people = names.slice(0, MAX_MOBS).map((name, i) => {
      const info = lastData.mobStates?.[room.key]?.[i] ?? {};
      return { text: name.replace(/\(.*\)$/, ''), color: info.target ? ARROW_RED : '#ffb347', body: MOB_CLOTHES[hashOf(name) % MOB_CLOTHES.length], head: '#f0c27b', info, art: lastData.mobArt?.[room.key]?.[i] ?? null };
    });
    const ids = lastData.players?.[room.key] ?? [];
    const playerArts = lastData.playerArt?.[room.key] ?? []; // 每個玩家的立牌圖；完全沒有圖時維持整間房一個「玩家」小人
    if (ids.length && playerArts.some(Boolean)) {
      const shown = Math.min(ids.length, MAX_PLAYER_ART);
      ids.slice(0, shown).forEach((id, j) => people.push({ text: j === shown - 1 && ids.length > shown ? `玩家 ×${ids.length}` : '玩家', color: '#9ecbff', body: PLAYER_CLOTHES[hashOf(id) % PLAYER_CLOTHES.length], head: '#f0d2b0', info: {}, art: playerArts[j] ?? null }));
    } else if (ids.length) people.push({ text: ids.length > 1 ? `玩家 ×${ids.length}` : '玩家', color: '#9ecbff', body: PLAYER_CLOTHES[hashOf(ids.join(',')) % PLAYER_CLOTHES.length], head: '#f0d2b0', info: {}, art: null });
    const slots = globalThis.CatworldMap3d.frontSlots(people.length);
    const soaked = springKeys.has(room.key); // 溫泉：面前那一組泡在水裡（昏迷躺著的浮在水面，不往下沉）
    slots.forEach(({ x, z, y: rowY }, i) => {
      const { info } = people[i];
      const dead = Boolean(info.dead);
      const lying = info.state === KNOCKED_OUT || dead;
      const fall = deathFall(room.key, i, info);
      const y = soaked && !lying ? rowY - SOAK_SINK : rowY;
      const { art } = people[i];
      const rec = (art && mobSprite(art, tags, tagsOwn, x, z, { size: ART_FIRST, lying, y, dead, fall })) || figure(x, z, people[i].body, people[i].head, tags, { lying, y, dead, fall });
      if (i < Math.min(names.length, MAX_MOBS)) figs.tags[i] = rec; // 後面接的是玩家小人，不是怪
      // 名字浮在頭上，同一排相鄰的一高一低，長名字才不會疊在一起；躺下的名字壓低貼在身上
      const nameY = rec.sprite ? y + rec.top + 0.02 + (i % 2) * 0.07 : lying ? y + 0.3 : y + 0.56 + (i % 2) * 0.07;
      const tag = label(people[i].text, people[i].color, 0.04, tagsOwn);
      tag.position.set(x, nameY, z);
      tags.add(tag);
      markFigure(tags, 'tags', x, z, { battleY: rec.sprite ? nameY + 0.075 : y + 0.48, battleSize: 0.04, arrowY: nameY + (rec.sprite ? 0.16 : 0.08), arrowSize: 0.06 }, lying ? { target: info.target } : info);
    });
    if (names.length > MAX_MOBS) {
      const count = label(`×${names.length}`, '#ffb347', 0.05, tagsOwn);
      count.position.set(0.58, 0.3, -0.8); // 前排右邊外側，不壓到名字
      tags.add(count);
    }
    if (soaked) { // 前方多放幾團白煙（在面前那一組之外，飄在水面上）
      for (let i = 0; i < 8; i += 1) steamPuff(tags, steamFront, tagsOwn, (Math.random() - 0.5) * 1.6, -0.5 - Math.random() * 1.1, FLOOR + 0.05, 2.4, 1);
      riseSteam(0);
    }
    tags.position.set(me.position.x, 0, me.position.z);
    tags.rotation.y = frontYaw;
    scene.add(tags);
  }

  // 第一人稱站在有房子的房間裡，那間的房子不畫（眼睛就在房子的牆邊，牆會佔滿畫面）；站在室內時，室內範圍內別格的房子、招牌字、樹、石頭也不畫（離開或換俯視就恢復）
  function applyHouses() {
    const here = mode === 'first' ? lastData?.self : null;
    const inside = here && interiorMake.has(here) ? rooms[here] : null;
    houseParts.forEach((parts, key) => {
      const other = rooms[key];
      const hidden = here === key || Boolean(inside && other && Math.hypot(other.x - inside.x, other.z - inside.z) < INTERIOR_HIDE);
      parts.forEach(part => { part.visible = !hidden; });
    });
    interiorScenery.forEach(({ keys, meshes }) => {
      const hidden = Boolean(here) && keys.has(here);
      meshes.forEach(mesh => { mesh.visible = !hidden; });
    });
  }

  // 第一人稱站在溫泉那格：大池子才顯示（圈住同格的人），霧氣比平常近一點
  const fogNormal = new THREE.Fog(HORIZON, 2, 10);
  const fogSpring = new THREE.Fog(HORIZON, 1, 6);
  const fogOver = new THREE.Fog(HORIZON, 26, 75); // 俯視：只有非晴天才有，遠處的地面融進天氣的顏色
  function applySprings() {
    const here = mode === 'first' ? lastData?.self : null;
    springPools.forEach((pool, key) => { pool.visible = key === here; });
    if (world && here && interiorMake.has(here) && !interiorGroups.has(here)) interiorMake.get(here)();
    interiorGroups.forEach((group, key) => { group.visible = key === here; });
    indoors = Boolean(here) && interiorMake.has(here);
    showFall();
    lightDim();
    scene.fog = mode === 'first' ? (springKeys.has(here) ? fogSpring : fogNormal) : weatherName === 'clear' ? null : fogOver;
  }

  // 天氣（場景的 weather，不認得的當晴）：天空、光線、霧、雲換顏色；雨雪粒子只在動態效果開著時顯示，雷雨的閃光也是
  function showFall() {
    const kind = WEATHERS[weatherName].fall;
    rain.visible = motion && !indoors && (kind === 'rain' || kind === 'storm');
    snow.visible = motion && !indoors && kind === 'snow';
    if (kind && FALL[kind]) {
      rainMaterial.opacity = FALL[kind].opacity;
      rain.geometry.setDrawRange(0, FALL[kind].count * 2);
      snow.geometry.setDrawRange(0, FALL[kind].count);
    }
  }
  function applyWeather(name) {
    const next = WEATHERS[name] ? name : 'clear';
    if (next !== weatherName) {
      weatherName = next;
      const weather = WEATHERS[next];
      sky.userData.repaint(weather);
      cloudMaterial.color.set(weather.cloud[0]);
      cloudMaterial.opacity = weather.cloud[1];
      fogOver.color.set(weather.horizon);
      if (weather.fog) [fogOver.near, fogOver.far] = weather.fog;
      lightning.flash = 0;
      lightning.next = 2 + Math.random() * 3;
      applySprings();
    }
    lightDim();
    showFall();
    invalidate();
  }
  // 光的顏色與強度：天氣的值，雷雨閃光時加亮一下（天空與半球光）；站在店裡（室內）固定用晴天的光、不閃，不受外面天氣影響
  function lightDim() {
    const weather = WEATHERS[indoors ? 'clear' : weatherName];
    const k = !indoors && lightning.flash > 0 ? Math.min(1, lightning.flash / (FLASH_SEC * 0.5)) : 0;
    hemi.color.set(weather.hemi[0]);
    hemi.groundColor.set(weather.hemi[1]);
    sun.color.set(weather.sun[0]);
    [fogNormal, fogSpring].forEach(fog => fog.color.set(weather.horizon));
    hemi.intensity = weather.hemi[2] + k * 2.4;
    sun.intensity = weather.sun[1] + k * 1.2;
    sky.material.color.setScalar(1 + k * 1.6);
  }
  // 每張更新：粒子往下掉（雪再左右飄）、雷雨隨機閃光
  function animateWeather(dt) {
    const kind = WEATHERS[weatherName].fall;
    if (!kind) return;
    const spec = FALL[kind];
    fallTime += dt;
    const span = mode === 'first' ? 15 : 24;
    const top = mode === 'first' ? FALL_HEIGHT * 0.7 : FALL_HEIGHT;
    if (kind === 'snow') {
      const out = snow.geometry.attributes.position.array;
      for (let i = 0; i < spec.count; i += 1) {
        const at = i * 3;
        fallSpots[at + 1] -= spec.speed * dt * (0.7 + (i % 5) * 0.15);
        if (fallSpots[at + 1] < 0) fallSpots[at + 1] += FALL_HEIGHT;
        out[at] = (fallSpots[at] + Math.sin(fallTime * 0.8 + i) * 0.012) * span;
        out[at + 1] = fallSpots[at + 1] * top / FALL_HEIGHT;
        out[at + 2] = fallSpots[at + 2] * span;
      }
      snow.geometry.attributes.position.needsUpdate = true;
    } else {
      const out = rain.geometry.attributes.position.array;
      for (let i = 0; i < spec.count; i += 1) {
        const at = i * 3;
        fallSpots[at + 1] -= spec.speed * dt * (0.85 + (i % 4) * 0.1);
        if (fallSpots[at + 1] < 0) fallSpots[at + 1] += FALL_HEIGHT;
        const x = fallSpots[at] * span, y = fallSpots[at + 1] * top / FALL_HEIGHT, z = fallSpots[at + 2] * span;
        const o = i * 6;
        out[o] = x; out[o + 1] = y; out[o + 2] = z;
        out[o + 3] = x + 0.12; out[o + 4] = y + (kind === 'storm' ? 0.9 : 0.65); out[o + 5] = z;
      }
      rain.geometry.attributes.position.needsUpdate = true;
    }
    if (kind === 'storm') {
      lightning.flash = Math.max(0, lightning.flash - dt);
      lightning.next -= dt;
      if (lightning.next <= 0) { lightning.flash = FLASH_SEC; lightning.next = 2.5 + Math.random() * 5; }
      lightDim();
    }
  }

  function setMode(next) {
    if (next === mode) return;
    mode = next;
    dropShop();
    applySprings();
    clouds.visible = mode === 'first';
    clouds.position.set(me.position.x, 0, me.position.z);
    camera.fov = mode === 'first' ? 80 : 50;
    camera.updateProjectionMatrix();
    me.visible = mode === 'over' && Boolean(lastData?.self);
    rig.visible = mode === 'first' && lastData !== null;
    drag = null;
    applyHouses();
    if (lastData) { crowdKey = ''; buildCrowd(lastData); }
    buildTags();
    placeMobBar();
    showSelfBar();
    invalidate();
  }

  // 面向 dir（n、ne、e…）：animate 為 false 時直接轉過去，否則在 TURN_SEC 內轉過去（走最短的方向）
  function setFacing(dir, animate = true) {
    if (!DIRS[dir]) return;
    const to = yawOf(dir);
    const delta = ((to - yaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    if (animate) turning = { from: yaw, to: yaw + delta, t: 0 };
    else { yaw = to; turning = null; }
    invalidate();
  }

  // 動態效果開關：開著就持續畫（見 frame）；關掉把時間歸零、畫最後一張靜止的畫面
  function setMotion(on) {
    if (Boolean(on) === motion) return;
    motion = Boolean(on);
    showFall();
    if (!motion) { lightning.flash = 0; lightDim(); }
    if (!motion) { timeUniform.value = 0; bobArrows(0); settleFight(); if (shopIcon) { shopIcon.group.scale.setScalar(shopIcon.size); shopIcon.group.position.y = shopIcon.base; shopIcon.group.rotation.z = 0; } }
    invalidate();
  }

  // 容器大小變了（視窗被拖曳放大）：下一張重新量大小
  function refit() {
    sizeRetried = false;
    invalidate();
  }

  function update(data) {
    const key = JSON.stringify([data.area, data.rows, data.cols, data.rooms, data.roads, data.portals, data.springs ?? [], data.tubs ?? [], data.interiors ?? {}]);
    const rebuilt = key !== layoutKey;
    if (rebuilt) {
      layoutKey = key;
      rooms = Object.fromEntries(data.rooms.map(room => [room.key, room]));
      build(data);
    }
    const artKey = Object.values(data.mobArt ?? {}).flat().map(artSig);
    const playerArtKey = Object.values(data.playerArt ?? {}).flat().map(artSig);
    const deadNow = new Set(Object.entries(data.mobStates ?? {}).flatMap(([room, list]) => list.flatMap((info, i) => info.dead ? [`${room}#${i}`] : [])));
    fallen.forEach(key => { if (!deadNow.has(key)) fallen.delete(key); });
    const nextCrowd = JSON.stringify([data.players, playerArtKey, data.mobs, artKey, data.mobStates, data.targets, data.route, mode === 'first' ? data.self : '']);
    if (rebuilt || nextCrowd !== crowdKey) {
      crowdKey = nextCrowd;
      buildCrowd(data);
    }
    const spot = data.self ? rooms[data.self] : null;
    if (lastData && lastData.self !== data.self) dropShop(); // 換房間：貨品卷軸跟著商人留在那一格，收掉
    lastData = data;
    applyWeather(data.weather);
    me.visible = Boolean(spot) && mode === 'over';
    applyHouses();
    soak = springKeys.has(data.self) ? (data.selfSprite?.bath ? 'bath' : 'sink') : '';
    placeSelf();
    applySprings();
    setSelfSprite(data.selfSprite ?? null);
    buildTags();
    placeMobBar();
    showSelfBar();
    if ((data.weapon ?? '') !== weaponName) buildWeapon(data.weapon ?? '');
    rig.visible = mode === 'first';
    if (spot) {
      const next = new THREE.Vector3(spot.x, 0, spot.z);
      if (rebuilt || me.position.distanceTo(next) < 1e-6) { me.position.copy(next); tween = null; }
      else tween = { from: me.position.clone(), to: next, t: 0 };
    }
    if (rebuilt) pan.set(0, 0, 0);
    sizeRetried = false;
    invalidate();
  }

  function setVisible(next) {
    visible = Boolean(next);
    canvas.style.display = visible ? 'block' : 'none';
    if (visible) { sizeRetried = false; invalidate(); }
    else if (raf) { win.cancelAnimationFrame(raf); raf = 0; }
  }

  // ---------- 俯視的滑鼠操作：左鍵拖曳旋轉、右鍵拖曳平移、滾輪縮放 ----------
  let drag = null;
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  canvas.addEventListener('pointerdown', event => {
    if (mode === 'first') return;
    drag = { x: event.clientX, y: event.clientY, x0: event.clientX, y0: event.clientY, button: event.button };
    canvas.setPointerCapture?.(event.pointerId);
  });
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  // 滑鼠底下的房間鍵（地板或房子），沒有或畫布還沒有大小回 null
  const pick = event => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    ndc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return ray.intersectObjects(pickables)[0]?.object.userData.room ?? null;
  };
  let hoverKey = null;
  let hoverAt = 0;
  const hoverTo = key => {
    if (key === hoverKey) return;
    hoverKey = key;
    options.onHover?.(key);
  };
  canvas.addEventListener('pointerleave', () => hoverTo(null));
  canvas.addEventListener('pointermove', event => {
    if (mode === 'first') return;
    if (!drag) {
      if (event.timeStamp - hoverAt < 50) return;
      hoverAt = event.timeStamp;
      hoverTo(pick(event));
      return;
    }
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (drag.button === 2) {
      const k = orbit.radius * 0.0016;
      pan.x += (-Math.cos(orbit.theta) * dx - Math.sin(orbit.theta) * dy) * k;
      pan.z += (Math.sin(orbit.theta) * dx - Math.cos(orbit.theta) * dy) * k;
    } else {
      orbit.theta -= dx * 0.008;
      orbit.phi = Math.min(Math.PI * 0.45, Math.max(0.15, orbit.phi - dy * 0.006));
    }
    invalidate();
  });
  const endDrag = () => { drag = null; };
  canvas.addEventListener('pointerup', event => {
    const click = drag && drag.button === 0 && Math.hypot(event.clientX - drag.x0, event.clientY - drag.y0) <= CLICK_PX;
    drag = null;
    const key = click ? pick(event) : null;
    if (key) options.onSelect?.(key);
  });
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', event => {
    if (mode === 'first') return;
    event.preventDefault();
    orbit.radius = Math.min(60, Math.max(4, orbit.radius * (event.deltaY > 0 ? 1.1 : 1 / 1.1)));
    invalidate();
  }, { passive: false });

  function dispose() {
    visible = false;
    if (raf) win.cancelAnimationFrame(raf);
    raf = 0;
    if (shopIcon) win.clearTimeout(shopIcon.timer);
    win.clearInterval(hpTimer);
    [mobBar, mobBarFirst, selfBar].forEach(disposeBar);
    selfHud.remove();
    disposeWorld();
    disposeCrowd();
    lastData = null;
    cardToken += 1;
    clearCard();
    bitmaps.forEach(promise => promise.then(bitmap => bitmap.close?.()).catch(() => {}));
    buildTags();
    crowdGeometries.forEach(item => item.dispose());
    me.traverse(node => { if (node.geometry !== blobGeometry) node.geometry?.dispose(); });
    halo.material.dispose();
    floats.forEach(dropFloat);
    floats = [];
    weaponOwn.forEach(item => item.dispose());
    flashMaterial.dispose();
    specials.forEach(dropSpecial);
    artCells.forEach(item => item.dispose());
    artSheets.forEach(sheet => sheet.base.dispose());
    battleOwn.forEach(item => item.dispose());
    arrowShape?.dispose();
    materials.forEach(item => item.dispose());
    textures.forEach(item => item.dispose());
    [sway.trunk, sway.leaf, blobMaterial, cloudMaterial, sky.material, rainMaterial, snowMaterial].forEach(item => item.dispose());
    [blobTexture, sky.material.map, blobGeometry, cloudGeometry, sky.geometry, rainGeometry, snowGeometry].forEach(item => item.dispose());
    steamMap?.dispose();
    renderer.dispose();
    renderer.forceContextLoss?.();
    canvas.remove();
  }

  return { update, setVisible, setMode, setFacing, setMotion, hit, special, loot, setMobHealth, shopPop, refit, dispose };
}

globalThis.CatworldMap3dRender = { loadThree, create };
})();
