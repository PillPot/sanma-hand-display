"""底层网络监听：通过 CDP 记录页面上所有 WebSocket 与 HTTP 活动，写到 /tmp/shd-net.log。"""
import json
import time

from playwright.sync_api import sync_playwright

LOG = "/tmp/shd-net.log"


def main():
    with sync_playwright() as p:
        browser = p.chromium.connect_over_cdp("http://localhost:9222")
        page = next(pg for pg in browser.contexts[0].pages if "maj-soul" in pg.url)
        cdp = browser.contexts[0].new_cdp_session(page)

        def emit(kind, data):
            with open(LOG, "a", encoding="utf-8") as f:
                f.write(json.dumps({"t": time.time(), "kind": kind, **data}, ensure_ascii=False) + "\n")

        cdp.on(
            "Network.webSocketCreated",
            lambda e: emit("ws_created", {"url": e.get("url", ""), "id": e.get("requestId")}),
        )
        cdp.on(
            "Network.webSocketFrameReceived",
            lambda e: emit("ws_in", {
                "id": e.get("requestId"),
                "op": e.get("response", {}).get("opcode"),
                "len": len(e.get("response", {}).get("payloadData", "")),
                "head": e.get("response", {}).get("payloadData", "")[:120],
            }),
        )
        cdp.on(
            "Network.webSocketFrameSent",
            lambda e: emit("ws_out", {
                "id": e.get("requestId"),
                "op": e.get("response", {}).get("opcode"),
                "len": len(e.get("response", {}).get("payloadData", "")),
                "head": e.get("response", {}).get("payloadData", "")[:120],
            }),
        )
        cdp.on(
            "Network.responseReceived",
            lambda e: emit("http", {"url": e.get("response", {}).get("url", "")[:150]}),
        )
        cdp.send("Network.enable")

        # 每 30 秒记录一次所有 target（看有没有 worker）
        browser_cdp = browser.new_browser_cdp_session()
        for _ in range(20):  # 共 10 分钟
            try:
                infos = browser_cdp.send("Target.getTargets")["targetInfos"]
                kinds = [i["type"] for i in infos]
                emit("targets", {"list": sorted(set(kinds)), "count": len(infos)})
            except Exception:
                pass
            time.sleep(30)


if __name__ == "__main__":
    main()
