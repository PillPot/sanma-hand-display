"""附着到已登录的受控浏览器，做真实数据核对 + 注入脚本验证浮窗。"""
import json
import pathlib
import sys

from playwright.sync_api import sync_playwright

BUILD = pathlib.Path(__file__).parent.parent / "sanma-hand-display.user.js"

with sync_playwright() as p:
    browser = p.chromium.connect_over_cdp("http://localhost:9222")
    ctx = browser.contexts[0]
    page = next((pg for pg in ctx.pages if "maj-soul" in pg.url), None)
    if page is None:
        print("没找到雀魂页面，当前页面:", [pg.url for pg in ctx.pages])
        sys.exit(1)
    page.bring_to_front()

    # ---- 1) 只读探测：游戏内部真实字段 ----
    raw = page.evaluate(
        """() => {
            const r = {};
            try {
                r.hasView = typeof view !== 'undefined';
                r.hasDesktopMgr = r.hasView && !!view.DesktopMgr;
                r.hasInst = r.hasDesktopMgr && !!view.DesktopMgr.Inst;
                if (r.hasInst) {
                    const i = view.DesktopMgr.Inst;
                    r.playerCount = i.player_datas && i.player_datas.length;
                    r.handLen = i.mainrole && i.mainrole.hand ? i.mainrole.hand.length : 0;
                    r.handSample = i.mainrole && i.mainrole.hand
                        ? i.mainrole.hand.slice(0, 4).map(t => String(t.val)) : null;
                    r.doraRaw = Array.isArray(i.dora)
                        ? i.dora.slice(0, 4).map(d => String(d && d.val !== undefined ? d.val : d)) : null;
                    r.seat = i.seat;
                    r.index_change = i.index_change;
                    r.index_ju = i.index_ju;
                    const me = i.players && i.players[0];
                    r.hasMing = !!(me && me.container_ming);
                    r.mingLen = me && me.container_ming && me.container_ming.pais ? me.container_ming.pais.length : 0;
                    r.mingSample = me && me.container_ming && me.container_ming.pais
                        ? me.container_ming.pais.slice(0, 3).map(t => String(t.val)) : null;
                    r.babeiLen = me && me.container_babei && me.container_babei.pais ? me.container_babei.pais.length : 0;
                }
            } catch (e) { r.err = String(e); }
            return r;
        }"""
    )
    print("【游戏内部字段探测】")
    print(json.dumps(raw, ensure_ascii=False, indent=2))

    if not raw.get("hasInst"):
        print("\n对局/回放对象还没建立（可能回放还没开始播放），先点一下播放再重跑。")
        sys.exit(0)

    # ---- 2) 注入完整脚本（已注入过就跳过，避免重复轮询） ----
    already = page.evaluate("() => !!window.SanmaData")
    if already:
        print("\n脚本已在运行，跳过注入")
    else:
        page.add_script_tag(content=BUILD.read_text(encoding="utf-8"))
        print("\n脚本已注入")
    page.wait_for_timeout(1200)

    # ---- 3) 端到端核对：面板内容 vs 游戏原始数据 ----
    check = page.evaluate(
        """() => {
            const snap = window.SanmaData.snapshot();
            if (snap && snap.error) return { snapError: snap.error };
            const r = window.SanmaAnalysis.analyze(snap);
            const panel = document.getElementById('shd-panel');
            return {
                hand: snap.hand,
                melds: snap.melds,
                kita: snap.kita,
                roundWind: snap.roundWind,
                seatWind: snap.seatWind,
                doraIndicators: snap.doraIndicators,
                blocks: r.blocks.map(b => ({ type: b.type, meld: !!b.meld, tiles: b.tiles })),
                stats: r.stats,
                dora: r.dora,
                yaku: r.yaku,
                honorTags: r.honorTags,
                panelText: panel ? panel.innerText : '(浮窗不存在)',
            };
        }"""
    )
    print("\n【脚本视角的完整状态】")
    print(json.dumps(check, ensure_ascii=False, indent=2))

    if "snapError" in check:
        print("\n快照读取失败:", check["snapError"])
        sys.exit(1)

    # 不变量：块的牌总数 == 手牌 + 副露牌总数
    block_tiles = sum(len(b["tiles"]) for b in check["blocks"])
    hand_and_melds = len(check["hand"]) + sum(len(m) for m in check["melds"])
    print(f"\n【核对】块内牌数 {block_tiles} == 手牌+副露 {hand_and_melds} ->",
          "通过" if block_tiles == hand_and_melds else "不一致！")

    # 面板确实渲染了
    ok_panel = "手牌拆解" in check["panelText"] and "宝牌" in check["panelText"]
    print("【核对】浮窗渲染 ->", "通过" if ok_panel else "失败")

    page.screenshot(path="/tmp/shd-real.png")
    print("\n截图：/tmp/shd-real.png（可以自己打开看浮窗效果）")
