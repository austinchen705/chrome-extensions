const assert = require('node:assert/strict');
const { ui, boot, waitFor } = require('../../helpers/game-page');

ui('窩夫樓兩層依房名顯示溫泉，離店時恢復城鎮背景', async () => {
  const spring = 'data:image/png;base64,YQ==';
  const roadside = 'data:image/png;base64,Yg==';
  const page = await boot({initialStore:{characterAnimationEnabled:true,'characterAsset:battle-inn-spring':spring,'characterAsset:battle-roadside-inn':roadside}});
  try {
    page.w.CatworldMapCollect.setLocationSource(()=>({area:'mongol',room:'r1',areaName:'蒙古城'}));
    const stage = () => page.w.document.getElementById('catworld-character-panel')?.shadowRoot.querySelector('.cw-character-stage');
    for (const title of ['窩夫樓','窩夫樓二樓']) {
      page.output('<span>' + title + ' - \n</span>');
      assert.ok(await waitFor(()=>stage()?.style.backgroundImage.includes(spring),1500));
      page.output('<span>客店 - \n    z.z.Z.ZZZ\n    這裡明顯的出口是 west 和 up。\n  蘇福(sufu)</span>');
      assert.ok(await waitFor(()=>stage()?.style.backgroundImage.includes(roadside),1500));
      page.output('<span>蒙古大街 - \n</span>');
      assert.ok(await waitFor(()=>stage()?.dataset.scene === 'town',1500));
    }
  } finally { page.close(); }
});
ui('天福樓進店、上下樓與離店會切換背景', async () => {
  const hall = 'data:image/png;base64,Yw==', upstairs = 'data:image/png;base64,ZA==';
  const page = await boot({initialStore:{characterAnimationEnabled:true,'characterAsset:battle-tianfu-hall':hall,'characterAsset:battle-tianfu-upstairs':upstairs}});
  try {
    page.w.CatworldMapCollect.setLocationSource(()=>({area:'city',room:'r1',areaName:'城鎮'}));
    const stage = () => page.w.document.getElementById('catworld-character-panel')?.shadowRoot.querySelector('.cw-character-stage');
    for (const [title,image] of [['天福樓',hall],['天福樓二樓',upstairs],['天福樓',hall]]) {
      page.output('<span>'+title+' - \n</span>');
      assert.ok(await waitFor(()=>stage()?.style.backgroundImage.includes(image),1500));
    }
    page.output('<span>大街 - \n</span>');
    assert.ok(await waitFor(()=>stage()?.dataset.scene === 'town',1500));
  } finally { page.close(); }
});

ui('載入時從既有輸出的最後一個房名顯示天福樓二樓', async () => {
  const image = 'data:image/png;base64,ZA==';
  const page = await boot({
    preload: "document.getElementById('message').innerHTML = '天福樓 - <br>u<br><span>天福樓二樓</span> - <br>  狗肉(meat)'",
    initialStore: { characterAnimationEnabled: true, 'characterAsset:battle-tianfu-upstairs': image }
  });
  try {
    assert.ok(await waitFor(() => page.w.document.getElementById('catworld-character-panel')?.shadowRoot.querySelector('.cw-character-stage')?.style.backgroundImage.includes(image),1500));
  } finally { page.close(); }
});

ui('客店上下樓切換客房與大堂', async () => {
  const assets = { 'roadside-inn':'data:image/png;base64,YQ==', 'guest-room':'data:image/png;base64,Yg==' };
  const page = await boot({initialStore:{characterAnimationEnabled:true,...Object.fromEntries(Object.entries(assets).map(([name,url])=>['characterAsset:battle-'+name,url]))}});
  try {
    for (const [title,scene] of [['客店','roadside-inn'],['客房','guest-room'],['客店','roadside-inn']]) {
      page.output('<span>'+title+' - \n</span>');
      assert.ok(await waitFor(()=>page.w.document.getElementById('catworld-character-panel')?.shadowRoot.querySelector('.cw-character-stage')?.style.backgroundImage.includes(assets[scene]),1500));
    }
  } finally { page.close(); }
});
