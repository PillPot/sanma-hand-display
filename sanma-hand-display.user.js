// ==UserScript==
// @name         三麻手牌拆解浮窗
// @namespace    https://github.com/PillPot/
// @version      0.4.1
// @description  对局中按进张效率提示切牌顺序、按危险度提示防守切牌，并显示立直判断（可立/默听/弃和）、手牌拆解、字牌分类、宝牌与已成立的役。
// @author       PillPot
// @match        https://game.maj-soul.com/*
// @match        https://game.maj-soul.net/*
// @grant        none
// @noframes
// @run-at       document-start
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
// 协议层：雀魂对局网络帧 → 解码后的动作事件（纯函数，不碰浏览器环境）。
//
// 帧格式：首字节 01=服务器通知 02=客户端请求 03=服务器响应；
// 请求/响应帧后面跟 2 字节小端消息号（用来把请求和响应配对）；
// 之后是 protobuf 外层 { name=1:string, data=2:bytes }，name 是方法名。
//
// 对局动作用通知 lq.ActionPrototype 下发：{ step=1, name=2:string, data=3:bytes }，
// data 先做一次固定 XOR 解码（社区称 wtf），再按 name 对应的消息结构解析。
(function (global) {
  'use strict';

  const FRAME = { NOTIFY: 1, REQUEST: 2, RESPONSE: 3 };

  const utf8 = new TextDecoder('utf-8');

  // ---------- 基础 protobuf 读取 ----------

  function readVarint(buf, pos) {
    let value = 0;
    let mul = 1;
    for (;;) {
      if (pos >= buf.length) throw new Error('varint 越界');
      const b = buf[pos++];
      value += (b & 0x7f) * mul;
      if (!(b & 0x80)) return [value, pos];
      mul *= 128;
      if (mul > Number.MAX_SAFE_INTEGER) throw new Error('varint 过长');
    }
  }

  // 读出一层 protobuf 字段：{ 字段号: [值...] }，varint 值给 number，带长度的给 Uint8Array
  function readFields(buf) {
    const out = {};
    let pos = 0;
    while (pos < buf.length) {
      let tag;
      [tag, pos] = readVarint(buf, pos);
      const field = Math.floor(tag / 8);
      const wire = tag & 7;
      if (field === 0) throw new Error('非法字段号 0');
      if (wire === 0) {
        let v;
        [v, pos] = readVarint(buf, pos);
        push(out, field, v);
      } else if (wire === 2) {
        let len;
        [len, pos] = readVarint(buf, pos);
        if (pos + len > buf.length) throw new Error('长度越界');
        push(out, field, buf.subarray(pos, pos + len));
        pos += len;
      } else if (wire === 1) {
        pos += 8;
      } else if (wire === 5) {
        pos += 4;
      } else {
        throw new Error('不支持的 wire 类型 ' + wire);
      }
    }
    return out;
  }

  function push(map, field, v) {
    (map[field] || (map[field] = [])).push(v);
  }

  function text(bytes) {
    return utf8.decode(bytes);
  }

  function firstNum(fields, n) {
    const a = fields[n];
    return a && typeof a[0] === 'number' ? a[0] : undefined;
  }

  function firstStr(fields, n) {
    const a = fields[n];
    return a && a[0] instanceof Uint8Array ? text(a[0]) : undefined;
  }

  // 兼容两种写法：逐个 varint 或 packed 成一整段
  function numList(fields, n) {
    const out = [];
    for (const v of fields[n] || []) {
      if (typeof v === 'number') {
        out.push(v);
      } else {
        let pos = 0;
        while (pos < v.length) {
          let x;
          [x, pos] = readVarint(v, pos);
          out.push(x);
        }
      }
    }
    return out;
  }

  // ---------- 牌值列表 ----------
  // 现役协议是逐个字符串（"3m"）；老格式可能是 "1199m19p..." 的紧凑写法，都兼容。

  function splitCompact(s) {
    const out = [];
    let digits = '';
    for (const ch of s) {
      if (ch >= '0' && ch <= '9') {
        digits += ch;
      } else if ('mpsz'.indexOf(ch) >= 0) {
        for (const d of digits) out.push(d + ch);
        digits = '';
      } else {
        return null;
      }
    }
    return digits === '' && out.length > 0 ? out : null;
  }

  function tileList(values) {
    const out = [];
    for (const v of values) {
      if (!(v instanceof Uint8Array)) continue;
      const s = text(v);
      if (/^[0-9][mpsz]$/.test(s)) {
        out.push(s);
      } else if (/\s/.test(s)) {
        out.push.apply(out, s.split(/\s+/).filter(Boolean));
      } else {
        const compact = splitCompact(s);
        if (compact) out.push.apply(out, compact);
      }
    }
    return out;
  }

  function tileListOf(fields, n) {
    return tileList(fields[n] || []);
  }

  function firstTile(fields, n) {
    const list = tileListOf(fields, n);
    return list.length ? list[0] : undefined;
  }

  // ---------- 帧与外层 ----------

  function decodeWrapper(buf) {
    const f = readFields(buf);
    return {
      name: firstStr(f, 1) || '',
      data: f[2] && f[2][0] instanceof Uint8Array ? f[2][0] : new Uint8Array(0),
    };
  }

  /**
   * 解析一个 WebSocket 二进制帧。
   * 返回 null 表示帧类型不认识（忽略）；抛错表示数据本身不合法。
   */
  function parseFrame(buf) {
    if (!buf || !buf.length) throw new Error('空帧');
    const type = buf[0];
    let pos = 1;
    let id = null;
    if (type === FRAME.REQUEST || type === FRAME.RESPONSE) {
      if (buf.length < 3) throw new Error('帧长度不足');
      id = buf[1] | (buf[2] << 8);
      pos = 3;
    } else if (type !== FRAME.NOTIFY) {
      return null;
    }
    const w = decodeWrapper(buf.subarray(pos));
    return { type, id, name: w.name.replace(/^\./, ''), data: w.data };
  }

  // ---------- 动作解码 ----------

  // ActionPrototype.data 的固定异或（XOR 对称，加解密同一个函数）
  const WTF_KEYS = [0x84, 0x5e, 0x4e, 0x42, 0x39, 0xa2, 0x1f, 0x60, 0x1c];

  function wtfDecode(buf) {
    const out = new Uint8Array(buf.length);
    const base = (23 ^ buf.length) & 0xff;
    for (let i = 0; i < buf.length; i++) {
      out[i] = buf[i] ^ ((base + 5 * i + WTF_KEYS[i % 9]) & 0xff);
    }
    return out;
  }

  function decodeActionPrototype(buf) {
    const f = readFields(buf);
    return {
      step: firstNum(f, 1) || 0,
      name: firstStr(f, 2) || '',
      data: f[3] && f[3][0] instanceof Uint8Array ? f[3][0] : new Uint8Array(0),
    };
  }

  function decodeReqAuthGame(buf) {
    return { accountId: firstNum(readFields(buf), 1) };
  }

  function decodeResAuthGame(buf) {
    const f = readFields(buf);
    return { seatList: numList(f, 3) };
  }

  /**
   * 按动作名解析一份（已做过 XOR 解码的）动作数据。
   * 字段编号来自社区维护的 liqi 协议定义；解析只取需要的字段，其余字段自动跳过。
   */
  function decodeAction(name, buf) {
    const f = readFields(buf);
    switch (name) {
      case 'ActionNewRound': {
        const dorasNew = tileListOf(f, 14);
        return {
          kind: 'newRound',
          chang: firstNum(f, 1) || 0,
          ju: firstNum(f, 2) || 0,
          ben: firstNum(f, 3) || 0,
          tiles: tileListOf(f, 4),
          doras: dorasNew.length ? dorasNew : tileListOf(f, 5),
        };
      }
      case 'ActionDealTile':
        return {
          kind: 'dealTile',
          seat: firstNum(f, 1),
          tile: firstTile(f, 2),
          left: firstNum(f, 3),
          doras: tileListOf(f, 6),
        };
      case 'ActionDiscardTile':
        return {
          kind: 'discardTile',
          seat: firstNum(f, 1),
          tile: firstTile(f, 2),
          isLiqi: firstNum(f, 3) === 1,
          moqie: firstNum(f, 5) === 1,
          isWLiqi: firstNum(f, 9) === 1,
          doras: tileListOf(f, 8),
        };
      case 'ActionChiPengGang':
        return {
          kind: 'chiPengGang',
          seat: firstNum(f, 1),
          actionType: firstNum(f, 2),
          tiles: tileListOf(f, 3),
        };
      case 'ActionAnGangAddGang':
        return {
          kind: 'anGangAddGang',
          seat: firstNum(f, 1),
          actionType: firstNum(f, 2),
          tiles: tileListOf(f, 3),
          doras: tileListOf(f, 6),
        };
      case 'ActionBaBei':
        return {
          kind: 'baBei',
          seat: firstNum(f, 1),
          doras: tileListOf(f, 6),
        };
      case 'ActionHule':
      case 'ActionNoTile':
      case 'ActionLiuJu':
        return { kind: 'end' };
      default:
        return { kind: 'unknown', name };
    }
  }

  const api = {
    FRAME,
    parseFrame,
    wtfDecode,
    decodeActionPrototype,
    decodeAction,
    decodeReqAuthGame,
    decodeResAuthGame,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.SanmaProtocol = api;
})(typeof window !== 'undefined' ? window : globalThis);
// 数据层：在页面最早阶段接管 WebSocket，旁听对局消息流，维护自家手牌状态。
// 纯旁观：只读网络消息，不修改、不注入游戏数据，也不改变 send 的内容。
//
// 旧版网页客户端可以直接读页面内部对象（view.DesktopMgr），
// 新版换成了 WebGL 客户端，那些对象已经不存在，所以改走拦截网络消息这条路。
(function (global) {
  'use strict';

  const P =
    typeof window !== 'undefined' && window.SanmaProtocol
      ? window.SanmaProtocol
      : require('./20-protocol.js');
  const T =
    typeof window !== 'undefined' && window.SanmaTiles
      ? window.SanmaTiles
      : require('./tiles.js');

  const REQ_AUTH_GAME = 'lq.FastTest.authGame';

  // 红宝（0m/0p/0s）和普通五按同一种牌处理
  function tileRank(tile) {
    const m = /^(\d)([mpsz])$/.exec(String(tile || ''));
    if (!m) return null;
    return (m[1] === '0' ? '5' : m[1]) + m[2];
  }

  function createEngine() {
    const state = {
      myAccountId: null,
      seatList: null,
      mySeat: null,
      modeError: null,
      inRound: false,
      roundWind: 1,
      seatWind: null,
      hand: [],
      melds: [],
      kita: 0,
      doraIndicators: [],
      // 全场可见信息（策略层要用）：每家牌河、立直状态、可见副露、拔北数、余牌
      rivers: [[], [], [], []],
      riichi: [false, false, false, false],
      meldsBySeat: [[], [], [], []],
      kitaBySeat: [0, 0, 0, 0],
      wallLeft: null,
      lastError: null,
    };

    // 调试记录：最近若干条解码结果，出问题时可整体复制出来排查
    const entries = [];
    const seenErrors = {};
    const debugOn = () => {
      try {
        return !!(global.localStorage && global.localStorage.getItem('shd-debug'));
      } catch (e) {
        return false;
      }
    };
    const note = (obj) => {
      entries.push(obj);
      if (entries.length > 300) entries.splice(0, entries.length - 300);
      if (debugOn()) {
        try {
          console.log('[三麻手牌拆解]', obj);
        } catch (e) { /* 控制台不可用就算了 */ }
      }
    };
    const noteError = (e) => {
      const message = String((e && e.message) || e);
      state.lastError = message;
      if (!seenErrors[message]) {
        seenErrors[message] = true;
        note({ t: Date.now(), type: 'error', message });
      }
    };

    // ---------- 手牌小工具 ----------

    function removeOne(tile) {
      let i = state.hand.indexOf(tile);
      if (i < 0) {
        const rank = tileRank(tile);
        i = state.hand.findIndex((t) => tileRank(t) === rank);
      }
      if (i >= 0) return state.hand.splice(i, 1)[0];
      return null;
    }

    // 按"点数"从手牌移除 n 张（红宝和普通五算同种），优先保留红宝
    function removeRank(tile, n) {
      const rank = tileRank(tile);
      const removed = [];
      for (let k = 0; k < n; k++) {
        let idx = state.hand.findIndex((t) => tileRank(t) === rank && t[0] !== '0');
        if (idx < 0) idx = state.hand.findIndex((t) => tileRank(t) === rank);
        if (idx < 0) break;
        removed.push(state.hand.splice(idx, 1)[0]);
      }
      return removed;
    }

    function copiesInHand(tile) {
      const rank = tileRank(tile);
      return state.hand.filter((t) => tileRank(t) === rank).length;
    }

    // 宝牌指示牌可能每次全量下发，也可能只下发新增的；两种都认
    function mergeDoras(list) {
      if (!list || !list.length) return;
      const cur = state.doraIndicators;
      let prefix = list.length >= cur.length;
      for (let i = 0; prefix && i < cur.length; i++) {
        if (list[i] !== cur[i]) prefix = false;
      }
      if (prefix) {
        state.doraIndicators = list.slice();
        return;
      }
      const count = {};
      for (const t of cur) count[t] = (count[t] || 0) + 1;
      for (const t of list) {
        if (count[t] > 0) count[t] -= 1;
        else state.doraIndicators.push(t);
      }
    }

    // ---------- 动作 → 状态 ----------

    function applyAction(ev) {
      switch (ev.kind) {
        case 'newRound':
          state.hand = (ev.tiles || []).slice();
          state.melds = [];
          state.kita = 0;
          state.doraIndicators = (ev.doras || []).slice();
          state.roundWind = (ev.chang || 0) + 1;
          state.rivers = [[], [], [], []];
          state.riichi = [false, false, false, false];
          state.meldsBySeat = [[], [], [], []];
          state.kitaBySeat = [0, 0, 0, 0];
          state.wallLeft = null;
          if (state.mySeat !== null) {
            state.seatWind = ((state.mySeat - (ev.ju || 0) + 3) % 3) + 1;
          }
          state.inRound = true;
          break;

        case 'dealTile':
          mergeDoras(ev.doras);
          if (typeof ev.left === 'number') state.wallLeft = ev.left;
          if (ev.tile && ev.seat === state.mySeat) state.hand.push(ev.tile);
          break;

        case 'discardTile':
          mergeDoras(ev.doras);
          if (ev.tile && typeof ev.seat === 'number' && state.rivers[ev.seat]) {
            state.rivers[ev.seat].push(ev.tile);
          }
          if ((ev.isLiqi || ev.isWLiqi) && typeof ev.seat === 'number') {
            state.riichi[ev.seat] = true;
          }
          if (ev.tile && ev.seat === state.mySeat) removeOne(ev.tile);
          break;

        case 'chiPengGang':
          // actionType：0=吃（三麻没有） 1=碰 2=大明杠
          if (typeof ev.seat === 'number' && ev.tiles && ev.tiles.length) {
            if (ev.seat === state.mySeat) {
              if (ev.actionType === 1) {
                removeRank(ev.tiles[0], 2);
                state.melds.push(ev.tiles.slice());
              } else if (ev.actionType === 2) {
                removeRank(ev.tiles[0], 3);
                state.melds.push(ev.tiles.slice());
              }
            } else if (state.meldsBySeat[ev.seat]) {
              // 别家的碰/大明杠是明牌，记下来给策略层算安全牌
              state.meldsBySeat[ev.seat].push(ev.tiles.slice());
            }
          }
          break;

        case 'anGangAddGang': {
          // 暗杠 in 手里有 4 张；加杠 in 手里有 1 张、场上已有碰。
          // 不依赖 type 字段的取值（各家资料对 2/3 的解释不一致），按手牌张数判断。
          mergeDoras(ev.doras);
          if (typeof ev.seat !== 'number' || !ev.tiles || !ev.tiles.length) break;
          const tile = ev.tiles[0];
          if (ev.seat === state.mySeat) {
            if (copiesInHand(tile) >= 4) {
              const removed = removeRank(tile, 4);
              state.melds.push(removed.length === 4 ? removed : [tile, tile, tile, tile]);
            } else {
              removeRank(tile, 1);
              const rank = tileRank(tile);
              const meld = state.melds.find((g) => tileRank(g[0]) === rank);
              if (meld) meld.push(tile);
              else state.melds.push([tile, tile, tile, tile]);
            }
          } else if (state.meldsBySeat[ev.seat]) {
            // 别家：type 2 按社区资料是加杠（明牌一张），type 3 是暗杠（看不见，不记）
            if (ev.actionType === 2) {
              const rank = tileRank(tile);
              const meld = state.meldsBySeat[ev.seat].find((g) => tileRank(g[0]) === rank);
              if (meld) meld.push(tile);
            }
          }
          break;
        }

        case 'baBei':
          mergeDoras(ev.doras);
          if (typeof ev.seat !== 'number') break;
          state.kitaBySeat[ev.seat] += 1;
          if (ev.seat === state.mySeat) removeRank('4z', 1);
          break;

        case 'end':
          state.inRound = false;
          break;

        default:
          break;
      }
    }

    // 动作数据的 XOR 是固定算法，但如果哪天雀魂改了，这里做一层兜底：
    // 解出来的结果不合理时，再试一次不做 XOR 的。
    function decodeActionSafe(name, data) {
      const attempts = [P.wtfDecode(data), data];
      let lastErr = null;
      for (const bytes of attempts) {
        try {
          const ev = P.decodeAction(name, bytes);
          if (saneAction(name, ev)) return ev;
        } catch (e) {
          lastErr = e;
        }
      }
      throw lastErr || new Error('动作解码结果异常：' + name);
    }

    function saneAction(name, ev) {
      // 不认识的动作（如 ActionMJStart）直接放行，不当作错误
      if (ev.kind === 'unknown') return true;
      if (name === 'ActionNewRound') return ev.tiles.length >= 13;
      if (name === 'ActionDealTile') {
        // 别家摸的牌服务器不告诉客户端（防止偷看），所以 tile 允许缺失
        return (
          typeof ev.seat === 'number' &&
          (ev.tile === undefined || /^[0-9][mpsz]$/.test(ev.tile))
        );
      }
      if (name === 'ActionDiscardTile') {
        return /^[0-9][mpsz]$/.test(String(ev.tile || ''));
      }
      if (name === 'ActionChiPengGang' || name === 'ActionAnGangAddGang') {
        return ev.tiles.length > 0;
      }
      return true;
    }

    // ---------- 网络帧入口 ----------

    function onFrame(buf, conn) {
      let msg;
      try {
        msg = P.parseFrame(buf);
      } catch (e) {
        noteError(e);
        return;
      }
      if (!msg) return;

      if (msg.type === P.FRAME.REQUEST) {
        if (!conn.pending) conn.pending = new Map();
        conn.pending.set(msg.id, msg.name);
        if (msg.name === REQ_AUTH_GAME) {
          try {
            const req = P.decodeReqAuthGame(msg.data);
            if (typeof req.accountId === 'number') state.myAccountId = req.accountId;
          } catch (e) {
            noteError(e);
          }
        }
        return;
      }

      if (msg.type === P.FRAME.RESPONSE) {
        const reqName = (conn.pending && conn.pending.get(msg.id)) || msg.name;
        if (conn.pending) conn.pending.delete(msg.id);
        if (reqName === REQ_AUTH_GAME) {
          try {
            const res = P.decodeResAuthGame(msg.data);
            state.seatList = res.seatList;
            if (!res.seatList.length) {
              // 还没配对好，下一局再来
            } else if (res.seatList.length !== 3) {
              state.modeError = '当前不是三麻对局，本工具只支持三麻';
            } else {
              state.modeError = null;
              if (state.myAccountId !== null) {
                const seat = res.seatList.indexOf(state.myAccountId);
                state.mySeat = seat >= 0 ? seat : null;
              }
            }
          } catch (e) {
            noteError(e);
          }
        }
        return;
      }

      // 通知
      if (msg.name === 'lq.ActionPrototype') {
        let proto;
        try {
          proto = P.decodeActionPrototype(msg.data);
        } catch (e) {
          noteError(e);
          return;
        }
        const ev = (() => {
          try {
            return decodeActionSafe(proto.name, proto.data);
          } catch (e) {
            noteError(e);
            return null;
          }
        })();
        if (!ev) return;
        note({
          t: Date.now(),
          type: 'action',
          name: proto.name,
          kind: ev.kind,
          seat: ev.seat,
          tile: ev.tile,
          tiles: ev.tiles && ev.tiles.length > 20 ? ev.tiles.length : ev.tiles,
          hand: state.hand.length,
        });
        applyAction(ev);
        return;
      }

      if (msg.name === 'lq.NotifyGameEnd' || msg.name === 'lq.NotifyGameFinishReward' || msg.name === 'lq.NotifyGameTerminate') {
        state.inRound = false;
        return;
      }

      if (msg.name) {
        note({ t: Date.now(), type: 'notify', name: msg.name });
      }
    }

    // ---------- 对外：一帧状态 ----------

    function snapshot() {
      if (state.modeError) return { error: state.modeError };
      if (!state.inRound) return null;
      if (!state.seatList || state.mySeat === null || state.seatWind === null) {
        return { error: '还没拿到座位信息：刷新页面后重开一局试试' };
      }
      if (state.hand.length === 0 && state.melds.length === 0) return null;

      for (const t of state.hand) {
        let ok = true;
        try {
          ok = T.isValidSanma(t);
        } catch (e) {
          return { error: '无法识别的牌值：' + t };
        }
        if (!ok) return { error: '读到手牌外数据：' + t };
      }

      const mySeat = state.mySeat;
      const meldsBySeat = state.meldsBySeat.map((g) => g.map((m) => m.slice()));
      if (mySeat !== null) meldsBySeat[mySeat] = state.melds.map((g) => g.slice());

      return {
        hand: state.hand.slice(),
        melds: state.melds.map((g) => g.slice()),
        kita: mySeat !== null ? state.kitaBySeat[mySeat] : 0,
        doraIndicators: state.doraIndicators.slice(),
        roundWind: state.roundWind,
        seatWind: state.seatWind,
        // 下面这些给策略层用
        mySeat,
        rivers: state.rivers.map((r) => r.slice()),
        riichi: state.riichi.slice(),
        meldsBySeat,
        kitaBySeat: state.kitaBySeat.slice(),
        wallLeft: state.wallLeft,
      };
    }

    return { onFrame, snapshot, entries, state };
  }

  // ---------- 浏览器：接管 WebSocket ----------

  const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';
  const singleton = isBrowser ? createEngine() : null;

  function installHook() {
    const NativeWS = global.WebSocket;
    if (!NativeWS || NativeWS.__shdWrapped) return;

    function consume(data, conn) {
      try {
        let bytes = null;
        if (data instanceof ArrayBuffer) {
          bytes = new Uint8Array(data);
        } else if (ArrayBuffer.isView(data)) {
          bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        } else if (typeof Blob !== 'undefined' && data instanceof Blob) {
          data.arrayBuffer().then((b) => {
            try {
              singleton.onFrame(new Uint8Array(b), conn);
            } catch (e) { /* 旁观失败不影响游戏 */ }
          });
          return;
        }
        if (bytes) singleton.onFrame(bytes, conn);
      } catch (e) {
        // 旁观失败永远不影响游戏本身
      }
    }

    function WrappedWebSocket(url, protocols) {
      const ws = protocols !== undefined ? new NativeWS(url, protocols) : new NativeWS(url);
      try {
        ws.binaryType = 'arraybuffer';
      } catch (e) { /* 个别环境不让改就算了 */ }
      const conn = { pending: new Map() };
      try {
        ws.addEventListener('message', (ev) => consume(ev.data, conn));
        const origSend = ws.send;
        ws.send = function (data) {
          consume(data, conn);
          return origSend.call(this, data);
        };
      } catch (e) { /* 接管失败也照常返回连接 */ }
      return ws;
    }

    WrappedWebSocket.prototype = NativeWS.prototype;
    try {
      Object.setPrototypeOf(WrappedWebSocket, NativeWS);
    } catch (e) { /* 老浏览器兜底 */ }
    for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) {
      try {
        WrappedWebSocket[k] = NativeWS[k];
      } catch (e) { /* 忽略 */ }
    }
    WrappedWebSocket.__shdWrapped = true;
    global.WebSocket = WrappedWebSocket;
  }

  if (isBrowser) {
    installHook();
    global.SanmaData = { snapshot: () => singleton.snapshot() };
    global.__SHD_LOG = singleton.entries;
  } else {
    if (typeof module !== 'undefined' && module.exports) module.exports = { createEngine };
  }
})(typeof window !== 'undefined' ? window : globalThis);
// 策略层：效率优先 + 危险度防守（纯逻辑，不依赖浏览器）。
//
// 组牌：先保证向听数最小，再比"进张"（之后还能摸到多少张有用的牌），
//       平手时按价值/习惯排序（客风、幺九、嵌边、其他；宝牌和北尽量留）。
// 防守：先算谁有威胁（立直、终盘、两家以上副露），再给每张手牌打危险度：
//       立直者现物 → 字牌（后期一直没露面才危险）→ 一/九（三麻只有1万9万）→ 筋 → 其他。
// 押引：对手立直时，只有"听牌且有役/宝"才继续打；终盘手里还很远就弃和。
(function (global) {
  'use strict';

  const T =
    typeof window !== 'undefined' && window.SanmaTiles
      ? window.SanmaTiles
      : require('./tiles.js');

  const CIRCLED = [];
  for (let i = 0; i < 20; i++) CIRCLED.push(String.fromCharCode(0x2460 + i));

  const MAX_RANKS = 6; // 最多给 6 张牌标序号
  const LATE_TURN = 8; // 自己打过 8 张算终盘
  const LATE_WALL = 24; // 牌山剩 24 张也算终盘

  function tileOfIdx(i) {
    if (i >= 27) return (i - 26) + 'z';
    return (i % 9 + 1) + 'mps'[(i / 9) | 0];
  }

  // 红宝并入普通五
  function rankKey(tile) {
    const m = /^(\d)([mpsz])$/.exec(String(tile || ''));
    if (!m) return null;
    return (m[1] === '0' ? '5' : m[1]) + m[2];
  }

  // 三麻没有 2 万-8 万
  function sanmaIdxOk(i) {
    return !(i >= 1 && i <= 7);
  }

  function doraIndexOf(indIdx) {
    if (indIdx >= 27) return 27 + ((indIdx - 27 + 1) % 7);
    const base = indIdx - (indIdx % 9);
    return base + ((indIdx % 9) + 1) % 9;
  }

  // ---------- 向听（带缓存） ----------

  const shantenCache = new Map();

  // 标准型向听数：-1=和牌，0=听牌
  function shanten(counts, meldCount) {
    const cacheKey = meldCount + ':' + counts.join('');
    const cached = shantenCache.get(cacheKey);
    if (cached !== undefined) return cached;

    let best = 8;
    const c = counts.slice();

    function consider(sets, taatsu, head) {
      const m = sets + meldCount;
      let t = taatsu;
      if (m + t > 4) t = 4 - m;
      if (t < 0) t = 0;
      const s = 8 - 2 * m - t - (head ? 1 : 0);
      if (s < best) best = s;
    }

    function dfs(i, sets, taatsu, head) {
      if (i >= 34) {
        consider(sets, taatsu, head);
        return;
      }
      if (c[i] === 0) {
        dfs(i + 1, sets, taatsu, head);
        return;
      }
      if (c[i] >= 3) {
        c[i] -= 3;
        dfs(i, sets + 1, taatsu, head);
        c[i] += 3;
      }
      if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
        c[i]--;
        c[i + 1]--;
        c[i + 2]--;
        dfs(i, sets + 1, taatsu, head);
        c[i]++;
        c[i + 1]++;
        c[i + 2]++;
      }
      if (c[i] >= 2) {
        c[i] -= 2;
        dfs(i, sets, taatsu + 1, head);
        if (!head) dfs(i, sets, taatsu, true);
        c[i] += 2;
      }
      if (i < 27 && i % 9 <= 7 && c[i + 1] > 0) {
        c[i]--;
        c[i + 1]--;
        dfs(i, sets, taatsu + 1, head);
        c[i]++;
        c[i + 1]++;
      }
      if (i < 27 && i % 9 <= 6 && c[i + 2] > 0) {
        c[i]--;
        c[i + 2]--;
        dfs(i, sets, taatsu + 1, head);
        c[i]++;
        c[i + 2]++;
      }
      c[i]--;
      dfs(i, sets, taatsu, head);
      c[i]++;
    }

    dfs(0, 0, 0, false);

    if (shantenCache.size > 30000) shantenCache.clear();
    shantenCache.set(cacheKey, best);
    return best;
  }

  // 13 张手牌听哪些牌
  function waits(counts13, meldCount) {
    const c = counts13.slice();
    const out = [];
    for (let i = 0; i < 34; i++) {
      if (!sanmaIdxOk(i) || c[i] >= 4) continue;
      c[i]++;
      if (shanten(c, meldCount) < 0) out.push(tileOfIdx(i));
      c[i]--;
    }
    return out;
  }

  function tenpaiInfo(counts, meldCount, total) {
    const c = counts.slice();
    if (total % 3 === 2) {
      let best = null;
      for (let i = 0; i < 34; i++) {
        if (!c[i]) continue;
        c[i]--;
        if (shanten(c, meldCount) === 0) {
          const w = waits(c, meldCount);
          if (!best || w.length > best.waits.length) best = { idx: i, waits: w };
        }
        c[i]++;
      }
      return best;
    }
    if (total % 3 === 1) {
      if (shanten(c, meldCount) === 0) return { idx: -1, waits: waits(c, meldCount) };
      return null;
    }
    return null;
  }

  function shantenText(n) {
    if (n < 0) return '和牌';
    if (n === 0) return '听牌';
    if (n === 1) return '一向听';
    if (n === 2) return '两向听';
    return n + '向听';
  }

  // ---------- 公共信息 ----------

  function visibleCounts(snap) {
    const v = new Array(34).fill(0);
    for (const r of snap.rivers || []) for (const t of r || []) v[T.index(t)]++;
    for (const ms of snap.meldsBySeat || []) {
      for (const meld of ms || []) for (const t of meld) v[T.index(t)]++;
    }
    for (const t of snap.doraIndicators || []) v[T.index(t)]++;
    const kita = snap.kitaBySeat || [];
    v[T.index('4z')] += kita.reduce((a, b) => a + (b || 0), 0);
    return v;
  }

  function doraIdxSet(snap) {
    const set = new Set();
    for (const ind of snap.doraIndicators || []) set.add(doraIndexOf(T.index(ind)));
    return set;
  }

  function myTurn(snap) {
    const mySeat = typeof snap.mySeat === 'number' ? snap.mySeat : -1;
    const rivers = snap.rivers || [];
    return mySeat >= 0 && rivers[mySeat] ? rivers[mySeat].length : 0;
  }

  function blockOf(blocks, idx) {
    for (const b of blocks) {
      if (b.meld) continue;
      if (b.tiles.some((t) => T.index(t) === idx)) return b;
    }
    return null;
  }

  // ---------- 1) 组牌：进张 + 切牌习惯 ----------

  // 进张：切完之后还能摸到多少张让向听数变好的牌
  function effectiveTotal(counts13, meldCount, visible) {
    const s0 = shanten(counts13, meldCount);
    const c = counts13.slice();
    let total = 0;
    for (let i = 0; i < 34; i++) {
      if (!sanmaIdxOk(i)) continue;
      const remain = 4 - (visible[i] || 0) - c[i];
      if (remain <= 0) continue;
      c[i]++;
      if (shanten(c, meldCount) < s0) total += remain;
      c[i]--;
    }
    return total;
  }

  // 平手时切哪张更符合习惯：数字越小越优先切
  function cutPriority(snap, result, idx, turn) {
    const blocks = result.blocks || [];
    const tile = tileOfIdx(idx);
    const roundWind = snap.roundWind || 1;
    const seatWind = snap.seatWind || 1;

    let groups = 0;
    for (const b of blocks) {
      if (b.type === 'mentsu' || b.type === 'pair' || b.type === 'ryanmen' ||
          b.type === 'kanchan' || b.type === 'penchan') groups++;
    }

    let value = 0;
    if (doraIdxSet(snap).has(idx)) value += 4;
    if (String(tile)[0] === '0') value += 4; // 红宝
    if (idx === 30) value += 6; // 北：留着拔北

    const b = blockOf(blocks, idx);
    if (b && (b.type === 'mentsu' || b.type === 'pair' || b.type === 'ryanmen')) return 8 + value;
    if (b && (b.type === 'kanchan' || b.type === 'penchan')) return (groups >= 5 ? 4 : 7) + value;

    if (idx >= 27) {
      const num = idx - 26; // 1东 2南 3西 4北 5白 6发 7中
      if (num === 4) return 9 + value;
      if (num >= 5) return (turn < 2 ? 6 : 2) + value; // 白发中单张：前两巡先留
      if (num !== roundWind && num !== seatWind) return 1 + value; // 客风
      return 5 + value;
    }
    if (idx === 0 || idx === 8) return 3 + value; // 1万 / 9万
    return 5 + value; // 其他孤张
  }

  function discardPlan(snap, result) {
    const hand = snap.hand || [];
    const counts = T.toCounts(hand);
    const meldCount = (snap.melds || []).length;
    const turn = myTurn(snap);

    if (hand.length % 3 !== 2) {
      return {
        items: [], holds: {}, canDiscard: false,
        bestShanten: hand.length ? shanten(counts, meldCount) : 8,
      };
    }

    const visible = visibleCounts(snap);

    // 先找出所有"向听数最小"的切法
    let minS = 99;
    const evals = [];
    for (let i = 0; i < 34; i++) {
      if (!counts[i]) continue;
      counts[i]--;
      const s = shanten(counts, meldCount);
      counts[i]++;
      evals.push({ i, s });
      if (s < minS) minS = s;
    }

    const items = [];
    for (const e of evals) {
      if (e.s !== minS) continue;
      counts[e.i]--;
      const uke = effectiveTotal(counts, meldCount, visible);
      counts[e.i]++;
      items.push({
        idx: e.i,
        tile: tileOfIdx(e.i),
        key: rankKey(tileOfIdx(e.i)),
        ukeire: uke,
        cut: cutPriority(snap, result, e.i, turn),
      });
    }

    items.sort((a, b) => b.ukeire - a.ukeire || a.cut - b.cut || a.idx - b.idx);
    const shown = items.slice(0, MAX_RANKS);
    for (let i = 0; i < shown.length; i++) shown[i].rank = i + 1;

    // 白发中单张：前两巡先留（只在字牌行提示）
    const holds = {};
    for (let i = 31; i <= 33; i++) {
      if (counts[i] === 1 && turn < 2) holds[tileOfIdx(i)] = true;
    }

    return { items: shown, holds, canDiscard: true, bestShanten: minS };
  }

  // ---------- 2) 威胁与危险度 ----------

  function threatPlan(snap) {
    const mySeat = typeof snap.mySeat === 'number' ? snap.mySeat : -1;
    const opps = [];
    for (let s = 0; s < 3; s++) if (s !== mySeat) opps.push(s);

    const riichi = snap.riichi || [];
    const riichiSeats = opps.filter((s) => riichi[s]);
    const turn = myTurn(snap);
    const wallLeft = typeof snap.wallLeft === 'number' ? snap.wallLeft : null;
    const late = turn >= LATE_TURN || (wallLeft !== null && wallLeft <= LATE_WALL);
    const heavyMeld = opps.filter(
      (s) => ((snap.meldsBySeat && snap.meldsBySeat[s]) || []).length >= 2 && turn >= 5
    );
    const suspicious = late || heavyMeld.length > 0;

    const threats = [];
    for (const s of riichiSeats) threats.push(s);
    if (suspicious) for (const s of opps) if (threats.indexOf(s) < 0) threats.push(s);

    const label = (s) => ((s - mySeat + 3) % 3 === 1 ? '下家' : '上家');
    const parts = [];
    if (riichiSeats.length) parts.push(riichiSeats.map(label).join('、') + '立直');
    else if (suspicious) parts.push(heavyMeld.length ? '警戒（他家副露）' : '终盘警戒');
    if (late && wallLeft !== null) parts.push('余' + wallLeft + '枚');

    return {
      opps, riichiSeats, threats, suspicious, late, wallLeft, turn,
      text: parts.join(' · '),
    };
  }

  // 一张牌对某个威胁家的危险度：0 最安全，数字越大越危险
  function safetyRank(idx, threat, ctx) {
    let worst = -1;
    const outside = Math.max(0, 4 - ctx.visible[idx] - ctx.myCount[idx]);
    const isDeadType = idx >= 27 || idx === 0 || idx === 8; // 字牌和三麻的1万/9万组不了顺子

    for (const s of threat.threats) {
      let r;
      if (inRiver(ctx.rivers, s, idx)) {
        r = 0; // 这家打过：他不可能荣和这张
      } else if (outside === 0) {
        r = 0; // 四张全见光，谁都不可能拿这张荣和
      } else if (idx >= 27) {
        if (outside <= 1) r = 1; // 字牌只差一张没露面
        else if (outside === 2) r = 3;
        else r = ctx.late ? 7 : 3; // 后期还一直没露面的字最危险
      } else if (isDeadType) {
        r = 4; // 1万 / 9万
      } else if (threat.riichiSeats.indexOf(s) >= 0 && sujiAgainst(ctx.rivers, s, idx)) {
        r = 5; // 筋（只对立直才有意义）
      } else {
        r = 6; // 其他
      }
      if (r > worst) worst = r;
    }
    return worst === -1 ? 0 : worst;
  }

  function inRiver(rivers, seat, idx) {
    const r = rivers[seat] || [];
    return r.some((t) => T.index(t) === idx);
  }

  function sujiAgainst(rivers, seat, idx) {
    if (idx >= 27) return false;
    const num = idx % 9 + 1;
    const suit = (idx / 9) | 0;
    for (const t of rivers[seat] || []) {
      const ti = T.index(t);
      if (ti < 27 && ((ti / 9) | 0) === suit && Math.abs((ti % 9 + 1) - num) === 3) return true;
    }
    return false;
  }

  function defensePlan(snap, threat) {
    const mySeat = typeof snap.mySeat === 'number' ? snap.mySeat : -1;
    if (mySeat >= 0 && (snap.riichi || [])[mySeat]) {
      return { active: false, items: [], dangerKeys: [], dangerItems: [], note: '已立直，只能摸切' };
    }
    if (!threat.threats.length) {
      return { active: false, items: [], dangerKeys: [], dangerItems: [] };
    }

    const hand = snap.hand || [];
    const myCount = T.toCounts(hand);
    const visible = visibleCounts(snap);
    const ctx = {
      visible, myCount,
      rivers: snap.rivers || [],
      late: threat.late,
    };

    const items = [];
    for (let idx = 0; idx < 34; idx++) {
      if (!myCount[idx]) continue;
      const r = safetyRank(idx, threat, ctx);
      items.push({
        idx,
        tile: tileOfIdx(idx),
        key: rankKey(tileOfIdx(idx)),
        safety: r,
        danger: r >= 6,
      });
    }

    items.sort((a, b) => a.safety - b.safety || a.idx - b.idx);
    for (let i = 0; i < items.length; i++) items[i].rank = i + 1;

    const dangerKeys = [];
    const dangerItems = [];
    for (const it of items) {
      if (it.danger) {
        dangerKeys.push(it.key);
        dangerItems.push(it.tile);
      }
    }

    return {
      active: true,
      items,
      dangerKeys,
      dangerItems,
      text: items.map((it) => T.name(it.tile)).join(' → '),
    };
  }

  // ---------- 3) 立直 / 押引 ----------

  function riichiState({ snap, counts, meldCount, hand, tenpai, power, bestShanten, threat }) {
    const mySeat = typeof snap.mySeat === 'number' ? snap.mySeat : -1;
    if (mySeat >= 0 && (snap.riichi || [])[mySeat]) {
      return { state: 'declared', text: '已立直' };
    }

    if (threat.riichiSeats.length) {
      if (tenpai && power) return { state: 'damaten', text: '默听（有役/宝·有人立直）' };
      return {
        state: 'fold',
        text: '弃和（有人立直·' + (power ? '还没听牌' : '无役无宝') + '）',
      };
    }

    if (threat.suspicious && bestShanten >= 2) {
      return { state: 'fold', text: '弃和（终盘·' + shantenText(bestShanten) + '）' };
    }

    const tp = tenpaiInfo(counts, meldCount, hand.length);
    if (tp) {
      const wt = tp.waits.map((t) => T.name(t)).slice(0, 4).join('/') || '—';
      if (tp.idx >= 0) {
        const d = tileOfIdx(tp.idx);
        return {
          state: 'ready',
          text: '可立直（切' + T.name(d) + '，听' + wt + '）',
          discardKey: rankKey(d),
        };
      }
      return { state: 'tenpai', text: '听牌（等' + wt + '）' };
    }
    return { state: 'build', text: '未听牌（' + shantenText(bestShanten) + '）' };
  }

  // ---------- 汇总 ----------

  function evaluate(snap, result) {
    snap = snap || {};
    result = result || { blocks: [], yaku: [], dora: { total: 0 } };

    const hand = snap.hand || [];
    const counts = T.toCounts(hand);
    const meldCount = (snap.melds || []).length;

    const plan = discardPlan(snap, result);
    const threat = threatPlan(snap);
    const defense = defensePlan(snap, threat);

    const bestShanten = plan.bestShanten;
    const tenpai = bestShanten === 0;
    const hasYaku = (result.yaku || []).length > 0;
    const doraTotal = result.dora ? result.dora.total : 0;
    const power = hasYaku || doraTotal >= 1;

    const mySeat = typeof snap.mySeat === 'number' ? snap.mySeat : -1;
    const iAmRiichi = mySeat >= 0 && (snap.riichi || [])[mySeat];

    // 押引：对手立直时只有"听牌且有役/宝"才继续打；终盘手里还远就弃和
    let fold = false;
    if (!iAmRiichi) {
      if (threat.riichiSeats.length) fold = !(tenpai && power);
      else if (threat.suspicious) fold = bestShanten >= 2;
    }

    const useDefense = fold && defense.active;
    const items = useDefense ? defense.items : plan.items;

    const ranks = {};
    for (const it of items) ranks[it.key] = it.rank;
    const danger = {};
    if (defense.active) for (const k of defense.dangerKeys) danger[k] = true;

    const orderText = items
      .filter((it) => it.rank)
      .map((it) => {
        const extra = !useDefense && it.ukeire ? '[' + it.ukeire + ']' : '';
        return CIRCLED[it.rank - 1] + T.name(it.tile) + extra;
      })
      .join(' → ');

    const riichiInfo = riichiState({
      snap, counts, meldCount, hand, tenpai, power, bestShanten, threat,
    });

    return {
      mode: useDefense ? 'defense' : 'normal',
      fold,
      items,
      ranks,
      danger,
      holds: plan.holds,
      orderText,
      riichi: riichiInfo,
      threat: { text: threat.text, suspicious: threat.suspicious },
      defense: {
        active: defense.active,
        text: defense.active ? defense.text : '',
        dangerText: defense.active && defense.dangerItems.length
          ? '危险：' + defense.dangerItems.map((t) => T.name(t)).join('、')
          : '',
        note: defense.note || '',
      },
      turn: threat.turn,
      wallLeft: threat.wallLeft,
    };
  }

  const api = { evaluate, shanten, waits, rankKey, CIRCLED };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.SanmaStrategy = api;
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
