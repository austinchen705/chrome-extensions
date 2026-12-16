// 去鑑定：玩家站在 waiter 按面板的「去鑑定」，從 waiter 走到衰老頭、逐件鑑定身上的無名物品（ID unknown object）、再走回 waiter。
// 引擎不碰 DOM 與 chrome.*：讀背包、送指令、抓輸出、讀位置、讀設定、警報都由呼叫端（content.js）傳入（create(deps)）。
// 判斷一律用輸出字樣與背包 ID，每一步都等遊戲回應，等不到就逾時失敗，不靠固定秒數。
(() => {
if (globalThis.CatworldAppraise) return;

const SETTINGS_KEY = 'appraiseSettings';
const DEFAULTS = {
  oldmanTrip: 'run e 5n 2o sw t su 3w t 3n 2w;push 牆壁',
  oldmanBack: 'run o 2e 3s o 3e nd o ne 2t 5s w',
};
const UNKNOWN_OBJECT = 'unknown object';
const REPLY_MS = 15000; // 送出鑑定或給糌粑後最久等這麼久的回應
const STEP_MS = 120000; // 一段路線的巨集最久等這麼久才送完
const QUIET_MS = 1000; // 路線送完後，再等這麼久沒有新輸出才算走到
const QUIET_MAX_MS = 10000; // 輸出一直不停時最多等這麼久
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

// 衰老頭對 treasure 的回應：「衰老頭給你一隻奶茶兔吊飾。」→ ok（name 是量詞後的名稱）；「衰老頭說道：給我看這個幹嘛…」→ refused；其他 null
const GIVEN = /衰老頭給你([零一二兩三四五六七八九十百千]*)[個隻件把顆條張支枚塊串根瓶朵套雙對本份粒片枝座]?([^\s。，]+)。/;
const REFUSED = /給我看這個幹嘛/;
function classifyAppraisal(text) {
  const given = GIVEN.exec(String(text ?? ''));
  if (given) return { kind: 'ok', name: given[2] };
  if (REFUSED.test(text)) return { kind: 'refused' };
  return null;
}
const BARLEY_GIVEN = /你拿出糌粑/;

// Cancelled：被停止；Failure：這一趟失敗（訊息就是警報的內容）
class Cancelled extends Error {}
class Failure extends Error {}

function create(deps) {
  let state = null; // 進行中的那一趟（token）
  let last = { text: '', level: '' };
  let results = [];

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

  // 走一段路線：送完後等輸出靜止（走到了、push 的回應印完）
  async function route(command, token) {
    await run(command, token);
    await new Promise(resolve => {
      let timer = null;
      let cap = null;
      let off = null;
      const done = () => { off?.(); clearTimeout(timer); clearTimeout(cap); resolve(); };
      off = deps.watch(() => { clearTimeout(timer); timer = setTimeout(done, QUIET_MS); });
      timer = setTimeout(done, QUIET_MS);
      cap = setTimeout(done, QUIET_MAX_MS);
    });
    alive(token);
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
    if (!count) { state = null; say('沒有要鑑定的'); return; }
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
      results.push({ name: answer.name });
    }
    say('回 waiter');
    await route(settings.oldmanBack, token);
    await checkOrigin(origin, token);
    state = null;
    say(`鑑定了 ${results.length} 件：${results.map(result => result.name).join('、')}`);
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
  return { start, stop, on, status, results: () => results.slice() };
}

globalThis.CatworldAppraise = { SETTINGS_KEY, DEFAULTS, normalizeSettings, countUnknownObjects, classifyAppraisal, create };
})();
