/**
 * 「连线即上下文」的语义内核：实线 / 虚线 / 断开 三种状态决定上游进不进上下文。
 * 这段逻辑住在 client.js 里（预览与真发共用同一份），所以从模块导出处取来单独验。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import React from 'react'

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

const doc = {
  nodes: [
    { id: 'a', parentId: null, turn: 1, kind: 'main', title: '根问题', summary: '根结论' },
    { id: 'b', parentId: 'a', turn: 2, kind: 'main', title: '第二问', summary: '第二结论' },
    { id: 'c', parentId: 'b', turn: 3, kind: 'main', title: '第三问', summary: '第三结论' },
  ],
  edgeKinds: {},
}

test('默认全实线：祖先全量进入上下文', () => {
  const built = mod.composeContext(doc, 'c')
  assert.equal(built.solid, 3)
  assert.equal(built.dashed, 0)
  assert.equal(built.cut, 0)
  assert.match(built.text, /根问题/)
  assert.match(built.text, /答：第二结论/)
  assert.match(built.text, /答：第三结论/)
})

test('虚线：上游只留一句引用，不再作为整段问答出现', () => {
  const built = mod.composeContext(doc, 'c', { 'b->c': 'dashed' })
  assert.equal(built.dashed, 1)
  assert.equal(built.solid, 2)
  assert.match(built.text, /引用《第二问》/)
  assert.doesNotMatch(built.text, /答：第二结论/)
  assert.match(built.text, /答：根结论/, '更上游仍是实线，照旧整段进来')
})

test('断开：那一层及以上完全不进上下文', () => {
  const built = mod.composeContext(doc, 'c', { 'b->c': 'cut' })
  assert.equal(built.cut, 1)
  assert.equal(built.solid, 1, '只剩被问的这个节点自己')
  assert.doesNotMatch(built.text, /根问题/)
  assert.doesNotMatch(built.text, /第二问/)
  assert.match(built.text, /答：第三结论/)
})

test('断在上层：只切掉再往上的部分，中间层还在', () => {
  const built = mod.composeContext(doc, 'c', { 'a->b': 'cut' })
  assert.equal(built.solid, 2)
  assert.doesNotMatch(built.text, /根问题/)
  assert.match(built.text, /答：第二结论/)
})

test('doc 里存的状态与点击时的临时状态会合并（后者覆盖前者）', () => {
  const stored = { ...doc, edgeKinds: { 'a->b': 'cut' } }
  const built = mod.composeContext(stored, 'c', { 'a->b': 'solid' })
  assert.equal(built.solid, 3)
  assert.match(built.text, /根问题/)
})

test('搜索：空查询等于全命中，界面不用写两套逻辑', () => {
  assert.equal(mod.matchNodes(doc.nodes, '').size, 3)
  assert.equal(mod.matchNodes(doc.nodes, '   ').size, 3)
})

test('搜索：标题、本地摘要、AI 摘要任一处命中', () => {
  const nodes = [
    { id: 'a', title: '反激变压器', summary: '算匝比' },
    { id: 'b', title: '空载啸叫', summary: '跳周期', aiSummary: '轻载不稳' },
    { id: 'c', title: '其他', summary: '无关' },
  ]
  assert.deepEqual([...mod.matchNodes(nodes, '反激')], ['a'])
  assert.deepEqual([...mod.matchNodes(nodes, '跳周期')], ['b'])
  assert.deepEqual([...mod.matchNodes(nodes, '轻载')], ['b'], 'AI 摘要也要能搜到')
  assert.equal(mod.matchNodes(nodes, '不存在').size, 0)
})

test('引用另一支：它的内容用 ⇢ 标出来，并带上它自己的上游', () => {
  const two = {
    nodes: [
      { id: 'a', parentId: null, title: '根', summary: '根结论' },
      { id: 'b', parentId: 'a', title: '主链中', summary: '主链结论' },
      { id: 'c', parentId: 'b', title: '目标', summary: '目标结论' },
      { id: 'x', parentId: null, title: '别的支线', summary: '支线结论' },
      { id: 'y', parentId: 'x', title: '支线末端', summary: '末端结论' },
    ],
    edgeKinds: {},
  }
  const doc2 = { ...two, nodes: two.nodes.map((n) => (n.id === 'c' ? { ...n, extraParents: ['y'] } : n)) }
  const built = mod.composeContext(doc2, 'c')
  assert.equal(built.refs, 2, 'y 和它的上游 x 都进来')
  assert.match(built.text, /⇢ 引用另一支《支线末端》/)
  assert.match(built.text, /⇢ 引用另一支《别的支线》/)
  assert.match(built.text, /主链结论/, '主链照旧在')
})

test('引用已经在主链上的节点不会重复进上下文', () => {
  const base = { nodes: [...doc.nodes], edgeKinds: {} }
  const withRef = { ...base, nodes: base.nodes.map((n) => (n.id === 'c' ? { ...n, extraParents: ['a'] } : n)) }
  const built = mod.composeContext(withRef, 'c')
  assert.equal(built.refs, 0, 'a 本来就在祖先链里')
  const hits = built.text.split('根问题').length - 1
  assert.equal(hits, 1)
})

test('搜索：英文不区分大小写', () => {  const nodes = [{ id: 'a', title: 'TreeTalk 插件', summary: '' }]
  assert.equal(mod.matchNodes(nodes, 'treetalk').size, 1)
  assert.equal(mod.matchNodes(nodes, 'TREETALK').size, 1)
})

test('耗时格式化：秒/分/毫秒，不知道就留空', () => {
  assert.equal(mod.formatDuration(0), '')
  assert.equal(mod.formatDuration(undefined), '')
  assert.equal(mod.formatDuration(320), '320ms')
  assert.equal(mod.formatDuration(3500), '3.5s')
  assert.equal(mod.formatDuration(125000), '2m5s')
})

test('最贵的一步：有耗时就比耗时', () => {
  const nodes = [
    { id: 'a', durationMs: 1000, tools: 40 },
    { id: 'b', durationMs: 9000, tools: 2 },
    { id: 'c', durationMs: 3000, tools: 10 },
  ]
  assert.equal(mod.pickCostliest(nodes).id, 'b')
})

test('最贵的一步：全都没耗时才退回比工具次数，两种量纲不混比', () => {
  const nodes = [
    { id: 'a', tools: 3 },
    { id: 'b', tools: 12 },
  ]
  assert.equal(mod.pickCostliest(nodes).id, 'b')
})

test('画布尺寸：便签/分组能被拖到树外面，画布要跟着变大', () => {
  const graph = { width: 400, height: 300 }
  assert.deepEqual(mod.canvasExtent(graph, [], []), { width: 400, height: 300 })
  const grown = mod.canvasExtent(graph, [{ x: 3000, y: 2000, w: 200, h: 90 }], [])
  assert.equal(grown.width, 3216)
  assert.equal(grown.height, 2106)
  const both = mod.canvasExtent(graph, [], [{ x: 900, y: 50, w: 300, h: 200 }])
  assert.equal(both.width, 1216)
})

test('画布尺寸：坐标坏掉的物件被忽略，不会把画布撑爆', () => {
  const graph = { width: 400, height: 300 }
  assert.deepEqual(mod.canvasExtent(graph, [{ x: undefined, y: 10 }, { x: NaN, y: 10 }], []), { width: 400, height: 300 })
})

test('「问这一支」的正文 = 上下文 + 我的问题', () => {
  const built = mod.composeContext(doc, 'c')
  const text = mod.buildAskPrompt(built.text, '那散热怎么算？')
  assert.ok(text.startsWith(built.text), '上下文原样在前')
  assert.match(text, /我的问题：那散热怎么算？$/)
})

test('成本概览：只统计有元信息的节点，给出合计/平均/最贵三步', () => {
  const nodes = [
    { id: 'a', durationMs: 1000, tools: 2 },
    { id: 'b', durationMs: 9000, tools: 40 },
    { id: 'c', durationMs: 3000, tools: 5 },
    { id: 'd' },
    { id: 'e', hidden: true, durationMs: 99999, tools: 99 },
  ]
  const cost = mod.summarizeCost(nodes)
  assert.equal(cost.total, 4, '隐藏的不算进总数')
  assert.equal(cost.measured, 3, '只有三个节点有数据')
  assert.equal(cost.durationMs, 13000)
  assert.equal(cost.tools, 47)
  assert.equal(cost.averageMs, 4333, '平均只按有数据的算')
  assert.deepEqual(cost.top.map((item) => item.id), ['b', 'c', 'a'], '按耗时降序')
})

test('成本概览：一个数据都没有时不编数字', () => {
  const cost = mod.summarizeCost([{ id: 'a' }, { id: 'b' }])
  assert.equal(cost.measured, 0)
  assert.equal(cost.durationMs, 0)
  assert.equal(cost.averageMs, 0)
  assert.deepEqual(cost.top, [])
})

test('没有任何代价数据时返回 null，界面不标', () => {
  assert.equal(mod.pickCostliest([{ id: 'a' }]), null)
  assert.equal(mod.pickCostliest([]), null)
})
