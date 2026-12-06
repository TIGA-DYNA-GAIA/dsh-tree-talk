/**
 * 开发用：把某个会话的树渲染成一张静态 HTML，方便在浏览器里看布局。
 *   node scripts/preview.mjs <session.json> <out.html>
 */
import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const [, , sessionFile, outFile] = process.argv
if (!sessionFile || !outFile) {
  console.error('用法: node scripts/preview.mjs <session.json> <out.html>')
  process.exit(1)
}

let loaded = null
globalThis.window = { __ModuleLoader__: { load: (definition) => { loaded = definition } } }
await import('../client.js')

const mod = loaded.factory((name) => (name === 'react' ? React : require(name)))
const captured = {}
const services = {
  sidebarRightTabs: { register: () => () => {} },
  sidebarRight: { openTab: () => {} },
}
mod.apply({
  inject: (_deps, callback) => callback({ get: (name) => services[name] }),
  slots: {
    inject: (_name, factory) => factory(),
    register: (definition, Component) => {
      captured[definition.name] = Component
      return () => {}
    },
  },
})

const doc = JSON.parse(fs.readFileSync(sessionFile, 'utf8').replace(/^\uFEFF/, ''))
const Panel = captured['sidebar.right.pane.tab']
const body = renderToStaticMarkup(React.createElement(Panel, { sessionId: 'preview', initialDoc: doc }))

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
  body { background: #ffffff; color: #1b1b20; font: 13px/1.5 "Segoe UI", "Microsoft YaHei", sans-serif; display: flex; justify-content: center; padding: 24px; box-sizing: border-box; }
  .frame { width: 380px; height: 660px; background: #fbfbfd; border: 1px solid #e3e3ea; border-radius: 14px; overflow: hidden; box-shadow: 0 18px 50px rgba(0,0,0,.12); }
  .frame > div { height: 100%; }
</style></head>
<body><div class="frame">${body}</div></body></html>`

fs.mkdirSync(path.dirname(outFile), { recursive: true })
fs.writeFileSync(outFile, html)
console.log('写好了:', outFile, body.length, 'bytes')
