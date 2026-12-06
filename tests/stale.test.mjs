/**
 * stale 判定：一个节点的答案是在什么样的上游上下文里写出来的。
 * 指纹记在写入时，读的时候重算；对不上 → 这个泡泡的上下文已经变了。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { edgeKindOf, ensureContextFp, staleIds, withStaleFlags } from '../lib/stale.js'

const base = () => ({
  nodes: [
    { id: 'a', parentId: null, title: '根问题', summary: '根结论' },
    { id: 'b', parentId: 'a', title: '第二问', summary: '第二结论' },
    { id: 'c', parentId: 'b', title: '第三问', summary: '第三结论' },
  ],
  edgeKinds: {},
})

test('基线：写入时补指纹，之后不标 stale', () => {
  const doc = ensureContextFp(base())
  assert.ok(doc.nodes.every((node) => typeof node.contextFp === 'string' && node.contextFp !== ''))
  assert.equal(staleIds(doc).size, 0)
})

test('把一条线改成虚线：下游标 stale，上游不受影响', () => {
  const doc = ensureContextFp(base())
  const flags = staleIds({ ...doc, edgeKinds: { 'a->b': 'dashed' } })
  assert.ok(flags.has('b'), 'b 直接读了被改的那条线')
  assert.ok(flags.has('c'), 'c 的上游链也变了')
  assert.equal(flags.has('a'), false, 'a 在线的上方，没受影响')
})

test('断开一条线也算上下文变了', () => {
  const doc = ensureContextFp(base())
  const flags = staleIds({ ...doc, edgeKinds: { 'a->b': 'cut' } })
  assert.ok(flags.has('b'))
})

test('上游内容被改写也会被认出来', () => {
  const doc = ensureContextFp(base())
  const edited = { ...doc, nodes: doc.nodes.map((node) => (node.id === 'a' ? { ...node, summary: '改过的结论' } : node)) }
  assert.ok(staleIds(edited).has('c'))
})

test('升级前的老节点没有指纹：先补基线，不当成 stale', () => {
  const doc = base()
  assert.equal(staleIds(doc).size, 0, '没有指纹就无从判断，不该乱标')
  assert.equal(staleIds(ensureContextFp(doc)).size, 0)
})

test('withStaleFlags 只往节点上摊一个标记', () => {
  const doc = ensureContextFp(base())
  const view = withStaleFlags({ ...doc, edgeKinds: { 'b->c': 'dashed' } })
  const c = view.nodes.find((node) => node.id === 'c')
  assert.equal(c.stale, true)
  assert.equal(c.title, '第三问')
  assert.equal(withStaleFlags(doc), doc, '没变化时原样返回，不做无谓复制')
})

test('加一条引用支线也算上下文变了', () => {
  const doc = ensureContextFp({ ...base(), nodes: [...base().nodes, { id: 'x', parentId: null, title: '旁支', summary: '旁支结论' }] })
  const withRef = {
    ...doc,
    nodes: doc.nodes.map((node) => (node.id === 'c' ? { ...node, extraParents: ['x'] } : node)),
  }
  const flags = staleIds(withRef)
  assert.ok(flags.has('c'), 'c 现在多读了一条支线，答案是对着旧上下文写的')
})

test('edgeKindOf 只认三种状态，其它值当实线', () => {
  const doc = { edgeKinds: { 'a->b': 'rainbow', 'b->c': 'dashed' } }
  assert.equal(edgeKindOf(doc, 'a', 'b'), 'solid')
  assert.equal(edgeKindOf(doc, 'b', 'c'), 'dashed')
  assert.equal(edgeKindOf({}, 'x', 'y'), 'solid')
})
