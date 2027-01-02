// 六系角色逐格動畫：只呈現外掛狀態，不送遊戲指令。節點可隨面板搬到置頂浮窗。
(() => {
if (globalThis.CatworldCharacterAnimation) return;
const WEAPONS = ['劍', '刀', '杖', '鞭', '拳套', '暗器'];
// 外觀只是類型示意，沒有已知對應的名字不套用人形或獸類。
const ENEMIES = [
  ['vulture', /禿鷹(?=\s*(?:\(|$))/i, 0, 4],
  ['stork', /鸛鳥(?=\s*(?:\(|$))/i, 1, 4],
  ['paradise-bird', /天堂鳥(?=\s*(?:\(|$))/i, 2, 4],
  ['ghost', /(?:怨靈|瘟鬼|餓死鬼|浴血鬼)(?=\s*(?:\(|$))/i, 3, 4],
  ['ghoul', /食屍鬼(?=\s*(?:\(|$))/i, 4, 4],
  ['orc', /獸人(?=\s*(?:\(|$))/i, 5, 4],
  ['wolfman', /狼頭人(?=\s*(?:\(|$))/i, 6, 4],
  ['dogman', /狗頭人(?=\s*(?:\(|$))/i, 7, 4],
  ['tigerman', /虎頭人(?=\s*(?:\(|$))/i, 8, 4],
  ['mushroom', /毒[磨蘑]菇(?=\s*(?:\(|$))/i, 9, 4],
  ['cactus', /仙人掌(?=\s*(?:\(|$))/i, 10, 4],
  ['mantis', /螳螂(?=\s*(?:\(|$))/i, 11, 4],
  ['god-eagle', /神鵰|god eagle/i, 0, 5],
  ['invisible-fish', /隱魚|invisible fish/i, 1, 5],
  ['evil-snake', /惡魔蛇|evil snake/i, 2, 5],
  ['white-ape', /白猿|white ape/i, 3, 5],
  ['jade-bee', /玉蜂|jade bee/i, 4, 5],
  ['lion', /(?:獅子|獅王|狂獅)(?=\s*(?:\(|$))/i, 0, 3],
  ['ape', /(?:猿猴|白猿|火猿)(?=\s*(?:\(|$))/i, 1, 3],
  ['boar', /(?:山豬|野豬)(?=\s*(?:\(|$))/i, 2, 3],
  ['deer', /(?:梅花鹿|小花鹿|野鹿|雪鹿)(?=\s*(?:\(|$))/i, 3, 3],
  ['rabbit', /(?:雪兔|白兔|野兔)(?=\s*(?:\(|$))/i, 4, 3],
  ['bee', /(?:玉蜂|殺人蜂)(?=\s*(?:\(|$))/i, 5, 3],
  ['moth', /巨蛾(?=\s*(?:\(|$))/i, 6, 3],
  ['lizard', /(?:綠蜥|蜥蜴)(?=\s*(?:\(|$))/i, 7, 3],
  ['turtle', /(?:火龜|食人龜|魔龜)(?=\s*(?:\(|$))/i, 8, 3],
  ['frog', /(?:青蛙|大肚蛙|毒蟾|蟾蜍)(?=\s*(?:\(|$))/i, 9, 3],
  ['lobster', /龍蝦(?=\s*(?:\(|$))/i, 10, 3],
  ['hermit-crab', /(?:寄居蟹|巨居蟹)(?=\s*(?:\(|$))/i, 11, 3],
  ['skeleton', /骷髏|\bskeleton\b/i, 2, 2],
  ['tree', /樹精(?!靈)|樹怪|\btree (?:ghost|monster)\b/i, 9, 2],
  ['golem', /岩石怪|火焰石怪|守護石怪|唐家石人|\bstone (?:giant|man)\b/i, 10, 2],
  ['plant', /食人花|嗜血花|\beatflower\b/i, 11, 2],
  ['monk', /和尚|沙彌|掃地僧|知客僧|迎客僧|藥僧|僧人|頭陀|\b(?:monk|bonze)\b/i, 0, 2],
  ['ninja', /忍者|浪人|\bninja\b|\bbakayaro\b/i, 1, 2],
  ['bear', /黑熊|灰熊|\bbear\b/i, 3, 2],
  ['leopard', /花豹|野豹|豹王|\bleopard\b/i, 4, 2],
  ['scorpion', /沙蠍|火蠍|冰蠍|蠍子|魔蠍|\b(?:scorpion|scorpin)\b/i, 5, 2],
  ['centipede', /蜈蚣|\bcentipede\b/i, 6, 2],
  ['crocodile', /鱷魚(?:王)?(?=\s*(?:\(|$))|\bcrocodile\b/i, 7, 2],
  ['crab', /^(?!.*(?:寄居蟹|巨居蟹|hermit crab)).*(?:螃蟹|招潮蟹|大閘蟹|花蟹|\bcrab\b)/i, 8, 2],
  ['huodu', /霍都|\bhuo du\b/i, 10, 1],
  ['captain', /隊長|\bcaptain\b/i, 11, 1],
  ['mongol', /蒙古兵|蒙古戰士|\bmongol\b/i, 9, 1],
  ['warrior', /戰士|武士|\bwarrior\b/i, 8, 1],
  ['chuang-army', /闖軍/i, 0, 6],
  ['one-eye-beast', /獨眼獸|\bone eye\b/i, 1, 6],
  ['dark-cat', /暗黑貓|\bdark cat\b/i, 2, 6],
  ['hidden-corpse', /隱屍|\bdie body\b/i, 3, 6],
  ['big-slug', /大蛞蝓|\bbig slug\b/i, 4, 6],
  ['desert-amoeba', /沙漠變形蟲|\bbug\b/i, 5, 6],
  ['blood-leech', /吸血水蛭|\bbloodsucker leech\b/i, 6, 6],
  ['red-flower-society', /紅花會.*(?:囉嘍|嘍囉|幫眾|高級幫眾)|\bred pupil\b/i, 7, 6],
  ['mongol-general', /征南大將軍 蒙古將軍/i, 8, 6],
  ['stone-statue', /石像|\bstone\s*$/i, 9, 6],
  ['xiake-servant', /俠客島 僕人/i, 10, 6],
  ['peach-valley-six', /桃谷六仙|tao-(?:gen|gan|qi|ye|shi|hua)/i, 11, 6],
  ['cloud-piercing-disciple', /三絕門 穿雲堂 幫眾|\bhigh pupil\b/i, 12, 6],
  ['wudang-seven', /武當七俠/i, 13, 6],
  ['shenlong-cultist', /神龍教 教徒/i, 14, 6],
  ['liu-zheng-feng', /劉正風|liu zheng[- ]feng/i, 5, 5],
  ['junior-disciple', /第[四五六七八九十4-9]+代.*弟子/i, 6, 1],
  ['senior-disciple', /弟子|\bdisciple\b/i, 7, 1],
  ['dog', /野狗|\bdog\b/i, 0, 1],
  ['bat', /蝙蝠|\bbat\b/i, 1, 1],
  ['zombie', /腐屍|\bzombie\b|\bmarsh body\b/i, 2, 1],
  ['spider', /藍蜘|蜘蛛|炎蛛|\bspider\b/i, 3, 1],
  ['owl', /夜梟|貓頭鷹|\bowl\b/i, 4, 1],
  ['rat', /巨鼠|老鼠|\brat\b/i, 5, 1],
  ['wolf', /野狼|灰狼|白狼|黑狼|\bwolf\b/i, 0],
  ['tiger', /老虎|猛虎|白虎|\btiger\b/i, 1],
  ['snake', /毒蛇|青蛇|蟒蛇|眼鏡蛇|\bsnake\b/i, 2],
  ['bandit', /山賊|強盜|土匪|\bbandit\b/i, 3],
  ['taoist', /道士|道人|道長|\btaoist\b/i, 4],
  ['soldier', /士兵|守軍|官兵|\bsoldier\b|\bguard\b/i, 5],
];
// 每張怪物圖集的列數（每列三欄、每格 128px）：第 0、5 張兩列，第 1～4 張四列，第 6 張五列
const sheetRows = sheet => (sheet === 6 ? 5 : sheet && sheet < 5 ? 4 : 2);
// 對手名字（加 ID）對應到的怪物圖：面板的對手圖與 3D 地圖的怪物立牌共用這一份。
// sheets＝圖集網址依序（和 ENEMIES 的第四個欄位對齊），urls＝通用圖與紅花會專用圖；回 { kind, known, special, url, frame, sheet }：
// special＝紅花會專用的單張圖，known＝名字對得上而且有圖（special 或圖集），url＝該畫的圖（對不到用通用圖，可能是空字串）
function enemyArtOf(name, id, sheets, { unknownMonsterUrl = '', redFlowerHenchmanUrl = '', redFlowerMemberUrl = '', redFlowerSeniorUrl = '' } = {}) {
  const entry = ENEMIES.find(([, pattern]) => pattern.test(`${name} ${id || ''}`));
  const [kind, , frame = 0, sheet = 0] = entry || ['unknown'];
  const isHenchman = /(?:囉嘍|嘍囉)/.test(name)
    && (/紅花會/.test(name) || /^(?:囉嘍|嘍囉)$/.test(name.trim()) || /^red pupil$/i.test(String(id || '').trim()))
    && redFlowerHenchmanUrl;
  const isRedFlower = /紅花會/.test(name) || /^red pupil$/i.test(String(id || '').trim()) || /^(?:高級幫眾|幫眾)$/.test(name.trim());
  const special = isHenchman || (isRedFlower && (/高級幫眾/.test(name) ? redFlowerSeniorUrl : /幫眾/.test(name) ? redFlowerMemberUrl : ''));
  const url = special || sheets[Number(sheet)];
  const known = Boolean(special || (entry && url));
  return { kind, known, special, url: known ? url : unknownMonsterUrl, frame, sheet };
}
// 從遊戲的新輸出追蹤對手，與送指令的來源、timer、巡怪開關無關。
function createCombatTracker(startOf, endWords) {
  const opponents = new Map();
  let pending = '';
  const shortName = name => name.split(/[\s」]/).filter(Boolean).pop() || name;
  function consume(line) {
    const text = line.trim();
    const name = startOf(text);
    if (name) { opponents.set(name, { name }); return true; }
    let ended = false;
    for (const [key, opponent] of opponents) {
      if ((text.startsWith(key) || text.startsWith(shortName(key))) && endWords.some(word => text.includes(word))) {
        opponents.delete(key); ended = true;
      }
    }
    return ended;
  }
  return {
    feed(text) {
      const before = opponents.values().next().value?.name;
      pending += String(text);
      const lines = pending.split(/\r?\n/);
      pending = lines.pop();
      lines.forEach(consume);
      // 遊戲有些輸出沒有換行；完整的開戰／結束句已到就立即更新，未完整的名稱保留到下個封包。
      if (consume(pending)) pending = '';
      pending = pending.slice(-2048);
      return before !== opponents.values().next().value?.name;
    },
    opponent: () => opponents.values().next().value || null,
    clear() { opponents.clear(); pending = ''; },
  };
}
function createFaintTracker() {
  const faintedText = '你的眼前一黑，接著什麼也不知道了....';
  const awakeText = '慢慢地你終於又有了知覺....';
  let text = '';
  let fainted = false;
  return {
    feed(addedText) {
      const before = fainted;
      text = (text + String(addedText)).slice(-256);
      const faintedAt = text.lastIndexOf(faintedText);
      const awakeAt = text.lastIndexOf(awakeText);
      if (faintedAt >= 0 || awakeAt >= 0) fainted = faintedAt > awakeAt;
      return before !== fainted;
    },
    fainted: () => fainted,
  };
}
// 自己的坐騎。ownId() 回自己的角色 ID（還不知道回空字串，那時只認上下馬的句子）
function createMountTracker(ownId = () => '') {
  const mounts = [['white', '騎著白馬'], ['black', '騎著烏黑駒'], ['redhare', '騎著赤兔馬'], ['holy', '騎著聖獸斯雷普尼爾']];
  let current = null;
  let tail = '';
  let lookRequested = false;
  return {
    feed(addedText) {
      const added = String(addedText);
      const action = added.match(/你(?:翻身騎到|從)(白馬|烏黑駒|赤兔馬|聖獸斯雷普尼爾)的背上(?:跳了下來|。)/);
      if (action) {
        const mounted = added.includes('翻身騎到');
        const next = mounted ? mounts.find(([, phrase]) => phrase.includes(action[1]))?.[0] || null : null;
        if (next === current) return false;
        current = next;
        lookRequested = false;
        return true;
      }
      const id = String(ownId() ?? '').trim().toLowerCase();
      if (id && added.toLowerCase().split(/[\r\n]+/).some(line => line.replace(/^\s*>?\s*/, '').trimEnd().split(/\s+/).join(' ') === `l ${id}`)) lookRequested = true;
      const text = (tail + added).slice(-4096);
      tail = text.slice(-512);
      if (!lookRequested || !id) return false;
      const marker = `(${id})`;
      const lower = text.toLowerCase();
      let index = lower.lastIndexOf(`l ${id}`);
      while ((index = lower.indexOf(marker, index)) >= 0) {
        const previousMarker = lower.lastIndexOf(marker, index - 1);
        const entry = text.slice(Math.max(index - 180, previousMarker + marker.length), index + marker.length);
        index += marker.length;
        if (!entry.includes('「') || !entry.includes('」') || entry.includes('人物名稱')) continue;
        const mount = mounts.reduce((latestMount, [type, phrase]) => entry.lastIndexOf(phrase) > latestMount.position
          ? { type, position: entry.lastIndexOf(phrase) } : latestMount, { type: null, position: -1 }).type;
        lookRequested = false;
        if (mount === current) return false;
        current = mount;
        return true;
      }
      return false;
    },
    mount: () => current,
    // 房間描述裡自己那一列（CatworldMap3d.ridersOf）看到的坐騎，沒騎是 null；有變回 true
    set(mount) {
      if (mount === current) return false;
      current = mount;
      return true;
    },
  };
}
const STYLE = `
.cw-character { margin:6px 0; border:1px solid #555; border-radius:8px; padding:6px; }
.cw-character summary { cursor:pointer; }
.cw-character-stage { display:flex; justify-content:center; align-items:flex-end; background:#20232b center/cover no-repeat; border-radius:6px; margin-top:6px; padding-top:14px; min-width:0; overflow:hidden; }
.cw-character-sprite { pointer-events:none; flex:0 0 160px; width:160px; height:160px; background-size:1280px 960px; background-repeat:no-repeat; background-position:0 var(--row); }
.cw-character-sprite[data-special="true"] { transform:scale(var(--character-scale, 1.4)); transform-origin:center bottom; }
.cw-character-sprite[data-bath="true"] { position:absolute; left:19%; bottom:0; animation:none !important; background-position:center !important; transform:scale(.85); transform-origin:center bottom; }
.cw-character-sprite[data-whip-practice="true"] { animation:none !important; background-position:center !important; }
.cw-character-sprite[data-whip-combat="true"] { animation:none !important; background-position:center !important; }
/* 高度固定：對手名字換行或出現、消失都不改變面板高度，貼在畫面底部的浮動面板才不會上下跳 */
.cw-character-stage { position:relative; height:176px; box-sizing:border-box; }
.cw-character-stage[data-nearby="true"] { justify-content:center; }
.cw-nearby-players { display:flex; flex:0 0 auto; height:90px; align-items:flex-end; justify-content:flex-start; gap:0; position:relative; }
.cw-nearby-players[hidden] { display:none; }
.cw-nearby-player { display:block; flex:0 0 68px; width:68px; height:84px; margin-left:0; padding:0; border:0; background-color:transparent; background-repeat:no-repeat; background-size:auto 100%; pointer-events:auto; position:relative; }
.cw-nearby-player:first-child { margin-left:0; }
.cw-nearby-player:hover, .cw-nearby-player:focus { z-index:2; }
.cw-nearby-name { display:none; position:absolute; left:50%; bottom:100%; transform:translateX(-50%); white-space:nowrap; padding:2px 5px; color:#fff; background:#17212dee; border:1px solid #ffffff66; border-radius:4px; font:11px Arial,sans-serif; }
.cw-nearby-player:hover .cw-nearby-name, .cw-nearby-player:focus .cw-nearby-name { display:block; }
.cw-nearby-count { position:absolute; top:-16px; right:0; border:1px solid #ffffff88; border-radius:12px; padding:3px 4px; color:#fff; background:#17212ddd; font:700 11px Arial,sans-serif; text-align:center; }
.cw-character[open][data-animate="true"]:not([data-mode="combat"]) .cw-character-stage[data-scene="ginkgo"]::before,
.cw-character[open][data-animate="true"]:not([data-mode="combat"]) .cw-character-stage[data-scene="ginkgo"]::after { content:""; position:absolute; z-index:3; pointer-events:none; width:24px; height:25px; clip-path:polygon(49% 100%,47% 69%,38% 67%,28% 74%,17% 77%,9% 68%,3% 52%,4% 35%,10% 19%,18% 8%,27% 4%,35% 6%,50% 33%,61% 4%,72% 3%,82% 12%,91% 25%,97% 42%,97% 58%,90% 68%,80% 69%,65% 64%,54% 67%,52% 70%,52% 100%); background:repeating-conic-gradient(from 220deg at 50% 68%,#a44a16 0deg 2deg,#e99827 3deg 13deg,#f5c452 14deg 18deg); opacity:0; animation:cw-leaf-drift 5s linear infinite; }
.cw-character-stage[data-scene="ginkgo"]::before { left:48%; top:4px; }
.cw-character-stage[data-scene="ginkgo"]::after { left:76%; top:4px; animation-delay:-1.5s !important; }
@keyframes cw-leaf-drift { 0% {opacity:0;transform:translate(0,0) rotate(-25deg)} 8%,80% {opacity:1} 25% {transform:translate(10px,16px) rotate(35deg)} 50% {transform:translate(2px,35px) rotate(-15deg)} 75% {transform:translate(14px,54px) rotate(50deg)} 90%,100% {opacity:0;transform:translate(8px,70px) rotate(80deg)} }
.cw-character[data-vital="tired"] .cw-character-sprite:not([data-vital-art="true"]):not([data-upright="true"]) { filter:saturate(.7); rotate:-4deg; }
.cw-character[data-vital="tired"] .cw-character-sprite[data-upright="true"] { filter:saturate(.7); }
.cw-character[data-vital="faint"] .cw-character-sprite:not([data-vital-art="true"]):not([data-upright="true"]) { filter:saturate(.4); rotate:-12deg; }
.cw-character[data-vital="faint"] .cw-character-sprite[data-upright="true"] { filter:saturate(.4); }
.cw-enemy { width:128px; flex:0 0 128px; text-align:center; }
.cw-enemy[hidden] { display:none; }
.cw-enemy-art { width:128px; height:128px; border-radius:12px; background-size:384px 256px; background-repeat:no-repeat; }
.cw-enemy-name { font-size:12px; overflow-wrap:anywhere; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; color:#fff; background:#18251bcc; border-radius:4px; }
.cw-enemy-art:empty { line-height:128px; }
/* 沒有對應圖時顯示「外觀待補」：深底白字加虛線框，疊在山林背景上也看得清楚 */
.cw-enemy-art:not(:empty) { box-sizing:border-box; display:flex; align-items:center; justify-content:center; margin:28px auto; width:96px; height:72px; color:#fff; font-size:15px; font-weight:700; background:#18251bd9; border:2px dashed #ffffffaa; border-radius:8px; text-shadow:0 1px 2px #000; }
.cw-character[open][data-animate="true"][data-mode="combat"] .cw-enemy-art { animation:cw-enemy .72s ease-in-out infinite; }
@keyframes cw-enemy { 0%,100% {transform:translateX(0)} 55% {transform:translateX(5px) rotate(3deg)} }
.cw-character[open][data-animate="true"][data-mode="practice"] .cw-character-sprite { animation:cw-practice 1.2s steps(4) infinite; }
.cw-character[open][data-animate="true"][data-mode="combat"] .cw-character-sprite { animation:cw-combat .72s steps(4) infinite; }
@keyframes cw-practice { from {background-position-x:0} to {background-position-x:-640px} }
@keyframes cw-combat { from {background-position-x:-640px} to {background-position-x:-1280px} }
.cw-character[open][data-animate="true"][data-mode="practice"] .cw-character-sprite[data-whip-practice="true"] { animation:cw-whip-practice 1.2s ease-in-out infinite !important; transform-origin:center 78%; }
.cw-character[open][data-animate="true"][data-mode="combat"] .cw-character-sprite[data-whip-combat="true"] { animation:cw-whip-combat .72s ease-in-out infinite !important; transform-origin:center 78%; }
@keyframes cw-whip-practice { 0%,100% {transform:translateY(0) rotate(-2deg)} 50% {transform:translateY(-4px) rotate(3deg)} }
@keyframes cw-whip-combat { 0%,100% {transform:translate(-3px,2px) rotate(-5deg)} 45% {transform:translate(4px,-4px) rotate(5deg)} }
.cw-character[open][data-animate="true"][data-mode="practice"] .cw-character-sprite[data-frames="8"] { animation:cw-eight 1.6s steps(8) infinite; }
.cw-character[open][data-animate="true"][data-mode="combat"] .cw-character-sprite[data-frames="8"] { animation:cw-eight .96s steps(8) infinite; }
@keyframes cw-eight { from {background-position-x:0} to {background-position-x:-1280px} }
.cw-character[open][data-animate="true"][data-mode="combat"] .cw-character-sprite[data-special-attack="true"] { animation:cw-special-attack .96s steps(1,end) 1 forwards; transform:scale(.95); }
@keyframes cw-special-attack {
  0% {background-position:0 -120px}
  12.5% {background-position:-160px -120px}
  25% {background-position:-320px -120px}
  37.5% {background-position:0 -364px}
  50% {background-position:-160px -370px}
  62.5% {background-position:-320px -362px}
  75% {background-position:-480px -362px}
  87.5%,100% {background-position:-480px -362px}
}
.cw-character[open][data-animate="true"][data-mode="combat"] .cw-character-sprite[data-generic-attack="true"] { position:relative; z-index:2; transform-origin:center bottom; animation:cw-combat .72s steps(4) infinite; transform:scale(var(--character-scale,1)); }
.cw-character[open][data-animate="true"][data-mode="combat"] .cw-character-sprite[data-frames="8"][data-generic-attack="true"] { animation:cw-eight .96s steps(8) infinite; }
.cw-character[open][data-animate="true"][data-mode="combat"] .cw-character-sprite[data-generic-attack="true"]::after { content:""; position:absolute; z-index:3; left:72px; top:48px; width:82px; height:76px; opacity:0; pointer-events:none; filter:drop-shadow(0 0 4px #ffc950); animation:cw-generic-flash .65s ease-out 1 forwards; }
.cw-character[open][data-animate="true"][data-mode="combat"] .cw-character-sprite[data-generic-attack="true"][data-special-weapon="劍"]::after,
.cw-character[open][data-animate="true"][data-mode="combat"] .cw-character-sprite[data-generic-attack="true"][data-special-weapon="刀"]::after { background:linear-gradient(135deg,transparent 40%,#fff 44%,#ffd257 49%,#ff8d27 53%,transparent 58%); clip-path:polygon(0 80%,70% 0,100% 0,28% 100%); }
.cw-character[open][data-animate="true"][data-mode="combat"] .cw-character-sprite[data-generic-attack="true"][data-special-weapon="杖"]::after,
.cw-character[open][data-animate="true"][data-mode="combat"] .cw-character-sprite[data-generic-attack="true"][data-special-weapon="槍"]::after { top:68px; width:100px; height:24px; background:linear-gradient(90deg,transparent 10%,#fff 42%,#a8e9ff 50%,#fff 58%,transparent 90%); clip-path:polygon(0 50%,70% 15%,100% 50%,70% 85%); }
.cw-character[open][data-animate="true"][data-mode="combat"] .cw-character-sprite[data-generic-attack="true"][data-special-weapon="鞭"]::after { background:radial-gradient(ellipse at 8% 86%,transparent 48%,#fff 52%,#ffc950 58%,transparent 64%); }
.cw-character[open][data-animate="true"][data-mode="combat"] .cw-character-sprite[data-generic-attack="true"][data-special-weapon="拳套"]::after { left:82px; top:58px; width:58px; height:58px; background:radial-gradient(circle at 60% 45%,#fff 0 8%,#ffe083 13%,#ff9e35 24%,transparent 58%); }
.cw-character[open][data-animate="true"][data-mode="combat"] .cw-character-sprite[data-generic-attack="true"][data-special-weapon="暗器"]::after { background:radial-gradient(circle at 72% 28%,#fff 0 3px,#ffc950 5px,transparent 8px),radial-gradient(circle at 82% 50%,#fff 0 3px,#ffc950 5px,transparent 8px),radial-gradient(circle at 68% 72%,#fff 0 3px,#ffc950 5px,transparent 8px); }
@keyframes cw-generic-flash { 0%,35% {opacity:0;transform:translate(-12px,8px) scale(.65)} 42% {opacity:1;transform:translate(0) scale(1)} 66% {opacity:.8;transform:translate(15px,-3px) scale(1.08)} 100% {opacity:0;transform:translate(28px,-8px) scale(1.15)} }
`;
function sceneForRoom(room) {
  if (room?.innScene) return room.innScene;
  const name = room?.areaName || '';
  if (/銀杏/.test(name)) return 'ginkgo';
  if (/洞|窟|墓|地牢|地下/.test(name)) return 'cave';
  if (/寺|廟|宮|殿|館|客棧|書院/.test(name)) return 'indoor';
  if (/城|鎮|村|市|街|莊/.test(name)) return 'town';
  if (/山|峰|嶺|崖|谷/.test(name)) return 'mountain';
  if (/林|森|竹|草|野/.test(name) || !room?.key) return room?.key && [...room.key].reduce((value, ch) => (value * 31 + ch.charCodeAt(0)) >>> 0, 0) % 2 ? 'ginkgo' : 'forest';
  // 沒有逐格地形資料時，以房間鍵固定分配戶外示意背景，更新畫面不會隨機跳動。
  const hash = [...room.key].reduce((value, ch) => (value * 31 + ch.charCodeAt(0)) >>> 0, 0);
  return hash % 2 ? 'mountain' : 'forest';
}
function attach(root, imageUrl, monsterUrl = '', extraMonsterUrl = '', batchMonsterUrl = '', commonMonsterUrl = '', wildMonsterUrl = '', tombMonsterUrl = '', factionMonsterUrl = '', sceneUrl = '', appearances = {}, { scenes = {}, unknownMonsterUrl = '', nearbyPlayersUrl = '', redFlowerHenchmanUrl = '', redFlowerMemberUrl = '', redFlowerSeniorUrl = '' } = {}) {
  const doc = root.ownerDocument || root;
  const make = (tag, text) => { const node = doc.createElement(tag); if (text) node.textContent = text; return node; };
  const style = make('style', STYLE);
  const box = make('details');
  box.className = 'cw-character';
  box.open = true;
  const title = make('summary', '角色動畫・待機');
  const label = make('label', '武器：');
  const select = make('select');
  select.setAttribute('aria-label', '武器');
  WEAPONS.forEach(weapon => { const option = make('option', weapon); option.value = weapon; select.append(option); });
  label.append(select);
  const appearanceLabel = make('label', '外觀：');
  const appearanceSelect = make('select');
  appearanceSelect.setAttribute('aria-label', '角色外觀');
  const skins = { '預設':imageUrl, ...appearances };
  Object.keys(skins).filter(name => !name.includes('・騎')).forEach(name => { const option = make('option', name); option.value = name; appearanceSelect.append(option); });
  appearanceLabel.append(appearanceSelect);
  appearanceLabel.hidden = Object.keys(appearances).length === 0;
  const motionLabel = make('label');
  const motion = make('input'); motion.type = 'checkbox';
  motionLabel.append(motion, doc.createTextNode('播放動畫'));
  const stage = make('div'); stage.className = 'cw-character-stage';
  if (sceneUrl) stage.style.backgroundImage = `url("${sceneUrl}")`;
  const sprite = make('div'); sprite.className = 'cw-character-sprite';
  sprite.style.backgroundImage = imageUrl ? `url("${imageUrl}")` : 'none';
  sprite.setAttribute('role', 'img');
  const nearby = make('div'); nearby.className = 'cw-nearby-players'; nearby.hidden = true;
  const enemy = make('div'); enemy.className = 'cw-enemy'; enemy.hidden = true;
  const enemyArt = make('div'); enemyArt.className = 'cw-enemy-art';
  const enemyName = make('div'); enemyName.className = 'cw-enemy-name';
  enemy.append(enemyArt, enemyName);
  stage.append(sprite, nearby, enemy); box.append(title, label, appearanceLabel, motionLabel, stage);
  root.append(style);
  (root.querySelector('.body') || root.body || root).prepend(box);
  let currentMode = 'idle';
  let vitalState = 'lively';
  let mountedType = null;
  let currentInnScene = '';
  let specialAttackTimer = null;
  const mountedSkins = {
    Mukoda: { white:'Mukoda・騎白馬', black:'Mukoda・騎烏黑駒', redhare:'Mukoda・騎赤兔馬', holy:'Mukoda・騎聖獸斯雷普尼爾' },
    '猴大': { white:'猴大・騎白馬', black:'猴大・騎烏黑駒', redhare:'猴大・騎赤兔馬', holy:'猴大・騎聖獸斯雷普尼爾' },
    '小馬怪': { white:'小馬怪・騎白馬', black:'小馬怪・騎烏黑駒', redhare:'小馬怪・騎赤兔馬', holy:'小馬怪・騎聖獸斯雷普尼爾' },
    '筍大': { white:'筍大・騎白馬', black:'筍大・騎烏黑駒', redhare:'筍大・騎赤兔馬', holy:'筍大・騎聖獸斯雷普尼爾' },
    Fenrir: { white:'Fenrir・騎白馬', black:'Fenrir・騎烏黑駒', redhare:'Fenrir・騎赤兔馬', holy:'Fenrir・騎聖獸斯雷普尼爾' },
  };
  const skinName = () => mountedSkins[appearanceSelect.value]?.[mountedType] || appearanceSelect.value;
  function updateAtlas() {
    const skin = skins[skinName()];
    const bath = (currentInnScene === 'inn-spring' || currentInnScene === 'tianfu-hall') && ['Fenrir', 'Mukoda'].includes(appearanceSelect.value) ? skins[appearanceSelect.value]?.bath : null;
    sprite.dataset.bath = String(Boolean(bath));
    sprite.dataset.whipPractice = 'false';
    sprite.dataset.whipCombat = 'false';
    if (bath) {
      sprite.dataset.frames = '1';
      sprite.dataset.vitalArt = 'true';
      sprite.style.backgroundSize = '160px 160px';
      sprite.style.backgroundPosition = 'center';
      sprite.style.backgroundImage = `url("${bath}")`;
      return;
    }
    const mode = currentMode === 'combat' ? 'combat' : 'practice';
    // 騎馬時用騎馬圖集（它有六系武器列，鞭也在裡面），鞭的單張圖只在沒騎馬時用
    const whipArt = appearanceSelect.value === 'Mukoda' && select.value === '鞭' && skinName() === 'Mukoda' ? skins.Mukoda?.[mode === 'combat' ? 'whipCombat' : 'whipPractice'] : null;
    if (whipArt) {
      sprite.dataset.whipPractice = String(mode === 'practice');
      sprite.dataset.whipCombat = String(mode === 'combat');
      sprite.dataset.frames = '1';
      sprite.dataset.vitalArt = 'true';
      sprite.style.backgroundSize = '160px 160px';
      sprite.style.backgroundPosition = 'center';
      sprite.style.backgroundImage = `url("${whipArt}")`;
      return;
    }
    sprite.style.backgroundSize = '';
    sprite.style.backgroundPosition = '';
    const separate = typeof skin === 'object';
    const variant = separate && skin[vitalState]?.[mode];
    const vitalArt = Boolean(variant);
    sprite.dataset.frames = separate ? String(skin.frames || 8) : '4';
    sprite.dataset.vitalArt = String(vitalArt);
    const url = variant || (separate ? skin[mode] : skin);
    const image = url ? `url("${url}")` : 'none';
    if (sprite.style.backgroundImage !== image) sprite.style.backgroundImage = image;
  }
  function setWeapon(weapon) {
    if (sprite.dataset.specialAttack === 'true' || sprite.dataset.genericAttack === 'true') finishSpecialAttack();
    const index = Math.max(0, WEAPONS.indexOf(weapon));
    select.value = WEAPONS[index];
    sprite.style.setProperty('--row', `${-160 * index}px`);
    sprite.dataset.specialWeapon = WEAPONS[index];
    const mounted = Boolean(mountedSkins[appearanceSelect.value]?.[mountedType]);
    const baseOffset = appearanceSelect.value === 'Fenrir' && !mounted ? index < 4 ? 18 : 28 : appearanceSelect.value === 'Mukoda' && !mounted ? -6 : 0;
    const hiddenWeaponOffset = index === WEAPONS.length - 1 && appearanceSelect.value !== 'Mukoda' ? 12 : 0;
    sprite.dataset.upright = String(['筍大', 'Fenrir'].includes(appearanceSelect.value) || hiddenWeaponOffset > 0);
    sprite.style.translate = `0 ${baseOffset + hiddenWeaponOffset}px`;
    updateAtlas();
    sprite.setAttribute('aria-label', `${appearanceSelect.value === '預設' ? '' : appearanceSelect.value}${WEAPONS[index]}系角色`);
  }
  function setAppearance(name) {
    appearanceSelect.value = Object.hasOwn(skins, name) ? name : '預設';
    sprite.dataset.special = String(appearanceSelect.value !== '預設');
    sprite.dataset.upright = String(['筍大', 'Fenrir'].includes(appearanceSelect.value));
    const scale = mountedSkins[appearanceSelect.value]?.[mountedType] ? 1
      : appearanceSelect.value === '小馬怪' || appearanceSelect.value === '猴大' ? 1.1
        : appearanceSelect.value === 'Fenrir' ? 1.6 : appearanceSelect.value === 'Mukoda' ? 1 : 1.4;
    sprite.style.setProperty('--character-scale', String(scale));
    updateAtlas();
    setWeapon(select.value);
  }
  function setMount(type) {
    const next = Object.values(mountedSkins).some(skinsForRole => Object.hasOwn(skinsForRole, type)) ? type : null;
    if (mountedType === next) return false;
    mountedType = next;
    setAppearance(appearanceSelect.value);
    return true;
  }
  function finishSpecialAttack() {
    clearTimeout(specialAttackTimer);
    specialAttackTimer = null;
    delete sprite.dataset.specialAttack;
    delete sprite.dataset.genericAttack;
    sprite.style.backgroundSize = '';
    sprite.style.backgroundPosition = '';
    updateAtlas();
  }
  function specialAttack() {
    const skin = skins[skinName()];
    const url = typeof skin === 'object' ? skin.special?.[select.value] : '';
    if (currentMode !== 'combat' || box.dataset.animate !== 'true') return false;
    finishSpecialAttack();
    if (!url) {
      sprite.dataset.genericAttack = 'true';
      specialAttackTimer = setTimeout(finishSpecialAttack, 800);
      return true;
    }
    sprite.dataset.specialAttack = 'true';
    sprite.style.backgroundImage = `url("${url}")`;
    sprite.style.backgroundSize = '640px 640px';
    sprite.style.backgroundPosition = '0 -120px';
    specialAttackTimer = setTimeout(finishSpecialAttack, 1200);
    return true;
  }
  sprite.addEventListener('animationend', event => {
    if (event.animationName === 'cw-special-attack') finishSpecialAttack();
  });
  const monsterSheets = [monsterUrl, extraMonsterUrl, batchMonsterUrl, commonMonsterUrl, wildMonsterUrl, tombMonsterUrl, factionMonsterUrl];
  const artUrls = { unknownMonsterUrl, redFlowerHenchmanUrl, redFlowerMemberUrl, redFlowerSeniorUrl };
  function render({ combat = false, practice = false, paused = false, fainted = false, opponent = null, room = null, qi = null, nearbyPlayers = [] } = {}) {
    currentInnScene = room?.innScene || '';
    currentMode = paused ? 'idle' : combat ? 'combat' : practice ? 'practice' : 'idle';
    if (currentMode !== 'combat' && (sprite.dataset.specialAttack === 'true' || sprite.dataset.genericAttack === 'true')) finishSpecialAttack();
    const percent = Number.isFinite(qi?.value) && Number.isFinite(qi?.max) && qi.max > 0 ? Math.max(0, Math.floor(qi.value * 100 / qi.max)) : null;
    const vital = fainted ? 'faint' : percent === null ? '' : percent >= 90 ? 'lively' : percent >= 30 ? 'tired' : 'faint';
    box.dataset.vital = vital;
    vitalState = vital || 'lively';
    updateAtlas();
    setWeapon(select.value);
    const scene = sceneForRoom(room);
    const background = scenes[scene] || (room?.innScene && scenes.indoor) || (scene === 'ginkgo' ? scenes.forest : '') || sceneUrl;
    stage.dataset.scene = scene === 'ginkgo' && !scenes.ginkgo ? 'forest' : scene;
    const backgroundImage = background ? `url("${background}")` : '';
    if (stage.style.backgroundImage !== backgroundImage) stage.style.backgroundImage = backgroundImage;
    const presentPlayers = Array.isArray(nearbyPlayers) ? nearbyPlayers : [];
    const visiblePlayers = presentPlayers.slice(0, 3);
    const showNearby = Boolean(nearbyPlayersUrl && currentMode !== 'combat' && visiblePlayers.length);
    stage.dataset.nearby = String(showNearby);
    nearby.replaceChildren();
    if (nearbyPlayersUrl && currentMode !== 'combat') {
      visiblePlayers.forEach((player, index) => {
        const entry = typeof player === 'string' ? { id:player } : player || {};
        const name = typeof entry.name === 'string' ? entry.name : '';
        const id = typeof entry.id === 'string' ? entry.id : '';
        const label = name || (id ? `玩家 ID ${id}` : '同房玩家');
        const portrait = make('button');
        portrait.type = 'button';
        portrait.className = 'cw-nearby-player';
        portrait.style.backgroundImage = `url("${nearbyPlayersUrl}")`;
        portrait.style.backgroundPosition = `${['0%','50%','100%'][index]} center`;
        portrait.title = label;
        portrait.setAttribute('aria-label', label);
        const nameTag = make('span', label); nameTag.className = 'cw-nearby-name';
        portrait.append(nameTag);
        nearby.append(portrait);
      });
      if (presentPlayers.length > 3) {
        const count = make('span', `+${presentPlayers.length - 3}`);
        count.className = 'cw-nearby-count';
        nearby.append(count);
      }
    }
    nearby.hidden = !showNearby;
    box.dataset.mode = currentMode;
    title.textContent = `角色動畫・${{ idle:'待機', combat:'戰鬥', practice:'練功' }[currentMode]}`;
    const name = combat && opponent ? String(opponent.name || opponent.full || '').slice(0, 120) : '';
    enemy.hidden = !name;
    enemyName.textContent = name;
    enemyName.title = name;
    const { kind, known, special: specialUrl, url: artUrl, frame, sheet } = enemyArtOf(name, opponent?.id, monsterSheets, artUrls);
    enemy.dataset.kind = kind;
    enemyArt.style.backgroundImage = artUrl ? `url("${artUrl}")` : 'none';
    enemyArt.style.backgroundSize = known && !specialUrl ? `384px ${sheetRows(sheet) * 128}px` : 'contain';
    enemyArt.style.backgroundPosition = known && !specialUrl ? `${-(frame % 3) * 128}px ${-Math.floor(frame / 3) * 128}px` : 'center';
    enemyArt.textContent = artUrl ? '' : '外觀待補';
    enemyArt.setAttribute('role', 'img');
    enemyArt.setAttribute('aria-label', known ? `${name}（外觀示意）` : artUrl ? `${name}（通用小怪）` : '外觀待補');
  }
  select.addEventListener('change', () => setWeapon(select.value));
  appearanceSelect.addEventListener('change', () => setAppearance(appearanceSelect.value));
  function setMotion(enabled) {
    motion.checked = Boolean(enabled);
    box.dataset.animate = String(motion.checked);
  }
  motion.addEventListener('change', () => setMotion(motion.checked));
  setMotion(!doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  setWeapon('劍'); render();
  // 3D 地圖用（唯讀）：目前外觀與武器那一列的待機圖（圖集第一欄）：{ url, cols, rows, col, row, combat }；沒有圖、或現在是單張的特殊圖（鞭、疲態）回 null；泡湯圖回單格的 { …, bath: true, combat: null }。
  // combat＝戰鬥時播的格子 { from, count, ms }，和上面 cw-combat／cw-eight 的欄數與速度一樣（八格的圖整列播，其他是後四欄）；單張的圖是 null
  function selfSprite() {
    if (mountedType && !mountedSkins[appearanceSelect.value]?.[mountedType]) return null; // 騎馬但這個外觀沒有騎馬圖集（預設）：3D 地圖畫方塊人騎馬
    // 鞭的單張圖 3D 用不了，改給 Mukoda 圖集（八格六列）裡鞭那一列
    const whip = sprite.dataset.whipPractice === 'true' ? 'practice' : sprite.dataset.whipCombat === 'true' ? 'combat' : '';
    const whipAtlas = whip && skins.Mukoda?.[whip];
    if (whipAtlas) return { url: whipAtlas, cols: 8, rows: 6, col: 0, row: Math.max(0, WEAPONS.indexOf(select.value)), combat: { from: 0, count: 8, ms: 960 } };
    if (sprite.dataset.bath === 'true') {
      const bath = /url\("(.*)"\)/.exec(sprite.style.backgroundImage ?? '');
      return bath ? { url: bath[1], cols: 1, rows: 1, col: 0, row: 0, bath: true, combat: null } : null;
    }
    if (sprite.dataset.vitalArt === 'true') return null;
    const match = /url\("(.*)"\)/.exec(sprite.style.backgroundImage ?? '');
    const combat = sprite.dataset.frames === '8' ? { from: 0, count: 8, ms: 960 } : sprite.dataset.frames === '1' ? null : { from: 4, count: 4, ms: 720 };
    return match ? { url: match[1], cols: 8, rows: 6, col: 0, row: Math.max(0, WEAPONS.indexOf(select.value)), combat } : null;
  }
  // 3D 地圖的怪物立牌用（唯讀）：怪名（加 ID）對應的圖 { url, cols, rows, col, row }，對應規則和面板的對手圖是同一份（enemyArtOf）；
  // 圖集的格子是 3 欄、列數依哪張圖集（sheetRows），專用圖與通用圖是單張（1×1）；連通用圖都沒有回 null
  function enemySprite(name, id) {
    const art = enemyArtOf(String(name ?? '').slice(0, 120), id, monsterSheets, artUrls);
    if (!art.url) return null;
    return art.known && !art.special ? { url: art.url, cols: 3, rows: sheetRows(art.sheet), col: art.frame % 3, row: Math.floor(art.frame / 3) } : { url: art.url, cols: 1, rows: 1, col: 0, row: 0 };
  }
  // 3D 地圖的其他玩家立牌用（唯讀）：{ generic: 欄 } 是 nearby-players 圖（三個通用角色橫排）的那一欄，{ skin: 外觀名 } 是該外觀圖集的待機格（第一欄、劍那一列）；
  // 加 mount（white 等）給該外觀騎那匹馬的圖集；對應的圖還沒下載、或外觀名不認得回 null（3D 畫方塊小人）。和面板的外觀選擇無關，別的玩家只畫待機
  function playerSprite({ generic, skin, mount } = {}) {
    if (Number.isInteger(generic)) return nearbyPlayersUrl ? { url: nearbyPlayersUrl, cols: 3, rows: 1, col: generic, row: 0 } : null;
    const name = mount ? mountedSkins[skin]?.[mount] : skin; // 騎馬時只給該外觀的騎馬圖集，沒有就回 null
    const entry = Object.hasOwn(skins, name) ? skins[name] : null;
    const url = typeof entry === 'object' ? entry?.practice : entry;
    return url ? { url, cols: 8, rows: 6, col: 0, row: 0 } : null;
  }
  return { setWeapon, setAppearance, setMount, render, setMotion, specialAttack, selfSprite, enemySprite, playerSprite };
}
// 動畫留在遊戲頁，主控制面板收合或移入置頂視窗都不會帶走它。
function attachFloating(root, ...urls) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const key = 'characterPanelUi';
  const enabledKey = 'characterAnimationEnabled';
  const preferencesKey = 'characterAnimationPreferences';
  const store = win.chrome.storage.local;
  const host = doc.createElement('div');
  host.id = 'catworld-character-panel';
  host.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483646;max-width:100vw;';
  const shadow = host.attachShadow({ mode:'open' });
  // 遊戲的 window.onclick 會把焦點搶回指令列，不能讓它關掉原生下拉選單。
  shadow.addEventListener('click', event => event.stopPropagation());
  const style = doc.createElement('style');
  style.textContent = ':host{color:#eee;font:13px Arial,sans-serif} .window{width:400px;max-width:100vw;background:#252830;border:1px solid #666;border-radius:8px;box-sizing:border-box;box-shadow:0 3px 16px #0008;max-height:100vh;overflow:auto} .bar{display:flex;align-items:center;gap:8px;padding:7px;cursor:move;touch-action:none;user-select:none} .bar span{flex:1} button,select{font:inherit} button{cursor:pointer} .cw-character{margin:0 6px 6px} .cw-size-control{display:flex;align-items:center;gap:8px;margin:4px 0 2px;font-size:12px} .cw-size-control input{flex:1;min-width:60px} .cw-size-control output{min-width:44px;text-align:right} .cw-asset-status{margin:0 8px 6px;font-size:12px} .cw-asset-status.warn{color:#ffb347}';
  const frame = doc.createElement('div'); frame.className = 'window';
  const bar = doc.createElement('div'); bar.className = 'bar';
  const label = doc.createElement('span'); label.textContent = '角色動畫';
  const close = doc.createElement('button'); close.textContent = '×'; close.setAttribute('aria-label','關閉角色動畫');
  const assetStatus = doc.createElement('div'); assetStatus.className = 'cw-asset-status'; assetStatus.hidden = true;
  bar.append(label, close); frame.append(bar); shadow.append(style, frame);
  const api = attach(frame, ...urls);
  frame.prepend(bar);
  bar.after(assetStatus);
  const box = frame.querySelector('.cw-character');
  const weaponSelect = box.querySelector('[aria-label="武器"]');
  const skinSelect = box.querySelector('[aria-label="角色外觀"]');
  const motionCheck = box.querySelector('input[type="checkbox"]');
  const sizeRow = doc.createElement('label'); sizeRow.className = 'cw-size-control';
  sizeRow.append(doc.createTextNode('面板大小'));
  const sizeInput = doc.createElement('input'); sizeInput.type = 'range'; sizeInput.min = '260'; sizeInput.max = '600'; sizeInput.step = '10'; sizeInput.setAttribute('aria-label','角色動畫面板大小');
  const sizeOutput = doc.createElement('output');
  sizeRow.append(sizeInput, sizeOutput);
  box.querySelector('.cw-character-stage').before(sizeRow);
  let customWeapon = false;
  let preferencesChanged = false;
  box.addEventListener('change', event => {
    if (![weaponSelect, skinSelect, motionCheck].includes(event.target)) return;
    preferencesChanged = true;
    if (event.target === weaponSelect) customWeapon = true;
    store.set({ [preferencesKey]:{
      weapon:customWeapon ? weaponSelect.value : null,
      appearance:skinSelect.value,
      motion:motionCheck.checked,
    } }).catch(() => {});
  });
  store.get(preferencesKey).then(data => {
    if (preferencesChanged) return;
    const saved = data[preferencesKey];
    if (!saved) return;
    customWeapon = WEAPONS.includes(saved.weapon);
    if (customWeapon) api.setWeapon(saved.weapon);
    api.setAppearance(saved.appearance);
    if (typeof saved.motion === 'boolean') api.setMotion(saved.motion);
  }).catch(() => {});
  doc.documentElement.append(host);
  const ui = { left:null, top:null, collapsed:false, dock:null, width:400 };
  // 吸附：放開拖曳時離遊戲的地圖或 monitor 視窗某一邊 SNAP 以內，就貼齊那一邊並記住（dock：視窗 id、哪一邊、沿著邊的位移），
  // 之後每次 place 都跟著那個視窗的位置走；視窗沒打開就用最後的 left/top。拖開（放開時不靠近）就取消
  const DOCK_IDS = ['monitor', 'map_table'];
  const SNAP = 16;
  const gameRect = id => {
    const el = doc.getElementById(id);
    if (!el || win.getComputedStyle(el).visibility !== 'visible') return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? r : null;
  };
  const near = (a, b) => Math.abs(a - b) <= SNAP;
  function snapTo(r) {
    let best = null;
    DOCK_IDS.forEach(id => {
      const w = gameRect(id);
      if (!w) return;
      const across = r.left < w.right && r.left + r.width > w.left;
      const along = r.top < w.bottom && r.top + r.height > w.top;
      const xOffset = near(r.left, w.left) ? 0 : r.left - w.left;
      const yOffset = near(r.top, w.top) ? 0 : r.top - w.top;
      [
        across && { side:'below', gap:Math.abs(r.top - w.bottom), offset:xOffset },
        across && { side:'above', gap:Math.abs(r.top + r.height - w.top), offset:xOffset },
        along && { side:'right', gap:Math.abs(r.left - w.right), offset:yOffset },
        along && { side:'left', gap:Math.abs(r.left + r.width - w.left), offset:yOffset },
      ].forEach(c => { if (c && c.gap <= SNAP && (!best || c.gap < best.gap)) best = { id, side:c.side, offset:c.offset, gap:c.gap }; });
    });
    return best && { id:best.id, side:best.side, offset:best.offset };
  }
  function dockedAt(dock, r) {
    const w = dock && gameRect(dock.id);
    if (!w) return null;
    if (dock.side === 'below') return { left:w.left + dock.offset, top:w.bottom };
    if (dock.side === 'above') return { left:w.left + dock.offset, top:w.top - r.height };
    if (dock.side === 'right') return { left:w.right, top:w.top + dock.offset };
    return { left:w.left - r.width, top:w.top + dock.offset };
  }
  let enabled = false;
  let changed = false;
  const save = () => { changed = true; store.set({ [key]:{ ...ui } }).catch(() => {}); };
  function applyPanelWidth(value) {
    ui.width = Math.max(260, Math.min(600, Math.round((Number(value) || 400) / 10) * 10));
    const zoom = ui.width / 400;
    frame.style.zoom = String(zoom);
    frame.style.maxWidth = `${100 / zoom}vw`;
    frame.style.maxHeight = `${100 / zoom}vh`;
    sizeInput.value = String(ui.width);
    sizeOutput.textContent = `${ui.width}px`;
  }
  function place() {
    if (host.hidden) return;
    const r = host.getBoundingClientRect();
    const width = doc.documentElement.clientWidth || win.innerWidth;
    const height = doc.documentElement.clientHeight || win.innerHeight;
    const at = dockedAt(ui.dock, r) || (Number.isFinite(ui.left) && Number.isFinite(ui.top) ? ui : null);
    if (at) {
      host.style.left = `${Math.max(0, Math.min(at.left, width - r.width))}px`;
      host.style.top = `${Math.max(0, Math.min(at.top, height - r.height))}px`;
      host.style.right = host.style.bottom = 'auto';
    }
  }
  // suppressed：3D 地圖開著時由 content.js 收起面板（畫面太擠）；圖與狀態照常更新，3D 的立牌照樣拿得到
  let suppressed = false;
  function show() {
    host.hidden = !enabled || suppressed;
    box.open = enabled && !ui.collapsed;
    place();
  }
  sizeInput.addEventListener('input', () => { changed = true; applyPanelWidth(sizeInput.value); place(); });
  sizeInput.addEventListener('change', save);
  close.addEventListener('click', () => {
    enabled = false; show();
    store.set({ [enabledKey]:false }).catch(() => {});
  });
  box.addEventListener('toggle', () => {
    if (enabled && ui.collapsed === box.open) { ui.collapsed = !box.open; save(); }
    place();
  });
  bar.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button')) return;
    e.preventDefault();
    const r = host.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    ui.dock = null;
    bar.setPointerCapture(e.pointerId);
    const move = ev => { ui.left = ev.clientX - x; ui.top = ev.clientY - y; place(); };
    const end = () => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', end);
      bar.removeEventListener('pointercancel', end);
      const r = host.getBoundingClientRect(); ui.left = r.left; ui.top = r.top;
      ui.dock = snapTo(r);
      const at = dockedAt(ui.dock, r);
      if (at) { ui.left = at.left; ui.top = at.top; place(); }
      save();
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', end);
    bar.addEventListener('pointercancel', end);
  });
  win.addEventListener('resize', place);
  const onChanged = (changes, area) => {
    if (area !== 'local' || !changes[enabledKey]) return;
    changed = true;
    enabled = changes[enabledKey].newValue === true;
    if (enabled) ui.collapsed = false;
    show();
  };
  win.chrome.storage.onChanged.addListener(onChanged);
  store.get([key, enabledKey]).then(data => {
    if (!changed) {
      Object.assign(ui, data[key]);
      if (!data[key] || data[key].width === undefined || data[key].width === 310) {
        ui.width = 400;
        save();
      }
      applyPanelWidth(ui.width);
      enabled = data[enabledKey] === true;
      show();
    }
  }).catch(() => {});
  show();
  return {
    ...api,
    setWeapon(weapon) { if (!customWeapon) api.setWeapon(weapon); },
    render(state) { api.render(state); place(); },
    setSuppressed(on) { suppressed = on === true; show(); },
    // 角色圖下載狀態：空字串就隱藏；level 'warn' 用琥珀色，換訊息時舊的上色一併清掉
    setStatus(text, level) {
      assetStatus.textContent = text || '';
      assetStatus.hidden = !text;
      assetStatus.classList.toggle('warn', level === 'warn');
    },
    destroy() { win.removeEventListener('resize', place); win.chrome.storage.onChanged.removeListener?.(onChanged); host.remove(); },
  };
}
globalThis.CatworldCharacterAnimation = { WEAPONS, attach, attachFloating, createCombatTracker, createFaintTracker, createMountTracker };
})();
