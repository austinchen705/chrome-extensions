const api = globalThis.CatworldCharacterAnimation;
const enemies = ["禿鷹","小鸛鳥","天堂鳥","怨靈","食屍鬼","獸人","狼頭人","狗頭人","虎頭人","毒磨菇","仙人掌","螳螂","獅子","白猿","巨大山豬","梅花鹿","雪兔","玉蜂","巨蛾","綠蜥","火龜","大肚蛙","深海龍蝦","巨型寄居蟹",'和尚', '初級伊賀忍者', '初級峨嵋派 骷髏人', '黑熊', '花豹', '沙蠍', '黑蜈蚣', '鱷魚', '大閘蟹', '樹精', '岩石怪', '食人花', '夜梟', '巨蝙蝠', '腐屍', '第五代全真弟子', '第三代全真弟子', '戰士', '蒙古兵', '蒙古王子 霍都', '襄陽守軍 大隊長', '野狗', '藍蜘', '狂巨鼠', '野狼', '老虎', '毒蛇', '山賊', '道士', '士兵'];
api.WEAPONS.forEach((weapon, index) => {
  const section = document.createElement('section');
  document.querySelector('main').append(section);
  const player = api.attach(section, '../../catworld-auto-command/assets/characters.png', '../../catworld-auto-command/assets/monsters.png', '../../catworld-auto-command/assets/monsters-extra.png', '../../catworld-auto-command/assets/monsters-batch3.png', '../../catworld-auto-command/assets/monsters-common.png', '../../catworld-auto-command/assets/monsters-wild.png', '../../catworld-auto-command/assets/battle-forest.png');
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
