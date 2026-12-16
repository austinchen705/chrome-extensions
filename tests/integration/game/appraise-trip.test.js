// 去鑑定（票 01）：面板「鑑定」按鈕 → 讀背包數無名物品 → 走衰老頭 → 逐件 treasure → 走回 waiter。
// 整個 content script 在 jsdom 裡跑；假遊戲照使用者貼的真實字樣回應指令，可設定拒絕、沒回應。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ui, boot, sleep, waitFor } = require('../../helpers/game-page');
const { roundPage, world, pick, MOB, mobsAt, panelRoot, huntText, click, alerts, hunting } = require('../../helpers/map-hunt-world');

const SCALE = 20;
const TRIP = 'run e 5n 2o sw t su 3w t 3n 2w';
const PUSH = 'push 牆壁';
const BACK = 'run o 2e 3s o 3e nd o ne 2t 5s w';
const TREASURE = 'treasure unknown object';
const BARLEY = 'give oldman barley';
const BARLEY_TRIP = 'run e 5n 2o sw 2w t w 2n nd ne nd e t e s w n';
const BARLEY_BACK = 'run s e n w o w su sw su 2s e o 2e ne 2t 5s w';
const BUY = 'buy 6';
const IDENTIFY_TRIP = 'run e 5n 2o se t 2e nd 3n t 6s e 2n';
const IDENTIFY_PUSH = 'push 櫃子';
const IDENTIFY_ALL = 'identify all';
const IDENTIFY_BACK = 'run w 5n o 3s su 2w o nw 2t 5s w';
const IDENTIFY_SAMPLE = fs.readFileSync(path.join(__dirname, '..', '..', 'fixtures', 'equipment', 'identify-sample.txt'), 'utf8');
const escapeHtml = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const PRIZES = ['奶茶兔吊飾', '黃銅鑄模', '惡龍筋', '照妖鏡', '海龍皮'];

// 假的小地圖：#map_anchor 蓋住的那一格就是目前的房間（和巡怪測試的 world 同一套寫法）
const mapDom = (page, game) => {
  const doc = page.w.document;
  doc.body.insertAdjacentHTML('beforeend', `<div id="map_table"><span id="map_header">地圖 (<span data-default-grid="□">測試區</span>)</span><div id="map_wrapper"><div id="m-t">${['a', 'oldman', 'b'].map(id => `<a class="H7" id="m-t-${id}">□</a>`).join('─')}</div></div><div id="map_anchor"></div></div>`);
  const rect = (left, top) => ({ left, top, width: 20, height: 20, right: left + 20, bottom: top + 20 });
  doc.getElementById('map_anchor').getBoundingClientRect = () => rect(100, 100);
  doc.querySelectorAll('#map_wrapper a[id]').forEach(node => {
    node.getBoundingClientRect = () => (node.id === `m-t-${game.at}` ? rect(100, 100) : rect(-1000, -1000));
  });
};

// equip＝背包裡幾件無名裝備；barley＝背包有沒有糌粑（預設有）；wrongInn＝去客棧的路上沒印房名；noBuy＝buy 6 沒回應；noIdentify＝identify all 沒印鑑定結果
// 假遊戲：count 件無名物品；needBarley＝第一次要先給糌粑；alwaysRefuse＝給了糌粑還是拒絕；silentTreasure／silentBarley＝不回應（silentTreasure 給文字就回那一行，但不是鑑定結果）；
// returnTo＝回程之後人在哪；replyMs＝回應延遲（用來確認不會在回應之前就送下一件）
function fakeGame(page, { count = 2, needBarley = false, alwaysRefuse = false, silentTreasure = false, silentBarley = false, returnTo = 'a', replyMs = 0, map = false, equip = 0, barley = true, wrongInn = false, noBuy = false, noIdentify = false } = {}) {
  const game = { at: 'a', log: [], left: count, given: 0, gave: false, waiting: false, overlap: false, bought: false, identifyReturn: returnTo };
  if (map) mapDom(page, game);
  const say = text => page.output(`<span>${text}\n</span>`);
  const later = fn => (replyMs ? setTimeout(fn, replyMs) : fn());
  page.w.document.getElementById('f').addEventListener('submit', () => {
    const command = page.w.document.getElementById('input').value;
    game.log.push(command);
    if (command === 'i') {
      say(`你身上帶著下列這些東西( 載重 23% ):\n    普洱茶(puer tea)${equip ? `\n    ${equip === 1 ? '' : '二件'}無名手套(unknown hands)\n    ˇ無名項鍊(unknown neck) [view][remove]\n    二株不知名藥草(unknown herb)` : ''}${barley ? '\n    六份糌粑(roasted barley)' : ''}${game.left ? `\n    ${game.left}件奇形怪狀的物品(unknown object)`.replace(/^(\n    )(\d+)/, (_, head, n) => `${head}${['', '一', '二', '三', '四', '五'][n]}`) : ''}`);
    } else if (command === TRIP) {
      game.at = 'oldman';
      say('你走到衰老頭旁邊。');
    } else if (command === BARLEY_TRIP) {
      game.at = 'inn';
      say(wrongInn ? '你走到一間空屋。' : '龍門客棧 - \n你走到龍門客棧。');
    } else if (command === BUY) {
      if (noBuy) return;
      game.bought = true;
      say('你買下一份糌粑(roasted barley)。');
    } else if (command === BARLEY_BACK || command === IDENTIFY_BACK) {
      game.at = returnTo;
      say('你回到了 waiter。');
    } else if (command === IDENTIFY_TRIP) {
      game.at = 'identifier';
    } else if (command === IDENTIFY_PUSH) {
      say('你推了推櫃子。');
    } else if (command === IDENTIFY_ALL) {
      say(escapeHtml(noIdentify ? '馬鑑定師說道：您身上沒有無名物。' : IDENTIFY_SAMPLE));
    } else if (command === PUSH) {
      say('你推了推牆壁。');
    } else if (command === BACK) {
      game.at = returnTo;
      say('你回到了 waiter。');
    } else if (command === TREASURE) {
      if (game.waiting) game.overlap = true;
      if (silentTreasure) { if (typeof silentTreasure === 'string') say(silentTreasure); return; }
      game.waiting = true;
      later(() => {
        game.waiting = false;
        say('你拿著特殊物品給衰老頭看了一下...');
        if (alwaysRefuse || (needBarley && !game.gave)) { say('衰老頭說道：給我看這個幹嘛...'); return; }
        game.left -= 1;
        say(`衰老頭給你一${['隻', '個', '條', '面', '張'][game.given % 5]}${PRIZES[game.given % PRIZES.length]}。`);
        game.given += 1;
      });
    } else if (command === BARLEY) {
      if (silentBarley) return;
      game.gave = true;
      say('你拿出糌粑(roasted barley)給衰老頭。');
    }
  });
  return game;
}

const appraisePage = async (options, initialStore = {}) => {
  const page = await boot({ scale: SCALE, initialStore: { zapFeatures: { hunt: true }, ...initialStore } });
  return { page, game: fakeGame(page, options) };
};
const press = page => click(page, '.happ');
const happ = page => panelRoot(page).querySelector('.happ');
const text = page => huntText(page);
const sentCount = (game, command) => game.log.filter(item => item === command).length;

ui('appraise: with no unknown object in the bag it says so and sends no move command', async () => {
  const { page, game } = await appraisePage({ count: 0 });
  try {
    press(page);
    assert.ok(await waitFor(() => /沒有要鑑定的/.test(text(page))), text(page));
    await sleep(100);
    assert.deepEqual(game.log, ['i']);
    assert.equal(alerts(page).length, 0);
  } finally { page.close(); }
});

ui('appraise: one treasure per item, each after the reply to the previous one, then the way back; the summary names what came out', async () => {
  const { page, game } = await appraisePage({ count: 2, replyMs: 60, map: true });
  try {
    press(page);
    assert.ok(await waitFor(() => /鑑定了 2 件/.test(text(page)), 4000), text(page));
    assert.deepEqual(game.log, ['i', TRIP, PUSH, TREASURE, TREASURE, BACK]);
    assert.equal(game.overlap, false, 'the second treasure waited for the first reply');
    assert.match(text(page), /奶茶兔吊飾、黃銅鑄模/);
    assert.equal(game.at, 'a');
    assert.equal(alerts(page).length, 0);
    assert.equal(happ(page).disabled, false, 'the button is back');
  } finally { page.close(); }
});

ui('appraise: the panel shows the step, e.g. which item it is on', async () => {
  const { page } = await appraisePage({ count: 2, silentTreasure: true });
  try {
    press(page);
    assert.ok(await waitFor(() => /去鑑定：鑑定第 1／2 件/.test(text(page)), 3000), text(page));
    assert.equal(happ(page).disabled, true, 'not pressable while it runs');
  } finally { page.close(); }
});

ui('appraise: refused once, so it gives the barley (waits for the reply to it) and appraises the same item again', async () => {
  const { page, game } = await appraisePage({ count: 1, needBarley: true });
  try {
    press(page);
    assert.ok(await waitFor(() => /鑑定了 1 件/.test(text(page)), 4000), text(page));
    assert.deepEqual(game.log, ['i', TRIP, PUSH, TREASURE, BARLEY, TREASURE, BACK]);
  } finally { page.close(); }
});

ui('appraise: the barley is given once per trip, not once per refusal', async () => {
  const { page, game } = await appraisePage({ count: 3, needBarley: true });
  try {
    press(page);
    assert.ok(await waitFor(() => /鑑定了 3 件/.test(text(page)), 4000), text(page));
    assert.equal(sentCount(game, BARLEY), 1);
    assert.equal(sentCount(game, TREASURE), 4);
  } finally { page.close(); }
});

ui('appraise: still refused after the barley, so it stops with an error alert and does not walk back', async () => {
  const { page, game } = await appraisePage({ count: 2, alwaysRefuse: true });
  try {
    press(page);
    assert.ok(await waitFor(() => alerts(page).length === 1, 4000), text(page));
    assert.match(text(page), /給過糌粑，衰老頭仍然不肯鑑定/);
    assert.equal(panelRoot(page).querySelector('.hunt-text').classList.contains('alert'), true, 'error colour');
    assert.deepEqual(game.log, ['i', TRIP, PUSH, TREASURE, BARLEY, TREASURE]);
    await sleep(200);
    assert.equal(sentCount(game, BACK), 0);
    assert.equal(happ(page).disabled, false);
  } finally { page.close(); }
});

ui('appraise: no barley reply stops it and says which step', async () => {
  const { page, game } = await appraisePage({ count: 1, needBarley: true, silentBarley: true });
  try {
    press(page);
    assert.ok(await waitFor(() => alerts(page).length === 1, 4000), text(page));
    assert.match(text(page), /給糌粑.*你拿出糌粑/);
    assert.equal(sentCount(game, BACK), 0);
  } finally { page.close(); }
});

ui('appraise: no reply to a treasure times out, alerts, and names the step and the last game line', async () => {
  const { page, game } = await appraisePage({ count: 2, silentTreasure: '你上一個動作還沒有完成。' });
  try {
    press(page);
    assert.ok(await waitFor(() => alerts(page).length === 1, 4000), text(page));
    assert.match(text(page), /鑑定第 1／2 件.*沒有看到衰老頭的回應/);
    assert.match(text(page), /你上一個動作還沒有完成/, 'the first line of the last game output');
    assert.equal(sentCount(game, TREASURE), 1);
    assert.equal(sentCount(game, BACK), 0);
  } finally { page.close(); }
});

ui('appraise: pressing stop in the middle sends nothing more and does not alert', async () => {
  const { page, game } = await appraisePage({ count: 3, silentTreasure: true });
  try {
    press(page);
    assert.ok(await waitFor(() => sentCount(game, TREASURE) === 1, 3000));
    click(page, '.hstop');
    const before = game.log.length;
    await sleep(1200);
    assert.equal(game.log.length, before);
    assert.match(text(page), /已停止/);
    assert.equal(alerts(page).length, 0);
    assert.equal(happ(page).disabled, false);
  } finally { page.close(); }
});

ui('appraise: stop everything (the path captcha, character switch and orphan guard take) also stops it', async () => {
  const { page, game } = await appraisePage({ count: 3, silentTreasure: true });
  try {
    press(page);
    assert.ok(await waitFor(() => sentCount(game, TREASURE) === 1, 3000));
    page.w.document.title = '別人 - 貓的世界';
    assert.ok(await waitFor(() => !/鑑定第/.test(text(page)), 3000), text(page));
    const before = game.log.length;
    await sleep(1200);
    assert.equal(game.log.length, before);
  } finally { page.close(); }
});

ui('appraise: back from the trip in another room than the start stops it with an error', async () => {
  const { page, game } = await appraisePage({ count: 1, map: true, returnTo: 'b' });
  try {
    press(page);
    assert.ok(await waitFor(() => alerts(page).length === 1, 5000), text(page));
    assert.match(text(page), /沒有回到起點/);
    assert.equal(game.at, 'b');
  } finally { page.close(); }
});

ui('appraise: without a readable position the room check is skipped', async () => {
  const { page } = await appraisePage({ count: 1, returnTo: 'b' });
  try {
    press(page);
    assert.ok(await waitFor(() => /鑑定了 1 件/.test(text(page)), 4000), text(page));
    assert.equal(alerts(page).length, 0);
  } finally { page.close(); }
});

ui('appraise: the routes come from the saved settings of the character', async () => {
  const { page, game } = await appraisePage({ count: 1 }, { 'appraiseSettings@小明': { oldmanTrip: 'run n;l', oldmanBack: 'run s' } });
  try {
    press(page);
    assert.ok(await waitFor(() => /鑑定了 1 件|沒有看到/.test(text(page)), 4000), text(page));
    assert.deepEqual(game.log.slice(0, 3), ['i', 'run n', 'l']);
  } finally { page.close(); }
});

ui('appraise: the button cannot be pressed while hunting, and hunting cannot start while it runs', async () => {
  const hunt = await roundPage();
  try {
    world(hunt, { at: 'a' });
    await pick(hunt, MOB);
    click(hunt, '.hstart');
    assert.ok(await waitFor(() => hunting(hunt), 3000));
    assert.equal(happ(hunt).disabled, true);
    press(hunt);
    await sleep(100);
  } finally { hunt.close(); }
  const { page } = await appraisePage({ count: 1, silentTreasure: true });
  try {
    press(page);
    assert.ok(await waitFor(() => /鑑定第 1／1 件/.test(text(page)), 3000));
    for (const selector of ['.hstart', '.hscan', '.hscholar']) assert.equal(panelRoot(page).querySelector(selector).disabled, true, selector);
    assert.equal(panelRoot(page).querySelector('.hstop').disabled, false);
  } finally { page.close(); }
});

ui('appraise: no barley in the bag, so it buys at the inn first (checks the room name, waits for the reply), comes back, then goes to the old man', async () => {
  const { page, game } = await appraisePage({ count: 1, barley: false, map: true });
  try {
    press(page);
    assert.ok(await waitFor(() => /鑑定了 1 件/.test(text(page)), 6000), text(page));
    assert.deepEqual(game.log, ['i', BARLEY_TRIP, BUY, BARLEY_BACK, TRIP, PUSH, TREASURE, BACK]);
    assert.equal(game.at, 'a');
    assert.equal(alerts(page).length, 0);
  } finally { page.close(); }
});

ui('appraise: barley already in the bag, so the inn is not visited', async () => {
  const { page, game } = await appraisePage({ count: 1, barley: true });
  try {
    press(page);
    assert.ok(await waitFor(() => /鑑定了 1 件/.test(text(page)), 4000), text(page));
    assert.equal(sentCount(game, BARLEY_TRIP), 0);
    assert.equal(sentCount(game, BUY), 0);
  } finally { page.close(); }
});

ui('appraise: nothing unknown in the bag, so no barley is bought even without barley', async () => {
  const { page, game } = await appraisePage({ count: 0, barley: false });
  try {
    press(page);
    assert.ok(await waitFor(() => /沒有要鑑定的/.test(text(page)), 3000), text(page));
    await sleep(100);
    assert.deepEqual(game.log, ['i']);
  } finally { page.close(); }
});

ui('appraise: the way to the inn never shows the inn name, so it stops with an alert and never sends buy 6', async () => {
  const { page, game } = await appraisePage({ count: 1, barley: false, wrongInn: true });
  try {
    press(page);
    assert.ok(await waitFor(() => alerts(page).length === 1, 5000), text(page));
    assert.match(text(page), /沒有看到「龍門客棧」/);
    await sleep(200);
    assert.deepEqual(game.log, ['i', BARLEY_TRIP]);
  } finally { page.close(); }
});

ui('appraise: buy 6 gets no 你買下一份糌粑, so it stops with an alert and does not go to the old man', async () => {
  const { page, game } = await appraisePage({ count: 1, barley: false, noBuy: true });
  try {
    press(page);
    assert.ok(await waitFor(() => alerts(page).length === 1, 5000), text(page));
    assert.match(text(page), /買糌粑.*你買下一份糌粑/);
    assert.equal(sentCount(game, TRIP), 0);
    assert.equal(sentCount(game, BARLEY_BACK), 0);
  } finally { page.close(); }
});

ui('appraise: only unknown equipment goes only to the identifier, keeps the output and counts the blocks', async () => {
  const { page, game } = await appraisePage({ count: 0, equip: 2, barley: false, map: true });
  try {
    press(page);
    assert.ok(await waitFor(() => /鑑定出 10 件裝備/.test(text(page)), 6000), text(page));
    assert.deepEqual(game.log, ['i', IDENTIFY_TRIP, IDENTIFY_PUSH, IDENTIFY_ALL, IDENTIFY_BACK]);
    assert.equal(game.at, 'a');
    assert.equal(alerts(page).length, 0);
  } finally { page.close(); }
});

ui('appraise: unknown equipment and unknown objects, so the identifier first, then the old man', async () => {
  const { page, game } = await appraisePage({ count: 1, equip: 1, barley: true });
  try {
    press(page);
    assert.ok(await waitFor(() => /鑑定了 1 件/.test(text(page)), 8000), text(page));
    assert.deepEqual(game.log, ['i', IDENTIFY_TRIP, IDENTIFY_PUSH, IDENTIFY_ALL, IDENTIFY_BACK, TRIP, PUSH, TREASURE, BACK]);
    assert.match(text(page), /鑑定出 10 件裝備；鑑定了 1 件/);
  } finally { page.close(); }
});

ui('appraise: unknown equipment, unknown objects and no barley goes identifier, inn, old man in that order', async () => {
  const { page, game } = await appraisePage({ count: 1, equip: 1, barley: false });
  try {
    press(page);
    assert.ok(await waitFor(() => /鑑定了 1 件/.test(text(page)), 10000), text(page));
    assert.deepEqual(game.log, ['i', IDENTIFY_TRIP, IDENTIFY_PUSH, IDENTIFY_ALL, IDENTIFY_BACK, BARLEY_TRIP, BUY, BARLEY_BACK, TRIP, PUSH, TREASURE, BACK]);
  } finally { page.close(); }
});

ui('appraise: identify all prints no 此物名曰, so it stops with an alert and does not walk back', async () => {
  const { page, game } = await appraisePage({ count: 1, equip: 1, noIdentify: true });
  try {
    press(page);
    assert.ok(await waitFor(() => alerts(page).length === 1, 5000), text(page));
    assert.match(text(page), /沒有看到鑑定結果/);
    await sleep(200);
    assert.equal(sentCount(game, IDENTIFY_BACK), 0);
    assert.equal(sentCount(game, TRIP), 0);
  } finally { page.close(); }
});
