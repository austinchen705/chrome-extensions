const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { ui, boot, waitFor } = require('../../helpers/game-page');
const Hunt = require('../../helpers/map-hunt-world');

ui('換房間清除舊對手，同房間位置更新不會中斷戰鬥', async () => {
  const page = await boot({ scale:10 });
  const locate = code => page.w.dispatchEvent(new page.w.MessageEvent('message', {
    source:page.w, data:{source:'catworld-auto-command/gmcp',type:'room.location',data:JSON.stringify({map:'t',code}),t:Date.now()},
  }));
  try {
    const box = page.hosts()[0].shadowRoot.querySelector('.cw-character');
    locate('a');
    page.output('<span>看起來野狼想殺死你！\n</span>');
    assert.ok(await waitFor(() => box.dataset.mode === 'combat', 1000));
    locate('a');
    assert.equal(box.dataset.mode, 'combat');
    locate('b');
    assert.ok(await waitFor(() => box.dataset.mode === 'idle', 1000));
  } finally { page.close(); }
});

ui('未開巡怪或任何 timer，手動開戰與怪物主動攻擊仍顯示戰鬥，無關聊天不影響', async () => {
  const page = await boot();
  try {
    const box = page.hosts()[0].shadowRoot.querySelector('.cw-character');
    page.output('<span>【閒聊】路人：你對著野狼說道：請指教。\n</span>');
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(box.dataset.mode, 'idle');
    page.output('<span>你對著野</span>');
    await new Promise(resolve => setTimeout(resolve, 30));
    page.output('<span>狼說道：請指教。\n</span>');
    assert.ok(await waitFor(() => box.dataset.mode === 'combat', 1000));
    assert.equal(box.querySelector('.cw-enemy-name').textContent, '野狼');
    page.output('<span>看起來老虎想殺死你！\n</span>');
    page.output('<span>野狼死了。\n</span>');
    assert.ok(await waitFor(() => box.querySelector('.cw-enemy-name').textContent === '老虎', 1000));
    assert.equal(box.dataset.mode, 'combat');
    page.output('<span>老虎死了。\n</span>');
    assert.ok(await waitFor(() => box.dataset.mode === 'idle', 1000));
  } finally { page.close(); }
});

ui('巡怪收到開戰回應才顯示對手，怪死亡後回待機', async () => {
  const page = await Hunt.boot({ scale:Hunt.SCALE });
  try {
    page.store.mapMonsters = Hunt.mobsAt('c');
    const game = Hunt.world(page, { at:'a', looks:{ c:{ lines:Hunt.mobsLines(1) } },
      script: command => command === Hunt.FIGHT,
    });
    await Hunt.pick(page, Hunt.MOB);
    const box = page.hosts()[0].shadowRoot.querySelector('.cw-character');
    Hunt.click(page, '.hstart');
    assert.ok(await waitFor(() => game.log.includes(Hunt.FIGHT), 3000));
    assert.equal(box.dataset.mode, 'idle', '送出指令尚未確認不能算開戰');
    page.output('<span>你對著測試怪說道：請指教。\n</span>');
    assert.ok(await waitFor(() => box.dataset.mode === 'combat', 1000));
    assert.equal(box.querySelector('.cw-enemy-name').textContent, '測試怪');
    page.output('<span>測試怪死了。\n</span>');
    assert.ok(await waitFor(() => box.dataset.mode === 'idle', 1000));
    assert.equal(box.querySelector('.cw-enemy').hidden, true);
  } finally { page.close(); }
});

ui('真實面板沿用主要武器，timer 開關不代表角色正在練功或戰鬥', async () => {
  const page = await boot({ initialStore: { mainWeapon: '鞭' } });
  try {
    const root = page.hosts()[0].shadowRoot;
    const box = root.querySelector('.cw-character');
    assert.ok(box);
    assert.equal(box.querySelector('select').value, '鞭');
    await page.w.chrome.storage.local.set({ triggerGroupSettings: { practice: {
      rules: [{ kind:'keyword', enabled:true, pattern:'口渴', commands:['drink'], cooldown:3 }],
      requireNormal:false,
    } } });
    root.querySelector('[data-group="practice"] .tstart').click();
    assert.ok(await waitFor(async () => (await page.ask({type:'STATUS'})).triggerGroups.practice.on, 1000));
    assert.equal(box.dataset.mode, 'idle');
    await page.ask({ type:'STOP_TRIGGER', group:'practice' });
    assert.equal(box.dataset.mode, 'idle');
    await page.w.chrome.storage.local.set({ triggerGroupSettings:{ combat:{
      rules:[{kind:'keyword',enabled:true,pattern:'口渴',commands:['drink'],cooldown:3}], requireNormal:false,
    } } });
    root.querySelector('[data-group="combat"] .tstart').click();
    assert.ok(await waitFor(async () => (await page.ask({type:'STATUS'})).triggerGroups.combat.on, 1000));
    assert.equal(box.dataset.mode, 'idle');
    await page.ask({type:'STOP_TRIGGER',group:'combat'});
    await page.w.chrome.storage.local.set({ mainWeapon:'暗器' });
    page.changeListeners.forEach(listener => listener({ mainWeapon:{ newValue:'暗器' } }, 'local'));
    assert.equal(box.querySelector('select').value, '暗器');
  } finally { page.close(); }
});

test('對手名稱安全顯示、依已知名稱配圖，離開戰鬥清除對手', () => {
  const dom = new JSDOM('<div class="body"></div>', { runScripts:'outside-only' });
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js', 'utf8'));
  const api = dom.window.CatworldCharacterAnimation;
  const player = api.attach(dom.window.document.body, 'atlas.png', 'monsters.png');
  player.render({ combat:true, opponent:{name:'野狼'} });
  const enemy = dom.window.document.querySelector('.cw-enemy');
  assert.equal(enemy.hidden, false);
  assert.equal(enemy.dataset.kind, 'wolf');
  assert.match(enemy.textContent, /野狼/);
  player.render({ combat:true, opponent:{name:'<img src=x onerror=alert(1)>'} });
  assert.equal(enemy.querySelector('img'), null);
  assert.equal(enemy.dataset.kind, 'unknown');
  player.render({});
  assert.equal(enemy.hidden, true);
  assert.equal(enemy.querySelector('.cw-enemy-name').textContent, '');
  dom.window.close();
});

test('補畫的怪物與具名對手使用第二張圖集，具名角色優先於通用分類', () => {
  const dom = new JSDOM('<div class="body"></div>', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const player = dom.window.CatworldCharacterAnimation.attach(dom.window.document.body, 'hero.png', 'monsters.png', 'monsters-extra.png');
  const enemy = dom.window.document.querySelector('.cw-enemy');
  for (const [name, kind] of [['野狗','dog'],['巨蝙蝠','bat'],['bat','bat'],['腐屍','zombie'],['沼澤腐屍','zombie'],['藍蜘','spider'],['夜梟','owl'],['狂巨鼠','rat'],
    ['第四代全真弟子','junior-disciple'],['第三代全真弟子','senior-disciple'],['回族戰士','warrior'],['蒙古兵','mongol'],['蒙古王子 霍都','huodu'],['襄陽守軍 大隊長','captain']]) {
    player.render({combat:true,opponent:{name}});
    assert.equal(enemy.dataset.kind, kind, name);
    assert.match(enemy.querySelector('.cw-enemy-art').style.backgroundImage, /monsters-extra\.png/);
  }
  player.render({combat:true,opponent:{name:'老虎'}});
  assert.match(enemy.querySelector('.cw-enemy-art').style.backgroundImage, /monsters\.png/);
  dom.window.close();
});

test('六系切換、戰鬥優先、暫停與收合都控制同一個動畫', () => {
  const dom = new JSDOM('<div class="body"></div>', { runScripts: 'outside-only' });
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js', 'utf8'));
  const api = dom.window.CatworldCharacterAnimation;
  const ui = api.attach(dom.window.document.body, 'atlas.png');
  for (const weapon of api.WEAPONS) {
    ui.setWeapon(weapon);
    ui.render({ practice: true });
    assert.equal(dom.window.document.querySelector('select').value, weapon);
    assert.equal(dom.window.document.querySelector('.cw-character').dataset.mode, 'practice');
  }
  ui.render({ practice: true, combat: true });
  assert.equal(dom.window.document.querySelector('.cw-character').dataset.mode, 'combat');
  ui.render({ practice: true, combat: true, paused: true });
  assert.equal(dom.window.document.querySelector('.cw-character').dataset.mode, 'idle');
  ui.render({});
  assert.equal(dom.window.document.querySelector('.cw-character').dataset.mode, 'idle');
  ui.setWeapon('unknown');
  assert.equal(dom.window.document.querySelector('select').value, '劍');
  assert.equal(dom.window.document.querySelector('details').open, true);
  dom.window.close();
});

test('減少動態效果預設靜止，但使用者可以明確開啟播放', () => {
  const dom = new JSDOM('<div class="body"></div>', { runScripts:'outside-only' });
  dom.window.matchMedia = () => ({ matches:true });
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js', 'utf8'));
  const player = dom.window.CatworldCharacterAnimation.attach(dom.window.document.body, 'atlas.png');
  const box = dom.window.document.querySelector('details');
  player.render({ combat:true });
  assert.equal(box.dataset.animate, 'false');
  player.setMotion(true);
  assert.equal(box.dataset.animate, 'true');
  assert.equal(box.querySelector('input').checked, true);
  box.querySelector('input').click();
  assert.equal(box.dataset.animate, 'false');
  dom.window.close();
});
