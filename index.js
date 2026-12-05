/**
 * TreeTalk（树语）Host 半。
 *
 * 目前只落地了纯模型层：lib/tree.js（双游标）、lib/route.js（归档路由）、
 * lib/note.js（笔记渲染），全部无 IO、可单测。
 *
 * 下一个增量在这里注册：
 *  - `ctx.on('session/event')` 捕获 turn/end，落节点
 *  - `$DSH_HOME/tree-talk/sessions/<id>.json` 的读写（原子写）
 *  - 供客户端调用的 Remote 方法（get / rename / setFlag / refine / exportPreview / exportCommit）
 */
export function apply() {}
