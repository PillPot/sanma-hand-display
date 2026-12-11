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
