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
| 提示「当前不是三麻对局」 | 本工具只支持三麻 |
| 提示「还没拿到座位信息」 | 脚本装得比对局开始时晚。刷新页面后重开一局 |
| 数字不对 / 不更新 | 雀魂协议又有变化。控制台执行 `localStorage.setItem('shd-debug','1')` 后刷新，进一局，把控制台里的 `[三麻手牌拆解]` 日志发给作者 |
| 浮窗挡到东西 | 拖标题栏挪走，位置会记住 |

## ⚠️ 使用风险（重要）

对局中使用任何实时读牌工具都**违反雀魂用户协议**，无论它给不给建议，被检测到都有封号可能。牌谱回放、观战等场景没有这个问题。是否在对局中使用，自己权衡。

## 开发说明（给以后维护的自己）

- 数据从哪来：新版雀魂是 WebGL 客户端，页面内部对象读不到了。脚本在页面最早阶段（`document-start`）接管 `window.WebSocket`，旁听对局消息流，按 liqi 协议解码。只读消息，不发送、不修改任何游戏数据。
- 代码结构：`src/` 里是源码（tiles 牌值 / analysis 拆解算法 / 20-protocol 帧与协议解码 / 30-data WebSocket 拦截与对局状态机 / 40-ui 浮窗 / 50-main 主循环），`build.sh` 把它们拼成单文件 `sanma-hand-display.user.js`（拼完的文件才是装进浏览器的那个）
- 跑测试：`node --test test/tiles.test.js test/analysis.test.js test/protocol.test.js`
- 模拟预览：`python3 test/preview_check.py`（不需要真开雀魂）
- 调试：控制台执行 `localStorage.setItem('shd-debug','1')` 后刷新，对局中会打印每条解码出的动作；`window.__SHD_LOG` 里存最近 300 条记录，可复制出来排查。关掉调试：`localStorage.removeItem('shd-debug')`
- 雀魂改版坏了怎么排查：先看控制台有没有 `[三麻手牌拆解] 运行异常` / `error` 记录，据此判断是帧格式变了还是动作字段变了，改 `src/20-protocol.js` 的字段号，跑测试和 `./build.sh` 重新生成
- 协议参考：帧头 `01/02/03`（通知/请求/响应）+ 小端消息号 + 外层 `{name,data}`；对局动作为通知 `lq.ActionPrototype`，`data` 先做固定 XOR 再按动作名解析
