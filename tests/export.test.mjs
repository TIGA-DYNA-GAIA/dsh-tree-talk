import test from 'node:test'
import assert from 'node:assert/strict'
import { buildNote, planExport, toTreeRows } from '../lib/export.js'

const nodes = [
  { id: 't1', parentId: null, turn: 1, kind: 'main', title: '问一', summary: '答一。' },
  { id: 't2', parentId: 't1', turn: 2, kind: 'main', title: '问二', summary: '答二。' },
  { id: 's1', parentId: 't2', turn: 3, kind: 'side', title: '旁支问', summary: '旁支答。' },
]

test('toTreeRows 把节点折成嵌套行', () => {
  const rows = toTreeRows(nodes)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].title, '答一。')
  assert.equal(rows[0].children[0].title, '答二。')
  assert.equal(rows[0].children[0].children[0].title, '旁支答。')
})

test('buildNote 产出带 frontmatter 的完整笔记', () => {
  const note = buildNote({
    title: '反激调试',
    summary: '先建立器件基线。',
    nodes,
    qas: [{ title: '问二', question: '怎么筛管子？', answer: '先用 HTGB 量耐压。' }],
    todos: ['160°C 是壳温还是结温'],
    links: ['可疑技术点清单'],
    meta: { category: '电源设计', tags: ['TreeTalk'], date: '2026-12-06', source: 'DSH 会话 session-1' },
  })
  assert.ok(note.startsWith('---\n分类: 电源设计'))
  assert.ok(note.includes('# 反激调试'))
  assert.ok(note.includes('- **答一。**'))
  assert.ok(note.includes('  - **答二。**'))
  assert.ok(note.includes('    - **旁支答。**'))
  assert.ok(note.includes('## 关键问答'))
  assert.ok(note.includes('**问**：怎么筛管子？'))
  assert.ok(note.includes('- [ ] 160°C 是壳温还是结温'))
  assert.ok(note.includes('- [[可疑技术点清单]]'))
})

test('planExport 复用已有目录并把节点分组', () => {
  const dirs = ['日常学习有感/杂乱但是很有趣的知识？/电源设计']
  const plan = planExport({ items: nodes, dirs, axis: 'topic', category: '电源设计' })
  assert.equal(plan.decision.isNew, false)
  assert.equal(plan.decision.dir, '日常学习有感/杂乱但是很有趣的知识？/电源设计')
  assert.equal(plan.groups.length, 1)
  assert.equal(plan.groups[0].members.length, 3)
})

test('planExport 目录不存在时标记新建', () => {
  const plan = planExport({ items: nodes, dirs: [], axis: 'topic', category: '电磁兼容' })
  assert.equal(plan.decision.isNew, true)
  assert.equal(plan.decision.dir, '日常学习有感/杂乱但是很有趣的知识？/电磁兼容')
})
