# 三麻手牌拆解浮窗

雀魂（国际中文服）三麻专用的浏览器油猴脚本。对局中在屏幕左上角显示一个浮窗，实时把自家手牌拆开给你看：哪些是面子、对子、两面、嵌张、边张、单张，字牌各是什么风/役，宝牌有几张，已经成立了哪些役。

**只看信息，不给建议。** 打哪张，你自己定。

## 适用环境

- 系统：Windows
- 浏览器：Chrome（同内核的 Edge 也可以）
- 网站：雀魂国际中文服网页版，`game.maj-soul.com` 或 `game.maj-soul.net`
- 对局类型：只支持三麻。四麻会提示不支持
- 牌谱回放、观战不显示——脚本只处理实时对局的数据

## 安装（Windows + Chrome）

**第 1 步：装 Tampermonkey（油猴）**

- 能访问 Chrome 应用商店：[点这里](https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo)，点「添加至 Chrome」→「添加扩展程序」
- 访问不了商店：去 [tampermonkey.net](https://www.tampermonkey.net/) 下载安装包，解压后在 Chrome 地址栏打开 `chrome://extensions`，右上角打开「开发者模式」，把解压出来的文件拖进页面安装

**第 2 步：装脚本**

装好 Tampermonkey 后，打开下面这个链接，Tampermonkey 会自动弹出安装页，点「安装」：

```
https://raw.githubusercontent.com/PillPot/sanma-hand-display/main/sanma-hand-display.user.js
```

如果打开是满屏代码、没有出现安装页：说明 Tampermonkey 没装好或被禁用了，先检查第 1 步。

**第 3 步：确认能用**

打开雀魂国际中文服，进一局三麻对局，屏幕左上角出现「手牌拆解」浮窗就成功了。

建议第一次先开**友人场三麻 + 电脑**试一局：不进段位、不影响排名，确认读数正确再实战。

## 用起来

- 浮窗只在三麻对局中出现，回到大厅自动隐藏
- 浮窗挡住东西时，按住标题栏拖动即可，位置会记住
- 每摸一张、打一张都会实时更新，不用手动刷新

## 浮窗里显示什么

- **拆解块**：面子（顺子/刻子）、对子、两面、嵌张（会提示缺哪张）、边张、单张。成型的面子和对子带底色高亮
- **字牌标注**：中发白标「役」，场风、自风、客风分开标，北标「可拔」
- **宝牌**：总数 + 明细（指示牌命中几张 / 红宝几张 / 拔北几张）
- **已成立的役**：役牌、断幺九、清一色/混一色构成、对对和构成、七对子进度
- **统计行**：面子 X、对子 X、搭子 X、单张 X，数搭子组数用

## 常见问题

| 现象 | 处理 |
|------|------|
| 浮窗不出现 | 确认玩的是国际中文服域名（game.maj-soul.com / game.maj-soul.net）；确认 Tampermonkey 里本脚本处于启用状态；刷新页面；按 F12 看控制台有没有报错 |
| 篡改猴图标提示「没有访问此页面的权限」 | Chrome 没给扩展网站权限。打开 `chrome://extensions` → 篡改猴「详情」→「网站访问权限」选「在所有网站上」；如果详情页里有「允许用户脚本 / Allow user scripts」开关（要先打开右上角「开发者模式」才显示），也一起打开。设置完把游戏页面关掉重开 |
| 安装链接打不开 / 一直转圈 | 国内网络访问 GitHub 可能需要代理。也可以手动装：打开 [仓库里的脚本文件](https://github.com/PillPot/sanma-hand-display/blob/main/sanma-hand-display.user.js)，点右上角 Raw，全选复制；点 Tampermonkey 图标 →「添加新脚本」，把模板全删掉、粘贴进去，Ctrl+S 保存 |
| 提示「当前不是三麻对局」 | 本工具只支持三麻 |
| 提示「还没拿到座位信息」 | 脚本加载比对局开始晚（比如对局中才装、刷新页面）。退出这局重开一局；如果经常出现，把浏览器彻底关掉重开 |
| 数字不对 / 不更新 | 多半是雀魂协议又变了。看下面的「调试」 |
| 浮窗挡到东西 | 拖标题栏挪走，位置会记住 |

## 更新

脚本自带更新地址，Tampermonkey 会定期检查新版本并提示更新。也可以随时重新打开上面的安装链接手动更新。

## ⚠️ 使用风险（重要）

对局中使用任何实时读牌工具都**违反雀魂用户协议**，无论它给不给建议，被检测到都有封号可能。牌谱回放、观战没有这个问题。是否在对局中使用，自己权衡。开发调试建议只开友人房用电脑。

## 开发说明（给以后维护的自己）

- **数据从哪来**：新版雀魂是 WebGL 客户端，页面内部对象读不到。脚本在页面最早阶段（`document-start`）接管 `window.WebSocket`，旁听对局消息流，按 liqi 协议解码。只读消息：不发送、不修改任何游戏数据
- **代码结构**：`src/` 里是源码（tiles 牌值 / analysis 拆解算法 / 20-protocol 帧与协议解码 / 30-data WebSocket 拦截与对局状态机 / 40-ui 浮窗 / 50-main 主循环），`build.sh` 把它们拼成单文件 `sanma-hand-display.user.js`（拼完的文件才是装进浏览器的那个）
- **跑测试**：`node --test test/tiles.test.js test/analysis.test.js test/protocol.test.js`
- **真机联调**：`python3 test/live_monitor.py`（用 `/tmp/shd-profile` 的登录状态开受控浏览器，注入最新脚本，状态写到 `/tmp/shd-status.json`）
- **调试**：对局中在 F12 控制台执行 `localStorage.setItem('shd-debug','1')` 后刷新，控制台会打印每条解码出的动作；`window.__SHD_LOG` 存最近 300 条记录，可 `copy(JSON.stringify(__SHD_LOG))` 复制出来排查。关掉调试：`localStorage.removeItem('shd-debug')`
- **雀魂改版坏了怎么排查**：先看控制台有没有 `[三麻手牌拆解]` 的 error 记录，据此判断是帧格式变了还是动作字段变了，改 `src/20-protocol.js` 的字段号，跑测试和 `./build.sh` 重新生成
- **协议参考**：帧头 `01/02/03`（通知/请求/响应）+ 小端消息号 + 外层 `{name,data}`；对局动作为通知 `lq.ActionPrototype`，`data` 先做固定 XOR 再按动作名解析
