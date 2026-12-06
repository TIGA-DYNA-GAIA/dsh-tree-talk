/**
 * 开发用：生成一个可交互的预览页（能真的悬停出卡片）。
 *   node scripts/preview-interactive.mjs <session.json> <out.html>
 */
import fs from 'node:fs'
import path from 'node:path'

const [, , sessionFile, outFile, widthArg, heightArg] = process.argv
if (!sessionFile || !outFile) {
  console.error('用法: node scripts/preview-interactive.mjs <session.json> <out.html> [width] [height]')
  process.exit(1)
}
const frameWidth = Number(widthArg ?? 380)
const frameHeight = Number(heightArg ?? 700)

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const root = path.resolve(here, '..')
const rootUrl = root.replace(/\\/g, '/')
const clientSource = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
const doc = JSON.parse(fs.readFileSync(sessionFile, 'utf8').replace(/^\uFEFF/, ''))
const answer = '这是这一问的回答节选：先确认目标，再看有没有现成的目录可用，最后才决定要不要新建。'

const html = `<!doctype html>
<html lang="zh"><head><meta charset="utf-8">
<style>
  :root {
    --dsw-alias-bg-base: #ffffff;
    --dsw-alias-bg-layer-1: #f6f6f9;
    --dsw-alias-bg-layer-2: #ececf2;
    --dsw-alias-bg-overlay: #ffffff;
    --dsw-alias-border-l1: #e3e3ea;
    --dsw-alias-border-l2: #cfcfd9;
    --dsw-alias-brand-primary: #3b6fe0;
    --dsw-alias-label-primary: #1b1b20;
    --dsw-alias-label-secondary: #6a6a75;
    --dsw-alias-state-warn-primary: #b57a12;
  }
  html, body { margin: 0; height: 100%; }
  body { background: #ffffff; color: #1b1b20; font: 13px/1.5 "Segoe UI", "Microsoft YaHei", sans-serif;
         display: flex; justify-content: center; padding: 24px; box-sizing: border-box; }
  .frame { width: ${frameWidth}px; height: ${frameHeight}px; background: #fbfbfd; border: 1px solid #e3e3ea; border-radius: 14px;
           overflow: hidden; box-shadow: 0 18px 50px rgba(0,0,0,.12); }
  .frame > div { height: 100%; }
</style></head>
<body><div class="frame"><div id="root"></div></div>
<script src="file:///${rootUrl}/node_modules/react/umd/react.development.js"></script>
<script src="file:///${rootUrl}/node_modules/react-dom/umd/react-dom.development.js"></script>
<script>
window.__ModuleLoader__ = { load(definition) { window.__DEF = definition } };
window.__DOC = ${JSON.stringify(doc)};
window.__ANSWER = ${JSON.stringify(answer)};
window.fetch = async (url) => {
  const href = String(url);
  if (href.includes('/sessions')) {
    const count = (window.__DOC.nodes || []).length;
    return { ok: true, status: 200, json: async () => ({ sessions: [
      { sessionId: 'demo', title: '当前会话', nodeCount: count, canvasCount: 0, live: true },
      { sessionId: 'other', title: '另一个会话', nodeCount: 18, canvasCount: 1, live: true },
    ], total: 2 }) };
  }
  if (href.includes('/export/meta')) {
    return { ok: true, status: 200, json: async () => ({
      root: 'D:\\\\Obsidian all vault\\\\PCB设计',
      exists: true,
      topics: ['日常学习有感/杂乱但是很有趣的知识？/电源设计', '日常学习有感/杂乱但是很有趣的知识？/EDA-PCB'],
      videos: [], projects: [],
    }) };
  }
  if (href.includes('/export/notes')) {
    return { ok: true, status: 200, json: async () => ({ dir: 'x', files: ['反激调试.md', '环路补偿.md'] }) };
  }
  if (href.includes('/export')) {
    return { ok: true, status: 200, json: async () => ({
      written: false,
      title: '反激调试笔记',
      relPath: '日常学习有感/杂乱但是很有趣的知识？/电源设计/反激调试笔记.md',
      target: { dir: '日常学习有感/杂乱但是很有趣的知识？/电源设计', isNew: false },
      nodeCount: 5,
      markdown: '---\\n分类: 电源设计\\n标签: [TreeTalk]\\n---\\n\\n# 反激调试笔记\\n\\n> [!info] 来源\\n> - DSH 会话\\n> - 构成：会话回合 4 个 · 画布生成 1 个\\n\\n## 思维路径\\n\\n- **根结论**\\n  - **第二结论** 〈画布生成〉 〔成立〕\\n',
    }) };
  }
  if (href.includes('/turn/')) {
    return { ok: true, status: 200, json: async () => ({ turn: 1, question: '(演示) 这一问是什么', answer: window.__ANSWER }) };
  }
  return { ok: true, status: 200, json: async () => window.__DOC };
};
</script>
<script>${clientSource}</script>
<script>
(function () {
  const definition = window.__DEF;
  const mod = definition.factory((name) => (name === 'react' ? window.React : undefined));
  const captured = {};
  const services = {
    connection: { api: { sessions: { prompt: async () => ({ result: { ok: true } }) } } },
  };
  mod.apply({
    inject: (_deps, callback) => callback({ get: (name) => services[name] }),
    slots: { inject: (_name, factory) => factory(), register: (d, Component) => { captured[d.name] = Component; return () => {}; } },
  });
  // 树面板挂在对话区的切换页上（conversation.view）
  const Panel = captured['conversation.view'];
  if (typeof Panel !== 'function') {
    document.getElementById('root').textContent = '预览失败：没有抓到 conversation.view 面板';
    return;
  }
  ReactDOM.createRoot(document.getElementById('root')).render(
    React.createElement(Panel, { sessionId: 'demo', initialDoc: window.__DOC })
  );
})();
</script>
</body></html>`

fs.mkdirSync(path.dirname(outFile), { recursive: true })
fs.writeFileSync(outFile, html)
console.log('写好了:', outFile)
