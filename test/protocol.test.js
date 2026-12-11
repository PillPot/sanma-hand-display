'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const P = require('../src/20-protocol.js');
const D = require('../src/30-data.js');

// ---------- 构造网络帧的小工具（只在测试里用） ----------

function varint(n) {
  const out = [];
  let v = n;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return Uint8Array.from(out);
}

function tag(field, wire) {
  return varint(field * 8 + wire);
}

function cat(...arrs) {
  let len = 0;
  for (const a of arrs) len += a.length;
  const out = new Uint8Array(len);
  let pos = 0;
  for (const a of arrs) {
    out.set(a, pos);
    pos += a.length;
  }
  return out;
}

const enc = new TextEncoder();

function fNum(field, n) {
  return cat(tag(field, 0), varint(n));
}

function fStr(field, s) {
  const b = enc.encode(s);
  return cat(tag(field, 2), varint(b.length), b);
}

function fBytes(field, b) {
  return cat(tag(field, 2), varint(b.length), b);
}

function wrapper(name, data) {
  const parts = [];
  if (name) parts.push(fStr(1, name));
  parts.push(fBytes(2, data));
  return cat(...parts);
}

function frameNotify(name, data) {
  return cat(Uint8Array.from([1]), wrapper(name, data));
}

function frameRequest(id, name, data) {
  return cat(Uint8Array.from([2, id & 0xff, (id >> 8) & 0xff]), wrapper(name, data));
}

function frameResponse(id, data) {
  return cat(Uint8Array.from([3, id & 0xff, (id >> 8) & 0xff]), wrapper('', data));
}

function frameAction(name, payload) {
  const proto = cat(fNum(1, 1), fStr(2, name), fBytes(3, P.wtfDecode(payload)));
  return frameNotify('.lq.ActionPrototype', proto);
}

// 一副合法的三麻起手牌
const T13 = ['1m', '9m', '1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p', '1s', '1z'];

function newRoundPayload(tiles, doras, chang, ju) {
  const parts = [fNum(1, chang), fNum(2, ju), fNum(3, 0)];
  for (const t of tiles) parts.push(fStr(4, t));
  if (doras && doras.length) {
    parts.push(fStr(5, doras[0]));
    for (const d of doras) parts.push(fStr(14, d));
  }
  return cat(...parts);
}

function authed() {
  const e = D.createEngine();
  const conn = { pending: new Map() };
  // 我 = 账号 202，座位 1；座位 0 是庄家
  e.onFrame(frameRequest(7, '.lq.FastTest.authGame', fNum(1, 202)), conn);
  const res = cat(fNum(3, 101), fNum(3, 202), fNum(3, 303));
  e.onFrame(frameResponse(7, res), conn);
  return { e, conn };
}

function feed(e, conn, name, payload) {
  e.onFrame(frameAction(name, payload), conn);
}

// ---------- 帧与协议 ----------

test('帧解析：通知帧拆出方法名与数据', () => {
  const m = P.parseFrame(frameNotify('.lq.ActionPrototype', enc.encode('abc')));
  assert.strictEqual(m.type, P.FRAME.NOTIFY);
  assert.strictEqual(m.name, 'lq.ActionPrototype');
  assert.strictEqual(Buffer.from(m.data).toString(), 'abc');
});

test('帧解析：响应帧消息号按小端读出', () => {
  const m = P.parseFrame(frameResponse(0x0102, enc.encode('x')));
  assert.strictEqual(m.type, P.FRAME.RESPONSE);
  assert.strictEqual(m.id, 0x0102);
  assert.strictEqual(m.name, '');
});

test('帧解析：未知帧类型直接忽略', () => {
  assert.strictEqual(P.parseFrame(Uint8Array.from([9, 1, 2])), null);
});

test('XOR 解码：固定向量', () => {
  const out = P.wtfDecode(Uint8Array.from([1, 2, 3]));
  assert.deepStrictEqual(Array.from(out), [0x99, 0x75, 0x6f]);
});

test('动作解码：ActionNewRound 取出起手牌、宝牌、场风庄家', () => {
  const ev = P.decodeAction('ActionNewRound', newRoundPayload(T13, ['4z'], 1, 2));
  assert.strictEqual(ev.kind, 'newRound');
  assert.strictEqual(ev.chang, 1);
  assert.strictEqual(ev.ju, 2);
  assert.deepStrictEqual(ev.tiles, T13);
  assert.deepStrictEqual(ev.doras, ['4z']);
});

test('动作解码：老式紧凑手牌记法也能拆开', () => {
  const payload = cat(fNum(1, 0), fNum(2, 0), fStr(4, '1199m19p1234567s'), fStr(14, '1z'));
  const ev = P.decodeAction('ActionNewRound', payload);
  assert.deepStrictEqual(ev.tiles, [
    '1m', '1m', '9m', '9m', '1p', '9p', '1s', '2s', '3s', '4s', '5s', '6s', '7s',
  ]);
});

test('座位表：packed 的 seat_list 也能解', () => {
  const packed = cat(varint(101), varint(202), varint(303));
  const ev = P.decodeResAuthGame(cat(fBytes(3, packed)));
  assert.deepStrictEqual(ev.seatList, [101, 202, 303]);
});

// ---------- 状态机 ----------

test('状态机：authGame 定座位，起手牌与场风自风正确', () => {
  const { e, conn } = authed();
  feed(e, conn, 'ActionNewRound', newRoundPayload(T13, ['4z'], 0, 0));
  const snap = e.snapshot();
  assert.ok(snap && !snap.error);
  assert.deepStrictEqual(snap.hand, T13);
  assert.strictEqual(snap.roundWind, 1); // 东场
  assert.strictEqual(snap.seatWind, 2); // 我在座位 1，庄家座位 0 → 南
  assert.deepStrictEqual(snap.doraIndicators, ['4z']);
});

test('状态机：自己摸牌、打牌', () => {
  const { e, conn } = authed();
  feed(e, conn, 'ActionNewRound', newRoundPayload(T13, ['4z'], 0, 0));
  feed(e, conn, 'ActionDealTile', cat(fNum(1, 1), fStr(2, '2z')));
  assert.strictEqual(e.snapshot().hand.length, 14);
  feed(e, conn, 'ActionDiscardTile', cat(fNum(1, 1), fStr(2, '2z')));
  const snap = e.snapshot();
  assert.strictEqual(snap.hand.length, 13);
  assert.ok(!snap.hand.includes('2z'));
});

test('状态机：别家的摸打不影响自己的手牌', () => {
  const { e, conn } = authed();
  feed(e, conn, 'ActionNewRound', newRoundPayload(T13, ['4z'], 0, 0));
  feed(e, conn, 'ActionDealTile', cat(fNum(1, 0), fStr(2, '3z')));
  feed(e, conn, 'ActionDiscardTile', cat(fNum(1, 0), fStr(2, '3z')));
  assert.deepStrictEqual(e.snapshot().hand, T13);
});

test('状态机：碰牌移两张、记一组副露', () => {
  const tiles = T13.slice();
  tiles[1] = '1p'; // 手里两张 1p
  const { e, conn } = authed();
  feed(e, conn, 'ActionNewRound', newRoundPayload(tiles, ['4z'], 0, 0));
  feed(e, conn, 'ActionChiPengGang', cat(
    fNum(1, 1), fNum(2, 1), fStr(3, '1p'), fStr(3, '1p'), fStr(3, '1p')
  ));
  const snap = e.snapshot();
  assert.strictEqual(snap.hand.length, 11);
  assert.ok(!snap.hand.includes('1p'));
  assert.deepStrictEqual(snap.melds, [['1p', '1p', '1p']]);
});

test('状态机：暗杠（手里四张）', () => {
  const tiles = ['1m', '9m', '2z', '2z', '2z', '2z', '4p', '5p', '6p', '7p', '8p', '9p', '1s'];
  const { e, conn } = authed();
  feed(e, conn, 'ActionNewRound', newRoundPayload(tiles, ['4z'], 0, 0));
  feed(e, conn, 'ActionAnGangAddGang', cat(fNum(1, 1), fNum(2, 3), fStr(3, '2z')));
  const snap = e.snapshot();
  assert.ok(!snap.hand.includes('2z'));
  assert.deepStrictEqual(snap.melds, [['2z', '2z', '2z', '2z']]);
});

test('状态机：加杠（手里一张、已有碰）扩展原有副露', () => {
  const { e, conn } = authed();
  feed(e, conn, 'ActionNewRound', newRoundPayload(T13, ['4z'], 0, 0));
  feed(e, conn, 'ActionChiPengGang', cat(
    fNum(1, 1), fNum(2, 1), fStr(3, '1p'), fStr(3, '1p'), fStr(3, '1p')
  ));
  feed(e, conn, 'ActionDealTile', cat(fNum(1, 1), fStr(2, '1p')));
  feed(e, conn, 'ActionAnGangAddGang', cat(fNum(1, 1), fNum(2, 2), fStr(3, '1p')));
  const snap = e.snapshot();
  assert.strictEqual(snap.melds.length, 1);
  assert.strictEqual(snap.melds[0].length, 4);
  assert.ok(!snap.hand.includes('1p'));
});

test('状态机：拔北', () => {
  const tiles = T13.slice();
  tiles[12] = '4z';
  const { e, conn } = authed();
  feed(e, conn, 'ActionNewRound', newRoundPayload(tiles, ['1z'], 0, 0));
  feed(e, conn, 'ActionBaBei', fNum(1, 1));
  const snap = e.snapshot();
  assert.strictEqual(snap.kita, 1);
  assert.strictEqual(snap.hand.length, 12);
  assert.ok(!snap.hand.includes('4z'));
});

test('状态机：新宝牌指示牌无论全量还是增量都能累加', () => {
  const { e, conn } = authed();
  feed(e, conn, 'ActionNewRound', newRoundPayload(T13, ['4z'], 0, 0));
  // 只发新增
  feed(e, conn, 'ActionDealTile', cat(fNum(1, 0), fStr(2, '3z'), fStr(6, '2p')));
  assert.deepStrictEqual(e.snapshot().doraIndicators, ['4z', '2p']);
  // 全量重发
  feed(e, conn, 'ActionDealTile', cat(fNum(1, 0), fStr(2, '3z'), fStr(6, '4z'), fStr(6, '2p')));
  assert.deepStrictEqual(e.snapshot().doraIndicators, ['4z', '2p']);
});

test('状态机：和了后返回 null（浮窗隐藏）', () => {
  const { e, conn } = authed();
  feed(e, conn, 'ActionNewRound', newRoundPayload(T13, ['4z'], 0, 0));
  feed(e, conn, 'ActionHule', new Uint8Array(0));
  assert.strictEqual(e.snapshot(), null);
});

test('状态机：四人麻将要提示不支持', () => {
  const e = D.createEngine();
  const conn = { pending: new Map() };
  e.onFrame(frameRequest(3, '.lq.FastTest.authGame', fNum(1, 404)), conn);
  e.onFrame(frameResponse(3, cat(fNum(3, 101), fNum(3, 202), fNum(3, 303), fNum(3, 404))), conn);
  feed(e, conn, 'ActionNewRound', newRoundPayload(T13, ['4z'], 0, 0));
  assert.strictEqual(e.snapshot().error, '当前不是三麻对局，本工具只支持三麻');
});

test('状态机：手牌里出现三麻没有的牌就报错', () => {
  const { e, conn } = authed();
  const bad = T13.slice();
  bad[3] = '2m';
  feed(e, conn, 'ActionNewRound', newRoundPayload(bad, ['4z'], 0, 0));
  assert.match(e.snapshot().error, /读到手牌外数据/);
});

test('状态机：别家摸牌不带牌值（服务器隐藏）也不报错', () => {
  const { e, conn } = authed();
  feed(e, conn, 'ActionNewRound', newRoundPayload(T13, ['4z'], 0, 0));
  feed(e, conn, 'ActionDealTile', fNum(1, 0)); // 只带座位，没有 tile
  feed(e, conn, 'ActionMJStart', new Uint8Array(0)); // 无关动作
  assert.ok(!e.entries.some((en) => en.type === 'error'));
  assert.deepStrictEqual(e.snapshot().hand, T13);
});

test('状态机：记录牌河、立直、他家副露、拔北、余牌', () => {
  const { e, conn } = authed(); // 我 = 座位 1
  feed(e, conn, 'ActionNewRound', newRoundPayload(T13, ['4z'], 0, 0));
  feed(e, conn, 'ActionDiscardTile', cat(fNum(1, 0), fStr(2, '3p')));
  feed(e, conn, 'ActionDiscardTile', cat(fNum(1, 0), fStr(2, '5p'), fNum(3, 1))); // 座位 0 立直
  feed(e, conn, 'ActionChiPengGang', cat(
    fNum(1, 0), fNum(2, 1), fStr(3, '2z'), fStr(3, '2z'), fStr(3, '2z')
  ));
  feed(e, conn, 'ActionBaBei', cat(fNum(1, 0)));
  feed(e, conn, 'ActionDealTile', cat(fNum(1, 1), fStr(2, '2z'), fNum(3, 55)));
  const snap = e.snapshot();
  assert.deepStrictEqual(snap.rivers[0], ['3p', '5p']);
  assert.strictEqual(snap.riichi[0], true);
  assert.deepStrictEqual(snap.meldsBySeat[0], [['2z', '2z', '2z']]);
  assert.strictEqual(snap.kitaBySeat[0], 1);
  assert.strictEqual(snap.wallLeft, 55);
  assert.deepStrictEqual(snap.rivers[1], []);
});

test('状态机：无关消息不会误伤状态', () => {
  const { e, conn } = authed();
  e.onFrame(frameNotify('.lq.NotifySomeLobbyThing', fNum(1, 1)), conn);
  e.onFrame(frameResponse(99, fNum(1, 1)), conn);
  assert.strictEqual(e.snapshot(), null);
});
