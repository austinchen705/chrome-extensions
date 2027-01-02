const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { ui, boot, waitFor } = require('../../helpers/game-page');
const Hunt = require('../../helpers/map-hunt-world');

ui('面板使用目前房間與遊戲氣量，下載的通用怪可直接顯示', async () => {
  const page = await boot({initialStore:{characterAnimationEnabled:true,'characterAsset:enemy-unknown':'data:image/png;base64,YQ==','characterAsset:battle-town':'data:image/png;base64,Yg=='}});
  try {
    const doc = page.w.document;
    for (const [id,value] of [['kee','15'],['eff_kee','100']]) {
      const el=doc.createElement('span');el.id=id;el.textContent=value;doc.body.append(el);
    }
    page.w.CatworldMapCollect.setLocationSource(()=>({area:'town',room:'r1',areaName:'揚州城'}));
    page.output('<span>看起來神秘訪客想殺死你！\n</span>');
    const root=doc.getElementById('catworld-character-panel').shadowRoot;
    assert.ok(await waitFor(()=>root.querySelector('.cw-character').dataset.vital==='faint',1500));
    assert.equal(root.querySelector('.cw-character-stage').dataset.scene,'town');
    assert.ok(root.querySelector('.cw-enemy-art').style.backgroundImage.includes('data:image/png;base64,YQ=='));
    doc.getElementById('kee').textContent='95';
    page.output('<span>你稍微恢復了精神。\n</span>');
    assert.ok(await waitFor(()=>root.querySelector('.cw-character').dataset.vital==='lively',1500));
  } finally { page.close(); }
});

test('氣量使用有效上限判定綠黃紅，回復與讀不到數值時清除疲態', () => {
  const dom = new JSDOM('<div></div>', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const player = dom.window.CatworldCharacterAnimation.attach(dom.window.document.body,'hero.png');
  const box = dom.window.document.querySelector('.cw-character');
  for (const [value,state] of [[100,'lively'],[90,'lively'],[89.9,'tired'],[30,'tired'],[29.9,'faint'],[0,'faint'],[100,'lively']]) {
    player.render({qi:{value,max:100},combat:true});
    assert.equal(box.dataset.vital,state);
    assert.equal(box.dataset.mode,'combat');
  }
  for (const qi of [null,{value:20,max:0},{value:NaN,max:100}]) {
    player.render({qi});
    assert.equal(box.dataset.vital,'');
  }
  dom.window.close();
});

test('Mukoda 的六種武器依氣量切換圖集表情列，未知氣量使用有活力列', () => {
  const dom = new JSDOM('<div></div>', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const player=dom.window.CatworldCharacterAnimation.attach(dom.window.document.body,'hero.png','','','','','','',{
    Mukoda:{practice:'mukoda-practice.png',combat:'mukoda-combat.png',tired:{practice:'tired-practice.png',combat:'tired-combat.png'},faint:{practice:'faint-practice.png',combat:'faint-combat.png'}},
  });
  player.setAppearance('Mukoda');
  const box=dom.window.document.querySelector('.cw-character');
  const sprite=dom.window.document.querySelector('.cw-character-sprite');
  dom.window.CatworldCharacterAnimation.WEAPONS.forEach((weapon,index)=>{
    player.setWeapon(weapon);
    for(const [qi,state,row] of [[{value:95,max:100},'lively',index],[{value:60,max:100},'tired',index],[{value:15,max:100},'faint',index],[null,'',index]]) {
      player.render({combat:true,qi});
      assert.equal(box.dataset.vital,state);
      assert.equal(sprite.dataset.frames,'8');
      assert.ok(sprite.style.backgroundImage.includes((state==='tired'||state==='faint'?state:'mukoda')+'-combat.png'));
      assert.equal(sprite.style.getPropertyValue('--row'),`${-160*row}px`);
      player.render({practice:true,qi});
      assert.ok(sprite.style.backgroundImage.includes((state==='tired'||state==='faint'?state:'mukoda')+'-practice.png'));
    }
  });
  dom.window.close();
});

test('筍大依氣量切換疲態圖集，Mukoda 暗器額外下移，所有暗器動作保持水平', () => {
  const dom = new JSDOM('<div></div>', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const api=dom.window.CatworldCharacterAnimation;
  const player=api.attach(dom.window.document.body,'hero.png','','','','','','',{
    筍大:{practice:'bamboo.png',combat:'bamboo.png',frames:4,tired:{practice:'bamboo-tired.png',combat:'bamboo-tired.png'},faint:{practice:'bamboo-faint.png',combat:'bamboo-faint.png'}},
    Fenrir:{practice:'fenrir-practice.png',combat:'fenrir-combat.png'},
    Mukoda:{practice:'mukoda-practice.png',combat:'mukoda-combat.png'},
  });
  const sprite=dom.window.document.querySelector('.cw-character-sprite');
  player.setAppearance('筍大');
  player.render({practice:true,qi:{value:60,max:100}});
  assert.equal(sprite.dataset.frames,'4');
  assert.match(sprite.style.backgroundImage,/bamboo-tired\.png/);
  player.render({combat:true,qi:{value:10,max:100}});
  assert.match(sprite.style.backgroundImage,/bamboo-faint\.png/);
  for (const [name,offset] of [['Mukoda','16px'],['Fenrir','40px'],['預設','12px']]) {
    player.setAppearance(name);
    player.setWeapon('暗器');
    assert.equal(sprite.style.translate,`0 ${offset}`);
    assert.equal(sprite.dataset.upright,'true');
  }
  player.setAppearance('Mukoda');
  player.setWeapon('拳套');
  assert.equal(sprite.style.translate,'0 -8px');
  player.setWeapon('鞭');
  player.render({combat:true});
  assert.equal(sprite.style.translate,'0 8px');
  player.setWeapon('拳套');
  assert.equal(sprite.style.translate,'0 16px');
  player.setWeapon('暗器');
  assert.equal(sprite.style.translate,'0 40px');
  player.render({practice:true});
  assert.equal(sprite.style.translate,'0 16px');
  player.setAppearance('Fenrir');
  player.setWeapon('劍');
  assert.equal(sprite.style.translate,'0 18px');
  player.setWeapon('拳套');
  assert.equal(sprite.style.translate,'0 28px');
  player.setWeapon('暗器');
  assert.equal(sprite.style.translate,'0 40px');
  assert.equal(sprite.dataset.faceExpression,undefined);
  dom.window.close();
});

test('小馬怪的六種武器在綠黃紅氣量與練功戰鬥模式都切換到正確表情圖集', () => {
  const dom=new JSDOM('<div></div>',{runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const player=dom.window.CatworldCharacterAnimation.attach(dom.window.document.body,'hero.png','','','','','','',{
    小馬怪:{practice:'horse.png',combat:'horse.png',tired:{practice:'tired-practice.png',combat:'tired-combat.png'},faint:{practice:'faint-practice.png',combat:'faint-combat.png'}},
  });
  player.setAppearance('小馬怪');
  const sprite=dom.window.document.querySelector('.cw-character-sprite');
  dom.window.CatworldCharacterAnimation.WEAPONS.forEach((weapon,index)=>{
    player.setWeapon(weapon);
    for(const [qi,state,url] of [[{value:95,max:100},'lively','horse.png'],[{value:60,max:100},'tired-practice','tired-practice.png'],[{value:15,max:100},'faint-practice','faint-practice.png'],[null,'lively','horse.png']]) {
      player.render({practice:true,qi});
      assert.ok(sprite.style.backgroundImage.includes(url));
      assert.equal(sprite.style.getPropertyValue('--row'),`${-160*index}px`);
    }
    for(const [qi,url] of [[{value:60,max:100},'tired-combat.png'],[{value:15,max:100},'faint-combat.png']]) {
      player.render({combat:true,qi});
      assert.ok(sprite.style.backgroundImage.includes(url));
      assert.equal(sprite.style.getPropertyValue('--row'),`${-160*index}px`);
    }
  });
  dom.window.close();
});

test('房間場景固定切換，未知怪使用通用圖且可切回專屬圖', () => {
  const dom = new JSDOM('<div></div>', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const scenes = Object.fromEntries(['forest','town','mountain','indoor','cave'].map(name => [name,name+'.png']));
  const player = dom.window.CatworldCharacterAnimation.attach(dom.window.document.body,'hero.png','mobs.png','','','','','forest.png',{}, {scenes,unknownMonsterUrl:'cute.png'});
  const stage = dom.window.document.querySelector('.cw-character-stage');
  const art = dom.window.document.querySelector('.cw-enemy-art');
  for (const [areaName,expected] of [['竹林','forest'],['揚州城','town'],['終南山','mountain'],['少林寺','indoor'],['山洞','cave']]) {
    player.render({room:{key:'area/r1',areaName}});
    assert.equal(stage.dataset.scene,expected);
    assert.ok(stage.style.backgroundImage.includes(expected+'.png'));
  }
  const room = {key:'unknown/a1',areaName:''};
  player.render({room}); const first = stage.style.backgroundImage;
  player.render({room:{key:'unknown/a2'}}); player.render({room});
  assert.equal(stage.style.backgroundImage,first);
  player.render({combat:true,opponent:{name:'神秘訪客'}});
  assert.ok(art.style.backgroundImage.includes('cute.png'));
  assert.equal(art.style.backgroundSize,'contain');
  assert.equal(art.textContent,'');
  assert.equal(dom.window.document.querySelector('.cw-enemy-name').textContent,'神秘訪客');
  player.render({combat:true,opponent:{name:'野狼'}});
  assert.ok(art.style.backgroundImage.includes('mobs.png'));
  assert.equal(art.style.backgroundSize,'384px 256px');
  player.render();
  assert.equal(dom.window.document.querySelector('.cw-enemy').hidden,true);
  assert.ok(stage.style.backgroundImage.includes('forest.png'));
  dom.window.close();
});

test('八格角色依模式換圖，六系列不變，切回猴大仍為四格', () => {
  const dom=new JSDOM('<div></div>',{runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const api=dom.window.CatworldCharacterAnimation;
  const skins={Fenrir:{practice:'wolf-practice.png',combat:'wolf-combat.png'},Mukoda:{practice:'cook-practice.png',combat:'cook-combat.png'},'猴大':'monkey.png'};
  const player=api.attach(dom.window.document.body,'hero.png','','','','','','',skins);
  const sprite=dom.window.document.querySelector('.cw-character-sprite');
  for(const name of ['Fenrir','Mukoda']) {
    player.setAppearance(name);
    api.WEAPONS.forEach((weapon,i)=>{
      player.setWeapon(weapon);
      for(const [state,url] of [[{practice:true},skins[name].practice],[{combat:true},skins[name].combat],[{combat:true,paused:true},skins[name].practice],[{},skins[name].practice]]) {
        player.render(state);
        assert.equal(sprite.dataset.frames,'8');
        assert.ok(sprite.style.backgroundImage.includes(url));
        assert.equal(sprite.style.getPropertyValue('--row'),(-160*i)+'px');
      }
    });
  }
  player.render({combat:true});player.setAppearance('猴大');
  assert.equal(sprite.dataset.frames,'4');
  assert.ok(sprite.style.backgroundImage.includes('monkey.png'));
  player.setAppearance('預設');
  assert.equal(sprite.dataset.frames,'4');
  assert.ok(sprite.style.backgroundImage.includes('hero.png'));
  dom.window.close();
});

ui('重新載入恢復外觀、武器與播放選擇，主要武器不覆蓋手動選擇', async () => {
  const page = await boot({initialStore:{mainWeapon:'劍',characterAnimationEnabled:true}});
  let saved;
  try {
    const root=page.w.document.getElementById('catworld-character-panel').shadowRoot;
    for(const [selector,value] of [['[aria-label="武器"]','鞭'],['[aria-label="角色外觀"]','小馬怪']]) {
      const select=root.querySelector(selector);select.value=value;
      select.dispatchEvent(new page.w.Event('change',{bubbles:true}));
    }
    const motion=root.querySelector('input[type=checkbox]');motion.checked=false;
    motion.dispatchEvent(new page.w.Event('change',{bubbles:true}));
    saved=JSON.parse(JSON.stringify(page.store));
    assert.equal(saved.characterAnimationPreferences.weapon,'鞭');
  } finally {page.close();}
  const restored=await boot({initialStore:saved});
  try {
    const root=restored.w.document.getElementById('catworld-character-panel').shadowRoot;
    assert.equal(root.querySelector('[aria-label="角色外觀"]').value,'小馬怪');
    assert.equal(root.querySelector('[aria-label="武器"]').value,'鞭');
    assert.equal(root.querySelector('input[type=checkbox]').checked,false);
    restored.changeListeners.forEach(fn=>fn({'mainWeapon@小明':{newValue:'刀'}},'local'));
    assert.equal(root.querySelector('[aria-label="武器"]').value,'鞭');
  } finally {restored.close();}
});

test('三個外觀各有六系武器，切武器保留外觀且切外觀保留武器', () => {
  const dom = new JSDOM('<div></div>', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const api=dom.window.CatworldCharacterAnimation;
  const appearances={'猴大':'monkey.png','小馬怪':'horse.png','筍大':'bamboo.png'};
  const player=api.attach(dom.window.document.body,'hero.png','','','','','','',appearances);
  const sprite=dom.window.document.querySelector('.cw-character-sprite');
  const weapon=dom.window.document.querySelector('[aria-label="武器"]');
  const skin=dom.window.document.querySelector('[aria-label="角色外觀"]');
  for(const [name,url] of Object.entries(appearances)) {
    skin.value=name;skin.dispatchEvent(new dom.window.Event('change'));
    api.WEAPONS.forEach((type,i)=>{
      weapon.value=type;weapon.dispatchEvent(new dom.window.Event('change'));
      player.render({practice:true});
      assert.ok(sprite.style.backgroundImage.includes(url));
      assert.equal(sprite.style.getPropertyValue('--row'),(-160*i)+'px');
      assert.equal(skin.value,name);
      assert.equal(sprite.dataset.special,'true');
      assert.equal(sprite.style.getPropertyValue('--character-scale'), ['小馬怪', '猴大'].includes(name) ? '1.1' : name === 'Fenrir' ? '1.6' : '1.4');
      player.render({combat:true,qi:{value:10,max:100}});
      assert.equal(weapon.value,type);
    });
  }
  player.setAppearance('預設');
  assert.equal(sprite.dataset.special,'false');
  assert.ok(sprite.style.backgroundImage.includes('hero.png'));
  assert.equal(weapon.value,'暗器');
  dom.window.close();
});

ui('浮動角色選單不讓遊戲點擊處理搶走焦點，切換後更新不會重設角色', async () => {
  const page = await boot({initialStore:{characterAnimationEnabled:true},respond:localAssets(['battle-forest'])});
  try {
    const root = page.w.document.getElementById('catworld-character-panel').shadowRoot;
    const select = root.querySelector('select');
    let gameClicks = 0;
    page.w.addEventListener('click', () => { gameClicks++; page.w.document.querySelector('#input').focus(); });
    select.dispatchEvent(new page.w.Event('click', {bubbles:true,composed:true}));
    assert.equal(gameClicks,0);
    select.value = '鞭';
    select.dispatchEvent(new page.w.Event('change',{bubbles:true}));
    page.output('<span>看起來野狼想殺死你！\n</span>');
    assert.ok(await waitFor(() => root.querySelector('.cw-character').dataset.mode === 'combat',1000));
    assert.equal(select.value,'鞭');
    assert.equal(root.querySelector('.cw-character-sprite').style.getPropertyValue('--row'),'-480px');
    assert.match(root.querySelector('.cw-character-stage').style.backgroundImage,/battle-forest\.png/);
  } finally { page.close(); }
});

ui('角色面板拖到 monitor 邊緣會吸附、跟著 monitor 移動，拖開就取消', async () => {
  const page = await boot({ initialStore:{ characterAnimationEnabled:true, characterPanelUi:{left:50,top:60,collapsed:false} } });
  try {
    const doc = page.w.document;
    const host = doc.getElementById('catworld-character-panel');
    host.getBoundingClientRect = () => ({ left:parseFloat(host.style.left) || 0, top:parseFloat(host.style.top) || 0, width:310, height:285 });
    let mon = { left:20, top:10 };
    const monitor = doc.createElement('div'); monitor.id = 'monitor'; doc.body.append(monitor);
    monitor.getBoundingClientRect = () => ({ left:mon.left, top:mon.top, right:mon.left + 300, bottom:mon.top + 200, width:300, height:200 });
    const bar = host.shadowRoot.querySelector('.bar');
    bar.setPointerCapture = () => {};
    const drag = (fromX, fromY, toX, toY) => {
      bar.dispatchEvent(new page.w.MouseEvent('pointerdown', { button:0, clientX:fromX, clientY:fromY, bubbles:true }));
      bar.dispatchEvent(new page.w.MouseEvent('pointermove', { clientX:toX, clientY:toY }));
      bar.dispatchEvent(new page.w.MouseEvent('pointerup'));
    };
    // 放開時在 monitor 下緣 10px、左緣差 10px：貼齊下緣、左邊對齊
    drag(60, 70, 40, 230);
    assert.equal(host.style.left, '20px');
    assert.equal(host.style.top, '210px');
    assert.deepEqual({ ...page.store.characterPanelUi.dock }, { id:'monitor', side:'below', offset:0 });
    // monitor 被移走，角色面板跟著走
    mon = { left:400, top:100 };
    page.w.dispatchEvent(new page.w.Event('resize'));
    assert.equal(host.style.left, '400px');
    assert.equal(host.style.top, '300px');
    // monitor 收起來就停在最後記住的位置
    monitor.style.visibility = 'hidden';
    page.w.dispatchEvent(new page.w.Event('resize'));
    assert.equal(host.style.left, '20px');
    monitor.style.visibility = '';
    page.w.dispatchEvent(new page.w.Event('resize'));
    // 拖到離 monitor 很遠的地方：取消吸附
    drag(410, 310, 610, 410);
    assert.equal(page.store.characterPanelUi.dock, null);
    assert.equal(host.style.left, '600px');
    assert.equal(host.style.top, '400px');
  } finally { page.close(); }
});

ui('角色浮動面板獨立於主面板，可關閉重開並保存拖曳與收合狀態', async () => {
  const page = await boot({ initialStore:{ characterAnimationEnabled:true, characterPanelUi:{left:50,top:60,collapsed:false} } });
  try {
    const main = page.hosts()[0].shadowRoot;
    const host = page.w.document.getElementById('catworld-character-panel');
    const root = host.shadowRoot;
    const box = root.querySelector('.cw-character');
    assert.equal(main.querySelector('.cw-character'), null);
    assert.equal(host.style.left, '50px');
    main.querySelector('.toggle').click();
    page.output('<span>看起來野狼想殺死你！\n</span>');
    assert.ok(await waitFor(() => box.dataset.mode === 'combat', 1000));
    assert.equal(box.open, true);
    root.querySelector('[aria-label="關閉角色動畫"]').click();
    assert.equal(host.hidden, true);
    assert.equal(box.open, false);
    assert.equal(page.store.characterAnimationEnabled, false);
    page.output('<span>野狼死了。\n</span>');
    assert.ok(await waitFor(() => box.dataset.mode === 'idle', 1000));
    page.changeListeners.forEach(fn => fn({characterAnimationEnabled:{newValue:true}}, 'local'));
    assert.equal(host.hidden, false);
    assert.equal(box.open, true);
    box.open = false;
    assert.ok(await waitFor(() => page.store.characterPanelUi.collapsed, 1000));
    const bar = root.querySelector('.bar');
    bar.setPointerCapture = () => {};
    bar.dispatchEvent(new page.w.MouseEvent('pointerdown', {button:0,clientX:10,clientY:20,bubbles:true}));
    bar.dispatchEvent(new page.w.MouseEvent('pointermove', {clientX:110,clientY:140}));
    assert.equal(host.style.left, '100px');
    assert.equal(host.style.top, '120px');
    host.getBoundingClientRect = () => ({left:100,top:120,width:310,height:40});
    bar.dispatchEvent(new page.w.MouseEvent('pointerup'));
    assert.equal(page.store.characterPanelUi.left, 100);
    assert.equal(page.store.characterPanelUi.top, 120);
    Object.defineProperty(page.w,'innerWidth',{value:200,configurable:true});
    page.w.dispatchEvent(new page.w.Event('resize'));
    assert.equal(host.style.left, '0px');
  } finally { page.close(); }
});

ui('角色面板預設隱藏，設定即時開啟且主面板沒有動畫按鈕', async () => {
  const page = await boot({initialStore:{characterPanelUi:{closed:true,left:70,top:80}}});
  try {
    const host = page.w.document.getElementById('catworld-character-panel');
    assert.equal(host.hidden,true);
    assert.equal(page.hosts()[0].shadowRoot.querySelector('.character-open'),null);
    page.changeListeners.forEach(fn => fn({characterAnimationEnabled:{newValue:true}}, 'local'));
    assert.equal(host.hidden,false);
    assert.equal(host.style.left,'70px');
    assert.equal(host.shadowRoot.querySelector('.cw-character').open,true);
    page.w.chrome.runtime.id = undefined;
    assert.ok(await waitFor(() => !host.isConnected, 2000), '擴充功能失效時移除舊浮動面板');
  } finally { page.close(); }
});

ui('換房間清除舊對手，同房間位置更新不會中斷戰鬥', async () => {
  const page = await boot({ scale:10 });
  const locate = code => page.w.dispatchEvent(new page.w.MessageEvent('message', {
    source:page.w, data:{source:'catworld-auto-command/gmcp',type:'room.location',data:JSON.stringify({map:'t',code}),t:Date.now()},
  }));
  try {
    const box = page.w.document.getElementById('catworld-character-panel').shadowRoot.querySelector('.cw-character');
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
    const box = page.w.document.getElementById('catworld-character-panel').shadowRoot.querySelector('.cw-character');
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
    const box = page.w.document.getElementById('catworld-character-panel').shadowRoot.querySelector('.cw-character');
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

ui('真實面板沿用主要武器，練功 timer 播放練功但戰鬥 timer 仍需真正開戰', async () => {
  const page = await boot({ initialStore: { mainWeapon: '鞭' } });
  try {
    const root = page.hosts()[0].shadowRoot;
    const box = page.w.document.getElementById('catworld-character-panel').shadowRoot.querySelector('.cw-character');
    assert.ok(box);
    assert.equal(box.querySelector('select').value, '鞭');
    await page.w.chrome.storage.local.set({ 'triggerGroupSettings@小明': { practice: {
      rules: [{ kind:'keyword', enabled:true, pattern:'口渴', commands:['drink'], cooldown:3 }],
      requireNormal:false,
    } } });
    root.querySelector('[data-group="practice"] .tstart').click();
    assert.ok(await waitFor(async () => (await page.ask({type:'STATUS'})).triggerGroups.practice.on, 1000));
    assert.equal(box.dataset.mode, 'practice');
    page.output('<span>看起來野狼想殺死你！\n</span>');
    assert.ok(await waitFor(() => box.dataset.mode === 'combat',1000));
    page.output('<span>野狼死了。\n</span>');
    assert.ok(await waitFor(() => box.dataset.mode === 'practice',1000));
    await page.ask({ type:'STOP_TRIGGER', group:'practice' });
    assert.equal(box.dataset.mode, 'idle');
    await page.w.chrome.storage.local.set({ 'triggerGroupSettings@小明':{ combat:{
      rules:[{kind:'keyword',enabled:true,pattern:'口渴',commands:['drink'],cooldown:3}], requireNormal:false,
    } } });
    root.querySelector('[data-group="combat"] .tstart').click();
    assert.ok(await waitFor(async () => (await page.ask({type:'STATUS'})).triggerGroups.combat.on, 1000));
    assert.equal(box.dataset.mode, 'idle');
    await page.ask({type:'STOP_TRIGGER',group:'combat'});
    await page.w.chrome.storage.local.set({ 'mainWeapon@小明':'暗器' });
    page.changeListeners.forEach(listener => listener({ 'mainWeapon@小明':{ newValue:'暗器' } }, 'local'));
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

test('新增十二類圖優先於士兵與弟子，不誤套具名人物的動物稱號', () => {
  const dom = new JSDOM('<div class="body"></div>', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const player = dom.window.CatworldCharacterAnimation.attach(dom.window.document.body, 'hero.png', 'monsters.png', 'extra.png', 'batch3.png');
  const enemy = dom.window.document.querySelector('.cw-enemy');
  const cases = [['和尚','monk'],['小沙彌','monk'],['初級伊賀忍者','ninja'],['初級峨嵋派 骷髏人(emei guard)','skeleton'],
    ['黑熊','bear'],['萬獸山莊 花豹','leopard'],['沙蠍','scorpion'],['黑蜈蚣','centipede'],['鱷魚王','crocodile'],['大閘蟹','crab'],
    ['樹精(tree ghost)','tree'],['岩石怪','golem'],['恐怖妖草 食人花(t-door eatflower)','plant']];
  for (const [name, kind] of cases) {
    player.render({combat:true,opponent:{name}});
    assert.equal(enemy.dataset.kind, kind, name);
    assert.match(enemy.querySelector('.cw-enemy-art').style.backgroundImage, /batch3\.png/);
  }
  for (const name of ['銅頭鱷魚 蔣四根(jia sz gen)', '九命錦豹子 衛春華(wei chuen hua)']) {
    player.render({combat:true,opponent:{name}});
    assert.equal(enemy.dataset.kind, 'unknown', name);
  }
  player.render({combat:true,opponent:{name:'霍都'}});
  assert.equal(enemy.dataset.kind, 'huodu');
  dom.window.close();
});

test('補畫的怪物與具名對手使用第二張圖集，具名角色優先於通用分類', () => {
  const dom = new JSDOM('<div class="body"></div>', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const player = dom.window.CatworldCharacterAnimation.attach(dom.window.document.body, 'hero.png', 'monsters.png', 'monsters-extra.png');
  const enemy = dom.window.document.querySelector('.cw-enemy');
  for (const [name, kind] of [['野狗','dog'],['巨蝙蝠','bat'],['bat','bat'],['腐屍','zombie'],['沼澤腐屍','zombie'],['藍蜘','spider'],['炎蛛','spider'],['夜梟','owl'],['狂巨鼠','rat'],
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

 test('常見動物配圖與圖格正確，人物稱號和獸人不套用', () => {
  const dom = new JSDOM('<div></div>', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const player = dom.window.CatworldCharacterAnimation.attach(dom.window.document.body,'hero.png','monsters.png','extra.png','batch3.png','common.png');
  const enemy=dom.window.document.querySelector('.cw-enemy');
  const art=enemy.querySelector('.cw-enemy-art');
  const cases=[["獅子","lion"],["白猿","ape"],["巨大山豬","boar"],["梅花鹿","deer"],["雪兔","rabbit"],["玉蜂","bee"],["巨蛾","moth"],["綠蜥","lizard"],["火龜","turtle"],["大肚蛙","frog"],["深海龍蝦","lobster"],["巨型寄居蟹","hermit-crab"]];
  cases.forEach(([name,kind],i)=>{
    player.render({combat:true,opponent:{name:name+'(test id)'}});
    assert.equal(enemy.dataset.kind,kind,name);
    assert.match(art.style.backgroundImage,/common\.png/);
    assert.equal(art.style.backgroundPosition,(-i%3*128)+'px '+(-Math.floor(i/3)*128)+'px');
  });
  for(const name of ['金甲獅王 史叔剛(shi shu gang)','八手仙猿 史孟捷(shi meng jie)','玄冥二老 鹿杖客(deer staff man)','獅面人(lion man)']) {
    player.render({combat:true,opponent:{name}});
    assert.equal(enemy.dataset.kind,'unknown',name);
  }
  dom.window.close();
});

test('鳥類鬼怪獸人圖格正確，獸人優先於普通動物且不誤套鬼王', () => {
  const dom = new JSDOM('<div></div>', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const player=dom.window.CatworldCharacterAnimation.attach(dom.window.document.body,'hero.png','base.png','extra.png','batch.png','common.png','wild.png');
  const enemy=dom.window.document.querySelector('.cw-enemy');
  const art=enemy.querySelector('.cw-enemy-art');
  const cases=[["禿鷹","vulture"],["小鸛鳥","stork"],["天堂鳥","paradise-bird"],["怨靈","ghost"],["食屍鬼","ghoul"],["獸人","orc"],["狼頭人","wolfman"],["狗頭人","dogman"],["虎頭人","tigerman"],["毒磨菇","mushroom"],["仙人掌","cactus"],["螳螂","mantis"]];
  cases.forEach(([name,kind],i)=>{
    const id=['','','','','','','wolf man','dog man','tiger man'][i]||'test id';
    player.render({combat:true,opponent:{name:name+'('+id+')'}});
    assert.equal(enemy.dataset.kind,kind,name);
    assert.match(art.style.backgroundImage,/wild\.png/);
    assert.equal(art.style.backgroundPosition,(-i%3*128)+'px '+(-Math.floor(i/3)*128)+'px');
  });
  for(const [name,kind] of [['半獸人(wildhuman)','orc'],['瘟鬼(plague ghost)','ghost'],['毒蘑菇','mushroom'],['幽冥鬼王(ghost king)','unknown'],['禿鷹王 張三(zhang san)','unknown'],['野狼(wolf)','wolf'],['野狗(dog)','dog'],['老虎(tiger)','tiger']]) {
    player.render({combat:true,opponent:{name}});
    assert.equal(enemy.dataset.kind,kind,name);
  }
  dom.window.close();
});

// ---- 圖片來源：本機（開發模式）、已下載的 data URL、都沒有 ----
// 假的 background：被問到哪些圖在本機 assets/ 時回傳指定名單
function localAssets(names) {
  return message => (message?.type === 'CHARACTER_ASSETS_PROBE' ? { ok:true, local:names } : {});
}
const DATA_URL = name => `data:image/webp;base64,${Buffer.from(name).toString('base64')}`;
const panel = page => page.w.document.getElementById('catworld-character-panel').shadowRoot;

ui('動畫開著：本機有圖的用本機網址，其他用已下載的 data URL', async () => {
  const page = await boot({ initialStore:{ characterAnimationEnabled:true, 'characterAsset:monsters':DATA_URL('monsters'), 'characterAsset:battle-forest':DATA_URL('forest') }, respond:localAssets(['characters','battle-forest']) });
  try {
    const root = panel(page);
    assert.ok(await waitFor(() => root.querySelector('.cw-character-sprite')?.style.backgroundImage.includes('assets/characters.png'), 1000));
    assert.match(root.querySelector('.cw-character-stage').style.backgroundImage, /assets\/battle-forest\.png/, '本機優先於已下載的');
    page.output('<span>看起來野狼想殺死你！\n</span>');
    assert.ok(await waitFor(() => root.querySelector('.cw-enemy-art').style.backgroundImage.includes(DATA_URL('monsters')), 1000));
  } finally { page.close(); }
});

ui('動畫開著但本機與下載都沒有：不給圖、不出現 undefined，對手顯示外觀待補', async () => {
  const page = await boot({ initialStore:{ characterAnimationEnabled:true }, respond:localAssets([]) });
  try {
    const root = panel(page);
    page.output('<span>看起來野狼想殺死你！\n</span>');
    assert.ok(await waitFor(() => root.querySelector('.cw-character').dataset.mode === 'combat', 1000));
    assert.equal(root.querySelector('.cw-enemy-art').textContent, '外觀待補');
    assert.equal(root.querySelector('.cw-character-stage').style.backgroundImage, '');
    assert.equal(root.querySelector('.cw-character-sprite').style.backgroundImage, 'none');
    root.querySelector('select[aria-label="角色外觀"]').value = 'Fenrir';
    root.querySelector('select[aria-label="角色外觀"]').dispatchEvent(new page.w.Event('change', { bubbles:true }));
    assert.equal(root.querySelector('.cw-character-sprite').style.backgroundImage, 'none');
  } finally { page.close(); }
});

ui('動畫沒開：不問 background 本機有哪些圖，也不用存起來的圖', async () => {
  const page = await boot({ initialStore:{ 'characterAsset:battle-forest':DATA_URL('forest') }, respond:localAssets(['characters']) });
  try {
    assert.equal(page.messages.some(message => message.type === 'CHARACTER_ASSETS_PROBE'), false);
    assert.equal(panel(page).querySelector('.cw-character-stage').style.backgroundImage, '');
  } finally { page.close(); }
});

ui('下載完成（索引變動）後換上新圖，打開動畫時也會讀已下載的圖', async () => {
  const page = await boot({ initialStore:{ characterPanelUi:{ closed:true } }, respond:localAssets([]) });
  try {
    assert.equal(panel(page).querySelector('.cw-character-stage').style.backgroundImage, '');
    page.store['characterAsset:battle-forest'] = DATA_URL('forest');
    page.store.characterAnimationEnabled = true;
    page.changeListeners.forEach(fn => fn({ characterAnimationEnabled:{ newValue:true } }, 'local'));
    assert.ok(await waitFor(() => panel(page).querySelector('.cw-character-stage').style.backgroundImage.includes(DATA_URL('forest')), 1000));
    page.store['characterAsset:monsters'] = DATA_URL('monsters');
    page.changeListeners.forEach(fn => fn({ characterAssets:{ newValue:{ files:{ monsters:{} } } } }, 'local'));
    page.output('<span>看起來野狼想殺死你！\n</span>');
    assert.ok(await waitFor(() => panel(page).querySelector('.cw-enemy-art').style.backgroundImage.includes(DATA_URL('monsters')), 1000));
  } finally { page.close(); }
});

// ---- 下載狀態提示 ----
const status = page => panel(page).querySelector('.cw-asset-status');
const setIndex = (page, index) => {
  page.store.characterAssets = index;
  page.changeListeners.forEach(fn => fn({ characterAssets:{ newValue:index } }, 'local'));
};

ui('下載中顯示「角色圖下載中 NN%」不上色，失敗改成琥珀色提示並清掉舊上色，完成後隱藏', async () => {
  const page = await boot({ initialStore:{ characterAnimationEnabled:true, characterAssets:{ files:{}, downloading:{ done:1, total:4, at:1 } } }, respond:localAssets([]) });
  try {
    assert.ok(await waitFor(() => status(page).textContent === '角色圖下載中 25%', 1000));
    assert.equal(status(page).hidden, false);
    assert.equal(status(page).classList.contains('warn'), false);
    setIndex(page, { files:{}, downloading:{ done:3, total:4, at:1 } });
    assert.ok(await waitFor(() => status(page).textContent === '角色圖下載中 75%', 1000));
    setIndex(page, { files:{}, error:{ at:1, message:'x' } });
    assert.ok(await waitFor(() => status(page).textContent === '角色圖下載失敗，稍後重試', 1000));
    assert.equal(status(page).classList.contains('warn'), true);
    setIndex(page, { files:{}, downloading:{ done:0, total:4, at:2 } });
    assert.ok(await waitFor(() => status(page).textContent === '角色圖下載中 0%', 1000));
    assert.equal(status(page).classList.contains('warn'), false, '換成下載中要清掉琥珀色');
    setIndex(page, { files:{}, checkedAt:3 });
    assert.ok(await waitFor(() => status(page).hidden === true, 1000));
  } finally { page.close(); }
});

ui('下載狀態只在動畫開著時顯示；進度變動不重建動畫', async () => {
  const off = await boot({ initialStore:{ characterAssets:{ files:{}, error:{ at:1, message:'x' } } }, respond:localAssets([]) });
  try {
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(status(off).hidden, true);
  } finally { off.close(); }
  const page = await boot({ initialStore:{ characterAnimationEnabled:true, characterAssets:{ files:{}, downloading:{ done:0, total:2, at:1 } } }, respond:localAssets([]) });
  try {
    assert.ok(await waitFor(() => status(page).textContent === '角色圖下載中 0%', 1000));
    const sprite = panel(page).querySelector('.cw-character-sprite');
    setIndex(page, { files:{}, downloading:{ done:1, total:2, at:1 } });
    assert.ok(await waitFor(() => status(page).textContent === '角色圖下載中 50%', 1000));
    assert.equal(panel(page).querySelector('.cw-character-sprite'), sprite, '圖網址沒變就不重建');
  } finally { page.close(); }
});

ui('動畫開著的遊戲頁載入時請 background 檢查角色圖，沒開就不請', async () => {
  const on = await boot({ initialStore:{ characterAnimationEnabled:true }, respond:localAssets([]) });
  try {
    assert.ok(await waitFor(() => on.messages.some(message => message.type === 'CHARACTER_ASSETS_CHECK'), 1000));
  } finally { on.close(); }
  const off = await boot({ respond:localAssets([]) });
  try {
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(off.messages.some(message => message.type === 'CHARACTER_ASSETS_CHECK'), false);
  } finally { off.close(); }
});

test('enemySprite：和面板的對手圖同一套對應，回 3D 地圖立牌用的 { url, col, row, cols, rows }', () => {
  const dom = new JSDOM('<div></div>', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const urls = ['hero.png','m0.png','m1.png','m2.png','m3.png','m4.png','m5.png','m6.png'];
  const options = { unknownMonsterUrl:'unknown.png', redFlowerHenchmanUrl:'henchman.png', redFlowerMemberUrl:'member.png', redFlowerSeniorUrl:'senior.png' };
  const player = dom.window.CatworldCharacterAnimation.attach(dom.window.document.body, ...urls, '', {}, options);
  const plain = sprite => sprite && JSON.parse(JSON.stringify(sprite));
  assert.deepEqual(plain(player.enemySprite('野狼', 'wolf')), { url:'m0.png', col:0, row:0, cols:3, rows:2 });
  assert.deepEqual(plain(player.enemySprite('老虎')), { url:'m0.png', col:1, row:0, cols:3, rows:2 });
  assert.deepEqual(plain(player.enemySprite('藍蜘', 'spider')), { url:'m1.png', col:0, row:1, cols:3, rows:4 });
  assert.deepEqual(plain(player.enemySprite('劉正風', 'liu zheng feng')), { url:'m5.png', col:2, row:1, cols:3, rows:2 });
  assert.deepEqual(plain(player.enemySprite('征南大將軍 蒙古將軍')), { url:'m6.png', col:2, row:2, cols:3, rows:5 });
  assert.deepEqual(plain(player.enemySprite('紅花會 幫眾', 'red pupil')), { url:'member.png', col:0, row:0, cols:1, rows:1 }, '紅花會的專用圖是單張');
  assert.deepEqual(plain(player.enemySprite('紅花會 高級幫眾', 'red pupil')), { url:'senior.png', col:0, row:0, cols:1, rows:1 });
  assert.deepEqual(plain(player.enemySprite('紅花會 囉嘍', 'red pupil')), { url:'henchman.png', col:0, row:0, cols:1, rows:1 });
  assert.deepEqual(plain(player.enemySprite('無名怪', 'nobody')), { url:'unknown.png', col:0, row:0, cols:1, rows:1 }, '對不到用通用小怪圖');
  assert.deepEqual(plain(player.enemySprite('<img src=x>')), { url:'unknown.png', col:0, row:0, cols:1, rows:1 });
  assert.doesNotThrow(() => player.enemySprite(), 'no name does not throw');
  const bare = dom.window.CatworldCharacterAnimation.attach(dom.window.document.body, 'hero.png', 'm0.png');
  assert.equal(bare.enemySprite('無名怪'), null, 'no generic image: null');
  assert.equal(bare.enemySprite('老虎').url, 'm0.png');
  assert.equal(bare.enemySprite('野狗'), null, 'the sheet has no url: same as the panel, falls back to the generic image, which is missing');
  dom.window.close();
});

test('騎馬時用騎馬圖集：Mukoda 拿鞭也不換成鞭的單張圖，3D 地圖的 selfSprite 拿到騎馬圖；下馬才回鞭的單張圖', () => {
  const dom = new JSDOM('<div></div>', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const player=dom.window.CatworldCharacterAnimation.attach(dom.window.document.body,'hero.png','','','','','','','','',{
    Mukoda:{practice:'mukoda-practice.png',combat:'mukoda-combat.png',whipPractice:'whip-practice.png',whipCombat:'whip-combat.png'},
    'Mukoda・騎赤兔馬':{practice:'redhare-practice.png',combat:'redhare-combat.png',frames:8},
  });
  player.setAppearance('Mukoda');
  player.setWeapon('鞭');
  const sprite=dom.window.document.querySelector('.cw-character-sprite');
  player.render({practice:true});
  assert.ok(sprite.style.backgroundImage.includes('whip-practice.png'), 'on foot with a whip: the whip art');
  player.setMount('redhare');
  player.render({practice:true});
  assert.ok(sprite.style.backgroundImage.includes('redhare-practice.png'), 'mounted: the riding atlas, not the whip art');
  const self=player.selfSprite();
  assert.ok(self && self.url.includes('redhare-practice.png'), '3D map gets the riding atlas');
  assert.equal(self.row, dom.window.CatworldCharacterAnimation.WEAPONS.indexOf('鞭'));
  player.setMount(null);
  player.render({practice:true});
  assert.ok(sprite.style.backgroundImage.includes('whip-practice.png'), 'dismounted: back to the whip art');
  dom.window.close();
});

test('selfSprite：外觀沒有騎馬圖集（預設）又在騎馬時回 null，3D 地圖改畫方塊人騎馬；下馬或有騎馬圖集的外觀照原本的圖', () => {
  const dom = new JSDOM('<div></div>', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const player=dom.window.CatworldCharacterAnimation.attach(dom.window.document.body,'hero.png','','','','','','','','',{
    Mukoda:{practice:'mukoda-practice.png',combat:'mukoda-combat.png'},
    'Mukoda・騎白馬':{practice:'white-practice.png',combat:'white-combat.png',frames:8},
  });
  player.setAppearance('預設');
  player.render({practice:true});
  assert.ok(player.selfSprite(), 'on foot: the default figure art');
  player.setMount('white');
  player.render({practice:true});
  assert.equal(player.selfSprite(), null, 'mounted with no riding art: null so the 3D map seats a block figure on a horse');
  player.setAppearance('Mukoda');
  player.render({practice:true});
  assert.ok(player.selfSprite()?.url.includes('white-practice.png'), 'a look with riding art keeps it');
  player.setAppearance('預設');
  player.setMount(null);
  player.render({practice:true});
  assert.ok(player.selfSprite(), 'dismounted: the default figure art again');
  dom.window.close();
});

test('selfSprite：Mukoda 拿鞭（面板顯示鞭的單張圖）時，3D 地圖拿 Mukoda 圖集的鞭那一列，戰鬥用戰鬥圖集', () => {
  const dom = new JSDOM('<div></div>', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const player=dom.window.CatworldCharacterAnimation.attach(dom.window.document.body,'hero.png','','','','','','','','',{
    Mukoda:{practice:'mukoda-practice.png',combat:'mukoda-combat.png',whipPractice:'whip-practice.png',whipCombat:'whip-combat.png'},
  });
  player.setAppearance('Mukoda');
  player.setWeapon('鞭');
  const sprite=dom.window.document.querySelector('.cw-character-sprite');
  player.render({practice:true});
  assert.ok(sprite.style.backgroundImage.includes('whip-practice.png'), 'the panel keeps the whip art');
  let self=player.selfSprite();
  assert.ok(self && self.url.includes('mukoda-practice.png'), '3D gets the Mukoda atlas');
  assert.equal(self.row, dom.window.CatworldCharacterAnimation.WEAPONS.indexOf('鞭'));
  player.render({combat:true});
  self=player.selfSprite();
  assert.ok(self && self.url.includes('mukoda-combat.png'), 'in combat the combat atlas');
  dom.window.close();
});

// 3D 地圖開著時角色動畫面板收起來（3D 的立牌照樣用角色圖），關掉 3D 地圖面板就回來；設定頁的「顯示角色動畫」不受影響
ui('3D 地圖開著時角色面板收起，立牌照樣拿得到角色圖；關掉 3D 地圖面板回來', async () => {
  const page = await boot({ initialStore:{ characterAnimationEnabled:true, zapFeatures:{ map3d:true }, characterPanelUi:{left:50,top:60,collapsed:false} } });
  try {
    const host = page.w.document.getElementById('catworld-character-panel');
    assert.ok(host, 'the panel is still built');
    assert.ok(await waitFor(() => host.hidden === true), '3D map on: the panel is hidden');
    assert.equal(page.store.characterAnimationEnabled, true, 'the animation setting itself is untouched');
    const setFeatures = value => { page.store.zapFeatures = value; page.changeListeners.forEach(listener => listener({ zapFeatures:{ newValue:value } }, 'local')); };
    setFeatures({ map3d:false });
    assert.ok(await waitFor(() => host.hidden === false), '3D map off: the panel comes back');
    setFeatures({ map3d:true });
    assert.ok(await waitFor(() => host.hidden === true), '3D map on again: hidden again');
  } finally { page.close(); }
});

test('selfSprite：Fenrir、Mukoda 在天福樓一樓回泡湯圖，二樓與客店不換；其他外觀照原本的圖', () => {
  const dom = new JSDOM('<div></div>', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const player=dom.window.CatworldCharacterAnimation.attach(dom.window.document.body,'hero.png','','','','','','','','',{
    Mukoda:{practice:'mukoda-practice.png',combat:'mukoda-combat.png',bath:'mukoda-bath.png'},
  });
  player.setAppearance('Mukoda');
  player.render({practice:true,room:{innScene:'tianfu-hall'}});
  assert.deepEqual(JSON.parse(JSON.stringify(player.selfSprite())), {url:'mukoda-bath.png',cols:1,rows:1,col:0,row:0,bath:true,combat:null});
  for (const scene of ['tianfu-upstairs','roadside-inn']) {
    player.render({practice:true,room:{innScene:scene}});
    const sprite=player.selfSprite();
    assert.ok(sprite.url.includes('mukoda-practice.png') && !sprite.bath, scene+': the atlas');
  }
  player.setAppearance('');
  player.render({practice:true,room:{innScene:'tianfu-hall'}});
  const other=player.selfSprite();
  assert.ok(other && other.url.includes('hero.png') && !other.bath, 'an appearance without a bath art keeps its atlas');
  dom.window.close();
});

test('selfSprite：Fenrir、Mukoda 在窩夫樓回泡湯圖（單格、bath），離開後回原本的圖集；其他外觀在窩夫樓照原本的圖', () => {
  const dom = new JSDOM('<div></div>', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  const player=dom.window.CatworldCharacterAnimation.attach(dom.window.document.body,'hero.png','','','','','','','','',{
    Mukoda:{practice:'mukoda-practice.png',combat:'mukoda-combat.png',bath:'mukoda-bath.png'},
    Fenrir:{practice:'fenrir-practice.png',combat:'fenrir-combat.png',bath:'fenrir-bath.png'},
  });
  const inn={innScene:'inn-spring'};
  player.setAppearance('Mukoda');
  player.render({practice:true,room:inn});
  assert.deepEqual(JSON.parse(JSON.stringify(player.selfSprite())), {url:'mukoda-bath.png',cols:1,rows:1,col:0,row:0,bath:true,combat:null});
  player.render({practice:true});
  const away=player.selfSprite();
  assert.ok(away.url.includes('mukoda-practice.png') && !away.bath, 'left the inn: the atlas again');
  player.setAppearance('Fenrir');
  player.render({practice:true,room:inn});
  assert.deepEqual(JSON.parse(JSON.stringify(player.selfSprite())), {url:'fenrir-bath.png',cols:1,rows:1,col:0,row:0,bath:true,combat:null});
  player.setAppearance('');
  player.render({practice:true,room:inn});
  const other=player.selfSprite();
  assert.ok(other && other.url.includes('hero.png') && !other.bath, 'an appearance without a bath art keeps its atlas');
  dom.window.close();
});

test('坐騎偵測用自己的 ID：l <ID> 的角色列決定坐騎，sc 的人物名稱列、別人的列、沒有 ID 時都不動', () => {
  const dom = new JSDOM('', {runScripts:'outside-only'});
  dom.window.eval(fs.readFileSync('catworld-auto-command/character-animation.js','utf8'));
  let id = '';
  const tracker = dom.window.CatworldCharacterAnimation.createMountTracker(() => id);
  assert.equal(tracker.feed('> l ming\n「稱號」小明騎著白馬(ming)\n'), false, 'own ID unknown');
  id = 'Ming';
  assert.equal(tracker.feed('> l mukoda\n「稱號」穆寇達騎著白馬(mukoda)\n'), false, 'someone else');
  assert.equal(tracker.mount(), null);
  assert.equal(tracker.feed('> l ming\n'), false);
  assert.equal(tracker.feed('人物名稱：「稱號」小明騎著白馬(ming)\n'), false, 'the sc name line');
  assert.equal(tracker.feed('「稱號」小明騎著赤兔馬(ming)\n'), true);
  assert.equal(tracker.mount(), 'redhare');
  assert.equal(tracker.feed('> l ming\n「稱號」小明(ming)\n'), true, 'looked again: on foot');
  assert.equal(tracker.mount(), null);
  assert.equal(tracker.feed('你翻身騎到白馬的背上。\n'), true);
  assert.equal(tracker.mount(), 'white');
  assert.equal(tracker.set('white'), false, 'same horse');
  assert.equal(tracker.set('holy'), true);
  assert.equal(tracker.mount(), 'holy');
  assert.equal(tracker.set(null), true);
  assert.equal(tracker.feed('你翻身騎到白馬的背上。\n'), true);
  assert.equal(tracker.feed('你從白馬的背上跳了下來\n'), true);
  assert.equal(tracker.mount(), null);
  dom.window.close();
});
