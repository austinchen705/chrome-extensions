// 去鑑定（票 01）：面板「鑑定」按鈕 → 讀背包數無名物品 → 走衰老頭 → 逐件 treasure → 走回 waiter。
// 整個 content script 在 jsdom 裡跑；假遊戲照使用者貼的真實字樣回應指令，可設定拒絕、沒回應。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ui, boot, sleep, waitFor } = require('../../helpers/game-page');
const { roundPage, world, pick, MOB, mobsAt, panelRoot, huntText, click, alerts, hunting } = require('../../helpers/map-hunt-world');

const root = path.join(__dirname, '..', '..', '..', 'catworld-auto-command');
require(path.join(root, 'zap-items.js'));
const ZAP_ITEMS = JSON.parse(fs.readFileSync(path.join(root, 'zap-data.json'), 'utf8')).items;
// 假的 background：ZAP_ITEM 用真正的無名物品資料回
const respond = message => (message.type === 'ZAP_ITEM' ? globalThis.CatworldZapItems.handleMessage(ZAP_ITEMS, message) : {});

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
const ALT_TRIP = 'run 3n';
const ALT_BACK = 'run 3s';
const SELL_TRIP = 'run 2e';
const SELL_BACK = 'run 2w';
const SELL_ALL = [SELL_TRIP, 'sell all', SELL_BACK];
const REPAIR_TRIP = 'run 4n';
const REPAIR_BACK = 'run 4s';
const REPAIR = 'repair all';
const REPAIR_SETTINGS = { 'appraiseSettings@小明': { repairTrip: REPAIR_TRIP, repairCommand: REPAIR, repairBack: REPAIR_BACK } }; // 走到商人、送一次 sell all、走回 waiter
const NUM = ['', '一', '二', '三', '四', '五'];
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
// items＝{ before, after }：背包的行 { name, id, q（量詞，裝備不帶）, n（件數）, mark, worn }；第一次 i 回 before，之後回 after（give／secure／sell all 會改它）；沒給就用固定的舊背包
// bagRoom＝袋子放幾件之後回「裝不下」；prizeRaw＝衰老頭依序給的物品原文；giveFail＝give 不成功；sellFail＝sell all 沒賣掉東西；altReturn＝小號回程（run 3s）之後人在哪
const lineText = item => `    ${item.worn ? 'ˇ' : item.mark ? '* ' : ''}${item.q !== undefined ? `${NUM[item.n]}${item.q}${item.name}` : item.n > 1 ? `${NUM[item.n]}件${item.name}` : item.name}(${item.id})`;
// 物品可以有好幾個別名（ids，id 指令列的那些）；broken＝遊戲不認括號裡那個 ID（真的遊戲裡黃金拳套 golden glove 叫不到、GLOVE 叫得到）
const bagLine = (bag, arg) => {
  const seen = {};
  return bag.find(item => [...new Set((item.ids ?? [item.id]).map(id => id.toLowerCase()))].some(key => {
    seen[key] = (seen[key] || 0) + 1;
    if (item.broken && key === item.id.toLowerCase()) return false;
    return (seen[key] === 1 ? key : `${key} ${seen[key]}`) === arg.toLowerCase();
  }));
};
function fakeGame(page, { count = 2, needBarley = false, alwaysRefuse = false, silentTreasure = false, silentBarley = false, returnTo = 'a', replyMs = 0, map = false, equip = 0, barley = true, wrongInn = false, noBuy = false, noIdentify = false, identifyText = null, items = null, prizeRaw = null, giveFail = false, sellFail = false, altReturn = 'a', bagRoom, echo = false } = {}) {
  const game = { at: 'a', log: [], left: count, given: 0, gave: false, waiting: false, overlap: false, bought: false, identifyReturn: returnTo, asked: 0, bag: items ? items.after.map(item => ({ ...item })) : null, gaveItems: [], soldItems: [], secured: [], sellAllCount: 0, puts: [] };
  if (map) mapDom(page, game);
  const say = text => page.output(`<span>${text}\n</span>`);
  const later = fn => (replyMs ? setTimeout(fn, replyMs) : fn());
  page.w.document.getElementById('f').addEventListener('submit', () => {
    const command = page.w.document.getElementById('input').value;
    game.log.push(command);
    // 真的遊戲會先把打的指令印回輸出區
    if (echo) say(command);
    if (command === 'i') {
      game.asked += 1;
      if (items) { say(`你身上帶著下列這些東西( 載重 23% ):\n${(game.asked === 1 ? items.before : game.bag).map(lineText).join('\n')}`); return; }
      say(`你身上帶著下列這些東西( 載重 23% ):\n    普洱茶(puer tea)${equip ? `\n    ${equip === 1 ? '' : '二件'}無名手套(unknown hands)\n    ˇ無名項鍊(unknown neck) [view][remove]\n    ` : ''}${barley ? '\n    六份糌粑(roasted barley)' : ''}${game.left ? `\n    ${game.left}件奇形怪狀的物品(unknown object)`.replace(/^(\n    )(\d+)/, (_, head, n) => `${head}${['', '一', '二', '三', '四', '五'][n]}`) : ''}`);
    } else if (command === 'id' && game.bag) {
      say(`你(妳)身上攜帶物品的別稱如下(右方):\n${game.bag.map(item => `${item.name}                 = ${(item.ids ?? [item.id]).join(', ')}`).join('\n')}`);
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
      say(escapeHtml(noIdentify ? '馬鑑定師說道：您身上沒有無名物。' : identifyText ?? IDENTIFY_SAMPLE));
    } else if (command === ALT_TRIP) {
      game.at = 'alt';
      say('你走到小號旁邊。');
    } else if (command === ALT_BACK) {
      game.at = altReturn;
      say('你回到了 waiter。');
    } else if (command === SELL_TRIP) {
      game.at = 'shop';
      say('你走到商人旁邊。');
    } else if (command === SELL_BACK) {
      game.at = returnTo;
      say('你回到了 waiter。');
    } else if (command === 'sell all') {
      game.sellAllCount += 1;
      // 沒有 items 時背包是固定的舊背包，賣掉的就是那包裡的普洱茶
      const sold = sellFail ? [] : game.bag ? game.bag.filter(item => !item.mark && !item.worn) : [{ name: '普洱茶' }];
      if (game.bag) game.bag = game.bag.filter(item => !sold.includes(item));
      game.soldItems.push(...sold.map(item => ({ command, name: item.name })));
      say(sold.length ? sold.map(item => `你把${item.name}賣掉，獲得了三十五兩銀子。`).join('\n') : '你身上沒有可以賣的東西。');
    } else if (/^put /.test(command)) {
      const hit = bagLine(game.bag, /^put (.+) in .+$/.exec(command)[1]);
      if (bagRoom !== undefined && game.puts.length >= bagRoom) { say('你的袋子已經裝不下了。'); return; }
      if (!hit) { say('你身上沒有這樣東西。'); return; }
      game.puts.push(command);
      hit.n -= 1;
      if (!hit.n) game.bag.splice(game.bag.indexOf(hit), 1);
      say(`你將一${hit.q ?? '件'}${hit.name}放進愛吃肉的緋爾的白色布袋。`);
    } else if (command !== BARLEY && /^(give|secure|sell) /.test(command)) {
      const [, verb, arg] = /^(give|secure|sell) (.+?)(?: to \S+)?$/.exec(command);
      const hit = bagLine(game.bag, arg);
      if (verb === 'give' && giveFail) { say('小號現在不能收東西。'); return; }
      if (!hit || (verb === 'sell' && sellFail)) { say('你身上沒有這樣東西。'); return; }
      if (verb === 'secure') { hit.mark = true; game.secured.push(arg); say('標記完成。'); return; }
      (verb === 'give' ? game.gaveItems : game.soldItems).push({ command, name: hit.name });
      hit.n -= 1;
      if (!hit.n) game.bag.splice(game.bag.indexOf(hit), 1);
      say(verb === 'give' ? `你給小號一件${hit.name}。` : `你把${hit.name}賣掉，獲得了三十五兩銀子。`);
    } else if (command === REPAIR_TRIP) {
      game.at = 'smith';
      say('你走到鐵匠旁邊。');
    } else if (command === REPAIR) {
      say('鐵匠幫你把身上的裝備都修好了。');
    } else if (command === REPAIR_BACK) {
      game.at = returnTo;
      say('你回到了 waiter。');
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
        say(`衰老頭給你${prizeRaw ? prizeRaw[game.given % prizeRaw.length] : `一${['隻', '個', '條', '面', '張'][game.given % 5]}${PRIZES[game.given % PRIZES.length]}`}。`);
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
  const page = await boot({ scale: SCALE, initialStore: { zapFeatures: { hunt: true }, ...initialStore }, respond });
  return { page, game: fakeGame(page, options) };
};
const press = page => click(page, '.happ');
const happ = page => panelRoot(page).querySelector('.happ');
const text = page => huntText(page);
const sentCount = (game, command) => game.log.filter(item => item === command).length;

ui('appraise: with nothing unknown in the bag it skips the appraisal and goes straight to selling what is unmarked, with one sell all', async () => {
  const { page, game } = await appraisePage({ count: 0 });
  try {
    press(page);
    assert.ok(await waitFor(() => /賣 1 件/.test(text(page))), text(page));
    assert.deepEqual(game.log, ['i', 'i', ...SELL_ALL]);
    assert.equal(alerts(page).length, 0);
  } finally { page.close(); }
});

ui('appraise: with the repair fields set it walks to the repairer after the identifier, repairs, walks back to waiter, even with no unknown equipment', async () => {
  for (const equip of [1, 0]) {
    const { page, game } = await appraisePage({ count: 0, equip, map: true }, REPAIR_SETTINGS);
    try {
      press(page);
      assert.ok(await waitFor(() => /修理：鐵匠幫你把身上的裝備都修好了/.test(text(page)), 6000), text(page));
      const repairAt = game.log.indexOf(REPAIR_TRIP);
      assert.deepEqual(game.log.slice(repairAt, repairAt + 3), [REPAIR_TRIP, REPAIR, REPAIR_BACK], game.log.join(','));
      if (equip) assert.ok(game.log.indexOf(IDENTIFY_BACK) < repairAt, 'after the identifier is back at waiter');
      else assert.ok(!game.log.includes(IDENTIFY_ALL), 'no identify without unknown equipment');
      assert.equal(alerts(page).length, 0);
    } finally { page.close(); }
  }
});

ui('appraise: with the repair fields empty (the default) nothing is repaired', async () => {
  const { page, game } = await appraisePage({ count: 0 });
  try {
    press(page);
    assert.ok(await waitFor(() => /賣 1 件/.test(text(page))), text(page));
    assert.ok(!game.log.some(command => [REPAIR_TRIP, REPAIR, REPAIR_BACK].includes(command)), game.log.join(','));
  } finally { page.close(); }
});

ui('appraise: one treasure per item, each after the reply to the previous one, then the way back; the summary names what came out', async () => {
  const { page, game } = await appraisePage({ count: 2, replyMs: 60, map: true });
  try {
    press(page);
    assert.ok(await waitFor(() => /鑑定了 2 件/.test(text(page)), 4000), text(page));
    assert.deepEqual(game.log, ['i', TRIP, PUSH, TREASURE, TREASURE, BACK, 'i', ...SELL_ALL]);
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
    assert.deepEqual(game.log, ['i', TRIP, PUSH, TREASURE, BARLEY, TREASURE, BACK, 'i', ...SELL_ALL]);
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
    assert.equal(alerts(page)[0].category, 'appraise');
    assert.match(text(page), /給過糌粑，衰老頭仍然不肯鑑定/);
    assert.equal(panelRoot(page).querySelector('.hunt-text').classList.contains('alert'), true, 'error colour');
    assert.deepEqual(game.log, ['i', TRIP, PUSH, TREASURE, BARLEY, TREASURE]);
    await sleep(200);
    assert.equal(sentCount(game, BACK), 0);
    assert.equal(happ(page).disabled, false);
  } finally { page.close(); }
});

// 遊戲完全沒回應時，送出佇列的看門狗（去鑑定執行中算 active()）可能比去鑑定自己的逾時先停下來，兩種說明都算
ui('appraise: no barley reply stops it and says which step', async () => {
  const { page, game } = await appraisePage({ count: 1, needBarley: true, silentBarley: true });
  try {
    press(page);
    assert.ok(await waitFor(() => alerts(page).length === 1, 4000), text(page));
    assert.match(text(page), /給糌粑.*你拿出糌粑|沒有收到遊戲回應/);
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
    assert.deepEqual(game.log, ['i', BARLEY_TRIP, BUY, BARLEY_BACK, TRIP, PUSH, TREASURE, BACK, 'i', ...SELL_ALL]);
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
    assert.ok(await waitFor(() => /賣 1 件/.test(text(page)), 3000), text(page));
    assert.deepEqual(game.log, ['i', 'i', ...SELL_ALL]);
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
    assert.match(text(page), /買糌粑.*你買下一份糌粑|沒有收到遊戲回應/);
    assert.equal(sentCount(game, TRIP), 0);
    assert.equal(sentCount(game, BARLEY_BACK), 0);
  } finally { page.close(); }
});

ui('appraise: only unknown equipment goes only to the identifier, keeps the output and counts the blocks', async () => {
  const { page, game } = await appraisePage({ count: 0, equip: 2, barley: false, map: true });
  try {
    press(page);
    assert.ok(await waitFor(() => /鑑定出 10 件裝備/.test(text(page)), 6000), text(page));
    assert.deepEqual(game.log, ['i', IDENTIFY_TRIP, IDENTIFY_PUSH, IDENTIFY_ALL, IDENTIFY_BACK, 'i', ...SELL_ALL]);
    assert.equal(game.at, 'a');
    assert.equal(alerts(page).length, 0);
  } finally { page.close(); }
});

ui('appraise: unknown equipment and unknown objects, so the identifier first, then the old man', async () => {
  const { page, game } = await appraisePage({ count: 1, equip: 1, barley: true });
  try {
    press(page);
    assert.ok(await waitFor(() => /鑑定了 1 件/.test(text(page)), 8000), text(page));
    assert.deepEqual(game.log, ['i', IDENTIFY_TRIP, IDENTIFY_PUSH, IDENTIFY_ALL, IDENTIFY_BACK, TRIP, PUSH, TREASURE, BACK, 'i', ...SELL_ALL]);
    assert.match(text(page), /鑑定出 10 件裝備；鑑定了 1 件/);
  } finally { page.close(); }
});

ui('appraise: unknown equipment, unknown objects and no barley goes identifier, inn, old man in that order', async () => {
  const { page, game } = await appraisePage({ count: 1, equip: 1, barley: false });
  try {
    press(page);
    assert.ok(await waitFor(() => /鑑定了 1 件/.test(text(page)), 10000), text(page));
    assert.deepEqual(game.log, ['i', IDENTIFY_TRIP, IDENTIFY_PUSH, IDENTIFY_ALL, IDENTIFY_BACK, BARLEY_TRIP, BUY, BARLEY_BACK, TRIP, PUSH, TREASURE, BACK, 'i', ...SELL_ALL]);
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

// ---- 判斷去留、給小號、賣（票 04、05）----
const BARLEY_ITEM = { name: '糌粑', id: 'roasted barley', q: '份', n: 6, mark: true }; // 標記過的，sell all 不會賣
const objects = n => ({ name: '奇形怪狀的物品', id: 'unknown object', q: '件', n });
const stone = n => ({ name: '錮元石', id: 'inlay stone', q: '顆', n });
const marble = n => ({ name: '彈珠', id: 'marble', q: '顆', n });
const ALT = { 'mapHuntSettings@小明': { altId: 'xiao' } };
const WORN_ARMOR = { wornEquipment: { 小明: { 盔甲類防具: [{ name: '舊甲', primary: 1, attrs: [], needExp: null, readAt: 1 }] } } };
const warnColour = page => panelRoot(page).querySelector('.hunt-text').classList.contains('warn');
const gaveCommands = game => game.gaveItems.map(item => item.command);
const soldNames = game => game.soldItems.map(item => item.name);
// 一錮元石（有鑲嵌效果）、一顆彈珠（販賣品）各一件的一趟
const JUNK = { items: { before: [BARLEY_ITEM, objects(2)], after: [BARLEY_ITEM, stone(1), marble(1)] }, prizeRaw: ['一顆錮元石', '一顆彈珠'], count: 2 };

ui('classify: what was already in the bag (marked) with the same name is not given, only the new piece is given', async () => {
  const kept = item => ({ ...item, mark: true });
  const { page, game } = await appraisePage({ count: 1, prizeRaw: ['一顆錮元石'], items: { before: [BARLEY_ITEM, kept(stone(1)), kept(marble(1)), objects(1)], after: [BARLEY_ITEM, kept(stone(1)), stone(1), kept(marble(1))] } }, ALT);
  try {
    press(page);
    assert.ok(await waitFor(() => /給小號 1 件/.test(text(page)), 4000), text(page));
    assert.deepEqual(game.log, ['i', TRIP, PUSH, TREASURE, BACK, 'i', 'give inlay stone 2 to xiao', 'i']);
    assert.deepEqual(game.bag.map(item => [item.id, item.n]), [['roasted barley', 6], ['inlay stone', 1], ['marble', 1]], 'the old ones are still there');
    assert.equal(alerts(page).length, 0);
    assert.equal(game.sellAllCount, 0, 'everything left is marked, so no merchant');
  } finally { page.close(); }
});

ui('classify: junk with an effect (錮元石) goes to the alt, a seller-only item (彈珠) is sold by one sell all; the summary counts both', async () => {
  const { page, game } = await appraisePage(JUNK, ALT);
  try {
    press(page);
    assert.ok(await waitFor(() => /賣 1 件/.test(text(page)), 6000), text(page));
    assert.deepEqual(game.log, ['i', TRIP, PUSH, TREASURE, TREASURE, BACK, 'i', 'give inlay stone to xiao', 'i', ...SELL_ALL]);
    assert.match(text(page), /給小號 1 件/);
    assert.deepEqual(soldNames(game), ['彈珠']);
    assert.equal(game.at, 'a');
    assert.equal(warnColour(page), false);
  } finally { page.close(); }
});

ui('classify: equipment that the keeper rule keeps goes to the alt, the rest of the identified equipment is sold', async () => {
  const { page, game } = await appraisePage({
    count: 0,
    items: { before: [BARLEY_ITEM, { name: '無名盔甲', id: 'unknown body', n: 1 }, { name: '無名杖', id: 'unknown staff', n: 1 }], after: [BARLEY_ITEM, { name: '鋼盔甲', id: 'steel armor', n: 1 }, { name: '銅棒', id: 'copper staff', n: 1 }] },
  }, { ...ALT, ...WORN_ARMOR });
  try {
    press(page);
    assert.ok(await waitFor(() => /賣 1 件/.test(text(page)), 8000), text(page));
    assert.deepEqual(game.log, ['i', IDENTIFY_TRIP, IDENTIFY_PUSH, IDENTIFY_ALL, IDENTIFY_BACK, 'i', 'give steel armor to xiao', 'i', ...SELL_ALL]);
    assert.match(text(page), /給小號 1 件/);
    assert.deepEqual(soldNames(game), ['銅棒']);
  } finally { page.close(); }
});

ui('classify: junk the table does not know and a thing nothing explains are sold by sell all, with no warn', async () => {
  const { page, game } = await appraisePage({
    count: 1, prizeRaw: ['一個不明的玩意'],
    items: { before: [BARLEY_ITEM, objects(1)], after: [BARLEY_ITEM, { name: '不明的玩意', id: 'weird', q: '個', n: 1 }, { name: '神秘包裹', id: 'parcel', n: 1 }] },
  }, ALT);
  try {
    press(page);
    assert.ok(await waitFor(() => /賣 2 件/.test(text(page)), 4000), text(page));
    assert.equal(warnColour(page), false);
    assert.equal(alerts(page).length, 0);
    assert.deepEqual(game.log, ['i', TRIP, PUSH, TREASURE, BACK, 'i', ...SELL_ALL]);
    assert.deepEqual(soldNames(game), ['不明的玩意', '神秘包裹']);
    assert.equal(game.bag.length, 1, 'only the secured barley is left');
  } finally { page.close(); }
});

ui('classify: unknown herb is always given, every piece of it, even what was already in the bag', async () => {
  const { page, game } = await appraisePage({
    count: 1, prizeRaw: ['一顆彈珠'],
    items: { before: [BARLEY_ITEM, { name: '不知名藥草', id: 'unknown herb', q: '株', n: 2 }, objects(1)], after: [BARLEY_ITEM, { name: '不知名藥草', id: 'unknown herb', q: '株', n: 2 }, marble(1)] },
  }, ALT);
  try {
    press(page);
    assert.ok(await waitFor(() => /賣 1 件/.test(text(page)), 6000), text(page));
    assert.deepEqual(gaveCommands(game), ['give unknown herb to xiao', 'give unknown herb to xiao']);
    assert.deepEqual(soldNames(game), ['彈珠']);
  } finally { page.close(); }
});

ui('classify: the hunt setting "always give" IDs are given too, one give per piece', async () => {
  const { page, game } = await appraisePage({
    count: 1, prizeRaw: ['一顆彈珠'],
    items: { before: [BARLEY_ITEM, { name: '玉戒指', id: 'jade ring', q: '枚', n: 2 }, { name: '舊銅錢', id: 'old coin', q: '枚', n: 1 }, objects(1)], after: [BARLEY_ITEM, { name: '玉戒指', id: 'jade ring', q: '枚', n: 2 }, { name: '舊銅錢', id: 'old coin', q: '枚', n: 1 }, marble(1)] },
  }, { 'mapHuntSettings@小明': { altId: 'xiao', giveItems: 'jade ring、old coin' } });
  try {
    press(page);
    assert.ok(await waitFor(() => /賣 1 件/.test(text(page)), 6000), text(page));
    assert.deepEqual(gaveCommands(game), ['give jade ring to xiao', 'give jade ring to xiao', 'give old coin to xiao']);
    assert.match(text(page), /給小號 3 件/);
  } finally { page.close(); }
});

// 照妖鏡在無名物品表上有功能，平常算要留；填進「鑑定後不留的雜物」就跟著 sell all 賣掉，錮元石照留
const MIRROR = { count: 2, prizeRaw: ['一顆錮元石', '一面照妖鏡'], items: { before: [BARLEY_ITEM, objects(2)], after: [BARLEY_ITEM, stone(1), { name: '照妖鏡', id: 'mirror', q: '面', n: 1 }] } };
// 名稱開頭是數字的裝備（九龍鞭）：數字後面沒接量詞，是一件、名稱不截，給小號只給一次
ui('classify: an equipment name starting with a numeral (九龍鞭) is one piece, given once under its full name', async () => {
  const whip = '此物名曰 ：九龍鞭，鞭類武器\n品    階 ：下乘之品\n傷 害 力 ：40 / 40\n佩帶條件 ：經驗 100000\n';
  const { page, game } = await appraisePage({
    count: 0, identifyText: whip,
    items: { before: [BARLEY_ITEM, { name: '無名鞭', id: 'unknown whip', n: 1 }], after: [BARLEY_ITEM, { name: '九龍鞭', id: 'nine dragons whip', n: 1 }] },
  }, { ...ALT, wornEquipment: { 小明: { 鞭類武器: [{ name: '舊鞭', primary: 1, attrs: [], needExp: null, readAt: 1 }] } } });
  try {
    press(page);
    assert.ok(await waitFor(() => /給小號 1 件/.test(text(page)), 8000), text(page));
    assert.deepEqual(game.log.filter(command => command.startsWith('give')), ['give nine dragons whip to xiao']);
  } finally { page.close(); }
});

ui('skip items: junk with a function (照妖鏡) is kept as before when the skip list is empty', async () => {
  const { page, game } = await appraisePage(MIRROR, ALT);
  try {
    press(page);
    assert.ok(await waitFor(() => /給小號 2 件/.test(text(page)), 6000), text(page));
    assert.deepEqual(game.gaveItems.map(item => item.name).sort(), ['照妖鏡', '錮元石'].sort());
  } finally { page.close(); }
});

ui('skip items: junk named in the skip list is sold by sell all even with a function, the rest is judged as before', async () => {
  const { page, game } = await appraisePage(MIRROR, { 'mapHuntSettings@小明': { altId: 'xiao', skipItems: '照妖鏡、 夜壺' } });
  try {
    press(page);
    assert.ok(await waitFor(() => /賣 1 件/.test(text(page)), 6000), text(page));
    assert.deepEqual(gaveCommands(game), ['give inlay stone to xiao']);
    assert.deepEqual(soldNames(game), ['照妖鏡']);
  } finally { page.close(); }
});

// 遊戲不認括號裡的 ID：送 id 讀這件的別名，換一個叫得到的再送；回應要寫著這件的名字才算數
const BROKEN_STONE = (ids = ['inlay stone', 'stone', 'ITEM', 'STONE']) => ({ ...stone(1), ids, broken: true });
const brokenTrip = ids => ({ ...JUNK, items: { before: JUNK.items.before, after: [BARLEY_ITEM, BROKEN_STONE(ids), marble(1)] } });
ui('alias: the game does not know the ID in brackets, so it reads id and gives the thing by another alias, then sells as usual', async () => {
  const { page, game } = await appraisePage(brokenTrip(), ALT);
  try {
    press(page);
    assert.ok(await waitFor(() => /賣 1 件/.test(text(page)), 8000), text(page));
    assert.deepEqual(game.log, ['i', TRIP, PUSH, TREASURE, TREASURE, BACK, 'i', 'give inlay stone to xiao', 'id', 'give stone to xiao', 'i', ...SELL_ALL]);
    assert.deepEqual(game.gaveItems.map(item => item.name), ['錮元石']);
    assert.equal(alerts(page).length, 0);
  } finally { page.close(); }
});

ui('alias: putting into the bag uses the alias too, without giving up on the bag', async () => {
  const { page, game } = await appraisePage({ ...brokenTrip(), items: { before: [BARLEY_ITEM, WHITE_BAG, objects(2)], after: [BARLEY_ITEM, WHITE_BAG, BROKEN_STONE(), marble(1)] } }, BAGGED);
  try {
    press(page);
    assert.ok(await waitFor(() => /賣 1 件/.test(text(page)), 8000), text(page));
    assert.deepEqual(game.puts, ['put stone in white bag']);
    assert.equal(game.gaveItems.length, 0, 'nothing is left over for the alt');
  } finally { page.close(); }
});

ui('alias: no alias works, so it gives the rest, skips sell all (the thing would be sold) and stops with an alert naming it', async () => {
  const { page, game } = await appraisePage(brokenTrip(['inlay stone']), ALT);
  try {
    press(page);
    assert.ok(await waitFor(() => alerts(page).length === 1, 8000), text(page));
    assert.match(alerts(page)[0].reason, /叫不到.*錮元石/);
    await sleep(200);
    assert.equal(game.sellAllCount, 0);
    assert.ok(game.bag.some(item => item.name === '錮元石'), 'still carried');
  } finally { page.close(); }
});

ui('classify: two lines of one ID are given from the back, so the ref of the earlier line does not shift; a stack is given one by one', async () => {
  const { page, game } = await appraisePage({
    count: 3, prizeRaw: ['一顆錮元石', '一顆錮元石', '一面照妖鏡'],
    items: { before: [BARLEY_ITEM, objects(3)], after: [BARLEY_ITEM, { name: '錮元石', id: 'stone', q: '顆', n: 2 }, { name: '照妖鏡', id: 'stone', q: '面', n: 1 }] },
  }, ALT);
  try {
    press(page);
    assert.ok(await waitFor(() => /給小號 3 件/.test(text(page)), 6000), text(page));
    assert.deepEqual(gaveCommands(game), ['give stone 2 to xiao', 'give stone to xiao', 'give stone to xiao']);
    assert.deepEqual(game.gaveItems.map(item => item.name), ['照妖鏡', '錮元石', '錮元石']);
    assert.equal(game.bag.length, 1, 'only the barley is left');
  } finally { page.close(); }
});

ui('classify: the alt is on another square, so it walks there, gives, walks back and checks the start; selling comes after', async () => {
  const { page, game } = await appraisePage({ ...JUNK, map: true }, { ...ALT, 'appraiseSettings@小明': { altTrip: ALT_TRIP, altBack: ALT_BACK } });
  try {
    press(page);
    assert.ok(await waitFor(() => /賣 1 件/.test(text(page)), 8000), text(page));
    assert.deepEqual(game.log, ['i', TRIP, PUSH, TREASURE, TREASURE, BACK, 'i', ALT_TRIP, 'give inlay stone to xiao', ALT_BACK, 'i', ...SELL_ALL]);
    assert.equal(game.at, 'a');
    assert.equal(alerts(page).length, 0);
  } finally { page.close(); }
});

ui('classify: back from the alt in another room than the start stops with an error and sells nothing', async () => {
  const { page, game } = await appraisePage({ ...JUNK, map: true, altReturn: 'b' }, { ...ALT, 'appraiseSettings@小明': { altTrip: ALT_TRIP, altBack: ALT_BACK } });
  try {
    press(page);
    assert.ok(await waitFor(() => alerts(page).length === 1, 8000), text(page));
    assert.match(text(page), /沒有回到起點/);
    await sleep(200);
    assert.equal(sentCount(game, SELL_TRIP), 0);
  } finally { page.close(); }
});

ui('classify: no alt ID in the hunt settings, so it marks with secure on the spot and does not walk to an alt; the merchant part still runs', async () => {
  const { page, game } = await appraisePage(JUNK);
  try {
    press(page);
    assert.ok(await waitFor(() => /賣 1 件/.test(text(page)), 6000), text(page));
    assert.deepEqual(game.log, ['i', TRIP, PUSH, TREASURE, TREASURE, BACK, 'i', 'secure inlay stone', 'i', ...SELL_ALL]);
    assert.match(text(page), /沒設小號，標記 1 件留在身上/);
    assert.ok(warnColour(page), 'secure instead of giving is a warning');
    assert.deepEqual(game.secured, ['inlay stone']);
    assert.deepEqual(soldNames(game), ['彈珠'], 'the secured stone is not sold');
  } finally { page.close(); }
});

ui('classify: give gets no 你給, so it stops with an alert and never goes to sell', async () => {
  const { page, game } = await appraisePage({ ...JUNK, giveFail: true, echo: true }, ALT);
  try {
    press(page);
    assert.ok(await waitFor(() => alerts(page).length === 1, 6000), text(page));
    assert.match(text(page), /給小號.*錮元石/);
    assert.match(alerts(page)[0].reason, /第一行：小號現在不能收東西/, 'the game reply, not the echo of the give command');
    await sleep(200);
    assert.equal(sentCount(game, SELL_TRIP), 0);
    assert.equal(game.sellAllCount, 0);
  } finally { page.close(); }
});

ui('sell: sell all sells nothing, so it counts 0 sold, still walks back and does not alert', async () => {
  const { page, game } = await appraisePage({ ...JUNK, sellFail: true }, ALT);
  try {
    press(page);
    assert.ok(await waitFor(() => /給小號 1 件/.test(text(page)), 6000), text(page));
    assert.deepEqual(game.log.slice(-3), SELL_ALL);
    assert.doesNotMatch(text(page), /賣/);
    assert.equal(alerts(page).length, 0);
    assert.equal(game.at, 'a');
  } finally { page.close(); }
});

ui('sell: the merchant route comes from the settings', async () => {
  const { page, game } = await appraisePage({ ...JUNK, map: true }, { ...ALT, 'appraiseSettings@小明': { sellTrip: 'run 4e', sellBack: 'run 4w' } });
  try {
    press(page);
    assert.ok(await waitFor(() => /賣 1 件/.test(text(page)), 8000), text(page));
    assert.deepEqual(game.log.slice(-3), ['run 4e', 'sell all', 'run 4w']);
  } finally { page.close(); }
});

ui('sell: nothing to sell, so the merchant is not visited and the summary has no sold part', async () => {
  const { page, game } = await appraisePage({ count: 1, prizeRaw: ['一顆錮元石'], items: { before: [BARLEY_ITEM, objects(1)], after: [BARLEY_ITEM, stone(1)] } }, ALT);
  try {
    press(page);
    assert.ok(await waitFor(() => /給小號 1 件/.test(text(page)), 4000), text(page));
    assert.equal(sentCount(game, SELL_TRIP), 0);
    assert.doesNotMatch(text(page), /賣/);
  } finally { page.close(); }
});

ui('sell: everything left is marked or worn, so the merchant is not visited and sell all is not sent', async () => {
  const { page, game } = await appraisePage({ count: 0, items: { before: [BARLEY_ITEM, { name: '舊甲', id: 'old armor', n: 1, worn: true }], after: [BARLEY_ITEM, { name: '舊甲', id: 'old armor', n: 1, worn: true }] } }, ALT);
  try {
    press(page);
    assert.ok(await waitFor(() => /沒有要鑑定的，也沒有要給或要賣的/.test(text(page)), 3000), text(page));
    await sleep(100);
    assert.deepEqual(game.log, ['i', 'i'], 'no move command at all');
    assert.equal(alerts(page).length, 0);
    assert.equal(warnColour(page), false);
  } finally { page.close(); }
});

ui('sell: nothing unknown but unknown herb in the bag, so no appraisal; the herb is given and the merchant is skipped when nothing unmarked is left', async () => {
  const herb = { name: '不知名藥草', id: 'unknown herb', q: '株', n: 2 };
  const { page, game } = await appraisePage({ count: 0, items: { before: [BARLEY_ITEM, herb], after: [BARLEY_ITEM, herb] } }, ALT);
  try {
    press(page);
    assert.ok(await waitFor(() => /給小號 2 件/.test(text(page)), 4000), text(page));
    assert.deepEqual(game.log, ['i', 'i', 'give unknown herb to xiao', 'give unknown herb to xiao', 'i']);
    assert.equal(game.sellAllCount, 0);
  } finally { page.close(); }
});
// ---- 氣的檢查與補氣（票 06）：每段路線出發前，氣要 ≥ 步數 × 3（TRIP 20 步＝60、BACK 21 步＝63）----
const { setKee } = require('../../helpers/map-hunt-world');
const EAT = 'eat pill';
const REST = 'rest';
const EAT_SETTINGS = { 'mapHuntSettings@小明': { healMode: 'eat', eatCommand: EAT } };
const REST_SETTINGS = { 'mapHuntSettings@小明': { healMode: 'rest', restCommand: REST } };
// 假遊戲：收到 command 就把氣補到 100
const refillOn = (page, command) => page.w.document.getElementById('f').addEventListener('submit', () => {
  if (page.w.document.getElementById('input').value === command) setTimeout(() => setKee(page, 100), 50);
});

ui('qi: enough qi goes straight, no heal command is sent', async () => {
  const { page, game } = await appraisePage({ count: 1 }, EAT_SETTINGS);
  try {
    setKee(page, 100);
    press(page);
    assert.ok(await waitFor(() => /鑑定了 1 件/.test(text(page)), 4000), text(page));
    assert.deepEqual(game.log, ['i', TRIP, PUSH, TREASURE, BACK, 'i', ...SELL_ALL]);
  } finally { page.close(); }
});

ui('qi: not enough qi in eat mode sends the eat command first and leaves only once the qi is back', async () => {
  const { page, game } = await appraisePage({ count: 1 }, EAT_SETTINGS);
  try {
    setKee(page, 30);
    refillOn(page, EAT);
    press(page);
    assert.ok(await waitFor(() => sentCount(game, EAT) === 1, 3000), 'eat sent');
    assert.ok(await waitFor(() => /鑑定了 1 件/.test(text(page)), 6000), text(page));
    assert.deepEqual(game.log, ['i', EAT, TRIP, PUSH, TREASURE, BACK, 'i', ...SELL_ALL]);
    assert.equal(alerts(page).length, 0);
  } finally { page.close(); }
});

ui('qi: rest mode sends the rest command', async () => {
  const { page, game } = await appraisePage({ count: 1 }, REST_SETTINGS);
  try {
    setKee(page, 30);
    refillOn(page, REST);
    press(page);
    assert.ok(await waitFor(() => /鑑定了 1 件/.test(text(page)), 6000), text(page));
    assert.deepEqual(game.log, ['i', REST, TRIP, PUSH, TREASURE, BACK, 'i', ...SELL_ALL]);
  } finally { page.close(); }
});

ui('qi: the panel says how much it waits for and what the qi is now', async () => {
  const { page } = await appraisePage({ count: 1 });
  try {
    setKee(page, 30);
    press(page);
    assert.ok(await waitFor(() => /氣不夠，等到 60（現在 30）/.test(text(page)), 3000), text(page));
  } finally { page.close(); }
});

ui('qi: with no heal command it sends nothing and waits in place until the qi is enough', async () => {
  const { page, game } = await appraisePage({ count: 1 });
  try {
    setKee(page, 30);
    press(page);
    assert.ok(await waitFor(() => /氣不夠/.test(text(page)), 3000), text(page));
    await sleep(1500);
    assert.deepEqual(game.log, ['i']);
    setKee(page, 100);
    assert.ok(await waitFor(() => /鑑定了 1 件/.test(text(page)), 6000), text(page));
    assert.deepEqual(game.log, ['i', TRIP, PUSH, TREASURE, BACK, 'i', ...SELL_ALL]);
  } finally { page.close(); }
});

ui('qi: the max qi below what the route needs stops with an alert and sends no route', async () => {
  const { page, game } = await appraisePage({ count: 1 }, EAT_SETTINGS);
  try {
    setKee(page, 10, 50);
    press(page);
    assert.ok(await waitFor(() => /氣的上限 50 不夠走這段（要 60）/.test(text(page)), 3000), text(page));
    assert.equal(alerts(page).length, 1);
    await sleep(300);
    assert.deepEqual(game.log, ['i']);
  } finally { page.close(); }
});

ui('qi: stop while waiting for qi sends nothing more', async () => {
  const { page, game } = await appraisePage({ count: 1 });
  try {
    setKee(page, 30);
    press(page);
    assert.ok(await waitFor(() => /氣不夠/.test(text(page)), 3000), text(page));
    click(page, '.hstop');
    setKee(page, 100);
    await sleep(1600);
    assert.deepEqual(game.log, ['i']);
    assert.match(text(page), /已停止/);
    assert.equal(alerts(page).length, 0);
  } finally { page.close(); }
});

// 說明頁「?」：點開面板內的說明視窗，內容依開啟當下的設定組出
const helpBtn = page => panelRoot(page).querySelector('.happhelp');
const helpBox = page => panelRoot(page).querySelector('.app-help');
const helpOpen = page => helpBox(page) && !helpBox(page).hidden;
const helpText = page => helpBox(page).textContent;

ui('help: the ? button opens a dialog with the oldman route and the alt at the waiter, and closing hides it', async () => {
  const { page, game } = await appraisePage({ count: 1 });
  try {
    assert.equal(helpOpen(page), false, 'closed at first');
    assert.match(helpBtn(page).title, /去鑑定會做什麼/);
    click(page, '.happhelp');
    assert.ok(await waitFor(() => helpOpen(page)), 'opened');
    assert.ok(helpText(page).includes('run e 5n 2o sw t su 3w t 3n 2w'), helpText(page));
    assert.match(helpText(page), /20 步/);
    assert.match(helpText(page), /60 氣/);
    assert.match(helpText(page), /站著等氣回來/);
    assert.ok(panelRoot(page).querySelector('.app-help code'), 'commands in monospace');
    click(page, '.app-help-close');
    assert.equal(helpOpen(page), false, 'closed by the x');
    click(page, '.happhelp');
    assert.ok(await waitFor(() => helpOpen(page)));
    page.w.document.dispatchEvent(new page.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(helpOpen(page), false, 'closed by Esc');
    assert.deepEqual(game.log, [], 'opening help sends nothing to the game');
  } finally { page.close(); }
});

ui('help: it reads the settings when it opens, so changed settings show up the next time', async () => {
  const { page } = await appraisePage({ count: 1 }, { 'mapHuntSettings@小明': { altId: 'xiao' } });
  try {
    click(page, '.happhelp');
    assert.ok(await waitFor(() => helpOpen(page)));
    assert.match(helpText(page), /小號在 waiter/);
    click(page, '.app-help-close');
    page.store['appraiseSettings@小明'] = { altTrip: 'run 3n', altBack: 'run 3s' };
    click(page, '.happhelp');
    assert.ok(await waitFor(() => helpOpen(page) && /run 3n/.test(helpText(page))), helpText(page));
    assert.ok(!/小號在 waiter/.test(helpText(page)));
    assert.match(helpText(page), /give <ref> to xiao/);
  } finally { page.close(); }
});

ui('help: it can be opened while the trip is running', async () => {
  const { page } = await appraisePage({ count: 2, silentTreasure: true });
  try {
    press(page);
    assert.ok(await waitFor(() => /去鑑定：鑑定第 1／2 件/.test(text(page)), 3000), text(page));
    assert.equal(happ(page).disabled, true);
    assert.equal(helpBtn(page).disabled, false);
    click(page, '.happhelp');
    assert.ok(await waitFor(() => helpOpen(page)));
  } finally { page.close(); }
});

// 袋子：巡怪設定填了袋子而且身上有，要留的與一律給的在 waiter 就 put 進袋子，不走去小號；放不進去重看背包，剩下的照原本給小號；身上沒有就照原本
const WHITE_BAG = { name: '愛吃肉的緋爾的白色布袋', id: 'white bag', n: 1 };
const BAGGED = { 'mapHuntSettings@小明': { altId: 'xiao', sortBag: 'white bag' }, 'appraiseSettings@小明': { altTrip: ALT_TRIP, altBack: ALT_BACK } };
const HERB = n => ({ name: '不知名藥草', id: 'unknown herb', q: '株', n });

ui('bag: the bag is secured first (so sell all keeps it), then kept things and unknown herb go into it at the waiter, without walking to the alt; the summary counts them', async () => {
  const { page, game } = await appraisePage({ ...JUNK, items: { before: [BARLEY_ITEM, WHITE_BAG, HERB(2), objects(2)], after: [BARLEY_ITEM, WHITE_BAG, HERB(2), stone(1), marble(1)] } }, BAGGED);
  try {
    press(page);
    assert.ok(await waitFor(() => /賣 1 件/.test(text(page)), 8000), text(page));
    assert.deepEqual(game.log, ['i', TRIP, PUSH, TREASURE, TREASURE, BACK, 'i', 'secure white bag', 'put inlay stone in white bag', 'put unknown herb in white bag', 'put unknown herb in white bag', 'i', ...SELL_ALL]);
    assert.match(text(page), /放進袋子 3 件/);
    assert.doesNotMatch(text(page), /給小號/);
    assert.deepEqual(soldNames(game), ['彈珠']);
    assert.equal(alerts(page).length, 0);
  } finally { page.close(); }
});

ui('bag: the bag takes only one, so it reads the inventory again and walks to the alt with the rest', async () => {
  const { page, game } = await appraisePage({ ...JUNK, bagRoom: 1, items: { before: [BARLEY_ITEM, WHITE_BAG, HERB(2), objects(2)], after: [BARLEY_ITEM, WHITE_BAG, HERB(2), stone(1), marble(1)] } }, BAGGED);
  try {
    press(page);
    assert.ok(await waitFor(() => /賣 1 件/.test(text(page)), 8000), text(page));
    assert.deepEqual(game.log, ['i', TRIP, PUSH, TREASURE, TREASURE, BACK, 'i', 'secure white bag', 'put inlay stone in white bag', 'put unknown herb in white bag', 'i', ALT_TRIP, 'give unknown herb to xiao', 'give unknown herb to xiao', ALT_BACK, 'i', ...SELL_ALL]);
    assert.match(text(page), /放進袋子 1 件；給小號 2 件/);
  } finally { page.close(); }
});

ui('bag: a bag set but not carried gives to the alt as before', async () => {
  const { page, game } = await appraisePage(JUNK, BAGGED);
  try {
    press(page);
    assert.ok(await waitFor(() => /賣 1 件/.test(text(page)), 8000), text(page));
    assert.deepEqual(game.log, ['i', TRIP, PUSH, TREASURE, TREASURE, BACK, 'i', ALT_TRIP, 'give inlay stone to xiao', ALT_BACK, 'i', ...SELL_ALL]);
    assert.deepEqual(game.puts, []);
  } finally { page.close(); }
});
