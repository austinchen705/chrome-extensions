// GMCP 紀錄的 content script 接線：整個 content script 在 jsdom 裡跑，gmcp-tap.js 轉來的 window message 在開關開著時累計並節流存進 gmcpLog；
// 關著不記；送出的指令進時間線（登入階段沒有角色名時不記）；設定頁清除後不會被舊資料寫回。
const test = require('node:test');
const assert = require('node:assert/strict');
const { ui, boot, waitFor, sleep } = require('../../helpers/game-page');

const SOURCE = 'catworld-auto-command/gmcp';
// scale 100：節流的 5 秒變 50 毫秒
const page = (initialStore = {}) => boot({ scale: 100, initialStore });
const tapMessage = (p, payload) => p.w.dispatchEvent(new p.w.MessageEvent('message', { data: { source: SOURCE, t: Date.now(), ...payload }, source: p.w }));

ui('with the toggle off nothing is recorded or written', async () => {
  const p = await page();
  try {
    await sleep(50);
    tapMessage(p, { type: 'room.location', data: '{"id":1}', length: 8 });
    await sleep(300);
    assert.equal('gmcpLog' in p.store, false);
  } finally { p.close(); }
});

ui('with the toggle on, tap messages are counted and written to gmcpLog in one throttled batch; messages from other sources are ignored', async () => {
  const p = await page({ gmcpLogEnabled: true });
  try {
    await sleep(100);
    tapMessage(p, { type: 'room.location', data: '{"id":1}', length: 8 });
    tapMessage(p, { type: 'room.location', data: '{"id":2}', length: 8 });
    tapMessage(p, { type: 'presence.challenge', redacted: true, length: 6 });
    p.w.dispatchEvent(new p.w.MessageEvent('message', { data: { source: 'someone-else', type: 'x', t: 1 }, source: p.w }));
    p.w.dispatchEvent(new p.w.MessageEvent('message', { data: { source: SOURCE, type: 'forged', t: 1 }, source: null }));
    assert.ok(await waitFor(() => p.store.gmcpLog?.total === 3), 'written after the throttle');
    assert.equal(p.store.gmcpLog.types['room.location'].count, 2);
    assert.equal('data' in p.store.gmcpLog.types['presence.challenge'].samples[0], false);
    assert.deepEqual(Object.keys(p.store.gmcpLog.types).sort(), ['presence.challenge', 'room.location']);
  } finally { p.close(); }
});

ui('commands the extension sends go in the timeline once the tab title has a character name, and not before (login phase)', async () => {
  const p = await page({ gmcpLogEnabled: true });
  try {
    await sleep(100);
    p.w.document.title = 'CatWorld';
    p.w.document.getElementById('input').value = 'secret-password';
    p.w.document.getElementById('f').dispatchEvent(new p.w.Event('submit', { cancelable: true, bubbles: true }));
    p.w.document.title = '小貓 - CatWorld';
    p.w.document.getElementById('input').value = 'north';
    p.w.document.getElementById('f').dispatchEvent(new p.w.Event('submit', { cancelable: true, bubbles: true }));
    tapMessage(p, { type: 'room.location', data: '{}', length: 2 });
    assert.ok(await waitFor(() => p.store.gmcpLog?.timeline?.length === 2));
    assert.equal(p.store.gmcpLog.timeline.map(item => item.sent ?? item.type).join(), 'north,room.location');
    assert.ok(!JSON.stringify(p.store.gmcpLog).includes('secret-password'));
  } finally { p.close(); }
});

ui('clearing the stored log in the settings page empties the in-memory one, so a later write does not bring the old log back', async () => {
  const p = await page({ gmcpLogEnabled: true });
  try {
    await sleep(100);
    tapMessage(p, { type: 'a', data: '1', length: 1 });
    assert.ok(await waitFor(() => p.store.gmcpLog?.total === 1));
    delete p.store.gmcpLog;
    p.changeListeners.forEach(fn => fn({ gmcpLog: { oldValue: {}, newValue: undefined } }, 'local'));
    tapMessage(p, { type: 'b', data: '2', length: 1 });
    assert.ok(await waitFor(() => p.store.gmcpLog?.total === 1));
    assert.deepEqual(Object.keys(p.store.gmcpLog.types), ['b']);
  } finally { p.close(); }
});
