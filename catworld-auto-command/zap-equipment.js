// 鑑定出來的裝備（以及 view 身上裝備）的「此物名曰」區塊：不碰 DOM，content script 與測試共用。
//
// 區塊長這樣（標籤中間有空白；品階、屬性、潛能不一定有；屬性可多行、數值可為負）：
//   此物名曰 ：鋼盔甲，盔甲類防具
//   防 禦 力 ：37 / 37            （武器是「傷 害 力 ：48 / 48」）
//   屬    性 ：+2   行動
//   佩帶條件 ：[使用者 xxx，]經驗 60000
// 區塊之間會夾雜文字圖案、「特殊物品非無名裝備…」、「共鑑定…」這類行：不認得的行一律略過，
// 不能被當成屬性，也不能讓區塊切壞。
(() => {
if (globalThis.CatworldZapEquipment) return;

const HEADER = /此物名曰\s*[：:]\s*(.+?)\s*[，,]\s*(\S+類(?:武器|防具))/;
const WEAPON_PRIMARY = /傷\s*害\s*力\s*[：:]\s*(\d+)\s*\/\s*\d+/;
const ARMOR_PRIMARY = /防\s*禦\s*力\s*[：:]\s*(\d+)\s*\/\s*\d+/;
const ATTRIBUTE = /^\s*屬\s*性\s*[：:]\s*([+-]?\d+)\s+(\S+)\s*$/;
const NEED_EXP = /佩帶條件\s*[：:](?:\s*使用者\s*[^，,]+[，,])?\s*經驗\s*(\d+)/;

// 遊戲各處對同一個屬性的寫法不一致（補助／輔助、回復／恢復）
const normalizeAttrName = name => String(name ?? '').trim().replace(/補助/g, '輔助').replace(/回復/g, '恢復');

function parseEquipmentBlocks(text) {
  const blocks = [];
  let current = null;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const header = HEADER.exec(line);
    if (header) {
      current = {
        name: header[1].trim(),
        category: header[2],
        kind: header[2].endsWith('武器') ? 'weapon' : 'armor',
        primary: null,
        attrs: [],
        needExp: null,
        raw: line,
      };
      blocks.push(current);
      continue;
    }
    if (!current) continue;
    current.raw += `\n${line}`;
    const primary = (current.kind === 'weapon' ? WEAPON_PRIMARY : ARMOR_PRIMARY).exec(line);
    if (primary) current.primary = Number(primary[1]);
    const attribute = ATTRIBUTE.exec(line);
    if (attribute) current.attrs.push({ name: normalizeAttrName(attribute[2]), value: Number(attribute[1]) });
    const need = NEED_EXP.exec(line);
    if (need) current.needExp = Number(need[1]);
  }
  return blocks;
}

// ---- 比較 ----
// 規則（使用者定的：先比攻擊力／防禦力，再比附加屬性，相關屬性加分，主要數值差一點但屬性補得回來也推薦）：
// 主要數值相差不到 PRIMARY_GAP 時只比屬性分數；相差 PRIMARY_GAP 以上時，每 1 點主要數值換成 PRIMARY_WEIGHT 分，
// 和屬性分數的差距加在一起，總分大於 0 才算比較好（武器技能每點 3 分、相關屬性每點 2 分、其他每點 1 分、負值照扣）。
// 這些數字是設計者的猜測，之後依實際使用校準；現在都可以在設定頁「裝備比較計分」調整（chrome.storage.local.equipmentScore），
// 這裡的值是沒調過時的預設，沒有設定時行為和以前完全一樣。
const PRIMARY_GAP = 3;
const PRIMARY_WEIGHT = 4;
const SKILL_WEIGHT = 3;
const RELATED_WEIGHT = 2;
const OTHER_WEIGHT = 1;
const IGNORED_ATTRS = ['重量', '硬度', '潛能', '損修'];
const ALWAYS_RELATED = ['攻擊', '輔助氣恢復', '內功'];

// 計分規則（equipmentScore）：primaryGap 是整數點；五個數字都是 0 以上、有上限；ignored 是完全不計分的屬性、related 是任何人都算相關的屬性
// （清單可以是文字或陣列，名稱會照 normalizeAttrName 整理、去重；存了空清單就是真的沒有，沒存過才用預設）
const SCORE_MAX = { primaryGap: 100, weight: 1000 };
const SCORE_NAMES_MAX = 30;
const SCORE_NAME_LENGTH = 20;
const SCORE_DEFAULT = { primaryGap: PRIMARY_GAP, primaryWeight: PRIMARY_WEIGHT, skillWeight: SKILL_WEIGHT, relatedWeight: RELATED_WEIGHT, otherWeight: OTHER_WEIGHT, ignored: IGNORED_ATTRS, related: ALWAYS_RELATED };
function scoreNumber(value, max, fallback) {
  const number = value === '' || value == null ? NaN : Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(0, number)) : fallback;
}
function scoreNames(value, fallback) {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[、,，;；\n\r]+/) : null;
  if (!items) return [...fallback];
  const names = items.map(normalizeAttrName).filter(name => name !== '' && name.length <= SCORE_NAME_LENGTH);
  return [...new Set(names)].slice(0, SCORE_NAMES_MAX);
}
function normalizeScoreRule(raw) {
  return {
    primaryGap: Math.floor(scoreNumber(raw?.primaryGap, SCORE_MAX.primaryGap, SCORE_DEFAULT.primaryGap)),
    primaryWeight: scoreNumber(raw?.primaryWeight, SCORE_MAX.weight, SCORE_DEFAULT.primaryWeight),
    skillWeight: scoreNumber(raw?.skillWeight, SCORE_MAX.weight, SCORE_DEFAULT.skillWeight),
    relatedWeight: scoreNumber(raw?.relatedWeight, SCORE_MAX.weight, SCORE_DEFAULT.relatedWeight),
    otherWeight: scoreNumber(raw?.otherWeight, SCORE_MAX.weight, SCORE_DEFAULT.otherWeight),
    ignored: scoreNames(raw?.ignored, SCORE_DEFAULT.ignored),
    related: scoreNames(raw?.related, SCORE_DEFAULT.related),
  };
}
const RELATED_BY_WEAPON = {
  劍: ['劍術'], 刀: ['刀法'], 杖: ['棒法', '杖法'], 鞭: ['鞭法'], 拳套: ['拳術'], 暗器: ['暗器', '暗器使用'],
};

// 攻擊、輔助氣恢復、內功對任何人都算相關；主要武器類型沒設定或不認得時只有這三個
const relatedAttrNames = (mainWeapon, always = ALWAYS_RELATED) => [...always, ...(RELATED_BY_WEAPON[mainWeapon] ?? [])];

// 主要武器類型的武器技能屬性（劍→劍術…），沒設定或不認得時是空的
const skillAttrNames = mainWeapon => RELATED_BY_WEAPON[mainWeapon] ?? [];

// 三級權重：武器技能（skills）skillWeight、相關屬性清單（related）relatedWeight、其他 otherWeight；兩邊都在時用技能的；ignored 不計分
function scoreAttrs(attrs, related, rule = SCORE_DEFAULT, skills = []) {
  const weightOf = name => (skills.includes(name) ? rule.skillWeight : related.includes(name) ? rule.relatedWeight : rule.otherWeight);
  return attrs
    .filter(attr => !rule.ignored.includes(attr.name))
    .reduce((sum, attr) => sum + attr.value * weightOf(attr.name), 0);
}

const VERDICT_TEXT = { better: '比現在好，建議留下', keep: '屬性達門檻，建議留下', keepEqual: '相當，建議留下', worse: '比現在差', equal: '相當', none: '沒有基準可比' };

// baseline 是「同類別」現在穿的清單（呼叫端先依類別取出）；同類別有好幾件時（兩枚戒指）和最弱的那一件比，
// 這樣比較差的裝備不可能被標成比較好
function compareWithBaseline(candidate, baseline, { mainWeapon, exp, score } = {}) {
  const rule = normalizeScoreRule(score);
  const blocked = Number.isFinite(exp) && candidate.needExp !== null && candidate.needExp > exp;
  const none = { verdict: 'none', text: VERDICT_TEXT.none, reasons: [], against: null, blocked };
  const usable = (baseline ?? []).filter(item => item.primary !== null);
  if (candidate.primary === null || !usable.length) return none;
  const related = relatedAttrNames(mainWeapon, rule.related);
  const skills = skillAttrNames(mainWeapon);
  const weakest = usable
    .map(item => ({ item, score: scoreAttrs(item.attrs, related, rule, skills) }))
    .sort((a, b) => a.item.primary - b.item.primary || a.score - b.score)[0];
  const diff = candidate.primary - weakest.item.primary;
  const reasons = [];
  if (diff !== 0) reasons.push(`${candidate.kind === 'weapon' ? '傷害' : '防禦'} ${diff > 0 ? '+' : ''}${diff}`);
  const valueOf = (attrs, name) => attrs.find(attr => attr.name === name)?.value ?? 0;
  const names = [...new Set([...candidate.attrs, ...weakest.item.attrs].map(attr => attr.name))].filter(name => !rule.ignored.includes(name));
  names.forEach(name => {
    const delta = valueOf(candidate.attrs, name) - valueOf(weakest.item.attrs, name);
    if (delta > 0) reasons.push(`多了 ${name} +${delta}`);
    else if (delta < 0) reasons.push(`少了 ${name} ${-delta}`);
  });
  const scoreDiff = scoreAttrs(candidate.attrs, related, rule, skills) - weakest.score;
  const primaryPoints = Math.abs(diff) >= rule.primaryGap ? diff * rule.primaryWeight : 0;
  const decided = primaryPoints + scoreDiff;
  if (primaryPoints < 0 && decided > 0) reasons.push(`屬性補回：屬性 +${scoreDiff} 分，抵過主要數值少的 ${-primaryPoints} 分`);
  const verdict = decided > 0 ? 'better' : decided < 0 ? 'worse' : 'equal';
  return { verdict, text: VERDICT_TEXT[verdict], reasons, against: weakest.item.name, blocked };
}

// 附屬能力門檻（設定頁「附屬能力達到門檻就建議留下」，存在 chrome.storage.local.equipmentKeep）：
// 開著時，候選裝備只要有一條計分的屬性（重量、硬度、潛能、損修不算）數值達到門檻就標「留下」，
// 不管主要數值比不比得過、能不能穿；本來就「比現在好」的維持原判斷；沒有基準可比（verdict none）的不套用，維持 none。
// equal（設定頁「和現在穿的相當也建議留下」，預設關）：和現在穿的比是「相當」的也改判 keep（背包整理會留、商人算值得買）
// other（設定頁「沒得比的也看門檻」，預設關）：只用在整理（keepReason／pickKeepers）：不是主要武器職業的武器、沒有基準可比的裝備，有一條屬性達門檻也留
const KEEP_DEFAULT = { enabled: false, min: 10, equal: false, other: false };
function normalizeKeepRule(value) {
  const min = value?.min;
  return { enabled: value?.enabled === true, min: Number.isInteger(min) && min >= 1 ? min : KEEP_DEFAULT.min, equal: value?.equal === true, other: value?.other === true };
}
// 好幾條都達門檻時理由寫數值最大的那條
const keepHit = (attrs, keep, ignored) => (keep?.enabled ? attrs.filter(attr => !ignored.includes(attr.name) && attr.value >= keep.min).sort((a, b) => b.value - a.value)[0] : undefined);

function compareEquipment(candidate, baseline, { mainWeapon, exp, keep, score } = {}) {
  const result = compareWithBaseline(candidate, baseline, { mainWeapon, exp, score });
  const hit = keepHit(candidate.attrs, keep, normalizeScoreRule(score).ignored);
  if (hit && result.verdict !== 'better' && result.verdict !== 'none') return { ...result, verdict: 'keep', text: VERDICT_TEXT.keep, reasons: [`${hit.name} +${hit.value} 達門檻 ${keep.min}`, ...result.reasons] };
  if (keep?.equal && result.verdict === 'equal') return { ...result, verdict: 'keep', text: VERDICT_TEXT.keepEqual };
  return result;
}

// 整理背包時要不要留這件鑑定結果（巡怪的整理與去鑑定用），留就回理由、不留回 null：武器只比主要武器職業的（沒設定主要武器就不篩）；
// 比現在好或屬性達門檻的留下，開了「相當也建議留下」時相當的也留；比現在差的不留。不是主要武器的、沒有基準可比的（沒穿同類別、或沒讀過穿著）
// 預設不留，開了門檻與「沒得比的也看門檻」時有一條屬性達門檻就留
function keepReason(block, baseline, { mainWeapon, exp, keep, score } = {}) {
  const offMain = block.kind === 'weapon' && mainWeapon && !block.category.startsWith(mainWeapon);
  const result = offMain ? null : compareEquipment(block, baseline, { mainWeapon, exp, keep, score });
  if (result && (result.verdict === 'better' || result.verdict === 'keep')) return result.text;
  if (!keep?.other || (result && result.verdict !== 'none')) return null;
  const hit = keepHit(block.attrs, keep, normalizeScoreRule(score).ignored);
  return hit ? `${offMain ? '不是主要武器' : '沒有基準可比'}，${hit.name} +${hit.value} 達門檻 ${keep.min}，建議留下` : null;
}
// baselineOf(類別) 回該類別現在穿的清單
function pickKeepers(blocks, { baselineOf, ...options } = {}) {
  return blocks.filter(block => keepReason(block, baselineOf?.(block.category), options) !== null);
}

// ---- 基準（現在穿的裝備）----
// Store = { [類別]: [ { name, primary, attrs, needExp, readAt } ] }；同類別可能穿兩件（兩枚戒指），所以是清單
const toBaselineItem = (block, now) => ({
  name: block.name, primary: block.primary, attrs: block.attrs, needExp: block.needExp, readAt: now,
});

function replaceBaseline(blocks, now) {
  const store = {};
  blocks.forEach(block => {
    (store[block.category] ??= []).push(toBaselineItem(block, now));
  });
  return store;
}

function upsertBaseline(store, block, now) {
  const list = [...(store[block.category] ?? [])];
  const index = list.findIndex(item => item.name === block.name);
  const item = toBaselineItem(block, now);
  if (index >= 0) list[index] = item;
  else list.push(item);
  return { ...store, [block.category]: list };
}

// 按「讀取目前穿著」之後用：新讀到的更新；沒有回應的（被中斷、逾時）但還在穿著名單裡的，保留舊的；已經不在穿著名單的丟掉。
// 這樣讀到一半被中斷不會把整份基準換成只有幾件
function mergeBaseline(oldStore, blocks, expectedNames, now) {
  const store = replaceBaseline(blocks, now);
  Object.entries(oldStore ?? {}).forEach(([category, list]) => {
    list.forEach(item => {
      const fresh = (store[category] ?? []).some(entry => entry.name === item.name);
      if (!fresh && expectedNames.includes(item.name)) (store[category] ??= []).push(item);
    });
  });
  return store;
}

// 差異讀取（登入或換裝後自動讀取）：穿著清單 worn（parseWornHtml）依名稱和基準比。
// kept＝基準裡現在還穿著的（同名多件各配一件，沒穿了的丟掉）；toView＝現在穿著、基準裡沒有的（只有這些要 view）
function diffWorn(store, worn) {
  const wornLeft = {};
  worn.forEach(item => { wornLeft[item.name] = (wornLeft[item.name] ?? 0) + 1; });
  const kept = {};
  const have = {};
  Object.entries(store ?? {}).forEach(([category, list]) => {
    list.forEach(item => {
      if (!(wornLeft[item.name] > 0)) return;
      wornLeft[item.name] -= 1;
      have[item.name] = (have[item.name] ?? 0) + 1;
      (kept[category] ??= []).push(item);
    });
  });
  const toView = worn.filter(item => !(have[item.name] > 0 && have[item.name]--));
  return { kept, toView };
}

// 把新讀到的區塊加進基準（不動已有的；diffWorn 之後用，同名舊件不能被當成「更新」蓋掉）
function addBaseline(store, blocks, now) {
  const next = { ...store };
  blocks.forEach(block => { next[block.category] = [...(next[block.category] ?? []), toBaselineItem(block, now)]; });
  return next;
}

// 自動讀取穿著（設定頁，存在 chrome.storage.local.equipAutoRead）：開關預設關；換裝指令清單用「、」（或逗號）分開、轉小寫去重，
// 空的就用預設
const AUTO_READ_COMMANDS = ['wear', 'wield', 'remove', 'unwield'];
function normalizeAutoRead(value) {
  const raw = value?.commands;
  const names = (Array.isArray(raw) ? raw : String(raw ?? '').split(/[、,，\s]+/)).map(name => String(name).trim().toLowerCase()).filter(Boolean);
  const commands = [...new Set(names)];
  return { enabled: value?.enabled === true, commands: commands.length ? commands : AUTO_READ_COMMANDS };
}
// 送出的指令（可含 ; 分開的好幾段）有任何一段的第一個字在清單裡就算換裝
const isEquipCommand = (text, commands) => String(text ?? '').split(';').some(part => commands.includes(part.trim().split(/\s+/)[0].toLowerCase()));

// 背包（i）輸出裡穿著的行：有「ˇ」標記，同一行有 view #編號 的連結（武器是 unwield）。
// 名稱常被 <span> 拆開（「金線」＋「手套」），去掉標籤後取到「(英文 id)」之前。
// 呼叫端給的是幾秒內所有輸出接起來的緩衝，房間一直有人說話時緩衝不會清，玩家先前自己打的 i 還留在裡面，
// 所以只看最後一次背包標題之後的內容，不然新舊兩份清單接在一起、每件都會 view 兩次
const INVENTORY_HEADER = '你身上帶著下列這些東西';
function parseWornHtml(html) {
  const worn = [];
  const buffer = String(html ?? '');
  const start = buffer.lastIndexOf(INVENTORY_HEADER);
  for (const line of (start >= 0 ? buffer.slice(start) : buffer).split(/\r?\n/)) {
    const id = /target="view #(\d+)"/.exec(line)?.[1];
    if (!line.includes('ˇ') || !id) continue;
    const text = line.replace(/<[^>]*>/g, '');
    const name = /ˇ\s*([^(\s]+?)\s*\(/.exec(text)?.[1];
    if (name) worn.push({ name, id, weapon: /target="unwield #/.test(line) });
  }
  return worn;
}

// ---- 鑑定過程追蹤 ----
// 「你想請…鑑定所有無名物」到「共鑑定…樣無名物」之間出現的區塊是候選（要和基準比），之外的區塊（自己 view 的）
// 只用來更新基準。區塊可能跨封包：新增的文字先放進緩衝，呼叫端靜止一小段時間後呼叫 flush 才一次解析。
const RUN_START = /你想請[^\n]{0,12}鑑定所有無名物/;
const RUN_END = /共鑑定[^\n，。]{0,8}樣無名物/;

function createTracker({ runTimeoutMs = 30000 } = {}) {
  let segments = [];
  let inRun = false;
  let lastActivity = 0;
  let worn = [];
  // 開始句與結束句可能被切在兩個封包之間（「共鑑定一」＋「樣無名物…」）：保留上一批最後幾個字，
  // 比對標記時接在新文字前面（標記不會跨行，所以這幾個字夠了）
  let tail = '';
  const TAIL_CHARS = 40;

  // 結束句一直沒來（斷線、被切壞）時，超過逾時就當這次鑑定已經結束，之後的區塊不再算候選
  const closeIfTimedOut = now => {
    if (inRun && now - lastActivity > runTimeoutMs) inRun = false;
  };

  function feed(text, now) {
    closeIfTimedOut(now);
    let rest = String(text ?? '');
    while (rest) {
      const hay = tail + rest;
      const marker = (inRun ? RUN_END : RUN_START).exec(hay);
      const markerEnd = marker ? marker.index + marker[0].length : -1;
      if (!marker || markerEnd <= tail.length) {
        segments.push({ text: rest, inRun });
        if (inRun && rest.includes('此物名曰')) lastActivity = now;
        tail = hay.slice(-TAIL_CHARS);
        return;
      }
      const cut = markerEnd - tail.length;
      const head = inRun ? rest.slice(0, cut) : rest.slice(0, Math.max(0, marker.index - tail.length));
      if (head) segments.push({ text: head, inRun });
      if (inRun && head.includes('此物名曰')) lastActivity = now;
      inRun = !inRun;
      if (inRun) lastActivity = now;
      rest = rest.slice(cut);
      tail = '';
    }
  }

  function flush(now = Date.now()) {
    closeIfTimedOut(now);
    const groups = [];
    segments.forEach(segment => {
      const last = groups[groups.length - 1];
      if (last && last.inRun === segment.inRun) last.text += segment.text;
      else groups.push({ ...segment });
    });
    segments = [];
    const result = { candidates: [], passive: [] };
    groups.forEach(group => {
      result[group.inRun ? 'candidates' : 'passive'].push(...parseEquipmentBlocks(group.text));
    });
    return result;
  }

  return {
    feed,
    flush,
    running: now => inRun && now - lastActivity <= runTimeoutMs,
    setWorn: list => { worn = list; },
    wornNames: () => worn.map(item => item.name),
    isPassiveUpdatable: name => worn.filter(item => item.name === name).length === 1,
  };
}

globalThis.CatworldZapEquipment = {
  PRIMARY_GAP, IGNORED_ATTRS, SCORE_DEFAULT, normalizeScoreRule, normalizeAttrName, parseEquipmentBlocks, relatedAttrNames, skillAttrNames, scoreAttrs, normalizeKeepRule, compareEquipment, keepReason, pickKeepers,
  toBaselineItem, replaceBaseline, upsertBaseline, mergeBaseline, diffWorn, addBaseline, AUTO_READ_COMMANDS, normalizeAutoRead, isEquipCommand, parseWornHtml, createTracker,
};
})();
