// 依怪指定指令（mobCommands）：一行一組「怪名、怪名 = 開打 指令；kill 指令；特攻 指令」的解析與比對
const test = require('node:test');
const assert = require('node:assert/strict');
require('../../catworld-auto-command/map-hunt.js');
const { parseMobCommands, mobCommandsFor } = globalThis.CatworldMapHunt;

test('parseMobCommands: names split on 、 (spaces stay part of the name); items split only before 開打／kill／特攻, so the special keeps its own ;', () => {
  const { rules, bad } = parseMobCommands('紅花會 幫眾、red pupil = 開打 fs；kill kss；特攻 pss;pss\n嘍囉 = 特攻 -');
  assert.deepEqual(bad, []);
  assert.deepEqual(rules.map(({ names, fight, kill, special }) => ({ names, fight, kill, special })), [
    { names: ['紅花會 幫眾', 'red pupil'], fight: 'fs', kill: 'kss', special: 'pss;pss' },
    { names: ['嘍囉'], fight: undefined, kill: undefined, special: '-' },
  ]);
});

test('parseMobCommands: a line without =, without names, with an unknown item or a macro as the opener is reported and not used', () => {
  const { rules, bad } = parseMobCommands('幫眾\n = 開打 fs\n嘍囉 = 打 fs\n老頭 = 開打 fs;pss\n\n狗 = kill kx');
  assert.deepEqual(rules.map(rule => rule.names), [['狗']]);
  assert.equal(bad.length, 4);
  assert.match(bad[0], /第 1 行.*沒有「=」/);
  assert.match(bad[1], /第 2 行.*沒有怪名/);
  assert.match(bad[2], /第 3 行.*要寫成/);
  assert.match(bad[3], /第 4 行.*只能填一個指令/);
});

test('mobCommandsFor: a name contained in the full name matches (Chinese or the English ID); the topmost line wins; no match gives null', () => {
  const { rules } = parseMobCommands('red pupil = 開打 a\n幫眾 = 開打 b');
  assert.equal(mobCommandsFor(rules, '紅花會 幫眾(red pupil)').fight, 'a');
  assert.equal(mobCommandsFor(rules, '丐幫 幫眾(beggar)').fight, 'b');
  assert.equal(mobCommandsFor(rules, '測試怪(test mob)'), null);
});

test('parseMobCommands: 連開 followed by keywords keeps them (split by , ， 、); 連開 alone has none', () => {
  const { rules, bad } = parseMobCommands('文泰來 = 開打 fp；連開 被你攻了個措手不及、定住了\n嘍囉 = 連開');
  assert.deepEqual(bad, []);
  assert.deepEqual(rules[0].chainWords, ['被你攻了個措手不及', '定住了']);
  assert.equal(rules[0].chain, true);
  assert.equal(rules[0].fight, 'fp');
  assert.equal(rules[1].chainWords, undefined);
});

test('parseMobCommands: 連開 at the end of a line is a flag, not part of the special; a line with only 連開 is fine', () => {
  const { rules, bad } = parseMobCommands('幫眾 = 開打 fp；kill kp；特攻 pss；連開\n嘍囉 = 連開\n老頭 = 開打 fs');
  assert.deepEqual(bad, []);
  assert.deepEqual(rules.map(({ names, fight, special, chain }) => ({ names, fight, special, chain })), [
    { names: ['幫眾'], fight: 'fp', special: 'pss', chain: true },
    { names: ['嘍囉'], fight: undefined, special: undefined, chain: true },
    { names: ['老頭'], fight: 'fs', special: undefined, chain: undefined },
  ]);
});
