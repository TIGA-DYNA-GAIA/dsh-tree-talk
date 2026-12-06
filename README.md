# TreeTalk · 树语

> 把线性的 DeepSeek Harness 对话变成一张可回看的思考图：**连线决定模型下一次能读到什么**；需要留档时，把选中的枝条整理进 Obsidian。

![树页](docs/tree.png)

## 它解决的问题

对话越长越难回看；上下文从哪来、被什么污染了、哪一步最贵，全都看不见；做笔记靠复制粘贴，进库以后没有结构。

TreeTalk 把每个回合长成一个「泡泡」，并且把三件原本不可见的事变成可操作的东西：

| 原本看不见 | TreeTalk 里 |
| --- | --- |
| 这次请求到底带了多少上下文 | 画布上的线：实线＝整段上游，虚线＝只引用一句，断开＝不进来 |
| 上下文被前面的回答污染了 | 上游一变，下游泡泡亮橙点（它的答案是对着旧上游写的） |
| 这次思考花了多少 | 每回合的耗时与工具次数；`Σ` 给出合计、平均、最贵三步 |

## 装什么、在哪看到

插件把「🌳 树」注册进**对话区的切换页**（和聊天 / 轨迹 / 上下文并列），不是侧边栏抽屉。

```bash
# 从 GitHub 装（构建产物已提交，无需 build）
dsh plugin --profile web add github:TIGA-DYNA-GAIA/dsh-tree-talk
# 或安装后把插件目录并入你的 profile，重启 dsh
```

## 能做什么

**看**
- 思维导图布局：一条主链就是一根竖线，有分支才横向铺开
- 拖动摆位（8px 吸附）并持久化：记得它在下边，就真的在下边
- 缩放 0.4–2.0、拖空白处平移、`⟲` 一键回到自动布局、`⤡` 全部收起
- 搜索：命中亮、其余暗下去，`Enter` 逐个跳转
- 多会话浏览：下拉切换任意会话的树（只读）
- `Σ` 成本概览：合计耗时、工具次数、平均，最贵三步可点击跳转

**判**
- 每个泡泡 = 问题（灰）+ 模型总结的一句话（深）；双击看原文全文
- 上游改动 → 下游亮橙点（上下文指纹对不上）
- `⏱` 标出整棵树最贵的一步
- `✔ 成立` / `⚠ 存疑`：给人一个落笔的地方，导出时带上

**问**
- `↩ 继续`：把这一支的上下文排进输入队列
- `问`：带着这一支问一句，答案作为真实回合挂在这颗下面
- `🌿 插一句`：旁支，问完自动回主干
- `⑃ 发散`：把选中的几支并成一份上下文问一次，答案落成画布节点
- `❓为什么`：对结论追问依据（依据 / 推理链 / 不确定处），答案作为子节点
- `👁 上下文`：发送前看清模型将读到什么、多少字、实线几段、引用几支

**改**
- 点连线循环切换：实线 → 虚线 → 断开 → 实线
- `⇄ 引用选中`：把另一支（连带它的上游）拉进上下文，画布上一条蓝色点线；引用自己的下游会被拒（防环）
- 便签、分组框（Shift 多选 → `▦` 成组）
- 画布节点可删、可 `↻ 重新生成`（旧答案留档、重置指纹）；会话回合只能隐藏

**出**
- `⤓` 导出：选范围（整支 / 只这一个）、选分类（**只列库里真实存在的目录**，也可由模型提议新分类，人点「写进库」才建目录）、`✨ 让模型建议`标题与标签、`写新笔记`或`追加到已有`
- 笔记自带来源：frontmatter、`构成：会话回合 N / 画布生成 M`、`## 引用关系`、`〈画布生成〉`、`〔成立〕〔存疑〕`

![导出面板](docs/export.png)

![成本概览](docs/cost.png)

## 数据在哪

- 每个会话一份 JSON：`$DSH_HOME/tree-talk/sessions/<sessionId>.json`（tmp+rename 原子写，坏文件不覆盖）
- 同时镜像进 DSH 官方 storageDomain（`tree_talk`），**读仍以 JSON 为准**，随时可以整体回退（删掉 domain 文件即可）
- 你摆过的位置、连线状态、便签、分组、引用关系、可信度都在同一份文件里

## 验证

```bash
# 单元 + 集成（137 个用例）
node --test "tests/*.test.mjs"

# 对着**跑着的** DSH 跑 14 项真机验收（会建一个临时会话，跑完自动清理）
node scripts/acceptance.mjs http://127.0.0.1:<port>/tree-talk/api
node scripts/acceptance.mjs http://127.0.0.1:<port>/tree-talk/api --with-llm   # 连模型生成一起测

# 校验插件市场索引
node scripts/check-market.mjs

# 验证「从 GitHub 装」这条路：临时目录克隆 → 查文件 → 真的 import 一次 Host/Client 半
node scripts/check-install.mjs
```

预览（开发用，不依赖 DSH）：

```bash
node scripts/preview-interactive.mjs <session.json> out.html 460 780
```

## 目录

```
dsh-tree-talk/
├─ index.js              Host 半：订阅 session/event、回合落节点、慢变量生成、路由注册
├─ lib/                  纯函数与 IO（tree / store / api / stale / export / note / route / vault / suggest / domain-*）
├─ client.js             Client 半：conversation.view 的「🌳 树」页
├─ scripts/              验收、索引校验、静态预览
├─ tests/                node --test
├─ docs/                 截图
├─ locale/               en / zh
├─ market/index.json     插件市场索引（format 1）
└─ cordis.patch.yml      bundle 的 Loader 行
```

## 隐私

- 只在你自己选定的 Obsidian 目录内读写 `.md`；路径解析后必须落在库内（挡路径穿越）
- 精炼、发散、追问依据都调用**你自己配置的模型**（DSH 的 `agentDefaultModel` + `llm.stream`），不经过任何中间服务器
- 不上传会话内容，不内置任何 API key
- 关闭插件不会删除已保存的树

## 许可

MIT
