# 三麻手牌拆解浮窗

雀魂（国际中文服）三麻专用的浏览器油猴脚本：对局中在左上角浮窗实时显示自家手牌的搭子拆解和役信息。**只显示信息，不给任何切牌建议**——怎么打，你自己定。

## 显示什么

- **拆解块**：面子（顺子/刻子）、对子、两面、嵌张（会提示缺哪张）、边张、单张——成型的面子和对子带底色高亮，连着的牌一眼分清
- **字牌标注**：中发白标「役」，场风、自风、客风分开标，北标「可拔」
- **宝牌**：总数 + 明细（指示牌命中几张 / 红宝几张 / 拔北几张）
- **已成立的役**：役牌、断幺九、清一色/混一色构成、对对和构成、七对子进度
- **统计行**：面子 X 对子 X 搭子 X 单张 X（数搭子组数用）

浮窗可以整体拖动（拖标题栏），位置会记住；不在对局时自动隐藏。

## Windows 安装（Chrome）

1. **装 Tampermonkey（油猴）**
   - 能访问 Chrome 应用商店：[商店直链](https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo)，点「添加至 Chrome」
   - 访问不了商店：去 [tampermonkey.net](https://www.tampermonkey.net/) 官网下载安装包，解压后在 `chrome://extensions` 打开「开发者模式」拖入安装
2. **装本脚本**：在浏览器打开下面的链接，Tampermonkey 会自动弹出安装页，点「安装」：

   ```
   https://raw.githubusercontent.com/PillPot/sanma-hand-display/main/sanma-hand-display.user.js
   ```

3. **验证**：打开雀魂国际中文服（`game.maj-soul.com` 或 `game.maj-soul.net`），进一场三麻对局，左上角出现「手牌拆解」浮窗即成功

## 更新

脚本带了自动更新地址，Tampermonkey 会定期检查；发现新版会提示你更新。也可以随时重新打开上面的安装链接手动更新。

## 常见问题

| 现象 | 处理 |
|------|------|
| 浮窗不出现 | 确认玩的是国际中文服域名；刷新页面；按 F12 看控制台有没有报错 |
| 提示「雀魂可能改版了，脚本需要更新」 | 雀魂更新后内部字段变了，去仓库看有没有新版本 |
| 提示「当前是四人麻将」 | 本工具只支持三麻 |
| 浮窗挡到东西 | 拖标题栏挪走，位置会记住 |

## ⚠️ 使用风险（重要）

对局中使用任何实时读牌工具都**违反雀魂用户协议**，无论它给不给建议，被检测到都有封号可能。牌谱回放、观战等场景没有这个问题。是否在对局中使用，自己权衡。

## 开发说明（给以后维护的自己）

- 代码结构：`src/` 里是源码（tiles 牌值 / analysis 拆解算法 / data 读游戏状态 / ui 浮窗 / main 主循环），`build.sh` 把它们拼成单文件 `sanma-hand-display.user.js`（拼完的文件才是装进浏览器的那个）
- 跑测试：`node --test test/tiles.test.js test/analysis.test.js`
- 模拟预览：`python3 test/preview_check.py`（不需要真开雀魂）
- 雀魂改版坏了怎么排查：先开雀魂按 F12，在控制台输 `view.DesktopMgr.Inst` 看字段名变了没，改 `src/30-data.js` 里对应的字段，跑 `./build.sh` 重新生成
