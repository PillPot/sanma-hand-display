// 协议层：雀魂对局网络帧 → 解码后的动作事件（纯函数，不碰浏览器环境）。
//
// 帧格式：首字节 01=服务器通知 02=客户端请求 03=服务器响应；
// 请求/响应帧后面跟 2 字节小端消息号（用来把请求和响应配对）；
// 之后是 protobuf 外层 { name=1:string, data=2:bytes }，name 是方法名。
//
// 对局动作用通知 lq.ActionPrototype 下发：{ step=1, name=2:string, data=3:bytes }，
// data 先做一次固定 XOR 解码（社区称 wtf），再按 name 对应的消息结构解析。
(function (global) {
  'use strict';

  const FRAME = { NOTIFY: 1, REQUEST: 2, RESPONSE: 3 };

  const utf8 = new TextDecoder('utf-8');

  // ---------- 基础 protobuf 读取 ----------

  function readVarint(buf, pos) {
    let value = 0;
    let mul = 1;
    for (;;) {
      if (pos >= buf.length) throw new Error('varint 越界');
      const b = buf[pos++];
      value += (b & 0x7f) * mul;
      if (!(b & 0x80)) return [value, pos];
      mul *= 128;
      if (mul > Number.MAX_SAFE_INTEGER) throw new Error('varint 过长');
    }
  }

  // 读出一层 protobuf 字段：{ 字段号: [值...] }，varint 值给 number，带长度的给 Uint8Array
  function readFields(buf) {
    const out = {};
    let pos = 0;
    while (pos < buf.length) {
      let tag;
      [tag, pos] = readVarint(buf, pos);
      const field = Math.floor(tag / 8);
      const wire = tag & 7;
      if (field === 0) throw new Error('非法字段号 0');
      if (wire === 0) {
        let v;
        [v, pos] = readVarint(buf, pos);
        push(out, field, v);
      } else if (wire === 2) {
        let len;
        [len, pos] = readVarint(buf, pos);
        if (pos + len > buf.length) throw new Error('长度越界');
        push(out, field, buf.subarray(pos, pos + len));
        pos += len;
      } else if (wire === 1) {
        pos += 8;
      } else if (wire === 5) {
        pos += 4;
      } else {
        throw new Error('不支持的 wire 类型 ' + wire);
      }
    }
    return out;
  }

  function push(map, field, v) {
    (map[field] || (map[field] = [])).push(v);
  }

  function text(bytes) {
    return utf8.decode(bytes);
  }

  function firstNum(fields, n) {
    const a = fields[n];
    return a && typeof a[0] === 'number' ? a[0] : undefined;
  }

  function firstStr(fields, n) {
    const a = fields[n];
    return a && a[0] instanceof Uint8Array ? text(a[0]) : undefined;
  }

  // 兼容两种写法：逐个 varint 或 packed 成一整段
  function numList(fields, n) {
    const out = [];
    for (const v of fields[n] || []) {
      if (typeof v === 'number') {
        out.push(v);
      } else {
        let pos = 0;
        while (pos < v.length) {
          let x;
          [x, pos] = readVarint(v, pos);
          out.push(x);
        }
      }
    }
    return out;
  }

  // ---------- 牌值列表 ----------
  // 现役协议是逐个字符串（"3m"）；老格式可能是 "1199m19p..." 的紧凑写法，都兼容。

  function splitCompact(s) {
    const out = [];
    let digits = '';
    for (const ch of s) {
      if (ch >= '0' && ch <= '9') {
        digits += ch;
      } else if ('mpsz'.indexOf(ch) >= 0) {
        for (const d of digits) out.push(d + ch);
        digits = '';
      } else {
        return null;
      }
    }
    return digits === '' && out.length > 0 ? out : null;
  }

  function tileList(values) {
    const out = [];
    for (const v of values) {
      if (!(v instanceof Uint8Array)) continue;
      const s = text(v);
      if (/^[0-9][mpsz]$/.test(s)) {
        out.push(s);
      } else if (/\s/.test(s)) {
        out.push.apply(out, s.split(/\s+/).filter(Boolean));
      } else {
        const compact = splitCompact(s);
        if (compact) out.push.apply(out, compact);
      }
    }
    return out;
  }

  function tileListOf(fields, n) {
    return tileList(fields[n] || []);
  }

  function firstTile(fields, n) {
    const list = tileListOf(fields, n);
    return list.length ? list[0] : undefined;
  }

  // ---------- 帧与外层 ----------

  function decodeWrapper(buf) {
    const f = readFields(buf);
    return {
      name: firstStr(f, 1) || '',
      data: f[2] && f[2][0] instanceof Uint8Array ? f[2][0] : new Uint8Array(0),
    };
  }

  /**
   * 解析一个 WebSocket 二进制帧。
   * 返回 null 表示帧类型不认识（忽略）；抛错表示数据本身不合法。
   */
  function parseFrame(buf) {
    if (!buf || !buf.length) throw new Error('空帧');
    const type = buf[0];
    let pos = 1;
    let id = null;
    if (type === FRAME.REQUEST || type === FRAME.RESPONSE) {
      if (buf.length < 3) throw new Error('帧长度不足');
      id = buf[1] | (buf[2] << 8);
      pos = 3;
    } else if (type !== FRAME.NOTIFY) {
      return null;
    }
    const w = decodeWrapper(buf.subarray(pos));
    return { type, id, name: w.name.replace(/^\./, ''), data: w.data };
  }

  // ---------- 动作解码 ----------

  // ActionPrototype.data 的固定异或（XOR 对称，加解密同一个函数）
  const WTF_KEYS = [0x84, 0x5e, 0x4e, 0x42, 0x39, 0xa2, 0x1f, 0x60, 0x1c];

  function wtfDecode(buf) {
    const out = new Uint8Array(buf.length);
    const base = (23 ^ buf.length) & 0xff;
    for (let i = 0; i < buf.length; i++) {
      out[i] = buf[i] ^ ((base + 5 * i + WTF_KEYS[i % 9]) & 0xff);
    }
    return out;
  }

  function decodeActionPrototype(buf) {
    const f = readFields(buf);
    return {
      step: firstNum(f, 1) || 0,
      name: firstStr(f, 2) || '',
      data: f[3] && f[3][0] instanceof Uint8Array ? f[3][0] : new Uint8Array(0),
    };
  }

  function decodeReqAuthGame(buf) {
    return { accountId: firstNum(readFields(buf), 1) };
  }

  function decodeResAuthGame(buf) {
    const f = readFields(buf);
    return { seatList: numList(f, 3) };
  }

  /**
   * 按动作名解析一份（已做过 XOR 解码的）动作数据。
   * 字段编号来自社区维护的 liqi 协议定义；解析只取需要的字段，其余字段自动跳过。
   */
  function decodeAction(name, buf) {
    const f = readFields(buf);
    switch (name) {
      case 'ActionNewRound': {
        const dorasNew = tileListOf(f, 14);
        return {
          kind: 'newRound',
          chang: firstNum(f, 1) || 0,
          ju: firstNum(f, 2) || 0,
          ben: firstNum(f, 3) || 0,
          tiles: tileListOf(f, 4),
          doras: dorasNew.length ? dorasNew : tileListOf(f, 5),
        };
      }
      case 'ActionDealTile':
        return {
          kind: 'dealTile',
          seat: firstNum(f, 1),
          tile: firstTile(f, 2),
          left: firstNum(f, 3),
          doras: tileListOf(f, 6),
        };
      case 'ActionDiscardTile':
        return {
          kind: 'discardTile',
          seat: firstNum(f, 1),
          tile: firstTile(f, 2),
          isLiqi: firstNum(f, 3) === 1,
          moqie: firstNum(f, 5) === 1,
          isWLiqi: firstNum(f, 9) === 1,
          doras: tileListOf(f, 8),
        };
      case 'ActionChiPengGang':
        return {
          kind: 'chiPengGang',
          seat: firstNum(f, 1),
          actionType: firstNum(f, 2),
          tiles: tileListOf(f, 3),
        };
      case 'ActionAnGangAddGang':
        return {
          kind: 'anGangAddGang',
          seat: firstNum(f, 1),
          actionType: firstNum(f, 2),
          tiles: tileListOf(f, 3),
          doras: tileListOf(f, 6),
        };
      case 'ActionBaBei':
        return {
          kind: 'baBei',
          seat: firstNum(f, 1),
          doras: tileListOf(f, 6),
        };
      case 'ActionHule':
      case 'ActionNoTile':
      case 'ActionLiuJu':
        return { kind: 'end' };
      default:
        return { kind: 'unknown', name };
    }
  }

  const api = {
    FRAME,
    parseFrame,
    wtfDecode,
    decodeActionPrototype,
    decodeAction,
    decodeReqAuthGame,
    decodeResAuthGame,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.SanmaProtocol = api;
})(typeof window !== 'undefined' ? window : globalThis);
