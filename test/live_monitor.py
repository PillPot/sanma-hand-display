"""启动受控测试浏览器：注入最新脚本，监控对局消息，把状态写到 /tmp/shd-status.json。

给自动化核对用：脚本常驻后台，浏览器窗口可以人工操作（开局、出牌），
监控循环持续记录 snapshot 和解码出的动作流。
"""
import json
import pathlib
import time

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
BUILD = (ROOT / "sanma-hand-display.user.js").read_text(encoding="utf-8")
STATUS = pathlib.Path("/tmp/shd-status.json")
CONSOLE = pathlib.Path("/tmp/shd-console.log")


def write_status(obj):
    STATUS.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")


def main():
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            "/tmp/shd-profile",
            headless=False,
            viewport={"width": 720, "height": 540},
            args=["--remote-debugging-port=9222", "--window-size=740,600"],
        )
        ctx.add_init_script(BUILD)  # 等价油猴的 document-start 注入
        page = ctx.pages[0] if ctx.pages else ctx.new_page()

        # 控制台日志文件保持打开，进程结束前不关
        f = CONSOLE.open("a", encoding="utf-8")

        def on_console(m):
            try:
                f.write("[%s] %s\n" % (m.type, m.text))
                f.flush()
            except Exception:
                pass

        page.on("console", on_console)

        try:
            page.goto("https://game.maj-soul.com/1/", wait_until="domcontentloaded", timeout=60000)
            page.wait_for_timeout(15000)
            info = page.evaluate(
                """() => ({
                    url: location.href,
                    title: document.title,
                    canvases: document.querySelectorAll('canvas').length,
                    divs: document.querySelectorAll('div').length,
                    hasSanmaData: typeof window.SanmaData !== 'undefined',
                    logLen: (window.__SHD_LOG || []).length,
                    logTail: (window.__SHD_LOG || []).slice(-8),
                    bodyText: (document.body && document.body.innerText || '').slice(0, 400),
                })"""
            )
        except Exception as e:
            write_status({"phase": "goto-error", "error": str(e)})
            print("打开雀魂失败:", str(e)[:300], flush=True)
            return

        write_status({"phase": "launched", "info": info})
        print(json.dumps(info, ensure_ascii=False), flush=True)

        start = time.time()
        while time.time() - start < 3600:
            try:
                data = page.evaluate(
                    """() => ({
                        url: location.href,
                        snap: window.SanmaData
                            ? (() => { try { return window.SanmaData.snapshot(); } catch (e) { return { error: String(e) }; } })()
                            : 'no-script',
                        actions: (window.__SHD_LOG || []).filter(e => e.type === 'action').slice(-60),
                        errors: (window.__SHD_LOG || []).filter(e => e.type === 'error').slice(-10),
                    })"""
                )
                write_status({"phase": "running", **data})
            except Exception as e:
                write_status({"phase": "error", "error": str(e)})
            time.sleep(2)


if __name__ == "__main__":
    main()
