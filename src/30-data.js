// 数据层：轮询读取雀魂游戏内部状态。
// 纯旁观——只读字段，不修改游戏任何数据，不影响游戏运行。
// 字段名来自游戏页面全局对象 view.DesktopMgr.Inst（Laya 引擎）。
(function (global) {
  'use strict';

  const T = global.SanmaTiles;

  // 游戏里的牌对象可能是 {val:'3p'} 或直接的字符串，统一取值
  function tileVal(t) {
    if (t == null) return null;
    if (typeof t === 'string') return t;
    if (typeof t.val !== 'undefined') return String(t.val);
    return String(t);
  }

  function tileObjs(list) {
    if (!list) return [];
    return list.map(tileVal).filter(Boolean);
  }

  // 副露分组。三麻只有碰和杠，副露牌全部同种，
  // 按"相同牌连在一起"切成组；若结构本身就是按组的二维数组则直接用。
  function groupMelds(flatVals) {
    if (flatVals.length === 0) return [];
    if (Array.isArray(flatVals[0])) return flatVals; // 已经是二维结构
    const melds = [];
    let cur = [flatVals[0]];
    for (let i = 1; i < flatVals.length; i++) {
      if (flatVals[i] === flatVals[i - 1]) cur.push(flatVals[i]);
      else {
        melds.push(cur);
        cur = [flatVals[i]];
      }
    }
    melds.push(cur);
    return melds;
  }

  /**
   * 读取一帧游戏状态。
   * 返回 null：当前不在对局中（大厅/加载中）。
   * 返回 { error }：游戏对象存在但结构读不出来（多半是雀魂改版了）。
   * 返回完整状态对象：供 SanmaAnalysis.analyze 使用。
   */
  function snapshot() {
    try {
      if (typeof view === 'undefined' || !view.DesktopMgr || !view.DesktopMgr.Inst) {
        return null;
      }
      const inst = view.DesktopMgr.Inst;
      if (!inst || !inst.mainrole || !inst.players || !inst.player_datas) return null;

      const hand = tileObjs(inst.mainrole.hand);
      // 顶多是切牌瞬间的空手牌，副露容器必须存在才算进过对局
      const me = inst.players[0];
      if (!me || !me.container_ming) return null;
      if (hand.length === 0 && !me.container_ming.pais) return null;

      // 手牌里出现三麻不该有的牌（2万-8万）说明读错了，按异常处理
      for (const t of hand) {
        if (!T.isValidSanma(t)) return { error: '读到手牌外数据：' + t };
      }

      const isSanma = inst.player_datas.length === 3;
      if (!isSanma) return { error: '当前是四人麻将，本工具只支持三麻' };

      const melds = groupMelds(tileObjs(me.container_ming.pais));
      const kita = me.container_babei && me.container_babei.pais
        ? me.container_babei.pais.length
        : 0;
      const doraIndicators = tileObjs(inst.dora);

      // 场风：index_change 0=东 1=南
      const roundWind = (inst.index_change || 0) + 1;
      // 自风：庄家 = index_ju 对玩家数取模，自家座位号减庄家即自风
      const playerCount = isSanma ? 3 : 4;
      const dealer = (inst.index_ju || 0) % playerCount;
      const seatWind = ((inst.seat - dealer + playerCount) % playerCount) + 1;

      return {
        hand,
        melds,
        kita,
        doraIndicators,
        roundWind,
        seatWind,
      };
    } catch (e) {
      return { error: String((e && e.message) || e) };
    }
  }

  const api = { snapshot };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.SanmaData = api;
})(typeof window !== 'undefined' ? window : globalThis);
