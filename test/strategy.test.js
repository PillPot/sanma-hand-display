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

// ---------- 组切牌优先级 ----------

test('切牌顺序：客风 → 白发中 → 幺九 → 其他', () => {
  const hand = ['1z', '3z', '5z', '9m', '7p', '2z', '2z', '2p', '3p', '4p', '6s', '7s', '8s'];
  // 自己已经打过 2 张，白发中过了 "先留" 的两巡
  const r = evaluate(hand, { rivers: [['1m', '9p'], [], [], []] });
  assert.strictEqual(r.ranks['3z'], 1); // 西 = 客风
  assert.strictEqual(r.ranks['5z'], 2); // 白
  assert.strictEqual(r.ranks['9m'], 3); // 幺九
  assert.strictEqual(r.ranks['7p'], 4); // 其他单张
  assert.strictEqual(r.ranks['1z'], 5); // 场风单张排最后
  assert.ok(!r.ranks['2p'] && !r.ranks['6s'] && !r.ranks['2z']);
});

test('白发中单张：前两巡先留，之后进入第二优先级', () => {
  const hand = ['1z', '3z', '5z', '9m', '7p', '2z', '2z', '2p', '3p', '4p', '6s', '7s', '8s'];
  const early = evaluate(hand); // 还没打过牌
  assert.strictEqual(early.holds['5z'], true);
  assert.strictEqual(early.ranks['5z'], 5); // 先留，排在最后
  const later = evaluate(hand, { rivers: [['1m', '9p'], [], [], []] });
  assert.ok(!later.holds['5z']);
  assert.strictEqual(later.ranks['5z'], 2);
});

test('切牌顺序：一/九只算 1万和9万，饼条幺九归其他', () => {
  const hand = ['1p', '9s', '1m', '9m', '2z', '2z', '2p', '3p', '4p', '5s', '6s', '7s', '7p'];
  const r = evaluate(hand);
  assert.strictEqual(r.ranks['1m'], 1); // 一万
  assert.strictEqual(r.ranks['9m'], 2); // 九万
  assert.ok(r.ranks['1p'] > r.ranks['9m']); // 一饼不算幺九
  assert.ok(r.ranks['9s'] > r.ranks['9m']); // 九条不算幺九
});

test('嵌张：四组搭子时先不拆', () => {
  const hand = ['2p', '3p', '4p', '5s', '6s', '7s', '9m', '9m', '1s', '3s', '1z', '5z', '7z'];
  const r = evaluate(hand, { rivers: [['1m', '9p'], [], [], []] });
  assert.ok(!r.ranks['1s'], '四组搭子不该拆嵌张');
  assert.ok(!r.ranks['3s']);
  assert.strictEqual(r.ranks['5z'], 1); // 白发中优先
});

test('嵌张：五组搭子时可以拆', () => {
  const hand = ['1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p', '9m', '9m', '1s', '3s'];
  const r = evaluate(hand);
  assert.ok(r.ranks['1s'], '五组搭子应该开始拆嵌张');
  assert.ok(r.ranks['3s']);
});

// ---------- 立直判断 ----------

const TENPAI14 = ['1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p', '1s', '2s', '3s', '1s', '4s'];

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
  const r = evaluate(TENPAI14, { riichi: [false, true, false, false], doraIndicators: ['3s'] });
  assert.strictEqual(r.riichi.state, 'damaten');
  assert.match(r.riichi.text, /默听/);
});

// ---------- 防守 ----------

function defenseHand() {
  return ['3p', '5z', '9s', '4s', '2p', '9m', '9m', '5p', '5p', '6p', '7p', '8p', '1z'];
}

test('防守：有人立直自动切换，现物最安全', () => {
  const r = evaluate(defenseHand(), {
    riichi: [false, true, false, false],
    rivers: [[], ['1s', '3p', '7s'], [], []],
  });
  assert.strictEqual(r.mode, 'defense');
  assert.strictEqual(r.items[0].tile, '3p'); // 立直者打过的现物
  assert.strictEqual(r.ranks['3p'], 1);
});

test('防守：字牌在幺九之前，其他牌标危险', () => {
  const r = evaluate(defenseHand(), {
    riichi: [false, true, false, false],
    rivers: [[], ['1s', '3p', '7s'], [], []],
  });
  assert.ok(r.ranks['5z'] < r.ranks['9m'], '字牌应排在幺九之前');
  assert.ok(r.ranks['9m'] < r.ranks['2p'], '其他牌排最后');
  assert.strictEqual(r.danger['2p'], true);
  assert.strictEqual(r.danger['7p'], true);
  assert.strictEqual(r.danger['9s'], true); // 9条不算幺九，也不成筋 → 其他
  assert.match(r.defense.dangerText, /2饼/);
});

test('防守：后期迟迟不露面的字牌标危险', () => {
  const r = evaluate(defenseHand(), {
    riichi: [false, true, false, false],
    // 自己牌河 6 张 = 到了后期
    rivers: [['1m', '9p', '1s', '2s', '3s', '6p'], ['1s', '3p', '7s'], [], []],
  });
  assert.strictEqual(r.danger['5z'], true); // 白：我自己拿 1 张，外面 3 张没露面
  assert.match(r.defense.dangerText, /白/);
});

test('防守：露过面的字牌不算危险', () => {
  const r = evaluate(defenseHand(), {
    riichi: [false, true, false, false],
    rivers: [['1m', '9p', '1s', '2s', '3s', '6p'], ['1s', '3p', '7s'], ['5z', '5z'], []],
  });
  assert.ok(!r.danger['5z']);
});

test('防守：没人立直时不切换', () => {
  const r = evaluate(defenseHand());
  assert.strictEqual(r.mode, 'normal');
  assert.strictEqual(r.defense.active, false);
});

test('默听：保持组牌顺序，只标危险牌并提供安全顺序参考', () => {
  // 8m 指示牌 → 9m 是宝牌，手里有两张 → 有宝，判默听
  const r = evaluate(defenseHand(), {
    riichi: [false, true, false, false],
    doraIndicators: ['8m'],
  });
  assert.strictEqual(r.riichi.state, 'damaten');
  assert.strictEqual(r.mode, 'normal'); // 不切成纯防守
  assert.deepStrictEqual(r.ranks, evaluate(defenseHand()).ranks); // 组牌顺序不变
  assert.strictEqual(r.danger['2p'], true); // 危险牌照标
  assert.ok(r.defense.text); // 防守 row 仍有安全顺序参考
});
