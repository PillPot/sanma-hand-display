// 主循环：定时读数据层状态，变了才重新分析、重画浮窗。
// 任何一步出错都只影响浮窗本身，不影响游戏。
// 脚本在 document-start 就注入（为了尽早接管 WebSocket），浮窗要等页面结构就绪再启动。
(function (global) {
  'use strict';

  const POLL_MS = 300;
  let lastKey = null;

  function tick() {
    try {
      const snap = global.SanmaData.snapshot();
      if (snap && snap.error) {
        global.SanmaUI.showError();
        lastKey = null;
        return;
      }
      if (!snap) {
        global.SanmaUI.hide();
        lastKey = null;
        return;
      }
      const key = JSON.stringify(snap);
      if (key === lastKey) return;
      lastKey = key;
      const result = global.SanmaAnalysis.analyze(snap);
      const strat = global.SanmaStrategy ? global.SanmaStrategy.evaluate(snap, result) : null;
      global.SanmaUI.render(result, snap, strat);
    } catch (e) {
      console.warn('[三麻手牌拆解] 运行异常：', e);
      global.SanmaUI.showError();
    }
  }

  function start() {
    setInterval(tick, POLL_MS);
  }

  if (typeof document !== 'undefined' && document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})(typeof window !== 'undefined' ? window : globalThis);
