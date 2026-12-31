// 面板的「解謎」列：清單（依經驗與內力分組）、步驟檢視、補指令、一步一步送出、已解過、匯出匯入。
// 資料由 background 提供（ZAP_RIDDLES），這裡只負責畫面。UI 放在面板的 shadow DOM 內，
// 頁面層級的 MutationObserver 與 body.textContent 看不到，不會被當成遊戲輸出或驗證碼提示。
//
// 「送出」只呼叫 deps.startSteps（content.js 的 startMacro）：走共用送出佇列，算 active()、
// 驗證碼時被取消，面板的「巨集」列有停止鈕；這裡不直接碰遊戲的輸入框。
(() => {
if (globalThis.CatworldZapRiddleUI) return;

const R = globalThis.CatworldZapRiddles;
const S = globalThis.CatworldScholar;
const EDITS_KEY = 'riddleCommands';
const DONE_KEY = 'riddleDone';
const ITEM_PAGE = 'qu1-7.htm'; // 六脈神劍（書生物品表）那一頁
const CATEGORY_LABEL = { buy: '買', pick: '撿', kill: '殺怪', identify: '鑑定', riddle: '解謎' };
const GROUP_LABEL = { ok: '條件夠', check: '條件需自行確認', unmet: '條件未達' };

const STYLE = `
  .rd-box { padding: 4px 0 8px; }
  .rd-box[hidden], .rd-io[hidden], .rd-edit[hidden] { display: none; }
  .rd-tools { display: flex; align-items: center; gap: 6px; padding-bottom: 6px; font-size: 14px; color: #bbb; flex-wrap: wrap; }
  .rd-tools input[type=search] { all: unset; flex: 1; min-width: 90px; padding: 3px 8px; border-radius: 6px; background: #3a3a3e; color: #eee; user-select: text; }
  .rd-tools label { white-space: nowrap; cursor: pointer; }
  .rd-btn { all: unset; cursor: pointer; padding: 2px 10px; border-radius: 6px; background: #3a3a3e; color: #eee; font-size: 13px; font-weight: 600; }
  .rd-btn:hover { background: #4a4a50; }
  .rd-btn[disabled] { opacity: .35; cursor: default; }
  .rd-main { max-height: 320px; overflow: auto; font-size: 14px; user-select: text; }
  .rd-group { color: #bbb; font-weight: 700; padding: 6px 0 2px; }
  .rd-row { padding: 3px 4px; border-top: 1px solid #3a3a3e; overflow-wrap: anywhere; cursor: pointer; }
  .rd-row:hover { background: #2c2c32; }
  .rd-name { cursor: pointer; font-weight: 600; color: #8cc4ff; }
  .rd-meta { color: #999; font-size: 13px; }
  .rd-step { padding: 5px 0; border-top: 1px solid #3a3a3e; overflow-wrap: anywhere; }
  .rd-cmd { font-family: ui-monospace, Consolas, monospace; font-size: 13px; color: #9fe0b0; padding: 2px 0; }
  .rd-warn { color: #ffb347; font-size: 13px; }
  .rd-text { white-space: pre-wrap; color: #ccc; font-size: 13px; }
  .rd-edit textarea, .rd-io textarea { all: unset; box-sizing: border-box; width: 100%; min-height: 54px; padding: 4px 6px; border-radius: 6px; background: #3a3a3e; color: #eee; font: 13px ui-monospace, Consolas, monospace; white-space: pre-wrap; user-select: text; }
  .rd-actions { display: flex; gap: 6px; padding-top: 3px; }
  .rd-buy { all: unset; box-sizing: border-box; flex: 1; min-width: 0; padding: 2px 6px; border-radius: 6px; background: #3a3a3e; color: #eee; font: 13px ui-monospace, Consolas, monospace; user-select: text; }
  .rd-buy::placeholder { color: #777; }
  .rd-note { color: #ffb347; font-size: 13px; padding-top: 4px; }
  .rd-note.rd-bad { color: #ff8a7a; font-weight: 600; }
  .rd-note.rd-ok { color: #bbb; }
`;

const el = (name, props = {}, ...children) => {
  const node = Object.assign(document.createElement(name), props);
  children.flat().forEach(child => node.append(child));
  return node;
};

// 面板其他地方為了不搶遊戲輸入框的游標擋掉 mousedown，輸入框要放行；click 也要擋（遊戲的 window.onclick 會把游標搶回
// 遊戲輸入框，type 是 text／password 以外都會）；打字也不讓遊戲的快捷鍵收到
function typable(node) {
  ['mousedown', 'click'].forEach(type => node.addEventListener(type, event => event.stopPropagation()));
  ['keydown', 'keyup', 'keypress'].forEach(type => node.addEventListener(type, event => event.stopPropagation()));
  return node;
}

// 清單與提示裡的文字要能選取複製：面板其他地方擋掉 mousedown（不搶遊戲輸入框的游標）會讓選取開不了，所以文字區域放行；
// click 也不傳給遊戲（它的 window.onclick 會把游標搶回輸入框、選取跟著消失）。按鈕與輸入框維持原樣
function selectable(node) {
  const plain = event => !event.target.closest?.('button, input, textarea, label, a');
  ['mousedown', 'click'].forEach(type => node.addEventListener(type, event => { if (plain(event)) event.stopPropagation(); }));
  return node;
}

function attach(root, { readStats, startSteps, readInventory, readBags, characterName, runMacro, stopMacros }) {
  const style = el('style', { textContent: STYLE });
  const row = el('div', { className: 'line' },
    el('span', { className: 't', textContent: '解謎' }),
    el('span', { className: 's rd-status' }),
    el('span', { className: 'mini' }, el('button', { className: 'rd-open', textContent: '解謎清單' })));
  const search = typable(el('input', { type: 'search', placeholder: '搜尋謎、提示、獎勵' }));
  const showDone = el('input', { type: 'checkbox' });
  const exportButton = el('button', { className: 'rd-btn', textContent: '匯出' });
  const importButton = el('button', { className: 'rd-btn', textContent: '匯入' });
  const main = selectable(el('div', { className: 'rd-main' }));
  const ioText = typable(el('textarea', { placeholder: '貼上匯出的 JSON' }));
  const ioApply = el('button', { className: 'rd-btn', textContent: '確認匯入' });
  const io = el('div', { className: 'rd-io', hidden: true }, ioText, el('div', { className: 'rd-actions' }, ioApply));
  const note = el('div', { className: 'rd-note' });
  const box = el('div', { className: 'rd-box', hidden: true },
    el('div', { className: 'rd-tools' }, search, el('label', {}, showDone, ' 顯示已解過'), exportButton, importButton),
    io, note, main);
  root.append(style);
  root.querySelector('.body').append(row, box);

  const status = row.querySelector('.rd-status');
  let data = null;
  let edits = {};
  let done = {};
  let current = null;
  let fullPage = false;
  let tab = 'page'; // 六脈神劍那一頁：page（網站文字）或 items（物品清單）
  let owned = null; // 讀過身上後：{ 物品名: { have, qty, id } }
  let buyMacros = {}; // 玩家自己存的：物品名 → 購買指令（所有角色共用）；實際用的是 effectiveBuy()（內建預設墊底）
  const effectiveBuy = () => S.effectiveBuyMacros(buyMacros, S.BUY_DEFAULTS);
  let running = false; // 正在跑購買指令
  let stopped = false; // 按了停止：後面的都不送

  const send = async message => {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch (error) {
      return { ok: false, error: error.message };
    }
  };
  // 驗證、錯誤、警告的訊息標出來：error 紅、warn 琥珀（rd-note 原本的顏色）、一般訊息灰；換新訊息時舊的上色一起清掉
  const say = (text, level = 'info') => {
    note.textContent = text;
    note.classList.toggle('rd-bad', level === 'error');
    note.classList.toggle('rd-ok', level === 'info');
  };
  const persist = async () => {
    try {
      await chrome.storage.local.set({ [EDITS_KEY]: edits, [DONE_KEY]: done });
    } catch (error) {
      say(`儲存失敗：${error.message}`, 'error');
    }
  };

  // ---- 清單 ----
  function riddleRow(riddle) {
    const check = el('input', { type: 'checkbox', checked: Boolean(done[riddle.id]), title: '已解過' });
    check.addEventListener('change', () => {
      done = { ...done };
      if (check.checked) done[riddle.id] = true;
      else delete done[riddle.id];
      persist();
      renderList();
    });
    const name = el('span', { className: 'rd-name', textContent: riddle.name });
    const meta = [riddle.condition && `條件：${riddle.condition}`, riddle.hint, riddle.reward && `獎勵：${riddle.reward}`].filter(Boolean).join('　');
    const row = el('div', { className: 'rd-row', title: '點一下看步驟' }, check, ' ', name, ` ${riddle.difficulty} ›`, el('div', { className: 'rd-meta', textContent: meta }));
    // 整列都可以點（勾選框是「已解過」，不算）
    row.addEventListener('click', event => {
      if (event.target === check) return;
      current = riddle;
      fullPage = false;
      tab = 'page';
      say('');
      renderDetail();
    });
    return row;
  }

  function renderList() {
    current = null;
    const stats = readStats();
    const missing = [!Number.isFinite(stats.exp) && '經驗', !Number.isFinite(stats.force) && '內力'].filter(Boolean);
    status.textContent = missing.length
      ? `讀不到${missing.join('、')}，需要${missing.join('、')}的條件都歸「需自行確認」`
      : `經驗 ${stats.exp}　內力上限 ${stats.force}`;
    const visible = R.searchRiddles(data.riddles, search.value).filter(riddle => showDone.checked || !done[riddle.id]);
    const groups = R.groupRiddles(visible, stats);
    main.replaceChildren();
    ['ok', 'check', 'unmet'].forEach(key => {
      main.append(el('div', { className: 'rd-group', textContent: `${GROUP_LABEL[key]}（${groups[key].length}）` }));
      groups[key].forEach(riddle => main.append(riddleRow(riddle)));
    });
  }

  // ---- 六脈神劍的物品清單 ----
  // 讀 i、對照清單打勾；同時依角色記下每樣物品的英文 id（之後給書生用），不同分頁改同一個鍵時以最新讀到的為準
  async function readBody() {
    say('讀取身上物品…');
    const text = await readInventory();
    if (!/載重\s*\d+/.test(text)) {
      say('沒有讀到身上物品（i 沒有回應）', 'error');
      return;
    }
    // 設定了袋子就接著讀 l <袋子>；袋子沒回應的列在最後的訊息裡
    const bags = readBags ? await readBags() : [];
    const silent = bags.filter(entry => !entry.text.trim()).map(entry => entry.bag);
    const matches = globalThis.CatworldScholar.matchInventory(globalThis.CatworldScholarItems, text, bags);
    owned = Object.fromEntries(matches.map(match => [match.name, match]));
    const ids = Object.fromEntries(matches.filter(match => match.id).map(match => [match.name, match.id]));
    const who = characterName();
    if (who) {
      try {
        const key = globalThis.CatworldScholar.ITEM_IDS_KEY;
        const all = (await chrome.storage.local.get(key))[key] ?? {};
        await chrome.storage.local.set({ [key]: { ...all, [who]: { ...all[who], ...ids } } });
      } catch (error) {
        say(`儲存物品 id 失敗：${error.message}`, 'error');
      }
    }
    const missing = matches.filter(match => !match.have).length;
    if (current) renderDetail();
    const silentNote = silent.length ? `；袋子 ${silent.join('、')} 沒有回應` : '';
    say(`身上${bags.length ? '和袋子' : ''}有 ${matches.length - missing} 樣，缺 ${missing} 樣${silentNote}`, missing || silent.length ? 'warn' : 'info');
  }

  // 購買指令：每一樣先 recall、再跑那一列，等巨集送完才跑下一樣；全部跑完重讀 i。停止後不再送任何指令、也不重讀
  async function runNames(names) {
    running = true;
    stopped = false;
    renderDetail();
    let ok = true;
    for (const name of names) {
      if (stopped) break;
      say(`執行：${name}…`);
      ok = await runMacro(S.buyMacroText(effectiveBuy()[name]));
      if (!ok || stopped) break;
    }
    running = false;
    if (stopped) say('已停止，後面的沒有送', 'warn');
    else if (!ok) say('沒有執行完：巨集格式不對，或被取消（驗證碼、停止一切）', 'error');
    if (stopped || !ok) {
      if (current) renderDetail();
      return;
    }
    if (current) renderDetail();
    await readBody();
  }
  const saveBuyMacros = async () => {
    try {
      await chrome.storage.local.set({ [S.BUY_KEY]: buyMacros });
    } catch (error) {
      say(`儲存失敗：${error.message}`, 'error');
    }
  };

  function renderItems() {
    const read = el('button', { className: 'rd-btn', textContent: '讀身上' });
    read.addEventListener('click', () => {
      read.disabled = true;
      readBody().finally(() => { read.disabled = false; });
    });
    const runMissing = el('button', { className: 'rd-btn', textContent: '把缺的都跑一遍', disabled: running });
    runMissing.addEventListener('click', () => {
      if (running) return;
      if (!owned) { say('先按「讀身上」，才知道缺什麼', 'warn'); return; }
      const names = S.missingToRun(globalThis.CatworldScholarItems, owned, effectiveBuy());
      if (!names.length) { say('沒有要跑的：缺的物品都沒有填指令，或都已經有了', 'warn'); return; }
      runNames(names);
    });
    const stop = el('button', { className: 'rd-btn', textContent: '停止', hidden: !running });
    stop.addEventListener('click', () => { stopped = true; stopMacros(); });
    read.disabled = running;
    main.append(el('div', { className: 'rd-actions' }, read, runMissing, stop));
    const macros = effectiveBuy();
    globalThis.CatworldScholarItems.forEach(([name, category, ways]) => {
      const mine = owned?.[name];
      const mark = !mine ? '' : mine.have ? `${mine.qty ? `✓ ×${mine.qty}　` : '✓ '}${(mine.bags ?? []).map(entry => `袋子 ${entry.bag} ×${entry.qty}　`).join('')}` : '缺　';
      const field = typable(el('input', { className: 'rd-buy', type: 'text', value: macros[name] ?? '', placeholder: '購買指令（; 分隔，可寫 @巨集 N）' }));
      const go = el('button', { className: 'rd-btn', textContent: '執行', hidden: !field.value.trim(), disabled: running });
      field.addEventListener('input', () => { go.hidden = !field.value.trim(); });
      field.addEventListener('change', () => {
        buyMacros = S.setBuyMacro(buyMacros, name, field.value, S.BUY_DEFAULTS);
        go.hidden = !field.value.trim();
        saveBuyMacros();
      });
      go.addEventListener('click', () => { if (!running) runNames([name]); });
      main.append(el('div', { className: 'rd-step' },
        el('div', { className: mine && !mine.have ? 'rd-warn' : '', textContent: `${mark}${name}　[${CATEGORY_LABEL[category]}]` }),
        el('div', { className: 'rd-meta', textContent: ways.map(([region, how]) => `${region}：${how}`).join('；') }),
        el('div', { className: 'rd-actions' }, field, go)));
    });
  }

  // ---- 步驟檢視 ----
  // ordinal 是這一步在這個謎自己那一段裡的第幾步（0＝不在這一段），也是共用試算表「步驟」欄要填的數字
  function stepRow(riddle, page, index, ordinal) {
    const step = page.steps[index - 1];
    const effective = R.effectiveStep(page, index, edits, riddle.page, data.shared);
    // 共用（試算表）的步驟標出更新者與備註；共用寫「停用」的步驟沒有指令
    const by = effective.shared?.by || '未署名';
    const sharedNote = effective.shared?.note ? `　備註：${effective.shared.note}` : '';
    const cmdText = effective.source === 'shared-off'
      ? `共用（${by}）已停用這一步的指令${sharedNote}`
      : effective.commands
        ? `指令（${{ edited: '已補', shared: `共用，${by}`, site: '網站' }[effective.source]}）：${effective.commands}${sharedNote}`
        : '（沒有指令）';
    const editor = typable(el('textarea', { value: effective.commands }));
    const save = el('button', { className: 'rd-btn', textContent: '儲存' });
    const restore = el('button', { className: 'rd-btn', textContent: '還原' });
    const edit = el('div', { className: 'rd-edit', hidden: true }, editor, el('div', { className: 'rd-actions' }, save, restore));
    const apply = text => {
      edits = R.setEdit(edits, riddle.page, page.steps.length, index, text);
      persist();
      renderDetail();
    };
    save.addEventListener('click', () => apply(editor.value));
    restore.addEventListener('click', () => apply(''));
    const editButton = el('button', { className: 'rd-btn', textContent: '編輯指令' });
    editButton.addEventListener('click', () => { edit.hidden = !edit.hidden; });
    const sendButton = el('button', { className: 'rd-btn', textContent: '送出', disabled: !effective.commands });
    sendButton.addEventListener('click', () => {
      const text = R.joinCommands(R.splitCommands(effective.commands));
      if (!text || sendButton.disabled) return;
      // 連按兩下會啟動兩個巨集（含 kill 的步驟就送兩次），按下後短暫停用
      sendButton.disabled = true;
      setTimeout(() => { sendButton.disabled = false; }, 1500);
      // startSteps 回 false 代表巨集沒有執行（例如 @等待 格式錯誤），不能說已送出
      if (startSteps(text) === false) say('沒有送出：指令格式不對，請看面板「巨集」列的提示', 'error');
      else say(`已送出第 ${step.no} 步：${text}`);
    });
    return el('div', { className: 'rd-step' },
      step.heading ? el('div', { className: 'rd-group', textContent: step.heading }) : '',
      el('div', { textContent: `${step.no}. ${step.text}` }),
      ordinal ? el('div', { className: 'rd-meta', textContent: `共用表步驟欄填：${ordinal}` }) : '',
      el('div', { className: 'rd-cmd', textContent: cmdText }),
      R.startsAtInn(effective.commands) ? el('div', { className: 'rd-note', textContent: '這條路徑從醉仙樓客棧出發：先 recall 回去再送出' }) : '',
      effective.stale ? el('div', { className: 'rd-warn', textContent: '步驟已變動，請確認這個補充的指令還對' }) : '',
      el('div', { className: 'rd-actions' }, editButton, sendButton), edit);
  }

  function renderDetail() {
    const riddle = current;
    const back = el('button', { className: 'rd-btn', textContent: '返回清單' });
    back.addEventListener('click', () => { say(''); renderList(); });
    main.replaceChildren(
      back,
      el('div', { className: 'rd-group', textContent: riddle.name }),
      el('div', { className: 'rd-meta', textContent: [`條件：${riddle.condition}`, `難度：${riddle.difficulty}`, `獎勵：${riddle.reward}`].join('　') }));
    if (riddle.page === ITEM_PAGE) {
      const tabs = [['page', '網站文字'], ['items', '物品清單']].map(([key, label]) => {
        const button = el('button', { className: 'rd-btn', textContent: label, disabled: tab === key });
        button.addEventListener('click', () => { tab = key; say(''); renderDetail(); });
        return button;
      });
      main.append(el('div', { className: 'rd-actions' }, ...tabs));
      if (tab === 'items') {
        renderItems();
        return;
      }
    }
    const page = riddle.page ? data.pages[riddle.page] : null;
    // 共用頁只顯示這個謎自己的那一段；認不出來就是整頁。可以切換看整頁（萬一分段分錯了）
    const mine = page ? R.sectionSteps(riddle, page) : [];
    const sectioned = Boolean(page) && mine.length < page.steps.length;
    if (riddle.shared.length) {
      main.append(el('div', { className: 'rd-note', textContent: `這一頁同時包含：${riddle.shared.join('、')}${sectioned && !fullPage ? `；下面只顯示「${riddle.name}」這一段（${mine.length} 步）` : ''}` }));
    }
    if (sectioned) {
      const toggle = el('button', { className: 'rd-btn', textContent: fullPage ? `只看「${riddle.name}」這一段` : '顯示整頁步驟' });
      toggle.addEventListener('click', () => { fullPage = !fullPage; renderDetail(); });
      main.append(toggle);
    }
    if (!riddle.page) main.append(el('div', { className: 'rd-note', textContent: '沒有步驟頁' }));
    else if (!page) main.append(el('div', { className: 'rd-note', textContent: '沒有步驟頁資料' }));
    else if (!page.steps.length) main.append(el('div', { className: 'rd-text', textContent: page.text }));
    else {
      // 第一步之前的文字常有準備事項（要先設的點、要先收集的東西），不顯示會漏掉前置條件
      if (page.preamble) main.append(el('div', { className: 'rd-text', textContent: page.preamble }));
      (fullPage ? page.steps.map((_, i) => i + 1) : mine).forEach(index => main.append(stepRow(riddle, page, index, mine.indexOf(index) + 1)));
    }
  }

  // ---- 匯出／匯入 ----
  exportButton.addEventListener('click', async () => {
    const text = JSON.stringify({ [EDITS_KEY]: edits, [DONE_KEY]: done });
    try {
      await navigator.clipboard.writeText(text);
      say('已複製到剪貼簿');
    } catch {
      io.hidden = false;
      ioText.value = text;
      say('無法寫入剪貼簿，請從下面的文字框自己複製', 'warn');
    }
  });
  importButton.addEventListener('click', () => { io.hidden = !io.hidden; });
  ioApply.addEventListener('click', () => {
    const result = R.parseImport(ioText.value);
    if (!result.ok) {
      say(`匯入失敗，沒有改動任何資料：${result.error}`, 'error');
      return;
    }
    edits = result.riddleCommands;
    done = result.riddleDone;
    persist();
    io.hidden = true;
    say('已匯入');
    renderList();
  });

  // 另一個遊戲分頁改了補充指令或已解過標記時同步進來；不然這個分頁下次存檔會用舊資料把對方的改動蓋掉。
  // 看步驟時不重畫（編輯框裡可能有還沒存的文字）
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[EDITS_KEY]) edits = changes[EDITS_KEY].newValue ?? {};
    if (changes[DONE_KEY]) done = changes[DONE_KEY].newValue ?? {};
    if (changes[S.BUY_KEY]) buyMacros = changes[S.BUY_KEY].newValue ?? {};
    if (changes.sharedCache && data) loadShared();
    if (data && !current && !box.hidden) renderList();
  });

  // ---- 開關與載入 ----
  // 共用的步驟每次打開都重新要一次（背景一小時內不會重抓），別的分頁抓到新的共用資料時也再要一次，不然要重新整理遊戲頁才看得到別人新補的。
  // 不等它：共用抓取卡住（逾時最久 15 秒）時清單照常先出來，回來後如果正在看步驟（而且沒有編輯框開著）再重畫
  function loadShared() {
    send({ type: 'ZAP_RIDDLE_SHARED' }).then(reply => {
      data.shared = reply?.ok ? reply.steps : {};
      if (!box.hidden && current && !main.querySelector('.rd-edit:not([hidden])')) renderDetail();
    });
  }
  async function open() {
    if (!data) {
      status.textContent = '載入中…';
      const reply = await send({ type: 'ZAP_RIDDLES' });
      if (!reply?.ok) {
        status.textContent = reply?.error || '載入失敗';
        box.hidden = true;
        return;
      }
      data = { riddles: reply.riddles, pages: reply.pages };
      try {
        const saved = await chrome.storage.local.get([EDITS_KEY, DONE_KEY, S.BUY_KEY]);
        edits = saved[EDITS_KEY] ?? {};
        done = saved[DONE_KEY] ?? {};
        buyMacros = saved[S.BUY_KEY] ?? {};
      } catch (error) {
        say(`讀取已存的資料失敗：${error.message}`, 'error');
      }
    }
    loadShared();
    if (box.hidden) return;
    renderList();
  }

  let searchTimer = null;
  search.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { if (data && !current) renderList(); }, 300); });
  showDone.addEventListener('change', () => { if (data && !current) renderList(); });
  row.querySelector('.rd-open').addEventListener('click', () => {
    box.hidden = !box.hidden;
    if (box.hidden) {
      status.textContent = '';
      return;
    }
    open();
  });

  // 開關（popup 設定頁）：關掉就隱藏「解謎」列與展開的清單
  return {
    setEnabled(on) {
      row.hidden = on !== true;
      if (row.hidden) {
        box.hidden = true;
        status.textContent = '';
      }
    },
  };
}

globalThis.CatworldZapRiddleUI = { attach };
})();
