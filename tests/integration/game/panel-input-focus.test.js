const assert = require('node:assert/strict');
const { ui, boot } = require('../../helpers/game-page');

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
