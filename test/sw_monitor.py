"""附着到雀魂的 Service Worker，监听其中的 WebSocket 对局流量。"""
import json
import subprocess
import sys
import time

import websocket

DURATION = int(sys.argv[1]) if len(sys.argv) > 1 else 60


def main():
    raw = subprocess.check_output(["curl", "-s", "http://localhost:9222/json/version"])
    info = json.loads(raw)
    ws = websocket.create_connection(info["webSocketDebuggerUrl"], timeout=5, suppress_origin=True)

    next_id = [0]

    def send(method, params=None, session_id=None):
        next_id[0] += 1
        msg = {"id": next_id[0], "method": method, "params": params or {}}
        if session_id:
            msg["sessionId"] = session_id
        ws.send(json.dumps(msg))
        return next_id[0]

    def wait_result(want_id, timeout=8):
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                msg = json.loads(ws.recv())
            except websocket.WebSocketTimeoutException:
                continue
            if msg.get("id") == want_id:
                return msg
        raise TimeoutError(f"等待响应 {want_id} 超时")

    # 找 Service Worker 目标
    tid = send("Target.getTargets")
    targets = wait_result(tid)["result"]["targetInfos"]
    sw = next(
        (t for t in targets if t["type"] == "service_worker" and "maj-soul" in t["url"]),
        None,
    )
    if not sw:
        print("没找到雀魂 Service Worker，当前目标：")
        for t in targets:
            print(f'  [{t["type"]}] {t["url"][:70]}')
        return
    print(f"Service Worker: {sw['url'][:70]}")

    tid = send("Target.attachToTarget", {"targetId": sw["targetId"], "flatten": True})
    sw_session = wait_result(tid)["result"]["sessionId"]
    tid = send("Network.enable", session_id=sw_session)
    wait_result(tid)
    print(f"已附着，开始监听 {DURATION} 秒……")

    frames_in, frames_out, ws_urls = [], [], []
    deadline = time.time() + DURATION
    ws.settimeout(0.5)
    while time.time() < deadline:
        try:
            msg = json.loads(ws.recv())
        except websocket.WebSocketTimeoutException:
            continue
        if "method" not in msg or msg.get("sessionId") != sw_session:
            continue
        m, p = msg["method"], msg.get("params", {})
        if m == "Network.webSocketCreated":
            ws_urls.append(p.get("url", ""))
        elif m in ("Network.webSocketFrameReceived", "Network.webSocketFrameSent"):
            data = p.get("response", {}).get("payloadData", "")
            rec = {
                "dir": "in" if m.endswith("Received") else "out",
                "op": p.get("response", {}).get("opcode"),
                "len": len(data),
                "head": data[:100],
            }
            (frames_in if rec["dir"] == "in" else frames_out).append(rec)

    print(f"\n{DURATION}秒内: WS连接 {len(ws_urls)}, 收 {len(frames_in)} 帧, 发 {len(frames_out)} 帧")
    for u in ws_urls[:5]:
        print("  WS:", u[:90])
    print("\n收到的帧样例:")
    for f in frames_in[:12]:
        print(f'  {f["dir"]} op={f["op"]} len={f["len"]} head={f["head"]!r}')

    with open("/tmp/shd-frames.json", "w", encoding="utf-8") as fh:
        json.dump({"wsUrls": ws_urls, "in": frames_in, "out": frames_out}, fh, ensure_ascii=False)
    print("\n完整数据已存 /tmp/shd-frames.json")


if __name__ == "__main__":
    main()
