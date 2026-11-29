// 從 zap 攻略站治裝篇（eq1-1…eq3-2 共 16 頁）產生 catworld-auto-command/zap-equip-data.js，當作內建的裝備資料（優先權最低）。
// 用法：node tools/gen-zap-equip-data.js                      （連網抓來源）
//       node tools/gen-zap-equip-data.js --from-dir <存檔資料夾>   （資料夾裡放 eq1-1.htm … eq3-2.htm）
// 不要手改產生的檔案。
const fs = require('fs');
const path = require('path');

const BASE = 'https://zap.muds.me';
// 頁面 → 類別後綴：武器頁的 zap 類別（劍類、拳套、暗器…）補「類武器」，防具頁補「類防具」
const PAGES = [
  ...['eq1-1', 'eq1-2', 'eq1-3', 'eq1-4', 'eq1-5', 'eq3-1'].map(page => [page, '類武器']),
  ...['eq2-1', 'eq2-2', 'eq2-3', 'eq2-4', 'eq2-5', 'eq2-6', 'eq2-7', 'eq2-8', 'eq2-9', 'eq3-2'].map(page => [page, '類防具']),
];
const MIN_ROWS = 400;
const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const cellText = html => html.replace(/<[^>]*>/g, '').replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replace(/&([a-z]+);/gi, (whole, name) => ENTITIES[name.toLowerCase()] ?? whole).replace(/\s+/g, ' ').trim();
const toNumber = text => (/^\d+(\.\d+)?$/.test(text) ? Number(text) : null);

// 一頁的 HTML → [[名稱, 類別, 主要數值或 null, 經驗]]。欄位位置由表頭列（含「名稱」的那一列）決定，不用固定位置：
// 主要數值是「實際傷害力」或「實際防禦力」那一欄，不是純數字（例如鐵鞭、暗器的「硬度」列）就是 null；經驗不是純數字的列略過。
// 同名取經驗較高的（保守：寧可漏掉建議，也不建議穿不了的）
function parseZapEquip(html, suffix) {
  const found = new Map();
  let cols = null;
  String(html).split(/<tr[\s>]/i).slice(1).forEach(row => {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(match => cellText(match[1]));
    if (cells.includes('名稱')) {
      cols = { category: cells.indexOf('類別'), name: cells.indexOf('名稱'), exp: cells.indexOf('經驗'), primary: cells.findIndex(cell => cell === '實際傷害力' || cell === '實際防禦力') };
      return;
    }
    if (!cols || cols.name < 0 || cols.exp < 0) return;
    const name = cells[cols.name];
    const exp = toNumber(cells[cols.exp] ?? '');
    const zapCategory = cells[cols.category];
    if (!name || exp === null || !zapCategory) return;
    const category = zapCategory.replace(/類$/, '') + suffix;
    const primary = cols.primary >= 0 ? toNumber(cells[cols.primary] ?? '') : null;
    const old = found.get(name);
    if (!old || exp > old[3]) found.set(name, [name, category, primary, exp]);
  });
  return [...found.values()];
}

// 好幾頁合併，同名一樣取經驗較高的
function mergeZapEquip(lists) {
  const all = new Map();
  lists.flat().forEach(item => {
    const old = all.get(item[0]);
    if (!old || item[3] > old[3]) all.set(item[0], item);
  });
  return [...all.values()];
}

async function main() {
  const dirIndex = process.argv.indexOf('--from-dir');
  const lists = [];
  for (const [page, suffix] of PAGES) {
    let html;
    if (dirIndex >= 0) html = fs.readFileSync(path.join(process.argv[dirIndex + 1], `${page}.htm`), 'utf8');
    else {
      const response = await fetch(`${BASE}/${page}.htm`);
      if (!response.ok) throw new Error(`${BASE}/${page}.htm 回應 ${response.status}`);
      html = await response.text();
    }
    const list = parseZapEquip(html, suffix);
    if (!list.length) throw new Error(`${page} 解析不出任何裝備，來源可能壞了，不覆寫`);
    lists.push(list);
  }
  const items = mergeZapEquip(lists);
  if (items.length < MIN_ROWS) throw new Error(`只解析出 ${items.length} 件裝備（至少要 ${MIN_ROWS}），來源可能壞了，不覆寫`);
  fs.writeFileSync(path.join(__dirname, '..', 'catworld-auto-command/zap-equip-data.js'), `// 由 tools/gen-zap-equip-data.js 從 zap.muds.me 治裝篇產生，不要手改。每列：[名稱, 類別, 主要數值或 null, 經驗]
globalThis.CatworldZapEquipData = [
${items.map(item => '  ' + JSON.stringify(item)).join(',\n')},
];
`);
  console.log(`zap-equip-data.js：${items.length} 件`);
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exit(1); });
module.exports = { parseZapEquip, mergeZapEquip, PAGES };
