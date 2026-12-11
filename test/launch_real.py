"""启动受控 Chrome（带调试端口 + 独立用户目录），打开雀魂国际中文服。

之后用 connect_over_cdp 附着到同一个浏览器做字段核对和脚本注入。
保持进程存活，直到被手动停止。
"""
import time

from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(
        "/tmp/shd-profile",
        headless=False,
        viewport={"width": 1440, "height": 900},
        args=["--remote-debugging-port=9222", "--window-size=1440,900"],
    )
    page = ctx.pages[0] if ctx.pages else ctx.new_page()
    page.goto("https://game.maj-soul.com/1/")
    print("浏览器已启动并打开雀魂国际中文服", flush=True)
    while True:
        time.sleep(60)
