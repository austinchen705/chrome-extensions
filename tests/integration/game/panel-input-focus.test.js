const assert = require('node:assert/strict');
const { ui, boot } = require('../../helpers/game-page');

ui('角色選單在自動送指令期間不失焦，遊戲全選指令也不關閉選單', async () => {
  const page = await boot({initialStore:{characterAnimationEnabled:true}});
  try {
    const root = page.w.document.getElementById('catworld-character-panel').shadowRoot;
    const input = page.w.document.querySelector('#input');
    const originalFocus = input.focus;
    const originalSelect = input.select;
    input.form.addEventListener('submit', () => { input.focus(); input.select(); });
    for (const label of ['角色外觀', '武器']) {
      const select = root.querySelector(`[aria-label="${label}"]`);
      select.focus();
      let blurs = 0;
      select.addEventListener('blur', () => { blurs++; });
      const result = await page.ask({type:'TEST',command:'look'});
      assert.equal(result.ok,true);
      assert.equal(blurs,0,`${label} 不可先失焦再恢復`);
      assert.equal(root.activeElement,select);
      assert.equal(page.sent.at(-1),'look');
      assert.equal(input.focus,originalFocus);
      assert.equal(input.select,originalSelect);
      assert.equal(input.disabled,false);
    }
  } finally { page.close(); }
});

ui('怪物、解謎、拜師搜尋在新輸出及自動送指令後保留焦點與選取文字', async () => {
  const page = await boot({initialStore:{zapFeatures:{mobs:true,riddles:true,masters:true}}});
  try {
    const root = page.hosts()[0].shadowRoot;
    const gameInput = page.w.document.querySelector('#input');
    for (const selector of ['.zap-tools input[type=search]', '.rd-tools input[type=search]', '.mt-tools input[type=search]']) {
      const search = root.querySelector(selector);
      assert.ok(search,selector);
      search.value = '搜尋測試文字'; search.focus(); search.setSelectionRange(1,4);
      page.output('<span>路人走了過來。\n</span>');
      await new Promise(resolve=>setTimeout(resolve,30));
      assert.ok(root.activeElement === search, '單純新訊息不移走搜尋焦點');
      gameInput.value = '尚未送出的指令';
      const result = await page.ask({type:'TEST',command:'look'});
      assert.equal(result.ok,true);
      assert.ok(root.activeElement === search, selector+' 自動送指令後仍聚焦');
      assert.equal(search.value,'搜尋測試文字');
      assert.equal(search.selectionStart,1);
      assert.equal(search.selectionEnd,4);
      assert.equal(gameInput.value,'尚未送出的指令');
    }
    gameInput.focus();
    await page.ask({type:'TEST',command:'look'});
    assert.ok(page.w.document.activeElement === gameInput);
  } finally {page.close();}
});

ui('編輯遊戲巨集視窗時，自動送指令後焦點與選取文字留在巨集的輸入框', async () => {
  const page = await boot();
  try {
    const doc = page.w.document;
    const table = doc.createElement('div');
    table.id = 'macro_table';
    table.innerHTML = '<input class="command" value="kill rat;get all">';
    doc.body.append(table);
    const macro = table.querySelector('.command');
    const gameInput = doc.querySelector('#input');
    gameInput.form.addEventListener('submit', () => { gameInput.focus(); gameInput.select(); });
    macro.focus(); macro.setSelectionRange(2, 6);
    let blurs = 0;
    macro.addEventListener('blur', () => { blurs++; });
    const result = await page.ask({type:'TEST',command:'look'});
    assert.equal(result.ok,true);
    assert.equal(page.sent.at(-1),'look');
    assert.ok(doc.activeElement === macro, '巨集輸入框仍聚焦');
    assert.equal(blurs,0,'不可先失焦再恢復');
    assert.equal(macro.selectionStart,2);
    assert.equal(macro.selectionEnd,6);
    assert.equal(macro.value,'kill rat;get all');
    assert.equal(gameInput.disabled,false);
  } finally {page.close();}
});
ui('六脈神劍物品清單的購買指令框：新輸出與自動送指令後保留焦點與選取文字', async () => {
  const riddles = [{ id: 'a/習得六脈神劍', category: 'a', name: '習得六脈神劍', condition: '無', difficulty: '難', reward: '技能', hint: '', page: 'qu1-7.htm', shared: [] }];
  const pages = { 'qu1-7.htm': { preamble: '', text: '網站原文', steps: [] } };
  const respond = message => message.type === 'ZAP_RIDDLES' ? { ok: true, riddles, pages } : message.type === 'ZAP_RIDDLE_SHARED' ? { ok: true, steps: {} } : {};
  const page = await boot({ initialStore: { zapFeatures: { riddles: true } }, respond });
  try {
    const root = page.hosts()[0].shadowRoot;
    const wait = async check => { for (let i = 0; i < 300 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 10)); return check(); };
    root.querySelector('.rd-open').click();
    assert.ok(await wait(() => root.querySelector('.rd-row')));
    root.querySelector('.rd-row').click();
    const button = label => [...root.querySelectorAll('.rd-btn')].find(item => item.textContent === label);
    assert.ok(await wait(() => button('物品清單')));
    button('物品清單').click();
    const field = root.querySelector('.rd-buy');
    assert.ok(field);
    field.value = 'buy wine'; field.focus(); field.setSelectionRange(1, 4);
    let blurs = 0;
    field.addEventListener('blur', () => { blurs++; });
    page.output('<span>路人走了過來。\n</span>');
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.ok(root.activeElement === field, '單純新訊息不移走焦點');
    const result = await page.ask({ type: 'TEST', command: 'look' });
    assert.equal(result.ok, true);
    assert.ok(root.activeElement === field, '自動送指令後仍聚焦');
    assert.equal(blurs, 0, '不可先失焦再恢復');
    assert.equal(field.selectionStart, 1);
    assert.equal(field.selectionEnd, 4);
  } finally { page.close(); }
});
