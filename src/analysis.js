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
