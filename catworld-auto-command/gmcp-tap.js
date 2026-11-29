// 在遊戲頁面自己的 JS 環境（MAIN world）裡執行，只做一件事：把遊戲連線收到的 GMCP 訊息複製一份，用 window.postMessage 交給 content script。
// 只聽不改：不碰 onmessage、不改也不延後資料、不掛 send；任何錯誤都吞掉，不能影響遊戲。詳見 docs/claude/gmcp-log.md。
(() => {
  const SOURCE = 'catworld-auto-command/gmcp';
  const MAX_DATA = 400000; // 轉出去的資料最長字元數（map.data 最大）
  const MAX_TAIL = 4 * 1024 * 1024; // 還沒收完的訊息最多留這麼多位元組
  // 這些類型只轉出類型與資料長度，不轉資料（帳號、登入、驗證相關）
  const REDACTED = /^(?:presence\.|auto-login\.)|^settings\.download$/;

  const IAC = 255, SB = 250, SE = 240, GMCP = 201;

  // 從一個連線收到的位元組裡取出 GMCP 訊息；一則訊息可能被切在兩個封包之間，沒收完的尾巴留到下一次接起來
  function createExtractor() {
    let tail = null;
    return function feed(chunk) {
      const bytes = new Uint8Array(chunk);
      let data = bytes;
      if (tail) {
        data = new Uint8Array(tail.length + bytes.length);
        data.set(tail, 0);
        data.set(bytes, tail.length);
        tail = null;
      }
      const found = [];
      const length = data.length;
      let i = 0;
      while (i < length) {
        if (data[i] !== IAC) { i++; continue; }
        if (i + 1 >= length) { tail = data.slice(i); break; }
        const command = data[i + 1];
        if (command !== SB) { i += command >= 251 && command <= 254 ? 3 : 2; continue; }
        if (i + 2 >= length) { tail = data.slice(i); break; }
        const option = data[i + 2];
        const body = [];
        let j = i + 3;
        let ended = false;
        while (j < length) {
          if (data[j] !== IAC) { body.push(data[j]); j++; continue; }
          if (j + 1 >= length) break;
          if (data[j + 1] === SE) { ended = true; j += 2; break; }
          if (data[j + 1] === IAC) { body.push(IAC); j += 2; continue; }
          body.push(data[j]);
          j++;
        }
        if (!ended) { tail = data.slice(i); break; }
        if (option === GMCP) found.push(new Uint8Array(body));
        i = j;
      }
      if (tail && tail.length > MAX_TAIL) tail = null;
      return found.map(parse);
    };
  }

  // "<type> <data>"：類型到第一個空白為止；資料可能是 JSON 或純文字
  function parse(body) {
    const text = new TextDecoder('utf-8').decode(body);
    const space = text.indexOf(' ');
    return space < 0 ? { type: text, data: '' } : { type: text.slice(0, space), data: text.slice(space + 1) };
  }

  // 要轉出去的訊息：該隱藏的只留類型與長度
  function forward(message, t) {
    if (REDACTED.test(message.type)) return { source: SOURCE, type: message.type, redacted: true, length: message.data.length, t };
    return { source: SOURCE, type: message.type, data: message.data.slice(0, MAX_DATA), length: message.data.length, t };
  }

  const NativeSocket = window.WebSocket;
  if (typeof NativeSocket !== 'function' || typeof TextDecoder !== 'function') return;

  class TappedWebSocket extends NativeSocket {
    constructor(...args) {
      super(...args);
      try {
        const feed = createExtractor();
        this.addEventListener('message', event => {
          try {
            if (!(event.data instanceof ArrayBuffer) && !ArrayBuffer.isView(event.data)) return;
            const chunk = ArrayBuffer.isView(event.data) ? new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength) : event.data;
            const now = Date.now();
            feed(chunk).forEach(message => window.postMessage(forward(message, now), window.location.origin));
          } catch {
            // 解析或轉送出錯：這一則不記，遊戲照常
          }
        });
      } catch {
        // 掛不上去就不記，連線照常
      }
    }
  }
  try {
    Object.defineProperty(TappedWebSocket, 'name', { value: 'WebSocket' });
    window.WebSocket = TappedWebSocket;
  } catch {
    // 換不掉就維持原本的 WebSocket
  }
})();
