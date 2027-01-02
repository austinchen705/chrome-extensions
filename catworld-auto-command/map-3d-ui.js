// 3D 地圖接進遊戲的地圖視窗：功能開關（zapFeatures.map3d）開著、地圖視窗打開（body 有 display_map）時，在 #map_table 裡疊一個 3D 容器，
// 遊戲原本的文字地圖（#map_wrapper）只用 visibility:hidden 藏起來——不能移除、不能 display:none、不能動內容，
// 巡怪讀的 innerHTML、找路與 map-collect 用格子位置判斷自己在哪都要照常。容器角落的「2D」按鈕臨時換回原本的地圖（再按一次回 3D，不存檔）。
// 場景資料來自 map-3d.js，繪製交給 map-3d-render.js 的繪製器（CatworldMap3dRender.loadThree／create）；three.js 在第一次要畫時才載入。
// 地圖視窗關著、按了「2D」、功能關掉時都沒有觀察器與計時器在跑。畫不出來（WebGL 失敗、這一區的地圖還沒出現）就在容器裡顯示一句說明，「2D」仍可用。
// 藏起來的文字地圖會留一個屬性（值＝原本的 inline visibility），新程式啟動時據此還原舊程式（孤兒）留下的狀態。
(() => {
if (globalThis.CatworldMap3dUI) return;

const MARK = 'data-catworld-map3d';
const HIDDEN = 'data-catworld-map3d-hidden';
const REFRESH_MS = 400; // 站著不動、地圖也沒變時什麼都不做；這個定時器是給「靠捲動換格子」的後備位置用的（沒有任何 DOM 變動可看）
const WARN = '#ffb347';
const POS_ATTR = 'data-catworld-map3d-position'; // #map_table 原本是 static、被改成 relative 時，原本的 inline position（值）
const SIZE_ATTR = 'data-catworld-map3d-size'; // 調整大小前 #map_table 原本的 inline width、height、right（JSON），關掉功能時只還原這三個，遊戲自己搬動視窗寫的 top 等不動
const PREF_KEY = 'map3dView'; // { mode: 'over' | 'first', width, height }：上次選的視角與視窗大小（各裝置自己的版面偏好，不進設定備份）
const KEY_NOTE_MS = 1800; // 「這個方向沒有路」顯示多久
const STEP_WAIT_MS = 1500; // 送出一步之後，等伺服器回報新位置的最長時間；這段期間再按 ↑ ↓ 不重複送（同一個房間的出口會再送同一步）
const MIN_SIZE = { width: 300, height: 220 };
const KNOCKED_OUT = '昏迷不醒'; // 房間畫面裡怪的 <狀態>：昏迷的不會被當成「巡怪正在打」的那一隻
const plainName = full => String(full).replace(/\(.*\)$/, '').trim(); // 名稱(ID) 去掉 (ID)
// 名字去掉前面的頭銜後的各種寫法：房間畫面與巡怪的名字帶門派頭銜（「紅花會 高級幫眾」「「玉衡閣」「下等」狗腿幫眾」），招式與狀態句只寫後面的（「高級幫眾」「「下等」狗腿幫眾」）
const nameTails = name => {
  const tails = [name];
  for (let rest = name, m; (m = /^(?:\S+\s+|「[^」]*」)(.+)$/.exec(rest)); rest = m[1]) tails.push(m[1]);
  return tails;
};
const nfkc = text => String(text).normalize('NFKC'); // 房間畫面的怪名經過 NFKC（「玄．蜂」變「玄.蜂」），戰鬥追蹤器的對手名沒有，比對前兩邊都轉
const DAMAGE_CARRY = 400; // 傷害句解析帶到下一段輸出的最多字數（一招的描述與傷害句被分在兩段時接得起來）
// 八個方向（順時針）與面向：dx、dz 是格子座標的單位向量（北是 z 變小），yaw 是 three.js 相機朝向該方向的 Y 軸旋轉
const DIRS = { n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0], nw: [-1, -1] };
const ORDER = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
const yawOf = dir => Math.atan2(-DIRS[dir][0], -DIRS[dir][1]);
const wrapAngle = angle => ((angle + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
const NO_MAP = '這一區的地圖還沒出現，等遊戲畫出來就會顯示 3D 地圖。';
const NO_WEBGL = '這個瀏覽器畫不出 3D 地圖（WebGL 建立失敗），可以按「2D」看遊戲原本的地圖。';

function restoreHidden(wrapper) {
  if (!wrapper.hasAttribute(HIDDEN)) return;
  wrapper.style.visibility = wrapper.getAttribute(HIDDEN);
  wrapper.removeAttribute(HIDDEN);
  if (!wrapper.getAttribute('style')) wrapper.removeAttribute('style');
}

function restorePosition(table) {
  if (!table.hasAttribute(POS_ATTR)) return;
  table.style.position = table.getAttribute(POS_ATTR);
  table.removeAttribute(POS_ATTR);
  if (!table.getAttribute('style')) table.removeAttribute('style');
}

function restoreSize(table) {
  const raw = table.getAttribute(SIZE_ATTR);
  if (raw === null) return;
  let original = {};
  try { original = JSON.parse(raw) ?? {}; } catch { /* 壞掉的當作原本沒有 */ }
  // 只還原記過的屬性
  ['width', 'height', 'right'].forEach(name => { if (name in original) table.style[name] = original[name]; });
  if ('pinnedTop' in original) {
    // 1.232.x 留下的：當時釘了 inline top、bottom 設 auto，遊戲的標題列拖曳因此壞掉；一律還原成原本的
    table.style.top = original.top;
    table.style.bottom = original.bottom;
  } else if ('bottom' in original && table.style.bottom === original.lastBottom) {
    // 遊戲的視窗用 bottom 定位，我們改過 bottom；現在還是我們寫的值才還原，不然是玩家之後拖標題列（遊戲改了 bottom）搬動過，維持他放的位置
    table.style.bottom = original.bottom;
  }
  table.removeAttribute(SIZE_ATTR);
  if (!table.getAttribute('style')) table.removeAttribute('style');
}

// deps：location()＝目前位置 { key, area, room } 或 null（content.js 傳 CatworldMapCollect.currentRoom，伺服器位置與地圖視窗後備都在裡面）、
// visibleArea()＝地圖視窗現在顯示的區域、alive()＝擴充功能的連線還活著（失效就自己收掉）、
// players(區域, 房間代號[])＝其他玩家 { 房間鍵: [ID] }、mobs(區域)＝怪物 { 房間鍵: [名稱] }（資料沒變要回同一個物件）、targets()＝巡怪還沒處理的目標房間鍵陣列、
// seen()＝自己那間房最近一次房間畫面裡的怪 { roomKey, names, mobs: [{ full, state, position }] }、fightTarget()＝巡怪現在打的那一隻 { full, position } 或 null、
// isBusy()＝巡怪、去鑑定、巨集、角色忙碌、驗證碼、真人驗證任一在進行（忙碌時「走過去」停用）、send(指令)＝經送出佇列送出（回 false 表示沒送）、
// selfSprite()＝自己的立牌圖 { url, cols, rows, col, row, combat }（角色動畫現在的外觀與武器，沒有圖或動畫關著回 null，繪製器就畫方塊小人）、
// enemySprite(名稱, ID)＝怪物的立牌圖 { url, cols, rows, col, row }（角色動畫怪物圖的同一套對應，對不到是通用小怪圖；動畫關著或沒有圖回 null，那隻怪就畫方塊小人）、
// selfMount()＝自己騎的馬（'white'|'black'|'redhare'|'holy'，沒騎 null）、playerMount(ID)＝那個玩家騎的馬、mountArt(ID, 馬)＝清單外觀的騎馬圖集（沒有回 null）；只有俯視畫、
// playerArt(ID)＝其他玩家的立牌圖 { url, cols, rows, col, row }（設定頁「玩家外觀」清單指定的外觀，沒指定的依 ID 固定一個通用角色，只畫待機；動畫關著或圖還沒下載回 null，那個玩家就畫方塊小人）、
// combat()＝正在打的對手 { name } 或 null（巡怪已確認開戰的對手，沒有就看角色動畫共用的戰鬥追蹤器；不論角色動畫開不開）、weapon()＝設定頁的主要武器（劍、刀…，沒設是空字串）、
// springs()＝看過窩夫樓（溫泉）房間標題的房間鍵陣列、tubs()＝看過天福樓（木桶浴池）房間標題的房間鍵陣列（都只放記憶體，全部區域；沒變要回同一個陣列；場景只留這一區的），
// interiors()＝看過客房、客店房間標題的 { 房間鍵: 'guest-room' | 'roadside-inn' }（同樣只放記憶體、全部區域；場景的 interiors 是這一區每間有室內的房間鍵 → 種類，含有標記字的店，見 CatworldMap3d.interiorsOf），
// exits(區域)＝走進房間時記下的出口 { 房間鍵: [出口指令…] }（只有出口行有上下樓的房間；資料沒變要回同一個物件）、
// keysOn()＝設定頁「第一人稱用方向鍵移動（試用）」有沒有勾、step({ forward, facing, direction, command })＝第一人稱按 ↑（forward 為 true）或 ↓ 且那個方向（direction）有出口時呼叫（command＝實際要送的指令，記下的出口是上下樓時和 direction 不同），
// 由呼叫端決定送不送（忙碌時不送，回 false）；送出後位置要等伺服器回報才會動，這裡不先動小人、
// selfHealth()＝自己的氣 0～100（氣 ÷ 最大氣），讀不到是 NaN；繪製器每一幀自己呼叫，不只在有新輸出時讀
function attach(deps) {
  const { doc = document, location, visibleArea, alive = () => true } = deps;
  doc.querySelectorAll(`[${MARK}]`).forEach(node => node.remove());
  doc.querySelectorAll(`[${HIDDEN}]`).forEach(restoreHidden);
  doc.querySelectorAll(`[${SIZE_ATTR}]`).forEach(restoreSize);
  doc.querySelectorAll(`[${POS_ATTR}]`).forEach(restorePosition);
  doc.querySelectorAll(`[${MARK}-handle]`).forEach(node => node.remove());

  let enabled = false;
  let flat = false; // 按了「2D」
  let failed = ''; // 畫不出來的說明
  let renderer = null;
  let drawing = false; // 繪製器現在是不是在畫（setVisible 的狀態）
  let loading = false;
  let container = null, view = null, notice = null, toggle = null, info = null, routeBox = null, modeButton = null, compass = null, handle = null, keyNote = null;
  let pref = { mode: 'over', width: null, height: null };
  let prefLoaded = false;
  let motion = true; // 設定頁「3D 地圖動態效果」（zapFeatures.map3dMotion，缺值＝開）：樹搖、雲飄
  let facing = 's'; // 第一人稱面向的方向（繪製器只照這個播動畫）
  let compassYaw = yawOf('s'); // 羅盤用的累計角度（不繞回來，轉一格就轉 45°，不會倒轉一大圈）
  let lastSelf = null;
  let stepSent = null; // { from, until }：剛送出的一步，位置還沒更新
  let keyNoteTimer = 0;
  let lastSignature = '';
  let weather = 'clear'; // 房間描述裡最後一次看到的天氣句（CatworldMap3d.weatherOf），只放記憶體，一開始是晴
  let damageRest = ''; // parseDamage 的 rest：上一段輸出裡還沒配成傷害句的尾巴
  let deadMark = null; // 正在打的那隻死了（「<名字>死了。」）：{ seen（死的當時那次房間畫面，換了就清掉）, index }
  let lastFight = null; // 最近一次對得到怪的對手：{ seen, opponent, index }，對手在同一批輸出就被戰鬥追蹤器清掉時，死亡句還認得出是誰
  let mobHp = { key: '', pct: null }; // 正在打的那隻怪的血量：key＝對手名加 index（換了就重新開始）、pct＝最近一次狀態句的值，null＝還沒有
  let base = { html: '', area: '', version: 0, scene: null }; // 文字地圖解出來的場景底（不含自己、玩家、怪物、目標）
  let lastExits = null;
  let exitsVersion = 0;
  let leveled = { key: '', scene: null }; // base.scene 加上記下來的上下樓出口（withExits），底或出口表變了才重做
  let lastMobs = null;
  let mobsVersion = 0;
  let selected = null; // 點選的房間鍵
  let walk = null; // 目前點選的房間的路線狀態：{ self, route }
  let hovered = null; // 繪製器回報的滑鼠指著的房間鍵
  let infoOpen = false; // 滑鼠在說明框上：展開完整名單
  let latest = null; // 最新一份場景，載入完 three.js 後補畫
  let timer = 0;
  let pending = 0;
  let wrapperObserver = null;
  const bodyObserver = new MutationObserver(() => sync());

  const isOpen = () => doc.body.classList.contains('display_map');
  const wrapperEl = () => doc.getElementById('map_wrapper');

  function hideWrapper(hide) {
    const wrapper = wrapperEl();
    if (!wrapper) return;
    if (!hide) { restoreHidden(wrapper); return; }
    if (!wrapper.hasAttribute(HIDDEN)) wrapper.setAttribute(HIDDEN, wrapper.style.visibility);
    wrapper.style.visibility = 'hidden';
  }

  function ensureContainer(table) {
    if (container?.isConnected) return;
    container = doc.createElement('div');
    container.setAttribute(MARK, '');
    container.style.cssText = 'position:absolute;z-index:5;background:#0d1117;overflow:hidden;font:13px "Microsoft JhengHei","PingFang TC",sans-serif;';
    view = doc.createElement('div');
    view.setAttribute(`${MARK}-view`, '');
    view.style.cssText = 'position:absolute;inset:0';
    notice = doc.createElement('div');
    notice.setAttribute(`${MARK}-notice`, '');
    notice.style.cssText = `position:absolute;left:12px;right:12px;top:40%;text-align:center;color:${WARN};pointer-events:none`;
    notice.hidden = true;
    toggle = doc.createElement('button');
    toggle.type = 'button';
    toggle.setAttribute(`${MARK}-toggle`, '');
    toggle.style.cssText = 'position:absolute;right:6px;top:6px;padding:2px 8px;cursor:pointer;background:#21262d;color:#e6edf3;border:1px solid #30363d;border-radius:4px;font:inherit';
    toggle.addEventListener('click', () => { flat = !flat; lastSignature = ''; sync(); });
    modeButton = doc.createElement('button');
    modeButton.type = 'button';
    modeButton.setAttribute(`${MARK}-mode`, '');
    modeButton.style.cssText = 'position:absolute;right:46px;top:6px;padding:2px 8px;cursor:pointer;background:#21262d;color:#e6edf3;border:1px solid #30363d;border-radius:4px;font:inherit';
    modeButton.addEventListener('click', () => setMode(pref.mode === 'first' ? 'over' : 'first'));
    // 點 3D 畫面不要讓遊戲輸入框失去游標，事件也不傳給遊戲的視窗；第一人稱時才收鍵盤（點過 3D 視窗之後方向鍵歸 3D，焦點回到遊戲輸入框就還給遊戲）
    container.tabIndex = 0;
    container.style.outline = 'none';
    container.addEventListener('mousedown', event => {
      event.preventDefault();
      event.stopPropagation();
      if (pref.mode === 'first') container.focus({ preventScroll: true });
    });
    // 遊戲的 window.onclick 會在點完任何地方後把焦點搶回輸入框（catworld.js），click 也不往上傳；俯視時焦點本來就留在輸入框，不受影響
    container.addEventListener('click', event => event.stopPropagation());
    container.addEventListener('keydown', onKey);
    keyNote = doc.createElement('div');
    keyNote.setAttribute(`${MARK}-keynote`, '');
    keyNote.style.cssText = `position:absolute;left:12px;right:12px;top:30%;text-align:center;color:${WARN};text-shadow:0 0 6px #000;font-size:16px;pointer-events:none`;
    keyNote.hidden = true;
    compass = doc.createElement('div');
    compass.setAttribute(`${MARK}-compass`, '');
    compass.style.cssText = 'position:absolute;right:8px;bottom:8px;width:92px;height:92px;border-radius:50%;background:rgba(13,17,23,.82);pointer-events:none;font:600 13px sans-serif';
    compass.hidden = true;
    compass.append(Object.assign(doc.createElement('div'), { textContent: '▲', style: 'position:absolute;left:0;right:0;top:1px;text-align:center;color:#f2cc60;font-size:11px;line-height:1' }));
    // 上／下：羅盤中央的兩格，不跟著轉；房間有任何往上（往下）的出口就是綠色
    [['up', '上', -12], ['down', '下', 12]].forEach(([level, text, x]) => {
      const cell = Object.assign(doc.createElement('div'), { textContent: text });
      cell.setAttribute(`${MARK}-level`, level);
      cell.style.cssText = `position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) translate(${x}px,0);font-size:12px`;
      compass.append(cell);
    });
    ORDER.forEach(dir => {
      const label = Object.assign(doc.createElement('div'), { textContent: dir.toUpperCase() });
      label.setAttribute(`${MARK}-dir`, dir);
      label.style.cssText = 'position:absolute;left:50%;top:50%;transition:transform .22s';
      compass.append(label);
    });
    info = doc.createElement('div');
    info.setAttribute(`${MARK}-info`, '');
    info.style.cssText = 'position:absolute;left:6px;top:6px;max-width:45%;padding:4px 8px;background:rgba(13,17,23,.82);color:#e6edf3;border:1px solid #30363d;border-radius:4px;line-height:1.5;overflow-wrap:anywhere';
    info.addEventListener('mouseenter', () => { infoOpen = true; renderInfo(); });
    info.addEventListener('mouseleave', () => { infoOpen = false; renderInfo(); });
    info.hidden = true;
    routeBox = doc.createElement('div');
    routeBox.setAttribute(`${MARK}-route`, '');
    routeBox.style.cssText = 'position:absolute;left:6px;bottom:6px;max-width:60%;padding:4px 8px;background:rgba(13,17,23,.88);color:#e6edf3;border:1px solid #30363d;border-radius:4px;line-height:1.6';
    routeBox.hidden = true;
    container.append(view, notice, toggle, modeButton, info, routeBox, compass, keyNote);
    handle = doc.createElement('div');
    handle.setAttribute(`${MARK}-handle`, '');
    handle.title = '拖曳調整地圖視窗的大小';
    handle.style.cssText = 'position:absolute;right:0;bottom:0;width:14px;height:14px;z-index:6;cursor:nwse-resize;background:linear-gradient(135deg,transparent 50%,#8b949e 50%)';
    handle.addEventListener('mousedown', startResize);
    table.append(handle);
    // 容器要靠 absolute 疊在 #map_table 上：它是 static 時才改成 relative，原本的 inline 值存在屬性裡（孤兒留下的也能還原）
    if (!table.hasAttribute(POS_ATTR) && doc.defaultView.getComputedStyle(table).position === 'static') {
      table.setAttribute(POS_ATTR, table.style.position);
      table.style.position = 'relative';
    }
    table.append(container);
  }

  // 容器蓋住遊戲文字地圖那一塊（不蓋標題列，那是遊戲的拖曳把手與標怪物選單）
  function fitBox() {
    const wrapper = wrapperEl();
    if (!container || !wrapper) return;
    // 拖曳調整過大小後，文字地圖那一塊還是原本的大小，容器改成填滿視窗標題列以下的全部
    const sized = wrapper.offsetWidth > 0 && wrapper.offsetHeight > 0 && !wrapper.closest(`[${SIZE_ATTR}]`);
    const box = sized
      ? { left: wrapper.offsetLeft, top: wrapper.offsetTop, width: wrapper.offsetWidth, height: wrapper.offsetHeight }
      : { left: 0, top: wrapper.offsetTop, right: 0, bottom: 0 };
    const key = JSON.stringify(box);
    if (container.dataset.box === key) return;
    container.dataset.box = key;
    ['left', 'top', 'right', 'bottom', 'width', 'height'].forEach(name => { container.style[name] = name in box ? `${box[name]}px` : ''; });
  }

  function show(message) {
    notice.hidden = !message;
    notice.textContent = message;
    view.hidden = Boolean(message) || flat;
  }

  function setDraw(on) {
    if (!renderer) { drawing = false; return; }
    if (on === drawing) return;
    drawing = on;
    renderer.setVisible(on);
  }

  function fail(error) {
    console.warn('[catworld] 3D 地圖畫不出來', error);
    failed = NO_WEBGL;
    const broken = renderer;
    renderer = null;
    drawing = false;
    try { broken?.dispose(); } catch { /* 已經壞了 */ }
    show(failed);
    renderInfo();
    renderRoute();
    renderCompass();
  }

  function apply() {
    if (!renderer || !latest) return;
    try {
      view.hidden = false;
      setDraw(true);
      renderer.update(globalThis.CatworldMap3d.inInterior(latest, pref.mode) ? globalThis.CatworldMap3d.hereOnly(latest) : latest); // 站在室內只看得到同一格的人
    } catch (error) {
      fail(error);
    }
  }

  async function loadRenderer() {
    if (loading || renderer || failed) return;
    loading = true;
    try {
      const render = globalThis.CatworldMap3dRender;
      const THREE = await render.loadThree();
      if (!enabled || !container) return;
      renderer = render.create(view, THREE, { onHover: key => { hovered = key; renderInfo(); }, onSelect: key => { selected = key; refresh(true); }, selfHealth: () => Number(deps.selfHealth?.()) });
      drawing = false;
      renderer.setMode?.(pref.mode);
      renderer.setMotion?.(motion);
      renderer.setFacing?.(facing, false);
    } catch (error) {
      if (enabled) fail(error);
      return;
    } finally {
      loading = false;
    }
    refresh(true);
  }

  function refresh(force) {
    if (!alive()) { setEnabled(false); return; }
    if (!enabled || flat || !isOpen() || !container?.isConnected) return;
    fitBox();
    const spot = location();
    const area = spot?.area ?? visibleArea();
    const html = area ? doc.getElementById(`m-${area}`)?.innerHTML ?? '' : '';
    // 文字地圖沒變就沿用上次解出來的底（解析不便宜）；玩家、怪物、目標房間、自己的房間變了才重組場景
    if (html !== base.html || area !== base.area) {
      const defaultChar = doc.querySelector('#map_header [data-default-grid]')?.getAttribute('data-default-grid') || undefined;
      base = { html, area, version: base.version + 1, scene: html ? globalThis.CatworldMap3d.buildScene(html, { area, defaultChar }) : null };
    }
    const exitTable = base.scene ? deps.exits?.(area) ?? {} : {};
    if (exitTable !== lastExits) { lastExits = exitTable; exitsVersion += 1; }
    const sprite = deps.selfSprite?.() ?? null;
    const spriteKey = sprite ? `${sprite.url.length}:${sprite.url.slice(-40)}:${sprite.col}:${sprite.row}` : ''; // 網址可能是很長的 data URL，簽章只放頭尾的特徵
    const leveledKey = `${base.version}:${exitsVersion}`;
    if (base.scene && leveled.key !== leveledKey) leveled = { key: leveledKey, scene: globalThis.CatworldMap3d.withExits(base.scene, exitTable) };
    const scene = base.scene ? leveled.scene : null;
    const rooms = scene?.rooms ?? [];
    const known = new Set(rooms.map(room => room.key));
    const self = spot && known.has(spot.key) ? spot.key : null;
    const players = rooms.length ? deps.players?.(area, rooms.map(room => room.code)) ?? {} : {};
    // 每個玩家的立牌圖，和 players 同順序（沒有 deps.playerArt 就沒有這個欄位，繪製器照舊每間房畫一個方塊小人）
    const playerArt = deps.playerArt ? Object.fromEntries(Object.entries(players).map(([key, ids]) => [key, ids.map(id => deps.playerArt(id) ?? null)])) : {};
    const playerArtKey = Object.values(playerArt).flat().map(art => (art ? `${art.url.length}:${art.url.slice(-40)}:${art.col}:${art.row}` : '')); // 網址可能是很長的 data URL，簽章只放頭尾的特徵
    // 騎馬（只有俯視畫）：playerMounts 只列有人騎馬的房間，和 players 同順序，沒騎的是 null
    const selfMount = deps.selfMount?.() ?? null;
    const playerMounts = Object.fromEntries(Object.entries(players).map(([key, ids]) => [key, ids.map(id => {
      const horse = deps.playerMount?.(id) ?? null;
      return horse ? { horse, art: deps.mountArt?.(id, horse) ?? null } : null;
    })]).filter(([, list]) => list.some(Boolean)));
    const mountKey = Object.entries(playerMounts).map(([key, list]) => [key, list.map(item => (item ? `${item.horse}:${item.art ? item.art.url.slice(-40) : ''}` : ''))]);
    const knownMobs = rooms.length ? deps.mobs?.(area) ?? {} : {}; // 資料上的怪：只在說明框給別間房看
    if (knownMobs !== lastMobs) { lastMobs = knownMobs; mobsVersion += 1; }
    // 畫成小人的只有自己這間房最近一次房間畫面真的看到的怪；走到別間就沒有，直到那裡有新的房間畫面
    const seen = deps.seen?.() ?? null;
    const here = seen && self && seen.roomKey === self && seen.mobs.length ? seen.mobs : null;
    const mobs = here ? { [self]: here.map(mob => mob.full) } : {};
    // 每隻的狀態（<…> 裡的字）與巡怪正在打的那一隻：同一個順位又同名的那隻，沒有就同名第一隻醒著的（昏迷的不算）
    if (deadMark && deadMark.seen !== (here ? seen : null)) deadMark = null; // 走開、或有新的房間畫面（l、走進來）就不算死了
    const isDead = mob => Boolean(deadMark) && here[deadMark.index] === mob;
    const standing = mob => mob.state !== KNOCKED_OUT && !isDead(mob);
    const fight = here ? deps.fightTarget?.() ?? null : null;
    const aimed = fight ? here.find(mob => mob.position === fight.position && mob.full === fight.full) ?? here.find(mob => mob.full === fight.full && standing(mob)) : null;
    const mobArt = here ? { [self]: here.map(mob => {
      const id = /\((.*)\)$/.exec(mob.full)?.[1];
      return deps.enemySprite?.(plainName(mob.full), id) ?? null;
    }) } : {};
    const artKey = here ? mobArt[self].map(art => (art ? `${art.url.length}:${art.url.slice(-40)}:${art.col}:${art.row}` : '')) : []; // 網址可能是很長的 data URL，簽章只放頭尾的特徵
    const mobStates = here ? { [self]: here.map(mob => ({ state: mob.state, target: mob === aimed && !isDead(mob), ...(isDead(mob) ? { dead: true } : {}) })) } : {};
    // 正在打的對手：有對手名字就是打鬥中；動的那一隻＝巡怪的目標（名字對得上時），沒有就是同名的第一隻醒著的怪（手動打），對不到是 -1
    const fightName = String(deps.combat?.()?.name ?? '').trim();
    const sameName = mob => { const plain = nfkc(plainName(mob.full)); return plain === nfkc(fightName) || plain.endsWith(nfkc(fightName)); };
    const moving = here && fightName ? (aimed && standing(aimed) && sameName(aimed) ? aimed : here.find(mob => standing(mob) && sameName(mob))) : null;
    const combat = fightName ? { opponent: fightName, index: moving ? here.indexOf(moving) : -1 } : null;
    if (combat && combat.index >= 0) lastFight = { seen, opponent: combat.opponent, index: combat.index };
    const weapon = String(deps.weapon?.() ?? '');
    const targets = (rooms.length ? deps.targets?.() ?? [] : []).filter(key => known.has(key));
    const springs = (rooms.length ? deps.springs?.() ?? [] : []).filter(key => known.has(key));
    const tubs = (rooms.length ? deps.tubs?.() ?? [] : []).filter(key => known.has(key));
    const interiors = rooms.length ? globalThis.CatworldMap3d.interiorsOf(rooms, deps.interiors?.() ?? {}, [...springs, ...tubs]) : {};
    // 走到相鄰的房間時，面向轉到走的方向（沒有出口對得上，像被傳送，就維持原本的面向）
    if (self !== lastSelf) {
      const from = lastSelf && scene?.rooms.find(room => room.key === lastSelf);
      const moved = from && self ? Object.entries(from.exits).find(([, to]) => to === self)?.[0] : null;
      if (moved) face(moved);
      lastSelf = self;
    }
    if (selected && !known.has(selected)) selected = null;
    const route = selected && self ? globalThis.CatworldMap3d.routeTo(scene, self, selected) : null;
    walk = { self, route };
    updateGo();
    const signature = JSON.stringify([area, self, base.version, exitsVersion, spriteKey, players, playerArtKey, mobsVersion, mobs, artKey, mobStates, combat, weapon, targets, springs, tubs, interiors, weather, selected, route?.rooms ?? [], selfMount, mountKey]);
    if (!force && signature === lastSignature) return;
    lastSignature = signature;
    if (failed) { show(failed); return; }
    if (!rooms.length) {
      latest = null;
      trackMobHp();
      selected = null;
      show(NO_MAP);
      setDraw(false);
      renderInfo();
      renderRoute();
      renderCompass();
      return;
    }
    latest = { ...scene, selfSprite: sprite, selfMount, self, players, playerArt, playerMounts, mobs, mobArt, mobStates, combat, weapon, knownMobs, targets, springs, tubs, interiors, weather, route: route?.rooms ?? [] };
    trackMobHp();
    show('');
    renderInfo();
    renderRoute();
    renderCompass();
    if (renderer) apply();
    else loadRenderer();
  }

  // 面向 dir：羅盤累計角度跟著轉，繪製器播轉向動畫
  function face(dir) {
    facing = dir;
    compassYaw += wrapAngle(yawOf(dir) - compassYaw);
    renderer?.setFacing?.(dir);
    renderCompass();
  }

  // 右下角的羅盤（只有第一人稱）：八個方向的字依面向轉位置、字本身維持正的；有出口的綠色，沒有的灰色
  function renderCompass() {
    if (!compass) return;
    const here = latest?.self ? latest.rooms.find(room => room.key === latest.self) : null;
    compass.hidden = pref.mode !== 'first' || flat || failed !== '' || !latest;
    compass.dataset.facing = facing;
    [['up', true], ['down', false]].forEach(([level, up]) => {
      const cell = compass.querySelector(`[${MARK}-level="${level}"]`);
      const open = Boolean(here?.updown?.some(item => item.up === up));
      cell.dataset.open = String(open);
      cell.style.color = open ? '#7bd88f' : '#484f58';
    });
    const cos = Math.cos(compassYaw), sin = Math.sin(compassYaw);
    compass.querySelectorAll(`[${MARK}-dir]`).forEach(label => {
      const dir = label.getAttribute(`${MARK}-dir`);
      const [dx, dz] = DIRS[dir];
      const length = Math.hypot(dx, dz);
      const ux = dx / length * 31, uy = dz / length * 31;
      const open = Boolean(here?.exits[dir]);
      label.dataset.open = String(open);
      label.style.color = open ? '#7bd88f' : '#484f58';
      label.style.transform = `translate(-50%,-50%) translate(${(ux * cos - uy * sin).toFixed(1)}px,${(ux * sin + uy * cos).toFixed(1)}px)`; // 只轉位置，不轉字
    });
  }

  // ← → 每次轉 45°（只動畫面，不送指令）；↑ ↓ 只通知 deps.step。只在第一人稱收，焦點在遊戲輸入框時事件根本不會到這裡
  function onKey(event) {
    if (pref.mode !== 'first' || flat || event.target !== container) return;
    const at = ORDER.indexOf(facing);
    if (event.key === 'ArrowLeft') face(ORDER[(at + 7) % 8]);
    else if (event.key === 'ArrowRight') face(ORDER[(at + 1) % 8]);
    else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') walkByKey(event.key === 'ArrowUp');
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  // ↑ 往面向的出口走、↓ 往後退：試用勾了、那個方向有出口才呼叫 deps.step；沒有出口提示一下
  function walkByKey(forward) {
    if (!deps.keysOn?.()) return;
    const here = latest?.self ? latest.rooms.find(room => room.key === latest.self) : null;
    if (!here) return;
    if (stepSent && stepSent.from === latest.self && Date.now() < stepSent.until) return;
    const direction = forward ? facing : ORDER[(ORDER.indexOf(facing) + 4) % 8];
    // 地圖上沒畫、但記下來有帶這個方向的上下樓（northup 這類）也算有路
    if (!here.exits[direction] && !here.updown.some(item => item.dir === direction)) {
      keyNote.textContent = '這個方向沒有路';
      keyNote.hidden = false;
      clearTimeout(keyNoteTimer);
      keyNoteTimer = setTimeout(() => { if (keyNote) keyNote.hidden = true; }, KEY_NOTE_MS);
      return;
    }
    const command = globalThis.CatworldMap3d.stepCommand(here, direction); // 記下的出口是 northup 就送 nu，沒有記錄照舊
    if (deps.step?.({ forward, facing, direction, command }) !== false) stepSent = { from: latest.self, until: Date.now() + STEP_WAIT_MS };
  }

  function savePref() {
    try { globalThis.chrome?.storage?.local?.set({ [PREF_KEY]: { ...pref } })?.catch?.(() => {}); } catch { /* 擴充功能重新載入了 */ }
  }

  function setMode(mode) {
    prefLoaded = true;
    pref = { ...pref, mode };
    savePref();
    applyMode();
    if (mode === 'first') container?.focus({ preventScroll: true });
    else if (doc.activeElement === container) container.blur();
  }

  function applyModeLabel() {
    if (!modeButton) return;
    modeButton.textContent = pref.mode === 'first' ? '俯視' : '第一人稱';
    modeButton.title = pref.mode === 'first' ? '換成斜上方俯視' : '換成站在房間裡看出去';
  }

  function applyMode() {
    applyModeLabel();
    if (pref.mode === 'first') selected = null; // 第一人稱不點房間選路線
    renderer?.setMode?.(pref.mode);
    lastSignature = '';
    if (enabled && container) refresh(true);
  }

  // 視窗大小：右下角的把手，滑鼠移到哪裡右下角就跟到哪裡。開始調整時量一次視窗的位置（start），之後都用它算，
  // 上緣不動、往右、往下長；大小夾在最小 300×220 與「瀏覽器視窗扣掉左緣、上緣」之間。遊戲若用 inline 的 right 定位，right 跟著一起退。
  // **絕對不能留 inline top**：遊戲的地圖視窗是靠 bottom 定位（遊戲拖曳標題列只改 bottom，從不設 top；window.onmousemove 看到 target.top 有值就改算 top，
  // 結果是 NaN，視窗就拖不動了）。所以上緣要不動就改 bottom：往下長多少，bottom 就少多少（bottom ＝ 視窗高 − 上緣 − 高）；
  // 遊戲自己設了 inline top 的視窗（上緣定位）不碰 top 與 bottom
  const measure = table => {
    const rect = table.getBoundingClientRect();
    const right = parseFloat(table.style.right);
    return {
      left: rect.left, top: Math.max(0, rect.top), width: rect.width, height: rect.height,
      right: table.style.right !== '' && table.style.left === '' && Number.isFinite(right) ? Math.max(0, right) : null,
      bottomAnchored: table.style.top === '',
    };
  };

  function resizeTo(table, width, height, start = measure(table)) {
    const view = doc.defaultView;
    const viewHeight = view.innerHeight || 1e4;
    const maxWidth = Math.min((view.innerWidth || 1e4) - start.left, start.right === null ? Infinity : start.width + start.right);
    const maxHeight = viewHeight - start.top;
    const w = Math.round(Math.max(MIN_SIZE.width, Math.min(width, maxWidth)));
    const h = Math.round(Math.max(MIN_SIZE.height, Math.min(height, maxHeight)));
    if (!table.hasAttribute(SIZE_ATTR)) {
      table.setAttribute(SIZE_ATTR, JSON.stringify({ width: table.style.width, height: table.style.height, right: table.style.right, bottom: table.style.bottom, lastBottom: table.style.bottom }));
    }
    table.style.width = `${w}px`;
    table.style.height = `${h}px`;
    if (start.right !== null) table.style.right = `${Math.max(0, start.right - (w - start.width))}px`;
    if (start.bottomAnchored) {
      table.style.bottom = `${Math.max(0, Math.round(viewHeight - start.top - h))}px`;
      const original = JSON.parse(table.getAttribute(SIZE_ATTR));
      table.setAttribute(SIZE_ATTR, JSON.stringify({ ...original, lastBottom: table.style.bottom })); // 關掉功能時用它分辨「還是我們寫的」與「遊戲拖過了」
    }
    fitBox();
    renderInfo();
    renderer?.refit?.();
    return { width: w, height: h };
  }

  let endResize = null;
  function startResize(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation(); // 不讓遊戲的視窗拖曳看到
    endResize?.();
    const table = doc.getElementById('map_table');
    const start = measure(table);
    const grab = { x: start.left + start.width - event.clientX, y: start.top + start.height - event.clientY };
    let size = null;
    const move = moved => {
      if (moved.buttons === 0) { finish(); return; }
      size = resizeTo(table, moved.clientX + grab.x - start.left, moved.clientY + grab.y - start.top, start);
    };
    const finish = () => {
      doc.removeEventListener('mousemove', move, true);
      doc.removeEventListener('mouseup', finish, true);
      doc.defaultView.removeEventListener('blur', finish);
      endResize = null;
      if (size) { prefLoaded = true; pref = { ...pref, ...size }; savePref(); }
    };
    endResize = finish;
    doc.addEventListener('mousemove', move, true);
    doc.addEventListener('mouseup', finish, true);
    doc.defaultView.addEventListener('blur', finish);
  }

  // 讀回上次的視角與大小（壞資料當作沒記過）；讀到之前玩家已經拖過大小就不蓋掉
  async function loadPref() {
    try {
      const saved = (await globalThis.chrome.storage.local.get(PREF_KEY))[PREF_KEY];
      if (!enabled || prefLoaded) return;
      const valid = value => Number.isFinite(value) && value > 0 && value <= 10000;
      const size = valid(saved?.width) && valid(saved?.height);
      pref = { mode: saved?.mode === 'first' ? 'first' : 'over', width: size ? saved.width : null, height: size ? saved.height : null };
    } catch { /* 讀不到就用預設 */ }
    prefLoaded = true;
    if (enabled) { sync(); applyMode(); }
  }

  function applySize(table) {
    if (pref.width && pref.height && !table.hasAttribute(SIZE_ATTR)) resizeTo(table, pref.width, pref.height);
  }

  // 左下角的路線：點選的房間、run 指令、「走過去」與取消；走不到、已經在這裡、不知道自己在哪都不給「走過去」
  function renderRoute() {
    if (!routeBox) return;
    const room = selected && latest ? latest.rooms.find(item => item.key === selected) : null;
    if (!room || flat || failed) { routeBox.hidden = true; routeBox.replaceChildren(); return; }
    const line = (text, attr, color) => {
      const el = Object.assign(doc.createElement('div'), { textContent: text });
      if (attr) el.setAttribute(`${MARK}-${attr}`, '');
      if (color) el.style.color = color;
      return el;
    };
    const button = (text, attr, onClick) => {
      const el = Object.assign(doc.createElement('button'), { type: 'button', textContent: text });
      el.setAttribute(`${MARK}-${attr}`, '');
      el.style.cssText = 'margin-right:6px;padding:1px 8px;cursor:pointer;background:#21262d;color:#e6edf3;border:1px solid #30363d;border-radius:4px;font:inherit';
      el.addEventListener('click', onClick);
      return el;
    };
    const rows = [line(`目標：${room.code}${room.mark ? `（${room.mark}）` : ''}`)];
    const buttons = [];
    if (!walk?.self) rows.push(line('不知道你在哪，算不出路線', 'warn', WARN));
    else if (walk.self === selected) rows.push(line('你已經在這裡'));
    else if (!walk.route) rows.push(line('走不到那裡', 'warn', WARN));
    else {
      rows.push(line(walk.route.command, 'command'));
      buttons.push(button('走過去', 'go', walkNow));
    }
    buttons.push(button('取消', 'clear', () => { selected = null; refresh(true); }));
    const actions = doc.createElement('div');
    actions.append(...buttons);
    routeBox.replaceChildren(...rows, actions);
    routeBox.hidden = false;
    updateGo();
  }

  // 「走過去」忙碌時停用（每次重算都看一次，忙碌狀態變了不會有任何事件）
  function updateGo() {
    const goButton = routeBox?.querySelector(`[${MARK}-go]`);
    if (!goButton) return;
    const busy = Boolean(deps.isBusy?.());
    goButton.disabled = busy;
    goButton.title = busy ? '巡怪、去鑑定、巨集等自動流程進行中，暫時不能走' : '';
  }

  function walkNow() {
    if (deps.isBusy?.()) { updateGo(); return; }
    const key = location()?.key; // 按下的當下再讀一次位置，不用上次重算時的
    const route = key && selected && leveled.scene?.rooms.some(room => room.key === key) ? globalThis.CatworldMap3d.routeTo(leveled.scene, key, selected) : null;
    if (!route?.command || deps.send?.(route.command) === false) return;
    selected = null;
    refresh(true);
  }

  // 左上角的說明：滑過的房間（繪製器回報）或沒滑過時自己站的房間。平常只有一行（房間代號與標記、玩家數、怪物數，沒有的省略），
  // 滑鼠移到說明框上才展開成完整的名單（玩家 ID、怪物名稱各最多三個，再多寫「等 N 位／種」），免得名單蓋住畫面中央
  const brief = (names, unit) => (names.length > 3 ? `${names.slice(0, 3).join('、')} 等 ${names.length} ${unit}` : names.join('、'));
  function renderInfo() {
    if (!info) return;
    const key = hovered && latest?.rooms.some(room => room.key === hovered) ? hovered : latest?.self;
    const room = key ? latest.rooms.find(item => item.key === key) : null;
    if (!room || flat || failed) { info.hidden = true; return; }
    const ids = latest.players[key] ?? [];
    const bare = list => list.map(name => name.replace(/\(.*\)$/, ''));
    // 自己站的這間：真的看到的怪（怪物 N）；別間房：資料上常出沒的（灰字「常出沒 N」），沒有資料就省略
    const here = key === latest.self;
    const mobs = here ? bare(latest.mobs[key] ?? []) : [];
    const usual = here ? [] : bare(latest.knownMobs?.[key] ?? []);
    const head = `${key === hovered ? '滑過' : '目前所在'}：${room.code}${room.mark ? `（${room.mark}）` : ''}`;
    const line = (text, grey) => {
      const div = Object.assign(doc.createElement('div'), { textContent: text });
      if (grey) div.style.color = '#8b949e';
      return div;
    };
    if (infoOpen) {
      info.replaceChildren(line(head), line(ids.length ? `玩家 ${ids.length}：${brief(ids, '位')}` : '沒有其他玩家'),
        ...(mobs.length ? [line(`怪物：${brief(mobs, '種')}`)] : []), ...(usual.length ? [line(`常出沒：${brief(usual, '種')}`, true)] : []));
    } else {
      const main = line([head, ids.length ? `玩家 ${ids.length}` : '', mobs.length ? `怪物 ${mobs.length}` : ''].filter(Boolean).join('　'));
      if (usual.length) {
        const grey = Object.assign(doc.createElement('span'), { textContent: `　常出沒 ${usual.length}` });
        grey.style.color = '#8b949e';
        main.append(grey);
      }
      info.replaceChildren(main);
    }
    info.hidden = false;
  }

  // 觀察器變動與定時器都排到這裡，合併成一次重算
  function schedule() {
    if (pending) return;
    pending = setTimeout(() => { pending = 0; refresh(false); }, 50);
  }

  function startLoop() {
    if (timer) return;
    timer = setInterval(() => refresh(false), REFRESH_MS);
    const wrapper = wrapperEl();
    if (wrapper) {
      wrapperObserver = new MutationObserver(schedule);
      wrapperObserver.observe(wrapper, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] });
    }
  }

  function stopLoop() {
    clearInterval(timer);
    timer = 0;
    clearTimeout(pending);
    pending = 0;
    wrapperObserver?.disconnect();
    wrapperObserver = null;
  }

  // 依地圖視窗開關與「2D」狀態調整畫面，並決定要不要跑迴圈
  function sync() {
    if (!enabled) return;
    if (!alive()) { setEnabled(false); return; } // 孤兒（擴充功能重新載入後留在頁面上的舊程式）不能再碰共用的屬性與節點
    const table = doc.getElementById('map_table');
    if (table) applySize(table);
    if (!table || !isOpen()) {
      stopLoop();
      setDraw(false);
      return;
    }
    ensureContainer(table);
    fitBox();
    toggle.textContent = flat ? '3D' : '2D';
    toggle.title = flat ? '回到 3D 地圖' : '換回遊戲原本的文字地圖';
    container.style.background = flat ? 'transparent' : '#0d1117';
    container.style.pointerEvents = flat ? 'none' : '';
    toggle.style.pointerEvents = 'auto';
    modeButton.style.pointerEvents = 'auto';
    modeButton.hidden = flat;
    applyModeLabel();
    hideWrapper(!flat);
    if (flat) {
      stopLoop();
      view.hidden = true;
      notice.hidden = true;
      info.hidden = true;
      routeBox.hidden = true;
      compass.hidden = true;
      keyNote.hidden = true;
      setDraw(false);
      return;
    }
    startLoop();
    if (latest) setDraw(true);
    refresh(false);
  }

  function teardown() {
    stopLoop();
    bodyObserver.disconnect();
    renderer?.dispose();
    renderer = null;
    drawing = false;
    const wrapper = wrapperEl();
    if (wrapper) restoreHidden(wrapper);
    endResize?.();
    container?.remove();
    handle?.remove();
    clearTimeout(keyNoteTimer);
    stepSent = null;
    container = view = notice = toggle = info = routeBox = modeButton = compass = handle = keyNote = null;
    lastSelf = null;
    selected = null;
    walk = null;
    base = { html: '', area: '', version: 0, scene: null };
    hovered = null;
    infoOpen = false;
    leveled = { key: '', scene: null };
    const table = doc.getElementById('map_table');
    if (table) restoreSize(table);
    if (table) restorePosition(table);
    flat = false;
    failed = '';
    prefLoaded = false;
    pref = { mode: 'over', width: null, height: null };
    lastSignature = '';
    latest = null;
  }

  function setEnabled(on) {
    if (on === enabled) return;
    enabled = on;
    if (on) {
      bodyObserver.observe(doc.body, { attributes: true, attributeFilter: ['class'] });
      sync();
      loadPref();
    } else {
      teardown();
    }
  }

  // 動態效果開關：功能還沒開、繪製器還沒建出來時只記著，建好就套用
  // 血條的對象：正在打、而且在自己這間房裡找得到的那隻（combat 的對手名加 index）；換了、對手死了、離開房間就清掉，下一句狀態句重新開始
  function trackMobHp() {
    const fight = latest?.combat;
    const key = fight && fight.index >= 0 ? `${fight.opponent}#${fight.index}` : '';
    if (key === mobHp.key) return;
    const had = mobHp.pct !== null;
    mobHp = { key, pct: null };
    if (had) try { renderer?.setMobHealth?.(null); } catch (error) { fail(error); }
  }

  // 狀態句（「( 幫眾看起來已經力不從心了。 ) [39.3%]」）裡正在打的那隻的血量；自己這間房裡同名的怪有兩隻以上時分不出是哪一隻，只接受不高於目前的值
  function feedMobHp(text) {
    const fight = latest.combat;
    if (!mobHp.key || !fight) return;
    const room = (latest.mobs?.[latest.self] ?? []).map(full => nfkc(plainName(full)));
    const opponent = nfkc(fight.opponent);
    // 房間畫面的名字可能帶頭銜（「紅花會 幫眾」），狀態句只寫「幫眾」：同名照 sameName 一樣看名字結尾
    const crowded = room.filter(name => name === opponent || name.endsWith(opponent)).length > 1;
    let pct = mobHp.pct;
    const forms = nameTails(opponent);
    for (const status of globalThis.CatworldMap3d.parseMobStatus(nfkc(text), [...forms, ...room])) {
      if (forms.includes(status.name) && (pct === null || !crowded || status.pct <= pct)) pct = status.pct;
    }
    if (pct === mobHp.pct) return;
    mobHp.pct = pct;
    try { renderer.setMobHealth?.({ index: fight.index, pct }); } catch (error) { fail(error); }
  }

  // 新出現的遊戲輸出（content.js 每批都呼叫）：認得出的「造成了 N 點」交給繪製器（事件，不進場景簽章）；
  // 誰打誰看這一招描述的主詞（你＝打出去，對手或房間裡怪的名字＝被打），繪製器自己決定播不播（動態效果關著不播）
  function feed(text) {
    const seenWeather = globalThis.CatworldMap3d.weatherOf(text);
    if (seenWeather && seenWeather !== weather) {
      weather = seenWeather;
      if (latest) refresh(false);
    }
    if (!renderer || !drawing || !latest) { damageRest = ''; return; }
    // 商人的 list（裝備資料庫的 parseList 認得出商品行）：繪製器在商人頭上彈出貨品卷軸；只是動畫，內容照舊看文字
    if (globalThis.CatworldShopCollect?.parseList(String(text)).length) {
      try { renderer.shopPop?.(); } catch (error) { fail(error); }
    }
    const names = [...(latest.combat?.opponent ? nameTails(latest.combat.opponent) : []), ...(latest.mobs?.[latest.self] ?? []).map(plainName)].filter(Boolean);
    const { events, rest } = globalThis.CatworldMap3d.parseDamage(damageRest + String(text), names);
    damageRest = rest.slice(-DAMAGE_CARRY);
    feedMobHp(String(text));
    try {
      events.forEach(event => renderer.hit?.({ ...event, index: latest.combat?.index ?? -1 }));
    } catch (error) {
      fail(error);
    }
    markDeath(String(text));
    feedLoot(String(text));
  }

  // 「你從<名字>的屍體身上搜出<東西>。」單獨一行（回聲的指令行不算）：一行一個事件給繪製器，帶東西名字、是不是錢、倒下那隻的序號，房間裡沒有倒下的就是 -1（畫在自己腳邊）
  function feedLoot(text) {
    const lines = text.split(/\r?\n/).map(line => /^你從.+的屍體身上搜出(.+?)。?$/.exec(line.trim())?.[1]).filter(Boolean);
    if (!lines.length) return;
    const seen = deps.seen?.() ?? null;
    const index = deadMark && seen && deadMark.seen === seen && latest.mobs?.[latest.self]?.[deadMark.index] !== undefined ? deadMark.index : -1;
    try {
      lines.forEach(item => renderer.loot?.({ index, item, money: /黃金|銀子|銀兩|金子|錢/.test(item) }));
    } catch (error) {
      fail(error);
    }
  }

  // 放特攻（content.js 在放招冷卻圈開始轉時呼叫）：正在打怪才交給繪製器，帶那隻怪的序號（事件，不進場景簽章）
  function special() {
    const index = latest?.combat?.index ?? -1;
    if (!renderer || !drawing || index < 0) return;
    try { renderer.special?.({ index }); } catch (error) { fail(error); }
  }

  // 「<對手>死了。」單獨一行（回聲的指令行、「你」開頭的不算）：正在打的那隻倒下；名字要對得上對手或它的頭銜尾巴
  function markDeath(text) {
    const seen = deps.seen?.() ?? null;
    if (!seen || seen.roomKey !== latest.self) return;
    const fight = latest.combat?.index >= 0 ? latest.combat : lastFight?.seen === seen ? lastFight : null;
    if (!fight) return;
    const forms = nameTails(nfkc(fight.opponent));
    const died = text.split(/\r?\n/).some(line => {
      const name = /^(?![>你])(.+?)死了。$/.exec(line.trim())?.[1];
      return name !== undefined && forms.includes(nfkc(name).trim());
    });
    if (!died) return;
    deadMark = { seen, index: fight.index };
    lastFight = null;
    refresh(false);
  }

  function setMotion(on) {
    motion = on !== false;
    renderer?.setMotion?.(motion);
  }

  return { setEnabled, setMotion, feed, special, destroy: () => setEnabled(false), facing: () => facing };
}

globalThis.CatworldMap3dUI = { attach };
})();
