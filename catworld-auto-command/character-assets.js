// 角色動畫的圖不放在擴充功能裡，打開動畫才從 GitHub 的 catworld-assets 分支下載。
// 純常數與函式，不碰 DOM、不碰 chrome.*，background 與遊戲頁共用；下載在 background.js，結果存在 chrome.storage.local：
// characterAssets = { files: { <名稱>: { sha256, size } }, checkedAt, error, downloading }（索引，每存一張圖更新一次）、`characterAsset:<名稱>` = data URL（每張圖一個鍵）。
(() => {
if (globalThis.CatworldCharacterAssets) return;

const BASE_URL = 'https://raw.githubusercontent.com/austinchen705/chrome-extensions/catworld-assets/';
const MANIFEST_URL = `${BASE_URL}assets-manifest.json`;
const INDEX_KEY = 'characterAssets';
const IMAGE_KEY_PREFIX = 'characterAsset:';
const PROBE_MESSAGE = 'CHARACTER_ASSETS_PROBE';
const CHECK_MESSAGE = 'CHARACTER_ASSETS_CHECK';
// 清單的邏輯名稱，同時是本機 assets/<名稱>.png 的檔名；開發模式的本機探測靠這份名單逐檔試
const NAMES = Object.freeze([
  'characters', 'monsters', 'monsters-extra', 'monsters-batch3', 'monsters-common', 'monsters-wild', 'monsters-tomb', 'monsters-factions', 'battle-forest',
  'battle-town', 'battle-mountain', 'battle-indoor', 'battle-cave', 'battle-ginkgo', 'battle-inn-spring', 'battle-roadside-inn', 'battle-guest-room', 'battle-tianfu-hall', 'battle-tianfu-upstairs', 'enemy-unknown', 'nearby-players', 'red-flower-henchman', 'red-flower-member', 'red-flower-senior',
  'player-mukoda-tired-practice',
  'player-mukoda-tired-combat',
  'player-mukoda-faint-practice',
  'player-mukoda-faint-combat',
  'player-horse-tired-practice',
  'player-horse-tired-combat',
  'player-horse-faint-practice',
  'player-horse-faint-combat',
  'player-monkey-cute',
  'player-monkey-tired-practice',
  'player-monkey-tired-combat',
  'player-monkey-faint-practice',
  'player-monkey-faint-combat',
  'player-monkey', 'player-horse', 'player-bamboo', 'player-bamboo-tired', 'player-bamboo-faint',
  'player-fenrir-practice', 'player-fenrir-combat', 'player-mukoda-practice', 'player-mukoda-special-sword',
  'player-fenrir-bath', 'player-mukoda-bath', 'player-mukoda-whip-practice', 'player-mukoda-whip-combat',
  'player-mukoda-mount-white-practice', 'player-mukoda-mount-white-combat',
  'player-mukoda-mount-black-practice', 'player-mukoda-mount-black-combat',
  'player-mukoda-mount-redhare-practice', 'player-mukoda-mount-redhare-combat',
  'player-mukoda-mount-holy-practice', 'player-mukoda-mount-holy-combat', 'players-special',
  'player-monkey-cute-mount-white', 'player-monkey-cute-mount-black', 'player-monkey-cute-mount-redhare', 'player-monkey-cute-mount-holy',
  'player-horse-mount-white', 'player-horse-mount-black', 'player-horse-mount-redhare', 'player-horse-mount-holy',
  'player-bamboo-mount-white', 'player-bamboo-mount-black', 'player-bamboo-mount-redhare', 'player-bamboo-mount-holy',
  'player-fenrir-mount-white', 'player-fenrir-mount-black', 'player-fenrir-mount-redhare', 'player-fenrir-mount-holy',
]);

const imageKey = name => `${IMAGE_KEY_PREFIX}${name}`;

// 清單 { <名稱>: { file, sha256, size } } 只留格式正確的筆；檔名限制在單一檔名，避免清單把下載導到別的路徑
function parseManifest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = {};
  for (const [name, item] of Object.entries(value)) {
    if (!item || typeof item.file !== 'string' || !/^[\w.-]+$/.test(item.file) || typeof item.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(item.sha256)) return null;
    entries[name] = { file: item.file, sha256: item.sha256.toLowerCase(), size: Number(item.size) || 0 };
  }
  return entries;
}

// 遊戲頁每張圖的網址：本機有就用本機（開發模式），否則用已下載的 data URL，都沒有回 undefined（動畫顯示「外觀待補」）
function resolveUrl(name, { local = [], stored = {}, getURL }) {
  if (local.includes(name)) return getURL(`assets/${name}.png`);
  return stored[imageKey(name)] || undefined;
}

globalThis.CatworldCharacterAssets = Object.freeze({ BASE_URL, MANIFEST_URL, INDEX_KEY, IMAGE_KEY_PREFIX, PROBE_MESSAGE, CHECK_MESSAGE, NAMES, imageKey, parseManifest, resolveUrl });
})();
