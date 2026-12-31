// 3D 地圖的場景資料層（不碰 DOM、不碰 three.js）：把遊戲地圖視窗裡一個區域（m-區域）的 innerHTML 與自己的位置，
// 轉成一份純資料的場景描述，給繪製層（map-3d-render.js）畫。房間座標與出口沿用 map-route.js 的 parseArea（和巡怪同一份），
// 標記字、顏色與通往別區的標記（class N6 的 <a>，parseArea 把它當空白）另外掃一遍；格子的算法和 parseArea 一致：
// 一個 <a> 或一個字元佔一格（全形空白也算一格）。
// 場景描述：{ area, rows, cols, rooms: [{ key, code, row, col, x, z, mark, color, exits }], roads: [{ from, to, oneWay }],
// portals: [{ row, col, x, z, mark }], self, players, mobs, targets, route }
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
  const { self = null, defaultChar = DEFAULT_CHAR, area = '' } = options;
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
  return {
    area: area || (rooms[0]?.key.split('/')[0] ?? ''),
    rows, cols, rooms,
    roads: roadsOf(byRoom),
    portals,
    self: self && byRoom[self] ? self : null,
    players: {},
    mobs: {},
    targets: [],
    route: [],
  };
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

// 場景裡從 from 走到 to 的路線（和巡怪同一份出口資料、同一個 route）：{ steps, rooms, command }，rooms 是沿途的房間鍵（不含起點）；
// 起點或終點不在場景裡、或單行道讓路走不通回 null；起點就是終點時 steps、rooms 是空的、command 是空字串
function routeTo(scene, from, to) {
  const graph = { rooms: Object.fromEntries(scene.rooms.map(room => [room.key, room])) };
  const steps = globalThis.CatworldMapRoute.route(graph, from, to);
  if (!steps) return null;
  const rooms = [];
  let at = from;
  steps.forEach(dir => { at = graph.rooms[at].exits[dir]; rooms.push(at); });
  return { steps, rooms, command: walkCommand(steps) };
}

globalThis.CatworldMap3d = { buildScene, routeTo, walkCommand };
})();
