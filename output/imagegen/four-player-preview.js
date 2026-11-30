['熊大','猴大','小馬怪','筍大'].forEach((name,index)=>{
  const section=document.createElement('section');
  const heading=document.createElement('h2');heading.textContent=name;
  document.querySelector('main').append(section);
  const base='../../catworld-auto-command/assets/';
  const appearances=Object.fromEntries(['熊大','猴大','小馬怪','筍大'].map((n,i)=>[n,base+'player-'+['bear','monkey','horse','bamboo'][i]+'.png']));
  const player=CatworldCharacterAnimation.attach(section,base+'characters.png',base+'monsters.png',base+'monsters-extra.png',base+'monsters-batch3.png',base+'monsters-common.png',base+'monsters-wild.png',base+'battle-forest.png',appearances);
  section.prepend(heading);
  player.setAppearance(name);
  player.setWeapon('劍');
  for(const [label,state] of [['練功',{practice:true}],['戰鬥',{combat:true,opponent:{name:'野狼'}}],['待機',{}]]){
    const button=document.createElement('button');button.textContent=label;
    button.addEventListener('click',()=>{player.setMotion(true);player.render(state);});
    section.append(button);
  }
  player.setMotion(true);player.render({practice:true});
});
