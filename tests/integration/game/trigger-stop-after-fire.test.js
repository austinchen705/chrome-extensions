// 規則的「命中送出後停止全部功能」（整個 content script 在 jsdom 裡跑，底座在 tests/helpers/game-page.js）：
// 勾了的規則指令送出後，全部功能都停止（指令照常送出），只留在線獎勵的自動領取；沒勾的規則命中照舊繼續跑。
// 底座的頁面沒有 #status，所以規則都要 requireNormal: false。需要 jsdom；沒裝就跳過
const test = require('node:test');
const assert = require('node:assert/strict');

const { ui, boot, sleep, waitFor } = require('../../helpers/game-page');

const SCALE = 10;
const count = (page, command) => page.sent.filter(sent => sent === command).length;
const practice = async page => (await page.ask({ type: 'STATUS' })).triggerGroups.practice;
const keyword = (pattern, commands, extra) => ({ kind: 'keyword', enabled: true, pattern, commands, cooldown: 3, ...extra });
const config = (rules, extra) => ({ rules, delayMax: 0, requireNormal: false, ...extra });

ui('everything stops after the flagged rule\'s commands are sent, except the online reward', async () => {
  const page = await boot({ scale: SCALE });
  try {
  await page.ask({ type: 'START', settings: { fixedItems: [{ command: 'ps', minSeconds: 1, maxSeconds: 1 }], commandDelayMs: 0 } });
  await page.ask({ type: 'START_RANDOM', settings: { fixedItems: [{ command: 'ps', minSeconds: 1, maxSeconds: 1 }], randomItems: [{ command: 'rand1', minSeconds: 1, maxSeconds: 1 }], commandDelayMs: 0 } });
  assert.equal((await page.ask({ type: 'START_TRIGGER', group: 'combat', config: config([keyword('不會出現', ['nope'])]) })).ok, true);
  assert.equal((await page.ask({ type: 'START_TRIGGER', group: 'practice', config: config([keyword('口渴', ['drink'], { stopGroup: true })]) })).ok, true);
  page.output('<span>在線獎勵： 30分鐘後可領取</span>');
  const rewardLine = () => page.hosts()[0].shadowRoot.querySelector('.reward-line');
  assert.ok(await waitFor(() => !rewardLine().hidden, 1000), 'the reward countdown is running');
  assert.equal((await practice(page)).on, true);
  page.output('<span>你覺得口渴。</span>');
  assert.ok(await waitFor(() => count(page, 'drink') === 1, 1000), 'the rule command is still sent');
  const status = await page.ask({ type: 'STATUS' });
  assert.equal(status.triggerGroups.practice.on, false, 'the practice group is stopped');
  assert.match(status.triggerGroups.practice.note, /口渴/, 'the note names the rule that stopped it');
  assert.equal(status.triggerGroups.combat.on, false, 'the other group is stopped too');
  assert.equal(status.running, false, 'the fixed timer is stopped');
  assert.equal(status.randomRunning, false, 'the random timer is stopped');
  assert.equal(rewardLine().hidden, false, 'the online reward is still waiting to be collected');
  const before = page.sent.length;
  await sleep(1500 / SCALE);
  assert.equal(page.sent.length, before, 'nothing else goes out');
  page.output('<span>你覺得口渴。</span>');
  await sleep(500 / SCALE);
  assert.equal(count(page, 'drink'), 1, 'the stopped group does not fire again');
  } finally {
    page.close();
  }
});

ui('trigger only: the single command still goes out after the group stops', async () => {
  const page = await boot({ scale: SCALE });
  try {
  await page.ask({ type: 'START_TRIGGER', group: 'practice', config: config([keyword('口渴', ['drink'], { stopGroup: true })]) });
  page.output('<span>你覺得口渴。</span>');
  assert.ok(await waitFor(() => count(page, 'drink') === 1, 1000), 'nothing else is active, the command is still sent');
  assert.equal((await practice(page)).on, false);
  assert.equal((await page.ask({ type: 'STATUS' })).running, false, 'the timer was never started');
  } finally {
    page.close();
  }
});

ui('with a hit delay the group stops only once the delayed commands are sent', async () => {
  const page = await boot({ scale: SCALE });
  try {
  await page.ask({ type: 'START_TRIGGER', group: 'practice', config: config([keyword('口渴', ['drink', 'eat'], { stopGroup: true })], { delayMax: 1 }) });
  page.output('<span>你覺得口渴。</span>');
  assert.ok(await waitFor(() => count(page, 'eat') === 1, 3000), 'both commands are sent after the delay');
  assert.equal(count(page, 'drink'), 1);
  assert.equal((await practice(page)).on, false);
  } finally {
    page.close();
  }
});

ui('only the flagged rule stops the group; an unflagged rule keeps it running', async () => {
  const page = await boot({ scale: SCALE });
  try {
  await page.ask({ type: 'START_TRIGGER', group: 'practice', config: config([
    keyword('口渴', ['drink']),
    keyword('悟到', ['stop'], { stopGroup: true }),
  ]) });
  page.output('<span>你覺得口渴。</span>');
  assert.ok(await waitFor(() => count(page, 'drink') === 1, 1000));
  await sleep(200 / SCALE);
  assert.equal((await practice(page)).on, true, 'the unflagged rule leaves the group running');
  page.output('<span>你悟到了什麼。</span>');
  assert.ok(await waitFor(() => count(page, 'stop') === 1, 1000));
  const state = await practice(page);
  assert.equal(state.on, false, 'the flagged rule stops the group');
  assert.match(state.note, /悟到/);
  } finally {
    page.close();
  }
});

ui('two rules hit by the same text: both commands are sent, the group stops once', async () => {
  const page = await boot({ scale: SCALE });
  try {
  await page.ask({ type: 'START_TRIGGER', group: 'practice', config: config([
    keyword('口渴', ['drink'], { stopGroup: true }),
    keyword('覺得', ['eat']),
  ]) });
  page.output('<span>你覺得口渴。</span>');
  assert.ok(await waitFor(() => count(page, 'drink') === 1 && count(page, 'eat') === 1, 1000), 'the rule that fired in the same pass still sends');
  const state = await practice(page);
  assert.equal(state.on, false);
  assert.match(state.note, /口渴/, 'the note names the rule that stopped the group');
  } finally {
    page.close();
  }
});

ui('a flagged rule with no commands still stops the group (stop-only rule)', async () => {
  const page = await boot({ scale: SCALE });
  try {
  assert.equal((await page.ask({ type: 'START_TRIGGER', group: 'practice', config: config([keyword('沒有任何進步', [], { stopGroup: true })]) })).ok, true, 'a stop-only rule is enough to start the group');
  assert.equal((await practice(page)).on, true);
  page.output('<span>你的基礎不好，並沒有任何進步。</span>');
  assert.ok(await waitFor(async () => (await practice(page)).on === false, 1000), 'the group stops without sending anything');
  assert.equal(page.sent.length, 0, 'no command is sent');
  assert.match((await practice(page)).note, /沒有任何進步/);
  } finally {
    page.close();
  }
});
