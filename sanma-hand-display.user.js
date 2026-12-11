// ==UserScript==
// @name         三麻手牌拆解浮窗
// @namespace    https://github.com/PillPot/
// @version      0.1.0
// @description  对局中实时显示自家手牌的搭子拆解（面子/对子/两面/嵌张/边张/单张）、字牌分类、宝牌数与已成立的役。只显示信息，不给任何切牌建议。
// @author       PillPot
// @match        https://game.maj-soul.com/*
// @match        https://game.maj-soul.net/*
// @grant        none
// @noframes
// @run-at       document-end
// @updateURL    https://raw.githubusercontent.com/PillPot/sanma-hand-display/main/sanma-hand-display.user.js
// @downloadURL  https://raw.githubusercontent.com/PillPot/sanma-hand-display/main/sanma-hand-display.user.js
// ==/UserScript==
// 牌值解析与中文名转换
// 输入是雀魂内部的牌值字符串（天凤式记法）："3p"=三饼，"0p"=红五饼，"1z"-"7z"=东南西北白发中
(function (global) {
  'use strict';

  const HONOR_NAMES = ['东', '南', '西', '北', '白', '发', '中'];
  const SUIT_NAMES = { m: '万', p: '饼', s: '条' };

  // "3p" -> { suit:'p', num:3, aka:false }；"0p" -> { suit:'p', num:5, aka:true }
  function parse(tile) {
    const m = /^(\d)([mpsz])$/.exec(String(tile));
    if (!m) throw new Error('无法解析的牌值: ' + tile);
    const raw = +m[1];
    return { suit: m[2], num: raw === 0 ? 5 : raw, aka: raw === 0 };
  }

  // 0-33 的牌索引；万饼条各 9 个，字牌 7 个；红宝并入普通五
  function index(tile) {
    const t = parse(tile);
    if (t.suit === 'z') return 27 + t.num - 1;
    return 'mps'.indexOf(t.suit) * 9 + t.num - 1;
  }

  // "3p" -> "3饼"，"0p" -> "红五饼"，"1z" -> "东"
  function name(tile) {
    const t = parse(tile);
    if (t.suit === 'z') return HONOR_NAMES[t.num - 1];
    if (t.aka) return '红五' + SUIT_NAMES[t.suit];
    return t.num + SUIT_NAMES[t.suit];
  }

  // 手牌数组 -> 34 长度计数数组（红宝与普通牌合并）
  function toCounts(tiles) {
    const counts = new Array(34).fill(0);
    for (const tile of tiles) counts[index(tile)]++;
    return counts;
  }

  // 手牌里的红宝张数
  function countAka(tiles) {
    return tiles.filter((t) => String(t)[0] === '0').length;
  }

  // 三麻规则：2万-8万不存在
  function isValidSanma(tile) {
    const i = index(tile);
    return !(i >= 1 && i <= 7);
  }

  const api = { parse, index, name, toCounts, countAka, isValidSanma };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.SanmaTiles = api;
})(typeof window !== 'undefined' ? window : globalThis);
// 手牌拆解与已成立役分析（纯逻辑，不依赖浏览器）
// 输入牌值为雀魂内部记法（见 tiles.js）
(function (global) {
  'use strict';

  const T =
    typeof window !== 'undefined' && window.SanmaTiles
      ? window.SanmaTiles
      : require('./tiles.js');

  const SUIT_CHARS = 'mps';
  const HONOR_NAMES = ['东', '南', '西', '北', '白', '发', '中'];

  function idxToTile(idx) {
    if (idx >= 27) return (idx - 27 + 1) + 'z';
    return (idx % 9 + 1) + SUIT_CHARS[(idx / 9) | 0];
  }

  // 分块类型计分向量（字典序越大越好）：
  // [面子数, 半成型块数(对子+搭子), 两面数, 对子数, 嵌张数, 边张数]
  const TYPE_SCORE = {
    mentsu: [1, 0, 0, 0, 0, 0],
    pair: [0, 1, 0, 1, 0, 0],
    ryanmen: [0, 1, 1, 0, 0, 0],
    kanchan: [0, 1, 0, 0, 1, 0],
    penchan: [0, 1, 0, 0, 0, 1],
    single: [0, 0, 0, 0, 0, 0],
  };

  function addVec(a, b) {
    return a.map((x, i) => x + b[i]);
  }

  function lexGreater(a, b) {
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return a[i] > b[i];
    }
    return false;
  }

  // 单花色回溯拆解（记忆化）。
  // c：该花色 9 个点数的计数（会被修改，调用方传副本）
  // base：花色起始索引（万0 饼9 条18）
  // 返回 { score, blocks }，blocks 按点数升序
  function decomposeSuit(c, base) {
    const memo = new Map();

    function blockTiles(type, ranks) {
      return {
        type,
        tiles: ranks.map((r) => idxToTile(base + r)),
      };
    }

    function best(i) {
      if (i === 9) return { score: [0, 0, 0, 0, 0, 0], blocks: [] };
      const key = i + ':' + c.join('');
      if (memo.has(key)) return memo.get(key);

      let result;
      if (c[i] === 0) {
        result = best(i + 1);
      } else {
        const candidates = [];
        const tryOption = (block) => {
          const suffix = best(i);
          candidates.push({
            score: addVec(TYPE_SCORE[block.type], suffix.score),
            blocks: [block].concat(suffix.blocks),
          });
        };

        // 单张（消耗 1 张，保证递归可终结）
        c[i]--;
        tryOption(blockTiles('single', [i]));
        c[i]++;

        // 刻子
        if (c[i] >= 3) {
          c[i] -= 3;
          tryOption(blockTiles('mentsu', [i, i, i]));
          c[i] += 3;
        }

        // 顺子
        if (i + 2 <= 8 && c[i + 1] > 0 && c[i + 2] > 0) {
          c[i]--;
          c[i + 1]--;
          c[i + 2]--;
          const b = blockTiles('mentsu', [i, i + 1, i + 2]);
          b.sub = 'shuntsu';
          tryOption(b);
          c[i]++;
          c[i + 1]++;
          c[i + 2]++;
        }

        // 对子
        if (c[i] >= 2) {
          c[i] -= 2;
          tryOption(blockTiles('pair', [i, i]));
          c[i] += 2;
        }

        // 两面 / 边张（12 和 89 只能等一张，算边张）
        if (i + 1 <= 8 && c[i + 1] > 0) {
          const type = i === 0 || i === 7 ? 'penchan' : 'ryanmen';
          c[i]--;
          c[i + 1]--;
          tryOption(blockTiles(type, [i, i + 1]));
          c[i]++;
          c[i + 1]++;
        }

        // 嵌张（隔一张）
        if (i + 2 <= 8 && c[i + 2] > 0) {
          c[i]--;
          c[i + 2]--;
          tryOption(blockTiles('kanchan', [i, i + 2]));
          c[i]++;
          c[i + 2]++;
        }

        result = candidates[0];
        for (let k = 1; k < candidates.length; k++) {
          if (lexGreater(candidates[k].score, result.score)) result = candidates[k];
        }
      }
      memo.set(key, result);
      return result;
    }

    return best(0);
  }

  // 副露（三麻只有碰/杠，全部同牌；兼容处理顺子以防牌谱场景）
  function meldBlock(tiles) {
    const idxs = tiles.map(T.index);
    const allSame = idxs.every((x) => x === idxs[0]);
    const block = { type: 'mentsu', sub: 'koutsu', tiles: tiles.slice(), meld: true };
    if (!allSame) {
      block.sub = 'shuntsu';
      block.tiles = idxs.slice().sort((a, b) => a - b).map(idxToTile);
    }
    return block;
  }

  // 字牌拆解：3 张以上是刻子（第四张算单张），2 张对子，1 张单张
  function honorBlocks(counts) {
    const blocks = [];
    for (let i = 27; i <= 33; i++) {
      if (counts[i] >= 3) {
        blocks.push({ type: 'mentsu', sub: 'koutsu', tiles: [i, i, i].map(idxToTile) });
        if (counts[i] === 4) blocks.push({ type: 'single', tiles: [idxToTile(i)] });
      } else if (counts[i] === 2) {
        blocks.push({ type: 'pair', tiles: [i, i].map(idxToTile) });
      } else if (counts[i] === 1) {
        blocks.push({ type: 'single', tiles: [idxToTile(i)] });
      }
    }
    return blocks;
  }

  // 宝牌指示牌 -> 宝牌索引（数牌 9 绕回 1，字牌中绕回东）
  function doraIndexOf(indIdx) {
    if (indIdx >= 27) return 27 + ((indIdx - 27 + 1) % 7);
    const base = indIdx - (indIdx % 9);
    return base + ((indIdx % 9) + 1) % 9;
  }

  function windTag(honorNum, roundWind, seatWind) {
    if (honorNum === roundWind && honorNum === seatWind) return '场风+自风';
    if (honorNum === roundWind) return '场风';
    if (honorNum === seatWind) return '自风';
    return '客风';
  }

  /**
   * 完整分析一副手牌。
   * @param hand           手牌牌值数组，如 ['3p','4p','0p','1z']
   * @param melds          副露，每组一个牌值数组（杠为 4 张）
   * @param doraIndicators 宝牌指示牌数组
   * @param kita           已拔北张数（每张算 1 宝）
   * @param roundWind      场风：1=东 2=南
   * @param seatWind       自风：1=东 2=南 3=西
   */
  function analyze({
    hand = [],
    melds = [],
    doraIndicators = [],
    kita = 0,
    roundWind = 1,
    seatWind = 1,
  } = {}) {
    const counts = T.toCounts(hand);
    const meldTiles = melds.flat();
    const allTiles = hand.concat(meldTiles);
    const allCounts = T.toCounts(allTiles);

    // 拆解：数牌按花色回溯，字牌直接分，副露单独成块
    const blocks = [];
    for (const base of [0, 9, 18]) {
      const suitResult = decomposeSuit(counts.slice(base, base + 9), base);
      for (const b of suitResult.blocks) {
        if (b.type === 'mentsu' && !b.sub) b.sub = 'koutsu'; // 数牌刻子
        blocks.push(b);
      }
    }
    blocks.push(...honorBlocks(counts));
    for (const m of melds) blocks.push(meldBlock(m));

    // 还原红宝标记：拆解计数时红五与普通五合并，这里按手牌红宝预算标回去
    // （只处理自家拆解出的块；副露块保留原始牌值，红牌信息本来就在）
    const redBudget = new Array(34).fill(0);
    for (const t of hand) {
      if (String(t)[0] === '0') redBudget[T.index(t)]++;
    }
    for (const b of blocks) {
      if (b.meld) continue;
      b.tiles = b.tiles.map((t) => {
        const i = T.index(t);
        if (redBudget[i] > 0 && t[0] !== '0') {
          redBudget[i]--;
          return '0' + t[1];
        }
        return t;
      });
    }

    // 统计
    const stats = { mentsu: 0, pair: 0, taatsu: 0, single: 0 };
    for (const b of blocks) {
      if (b.type === 'mentsu') stats.mentsu++;
      else if (b.type === 'pair') stats.pair++;
      else if (b.type === 'single') stats.single++;
      else stats.taatsu++;
    }

    // 字牌标注（只标手牌里的）
    const honorTags = [];
    for (let i = 27; i <= 33; i++) {
      if (counts[i] === 0) continue;
      const num = i - 26; // 1东 2南 3西 4北 5白 6发 7中
      let tag;
      if (num >= 5) tag = '役';
      else if (num === 4) tag = '可拔';
      else tag = windTag(num, roundWind, seatWind);
      honorTags.push({ name: HONOR_NAMES[num - 1], tag });
    }

    // 宝牌
    const indicatorNames = [];
    let indicatorHits = 0;
    for (const ind of doraIndicators) {
      const doraIdx = doraIndexOf(T.index(ind));
      const hits = allTiles.filter((t) => T.index(t) === doraIdx).length;
      if (hits > 0 && !indicatorNames.includes(idxToTile(doraIdx))) {
        indicatorNames.push(idxToTile(doraIdx));
      }
      indicatorHits += hits;
    }
    const aka = T.countAka(allTiles);
    const dora = {
      total: indicatorHits + aka + kita,
      indicator: indicatorHits,
      aka,
      kita,
      indicators: indicatorNames.map((t) => T.name(t)),
    };

    // 已成立的役（A 档：板上钉钉的事实，不含推断）
    const yaku = [];

    // 役牌（刻子级，手牌+副露合并计算）
    const hasTriplet = (idx) => allCounts[idx] >= 3;
    for (const num of [5, 6, 7]) {
      if (hasTriplet(26 + num)) yaku.push('役牌·' + HONOR_NAMES[num - 1]);
    }
    if (hasTriplet(26 + roundWind)) {
      yaku.push(
        roundWind === seatWind
          ? '役牌·' + HONOR_NAMES[roundWind - 1] + '（场风+自风）'
          : '役牌·' + HONOR_NAMES[roundWind - 1] + '（场风）'
      );
    } else if (hasTriplet(26 + seatWind)) {
      yaku.push('役牌·' + HONOR_NAMES[seatWind - 1] + '（自风）');
    }

    // 断幺九：手牌+副露全是 2-8（红五算中张），且没有拔北
    const isMiddle = (t) => {
      const idx = T.index(t);
      return idx < 27 && idx % 9 >= 1 && idx % 9 <= 7;
    };
    if (kita === 0 && allTiles.length > 0 && allTiles.every(isMiddle)) {
      yaku.push('断幺九');
    }

    // 花色构成：清一色 / 混一色 / 字一色
    const suits = new Set();
    let hasHonor = kita > 0;
    for (const t of allTiles) {
      const idx = T.index(t);
      if (idx >= 27) hasHonor = true;
      else suits.add(SUIT_CHARS[(idx / 9) | 0]);
    }
    if (suits.size === 1 && allTiles.length > 0) {
      const suitName = { m: '万', p: '饼', s: '条' }[[...suits][0]];
      yaku.push(hasHonor ? '混一色（' + suitName + '）' : '清一色（' + suitName + '）');
    } else if (suits.size === 0 && allTiles.length > 0) {
      yaku.push('字一色构成');
    }

    // 对对和构成：没有任何顺子面子或搭子
    const noSequenceNoTaatsu = blocks.every(
      (b) =>
        b.type === 'mentsu' ? b.sub !== 'shuntsu' : b.type === 'pair' || b.type === 'single'
    );
    if (noSequenceNoTaatsu && blocks.length > 0) yaku.push('对对和构成');

    // 七对子（门清时统计不同种对子数）
    if (melds.length === 0) {
      let pairs = 0;
      for (let i = 0; i < 34; i++) if (counts[i] >= 2) pairs++;
      if (pairs >= 6) yaku.push('七对子：' + pairs + '对');
    }

    return { blocks, stats, honorTags, dora, yaku };
  }

  const api = { analyze };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.SanmaAnalysis = api;
})(typeof window !== 'undefined' ? window : globalThis);
// 数据层：轮询读取雀魂游戏内部状态。
// 纯旁观——只读字段，不修改游戏任何数据，不影响游戏运行。
// 字段名来自游戏页面全局对象 view.DesktopMgr.Inst（Laya 引擎）。
(function (global) {
  'use strict';

  const T = global.SanmaTiles;

  // 游戏里的牌对象可能是 {val:'3p'} 或直接的字符串，统一取值
  function tileVal(t) {
    if (t == null) return null;
    if (typeof t === 'string') return t;
    if (typeof t.val !== 'undefined') return String(t.val);
    return String(t);
  }

  function tileObjs(list) {
    if (!list) return [];
    return list.map(tileVal).filter(Boolean);
  }

  // 副露分组。三麻只有碰和杠，副露牌全部同种，
  // 按"相同牌连在一起"切成组；若结构本身就是按组的二维数组则直接用。
  function groupMelds(flatVals) {
    if (flatVals.length === 0) return [];
    if (Array.isArray(flatVals[0])) return flatVals; // 已经是二维结构
    const melds = [];
    let cur = [flatVals[0]];
    for (let i = 1; i < flatVals.length; i++) {
      if (flatVals[i] === flatVals[i - 1]) cur.push(flatVals[i]);
      else {
        melds.push(cur);
        cur = [flatVals[i]];
      }
    }
    melds.push(cur);
    return melds;
  }

  /**
   * 读取一帧游戏状态。
   * 返回 null：当前不在对局中（大厅/加载中）。
   * 返回 { error }：游戏对象存在但结构读不出来（多半是雀魂改版了）。
   * 返回完整状态对象：供 SanmaAnalysis.analyze 使用。
   */
  function snapshot() {
    try {
      if (typeof view === 'undefined' || !view.DesktopMgr || !view.DesktopMgr.Inst) {
        return null;
      }
      const inst = view.DesktopMgr.Inst;
      if (!inst || !inst.mainrole || !inst.players || !inst.player_datas) return null;

      const hand = tileObjs(inst.mainrole.hand);
      // 顶多是切牌瞬间的空手牌，副露容器必须存在才算进过对局
      const me = inst.players[0];
      if (!me || !me.container_ming) return null;
      if (hand.length === 0 && !me.container_ming.pais) return null;

      // 手牌里出现三麻不该有的牌（2万-8万）说明读错了，按异常处理
      for (const t of hand) {
        if (!T.isValidSanma(t)) return { error: '读到手牌外数据：' + t };
      }

      const isSanma = inst.player_datas.length === 3;
      if (!isSanma) return { error: '当前是四人麻将，本工具只支持三麻' };

      const melds = groupMelds(tileObjs(me.container_ming.pais));
      const kita = me.container_babei && me.container_babei.pais
        ? me.container_babei.pais.length
        : 0;
      const doraIndicators = tileObjs(inst.dora);

      // 场风：index_change 0=东 1=南
      const roundWind = (inst.index_change || 0) + 1;
      // 自风：庄家 = index_ju 对玩家数取模，自家座位号减庄家即自风
      const playerCount = isSanma ? 3 : 4;
      const dealer = (inst.index_ju || 0) % playerCount;
      const seatWind = ((inst.seat - dealer + playerCount) % playerCount) + 1;

      return {
        hand,
        melds,
        kita,
        doraIndicators,
        roundWind,
        seatWind,
      };
    } catch (e) {
      return { error: String((e && e.message) || e) };
    }
  }

  const api = { snapshot };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.SanmaData = api;
})(typeof window !== 'undefined' ? window : globalThis);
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
  max-width: 340px;
}
#shd-title {
  cursor: move; font-weight: 700; font-size: 14px; letter-spacing: 1px;
  border-bottom: 1px solid rgba(255,255,255,0.2); margin-bottom: 4px; padding-bottom: 2px;
}
.shd-row { display: flex; align-items: baseline; gap: 6px; }
.shd-label { color: #ffd75e; font-weight: 600; min-width: 3em; text-shadow: -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000; }
.shd-chip {
  display: inline-block; margin: 1px 3px 1px 0; padding: 0 5px;
  border-radius: 4px; border: 1px solid rgba(255,255,255,0.35);
}
.shd-chip-mentsu { background: rgba(230, 176, 44, 0.55); border-color: rgba(255, 215, 94, 0.8); font-weight: 600; }
.shd-chip-pair { background: rgba(72, 140, 255, 0.45); border-color: rgba(120, 170, 255, 0.8); }
.shd-chip-single { color: rgba(255,255,255,0.82); }
.shd-chip-honor { border-color: rgba(140, 255, 170, 0.8); color: #b8ffd0; }
.shd-dim { color: rgba(255,255,255,0.6); font-size: 12px; }
.shd-dora { color: #ff9e6d; font-weight: 700; }
.shd-yaku { color: #9dffa8; }
.shd-error { color: #ff8080; font-weight: 600; }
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

  const TYPE_LABELS = {
    mentsu: '面子',
    pair: '对子',
    ryanmen: '两面',
    kanchan: '嵌张',
    penchan: '边张',
    single: '单张',
  };
  const TYPE_ORDER = ['mentsu', 'pair', 'ryanmen', 'kanchan', 'penchan', 'single'];

  function render(result, snap) {
    ensurePanel();
    panel.style.display = 'block';
    body.textContent = '';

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
        let suffix = '';
        if (b.meld) suffix = '·副露';
        if (type === 'kanchan') {
          // 嵌张补一个"缺什么"的提示
          const nums = b.tiles.map((t) => T.parse(t).num);
          const missing = nums[0] + 1;
          suffix = (suffix ? suffix + ' ' : '') + '（缺' + missing + '）';
        }
        rowDiv.appendChild(chip(b.tiles.map(T.name).join(' '), chipClass, suffix));
      }
      body.appendChild(rowDiv);
    }

    // 字牌标注
    if (result.honorTags.length) {
      const { rowDiv } = row('字牌');
      for (const t of result.honorTags) {
        rowDiv.appendChild(chip(t.name + '·' + t.tag, 'shd-chip-honor'));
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
