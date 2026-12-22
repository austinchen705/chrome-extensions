// 狀態觸發的規則引擎：只做判斷，不碰 DOM。讀數、時間、送出指令、停用警報都由呼叫端以 io 傳入，方便獨立測試。
//
// 每條規則的狀態機（每秒 tick 一次）：
//   ready    待命。目前值 ≤ 門檻且已過冷卻 → 觸發（按開始時門檻已達成也在第一個 tick 立刻命中；實際送出時間見下面的命中後延遲），進入 waiting。
//   waiting  已觸發。
//            · 目前值 > 回復條件（數值：門檻 ×(1+緩衝%)；％：門檻＋緩衝個百分點）→ 回到 ready，無效次數歸零。
//            · 冷卻結束且目前值仍 ≤ 門檻 → 先判斷上次有沒有效果：目前值 > 觸發當下的值算有效（無效次數歸零），
//              否則無效次數 +1，達到上限就停用；沒停用就再觸發一次。
//            · 數值在門檻與回復條件之間 → 不動作，等回復。
//   disabled 已停用（次數達上限、連續無效、指令數超過全域上限），要手動重新啟用。
//   off      設定裡沒啟用或設定不完整的規則，永遠不判斷。
// 三道限制各有開關，預設都關閉（舊的設定沒有開關欄位也視為關閉）：
//   limitFires        同一規則在區間內的觸發次數上限，超過就停用該規則
//   limitIneffective  連續無效次數上限，達到就停用該規則
//   limitGlobal       所有規則合計每分鐘送出的指令數（只延後，不停用；單條規則一次要送的指令數超過它才停用）
// 全部關閉時，條件持續成立就每隔冷卻時間（最少 1 秒）重送一次，不會自己停。
// 命中後不會馬上送出：在 0～delayMax 秒之間隨機等一段時間（delayMax 為 0 就不延遲），由每秒一次的 tick 到時間才送，
// 所以實際送出時間最多比預定晚一個 tick。命中當下就算一次觸發（次數上限、每分鐘上限），冷卻從實際送出的時間起算；
// 延遲期間規則維持 waiting，不會重複命中。停止（引擎被丟掉）時尚未送出的指令一併作廢。
// 「有效」只比較觸發當下與現在的數值；精、氣、神本來就會自然恢復，這個判斷對它們比較不準，不特別處理。
// 規則方向 op：'le'（目前值 ≤ 門檻，預設）或 'ge'（目前值 ≥ 門檻）。'ge' 時上面所有「回升／高於」都鏡像成「回落／低於」：
// 回復條件是低於「門檻 −緩衝」，有效是數值比觸發當下更低。
//
// 關鍵字規則（kind: 'keyword'）：新出現的遊戲文字含有關鍵字（不分大小寫的子字串）就送出指令，由呼叫端把新文字交給 onText。
// 防迴圈（觸發 → 回覆又含關鍵字 → 再觸發）靠三件事，缺一不可：
//   1. 只看「新出現」的文字：按開始時不掃歷史，也不會一開始就觸發。
//   2. 冷卻期間（waiting）出現的關鍵字直接丟掉，不補送：冷卻結束後沒有新的關鍵字文字就不會再觸發。
//   3. 以 > 開頭的行是指令回聲（自己或使用者打的指令），整行略過。
// 遊戲輸出常分成好幾批到（和驗證碼偵測一樣），關鍵字也可以是多行，所以每條規則看的是「最近 KEYWORD_WINDOW_MS 內、自己還沒用過的新文字」接在一起的結果：
// 沒命中的文字留在視窗裡等下一批；命中後這條規則把到目前為止的文字都當成用過（同一段文字不會再觸發）；冷卻中（不是待命）的規則，那段時間來的文字也算用過，不補送。
// 關鍵字規則沒有「有沒有效果」可判斷，limitIneffective 不適用；三道限制關閉時，冷卻（最少 1 秒）是唯一的頻率限制。
// 規則的 stopGroup（命中送出後停止全部功能，只留自動領取獎勵；欄位名稱沿用舊的）由呼叫端的 send 處理，引擎只把它帶在規則上；勾了 stopGroup 的規則可以不填指令
//（只停止、不送任何指令），所以「指令為空」只在沒勾 stopGroup 時才算規則無效。
(() => {
if (globalThis.CatworldTriggerEngine) return;

// 精、氣、神的上限是 eff_*（max_* 是百分比）；其餘項目的上限是 max_*
const STATS = {
  '精': { cur: 'gin', max: 'eff_gin' },
  '氣': { cur: 'kee', max: 'eff_kee' },
  '神': { cur: 'sen', max: 'eff_sen' },
  '靈力': { cur: 'atman', max: 'max_atman' },
  '內力': { cur: 'force', max: 'max_force' },
  '法力': { cur: 'mana', max: 'max_mana' },
  '食物': { cur: 'food', max: 'max_food' },
  '飲水': { cur: 'water', max: 'max_water' },
  // 內傷：遊戲狀態區 #max_gin 等那格顯示的傷勢百分比（有效值÷最大值，100 是沒有內傷），只能用 ％
  '精內傷': { injury: 'max_gin' },
  '氣內傷': { injury: 'max_kee' },
  '神內傷': { injury: 'max_sen' },
};
const MIN_COOLDOWN_SEC = 1;
const DEFAULTS = { cooldown: 10, buffer: 10, maxFires: 5, windowMinutes: 5, maxIneffective: 3, globalPerMinute: 6, delayMax: 5 };

// 觸發有兩組，各有自己的規則清單、開始／停止、命中延遲與安全機制，功能完全一樣（順序也是 popup 分頁與面板的順序）
const GROUPS = [{ id: 'combat', name: '戰鬥' }, { id: 'practice', name: '練功' }];

// 已儲存的設定：triggerGroupSettings = { combat: 設定, practice: 設定 }。
// 舊版只有一組，存在 triggerSettings；還沒有新格式時整份放進練功，戰鬥從空的開始
function loadGroupSettings(stored = {}) {
  const saved = stored.triggerGroupSettings;
  const result = Object.fromEntries(GROUPS.map(({ id }) => [id, saved?.[id] || null]));
  if (!saved && stored.triggerSettings) result.practice = stored.triggerSettings;
  return result;
}

function positive(value, fallback, min) {
  const n = Number(value);
  return Number.isFinite(n) && n >= min ? n : fallback;
}

// number：這條規則最後一個指令後面接一個 min～max 的隨機整數（遊戲的 alias 用 $1 收，例如 pw -> practice $1 whip）；
// 不是 0～NUMBER_LIMIT 的數字就不帶，範圍寫反交換
const NUMBER_LIMIT = 1000000;
function cleanNumber(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const a = Math.round(Number(raw.min));
  const b = Math.round(Number(raw.max));
  if (![a, b].every(n => Number.isFinite(n) && n >= 0 && n <= NUMBER_LIMIT)) return null;
  return { min: Math.min(a, b), max: Math.max(a, b) };
}

// 這次命中要送的指令：有設隨機數字就在最後一個指令後面接一個空白和數字（每次命中重抽），其餘指令不變
function withNumber(commands, rawNumber, random = Math.random) {
  const number = cleanNumber(rawNumber);
  if (!number || !commands.length) return commands;
  const pick = number.min + Math.floor(random() * (number.max - number.min + 1));
  return [...commands.slice(0, -1), `${commands[commands.length - 1]} ${pick}`];
}

function normalizeRule(raw = {}) {
  const commands = (Array.isArray(raw.commands) ? raw.commands : String(raw.commands || '').split('\n'))
    .map(command => String(command).trim()).filter(Boolean);
  const stopGroup = raw.stopGroup === true;
  const priority = raw.priority === true;
  const hasAction = commands.length > 0 || stopGroup;
  const number = cleanNumber(raw.number);
  if (raw.kind === 'keyword') {
    const pattern = String(raw.pattern ?? '').trim();
    return {
      kind: 'keyword',
      enabled: raw.enabled !== false && pattern !== '' && hasAction,
      pattern,
      commands,
      ...(number ? { number } : {}),
      stopGroup,
      priority,
      cooldown: positive(raw.cooldown, DEFAULTS.cooldown, MIN_COOLDOWN_SEC),
    };
  }
  const value = Number(raw.value);
  const valid = Boolean(STATS[raw.stat]) && Number.isFinite(value) && value >= 0 && hasAction;
  return {
    kind: 'stat',
    enabled: raw.enabled !== false && valid,
    stat: raw.stat,
    op: raw.op === 'ge' ? 'ge' : 'le',
    unit: raw.unit === 'pct' || STATS[raw.stat]?.injury ? 'pct' : 'abs',
    value,
    commands,
    ...(number ? { number } : {}),
    stopGroup,
    priority,
    cooldown: positive(raw.cooldown, DEFAULTS.cooldown, MIN_COOLDOWN_SEC),
    buffer: positive(raw.buffer, DEFAULTS.buffer, 0),
  };
}

// 安全機制的「角色狀態」：requireNormal 開著時，角色狀態（遊戲的 #status）要在 allowedStatuses 裡才觸發。
// 「正常」一定在（不能拿掉）；內建選項 STATUS_PRESETS 之外的狀態由使用者自己加。名稱要和遊戲狀態列的字一模一樣
const NORMAL_STATUS = '正常';
const STATUS_PRESETS = Object.freeze(['忙碌', '中毒', '酒醉', '包紮']);
const MAX_STATUSES = 20;
const MAX_STATUS_LENGTH = 20;
function cleanStatuses(raw) {
  const extra = [];
  (Array.isArray(raw) ? raw : []).forEach(item => {
    const name = typeof item === 'string' ? item.trim() : '';
    if (name && name.length <= MAX_STATUS_LENGTH && name !== NORMAL_STATUS && !extra.includes(name) && extra.length < MAX_STATUSES) extra.push(name);
  });
  return [NORMAL_STATUS, ...extra];
}

function normalizeConfig(raw = {}) {
  return {
    rules: (raw.rules || []).map(normalizeRule),
    limitFires: raw.limitFires === true,
    limitIneffective: raw.limitIneffective === true,
    limitGlobal: raw.limitGlobal === true,
    maxFires: positive(raw.maxFires, DEFAULTS.maxFires, 1),
    windowMinutes: positive(raw.windowMinutes, DEFAULTS.windowMinutes, 1),
    maxIneffective: positive(raw.maxIneffective, DEFAULTS.maxIneffective, 1),
    globalPerMinute: positive(raw.globalPerMinute, DEFAULTS.globalPerMinute, 1),
    delayMax: positive(raw.delayMax, DEFAULTS.delayMax, 0),
    requireNormal: raw.requireNormal !== false,
    // 沒存過清單（新設定、舊的儲存）時，內建選項預設都允許；存過的照清單
    allowedStatuses: cleanStatuses(Array.isArray(raw.allowedStatuses) ? raw.allowedStatuses : STATUS_PRESETS),
  };
}

function hasActiveRules(raw) {
  return normalizeConfig(raw).rules.some(rule => rule.enabled);
}

const KEYWORD_WINDOW_MS = 5000;
// 關鍵字可以有好幾行：顯示時換行與連續空白合成一個空格，太長截斷
const keywordShown = pattern => {
  const text = String(pattern ?? '').replace(/\s+/g, ' ').trim();
  return text.length > 30 ? `${text.slice(0, 30)}…` : text;
};
const unitSuffix = rule => (rule.unit === 'pct' ? '％' : '');
const isUpper = rule => rule.op === 'ge';
const ruleLabel = rule => (rule.kind === 'keyword'
  ? `關鍵字「${keywordShown(rule.pattern)}」`
  : `${rule.stat} ${isUpper(rule) ? '≥' : '≤'} ${rule.value}${unitSuffix(rule)}`);
function rearmLevel(rule) {
  if (rule.unit === 'pct') return isUpper(rule) ? rule.value - rule.buffer : rule.value + rule.buffer;
  return isUpper(rule) ? Math.floor(rule.value * (1 - rule.buffer / 100)) : Math.ceil(rule.value * (1 + rule.buffer / 100));
}
const rearmText = rule => `${isUpper(rule) ? '<' : '>'} ${rearmLevel(rule)}${unitSuffix(rule)}`;
const meets = (rule, current) => (isUpper(rule) ? current >= rule.value : current <= rule.value);
const recovered = (rule, current) => (isUpper(rule) ? current < rearmLevel(rule) : current > rearmLevel(rule));
const improved = (rule, current, from) => (isUpper(rule) ? current < from : current > from);

// io: { now(), readStat(name) → { value, max } | null, status() → 角色狀態的文字 | null（讀不到；舊的 isNormal() → true | false | null 沒給 status 時才用）, send(commands, index), onDisable(index, label, reason), random?() }
function createEngine(rawConfig, io) {
  const config = normalizeConfig(rawConfig);
  // 關鍵字規則看的最近文字（每批一段，seq 遞增）；每條規則的 consumed 是它已經用過的最後一段
  let seq = 0;
  let recent = [];
  const runtime = config.rules.map(rule => ({
    consumed: 0,
    phase: rule.enabled ? 'ready' : 'off',
    fires: [],
    fireValue: null,
    cooldownUntil: 0,
    pendingUntil: null,
    ineffective: 0,
    current: null,
    note: '',
  }));
  let sent = [];
  let pending = [];

  function recentFires(state, now) {
    const windowMs = config.windowMinutes * 60 * 1000;
    state.fires = state.fires.filter(time => now - time < windowMs);
    return state.fires.length;
  }

  function disable(index, reason) {
    runtime[index].phase = 'disabled';
    runtime[index].note = reason;
    io.onDisable(index, ruleLabel(config.rules[index]), reason);
  }

  function fire(index, current, now) {
    const rule = config.rules[index];
    const state = runtime[index];
    if (config.limitFires && recentFires(state, now) >= config.maxFires) {
      disable(index, `${config.windowMinutes} 分鐘內已觸發 ${state.fires.length} 次，達到上限`);
      return;
    }
    if (config.limitGlobal) {
      if (rule.commands.length > config.globalPerMinute) {
        disable(index, `一次要送 ${rule.commands.length} 個指令，超過每分鐘上限 ${config.globalPerMinute}`);
        return;
      }
      if (sent.length + rule.commands.length > config.globalPerMinute) {
        state.note = '已達每分鐘送出上限，稍後再送';
        return;
      }
    }
    const delayMs = Math.round((io.random ? io.random() : Math.random()) * config.delayMax * 1000);
    const executeAt = now + delayMs;
    rule.commands.forEach(() => sent.push(now));
    state.fires.push(now);
    state.fireValue = current;
    state.cooldownUntil = executeAt + rule.cooldown * 1000;
    state.phase = 'waiting';
    state.note = '';
    if (delayMs > 0) {
      state.pendingUntil = executeAt;
      pending.push({ index, at: executeAt });
    } else {
      io.send(rule.commands, index);
    }
  }

  // 角色狀態擋住時回原因（要寫進規則的狀態文字），沒擋住回 null：requireNormal 關著不看；開著時狀態要在 allowedStatuses 裡，讀不到一律擋
  function statusBlock() {
    if (!config.requireNormal) return null;
    if (io.status) {
      // 有些狀態後面帶數字（遊戲的 #status 寫「包紮:27」），比對時拿掉「:數字」，只看名稱
      const raw = io.status();
      const status = typeof raw === 'string' ? raw.replace(/\s*[:：]\s*\d+\s*$/, '').trim() : raw;
      if (typeof status === 'string' && config.allowedStatuses.includes(status)) return null;
      return status ? `角色狀態「${status}」不在允許的狀態裡，暫不觸發` : '讀不到角色狀態，暫不觸發';
    }
    return io.isNormal() === true ? null : '角色狀態不是「正常」，暫不觸發';
  }

  // 到時間的延遲指令才真的送出；這時角色狀態不在允許的清單（預設只有「正常」）就略過這一次
  function runPending(now) {
    const due = pending.filter(item => item.at <= now);
    pending = pending.filter(item => item.at > now);
    due.forEach(item => {
      runtime[item.index].pendingUntil = null;
      if (statusBlock()) return;
      io.send(config.rules[item.index].commands, item.index);
    });
  }

  // 關鍵字規則：冷卻結束就回到待命，狀態文字才不會一直停在「冷卻中」
  function releaseKeywordRules(now) {
    config.rules.forEach((rule, index) => {
      const state = runtime[index];
      if (rule.kind !== 'keyword') return;
      if (state.phase === 'waiting' && now >= state.cooldownUntil) state.phase = 'ready';
      if (state.phase === 'ready') state.note = '';
    });
  }

  // 新出現的遊戲文字（可含多行）。只有待命中的關鍵字規則會看；冷卻中、已停用的直接略過，不補送
  function onText(text) {
    const now = io.now();
    sent = sent.filter(time => now - time < 60 * 1000);
    if (statusBlock()) return;
    const lines = String(text ?? '').split('\n').filter(line => !/^\s*>/.test(line));
    if (!lines.length) return;
    // 遊戲會把長句子在固定寬度硬斷行，所以比對時忽略換行與空白（關鍵字也一樣），跨行的句子才對得到
    const squash = value => value.toLowerCase().replace(/\s+/g, '');
    seq += 1;
    recent.push({ seq, at: now, text: squash(lines.join('')) });
    recent = recent.filter(piece => now - piece.at <= KEYWORD_WINDOW_MS);
    releaseKeywordRules(now);
    config.rules.forEach((rule, index) => {
      if (rule.kind !== 'keyword') return;
      const state = runtime[index];
      // 不是待命（冷卻中、停用）：這一批不能留到之後用
      if (state.phase !== 'ready') { state.consumed = seq; return; }
      const needle = squash(rule.pattern);
      if (!needle) return;
      const joined = recent.filter(piece => piece.seq > state.consumed).map(piece => piece.text).join('');
      if (!joined.includes(needle)) return;
      state.consumed = seq;
      fire(index, null, now);
    });
  }

  function tick() {
    const now = io.now();
    sent = sent.filter(time => now - time < 60 * 1000);
    runPending(now);
    releaseKeywordRules(now);
    const blocked = statusBlock();
    if (blocked) {
      runtime.forEach(state => { if (state.phase !== 'off' && state.phase !== 'disabled') state.note = blocked; });
      return;
    }
    config.rules.forEach((rule, index) => {
      const state = runtime[index];
      if (rule.kind === 'keyword' || state.phase === 'off' || state.phase === 'disabled') return;
      const stat = io.readStat(rule.stat);
      if (!stat || !Number.isFinite(stat.value)) { state.note = '讀不到數值'; return; }
      let current = stat.value;
      if (rule.unit === 'pct') {
        if (!(stat.max > 0)) { state.note = '讀不到上限'; return; }
        current = (stat.value / stat.max) * 100;
      }
      state.current = current;
      state.note = '';
      const hit = meets(rule, current);
      if (state.phase === 'waiting' && recovered(rule, current)) {
        state.phase = 'ready';
        state.ineffective = 0;
      }
      if (state.phase === 'ready') {
        if (hit && now >= state.cooldownUntil) fire(index, current, now);
        return;
      }
      if (now < state.cooldownUntil || !hit) return;
      state.ineffective = improved(rule, current, state.fireValue) ? 0 : state.ineffective + 1;
      if (config.limitIneffective && state.ineffective >= config.maxIneffective) {
        disable(index, `連續 ${state.ineffective} 次觸發後數值都沒${isUpper(rule) ? '回落' : '回升'}`);
        return;
      }
      fire(index, current, now);
    });
  }

  function rearm(index) {
    const state = runtime[index];
    if (!state || state.phase !== 'disabled') return;
    Object.assign(state, { phase: 'ready', fires: [], fireValue: null, cooldownUntil: 0, pendingUntil: null, ineffective: 0, note: '', consumed: seq });
    pending = pending.filter(item => item.index !== index);
  }

  const shown = (rule, value) => (value === null ? '—' : `${Math.round(value * 10) / 10}${unitSuffix(rule)}`);

  function snapshot() {
    const now = io.now();
    return {
      rules: config.rules.map((rule, index) => {
        const state = runtime[index];
        const fires = recentFires(state, now);
        const keyword = rule.kind === 'keyword';
        const count = config.limitFires ? `${fires}/${config.maxFires}` : `${fires} 次`;
        const pendingSeconds = state.pendingUntil === null ? null : Math.max(0, Math.ceil((state.pendingUntil - now) / 1000));
        let text;
        if (state.phase === 'off') text = '未啟用';
        else if (state.phase === 'disabled') text = `已停用：${state.note}`;
        else if (pendingSeconds !== null) text = `命中，${pendingSeconds} 秒後${rule.commands.length ? `執行：${rule.commands.join(' → ')}` : '停止全部功能'}`;
        else if (state.phase === 'waiting') text = keyword ? `已觸發 ${count}，冷卻中` : `已觸發 ${count}，等待回復 ${rearmText(rule)}`;
        else text = state.note || (keyword ? '待命（等待關鍵字）' : `待命（目前 ${shown(rule, state.current)}）`);
        return { label: ruleLabel(rule), kind: rule.kind, phase: state.phase, text, rearm: keyword ? null : rearmLevel(rule), fires, commands: rule.commands, pendingSeconds };
      }),
    };
  }

  return { tick, onText, rearm, snapshot, statusBlock };
}

globalThis.CatworldTriggerEngine = { STATS, MIN_COOLDOWN_SEC, DEFAULTS, GROUPS, loadGroupSettings, normalizeConfig, hasActiveRules, rearmLevel, rearmText, createEngine, cleanNumber, withNumber, NORMAL_STATUS, STATUS_PRESETS, cleanStatuses };
})();
