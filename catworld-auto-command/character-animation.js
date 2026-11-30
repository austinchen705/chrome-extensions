// 六系角色逐格動畫：只呈現外掛狀態，不送遊戲指令。節點可隨面板搬到置頂浮窗。
(() => {
if (globalThis.CatworldCharacterAnimation) return;
const WEAPONS = ['劍', '刀', '杖', '鞭', '拳套', '暗器'];
// 外觀只是類型示意，沒有已知對應的名字不套用人形或獸類。
const ENEMIES = [
  ['huodu', /霍都|\bhuo du\b/i, 10, true],
  ['captain', /隊長|\bcaptain\b/i, 11, true],
  ['mongol', /蒙古兵|蒙古戰士|\bmongol\b/i, 9, true],
  ['warrior', /戰士|武士|\bwarrior\b/i, 8, true],
  ['junior-disciple', /第[四五六七八九十4-9]+代.*弟子/i, 6, true],
  ['senior-disciple', /弟子|\bdisciple\b/i, 7, true],
  ['dog', /野狗|\bdog\b/i, 0, true],
  ['bat', /蝙蝠|\bbat\b/i, 1, true],
  ['zombie', /腐屍|\bzombie\b|\bmarsh body\b/i, 2, true],
  ['spider', /藍蜘|蜘蛛|\bspider\b/i, 3, true],
  ['owl', /夜梟|貓頭鷹|\bowl\b/i, 4, true],
  ['rat', /巨鼠|老鼠|\brat\b/i, 5, true],
  ['wolf', /野狼|灰狼|白狼|黑狼|\bwolf\b/i, 0],
  ['tiger', /老虎|猛虎|白虎|\btiger\b/i, 1],
  ['snake', /毒蛇|青蛇|蟒蛇|眼鏡蛇|\bsnake\b/i, 2],
  ['bandit', /山賊|強盜|土匪|\bbandit\b/i, 3],
  ['taoist', /道士|道人|道長|\btaoist\b/i, 4],
  ['soldier', /士兵|守軍|官兵|\bsoldier\b|\bguard\b/i, 5],
];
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
const STYLE = `
.cw-character { margin:6px 0; border:1px solid #555; border-radius:8px; padding:6px; }
.cw-character summary { cursor:pointer; }
.cw-character-stage { display:flex; justify-content:center; background:#20232b; border-radius:6px; margin-top:6px; }
.cw-character-sprite { flex:0 0 160px; width:160px; height:160px; background-size:1280px 960px; background-repeat:no-repeat; background-position:0 var(--row); }
.cw-enemy { width:128px; flex:0 0 128px; text-align:center; }
.cw-enemy[hidden] { display:none; }
.cw-enemy-art { width:128px; height:128px; border-radius:12px; background-size:384px 256px; background-repeat:no-repeat; }
.cw-enemy-name { font-size:12px; overflow-wrap:anywhere; }
.cw-enemy-art:empty { line-height:128px; }
.cw-character[open][data-animate="true"][data-mode="combat"] .cw-enemy-art { animation:cw-enemy .72s ease-in-out infinite; }
@keyframes cw-enemy { 0%,100% {transform:translateX(0)} 55% {transform:translateX(5px) rotate(3deg)} }
.cw-character[open][data-animate="true"][data-mode="practice"] .cw-character-sprite { animation:cw-practice 1.2s steps(4) infinite; }
.cw-character[open][data-animate="true"][data-mode="combat"] .cw-character-sprite { animation:cw-combat .72s steps(4) infinite; }
@keyframes cw-practice { from {background-position-x:0} to {background-position-x:-640px} }
@keyframes cw-combat { from {background-position-x:-640px} to {background-position-x:-1280px} }
`;
function attach(root, imageUrl, monsterUrl = '', extraMonsterUrl = '') {
  const doc = root.ownerDocument || root;
  const make = (tag, text) => { const node = doc.createElement(tag); if (text) node.textContent = text; return node; };
  const style = make('style', STYLE);
  const box = make('details');
  box.className = 'cw-character';
  box.open = true;
  const title = make('summary', '角色動畫・待機');
  const label = make('label', '角色：');
  const select = make('select');
  WEAPONS.forEach(weapon => { const option = make('option', weapon); option.value = weapon; select.append(option); });
  label.append(select);
  const motionLabel = make('label');
  const motion = make('input'); motion.type = 'checkbox';
  motionLabel.append(motion, doc.createTextNode('播放動畫'));
  const stage = make('div'); stage.className = 'cw-character-stage';
  const sprite = make('div'); sprite.className = 'cw-character-sprite';
  sprite.style.backgroundImage = `url("${imageUrl}")`;
  sprite.setAttribute('role', 'img');
  const enemy = make('div'); enemy.className = 'cw-enemy'; enemy.hidden = true;
  const enemyArt = make('div'); enemyArt.className = 'cw-enemy-art';
  const enemyName = make('div'); enemyName.className = 'cw-enemy-name';
  enemy.append(enemyArt, enemyName);
  stage.append(sprite, enemy); box.append(title, label, motionLabel, stage);
  root.append(style);
  (root.querySelector('.body') || root.body || root).prepend(box);
  let currentMode = 'idle';
  function setWeapon(weapon) {
    const index = Math.max(0, WEAPONS.indexOf(weapon));
    select.value = WEAPONS[index];
    sprite.style.setProperty('--row', `${-160 * index}px`);
    sprite.setAttribute('aria-label', `${WEAPONS[index]}系角色`);
  }
  function render({ combat = false, practice = false, paused = false, opponent = null } = {}) {
    currentMode = paused ? 'idle' : combat ? 'combat' : practice ? 'practice' : 'idle';
    box.dataset.mode = currentMode;
    title.textContent = `角色動畫・${{ idle:'待機', combat:'戰鬥', practice:'練功' }[currentMode]}`;
    const name = combat && opponent ? String(opponent.name || opponent.full || '').slice(0, 120) : '';
    enemy.hidden = !name;
    enemyName.textContent = name;
    const entry = ENEMIES.find(([, pattern]) => pattern.test(`${name} ${opponent?.id || ''}`));
    const [kind, , frame = 0, extra = false] = entry || ['unknown'];
    const url = extra ? extraMonsterUrl : monsterUrl;
    enemy.dataset.kind = kind;
    enemyArt.style.backgroundImage = entry && url ? `url("${url}")` : 'none';
    enemyArt.style.backgroundSize = `384px ${extra ? 512 : 256}px`;
    enemyArt.style.backgroundPosition = `${-(frame % 3) * 128}px ${-Math.floor(frame / 3) * 128}px`;
    enemyArt.textContent = entry && url ? '' : '外觀待補';
    enemyArt.setAttribute('role', 'img');
    enemyArt.setAttribute('aria-label', entry && url ? `${name}（外觀示意）` : '外觀待補');
  }
  select.addEventListener('change', () => setWeapon(select.value));
  function setMotion(enabled) {
    motion.checked = Boolean(enabled);
    box.dataset.animate = String(motion.checked);
  }
  motion.addEventListener('change', () => setMotion(motion.checked));
  setMotion(!doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  setWeapon('劍'); render();
  return { setWeapon, render, setMotion };
}
globalThis.CatworldCharacterAnimation = { WEAPONS, attach, createCombatTracker };
})();
