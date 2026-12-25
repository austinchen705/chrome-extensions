// 面板「巡怪」列的「選怪」：展開一份勾選清單，列出地圖目前顯示的區域蒐集到的怪（可以勾多隻），勾選的結果依區域記在
// chrome.storage.local.mapHuntPicks（{ 區域代號: [名稱(ID)…] }），下次同一區域自動帶出。巡怪開始時由 content.js 讀這份勾選。
// 地圖視窗標題列的下拉選單（map-collect.js）維持原樣，只用來在地圖上標紅。
(() => {
if (globalThis.CatworldMapHuntUI) return;

const PICKS_KEY = 'mapHuntPicks';
// 不能 fight 的怪（[名稱(ID)…]，不分區域）：巡怪被拒戰時自動加，選怪清單可以手動標、取消；巡怪對它們直接用「怪不想打時用的指令」開打
const NO_FIGHT_KEY = 'mapHuntNoFight';
const noFightList = value => (Array.isArray(value) ? [...new Set(value.filter(name => typeof name === 'string' && name))] : []);

// 地圖目前顯示的區域代號（沒有 .invisible 的那個 m-區域）；沒有地圖回空字串
const visibleArea = doc => (doc.querySelector('#map_wrapper > div[id^="m-"]:not(.invisible)')?.id || '').slice(2);

// 某區域已勾選的怪（只收字串）
const pickedFor = (picks, area) => (Array.isArray(picks?.[area]) ? picks[area].filter(name => typeof name === 'string') : []);

// 某區域蒐集到的怪（去重、排序）
const mobsOfArea = (store, area) => [...new Set(globalThis.CatworldMapCollect.rows(store).filter(row => row.area === area).flatMap(row => row.mobs))]
  .sort((a, b) => a.localeCompare(b));

// 在「巡怪」列加一顆「選怪」按鈕與它下面的勾選清單。deps：readStore（含內建的蒐集資料）、readPicks、writePicks、readNoFight、writeNoFight、readBatch（依怪分批有沒有開）、relayout
function attach(root, deps) {
  const line = root.querySelector('.hunt-line');
  const mini = line.querySelector('.mini');
  const button = document.createElement('button');
  button.className = 'hpick';
  button.title = '勾選要巡的怪（可以多隻）';
  mini.prepend(button);
  const box = document.createElement('div');
  box.className = 'line hunt-pick';
  box.hidden = true;
  const list = document.createElement('div');
  list.className = 'hunt-pick-list';
  const label = document.createElement('span');
  label.className = 't';
  const body = document.createElement('span');
  body.className = 's';
  body.append(list);
  box.append(label, body);
  line.after(box);
  let area = '';
  let picked = []; // 勾的先後：勾了加在最後、取消就拿掉；清單的顯示順序不變
  let batched = false; // 「依怪分批」開著時，已勾的怪旁邊標第幾批（＝勾選的先後）
  const batchMarks = new Map();
  const showBatch = () => batchMarks.forEach((mark, name) => { mark.textContent = batched && picked.includes(name) ? ` 第 ${picked.indexOf(name) + 1} 批` : ''; });
  // 連續勾幾個時，寫入要一個接一個（各自先讀再寫，同時進行會互相蓋掉）
  let saving = Promise.resolve();
  const showCount = () => { button.textContent = picked.length ? `選怪（${picked.length}）` : '選怪'; };
  showCount();

  async function refresh() {
    area = deps.currentArea?.() || visibleArea(document); // 有伺服器的位置就用它的區域，地圖視窗關著也行
    const store = await deps.readStore();
    const mobs = area ? mobsOfArea(store, area) : [];
    picked = pickedFor(await deps.readPicks(), area).filter(name => mobs.includes(name));
    const noFight = new Set(noFightList(await deps.readNoFight?.()));
    batched = (await deps.readBatch?.()) === true;
    batchMarks.clear();
    showCount();
    if (!mobs.length) {
      list.textContent = area ? '這個區域還沒有蒐集到怪（走過去、看到怪物行就會記下來）' : '讀不到目前的區域（地圖視窗沒有開，伺服器也還沒給位置）';
      deps.relayout();
      return;
    }
    list.replaceChildren(...mobs.map(name => {
      const row = document.createElement('label');
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.value = name;
      check.checked = picked.includes(name);
      check.addEventListener('change', async () => {
        picked = check.checked ? [...picked.filter(mob => mob !== name), name] : picked.filter(mob => mob !== name);
        showCount();
        showBatch();
        const mine = picked.slice();
        const where = area;
        saving = saving.then(async () => {
          const saved = await deps.readPicks();
          await deps.writePicks({ ...(saved && typeof saved === 'object' ? saved : {}), [where]: mine });
        }).catch(error => console.error('[catworld] 勾選存不進去', error));
      });
      const batchMark = document.createElement('span');
      batchMark.className = 'hbatch';
      batchMarks.set(name, batchMark);
      row.append(check, ` ${name}`, batchMark);
      // 不能 fight 的標記：按鈕放在 label 外面，按了不會順便勾選
      const mark = document.createElement('button');
      mark.className = 'hnofight';
      const paint = () => {
        const on = noFight.has(name);
        mark.textContent = on ? '直接 kill' : '可 fight';
        mark.classList.toggle('on', on);
        mark.title = on ? '標成不能 fight：巡怪直接用「怪不想打時用的指令」開打。按一下取消' : '按一下標成不能 fight';
      };
      paint();
      mark.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        const on = !noFight.has(name);
        if (on) noFight.add(name); else noFight.delete(name);
        paint();
        saving = saving.then(async () => {
          const saved = new Set(noFightList(await deps.readNoFight()));
          if (on) saved.add(name); else saved.delete(name);
          await deps.writeNoFight([...saved]);
        }).catch(error => console.error('[catworld] 不能 fight 的標記存不進去', error));
      });
      const wrap = document.createElement('div');
      wrap.className = 'hunt-pick-row';
      wrap.append(row, mark);
      return wrap;
    }));
    showBatch();
    deps.relayout();
  }
  button.addEventListener('click', () => {
    box.hidden = !box.hidden;
    if (!box.hidden) refresh().catch(() => {});
    else deps.relayout();
  });
  // 清單關著時也要讓按鈕上的數字對：載入時算一次
  refresh().catch(() => {});
  return { refresh };
}

globalThis.CatworldMapHuntUI = { PICKS_KEY, NO_FIGHT_KEY, noFightList, visibleArea, pickedFor, mobsOfArea, attach };
})();
