import test from 'node:test'
import assert from 'node:assert/strict'
import { KIND, backToTrunk, commitTurn, depthOf, emptyTree, humanTextOf, nodesFromEvents, parentFor, textOfMessage, titleOf } from '../lib/tree.js'

test('humanTextOf 跳过注入的上下文，取人真正敲的那段', () => {
  const message = {
    role: 'user',
    content: [
      { type: 'text', text: 'Time sampled while preparing turn 1\nCurrent working directory: D:\\x' },
      { type: 'text', text: '反激为什么必须先筛功率管？' },
    ],
  }
  assert.equal(humanTextOf(message), '反激为什么必须先筛功率管？')
  assert.ok(textOfMessage(message).startsWith('Time sampled'))

  const onlyContext = { content: [{ type: 'text', text: 'Time sampled while preparing turn 2, steps 1-3\n<system-reminder>...' }] }
  assert.equal(humanTextOf(onlyContext), '')
  assert.equal(humanTextOf({ content: [] }), '')
})

test('titleOf 去掉 markdown 并截断', () => {
  assert.equal(titleOf('## 反激为什么先筛管子\n后面还有'), '反激为什么先筛管子')
  assert.equal(titleOf('- **重点**：`RCD` 吸收'), '重点：RCD 吸收')
  const long = '一'.repeat(60)
  assert.equal(titleOf(long).length, 41)
  assert.ok(titleOf(long).endsWith('…'))
  assert.equal(titleOf('   '), '（未命名提问）')
})

test('textOfMessage 只收 text block', () => {
  const message = { role: 'user', content: [{ type: 'text', text: '问一句' }, { type: 'image' }, { type: 'text', text: '再问' }] }
  assert.equal(textOfMessage(message), '问一句\n再问')
  assert.equal(textOfMessage(undefined), '')
})

test('主干：父子串联，游标随之前进', () => {
  let tree = emptyTree()
  tree = commitTurn(tree, { id: 't1', turn: 1, userSeq: 1, assistantSeq: 2, text: '第一问' })
  tree = commitTurn(tree, { id: 't2', turn: 2, userSeq: 3, assistantSeq: 4, text: '第二问' })
  assert.equal(tree.nodes[0].parentId, null)
  assert.equal(tree.nodes[1].parentId, 't1')
  assert.equal(tree.trunkCursor, 't2')
  assert.equal(tree.focus, 't2')
  assert.equal(tree.nodes[1].kind, KIND.MAIN)
})

test('旁支：挂当前焦点，不推进主干；主干继续挂主干', () => {
  let tree = emptyTree()
  tree = commitTurn(tree, { id: 't1', turn: 1, userSeq: 1, assistantSeq: 2, text: '一' })
  tree = commitTurn(tree, { id: 't2', turn: 2, userSeq: 3, assistantSeq: 4, text: '二' })
  tree = commitTurn(tree, { id: 's1', kind: KIND.SIDE, turn: 3, userSeq: 5, assistantSeq: 6, text: '插一句' })
  assert.equal(tree.nodes[2].parentId, 't2')
  assert.equal(tree.trunkCursor, 't2')
  assert.equal(tree.focus, 's1')
  // 旁支里继续追问：嵌套在旁支下
  tree = commitTurn(tree, { id: 's2', kind: KIND.SIDE, turn: 4, userSeq: 7, assistantSeq: 8, text: '再插一句' })
  assert.equal(tree.nodes[3].parentId, 's1')
  // 回主线后，新问题挂回主干
  tree = backToTrunk(tree)
  assert.equal(parentFor(tree, KIND.MAIN), 't2')
  tree = commitTurn(tree, { id: 't3', turn: 5, userSeq: 9, assistantSeq: 10, text: '主线继续' })
  assert.equal(tree.nodes[4].parentId, 't2')
  assert.equal(tree.trunkCursor, 't3')
})

test('depthOf 数层数', () => {
  let tree = emptyTree()
  tree = commitTurn(tree, { id: 't1', turn: 1, userSeq: 1, assistantSeq: 2, text: '一' })
  tree = commitTurn(tree, { id: 's1', kind: KIND.SIDE, turn: 2, userSeq: 3, assistantSeq: 4, text: '旁' })
  assert.equal(depthOf(tree, 't1'), 1)
  assert.equal(depthOf(tree, 's1'), 2)
})

test('nodesFromEvents 只认正常完成的回合', () => {
  const events = [
    { type: 'turn/start', seq: 1, data: { turn: 1 } },
    { type: 'user/message', seq: 2, data: { role: 'user', content: [{ type: 'text', text: '问题一' }] } },
    { type: 'assistant/message', seq: 3, data: { turn: 1, message: { role: 'assistant', content: [] } } },
    { type: 'turn/end', seq: 4, data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'user/message', seq: 5, data: { role: 'user', content: [{ type: 'text', text: '被打断的问题' }] } },
    { type: 'assistant/message', seq: 6, data: { turn: 2 } },
    { type: 'turn/end', seq: 7, data: { turn: 2, reason: { kind: 'aborted' } } },
  ]
  const { tree, created } = nodesFromEvents(events)
  assert.equal(created.length, 1)
  assert.equal(tree.nodes.length, 1)
  assert.equal(tree.nodes[0].id, 't1')
  assert.equal(tree.nodes[0].title, '问题一')
  assert.equal(tree.nodes[0].userSeq, 2)
  assert.equal(tree.nodes[0].assistantSeq, 3)
})

test('nodesFromEvents 可以接着已有树继续长', () => {
  const seed = commitTurn(emptyTree(), { id: 't1', turn: 1, userSeq: 1, assistantSeq: 2, text: '老问题' })
  const events = [
    { type: 'user/message', seq: 10, data: { role: 'user', content: [{ type: 'text', text: '新问题' }] } },
    { type: 'assistant/message', seq: 11, data: { turn: 2 } },
    { type: 'turn/end', seq: 12, data: { turn: 2, reason: { kind: 'completed' } } },
  ]
  const { tree } = nodesFromEvents(events, { tree: seed })
  assert.equal(tree.nodes.length, 2)
  assert.equal(tree.nodes[1].parentId, 't1')
})
