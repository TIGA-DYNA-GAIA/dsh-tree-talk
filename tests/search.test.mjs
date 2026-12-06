/** 跨会话搜索：在若干份树里按关键词找泡泡。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { searchDocs } from '../lib/search.js'

const docs = [
  {
    sessionId: 's1',
    sessionTitle: '电源会话',
    nodes: [
      { id: 't1', turn: 1, title: '反激变压器怎么绕', summary: '先算匝比', aiSummary: '匝比优先' },
      { id: 't2', turn: 2, title: '空载啸叫', summary: '跳周期', hidden: true },
    ],
  },
  {
    sessionId: 's2',
    sessionTitle: '插件会话',
    nodes: [
      { id: 'f1', turn: null, kind: 'why', title: '为什么：导出没分类', summary: '分类路由缺失', aiSummary: '路由漏了默认值' },
    ],
  },
]

test('空查询不倒库', () => {
  assert.deepEqual(searchDocs(docs, ''), [])
  assert.deepEqual(searchDocs(docs, '   '), [])
})

test('命中标题、摘要、AI 摘要三处都算', () => {
  assert.equal(searchDocs(docs, '反激')[0].nodeId, 't1')
  assert.equal(searchDocs(docs, '匝比')[0].nodeId, 't1', 'AI 摘要里也有')
  assert.equal(searchDocs(docs, '路由')[0].nodeId, 'f1', '摘要里也算')
})

test('结果带上会话信息与节点类型', () => {
  const [hit] = searchDocs(docs, '分类')
  assert.equal(hit.sessionId, 's2')
  assert.equal(hit.sessionTitle, '插件会话')
  assert.equal(hit.kind, 'why', 'why 节点要能区分出来')
  assert.equal(hit.title, '路由漏了默认值', '优先给 AI 的一句话')
})

test('隐藏的泡泡不出现在搜索结果里', () => {
  assert.equal(searchDocs(docs, '空载').length, 0)
})

test('limit 生效', () => {
  const many = [{
    sessionId: 'x',
    nodes: [
      { id: 'a', turn: 1, title: 'alpha', summary: '' },
      { id: 'b', turn: 2, title: 'beta', summary: '' },
    ],
  }]
  assert.equal(searchDocs(many, 'a').length, 2, '两条都含字母 a')
  assert.equal(searchDocs(many, 'a', 1).length, 1)
})

test('英文不区分大小写', () => {
  const [hit] = searchDocs([{ sessionId: 'x', nodes: [{ id: 'n', turn: 1, title: 'TreeTalk 插件', summary: '' }] }], 'treetalk')
  assert.equal(hit.nodeId, 'n')
})
