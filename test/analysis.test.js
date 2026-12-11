'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const A = require('../src/analysis.js');

// 简写：手牌字符串按空格拆成牌值数组，如 '3p 4p 5p'
const h = (s) => s.split(/\s+/).filter(Boolean);

// 只看块类型序列 + 每块牌名序列，便于断言
const blocksOf = (r) =>
  r.blocks.map((b) => ({ type: b.type, names: b.tiles.map(TILE_NAME) }));

// test 里也要用 tiles 做名称转换
const TILE_NAME = require('../src/tiles.js').name;

test('顺子识别：345饼 是面子', () => {
  const r = A.analyze({ hand: h('3p 4p 5p') });
  assert.deepStrictEqual(blocksOf(r), [
    { type: 'mentsu', names: ['3饼', '4饼', '5饼'] },
  ]);
  assert.strictEqual(r.blocks[0].sub, 'shuntsu');
});

test('刻子识别：666条 是面子', () => {
  const r = A.analyze({ hand: h('6s 6s 6s') });
  assert.deepStrictEqual(blocksOf(r), [
    { type: 'mentsu', names: ['6条', '6条', '6条'] },
  ]);
  assert.strictEqual(r.blocks[0].sub, 'koutsu');
});

test('对子识别：白白', () => {
  const r = A.analyze({ hand: h('5z 5z') });
  assert.deepStrictEqual(blocksOf(r), [{ type: 'pair', names: ['白', '白'] }]);
});

test('两面识别：56条、23条 都是两面', () => {
  const r = A.analyze({ hand: h('5s 6s') });
  assert.deepStrictEqual(blocksOf(r), [{ type: 'ryanmen', names: ['5条', '6条'] }]);
  const r2 = A.analyze({ hand: h('2s 3s') });
  assert.deepStrictEqual(blocksOf(r2), [{ type: 'ryanmen', names: ['2条', '3条'] }]);
});

test('边张识别：12饼 和 89条 是边张', () => {
  const r = A.analyze({ hand: h('1p 2p') });
  assert.deepStrictEqual(blocksOf(r), [{ type: 'penchan', names: ['1饼', '2饼'] }]);
  const r2 = A.analyze({ hand: h('8s 9s') });
  assert.deepStrictEqual(blocksOf(r2), [{ type: 'penchan', names: ['8条', '9条'] }]);
});

test('嵌张识别：2·4饼 缺3', () => {
  const r = A.analyze({ hand: h('2p 4p') });
  assert.deepStrictEqual(blocksOf(r), [{ type: 'kanchan', names: ['2饼', '4饼'] }]);
  const r2 = A.analyze({ hand: h('7p 9p') });
  assert.deepStrictEqual(blocksOf(r2), [{ type: 'kanchan', names: ['7饼', '9饼'] }]);
});

test('单张识别：9万、白', () => {
  const r = A.analyze({ hand: h('9m 5z') });
  assert.deepStrictEqual(blocksOf(r), [
    { type: 'single', names: ['9万'] },
    { type: 'single', names: ['白'] },
  ]);
});

test('三麻万子只有1和9：1万9万只能是单张或对子，不会是搭子', () => {
  const r = A.analyze({ hand: h('1m 9m') });
  assert.deepStrictEqual(blocksOf(r), [
    { type: 'single', names: ['1万'] },
    { type: 'single', names: ['9万'] },
  ]);
  const r2 = A.analyze({ hand: h('1m 1m') });
  assert.deepStrictEqual(blocksOf(r2), [{ type: 'pair', names: ['1万', '1万'] }]);
});

test('复合形 23456饼 拆为 234面子 + 56两面', () => {
  const r = A.analyze({ hand: h('2p 3p 4p 5p 6p') });
  assert.deepStrictEqual(blocksOf(r), [
    { type: 'mentsu', names: ['2饼', '3饼', '4饼'] },
    { type: 'ryanmen', names: ['5饼', '6饼'] },
  ]);
});

test('223344饼 拆为两个顺子（面子优先于对子）', () => {
  const r = A.analyze({ hand: h('2p 2p 3p 3p 4p 4p') });
  assert.deepStrictEqual(blocksOf(r), [
    { type: 'mentsu', names: ['2饼', '3饼', '4饼'] },
    { type: 'mentsu', names: ['2饼', '3饼', '4饼'] },
  ]);
});

test('344饼 拆为 34两面 + 4单张（同块数时两面优先于对子）', () => {
  const r = A.analyze({ hand: h('3p 4p 4p') });
  assert.deepStrictEqual(blocksOf(r), [
    { type: 'ryanmen', names: ['3饼', '4饼'] },
    { type: 'single', names: ['4饼'] },
  ]);
});

test('4455饼 拆为两个两面', () => {
  const r = A.analyze({ hand: h('4p 4p 5p 5p') });
  assert.deepStrictEqual(blocksOf(r), [
    { type: 'ryanmen', names: ['4饼', '5饼'] },
    { type: 'ryanmen', names: ['4饼', '5饼'] },
  ]);
});

test('副露面子计入块和统计：手牌 55饼 + 副露 666条', () => {
  const r = A.analyze({ hand: h('5p 5p'), melds: [h('6s 6s 6s')] });
  assert.deepStrictEqual(blocksOf(r), [
    { type: 'pair', names: ['5饼', '5饼'] },
    { type: 'mentsu', names: ['6条', '6条', '6条'] },
  ]);
  assert.strictEqual(r.blocks[1].meld, true);
  assert.deepStrictEqual(r.stats, { mentsu: 1, pair: 1, taatsu: 0, single: 0 });
});

test('暗杠四张作为面子处理', () => {
  const r = A.analyze({ hand: [], melds: [h('2z 2z 2z 2z')] });
  assert.deepStrictEqual(blocksOf(r), [
    { type: 'mentsu', names: ['南', '南', '南', '南'] },
  ]);
  assert.strictEqual(r.blocks[0].sub, 'koutsu');
});

test('统计行：面子2 对子1 搭子0 单张0', () => {
  const r = A.analyze({ hand: h('3p 4p 5p 6s 6s 6s 2p 2p') });
  assert.deepStrictEqual(r.stats, { mentsu: 2, pair: 1, taatsu: 0, single: 0 });
});

test('字牌标注：场风、自风、客风、可拔北', () => {
  // 场风=东，自风=南
  const r = A.analyze({ hand: h('1z 1z 2z 3z 4z'), roundWind: 1, seatWind: 2 });
  const tags = Object.fromEntries(r.honorTags.map((t) => [t.name, t.tag]));
  assert.strictEqual(tags['东'], '场风');
  assert.strictEqual(tags['南'], '自风');
  assert.strictEqual(tags['西'], '客风');
  assert.strictEqual(tags['北'], '可拔');
});

test('字牌标注：自风与场风重合标注为场风+自风', () => {
  const r = A.analyze({ hand: h('1z'), roundWind: 1, seatWind: 1 });
  assert.strictEqual(r.honorTags[0].tag, '场风+自风');
});

test('字牌标注：三元牌标注为役', () => {
  const r = A.analyze({ hand: h('5z 6z 7z') });
  const tags = Object.fromEntries(r.honorTags.map((t) => [t.name, t.tag]));
  assert.strictEqual(tags['白'], '役');
  assert.strictEqual(tags['发'], '役');
  assert.strictEqual(tags['中'], '役');
});

test('宝牌计数：指示牌7饼 → 手牌两张8饼算2宝', () => {
  const r = A.analyze({ hand: h('8p 8p 3s'), doraIndicators: h('7p') });
  assert.strictEqual(r.dora.indicator, 2);
  assert.strictEqual(r.dora.total, 2);
  assert.deepStrictEqual(r.dora.indicators, ['8饼']);
});

test('宝牌指示牌回绕：9饼→1饼，北→白，中→东', () => {
  const r = A.analyze({ hand: h('1p'), doraIndicators: h('9p') });
  assert.strictEqual(r.dora.indicator, 1);
  const r2 = A.analyze({ hand: h('5z'), doraIndicators: h('4z') });
  assert.strictEqual(r2.dora.indicator, 1);
  const r3 = A.analyze({ hand: h('1z'), doraIndicators: h('7z') });
  assert.strictEqual(r3.dora.indicator, 1);
});

test('红宝牌计数：0p 算一宝；与指示牌命中叠加', () => {
  const r = A.analyze({ hand: h('0p 5s') });
  assert.strictEqual(r.dora.aka, 1);
  assert.strictEqual(r.dora.total, 1);
  const r2 = A.analyze({ hand: h('0p'), doraIndicators: h('4p') });
  assert.strictEqual(r2.dora.indicator, 1);
  assert.strictEqual(r2.dora.aka, 1);
  assert.strictEqual(r2.dora.total, 2);
});

test('拔北每张算一宝，计入总数', () => {
  const r = A.analyze({ hand: h('3p 4p'), kita: 2 });
  assert.strictEqual(r.dora.kita, 2);
  assert.strictEqual(r.dora.total, 2);
});

test('副露里的牌也算宝牌命中', () => {
  const r = A.analyze({ hand: [], melds: [h('8p 8p 8p')], doraIndicators: h('7p') });
  assert.strictEqual(r.dora.indicator, 3);
});

test('已成立役：役牌刻子', () => {
  const r = A.analyze({ hand: h('7z 7z 7z 3p 4p') });
  assert.ok(r.yaku.includes('役牌·中'));
  const r2 = A.analyze({ hand: h('1z 1z 1z'), roundWind: 1, seatWind: 2 });
  assert.ok(r2.yaku.includes('役牌·东（场风）'));
  const r3 = A.analyze({ hand: h('2z 2z 2z'), roundWind: 1, seatWind: 2 });
  assert.ok(r3.yaku.includes('役牌·南（自风）'));
  const r4 = A.analyze({ hand: h('1z 1z 1z'), roundWind: 1, seatWind: 1 });
  assert.ok(r4.yaku.includes('役牌·东（场风+自风）'));
  // 对子不算成立役
  const r5 = A.analyze({ hand: h('7z 7z 3p 4p') });
  assert.ok(!r5.yaku.some((y) => y.includes('役牌')));
});

test('已成立役：断幺九（全2-8，无字无幺九，无拔北）', () => {
  const r = A.analyze({ hand: h('2p 3p 4p 5s 6s 7s 2p 2p 3s 3s') });
  assert.ok(r.yaku.includes('断幺九'));
  const r2 = A.analyze({ hand: h('2p 3p 4p 1p') });
  assert.ok(!r2.yaku.includes('断幺九'));
  const r3 = A.analyze({ hand: h('2p 3p 4p 5z') });
  assert.ok(!r3.yaku.includes('断幺九'));
  const r4 = A.analyze({ hand: h('2p 3p 4p'), kita: 1 });
  assert.ok(!r4.yaku.includes('断幺九'));
  // 红五属于中张牌，不影响断幺
  const r5 = A.analyze({ hand: h('0p 2p 3p 4p') });
  assert.ok(r5.yaku.includes('断幺九'));
});

test('已成立役：清一色与混一色构成', () => {
  const r = A.analyze({ hand: h('2p 3p 4p 5p 6p 7p 8p 2p 3p') });
  assert.ok(r.yaku.includes('清一色（饼）'));
  const r2 = A.analyze({ hand: h('2p 3p 4p 5z 5z') });
  assert.ok(r2.yaku.includes('混一色（饼）'));
  const r3 = A.analyze({ hand: h('2p 3p 4p 3s 4s') });
  assert.ok(!r3.yaku.some((y) => y.includes('一色')));
  // 混一色的字也可以来自副露
  const r4 = A.analyze({ hand: h('2p 3p 4p'), melds: [h('5z 5z 5z')] });
  assert.ok(r4.yaku.includes('混一色（饼）'));
});

test('已成立役：对对和构成（无顺子无搭子）', () => {
  const r = A.analyze({
    hand: h('2p 2p 2p 5s 5s 5s 9m 9m'),
    melds: [h('7z 7z 7z')],
  });
  assert.ok(r.yaku.includes('对对和构成'));
  const r2 = A.analyze({ hand: h('2p 3p 4p 5s 5s 5s') });
  assert.ok(!r2.yaku.includes('对对和构成'));
  const r3 = A.analyze({ hand: h('2p 2p 5s 6s') }); // 有两面搭子
  assert.ok(!r3.yaku.includes('对对和构成'));
});

test('已成立役：七对子（门清6种对子以上时提示对数）', () => {
  const r = A.analyze({ hand: h('1m 1m 2p 2p 3p 3p 4s 4s 5s 5s 6s 6s') });
  assert.ok(r.yaku.includes('七对子：6对'));
  const r2 = A.analyze({ hand: h('1m 1m 2p 2p 3p 3p 4s 4s 5s 5s 6s') });
  assert.ok(!r2.yaku.some((y) => y.includes('七对子')));
  // 有副露则不可能七对
  const r3 = A.analyze({ hand: h('1m 1m 2p 2p 3p 3p'), melds: [h('5s 5s 5s')] });
  assert.ok(!r3.yaku.some((y) => y.includes('七对子')));
});

test('宝牌行与役都在完整分析结果里', () => {
  const r = A.analyze({
    hand: h('7z 7z 7z 2p 3p 4p 5s 6s 8p 8p 9m'),
    melds: [h('1z 1z 1z')],
    doraIndicators: h('7p'),
    kita: 1,
    roundWind: 1,
    seatWind: 3,
  });
  // 役牌刻子 ×2（中、东·场风）
  assert.ok(r.yaku.includes('役牌·中'));
  assert.ok(r.yaku.includes('役牌·东（场风）'));
  // 宝牌：8p×2 命中 + 拔北1 = 3
  assert.strictEqual(r.dora.total, 3);
  assert.ok(Array.isArray(r.blocks) && r.blocks.length > 0);
});

test('红宝牌在拆解块中保留红标：单张显示为红五饼', () => {
  const r = A.analyze({ hand: h('0p 2p 3p') });
  assert.deepStrictEqual(blocksOf(r), [
    { type: 'ryanmen', names: ['2饼', '3饼'] },
    { type: 'single', names: ['红五饼'] },
  ]);
});

test('红宝牌在搭子/面子块中保留红标：0p 5p 是对子（一红一普）', () => {
  const r = A.analyze({ hand: h('0p 5p') });
  assert.deepStrictEqual(blocksOf(r), [{ type: 'pair', names: ['红五饼', '5饼'] }]);
});

test('红宝数量多于普通时不会重复标红：0p 0p 5p', () => {
  const r = A.analyze({ hand: h('0p 0p 5p') });
  // 三张五饼：两张红的，一张普通 —— 刻子
  assert.deepStrictEqual(blocksOf(r), [
    { type: 'mentsu', names: ['红五饼', '红五饼', '5饼'] },
  ]);
});

test('空手牌不崩溃', () => {
  const r = A.analyze({ hand: [] });
  assert.deepStrictEqual(r.blocks, []);
  assert.deepStrictEqual(r.stats, { mentsu: 0, pair: 0, taatsu: 0, single: 0 });
});
