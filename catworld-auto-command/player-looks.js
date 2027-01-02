// 3D 地圖的玩家外觀：設定頁「玩家外觀」清單（儲存鍵 map3dPlayerLooks，原樣的文字，一行 `玩家ID = 外觀`）的解析，
// 和沒寫的玩家怎麼決定外觀。純函式，不碰 DOM 與 chrome.*（content script 與設定頁共用）。
// 外觀名：角色動畫已有的五個外觀（SKINS：清單上的名字 → 角色動畫的外觀名）與三個通用角色（GENERIC：`nearby-players` 圖由左到右）。
(() => {
const KEY = 'map3dPlayerLooks';
const GENERIC = Object.freeze(['少俠', '和尚', '女俠']);
const SKINS = Object.freeze({ Fenrir: 'Fenrir', Mukoda: 'Mukoda', 竹筍: '筍大', 馬: '小馬怪', 猴: '猴大' });
const NAMES = [...Object.keys(SKINS), ...GENERIC];
const isLook = name => GENERIC.includes(name) || Object.hasOwn(SKINS, name);

// 解析清單：{ map: Map(玩家ID → 外觀名), problems: [{ line, text, reason }] }（line 從 1 算）。
// 空行略過；`=` 與全形 `＝` 都可以；不能用的行（沒有 =、沒有 ID、沒有外觀、外觀名不在清單）報 problem 且不收；
// 同一個 ID 寫了好幾行，以最後一個能用的為準，前面被蓋掉的行報「重複」
function parse(text) {
  const map = new Map();
  const problems = [];
  const where = new Map(); // 玩家ID → 現在收的那一行 { line, text }
  String(typeof text === 'string' ? text : '').split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const cut = trimmed.search(/[=＝]/);
    const id = cut < 0 ? '' : trimmed.slice(0, cut).trim().toLowerCase(); // 遊戲的玩家 ID 都是小寫，打成大寫也算同一個人
    const look = cut < 0 ? '' : trimmed.slice(cut + 1).trim();
    const problem = reason => problems.push({ line, text: trimmed, reason });
    if (cut < 0) return problem('缺少「=」，要寫成「玩家ID = 外觀」');
    if (!id) return problem('「=」前面沒有玩家 ID');
    if (!look) return problem('「=」後面沒有外觀');
    if (!isLook(look)) return problem(`不認得外觀「${look}」，可以寫：${NAMES.join('、')}`);
    if (where.has(id)) problems.push({ ...where.get(id), reason: `玩家 ID「${id}」重複，以後面的行為準` });
    map.set(id, look);
    where.set(id, { line, text: trimmed });
  });
  problems.sort((a, b) => a.line - b.line);
  return { map, problems };
}

// FNV-1a（32 位元）：只看這一個玩家的 ID，同一個人每次、每台電腦都一樣，不受同房的其他人影響
function hash(id) {
  let value = 2166136261;
  for (let i = 0; i < id.length; i += 1) value = Math.imul(value ^ id.charCodeAt(i), 16777619) >>> 0;
  return value;
}

// 這個玩家的外觀名：清單上有就用，沒有就依 ID 雜湊落在三個通用角色之一
function lookOf(id, map) {
  const key = String(id).toLowerCase();
  return map?.get(key) ?? GENERIC[hash(key) % GENERIC.length];
}

// 給角色動畫 playerSprite 的：通用角色是它在圖上的欄（{ generic }），其他是角色動畫的外觀名（{ skin }）
function spriteTarget(id, map) {
  const look = lookOf(id, map);
  const generic = GENERIC.indexOf(look);
  return generic >= 0 ? { generic } : { skin: SKINS[look] };
}

globalThis.CatworldPlayerLooks = { KEY, GENERIC, SKINS, parse, lookOf, spriteTarget };
})();
