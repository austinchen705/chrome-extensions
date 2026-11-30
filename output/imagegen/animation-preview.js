const api = globalThis.CatworldCharacterAnimation;
const enemies = ['夜梟', '巨蝙蝠', '腐屍', '第五代全真弟子', '第三代全真弟子', '戰士', '蒙古兵', '蒙古王子 霍都', '襄陽守軍 大隊長', '野狗', '藍蜘', '狂巨鼠', '野狼', '老虎', '毒蛇', '山賊', '道士', '士兵'];
api.WEAPONS.forEach((weapon, index) => {
  const section = document.createElement('section');
  document.querySelector('main').append(section);
  const player = api.attach(section, '../../catworld-auto-command/assets/characters.png', '../../catworld-auto-command/assets/monsters.png', '../../catworld-auto-command/assets/monsters-extra.png');
  const enemyLabel = document.createElement('label'); enemyLabel.textContent = '對手：';
  const enemySelect = document.createElement('select');
  for (const name of enemies) {
    const option = document.createElement('option'); option.textContent = name; enemySelect.append(option);
  }
  enemySelect.value = enemies[index]; enemyLabel.append(enemySelect); section.append(enemyLabel);
  let current = { combat:true };
  const render = () => player.render({ ...current, opponent:{name:enemySelect.value} });
  enemySelect.addEventListener('change', render);
  player.setWeapon(weapon); render();
  for (const [name, state] of [['練功', { practice:true }], ['戰鬥', { combat:true }], ['停止', {}]]) {
    const button = document.createElement('button'); button.textContent = name;
    button.addEventListener('click', () => {
      if (state.practice || state.combat) player.setMotion(true);
      current = state; render();
    }); section.append(button);
  }
});
