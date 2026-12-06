# TreeTalk 现状对账（第 33 轮）

这份文件回答一个问题：**当初定下的目标，现在到底做到了没有？**
每条都写明「证据在哪」，能自己跑一遍的都给了命令。

## 目标里的每一项

### 一、照抄 ThoughtDAG 的画布交互与「连线即上下文」

| 项 | 状态 | 证据 |
| --- | --- | --- |
| 节点卡片（问 + 一句话结论，双击看原文） | ✅ | `client.js` 的 `layoutTree` / 节点渲染；`tests/graph.test.mjs` 断言 emoji、两行文字、连线路径数 |
| 可编辑连线（实线=完整上游 / 虚线=只引用一句 / 断开=不进入上下文） | ✅ | `composeContext()` + `tests/context.test.mjs` 三条语义用例；点线循环切换，14px 透明命中层 |
| 发送前上下文预览 | ✅ | `👁 上下文`：列出模型将读到的内容、字数、实线/虚线/引用支线构成 |
| 便签 + 分组框 | ✅ | `＋便签` / `▦ 成组`（Shift 多选）；`tests/api.test.mjs` 断言 `/canvas` 存取；`tests/graph.test.mjs` 断言会渲染 |
| 自由布局与缩放 | ✅ | 拖动（8px 吸附）+ 位置持久化 + 0.4–2.0 缩放 + 拖空白平移 + `⟲ 整理` + `⤡ 展开收起`；`canvasExtent()` 让便签拖到树外也滚得到（`tests/context.test.mjs`） |
| 移植进对话区「🌳 树」页（不是侧边栏） | ✅ | `ctx.slots.register({name:'conversation.view', id:'tree', order:40})`；运行中的 Slots 检查显示 `tree` 占位为 active |

### 二、演进成 TreeTalk 自己的形态

| 项 | 为什么是「自己的」 | 证据 |
| --- | --- | --- |
| 上下文指纹 → stale 橙点 | ThoughtDAG 用 fingerprint 标 stale；这里落到「树」上，且只算上游、用 summary 不用 aiSummary | `lib/stale.js` + `tests/stale.test.mjs`（5 条） |
| 每回合耗时 / 工具次数 / `⏱` 最贵 / `Σ` 成本概览 | ThoughtDAG 没有这一层；这是 DSH 事件流独有的数据 | `turnsFromEvents()` 记 `durationMs`/`tools`；`summarizeCost()` + `tests/context.test.mjs` |
| `❓为什么`（why 层） | 对结论追问依据，答案作为子节点；导出标 `〈追问依据〉` | `/fanout` 的 `kind:'why'` + `tests/api.test.mjs`、`tests/export.test.mjs` |
| `✔ 成立 / ⚠ 存疑` | 人给的可信度，进笔记 | `/nodes/verdict` + `tests/api.test.mjs`、`tests/export.test.mjs` |
| 引用另一支（树 → 图） | 祖先链之外还能把别的支线拉进上下文，防环 | `/refs` + `tests/context.test.mjs`（⇢ 渲染、引用祖先不重复）、`tests/api.test.mjs`（cycle 400） |
| 画布原生节点（发散 / 为什么）+ 重新生成 | 不占会话回合的节点，可删、可重生成（旧答案留档、重置指纹） | `/fanout`、`/nodes/regenerate`、`/nodes/delete` 的测试 |
| 多会话浏览 | 下拉切到任意会话的树（只读） | `/sessions` + `tests/api.test.mjs`；SSR 断言无列表时不渲染下拉 |
| 跨会话搜索 | 在所有树里找泡泡，点结果跳过去并选中 | `lib/search.js` + `tests/search.test.mjs`（6 条）+ `/search` 接口测试 |
| 导出带「待解决 / 待验证」 | 存疑的、上游已变的自动进清单 | `collectTodos()` + `tests/export.test.mjs` |
| 重新标定上下文基线 | 连线折腾过后把 stale 清零，以现在为准 | `/stale/rebuild` + `tests/api.test.mjs`（真机清掉 18 个） |
| 导出到 Obsidian（范围/分类/建议/追加/来源标注） | 四轴路由、只列库里真实目录、模型只能「提议」新分类 | `tests/export.test.mjs`、`tests/append.test.mjs`、`tests/api.test.mjs` |

### 三、基础设施

| 项 | 状态 | 证据 |
| --- | --- | --- |
| SSE 实时推送（替代 3 秒轮询） | ✅ | `/events`；`tests/api.test.mjs` 断言写盘后 4 秒内收到 change；真机 17ms |
| 丢回合自动补回（重载不再吞数据） | ✅ | `turnsFromEvents()` 兜底 + 读树时补漏（幂等）；`tests/host.test.mjs` 两条用例 |
| 浏览器改动不被回合提交覆盖 | ✅ | `save()` → `onWrote` 同步 Host 缓存；`tests/host.test.mjs` 回归用例 |
| 官方 storageDomain 双写（可回退） | ✅ | `lib/domain-store.js`；`tests/domain-store.test.mjs` 5 条；真机 `storage=json+domain`，`storages/tree_talk.json` 存在 |
| 路径安全 | ✅ | `resolveInsideVault` 挡穿越：`tests/append.test.mjs` |

## 数字

- 源码 **34 个文件 / 7225 行**（client 约 2300、lib 约 1800、tests 约 2100、scripts 约 610、index 377）
- **146** 个单元/集成用例（15 个测试文件）
- **14** 项真机验收（`scripts/acceptance.mjs`，含 SSE 与可选模型生成）
- **6** 项安装自检（`scripts/check-install.mjs`：临时目录克隆后真的 import Host/Client 半）
- **1** 项市场索引校验（`scripts/check-market.mjs`）
- DSH 版本 `0.2.2-rc.5`，market 索引声明 `>=0.2.2-rc.3` ✓

## 上游（ThoughtDAG）最近在做什么

截至 2026-12-05（`pushed_at`），它最新两个提交都在做「**每条提问单独控制思考强度**」：
`9b0651d` 给每个节点加了一个 brain 控件（默认 / 关 / 模型自带的档位），`8f0576b` 修各家 API 的传递方式。
这一层在 DSH 里由会话的模型设置负责，**不做**——同一个会话里同一模型，硬塞一个 per-node 的思考强度只会和 DSH 自己的模型选择打架。

## 已知限制（没做，或者做不到）

1. **点泡泡跳到聊天里那一回合** —— DSH 没有「滚到某条消息」的 API（`ctx.layout` 只有 `selectPanel`）。做不了就是做不了，不做 DOM hack。
2. **真正的多父 FanOut**（一次问、N 个答案各挂一个父亲）—— 现在是「并成一份上下文问一次」。多父要改布局/详情/导出三处，收益不如成本。
3. **多会话并到同一张画布** —— 现在只能整页切换（只读浏览），不是 Session Atlas 那种并排。
4. **存储读路径仍走 JSON** —— domain 只是镜像；切换读取要先做版本一致性校验，是单独一轮的事。
5. **npm 发布** —— 需要主人的 npm token，我没有。
6. **匿名 https 克隆** —— 本机 `github.com:443` 不可达（网络策略），`check-install.mjs` 会回退 SSH 并标成 WARN。
7. **GUI 观感只做了一轮** —— 我按渲染截图修了标题栏拥挤、卡片宽度、`<goalround>` 标题；但真实窗口里的字号、留白还需要人眼看。
8. **会话回合不可删除**（只能隐藏）—— 它是对真实对话的镜像，删了补漏会拉回来。

## 怎么自己验一遍

```bash
node --test "tests/*.test.mjs"                      # 137 用例
node scripts/acceptance.mjs http://127.0.0.1:<port>/tree-talk/api
node scripts/check-market.mjs
node scripts/check-install.mjs
```
