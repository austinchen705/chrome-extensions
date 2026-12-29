// 去鑑定：玩家站在 waiter 按面板的「去鑑定」，從 waiter 走到衰老頭、逐件鑑定身上的無名物品（ID unknown object）、再走回 waiter；
// 鑑定完用背包差異認出這一趟新出現的東西，判斷去留：好的給小號（沒小號就 secure），不要的賣給商人。
// 引擎不碰 DOM 與 chrome.*：讀背包、送指令、抓輸出、讀位置、讀設定、警報都由呼叫端（content.js）傳入（create(deps)）。
// 判斷一律用輸出字樣與背包 ID，每一步都等遊戲回應，等不到就逾時失敗，不靠固定秒數。
(() => {
if (globalThis.CatworldAppraise) return;

const SETTINGS_KEY = 'appraiseSettings';
const DEFAULTS = {
  oldmanTrip: 'run e 5n 2o sw t su 3w t 3n 2w;push 牆壁',
  oldmanBack: 'run o 2e 3s o 3e nd o ne 2t 5s w',
  barleyTrip: 'run e 5n 2o sw 2w t w 2n nd ne nd e t e s w n',
  barleyBack: 'run s e n w o w su sw su 2s e o 2e ne 2t 5s w',
  identifyTrip: 'run e 5n 2o se t 2e nd 3n t 6s e 2n;push 櫃子;identify all',
  identifyBack: 'run w 5n o 3s su 2w o nw 2t 5s w',
  altTrip: '', // 小號不在 waiter 時，waiter 走到小號；空白＝小號在 waiter，不移動
  altBack: '',
  sellTrip: 'run 2e',
  sellBack: 'run 2w',
  repairTrip: '', // 修理：waiter 走到修理師；三欄都空白＝不修理
  repairCommand: '', // 修理的指令（可以用 ; 寫好幾個）
  repairBack: '', // 修理師走回 waiter
};
const BARLEY_ID = 'roasted barley';
const BARLEY_ROOM = '龍門客棧'; // 去程走到後房名行是「龍門客棧 - 」
const UNKNOWN_OBJECT = 'unknown object';
const HERB_ID = 'unknown herb'; // 一律給小號
const GIVE_REPLY = /你給/;
const SECURE_REPLY = /標記完成/;
const PUT_REPLY = /你將.+放進/;
const PUT_FAIL = /裝不下|滿|放不|只能|沒有|找不到|什麼|不能/;
const MISSING = /沒有這樣東西|並沒有這個東西/; // 遊戲不認這個寫法（黃金拳套的 golden glove 叫不到、GLOVE 叫得到）
const ALIAS_TRIES = 3; // 換別名最多試幾個
const CATEGORY_IDS = new Set(['EQUIP', 'WEAPON', 'ARMORS', 'ITEM']); // 很多東西共用的分類別名，放最後試
const SELL_REPLY_ALL = /你把.+?賣掉/g;
const REPLY_MS = 15000; // 送出鑑定或給糌粑後最久等這麼久的回應
const STEP_MS = 120000; // 一段路線的巨集最久等這麼久才送完
const QUIET_MS = 1000; // 路線送完後，再等這麼久沒有新輸出才算走到
const IDENTIFY_QUIET_MS = 3000; // identify all 送完到鑑定結果印出來可能隔一下，靜止要等久一點才算鑑定完
const QUIET_MAX_MS = 10000; // 輸出一直不停時最多等這麼久
const IDENTIFY_MAX_MS = 20000; // identify all 的輸出很長，靜止的上限放寬
const ARRIVE_POLLS = 15; // 回程後確認回到起點：每 200 毫秒看一次，最多看這麼多次
const ARRIVE_POLL_MS = 200;
const QI_PER_STEP = 3; // 每走一步耗的氣
const QI_POLL_MS = 1000; // 氣不夠時每隔這麼久看一次
const QI_STALL_MS = 60000; // 氣沒有上升這麼久，有補氣指令就再送一次
const QI_HEAL_MAX = 3; // 補氣指令最多送這麼多次（含第一次）
const QI_GIVE_UP_MS = 180000; // 氣連續沒有上升這麼久就停止

// 設定：缺值、不是文字、空白都用預設（小號的去回程預設就是空白）
function normalizeSettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return Object.fromEntries(Object.entries(DEFAULTS).map(([key, fallback]) => {
    const value = typeof source[key] === 'string' ? source[key].trim() : '';
    return [key, value || fallback];
  }));
}

// 修理：修理的三欄有任何一欄有填才去
const repairOn = settings => Boolean(settings.repairTrip || settings.repairCommand || settings.repairBack);

// 一段路線（用 ; 分段）要走幾步：只算以 run 開頭的段落，後面每個空白分開的 token 是一步，開頭的數字是步數（5n＝5，沒數字＝1）；push、identify 等不算
function routeSteps(command) {
  return String(command ?? '').split(';').map(segment => segment.trim()).filter(segment => /^run\s/.test(segment))
    .reduce((sum, segment) => sum + segment.split(/\s+/).slice(1).filter(Boolean).reduce((steps, token) => steps + (/^\d+/.test(token) ? parseInt(token, 10) : 1), 0), 0);
}

// 說明頁：依設定一步一步列出這趟會做什麼（純函式，不碰 DOM，設定頁也能用）。
// settings 是去鑑定設定，context 是巡怪設定帶來的 { altId, giveIds, bagId, healMode, healCommand }；
// 每步 { text, command?, steps?, qi? }：steps、qi 是路線的步數與出發前要的氣，用 routeSteps 算，和實際檢查一致
function helpSteps(rawSettings, context = {}) {
  const settings = normalizeSettings(rawSettings);
  const { altId = '', giveIds = [], bagId = '', healMode = 'eat', healCommand = '' } = context;
  const list = [];
  const say = (text, command) => list.push(command === undefined ? { text } : { text, command });
  const walk = (text, command) => {
    const steps = routeSteps(command);
    list.push(steps ? { text, command, steps, qi: steps * QI_PER_STEP } : { text, command });
  };
  const healField = healMode === 'eat' ? '吃藥指令' : '休息時送的指令';
  say('設定在哪裡：各段路線在設定頁「設定」分頁 →「去鑑定」（改了就存，下次按「鑑定」生效）');
  say('小號的英文 ID、整理時一律給小號的物品、要留的東西放進的袋子：「地圖巡怪」→「負重與自動整理」');
  say(`補氣指令：「地圖巡怪」→「補氣與安全」的「${healField}」（依目前的補氣方式）`);
  say('站在 waiter 按「鑑定」，先送 i 看背包；沒有無名裝備也沒有無名物品就跳過鑑定，直接給小號、賣', 'i');
  walk('有無名裝備：走到高級鑑定師', settings.identifyTrip);
  say('路線最後鑑定身上全部無名裝備', 'identify all');
  walk('走回 waiter', settings.identifyBack);
  if (repairOn(settings)) {
    walk('修理裝備（每趟都修，沒有無名裝備也修）：走到修理師', settings.repairTrip);
    say('修理（不判斷成不成功，遊戲回應寫進紀錄）', settings.repairCommand || '（沒填修理的指令）');
    walk('走回 waiter', settings.repairBack);
  }
  walk('有無名物品、身上沒有糌粑：走到龍門客棧', settings.barleyTrip);
  say('買糌粑', 'buy 6');
  walk('走回 waiter', settings.barleyBack);
  walk('有無名物品：走到衰老頭', settings.oldmanTrip);
  say('逐件鑑定，每件等衰老頭回應', 'treasure unknown object');
  say('衰老頭不肯鑑定就給糌粑（一趟一次），再鑑同一件', 'give oldman barley');
  walk('走回 waiter', settings.oldmanBack);
  say('再看一次 i，只處理這一趟新出現的東西：好裝備（照裝備比較）、有功能的物品與鑲嵌物留下（填在「鑑定後不留的雜物」的除外），其餘裝備與雜物（含查不到去留的）賣掉', 'i');
  const always = [...new Map([HERB_ID, ...giveIds].map(id => [id.toLowerCase(), id])).values()];
  say(`一律給小號：${always.join('、')}`);
  if (bagId) say(`有袋子 ${bagId}：要留的與一律給的先放進袋子（不用走）；身上沒有這個袋子或放不進去，剩下的照下面${altId ? '給小號' : '用 secure 標記'}`, `put <ref> in ${bagId}`);
  if (altId) {
    if (settings.altTrip) walk('要留的東西給小號：走到小號', settings.altTrip);
    else say(`要留的東西給小號 ${altId}：小號在 waiter，不用走`);
    say(`給小號 ${altId}`, `give <ref> to ${altId}`);
    if (settings.altBack) walk('走回 waiter', settings.altBack);
  } else {
    say('沒設小號（到「地圖巡怪」→「負重與自動整理」填「小號的英文 ID」），留下的東西用 secure 標記留在身上', 'secure <ref>');
  }
  walk('身上還有沒 secure 的東西：走到商人', settings.sellTrip);
  say('全部賣掉（只有 secure 過的、穿著的不會賣；原本就帶著沒 secure 的也會賣）', 'sell all');
  walk('走回 waiter', settings.sellBack);
  say(`氣：每段路出發前要 步數 × ${QI_PER_STEP} 的氣，氣的上限不夠就停止`);
  const heal = String(healCommand ?? '').trim();
  if (heal) say(`氣不夠時送${healMode === 'eat' ? '吃藥' : '休息'}指令（巡怪設定），再等氣回到夠`, heal);
  else say('氣不夠時沒填補氣指令，站著等氣回來');
  return list;
}

// 背包（i 的輸出）裡 ID 是 unknown object 的總件數：每一行名稱開頭的中文數詞（「二件奇形怪狀的物品」＝2），穿著中的不算
function countUnknownObjects(inventoryText) {
  const Parse = globalThis.CatworldHuntParse;
  return Parse.parseInventory(inventoryText)
    .filter(item => !item.worn && item.id.toLowerCase() === UNKNOWN_OBJECT)
    .reduce((sum, item) => sum + Parse.quantityOf(item.name), 0);
}

// 背包（i 的輸出）裡沒穿著、名稱（去掉數詞與量詞）開頭是「無名」的裝備，例如「無名手套(unknown hands)」；不知名藥草不算
function unknownEquipment(inventoryText) {
  const { stripQuantifier } = globalThis.CatworldZapItems;
  return globalThis.CatworldHuntParse.parseInventory(inventoryText)
    .filter(item => !item.worn && stripQuantifier(item.name).startsWith('無名'));
}

// 物品名稱的比對鍵：去掉數詞與量詞、空白
const nameKey = name => globalThis.CatworldZapItems.stripQuantifier(String(name ?? '').normalize('NFKC')).replace(/\s+/g, '');
const itemKey = item => `${item.id.toLowerCase()}|${nameKey(item.name)}`;

// 這一趟新出現的東西：以 (ID, 去數詞量詞的名稱) 為鍵，把每一行的件數（Parse.quantityOf）加總，後（鑑定完）減前（鑑定前）> 0 的就是新增的件數；
// 回傳 after 裡沒標記、沒穿著的行，從背包後面往前排（照這個順序送 give／sell，同 ID 前面的 ref 才不會錯位），每行帶 key 與 take（這一行裡有幾件是新的）
function newItems(beforeText, afterText) {
  const Parse = globalThis.CatworldHuntParse;
  const totals = items => items.reduce((map, item) => map.set(itemKey(item), (map.get(itemKey(item)) || 0) + Parse.quantityOf(item.name)), new Map());
  const afterItems = Parse.parseInventory(afterText);
  const before = totals(Parse.parseInventory(beforeText));
  const need = new Map();
  totals(afterItems).forEach((count, key) => { if (count > (before.get(key) || 0)) need.set(key, count - (before.get(key) || 0)); });
  const picked = [];
  [...afterItems].reverse().forEach(item => {
    const key = itemKey(item);
    const left = need.get(key) || 0;
    if (item.marked || item.worn || !left) return;
    const take = Math.min(Parse.quantityOf(item.name), left);
    need.set(key, left - take);
    picked.push({ ...item, key, take });
  });
  return picked;
}

// 括號裡的 ID（failed）叫不到時改用的寫法：id 指令列的這件（名稱相同）的其他別名；
// 同一個別名前面有幾件也叫這個就加編號（照 id 的順序數，大小寫要相同），分類別名排最後
function aliasRefs(entries, name, failed) {
  // 一律給的東西 name 是 ID，名稱對不到就找別名裡有它的
  const byName = entries.findIndex(entry => nameKey(entry.name) === nameKey(name));
  const index = byName >= 0 ? byName : entries.findIndex(entry => entry.ids.some(id => id.toLowerCase() === String(name).toLowerCase()));
  if (index < 0) return [];
  const ids = entries[index].ids.filter(id => id.toLowerCase() !== String(failed).toLowerCase());
  const refs = ids.map(id => {
    const n = entries.slice(0, index + 1).filter(entry => entry.ids.includes(id)).length;
    return { ref: n === 1 ? id : `${id} ${n}`, category: CATEGORY_IDS.has(id) };
  });
  return [...refs.filter(item => !item.category), ...refs.filter(item => item.category)].map(item => item.ref);
}

// 背包裡有沒有糌粑（ID roasted barley）
const hasBarley = inventoryText => globalThis.CatworldHuntParse.parseInventory(inventoryText).some(item => item.id.toLowerCase() === BARLEY_ID);

// 衰老頭對 treasure 的回應：「衰老頭給你一隻奶茶兔吊飾。」→ ok（raw 是「給你」到句號前的原文，name 去掉數詞與量詞）；「衰老頭說道：給我看這個幹嘛…」→ refused；其他 null
const GIVEN = /衰老頭給你([^。\n]+)。/;
const REFUSED = /給我看這個幹嘛/;
function classifyAppraisal(text) {
  const given = GIVEN.exec(String(text ?? ''));
  if (given) return { kind: 'ok', raw: given[1], name: globalThis.CatworldZapItems.stripQuantifier(given[1]) };
  if (REFUSED.test(text)) return { kind: 'refused' };
  return null;
}
const BARLEY_GIVEN = /你拿出糌粑/;
const BARLEY_BOUGHT = /你買下一份糌粑/;

// Cancelled：被停止；Failure：這一趟失敗（訊息就是警報的內容）
class Cancelled extends Error {}
class Failure extends Error {}

function create(deps) {
  let state = null; // 進行中的那一趟（token）
  let last = { text: '', level: '' };
  let results = [];
  let identifyText = '';

  const say = (text, level = '') => { last = { text, level }; deps.notify(text); };
  const alive = token => { if (state !== token) throw new Cancelled(); };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  // 送一段指令／路線（巨集）並等它送完；等太久、送不出去算失敗
  async function run(command, token) {
    let timer;
    const timeout = new Promise(resolve => { timer = setTimeout(() => resolve('timeout'), STEP_MS); });
    const sent = await Promise.race([deps.send(command), timeout]);
    clearTimeout(timer);
    alive(token);
    if (sent === 'timeout') throw new Failure(`指令「${command}」等了 ${STEP_MS / 1000} 秒還沒有送完`);
    if (!sent) throw new Failure(`指令「${command}」送不出去`);
  }

  // 出發前確認氣夠走這段（步數 × QI_PER_STEP）：讀不到氣就不檢查；上限不夠失敗；不夠就送補氣指令（沒填就不送）、每秒看一次等到夠；
  // 氣 QI_STALL_MS 沒上升再送一次補氣指令（最多 QI_HEAL_MAX 次），QI_GIVE_UP_MS 都沒上升就失敗
  async function ensureQi(command, token) {
    const need = routeSteps(command) * QI_PER_STEP;
    let qi = need ? deps.qi() : null;
    if (!qi || qi.value >= need) return;
    if (qi.max < need) throw new Failure(`氣的上限 ${qi.max} 不夠走這段（要 ${need}）`);
    const heal = String((await deps.healCommand()) ?? '').trim();
    alive(token);
    let sends = 0;
    const heals = async () => { if (heal && sends < QI_HEAL_MAX) { sends += 1; await run(heal, token); } };
    let best = qi.value;
    let risen = Date.now();
    let sentAt = risen;
    say(`氣不夠，等到 ${need}（現在 ${qi.value}）`);
    await heals();
    while (true) {
      await sleep(QI_POLL_MS);
      alive(token);
      qi = deps.qi();
      if (!qi || qi.value >= need) return;
      const now = Date.now();
      if (qi.value > best) { best = qi.value; risen = now; sentAt = now; say(`氣不夠，等到 ${need}（現在 ${qi.value}）`); }
      if (now - risen >= QI_GIVE_UP_MS) throw new Failure(`氣一直沒有回來：要 ${need}，現在 ${qi.value}`);
      if (now - sentAt >= QI_STALL_MS) { sentAt = now; await heals(); }
    }
  }

  // 走一段路線：送完後等輸出靜止（走到了、push 的回應印完）；回傳從送出起抓到的全部輸出
  async function route(command, token, maxMs = QUIET_MAX_MS, quietMs = QUIET_MS) {
    await ensureQi(command, token);
    let text = '';
    let poke = null;
    const off = deps.watch(added => { text += added; poke?.(); });
    try {
      await run(command, token);
      await new Promise(resolve => {
        let timer = null;
        const cap = setTimeout(() => finish(), maxMs);
        const finish = () => { clearTimeout(timer); clearTimeout(cap); resolve(); };
        poke = () => { clearTimeout(timer); timer = setTimeout(finish, quietMs); };
        poke();
      });
      alive(token);
      return text;
    } finally {
      off();
    }
  }

  // 送一個指令，等輸出符合 classify；逾時回 { hit: null, text }
  async function converse(command, classify, token) {
    let text = '';
    let hit = null;
    let wake = null;
    let timer = null;
    const check = () => { hit ||= classify(text); if (hit && wake) wake(); };
    const off = deps.watch(added => { text += added; check(); });
    try {
      await run(command, token);
      check();
      if (!hit) await new Promise(resolve => { wake = resolve; timer = setTimeout(resolve, REPLY_MS); });
      alive(token);
      return { hit, text };
    } finally {
      off();
      clearTimeout(timer);
    }
  }

  // 失敗訊息用：遊戲會先印回剛打的指令（sent），跳過它與只有提示符號的行，才看得到遊戲真正回了什麼
  const firstLine = (text, sent = '') => text.split(/\r?\n/).map(line => line.trim().replace(/^>\s*/, '')).find(line => line && line !== sent) || '（沒有輸出）';

  // 一件：送 treasure，等「衰老頭給你」或「給我看這個幹嘛」
  async function appraiseOne(index, count, token) {
    const { hit, text } = await converse('treasure unknown object', classifyAppraisal, token);
    if (!hit) throw new Failure(`鑑定第 ${index}／${count} 件：送了 treasure unknown object，${REPLY_MS / 1000} 秒沒有看到衰老頭的回應；最後一段遊戲輸出第一行：${firstLine(text)}`);
    return hit;
  }

  // 回程後確認人在起點；起點或目前位置讀不到就不檢查
  async function checkOrigin(origin, token) {
    if (origin === null) return;
    for (let polls = 0; ; polls += 1) {
      const now = deps.location();
      if (now === null || now === origin) return;
      if (polls >= ARRIVE_POLLS) throw new Failure(`沒有回到起點：起點是 ${origin}，現在在 ${now}`);
      await sleep(ARRIVE_POLL_MS);
      alive(token);
    }
  }

  // 遊戲回「沒有這樣東西」時：送 id 讀別名，換別名再送（verb 例如 give、put；rest 是別名後面的部分，例如 to 小號）；
  // 回應要對上 expect，而且（named 時）寫著這件的名字才算數；都不行回 false
  async function retryAlias(verb, ref, rest, name, expect, named, token) {
    const entries = globalThis.CatworldHuntParse.parseIds(await deps.askIds());
    alive(token);
    const shown = nameKey(name);
    for (const alias of aliasRefs(entries, name, ref).filter(deps.safeId).slice(0, ALIAS_TRIES)) {
      const command = `${verb} ${alias}${rest}`;
      const { hit } = await converse(command, output => (expect.test(output) && (!named || nameKey(output).includes(shown)) ? true : MISSING.test(output) ? 'missing' : null), token);
      if (hit === true) { say(`${name} 用 ${alias} 才叫得到`, 'warn'); return true; }
    }
    return false;
  }

  // 送一串指令，每個都要等到 expect 的字樣；沒等到就失敗（label 是這一類動作的名字）；
  // 遊戲不認寫法（沒有這樣東西）先換別名，還不行就記進 missed 往下做（不失敗）
  async function perform(actions, expect, label, token, missed = []) {
    for (const action of actions) {
      const { hit, text } = await converse(action.command, output => (expect.test(output) ? true : MISSING.test(output) ? 'missing' : null), token);
      if (hit === 'missing') {
        const [, verb, ref, rest] = /^(\S+) (.+?)((?: to \S+)?)$/.exec(action.command);
        if (!(await retryAlias(verb, ref, rest, action.name, expect, verb === 'give', token))) missed.push(action.name);
        continue;
      }
      if (!hit) throw new Failure(`${label} ${action.name}：送了 ${action.command}，${REPLY_MS / 1000} 秒沒有看到${expect.source.replace(/\.\+/g, '…')}；最後一段遊戲輸出第一行：${firstLine(text, action.command)}`);
    }
  }

  // 新出現的東西各自去留：裝備（identify all 的「此物名曰」區塊）看巡怪整理的 keepers，雜物（衰老頭鑑定的結果）看無名物品表有沒有功能或鑲嵌效果；
  // 回 Map(key → 'keep' | 'sell' | 'unknown')，兩邊都對不到或表上查不到的是 unknown；只有 keep 會給小號，其餘留給 sell all
  async function judge(lines, skip = []) {
    const verdicts = new Map();
    const skipped = new Set(skip.map(nameKey));
    const blocks = globalThis.CatworldZapEquipment.parseEquipmentBlocks(identifyText);
    const equipment = new Set(blocks.map(block => nameKey(block.name)));
    const why = new Map(); // 留下的理由，寫進紀錄
    const kept = new Set();
    if (equipment.size) (await deps.keepers(identifyText)).kept.forEach(item => { kept.add(nameKey(item.name)); why.set(nameKey(item.name), item.why); });
    const junk = new Map(results.map(result => [nameKey(result.name), result.raw]));
    const asking = [];
    lines.forEach(line => {
      const name = nameKey(line.name);
      if (skipped.has(name)) verdicts.set(line.key, 'sell');
      else if (equipment.has(name)) verdicts.set(line.key, kept.has(name) ? 'keep' : 'sell');
      else if (junk.has(name)) asking.push({ line, raw: junk.get(name) });
      else verdicts.set(line.key, 'unknown');
    });
    if (asking.length) {
      let reply = null;
      try { reply = await deps.lookupItems([...new Set(asking.map(ask => ask.raw))]); } catch { reply = null; }
      const candidates = new Map((reply?.ok ? reply.results : []).map(result => [result.sentence, result.candidates]));
      asking.forEach(({ line, raw }) => {
        const found = candidates.get(raw) ?? [];
        const note = found.find(candidate => candidate.item.note)?.item.note;
        verdicts.set(line.key, !found.length ? 'unknown' : note ? 'keep' : 'sell');
        if (note) why.set(nameKey(line.name), note);
      });
    }
    const keptLines = lines.filter(line => verdicts.get(line.key) === 'keep');
    if (lines.length) say(`留下：${keptLines.length ? keptLines.map(line => `${nameKey(line.name)}（${why.get(nameKey(line.name)) ?? '要留'}）`).join('、') : '無'}`);
    return verdicts;
  }

  // 鑑定完回到 waiter 後：再看一次背包找出這一趟新出現的東西，要留的放袋子（沒袋子或放不進去給小號，沒小號 secure），身上還有沒標記的就到商人 sell all；回傳 { given, marked, stashed, sold }
  async function dispose(settings, origin, before, token) {
    const { altId, giveIds, bagId = '', skipNames = [] } = await deps.giveSettings();
    alive(token);
    if (altId && !deps.safeId(altId)) throw new Failure(`小號 ID「${altId}」不合法（只能英文、數字、空白、底線、點、單引號、連字號）`);
    say('看背包');
    let after = await deps.ask('i');
    alive(token);
    const always = [...new Map([HERB_ID, ...giveIds].map(id => [id.toLowerCase(), id])).values()];
    const isAlways = item => always.some(id => id.toLowerCase() === item.id.toLowerCase());
    const fresh = newItems(before, after).filter(line => !isAlways(line));
    const verdicts = await judge(fresh, skipNames);
    alive(token);
    const safe = id => { if (!deps.safeId(id)) throw new Failure(`物品 ID「${id}」不能放進指令`); return id; };

    // 給小號：有 ref 的（要留的新東西）從背包後面往前送，同一行多件送該件數次；一律給的 ID 每件給一次、都用單純的 ID；沒小號就逐行 secure
    const Parse = globalThis.CatworldHuntParse;
    const keepOf = inventory => newItems(before, inventory).filter(line => !isAlways(line) && verdicts.get(line.key) === 'keep');
    const alwaysOf = inventory => always.map(id => ({ id, lines: Parse.parseInventory(inventory).filter(item => !item.marked && !item.worn && item.id.toLowerCase() === id.toLowerCase()) }));
    const units = lines => lines.reduce((sum, item) => sum + Parse.quantityOf(item.name), 0);
    // 有填袋子而且身上有：要留的與一律給的先 put 進袋子（從後往前、一次一件，不用走路）；放不進去就不再放，重看背包，剩下的往下照原本給小號或 secure
    let stashed = 0;
    const missed = []; // 換了別名也叫不到的東西：還在身上，這趟不 sell all
    const toStash = keepOf(after).length || alwaysOf(after).some(({ lines }) => lines.length);
    const otherwise = altId ? '給小號' : '用 secure 標記';
    const bag = bagId && toStash ? globalThis.CatworldMapHunt.bagItem(Parse.parseInventory(after), bagId) : null;
    if (bagId && toStash && !bag) say(`身上沒有袋子 ${bagId}，改${otherwise}`);
    let bagSafe = Boolean(bag?.marked);
    if (bag && !bag.marked) {
      // 袋子沒標記的話最後的 sell all 會連袋子帶裡面的東西一起賣掉，先 secure 它；標記不了就不用袋子
      bagSafe = Boolean((await converse(`secure ${safe(bagId)}`, output => (SECURE_REPLY.test(output) ? true : null), token)).hit);
      if (!bagSafe) say(`袋子 ${bagId} 標記不了，不放袋子，改${otherwise}`);
    }
    if (bagSafe) {
      const puts = [
        ...keepOf(after).flatMap(line => Array.from({ length: line.take }, () => ({ ref: line.ref, name: nameKey(line.name) }))),
        ...alwaysOf(after).flatMap(({ id, lines }) => Array.from({ length: units(lines) }, () => ({ ref: id, name: id }))),
      ];
      say(`放進袋子（${puts.length} 件）`);
      for (const put of puts) {
        const { hit } = await converse(`put ${safe(put.ref)} in ${bagId}`, output => (PUT_REPLY.test(output) ? 'ok' : MISSING.test(output) ? 'missing' : PUT_FAIL.test(output) ? 'no' : null), token);
        if (hit === 'missing') {
          if (await retryAlias('put', put.ref, ` in ${bagId}`, put.name, PUT_REPLY, true, token)) stashed += 1;
          else missed.push(put.name);
          continue;
        }
        if (hit !== 'ok') { say(`袋子放不進去，剩下的改${otherwise}`); break; }
        stashed += 1;
      }
      after = await deps.ask('i');
      alive(token);
    }
    const keepLines = keepOf(after);
    const alwaysLines = alwaysOf(after);
    const gives = altId
      ? [
        ...keepLines.flatMap(line => Array.from({ length: line.take }, () => ({ command: `give ${safe(line.ref)} to ${altId}`, name: nameKey(line.name) }))),
        ...alwaysLines.flatMap(({ id, lines }) => Array.from({ length: units(lines) }, () => ({ command: `give ${safe(id)} to ${altId}`, name: id }))),
      ]
      : [...keepLines, ...alwaysLines.flatMap(({ lines }) => [...lines].reverse())].map(line => ({ command: `secure ${safe(line.ref)}`, name: nameKey(line.name) }));
    let moved = false;
    if (gives.length) {
      moved = Boolean(altId && (settings.altTrip || settings.altBack));
      if (altId && settings.altTrip) { say('走到小號'); await route(settings.altTrip, token); }
      say(altId ? `給小號（${gives.length} 件）` : `標記（${gives.length} 件）`);
      await perform(gives.filter(give => !missed.includes(give.name)), altId ? GIVE_REPLY : SECURE_REPLY, altId ? '給小號' : '標記', token, missed);
      if (altId && settings.altBack) { say('回 waiter'); await route(settings.altBack, token); }
      if (moved) await checkOrigin(origin, token);
      after = await deps.ask('i');
      alive(token);
    }
    // 換了別名也叫不到的要留的東西還在身上，sell all 會把它賣掉：這趟不賣，停下來讓玩家自己處理
    if (missed.length) throw new Failure(`叫不到：${[...new Set(missed)].join('、')}（括號裡的 ID 與 id 列的別名都試過），沒有 sell all，東西還在身上，請手動處理`);
    // 賣：身上還有沒標記、沒穿著的東西就走到商人送一次 sell all（只有 secure 過的不會賣，表上查不到的雜物與原本就帶著的也一起賣）
    let sold = 0;
    if (Parse.parseInventory(after).some(item => !item.marked && !item.worn)) {
      say('走到商人');
      await route(settings.sellTrip, token);
      say('賣（sell all）');
      sold = (await route('sell all', token)).match(SELL_REPLY_ALL)?.length ?? 0;
      say('回 waiter');
      await route(settings.sellBack, token);
      await checkOrigin(origin, token);
    }
    return { given: altId ? gives.length : 0, marked: altId ? 0 : gives.length, stashed, sold };
  }

  async function trip(token) {
    const settings = normalizeSettings(await deps.settings());
    alive(token);
    const origin = deps.location() ?? null;
    say('看背包');
    const inventory = await deps.ask('i');
    alive(token);
    if (globalThis.CatworldHuntParse.parseLoad(inventory) === null) throw new Failure('讀不到背包：送了 i 但沒有看到載重那一行');
    const count = countUnknownObjects(inventory);
    const equipment = unknownEquipment(inventory).length;
    let identified = 0;
    if (equipment) identified = await identifyEquipment(settings, origin, token);
    const repaired = repairOn(settings) ? await repairGear(settings, origin, token) : null;
    if (count) {
      if (!hasBarley(inventory)) await buyBarley(settings, origin, token);
      await appraiseObjects(settings, origin, count, token);
    }
    const done = await dispose(settings, origin, inventory, token);
    state = null;
    const parts = [];
    if (equipment) parts.push(`鑑定出 ${identified} 件裝備`);
    if (repaired !== null) parts.push(`修理：${repaired || '沒有回應'}`);
    if (count) parts.push(`鑑定了 ${results.length} 件：${results.map(result => result.name).join('、')}`);
    if (done.stashed) parts.push(`放進袋子 ${done.stashed} 件`);
    if (done.given) parts.push(`給小號 ${done.given} 件`);
    if (done.marked) parts.push(`沒設小號，標記 ${done.marked} 件留在身上`);
    if (done.sold) parts.push(`賣 ${done.sold} 件`);
    if (!parts.length) parts.push('沒有要鑑定的，也沒有要給或要賣的');
    say(parts.join('；'), done.marked ? 'warn' : '');
  }

  // 高級鑑定師：去程送 identify all，從送出起抓輸出，靜止才算結束；輸出存在 identifyText；回程；回傳鑑定出幾件
  async function identifyEquipment(settings, origin, token) {
    say('走到高級鑑定師');
    identifyText = await route(settings.identifyTrip, token, IDENTIFY_MAX_MS, IDENTIFY_QUIET_MS);
    const found = globalThis.CatworldZapEquipment.parseEquipmentBlocks(identifyText).length;
    if (!found) throw new Failure(`高級鑑定師：送了 ${settings.identifyTrip}，沒有看到鑑定結果（「此物名曰」）；最後一段遊戲輸出第一行：${firstLine(identifyText)}`);
    say('回 waiter');
    await route(settings.identifyBack, token);
    await checkOrigin(origin, token);
    return found;
  }

  // 修理：waiter 走到修理師 → 送修理的指令（沒看過失敗的樣子，只等輸出靜止，不判斷成不成功）→ 走回 waiter；回傳遊戲回應的第一行
  async function repairGear(settings, origin, token) {
    if (settings.repairTrip) { say('走到修理師'); await route(settings.repairTrip, token); }
    let reply = '';
    if (settings.repairCommand) {
      say('修理');
      reply = firstLine(await route(settings.repairCommand, token));
      say(`修理：${reply || '沒有回應'}`);
    }
    if (settings.repairBack) { say('回 waiter'); await route(settings.repairBack, token); }
    if (settings.repairTrip || settings.repairBack) await checkOrigin(origin, token);
    return reply;
  }

  // 龍門客棧：去程後房名要出現「龍門客棧」才送 buy 6，等「你買下一份糌粑」；回程
  async function buyBarley(settings, origin, token) {
    say('走到龍門客棧');
    const seen = await route(settings.barleyTrip, token);
    if (!seen.includes(BARLEY_ROOM)) throw new Failure(`去程沒有看到「${BARLEY_ROOM}」，不在客棧，沒有送 buy 6；最後一段遊戲輸出第一行：${firstLine(seen)}`);
    say('買糌粑');
    const bought = await converse('buy 6', text => (BARLEY_BOUGHT.test(text) ? true : null), token);
    if (!bought.hit) throw new Failure(`買糌粑：送了 buy 6，${REPLY_MS / 1000} 秒沒有看到「你買下一份糌粑」；最後一段遊戲輸出第一行：${firstLine(bought.text)}`);
    say('回 waiter');
    await route(settings.barleyBack, token);
    await checkOrigin(origin, token);
  }

  async function appraiseObjects(settings, origin, count, token) {
    say('走到衰老頭');
    await route(settings.oldmanTrip, token);
    let gaveBarley = false;
    for (let index = 1; index <= count; index += 1) {
      say(`鑑定第 ${index}／${count} 件`);
      let answer = await appraiseOne(index, count, token);
      if (answer.kind === 'refused') {
        if (gaveBarley) throw new Failure(`鑑定第 ${index}／${count} 件：給過糌粑，衰老頭仍然不肯鑑定`);
        say(`給糌粑（第 ${index}／${count} 件被拒）`);
        const given = await converse('give oldman barley', text => (BARLEY_GIVEN.test(text) ? true : null), token);
        if (!given.hit) throw new Failure(`給糌粑：送了 give oldman barley，${REPLY_MS / 1000} 秒沒有看到「你拿出糌粑」；最後一段遊戲輸出第一行：${firstLine(given.text)}`);
        gaveBarley = true;
        answer = await appraiseOne(index, count, token);
        if (answer.kind !== 'ok') throw new Failure(`鑑定第 ${index}／${count} 件：給過糌粑，衰老頭仍然不肯鑑定`);
      }
      results.push({ raw: answer.raw, name: answer.name });
    }
    say('回 waiter');
    await route(settings.oldmanBack, token);
    await checkOrigin(origin, token);
  }

  // alerting＝false：失敗只寫面板、取消巨集，不響去鑑定自己的警報（巡怪整理用，由巡怪的警報負責）
  function fail(reason, alerting = true) {
    state = null;
    say(reason, 'error');
    deps.cancel();
    if (alerting) deps.alert(reason);
  }

  // 跑一趟；回 null＝已經在跑；否則 { ok, reason }（成功的 reason 是結束摘要，失敗與停止的 reason 是原因）
  async function execute(alerting) {
    if (state) return null;
    const token = {};
    state = token;
    results = [];
    identifyText = '';
    say('開始');
    let outcome = { ok: false, reason: '已停止' };
    try {
      await trip(token);
      outcome = { ok: true, reason: last.text };
    } catch (error) {
      if (error instanceof Failure) { if (state === token) fail(error.message, alerting); outcome = { ok: false, reason: error.message }; }
      else if (!(error instanceof Cancelled)) { const reason = `去鑑定出錯：${error.message}`; if (state === token) fail(reason, alerting); outcome = { ok: false, reason }; }
    } finally {
      if (state === token) state = null;
      deps.notify();
    }
    return outcome;
  }

  async function start() {
    return (await execute(true)) !== null;
  }

  // 巡怪整理用：不響去鑑定自己的警報，結果交給呼叫端；面板的狀態文字清掉（結束後面板顯示巡怪自己的文字，不留舊的去鑑定結果）
  async function runFor() {
    const outcome = await execute(false);
    if (!outcome) return { ok: false, reason: '去鑑定正在進行中' };
    last = { text: '', level: '' };
    deps.notify();
    return outcome;
  }

  // 停止：之後不再送任何指令（進行中的巨集一併取消）
  function stop(reason = '已停止', level = '') {
    if (!state) return;
    state = null;
    deps.cancel();
    say(reason || '已停止', level);
  }

  const on = () => state !== null;
  const status = () => ({ on: on(), ...last });
  return { start, stop, runFor, on, status, results: () => results.slice(), identifyText: () => identifyText };
}

globalThis.CatworldAppraise = { SETTINGS_KEY, DEFAULTS, normalizeSettings, countUnknownObjects, unknownEquipment, hasBarley, classifyAppraisal, newItems, aliasRefs, routeSteps, helpSteps, create };
})();
