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
