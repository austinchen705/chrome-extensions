// 地圖巡怪用的遊戲輸出解析：l（出口、怪物、別人）、finger（玩家還是 NPC）、time（伺服器時間）。不碰 DOM 與 chrome.*。
(() => {
if (globalThis.CatworldHuntParse) return;

// 「台北時間為西元2026年11月4日 9點55分1秒 (星期三)。」→ 以 UTC+8 換成 epoch 毫秒，讀不到回 null
const TAIPEI = /台北時間為西元\s*(\d+)\s*年\s*(\d+)\s*月\s*(\d+)\s*日\s*(\d+)\s*點\s*(\d+)\s*分\s*(\d+)\s*秒/;
function parseTime(text) {
  const match = TAIPEI.exec(String(text ?? ''));
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  return Date.UTC(year, month - 1, day, hour - 8, minute, second);
}

// finger <ID>：輸出有「權限等級：(player)」是玩家，有「沒有這個玩家。」（使用者貼的真實輸出：finger guard）是 NPC，其他（沒回應、讀不懂）是 unknown；呼叫端把 unknown 當玩家。
// NPC 只認這一句：收回應的期間別的指令或頻道印出含「找不到」的字，會讓還沒回應的玩家被記成 NPC、以後都不再 finger
function parseFinger(text) {
  const out = String(text ?? '');
  if (/權限等級\s*[：:]\s*\(player\)/.test(out)) return 'player';
  if (/沒有這個玩家/.test(out)) return 'npc';
  return 'unknown';
}

// l 的出口行：「這裡明顯的出口是 south 和 west。」「這裡唯一的出口是 up。」；英文全名轉成移動指令，不認得的字照原樣（小寫）留著
const EXIT_COMMANDS = {
  north: 'n', south: 's', east: 'e', west: 'w',
  northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw',
  up: 'u', down: 'd',
  eastup: 'eu', eastdown: 'ed', westup: 'wu', westdown: 'wd',
  northup: 'nu', northdown: 'nd', southup: 'su', southdown: 'sd',
};
// 行首才算（玩家的稱號或名字裡含這句話不能當成出口行）
const EXIT_LINE = /^[ \t]*這裡(?:明顯的出口是|唯一的出口是)[ \t]*([^\n]*)/m;
function parseExits(text) {
  const match = EXIT_LINE.exec(text);
  if (!match) return [];
  return (match[1].match(/[A-Za-z][A-Za-z0-9_-]*/g) || []).map(word => EXIT_COMMANDS[word.toLowerCase()] ?? word.toLowerCase());
}

// 怪物行：「  ※名稱(ID) <戰鬥中> [fight][kill]」。同名的不合併（一隻一行）；full 是 名稱(ID)，和地圖蒐集存的 mobs 同一種寫法
const MOB_LINE = /^\s*※\s*(.+?)\s*\(([^()]+)\)\s*((?:<[^>]*>\s*)*)(?:\[[^\]]*\]\s*)*$/;
function parseMonster(rawLine) {
  const match = MOB_LINE.exec(rawLine.normalize('NFKC'));
  if (!match) return null;
  const name = match[1].replace(/\s+/g, ' ');
  const id = match[2].trim();
  return { name, id, full: name + '(' + id + ')', state: /<([^>]*)>/.exec(match[3])?.[1] ?? '' };
}

// 別人：沒有 ※、行尾有 (英文ID)，不是屍體；帶 <狀態>（<發呆中> 之類）的就是。沒在發呆的玩家沒有 <狀態>，行尾只有 (英文ID)，
// 這種要名字前面有稱號才算（「」括起來的、或稱號與名字之間有空白：天南段家第十七代弟子「悟金」某某某(id)、普通百姓 店小二(id)）；
// 地上的物品（紙皮水袋(waterskin)）是單純的一個名稱，沒有稱號也沒有 <狀態>，不算
const PERSON_LINE = /\(([A-Za-z][^()]*)\)\s*<([^>]+)>\s*$/;
const TITLED_LINE = /^(.*\S)\s*\(([A-Za-z][^()]*)\)$/;
function parsePerson(rawLine) {
  const line = rawLine.normalize('NFKC').trim();
  if (line.startsWith('※') || /屍體|\[sac\]/.test(line)) return null;
  const match = PERSON_LINE.exec(line);
  if (match) return { id: match[1].trim(), state: match[2] };
  const titled = TITLED_LINE.exec(line);
  return titled && /[「」\s]/.test(titled[1]) ? { id: titled[2].trim(), state: '' } : null;
}

// 房間裡一樣東西的行：名稱(英文ID)，後面可以有 <狀態> 與 [動作]（扶桑浪人的屍體(corpse) [sac]、※…(bakayaro) <戰鬥中> [fight][kill]）。
// 戰鬥訊息的括號是「( 扶桑浪人… ) [75.1%]」，括號裡不是英文開頭，對不上
const OBJECT_LINE = /\S\s*\([A-Za-z][^()]*\)\s*(?:<[^>]*>\s*)*(?:\[[^\]]*\]\s*)*$/;
const CORPSE_LINE = /屍體\s*\(corpse\)/i;

// 有東西離開房間、走進房間的句子（怪或人都算：fight 的順位數的是房間裡所有東西）。走進來的樣本是遊戲輸出「竹雞走了過來。」
const LEAVE_LINE = /往\S{1,6}離開/;
const ARRIVE_LINE = /走了過來/;

// 輸出裡可能有兩份房間描述（抵達時印的、再加 l 印的）：只算最後一份（從最後一個出口行開始，怪物與人物行都在它後面）
// 房間標題行「祕洞 - 」（或「… --」）：有的房間沒有出口行（祕洞只能用 swimming 出去，描述裡沒有「這裡…的出口是」），有標題就算讀到了房間
const ROOM_TITLE = /^[ \t]*[^\s※>][^\n]*?[ \t]-{1,2}[ \t\r]*$/m; // 結尾 " -" 或 " --"（同 scholar.js 的 TITLE_LINE）
const INVENTORY_HEAD = /^.*你身上帶著下列這些東西/m;
function parseLook(text) {
  const whole = String(text ?? '');
  const starts = [...whole.matchAll(new RegExp(EXIT_LINE.source, 'gm'))].map(match => match.index);
  // 描述後面接著 i 的結果（進房後馬上下 i、或 l 在等回應時 i 的回應也到了）：從「你身上帶著」那一行起不算房間裡的東西，
  // 否則「 *  三瓶高麗人蔘茶(ginseng tea)」這種標記物品會被當成別人拿去 finger
  const last = starts.length ? whole.slice(starts[starts.length - 1]) : whole;
  const carried = last.search(INVENTORY_HEAD);
  const out = carried >= 0 ? last.slice(0, carried) : last;
  const lines = out.split(/\r?\n/);
  // 同一個房間 ID 一樣的怪（例如三隻 ID 都是 guard）fight guard 只會打第一隻，所以每個都帶 ref：第一個就是 ID，第 N 個是「ID N」
  // （遊戲照房間裡東西的順序數，和 l 列出的順序一樣；怪與別人一起數）
  const counts = new Map();
  const refOf = id => {
    const key = id.toLowerCase();
    const n = (counts.get(key) || 0) + 1;
    counts.set(key, n);
    return n === 1 ? id : `${id} ${n}`;
  };
  // position：這隻怪是第幾個 ※ 怪物行（從 1 起算，沒勾選的、昏迷的都算），給「指令 順位」的寫法用。
  // slot：房間裡所有東西（屍體、地上的物品、人、怪）一起數的第幾個：「f 1」打到屍體、回「看清楚一點，X的屍體並不是活物」
  // （使用者貼的真實輸出），所以至少有一種寫法是連屍體一起數的；map-hunt.js 看到這句才改用 slot。corpses：屍體有幾具
  const monsters = [];
  const people = [];
  let slots = 0;
  let corpses = 0;
  lines.forEach(line => {
    const plain = line.normalize('NFKC');
    if (OBJECT_LINE.test(plain)) slots += 1;
    if (CORPSE_LINE.test(plain)) corpses += 1;
    const mob = parseMonster(line);
    if (mob) { monsters.push({ ...mob, ref: refOf(mob.id), position: monsters.length + 1, slot: slots }); return; }
    const person = parsePerson(line);
    if (person) people.push({ ...person, ref: refOf(person.id) });
  });
  // moved：最後一份描述之後又有東西離開房間（「野狗往北離開。」，使用者貼的真實輸出）；arrived：又有東西走進來（「竹雞走了過來。」）。兩種順位都已經不準
  // seen：讀到了一個房間（有出口行，或沒有出口行但有標題行）；沒回應、讀不懂時是 false
  return { seen: starts.length > 0 || ROOM_TITLE.test(whole), exits: parseExits(out), monsters, people, corpses, moved: LEAVE_LINE.test(out), arrived: ARRIVE_LINE.test(out) };
}

// i：「你身上帶著下列這些東西( 載重 23% ):」→ 23；讀不到回 null
const LOAD = /載重\s*(\d+(?:\.\d+)?)\s*[%％]/;
function parseLoad(text) {
  const match = LOAD.exec(String(text ?? '').normalize('NFKC'));
  return match ? Number(match[1]) : null;
}

// i 的物品行：「 *  一瓶普洱茶(puer tea)」（* 已標記）、「  ˇ布衣(cloth) [view][remove]」（ˇ 穿著中）、「    銀戒指(sliver ring) [view][wear]」。
// ref 是指令用的寫法：同一個 ID 第一個就是 ID、第 N 個是「ID N」（穿著與標記的也一起數，遊戲照背包順序數）
const ITEM_LINE = /^\s*([*ˇ]?)\s*(.+?)\s*\(([A-Za-z][^()]*)\)\s*((?:\[[^\]]*\]\s*)*)$/;
function parseInventory(text) {
  const counts = new Map();
  const items = [];
  String(text ?? '').split(/\r?\n/).forEach(rawLine => {
    const match = ITEM_LINE.exec(rawLine.normalize('NFKC'));
    if (!match) return;
    const id = match[3].trim();
    const key = id.toLowerCase();
    const n = (counts.get(key) || 0) + 1;
    counts.set(key, n);
    items.push({ name: match[2].trim(), id, ref: n === 1 ? id : `${id} ${n}`, marked: match[1] === '*', worn: match[1] === 'ˇ' });
  });
  return items;
}

// 背包物品名稱開頭的中文數量：「二株不知名藥草」＝2、「十二個…」＝12、「八百一十六根…」＝816、「一千零二十個…」＝1020、「兩…」＝2；
// 沒有數詞或看不懂（兩個數字連在一起、單位沒有由大到小、單位前面沒有數字）＝1；數詞後面要接量詞（MEASURE_WORDS）才算數量，
// 不然數字是名稱的一部分（九龍鞭、八卦道袍、百寶袋）＝1。量詞只收不會和名稱第二個字撞到的（腳、角、節、花、頭這類不收；面收，照妖鏡論面，十面埋伏是招式不會在背包）
const NUMERALS = { 零: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const UNITS = { 十: 10, 百: 100, 千: 1000 };
const MEASURE_WORDS = '個件株根顆粒瓶條把張本塊片隻包份套尊串雙副支碗杯盒袋罐壺朵封卷柄座盞匹錠枚帖劑頂捆束疊滴筒團撮截管盤只對面';
const COUNT_PREFIX = new RegExp(`^([零一二三四五六七八九十百千萬兩]+)[${MEASURE_WORDS}]`);
// 去掉名稱開頭的「數詞＋量詞」：「一顆貓眼」→「貓眼」；「九龍鞭」不動
const stripCount = name => String(name ?? '').replace(COUNT_PREFIX, '');
function quantityOf(name) {
  const match = COUNT_PREFIX.exec(String(name ?? '').normalize('NFKC'));
  if (!match) return 1;
  let total = 0;
  let section = 0;
  let digit = null;
  let lastUnit = Infinity;
  for (const char of match[1]) {
    if (char in NUMERALS) {
      if (digit !== null) return 1;
      digit = char === '零' ? null : NUMERALS[char];
    } else if (char === '萬') {
      if (total || (section === 0 && digit === null)) return 1;
      total = (section + (digit ?? 0)) * 10000;
      section = 0;
      digit = null;
      lastUnit = Infinity;
    } else {
      const unit = UNITS[char];
      if (unit >= lastUnit) return 1;
      const n = digit ?? (unit === 10 && section === 0 && total === 0 ? 1 : NaN);
      if (!Number.isInteger(n)) return 1;
      section += n * unit;
      digit = null;
      lastUnit = unit;
    }
  }
  const value = total + section + (digit ?? 0);
  return value >= 1 ? value : 1;
}

// alias：遊戲列出的別名，一行一個「名稱   = 展開內容」（$1、$2 是參數位置）。標題（你目前設定的 alias 有：）、
// 分頁提示（== 未完繼續 58% == …，名稱不能以 = 開頭）、指令回聲與空行都對不上，不會被當成別名。回傳 Map（名稱小寫 → 展開內容）
const ALIAS_LINE = /^\s*([^\s=]+)\s+=\s?(.*?)\s*$/;
function parseAliases(text) {
  const aliases = new Map();
  String(text ?? '').split(/\r?\n/).forEach(line => {
    const match = ALIAS_LINE.exec(line);
    if (match) aliases.set(match[1].toLowerCase(), match[2]);
  });
  return aliases;
}

// 巡怪「開打／打死用的指令」欄位的檢查：巡怪會送「這個指令 目標」，所以別名展開後要是「verb …… $1」。
// 巡怪一律接順位（一個數字）。只看指令的形狀，不判斷順位對不對（那要實際打一次才知道）。回 { level: 'info' | 'warn' | 'error', text }
function judgeAlias(aliases, command, { verb }) {
  const name = String(command ?? '').trim();
  if (!aliases.size) return { level: 'error', text: '讀不到別名列表（alias 的輸出裡沒有任何別名）' };
  const expansion = aliases.get(name.toLowerCase());
  if (expansion === undefined) return { level: 'info', text: `「${name}」不是別名，巡怪會直接送「${name} 順位」` };
  const shown = `「${name}」＝「${expansion}」`;
  const warn = text => ({ level: 'warn', text: `${shown}：${text}` });
  if (/[;；]/.test(expansion)) return warn('含多個指令（分號），巡怪接上的目標只會跟著最後一個');
  if (expansion.includes('*')) return warn('* 會一次攻擊全部的 NPC，不是打一隻怪');
  const words = expansion.trim().split(/\s+/);
  const params = expansion.match(/\$\d/g) || [];
  if (params.length !== 1 || words[words.length - 1] !== '$1') return warn('參數位置不對（要恰好一個 $1、而且在最後），巡怪接上的目標會放錯地方');
  if (words[0].toLowerCase() !== verb) return warn(`不是 ${verb} 的別名`);
  const middle = words.slice(1, -1);
  const npc = middle.some(word => word.toLowerCase() === 'npc');
  const notes = [];
  if (middle.length && !npc) notes.push(`中間有多出來的字（${middle.join(' ')}），遊戲的說明頁沒寫，請自己確認`);
  if (!npc) notes.push('房間裡有玩家或物品排在怪前面時順位可能偏掉，建議用 fight NPC $1');
  return { level: 'info', text: `${shown}，巡怪送「${name} 順位」，遊戲執行「${words.slice(0, -1).join(' ')} 順位」${notes.length ? `；${notes.join('；')}` : ''}` };
}

// 從玩家的別名挑出適合當「開打／打死用的指令」的：只收 judgeAlias 判為 info 的別名（第一個字是 verb、恰好一個 $1 在最後、沒有分號與 *）。
// 中間有 NPC 的是 best（只數 NPC，順位不會被玩家或物品擠偏），沒有多餘字的是 ok；中間還有別的字的不推薦。
// 排序：best 在前、同級名稱短的在前、再依名稱。回 [{ name, expansion, rank }]
function suggestAliases(aliases, verb) {
  const items = [];
  aliases.forEach((expansion, name) => {
    if (judgeAlias(aliases, name, { verb }).level !== 'info') return;
    const middle = expansion.trim().split(/\s+/).slice(1, -1);
    const npc = middle.some(word => word.toLowerCase() === 'npc');
    if (middle.length && !(middle.length === 1 && npc)) return;
    items.push({ name, expansion, rank: npc ? 'best' : 'ok' });
  });
  return items.sort((a, b) => (a.rank === b.rank ? 0 : a.rank === 'best' ? -1 : 1) || a.name.length - b.name.length || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// stat 的特殊狀態；沒有表頭代表尚未讀到回覆，回 null。沒有秒數的狀態視為持續有效。
function parseBuffs(text) {
  const plain = String(text ?? '').normalize('NFKC');
  if (!plain.includes('你目前的特殊狀態如下')) return null;
  return plain.split(/\r?\n/).flatMap(line => {
    const match = /^\s*([^:]+?)\s*:\s*(.*)$/.exec(line);
    if (!match || match[1].includes('你目前的特殊狀態如下')) return [];
    const time = /\((\d+)\s*秒\)/.exec(match[2]);
    return [{ name: match[1].trim(), seconds: time ? Number(time[1]) : null }];
  });
}

// id 指令：「黃金拳套                 = golden glove, glove, EQUIP, WEAPON, GLOVE」一行一件，照遊戲的順序；回 [{ name, ids }]
function parseIds(text) {
  return String(text ?? '').split(/\r?\n/).flatMap(line => {
    const match = /^\s*(\S.*?)\s+=\s+(\S.*)$/.exec(line.normalize('NFKC'));
    return match ? [{ name: match[1].trim(), ids: match[2].split(',').map(id => id.trim()).filter(Boolean) }] : [];
  });
}

globalThis.CatworldHuntParse = { ROOM_TITLE, parseExits, parseTime, parseFinger, parseLook, parseLoad, parseInventory, parseIds, quantityOf, stripCount, parseAliases, judgeAlias, suggestAliases, parseBuffs };
})();
