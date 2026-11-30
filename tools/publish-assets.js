// 把 catworld-auto-command/assets 的 PNG 轉成 WebP（品質 85），算 sha256 與大小，產生 assets-manifest.json。
// 用法：node tools/publish-assets.js --out <輸出資料夾>（只轉檔）
//       node tools/publish-assets.js --publish（轉檔後在暫存 worktree commit 到 catworld-assets 分支，不 push）
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const ASSETS_DIR = path.join(__dirname, '..', 'catworld-auto-command', 'assets');
const QUALITY = 85;

// 回傳 { width, height } 要縮到的尺寸；null 表示維持原尺寸
function targetSize(name) {
  if (name === 'monsters') return { width: 768, height: 512 };
  if (name.startsWith('monsters-')) return { width: 768, height: 1024 };
  if (name === 'battle-forest') return { width: 960, height: 540 };
  return null;
}

// 純函式：[{ name, buffer }] -> { name: { file, sha256, size } }（name 不含副檔名，buffer 是輸出的 WebP 內容）
function buildManifest(files) {
  const manifest = {};
  for (const { name, buffer } of files) {
    manifest[name] = {
      file: `${name}.webp`,
      sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
      size: buffer.length,
    };
  }
  return manifest;
}

async function convertAll(outDir) {
  const sharp = require('sharp');
  fs.mkdirSync(outDir, { recursive: true });
  const names = fs.readdirSync(ASSETS_DIR).filter(f => f.endsWith('.png')).map(f => path.basename(f, '.png')).sort();
  const files = [];
  for (const name of names) {
    let img = sharp(path.join(ASSETS_DIR, `${name}.png`));
    const size = targetSize(name);
    if (size) img = img.resize({ ...size, fit: 'cover' });
    const buffer = await img.webp({ quality: QUALITY }).toBuffer();
    fs.writeFileSync(path.join(outDir, `${name}.webp`), buffer);
    files.push({ name, buffer });
  }
  const manifest = buildManifest(files);
  fs.writeFileSync(path.join(outDir, 'assets-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

const BRANCH = 'catworld-assets';
const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const hasRef = (ref, cwd) => { try { git(['rev-parse', '--verify', '--quiet', ref], cwd); return true; } catch { return false; } };

// 圖片分支只放 WebP 與清單（orphan，不含程式碼）；在暫存 worktree 整個換成這次的輸出再 commit，push 留給人確認
async function publish() {
  const repo = git(['rev-parse', '--show-toplevel'], __dirname);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catworld-assets-'));
  try { git(['fetch', 'origin', BRANCH], repo); } catch { /* 遠端還沒有這個分支 */ }
  if (hasRef(BRANCH, repo)) git(['worktree', 'add', dir, BRANCH], repo);
  else if (hasRef(`origin/${BRANCH}`, repo)) git(['worktree', 'add', '-b', BRANCH, dir, `origin/${BRANCH}`], repo);
  else git(['worktree', 'add', '--orphan', '-b', BRANCH, dir], repo);
  try {
    for (const entry of fs.readdirSync(dir)) if (entry !== '.git') fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
    const manifest = await convertAll(dir);
    git(['add', '-A'], dir);
    if (!git(['status', '--porcelain'], dir)) { console.log('圖片沒有變更，不 commit'); return; }
    git(['commit', '-q', '-m', `assets: publish ${Object.keys(manifest).length} files`], dir);
    console.log(`已 commit 到 ${BRANCH}（${git(['rev-parse', '--short', 'HEAD'], dir)}），確認後執行：git push origin ${BRANCH}`);
  } finally {
    git(['worktree', 'remove', '--force', dir], repo);
  }
}

async function main(argv) {
  if (argv.includes('--publish')) return publish();
  const i = argv.indexOf('--out');
  if (i < 0 || !argv[i + 1]) {
    console.error('用法：node tools/publish-assets.js --out <輸出資料夾> 或 --publish');
    process.exit(1);
  }
  const manifest = await convertAll(path.resolve(argv[i + 1]));
  const total = Object.values(manifest).reduce((s, e) => s + e.size, 0);
  console.log(`${Object.keys(manifest).length} files, ${total} bytes (${(total / 1048576).toFixed(2)} MB)`);
}

module.exports = { buildManifest, targetSize };

if (require.main === module) main(process.argv.slice(2));
