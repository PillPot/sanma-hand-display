// 主循环：定时读游戏状态，变了才重新分析、重画浮窗。
// 任何一步出错都只影响浮窗本身，不影响游戏。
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
      global.SanmaUI.render(result, snap);
    } catch (e) {
      console.warn('[三麻手牌拆解] 运行异常：', e);
      global.SanmaUI.showError();
    }
  }

  setInterval(tick, POLL_MS);
})(typeof window !== 'undefined' ? window : globalThis);
