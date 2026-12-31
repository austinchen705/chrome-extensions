// 招式列表：解析 careers 的輸出、依 skills-data.js 列出已悟的招式並依傷害上色。
// 純函式直接測；遊戲頁的部分用整個 content script 在 jsdom 裡跑（假的 background 用 lookup 回真實資料）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ui, boot, waitFor, sleep } = require('../../helpers/game-page');

const root = path.join(__dirname, '..', '..', '..', 'catworld-auto-command');
const SKILLS_DATA = new Function(`${fs.readFileSync(path.join(root, 'skills-data.js'), 'utf8')}; return SKILLS_DATA;`)();
require('../../../catworld-auto-command/skill-moves.js');
require('../../../catworld-auto-command/move-fx.js');
const S = globalThis.CatworldSkillMoves;

const CAREERS = `【 道  士 】[罪]timer的犯人「傳說的魔獸」愛吃肉的緋爾(fenrir)

 你是一位十四歲的男性人類，乙酉年四月三十日戌時生。

 你的師父是歐冶子。你的職業是劍客。

 你目前的武器經驗為下:
   劍客      (     sword)  經驗: 140169   潛能: 1963(92%)
   拳術家    (   unarmed)  經驗: 5139     潛能: 2866(69%)

 你所領悟的招式數目為:
   全真劍法          :  5 招
   雪山劍法          :  5 招
`;

test('parseLearned reads the skill lines under the header and nothing else', () => {
  assert.deepEqual(S.parseLearned(CAREERS), [{ name: '全真劍法', count: 5 }, { name: '雪山劍法', count: 5 }]);
  assert.deepEqual(S.parseLearned('   全真劍法          :  5 招\n'), [], 'no header, no list');
  assert.deepEqual(S.parseLearned(''), []);
  assert.deepEqual(S.parseLearned(null), []);
  assert.deepEqual(S.parseLearned('你所領悟的招式數目為:   全真劍法          :  5 招   雪山劍法          :  5 招'), [{ name: '全真劍法', count: 5 }, { name: '雪山劍法', count: 5 }], 'works when the lines come with no line breaks');
});

test('lookup returns only the skills asked for, by exact name', () => {
  const found = S.lookup(SKILLS_DATA, ['全真劍法', '全真劍法', '不存在的武功']);
  assert.deepEqual(Object.keys(found), ['全真劍法']);
  assert.equal(found['全真劍法'].moves.length, 11);
  assert.equal(found['全真劍法'].moves[0].name, '雁行斜擊');
  assert.deepEqual(S.lookup(null, ['全真劍法']), {});
});

test('describe lists the first N moves with a colour by damage, cleans the damage type, and says what the next move needs', () => {
  const skill = S.lookup(SKILLS_DATA, ['全真劍法'])['全真劍法'];
  const info = S.describe(skill, 5);
  assert.deepEqual(info.moves.map(move => move.name), ['雁行斜擊', '白虹經天', '天外飛山', '春花飛柳', '三花聚頂']);
  assert.equal(info.count, 5);
  assert.equal(info.total, 11);
  assert.equal(info.moves[0].color, S.TIERS.at(-1).color, '70 is the lowest tier');
  assert.equal(info.moves[2].color, S.TIERS[2].color, '130 is the 100+ tier');
  assert.equal(info.moves[4].color, S.TIERS[2].color, '190 is still the 100+ tier');
  assert.equal(info.moves[1].type, '傷勢', 'the long explanation after the first sentence is dropped');
  assert.deepEqual({ no: info.next.no, name: info.next.name, self: info.next.self, force: info.next.force }, { no: 6, name: '五內朝元', self: 300, force: 211 });
  const snow = S.describe(S.lookup(SKILLS_DATA, ['雪山劍法'])['雪山劍法'], 6);
  assert.equal(snow.moves[5].damage, 350);
  assert.equal(snow.moves[5].color, S.TIERS[0].color, '350 is the top tier');
  assert.equal(snow.moves[5].effect, 'SnowDamage');
});

test('nameChunks cuts a name into parts of two characters', () => {
  assert.deepEqual(S.nameChunks('雁行斜擊'), ['雁行', '斜擊']);
  assert.deepEqual(S.nameChunks('六脈神劍法'), ['六脈', '神劍', '法']);
  assert.deepEqual(S.nameChunks('掌'), ['掌']);
  assert.deepEqual(S.nameChunks(''), []);
  assert.ok(S.TIERS.every(tier => tier.color !== tier.second), 'every level has two different colours');
});

test('describe copes with a count past the end, zero, and moves with no damage number', () => {
  const lastSkill = S.lookup(SKILLS_DATA, ['六脈神劍'])['六脈神劍'];
  const all = S.describe(lastSkill, 99);
  assert.equal(all.moves.length, lastSkill.moves.length);
  assert.equal(all.next, null);
  assert.equal(S.describe(lastSkill, 0).moves.length, 0);
  const forceOnly = { moves: [{ level: 1, name: '測試', damage: undefined, damageType: '', extra: { force: 50 } }], levels: [{ self: 1, force: 1 }], forceName: '內功' };
  const move = S.describe(forceOnly, 1).moves[0];
  assert.equal(move.damage, null);
  assert.equal(move.color, S.FORCE_COLOR);
  assert.match(S.moveText(move), /內力加成 50/);
});

async function skillsPage(features = { skills: true }) {
  const page = await boot({ scale: 1 });
  page.store.zapFeatures = features;
  const original = page.w.chrome.runtime.sendMessage;
  page.w.chrome.runtime.sendMessage = async message => (message?.type === 'SKILL_MOVES'
    ? { ok: true, skills: S.lookup(SKILLS_DATA, message.names) }
    : original(message));
  return page;
}
const box = page => page.w.document.querySelector('[data-catworld-skills]');

ui('careers output gets a coloured list of the learned moves under it', async () => {
  const page = await skillsPage();
  try {
    page.output(`<span>${CAREERS}</span>`);
    assert.ok(await waitFor(() => box(page), 3000), 'the list is inserted');
    const text = box(page).textContent;
    assert.match(text, /全真劍法　已悟 5／11 招/);
    assert.match(text, /1\. 雁行斜擊　傷害 70（刺傷）/);
    assert.match(text, /5\. 三花聚頂　傷害 190/);
    assert.match(text, /雪山劍法　已悟 5／11 招/);
    assert.match(text, /下一招 6\. 五內朝元/);
    const rows = [...box(page).querySelectorAll('div')];
    const colourOf = needle => rows.find(row => row.textContent.includes(needle)).style.color;
    assert.notEqual(colourOf('雁行斜擊'), colourOf('三花聚頂'), 'different damage, different colour');
    // 冰雪枯枝沒有悟招圖，用內建的逐字配色（照 qskill）；三花聚頂有內建悟招圖，照圖的顏色一字一段
    const parts = [...rows.find(row => row.textContent.includes('冰雪枯枝')).querySelectorAll('span')];
    assert.deepEqual(parts.map(span => [span.textContent, span.style.color]), [['冰', 'rgb(255, 255, 255)'], ['雪', 'rgb(255, 255, 255)'], ['枯', 'rgb(205, 205, 0)'], ['枝', 'rgb(205, 205, 0)']], '冰雪枯枝 in the qskill colours: H7 H7 N3 N3');
    assert.deepEqual([...rows.find(row => row.textContent.includes('三花聚頂')).querySelectorAll('span')].map(span => span.textContent), ['三', '花', '聚', '頂'], 'a move with an art takes its per-character colours');
    assert.equal(page.w.document.querySelectorAll('[data-catworld-skills]').length, 1, 'inserted once, not once per batch');
  } finally {
    page.close();
  }
});

ui('with the switch off, nothing is inserted and background is not asked', async () => {
  const page = await skillsPage({ skills: false });
  try {
    let asked = 0;
    const wrapped = page.w.chrome.runtime.sendMessage;
    page.w.chrome.runtime.sendMessage = async message => { if (message?.type === 'SKILL_MOVES') asked += 1; return wrapped(message); };
    page.output(`<span>${CAREERS}</span>`);
    await sleep(700);
    assert.equal(box(page), null);
    assert.equal(asked, 0);
  } finally {
    page.close();
  }
});

ui('a skill that is not in the data says so, and a failed lookup shows the reason instead of nothing', async () => {
  const page = await skillsPage();
  try {
    page.output('<span> 你所領悟的招式數目為:\n   不存在的武功 : 3 招\n</span>');
    assert.ok(await waitFor(() => box(page), 3000));
    assert.match(box(page).textContent, /不存在的武功：資料裡沒有這門武功/);
    box(page).remove();
    page.w.chrome.runtime.sendMessage = async () => { throw new Error('Receiving end does not exist'); };
    page.output(`<span>${CAREERS}</span>`);
    assert.ok(await waitFor(() => box(page), 3000));
    assert.match(box(page).textContent, /查不到招式資料：Receiving end does not exist/);
  } finally {
    page.close();
  }
});

ui('clicking a move plays its animation under that row with the move text typed out, one player per list', async () => {
  const page = await skillsPage();
  try {
    page.output(`<span>${CAREERS}</span>`);
    assert.ok(await waitFor(() => box(page), 3000));
    const row = name => box(page).querySelector(`[data-catworld-move="${name}"]`);
    assert.ok(row('雁行斜擊'), 'learned moves are clickable');
    let gameSaw = 0;
    page.w.document.body.addEventListener('click', () => { gameSaw += 1; });
    row('雁行斜擊').dispatchEvent(new page.w.MouseEvent('click', { bubbles: true }));
    assert.equal(gameSaw, 0, 'the click does not reach the game');
    const players = () => box(page).querySelectorAll('[data-catworld-movefx]');
    assert.equal(players().length, 1);
    assert.ok(row('雁行斜擊').nextElementSibling.contains(players()[0]), 'the player sits right under the row');
    assert.match(players()[0].textContent, /出招：突刺/);
    assert.ok(await waitFor(() => /此招叫作『雁行斜擊』.*（刺傷，傷害 70）/.test(players()[0].textContent), 5000), 'the move text is typed out with the name filled in');
    row('三花聚頂').dispatchEvent(new page.w.MouseEvent('click', { bubbles: true }));
    assert.equal(players().length, 1, 'another move replaces the player');
    assert.ok(row('三花聚頂').nextElementSibling.contains(players()[0]));
  } finally {
    page.close();
  }
});

test('every move in the data gets an animation built from its text, and 雪山劍法 moves come out different', () => {
  const F = globalThis.CatworldMoveFx;
  const skill = name => SKILLS_DATA.skills.find(s => s.name === name);
  const planOf = (skillName, move) => { const s = skill(skillName); const m = s.moves.find(x => x.name === move); return F.plan({ ...m, weapon: s.type }); };
  const shape = P => `${P.strike.id}/${P.count}/${P.layers.map(l => l.id).join(',')}`;
  assert.equal(shape(planOf('全真劍法', '雁行斜擊')).split('/')[0], 'thrust');
  assert.equal(shape(planOf('雪山劍法', '冰雪枯枝')), 'thrust/3/snow,ghost');
  assert.equal(shape(planOf('雪山劍法', '雲竹皓月')), 'sweep/1/cloud,light,moon,wind');
  assert.equal(shape(planOf('雪山劍法', '翼凍寒風')), 'sweep/1/wings,snow,wind');
  assert.equal(shape(planOf('雪山劍法', '鋒霜寒雨')).split('/')[0], 'qi');
  assert.equal(shape(planOf('雪山劍法', '瀚海闌千百丈冰')).split('/')[0], 'guard');
  assert.equal(shape(planOf('雪山劍法', '愁雲慘澹萬里凝')).split('/')[0], 'surge');
  const snow = skill('雪山劍法').moves.map(m => planOf('雪山劍法', m.name));
  assert.equal(new Set(snow.map(shape)).size, snow.length, 'no two 雪山劍法 moves share the same strike and layers');
  assert.equal(JSON.stringify(planOf('雪山劍法', '冰雪枯枝')), JSON.stringify(planOf('雪山劍法', '冰雪枯枝')), 'the same move always plans the same');
  const strikes = new Set(F.STRIKES.map(s => s.id));
  for (const s of SKILLS_DATA.skills) for (const m of s.moves) {
    const P = F.plan({ ...m, weapon: s.type });
    assert.ok(strikes.has(P.strike.id), `${s.name} ${m.name}`);
    assert.ok(P.layers.length <= 4);
  }
  assert.equal(F.pick('', '鞭').fx, 'whip', 'no action word falls back to the weapon type');
  assert.equal(F.pick('', '暗器').fx, 'throw');
  assert.equal(F.pick('').fx, 'thrust');
  assert.equal(F.actionText('一招『招式名』', '雁行斜擊'), '一招『雁行斜擊』');
  assert.equal(F.actionText('你御起『武器』擋在身前\n', '瀚海'), '你御起兵器擋在身前');
  assert.equal(S.lookup(SKILLS_DATA, ['雪山劍法'])['雪山劍法'].weapon, '劍');
  assert.equal(S.describe(S.lookup(SKILLS_DATA, ['雪山劍法'])['雪山劍法'], 1).moves[0].weapon, '劍');
});

test('the background answers SKILL_MOVES from the real data, and the files are wired in the manifest and the settings page', () => {
  const background = fs.readFileSync(path.join(root, 'background.js'), 'utf8');
  assert.match(background, /importScripts\([^)]*'skills-data\.js', 'skill-moves\.js'/);
  assert.match(background, /message\?\.type === 'SKILL_MOVES'/);
  const popupHtml = fs.readFileSync(path.join(root, 'popup.html'), 'utf8');
  assert.match(popupHtml, /id="featureSkills"/);
  assert.match(fs.readFileSync(path.join(root, 'popup.js'), 'utf8'), /skills: 'featureSkills'/);
});

test('打蛇隨棍 carries the game\'s per-character colours, other moves do not', () => {
  const snake = S.lookup(SKILLS_DATA, ['牛蛇生死搏'])['牛蛇生死搏'];
  const info = S.describe(snake, 2);
  assert.deepEqual(info.moves[0].chars, ['#ff00ff', '#00ff00', '#ff0000', '#e5e5e5']); // H5 H2 H1 N7
  assert.deepEqual(info.moves[1].chars, ['#ff00ff', '#ffffff', '#e5e5e5', '#e5e5e5'], '對牛彈琴 in the game colours too: H5 H7 N7 N7');
  assert.deepEqual(S.describe(S.lookup(SKILLS_DATA, ['雪山劍法'])['雪山劍法'], 1).moves[0].chars, ['#ffffff', '#ffffff', '#cdcd00', '#cdcd00'], '冰雪枯枝 as qskill prints it: H7 H7 N3 N3');
  const plain = S.describe(S.lookup(SKILLS_DATA, ['全真劍法'])['全真劍法'], 1);
  assert.equal(plain.moves[0].chars, undefined, 'a move without game colours keeps the tier colours');
});

ui('對牛彈琴 plays the game\'s own art (the cow and the snake) above the animation, coloured as the game prints it; other moves have no art', async () => {
  const page = await boot();
  try {
    const F = page.w.CatworldMoveFx;
    const snake = SKILLS_DATA.skills.find(s => s.name === '牛蛇生死搏');
    const move = snake.moves.find(m => m.name === '對牛彈琴');
    const box = page.w.document.createElement('div');
    page.w.document.body.append(box);
    const player = F.mount(box, { ...move, weapon: snake.type });
    const art = player.node.querySelector('[data-catworld-moveart]');
    assert.ok(art, 'the art is shown');
    const lines = art.textContent.split('\n');
    assert.equal(lines.length, 4);
    assert.match(lines[3], /\/\/╰oo╯\|\|/, 'the cow');
    assert.match(lines[0], /︿＿︿/, 'the snake');
    assert.match(art.textContent, /<你悟出了新牛蛇生死搏>/, 'the learner is "you", not the player in the sample');
    const cow = [...art.querySelectorAll('span')].find(span => span.textContent === '牛');
    assert.equal(cow.style.color, 'rgb(255, 255, 255)');
    player.stop();
    const other = F.mount(box, { ...snake.moves[0], weapon: snake.type });
    assert.equal(other.node.querySelector('[data-catworld-moveart]'), null);
    other.stop();
  } finally {
    page.close();
  }
});

test('打隨棍 (three characters) also gets the game colours', () => {
  assert.deepEqual(S.MOVE_NAME_COLORS['打隨棍'], ['#ff00ff', '#ff0000', '#e5e5e5']); // H5 H1 N7
});

ui('a move with a built-in art shows it with no stored arts, and the user\'s own art for the same move wins', async () => {
  const KEY = '牛蛇生死搏/打草驚蛇';
  const COUNT = SKILLS_DATA.skills.find(s => s.name === '牛蛇生死搏').moves.findIndex(m => m.name === '打草驚蛇') + 1;
  const OUTPUT = `<span>你所領悟的招式數目為:\n   牛蛇生死搏        :  ${COUNT} 招\n</span>`;
  const clickMove = page => [...box(page).querySelectorAll('[data-catworld-move]')].at(COUNT - 1).dispatchEvent(new page.w.MouseEvent('click', { bubbles: true }));
  const artOf = page => box(page).querySelector('[data-catworld-moveart]');
  const first = await skillsPage();
  try {
    assert.ok(first.w.CatworldMoveArtsData[KEY], 'the move has a default art');
    first.output(OUTPUT);
    assert.ok(await waitFor(() => box(first), 3000));
    clickMove(first);
    assert.ok(artOf(first), 'the default art is shown');
    assert.notEqual(artOf(first).textContent, '自己的圖');
  } finally {
    first.close();
  }
  const second = await skillsPage();
  try {
    second.store.moveArts = { [KEY]: { skill: '牛蛇生死搏', move: '打草驚蛇', lines: [[['自己的圖', 'N7']]], nameCodes: ['N7', 'N7', 'N7', 'N7'], at: 1 } };
    second.output(OUTPUT);
    assert.ok(await waitFor(() => box(second), 3000));
    clickMove(second);
    assert.equal(artOf(second)?.textContent, '自己的圖', 'the stored art wins');
  } finally {
    second.close();
  }
});

const SK = `你目前所學過的技能：(3)

　毒龍鞭法 (dragonwhip)              - 出神入化 290/  5884 (  3%)
ˇ飛燕穿雲鞭 (feiyanwhip)            - 出神入化 290/  1677 (  1%)
ˇ凌波微步 (ling-po-step)            - 半生不熟  49/     0 (  0%)
`;

test('skillArtsIn finds the skills with a built-in picture in the sk output only', () => {
  assert.deepEqual(S.skillArtsIn(SK), ['ling-po-step']);
  assert.deepEqual(S.skillArtsIn(SK.replace('ˇ凌波微步 (ling-po-step)', '　般若行步 (banro-step)')), []);
  assert.deepEqual(S.skillArtsIn('凌波微步 (ling-po-step)'), [], 'not without the sk header');
});

ui('sk output gets a clickable 凌波微步 row that shows the 洛神賦 picture with no strike animation', async () => {
  const page = await skillsPage();
  try {
    page.output(`<span>${SK}</span>`);
    assert.ok(await waitFor(() => box(page), 3000), 'the list is inserted');
    const row = box(page).querySelector('[data-catworld-skillart="ling-po-step"]');
    assert.ok(row, 'the row is there');
    let gameSaw = 0;
    page.w.document.body.addEventListener('click', () => { gameSaw += 1; });
    row.dispatchEvent(new page.w.MouseEvent('click', { bubbles: true }));
    assert.equal(gameSaw, 0, 'the click does not reach the game');
    const art = box(page).querySelector('[data-catworld-moveart]');
    assert.ok(art && row.nextElementSibling.contains(art), 'the picture sits right under the row');
    assert.match(art.textContent, /洛神賦/);
    assert.match(art.textContent, /恭喜你領悟了凌波微步的奧義/);
    assert.doesNotMatch(art.textContent, /穆寇達/);
    assert.equal(box(page).querySelector('[data-catworld-movefx] canvas'), null, 'no strike animation for a skill picture');
  } finally {
    page.close();
  }
});
