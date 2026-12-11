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
