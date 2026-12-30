// 地圖巡怪：map-hunt-fight（103 組；共用底座在 tests/helpers/map-hunt-world.js，整個 content script 在 jsdom 裡跑）。
const test = require('node:test');
const assert = require('node:assert/strict');
const { ui, sleep, waitFor, fixture } = require('../../helpers/game-page');
const {
  SCALE,
  REQUIRED,
  boot,
  MOB,
  openPicker,
  pickBoxes,
  mobsAt,
  mobsIn,
  MOB_B,
  world,
  tick,
  pick,
  huntText,
  click,
  alerts,
  pinRandom,
  MOB_LINE,
  KNOCKED_LINE,
  FIGHT,
  KO_LINE,
  mobsLines,
  setKee,
  hunting,
  countOf,
  say,
  OTHER_LINE,
  at,
  sortPage,
  sortScript,
  sortState,
  lookOut,
  assistPage,
  MOB_FIGHTING,
  huntLog,
  LINE,
  REST,
  typeIn,
  endsAfterFight,
  dropsAtFirstLook,
  ZOMBIE,
  ZOMBIE_FIGHTING,
  ATTACK_LINE,
  ambushWorld,
  CORPSE_LINE,
  NOT_ALIVE_LINE,
  ALIAS_LIST,
  DOG_LINE,
  addOtherArea,
  PERSON,
  NOT_FOUND,
} = require('../../helpers/map-hunt-world');

// ---- 被圍攻：l 看到醒著、標 <戰鬥中> 的怪就不送 fight／kill，只放特攻等牠們倒下，全部昏了才一隻一隻補刀 ----
const SIEGE_SETTINGS = { ...REQUIRED, specialCommand: 'sp', specialIntervalSec: 1 };

const GANG_ATTACK = '看起來測試怪想殺死你！';

// 把第 nth 隻（只數 ※ 行）換成屍體
const killNth = (lines, command) => {
  const nth = Number(command.split(' ')[1]);
  let seen = 0;
  const index = lines.findIndex(line => line.includes('※') && (seen += 1) === nth);
  if (index >= 0) lines[index] = CORPSE_LINE;
};


ui('fight: three monsters with the same name are fought one at a time with a fresh l before the next one, and the three gc are sent only after the last one is down', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(3) } } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', FIGHT, 'l', FIGHT, 'l', FIGHT, 'gc', 'gc', 'gc']);
    assert.equal(await hunting(page), false);
  } finally {
    page.close();
  }
});

ui('fight: the command that starts a fight is a setting, so f is sent with the monster ID, and the retry after a timeout uses it too', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, fightCommand: 'f', fightTimeoutSec: 5 };
    let starts = 0;
    const script = (command, { say: tell }) => {
      if (command !== 'f 1') return false;
      starts += 1;
      // 第一次沒有結束句（只印一句話，免得機器慢時撞上 8 秒無回應的看門狗）：逾時後看一眼，怪還在、沒在打，就再送一次
      tell(starts === 2 ? '測試怪死了。' : '你對著測試怪說道：請指教。');
      return true;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.equal(countOf(game, 'f 1'), 2, `started with f and retried with f (${game.log.join(',')})`);
    assert.equal(game.log.filter(command => command.startsWith('fight ')).length, 0, 'fight itself is never sent');
  } finally {
    page.close();
  }
});

ui('fight: the kill command is a setting, so a refusal gets k when the user set that', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, killCommand: 'k' };
    const script = (command, { say: tell }) => {
      if (command === FIGHT) { tell('看起來測試怪並不想跟你較量。'); return true; }
      if (command === 'k 1') { tell('測試怪死了。'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', FIGHT, 'k 1', 'gc']);
  } finally {
    page.close();
  }
});

ui('fight: a refusal switches to the refusal command, and a monster knocked out by that kill is not finished again', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, fightCommand: 'fx', killCommand: 'kx', finishCommand: '' };
    const room = { lines: mobsLines(1) };
    const script = (command, { say: tell }) => {
      if (command === 'fx 1') { tell('看起來測試怪並不想跟你較量。'); return true; }
      if (command === 'kx 1') { room.lines = []; tell(KO_LINE); tell('測試怪死了。'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: room }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log.filter(command => /^(fx|kx|k|kill|fight) /.test(command)), ['fx 1', 'kx 1'], 'the kill keeps going after the knockout, no k on top');
  } finally {
    page.close();
  }
});

ui('fight: a monster knocked out by fight is finished with the finishing command, which defaults to k', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, killCommand: 'kx', finishCommand: '' };
    const room = { lines: mobsLines(1) };
    const script = (command, { say: tell }) => {
      if (command === FIGHT) { room.lines = [KNOCKED_LINE]; tell(KO_LINE); return true; }
      if (command === 'k 1') { room.lines = []; tell('測試怪死了。'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: room }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', FIGHT, 'k 1', 'gc']);
  } finally {
    page.close();
  }
});

ui('fight: an opening command that is itself a kill waits for the death instead of finishing the knockout', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, fightCommand: 'k', finishCommand: 'k' };
    const room = { lines: mobsLines(1) };
    const script = (command, { say: tell }) => {
      if (command === 'k 1') { room.lines = []; tell(KO_LINE); tell('測試怪死了。'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: room }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', 'k 1', 'gc']);
  } finally {
    page.close();
  }
});

ui('fight: a refusal switches this fight to kill and logs it, but never marks the monster as no-fight', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const script = (command, { say: tell }) => {
      if (command === FIGHT) { tell('看起來測試怪並不想跟你較量。'); return true; }
      if (command === 'kill 1') { tell('測試怪死了。'); return true; }
      return false;
    };
    world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.ok(page.sent.includes('kill 1'), 'this fight goes on with kill');
    await sleep(300);
    assert.ok(!(page.store.mapHuntNoFight ?? []).includes(MOB), 'not marked');
    const { text } = await page.ask({ type: 'HUNT_LOG' });
    assert.match(text, /拒戰，這場改用 kill/);
    assert.doesNotMatch(text, /記成不能 fight/);
  } finally {
    page.close();
  }
});

ui('pick list: an open list shows a no-fight mark saved while it is open', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } } });
    await openPicker(page, MOB);
    const button = () => pickBoxes(page).find(box => box.value === MOB).closest('.hunt-pick-row').querySelector('.hnofight');
    assert.equal(button().textContent, '可 fight');
    page.store.mapHuntNoFight = [MOB];
    page.changeListeners.forEach(fn => fn({ mapHuntNoFight: { newValue: [MOB] } }, 'local'));
    assert.ok(await waitFor(() => button()?.textContent === '直接 kill', 2000), button()?.textContent);
  } finally {
    page.close();
  }
});

ui('fight: a monster marked as no-fight is opened with the refusal command straight away, and its knockout is not finished again', async () => {
  const page = await boot({ scale: SCALE, initialStore: { mapHuntNoFight: [MOB] } });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, fightCommand: 'fx', killCommand: 'kx' };
    const room = { lines: mobsLines(1) };
    const script = (command, { say: tell }) => {
      if (command === 'kx 1') { room.lines = []; tell(KO_LINE); tell('測試怪死了。'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: room }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', 'kx 1', 'gc']);
  } finally {
    page.close();
  }
});

ui('pick list: each monster has a no-fight button that saves the mark and clears it again, without ticking the monster', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } } });
    await openPicker(page, MOB);
    const button = () => pickBoxes(page).find(box => box.value === MOB).closest('.hunt-pick-row').querySelector('.hnofight');
    assert.equal(button().textContent, '可 fight');
    button().click();
    assert.ok(await waitFor(() => page.store.mapHuntNoFight?.includes(MOB)), 'marked');
    assert.equal(button().textContent, '直接 kill');
    assert.equal(pickBoxes(page).find(box => box.value === MOB).checked, false, 'the mark does not tick the monster');
    button().click();
    assert.ok(await waitFor(() => Array.isArray(page.store.mapHuntNoFight) && !page.store.mapHuntNoFight.includes(MOB)), 'cleared');
    assert.equal(button().textContent, '可 fight');
  } finally {
    page.close();
  }
});

ui('fight: when the finishing kill misses (nothing at that number), it looks again and finishes the monster still lying there, without taking a corpse first', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const room = { lines: mobsLines(1) };
    const script = (command, { say: tell }) => {
      if (command === FIGHT) { room.lines = [KNOCKED_LINE]; tell(KO_LINE); return true; }
      if (command === 'kill 1' && countOf(game, 'kill 1') === 1) { tell('你想殺誰？'); return true; }
      if (command === 'kill 1') { room.lines = []; tell('測試怪死了。'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: room }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', FIGHT, 'kill 1', 'l', 'kill 1', 'gc'], 'the miss is not a kill: no corpse command and no leaving until it is dead');
  } finally {
    page.close();
  }
});

ui('fight: a monster already knocked out before the fight (the game says it cannot fight any more) is finished off right away, not after the timeout', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const room = { lines: mobsLines(1) };
    // 使用者貼的真實輸出：被打時自動戰鬥把牠打昏，接著送的 f 2 回「扶桑浪人已經無法戰鬥了。」，之後等到逾時才動
    const script = (command, { say: tell }) => {
      if (command === FIGHT) { room.lines = [KNOCKED_LINE]; tell('測試怪已經無法戰鬥了。'); return true; }
      if (command === 'kill 1') { room.lines = []; tell('測試怪死了。'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: room }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', FIGHT, 'kill 1', 'gc']);
  } finally {
    page.close();
  }
});

ui('fight: a monster that does not want to fight gets kill after the refusal; a knockout does not end that kill, and only when the wait shows it still lying there does it get one more kill; the corpse is taken only after the death sentence', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const script = (command, { say: tell }) => {
      if (command === FIGHT) { tell('看起來測試怪並不想跟你較量。'); return true; }
      if (command === 'kill 1') { tell(countOf(game, 'kill 1') === 1 ? KO_LINE : '測試怪死了。'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', FIGHT, 'kill 1', 'l', 'kill 1', 'gc']);
  } finally {
    page.close();
  }
});

ui('fight: the after-kill command can be several commands and is the one from the settings', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, afterKillCommand: 'get corpse;gc' };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', FIGHT, 'get corpse', 'gc']);
  } finally {
    page.close();
  }
});

ui('fight: no end sentence for a long time means an l: a monster that is knocked out gets a kill to finish it, then counts as over', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, fightTimeoutSec: 5 };
    const room = { lines: mobsLines(1) };
    const script = command => {
      if (command === FIGHT) { room.lines[0] = '  ※測試怪(test mob) <昏迷不醒> [fight][kill]'; return true; }
      if (command === 'kill 1') { say(page, '測試怪死了。'); room.lines.splice(0, 1); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: room }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', FIGHT, 'l', 'kill 1', 'gc']);
  } finally {
    page.close();
  }
});

ui('fight: a monster still in <戰鬥中> after the wait keeps the fight going', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, fightTimeoutSec: 5 };
    const room = { lines: [MOB_LINE] };
    const script = command => {
      if (command === FIGHT) { room.lines = ['  ※測試怪(test mob) <戰鬥中> [fight][kill]']; return true; } // 打起來之後一直沒結束
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: room }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'l') >= 3, 4000), 'it looked more than once and kept waiting');
    assert.equal(await hunting(page), true);
    assert.equal(countOf(game, FIGHT), 1, 'it did not start the fight again');
    say(page, '測試怪死了。');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 4000), huntText(page));
  } finally {
    page.close();
  }
});

ui('fight: when the recount still shows the same monsters after three kills in a row (each one respawns at once) the room is given up, and the gc of every kill is sent before leaving', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const script = (command, { say: tell }) => {
      if (command === FIGHT) { tell('測試怪死了。'); return true; } // 死了馬上又刷一隻：房間裡的怪數不變
      if (command === 'gc') { return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(2) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(async () => !(await hunting(page)), 8000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', FIGHT, 'l', FIGHT, 'l', FIGHT, 'l', 'gc', 'gc', 'gc']);
    assert.match(huntText(page), /略過 1 間.*t\/c 打不動/);
  } finally {
    page.close();
  }
});

ui('vitals: low jing sends its command and an empty shen command is skipped', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, ginBelow: 50, ginCommand: 'eatgin', senBelow: 50, senCommand: '' };
    const doc = page.w.document;
    doc.body.insertAdjacentHTML('beforeend', '<span id="gin">20</span><span id="eff_gin">100</span><span id="sen">20</span><span id="eff_sen">100</span>');
    const game = world(page, { at: 'a', looks: { c: { lines: [] } } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'eatgin') >= 1, 4000), game.log.join('|'));
    assert.equal(game.log.some(command => /sen/.test(command)), false, 'nothing is sent for shen without a command');
  } finally {
    page.close();
  }
});

// 狀態指令（statusRules）：狀態欄含狀態名就送指令並暫停巡怪（不走路、不看房間、不開打），狀態消失才接著做；舊的 poisonCommand 設定轉成一行
const statusPage = async (status, settings = {}) => {
  const page = await boot({ scale: SCALE });
  page.store.mapMonsters = mobsAt('c');
  page.store.mapHuntSettings = { ...REQUIRED, statusRules: '龍涎毒、蛇毒 = ep', ...settings };
  page.w.document.body.insertAdjacentHTML('beforeend', `<span id="status">${status}</span>`);
  return page;
};
const setStatus = (page, text) => { page.w.document.getElementById('status').textContent = text; };
const POISONED = '龍涎毒 x3';
const ENGAGE_LINE = '你對著測試怪喝道：「看招！」';

ui('status rules: a listed status sends its command and holds the hunt (no step, look or fight) until the status is gone, then the hunt goes on', async () => {
  const page = await statusPage(POISONED);
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'ep') === 1, 4000), game.log.join('|'));
    await sleep(150);
    assert.deepEqual(game.log, ['ep'], 'nothing else is sent while the status stays');
    setStatus(page, '正常');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), `${huntText(page)} ${game.log.join()}`);
    assert.equal(countOf(game, 'ep'), 1);
    assert.equal(countOf(game, FIGHT), 1, 'the monster is fought once the status is gone');
    const log = await huntLog(page);
    assert.match(log, /狀態 龍涎毒，送 ep（第 1 次），暫停巡怪/);
    assert.match(log, /狀態解除 還在原房間/);
  } finally {
    page.close();
  }
});

ui('status rules: a listed status is sent while the hunt rests at a decision point, not only after the rest', async () => {
  const page = await statusPage(POISONED, { healMode: 'rest', restBelow: 50, restResume: 80 });
  try {
    setKee(page, 30);
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'ep') === 1, 4000), game.log.join('|'));
    assert.equal(game.log.some(command => command === 'e'), false, 'still resting, no step');
  } finally {
    page.close();
  }
});

ui('status rules: a status that stays gets its command 3 times and is then waited out without walking; an unlisted poison is only logged', async () => {
  const page = await statusPage('龍涎毒 x9');
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(async () => /狀態未解 龍涎毒 送 3 次還在/.test(await huntLog(page)), 6000), game.log.join('|'));
    await sleep(1200);
    assert.deepEqual(game.log, ['ep', 'ep', 'ep'], 'three sends, no walking, still waiting');
    assert.equal(await hunting(page), true);
  } finally {
    page.close();
  }
  const other = await statusPage('火毒 x2');
  try {
    const game = world(other, { at: 'a', looks: { c: { lines: [] } } });
    await pick(other, MOB);
    click(other, '.hstart');
    assert.ok(await waitFor(async () => /中了 火毒，不在狀態指令的清單/.test(await huntLog(other)), 4000));
    assert.ok(await waitFor(() => countOf(game, 'e') >= 1, 4000), 'an unlisted poison does not hold the hunt');
    assert.equal(countOf(game, 'ep'), 0, game.log.join('|'));
  } finally {
    other.close();
  }
});

ui('status rules: a line without 戰鬥中 is not sent during a fight, only after the fight', async () => {
  const page = await statusPage('正常');
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: (command, { say: tell }) => {
      if (command === FIGHT) { setStatus(page, POISONED); tell(ENGAGE_LINE); return true; } // 開打：中毒，怪還沒倒
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, FIGHT) === 1, 4000), game.log.join('|'));
    await sleep(600);
    assert.equal(countOf(game, 'ep'), 0, 'not sent while fighting');
    say(page, '測試怪死了。');
    assert.ok(await waitFor(() => countOf(game, 'ep') === 1, 4000), game.log.join('|'));
    await sleep(500);
    assert.deepEqual(game.log.slice(game.log.indexOf('ep') + 1).filter(command => command !== 'ep'), [], 'the hunt stays put after the fight while the status is on');
    setStatus(page, '正常');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), `${huntText(page)} ${game.log.join()}`);
  } finally {
    page.close();
  }
});

ui('status rules: a 戰鬥中 line is sent mid-fight, the fight commands and the fight timeout pause until the status is gone, then the fight goes on', async () => {
  const page = await statusPage('正常', { statusRules: '龍涎毒 = 戰鬥中 ep', fightTimeoutSec: 5, specialCommand: 'sp', specialIntervalSec: 1 });
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: (command, { say: tell }) => {
      if (command === FIGHT) { setStatus(page, POISONED); tell(ENGAGE_LINE); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'ep') === 1, 4000), game.log.join('|'));
    const sent = game.log.length;
    await sleep(800); // 遠超過 5 秒的戰鬥逾時（每個 tick 縮成 10 毫秒）
    assert.deepEqual(game.log.slice(sent).filter(command => command !== 'ep'), [], 'no special, l or fight while held (only the repeated ep)');
    setStatus(page, '正常');
    say(page, '測試怪死了。');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), `${huntText(page)} ${game.log.join()}`);
    assert.equal(countOf(game, FIGHT), 1);
    assert.match(await huntLog(page), /狀態解除 還在原房間/);
  } finally {
    page.close();
  }
});

ui('status rules: a command that moves the character within the area: after the status is gone the hunt walks back to the original room and goes on', async () => {
  const page = await statusPage(POISONED, { statusRules: '龍涎毒 = go' });
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: (command, { say: tell }) => {
      if (command === 'go') { game.at = 'b'; tell('你走開了。'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'go') === 1, 4000), game.log.join('|'));
    await sleep(100);
    assert.deepEqual(game.log, ['go']);
    setStatus(page, '正常');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), `${huntText(page)} ${game.log.join()}`);
    assert.ok(game.log.indexOf('w') > game.log.indexOf('go') && game.log.indexOf('w') < game.log.indexOf(FIGHT), `walked back before fighting: ${game.log.join()}`);
    assert.match(await huntLog(page), /狀態解除 人在 t\/b，走回原房間 t\/a/);
  } finally {
    page.close();
  }
});

ui('status rules: a monster that refuses fight after the hunt left its room mid-fight is not marked no-fight, the fight goes on with kill', async () => {
  const page = await statusPage('正常', { statusRules: '龍涎毒 = 戰鬥中 go' });
  try {
    let fights = 0;
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: (command, { say: tell }) => {
      if (command === FIGHT && (fights += 1) === 1) { setStatus(page, POISONED); tell(ENGAGE_LINE); return true; }
      if (command === FIGHT) { tell('看起來測試怪並不想跟你較量。'); return true; }
      if (command === 'go') { game.at = 'b'; tell('你走開了。'); return true; }
      if (command === 'kill 1') { tell('測試怪死了。'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'go') === 1, 4000), game.log.join('|'));
    setStatus(page, '正常');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), `${huntText(page)} ${game.log.join()}`);
    assert.equal(countOf(game, FIGHT), 2, game.log.join());
    assert.ok(countOf(game, 'kill 1') >= 1, game.log.join());
    assert.ok(!(page.store.mapHuntNoFight ?? []).includes(MOB), 'not marked');
  } finally {
    page.close();
  }
});

ui('status rules: a command that moved the character is not sent again while the status stays', async () => {
  const page = await statusPage('龍涎毒 x9', { statusRules: '龍涎毒 = go' });
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: (command, { say: tell }) => {
      if (command === 'go') { game.at = 'b'; tell('你走開了。'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(async () => /人已離開原房間 t\/a，不再送 go/.test(await huntLog(page)), 6000), game.log.join('|'));
    await sleep(1200);
    assert.deepEqual(game.log, ['go'], 'sent once, no walking while the status stays');
    assert.equal(await hunting(page), true);
  } finally {
    page.close();
  }
});

ui('status rules: a command that takes the character out of the area: the restReturnCommand brings it back, then it walks to the original room', async () => {
  const page = await statusPage(POISONED, { statusRules: '龍涎毒 = go', restReturnCommand: 'back' });
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: (command, { say: tell }) => {
      if (command === 'go') { game.at = 'r1'; tell('你走開了。'); return true; }
      if (command === 'back') { game.at = 'b'; tell('你回來了。'); return true; }
      return false;
    } });
    addOtherArea(page, game);
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'go') === 1, 4000), game.log.join('|'));
    await sleep(300);
    assert.equal(countOf(game, 'back'), 0, 'no return while the status is on');
    setStatus(page, '正常');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 15000), `${huntText(page)} ${game.log.join()}`);
    assert.ok(game.log.indexOf('back') > game.log.indexOf('go'), game.log.join());
    assert.ok(game.log.indexOf('w') > game.log.indexOf('back') && game.log.indexOf('w') < game.log.indexOf(FIGHT), game.log.join());
    assert.match(await huntLog(page), /狀態解除 回到巡怪區/);
  } finally {
    page.close();
  }
});

ui('status rules: a command that takes the character out of the area with no restReturnCommand stops the hunt with an alert', async () => {
  const page = await statusPage(POISONED, { statusRules: '龍涎毒 = go' });
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: (command, { say: tell }) => {
      if (command === 'go') { game.at = 'r1'; tell('你走開了。'); return true; }
      return false;
    } });
    addOtherArea(page, game);
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'go') === 1, 4000), game.log.join('|'));
    setStatus(page, '正常');
    assert.ok(await waitFor(() => /狀態指令讓人離開了巡怪區，沒填回到巡怪區的指令，已停止/.test(huntText(page)), 6000), huntText(page));
    assert.equal(await hunting(page), false);
    assert.equal(alerts(page).length, 1);
  } finally {
    page.close();
  }
});

ui('status rules: the old poisonCommand setting still cures the default poisons (converted to a statusRules line)', async () => {
  const page = await statusPage('龍涎毒 x3', { statusRules: undefined, poisonCommand: 'ep' });
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: [] } } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'ep') === 1, 4000), game.log.join('|'));
    setStatus(page, '正常');
    await sleep(1000);
    assert.equal(countOf(game, 'ep'), 1, game.log.join('|'));
    assert.match(await huntLog(page), /狀態 龍涎毒，送 ep（第 1 次）/);
  } finally {
    page.close();
  }
});

for (const how of ['status', 'bar']) {
  ui(`busy: while the character is busy (${how === 'status' ? 'the status says 忙碌' : 'the busy cooldown bar runs'}) the hunt neither walks nor fights`, async () => {
    const page = await boot({ scale: SCALE });
    try {
      page.store.mapMonsters = mobsAt('c');
      page.store.mapHuntSettings = { ...REQUIRED };
      const doc = page.w.document;
      let busy = true;
      if (how === 'status') {
        if (!doc.getElementById('status')) doc.body.insertAdjacentHTML('beforeend', '<span id="status"></span>');
        doc.getElementById('status').textContent = '忙碌:3';
      } else {
        doc.body.insertAdjacentHTML('beforeend', '<div class="cooldown" id="busy"><div></div></div>');
        doc.getElementById('busy').firstElementChild.getAnimations = () => [{ playState: busy ? 'running' : 'finished' }];
      }
      const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } } });
      await pick(page, MOB);
      click(page, '.hstart');
      await sleep(600);
      assert.equal(game.log.length, 0, `nothing is sent while busy (${game.log.join('|')})`);
      busy = false;
      if (how === 'status') doc.getElementById('status').textContent = '正常';
      assert.ok(await waitFor(() => countOf(game, FIGHT) >= 1, 4000), game.log.join('|'));
    } finally {
      page.close();
    }
  });
}

ui('vitals: an injury below its line sends its own command, while a full current value and an empty injury command send nothing', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, ginBelow: 50, ginCommand: 'eatgin', ginHurtBelow: 100, ginHurtCommand: 'healgin', keeHurtBelow: 100, keeHurtCommand: '' };
    const doc = page.w.document;
    // 精目前值滿的（100/100），傷勢 80%；氣傷勢 70% 但沒填指令
    doc.body.insertAdjacentHTML('beforeend', '<span id="gin">100</span><span id="eff_gin">100</span><span id="max_gin">80</span><span id="max_kee">70</span>');
    const game = world(page, { at: 'a', looks: { c: { lines: [] } } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'healgin') >= 1, 4000), game.log.join('|'));
    assert.equal(countOf(game, 'eatgin'), 0, 'the current jing is full');
  } finally {
    page.close();
  }
});

ui('fight: the special attack waits until the game cooldown bar (#perform) has finished', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 1 };
    // 遊戲的冷卻條：#perform 裡一個子 div，CSS 動畫在跑＝冷卻中（jsdom 沒有 CSS 動畫，用 getAnimations 模擬）
    const doc = page.w.document;
    const bar = doc.createElement('div');
    bar.id = 'perform';
    const inner = doc.createElement('div');
    let running = true;
    inner.getAnimations = () => (running ? [{ playState: 'running' }] : [{ playState: 'finished' }]);
    bar.appendChild(inner);
    doc.body.appendChild(bar);
    const script = command => {
      if (command === FIGHT || command === 'pt') { say(page, '你揮拳打中測試怪。'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, FIGHT) >= 1, 4000), 'the fight starts');
    await sleep(600);
    assert.equal(countOf(game, 'pt'), 0, 'no special attack while the cooldown bar is running');
    running = false;
    assert.ok(await waitFor(() => countOf(game, 'pt') >= 1, 4000), 'the special attack goes once the bar has finished');
  } finally {
    page.close();
  }
});

// 開打指令含特攻（openerHasSpecial）：測試放一個假的 #perform 冷卻條，回傳開關
const performBar = page => {
  const doc = page.w.document;
  const bar = doc.createElement('div');
  bar.id = 'perform';
  const inner = doc.createElement('div');
  const state = { running: false };
  inner.getAnimations = () => [{ playState: state.running ? 'running' : 'finished' }];
  bar.appendChild(inner);
  doc.body.appendChild(bar);
  return state;
};

ui('opener special: when the opening command fires the special (the #perform bar runs), no special is sent in that fight', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 1, specialOnce: 'on', openerHasSpecial: 'on' };
    const bar = performBar(page);
    const script = command => {
      if (command === FIGHT) { say(page, '你揮拳打中測試怪。'); bar.running = true; setTimeout(() => { bar.running = false; }, 60); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, FIGHT) >= 1, 4000), 'the fight starts');
    await sleep(600);
    assert.equal(countOf(game, 'pt'), 0, 'the opener already fired the special, so none is sent');
    assert.doesNotMatch(await huntLog(page), /特攻補放/);
  } finally {
    page.close();
  }
});

ui('opener special: when the bar never runs within 3 seconds the special is sent once, then not again (specialOnce)', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 60, specialOnce: 'on', openerHasSpecial: 'on' };
    performBar(page);
    const script = command => {
      if (command === FIGHT || command === 'pt') { say(page, '你揮拳打中測試怪。'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, FIGHT) >= 1, 4000), 'the fight starts');
    await sleep(60);
    assert.equal(countOf(game, 'pt'), 0, 'nothing is sent inside the 3-second window');
    assert.ok(await waitFor(() => countOf(game, 'pt') >= 1, 4000), 'the special is topped up once the window is over');
    await sleep(400);
    assert.equal(countOf(game, 'pt'), 1, 'exactly one special in this fight');
    assert.match(await huntLog(page), /特攻補放/);
  } finally {
    page.close();
  }
});

ui('opener special: with the option off the special follows the interval as before, even when the bar ran after the opener', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 1, specialOnce: 'on' };
    const bar = performBar(page);
    const script = command => {
      if (command === FIGHT) { say(page, '你揮拳打中測試怪。'); bar.running = true; setTimeout(() => { bar.running = false; }, 60); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'pt') >= 1, 4000), 'the special goes by the interval');
    assert.doesNotMatch(await huntLog(page), /特攻補放/);
  } finally {
    page.close();
  }
});

ui('opener special: a bar that was already running when the opener went out does not count, the special is sent once after the bar has finished', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 60, specialOnce: 'on', openerHasSpecial: 'on' };
    const bar = performBar(page);
    bar.running = true; // 上一場的特攻還在冷卻
    const script = command => {
      if (command === FIGHT || command === 'pt') { say(page, '你揮拳打中測試怪。'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, FIGHT) >= 1, 4000), 'the fight starts');
    await sleep(400);
    assert.equal(countOf(game, 'pt'), 0, 'nothing is sent while the old cooldown still runs');
    bar.running = false;
    assert.ok(await waitFor(() => countOf(game, 'pt') >= 1, 4000), 'the special is topped up once the bar has finished');
    await sleep(300);
    assert.equal(countOf(game, 'pt'), 1, 'exactly one special');
    assert.match(await huntLog(page), /特攻補放/);
  } finally {
    page.close();
  }
});

ui('opener special: a bar that stops and runs again inside the window means the opener special fired, so no top-up', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 60, specialOnce: 'on', openerHasSpecial: 'on' };
    const bar = performBar(page);
    bar.running = true;
    const script = command => {
      if (command === FIGHT) {
        say(page, '你揮拳打中測試怪。');
        setTimeout(() => { bar.running = false; }, 30);
        setTimeout(() => { bar.running = true; }, 70);
        setTimeout(() => { bar.running = false; }, 110);
        return true;
      }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, FIGHT) >= 1, 4000), 'the fight starts');
    await sleep(600);
    assert.equal(countOf(game, 'pt'), 0, 'the restart of the bar was the opener special');
    assert.doesNotMatch(await huntLog(page), /特攻補放/);
  } finally {
    page.close();
  }
});

// 自動包成 do（openerHasSpecial: 'do'）：開打和特攻包成一個 do 一起送，不用自己設別名
ui('opener special do: the opener goes out as one do with the special, and no separate special follows when the bar runs', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 1, specialOnce: 'on', openerHasSpecial: 'do' };
    const bar = performBar(page);
    const script = command => {
      if (command === `do ${FIGHT},pt`) { say(page, '你揮拳打中測試怪。'); bar.running = true; setTimeout(() => { bar.running = false; }, 60); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, `do ${FIGHT},pt`) >= 1, 4000), 'the opener is wrapped in do');
    await sleep(600);
    assert.equal(countOf(game, FIGHT), 0, 'no bare fight');
    assert.equal(countOf(game, 'pt'), 0, 'no separate special');
    assert.doesNotMatch(await huntLog(page), /特攻補放/);
  } finally {
    page.close();
  }
});

ui('opener special do: with the bar still running from the last fight the opener is a bare fight and the special follows once the bar has finished', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 60, specialOnce: 'on', openerHasSpecial: 'do' };
    const bar = performBar(page);
    bar.running = true;
    const script = command => {
      if (command === FIGHT || command === 'pt') { say(page, '你揮拳打中測試怪。'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, FIGHT) >= 1, 4000), 'a bare fight goes out');
    assert.equal(countOf(game, `do ${FIGHT},pt`), 0, 'not wrapped while the bar runs');
    await sleep(300);
    assert.equal(countOf(game, 'pt'), 0, 'nothing while the bar runs');
    bar.running = false;
    assert.ok(await waitFor(() => countOf(game, 'pt') >= 1, 4000), 'the special follows without waiting the 60-second interval');
    await sleep(300);
    assert.equal(countOf(game, 'pt'), 1, 'exactly one special');
    assert.match(await huntLog(page), /特攻補放/);
  } finally {
    page.close();
  }
});

ui('opener special do: a special that is a macro (has ;) is not wrapped, the opener is a bare fight', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt;pp', specialIntervalSec: 60, specialOnce: 'on', openerHasSpecial: 'do' };
    performBar(page);
    const script = command => {
      if (command === FIGHT) { say(page, '你揮拳打中測試怪。'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, FIGHT) >= 1, 4000), 'a bare fight goes out');
    assert.ok(!game.log.some(command => command.startsWith('do ')), 'nothing is wrapped in do');
  } finally {
    page.close();
  }
});

ui('fight: the special attack repeats while the monster lives, a busy refusal is just waited out, and it stops with the end sentence', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 1 };
    const script = command => {
      if (command === FIGHT) return true;
      if (command === 'pt') { say(page, '( 你上一個動作還沒有完成，不能施用外功。 )'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'pt') >= 3, 4000), 'it keeps trying after being told it is busy');
    say(page, '測試怪死了。');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 4000), huntText(page));
    const total = countOf(game, 'pt');
    await sleep(300);
    assert.equal(countOf(game, 'pt'), total, 'no special attack after the monster is gone');
  } finally {
    page.close();
  }
});

ui('fight: "who do you want to use this on" stops the special attack for that fight', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 1 };
    const script = command => {
      if (command === FIGHT) return true;
      if (command === 'pt') { say(page, '你要對誰施展這個招式?'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'pt') >= 1, 3000));
    await sleep(500);
    assert.equal(countOf(game, 'pt'), 1, 'sent once, then never again in this fight');
    say(page, '測試怪死了。');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 4000), huntText(page));
  } finally {
    page.close();
  }
});

ui('fight: in eat mode the eat command is sent when the qi is low, not more often than every 5 seconds', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, eatBelow: 50, eatCommand: 'eat pill' };
    setKee(page, 30);
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: command => command === FIGHT });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'eat pill') >= 1 && game.log.includes(FIGHT), 3000));
    await sleep(120);
    assert.equal(countOf(game, 'eat pill'), 1, 'not again before the 5 seconds (scaled) are over');
    say(page, '測試怪死了。');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 4000), huntText(page));
  } finally {
    page.close();
  }
});

ui('fight: in rest mode a qi below the danger line goes home, stops the hunt and raises an alert', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, healMode: 'rest', dangerBelow: 20, homeCommand: 'recall' };
    setKee(page, 60);
    const script = command => {
      if (command !== FIGHT) return false;
      setKee(page, 10);
      return true;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => game.log.includes('recall'), 4000), huntText(page));
    assert.equal(await hunting(page), false);
    assert.equal(alerts(page).length, 1);
    const count = game.log.length;
    await sleep(300);
    assert.equal(game.log.length, count, 'nothing is sent after going home');
  } finally {
    page.close();
  }
});

ui('fight: a fight that gets no reply at all is stopped by the no-reply watchdog like every other feature', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: command => command === FIGHT });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => alerts(page).some(message => /沒有收到遊戲回應/.test(message.reason)), 6000));
    assert.equal(await hunting(page), false);
    const count = game.log.length;
    await sleep(300);
    assert.equal(game.log.length, count);
  } finally {
    page.close();
  }
});

ui('fight: while a captcha is pending only its answer is sent, and when the answer fails the hunt is stopped with the rest', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: command => command === FIGHT || command === '62044' });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => game.log.includes(FIGHT), 3000));
    const before = game.log.length;
    page.output(fixture('sprite-62044.html'));
    assert.ok(await waitFor(() => alerts(page).length >= 1, 8000), 'three unanswered tries stop everything');
    assert.equal(await hunting(page), false);
    assert.ok(game.log.slice(before).every(command => command === '62044'), game.log.slice(before).join(','));
    const count = game.log.length;
    await sleep(400);
    assert.equal(game.log.length, count, 'nothing more after the stop');
  } finally {
    page.close();
  }
});

ui('fight: in rest mode a qi between the danger line and the resume line does not stop the fight', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, healMode: 'rest', dangerBelow: 20, restResume: 80, homeCommand: 'recall' };
    setKee(page, 55);
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.equal(game.log.includes('recall'), false);
    assert.equal(alerts(page).length, 0);
  } finally {
    page.close();
  }
});

ui('fight: in eat mode the eat command is sent again once the 5 seconds are over', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, eatBelow: 50, eatCommand: 'eat pill' };
    setKee(page, 30);
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: command => command === FIGHT });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'eat pill') >= 2 && game.log.includes(FIGHT), 3000), 'the second one follows the gap');
    say(page, '測試怪死了。');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 4000), huntText(page));
  } finally {
    page.close();
  }
});

ui('fight: after the wait, a monster that was told kill is sent kill again, not fight', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, fightTimeoutSec: 5 };
    const script = command => {
      if (command === FIGHT) { say(page, '看起來測試怪並不想跟你較量。'); return true; }
      return command === 'kill 1';
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'kill 1') >= 2, 4000), game.log.join(','));
    assert.equal(countOf(game, FIGHT), 1, 'fight is not sent again after the refusal');
    await page.ask({ type: 'STOP' });
  } finally {
    page.close();
  }
});

ui('fight: a refusal that follows a special attack with no target does not end the special attacks', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 1 };
    let asked = 0;
    const script = command => {
      if (command === FIGHT) return true;
      if (command === 'pt') {
        asked += 1;
        if (asked === 1) say(page, '你要對誰施展這個招式?\n看起來測試怪並不想跟你較量。');
        return true;
      }
      return command === 'kill 1';
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'pt') >= 3, 4000), 'special attacks continue once the fight really starts');
    assert.equal(countOf(game, 'kill 1'), 1);
    await page.ask({ type: 'STOP' });
  } finally {
    page.close();
  }
});

ui('fight: a knocked-out monster is not a target, and a room with only knocked-out ticked monsters counts as done', async () => {
  const page = await boot({ scale: SCALE });
  try {
    const other = '另一隻怪(other mob)';
    page.store.mapMonsters = { 't/c': { area: 't', room: 'c', areaName: '測試區', mobs: [MOB, other], seen: 1 } };
    const room = { lines: ['  ※另一隻怪(other mob) <昏迷不醒> [fight][kill]', MOB_LINE] };
    const script = command => {
      if (command === 'fight 2') { say(page, '測試怪死了。'); room.lines.splice(1, 1); return true; }
      return command === 'gc';
    };
    const game = world(page, { at: 'a', looks: { c: room }, script });
    await pick(page, MOB, other);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', 'fight 2', 'gc'], 'the knocked-out one at 1 is never fought; the ticked one is the second monster line');
  } finally {
    page.close();
  }
});

ui('finish: a monster fighting someone else in the room and then knocked out is not finished (not stolen)', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, finishKnockedOut: 'on' };
    // 剛到時那位玩家還沒列在 l 裡（使用者的紀錄：別人 0 位），怪標 <戰鬥中> 是在打別人；之後被別人打昏
    const room = { lines: [MOB_FIGHTING] };
    let looks = 0;
    const script = command => {
      if (command === 'l' && (looks += 1) === 2) room.lines = [KNOCKED_LINE, PERSON('billweix', '愁雲')];
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: room }, fingers: { billweix: NOT_FOUND }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    await waitFor(() => /巡完了|略過/.test(huntText(page)), 6000);
    await sleep(300);
    assert.equal(game.log.some(command => /^(k|kill) /.test(command)), false, game.log.join(' | '));
  } finally {
    page.close();
  }
});

ui('finish: a monster already fighting you when the hunt starts (its "wants to kill you" came before) is finished once knocked out', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, finishKnockedOut: 'on' };
    // 手動 ride 進來時就被打了，「想殺死你」在按開始之前；之後只有戰鬥訊息（牠咬你）
    const room = { lines: [MOB_FIGHTING] };
    let looks = 0;
    const script = command => {
      if (command === 'l' && (looks += 1) === 2) { say(page, '測試怪撲上來張嘴往你的胸口狠狠地一咬！'); room.lines = [KNOCKED_LINE]; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: room }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => game.log.includes('kill 1'), 6000), game.log.join(' | '));
  } finally {
    page.close();
  }
});

// ---- 票 06：補氣、必填欄位、氣讀不到 ----
ui('heal: eat mode without the eat command, the no-medicine keyword and the home command cannot start, and the panel says which', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = {};
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /吃藥指令、沒藥時遊戲回的字、回家指令/.test(huntText(page)), 3000), huntText(page));
    assert.equal(await hunting(page), false);
    await sleep(200);
    assert.deepEqual(game.log, [], 'nothing was sent');
  } finally {
    page.close();
  }
});

ui('heal: rest mode only needs the home command', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { healMode: 'rest', loopRounds: 'off', prescan: 'off' };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /填：回家指令/.test(huntText(page)), 3000), huntText(page));
    assert.equal(/吃藥指令|沒藥時遊戲回的字/.test(huntText(page)), false);
    // 第一次按開始已經把共用設定複製給這個角色，之後改的要寫進這個角色自己的那份
    page.store['mapHuntSettings@小明'] = { healMode: 'rest', homeCommand: 'recall', loopRounds: 'off', prescan: 'off' };
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.equal(game.log[0], 'e', 'it walks: nothing makes it rest or eat');
  } finally {
    page.close();
  }
});

ui('heal: in eat mode a low qi while walking sends the eat command before the next step, and not again within 5 seconds', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    setKee(page, 30);
    const game = world(page, { at: 'a', looks: { c: { lines: [] } } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => game.log.length >= 1, 3000));
    assert.equal(game.log[0], 'eat pill', 'eaten before the first step');
    await sleep(100);
    assert.equal(countOf(game, 'eat pill'), 1, 'not queued again within the 5 seconds (scaled)');
    await page.ask({ type: 'STOP' });
  } finally {
    page.close();
  }
});

ui('heal: when the game says there is no medicine, it goes home, stops and raises one alert', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    setKee(page, 30);
    const script = command => {
      if (command === 'eat pill') { say(page, '你身上沒有藥可以吃了。'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => game.log.includes('recall'), 4000), game.log.join(','));
    assert.equal(await hunting(page), false);
    assert.equal(alerts(page).length, 1);
    const count = game.log.length;
    await sleep(300);
    assert.equal(game.log.length, count, 'nothing is sent after going home');
  } finally {
    page.close();
  }
});

ui('heal: in rest mode a qi below the rest line waits in place (sending the rest command once) until the qi is back to the resume line', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, healMode: 'rest', restBelow: 50, restResume: 80, restCommand: 'dazuo' };
    setKee(page, 30);
    const game = world(page, { at: 'a', looks: { c: { lines: [] } } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'dazuo') >= 1, 3000), 'the rest command is sent');
    await sleep(600); // 12 秒（縮小後）
    assert.equal(countOf(game, 'dazuo'), 1, 'only once while resting');
    assert.ok(/休息中 30%→80%/.test(huntText(page)), huntText(page));
    assert.equal(game.log.some(command => command === 'e'), false, 'no step while resting');
    setKee(page, 70);
    await sleep(150);
    assert.equal(game.log.some(command => command === 'e'), false, 'still resting below the resume line');
    setKee(page, 90);
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.ok(game.log.includes('e'));
    const log = await huntLog(page);
    assert.match(log, /t\/a 休息 氣 30% 低於休息線 50%，停下來等回到 80%/, 'the hunt log says when and why it rested');
    assert.match(log, /t\/a 休息 送 dazuo/);
    assert.match(log, /t\/a 休息結束 氣回到 90%（要 80%）/);
  } finally {
    page.close();
  }
});

ui('heal: the rest command waits while the character is busy, then goes once', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, healMode: 'rest', restBelow: 50, restResume: 80, restCommand: 'dazuo' };
    setKee(page, 30);
    const doc = page.w.document;
    if (!doc.getElementById('status')) doc.body.insertAdjacentHTML('beforeend', '<span id="status"></span>');
    doc.getElementById('status').textContent = '忙碌';
    const game = world(page, { at: 'a', looks: { c: { lines: [] } } });
    await pick(page, MOB);
    click(page, '.hstart');
    await sleep(400);
    assert.equal(countOf(game, 'dazuo'), 0, 'nothing while busy');
    doc.getElementById('status').textContent = '正常';
    assert.ok(await waitFor(() => countOf(game, 'dazuo') === 1, 3000), game.log.join('|'));
    await sleep(400);
    assert.equal(countOf(game, 'dazuo'), 1, 'and only once');
  } finally {
    page.close();
  }
});

ui('heal: in rest mode the monster being fought is finished, then it rests before the next one', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, healMode: 'rest', restBelow: 50, restResume: 80, dangerBelow: 20 };
    setKee(page, 60);
    const room = { lines: mobsLines(2) };
    const script = command => {
      if (command === FIGHT) { if (countOf(game, FIGHT) === 1) setKee(page, 30); say(page, '測試怪死了。'); return true; }
      if (command === 'gc') { room.lines.shift(); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: room }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, FIGHT) === 1 && game.log.at(-1) === 'l', 4000), game.log.join(','));
    await sleep(300);
    assert.equal(countOf(game, FIGHT), 1, 'waits for the qi before the second one');
    assert.ok(/休息中/.test(huntText(page)), huntText(page));
    setKee(page, 90);
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.equal(countOf(game, FIGHT), 2);
  } finally {
    page.close();
  }
});

ui('heal: a qi that cannot be read stops the hunt with an alert before any step', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } } });
    page.w.document.getElementById('kee').remove();
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => alerts(page).some(message => /讀不到氣/.test(message.reason)), 3000));
    assert.equal(await hunting(page), false);
    assert.deepEqual(game.log, []);
  } finally {
    page.close();
  }
});

ui('heal: a qi that stops being readable in the middle of a fight stops the hunt with an alert', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const script = command => {
      if (command !== FIGHT) return false;
      page.w.document.getElementById('kee').remove();
      return true;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => alerts(page).some(message => /讀不到氣/.test(message.reason)), 4000));
    assert.equal(await hunting(page), false);
    assert.equal(game.log.includes('recall'), false, 'no home command: the qi is simply unknown');
  } finally {
    page.close();
  }
});

ui('heal: the qi dropping while walking makes it rest after that step, and it goes on when the qi is back', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, healMode: 'rest', restBelow: 50, restResume: 80, dangerBelow: 20 };
    setKee(page, 60);
    const script = command => {
      if (command === 'e' && countOf(game, 'e') === 1) setKee(page, 30);
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: [] } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /休息中/.test(huntText(page)), 3000), huntText(page));
    await sleep(300);
    assert.equal(countOf(game, 'e'), 1, 'the step that was under way finishes, no further step while resting');
    setKee(page, 90);
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.equal(countOf(game, 'e'), 2);
  } finally {
    page.close();
  }
});

ui('heal: stopping while it waits for the qi between two monsters sends nothing more, even when the qi comes back', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, healMode: 'rest', restBelow: 50, restResume: 80, dangerBelow: 20 };
    setKee(page, 60);
    const room = { lines: mobsLines(2) };
    const script = command => {
      if (command === FIGHT) { setKee(page, 30); say(page, '測試怪死了。'); return true; }
      if (command === 'gc') { room.lines.shift(); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: room }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /休息中/.test(huntText(page)), 4000), huntText(page));
    click(page, '.hstop');
    const count = game.log.length;
    setKee(page, 95);
    await sleep(400);
    assert.equal(game.log.length, count, 'the stopped hunt does not wake up');
    assert.equal(await hunting(page), false);
  } finally {
    page.close();
  }
});

ui('heal: a no-medicine sentence long after the eat command went out is not taken as the answer', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    setKee(page, 30);
    const script = command => {
      if (command === 'eat pill') { setKee(page, 100); return true; }
      return command === FIGHT;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    const keepAlive = page.w.setInterval(() => say(page, '…'), 100);
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => game.log.includes('eat pill') && game.log.includes(FIGHT), 3000));
    await sleep(800); // 10 秒縮小 20 倍 = 500 毫秒
    say(page, '你身上沒有藥了。');
    await sleep(200);
    assert.equal(game.log.includes('recall'), false);
    assert.equal(await hunting(page), true, 'still fighting');
    page.w.clearInterval(keepAlive);
    await page.ask({ type: 'STOP' });
  } finally {
    page.close();
  }
});

ui('heal: a danger line at or above the rest line is brought below it', async () => {
  require('../../../catworld-auto-command/map-hunt.js');
  const normalized = globalThis.CatworldMapHunt.normalizeSettings({ restBelow: 30, dangerBelow: 40 });
  assert.equal(normalized.restBelow, 30);
  assert.equal(normalized.dangerBelow, 20, 'the default 20 is already below 30');
  assert.equal(globalThis.CatworldMapHunt.normalizeSettings({ restBelow: 10, dangerBelow: 40 }).dangerBelow, 9);
  assert.equal(globalThis.CatworldMapHunt.normalizeSettings({ restBelow: 2, dangerBelow: 50 }).dangerBelow, 1);
});

ui('fight: a monster that is only knocked out is finished with kill; a monster that dies straight away gets no extra kill; both corpses are taken after the last one', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const room = { lines: mobsLines(2) };
    let knocked = false;
    const script = command => {
      if (command === FIGHT && !knocked) { say(page, KO_LINE); knocked = true; return true; } // 昏了還躺在原處；補刀（預設的 kill）才變屍體
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: room }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', FIGHT, 'kill 1', 'l', FIGHT, 'gc', 'gc'], 'knocked out: kill; the second one died at once: no kill; one gc per corpse after the last one');
  } finally {
    page.close();
  }
});

ui('fight: with the finishing switched off a knocked-out monster goes straight to the after-kill command', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, finishKnockedOut: 'off' };
    const script = command => {
      if (command === FIGHT) { say(page, KO_LINE); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', FIGHT, 'gc']);
  } finally {
    page.close();
  }
});

ui('fight: the finishing kill does not send the special attack, and a knocked-out sentence does not end it, only the death sentence does', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 1 };
    let kills = 0;
    const script = command => {
      if (command === FIGHT) { say(page, KO_LINE); return true; }
      if (command === 'kill 1') {
        kills += 1;
        setTimeout(() => say(page, kills === 1 ? KO_LINE : '測試怪死了。'), 0);
        return true;
      }
      return command === 'pt';
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => game.log.includes('kill 1'), 4000));
    const ptBefore = countOf(game, 'pt');
    await sleep(300);
    assert.equal(countOf(game, 'pt'), ptBefore, 'no special attack while finishing');
    await page.ask({ type: 'STOP' });
  } finally {
    page.close();
  }
});

ui('assist: the position form is used there too', async () => {
  const page = await assistPage();
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: ['  ※另一隻怪(other mob) [fight][kill]', MOB_LINE] } }, script: command => {
      if (command === 'fight 2') { setTimeout(() => lookOut(page), 50); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', 'fight 2']);
  } finally {
    page.close();
  }
});

ui('assist: the command that starts a fight is the setting there too', async () => {
  const page = await assistPage({ fightCommand: 'f' });
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: command => {
      if (command === 'f 1') { setTimeout(() => lookOut(page), 50); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', 'f 1']);
  } finally {
    page.close();
  }
});

ui('assist: it sends fight once, nothing else about the fight, and moves on when an l it sees has no monster left', async () => {
  const page = await assistPage();
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: command => {
      if (command.startsWith('fight ')) { setTimeout(() => lookOut(page), 50); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', FIGHT], 'no gc, no special, no kill, no eating');
    const { text } = await page.ask({ type: 'HUNT_LOG' });
    assert.match(text, /只下fight 剛到房間或逾時自己看：看到 .*✓.*→ 送 fight/, 'the log says what the first l showed and why fight was sent');
    assert.match(text, /只下fight 被動看到：看到 沒有怪.*→ 沒有可打的怪，換格/, 'and what the l after the kill showed');
  } finally {
    page.close();
  }
});

ui('assist: a second monster in the room gets another fight, but not while one is fighting', async () => {
  const page = await assistPage();
  try {
    let fights = 0;
    let idleLookShown = false;
    let earlySecondFight = false;
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(2) } }, script: command => {
      if (!command.startsWith('fight ')) return false;
      fights += 1;
      if (fights === 1) setTimeout(() => lookOut(page, [MOB_FIGHTING, MOB_LINE]), 50);
      if (fights === 1) setTimeout(() => { idleLookShown = true; say(page, '測試怪死了。'); lookOut(page, [MOB_LINE]); }, 200);
      if (fights === 2) { earlySecondFight = !idleLookShown; setTimeout(() => lookOut(page), 50); }
      return true;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.equal(countOf(game, FIGHT), 2, 'one fight per monster');
    assert.equal(earlySecondFight, false, 'the second fight waits until nobody is fighting');
  } finally {
    page.close();
  }
});

ui('assist: a monster that is knocked out but not dead yet is waited for, so the next one is not fought before it dies', async () => {
  const page = await assistPage();
  try {
    const KO_MOB = '  ※測試怪(test mob) <昏迷不醒> [fight][kill]';
    let fights = 0;
    let deadLookShown = false;
    let earlySecondFight = false;
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(2) } }, script: command => {
      if (!command.startsWith('fight ')) return false;
      fights += 1;
      if (fights === 1) setTimeout(() => lookOut(page, [KO_MOB, MOB_LINE]), 50);
      if (fights === 1) setTimeout(() => { deadLookShown = true; say(page, '測試怪死了。'); lookOut(page, [MOB_LINE]); }, 200);
      if (fights === 2) { earlySecondFight = !deadLookShown; setTimeout(() => lookOut(page), 50); }
      return true;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.equal(countOf(game, FIGHT), 2);
    assert.equal(earlySecondFight, false, 'the second fight waited until the knocked-out one was gone');
  } finally {
    page.close();
  }
});

ui('assist: after a fight the next one waits for the death sentence, even when the l shows nobody fighting and nobody knocked out', async () => {
  const page = await assistPage();
  try {
    let fights = 0;
    let deadSaid = false;
    let earlySecondFight = false;
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(2) } }, script: command => {
      if (!command.startsWith('fight ')) return false;
      fights += 1;
      if (fights === 1) {
        setTimeout(() => lookOut(page, ['  ※測試怪(test mob) <忙碌中> [fight][kill]', MOB_LINE]), 50); // 第一隻標「忙碌中」、第二隻沒標狀態：只看 l 會以為沒人在打
        setTimeout(() => { deadSaid = true; say(page, '測試怪死了。'); }, 150);
        setTimeout(() => lookOut(page, [MOB_LINE]), 200);
      }
      if (fights === 2) { earlySecondFight = !deadSaid; setTimeout(() => lookOut(page), 50); }
      return true;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.equal(countOf(game, FIGHT), 2);
    assert.equal(earlySecondFight, false, 'no second fight before the death sentence');
  } finally {
    page.close();
  }
});

ui('assist: when the death sentence comes and the triggers send no l, it looks by itself a few seconds later and goes on to the next monster', async () => {
  const page = await assistPage({ fightTimeoutSec: 30 });
  try {
    const looks = { c: { lines: mobsLines(2) } };
    let fights = 0;
    const game = world(page, { at: 'a', looks, script: command => {
      if (!command.startsWith('fight ')) return false;
      fights += 1;
      if (fights === 1) setTimeout(() => { looks.c.lines.splice(0, 1); say(page, '測試怪死了。'); }, 100);
      else { looks.c.lines.length = 0; say(page, '你出手了。'); }
      return true;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.equal(countOf(game, FIGHT), 2);
    assert.ok(countOf(game, 'l') >= 2, 'it looked by itself after the death sentence, not after the whole 30 second timeout');
  } finally {
    page.close();
  }
});

ui('assist: when no l shows up it looks by itself after the timeout and moves on if the room is empty', async () => {
  const page = await assistPage();
  try {
    const looks = { c: { lines: mobsLines(1) } };
    const game = world(page, { at: 'a', looks, script: command => {
      if (command.startsWith('fight ')) looks.c.lines.length = 0; // 觸發規則打死了，但沒有人送 l
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', FIGHT, 'l'], 'it looked once by itself');
  } finally {
    page.close();
  }
});

for (const spam of [false, true]) {
ui(`assist: an i the user triggers that is over the limit sends the hunt to the sort, then it fights on${spam ? ' (even when fight output keeps coming and never goes quiet)' : ''}`, async () => {
  const page = await sortPage({ fightMode: 'assist', eatCommand: '', noMedicineKeyword: '', fightTimeoutSec: 5 });
  try {
    const state = sortState({ load: 40 });
    const looks = { c: { lines: mobsLines(1) } };
    const base = sortScript(page, state);
    let fights = 0;
    const game = world(page, { at: 'a', looks, script: (command, env) => {
      if (command.startsWith('fight ')) {
        fights += 1;
        if (fights === 1) setTimeout(() => {
          state.load = 95;
          say(page, '你身上帶著下列這些東西( 載重 95% ):\n    布條(cloth piece)');
          // 載重行之後戰鬥輸出一直來、超過緩衝大小也不靜止：不能等靜止才看載重
          if (spam) { let n = 0; const timer = setInterval(() => { say(page, `${'你揮拳打中怪物，'.repeat(12)}\n`); if ((n += 1) >= 120) clearInterval(timer); }, 5); }
        }, 50);
        else { looks.c.lines.length = 0; setTimeout(() => lookOut(page), 50); }
        return true;
      }
      return base(command, env);
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 15000), huntText(page));
    assert.equal(countOf(game, FIGHT), 2);
    assert.ok(game.log.indexOf('sell all') > game.log.indexOf(FIGHT) && game.log.lastIndexOf(FIGHT) > game.log.indexOf('sell all'), game.log.join(','));
    assert.deepEqual(state.secured, ['black armor']);
  } finally {
    page.close();
  }
});
}

ui('assist: low qi eats when an eat command is set (and not when it is blank), and under the danger line it goes home and stops', async () => {
  const low = await assistPage({ eatCommand: 'eat pill', noMedicineKeyword: '沒有藥' });
  try {
    setKee(low, 40);
    const game = world(low, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: command => { if (command.startsWith('fight ')) { setTimeout(() => lookOut(low), 50); return true; } return false; } });
    await pick(low, MOB);
    click(low, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(low)), 8000), huntText(low));
    assert.ok(game.log.includes('eat pill'), 'it eats even though the fight itself is the triggers business');
  } finally {
    low.close();
  }
  const blank = await assistPage();
  try {
    setKee(blank, 40);
    const game = world(blank, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: command => { if (command.startsWith('fight ')) { setTimeout(() => lookOut(blank), 50); return true; } return false; } });
    await pick(blank, MOB);
    click(blank, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(blank)), 8000), huntText(blank));
    assert.equal(game.log.some(command => /eat/.test(command)), false, 'no eat command set, nothing to send');
  } finally {
    blank.close();
  }
  const danger = await assistPage();
  try {
    setKee(danger, 10);
    const game = world(danger, { at: 'a', looks: { c: { lines: mobsLines(1) } } });
    await pick(danger, MOB);
    click(danger, '.hstart');
    assert.ok(await waitFor(() => alerts(danger).some(message => /氣只剩 10%/.test(message.reason)), 5000), JSON.stringify(alerts(danger)));
    assert.ok(await waitFor(() => game.log.includes('recall'), 3000));
    assert.equal(game.log.includes(FIGHT), false);
  } finally {
    danger.close();
  }
});

ui('assist rest: a qi below the rest line is waited out before the fight goes out (rest command once), and the fight goes out once the qi is back', async () => {
  const page = await assistPage(REST);
  try {
    setKee(page, 100);
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: dropsAtFirstLook(page, endsAfterFight(page)) });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'dazuo') >= 1, 4000), 'the rest command is sent');
    await sleep(600);
    assert.equal(countOf(game, 'dazuo'), 1, 'only once while resting');
    assert.equal(countOf(game, FIGHT), 0, 'no fight while the qi is low');
    assert.equal(countOf(game, 'l'), 1, 'and no looking around while it rests');
    setKee(page, 70);
    await sleep(600);
    assert.equal(countOf(game, FIGHT), 0, 'still below the resume line');
    setKee(page, 90);
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.equal(countOf(game, FIGHT), 1, 'the fight goes out once the qi is back');
  } finally {
    page.close();
  }
});

ui('assist rest: the qi is judged again before the next monster, after the first one died', async () => {
  const page = await assistPage(REST);
  try {
    setKee(page, 90);
    let fights = 0;
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(2) } }, script: command => {
      if (!command.startsWith('fight ')) return false;
      fights += 1;
      if (fights === 1) setTimeout(() => { setKee(page, 20); say(page, '測試怪死了。'); lookOut(page, [MOB_LINE]); }, 80); // 打第一隻時氣掉到 20，死了之後還有一隻
      if (fights === 2) setTimeout(() => lookOut(page), 50);
      return true;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'dazuo') >= 1, 6000), 'it rests before the second monster');
    assert.equal(countOf(game, FIGHT), 1, 'the second fight is held back');
    setKee(page, 95);
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.equal(countOf(game, FIGHT), 2);
  } finally {
    page.close();
  }
});

ui('assist rest: a monster that is fighting is not a reason to rest, the rest waits until nobody is fighting', async () => {
  const page = await assistPage(REST);
  try {
    setKee(page, 100);
    let fightOver = false; // 戰鬥結束之後，引擎自己送的 l 也要看到怪沒在戰鬥中（真實遊戲不會一直回「戰鬥中」）
    const dropped = dropsAtFirstLook(page, command => {
      if (command === 'l' && fightOver) { setTimeout(() => lookOut(page, [MOB_LINE]), 20); return true; }
      return false;
    });
    const game = world(page, { at: 'a', looks: { c: { lines: [MOB_FIGHTING] } }, script: dropped });
    await pick(page, MOB);
    click(page, '.hstart');
    await sleep(900);
    assert.equal(countOf(game, 'dazuo'), 0, 'no rest command while a monster is fighting');
    assert.equal(countOf(game, FIGHT), 0);
    fightOver = true;
    lookOut(page, [MOB_LINE]); // 戰鬥結束、怪還在
    assert.ok(await waitFor(() => countOf(game, 'dazuo') >= 1, 4000), 'now it can rest');
    assert.equal(countOf(game, FIGHT), 0);
  } finally {
    page.close();
  }
});

ui('assist rest: with enough qi nothing changes, and in eat mode the qi never holds the fight back', async () => {
  const full = await assistPage(REST);
  const eat = await assistPage({ healMode: 'eat', eatCommand: '', noMedicineKeyword: '' });
  try {
    setKee(full, 100);
    setKee(eat, 20);
    const a = world(full, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: endsAfterFight(full) });
    const b = world(eat, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: endsAfterFight(eat) });
    await pick(full, MOB);
    await pick(eat, MOB);
    click(full, '.hstart');
    click(eat, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(full)) && /巡完了/.test(huntText(eat)), 8000), huntText(full) + ' / ' + huntText(eat));
    assert.deepEqual([countOf(a, 'dazuo'), countOf(a, FIGHT)], [0, 1]);
    assert.deepEqual([countOf(b, 'dazuo'), countOf(b, FIGHT)], [0, 1]);
  } finally {
    full.close();
    eat.close();
  }
});

ui('counter: a monster that attacks on the way is waited for without kill, then the walk goes on', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('d');
    page.store.mapHuntSettings = SIEGE_SETTINGS;
    const ZOMBIE_CORPSE = '  腐屍的屍體(corpse) [sac]';
    const game = world(page, { at: 'a', arrivals: { b: { lines: [ZOMBIE, ATTACK_LINE] } }, looks: { b: { lines: [ZOMBIE_FIGHTING] }, d: { lines: [MOB_LINE] } }, script: (command, { say: tell, looks }) => {
      if (command === 'sp' && game.at === 'b') { looks.b.lines = [ZOMBIE_CORPSE]; tell('腐屍死了。'); return true; }
      if (command === 'gc') { looks[game.at].lines = looks[game.at].lines.filter(line => !line.includes('屍體')); return true; }
      if (command.startsWith('fight ')) looks[game.at].lines = [];
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.deepEqual(game.log.slice(0, 5), ['e', 'l', 'sp', 'l', 'gc'], 'stopped in b, looked, only the special was sent while the zombie was in <戰鬥中>, looked when it fell, looted');
    assert.equal(countOf(game, 'kill 1'), 0, 'no kill to a monster that is already fighting');
    assert.equal(game.at, 'd', 'then walked on to the target');
    assert.equal(countOf(game, FIGHT), 1, 'and fought the chosen monster there');
    const { text } = await page.ask({ type: 'HUNT_LOG' });
    assert.match(text, /t\/b 被攻擊 腐屍/);
    assert.match(text, /t\/b 被圍攻 腐屍/);
  } finally {
    page.close();
  }
});

ui('counter: when several monsters attack in a target room, nothing is sent but the special until l shows none in <戰鬥中>; the one knocked out meanwhile is finished, and only then are all three corpses taken', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = SIEGE_SETTINGS;
    let fights = 0;
    // 使用者貼的工具室：三隻同名的怪一進門就打你；打死第一隻時另一隻被自動戰鬥打昏、第三隻還在打你
    const game = world(page, { at: 'a', arrivals: { c: { lines: [MOB_LINE, MOB_LINE, MOB_LINE, GANG_ATTACK, GANG_ATTACK, GANG_ATTACK] } }, looks: { c: { lines: mobsLines(3) } }, script: (command, { say: tell, looks }) => {
      if (command === FIGHT) {
        fights += 1;
        looks.c.lines = [CORPSE_LINE, MOB_FIGHTING, KNOCKED_LINE];
        tell('測試怪死了。');
        return true;
      }
      if (command === 'sp') { looks.c.lines = [CORPSE_LINE, CORPSE_LINE, KNOCKED_LINE]; tell('測試怪死了。'); return true; }
      if (command === 'kill 1') { killNth(looks.c.lines, command); tell('測試怪死了。'); return true; }
      return command === 'gc';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.equal(fights, 1, 'only the first one is opened with fight');
    assert.deepEqual(game.log.slice(2), ['l', FIGHT, 'l', 'sp', 'l', 'kill 1', 'gc', 'gc', 'gc'], 'the attack lines after the arrival description make it look first; no fight or kill while one is still fighting; the knocked-out one finished with kill once l shows nobody fighting; one gc per corpse after the last kill');
  } finally {
    page.close();
  }
});

ui('siege: two monsters fighting you get no fight or kill, the special is sent, the first one down is not finished, and only when both are down are they finished one by one with an l between', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = SIEGE_SETTINGS;
    const lines = [MOB_FIGHTING, MOB_FIGHTING];
    let specials = 0;
    const game = world(page, { at: 'a', arrivals: { c: { lines: [...lines, GANG_ATTACK, GANG_ATTACK] } }, looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === 'sp') {
        specials += 1;
        if (specials <= 2) { lines[specials - 1] = KNOCKED_LINE; tell(KO_LINE); }
        return true;
      }
      if (command.startsWith('kill ')) { killNth(lines, command); tell('測試怪死了。'); return true; }
      return command === 'gc';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'sp', 'l', 'sp', 'l', 'kill 1', 'l', 'kill 1', 'gc', 'gc'], 'l after each knockout; no kill while one still fights; l between the two kills; one gc per corpse, both after the last kill');
    assert.equal(countOf(game, FIGHT), 0);
    const log = await huntLog(page);
    assert.match(log, /t\/c 被圍攻 測試怪、測試怪，等全部打昏/);
    assert.match(log, /t\/c 全部打昏 開始補刀/);
    assert.ok(log.indexOf('被圍攻') < log.indexOf('全部打昏'));
  } finally {
    page.close();
  }
});

ui('siege: a monster that wakes up while the others are being finished sends the hunt back to waiting; the finishing goes on once it is down again', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = SIEGE_SETTINGS;
    const lines = [MOB_FIGHTING, MOB_FIGHTING];
    let specials = 0;
    let kills = 0;
    const game = world(page, { at: 'a', arrivals: { c: { lines: [...lines, GANG_ATTACK, GANG_ATTACK] } }, looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === 'sp') {
        specials += 1;
        if (specials === 1) { lines[0] = KNOCKED_LINE; lines[1] = KNOCKED_LINE; tell(KO_LINE); }
        if (specials === 2) { lines[lines.indexOf(MOB_FIGHTING)] = KNOCKED_LINE; tell(KO_LINE); }
        return true;
      }
      if (command.startsWith('kill ')) {
        kills += 1;
        killNth(lines, command);
        if (kills === 1) lines[lines.findIndex(line => line.includes('※'))] = MOB_FIGHTING; // 補刀時另一隻醒來又打你
        tell('測試怪死了。');
        return true;
      }
      return command === 'gc';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'sp', 'l', 'kill 1', 'l', 'sp', 'l', 'kill 1', 'gc', 'gc'], 'the second one woke after the first kill: no more kill until it is down again; no gc while the hunt waits again, both corpses are taken after the last kill');
    const log = await huntLog(page);
    assert.equal(log.match(/被圍攻/g).length, 2, 'besieged again after waking');
    assert.equal(log.match(/全部打昏 開始補刀/g).length, 2);
  } finally {
    page.close();
  }
});

ui('siege: a timeout looks again, records 還在打 and keeps waiting without kill or leaving the room', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, fightTimeoutSec: 5 };
    const room = { lines: [MOB_FIGHTING, MOB_FIGHTING] };
    const game = world(page, { at: 'a', looks: { c: room }, script: command => command === FIGHT || command === 'gc' });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'l') >= 3, 12000), 'it looked more than once and kept waiting');
    assert.equal(await hunting(page), true);
    assert.equal(countOf(game, FIGHT), 0, 'no fight');
    assert.equal(game.log.filter(command => command.startsWith('kill')).length, 0, 'no kill');
    assert.equal(game.at, 'c', 'did not leave');
    assert.match(await huntLog(page), /t\/c 還在打 測試怪、測試怪/);
    room.lines = [];
    say(page, '測試怪死了。');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
  } finally {
    page.close();
  }
});

ui('siege: the monsters fighting you are dealt with before a ticked monster that is not fighting is opened with fight', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = SIEGE_SETTINGS;
    const ZOMBIE_CORPSE = '  腐屍的屍體(corpse) [sac]';
    const lines = [ZOMBIE_FIGHTING, MOB_LINE]; // 腐屍沒勾選但在打你，勾選的測試怪沒在打
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === 'sp') { lines[0] = ZOMBIE_CORPSE; tell('腐屍死了。'); return true; }
      if (command === 'gc') { lines.splice(lines.findIndex(line => line.includes('屍體')), 1); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.deepEqual(game.log.slice(2), ['l', 'sp', 'l', FIGHT, 'gc', 'gc'], 'special only while besieged; then fight without looting the zombie first; both corpses are taken after the last kill');
  } finally {
    page.close();
  }
});

ui('siege: the monster opened with fight is not finished when another one joins in, the hunt waits for all and then finishes both', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = SIEGE_SETTINGS;
    const lines = [MOB_LINE];
    const game = world(page, { at: 'a', arrivals: { c: { lines: [MOB_LINE, GANG_ATTACK, GANG_ATTACK] } }, looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === FIGHT) { lines[0] = KNOCKED_LINE; lines.push(MOB_FIGHTING); tell(KO_LINE); return true; } // 打昏了，另一隻加進來打你
      if (command === 'sp') { lines[1] = KNOCKED_LINE; tell(KO_LINE); return true; }
      if (command.startsWith('kill ')) { killNth(lines, command); tell('測試怪死了。'); return true; }
      return command === 'gc';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.deepEqual(game.log.slice(2), ['l', FIGHT, 'l', 'sp', 'l', 'kill 1', 'l', 'kill 1', 'gc', 'gc'], 'looks first because of the attack lines; no kill right after the first one fell; l confirmed the other one is fighting; both corpses are taken after the last kill');
  } finally {
    page.close();
  }
});

ui('siege: the monster opened with fight is finished with the position of the fresh l when something left the room during the fight and nobody is fighting any more', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = SIEGE_SETTINGS;
    const lines = [ZOMBIE, MOB_LINE]; // 腐屍沒勾選，排在前面
    const game = world(page, { at: 'a', arrivals: { c: { lines: [ZOMBIE, MOB_LINE, GANG_ATTACK, GANG_ATTACK] } }, looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === 'fight 2') { lines.splice(0, 2, KNOCKED_LINE); tell('腐屍往北離開。'); tell(KO_LINE); return true; } // 打昏了；前面的腐屍走了，另一隻也沒再打你
      if (command.startsWith('kill ')) { killNth(lines, command); tell('測試怪死了。'); return true; }
      return command === 'gc';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.deepEqual(game.log.slice(2), ['l', 'fight 2', 'l', 'kill 1', 'gc'], 'the kill uses the position of the l taken after the fight, not the old 2');
  } finally {
    page.close();
  }
});

ui('siege: the monsters that fell during the siege are counted, so a later fight whose monster hits back is finished without an extra l', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = SIEGE_SETTINGS;
    const ZOMBIE_CORPSE = '  腐屍的屍體(corpse) [sac]';
    const lines = [ZOMBIE_FIGHTING, MOB_LINE];
    const game = world(page, { at: 'a', arrivals: { c: { lines: [ZOMBIE_FIGHTING, MOB_LINE, ATTACK_LINE] } }, looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === 'sp') { lines[0] = ZOMBIE_CORPSE; tell('腐屍死了。'); return true; }
      if (command === 'gc') { lines.splice(lines.findIndex(line => line.includes('屍體')), 1); return true; }
      if (command === FIGHT) { lines[0] = KNOCKED_LINE; tell(GANG_ATTACK); tell(KO_LINE); return true; } // 被打昏前也回了一句「想殺死你」
      if (command.startsWith('kill ')) { killNth(lines, command); tell('測試怪死了。'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.deepEqual(game.log.slice(2), ['sp', 'l', FIGHT, 'kill 1', 'gc', 'gc'], 'no l between the knockout and the kill: the zombie that fell in the siege is already counted; its corpse and the monster\'s are taken after the last kill');
  } finally {
    page.close();
  }
});

ui('siege: with finishing knocked-out monsters turned off, the hunt only waits and sends no kill', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...SIEGE_SETTINGS, finishKnockedOut: 'off' };
    const lines = [MOB_FIGHTING, MOB_FIGHTING];
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === 'sp') { lines[0] = KNOCKED_LINE; lines[1] = KNOCKED_LINE; tell(KO_LINE); return true; }
      return command === 'gc';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.equal(game.log.filter(command => /^(fight|kill)/.test(command)).length, 0, game.log.join(','));
    assert.deepEqual(game.log.slice(2, 5), ['l', 'sp', 'l']);
  } finally {
    page.close();
  }
});

ui('corpse: when the position hits a corpse, the hunt counts the corpses from then on, finishes the knocked-out one and loots every corpse', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const ATTACK = '看起來測試怪想殺死你！';
    let hit = false;
    const game = world(page, { at: 'a', arrivals: { c: { lines: [MOB_LINE, MOB_LINE, MOB_LINE, ATTACK, ATTACK, ATTACK] } }, looks: { c: { lines: mobsLines(3) } }, script: (command, { say, looks }) => {
      const lines = looks.c.lines;
      const at = Number(command.split(' ')[1]); // 遊戲連屍體一起數
      if (/^(fight|kill) \d+$/.test(command) && game.at === 'c') {
        if (!hit) { hit = true; looks.c.lines = [CORPSE_LINE, MOB_LINE, MOB_LINE]; say('測試怪死了。'); return true; }
        if (lines[at - 1] === CORPSE_LINE) { say(NOT_ALIVE_LINE); return true; }
        if (command === 'fight 2') { lines[at - 1] = KNOCKED_LINE; say(KO_LINE); return true; } // 打昏
        lines[at - 1] = CORPSE_LINE;
        say('測試怪死了。');
        return true;
      }
      return command === 'gc';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.deepEqual(game.log.slice(2), ['l', FIGHT, 'l', FIGHT, 'l', 'fight 2', 'l', 'kill 1', 'l', 'fight 3', 'l', 'kill 2', 'gc', 'gc', 'gc'],
      'fight 1 on the corpse → looks again and fights 2 (knocked out); kill 1 on the corpse → looks again, fights 3, then kill 2 by the counted position; three corpses, three gc, all after the last kill');
    const { text } = await page.ask({ type: 'HUNT_LOG' });
    assert.match(text, /順位數到屍體 fight 之後連屍體一起數/);
    assert.match(text, /順位數到屍體 kill 之後連屍體一起數/);
  } finally {
    page.close();
  }
});

ui('corpse: a gc refused because a fight is still on is sent again after the room is looked at again', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const ATTACK = '看起來測試怪想殺死你！';
    let gcs = 0;
    const game = world(page, { at: 'a', arrivals: { c: { lines: [MOB_LINE, ATTACK, ATTACK] } }, looks: { c: { lines: mobsLines(1) } }, script: (command, { say, looks }) => {
      if (command === FIGHT) { looks.c.lines = [CORPSE_LINE]; say('測試怪死了。'); return true; }
      if (command === 'gc') { gcs += 1; say(gcs === 1 ? '你還在戰鬥中！只能一次拿一樣。' : '你從屍體上拿到東西。'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.deepEqual(game.log.slice(2), ['l', FIGHT, 'l', 'gc', 'l', 'gc']);
    const { text } = await page.ask({ type: 'HUNT_LOG' });
    assert.match(text, /撿屍被拒 1 次/);
  } finally {
    page.close();
  }
});

ui('corpse: a gc refused because the previous action is not done yet (edf before it) is sent again', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    let gcs = 0;
    // 使用者貼的真實輸出：撿屍指令 edf、gc，gc 回「你上一個動作還沒有完成！」，那具屍體一直沒撿
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: (command, { say, looks }) => {
      if (command === FIGHT) { looks.c.lines = [CORPSE_LINE]; say('測試怪死了。'); return true; }
      if (command === 'gc') { gcs += 1; say(gcs === 1 ? '你上一個動作還沒有完成！' : '你從屍體上拿到東西。'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.equal(game.log.filter(command => command === 'gc').length, 2, game.log.join(','));
    const { text } = await page.ask({ type: 'HUNT_LOG' });
    assert.match(text, /撿屍被拒 1 次/);
  } finally {
    page.close();
  }
});

ui('corpse: "previous action not done" for some other command (not the gc) does not send another gc when the room has no corpse left', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    // 朋友回報的真實 log：撿屍指令 er;gc，er 運氣還沒做完時別的指令也會回「你上一個動作還沒有完成！」，gc 其實撿到了，之後又多送一次 er;gc（「你找不到 corpse 這樣東西」）
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: (command, { say, looks }) => {
      if (command === FIGHT) { looks.c.lines = [CORPSE_LINE]; say('你上一個動作還沒有完成！'); say('測試怪死了。'); return true; }
      if (command === 'gc') { looks.c.lines = []; say('你從屍體上拿到東西。'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.equal(game.log.filter(command => command === 'gc').length, 1, game.log.join(','));
  } finally {
    page.close();
  }
});

ui('corpse: the special attack blocked by being busy ("cannot use outer skills") is not a refused loot, so a buried corpse is not looted again', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    // 使用者的真實戰鬥 log：打的途中特攻回「( 你上一個動作還沒有完成，不能施用外功。 )」，gc 撿完把屍體埋了，之後又多送一次 gc（「你找不到 corpse 這樣東西」）
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: (command, { say, looks }) => {
      if (command === FIGHT) { looks.c.lines = [CORPSE_LINE]; say('( 你上一個動作還沒有完成，不能施用外功。 )'); say('測試怪死了。'); return true; }
      if (command === 'gc') { looks.c.lines = []; say('你從屍體上拿到東西。'); say('你埋葬了測試怪的屍體。'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.equal(game.log.filter(command => command === 'gc').length, 1, game.log.join(','));
  } finally {
    page.close();
  }
});

ui('corpse: a busy reply to another command right after a gc that buried the corpse does not send another gc', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    // 通用的忙碌回覆（別的指令收到的「你上一個動作還沒有完成！」）算撿屍被拒，但補送的上限只看還躺著的屍體：埋掉的已經撿過
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: (command, { say, looks }) => {
      if (command === FIGHT) { looks.c.lines = [CORPSE_LINE]; say('測試怪死了。'); return true; }
      if (command === 'gc') { looks.c.lines = []; say('你從屍體上拿到東西。'); say('你埋葬了測試怪的屍體。'); say('你上一個動作還沒有完成！'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.equal(game.log.filter(command => command === 'gc').length, 1, game.log.join(','));
  } finally {
    page.close();
  }
});

ui('corpse: the parts of the after-kill command wait for the character to stop being busy (er then gc)', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, afterKillCommand: 'er;gc' };
    const doc = page.w.document;
    if (!doc.getElementById('status')) doc.body.insertAdjacentHTML('beforeend', '<span id="status"></span>');
    const status = doc.getElementById('status');
    status.textContent = '正常';
    let busyGc = 0;
    // 朋友回報的真實輸出：er 運氣讓角色忙碌，緊接著送的 gc 回「你上一個動作還沒有完成！」
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: (command, { say, looks }) => {
      if (command === FIGHT) { looks.c.lines = [CORPSE_LINE]; say('測試怪死了。'); return true; }
      if (command === 'er') { status.textContent = '忙碌:2'; say('你坐下來運氣用功。'); setTimeout(() => { status.textContent = '正常'; }, 300); return true; }
      if (command === 'gc') {
        if (/^忙碌/.test(status.textContent)) { busyGc += 1; say('你上一個動作還沒有完成！'); return true; }
        looks.c.lines = []; say('你從屍體上拿到東西。'); return true;
      }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.equal(busyGc, 0, `gc is not sent while busy (${game.log.join(',')})`);
    assert.equal(countOf(game, 'gc'), 1, game.log.join(','));
  } finally {
    page.close();
  }
});

ui('counter: with the setting off, an attack on the way is not answered', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapHuntSettings.counterAttack = 'off';
    page.store.mapMonsters = mobsAt('d');
    const game = ambushWorld(page);
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.equal(countOf(game, 'kill 1'), 0);
    assert.deepEqual(game.log.slice(0, 3), ['e', 'e', 'e'], 'walked straight through b');
  } finally {
    page.close();
  }
});

ui('counter: the monster being fought saying it wants to kill you is not an ambush, and costs no extra l', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const game = world(page, { at: 'a', looks: { c: { lines: [MOB_LINE] } }, script: (command, { say, looks }) => {
      if (!command.startsWith('fight ')) return false;
      looks.c.lines = [];
      say('看起來測試怪想殺死你！');
      say('測試怪死了。');
      return true;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', FIGHT, 'gc']);
  } finally {
    page.close();
  }
});

ui('suggest: idle answers with the suggested aliases of the verb, and nothing is suggested for kill', async () => {
  const page = await boot({ scale: SCALE });
  try {
    const game = world(page, { at: 'a', script: (command, { say: tell }) => {
      if (command === 'alias') { tell(ALIAS_LIST.split('== 未完')[0].trimEnd()); return true; }
      return false;
    } });
    const reply = await page.ask({ type: 'HUNT_SUGGEST_ALIAS', verb: 'fight' });
    assert.equal(reply.ok, true);
    assert.equal(reply.empty, false);
    assert.ok(reply.items.some(item => item.name === 'f' && item.rank === 'ok'));
    assert.equal(countOf(game, 'alias'), 1);
    const none = await page.ask({ type: 'HUNT_SUGGEST_ALIAS', verb: 'kill' });
    assert.equal(none.items.length, 0);
  } finally {
    page.close();
  }
});

ui('suggest: refused while the hunt is running, and nothing is sent', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('d');
    page.store.mapHuntSettings = { ...REQUIRED, commandGapMinMs: 2000, commandGapMaxMs: 2000 };
    const game = world(page, { at: 'a' });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => hunting(page), 2000));
    const reply = await page.ask({ type: 'HUNT_SUGGEST_ALIAS', verb: 'fight' });
    assert.equal(reply.ok, false);
    assert.match(reply.error, /巡怪/);
    assert.equal(countOf(game, 'alias'), 0);
    await page.ask({ type: 'STOP' });
  } finally {
    page.close();
  }
});

// ---- 結束的字要和這隻怪的名字在同一行：同房間別的怪（或別人的戰鬥）「死了」不能當成我這隻死了 ----
ui('fight: another monster dying in the room does not end the fight with mine; only a line with my monster\'s name does', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    let mineDead = false;
    let corpseAfterDeath = null;
    const game = world(page, { at: 'a', looks: { c: { lines: [MOB_LINE, '  ※另一隻怪(other mob) [fight][kill]'] } }, script: (command, { say: tell }) => {
      if (command === 'fight 1') {
        tell('另一隻怪死了。'); // 別人打的那一隻
        setTimeout(() => { mineDead = true; say(page, '測試怪腳下一個不穩，跌在地上死了。'); }, 150);
        return true;
      }
      if (command === 'gc') { corpseAfterDeath = mineDead; return false; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.equal(corpseAfterDeath, true, 'the corpse command waited for my monster\'s own death line');
    assert.deepEqual(game.log, ['e', 'e', 'l', 'fight 1', 'gc']);
  } finally {
    page.close();
  }
});

ui('fight: something leaving right after the room was read makes it look again before the fight, so the position is not stale', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    let looked = 0;
    const game = world(page, { at: 'a', looks: { c: { lines: [DOG_LINE, MOB_LINE] } }, script: (command, { say: tell, looks }) => {
      if (command !== 'l' || (looked += 1) > 1) return false;
      tell(['測試房間 - ', '    這裡明顯的出口是 east。', DOG_LINE, MOB_LINE].join('\n'));
      tell('> 野狗往北離開。'); // 和使用者貼的真實輸出一樣，緊接在描述後面
      looks.c.lines = [MOB_LINE];
      return true;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', 'l', 'fight 1', 'gc'], 'looked again and fought my monster at its new position');
  } finally {
    page.close();
  }
});

ui('fight: something leaving during the fight makes it look again before the finishing kill, so the kill does not hit the one behind', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const room = { lines: [DOG_LINE, MOB_LINE, MOB_LINE] };
    // 朋友貼的真實輸出：f 2 打第一隻鸞天宮女，途中「雪鼠往北離開。」，打昏後補刀還送 k 2，殺到醒著的另一隻
    const script = (command, { say: tell }) => {
      if (command === 'fight 2' && countOf(game, 'fight 2') === 1) { tell('> 野狗往北離開。'); room.lines = [KNOCKED_LINE, MOB_LINE]; tell(KO_LINE); return true; }
      if (command === 'kill 1' && room.lines[0] === KNOCKED_LINE) { room.lines = [MOB_LINE]; tell('測試怪死了。'); return true; }
      if (command === 'fight 1') { room.lines = []; tell('測試怪死了。'); return true; }
      return command === 'gc';
    };
    const game = world(page, { at: 'a', looks: { c: room }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), `${huntText(page)} ${game.log.join(',')}`);
    assert.deepEqual(game.log.slice(0, 6), ['e', 'e', 'l', 'fight 2', 'l', 'kill 1'], 'looked again and finished the knocked-out one at its new position');
    assert.equal(countOf(game, 'kill 2'), 0, 'never killed the awake one behind it');
  } finally {
    page.close();
  }
});

ui('fight: something leaving while waiting to react makes it look again before the fight', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, reactMinMs: 4000, reactMaxMs: 4000 };
    let looked = 0;
    const game = world(page, { at: 'a', looks: { c: { lines: [DOG_LINE, MOB_LINE] } }, script: (command, { looks }) => {
      if (command === 'l' && (looked += 1) === 1) setTimeout(() => { looks.c.lines = [MOB_LINE]; say(page, '> 野狗往北離開。'); }, 40);
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', 'l', 'fight 1', 'gc']);
  } finally {
    page.close();
  }
});

ui('fight: something walking in right after the room was read makes it look again before the fight', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    let looked = 0;
    const game = world(page, { at: 'a', looks: { c: { lines: [MOB_LINE] } }, script: (command, { say: tell, looks }) => {
      if (command !== 'l' || (looked += 1) > 1) return false;
      tell(['測試房間 - ', '    這裡明顯的出口是 east。', MOB_LINE].join('\n'));
      tell('> 竹雞走了過來。'); // 遊戲輸出的走進來的句子
      looks.c.lines = [DOG_LINE, MOB_LINE];
      return true;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', 'l', 'fight 2', 'gc'], 'looked again and fought my monster at its new position');
  } finally {
    page.close();
  }
});

ui('fight: something walking in while waiting to react makes it look again before the fight', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, reactMinMs: 4000, reactMaxMs: 4000 };
    let looked = 0;
    const game = world(page, { at: 'a', looks: { c: { lines: [MOB_LINE] } }, script: (command, { looks }) => {
      if (command === 'l' && (looked += 1) === 1) setTimeout(() => { looks.c.lines = [DOG_LINE, MOB_LINE]; say(page, '> 竹雞走了過來。'); }, 40);
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', 'l', 'fight 2', 'gc']);
  } finally {
    page.close();
  }
});

ui('fight: when the fight lands on another monster, it waits for that one to fall, then looks again and fights mine', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'ps', specialIntervalSec: 1 };
    let fights = 0;
    const game = world(page, { at: 'a', looks: { c: { lines: [DOG_LINE, MOB_LINE] } }, script: (command, { say: tell, looks }) => {
      if (!command.startsWith('fight ')) return command === 'ps';
      if ((fights += 1) === 1) {
        tell('你對著野狗說道：領教高招！'); // 順位偏了，打到野狗
        setTimeout(() => { looks.c.lines = ['  ※野狗(dog) <昏迷不醒> [fight][kill]', MOB_LINE]; say(page, '野狗腳下一個不穩，跌在地上一動也不動了。'); }, 30);
      } else {
        tell('你對著測試怪說道：領教高招！');
        setTimeout(() => say(page, '測試怪死了。'), 30);
      }
      return true;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    const after = game.log.slice(game.log.indexOf('fight 2'));
    assert.deepEqual(after.filter(command => command !== 'ps'), ['fight 2', 'l', 'fight 2', 'gc'], game.log.join(' '));
    assert.match(await huntLog(page), /打到別隻 野狗/);
  } finally {
    page.close();
  }
});

ui('fight: a special refused because nobody is fighting is not sent again in that fight', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'ps', specialIntervalSec: 1, fightTimeoutSec: 600 };
    const game = world(page, { at: 'a', looks: { c: { lines: [MOB_LINE] } }, script: (command, { say: tell }) => {
      if (command === 'fight 1') { setTimeout(() => say(page, '測試怪死了。'), 800); return true; }
      if (command === 'ps') { tell('「牛蛇奧義擊」只能對戰鬥中的對手使用。'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    assert.equal(game.log.filter(command => command === 'ps').length, 1, game.log.join(' '));
  } finally {
    page.close();
  }
});

ui('special once: with 每隻怪只放一次特攻 on, a fight lasting several intervals sends the special once and the next monster gets its own', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 1, specialOnce: 'on', fightTimeoutSec: 600 };
    const lines = [MOB_LINE, MOB_LINE];
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: command => {
      if (command === FIGHT) { setTimeout(() => { lines[lines.findIndex(line => line === MOB_LINE)] = CORPSE_LINE; say(page, '測試怪死了。'); }, 2600); return true; }
      return command === 'gc';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 12000), huntText(page));
    assert.equal(countOf(game, FIGHT), 2, game.log.join(' '));
    assert.equal(countOf(game, 'pt'), 2, `one special per monster, none repeated over the 2.6 s fights: ${game.log.join(' ')}`);
    assert.equal(game.log.indexOf('pt') > game.log.indexOf(FIGHT), true);
  } finally {
    page.close();
  }
});

// 特攻成功的關鍵字：只放一次開著時，看到關鍵字才算放過；沒看到就照間隔再放
ui('special once + success keyword: the special is retried by the interval until the keyword shows, then not again', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 1, specialOnce: 'on', specialSuccessKeywords: '定住了', fightTimeoutSec: 600 };
    const game = world(page, { at: 'a', looks: { c: { lines: [MOB_LINE] } }, script: command => {
      if (command === FIGHT) { say(page, '你對著測試怪說道：領教高招！'); return true; }
      if (command === 'pt') { say(page, countOf(game, 'pt') >= 3 ? '測試怪全身一僵，定住了！' : '你使出飛燕十八擊，被測試怪閃開了。'); return true; }
      return command === 'gc';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'pt') >= 3, 8000), `missed specials are retried: ${game.log.join(' ')}`);
    await sleep(3000);
    assert.equal(countOf(game, 'pt'), 3, `no more specials after the keyword: ${game.log.join(' ')}`);
  } finally {
    page.close();
  }
});

ui('special once: a siege is not limited, the special keeps going by the interval while monsters are still fighting you', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...SIEGE_SETTINGS, specialOnce: 'on', fightTimeoutSec: 600 };
    const lines = [MOB_FIGHTING, MOB_FIGHTING];
    const game = world(page, { at: 'a', arrivals: { c: { lines: [...lines, GANG_ATTACK, GANG_ATTACK] } }, looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === 'sp') { lines[0] = KNOCKED_LINE; tell(KO_LINE); return true; }
      if (command.startsWith('kill ')) { killNth(lines, command); tell('測試怪死了。'); return true; }
      return command === 'gc';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'l') >= 1, 6000), game.log.join(' '));
    await sleep(2500);
    assert.ok(countOf(game, 'sp') >= 2, `the special is sent again in the second wait: ${game.log.join(' ')}`);
    lines[1] = KNOCKED_LINE;
    say(page, KO_LINE);
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
  } finally {
    page.close();
  }
});

ui('assist: another monster dying in the room is not taken as mine dying', async () => {
  const page = await assistPage({ fightTimeoutSec: 60 });
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: [MOB_LINE, '  ※另一隻怪(other mob) [fight][kill]'] } }, script: (command, { say: tell }) => {
      if (command === 'fight 1') { tell('另一隻怪死了。'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => game.log.includes('fight 1'), 4000));
    await sleep(400); // 誤判成死了的話，3 秒（縮小後 150 ms）就會自己送 l 再看一次
    assert.deepEqual(game.log, ['e', 'e', 'l', 'fight 1'], 'still waiting for my monster');
    await page.ask({ type: 'STOP' });
  } finally {
    page.close();
  }
});

// ---- 看完房間到開打的反應時間（reactMinMs～reactMaxMs）：完整模式與只下 fight 模式都用；測試共用設定是 0～0 ----
ui('react: in full mode the fight starts a reaction time after the room was read, while walking keeps the plain command gap', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, reactMinMs: 3000, reactMaxMs: 3000 };
    const times = {};
    world(page, { at: 'a', looks: { c: { lines: [MOB_LINE] } }, script: command => { (times[command] ??= []).push(Date.now()); return false; } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    const wait = times['fight 1'][0] - times.l[0];
    assert.ok(wait >= 3000 / SCALE - 10, `the fight waited for the reaction time after the look (${wait} ms)`);
    assert.ok(times.e[1] - times.e[0] < 3000 / SCALE - 10, 'walking is not slowed by it');
  } finally {
    page.close();
  }
});

ui('react: in only-send-fight mode the fight also waits the reaction time after the look', async () => {
  const page = await assistPage({ reactMinMs: 3000, reactMaxMs: 3000 });
  try {
    const times = {};
    world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: command => {
      (times[command] ??= []).push(Date.now());
      if (command === 'fight 1') { setTimeout(() => lookOut(page), 50); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    const wait = times['fight 1'][0] - times.l[0];
    assert.ok(wait >= 3000 / SCALE - 10, `the fight waited for the reaction time (${wait} ms)`);
    assert.equal(times['fight 1'].length, 1, 'one fight, not two while waiting');
  } finally {
    page.close();
  }
});

// 順位過期：遊戲回「你想攻擊誰？」（那個順位沒有東西）就馬上重看房間再打，不等逾時；休息回氣之後開打前也先重看（休息時房間可能變了）

ui('fight: when the game answers 你想攻擊誰 the position is stale, so it looks again at once and fights the new position', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const looks = { c: { lines: [OTHER_LINE, MOB_LINE] } };
    const times = {};
    const game = world(page, {
      at: 'a', looks,
      script: (command, { say: tell }) => {
        (times[command] ??= []).push(Date.now());
        if (command === 'fight 2') { looks.c.lines = [MOB_LINE]; tell('你想攻擊誰？'); return true; }
        return false;
      },
    });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 6000), huntText(page));
    const at = game.log.indexOf('fight 2');
    assert.deepEqual(game.log.slice(at, at + 3), ['fight 2', 'l', 'fight 1'], game.log.join(','));
    assert.ok(times['fight 1'][0] - times['fight 2'][0] < 1500, 'did not wait for the fight timeout');
    assert.match(await huntLog(page), /順位沒有東西/);
  } finally {
    page.close();
  }
});

ui('fight: kill answering 你想殺誰 is a stale position too, so it looks again at once and does not wait for the fight timeout', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...page.store.mapHuntSettings, killCommand: 'k', refuseKeyword: '不想和你打' };
    const looks = { c: { lines: [OTHER_LINE, MOB_LINE] } };
    const times = {};
    const game = world(page, {
      at: 'a', looks,
      script: (command, { say: tell }) => {
        (times[command] ??= []).push(Date.now());
        if (command === 'fight 2' || command === 'fight 1') { tell('測試怪不想和你打。'); return true; }
        if (command === 'k 2') { looks.c.lines = [MOB_LINE]; tell('你想殺誰？'); return true; }
        if (command === 'k 1') { looks.c.lines = []; tell('測試怪死了。'); return true; }
        return false;
      },
    });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    const at = game.log.indexOf('k 2');
    assert.ok(at >= 0, game.log.join(','));
    assert.deepEqual(game.log.slice(at, at + 4), ['k 2', 'l', 'fight 1', 'k 1'], game.log.join(',') + '（拒戰不記成不能 fight：重看後照樣先 fight，被拒再 k）');
    assert.ok(times['fight 1'][0] - times['k 2'][0] < 1500, 'did not wait for the fight timeout');
    assert.match(await huntLog(page), /順位沒有東西/);
  } finally {
    page.close();
  }
});

ui('fight: finishing a knocked-out monster that was not picked sends the kill again when the first one never landed', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('d');
    page.store.mapHuntSettings = SIEGE_SETTINGS;
    const OUT = '  ※腐屍(zombie) <昏迷不醒> [fight][kill]';
    let kills = 0;
    const game = world(page, { at: 'a', arrivals: { b: { lines: [ZOMBIE, ATTACK_LINE] } }, looks: { b: { lines: [ZOMBIE_FIGHTING] }, d: { lines: [MOB_LINE] } }, script: (command, { say, looks }) => {
      if (command === 'sp' && game.at === 'b') { looks.b.lines = [OUT]; say('腐屍一動也不動了。'); return true; } // 打昏
      if (command === 'kill 1' && game.at === 'b') {
        kills += 1;
        if (kills === 2) { looks.b.lines = []; say('腐屍死了。'); } // 第二次補刀才打到
        else say('你的攻擊落了空。'); // 第一次補刀沒打到：怪還躺著（有回應，看門狗才不會停）
        return true;
      }
      if (command.startsWith('fight ')) looks[game.at].lines = [];
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.equal(kills, 2, `kill sent again until the monster died: ${game.log.join(',')}`);
    assert.equal(game.at, 'd');
  } finally {
    page.close();
  }
});

ui('fight: 你想攻擊誰 three times in a row skips the room instead of looping', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    const game = world(page, {
      at: 'a', looks: { c: { lines: [OTHER_LINE, MOB_LINE] } },
      script: (command, { say: tell }) => { if (command === 'fight 2') { tell('你想攻擊誰？'); return true; } return false; },
    });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => !/走向|看房間|打/.test(huntText(page)) || /巡完了|略過/.test(huntText(page)), 8000), huntText(page));
    assert.ok(await waitFor(async () => /略過 打不到/.test(await huntLog(page)), 8000), (await huntLog(page)).slice(-600));
    assert.equal(game.log.filter(command => command === 'fight 2').length, 3);
  } finally {
    page.close();
  }
});

ui('fight: after resting before a fight, it looks again first, since the room may have changed while it rested', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...page.store.mapHuntSettings, healMode: 'rest', restBelow: 50, restResume: 80, dangerBelow: 10 };
    const looks = { c: { lines: [OTHER_LINE, MOB_LINE] } };
    let looked = 0;
    const game = world(page, {
      at: 'a', looks,
      script: command => { if (command === 'l' && (looked += 1) === 1) setKee(page, 40); return false; },
    });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /休息中/.test(huntText(page)), 6000), huntText(page));
    looks.c.lines = [MOB_LINE]; // 休息的時候前面那隻被別人打死了
    setKee(page, 100);
    assert.ok(await waitFor(() => game.log.some(command => command.startsWith('fight ')), 6000), game.log.join(','));
    const fightAt = game.log.findIndex(command => command.startsWith('fight '));
    assert.equal(game.log[fightAt], 'fight 1', game.log.join(','));
    assert.equal(game.log[fightAt - 1], 'l', 'looked again after the rest');
    assert.match(await huntLog(page), /重數 休息過/);
  } finally {
    page.close();
  }
});

ui('fight: a knocked-out monster that wakes up while being finished is fought normally, with the special attack, and knocked out again it is finished again', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 1 };
    let kills = 0;
    // 使用者貼的真實輸出：被補刀的怪「慢慢睜開眼睛，清醒了過來」，又被打昏時是「跌在地上一動也不動了」
    const script = command => {
      if (command === FIGHT) { say(page, KO_LINE); return true; }
      if (command === 'kill 1') {
        kills += 1;
        setTimeout(() => say(page, kills === 1 ? '測試怪慢慢睜開眼睛，清醒了過來。' : '測試怪死了。'), 0);
        return true;
      }
      if (command === 'pt') { setTimeout(() => say(page, KO_LINE), 0); return true; }
      return command === 'gc';
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), `${huntText(page)} ${game.log.join(',')}`);
    assert.deepEqual(game.log.slice(game.log.indexOf(FIGHT)), [FIGHT, 'kill 1', 'pt', 'kill 1', 'gc'], 'woke: special attack after the interval; knocked out again: finished again; then the corpse');
  } finally {
    page.close();
  }
});

ui('fight: a monster knocked out again while being finished (no wake-up seen) gets the kill again at once, not after the fight timeout', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, fightTimeoutSec: 600 }; // 逾時要 30 秒（SCALE 之後），測試只等 8 秒
    let kills = 0;
    const script = command => {
      if (command === FIGHT) { say(page, KO_LINE); return true; }
      if (command === 'kill 1') {
        kills += 1;
        setTimeout(() => say(page, kills === 1 ? KO_LINE : '測試怪死了。'), 0);
        return true;
      }
      return command === 'gc';
    };
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), `${huntText(page)} ${game.log.join(',')}`);
    assert.deepEqual(game.log.slice(game.log.indexOf(FIGHT)), [FIGHT, 'kill 1', 'kill 1', 'gc']);
  } finally {
    page.close();
  }
});

// ---- 被打一律還手：到房間的描述是舊的、休息中被打 ----
const SIEGE_REST = { ...SIEGE_SETTINGS, healMode: 'rest', restBelow: 50, restResume: 80, dangerBelow: 10 };

ui('ambush: the arrival description lists the monsters without <戰鬥中> but they attack during the pause after it and the qi is below the rest line: no rest, l, then the siege flow, finishing and loot', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...SIEGE_REST, humanize: 'on' };
    pinRandom(page, 0.01); // 到房間後停頓，抵達描述在停頓前就印完了
    setKee(page, 90);
    const lines = [MOB_LINE, MOB_LINE, MOB_LINE];
    const game = world(page, { at: 'a', arrivals: { c: { lines: [...lines] } }, looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === 'e' && game.at === 'c') { // 抵達描述先印完（怪都沒標戰鬥中），停頓的期間才打過來、氣掉到休息線以下
        setTimeout(() => { setKee(page, 40); lines.splice(0, 3, MOB_FIGHTING, MOB_FIGHTING, MOB_FIGHTING); say(page, [GANG_ATTACK, GANG_ATTACK, GANG_ATTACK].join('\n') + '\n'); }, 60);
        return false;
      }
      if (command === 'sp') { setKee(page, 90); lines.splice(0, 3, KNOCKED_LINE, KNOCKED_LINE, KNOCKED_LINE); tell(KO_LINE); return true; }
      if (command.startsWith('kill ')) { killNth(lines, command); tell('測試怪死了。'); return true; }
      if (command === 'gc') tell('…');
      return command === 'gc';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), `${game.log.join(',')} ${huntText(page)}`);
    const log = await huntLog(page);
    assert.match(log, /t\/c 看房間 .*來源 抵達描述/, 'the stale arrival description was read');
    assert.match(log, /t\/c 重數 休息、開打前聽到有怪打你，先看房間/, 'the attack heard made it look again instead of sitting down');
    assert.equal(countOf(game, FIGHT), 0);
    assert.deepEqual(game.log.slice(0, 4), ['e', 'e', 'l', 'sp'], 'looked first, then only the special while all three fight you');
    assert.equal(countOf(game, 'kill 1'), 3, 'all three are finished');
    assert.equal(countOf(game, 'gc'), 3, 'and looted');
  } finally {
    page.close();
  }
});

ui('ambush: a monster that starts attacking while the hunt rests in the room ends the rest at once: l, siege flow, then the hunt goes on', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...SIEGE_REST, humanize: 'on' };
    pinRandom(page, 0.01); // 到房間後停頓，氣在停頓的期間才掉下去：休息發生在房間裡（restGate），不是走路途中
    setKee(page, 90);
    const lines = [MOB_LINE];
    const game = world(page, { at: 'a', arrivals: { c: { lines: [MOB_LINE] } }, looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === 'e' && game.at === 'c') { setTimeout(() => setKee(page, 40), 40); return false; }
      if (command === 'sp') { setKee(page, 90); lines[0] = KNOCKED_LINE; tell(KO_LINE); return true; }
      if (command.startsWith('kill ')) { killNth(lines, command); tell('測試怪死了。'); return true; }
      if (command === 'gc') tell('…');
      return command === 'gc';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(async () => /t\/c 看房間/.test(await huntLog(page)), 6000), `looked at the arrival description (${game.log.join(',')})`);
    await sleep(150);
    assert.match(await huntLog(page), /t\/c 休息 氣/, 'sits down to rest in the room');
    assert.equal(countOf(game, 'l'), 0, 'resting, nothing was asked');
    lines[0] = MOB_FIGHTING;
    say(page, GANG_ATTACK);
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), `${game.log.join(',')} ${huntText(page)}`);
    assert.deepEqual(game.log.slice(2, 6), ['l', 'sp', 'l', 'kill 1'], 'the rest ended at once: l, special while it fights you, l, then the finishing');
    assert.equal(countOf(game, FIGHT), 0);
    assert.equal(countOf(game, 'gc'), 1);
  } finally {
    page.close();
  }
});

ui('ambush: a monster that attacks while the hunt rests on the way ends the rest and is fought back', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('d');
    page.store.mapHuntSettings = SIEGE_REST;
    setKee(page, 40);
    const lines = [ZOMBIE];
    const game = world(page, { at: 'a', looks: { a: { lines }, d: { lines: [MOB_LINE] } }, script: (command, { say: tell }) => {
      if (command === 'sp') { setKee(page, 90); lines[0] = CORPSE_LINE; tell('腐屍死了。'); return true; }
      return command === 'gc' ? (lines.length = 0, true) : false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(async () => /休息 氣/.test(await huntLog(page)), 6000), 'rests at the start');
    lines[0] = ZOMBIE_FIGHTING;
    say(page, ATTACK_LINE);
    assert.ok(await waitFor(() => countOf(game, 'sp') >= 1, 6000), `${game.log.join(',')} ${huntText(page)}`);
    assert.equal(game.log[0], 'l', 'looked right away');
    assert.equal(countOf(game, 'kill 1') + countOf(game, FIGHT), 0, 'nothing was sent to the one that fights you');
  } finally {
    page.close();
  }
});

ui('ambush: monsters that attacked in this room are finished and looted even when the first l the hunt sees already shows them all knocked out', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = SIEGE_SETTINGS;
    const lines = [KNOCKED_LINE, KNOCKED_LINE, KNOCKED_LINE];
    const game = world(page, { at: 'a', arrivals: { c: { lines: [...lines, GANG_ATTACK, GANG_ATTACK, GANG_ATTACK] } }, looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command.startsWith('kill ')) { killNth(lines, command); tell('測試怪死了。'); return true; }
      return command === 'gc';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), `${game.log.join(',')} ${huntText(page)}`);
    assert.equal(countOf(game, 'kill 1'), 3);
    assert.equal(countOf(game, 'gc'), 3);
  } finally {
    page.close();
  }
});

ui('ambush: monsters already knocked out on arrival with nobody attacking are left alone', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = SIEGE_SETTINGS;
    const game = world(page, { at: 'a', arrivals: { c: { lines: [KNOCKED_LINE] } }, looks: { c: { lines: [KNOCKED_LINE] } } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.equal(countOf(game, 'kill 1') + countOf(game, 'gc') + countOf(game, FIGHT), 0, game.log.join(','));
  } finally {
    page.close();
  }
});

// ---- 稱號：怪叫「玉衡閣」「下等」狗腿幫眾，遊戲的開打句與「想殺死你」只寫最內層稱號「下等」狗腿幫眾 ----
const TITLED = '「玉衡閣」「下等」狗腿幫眾(prog)';
const TITLED_LINE = `  ※${TITLED} [fight][kill]`;
const TITLED_KNOCKED = `  ※${TITLED} <昏迷不醒> [fight][kill]`;
const TITLED_FIGHTING = `  ※${TITLED} <戰鬥中> [fight][kill]`;
const TITLED_BUSY = `  ※${TITLED} <忙碌中> [fight][kill]`;
const TITLED_CORPSE = '  「下等」狗腿幫眾的屍體(corpse) [sac]';
const TITLED_ENGAGE = '你對著「下等」狗腿幫眾喝道：「臭賊！今日不是你死就是我活！」';
const TITLED_DEAD = '「下等」狗腿幫眾死了。';
const TITLED_ATTACK = '看起來「下等」狗腿幫眾想殺死你！';
const TITLED_BURY = '你埋葬了「下等」狗腿幫眾的屍體。';

// gc 埋葬第一具屍體（屍體從房間消失）
const buryFirst = (lines, tell) => {
  const index = lines.indexOf(TITLED_CORPSE);
  if (index < 0) return;
  lines.splice(index, 1);
  tell(TITLED_BURY);
};

ui('title: the engage line with only the inner title is not a wrong target, and every finished monster is looted even though gc buries the corpse', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsIn(TITLED, 'c');
    page.store.mapHuntSettings = SIEGE_SETTINGS;
    const lines = [TITLED_FIGHTING, TITLED_FIGHTING, TITLED_FIGHTING];
    const game = world(page, { at: 'a', arrivals: { c: { lines: [...lines, TITLED_ATTACK, TITLED_ATTACK, TITLED_ATTACK] } }, looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === 'sp') { lines.fill(TITLED_KNOCKED); tell(KO_LINE); return true; }
      if (command.startsWith('kill ')) {
        tell(TITLED_ENGAGE);
        const index = lines.findIndex(line => line === TITLED_KNOCKED);
        lines[index] = TITLED_CORPSE;
        tell(TITLED_DEAD);
        return true;
      }
      if (command === 'gc') { buryFirst(lines, tell); return true; }
      return false;
    } });
    await pick(page, TITLED);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.equal(countOf(game, 'kill 1'), 3, game.log.join(','));
    assert.equal(countOf(game, 'gc'), 3, `three kills, three gc: ${game.log.join(',')}`);
    assert.doesNotMatch(await huntLog(page), /打到別隻/);
    assert.equal(lines.filter(line => line === TITLED_CORPSE).length, 0, 'no corpse left behind');
  } finally {
    page.close();
  }
});

ui('title: when gc buries the corpse, the corpses that fell without being fought are still looted (buried ones are added back)', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsIn(TITLED, 'c');
    const lines = [TITLED_LINE, TITLED_LINE, TITLED_LINE];
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command.startsWith('fight ') || command.startsWith('kill ')) {
        tell(TITLED_ENGAGE);
        // 打這一隻時順便被別的打死一隻（沒自己打的倒下）
        for (let i = 0; i < 2; i += 1) {
          const index = lines.findIndex(line => line === TITLED_LINE);
          if (index >= 0) lines[index] = TITLED_CORPSE;
        }
        tell(TITLED_DEAD);
        return true;
      }
      if (command === 'gc') { buryFirst(lines, tell); return true; }
      return false;
    } });
    await pick(page, TITLED);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.equal(countOf(game, 'gc'), 3, `three corpses, three gc: ${game.log.join(',')}`);
    assert.equal(lines.filter(line => line === TITLED_CORPSE).length, 0, 'no corpse left behind');
  } finally {
    page.close();
  }
});

ui('title: a monster in <忙碌中> counts as awake, so nothing is killed until it is down too', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsIn(TITLED, 'c');
    page.store.mapHuntSettings = SIEGE_SETTINGS;
    const lines = [TITLED_KNOCKED, TITLED_BUSY, TITLED_KNOCKED];
    const game = world(page, { at: 'a', arrivals: { c: { lines: [...lines, TITLED_ATTACK, TITLED_ATTACK, TITLED_ATTACK] } }, looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === 'sp') { lines[1] = TITLED_KNOCKED; tell(KO_LINE); return true; }
      if (command.startsWith('kill ')) {
        tell(TITLED_ENGAGE);
        lines[lines.findIndex(line => line === TITLED_KNOCKED)] = TITLED_CORPSE;
        tell(TITLED_DEAD);
        return true;
      }
      if (command === 'gc') { buryFirst(lines, tell); return true; }
      return false;
    } });
    await pick(page, TITLED);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    const firstKill = game.log.indexOf('kill 1');
    assert.ok(game.log.indexOf('sp') >= 0 && game.log.indexOf('sp') < firstKill, `special first, no kill while the busy one is awake: ${game.log.join(',')}`);
    assert.equal(countOf(game, FIGHT), 0, game.log.join(','));
    assert.equal(countOf(game, 'gc'), 3, game.log.join(','));
    assert.match(await huntLog(page), /被圍攻 「玉衡閣」「下等」狗腿幫眾/);
  } finally {
    page.close();
  }
});

ui('title: an engage line naming another monster (even with the same tail but another title) is still a wrong target', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsIn(TITLED, 'c');
    let fights = 0;
    const game = world(page, { at: 'a', looks: { c: { lines: [TITLED_LINE] } }, script: (command, { say: tell, looks }) => {
      if (!command.startsWith('fight ')) return command === 'gc';
      if ((fights += 1) === 1) {
        tell('你對著「上等」狗腿幫眾喝道：「臭賊！」'); // 別隻（稱號不同）
        setTimeout(() => say(page, '「上等」狗腿幫眾死了。'), 30);
      } else {
        tell(TITLED_ENGAGE);
        setTimeout(() => { looks.c.lines = [TITLED_CORPSE]; say(page, TITLED_DEAD); }, 30);
      }
      return true;
    } });
    await pick(page, TITLED);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), huntText(page));
    assert.match(await huntLog(page), /打到別隻 「上等」狗腿幫眾/);
    assert.ok(countOf(game, FIGHT) >= 2, game.log.join(','));
  } finally {
    page.close();
  }
});

// ---- 打全體（fightAll）：開打指令一次打整間（例如別名 do fight *,pss），全部倒下前不補刀、不撿屍 ----
const ALL_SETTINGS = { ...SIEGE_SETTINGS, fightAll: 'on', fightCommand: 'fss', finishCommand: 'k' };

for (const all of [false, true]) {
  for (const stop of [false, true]) {
    ui(`finish delay: ${all ? 'all' : 'single'} waits a random duration${stop ? ' and cancels on stop' : ''}`, async () => {
      const page = await boot({ scale: SCALE });
      try {
        pinRandom(page, 0.5);
        page.store.mapMonsters = mobsAt('c');
        page.store.mapHuntSettings = { ...REQUIRED, fightAll: all ? 'on' : 'off', finishCommand: 'k', finishDelayMinSec: 4, finishDelayMaxSec: 8 };
        const lines = [MOB_LINE];
        let looked = 0;
        let knocked = false;
        let finished = 0;
        const game = world(page, { at: 'a', looks: { c: { lines } }, script: (command, { say: tell }) => {
          if (command === 'l') looked = Date.now();
          if (command === (all ? 'fight' : 'fight 1')) {
            lines.fill(KNOCKED_LINE);
            looked = Date.now();
            knocked = true;
            tell(KO_LINE);
            return true;
          }
          if (command === (all ? 'k *' : 'k 1')) {
            finished = Date.now();
            lines.fill(CORPSE_LINE);
            tell('測試怪死了。');
            return true;
          }
          return false;
        } });
        await pick(page, MOB);
        click(page, '.hstart');
        assert.ok(await waitFor(() => knocked, 3000));
        if (stop) {
          click(page, '.hstop');
          await sleep(8000 / SCALE);
          assert.equal(finished, 0);
          assert.ok(!game.log.some(command => command.startsWith('k ')));
        } else {
          assert.ok(await waitFor(() => finished > 0, 6000), huntText(page));
          const elapsed = finished - looked;
          assert.ok(elapsed >= 6000 / SCALE - 20, `waited ${elapsed} ms`);
          assert.ok(elapsed < 8000 / SCALE, `used midpoint of random range (${elapsed} ms)`);
        }
      } finally {
        page.close();
      }
    });
  }
}

ui('fight all: the opener goes once without a position, the hunt waits until every monster is down, finishes them all with one k *, then loots once per corpse', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = ALL_SETTINGS;
    const lines = mobsLines(3);
    let specials = 0;
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === 'fss') { lines.fill(MOB_FIGHTING); tell('你對著測試怪說道：在下領教壯士的高招！'); return true; }
      if (command === 'sp') {
        specials += 1;
        if (specials === 1) { lines[0] = KNOCKED_LINE; tell(KO_LINE); }
        if (specials === 2) { lines[1] = KNOCKED_LINE; lines[2] = KNOCKED_LINE; tell(KO_LINE); tell(KO_LINE); }
        return true;
      }
      if (command === 'k *') { lines.fill(CORPSE_LINE); ['測試怪死了。', '測試怪死了。', '測試怪死了。'].forEach(tell); return true; }
      return command === 'gc';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.deepEqual(game.log, ['e', 'e', 'l', 'fss', 'sp', 'l', 'sp', 'l', 'k *', 'l', 'gc', 'gc', 'gc'], 'no position on the opener, no k 1 and no gc while any monster is still up, one k * for all, three gc at the end');
    const log = await huntLog(page);
    assert.match(log, /t\/c 開打 全體 3 隻/);
    assert.match(log, /t\/c 補刀 全體 3 隻/);
  } finally {
    page.close();
  }
});

ui('fight all: a monster that will not fight gets the refusal command once, without a position', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...ALL_SETTINGS, killCommand: 'kss', refuseKeyword: '不想跟你較量' };
    const lines = mobsLines(1);
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === 'fss') { tell('測試怪不想跟你較量。'); return true; }
      if (command === 'kss') { lines.fill(KNOCKED_LINE); tell(KO_LINE); return true; }
      if (command === 'k *') { lines.fill(CORPSE_LINE); tell('測試怪死了。'); return true; }
      return command === 'gc' || command === 'sp';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.equal(countOf(game, 'kss'), 1, game.log.join(','));
    assert.ok(!game.log.some(command => /^(fss|kss) \d/.test(command)), game.log.join(','));
    assert.deepEqual(game.log.slice(-3), ['k *', 'l', 'gc']);
  } finally {
    page.close();
  }
});

ui('fight all: a monster that died on its own before k * does not keep the hunt waiting for its death line', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...ALL_SETTINGS, fightTimeoutSec: 600 };
    const lines = mobsLines(3);
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === 'fss') { lines.fill(KNOCKED_LINE); [KO_LINE, KO_LINE, KO_LINE].forEach(tell); return true; }
      // 開打時下的是 kill，怪昏了遊戲會自己殺：k * 之前已經死了一隻（那行死亡句早就印過），k * 只印兩行
      if (command === 'k *') { lines.fill(CORPSE_LINE); ['測試怪死了。', '測試怪死了。'].forEach(tell); return true; }
      return command === 'gc' || command === 'sp';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), game.log.join(','));
    assert.equal(countOf(game, 'gc'), 3, game.log.join(','));
  } finally {
    page.close();
  }
});

ui('fight all: corpses of monsters that died first are not looted while another one is still knocked out', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = ALL_SETTINGS;
    const lines = mobsLines(3);
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === 'fss') { lines.fill(MOB_FIGHTING); return true; }
      if (command === 'sp') { lines[0] = CORPSE_LINE; lines[1] = CORPSE_LINE; lines[2] = KNOCKED_LINE; ['測試怪死了。', '測試怪死了。', KO_LINE].forEach(tell); return true; }
      if (command === 'k *') { lines[2] = CORPSE_LINE; tell('測試怪死了。'); return true; }
      return command === 'gc';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), game.log.join(','));
    assert.ok(game.log.indexOf('k *') >= 0 && game.log.indexOf('gc') > game.log.indexOf('k *'), game.log.join(','));
    assert.equal(countOf(game, 'gc'), 3, game.log.join(','));
  } finally {
    page.close();
  }
});

ui('siege: a special refused with 「招式」只能在戰鬥中使用 is not sent again while waiting', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = SIEGE_SETTINGS;
    const lines = [MOB_FIGHTING];
    const game = world(page, { at: 'a', arrivals: { c: { lines: [...lines, GANG_ATTACK] } }, looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === 'sp') { tell('「飛燕十八擊」只能在戰鬥中使用。'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'sp') >= 1, 6000), game.log.join(','));
    await sleep(400); // 間隔 1 秒、時間放大 20 倍：沒停的話這段時間會再送好幾次
    assert.equal(countOf(game, 'sp'), 1, game.log.join(','));
  } finally {
    page.close();
  }
});

// ---- 武器被打掉暫停放招（specialPauseWords／specialResumeWords／specialPauseMaxSec）----
const PAUSE_LINE = '玄天宮女的劍平靠在你的兵器上，連轉幾個圈，龍泉劍一時拿捏不住，鬆手放下！';
const RESUME_LINE = '你從腰際抽出一把寒光四射的龍泉劍，閃耀的光芒刺進眾人的眼裡';

// 測試的時間是 SCALE 倍速（300 毫秒約 6 遊戲秒，要短於 8 秒沒回應的看門狗）
// 兩隻怪、每場都不倒（等測試說「測試怪死了。」才結束）；特攻 pt 每秒可送
const pausePage = async (extra = {}) => {
  const page = await boot({ scale: SCALE });
  page.store.mapMonsters = mobsAt('c');
  page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 1, ...extra };
  const script = command => {
    if (command.startsWith('fight ')) return true;
    if (command === 'pt') { say(page, '你揮拳打中測試怪。'); return true; }
    return false;
  };
  const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(2) } }, script });
  await pick(page, MOB);
  click(page, '.hstart');
  assert.ok(await waitFor(() => countOf(game, 'pt') >= 1, 4000), 'the special goes before the pause');
  return { page, game };
};

ui('special pause: after the pause line no special is sent, the fight goes on, and the next fight sends none either', async () => {
  const { page, game } = await pausePage();
  try {
    say(page, PAUSE_LINE);
    await sleep(300);
    const sent = countOf(game, 'pt');
    await sleep(300);
    assert.equal(countOf(game, 'pt'), sent, 'no special while paused');
    assert.match(await huntLog(page), /放招 武器被打掉，暫停放招/);
    say(page, '測試怪死了。');
    assert.ok(await waitFor(() => countOf(game, 'fight 1') >= 2, 4000), 'the next fight starts');
    await sleep(300);
    assert.equal(countOf(game, 'pt'), sent, 'the next fight does not send the special either');
    assert.equal(await hunting(page), true, huntText(page));
  } finally {
    page.close();
  }
});

ui('special pause: the resume line brings the special back', async () => {
  const { page, game } = await pausePage();
  try {
    say(page, PAUSE_LINE);
    await sleep(300);
    const sent = countOf(game, 'pt');
    await sleep(300);
    assert.equal(countOf(game, 'pt'), sent);
    say(page, RESUME_LINE);
    assert.ok(await waitFor(() => countOf(game, 'pt') > sent, 4000), 'the special resumes');
    assert.match(await huntLog(page), /放招 恢復放招/);
  } finally {
    page.close();
  }
});

ui('special pause: paused longer than specialPauseMaxSec goes home, stops and raises an alert', async () => {
  const { page, game } = await pausePage({ specialPauseMaxSec: 2, homeCommand: 'recall' });
  try {
    say(page, PAUSE_LINE);
    assert.ok(await waitFor(() => game.log.includes('recall'), 8000), huntText(page));
    assert.equal(await hunting(page), false);
    assert.ok(alerts(page).some(message => /武器被打掉 2 秒沒裝回/.test(message.reason)), JSON.stringify(alerts(page)));
  } finally {
    page.close();
  }
});

ui('special pause: with the pause words empty the line is ignored and the special keeps going', async () => {
  const { page, game } = await pausePage({ specialPauseWords: '' });
  try {
    const sent = countOf(game, 'pt');
    say(page, PAUSE_LINE);
    assert.ok(await waitFor(() => countOf(game, 'pt') > sent, 4000), 'the special still goes');
    assert.doesNotMatch(await huntLog(page), /暫停放招/);
  } finally {
    page.close();
  }
});

// ---- 整間都打昏了再補刀（finishAfterAll）：一隻一隻開打，昏了先不補，這間要打的都昏了才一隻一隻補刀 ----
const AFTER_ALL = { ...REQUIRED, finishAfterAll: 'on' };

// fight n 把第 n 隻（只數 ※ 行）打昏；kill n 把第 n 隻打死、換成屍體；gc 不動房間
const knockScript = (lines, onFight = () => {}) => (command, { say: tell }) => {
  const [verb, nth] = command.split(' ');
  if (verb !== 'fight' && verb !== 'kill') return command === 'gc';
  let seen = 0;
  const index = lines.findIndex(line => line.includes('※') && (seen += 1) === Number(nth));
  if (verb === 'fight') {
    lines[index] = KNOCKED_LINE;
    onFight(Number(nth));
    tell(KO_LINE);
  } else {
    lines[index] = CORPSE_LINE;
    tell('測試怪死了。');
  }
  return true;
};

ui('finish after all: every monster is opened with fight first and none is finished until all three are knocked out, then k one by one and the corpses are looted', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = AFTER_ALL;
    const lines = mobsLines(3);
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: knockScript(lines) });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    const sent = game.log.filter(item => /^(fight|kill|gc)/.test(item));
    assert.deepEqual(sent.slice(0, 3), ['fight 1', 'fight 2', 'fight 3'], game.log.join(','));
    assert.deepEqual(sent.filter(item => item.startsWith('kill')), ['kill 1', 'kill 1', 'kill 1'], 'finished one by one, always the first one lying there');
    assert.ok(game.log.indexOf('kill 1') > game.log.lastIndexOf('fight 3'), 'no kill before the last fight');
    assert.equal(countOf(game, 'gc'), 3, 'one gc per corpse');
    assert.ok(game.log.indexOf('gc') > game.log.indexOf('kill 1'), 'looting after finishing starts');
    assert.match(await huntLog(page), /先不補刀/);
  } finally {
    page.close();
  }
});

ui('finish after all: the finish delay is skipped, the knocked-out monsters are finished one after another and the waits are in the hunt log', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...AFTER_ALL, finishCommand: 'kill', finishDelayMinSec: 4, finishDelayMaxSec: 8 };
    const lines = mobsLines(3);
    let firstKill = 0;
    let lastKill = 0;
    const script = knockScript(lines);
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: (command, ctx) => {
      if (command.startsWith('kill')) { firstKill ||= Date.now(); lastKill = Date.now(); }
      return script(command, ctx);
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.equal(countOf(game, 'kill 1'), 3, game.log.join(','));
    assert.ok(lastKill - firstKill < 4000 / SCALE, `three finishes took ${lastKill - firstKill} ms, the 4～8 s delay was not skipped`);
    const log = await huntLog(page);
    assert.doesNotMatch(log, /補刀前等待/);
    assert.match(log, /等待 \d+\.\d 秒（等撿屍指令送完）/);
  } finally {
    page.close();
  }
});

ui('finish delay: the random wait before finishing is written to the hunt log', async () => {
  const page = await boot({ scale: SCALE });
  try {
    pinRandom(page, 0.5);
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, finishCommand: 'kill', finishDelayMinSec: 2, finishDelayMaxSec: 4 };
    const lines = mobsLines(1);
    world(page, { at: 'a', looks: { c: { lines } }, script: knockScript(lines) });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.match(await huntLog(page), /等待 3\.0 秒（補刀前等待）/);
  } finally {
    page.close();
  }
});

ui('finish after all: switched off (the default) a monster is finished right after it is knocked out', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = REQUIRED;
    const lines = mobsLines(2);
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: knockScript(lines) });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    const sent = game.log.filter(item => /^(fight|kill)/.test(item));
    assert.deepEqual(sent, ['fight 1', 'kill 1', 'fight 1', 'kill 1'], 'kill straight after each knockout (same as the test "a monster that is only knocked out is finished with kill…")');
  } finally {
    page.close();
  }
});

ui('finish after all: a knocked-out monster that wakes up and attacks is waited for until it is down again, nothing is finished early', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...AFTER_ALL, specialCommand: 'sp', specialIntervalSec: 1 };
    const lines = mobsLines(3);
    const script = knockScript(lines, nth => { if (nth === 2) lines[0] = MOB_FIGHTING; });
    const wrapped = (command, ctx) => {
      if (command === 'sp') { lines[0] = KNOCKED_LINE; ctx.say(KO_LINE); return true; }
      return script(command, ctx);
    };
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: wrapped });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 12000), huntText(page));
    const sent = game.log.filter(item => /^(fight|kill|sp)/.test(item));
    assert.deepEqual(sent.slice(0, 4), ['fight 1', 'fight 2', 'sp', 'fight 3'], game.log.join(','));
    assert.ok(game.log.indexOf('kill 1') > game.log.lastIndexOf('fight 3'), 'finishing only after the third is down');
    assert.equal(countOf(game, 'kill 1'), 3);
  } finally {
    page.close();
  }
});

ui('finish after all: with fightAll on it changes nothing (the opener still goes without a position and k * finishes them)', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...ALL_SETTINGS, finishAfterAll: 'on' };
    const lines = [MOB_LINE, MOB_LINE];
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: (command, { say: tell }) => {
      if (command === 'fss') { lines.fill(KNOCKED_LINE); tell(KO_LINE); tell(KO_LINE); return true; }
      if (command === 'k *') { lines.fill(CORPSE_LINE); tell('測試怪死了。'); tell('測試怪死了。'); return true; }
      return command === 'gc';
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.equal(countOf(game, 'fss'), 1);
    assert.equal(countOf(game, 'k *'), 1);
    assert.doesNotMatch(await huntLog(page), /先不補刀/);
  } finally {
    page.close();
  }
});

ui('finish after all: with finishing knocked-out monsters turned off nothing is finished', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...AFTER_ALL, finishKnockedOut: 'off' };
    const lines = mobsLines(2);
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: knockScript(lines) });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    assert.equal(game.log.filter(item => item.startsWith('kill')).length, 0, game.log.join(','));
    assert.doesNotMatch(await huntLog(page), /先不補刀/);
  } finally {
    page.close();
  }
});

// ---- 武器被打掉先離開這間（disarmLeave）：離開、手不麻送拿起武器的指令、恢復描述才回來接著打 ----
const DISARM_LINE = '只聽見「鏗」地一聲，你只覺得手中的斬天鞭把持不定，放了下來！';
const UNNUMB_LINE = '你把雙手甩了一甩，發現好像已經不會麻了。';

// 兩隻怪、每場都不倒；ride 離開巡怪區（r1）、back 回到 b、wield 不動；起點可以改（at）
const disarmPage = async (extra = {}, { at = 'a', outside = true } = {}) => {
  const page = await boot({ scale: SCALE });
  page.store.mapMonsters = mobsAt('c');
  page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 1, disarmLeave: 'on', disarmLeaveCommand: 'ride', disarmWieldCommand: 'wield', restReturnCommand: 'back', ...extra };
  const game = world(page, { at, looks: { c: { lines: mobsLines(2) } }, script: command => {
    if (command.startsWith('fight ')) return true;
    if (command === 'pt') { say(page, '你揮拳打中測試怪。'); return true; }
    if (command === 'ride') { game.at = outside ? 'r1' : 'b'; say(page, '你騎上馬走了。'); return true; }
    if (command === 'back') { game.at = 'b'; say(page, '你回來了。'); return true; }
    return false;
  } });
  if (outside) addOtherArea(page, game);
  await pick(page, MOB);
  click(page, '.hstart');
  assert.ok(await waitFor(() => countOf(game, 'pt') >= 1, 4000), 'the special goes before the disarm');
  return { page, game };
};

ui('disarm leave: ride away, nothing is sent while away, the unnumb line sends the wield command, the resume line brings the hunt back to the room to fight on', async () => {
  const { page, game } = await disarmPage();
  try {
    const fights = countOf(game, FIGHT);
    say(page, DISARM_LINE);
    assert.ok(await waitFor(() => countOf(game, 'ride') === 1, 4000), game.log.join(','));
    const after = game.log.length;
    await sleep(500);
    assert.deepEqual(game.log.slice(after), [], 'no fight, special, look or step while away');
    assert.equal(countOf(game, 'back'), 0);
    say(page, UNNUMB_LINE);
    assert.ok(await waitFor(() => countOf(game, 'wield') === 1, 4000), game.log.join(','));
    await sleep(400);
    assert.deepEqual(game.log.slice(after), ['wield'], 'only the wield command; the hunt still waits for the resume line');
    say(page, RESUME_LINE);
    assert.ok(await waitFor(() => countOf(game, FIGHT) > fights, 8000), `${game.log.join(',')} ${huntText(page)}`);
    const log = game.log;
    assert.ok(log.indexOf('ride') < log.indexOf('wield') && log.indexOf('wield') < log.indexOf('back'), log.join(','));
    assert.ok(log.indexOf('e', log.indexOf('back')) > log.indexOf('back'), `walked back: ${log.join(',')}`);
    assert.equal(countOf(game, 'wield'), 1, 'sent once');
    assert.equal(await hunting(page), true, huntText(page));
    const text = await huntLog(page);
    assert.match(text, /武器被打掉 離開 t\/c，送 ride/);
    assert.match(text, /手不麻了，送 wield/);
  } finally {
    page.close();
  }
});

ui('disarm leave: the same unnumb and resume line sends wi whip before clearing the fight queue and returning', async () => {
  const { page, game } = await disarmPage({
    disarmWieldCommand: 'wi whip', specialResumeWords: UNNUMB_LINE,
    commandGapMinMs: 2000, commandGapMaxMs: 2000,
  });
  try {
    say(page, DISARM_LINE);
    assert.ok(await waitFor(() => countOf(game, 'ride') === 1, 4000));
    say(page, `你突然出現在這個地方。\n> ${UNNUMB_LINE}`);
    assert.ok(await waitFor(() => countOf(game, 'back') === 1, 4000), game.log.join(','));
    assert.equal(countOf(game, 'wi whip'), 1, game.log.join(','));
    assert.ok(game.log.indexOf('wi whip') < game.log.indexOf('back'), game.log.join(','));
  } finally {
    page.close();
  }
});

ui('disarm leave: with an empty leave command it steps back to the room it came from, and walks back to the room after the resume line', async () => {
  const { page, game } = await disarmPage({ disarmLeaveCommand: '' }, { outside: false });
  try {
    const fights = countOf(game, FIGHT);
    const walked = game.log.length;
    say(page, DISARM_LINE);
    assert.ok(await waitFor(() => game.log.slice(walked).includes('w'), 4000), game.log.join(','));
    const after = game.log.length;
    await sleep(500);
    assert.deepEqual(game.log.slice(after), [], 'nothing more while away');
    say(page, UNNUMB_LINE);
    assert.ok(await waitFor(() => countOf(game, 'wield') === 1, 4000), game.log.join(','));
    say(page, RESUME_LINE);
    assert.ok(await waitFor(() => countOf(game, FIGHT) > fights, 8000), `${game.log.join(',')} ${huntText(page)}`);
    const log = game.log;
    assert.ok(log.lastIndexOf('w') < log.indexOf('wield') && log.indexOf('wield') < log.lastIndexOf('e'), log.join(','));
    assert.match(await huntLog(page), /武器被打掉 離開 t\/c，走回上一格 t\/b（送 w）/);
  } finally {
    page.close();
  }
});

ui('disarm leave: with no room before it (the hunt started in the room) it waits in place and fights on after the resume line', async () => {
  const { page, game } = await disarmPage({ disarmLeaveCommand: '' }, { at: 'c', outside: false });
  try {
    say(page, DISARM_LINE);
    await sleep(500);
    assert.match(await huntLog(page), /武器被打掉 離開 t\/c，沒有上一格，原地等/);
    const after = game.log.length;
    await sleep(400);
    assert.deepEqual(game.log.slice(after), [], 'nothing is sent while waiting');
    say(page, UNNUMB_LINE);
    say(page, RESUME_LINE);
    const sent = countOf(game, 'pt');
    assert.ok(await waitFor(() => countOf(game, 'pt') > sent, 4000), game.log.join(','));
    assert.equal(game.log.includes('w'), false);
    assert.match(await huntLog(page), /還在原房間，接著原本的事/);
  } finally {
    page.close();
  }
});

ui('disarm leave: an empty wield command sends nothing after the unnumb line', async () => {
  const { page, game } = await disarmPage({ disarmWieldCommand: '' }, { outside: false });
  try {
    const fights = countOf(game, FIGHT);
    say(page, DISARM_LINE);
    assert.ok(await waitFor(() => countOf(game, 'ride') === 1, 4000), game.log.join(','));
    const after = game.log.length;
    say(page, UNNUMB_LINE);
    await sleep(500);
    assert.deepEqual(game.log.slice(after), [], 'no wield command');
    assert.match(await huntLog(page), /手不麻了，沒填拿起武器的指令，不送/);
    say(page, RESUME_LINE);
    assert.ok(await waitFor(() => countOf(game, FIGHT) > fights, 8000), `${game.log.join(',')} ${huntText(page)}`);
  } finally {
    page.close();
  }
});

ui('disarm leave: away longer than specialPauseMaxSec goes home, stops and raises an alert', async () => {
  const { page, game } = await disarmPage({ specialPauseMaxSec: 2, homeCommand: 'recall' });
  try {
    say(page, DISARM_LINE);
    assert.ok(await waitFor(() => game.log.includes('recall'), 8000), game.log.join(','));
    assert.equal(await hunting(page), false);
    assert.ok(alerts(page).some(message => /武器被打掉 2 秒沒裝回/.test(message.reason)), JSON.stringify(alerts(page)));
  } finally {
    page.close();
  }
});

ui('disarm leave: off (default) behaves as before: the default pause words match the new line, no leave, the fight goes on', async () => {
  const { page, game } = await disarmPage({ disarmLeave: 'off' }, { outside: false });
  try {
    say(page, DISARM_LINE);
    await sleep(300);
    assert.match(await huntLog(page), /放招 武器被打掉，暫停放招/);
    const sent = countOf(game, 'pt');
    await sleep(500);
    assert.equal(countOf(game, 'pt'), sent, 'no special while paused');
    say(page, '測試怪死了。');
    assert.ok(await waitFor(() => countOf(game, FIGHT) >= 2, 4000), 'the fight goes on');
    assert.equal(countOf(game, 'ride'), 0);
    assert.equal(countOf(game, 'wield'), 0);
    assert.doesNotMatch(await huntLog(page), /武器被打掉 離開/);
  } finally {
    page.close();
  }
});

// 依怪指定指令：這隻怪有對到的那一行就用它的開打指令、特攻「-」不放特攻；別的怪照一般設定
ui('fight: mob commands give a matched monster its own opener and no special attack, while other monsters keep the general commands', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = { ...mobsAt('b'), ...mobsIn(MOB_B, 'c') };
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 1, mobCommands: 'test mob = 開打 fs；特攻 -' };
    const script = command => {
      if (['fs 1', FIGHT, 'pt'].includes(command)) { say(page, '你揮拳打中對手。'); return true; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { b: { lines: mobsLines(1) }, c: { lines: ['  ※另一隻怪(other mob) [fight][kill]'] } }, script });
    await pick(page, MOB, MOB_B);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'fs 1') >= 1, 4000), `the matched monster gets fs: ${game.log.join('|')}`);
    await sleep(1500);
    assert.equal(countOf(game, 'pt'), 0, 'no special attack on the matched monster');
    assert.equal(countOf(game, FIGHT), 0);
    say(page, '測試怪死了。');
    assert.ok(await waitFor(() => countOf(game, FIGHT) >= 1, 6000), `the other monster gets the general opener: ${game.log.join('|')}`);
    assert.ok(await waitFor(() => countOf(game, 'pt') >= 1, 4000), 'and the general special attack');
    assert.match(await huntLog(page), /依怪指令 測試怪 用第 1 行：開打 fs；特攻 -/);
  } finally {
    page.close();
  }
});

// 打全體時依怪指定指令用這間第一隻要打的怪那一行（開打指令不接順位）
ui('fight all: mob commands use the line of the first monster to fight in the room, and the opener goes without a position', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...ALL_SETTINGS, mobCommands: '測試怪 = 開打 fs' };
    const game = world(page, { at: 'a', looks: { c: { lines: [MOB_LINE] } }, script: command => {
      if (command === 'fs') { say(page, '測試怪死了。'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'fs') >= 1, 4000), game.log.join('|'));
    assert.equal(countOf(game, 'fss'), 0);
  } finally {
    page.close();
  }
});

const fights = game => game.log.filter(command => /^fight /.test(command)).length;

ui('status rules: a line without 戰鬥中 is sent between two monsters of the same room, and the next monster waits until the status is gone', async () => {
  const page = await statusPage('正常', { statusRules: '龍涎毒 = ep' });
  try {
    let poisoned = false;
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(2) } }, script: command => {
      if (/^fight /.test(command) && !poisoned) { poisoned = true; setStatus(page, POISONED); }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'ep') === 1, 4000), game.log.join('|'));
    assert.equal(fights(game), 1, 'ep goes out before the second monster');
    await sleep(300);
    assert.equal(fights(game), 1, 'the second monster waits while the status stays');
    setStatus(page, '正常');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), `${huntText(page)} ${game.log.join()}`);
    assert.equal(fights(game), 2);
  } finally {
    page.close();
  }
});

ui('status rules: with a surrender command a 戰鬥中 line first surrenders (sent again while busy), sends its command only after 我投降, then looks again and fights the same monster', async () => {
  const page = await statusPage('正常', { statusRules: '龍涎毒 = 戰鬥中 ep', surrenderCommand: 'sr', specialCommand: 'sp', specialIntervalSec: 1 });
  try {
    let poisoned = false;
    let surrenders = 0;
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: (command, { say: tell }) => {
      if (/^fight /.test(command) && !poisoned) { poisoned = true; setStatus(page, POISONED); tell(ENGAGE_LINE); return true; }
      if (command === 'sr') { surrenders += 1; tell(surrenders === 1 ? '你正忙著，沒空投降' : '你說道：「不打了，不打了，我投降....。」'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'ep') === 1, 6000), game.log.join('|'));
    assert.equal(countOf(game, 'sr'), 2, 'sr again after 沒空投降, then stops');
    assert.ok(game.log.lastIndexOf('sr') < game.log.indexOf('ep'), 'ep only after the surrender went through');
    const sent = game.log.length;
    await sleep(300);
    assert.deepEqual(game.log.slice(sent).filter(command => command !== 'ep'), [], 'no special, look or fight while the status stays');
    setStatus(page, '正常');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), `${huntText(page)} ${game.log.join()}`);
    assert.equal(fights(game), 2, 'the same monster is fought again after the cure');
    assert.match(await huntLog(page), /投降 投降成功，接著送狀態指令/);
  } finally {
    page.close();
  }
});

ui('status rules: without a surrender command a 戰鬥中 line still sends its command mid-fight (no surrender)', async () => {
  const page = await statusPage('正常', { statusRules: '龍涎毒 = 戰鬥中 ep' });
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: (command, { say: tell }) => {
      if (/^fight /.test(command)) { setStatus(page, POISONED); tell(ENGAGE_LINE); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'ep') === 1, 4000), game.log.join('|'));
    assert.equal(countOf(game, 'sr'), 0);
  } finally {
    page.close();
  }
});

ui('status rules: when the fight ends on its own while the surrender is still pending, the surrender stops and the command goes out', async () => {
  const page = await statusPage('正常', { statusRules: '龍涎毒 = 戰鬥中 ep', surrenderCommand: 'sr' });
  try {
    let poisoned = false;
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: (command, { say: tell }) => {
      if (/^fight /.test(command) && !poisoned) { poisoned = true; setStatus(page, POISONED); tell(ENGAGE_LINE); return true; }
      if (command === 'sr') { tell('你正忙著，沒空投降'); tell('測試怪死了。'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'ep') === 1, 6000), game.log.join('|'));
    assert.equal(countOf(game, 'sr'), 1, 'no more sr once the monster is dead');
    assert.doesNotMatch(await huntLog(page), /投降失敗/);
  } finally {
    page.close();
  }
});

ui('status rules: a status that shows while the hunt rests between two monsters of the same room is sent during the rest, not after it', async () => {
  const page = await statusPage('正常', { statusRules: '龍涎毒 = ep', healMode: 'rest', restBelow: 50, restResume: 80 });
  try {
    let poisoned = false;
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(2) } }, script: command => {
      if (/^fight /.test(command) && !poisoned) { poisoned = true; setKee(page, 30); setTimeout(() => setStatus(page, POISONED), 100); }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'ep') === 1, 4000), game.log.join('|'));
    assert.equal(fights(game), 1, 'still resting: the cure goes out during the rest');
    setStatus(page, '正常');
    setKee(page, 100);
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), `${huntText(page)} ${game.log.join()}`);
    assert.equal(fights(game), 2);
  } finally {
    page.close();
  }
});

ui('status rules: 忙碌>N 戰鬥中 is sent while the character is busy (no surrender first), only once the number is above N, and the fight goes on once it drops', async () => {
  const page = await statusPage('正常', { statusRules: '忙碌>5 = 戰鬥中 esc', surrenderCommand: 'sr', fightTimeoutSec: 5, specialCommand: 'sp', specialIntervalSec: 1 });
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: (command, { say: tell }) => {
      if (/^fight /.test(command)) { setStatus(page, '忙碌:3'); tell(ENGAGE_LINE); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, FIGHT) === 1, 4000), game.log.join('|'));
    await sleep(300);
    assert.equal(countOf(game, 'esc'), 0, '忙碌 3 is not above 5');
    setStatus(page, '忙碌:8');
    assert.ok(await waitFor(() => countOf(game, 'esc') === 1, 4000), game.log.join('|'));
    assert.equal(countOf(game, 'sr'), 0, 'no surrender for a busy line');
    assert.match(await huntLog(page), /狀態 忙碌>5，送 esc（第 1 次）/);
    setStatus(page, '忙碌:2');
    assert.ok(await waitFor(async () => /狀態解除/.test(await huntLog(page)), 4000), 'the hold ends once the number is not above 5');
    setStatus(page, '正常');
    say(page, '測試怪死了。');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 8000), `${huntText(page)} ${game.log.join()}`);
    assert.equal(countOf(game, FIGHT), 1);
  } finally {
    page.close();
  }
});

// 撿屍時機選「每隻打死就撿」：每隻死了馬上撿，撿完才打下一隻（整間打完才撿是預設）
ui('loot timing each: every corpse is looted as soon as that monster dies, before the next one is opened', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, lootTiming: 'each' };
    const lines = mobsLines(3);
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: knockScript(lines) });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    const sent = game.log.filter(item => /^(fight|kill|gc)/.test(item));
    assert.equal(countOf(game, 'gc'), 3, sent.join(','));
    assert.deepEqual(sent.slice(0, 4), ['fight 1', 'kill 1', 'gc', 'fight 1'], sent.join(','));
  } finally {
    page.close();
  }
});

// 每隻打死後送的指令：整間打完才撿屍時，每隻死了先送它，下一隻才開打；撿屍最後照屍體數送
ui('per-kill command: sent once after each monster dies, before the next fight, while the corpses are still looted at the end', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, perKillCommand: 'exercise double' };
    const lines = mobsLines(3);
    const knock = knockScript(lines);
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: (command, ctx) => {
      if (command === 'exercise double') { ctx.say('你坐下來運氣用功。'); return true; }
      return knock(command, ctx);
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 10000), huntText(page));
    const sent = game.log.filter(item => /^(fight|kill|gc|exercise)/.test(item));
    assert.equal(countOf(game, 'exercise double'), 3, sent.join(','));
    assert.deepEqual(sent.slice(0, 4), ['fight 1', 'kill 1', 'exercise double', 'fight 1'], sent.join(','));
    assert.equal(countOf(game, 'gc'), 3, sent.join(','));
    assert.ok(game.log.indexOf('gc') > game.log.lastIndexOf('exercise double'), 'looting at the end');
  } finally {
    page.close();
  }
});

// 每隻打死後送的指令引發觸發規則（例如回內力後氣掉、觸發等一下吃藥）：等觸發送完才開打下一隻
ui('per-kill command: the next monster is opened only after the trigger it set off has sent its commands', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, perKillCommand: 'exercise double' };
    const lines = mobsLines(2);
    const knock = knockScript(lines);
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: (command, ctx) => {
      if (command === 'exercise double') { ctx.say('你坐下來運氣用功。'); return true; }
      if (command === 'drink tea') { ctx.say('你喝了一口茶。'); return true; }
      return knock(command, ctx);
    } });
    await page.ask({ type: 'START_TRIGGER', group: 'combat', config: { rules: [{ kind: 'keyword', enabled: true, pattern: '運氣用功', commands: ['@等待 2', 'drink tea'], cooldown: 0 }], delayMax: 0, requireNormal: false } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => /巡完了/.test(huntText(page)), 15000), huntText(page));
    const sent = game.log.filter(item => /^(fight|kill|exercise|drink)/.test(item));
    assert.deepEqual(sent.slice(0, 5), ['fight 1', 'kill 1', 'exercise double', 'drink tea', 'fight 1'], sent.join(','));
  } finally {
    page.close();
  }
});

// 連開（依怪指定指令那一行寫「連開」）：同一間要打的都是連開的怪時，開打一隻、定到（「被你攻了個措手不及」）或連擊放出來（冷卻條重新跑）就開下一隻，
// 全部開完等都昏了才一隻一隻補刀；沒寫連開照舊一隻打到昏再打下一隻
const STUN = '結果他被你攻了個措手不及！(75.51%)';
const chainPage = async (mobCommands, extra = {}) => {
  const page = await boot({ scale: SCALE });
  page.store.mapMonsters = mobsAt('c');
  page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 60, mobCommands, ...extra };
  return page;
};

ui('chain open: a stun on the first opens the second, then the third; no finishing kill until all are down', async () => {
  const page = await chainPage('測試怪 = 開打 fs；連開');
  try {
    const looks = { c: { lines: mobsLines(3) } };
    const game = world(page, { at: 'a', looks, script: command => {
      if (command === 'fs 1' || command === 'fs 2') { say(page, '你使出白蓮鞭法「封蓮訣」，連遞數個虛招企圖擾亂測試怪的攻勢，'); say(page, STUN); return true; }
      if (command === 'fs 3') { say(page, '你對著測試怪說道：領教高招！'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'fs 3') === 1, 6000), game.log.join('|'));
    assert.equal(countOf(game, 'fs 2'), 1);
    assert.equal(game.log.filter(command => /^kill/.test(command)).length, 0, 'no finishing kill while they are still up');
    assert.match(await huntLog(page), /連開 定到，開下一隻/);
    looks.c.lines = [KNOCKED_LINE, KNOCKED_LINE, KNOCKED_LINE];
    say(page, '測試怪腳下一個不穩，跌在地上一動也不動了。');
    assert.ok(await waitFor(() => game.log.some(command => /^kill \d/.test(command)), 8000), `finishing starts once all are down: ${game.log.join('|')}`);
    assert.ok(game.log.indexOf('fs 3') < game.log.findIndex(command => /^kill \d/.test(command)));
  } finally {
    page.close();
  }
});

ui('chain open: the monster stunning you (你被他攻了…) does not open the next one', async () => {
  const page = await chainPage('測試怪 = 開打 fs；連開');
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(2) } }, script: command => {
      if (command === 'fs 1') { say(page, '測試怪使出白蓮鞭法「封蓮訣」，連遞數個虛招企圖擾亂你的攻勢，'); say(page, '結果你被他攻了個措手不及！(20.77%)'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'fs 1') === 1, 4000), game.log.join('|'));
    await sleep(1500);
    assert.equal(countOf(game, 'fs 2'), 0, game.log.join('|'));
  } finally {
    page.close();
  }
});

ui('chain open: the combo firing (the #perform bar starts after it was stopped) opens the next one; a bar already running does not', async () => {
  const page = await chainPage('測試怪 = 開打 fs；連開', { specialIntervalSec: 1 });
  try {
    const bar = performBar(page);
    bar.running = true;
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(2) } }, script: command => {
      if (command === 'fs 1') { say(page, '你對著測試怪說道：領教高招！'); return true; }
      if (command === 'pt') { bar.running = true; return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'fs 1') === 1, 4000), game.log.join('|'));
    await sleep(800);
    assert.equal(countOf(game, 'fs 2'), 0, 'the bar was already running when fs 1 went out');
    bar.running = false;
    assert.ok(await waitFor(() => countOf(game, 'pt') >= 1, 4000), `the special goes out once the bar stops: ${game.log.join('|')}`);
    assert.ok(await waitFor(() => countOf(game, 'fs 2') === 1, 3000), `the bar starting again opens the next one: ${game.log.join('|')}`);
    assert.match(await huntLog(page), /連開 連擊放出來，開下一隻/);
  } finally {
    page.close();
  }
});

// 連開後面寫了關鍵字：只認關鍵字開下一隻，原本的定到句子與冷卻條都不算
ui('chain open with keywords: the keyword opens the next one; the default stun line does not', async () => {
  const page = await chainPage('測試怪 = 開打 fs；連開 定住了');
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(2) } }, script: command => {
      if (command === 'fs 1') { say(page, STUN); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'fs 1') === 1, 4000), game.log.join('|'));
    await sleep(1500);
    assert.equal(countOf(game, 'fs 2'), 0, `the default stun line is not the keyword: ${game.log.join('|')}`);
    say(page, '測試怪全身一僵，定住了！');
    assert.ok(await waitFor(() => countOf(game, 'fs 2') === 1, 3000), `the keyword opens the next one: ${game.log.join('|')}`);
    assert.match(await huntLog(page), /連開 看到「定住了」，開下一隻/);
  } finally {
    page.close();
  }
});

ui('chain open with keywords: the combo firing (#perform bar restarts) does not open the next one', async () => {
  const page = await chainPage('測試怪 = 開打 fs；連開 定住了', { specialIntervalSec: 1 });
  try {
    const bar = performBar(page);
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(2) } }, script: command => {
      if (command === 'fs 1') { say(page, '你對著測試怪說道：領教高招！'); return true; }
      if (command === 'pt') { bar.running = true; return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'pt') >= 1, 5000), game.log.join('|'));
    await sleep(1500);
    assert.equal(countOf(game, 'fs 2'), 0, game.log.join('|'));
  } finally {
    page.close();
  }
});

// 連開＋每隻怪只放一次特攻：每開一隻只放一次，開下一隻再放一次；全部開完等它們昏倒時不再放
ui('chain open + special once: one special per opened monster, none while waiting for them all to go down', async () => {
  const page = await chainPage('測試怪 = 開打 fs；連開 定住了', { specialIntervalSec: 1, specialOnce: 'on', fightTimeoutSec: 600 });
  try {
    const lines = mobsLines(2);
    const game = world(page, { at: 'a', looks: { c: { lines } }, script: command => {
      if (command === 'fs 1' || command === 'fs 2') { say(page, '你對著測試怪說道：領教高招！'); return true; }
      if (command === 'pt') { say(page, '你使出飛燕十八擊！'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'pt') >= 1, 5000), game.log.join('|'));
    await sleep(2500);
    assert.equal(countOf(game, 'pt'), 1, `only one special for the first monster: ${game.log.join('|')}`);
    say(page, '測試怪全身一僵，定住了！');
    assert.ok(await waitFor(() => countOf(game, 'fs 2') === 1, 3000), game.log.join('|'));
    assert.ok(await waitFor(() => countOf(game, 'pt') === 2, 5000), `one more special for the second monster: ${game.log.join('|')}`);
    await sleep(3500);
    assert.equal(countOf(game, 'pt'), 2, `no more specials while waiting for them to go down: ${game.log.join('|')}`);
  } finally {
    page.close();
  }
});

ui('chain open: plain 連開 with a success keyword opens the next one on that keyword, not on the default stun line', async () => {
  const page = await chainPage('測試怪 = 開打 fs；成功 定住了；連開');
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(2) } }, script: command => {
      if (command === 'fs 1') { say(page, STUN); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'fs 1') === 1, 4000), game.log.join('|'));
    await sleep(1500);
    assert.equal(countOf(game, 'fs 2'), 0, game.log.join('|'));
    say(page, '測試怪全身一僵，定住了！');
    assert.ok(await waitFor(() => countOf(game, 'fs 2') === 1, 3000), game.log.join('|'));
  } finally {
    page.close();
  }
});

ui('chain open: without 連開 a stun does not open the next monster (one at a time as before)', async () => {
  const page = await chainPage('測試怪 = 開打 fs');
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(2) } }, script: command => {
      if (command === 'fs 1') { say(page, STUN); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'fs 1') === 1, 4000), game.log.join('|'));
    await sleep(1500);
    assert.equal(countOf(game, 'fs 2'), 0);
    assert.doesNotMatch(await huntLog(page), /連開/);
  } finally {
    page.close();
  }
});

ui('chain open: when a chained opener hits nothing (你想攻擊誰) the chain stops, the room is looked at again and fought normally, no endless wait', async () => {
  const page = await chainPage('測試怪 = 開打 fs；連開');
  try {
    const looks = { c: { lines: mobsLines(2) } };
    let looksAfter = 0;
    const game = world(page, { at: 'a', looks, script: command => {
      if (command === 'fs 1') { say(page, STUN); return true; }
      if (command === 'fs 2') { say(page, '你想攻擊誰？'); looks.c.lines = mobsLines(1); return true; }
      if (command === 'l' && game.log.includes('fs 2')) looksAfter += 1;
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'fs 2') === 1, 6000), game.log.join('|'));
    assert.ok(await waitFor(() => looksAfter >= 1, 4000), `it looks again after the miss: ${game.log.join('|')}`);
    assert.match(await huntLog(page), /連開 順位沒有東西/);
  } finally {
    page.close();
  }
});

ui('chain open: after a stun the bar of that same combo starting late does not open the third monster at once', async () => {
  const page = await chainPage('測試怪 = 開打 fs；連開');
  try {
    const bar = performBar(page);
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(3) } }, script: command => {
      if (command === 'fs 1') { say(page, STUN); setTimeout(() => { bar.running = true; }, 150); return true; }
      if (command === 'fs 2') { say(page, '你對著測試怪說道：領教高招！'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'fs 2') === 1, 6000), game.log.join('|'));
    await sleep(1200);
    assert.equal(countOf(game, "fs 3"), 0, game.log.join("|") + await huntLog(page));
  } finally {
    page.close();
  }
});

// 投降、解毒之後被定住的怪標 <忙碌中>，但已經沒在打你：特攻回「只能在戰鬥中使用」就不再當成被圍攻，改開打牠（使用者貼的真實輸出）
ui('siege: a <忙碌中> monster that is not fighting you (the special says 只能在戰鬥中使用) is fought instead of waited on forever', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, specialCommand: 'pt', specialIntervalSec: 1 };
    const game = world(page, { at: 'a', looks: { c: { lines: ['  ※測試怪(test mob) <忙碌中> [fight][kill]', MOB_LINE] } }, script: command => {
      if (command === 'pt') { say(page, '「飛燕十八擊」只能在戰鬥中使用。'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'pt') >= 1, 6000), game.log.join('|'));
    assert.ok(await waitFor(() => game.log.some(command => /^fight \d/.test(command)), 8000), `it fights instead of waiting: ${game.log.join('|')}`);
  } finally {
    page.close();
  }
});

// 連開開過怪之後（兩次開打之間沒有正在打的那一場）中毒：還是算在戰鬥中，先投降、投降成功才送狀態指令，之後重看房間，不再接著開下一隻
ui('chain open: poison between two chained openers still surrenders first, then cures, and the chain does not go on', async () => {
  const page = await statusPage('正常', { statusRules: '龍涎毒 = 戰鬥中 ep', surrenderCommand: 'sr', specialCommand: 'pt', specialIntervalSec: 60, mobCommands: '測試怪 = 開打 fs；連開' });
  try {
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(3) } }, script: (command, { say: tell }) => {
      if (command === 'fs 1') { setStatus(page, POISONED); tell(STUN); return true; }
      if (command === 'sr') { tell('你說道：「不打了，不打了，我投降....。」'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'ep') === 1, 6000), game.log.join('|'));
    assert.ok(game.log.indexOf('sr') >= 0 && game.log.indexOf('sr') < game.log.indexOf('ep'), `surrender before the cure: ${game.log.join('|')}`);
    assert.ok(game.log.indexOf('fs 2') === -1 || game.log.indexOf('fs 2') > game.log.indexOf('ep'), `no next opener while poisoned: ${game.log.join('|')}`);
  } finally {
    page.close();
  }
});

// 投降解毒後重看房間，看到的還是投降前的 <戰鬥中>（l 在投降前就送出）：特攻回「只能在戰鬥中使用」就重看房間，不等到逾時
ui('siege: right after a surrender, a stale <戰鬥中> look whose special says 只能在戰鬥中使用 is looked at again at once', async () => {
  const page = await statusPage('正常', { statusRules: '龍涎毒 = 戰鬥中 ep', surrenderCommand: 'sr', specialCommand: 'pt', specialIntervalSec: 1, fightTimeoutSec: 60 });
  try {
    let stale = 0;
    const lines = { c: { lines: mobsLines(1) } };
    const game = world(page, { at: 'a', looks: lines, script: (command, { say: tell }) => {
      if (/^fight /.test(command) && !stale) { setStatus(page, POISONED); tell(ENGAGE_LINE); return true; }
      if (command === 'sr') { stale = 1; lines.c.lines = ['  ※測試怪(test mob) <戰鬥中> [fight][kill]']; tell('你說道：「不打了，不打了，我投降....。」'); return true; }
      if (command === 'ep') { setStatus(page, '正常'); return true; }
      if (command === 'pt' && stale) { stale = 2; lines.c.lines = ['  ※測試怪(test mob) <忙碌中> [fight][kill]']; tell('「飛燕十八擊」只能在戰鬥中使用。'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => stale === 2, 8000), game.log.join('|'));
    const at = game.log.length;
    assert.ok(await waitFor(() => game.log.slice(at).some(command => /^fight \d/.test(command)), 2000), `fights again soon after the refused special: ${game.log.join('|')}`);
  } finally {
    page.close();
  }
});

// 巡怪以為沒在打（兩場之間）就送了解毒，遊戲回「戰鬥中運功驅毒？找死嗎？」：其實還在打，改成先投降、投降成功再送一次
ui('status rules: a cure refused with 戰鬥中…找死嗎 surrenders first, then sends the cure again', async () => {
  const page = await statusPage(POISONED, { statusRules: '龍涎毒 = 戰鬥中 ep', surrenderCommand: 'sr' });
  try {
    let refused = 0;
    const game = world(page, { at: 'a', looks: { c: { lines: mobsLines(1) } }, script: (command, { say: tell }) => {
      if (command === 'ep' && !refused) { refused = 1; tell('戰鬥中運功驅毒？找死嗎？'); return true; }
      if (command === 'sr') { tell('你說道：「不打了，不打了，我投降....。」'); return true; }
      if (command === 'ep') { setStatus(page, '正常'); return true; }
      return false;
    } });
    await pick(page, MOB);
    click(page, '.hstart');
    assert.ok(await waitFor(() => countOf(game, 'ep') === 2, 6000), game.log.join('|'));
    const sr = game.log.indexOf('sr');
    assert.ok(sr > game.log.indexOf('ep') && sr < game.log.lastIndexOf('ep'), `surrender between the refused cure and the retry: ${game.log.join('|')}`);
  } finally {
    page.close();
  }
});

// 補刀認「在打你」：戰鬥訊息同一句有「你」和怪名（map-hunt.js 的 watchMobs）。正反兩邊的邊界
ui('finish: a titled monster fighting you is recognised by its short name in a combat line and finished once knocked out', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsIn(TITLED, 'c');
    page.store.mapHuntSettings = { ...REQUIRED, finishKnockedOut: 'on' };
    const room = { lines: [TITLED_FIGHTING] };
    let looks = 0;
    const script = command => {
      if (command === 'l' && (looks += 1) === 2) { say(page, '「下等」狗腿幫眾撲上來張嘴往你的胸口狠狠地一咬！'); room.lines = [TITLED_KNOCKED]; }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: room }, script });
    await pick(page, TITLED);
    click(page, '.hstart');
    assert.ok(await waitFor(() => game.log.includes('kill 1'), 6000), game.log.join(' | '));
  } finally {
    page.close();
  }
});

ui('finish: someone talking about you and the monster is not a fight with you, so a monster someone else knocked out is not finished', async () => {
  const page = await boot({ scale: SCALE });
  try {
    page.store.mapMonsters = mobsAt('c');
    page.store.mapHuntSettings = { ...REQUIRED, finishKnockedOut: 'on' };
    const room = { lines: [MOB_FIGHTING] };
    let looks = 0;
    const script = command => {
      if (command === 'l' && (looks += 1) === 2) {
        say(page, '愁雲說道：你別搶我的測試怪喔');
        say(page, '【閒聊】愁雲：你們誰在打測試怪');
        room.lines = [KNOCKED_LINE, PERSON('billweix', '愁雲')];
      }
      return false;
    };
    const game = world(page, { at: 'a', looks: { c: room }, fingers: { billweix: NOT_FOUND }, script });
    await pick(page, MOB);
    click(page, '.hstart');
    await waitFor(() => /巡完了|略過/.test(huntText(page)), 6000);
    await sleep(300);
    assert.equal(game.log.some(command => /^(k|kill) /.test(command)), false, game.log.join(' | '));
  } finally {
    page.close();
  }
});
