# TreeTalk · 树语

> 把线性的 DeepSeek Harness 对话变成一棵思考树，再把选中的枝条整理进 Obsidian。

**状态：早期骨架（0.1.0）。** 目前只有纯模型层与打包骨架，**还不建议安装** —— 装上去只会多一条插件条目，没有任何界面。

## 它解决的问题

对话越长越难回看；人脑被迫反复回忆上下文；做笔记靠复制粘贴，进库以后没有结构、没有联系。

TreeTalk 让每个回合长成一个「泡泡」：

- 主线一列往下长，插话挂在**旁支**上，问完回主线，互不干扰
- 点泡泡立刻看到那一问一答，可一键回到原文
- 勾选几条枝条 → 自动判定该进 Obsidian 的哪个目录 → 预览 → 写盘
- 分类、标签、`分类` 字段按你库里的约定写，Dataview 索引自动收录

## 现在有什么

| 模块 | 状态 |
| --- | --- |
| `lib/tree.js` 双游标树模型（主干 / 焦点 / 旁支 / 追问） | ✅ 完成 |
| `lib/route.js` 归档路由（四轴判定、目录归一化、已有目录复用） | ✅ 完成 |
| `lib/note.js` frontmatter / 正文骨架 / `obsidian://` 链接 | ✅ 完成 |
| `lib/store.js` 每会话一份 JSON，原子写、坏文件不覆盖 | ✅ 完成 |
| Host：订阅 `session/event`，回合落节点并持久化 | ✅ M2 |
| Host：只读路由 `/tree-talk/api/session/<id>` | ✅ M3 |
| Client：右栏 tab + 树渲染 + 折叠 + 详情 | ✅ M3 |
| **自动回填**：会话一出现就把历史回合补成树 | ✅ M4 |
| **泡泡小窗**：点节点看问 / 答原文 | ✅ M4 |
| 定位到聊天里的原消息 | ⏳ M5 |
| 导出管线（路由 → 预览 → 写盘 → `obsidian://`） | ⏳ M5 |
| 真分支（`sessions.fork`）、笔记回灌、自动建议 | ⏳ P2 / P3 |

全部用例：`node --test "tests/*.test.mjs"` → **26 通过**。

## 目录结构

```
dsh-tree-talk/
├─ index.js            Host 半（现在是空 apply，下一步接事件与存储）
├─ lib/                纯函数，无 IO、无 React
├─ tests/              node --test，17 个用例
├─ locale/             en / zh 的 meta.title 与 meta.description
├─ market/index.json   插件市场索引（format 1）
└─ cordis.patch.yml    bundle 的 Loader 行
```

## 开发

```bash
node --test "tests/*.test.mjs"
```

## 隐私

- 只在你自己选定的 Obsidian 目录内读写 `.md`
- 精炼与起草笔记会调用**你自己配置的模型**，不经过任何中间服务器
- 不上传会话内容，不内置任何 API key
- 关闭插件不会删除已保存的树

## 许可

MIT
