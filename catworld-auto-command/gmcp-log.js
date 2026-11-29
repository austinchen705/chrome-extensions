// GMCP 紀錄（分析用）的資料整理：純函式，不碰 DOM 與 chrome.*。gmcp-tap.js 轉過來的事件在這裡累計成要存進 chrome.storage.local.gmcpLog 的樣子。
// 規格與限制見 docs/claude/gmcp-log.md。
(() => {
const KEY = 'gmcpLog';
const ENABLED_KEY = 'gmcpLogEnabled';
const SOURCE = 'catworld-auto-command/gmcp'; // 要和 gmcp-tap.js 的標記一致
const FORMAT = 'catworld-gmcp-log';
const MAX_TYPES = 50; // 最多記幾種類型（防亂來的類型把儲存撐爆）
const MAX_TYPE_NAME = 64;
const SAMPLES = 20; // 每種類型留最近幾筆
const SAMPLE_CHARS = 2000;
const MAX_MAPS = 30;
const MAP_CHARS = 300000; // 一張地圖最多這麼多字元，超過的不留內容（截一半的 JSON 沒用）
const MAP_BUDGET = 1500000; // 所有地圖內容加起來最多這麼多字元
const TIMELINE = 500;
const TIMELINE_CHARS = 300;

const emptyState = (now = Date.now()) => ({ since: now, total: 0, types: {}, maps: {}, timeline: [] });
const clip = (text, max) => (typeof text === 'string' && text.length > max ? text.slice(0, max) : text ?? '');

// 讀回儲存的值：形狀不對的部分丟掉，不信任儲存裡的東西
function normalize(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyState(now);
  const state = emptyState(Number.isFinite(raw.since) ? raw.since : now);
  state.total = Number.isFinite(raw.total) ? raw.total : 0;
  if (raw.types && typeof raw.types === 'object') {
    Object.entries(raw.types).slice(0, MAX_TYPES).forEach(([type, entry]) => {
      if (!entry || typeof entry !== 'object' || !Array.isArray(entry.samples)) return;
      state.types[type] = { count: Number(entry.count) || 0, first: Number(entry.first) || 0, last: Number(entry.last) || 0, samples: entry.samples.filter(sample => sample && typeof sample === 'object').slice(-SAMPLES) };
    });
  }
  if (raw.maps && typeof raw.maps === 'object') {
    Object.entries(raw.maps).slice(0, MAX_MAPS).forEach(([name, entry]) => { if (entry && typeof entry === 'object') state.maps[name] = entry; });
  }
  if (Array.isArray(raw.timeline)) state.timeline = raw.timeline.filter(item => item && typeof item === 'object').slice(-TIMELINE);
  return state;
}

const mapChars = state => Object.values(state.maps).reduce((sum, entry) => sum + (typeof entry.data === 'string' ? entry.data.length : 0), 0);

function mapName(data) {
  try {
    const name = JSON.parse(data)?.name;
    return typeof name === 'string' && name ? name : null;
  } catch {
    return null;
  }
}

// event：{ type, data?, redacted?, length?, t }（gmcp-tap.js 轉來的，去掉 source）。直接改 state 並回傳它
function addEvent(state, event) {
  const type = clip(String(event.type ?? ''), MAX_TYPE_NAME);
  if (!type) return state;
  if (!state.types[type] && Object.keys(state.types).length >= MAX_TYPES) return state;
  const t = event.t;
  const redacted = event.redacted === true;
  const data = redacted ? undefined : String(event.data ?? '');
  const length = Number.isFinite(event.length) ? event.length : data?.length ?? 0;

  state.total += 1;
  const entry = state.types[type] ?? (state.types[type] = { count: 0, first: t, last: t, samples: [] });
  entry.count += 1;
  entry.last = t;
  const sample = redacted ? { t, redacted: true, length } : { t, data: clip(data, SAMPLE_CHARS), length };
  entry.samples.push(sample);
  if (entry.samples.length > SAMPLES) entry.samples.splice(0, entry.samples.length - SAMPLES);

  if (type === 'map.data' && !redacted) {
    const name = mapName(data);
    if (name && !state.maps[name] && Object.keys(state.maps).length < MAX_MAPS) {
      if (data.length > MAP_CHARS || mapChars(state) + data.length > MAP_BUDGET) state.maps[name] = { t, length, skipped: true };
      else state.maps[name] = { t, length, data };
    }
  }

  state.timeline.push(redacted ? { t, type, length } : { t, type, data: clip(data, TIMELINE_CHARS) });
  if (state.timeline.length > TIMELINE) state.timeline.splice(0, state.timeline.length - TIMELINE);
  return state;
}

// 工具自己送出的指令，放進時間線讓指令和 room.location 對得起來
function addSent(state, command, t) {
  const text = String(command ?? '');
  if (!text) return state;
  state.timeline.push({ t, sent: clip(text, TIMELINE_CHARS) });
  if (state.timeline.length > TIMELINE) state.timeline.splice(0, state.timeline.length - TIMELINE);
  return state;
}

// 從 window message 的 data 取出事件；不是 gmcp-tap.js 發的就回 null
function fromMessage(data) {
  if (!data || typeof data !== 'object' || data.source !== SOURCE || typeof data.type !== 'string' || !Number.isFinite(data.t)) return null;
  return { type: data.type, data: typeof data.data === 'string' ? data.data : undefined, redacted: data.redacted === true, length: data.length, t: data.t };
}

function exportText(state, { version = '', now = Date.now() } = {}) {
  const log = normalize(state, now);
  return JSON.stringify({ format: FORMAT, version: 1, exportedWith: String(version), exportedAt: new Date(now).toISOString(), ...log }, null, 2);
}

function describe(state) {
  const log = normalize(state, 0);
  if (!log.total) return '還沒有紀錄';
  return `共 ${log.total} 筆、${Object.keys(log.types).length} 種類型、從 ${new Date(log.since).toLocaleString('zh-TW', { hour12: false })} 開始`;
}

globalThis.CatworldGmcpLog = { KEY, ENABLED_KEY, SOURCE, FORMAT, MAX_TYPES, SAMPLES, SAMPLE_CHARS, MAX_MAPS, MAP_CHARS, MAP_BUDGET, TIMELINE, TIMELINE_CHARS, emptyState, normalize, addEvent, addSent, fromMessage, exportText, describe };
})();
