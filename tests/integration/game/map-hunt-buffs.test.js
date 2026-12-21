// 戰前加強技能：使用真正的送出佇列與 stat 回覆，確認戰鬥前補放及戰鬥中取消。
const assert = require('node:assert/strict');
const { ui, waitFor, sleep } = require('../../helpers/game-page');
const { boot, SCALE, REQUIRED, MOB, MOB_LINE, FIGHT, mobsAt, world, pick, click, say, countOf, ATTACK_LINE, MOB_FIGHTING, lookOut } = require('../../helpers/map-hunt-world');

const HEADER = '你目前的特殊狀態如下:\n\n    經驗加成 20% (網頁版)\n';
const POWER = '    天邪心法 : +35 武器強度, -175 攻擊能力 (154 秒)\n';

async function setup(extra = {}, { active = false, stat = null, fail = false, attack = false, queueAttack = false, advanceOnFight = 0, lines = [MOB_LINE] } = {}) {
  const page = await boot({ scale: SCALE });
  let clockOffset = 0;
  if (advanceOnFight) page.w.Date.now = () => Date.now() + clockOffset;
  page.store.mapMonsters = mobsAt('c');
  page.store.mapHuntSettings = { ...REQUIRED, buffRules: '天邪心法 = ep', ...extra };
  let buffed = active;
  let cold = false;
  let stats = 0;
  const game = world(page, { at: 'a', looks: { c: { lines } }, script: (command, { say: tell }) => {
    if (command === FIGHT) clockOffset += advanceOnFight;
    if (command === 'stat') {
      stats += 1;
      if (attack) { lines.fill(MOB_FIGHTING); tell(ATTACK_LINE); }
      tell(typeof stat === 'function' ? stat(stats, buffed) : stat ?? HEADER + (buffed ? POWER : '') + (cold ? '寒冰真氣 : 強化 (60 秒)\n' : ''));
      if (queueAttack && stats === 1) setTimeout(() => { lines.fill(MOB_FIGHTING); say(page, ATTACK_LINE); }, 60);
      return true;
    }
    if (command === 'ep') {
      if (!fail) buffed = true;
      tell(fail ? '你現在無法運功。' : '你微一凝神，運起天邪神功，全身骨節發出一陣爆豆般的聲響！');
      return true;
    }
    if (command === 'ec') { cold = true; tell('你運起寒冰真氣。'); return true; }
    return false;
  } });
  await pick(page, MOB);
  click(page, '.hstart');
  return { page, game };
}

for (const mode of ['full', 'assist']) {
  ui(`buffs: ${mode} reads stat, casts the missing buff, confirms it and then opens the fight`, async () => {
    const { page, game } = await setup({ fightMode: mode });
    try {
      assert.ok(await waitFor(() => countOf(game, FIGHT) === 1, 6000), game.log.join(','));
      assert.deepEqual(game.log.slice(3, 7), ['stat', 'ep', 'stat', FIGHT]);
    } finally { page.close(); }
  });
}

ui('buffs: the supplied 154-second status skips ep', async () => {
  const { page, game } = await setup({}, { active: true });
  try {
    assert.ok(await waitFor(() => countOf(game, FIGHT) === 1, 6000));
    assert.equal(countOf(game, 'ep'), 0);
    assert.equal(countOf(game, 'stat'), 1);
  } finally { page.close(); }
});

ui('buffs: a configurable remaining-time threshold refreshes a short-lived buff', async () => {
  const { page, game } = await setup({ buffRefreshSec: 10 }, { stat: HEADER + POWER.replace('154', '5') });
  try {
    assert.ok(await waitFor(() => countOf(game, FIGHT) === 1, 6000));
    assert.equal(countOf(game, 'ep'), 1);
  } finally { page.close(); }
});

ui('buffs: multiple missing skills are cast and confirmed one at a time before fighting', async () => {
  const { page, game } = await setup({ buffRules: '天邪心法 = ep\n寒冰真氣 = ec' });
  try {
    assert.ok(await waitFor(() => countOf(game, FIGHT) === 1, 6000), game.log.join(','));
    assert.deepEqual(game.log.slice(3, 9), ['stat', 'ep', 'stat', 'ec', 'stat', FIGHT]);
  } finally { page.close(); }
});

ui('buffs: a zero-second line still present is kept when the setting says to wait for disappearance', async () => {
  const { page, game } = await setup({}, { stat: HEADER + POWER.replace('154', '0') });
  try {
    assert.ok(await waitFor(() => countOf(game, FIGHT) === 1, 6000));
    assert.equal(countOf(game, 'ep'), 0);
  } finally { page.close(); }
});

for (const options of [{ fail: true }, { stat: '讀不到狀態。' }, { attack: true }, { queueAttack: true }]) {
  ui(`buffs: safely handles ${JSON.stringify(options)}`, async () => {
    const { page, game } = await setup({ commandGapMinMs: 2000, commandGapMaxMs: 2000 }, options);
    try {
      assert.ok(await waitFor(() => countOf(game, 'stat') >= 1, 6000));
      if (options.fail || options.stat) {
        assert.ok(await waitFor(() => countOf(game, FIGHT) === 1, 6000), game.log.join(','));
        assert.equal(countOf(game, 'ep'), options.fail ? 1 : 0);
      } else {
        await sleep(500);
        assert.equal(countOf(game, 'ep'), 0, game.log.join(','));
      }
    } finally { page.close(); }
  });
}

ui('buffs: a room already in combat never casts the pre-fight skill', async () => {
  const { page, game } = await setup({}, { lines: [MOB_FIGHTING] });
  try {
    await sleep(500);
    assert.equal(countOf(game, 'ep'), 0);
    assert.equal(countOf(game, 'stat'), 0);
  } finally { page.close(); }
});

ui('buffs: expiration between two monsters is refreshed before the next fight', async () => {
  const { page, game } = await setup({}, {
    lines: [MOB_LINE, MOB_LINE],
    advanceOnFight: 155000,
    stat: (reads, buffed) => HEADER + (reads === 3 || !buffed ? '' : POWER),
  });
  try {
    assert.ok(await waitFor(() => countOf(game, FIGHT) === 2, 6000), game.log.join(','));
    assert.equal(countOf(game, 'ep'), 2, game.log.join(','));
  } finally { page.close(); }
});

for (const active of [false, true]) {
  ui(`buffs: remembers the duration across fights after ${active ? 'reading an active status' : 'casting a missing skill'}`, async () => {
    const { page, game } = await setup({}, { active, lines: [MOB_LINE, MOB_LINE] });
    try {
      assert.ok(await waitFor(() => countOf(game, FIGHT) === 2, 6000), game.log.join(','));
      assert.equal(countOf(game, 'stat'), active ? 1 : 2, game.log.join(','));
      assert.equal(countOf(game, 'ep'), active ? 0 : 1);
    } finally { page.close(); }
  });
}

ui('buffs: only-send-fight mode also reuses the remaining duration for its next fight', async () => {
  const { page, game } = await setup({ fightMode: 'assist' }, { active: true, lines: [MOB_LINE, MOB_LINE] });
  try {
    assert.ok(await waitFor(() => countOf(game, FIGHT) === 1, 6000));
    lookOut(page, [MOB_LINE]);
    assert.ok(await waitFor(() => countOf(game, FIGHT) === 2, 6000), game.log.join(','));
    assert.equal(countOf(game, 'stat'), 1);
    assert.equal(countOf(game, 'ep'), 0);
  } finally { page.close(); }
});

ui('buffs: statuses without a duration are checked again before the next fight', async () => {
  const { page, game } = await setup({}, { lines: [MOB_LINE, MOB_LINE], stat: HEADER + '天邪心法 : 強化\n' });
  try {
    assert.ok(await waitFor(() => countOf(game, FIGHT) === 2, 6000));
    assert.equal(countOf(game, 'stat'), 2);
    assert.equal(countOf(game, 'ep'), 0);
  } finally { page.close(); }
});

ui('buffs: stopping while stat is read prevents both the skill and the fight', async () => {
  const { page, game } = await setup({ commandGapMinMs: 2000, commandGapMaxMs: 2000 });
  try {
    assert.ok(await waitFor(() => countOf(game, 'stat') === 1, 6000));
    click(page, '.hstop');
    await sleep(500);
    assert.equal(countOf(game, 'ep'), 0);
    assert.equal(countOf(game, FIGHT), 0);
  } finally { page.close(); }
});
