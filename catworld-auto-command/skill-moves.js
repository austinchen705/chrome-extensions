// 武功招式列表：玩家打 careers（或任何會印出「你所領悟的招式數目為」那一段的指令）時，在輸出下面插一塊，
// 依 skills-data.js（從 jrealm/the-cat-world 產生）把「已悟 N 招」的前 N 招列出來：招式名、傷害與傷害類型（依傷害上色）、
// 加內力的招式標內力加成與特效，並寫下一招要的武功與內功門檻。
// 資料只在 background 被問到時用（skills-data.js 約 170 KB，不隨每個遊戲分頁載入）；整個功能由設定頁「輔助功能」的
// 招式列表開關（chrome.storage.local.zapFeatures.skills）控制，缺值＝關閉。
(() => {
const HEADER = /你所領悟的招式數目為/;
// 「  全真劍法          :  5 招」；輸出被拆成節點時行與行可能沒有換行，所以不靠行首，直接在標題之後找「名稱 : N 招」
const LEARNED = /([^\s:：]+)\s*[:：]\s*(\d+)\s*招/g;

// 輸出文字 → [{ name, count }]；只看「你所領悟的招式數目為」之後的文字
function parseLearned(text) {
  const all = String(text ?? '').normalize('NFKC');
  const header = HEADER.exec(all);
  if (!header) return [];
  return [...all.slice(header.index + header[0].length).matchAll(LEARNED)].map(match => ({ name: match[1], count: Number(match[2]) }));
}

// 技能圖：sk 列出這些技能時，那一行下面多一列可點，點了顯示遊戲學會時印的字元圖（人名已換成「你」）。
// 鍵＝sk 裡括號中的英文 id；圖的格式同悟招圖（每行是 [文字, 顏色碼] 的陣列）。
// 凌波微步抄自使用者貼的學會訊息 HTML；第一段「段譽對著」的顏色碼不在貼上的內容裡，先用 H1。
const SKILL_ARTS = {
  'ling-po-step': {
    name: '凌波微步',
    lines: [
      [['   段譽對著', 'H1'], ['你', 'N7'], ['高聲吟誦', 'H1'], ['曹植', 'H7'], ['的', 'H1'], ['洛神賦：', 'H3']],
      [],
      [],
      [['      『體迅飛鳧，飄乎若神。凌波微步，羅襪生塵。', 'H7']],
      [['        動無常則，若危若安。進止難期，若往若還。', 'H3']],
      [['        轉眄流精，光潤玉顏。含辭未吐，氣若幽蘭。', 'H2']],
      [['                  華容婀娜，令我忘餐。』', 'H6']],
      [['        恭喜', 'H5'], ['你', 'H7'], ['領悟了凌波微步的奧義', 'H5']],
    ],
  },
};
const SK_HEADER = /你目前所學過的技能/;

// sk 輸出文字 → 有技能圖的技能 id（依出現順序）；沒有 sk 的標題就是 []
function skillArtsIn(text) {
  const all = String(text ?? '');
  const header = SK_HEADER.exec(all);
  if (!header) return [];
  const ids = [...all.slice(header.index).matchAll(/\(([\w-]+)\)/g)].map(match => match[1]);
  return [...new Set(ids)].filter(id => SKILL_ARTS[id]);
}

// background 用：只回被問到的武功（名稱完全相同），免得把整份資料送過去
function lookup(data, names) {
  const skills = {};
  [...new Set(names)].slice(0, 30).forEach(name => {
    const skill = data?.skills?.find(item => item.name === name);
    if (!skill) return;
    skills[name] = {
      forceName: skill.forceName,
      weapon: skill.type,
      levels: skill.levels.map(level => ({ self: level.self, force: level.force })),
      moves: skill.moves.map(move => ({ level: move.level, name: move.name, damage: move.damage, damageType: move.damageType, extra: move.extra, action: move.action })),
    };
  });
  return skills;
}

// 悟招訊息裡是哪一招（各武功的句型不同，所以拿整塊文字比對所有武功的招式名，名字至少 2 字）：
// 有招式名出現在 quoted（『…』「…」裡的字串）就只看那些；多招都比到取名字最長的；最長的還有不同的兩招就回 null。回 { skill, move } 或 null
function findMoveIn(data, text, quoted = []) {
  const body = String(text ?? '');
  const hits = [];
  for (const skill of data?.skills ?? []) {
    for (const move of skill.moves ?? []) {
      if ([...String(move.name)].length >= 2 && body.includes(move.name)) hits.push({ skill: skill.name, move: move.name });
    }
  }
  const inQuotes = hits.filter(hit => quoted.some(piece => String(piece).includes(hit.move)));
  const pool = inQuotes.length ? inQuotes : hits;
  const longest = Math.max(0, ...pool.map(hit => hit.move.length));
  const best = pool.filter(hit => hit.move.length === longest);
  const first = best[0];
  return first && best.every(hit => hit.skill === first.skill && hit.move === first.move) ? first : null;
}

// 傷害分級（顏色）：沒有傷害數字的（加內力、特效）另一色
const TIERS = [
  { min: 300, color: '#ff6b6b', second: '#ffd166', label: '300 以上紅金' },
  { min: 200, color: '#ffb347', second: '#ffe08a', label: '200 以上橘黃' },
  { min: 100, color: '#7bd88f', second: '#a8e6cf', label: '100 以上綠' },
  { min: 0, color: '#9aa5b1', second: '#c5ccd3', label: '其餘灰' },
];
const FORCE_COLOR = '#6cc4ff';
const FORCE_SECOND = '#a5d8ff';
// 招式名兩個字一個顏色、輪流換（雁行斜擊＝雁行／斜擊），同一級有兩個色系；其他文字用第一個顏色
const nameChunks = name => String(name ?? '').match(/[\s\S]{1,2}/g) ?? [];
// 指定逐字配色的招式（遊戲自己印這一招時每個字的顏色，ansi.css 的 XTerm 色碼）：打隨棍＝H5、H1、N7
const MOVE_NAME_COLORS = {
  打隨棍: ['#ff00ff', '#ff0000', '#e5e5e5'],
  打蛇隨棍: ['#ff00ff', '#00ff00', '#ff0000', '#e5e5e5'], // 技能資料裡的寫法多一個蛇
  對牛彈琴: ['#ff00ff', '#ffffff', '#e5e5e5', '#e5e5e5'], // 悟招訊息裡的『對牛彈琴』：H5、H7、N7、N7
  冰雪枯枝: ['#ffffff', '#ffffff', '#cdcd00', '#cdcd00'], // 雪山劍法第一招（不會有悟招訊息），照 qskill：H7、H7、N3、N3
};
const tierOf = damage => TIERS.find(tier => damage >= tier.min) ?? TIERS.at(-1);
// 傷害類型欄有時混著一長段說明（「傷勢。\n本來無效的一招…」），只留第一句
const cleanType = text => String(text ?? '').split(/。|\\n|\n/)[0].trim();

// 一門武功、已悟 count 招 → 畫面要的資料。arts：這門武功已存的悟招圖（招式名 → { lines, nameCodes }，move-arts.js 抓的），
// 有的話招式名用存的逐字顏色、動畫用存的字元圖，優先於內建的 MOVE_NAME_COLORS 與 move-fx.js 的 MOVE_ART
function describe(skill, count, arts = {}) {
  const artColors = code => globalThis.CatworldMoveFx?.ART_COLOR?.[code];
  const learned = skill.moves.slice(0, count).map(move => {
    const hasDamage = Number.isFinite(move.damage);
    const art = Object.hasOwn(arts, move.name) ? arts[move.name] : null;
    return {
      no: move.level,
      name: move.name,
      damage: hasDamage ? move.damage : null,
      type: cleanType(move.damageType),
      force: move.extra?.force ?? null,
      effect: move.extra?.effect ?? null,
      action: move.action ?? '',
      weapon: skill.weapon ?? '',
      color: hasDamage ? tierOf(move.damage).color : FORCE_COLOR,
      second: hasDamage ? tierOf(move.damage).second : FORCE_SECOND,
      ...(art ? { art: art.lines, chars: art.nameCodes.map(artColors) } : MOVE_NAME_COLORS[move.name] ? { chars: MOVE_NAME_COLORS[move.name] } : {}),
    };
  });
  const next = skill.moves[count];
  const need = skill.levels[count];
  return {
    count,
    total: skill.moves.length,
    moves: learned,
    next: next && need ? { no: next.level, name: next.name, self: need.self, force: need.force, forceName: skill.forceName } : null,
  };
}

// 招式名後面的數字部分（傷害、內力加成、特效）
function moveDetail(move) {
  const parts = [];
  if (move.damage !== null) parts.push(`傷害 ${move.damage}${move.type ? `（${move.type}）` : ''}`);
  if (move.force !== null) parts.push(`內力加成 ${move.force}`);
  if (move.effect) parts.push(`特效 ${move.effect}`);
  return parts.map(part => `　${part}`).join('');
}
const moveText = move => `${move.no}. ${move.name}${moveDetail(move)}`;

globalThis.CatworldSkillMoves = { SKILL_ARTS, skillArtsIn, parseLearned, lookup, findMoveIn, describe, moveText, tierOf, cleanType, nameChunks, MOVE_NAME_COLORS, TIERS, FORCE_COLOR, FORCE_SECOND };

const content = typeof document === 'undefined' ? null : document.getElementById('content');
if (!content || !globalThis.chrome?.storage?.local || !globalThis.chrome?.runtime?.sendMessage || !globalThis.CatworldZapMobs) return;

const OWN = 'data-catworld-skills';
const ARM_MS = 1500; // 標題出現之後，這麼久內新增的文字都接上去（輸出可能分批到）
const SETTLE_MS = 300;
const isOwn = node => Boolean((node.nodeType === 1 ? node : node.parentElement)?.closest?.(`[${OWN}]`));

let buffer = '';
let lastNode = null;
let timer = null;
let armedUntil = 0;

function line(box, text, color, indent = false) {
  const row = document.createElement('div');
  row.textContent = text;
  if (color) row.style.color = color;
  if (indent) row.style.paddingLeft = '1.5em';
  box.append(row);
}

// 點一招就在那一行下面播招式動畫（move-fx.js），同一塊列表一次只開一個；再點同一招重播
let player = null;
function showMove(row, move) {
  if (!globalThis.CatworldMoveFx) return;
  if (player?.row === row && player.node.isConnected) { player.replay(); return; }
  player?.stop();
  player?.node.remove();
  const holder = document.createElement('div');
  row.after(holder);
  const mounted = CatworldMoveFx.mount(holder, move);
  player = { ...mounted, row, node: holder };
}

// 一招一行：編號與後面的數字用第一個顏色，招式名兩個字一段、兩個顏色輪流
function moveRow(box, move) {
  const row = document.createElement('div');
  if (move.action && globalThis.CatworldMoveFx) {
    row.style.cursor = 'pointer';
    row.title = '點一下看招式動畫';
    row.setAttribute('data-catworld-move', move.name);
    // 點擊不傳給遊戲（遊戲會把焦點搶回輸入框）
    row.addEventListener('mousedown', event => event.stopPropagation());
    row.addEventListener('click', event => { event.stopPropagation(); showMove(row, move); });
  }
  row.style.paddingLeft = '1.5em';
  row.style.color = move.color;
  row.append(`${move.no}. `);
  const pieces = move.chars ? [...move.name] : nameChunks(move.name);
  pieces.forEach((chunk, i) => {
    const span = document.createElement('span');
    span.textContent = chunk;
    span.style.color = move.chars?.[i] ?? (i % 2 ? move.second : move.color);
    row.append(span);
  });
  row.append(moveDetail(move));
  box.append(row);
}

// 內建的悟招圖加上已存的，屬於這門武功的：招式名 → 圖（同一招以使用者自己的為準）
function artsOf(moveArts, skillName) {
  const found = {};
  Object.values({ ...globalThis.CatworldMoveArtsData, ...moveArts }).forEach(entry => { if (entry?.skill === skillName) found[entry.move] = entry; });
  return found;
}

function render(learned, reply, moveArts) {
  const box = document.createElement('div');
  box.setAttribute(OWN, '');
  Object.assign(box.style, { padding: '6px 0', margin: '6px 0', whiteSpace: 'pre-wrap' });
  line(box, `招式列表（顏色＝傷害：${TIERS.map(tier => tier.label).join('、')}；藍＝加內力；招式名兩個字換一個色；點招式看動畫）`, '#9aa5b1');
  if (!reply?.ok) {
    line(box, `查不到招式資料：${reply?.error ?? '沒有回應'}（extension 剛重新載入的話，請重新整理遊戲頁）`, '#ff8a7a');
  } else {
    learned.forEach(({ name, count }) => {
      const skill = reply.skills?.[name];
      if (!skill) { line(box, `${name}：資料裡沒有這門武功`, '#9aa5b1'); return; }
      const info = describe(skill, count, artsOf(moveArts, name));
      line(box, `${name}　已悟 ${info.count}／${info.total} 招`);
      info.moves.forEach(move => moveRow(box, move));
      if (info.next) line(box, `下一招 ${info.next.no}. ${info.next.name}：${name} ≥ ${info.next.self}、${info.next.forceName} ≥ ${info.next.force}`, '#9aa5b1', true);
    });
  }
  if (lastNode?.isConnected) lastNode.after(box);
  else content.append(box);
  box.scrollIntoView?.({ block: 'nearest' });
}

// sk 輸出下面：有技能圖的技能各一列，點了在那一列下面掃出圖（不畫出招動畫）
function renderSkillArts(ids) {
  const box = document.createElement('div');
  box.setAttribute(OWN, '');
  Object.assign(box.style, { padding: '6px 0', margin: '6px 0', whiteSpace: 'pre-wrap' });
  line(box, '技能圖（點技能名看學會時的圖）', '#9aa5b1');
  ids.forEach(id => {
    const art = SKILL_ARTS[id];
    const row = document.createElement('div');
    row.setAttribute('data-catworld-skillart', id);
    Object.assign(row.style, { paddingLeft: '1.5em', cursor: 'pointer', color: '#f3dc96' });
    row.title = '點一下看學會時的圖';
    row.textContent = `${art.name} (${id})`;
    row.addEventListener('mousedown', event => event.stopPropagation());
    row.addEventListener('click', event => { event.stopPropagation(); showMove(row, { name: art.name, art: art.lines, artOnly: true }); });
    box.append(row);
  });
  if (lastNode?.isConnected) lastNode.after(box);
  else content.append(box);
  box.scrollIntoView?.({ block: 'nearest' });
}

async function flush() {
  const text = buffer;
  buffer = '';
  const learned = parseLearned(text);
  const skillArts = skillArtsIn(text);
  if (!learned.length && !skillArts.length) return;
  try {
    const data = await chrome.storage.local.get(['zapFeatures', 'moveArts']);
    if (skillArts.length) {
      if (data.zapFeatures?.skills === true && globalThis.CatworldMoveFx) renderSkillArts(skillArts);
      if (!learned.length) return;
    }
    console.log('[catworld] 招式列表：偵測到招式數目的輸出', learned, data.zapFeatures?.skills === true ? '' : '（設定頁「輔助功能」的「招式列表」沒勾，所以不顯示）');
    if (data.zapFeatures?.skills !== true) return;
    let reply;
    try {
      reply = await chrome.runtime.sendMessage({ type: 'SKILL_MOVES', names: learned.map(item => item.name) });
    } catch (error) {
      reply = { ok: false, error: error?.message };
    }
    render(learned, reply, data.moveArts);
  } catch {
    // 連不上儲存（孤兒程式）：什麼都不做
  }
}

const observer = new MutationObserver(records => {
  const mine = records.filter(record => !isOwn(record.target));
  const text = CatworldZapMobs.textFromAdded(mine.flatMap(record => (record.type === 'characterData'
    ? [record.target.textContent || '']
    : Array.from(record.addedNodes, node => (isOwn(node) ? '' : node.textContent || '')))));
  if (HEADER.test(text) || SK_HEADER.test(text)) armedUntil = Date.now() + ARM_MS;
  if (Date.now() > armedUntil) return;
  buffer += `${text}\n`;
  const added = mine.flatMap(record => Array.from(record.addedNodes)).filter(node => !isOwn(node));
  if (added.length) lastNode = added[added.length - 1];
  clearTimeout(timer);
  timer = setTimeout(flush, SETTLE_MS);
});
observer.observe(content, { subtree: true, childList: true, characterData: true });
})();
