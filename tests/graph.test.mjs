import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const require = createRequire(import.meta.url)

let loaded = null
globalThis.window = {
  __ModuleLoader__: {
    load(definition) {
      loaded = definition
    },
  },
}

await import('../client.js')
assert.ok(loaded, 'client.js 应该调用 window.__ModuleLoader__.load')

const mod = loaded.factory((name) => (name === 'react' ? React : require(name)))

function components() {
  const captured = {}
  const services = {
    connection: { api: { sessions: { prompt: async () => ({ result: { ok: true } }) } } },
  }
  const fakeCtx = {
    inject(_deps, callback) {
      return callback({ get: (name) => services[name] })
    },
    slots: {
      inject(_name, factory) {
        return factory()
      },
      register(definition, Component) {
        captured[definition.name] = Component
        return () => {}
      },
    },
  }
  mod.apply(fakeCtx)
  return captured
}

const doc = {
  nodes: [
    { id: 't1', parentId: null, turn: 1, kind: 'main', title: '第一个问题', summary: '第一句结论。' },
    { id: 't2', parentId: 't1', turn: 2, kind: 'main', title: '第二个问题', summary: '第二句结论。' },
    { id: 's1', parentId: 't2', turn: 3, kind: 'side', title: '旁支问题', summary: '旁支结论。' },
  ],
}

test('面板把树画成图：节点、emoji、连线都在', () => {
  const Panel = components()['conversation.view']
  assert.equal(typeof Panel, 'function')

  const html = renderToStaticMarkup(React.createElement(Panel, { sessionId: 'session-x', initialDoc: doc }))

  assert.match(html, /🌱/, '根节点用发芽')
  assert.match(html, /🌿/, '主干节点有叶子')
  assert.match(html, /🍃/, '旁支节点有叶子')
  assert.match(html, /第一句结论。/)
  assert.match(html, /旁支结论。/)
  assert.match(html, /<svg/, '应该有一层 SVG 画连线')
  assert.equal((html.match(/<path/g) ?? []).length, 4, '两条边各两条 path：一条透明命中层 + 一条可见连线')
  assert.match(html, /stroke-dasharray/, '旁支用虚线')
})

test('便签与分组框会画在画布上', () => {
  const Panel = components()['conversation.view']
  const html = renderToStaticMarkup(React.createElement(Panel, {
    sessionId: 'session-x',
    initialDoc: {
      ...doc,
      notes: [{ id: 'n1', x: 8, y: 8, w: 180, h: 80, text: '记住这条线' }],
      groups: [{ id: 'g1', x: 0, y: 0, w: 100, h: 60, title: '第一组' }],
    },
  }))
  assert.match(html, /记住这条线/, '便签正文要渲染出来')
  assert.match(html, /第一组/, '分组标题要渲染出来')
})

test('便签拖到树范围之外，画布也要盖住它', () => {
  const Panel = components()['conversation.view']
  const html = renderToStaticMarkup(React.createElement(Panel, {
    sessionId: 'session-x',
    initialDoc: { ...doc, notes: [{ id: 'n1', x: 3000, y: 20, w: 200, h: 90, text: '很远的便签' }] },
  }))
  assert.match(html, /width:\s*3216px/, '画布宽度要算到便签右边缘')
  assert.match(html, /很远的便签/)
})

test('隐藏的泡泡不画在树上', () => {
  const Panel = components()['conversation.view']
  const html = renderToStaticMarkup(React.createElement(Panel, {
    sessionId: 'session-x',
    initialDoc: {
      ...doc,
      nodes: doc.nodes.map((node) => (node.id === 't2' ? { ...node, hidden: true } : node)),
    },
  }))
  assert.doesNotMatch(html, /第二个问题/, '藏起来的泡泡不渲染')
  assert.match(html, /第一个问题/, '其它泡泡照旧')
})

test('会话下拉：有会话列表时能切去看别的会话', () => {
  const Panel = components()['conversation.view']
  const useSessions = (select) => select({
    ids: ['session-x', 'session-other'],
    byId: {
      'session-x': { displayTitle: '当前这个' },
      'session-other': { displayTitle: '另一个会话' },
    },
    current: 'session-x',
  })
  const html = renderToStaticMarkup(React.createElement(Panel, {
    sessionId: 'session-x',
    initialDoc: doc,
    useSessions,
  }))
  assert.match(html, /另一个会话/, '下拉里要有别的会话')
  assert.match(html, /当前：当前这个/, '当前会话要标出来')
})

test('没有会话列表时（比如 SSR 或预览）不渲染下拉，也不炸', () => {
  const Panel = components()['conversation.view']
  const html = renderToStaticMarkup(React.createElement(Panel, { sessionId: 'session-x', initialDoc: doc }))
  assert.doesNotMatch(html, /<select/)
})

test('没有节点时给空状态，不画空图', () => {
  const Panel = components()['conversation.view']
  const html = renderToStaticMarkup(React.createElement(Panel, { sessionId: 'session-x', initialDoc: { nodes: [] } }))
  assert.match(html, /问一个问题，根就开始长/)
  assert.doesNotMatch(html, /<svg/)
})
