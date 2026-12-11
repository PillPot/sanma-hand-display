// 显示层：左上角浮窗。
// 样式：白字黑描边加阴影；成型的面子/对子加底色高亮；宝牌数与役用彩色强调。
// 可整体拖动，位置存在 localStorage。
(function (global) {
  'use strict';

  const T = global.SanmaTiles;

  const CSS = `
#shd-panel {
  position: fixed; left: 12px; top: 12px; z-index: 999999;
  background: rgba(15, 17, 22, 0.62);
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 8px;
  padding: 8px 10px;
  color: #fff;
  font: 13px/1.65 "PingFang SC", "Microsoft YaHei", sans-serif;
  text-shadow: -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000, 0 0 5px rgba(0,0,0,0.9);
  user-select: none;
  max-width: 430px;
}
#shd-title {
  cursor: move; font-weight: 700; font-size: 14px; letter-spacing: 1px;
  border-bottom: 1px solid rgba(255,255,255,0.2); margin-bottom: 4px; padding-bottom: 2px;
}
.shd-row { display: flex; align-items: baseline; gap: 6px; }
.shd-label { color: #ffd75e; font-weight: 600; min-width: 4.2em; white-space: nowrap; text-shadow: -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000; }
.shd-chip {
  display: inline-block; margin: 1px 3px 1px 0; padding: 0 5px;
  border-radius: 4px; border: 1px solid rgba(255,255,255,0.35);
  white-space: nowrap;
}
.shd-chip-mentsu { background: rgba(230, 176, 44, 0.55); border-color: rgba(255, 215, 94, 0.8); font-weight: 600; }
.shd-chip-pair { background: rgba(72, 140, 255, 0.45); border-color: rgba(120, 170, 255, 0.8); }
.shd-chip-single { color: rgba(255,255,255,0.82); }
.shd-chip-honor { border-color: rgba(140, 255, 170, 0.8); color: #b8ffd0; }
.shd-dim { color: rgba(255,255,255,0.6); font-size: 12px; }
.shd-dora { color: #ff9e6d; font-weight: 700; }
.shd-yaku { color: #9dffa8; }
.shd-error { color: #ff8080; font-weight: 600; }
.shd-strategy { color: #9fd2ff; font-weight: 600; }
.shd-chip-danger { background: rgba(255, 70, 70, 0.18); border-color: #ff6b6b; color: #ffb3b3; }
`;

  let panel = null;
  let body = null;
  let dragging = null;

  function ensurePanel() {
    if (panel) return;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    panel = document.createElement('div');
    panel.id = 'shd-panel';
    const title = document.createElement('div');
    title.id = 'shd-title';
    title.textContent = '手牌拆解';
    body = document.createElement('div');
    panel.appendChild(title);
    panel.appendChild(body);
    document.body.appendChild(panel);

    // 恢复上次拖到的位置
    try {
      const saved = JSON.parse(localStorage.getItem('shd-pos') || 'null');
      if (saved && typeof saved.left === 'number') {
        panel.style.left = Math.max(0, saved.left) + 'px';
        panel.style.top = Math.max(0, saved.top) + 'px';
      }
    } catch (e) { /* 位置存档坏了就回默认 */ }

    title.addEventListener('mousedown', (e) => {
      dragging = { x: e.clientX, y: e.clientY,
        left: panel.offsetLeft, top: panel.offsetTop };
      e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      panel.style.left = Math.max(0, dragging.left + e.clientX - dragging.x) + 'px';
      panel.style.top = Math.max(0, dragging.top + e.clientY - dragging.y) + 'px';
    });
    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = null;
      try {
        localStorage.setItem('shd-pos', JSON.stringify({
          left: panel.offsetLeft, top: panel.offsetTop,
        }));
      } catch (e) { /* 存不进去就算了 */ }
    });
  }

  function row(labelText) {
    const rowDiv = document.createElement('div');
    rowDiv.className = 'shd-row';
    const label = document.createElement('span');
    label.className = 'shd-label';
    label.textContent = labelText;
    rowDiv.appendChild(label);
    return { rowDiv, label };
  }

  function chip(text, className, suffix) {
    const c = document.createElement('span');
    c.className = 'shd-chip' + (className ? ' ' + className : '');
    c.textContent = text;
    const wrap = document.createElement('span');
    wrap.appendChild(c);
    if (suffix) {
      const s = document.createElement('span');
      s.className = 'shd-dim';
      s.textContent = suffix;
      wrap.appendChild(s);
    }
    return wrap;
  }

  function textSpan(text, className) {
    const s = document.createElement('span');
    if (className) s.className = className;
    s.textContent = text;
    return s;
  }

  const CIRCLED = [];
  for (let i = 0; i < 20; i++) CIRCLED.push(String.fromCharCode(0x2460 + i));

  // 红宝并入普通五，和策略层的键一致
  function rankKey(t) {
    const m = /^(\d)([mpsz])$/.exec(String(t || ''));
    return m ? (m[1] === '0' ? '5' : m[1]) + m[2] : null;
  }

  function tileLabel(t, strat) {
    const name = T.name(t);
    const key = rankKey(t);
    if (!strat || !key) return name;
    let label = name;
    if (strat.ranks && strat.ranks[key]) label += CIRCLED[strat.ranks[key] - 1];
    if (strat.danger && strat.danger[key]) label += '⚠';
    if (strat.riichi && strat.riichi.state === 'ready' && strat.riichi.discardKey === key) label += '立';
    return label;
  }

  const HONOR_TILES = {
    '东': '1z', '南': '2z', '西': '3z', '北': '4z', '白': '5z', '发': '6z', '中': '7z',
  };

  const TYPE_LABELS = {
    mentsu: '面子',
    pair: '对子',
    ryanmen: '两面',
    kanchan: '嵌张',
    penchan: '边张',
    single: '单张',
  };
  const TYPE_ORDER = ['mentsu', 'pair', 'ryanmen', 'kanchan', 'penchan', 'single'];

  function render(result, snap, strat) {
    ensurePanel();
    panel.style.display = 'block';
    body.textContent = '';

    // 切牌顺序 / 防守切牌（有人立直时自动切换成防守顺序）
    if (strat) {
      const { rowDiv } = row(strat.mode === 'defense' ? '防守切牌' : '切牌顺序');
      if (strat.orderText) {
        rowDiv.appendChild(textSpan(strat.orderText, 'shd-strategy'));
      } else {
        rowDiv.appendChild(textSpan('等摸牌（轮到你时显示）', 'shd-dim'));
      }
      body.appendChild(rowDiv);
    }

    // 按类型分组的搭子块
    const byType = {};
    for (const b of result.blocks) {
      (byType[b.type] = byType[b.type] || []).push(b);
    }
    for (const type of TYPE_ORDER) {
      const blocks = byType[type];
      if (!blocks || !blocks.length) continue;
      const { rowDiv } = row(TYPE_LABELS[type]);
      for (const b of blocks) {
        let chipClass = '';
        if (type === 'mentsu') chipClass = 'shd-chip-mentsu';
        else if (type === 'pair') chipClass = 'shd-chip-pair';
        else if (type === 'single') chipClass = 'shd-chip-single';
        const isDanger = !!(strat && strat.danger && b.tiles.some((t) => strat.danger[rankKey(t)]));
        if (isDanger) chipClass += ' shd-chip-danger';
        let suffix = '';
        if (b.meld) suffix = '·副露';
        if (type === 'kanchan') {
          // 嵌张补一个"缺什么"的提示
          const nums = b.tiles.map((t) => T.parse(t).num);
          const missing = nums[0] + 1;
          suffix = (suffix ? suffix + ' ' : '') + '（缺' + missing + '）';
        }
        rowDiv.appendChild(chip(b.tiles.map((t) => tileLabel(t, strat)).join(' '), chipClass, suffix));
      }
      body.appendChild(rowDiv);
    }

    // 字牌标注
    if (result.honorTags.length) {
      const { rowDiv } = row('字牌');
      for (const t of result.honorTags) {
        const key = HONOR_TILES[t.name];
        const hint = strat && strat.holds && key && strat.holds[key] ? '·先留' : '';
        rowDiv.appendChild(chip(t.name + '·' + t.tag + hint, 'shd-chip-honor'));
      }
      body.appendChild(rowDiv);
    }

    // 宝牌
    const d = result.dora;
    const { rowDiv: doraRow } = row('宝牌');
    doraRow.appendChild(textSpan(d.total + ' 张', 'shd-dora'));
    if (d.total > 0) {
      doraRow.appendChild(textSpan('（指示' + d.indicator + ' 红' + d.aka + ' 北' + d.kita + '）', 'shd-dim'));
    }
    body.appendChild(doraRow);

    // 已成立的役
    if (result.yaku.length) {
      const { rowDiv } = row('役');
      for (const y of result.yaku) {
        rowDiv.appendChild(chip(y, 'shd-yaku'));
      }
      body.appendChild(rowDiv);
    }

    // 统计行
    const { rowDiv: statRow } = row('统计');
    statRow.appendChild(textSpan(
      '面子' + result.stats.mentsu +
      ' 对子' + result.stats.pair +
      ' 搭子' + result.stats.taatsu +
      ' 单张' + result.stats.single,
      'shd-dim'
    ));
    body.appendChild(statRow);

    // 立直判断
    if (strat && strat.riichi) {
      const { rowDiv } = row('立直');
      const state = strat.riichi.state;
      const cls = state === 'fold' ? 'shd-error'
        : state === 'ready' ? 'shd-yaku'
        : state === 'damaten' ? 'shd-strategy'
        : 'shd-dim';
      rowDiv.appendChild(textSpan(strat.riichi.text, cls));
      body.appendChild(rowDiv);
    }

    // 警戒 / 防守状态
    if (strat) {
      if (strat.threat && strat.threat.text) {
        const { rowDiv } = row('警戒');
        rowDiv.appendChild(textSpan(strat.threat.text, 'shd-strategy'));
        body.appendChild(rowDiv);
      }

      const { rowDiv } = row('防守');
      if (strat.mode === 'defense') {
        rowDiv.appendChild(textSpan('已弃和 · 安全：' + strat.defense.text, 'shd-strategy'));
        if (strat.defense.dangerText) {
          rowDiv.appendChild(textSpan('  ' + strat.defense.dangerText, 'shd-error'));
        }
      } else if (strat.defense && strat.defense.active) {
        rowDiv.appendChild(textSpan('警戒中 · 安全：' + strat.defense.text, 'shd-strategy'));
        if (strat.defense.dangerText) {
          rowDiv.appendChild(textSpan('  ' + strat.defense.dangerText, 'shd-error'));
        }
      } else {
        rowDiv.appendChild(textSpan(
          (strat.defense && strat.defense.note) || '未触发',
          'shd-dim'
        ));
      }
      body.appendChild(rowDiv);
    }
  }

  function hide() {
    if (panel) panel.style.display = 'none';
  }

  function showError() {
    ensurePanel();
    panel.style.display = 'block';
    body.textContent = '';
    body.appendChild(
      textSpan('雀魂可能改版了，脚本需要更新（读取游戏状态失败）', 'shd-error')
    );
  }

  const api = { render, hide, showError };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.SanmaUI = api;
})(typeof window !== 'undefined' ? window : globalThis);
