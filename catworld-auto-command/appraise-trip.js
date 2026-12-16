// 去鑑定：玩家站在 waiter 按面板的「去鑑定」，從 waiter 走到衰老頭、逐件鑑定身上的無名物品（ID unknown object）、再走回 waiter。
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
};
const BARLEY_ID = 'roasted barley';
const BARLEY_ROOM = '龍門客棧'; // 去程走到後房名行是「龍門客棧 - 」
const UNKNOWN_OBJECT = 'unknown object';
const REPLY_MS = 15000; // 送出鑑定或給糌粑後最久等這麼久的回應
const STEP_MS = 120000; // 一段路線的巨集最久等這麼久才送完
const QUIET_MS = 1000; // 路線送完後，再等這麼久沒有新輸出才算走到
const IDENTIFY_QUIET_MS = 3000; // identify all 送完到鑑定結果印出來可能隔一下，靜止要等久一點才算鑑定完
const QUIET_MAX_MS = 10000; // 輸出一直不停時最多等這麼久
const IDENTIFY_MAX_MS = 20000; // identify all 的輸出很長，靜止的上限放寬
const ARRIVE_POLLS = 15; // 回程後確認回到起點：每 200 毫秒看一次，最多看這麼多次
const ARRIVE_POLL_MS = 200;

// 設定：缺值、不是文字、空白都用預設
function normalizeSettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return Object.fromEntries(Object.entries(DEFAULTS).map(([key, fallback]) => {
    const value = typeof source[key] === 'string' ? source[key].trim() : '';
    return [key, value || fallback];
  }));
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

  const say = (text, level = '') => { last = { text, level }; deps.notify(); };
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

  // 走一段路線：送完後等輸出靜止（走到了、push 的回應印完）；回傳從送出起抓到的全部輸出
  async function route(command, token, maxMs = QUIET_MAX_MS, quietMs = QUIET_MS) {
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

  const firstLine = text => text.split(/\r?\n/).map(line => line.trim()).find(Boolean) || '（沒有輸出）';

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
    if (!count && !equipment) { state = null; say('沒有要鑑定的'); return; }
    let identified = 0;
    if (equipment) identified = await identifyEquipment(settings, origin, token);
    if (count) {
      if (!hasBarley(inventory)) await buyBarley(settings, origin, token);
      await appraiseObjects(settings, origin, count, token);
    }
    state = null;
    const parts = [];
    if (equipment) parts.push(`鑑定出 ${identified} 件裝備`);
    if (count) parts.push(`鑑定了 ${results.length} 件：${results.map(result => result.name).join('、')}`);
    say(parts.join('；'));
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

  function fail(reason) {
    state = null;
    say(reason, 'error');
    deps.cancel();
    deps.alert(reason);
  }

  async function start() {
    if (state) return false;
    const token = {};
    state = token;
    results = [];
    identifyText = '';
    say('開始');
    try {
      await trip(token);
    } catch (error) {
      if (error instanceof Failure) { if (state === token) fail(error.message); }
      else if (!(error instanceof Cancelled)) { if (state === token) fail(`去鑑定出錯：${error.message}`); }
    } finally {
      if (state === token) state = null;
      deps.notify();
    }
    return true;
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
  return { start, stop, on, status, results: () => results.slice(), identifyText: () => identifyText };
}

globalThis.CatworldAppraise = { SETTINGS_KEY, DEFAULTS, normalizeSettings, countUnknownObjects, unknownEquipment, hasBarley, classifyAppraisal, create };
})();
