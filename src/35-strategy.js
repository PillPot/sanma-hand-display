// 策略层：按你的打牌策略，把数据层的 snapshot 翻译成浮窗提示（纯逻辑，不依赖浏览器）。
//
// 规则：
// 1) 组切牌优先级：客风 → 白发中单张（最多留 2 巡）→ 一/九单张 → 拆嵌/边（5 组搭子才开始拆）→ 其他
// 2) 立直：没人立直时，听牌就可以立（无役也立）；有人先立直后，无役无宝弃和，有役/宝默听
// 3) 防点炮切牌：立直者牌河（现物）→ 字牌（后期迟迟不露面的字要小心）→ 一/九 → 筋 → 其他
(function (global) {
  'use strict';

  const T =
    typeof window !== 'undefined' && window.SanmaTiles
      ? window.SanmaTiles
      : require('./tiles.js');

  const CIRCLED = [];
  for (let i = 0; i < 20; i++) CIRCLED.push(String.fromCharCode(0x2460 + i));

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

  // 标准型向听数：-1=和牌，0=听牌
  function shanten(counts, meldCount) {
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
      // 刻子
      if (c[i] >= 3) {
        c[i] -= 3;
        dfs(i, sets + 1, taatsu, head);
        c[i] += 3;
      }
      // 顺子
      if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
        c[i]--;
        c[i + 1]--;
        c[i + 2]--;
        dfs(i, sets + 1, taatsu, head);
        c[i]++;
        c[i + 1]++;
        c[i + 2]++;
      }
      // 对子：可当搭子，也可当雀头
      if (c[i] >= 2) {
        c[i] -= 2;
        dfs(i, sets, taatsu + 1, head);
        if (!head) dfs(i, sets, taatsu, true);
        c[i] += 2;
      }
      // 两面 / 边张
      if (i < 27 && i % 9 <= 7 && c[i + 1] > 0) {
        c[i]--;
        c[i + 1]--;
        dfs(i, sets, taatsu + 1, head);
        c[i]++;
        c[i + 1]++;
      }
      // 嵌张
      if (i < 27 && i % 9 <= 6 && c[i + 2] > 0) {
        c[i]--;
        c[i + 2]--;
        dfs(i, sets, taatsu + 1, head);
        c[i]++;
        c[i + 2]++;
      }
      // 跳过一张
      c[i]--;
      dfs(i, sets, taatsu, head);
      c[i]++;
    }

    dfs(0, 0, 0, false);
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

  // 当前手牌能否通过切一张进入听牌
  function tenpaiInfo(counts, meldCount, total) {
    const c = counts.slice();
    if (total % 3 === 2) {
      // 14 张（刚摸牌）：试切每一张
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
      // 13 张（自己回合已结束）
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

  // ---------- 1) 组切牌优先级 ----------

  function discardPlan(snap, result) {
    const hand = snap.hand || [];
    const counts = T.toCounts(hand);
    const blocks = result.blocks || [];
    const roundWind = snap.roundWind || 1;
    const seatWind = snap.seatWind || 1;
    const mySeat = typeof snap.mySeat === 'number' ? snap.mySeat : -1;
    const turn = mySeat >= 0 && snap.rivers && snap.rivers[mySeat]
      ? snap.rivers[mySeat].length
      : 0;
    const holds = {};

    let groups = 0;
    for (const b of blocks) {
      if (b.type === 'mentsu' || b.type === 'pair' || b.type === 'ryanmen' ||
          b.type === 'kanchan' || b.type === 'penchan') groups++;
    }
    const canBreakWeak = groups >= 5;

    function blockOf(idx) {
      for (const b of blocks) {
        if (b.meld) continue;
        if (b.tiles.some((t) => T.index(t) === idx)) return b;
      }
      return null;
    }

    const items = [];
    for (let idx = 0; idx < 34; idx++) {
      if (!counts[idx]) continue;
      const b = blockOf(idx);
      const tile = tileOfIdx(idx);
      const key = rankKey(tile);
      let tier;

      const weakBlock = !!b && (b.type === 'kanchan' || b.type === 'penchan');
      if (b && (b.type === 'mentsu' || b.type === 'pair' || b.type === 'ryanmen')) continue; // 成型/两面：留
      if (weakBlock && !canBreakWeak) continue; // 搭子不够多：先不拆嵌/边

      if (idx >= 27) {
        const num = idx - 26; // 1东 2南 3西 4北 5白 6发 7中
        if (num === 4) continue; // 北：留着拔北
        if (num >= 5) {
          // 白发中单张最多留 2 巡：前两巡先不切，之后进入第二优先级
          if (turn < 2) {
            holds[key] = true;
            tier = 6; // 先留，实在没别的才切
          } else {
            tier = 2;
          }
        } else if (num !== roundWind && num !== seatWind) {
          tier = 1; // 客风
        } else {
          tier = 5; // 场风/自风单张，优先度放最后
        }
      } else if (weakBlock) {
        tier = 4; // 拆嵌张/边张
      } else if (idx === 0 || idx === 8) {
        tier = 3; // 一/九单张：只算 1万、9万
      } else {
        tier = 5; // 其他
      }

      items.push({ idx, tile, key, tier });
    }

    items.sort((a, b) => a.tier - b.tier || a.idx - b.idx);
    for (let i = 0; i < items.length; i++) items[i].rank = i + 1;
    return { items, holds };
  }

  // ---------- 3) 防点炮切牌 ----------

  function defensePlan(snap) {
    const mySeat = typeof snap.mySeat === 'number' ? snap.mySeat : -1;
    const riichi = snap.riichi || [];
    const riichiSeats = [];
    for (let i = 0; i < riichi.length; i++) {
      if (riichi[i] && i !== mySeat) riichiSeats.push(i);
    }
    if (!riichiSeats.length) {
      return { active: false, items: [], dangerKeys: [], dangerItems: [] };
    }
    if (mySeat >= 0 && riichi[mySeat]) {
      return { active: false, items: [], dangerKeys: [], dangerItems: [], note: '已立直，只能摸切' };
    }

    const hand = snap.hand || [];
    const rivers = snap.rivers || [];
    const meldsBySeat = snap.meldsBySeat || [];
    const kitaBySeat = snap.kitaBySeat || [];
    const myCount = T.toCounts(hand);
    const turn = mySeat >= 0 && rivers[mySeat] ? rivers[mySeat].length : 0;

    // 已知可见张数（决定字牌还有几张没露面）
    const visible = new Array(34).fill(0);
    for (const r of rivers) for (const t of r || []) visible[T.index(t)]++;
    for (const ms of meldsBySeat) for (const meld of ms || []) for (const t of meld) visible[T.index(t)]++;
    for (const t of snap.doraIndicators || []) visible[T.index(t)]++;
    const kitaTotal = kitaBySeat.reduce((a, b) => a + (b || 0), 0);
    visible[T.index('4z')] += kitaTotal;

    function inRiver(seat, idx) {
      const r = rivers[seat] || [];
      return r.some((t) => T.index(t) === idx);
    }
    function genbutsuAll(idx) {
      return riichiSeats.every((s) => inRiver(s, idx));
    }
    function genbutsuSome(idx) {
      return riichiSeats.some((s) => inRiver(s, idx));
    }
    function sujiAgainst(idx) {
      if (idx >= 27) return false;
      const num = idx % 9 + 1;
      const suit = (idx / 9) | 0;
      for (const s of riichiSeats) {
        for (const t of rivers[s] || []) {
          const ti = T.index(t);
          if (ti < 27 && ((ti / 9) | 0) === suit && Math.abs((ti % 9 + 1) - num) === 3) {
            return true;
          }
        }
      }
      return false;
    }

    const items = [];
    const dangerKeys = [];
    const dangerItems = [];
    for (let idx = 0; idx < 34; idx++) {
      if (!myCount[idx]) continue;
      const tile = tileOfIdx(idx);
      const key = rankKey(tile);
      let tier;
      let danger = false;

      if (genbutsuAll(idx)) {
        tier = 1; // 现物
      } else if (genbutsuSome(idx)) {
        tier = 2; // 只对部分立直者是现物
      } else if (idx >= 27) {
        const unseenOutside = Math.max(0, 4 - visible[idx] - myCount[idx]);
        if (unseenOutside >= 3 && turn >= 6) {
          tier = 7; // 后期还没露面的字：危险
          danger = true;
        } else {
          tier = 3; // 字牌
        }
      } else if (idx === 0 || idx === 8) {
        tier = 4; // 一/九：只算 1万、9万
      } else if (sujiAgainst(idx)) {
        tier = 5; // 筋
      } else {
        tier = 6; // 其他：最好不切
        danger = true;
      }

      items.push({ idx, tile, key, tier, danger });
    }

    items.sort((a, b) => a.tier - b.tier || a.idx - b.idx);
    for (let i = 0; i < items.length; i++) items[i].rank = i + 1;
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

  // ---------- 2) 立直判断 ----------

  function riichiDecision({ hand, counts, meldCount, tp, iAmRiichi, othersRiichi, hasPower }) {
    if (iAmRiichi) return { state: 'declared', text: '已立直' };

    if (othersRiichi) {
      if (!hasPower) return { state: 'fold', text: '弃和（无役无宝·有人立直）' };
      return { state: 'damaten', text: '默听（有役/宝·有人立直）' };
    }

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

    let bs = 8;
    const c = counts.slice();
    if (hand.length % 3 === 2) {
      for (let i = 0; i < 34; i++) {
        if (!c[i]) continue;
        c[i]--;
        bs = Math.min(bs, shanten(c, meldCount));
        c[i]++;
      }
    } else {
      bs = shanten(c, meldCount);
    }
    return { state: 'build', text: '未听牌（' + shantenText(bs) + '）' };
  }

  // ---------- 汇总 ----------

  function evaluate(snap, result) {
    snap = snap || {};
    result = result || { blocks: [], yaku: [], dora: { total: 0 } };

    const hand = snap.hand || [];
    const melds = snap.melds || [];
    const counts = T.toCounts(hand);
    const meldCount = melds.length;
    const mySeat = typeof snap.mySeat === 'number' ? snap.mySeat : -1;
    const riichi = snap.riichi || [];
    const iAmRiichi = mySeat >= 0 && !!riichi[mySeat];
    const othersRiichi = riichi.some((r, i) => r && i !== mySeat);

    const discard = discardPlan(snap, result);
    const hasPower = (result.yaku || []).length > 0 || (result.dora && result.dora.total > 0);
    const tp = tenpaiInfo(counts, meldCount, hand.length);
    const riichiInfo = riichiDecision({
      hand, counts, meldCount, tp, iAmRiichi, othersRiichi, hasPower,
    });

    const defense = defensePlan(snap);
    // 判断要弃和时才切成纯防守；还打算做牌（默听）就保留组牌顺序，只标危险牌
    const useDefense = riichiInfo.state === 'fold' && defense.active;

    const items = useDefense ? defense.items : discard.items;
    const ranks = {};
    for (const it of items) ranks[it.key] = it.rank;
    const danger = {};
    if (defense.active) for (const k of defense.dangerKeys) danger[k] = true;

    return {
      mode: useDefense ? 'defense' : 'normal',
      items,
      ranks,
      danger,
      holds: discard.holds,
      orderText: items.map((it) => CIRCLED[it.rank - 1] + T.name(it.tile)).join(' → '),
      riichi: riichiInfo,
      defense: {
        active: defense.active,
        text: defense.active ? defense.text : '',
        dangerText: defense.active && defense.dangerItems.length
          ? '危险：' + defense.dangerItems.map((t) => T.name(t)).join('、')
          : '',
        note: defense.note || '',
      },
      turn: mySeat >= 0 && snap.rivers && snap.rivers[mySeat] ? snap.rivers[mySeat].length : 0,
      wallLeft: snap.wallLeft,
    };
  }

  const api = { evaluate, shanten, waits, rankKey, CIRCLED };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.SanmaStrategy = api;
})(typeof window !== 'undefined' ? window : globalThis);
