'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const S = require('../src/35-strategy.js');
const A = require('../src/analysis.js');
const T = require('../src/tiles.js');

function snapOf(hand, extra) {
  return Object.assign({
    hand,
    melds: [],
    doraIndicators: [],
    kita: 0,
    roundWind: 1,
    seatWind: 2,
    mySeat: 0,
    rivers: [[], [], [], []],
    riichi: [false, false, false, false],
    meldsBySeat: [[], [], [], []],
    kitaBySeat: [0, 0, 0, 0],
    wallLeft: null,
  }, extra || {});
}

function evaluate(hand, extra) {
  const snap = snapOf(hand, extra);
  return S.evaluate(snap, A.analyze(snap));
}

function tilesOf(r) {
  return r.items.map((it) => it.tile);
}

// ---------- 向听 ----------

test('向听：四面子+单张是听牌', () => {
  const c = T.toCounts(['1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p', '1s', '2s', '3s', '5s']);
  assert.strictEqual(S.shanten(c, 0), 0);
});

test('向听：和牌是 -1', () => {
  const c = T.toCounts(['1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p', '1s', '2s', '3s', '5s', '5s']);
  assert.strictEqual(S.shanten(c, 0), -1);
});

test('向听：三面子+一搭子+两张散牌是一向听', () => {
  const c = T.toCounts(['1m', '2m', '3m', '4m', '5m', '6m', '7p', '8p', '9p', '4s', '5s', '1z', '9m']);
  assert.strictEqual(S.shanten(c, 0), 1);
});

// ---------- 组牌：进张 + 习惯 ----------

// 14 张，三家单张进张数一样，靠习惯决出顺序
const TIE_HAND = ['1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p', '2s', '3s', '5s', '9m', '3z'];

test('组牌：进张相同时，客风 → 幺九 → 其他', () => {
  // 南场、东自风：西(3z)是客风
  const r = evaluate(TIE_HAND, { roundWind: 2, seatWind: 1 });
  assert.deepStrictEqual(tilesOf(r), ['3z', '9m', '5s', '2s']);
  assert.strictEqual(r.ranks['3z'], 1);
  assert.ok(!r.ranks['1p'], '成型面子不参与排序');
});

test('组牌：进张多的排在前面', () => {
  const r = evaluate(TIE_HAND, { roundWind: 2, seatWind: 1 });
  for (let i = 1; i < r.items.length; i++) {
    assert.ok(r.items[i - 1].ukeire >= r.items[i].ukeire);
  }
  assert.strictEqual(r.items[0].ukeire, 17); // 两面 8 + 对子/嵌张进张 9
});

test('白发中单张：前两巡标「先留」', () => {
  const hand = ['1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p', '1s', '2s', '5z', '9m', '1m'];
  const early = evaluate(hand);
  assert.strictEqual(early.holds['5z'], true);
  const later = evaluate(hand, { rivers: [['1m', '9p'], [], [], []] });
  assert.ok(!later.holds['5z']);
});

// ---------- 威胁与防守 ----------

// 3 张孤张中张 + 一堆对子，离听牌很远
function weakHand() {
  return ['3p', '5z', '9s', '4s', '2p', '9m', '9m', '5p', '5p', '6p', '7p', '8p', '1z'];
}

const TENPAI14 = ['1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p', '1s', '2s', '3s', '1s', '4s'];

test('有人立直：弱手弃和，切成防守顺序', () => {
  const r = evaluate(weakHand(), {
    riichi: [false, true, false, false],
    rivers: [[], ['1s', '3p', '7s'], [], []],
  });
  assert.strictEqual(r.fold, true);
  assert.strictEqual(r.mode, 'defense');
  assert.strictEqual(r.items[0].tile, '3p'); // 立直者现物
});

test('有人立直：听牌有宝 → 继续打，保留组牌顺序', () => {
  // 3s 指示牌 → 4s 是宝牌，手里有一张 → 有宝
  const r = evaluate(TENPAI14, {
    riichi: [false, true, false, false],
    rivers: [[], ['1s', '3p', '7s'], [], []],
    doraIndicators: ['3s'],
  });
  assert.strictEqual(r.riichi.state, 'damaten');
  assert.strictEqual(r.mode, 'normal');
  assert.ok(r.defense.active);
  assert.ok(Object.keys(r.danger).length > 0, '继续打时仍要标危险牌');
});

test('没人立直、不是终盘：不切防守', () => {
  const r = evaluate(weakHand());
  assert.strictEqual(r.mode, 'normal');
  assert.strictEqual(r.defense.active, false);
  assert.strictEqual(r.threat.text, '');
});

test('终盘对手可能听牌：手里还远就弃和', () => {
  // 自己打过 8 张 = 终盘
  const r = evaluate(weakHand(), {
    rivers: [['1m', '9p', '1s', '2s', '3s', '6p', '4s', '2z'], [], [], []],
  });
  assert.strictEqual(r.fold, true);
  assert.strictEqual(r.mode, 'defense');
  assert.match(r.threat.text, /终盘/);
});

test('终盘但自己听牌：继续打', () => {
  const r = evaluate(TENPAI14, {
    rivers: [['1m', '9p', '1s', '2s', '3s', '6p', '4s', '2z'], [], [], []],
  });
  assert.strictEqual(r.fold, false);
  assert.strictEqual(r.mode, 'normal');
  assert.match(r.threat.text, /终盘/);
});

test('后期迟迟没露面的字牌标危险', () => {
  const r = evaluate(weakHand(), {
    riichi: [false, true, false, false],
    rivers: [[], ['1s', '3p', '7s'], [], []],
    wallLeft: 20,
  });
  assert.strictEqual(r.defense.active, true);
  assert.strictEqual(r.danger['5z'], true); // 白：自己 1 张，外面 3 张没露面
});

test('露过面的字牌不算危险', () => {
  const r = evaluate(weakHand(), {
    riichi: [false, true, false, false],
    rivers: [[], ['1s', '3p', '7s'], ['5z', '5z'], []],
    wallLeft: 20,
  });
  assert.ok(!r.danger['5z']);
});

test('防守顺序：现物 → 字牌 → 幺九 → 其他', () => {
  const r = evaluate(weakHand(), {
    riichi: [false, true, false, false],
    rivers: [[], ['1s', '3p', '7s'], [], []],
  });
  assert.strictEqual(r.mode, 'defense');
  const order = r.items.map((it) => it.tile);
  assert.strictEqual(order[0], '3p'); // 现物
  const five = order.indexOf('5z'); // 白（字牌）
  const nineM = order.indexOf('9m'); // 幺九
  const twoP = order.indexOf('2p'); // 其他
  assert.ok(five >= 0 && nineM >= 0 && twoP >= 0);
  assert.ok(five < nineM && nineM < twoP);
  assert.strictEqual(r.danger['2p'], true);
});

// ---------- 立直判断 ----------

test('立直：没人立直且听牌，可立直', () => {
  const r = evaluate(TENPAI14);
  assert.strictEqual(r.riichi.state, 'ready');
  assert.match(r.riichi.text, /可立直/);
});

test('立直：有人立直、无役无宝 → 弃和', () => {
  const r = evaluate(TENPAI14, { riichi: [false, true, false, false] });
  assert.strictEqual(r.riichi.state, 'fold');
  assert.match(r.riichi.text, /弃和/);
});

test('立直：有人立直、有宝牌 → 默听', () => {
  const r = evaluate(TENPAI14, {
    riichi: [false, true, false, false],
    doraIndicators: ['3s'],
  });
  assert.strictEqual(r.riichi.state, 'damaten');
  assert.match(r.riichi.text, /默听/);
});
