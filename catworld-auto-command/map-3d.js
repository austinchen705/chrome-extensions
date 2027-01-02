// 3D 地圖的場景資料層（不碰 DOM、不碰 three.js）：把遊戲地圖視窗裡一個區域（m-區域）的 innerHTML 與自己的位置，
// 轉成一份純資料的場景描述，給繪製層（map-3d-render.js）畫。房間座標與出口沿用 map-route.js 的 parseArea（和巡怪同一份），
// 標記字、顏色與通往別區的標記（class N6 的 <a>，parseArea 把它當空白）另外掃一遍；格子的算法和 parseArea 一致：
// 一個 <a> 或一個字元佔一格（全形空白也算一格）。
// 場景描述：{ area, rows, cols, rooms: [{ key, code, row, col, x, z, mark, color, exits }], roads: [{ from, to, oneWay }],
// portals: [{ row, col, x, z, mark }], self, players, mobs, targets, route }；rooms 另有 recorded、updown（上下樓出口，見 withExits）
// x、z 是以整張圖中心為原點的格子座標；mark 是這間房的標記字（沒有標記是空字串）；roads 每一對房間只出現一次，
// oneWay 為 true 時只能從 from 走到 to；players、mobs、targets、route 由 map-3d-ui.js 補（房間鍵 → ID 清單、房間鍵 → 怪物名稱清單、
// 巡怪目標房間鍵清單、點選的房間走過去沿途的房間鍵清單）。
(() => {
if (globalThis.CatworldMap3d) return;

const ANCHOR = /<a\b([^>]*)>([\s\S]*?)<\/a>/y;
const ROOM_ID = /^m-(.+)-([^-]+)$/;
const COLOR = /\b([NH][0-7])\b/; // class 可以有好幾個（B5＝有玩家、標怪物的底色），顏色只認 N0～N7、H0～H7
const DEFAULT_CHAR = '□';

// 每個 <a> 的位置與屬性：{ row, col, id, cls, ch }；每一格的算法同 map-route.js 的 grid
function scanAnchors(html) {
  const anchors = [];
  let cols = 0;
  const lines = String(html ?? '').split('\n');
  lines.forEach((line, row) => {
    let col = 0;
    let i = 0;
    while (i < line.length) {
      ANCHOR.lastIndex = i;
      const match = line[i] === '<' ? ANCHOR.exec(line) : null;
      if (match) {
        anchors.push({
          row, col,
          id: /\bid="([^"]*)"/.exec(match[1])?.[1] ?? '',
          cls: /\bclass="([^"]*)"/.exec(match[1])?.[1] ?? '',
          ch: match[2].replace(/<[^>]*>/g, ''),
        });
        i = ANCHOR.lastIndex;
      } else {
        i += 1;
      }
      col += 1;
    }
    cols = Math.max(cols, col);
  });
  return { anchors, rows: lines.length, cols };
}

// 每一對房間只留一條路；兩邊都走得通是雙向，只有一邊走得通是單行道（from → to）
function roadsOf(rooms) {
  const roads = [];
  const seen = new Set();
  Object.values(rooms).forEach(room => Object.values(room.exits).forEach(to => {
    const pair = [room.key, to].sort().join('|');
    if (seen.has(pair)) return;
    seen.add(pair);
    const back = rooms[to] && Object.values(rooms[to].exits).includes(room.key);
    roads.push({ from: room.key, to, oneWay: !back });
  }));
  return roads;
}

// html：區域那一塊的 innerHTML；options.self＝自己所在房間的鍵（區域/房間，不在這張圖裡就是 null）、
// options.defaultChar＝這個區域沒標記的房間顯示的字（地圖標題列的 data-default-grid，沒給就是 □）
function buildScene(html, options = {}) {
  const { self = null, defaultChar = DEFAULT_CHAR, area = '', exits = {} } = options;
  const graph = globalThis.CatworldMapRoute.parseArea(html);
  const { anchors, rows, cols } = scanAnchors(html);
  const byKey = new Map();
  const portals = [];
  anchors.forEach(anchor => {
    const match = ROOM_ID.exec(anchor.id);
    if (!match) return;
    const isPortal = /\bN6\b/.test(anchor.cls);
    if (isPortal) portals.push({ row: anchor.row, col: anchor.col, x: anchor.col - cols / 2, z: anchor.row - rows / 2, mark: anchor.ch });
    else byKey.set(`${match[1]}/${match[2]}`, anchor);
  });
  const rooms = Object.values(graph.rooms).map(room => {
    const anchor = byKey.get(room.key);
    const ch = anchor?.ch ?? '';
    return {
      key: room.key,
      code: room.key.slice(room.key.lastIndexOf('/') + 1),
      row: room.row,
      col: room.col,
      x: room.col - cols / 2,
      z: room.row - rows / 2,
      mark: ch && ch !== DEFAULT_CHAR && ch !== defaultChar ? ch : '',
      color: COLOR.exec(anchor?.cls ?? '')?.[1] ?? 'H7',
      exits: { ...room.exits },
    };
  });
  const byRoom = Object.fromEntries(rooms.map(room => [room.key, room]));
  return withExits({
    area: area || (rooms[0]?.key.split('/')[0] ?? ''),
    rows, cols, rooms,
    roads: roadsOf(byRoom),
    portals,
    self: self && byRoom[self] ? self : null,
    players: {},
    mobs: {},
    targets: [],
    route: [],
  }, exits);
}

// 一串方向 → 要送給遊戲的指令：同方向連續合併（e e s → run 2e s）；只有一步就直接送方向，不加 run；沒有步驟回空字串
function walkCommand(steps) {
  if (steps.length === 0) return '';
  if (steps.length === 1) return steps[0];
  const parts = [];
  steps.forEach(dir => {
    const last = parts[parts.length - 1];
    if (last?.dir === dir) last.n += 1;
    else parts.push({ dir, n: 1 });
  });
  return `run ${parts.map(part => (part.n > 1 ? part.n : '') + part.dir).join(' ')}`;
}

// 出口指令（短的 u、d、nu、sd、nwu…，或遊戲出口行的全名 up、northup…）是不是「上下樓」：{ cmd, dir, up }，dir 是帶的方向（n、ne…；單純的上下是 null），
// up 為 true＝往上；不是上下樓回 null
const FULL = { north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw' };
function upDownOf(cmd) {
  const text = String(cmd ?? '').toLowerCase();
  let m = /^(?:(n|s|e|w|ne|nw|se|sw)?(u|d))$/.exec(text);
  if (m) return { cmd: String(cmd), dir: m[1] ?? null, up: m[2] === 'u' };
  m = /^(north|south|east|west|northeast|northwest|southeast|southwest)?(up|down)$/.exec(text);
  return m ? { cmd: String(cmd), dir: m[1] ? FULL[m[1]] : null, up: m[2] === 'up' } : null;
}

// 場景加上記下來的出口（exits：{ 房間鍵: [出口指令…] }，只有出口行裡有上下樓的房間才記）：每間房多 recorded（記下的全部出口，沒記錄是 null）與 updown（其中的上下樓）
function withExits(scene, exits = {}) {
  return {
    ...scene,
    rooms: scene.rooms.map(room => {
      const recorded = Array.isArray(exits[room.key]) ? exits[room.key].map(String) : null;
      return { ...room, recorded, updown: (recorded ?? []).map(upDownOf).filter(Boolean) };
    }),
  };
}

// 地圖上畫的是 dir 方向相連，實際要送的指令：這間房記下的出口裡沒有單純的 dir、卻有帶這個方向的上下樓（northup 這類），就送那個（記下來的寫法）；沒有記錄照舊
function stepCommand(room, dir) {
  if (!room?.recorded) return dir;
  if (room.recorded.some(cmd => cmd.toLowerCase() === dir || FULL[cmd.toLowerCase()] === dir)) return dir;
  return room.updown.find(item => item.dir === dir)?.cmd ?? dir;
}

// 場景裡從 from 走到 to 的路線（和巡怪同一份出口資料、同一個 route）：{ steps, rooms, command }，rooms 是沿途的房間鍵（不含起點）；
// steps 是實際要送的指令（有記下帶上下的出口就用它，見 stepCommand）；起點或終點不在場景裡、或單行道讓路走不通回 null；起點就是終點時 steps、rooms 是空的、command 是空字串
function routeTo(scene, from, to) {
  const graph = { rooms: Object.fromEntries(scene.rooms.map(room => [room.key, room])) };
  const dirs = globalThis.CatworldMapRoute.route(graph, from, to);
  if (!dirs) return null;
  const rooms = [];
  const steps = [];
  let at = from;
  dirs.forEach(dir => { steps.push(stepCommand(graph.rooms[at], dir)); at = graph.rooms[at].exits[dir]; rooms.push(at); });
  return { steps, rooms, command: walkCommand(steps) };
}

// 第一人稱同格的小人要排在面前的位置（鏡頭座標，前方是 -z、右邊是 +x）：最多 9 個（8 隻怪加 1 個玩家小人）。
// 5 個以內一排：左右攤開成淺淺的弧，中間的遠一點，距離約 0.7～0.8，腳也落在畫面裡（眼睛 0.42、地板 0.16），最邊邊的左右約 27°，不會跑出畫面；
// 超過 5 個分兩排：前排（row 0）一半（無條件進位），後排（row 1）在更遠的 1.15～1.3、墊高 0.1（y），站位和前排錯開，才不會被前排擋住
function frontSlots(count) {
  const n = Math.min(Math.max(count, 0), 9);
  const arc = (k, half, near, bow) => Array.from({ length: k }, (_, i) => {
    const x = k === 1 ? 0 : -half + 2 * half * i / (k - 1);
    return { x, z: -(near - bow * (x / half) ** 2) };
  });
  if (n <= 5) return arc(n, 0.48, 0.85, 0.1).map(slot => ({ ...slot, y: 0, row: 0 }));
  const front = Math.ceil(n / 2);
  const back = n - front;
  return [...arc(front, 0.48, 0.85, 0.1).map(slot => ({ ...slot, y: 0, row: 0 })), ...arc(back, 0.6, 1.35, 0.15).map(slot => ({ ...slot, y: 0.1, row: 1 }))];
}

// 遊戲印出的傷害句：「造成了 667 點割傷。」前面是這一招的描述（空行、上一句傷害或「( 狀態 )」行之後，第一個「你」或怪名開頭的句子就是主詞），
// 主詞以「你」開頭＝你打出去的（side 'out'）、以 names 裡某隻怪的名字開頭＝你被打的（'in'），認不出主詞就不算。只認「造成了 N 點」這一種寫法。
// 回 { events: [{ side, amount }], rest }：rest 是最後一句傷害之後的文字（沒有傷害句就是整段），呼叫端帶到下一次呼叫的前面，
// 一招的描述與傷害句被分在兩段輸出時才接得起來，也不會把同一句算兩次
function parseDamage(text, names = []) {
  const lines = String(text).split(/\r?\n/);
  const clean = line => line.replace(/^(?:>\s*)+/, '').trim();
  const events = [];
  let blockStart = 0;
  let restFrom = 0;
  lines.forEach((raw, i) => {
    const line = clean(raw);
    const hit = /^造成了\s*([\d,]+)\s*點/.exec(line);
    if (!hit) {
      if (!line || line.startsWith('(')) blockStart = i + 1;
      return;
    }
    // 主詞：這一段裡第一個「你」開頭或怪名開頭的句子；特攻連擊每段前面的招式標題（「牛蛇奧義擊之 ☆★☆★ 牛奔式」「飛燕十八擊 第 六 擊」）與「對手好像中了毒」這類狀態句跳過
    const isSubject = line => line.startsWith('你') || names.some(name => name && line.startsWith(name));
    const subject = lines.slice(blockStart, i).map(clean).find(isSubject) ?? '';
    const side = subject.startsWith('你') ? 'out' : names.some(name => name && subject.startsWith(name)) ? 'in' : null;
    const amount = Number(hit[1].replace(/,/g, ''));
    if (side && amount > 0) events.push({ side, amount });
    blockStart = i + 1;
    restFrom = i + 1;
  });
  return { events, rest: lines.slice(restFrom).join('\n') };
}

// 狀態句的描述對照表：同一句描述旁邊出現過的百分比都落在同一個 10% 區間（遊戲紀錄：力不從心 30.3～39.6%、似乎十分疲憊 50.9～59.4%），
// 所以描述和百分比量的是同一個值；值取區間中間，只收紀錄裡出現過的句子，用句子裡的關鍵片段比對
const STATUS_TABLE = [
  ['充滿活力，一點也不累', 100], ['有些疲憊，但是仍然十分有活力', 95], ['可能有些累了', 85], ['不太靈光，但是仍然有條不紊', 75], ['受了幾處傷', 75],
  ['氣喘吁吁', 65], ['氣喘噓噓', 65], ['十分疲憊，看來需要好好休息', 55], ['頭重腳輕', 45], ['傷痕累累', 45], ['力不從心', 35], ['相當重的傷', 35],
  ['眼看就要倒在地上', 25], ['半昏迷狀態', 15], ['奄奄一息', 15], ['風中殘燭', 5],
];

// 遊戲印出的怪物狀態句：「( 幫眾看起來已經力不從心了。 ) [39.3%]」（名字緊接描述，百分比不一定有）。
// 名字要是 names 裡的一個（長的先比，「高級幫眾」不會被「幫眾」吃掉）；「你」開頭是自己的狀態句、「( 載重 88% )」這類不是狀態句，都不算。
// 有百分比用它（限制在 0～100，estimated 為 false），沒有就用描述對照表（estimated 為 true），對不到這一筆不回。回 [{ name, pct, estimated }]，照出現順序
function parseMobStatus(text, names = []) {
  const sorted = [...new Set(names.filter(Boolean))].sort((a, b) => b.length - a.length);
  const result = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/^(?:>\s*)+/, '').trim();
    const match = /^\(\s*(.*?)\s*\)(?:\s*\[(\d+(?:\.\d+)?)%\])?$/.exec(line);
    const name = match && !match[1].startsWith('你') ? sorted.find(item => match[1].startsWith(item)) : null;
    if (!name) continue;
    if (match[2] !== undefined) { result.push({ name, pct: Math.min(100, Number(match[2])), estimated: false }); continue; }
    const row = STATUS_TABLE.find(([fragment]) => match[1].slice(name.length).includes(fragment));
    if (row) result.push({ name, pct: row[1], estimated: true });
  }
  return result;
}

// 天氣句：房間描述（空白開頭的縮排行，回聲與聊天不算）裡描寫天空的那一行。對照表照順序比，第一個符合的算；
// 已知句子：「天空中萬里無雲」「太陽掛在東方蔚藍的天空中…」「太陽正高掛在西方的天空中」「晨光下，白石峻峭…」（晴）、
// 「蔚藍的天上，白色的雲徐徐的伸著懶腰」「幾朵淡淡的雲彩妝點著清朗的天空」（多雲）、「天空雷電交加，嘩啦嘩啦地下著傾盆大雨」（雷雨）、「天空落下斑斑白雪」（雪）。
// 新句子補一列：[天氣, 正則]；雲與太陽要同一行有「天」才算，免得地名與物品描述誤判；萬里無雲要排在多雲前面
const WEATHER_TABLE = [
  ['storm', /雷電|雷聲|雷鳴|閃電|傾盆大雨|暴雨/],
  ['snow', /白雪|下雪|落雪|飄雪|雪花|大雪|細雪/],
  ['rain', /(?:下著|下起|飄著).{0,6}雨|[細小大驟]雨|雨絲|雨點|淅瀝/],
  ['night', /明月|月亮|月光|月色|彎月|星星|星光|繁星|星斗|夜空|夜色|夜幕|夜晚|黑夜/],
  ['clear', /萬里無雲/],
  ['cloudy', /(?=.*天)(?=.*雲)/],
  ['clear', /^晨光|(?=.*天)(?=.*(?:太陽|朝陽|旭日|烈日|夕陽|陽光))/],
];
// 回最後一行天氣句的天氣（'clear'、'cloudy'、'rain'、'storm'、'snow'、'night'），沒有天氣句回 null
function weatherOf(text) {
  let found = null;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    if (!/^[ \t\u3000]+\S/.test(raw)) continue;
    const line = raw.trim();
    const row = WEATHER_TABLE.find(([, pattern]) => pattern.test(line));
    if (row) found = row[0];
  }
  return found;
}

// 第一人稱站進去會換成室內的格子：室內種類 → 繪製層（map-3d-render.js）的家具表；標記字（驛 藥 當 武 商 錢 客 廟 賭 鑑 防 修 書 雜 馬 練 寵 占，客＝客店）是那間店，棧是客店（記成 roadside-inn），
// 'roadside-inn'（客店）、'guest-room'（客房）是房間標題記下來的。溫泉與木桶浴池的格子不算（它們有自己的池子）；標題優先於標記字
const INTERIOR_MARKS = new Set([...'驛藥當武商錢客廟賭鑑防修書雜馬練寵占']);
const MARK_KINDS = { 棧: 'roadside-inn' }; // 標記字不是自己那一種室內的店
const TITLE_INTERIORS = new Set(['roadside-inn', 'guest-room']);
// titled＝{ 房間鍵: 'roadside-inn' | 'guest-room' }、springKeys＝溫泉與木桶浴池的房間鍵；回 { 房間鍵: 室內種類 }
function interiorsOf(rooms, titled = {}, springKeys = []) {
  const pools = new Set(springKeys);
  const result = {};
  for (const room of rooms) {
    if (pools.has(room.key)) continue;
    const title = Object.hasOwn(titled, room.key) ? titled[room.key] : '';
    const kind = TITLE_INTERIORS.has(title) ? title : INTERIOR_MARKS.has(room.mark) ? room.mark : MARK_KINDS[room.mark] ?? '';
    if (kind) result[room.key] = kind;
  }
  return result;
}
// 碼頭（標記「碼」，戶外）的水往哪一邊伸：n、e、s、w 裡第一個沒有鄰房、沒有通往別區的標記、也沒有往那邊出口（含斜的）的方向；四邊都有就是空字串（棧橋留在自己格子裡）。
// 相鄰的房間隔兩格，水往外約三格、左右各一格多，所以看外面一、二格、左中右三行
function dockSide(room, rooms, portals = []) {
  const taken = new Set([...rooms, ...portals].map(at => `${at.row},${at.col}`));
  const exits = [...Object.keys(room.exits ?? {}), ...(room.updown ?? []).map(item => item.dir ?? '')]; // 記下來的上下坡出口（northup 這類）也算那一邊
  const STEP = { n: [-1, 0], e: [0, 1], s: [1, 0], w: [0, -1] };
  return Object.keys(STEP).find(side => {
    const [dr, dc] = STEP[side];
    if (exits.some(dir => dir.includes(side))) return false;
    return ![1, 2].some(out => [-1, 0, 1].some(across => taken.has(`${room.row + dr * out + dc * across},${room.col + dc * out + dr * across}`)));
  }) ?? '';
}
// 你站的格子的室內種類：只有第一人稱才有（俯視還是小房子），沒有是空字串
function inInterior(scene, mode) {
  return mode === 'first' && scene?.self && Object.hasOwn(scene.interiors ?? {}, scene.self) ? scene.interiors[scene.self] : '';
}
// 站在室內只看得到同一格的人：怪與玩家的各欄位只留自己這一格，其他欄位照舊（回新物件，不改原本的）
function hereOnly(scene) {
  const out = { ...scene };
  for (const field of ['mobs', 'mobArt', 'mobStates', 'players', 'playerArt', 'playerMounts']) {
    if (scene[field]) out[field] = Object.hasOwn(scene[field], scene.self) ? { [scene.self]: scene[field][scene.self] } : {};
  }
  return out;
}

// 一段輸出裡屬於房間內容的部分：出口行之後，到第一行不縮排的文字為止（指令回聲、下一個畫面的標題、sc／ca 的開頭…）。
// 輸出分批到時把上一次的 open 帶進來；回 { rows, open }
function roomRows(text, open = false) {
  const rows = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (/^\s*這裡(?:明顯的出口是|唯一的出口是)/.test(line)) open = true;
    else if (line.trim() && !/^\s/.test(line)) open = false;
    else if (open) rows.push(line);
  }
  return { rows: rows.join('\n'), open };
}

// 房間描述的人物列 → [{ id, mount }]：`名字騎著白馬(id)` 是有騎（mount＝馬的代號），以 (id) 結尾而沒寫騎著是沒騎（null）；id 轉小寫。
// 只看房間裡東西的行（縮排兩格，標記的是「 *  」）而且結尾是 (英文ID)（後面可以有 <狀態> 與 [動作]），戰鬥、出現、離開的句子沒有 (id) 就不算；怪物（※）、屍體、sc 的人物名稱列不算
const HORSES = { 白馬: 'white', 烏黑駒: 'black', 赤兔馬: 'redhare', 聖獸斯雷普尼爾: 'holy' };
const PERSON_ROW = /^(.*?)\(([A-Za-z][^()]*)\)\s*(?:<[^>]*>\s*)*(?:\[[^\]]*\]\s*)*$/;
const RIDING = /騎著(白馬|烏黑駒|赤兔馬|聖獸斯雷普尼爾)\s*$/;
function ridersOf(text) {
  const found = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const row = raw.normalize('NFKC');
    if (!/^(?: {2}| \* {2})\S/.test(row)) continue;
    const line = row.trim();
    if (line.startsWith('※') || /屍體|人物名稱/.test(line)) continue;
    const match = PERSON_ROW.exec(line);
    if (match) found.push({ id: match[2].trim().toLowerCase(), mount: HORSES[RIDING.exec(match[1])?.[1]] ?? null });
  }
  return found;
}

globalThis.CatworldMap3d = { roomRows, ridersOf, buildScene, routeTo, walkCommand, upDownOf, withExits, stepCommand, frontSlots, parseDamage, parseMobStatus, weatherOf, interiorsOf, dockSide, inInterior, hereOnly };
})();
