"""判定雀魂新客户端的真实通信通道：包装所有候选传输 API，刷新页面看谁被用。"""
import json

from playwright.sync_api import sync_playwright

PROBE = r"""
(function () {
  function hexhead(b) {
    try {
      const u = new Uint8Array(b);
      let s = '';
      for (let i = 0; i < Math.min(u.length, 24); i++) s += u[i].toString(16).padStart(2, '0');
      return s;
    } catch (e) { return ''; }
  }
  window.__tl = [];
  function L(kind, info) {
    try {
      window.__tl.push(Object.assign({ k: kind, t: Date.now() }, info));
      if (window.__tl.length > 1500) window.__tl.splice(0, 500);
    } catch (e) {}
  }
  window.__hexhead = hexhead;

  // 1. 经典 WebSocket
  const OW = window.WebSocket;
  if (OW && !OW.__wrapped) {
    function WWS(url, protocols) {
      const ws = protocols !== undefined ? new OW(url, protocols) : new OW(url);
      L('ws_create', { url: String(url).slice(0, 100) });
      ws.addEventListener('message', (ev) => {
        if (typeof ev.data === 'string') L('ws_in_text', { len: ev.data.length, head: ev.data.slice(0, 60) });
        else if (ev.data instanceof Blob) ev.data.arrayBuffer().then((b) => L('ws_in_bin', { len: b.byteLength, head: hexhead(b) }));
        else if (ev.data instanceof ArrayBuffer) L('ws_in_bin', { len: ev.data.byteLength, head: hexhead(ev.data) });
      });
      const origSend = ws.send.bind(ws);
      ws.send = function (d) {
        L('ws_out', { len: d && (d.length || d.byteLength) });
        return origSend(d);
      };
      return ws;
    }
    WWS.prototype = OW.prototype;
    Object.keys(OW).forEach((k) => { try { WWS[k] = OW[k]; } catch (e) {} });
    WWS.__wrapped = true;
    window.WebSocket = WWS;
  }

  // 2. WebSocketStream（流式新 API）
  const OWS = window.WebSocketStream;
  if (OWS && !OWS.__wrapped) {
    function WWS2(url, opts) {
      const stream = new OWS(url, opts);
      L('wss_create', { url: String(url).slice(0, 100) });
      try {
        const origReadable = stream.readable;
        Object.defineProperty(stream, 'readable', {
          configurable: true,
          get: function () { return origReadable; },
        });
        // 旁路读一份（不干扰原流：用 pipeThrough 透传并记录）
        const tee = origReadable.tee();
        tee[1].pipeTo(new WritableStream({
          write(chunk) { L('wss_in', { len: chunk && chunk.byteLength, head: hexhead(chunk) }); },
        })).catch(() => {});
        Object.defineProperty(stream, 'readable', {
          configurable: true,
          get: function () { return tee[0]; },
        });
      } catch (e) { L('wss_err', { err: String(e).slice(0, 80) }); }
      return stream;
    }
    WWS2.__wrapped = true;
    window.WebSocketStream = WWS2;
  }

  // 3. WebTransport
  const OT = window.WebTransport;
  if (OT && !OT.__wrapped) {
    function WT(url, opts) { L('wt_create', { url: String(url).slice(0, 100) }); return new OT(url, opts); }
    WT.prototype = OT.prototype;
    WT.__wrapped = true;
    window.WebTransport = WT;
  }

  // 4. fetch
  const OF = window.fetch;
  if (OF && !OF.__wrapped) {
    const wrapped = function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      L('fetch', { url: String(url).slice(0, 120) });
      return OF.apply(this, arguments);
    };
    wrapped.__wrapped = true;
    window.fetch = wrapped;
  }

  // 5. EventSource
  const OES = window.EventSource;
  if (OES && !OES.__wrapped) {
    function ES(url, cfg) { L('es_create', { url: String(url).slice(0, 100) }); return new OES(url, cfg); }
    ES.prototype = OES.prototype;
    ES.__wrapped = true;
    window.EventSource = ES;
  }
})();
"""

with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(
        "/tmp/shd-profile", headless=False, viewport={"width": 700, "height": 500}
    )
    page = ctx.pages[0] if ctx.pages else ctx.new_page()
    page.goto("https://game.maj-soul.com/1/", wait_until="domcontentloaded", timeout=60000)
    page.add_init_script(PROBE)
    page.reload(wait_until="domcontentloaded")
    page.wait_for_timeout(30000)  # 等游戏完全启动+自动登录+心跳流量

    result = page.evaluate(
        """() => {
            const log = window.__tl || [];
            const byKind = {};
            for (const e of log) byKind[e.k] = (byKind[e.k] || 0) + 1;
            const creations = log.filter(e => /create/.test(e.k)).map(e => e.k + ' ' + (e.url || ''));
            const samples = log.filter(e => /_in/.test(e.k)).slice(0, 10).map(e => e.k + ' len=' + (e.len || 0) + ' head=' + (e.head || '').slice(0, 40));
            return { total: log.length, byKind, creations: [...new Set(creations)], samples };
        }"""
    )
    print(json.dumps(result, ensure_ascii=False, indent=1))
    ctx.close()
