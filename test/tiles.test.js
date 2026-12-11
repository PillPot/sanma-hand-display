'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const T = require('../src/tiles.js');

test('数牌转中文名：万/饼/条', () => {
  assert.strictEqual(T.name('1m'), '1万');
  assert.strictEqual(T.name('9m'), '9万');
  assert.strictEqual(T.name('3p'), '3饼');
  assert.strictEqual(T.name('9p'), '9饼');
  assert.strictEqual(T.name('1s'), '1条');
  assert.strictEqual(T.name('5s'), '5条');
});

test('红宝牌解析：0 算作五，并带红标记', () => {
  const t = T.parse('0p');
  assert.strictEqual(t.num, 5);
  assert.strictEqual(t.suit, 'p');
  assert.strictEqual(t.aka, true);
  assert.strictEqual(T.name('0p'), '红五饼');
  assert.strictEqual(T.name('0s'), '红五条');
});

test('字牌命名：东南西北白发中', () => {
  const names = ['1z', '2z', '3z', '4z', '5z', '6z', '7z'].map(T.name);
  assert.deepStrictEqual(names, ['东', '南', '西', '北', '白', '发', '中']);
});

test('牌索引 0-33：万饼条字各占 9/9/9/7，红宝并入普通五', () => {
  assert.strictEqual(T.index('1m'), 0);
  assert.strictEqual(T.index('9m'), 8);
  assert.strictEqual(T.index('1p'), 9);
  assert.strictEqual(T.index('9p'), 17);
  assert.strictEqual(T.index('1s'), 18);
  assert.strictEqual(T.index('9s'), 26);
  assert.strictEqual(T.index('1z'), 27);
  assert.strictEqual(T.index('7z'), 33);
  assert.strictEqual(T.index('0p'), 13); // 红五饼 = 五饼 = 索引 13
});

test('手牌转 34 长度计数数组，红宝与普通牌合并计数', () => {
  const counts = T.toCounts(['3p', '4p', '0p', '5p', '1z']);
  assert.strictEqual(counts.length, 34);
  assert.strictEqual(counts[11], 1); // 3饼
  assert.strictEqual(counts[12], 1); // 4饼
  assert.strictEqual(counts[13], 2); // 5饼 + 红五饼
  assert.strictEqual(counts[27], 1); // 东
  const total = counts.reduce((a, b) => a + b, 0);
  assert.strictEqual(total, 5);
});

test('统计手牌中的红宝数量', () => {
  assert.strictEqual(T.countAka(['3p', '0p', '0s', '5s']), 2);
  assert.strictEqual(T.countAka(['3p', '5s']), 0);
});

test('三麻合法牌：2万到8万不是合法牌', () => {
  assert.strictEqual(T.isValidSanma('1m'), true);
  assert.strictEqual(T.isValidSanma('9m'), true);
  assert.strictEqual(T.isValidSanma('2m'), false);
  assert.strictEqual(T.isValidSanma('5m'), false);
  assert.strictEqual(T.isValidSanma('8m'), false);
  assert.strictEqual(T.isValidSanma('0p'), true);
  assert.strictEqual(T.isValidSanma('7z'), true);
});
