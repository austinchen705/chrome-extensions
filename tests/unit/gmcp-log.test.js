// GMCP 紀錄：gmcp-tap.js（MAIN world，在 vm 裡用假的 WebSocket 跑真正的檔案）取出 GMCP 的方式與隱藏，以及 gmcp-log.js 的累計與上限。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dir = path.join(__dirname, '..', '..', 'catworld-auto-command');
require(path.join(dir, 'gmcp-log.js'));
const L = globalThis.CatworldGmcpLog;

// ---- gmcp-tap.js ----
// 假的 WebSocket：記下掛上的 listener，測試用 deliver 把一個封包送給它們
function loadTap() {
  const posted = [];
  class FakeSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    constructor(url) { this.url = url; this.listeners = []; this.onmessage = null; }
    addEventListener(type, fn) { if (type === 'message') this.listeners.push(fn); }
    deliver(data) { this.listeners.forEach(fn => fn({ data })); }
  }
  const window = { WebSocket: FakeSocket, location: { origin: 'https://catworld.muds.tw' }, postMessage: (message, origin) => posted.push({ message, origin }) };
  window.window = window;
  const context = vm.createContext({ window, TextDecoder, Uint8Array, ArrayBuffer, Date });
  vm.runInContext(fs.readFileSync(path.join(dir, 'gmcp-tap.js'), 'utf8'), context);
  return { Tapped: window.WebSocket, Native: FakeSocket, posted, window };
}
const bytes = (...parts) => Uint8Array.from(parts.flatMap(part => (typeof part === 'string' ? [...Buffer.from(part, 'utf8')] : [...part])));
const gmcp = text => bytes([255, 250, 201], text, [255, 240]);
const buffer = u8 => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);

test('the wrapper keeps the constructor sane: instanceof, statics, name, and the page still gets its own onmessage', () => {
  const { Tapped, Native } = loadTap();
  const socket = new Tapped('wss://x');
  assert.ok(socket instanceof Native);
  assert.ok(socket instanceof Tapped);
  assert.equal(Tapped.OPEN, 1);
  assert.equal(Tapped.name, 'WebSocket');
  assert.equal(socket.url, 'wss://x');
  assert.equal(socket.onmessage, null, 'the tap never touches onmessage');
  assert.equal(socket.listeners.length, 1, 'it adds exactly one message listener of its own');
});

test('one frame with one GMCP message gives its type and data, plain text data included', () => {
  const { Tapped, posted } = loadTap();
  const socket = new Tapped('wss://x');
  socket.deliver(buffer(bytes('some text ', gmcp('room.location {"id":"a1"}'), ' more text')));
  socket.deliver(buffer(gmcp('driver.time 12:30')));
  assert.equal(posted.length, 2);
  assert.deepEqual([posted[0].message.type, posted[0].message.data, posted[0].message.source, posted[0].origin], ['room.location', '{"id":"a1"}', 'catworld-auto-command/gmcp', 'https://catworld.muds.tw']);
  assert.equal(posted[1].message.data, '12:30');
  assert.ok(Number.isFinite(posted[0].message.t));
});

test('several GMCP messages in one frame come out in order, and other telnet commands between them are skipped', () => {
  const { Tapped, posted } = loadTap();
  new Tapped('wss://x').deliver(buffer(bytes(gmcp('char.vitals {"hp":1}'), [255, 251, 91], gmcp('cooldown {"a":2}'), [255, 250, 31, 0, 80, 255, 240], gmcp('map.sync 3'))));
  assert.deepEqual(posted.map(item => item.message.type), ['char.vitals', 'cooldown', 'map.sync']);
});

test('a message split across two frames is joined, wherever the cut falls', () => {
  const whole = bytes('x', gmcp('map.update {"n":"cut"}'), 'y');
  for (let cut = 1; cut < whole.length; cut++) {
    const { Tapped, posted } = loadTap();
    const socket = new Tapped('wss://x');
    socket.deliver(buffer(whole.slice(0, cut)));
    socket.deliver(buffer(whole.slice(cut)));
    assert.equal(posted.length, 1, `cut at ${cut}`);
    assert.deepEqual([posted[0].message.type, posted[0].message.data], ['map.update', '{"n":"cut"}']);
  }
});

test('255 255 inside a message is one 0xFF byte and does not end it; the escape pair outside GMCP is not a command', () => {
  const { Tapped, posted } = loadTap();
  const socket = new Tapped('wss://x');
  socket.deliver(buffer(bytes([255, 255], 'text', [255, 250, 201], 'msg.append a', [255, 255], 'b', [255, 240])));
  assert.equal(posted.length, 1);
  assert.equal(posted[0].message.type, 'msg.append');
  assert.equal(posted[0].message.data, 'a�b', '0xFF is not valid UTF-8, so it decodes to a replacement character');
});

test('UTF-8 Chinese comes through intact, even when a frame cuts a character in half', () => {
  const whole = gmcp('channel.begin {"text":"你好，貓世界"}');
  const cut = whole.indexOf(0xE4) + 1; // 「你」的第一個位元組之後
  const { Tapped, posted } = loadTap();
  const socket = new Tapped('wss://x');
  socket.deliver(buffer(whole.slice(0, cut)));
  socket.deliver(buffer(whole.slice(cut)));
  assert.equal(posted[0].message.data, '{"text":"你好，貓世界"}');
});

test('presence.*, auto-login.* and settings.download forward only the type and the data length, never the data', () => {
  const { Tapped, posted } = loadTap();
  const socket = new Tapped('wss://x');
  ['presence.challenge secret-code', 'auto-login.username alice', 'auto-login.confirm {"k":"v"}', 'settings.download {"all":"settings"}', 'presence.x y'].forEach(text => socket.deliver(buffer(gmcp(text))));
  assert.equal(posted.length, 5);
  posted.forEach(({ message }) => {
    assert.equal(message.redacted, true);
    assert.equal('data' in message, false);
    assert.ok(message.length > 0);
    assert.ok(!JSON.stringify(message).match(/secret|alice|settings"/));
  });
  assert.equal(posted[0].message.length, 'secret-code'.length);
});

test('unknown types are forwarded too, and string frames and junk are ignored without throwing', () => {
  const { Tapped, posted } = loadTap();
  const socket = new Tapped('wss://x');
  socket.deliver('plain string frame');
  socket.deliver(null);
  socket.deliver(buffer(gmcp('brand.new {"x":1}')));
  assert.deepEqual(posted.map(item => item.message.type), ['brand.new']);
});

// ---- gmcp-log.js ----
const ev = (type, data, t = 1) => ({ type, data, length: data.length, t });

test('per type: count, first and last time, and only the last 20 samples, each cut to 2000 characters with the real length kept', () => {
  const state = L.emptyState(0);
  for (let i = 0; i < 25; i++) L.addEvent(state, ev('char.vitals', `v${i}`, 100 + i));
  const entry = state.types['char.vitals'];
  assert.deepEqual([entry.count, entry.first, entry.last, entry.samples.length], [25, 100, 124, 20]);
  assert.equal(entry.samples[0].data, 'v5');
  L.addEvent(state, ev('long', 'x'.repeat(5000)));
  assert.equal(state.types.long.samples[0].data.length, 2000);
  assert.equal(state.types.long.samples[0].length, 5000);
  assert.equal(state.total, 26);
});

test('redacted events keep a length-only sample and timeline entry', () => {
  const state = L.emptyState(0);
  L.addEvent(state, { type: 'presence.challenge', redacted: true, length: 12, t: 5 });
  assert.deepEqual(state.types['presence.challenge'].samples, [{ t: 5, redacted: true, length: 12 }]);
  assert.deepEqual(state.timeline, [{ t: 5, type: 'presence.challenge', length: 12 }]);
});

test('map.data keeps the first full sample per map name only, at most 30 maps, skipping one over 300 KB, and a total budget', () => {
  const state = L.emptyState(0);
  L.addEvent(state, ev('map.data', JSON.stringify({ name: 'town', v: 1 })));
  L.addEvent(state, ev('map.data', JSON.stringify({ name: 'town', v: 2 })));
  assert.equal(JSON.parse(state.maps.town.data).v, 1, 'the first sample stays');
  L.addEvent(state, ev('map.data', 'not json'));
  L.addEvent(state, ev('map.data', JSON.stringify({ nameless: true })));
  assert.deepEqual(Object.keys(state.maps), ['town']);
  const big = JSON.stringify({ name: 'huge', pad: 'x'.repeat(L.MAP_CHARS) });
  L.addEvent(state, ev('map.data', big));
  assert.deepEqual([state.maps.huge.skipped, state.maps.huge.length, 'data' in state.maps.huge], [true, big.length, false]);
  for (let i = 0; i < 40; i++) L.addEvent(state, ev('map.data', JSON.stringify({ name: `m${i}` })));
  assert.equal(Object.keys(state.maps).length, L.MAX_MAPS);
  const budget = L.emptyState(0);
  const chunk = JSON.stringify({ name: 'a', pad: 'x'.repeat(290000) });
  for (let i = 0; i < 8; i++) L.addEvent(budget, ev('map.data', chunk.replace('"a"', `"b${i}"`)));
  const kept = Object.values(budget.maps).filter(entry => entry.data).length;
  assert.ok(kept * 290000 <= L.MAP_BUDGET && kept >= 4, `kept ${kept}`);
});

test('the timeline keeps the last 500 events with data cut to 300 characters, and sent commands go in it', () => {
  const state = L.emptyState(0);
  for (let i = 0; i < 510; i++) L.addEvent(state, ev('room.location', `r${i}`, i));
  L.addSent(state, 'north', 999);
  L.addSent(state, '', 1000);
  assert.equal(state.timeline.length, 500);
  assert.equal(state.timeline[0].data, 'r11');
  assert.deepEqual(state.timeline.at(-1), { t: 999, sent: 'north' });
  L.addEvent(state, ev('long', 'y'.repeat(1000)));
  assert.equal(state.timeline.at(-1).data.length, 300);
});

test('the number of types is capped and type names are cut', () => {
  const state = L.emptyState(0);
  for (let i = 0; i < 80; i++) L.addEvent(state, ev(`t${i}`, 'x'));
  assert.equal(Object.keys(state.types).length, L.MAX_TYPES);
  L.addEvent(state, ev('z'.repeat(500), 'x'));
  assert.ok(Object.keys(state.types).every(name => name.length <= 64));
});

test('normalize survives junk from storage, and fromMessage only takes what the tap sent', () => {
  [null, 'x', [], { types: 5, maps: 'a', timeline: 'b' }, { types: { a: 5, b: { samples: 'no' } } }].forEach(raw => {
    const state = L.normalize(raw, 7);
    assert.deepEqual([typeof state.since, state.timeline.length, Object.keys(state.types).length, Object.keys(state.maps).length], ['number', 0, 0, 0]);
  });
  assert.equal(L.fromMessage({ source: 'other', type: 'a', t: 1 }), null);
  assert.equal(L.fromMessage({ source: L.SOURCE, type: 5, t: 1 }), null);
  assert.equal(L.fromMessage('x'), null);
  assert.deepEqual(L.fromMessage({ source: L.SOURCE, type: 'a', data: 'd', length: 1, t: 2 }), { type: 'a', data: 'd', redacted: false, length: 1, t: 2 });
});

test('exportText is a catworld-gmcp-log file holding the whole log, and an empty one still exports', () => {
  const state = L.emptyState(1000);
  L.addEvent(state, ev('driver.time', '1', 1001));
  const file = JSON.parse(L.exportText(state, { version: '9', now: 2000 }));
  assert.deepEqual([file.format, file.version, file.exportedWith, file.total, Object.keys(file.types)], ['catworld-gmcp-log', 1, '9', 1, ['driver.time']]);
  assert.equal(JSON.parse(L.exportText(undefined)).total, 0);
  assert.equal(L.describe(undefined), '還沒有紀錄');
  assert.match(L.describe(state), /共 1 筆、1 種類型/);
});

test('the log is not in any backup block; the tap is a manifest MAIN-world script that document_start loads, and the log helper is in the page list', () => {
  require(path.join(dir, 'character-store.js'));
  const backup = require(path.join(dir, 'settings-backup.js')) && globalThis.CatworldSettingsBackup;
  assert.ok(!backup.BLOCKS.some(block => block.keys.includes('gmcpLog') || block.keys.includes('gmcpLogEnabled')));
  assert.ok(backup.EXCLUDED_KEYS.includes('gmcpLog') && backup.EXCLUDED_KEYS.includes('gmcpLogEnabled'));
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const tap = manifest.content_scripts[1];
  assert.deepEqual([tap.js, tap.world, tap.run_at, tap.matches], [['gmcp-tap.js'], 'MAIN', 'document_start', manifest.content_scripts[0].matches]);
  assert.ok(manifest.content_scripts[0].js.includes('gmcp-log.js'));
  assert.ok(!manifest.content_scripts[0].js.includes('gmcp-tap.js'), 'the tap must not also run in the isolated world');
});
