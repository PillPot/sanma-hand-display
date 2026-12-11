"""预览页 DOM 断言：验证浮窗内容与样式（比截图更硬的验证）。"""
import pathlib

from playwright.sync_api import sync_playwright

BASE = pathlib.Path(__file__).parent.parent
URL = (BASE / "test" / "preview.html").as_uri()

EXPECTED = {
    # 2p×3 组成刻子后，1p 成为单张（面子优先，行为正确）
    1: [
        "手牌拆解",
        "面子", "2饼 2饼 2饼", "3饼 4饼 5饼", "6条 6条 6条", "中 中 中",
        "单张", "1饼", "8饼",
        "字牌", "中·役",
        "宝牌", "1 张", "指示1 红0 北0",
        "役", "役牌·中",
        "统计", "面子4 对子0 搭子0 单张2",
    ],
    2: [
        "手牌拆解",
        "面子", "2饼 2饼 2饼", "3饼 4饼 红五饼", "6饼 7饼 8饼",
        "单张", "5饼",
        "宝牌", "3 张", "指示2 红1 北0",
        "役", "断幺九", "清一色（饼）",
        "统计", "面子3 对子0 搭子0 单张1",
    ],
    3: [
        "手牌拆解",
        "面子", "东 东 东", "·副露",
        "嵌张", "2饼 4饼", "缺3",
        "单张", "1万", "9万", "白",
        "字牌", "白·役",
        "宝牌", "2 张", "北2",
        "役", "役牌·东（场风）",
        "统计", "面子1 对子0 搭子1 单张3",
    ],
}

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={"width": 1280, "height": 800})
    page.goto(URL)
    page.wait_for_timeout(900)

    panel = page.locator("#shd-panel")
    for n in (1, 2, 3):
        page.click(f"#toolbar button:nth-child({n})")
        page.wait_for_timeout(700)
        text = panel.inner_text()
        missing = [e for e in EXPECTED[n] if e not in text]
        if missing:
            print(f"场景{n} 缺少: {missing}")
            print("实际内容:\n" + text)
        else:
            print(f"场景{n} ✓ 内容全部命中")

    # 样式检查：白字、黑描边阴影、左上角定位
    color = panel.evaluate("el => getComputedStyle(el).color")
    shadow = panel.evaluate("el => getComputedStyle(el).textShadow")
    left = panel.evaluate("el => el.offsetLeft")
    top = panel.evaluate("el => el.offsetTop")
    has_outline = "rgb(0, 0, 0)" in shadow or "#000" in shadow
    print(f"样式: color={color}, 有描边阴影={has_outline}, 位置=({left},{top})")

    browser.close()
