// 悟招圖：從真實的悟招訊息（tests/fixtures/moves/learn-cow.html）解析出字元圖與招式名顏色，以及匯入的檢查與合併。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

require('../../catworld-auto-command/move-fx.js');
require('../../catworld-auto-command/move-arts.js');
require('../../catworld-auto-command/skill-moves.js');
const A = globalThis.CatworldMoveArts;
const FX = globalThis.CatworldMoveFx;
const S = globalThis.CatworldSkillMoves;
const SKILLS_DATA = new Function(`${fs.readFileSync(path.join(__dirname, '..', '..', 'catworld-auto-command', 'skills-data.js'), 'utf8')}; return SKILLS_DATA;`)();

// 很小的 span 切分器：<span class="H5 X">文字</span>，文字裡的 &lt; &gt; &amp; 換回來
const decode = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const spansFromHtml = html => [...html.matchAll(/<span class="([^"]*)">([\s\S]*?)<\/span>/g)].map(match => ({ classes: match[1].split(/\s+/), text: decode(match[2]) }));
const fixture = name => spansFromHtml(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'moves', `${name}.html`), 'utf8'));
const COW = fixture('learn-cow');
const LIANCHENG_4 = fixture('learn-liancheng-4');
const LIANCHENG_3 = fixture('learn-liancheng-3');
const XUESHAN = fixture('learn-xueshan');
const JINWU = fixture('learn-jinwu');
const KUANGFENG = fixture('learn-kuangfeng');
const FEIYAN = fixture('learn-feiyan');
const QUANZHEN = fixture('learn-quanzhen');
const TAIJI = fixture('learn-taiji');
const XIANGLONG = fixture('learn-xianglong');
const DULONG = fixture('learn-dulong');
// 整條流程：整塊文字 → 招式比對 → 悟招圖（遊戲頁的做法）
const learn = spans => {
  const text = A.blockText(spans);
  const found = S.findMoveIn(SKILLS_DATA, text, A.quotedIn(text));
  return found && A.buildArt(spans, found.skill, found.move);
};

test('the fixture splits into the 23 spans the game printed', () => {
  assert.equal(COW.length, 23);
  assert.ok(COW.every(span => span.classes.includes('X')));
});

test('findMoveIn names the move from the whole block, whatever the announcement pattern is', () => {
  const find = spans => { const text = A.blockText(spans); return S.findMoveIn(SKILLS_DATA, text, A.quotedIn(text)); };
  assert.deepEqual(find(COW), { skill: '牛蛇生死搏', move: '對牛彈琴' });
  assert.deepEqual(find(LIANCHENG_4), { skill: '連城劍法', move: '每逢佳節近，遊子倍思親' });
  assert.deepEqual(find(LIANCHENG_3), { skill: '連城劍法', move: '案前焚香牘，操琴譜新曲' });
  assert.equal(find([{ text: '有氣質一招一式地揮灑..全新劍意源源湧出...\n', classes: ['X'] }]), null, 'no move name in it');
  assert.equal(find([]), null);
});

test('findMoveIn prefers quoted names, then the longest, and gives null when the longest is ambiguous', () => {
  const data = { skills: [{ name: '甲功', moves: [{ name: '天地' }, { name: '天地同壽' }, { name: '日月' }, { name: '星辰' }, { name: '一' }] }, { name: '乙功', moves: [{ name: '日月' }] }] };
  assert.deepEqual(S.findMoveIn(data, '天地同壽 星辰', []), { skill: '甲功', move: '天地同壽' }, 'longest wins');
  assert.deepEqual(S.findMoveIn(data, '天地同壽 星辰', ['星辰']), { skill: '甲功', move: '星辰' }, 'quoted wins over longer');
  assert.equal(S.findMoveIn(data, '星辰 天地', []), null, 'two different moves of the same length');
  assert.equal(S.findMoveIn(data, '日月', []), null, 'the same name in two skills is ambiguous');
  assert.equal(S.findMoveIn(data, '一', []), null, 'names under 2 characters are never matched');
});

test('buildArt turns the real cow announcement into exactly the art that was hard-coded for 對牛彈琴, with the learner turned into "你"', () => {
  const learned = learn(COW);
  assert.equal(learned.skill, '牛蛇生死搏');
  assert.equal(learned.move, '對牛彈琴');
  assert.deepEqual(learned.lines, FX.MOVE_ART['對牛彈琴']);
  assert.deepEqual(learned.nameCodes, ['H5', 'H7', 'N7', 'N7']);
  assert.ok(!JSON.stringify(learned).includes('穆寇達') && !JSON.stringify(learned).includes('mukoda'), 'the learner name and id are never kept');
});

test('buildArt reads the 連城劍法 announcement: the poem is the move, the learner (no id) is the name two lines start with', () => {
  for (const [spans, move] of [[LIANCHENG_4, '每逢佳節近，遊子倍思親'], [LIANCHENG_3, '案前焚香牘，操琴譜新曲']]) {
    const learned = learn(spans);
    assert.equal(learned.skill, '連城劍法');
    assert.equal(learned.move, move);
    assert.deepEqual(learned.nameCodes, Array(11).fill('H2'));
    const texts = learned.lines.map(line => line.map(segment => segment[0]).join(''));
    assert.equal(texts.length, 7);
    assert.ok(texts.some(text => text.includes('你一招一式地揮灑')));
    assert.ok(texts.some(text => text.includes('你順利地透過連城訣')));
    assert.ok(!JSON.stringify(learned).includes('有氣質'), 'the learner name is not kept');
    assert.ok(texts[0].startsWith('    ◎      ◎     '), 'the art columns are kept as they were');
  }
});

test('buildArt replaces the name in 「只見 X 揮出了」 (another player learning 雪山劍法) with 你, with or without ownName', () => {
  const learned = learn(XUESHAN);
  assert.deepEqual({ skill: learned.skill, move: learned.move }, { skill: '雪山劍法', move: '雲竹皓月' });
  const texts = learned.lines.map(line => line.map(segment => segment[0]).join(''));
  assert.ok(texts.some(text => text.includes('只見 你 揮出了雪山劍失傳已久的')));
  assert.ok(!JSON.stringify(learned).includes('自由自在'));
  assert.ok(A.buildArt(XUESHAN, '雪山劍法', '雲竹皓月', '別人'));
  const split = [{ text: '只見 自由', classes: ['H1', 'X'] }, { text: '自在 揮出了\n', classes: ['H2', 'X'] }, { text: '『甲乙』\n', classes: ['H5', 'X'] }];
  assert.deepEqual(A.buildArt(split, '甲功', '甲乙').lines[0], [['只見 你', 'H1'], [' 揮出了', 'H2']], 'a name split over two spans');
});

test('buildArt replaces the name in 「X停下腳步」 (金烏刀法) and 「只見X縱聲狂笑」 (狂風刀法) with 你', () => {
  const texts = learned => learned.lines.map(line => line.map(segment => segment[0]).join(''));
  const jinwu = learn(JINWU);
  assert.deepEqual({ skill: jinwu.skill, move: jinwu.move }, { skill: '金烏刀法', move: '天地盡收囊中物' });
  assert.ok(texts(jinwu).some(text => text.includes('      你停下腳步，一招一式緩緩在眼前清晰')));
  assert.ok(!JSON.stringify(jinwu).includes('謝謝不必了'));
  const kuangfeng = learn(KUANGFENG);
  assert.deepEqual({ skill: kuangfeng.skill, move: kuangfeng.move }, { skill: '狂風刀法', move: '風雨交加' });
  assert.ok(texts(kuangfeng).some(text => text.includes('只見你縱聲狂笑～哈哈哈，我領悟了！')));
  assert.ok(!JSON.stringify(kuangfeng).includes('驗證碼'));
  const feiyan = learn(FEIYAN);
  assert.deepEqual({ skill: feiyan.skill, move: feiyan.move }, { skill: '飛燕穿雲鞭', move: '孤雁獨鳴' });
  assert.ok(texts(feiyan).some(text => text.includes('只見你 單手高舉長鞭死命揮舞')));
  assert.ok(!JSON.stringify(feiyan).includes('穆寇達'));
  const quanzhen = learn(QUANZHEN);
  assert.deepEqual({ skill: quanzhen.skill, move: quanzhen.move }, { skill: '全真劍法', move: '天外飛山' });
  assert.ok(texts(quanzhen).some(text => text.includes('應該是你悟出了新的全真劍招')));
  assert.ok(!JSON.stringify(quanzhen).includes('自由自在') && !JSON.stringify(quanzhen).includes('guppy'));
  const taiji = learn(TAIJI);
  assert.deepEqual({ skill: taiji.skill, move: taiji.move }, { skill: '太極劍法', move: '纏絲劍' });
  assert.ok(texts(taiji).some(text => text.includes('「你得我太極劍絕詣')));
  assert.ok(!JSON.stringify(taiji).includes('五滴'));
  const xianglong = learn(XIANGLONG);
  assert.deepEqual({ skill: xianglong.skill, move: xianglong.move }, { skill: '降龍十八掌', move: '九龍奪珠' });
  assert.ok(texts(xianglong).some(text => text.includes('只見  你  狂聲大笑')));
  assert.ok(!JSON.stringify(xianglong).includes('妮姬'));
  const dulong = learn(DULONG);
  assert.deepEqual({ skill: dulong.skill, move: dulong.move }, { skill: '毒龍鞭法', move: '毒龍出洞' });
  assert.ok(texts(dulong).some(text => text.includes('迷霧之中 「你」領略了一招「毒龍出洞')));
  assert.ok(!JSON.stringify(dulong).includes('測試甲'));
});

test('buildArt with no recognised pattern: the own name is replaced and stored, no own name means null', () => {
  const plain = [{ text: '★ 甲乙丙丁 ★\n', classes: ['H3', 'X'] }, { text: '「天地同壽」\n', classes: ['H5', 'X'] }];
  assert.equal(A.buildArt(plain, '甲功', '天地同壽'), null, 'cannot tell whose name is in it');
  assert.equal(A.buildArt(plain, '甲功', '天地同壽', ''), null);
  assert.equal(A.buildArt(plain, '甲功', '天地同壽', '不在'), null, 'own name not in it');
  const learned = A.buildArt(plain, '甲功', '天地同壽', '甲乙');
  assert.deepEqual(learned.lines, [[['★ 你丙丁 ★', 'H3']], [['「天地同壽」', 'H5']]]);
  assert.deepEqual(learned.nameCodes, ['H5', 'H5', 'H5', 'H5']);
});

test('buildArt gives null when it cannot be read safely', () => {
  const plain = [{ text: '★ 甲乙丙丁 ★\n', classes: ['H3', 'X'] }, { text: '「天地同壽」\n', classes: ['H5', 'X'] }];
  assert.equal(A.buildArt(plain, '甲功', '不在其中'), null, 'the move is not in the block');
  assert.equal(A.buildArt([], '甲功', '天地同壽'), null);
  assert.equal(A.buildArt([{ text: '悟出了新牛蛇生死搏>\n之中的一招:『對牛彈琴』\n', classes: ['H5', 'X'] }], '牛蛇生死搏', '對牛彈琴'), null, 'a 悟出了新 line with no "<" before it: the learner cannot be replaced');
  assert.equal(A.buildArt(Array.from({ length: 17 }, (_, i) => ({ text: `行${i}天地同壽\n`, classes: ['X'] })), '甲功', '天地同壽'), null, 'more than 16 lines');
});

test('buildArt keeps going when the lines arrive with CRLF and a missing colour class', () => {
  const spans = [{ text: 'ab <甲(', classes: ['H1', 'X'] }, { text: 'jia', classes: ['H2', 'X'] }, { text: ')悟出了新甲武功>\r\n', classes: ['H3', 'X'] }, { text: '<之中的一招:『甲乙』>\r\n', classes: ['X'] }];
  const learned = A.buildArt(spans, '甲武功', '甲乙');
  assert.deepEqual(learned.lines, [[['ab ', 'H1'], ['<你悟出了新甲武功>', 'H1']], [['<之中的一招:『甲乙』>', 'N7']]]);
  assert.deepEqual(learned.nameCodes, ['N7', 'N7']);
});

test('the palette covers every code the game uses, N0 is drawn visible', () => {
  ['N', 'H'].forEach(prefix => [0, 1, 2, 3, 4, 5, 6, 7].forEach(n => assert.ok(FX.ART_COLOR[`${prefix}${n}`], `${prefix}${n}`)));
  assert.equal(FX.ART_COLOR.N0, '#666666');
  assert.equal(FX.ART_COLOR.H1, '#ff0000');
  assert.equal(FX.ART_COLOR.N4, 'rgb(0,0,238)');
});

const entry = (extra = {}) => ({ skill: '牛蛇生死搏', move: '對牛彈琴', lines: FX.MOVE_ART['對牛彈琴'], nameCodes: ['H5', 'H7', 'N7', 'N7'], at: 5, ...extra });
const file = (arts, extra = {}) => JSON.stringify({ format: 'catworld-move-arts', version: 1, arts, ...extra });

test('addCapture keeps the first capture of a move and ignores the next', () => {
  const first = A.addCapture({}, entry(), 100);
  assert.deepEqual(Object.keys(first), ['牛蛇生死搏/對牛彈琴']);
  assert.equal(first['牛蛇生死搏/對牛彈琴'].at, 100);
  assert.equal(A.addCapture(first, entry(), 200), null);
  assert.equal(Object.keys(A.addCapture(first, entry({ move: '打蛇隨棍' }), 200)).length, 2);
  assert.equal(Object.keys(A.addCapture(undefined, entry(), 1)).length, 1);
});

test('export then import gives the same arts back, nothing else', () => {
  const arts = { '牛蛇生死搏/對牛彈琴': entry() };
  const text = A.exportText(arts, { version: '1.174.0', now: 0 });
  assert.equal(JSON.parse(text).format, 'catworld-move-arts');
  assert.deepEqual(A.checkImport(text), { ok: true, arts });
  assert.deepEqual(A.checkImport(file({ '牛蛇生死搏/對牛彈琴': { ...entry(), extra: 'dropped', at: -1 } })).arts['牛蛇生死搏/對牛彈琴'], entry({ at: 0 }), 'unknown fields are dropped, a bad time becomes 0');
});

test('checkImport rejects the whole file on any bad part and says which', () => {
  const key = '牛蛇生死搏/對牛彈琴';
  const bad = (text, pattern) => { const r = A.checkImport(text); assert.equal(r.ok, false); assert.match(r.error, pattern); };
  bad('', /沒有內容/);
  bad(null, /沒有內容/);
  bad('{oops', /JSON/);
  bad('[]', /不是悟招圖檔/);
  bad(JSON.stringify({ format: 'other', version: 1, arts: {} }), /不是悟招圖檔/);
  bad(file({}, { version: 2 }), /較新的格式/);
  bad(JSON.stringify({ format: 'catworld-move-arts', version: 'x', arts: {} }), /version/);
  bad(JSON.stringify({ format: 'catworld-move-arts', version: 1, arts: [] }), /arts/);
  bad(file({ [key]: 'x' }), /不是物件/);
  bad(file({ 'other/key': entry() }), /鍵要是 skill\/move/);
  bad(file({ [key]: entry({ skill: 5 }) }), /skill、move/);
  bad(file({ '甲/乙/丙': entry({ skill: '甲/乙', move: '丙' }) }), /skill、move/);
  bad(file({ ['長'.repeat(31) + '/x']: entry({ skill: '長'.repeat(31), move: 'x', nameCodes: ['N7'] }) }), /skill、move/);
  bad(file({ [key]: entry({ lines: [] }) }), /lines/);
  bad(file({ [key]: entry({ lines: Array(17).fill([['a', 'H1']]) }) }), /lines/);
  bad(file({ [key]: entry({ lines: [Array(25).fill(['a', 'H1'])] }) }), /每一行/);
  bad(file({ [key]: entry({ lines: [[['a', 'H8']]] }) }), /顏色碼/);
  bad(file({ [key]: entry({ lines: [[['a', 'red']]] }) }), /顏色碼/);
  bad(file({ [key]: entry({ lines: [[['a'.repeat(121), 'H1']]] }) }), /顏色碼/);
  bad(file({ [key]: entry({ lines: [[['a']]] }) }), /顏色碼/);
  bad(file({ [key]: entry({ lines: [['x']] }) }), /顏色碼/);
  bad(file({ [key]: entry({ nameCodes: ['H5'] }) }), /nameCodes/);
  bad(file({ [key]: entry({ nameCodes: ['H5', 'H7', 'N7', 'zz'] }) }), /nameCodes/);
  bad(file({ [key]: entry(), '甲/乙': { skill: '甲' } }), /甲\/乙/);
  bad(`{"format":"catworld-move-arts","version":1,"arts":{"__proto__":${JSON.stringify(entry())}}}`, /鍵要是 skill\/move/);
  const many = Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`s/m${i}`, entry({ skill: 's', move: `m${i}`, nameCodes: [...`m${i}`].map(() => 'N7') })]));
  bad(file(many), /最多 500/);
  bad('x'.repeat(2 * 1024 * 1024 + 1), /太大/);
});

test('mergeArts adds the moves it does not have and skips the ones it has, never replacing', () => {
  const have = { '牛蛇生死搏/對牛彈琴': entry({ at: 1 }) };
  const incoming = { '牛蛇生死搏/對牛彈琴': entry({ at: 99 }), '牛蛇生死搏/打蛇隨棍': entry({ move: '打蛇隨棍', nameCodes: ['H5', 'H2', 'H1', 'N7'] }) };
  const { next, added, skipped } = A.mergeArts(have, incoming);
  assert.deepEqual({ added, skipped }, { added: 1, skipped: 1 });
  assert.equal(next['牛蛇生死搏/對牛彈琴'].at, 1);
  assert.deepEqual(Object.keys(next), ['牛蛇生死搏/對牛彈琴', '牛蛇生死搏/打蛇隨棍']);
  assert.deepEqual(have, { '牛蛇生死搏/對牛彈琴': entry({ at: 1 }) }, 'the input is not changed');
  assert.deepEqual(A.mergeArts(undefined, {}), { next: {}, added: 0, skipped: 0 });
});

test('fixStoredNames turns another player\'s name in a stored 「只見 X 揮出了」 into 你, keeping colours and other fields; null when nothing to fix', () => {
  const bad = entry({ skill: '雪山劍法', move: '雲竹皓月', nameCodes: ['H5', 'H7', 'N7', 'N7'], at: 7, lines: [[['只見 自由', 'H1'], ['自在 揮出了', 'H2']], [['『雲竹皓月』', 'H5']]] });
  const whole = entry({ skill: '雪山劍法', move: '回風拂柳', nameCodes: ['H5', 'H7', 'N7', 'N7'], lines: [[['只見 自由自在 揮出了雪山劍', 'H3']]] });
  const fine = entry({ at: 3 });
  const store = { '雪山劍法/雲竹皓月': bad, '雪山劍法/回風拂柳': whole, '牛蛇生死搏/對牛彈琴': fine };
  const before = JSON.stringify(store);
  const next = A.fixStoredNames(store);
  assert.deepEqual(next['雪山劍法/雲竹皓月'].lines[0], [['只見 你', 'H1'], [' 揮出了', 'H2']]);
  assert.deepEqual(next['雪山劍法/雲竹皓月'].lines[1], [['『雲竹皓月』', 'H5']]);
  assert.deepEqual(next['雪山劍法/回風拂柳'].lines[0], [['只見 你 揮出了雪山劍', 'H3']]);
  assert.equal(next['雪山劍法/雲竹皓月'].at, 7);
  assert.deepEqual(next['雪山劍法/雲竹皓月'].nameCodes, ['H5', 'H7', 'N7', 'N7']);
  assert.equal(next['牛蛇生死搏/對牛彈琴'], fine, 'untouched entries stay as they were');
  assert.equal(JSON.stringify(store), before, 'the input is not changed');
  assert.equal(A.fixStoredNames(next), null, 'already 你: nothing to fix');
  assert.equal(A.fixStoredNames({ k: fine }), null);
  assert.equal(A.fixStoredNames(undefined), null);
});

test('buildArt replaces 「X」領悟了「招式」 (another player\'s announcement) with 你 and keeps the art', () => {
  const block = [
    '    緋粉的花瓣  伴著若有似無的桃香', '          ◢◢                 *      ﹡', '          ██        沓至而來          ＊',
    '    ◥█◣◥◤██◣       *                 ×', '    ◥█◤ ※ ◥█◣    於空 於地     ﹡             *', '       ◢█◢█◣      ＊      ※  ＊',
    '       ██◥██        於心 於掌                 ＊', '       ◤◤  ◥◥                   ﹡', '    放眼而去 那桃花好似有軌跡般飛落  ＊',
    '        ※                 ×', '        隨之而舞 不覺間「人妖無敵」領悟了「旋風落英飛神劍」',
  ].join('\n');
  const learned = A.buildArt([{ text: block, classes: ['X', 'H5'] }], '落英神劍掌', '旋風落英飛神劍', 'mukoda');
  assert.ok(learned);
  assert.equal(learned.lines.at(-1).map(segment => segment[0]).join(''), '        隨之而舞 不覺間「你」領悟了「旋風落英飛神劍」');
  assert.ok(!JSON.stringify(learned).includes('人妖無敵'));
});

test('buildArt replaces another player\'s name in each known announcement shape, also when split over spans', () => {
  const cases = [
    ['【貓姬】白鳳凰 柔聲說道：路人乙'],
    ['    重現於 路人乙 之手'],
    ['  ◢█◣   路人乙 秀眉微蹙 孤注一擲連出險招'],
    ['只見 路人乙 閉上雙眼 劍舞翩翩'],
    ['武林傳來消息 路人乙 領悟了白蓮鞭法一個祕招 『甲乙』'],
    ['隨之而舞 不覺間「路人乙」領悟了「甲乙」'],
    ['∮急∮       ▏﹊                數年前江湖煞星路人乙'],
    ['            只見壁旁用暗器排成了一行小字：路人乙'],
  ];
  for (const [text] of cases) {
    const learned = A.buildArt([{ text: `${text}\n『甲乙』`, classes: ['X', 'H3'] }], '甲功', '甲乙');
    assert.ok(learned, text);
    assert.ok(!JSON.stringify(learned).includes('路人乙'), text);
    assert.ok(learned.lines[0].map(segment => segment[0]).join('').includes('你'), text);
  }
  const split = [{ text: '武林傳來消息 路人', classes: ['H1', 'X'] }, { text: '乙 領悟了白蓮鞭法\n『甲乙』', classes: ['H2', 'X'] }];
  assert.deepEqual(A.buildArt(split, '甲功', '甲乙').lines[0], [['武林傳來消息 你', 'H1'], [' 領悟了白蓮鞭法', 'H2']], 'a name split over two spans');
  const already = [{ text: '重現於 你 之手\n『甲乙』', classes: ['X', 'H3'] }];
  assert.deepEqual(A.buildArt(already, '甲功', '甲乙').lines[0], [['重現於 你 之手', 'H3']], 'already 你 (your own learning): stored as is');
  const fixed = [{ text: '只見壁旁用暗器排成了一行小字：咱家\n得悟唐門極招 －「甲乙」於此。', classes: ['X', 'H3'] }];
  assert.deepEqual(A.buildArt(fixed, '甲功', '甲乙').lines[0], [['只見壁旁用暗器排成了一行小字：咱家', 'H3']], '咱家 is the game\'s own word, not a name: kept and stored');
  assert.equal(A.fixStoredNames({ k: entry({ lines: fixed[0].text.split('\n').map(text => [[text, 'H3']]) }) }), null, 'nothing to fix in 咱家');
});

// 獨孤九劍的悟招圖：人名在「但見 X 神態灑脫」，同一個人名也出現在行首的「X劍」「X式」（樣本取自使用者匯出的悟招圖，人名換成假的）
const DUGU = (name, other = name) => [
  ['       ╱  ╱  ╱◣         ︱ ◥◣      ', `${name}劍`],
  ['╱  ╱  ╱  ╱◣      ╱    █              ', '無從擋起'],
  ['╲╱  ╱  ╱  ╱█      ◢◤      ', `${name}式`],
  ['╲╱  ╱  ╱╱      ◢◤                ', '不同以往'],
  ['╲╱╱      ◢◢◣          但見 ', other, ' 神態灑脫'],
  ['██◣        一式「 拔劍不思理 」'],
].flatMap(parts => parts.map((text, index) => ({ text: index === parts.length - 1 ? `${text}\n` : text, classes: [index % 2 ? 'H2' : 'H4', 'X'] })));

test('buildArt: 獨孤九劍「但見 X 神態灑脫」becomes 你, and the same name elsewhere in the art too', () => {
  const art = A.buildArt(DUGU('測試甲'), '獨孤九劍', '拔劍不思理');
  assert.ok(art, 'stored');
  const text = art.lines.map(line => line.map(([chunk]) => chunk).join('')).join('\n');
  assert.ok(!text.includes('測試甲'), text);
  assert.match(text, /但見 你 神態灑脫/);
  assert.match(text, /你劍/);
  assert.match(text, /你式/);
});

test('fixStoredNames fixes 「但見 X 神態灑脫」 left in a stored 獨孤九劍 art', () => {
  const bad = entry({ skill: '獨孤九劍', move: '光翼天雨', nameCodes: ['H7', 'H6', 'H7', 'H6'], lines: [[['◣          但見 ', 'H7'], ['測試乙', 'H2'], [' 神態灑脫', 'H7']], [['一式「 光翼天雨 」', 'H7']]] });
  const next = A.fixStoredNames({ '獨孤九劍/光翼天雨': bad });
  assert.deepEqual(next['獨孤九劍/光翼天雨'].lines[0], [['◣          但見 ', 'H7'], ['你', 'H2'], [' 神態灑脫', 'H7']]);
});

test('fixStoredNames fixes the other known announcement shapes in stored arts', () => {
  const bad = entry({ skill: '甲功', move: '甲乙', nameCodes: ['H5', 'H7'], lines: [[['不覺間「路人', 'H1'], ['乙」領悟了「甲乙」', 'H2']]] });
  const next = A.fixStoredNames({ '甲功/甲乙': bad });
  assert.deepEqual(next['甲功/甲乙'].lines[0], [['不覺間「你', 'H1'], ['」領悟了「甲乙」', 'H2']]);
  assert.equal(A.fixStoredNames(next), null);
});
