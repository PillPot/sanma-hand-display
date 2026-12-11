"""预览页截图：验证浮窗在三个模拟场景下的渲染。"""
import pathlib

from playwright.sync_api import sync_playwright

BASE = pathlib.Path(__file__).parent.parent
URL = (BASE / "test" / "preview.html").as_uri()
OUT = pathlib.Path("/tmp")

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={"width": 1280, "height": 800})
    page.goto(URL)
    page.wait_for_timeout(900)  # 等轮询循环至少跑一轮
    page.screenshot(path=str(OUT / "shd-1.png"))

    page.click("#toolbar button:nth-child(2)")
    page.wait_for_timeout(700)
    page.screenshot(path=str(OUT / "shd-2.png"))

    page.click("#toolbar button:nth-child(3)")
    page.wait_for_timeout(700)
    page.screenshot(path=str(OUT / "shd-3.png"))

    browser.close()
    print("截图完成：/tmp/shd-1.png /tmp/shd-2.png /tmp/shd-3.png")
