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
const NO_MAP = '這一區的地圖還沒出現，等遊戲畫出來就會顯示 3D 地圖。';
const NO_WEBGL = '這個瀏覽器畫不出 3D 地圖（WebGL 建立失敗），可以按「2D」看遊戲原本的地圖。';

function restoreHidden(wrapper) {
  if (!wrapper.hasAttribute(HIDDEN)) return;
  wrapper.style.visibility = wrapper.getAttribute(HIDDEN);
  wrapper.removeAttribute(HIDDEN);
  if (!wrapper.getAttribute('style')) wrapper.removeAttribute('style');
}

// deps：location()＝目前位置 { key, area, room } 或 null（content.js 傳 CatworldMapCollect.currentRoom，伺服器位置與地圖視窗後備都在裡面）、
// visibleArea()＝地圖視窗現在顯示的區域、alive()＝擴充功能的連線還活著（失效就自己收掉）
function attach({ doc = document, location, visibleArea, alive = () => true }) {
  doc.querySelectorAll(`[${MARK}]`).forEach(node => node.remove());
  doc.querySelectorAll(`[${HIDDEN}]`).forEach(restoreHidden);

  let enabled = false;
  let flat = false; // 按了「2D」
  let failed = ''; // 畫不出來的說明
  let renderer = null;
  let drawing = false; // 繪製器現在是不是在畫（setVisible 的狀態）
  let loading = false;
  let container = null, view = null, notice = null, toggle = null;
  let tablePosition = null; // 容器要靠 absolute 疊在 #map_table 上：它是 static 時才改成 relative，記著原本的 inline 值
  let lastSignature = '';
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
    // 點 3D 畫面不要讓遊戲輸入框失去游標，事件也不傳給遊戲的視窗
    container.addEventListener('mousedown', event => { event.preventDefault(); event.stopPropagation(); });
    container.append(view, notice, toggle);
    if (tablePosition === null) {
      tablePosition = { changed: false, value: table.style.position };
      if (doc.defaultView.getComputedStyle(table).position === 'static') { table.style.position = 'relative'; tablePosition.changed = true; }
    }
    table.append(container);
  }

  // 容器蓋住遊戲文字地圖那一塊（不蓋標題列，那是遊戲的拖曳把手與標怪物選單）
  function fitBox() {
    const wrapper = wrapperEl();
    if (!container || !wrapper) return;
    const sized = wrapper.offsetWidth > 0 && wrapper.offsetHeight > 0;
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
  }

  function apply() {
    if (!renderer || !latest) return;
    try {
      view.hidden = false;
      setDraw(true);
      renderer.update(latest);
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
      renderer = render.create(view, THREE);
      drawing = false;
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
    const signature = `${area}\u0000${spot?.key ?? ''}\u0000${html}`;
    if (!force && signature === lastSignature) return;
    lastSignature = signature;
    if (failed) { show(failed); return; }
    const defaultChar = doc.querySelector('#map_header [data-default-grid]')?.getAttribute('data-default-grid') || undefined;
    const scene = html ? globalThis.CatworldMap3d.buildScene(html, { area, self: spot?.key ?? null, defaultChar }) : null;
    if (!scene?.rooms.length) {
      latest = null;
      show(NO_MAP);
      setDraw(false);
      return;
    }
    latest = scene;
    show('');
    if (renderer) apply();
    else loadRenderer();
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
    const table = doc.getElementById('map_table');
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
    hideWrapper(!flat);
    if (flat) {
      stopLoop();
      view.hidden = true;
      notice.hidden = true;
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
    container?.remove();
    container = view = notice = toggle = null;
    const table = doc.getElementById('map_table');
    if (table && tablePosition?.changed) table.style.position = tablePosition.value;
    tablePosition = null;
    flat = false;
    failed = '';
    lastSignature = '';
    latest = null;
  }

  function setEnabled(on) {
    if (on === enabled) return;
    enabled = on;
    if (on) {
      bodyObserver.observe(doc.body, { attributes: true, attributeFilter: ['class'] });
      sync();
    } else {
      teardown();
    }
  }

  return { setEnabled, destroy: () => setEnabled(false) };
}

globalThis.CatworldMap3dUI = { attach };
})();
