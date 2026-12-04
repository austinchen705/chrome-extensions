// 置頂浮窗裡的「技能等級」一行：內功、主技能、輕功目前 enable 的那門技能與它在 sk 的等級，升級時在等級後面顯示 ↑ UP_MS。
// 資料只從玩家看得到的遊戲輸出讀，不自己送指令：enable 決定是哪幾門技能，sk 給等級，「你的「X」進步了！」把那門技能加一級。
// 主技能：enable 裡類別第一個字和設定頁的主要武器（chrome.storage.local.mainWeapon，劍、刀、鞭…）相同的那一行；沒設定就不顯示主技能。
// 讀到的記在 chrome.storage.local.skillLevels（{ enabled: [{ label, type, skill }], levels: { 技能名稱: 等級 } }），重新整理後沿用。
// 面板可能被搬進置頂浮窗（另一個 document）：樣式在 shadow root 裡，搬過去仍然有效。
(() => {
if (globalThis.CatworldSkillLevels) return;

const STORE_KEY = 'skillLevels';
const UP_MS = 10000;
const SETTLE_MS = 300; // 輸出分批到，靜止這麼久才解析
const MAX_WAIT_MS = 2000;

// enable：「  鞭法 (whip)         ： 飛燕穿雲鞭            有效等級：357」；技能是「無」的不算
const ENABLE_HEAD = /以下是你目前使用中的特殊技能/;
const ENABLE_LINE = /^\s*(\S+?)\s*\(([a-z-]+)\)\s*：\s*(\S+)\s+有效等級：/;
function parseEnable(text) {
  const value = String(text ?? '');
  if (!ENABLE_HEAD.test(value)) return null;
  const rows = value.split('\n').map(line => line.match(ENABLE_LINE)).filter(Boolean)
    .map(([, label, type, skill]) => ({ label, type, skill })).filter(row => row.skill !== '無');
  return rows.length ? rows : null;
}

// sk：「ˇ般若行步 (banro-step)              - 初學乍練  18/   105 ( 29%)」→ { 般若行步: 18 }
const SK_LINE = /^[\sˇ*　]*(\S+?)\s*\([a-z0-9-]+\)\s*-\s*\S+\s+(\d+)\s*\//;
function parseSkills(text) {
  const levels = {};
  String(text ?? '').split('\n').forEach(line => {
    const match = line.match(SK_LINE);
    if (match) levels[match[1]] = Number(match[2]);
  });
  return levels;
}

// 練功升級：「你的「飛燕穿雲鞭」進步了！」
const LEVEL_UP = /你的「([^」]+)」進步了！/g;
const parseLevelUps = text => [...String(text ?? '').matchAll(LEVEL_UP)].map(match => match[1]);

// 要顯示的三門：內功、主技能（類別第一個字＝主要武器第一個字，拳套→拳腳）、輕功，照這個順序；enable 沒有的略過
function tracked(enabled, mainWeapon) {
  const list = Array.isArray(enabled) ? enabled : [];
  const weapon = typeof mainWeapon === 'string' ? mainWeapon.slice(0, 1) : '';
  return [
    list.find(row => row.type === 'force'),
    weapon ? list.find(row => row.label?.startsWith(weapon)) : undefined,
    list.find(row => row.type === 'dodge'),
  ].filter(Boolean);
}

// 讀回儲存的值：形狀不對的部分丟掉
function normalize(value) {
  const enabled = Array.isArray(value?.enabled)
    ? value.enabled.filter(row => ['label', 'type', 'skill'].every(key => typeof row?.[key] === 'string' && row[key])).map(({ label, type, skill }) => ({ label, type, skill }))
    : [];
  const levels = {};
  if (value?.levels && typeof value.levels === 'object') {
    Object.entries(value.levels).forEach(([name, level]) => { if (Number.isInteger(level) && level >= 0) levels[name] = level; });
  }
  return { enabled, levels };
}

// state：{ enabled, levels }；ups：{ 技能名稱: 升級的時間 }。回 [{ skill, level, up }]，level 讀不到是 null
const view = (state, mainWeapon, ups, now) => tracked(state.enabled, mainWeapon).map(({ skill }) => ({
  skill,
  level: Number.isInteger(state.levels[skill]) ? state.levels[skill] : null,
  up: Number.isFinite(ups?.[skill]) && now - ups[skill] < UP_MS,
}));

// 一批輸出套到 state：回新的 state 與這次升級的技能（不改輸入）
function apply(state, text) {
  const enabled = parseEnable(text) ?? state.enabled;
  const levels = { ...state.levels };
  const ups = [];
  Object.entries(parseSkills(text)).forEach(([name, level]) => {
    if (Number.isInteger(levels[name]) && level > levels[name]) ups.push(name);
    levels[name] = level;
  });
  parseLevelUps(text).forEach(name => {
    if (Number.isInteger(levels[name])) levels[name] += 1;
    ups.push(name);
  });
  return { state: { enabled, levels }, ups };
}

const STYLE = `
  .skill-levels { box-sizing: border-box; padding: 3px 6px; margin-bottom: 6px; font-size: 14px;
    background: #222222; border: 1px dashed #BBBBBB; color: rgb(229, 229, 229); font-variant-numeric: tabular-nums; }
  .skill-levels[hidden] { display: none; }
  /* 只在置頂浮窗裡顯示（宿主帶 data-pip） */
  :host(:not([data-pip])) .skill-levels { display: none; }
  .skill-levels .sep { opacity: 0.5; margin: 0 4px; }
  .skill-levels .up { color: #4ddc7a; font-weight: 600; margin-left: 2px; }
`;

function attach(root, { now = () => Date.now() } = {}) {
  const line = Object.assign(document.createElement('div'), { className: 'skill-levels', hidden: true });
  root.append(Object.assign(document.createElement('style'), { textContent: STYLE }));
  const stats = root.querySelector('.stats');
  if (stats) stats.after(line); else root.querySelector('.body').prepend(line);

  let state = { enabled: [], levels: {} };
  let mainWeapon = '';
  let touched = false;
  const ups = {};
  let upTimer = null;

  function render() {
    const rows = view(state, mainWeapon, ups, now());
    line.hidden = !rows.length;
    line.replaceChildren(...rows.flatMap(({ skill, level, up }, index) => {
      const parts = [];
      if (index) parts.push(Object.assign(document.createElement('span'), { className: 'sep', textContent: '｜' }));
      parts.push(document.createTextNode(`${skill} ${level ?? '—'}`));
      if (up) parts.push(Object.assign(document.createElement('span'), { className: 'up', textContent: '↑' }));
      return parts;
    }));
  }

  chrome.storage.local.get([STORE_KEY, 'mainWeapon']).then(data => {
    mainWeapon = typeof data.mainWeapon === 'string' ? data.mainWeapon : '';
    if (!touched) state = normalize(data[STORE_KEY]);
    render();
  }).catch(() => {});
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area !== 'local' || !changes.mainWeapon) return;
    mainWeapon = typeof changes.mainWeapon.newValue === 'string' ? changes.mainWeapon.newValue : '';
    render();
  });

  let buffer = '';
  let settle = null;
  function flush() {
    settle = null;
    const result = apply(state, buffer);
    buffer = '';
    if (JSON.stringify(result.state) === JSON.stringify(state) && !result.ups.length) return;
    touched = true;
    state = result.state;
    result.ups.forEach(name => { ups[name] = now(); });
    if (result.ups.length) {
      clearTimeout(upTimer);
      upTimer = setTimeout(render, UP_MS + 50);
    }
    render();
    Promise.resolve(chrome.storage.local.set({ [STORE_KEY]: state })).catch(() => {});
  }
  // 遊戲新增的文字（content.js 每批餵一次）
  // 輸出一直沒停（戰鬥洗版）時最多等 MAX_WAIT_MS 就解析，不讓暫存一直變長
  let firstAt = 0;
  function feed(text) {
    if (!text) return;
    if (!buffer) firstAt = now();
    buffer += text;
    clearTimeout(settle);
    if (now() - firstAt >= MAX_WAIT_MS) flush();
    else settle = setTimeout(flush, SETTLE_MS);
  }

  return { feed };
}

globalThis.CatworldSkillLevels = { STORE_KEY, UP_MS, parseEnable, parseSkills, parseLevelUps, tracked, normalize, view, apply, attach };
})();
