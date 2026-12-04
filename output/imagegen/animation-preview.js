const api = globalThis.CatworldCharacterAnimation;
const base = '../../catworld-auto-command/assets/';
const url = name => `${base}${name}.png`;
const weapons = api.WEAPONS;
const mountSkin = name => { const image=url(name); return {practice:image,combat:image,frames:4}; };
const appearances = {
  '猴大': { practice:url('player-monkey-cute'), combat:url('player-monkey-cute'), tired:{practice:url('player-monkey-tired-practice'),combat:url('player-monkey-tired-combat')}, faint:{practice:url('player-monkey-faint-practice'),combat:url('player-monkey-faint-combat')} },
  '小馬怪': { practice:url('player-horse'), combat:url('player-horse'), tired:{practice:url('player-horse-tired-practice'),combat:url('player-horse-tired-combat')}, faint:{practice:url('player-horse-faint-practice'),combat:url('player-horse-faint-combat')} },
  '筍大': { practice:url('player-bamboo'), combat:url('player-bamboo'), frames:4, tired:{practice:url('player-bamboo-tired'),combat:url('player-bamboo-tired')}, faint:{practice:url('player-bamboo-faint'),combat:url('player-bamboo-faint')} },
  Fenrir: { practice:url('player-fenrir-practice'), combat:url('player-fenrir-combat') },
  Mukoda: { practice:url('player-mukoda-practice'), combat:url('player-mukoda-combat'), special:{'劍':url('player-mukoda-special-sword')}, tired:{practice:url('player-mukoda-tired-practice'),combat:url('player-mukoda-tired-combat')}, faint:{practice:url('player-mukoda-faint-practice'),combat:url('player-mukoda-faint-combat')} },
  'Mukoda・騎白馬': { practice:url('player-mukoda-mount-white-practice'), combat:url('player-mukoda-mount-white-combat'), frames:8 },
  'Mukoda・騎烏黑駒': { practice:url('player-mukoda-mount-black-practice'), combat:url('player-mukoda-mount-black-combat'), frames:8 },
  'Mukoda・騎赤兔馬': { practice:url('player-mukoda-mount-redhare-practice'), combat:url('player-mukoda-mount-redhare-combat'), frames:8 },
  'Mukoda・騎聖獸斯雷普尼爾': { practice:url('player-mukoda-mount-holy-practice'), combat:url('player-mukoda-mount-holy-combat'), frames:8 },
  '猴大・騎白馬':mountSkin('player-monkey-cute-mount-white'),
  '猴大・騎烏黑駒':mountSkin('player-monkey-cute-mount-black'),
  '猴大・騎赤兔馬':mountSkin('player-monkey-cute-mount-redhare'),
  '猴大・騎聖獸斯雷普尼爾':mountSkin('player-monkey-cute-mount-holy'),
  '小馬怪・騎白馬':mountSkin('player-horse-mount-white'),
  '小馬怪・騎烏黑駒':mountSkin('player-horse-mount-black'),
  '小馬怪・騎赤兔馬':mountSkin('player-horse-mount-redhare'),
  '小馬怪・騎聖獸斯雷普尼爾':mountSkin('player-horse-mount-holy'),
  '筍大・騎白馬':mountSkin('player-bamboo-mount-white'),
  '筍大・騎烏黑駒':mountSkin('player-bamboo-mount-black'),
  '筍大・騎赤兔馬':mountSkin('player-bamboo-mount-redhare'),
  '筍大・騎聖獸斯雷普尼爾':mountSkin('player-bamboo-mount-holy'),
  'Fenrir・騎白馬':mountSkin('player-fenrir-mount-white'),
  'Fenrir・騎烏黑駒':mountSkin('player-fenrir-mount-black'),
  'Fenrir・騎赤兔馬':mountSkin('player-fenrir-mount-redhare'),
  'Fenrir・騎聖獸斯雷普尼爾':mountSkin('player-fenrir-mount-holy')
};
const scenes = Object.fromEntries(['forest','town','mountain','indoor','cave'].map(name => [name,url(`battle-${name}`)]));
const viewer = document.querySelector('#viewer');
const player = api.attach(viewer,url('characters'),url('monsters'),url('monsters-extra'),url('monsters-batch3'),url('monsters-common'),url('monsters-wild'),url('monsters-tomb'),url('monsters-factions'),url('battle-forest'),appearances,{scenes,unknownMonsterUrl:url('enemy-unknown')});
viewer.querySelector('select[aria-label="武器"]').parentElement.hidden = true;
const appearance = viewer.querySelector('select[aria-label="角色外觀"]');
const weaponButtons = document.querySelector('#weapons');
const modeButtons = document.querySelector('#modes');
const qiButtons = document.querySelector('#qi');
const mountSelect = document.querySelector('#mount-state');
let mode = 'practice';
let qiValue = 100;
const button = (parent,label,value,activate) => { const b=document.createElement('button'); b.type='button'; b.textContent=label; b.dataset.value=value; b.addEventListener('click',activate); parent.append(b); return b; };
const updateButtons = () => {
  weaponButtons.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.value===viewer.querySelector('select[aria-label="武器"]').value)));
  modeButtons.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.value===mode)));
  qiButtons.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.value)===qiValue)));
};
const render = () => {
  player.setMotion(true);
  player.render({practice:mode==='practice',combat:mode==='combat',opponent:mode==='combat'?{name:'野狼'}:null,qi:{value:qiValue,max:100}});
  updateButtons();
};
weapons.forEach(name=>button(weaponButtons,name,name,()=>{player.setWeapon(name);render()}));
[['練功','practice'],['戰鬥','combat'],['待機','idle']].forEach(([label,value])=>button(modeButtons,label,value,()=>{mode=value;render()}));
[['綠 100%','100'],['黃 60%','60'],['紅 15%','15']].forEach(([label,value])=>button(qiButtons,label,value,()=>{qiValue=Number(value);render()}));
appearance.addEventListener('change',render);
mountSelect.addEventListener('change',()=>{player.setMount(mountSelect.value);render()});
document.querySelector('#special-attack').addEventListener('click',()=>{
  appearance.value='Mukoda';
  player.setAppearance('Mukoda');
  player.setWeapon('劍');
  mode='combat';
  render();
  player.specialAttack();
});
document.querySelector('#current-special-attack').addEventListener('click',()=>{
  player.setAppearance(appearance.value);
  player.setWeapon(viewer.querySelector('select[aria-label="武器"]').value);
  mode='combat';
  render();
  player.specialAttack();
});
render();
