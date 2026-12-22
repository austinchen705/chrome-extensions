// 設定頁「戰鬥」區塊的流程示意（fightFlow）：房間有 3 隻要打的怪時，照目前設定會依序送哪些指令
const test = require('node:test');
const assert = require('node:assert/strict');
require('../../catworld-auto-command/map-hunt.js');
const { fightFlow, normalizeSettings } = globalThis.CatworldMapHunt;

const flow = raw => fightFlow(normalizeSettings(raw));
const line = row => `${row.label}：${row.steps.map(step => (step.cmd ? `[${step.cmd}]${step.times ? `×${step.times}` : ''}` : step.text)).join(' → ')}`;
const lines = raw => flow(raw).rows.map(line);

test('fightFlow: defaults knock out, wait, finish, and loot every corpse once the room is clear', () => {
  assert.deepEqual(lines({}), [
    '第 1 隻：[fight 順位] → 昏倒 → 等 1～3 秒 → [k 順位] → 死了',
    '第 2 隻：[fight 順位] → 昏倒 → 等 1～3 秒 → [k 順位] → 死了',
    '第 3 隻：[fight 順位] → 昏倒 → 等 1～3 秒 → [k 順位] → 死了',
    '整間打完：[gc]×3',
  ]);
  assert.deepEqual(flow({}).warns, []);
});

test('fightFlow: the per-kill command follows each kill and waits for triggers; loot each puts the loot command there too', () => {
  assert.deepEqual(lines({ perKillCommand: 'exercise double', finishDelayMinSec: 0, finishDelayMaxSec: 0 }), [
    '第 1 隻：[fight 順位] → 昏倒 → [k 順位] → 死了 → [exercise double] → 等觸發與補氣做完',
    '第 2 隻：[fight 順位] → 昏倒 → [k 順位] → 死了 → [exercise double] → 等觸發與補氣做完',
    '第 3 隻：[fight 順位] → 昏倒 → [k 順位] → 死了 → [exercise double] → 等觸發與補氣做完',
    '整間打完：[gc]×3',
  ]);
  assert.deepEqual(lines({ lootTiming: 'each', perKillCommand: 'exercise double', finishDelayMinSec: 2, finishDelayMaxSec: 2 })[0],
    '第 1 隻：[fight 順位] → 昏倒 → 等 2 秒 → [k 順位] → 死了 → [gc] → [exercise double] → 等觸發與補氣做完');
  assert.equal(lines({ lootTiming: 'each' }).length, 3, 'no room-end row');
});

test('fightFlow: finish after all opens all three first, then finishes them one by one', () => {
  assert.deepEqual(lines({ finishAfterAll: 'on', fightCommand: 'fs', finishCommand: 'kx' }), [
    '第 1 隻：[fs 順位] → 昏倒，先不補刀',
    '第 2 隻：[fs 順位] → 昏倒，先不補刀',
    '第 3 隻：[fs 順位] → 昏倒，先不補刀',
    '補刀 第 1 隻：等 1～3 秒 → [kx 順位] → 死了',
    '補刀 第 2 隻：等 1～3 秒 → [kx 順位] → 死了',
    '補刀 第 3 隻：等 1～3 秒 → [kx 順位] → 死了',
    '整間打完：[gc]×3',
  ]);
});

test('fightFlow: without finishing only knocks out, and warns that the loot command has no corpse', () => {
  const result = flow({ finishKnockedOut: 'off' });
  assert.deepEqual(result.rows.map(line), [
    '第 1 隻：[fight 順位] → 昏倒，不補刀',
    '第 2 隻：[fight 順位] → 昏倒，不補刀',
    '第 3 隻：[fight 順位] → 昏倒，不補刀',
    '整間打完：[gc]×3',
  ]);
  assert.match(result.warns.join('\n'), /沒有屍體/);
  assert.deepEqual(flow({ finishKnockedOut: 'off', afterKillCommand: '' }).warns, []);
});

test('fightFlow: fight all sends the opener once, finishes with "k *", and never sends the per-kill command', () => {
  const result = flow({ fightAll: 'on', fightCommand: 'fa', perKillCommand: 'exercise double' });
  assert.deepEqual(result.rows.map(line), ['整間：[fa] → 等全部昏倒 → 等 1～3 秒 → [k *] → 全部死了 → [gc]×3']);
  assert.match(result.warns.join('\n'), /打全體.*每隻打死後送的指令/);
  assert.deepEqual(flow({ fightAll: 'on', fightCommand: 'fa', finishKnockedOut: 'off' }).rows.map(line), ['整間：[fa] → 等全部昏倒，不補刀']);
});

test('fightFlow: a kill opener kills outright, and the do option wraps the special into the opener', () => {
  assert.equal(lines({ fightCommand: 'kill' })[0], '第 1 隻：[kill 順位] → 死了');
  assert.equal(lines({ openerHasSpecial: 'do', specialCommand: 'pss' })[0], '第 1 隻：[do fight 順位,pss] → 昏倒 → 等 1～3 秒 → [k 順位] → 死了');
  assert.equal(lines({ openerHasSpecial: 'do', specialCommand: 'a;b' })[0], '第 1 隻：[fight 順位] → 昏倒 → 等 1～3 秒 → [k 順位] → 死了', 'a macro special is not wrapped');
});

test('fightFlow: only the full fight mode has a flow', () => {
  assert.equal(flow({ fightMode: 'assist' }), null);
});
