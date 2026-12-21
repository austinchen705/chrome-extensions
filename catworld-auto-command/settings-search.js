// 設定頁的搜尋比對（純函式）：關鍵字用空白切開，全部都要出現在「名稱 + 說明」裡；
// 名稱全部命中的排前面，同級保持畫面上的順序；最多 MAX_RESULTS 筆，其餘只回數量。
// 只由 popup.html 載入，匯出在 globalThis.CatworldSettingsSearch；畫面掃描與跳過去在 popup.js。
(() => {
if (globalThis.CatworldSettingsSearch) return;

const MAX_RESULTS = 30;

const normalize = text => String(text ?? '').normalize('NFKC').toLowerCase().trim();

function search(entries, query) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return { results: [], more: 0 };
  const matches = [];
  entries.forEach((item, index) => {
    const name = normalize(item.name);
    const all = `${name}\n${normalize(item.hint)}`;
    if (!words.every(word => all.includes(word))) return;
    matches.push({ item, index, rank: words.every(word => name.includes(word)) ? 0 : 1 });
  });
  matches.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return { results: matches.slice(0, MAX_RESULTS).map(match => match.item), more: Math.max(0, matches.length - MAX_RESULTS) };
}

globalThis.CatworldSettingsSearch = { MAX_RESULTS, normalize, search };
})();
