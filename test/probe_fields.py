"""无登录、无窗口验证：拉取雀魂当前网页版代码，核对数据层依赖的字段名。"""
from playwright.sync_api import sync_playwright

# 数据层依赖的全部游戏内部字段/方法名（来自参考项目推断）
FIELDS = [
    "DesktopMgr",
    "mainrole",
    "container_ming",
    "container_babei",
    "container_qipai",
    "player_datas",
    "index_change",
    "index_ju",
    "localPosition2Seat",
    "dora",
]

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page()
    page.goto("https://game.maj-soul.com/1/")
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(5000)  # 等游戏资源继续加载

    probe = page.evaluate(
        """() => ({
            hasView: typeof view !== 'undefined',
            hasDesktopMgr: typeof view !== 'undefined' && !!view.DesktopMgr,
            hasLaya: typeof Laya !== 'undefined',
            title: document.title,
        })"""
    )
    print("页面环境:", probe)

    result = page.evaluate(
        """async (fields) => {
            const entries = performance.getEntriesByType('resource')
                .map(e => e.name)
                .filter(u => u.endsWith('.js') || u.includes('.js?'));
            const urls = [...new Set(entries)];
            let allText = '';
            let fetched = 0;
            for (const url of urls) {
                try {
                    const r = await fetch(url);
                    const t = await r.text();
                    if (t.length > 1000) { allText += t; fetched++; }
                } catch (e) { /* 跨域等拉不到的跳过 */ }
            }
            const found = {};
            for (const f of fields) found[f] = allText.includes(f);
            return {
                jsUrls: urls.length,
                fetched,
                totalKB: Math.round(allText.length / 1024),
                found,
                missing: fields.filter(f => !allText.includes(f)),
            };
        }""",
        FIELDS,
    )
    print("代码核对结果:", result)
    browser.close()
