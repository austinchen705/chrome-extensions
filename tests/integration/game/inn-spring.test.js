const assert = require('node:assert/strict');
const { ui, boot, waitFor } = require('../../helpers/game-page');

ui('窩夫樓兩層依房名顯示溫泉，離店時恢復城鎮背景', async () => {
  const spring = 'data:image/png;base64,YQ==';
  const page = await boot({initialStore:{characterAnimationEnabled:true,'characterAsset:battle-inn-spring':spring}});
  try {
    page.w.CatworldMapCollect.setLocationSource(()=>({area:'mongol',room:'r1',areaName:'蒙古城'}));
    const stage = () => page.w.document.getElementById('catworld-character-panel')?.shadowRoot.querySelector('.cw-character-stage');
    for (const title of ['窩夫樓','窩夫樓二樓']) {
      page.output('<span>' + title + ' - \n</span>');
      assert.ok(await waitFor(()=>stage()?.style.backgroundImage.includes(spring),1500));
      page.output('<span>蒙古大街 - \n</span>');
      assert.ok(await waitFor(()=>stage()?.dataset.scene === 'town',1500));
    }
  } finally { page.close(); }
});
