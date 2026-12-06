import test from 'node:test'
import assert from 'node:assert/strict'
import {
  KIND, backToTrunk, commitTurn, depthOf, emptyTree, humanTextOf, nodesFromEvents,
  parentFor, summaryOf, textOfMessage, titleOf, repairGoalTitles,
} from '../lib/tree.js'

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

test('summaryOf 取回答第一句、去标记', () => {
  assert.equal(summaryOf('## 结论\n\n先筛管子是为了建立基线。后面才好对比。'), '先筛管子是为了建立基线。')
  assert.equal(summaryOf('- **重点**：RCD 吸收必须先焊。'), '重点：RCD 吸收必须先焊。')
  assert.equal(summaryOf('[链接](https://x.y) 到手了'), '链接 到手了')
  assert.equal(summaryOf(''), '')
  assert.ok(summaryOf('一'.repeat(80)).endsWith('…'))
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

test('commitTurn 把 summary 一起存下来', () => {
  const tree = commitTurn(emptyTree(), { id: 't1', turn: 1, userSeq: 1, assistantSeq: 2, text: '问', summary: '答的第一句。' })
  assert.equal(tree.nodes[0].summary, '答的第一句。')
})

test('旁支：挂当前焦点，不推进主干；主干继续挂主干', () => {
  let tree = emptyTree()
  tree = commitTurn(tree, { id: 't1', turn: 1, userSeq: 1, assistantSeq: 2, text: '一' })
  tree = commitTurn(tree, { id: 't2', turn: 2, userSeq: 3, assistantSeq: 4, text: '二' })
  tree = commitTurn(tree, { id: 's1', kind: KIND.SIDE, turn: 3, userSeq: 5, assistantSeq: 6, text: '插一句' })
  assert.equal(tree.nodes[2].parentId, 't2')
  assert.equal(tree.trunkCursor, 't2')
  assert.equal(tree.focus, 's1')
  tree = commitTurn(tree, { id: 's2', kind: KIND.SIDE, turn: 4, userSeq: 7, assistantSeq: 8, text: '再插一句' })
  assert.equal(tree.nodes[3].parentId, 's1')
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

test('humanTextOf 把「自动续跑目标」的标签读成标题，不把 <goal_round> 当提问', () => {
  const goalMessage = {
    role: 'user',
    content: [{
      type: 'text',
      text: '<goal_round>\nObjective: "对照开源项目 ThoughtDAG 持续优化 TreeTalk"\nRound: 24/40\n\nContinue working toward the objective.\n</goal_round>',
    }],
  }
  const text = humanTextOf(goalMessage)
  assert.match(text, /^继续推进目标/)
  assert.match(text, /对照开源项目/, '带上目标的一小截，便于区分')
  assert.doesNotMatch(text, /goal_round/)
  assert.ok(text.length <= 40, '标题不该长到被截断')
})

test('repairGoalTitles 把历史遗留的 <goalround> 标题改回来', () => {
  const events = [{
    type: 'user/message',
    seq: 10,
    data: {
      role: 'user',
      content: [{ type: 'text', text: '<goal_round>\nObjective: "对照开源项目 ThoughtDAG 优化"\n</goal_round>' }],
    },
  }]
  const doc = {
    nodes: [
      { id: 't1', turn: 1, userSeq: 10, title: '<goalround>' },
      { id: 't2', turn: 2, userSeq: 20, title: '正常提问' },
    ],
  }
  const fixed = repairGoalTitles(doc, events)
  assert.match(fixed.nodes[0].title, /^继续推进目标/)
  assert.equal(fixed.nodes[1].title, '正常提问', '正常标题不动')
  assert.equal(repairGoalTitles(fixed, events), fixed, '没有可修的就不复制')
})

test('nodesFromEvents 只认正常完成的回合', () => {
  const events = [
    { type: 'turn/start', seq: 1, data: { turn: 1 } },
    { type: 'user/message', seq: 2, data: { role: 'user', content: [{ type: 'text', text: '问题一' }] } },
    { type: 'assistant/message', seq: 3, data: { turn: 1, message: { role: 'assistant', content: [{ type: 'text', text: '答案一。' }] } } },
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
  assert.equal(tree.nodes[0].summary, '答案一。')
  assert.equal(tree.nodes[0].userSeq, 2)
  assert.equal(tree.nodes[0].assistantSeq, 3)
})

test('nodesFromEvents 跳过只有注入上下文的回合', () => {
  const events = [
    { type: 'user/message', seq: 1, data: { content: [{ type: 'text', text: 'Time sampled while preparing turn 1' }] } },
    { type: 'assistant/message', seq: 2, data: { turn: 1 } },
    { type: 'turn/end', seq: 3, data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'user/message', seq: 4, data: { content: [{ type: 'text', text: '真正的问题' }] } },
    { type: 'assistant/message', seq: 5, data: { turn: 2, message: { content: [{ type: 'text', text: '真正的回答。' }] } } },
    { type: 'turn/end', seq: 6, data: { turn: 2, reason: { kind: 'completed' } } },
  ]
  const { tree } = nodesFromEvents(events)
  assert.equal(tree.nodes.length, 1)
  assert.equal(tree.nodes[0].title, '真正的问题')
})

test('nodesFromEvents 记下每回合的耗时与工具次数', () => {
  const events = [
    { type: 'user/message', seq: 1, time: 1000, data: { role: 'user', content: [{ type: 'text', text: '问题' }] } },
    { type: 'turn/start', seq: 2, time: 1000, data: { turn: 1 } },
    { type: 'tool/call', seq: 3, time: 1500, data: { callId: 'c1', name: 'read' } },
    { type: 'tool/call', seq: 4, time: 1600, data: { callId: 'c2', name: 'bash' } },
    { type: 'assistant/message', seq: 5, time: 4000, data: { turn: 1, message: { role: 'assistant', content: [{ type: 'text', text: '答案。' }] } } },
    { type: 'turn/end', seq: 6, time: 4500, data: { turn: 1, reason: { kind: 'completed' } } },
  ]
  const { tree } = nodesFromEvents(events)
  assert.equal(tree.nodes.length, 1)
  assert.equal(tree.nodes[0].tools, 2)
  assert.equal(tree.nodes[0].durationMs, 3500)
})

test('没有时间戳时耗时为 0，不瞎算', () => {
  const events = [
    { type: 'user/message', seq: 1, data: { role: 'user', content: [{ type: 'text', text: '问题' }] } },
    { type: 'assistant/message', seq: 2, data: { turn: 1, message: { role: 'assistant', content: [{ type: 'text', text: '答案。' }] } } },
    { type: 'turn/end', seq: 3, data: { turn: 1, reason: { kind: 'completed' } } },
  ]
  const { tree } = nodesFromEvents(events)
  assert.equal(tree.nodes[0].durationMs, 0)
  assert.equal(tree.nodes[0].tools, 0)
})

test('commitTurn 会把耗时和工具次数落进节点', () => {
  const tree = commitTurn(emptyTree(), {
    id: 't1',
    turn: 1,
    userSeq: 1,
    assistantSeq: 2,
    text: '问',
    summary: '答',
    durationMs: 1234,
    tools: 3,
  })
  assert.equal(tree.nodes[0].durationMs, 1234)
  assert.equal(tree.nodes[0].tools, 3)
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
