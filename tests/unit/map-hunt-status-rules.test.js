// 狀態出現時的指令（statusRules）：一行一組「狀態名、狀態名 = [戰鬥中 ]指令」的解析，與舊 poisonCommand 設定的轉換
const test = require('node:test');
const assert = require('node:assert/strict');
require('../../catworld-auto-command/map-hunt.js');
const { parseStatusRules, normalizeSettings } = globalThis.CatworldMapHunt;

test('parseStatusRules: names split on 、 and the command keeps its own ; and =', () => {
  const { rules, bad } = parseStatusRules('龍涎毒、蛇毒 = exert depoison;eat pill\n封招 = set a=b');
  assert.deepEqual(bad, []);
  assert.deepEqual(rules.map(({ names, command, fight }) => ({ names, command, fight })), [
    { names: ['龍涎毒', '蛇毒'], command: 'exert depoison;eat pill', fight: false },
    { names: ['封招'], command: 'set a=b', fight: false },
  ]);
});

test('parseStatusRules: 戰鬥中 followed by a space marks the line as also firing during a fight', () => {
  const { rules } = parseStatusRules('封招 = 戰鬥中 eat pill\n定身 = 戰鬥中\u3000recall\n中毒 = 戰鬥中eat');
  assert.deepEqual(rules.map(({ command, fight }) => ({ command, fight })), [
    { command: 'eat pill', fight: true },
    { command: 'recall', fight: true },
    { command: '戰鬥中eat', fight: false },
  ]);
});

test('parseStatusRules: lines without =, names, command, or naming 忙碌 / 正常 do not take effect and are reported', () => {
  const { rules, bad } = parseStatusRules('封招 eat\n = eat\n中毒 =\n中毒 = 戰鬥中\n忙碌 = eat\n蛇毒、正常 = eat\n\n  \n蛇毒 = ok');
  assert.deepEqual(rules.map(rule => rule.names), [['蛇毒']]);
  assert.equal(bad.length, 6);
  assert.match(bad[0], /第 1 行.*沒有「=」/);
  assert.match(bad[1], /第 2 行.*沒有狀態名稱/);
  assert.match(bad[2], /第 3 行.*沒有指令/);
  assert.match(bad[3], /第 4 行.*沒有指令/);
  assert.match(bad[4], /第 5 行.*「忙碌」/);
  assert.match(bad[5], /第 6 行.*「正常」/);
});

test('parseStatusRules: empty or missing text gives no rules and no problems', () => {
  [undefined, null, '', '  \n '].forEach(text => assert.deepEqual(parseStatusRules(text), { rules: [], bad: [] }));
});

test('normalizeSettings: the old poisonCommand and poisonNames become one statusRules line and the old keys are gone', () => {
  const out = normalizeSettings({ poisonCommand: ' exert depoison ', poisonNames: '蛇毒、火毒' });
  assert.equal(out.statusRules, '蛇毒、火毒 = exert depoison');
  assert.equal('poisonCommand' in out, false);
  assert.equal('poisonNames' in out, false);
});

test('normalizeSettings: a poisonCommand without poisonNames uses the old default names', () => {
  assert.equal(normalizeSettings({ poisonCommand: 'ep' }).statusRules, '蛇毒、龍涎毒 = ep');
});

test('normalizeSettings: an existing statusRules wins over the old keys, an empty poisonCommand converts nothing', () => {
  assert.equal(normalizeSettings({ poisonCommand: 'ep', statusRules: '封招 = x' }).statusRules, '封招 = x');
  assert.equal(normalizeSettings({ poisonCommand: 'ep', statusRules: '' }).statusRules, '');
  assert.equal(normalizeSettings({ poisonCommand: '  ' }).statusRules, '');
  assert.equal(normalizeSettings(null).statusRules, '');
});

test('normalizeSettings: statusRules keeps its line breaks', () => {
  assert.equal(normalizeSettings({ statusRules: '  封招 = a\n定身 = b  ' }).statusRules, '封招 = a\n定身 = b');
});

test('parseStatusRules: a name with >N only counts when the number after it in the status bar is larger; 忙碌 needs a number', () => {
  const { rules, bad } = parseStatusRules('忙碌>5 = 戰鬥中 ride 3\n忙碌 = x\n龍涎毒＞10、蛇毒 = epp');
  assert.deepEqual(rules.map(rule => rule.conds), [[{ name: '忙碌', over: 5 }], [{ name: '龍涎毒', over: 10 }, { name: '蛇毒', over: null }]]);
  assert.deepEqual(rules.map(rule => rule.names), [['忙碌'], ['龍涎毒', '蛇毒']]);
  assert.equal(rules[0].fight, true);
  assert.equal(bad.length, 1);
  assert.match(bad[0], /第 2 行.*忙碌>5/);
});
