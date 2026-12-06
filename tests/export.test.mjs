import test from 'node:test'
import assert from 'node:assert/strict'
import { buildNote, planExport, toTreeRows, selectSubtree, assembleNote, collectTodos } from '../lib/export.js'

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

test('selectSubtree：选中的泡泡连同它的后代一起导出', () => {
  assert.deepEqual(selectSubtree(nodes, ['t2']).map((node) => node.id), ['t2', 's1'])
  assert.deepEqual(selectSubtree(nodes, ['s1']).map((node) => node.id), ['s1'])
  assert.equal(selectSubtree(nodes, []).length, 3, '不选就是整棵树')
})

test('只导出一棵子树时，被选中的节点自己就是根', () => {
  const rows = toTreeRows(selectSubtree(nodes, ['t2']))
  assert.equal(rows.length, 1)
  assert.equal(rows[0].title, '答二。')
  assert.equal(rows[0].children[0].title, '旁支答。')
})

test('文件名里已经带 .md 时不再叠一层', async () => {
  const { cleanFileName } = await import('../lib/note.js')
  assert.equal(cleanFileName('提示词已更新：TreeTalk 插件开发提示词.md'), '提示词已更新：TreeTalk 插件开发提示词.md')
})

test('导出会标出来源：画布生成打标记、隐藏的不导、引用关系单列一段', () => {
  const mixed = [
    { id: 'a', parentId: null, title: '问一', summary: '答一。', brief: '', turn: 1 },
    { id: 'f', parentId: 'a', turn: null, kind: 'fanout', source: 'canvas', title: '画布问', summary: '画布答。', brief: '', extraParents: ['x'] },
    { id: 'x', parentId: null, title: '旁支问', summary: '旁支答。', brief: '', turn: 2 },
    { id: 'h', parentId: 'a', title: '藏起来的', summary: '不该出现', brief: '', turn: 3, hidden: true },
  ]
  const markdown = assembleNote({
    nodes: mixed,
    qas: [],
    title: '来源测试',
    category: '电源设计',
    summary: '一句话',
    source: 'DSH 会话',
    path: '某目录',
    date: '2026-12-06',
  })
  assert.match(markdown, /- \*\*画布答。\*\* 〈画布生成〉/, '画布生成的节点要打标记')
  assert.match(markdown, /- \*\*答一。\*\*(?!.*〈)/, '会话回合不打标记')
  assert.doesNotMatch(markdown, /不该出现/, '隐藏的节点不导出')
  assert.match(markdown, /构成：会话回合 2 个 · 画布生成 1 个/)
  assert.match(markdown, /## 引用关系/)
  assert.match(markdown, /⇢ 《旁支答。》 进入了 《画布答。》 的上下文/)
})

test('人标的可信度写进笔记：〔成立〕/〔存疑〕', () => {
  const nodes = [
    { id: 'a', parentId: null, turn: 1, title: '问一', summary: '答一。', brief: '', verdict: 'solid' },
    { id: 'b', parentId: 'a', turn: 2, title: '问二', summary: '答二。', brief: '', verdict: 'shaky' },
    { id: 'c', parentId: 'b', turn: 3, title: '问三', summary: '答三。', brief: '' },
  ]
  const markdown = assembleNote({ nodes, qas: [], title: '可信度', category: '电源设计', summary: 's', source: 'DSH', path: 'p', date: '2026-12-06' })
  assert.match(markdown, /- \*\*答一。\*\* 〔成立〕/)
  assert.match(markdown, /  - \*\*答二。\*\* 〔存疑〕/)
  assert.match(markdown, /    - \*\*答三。\*\*\n/, '没标的就不写括号')
  assert.doesNotMatch(markdown, /答三。\*\* 〔/)
})

test('回头看清单：存疑与上游已变的进 ## 待解决，隐藏的不进', () => {
  const nodes = [
    { id: 'a', parentId: null, turn: 1, title: '问一', summary: '答一。', brief: '', verdict: 'shaky' },
    { id: 'b', parentId: 'a', turn: 2, title: '问二', summary: '答二。', brief: '' },
    { id: 'h', parentId: 'a', turn: 3, title: '藏起来', summary: '藏着', brief: '', verdict: 'shaky', hidden: true },
  ]
  const todos = collectTodos(nodes, new Set(['b']))
  assert.equal(todos.length, 2)
  assert.match(todos[0], /^存疑：「答一。」需要验证/)
  assert.match(todos[1], /^上下文已变：「答二。」/)

  const markdown = assembleNote({
    nodes,
    qas: [],
    todos,
    title: '待办导出',
    category: '电源设计',
    summary: 's',
    source: 'DSH',
    path: 'p',
    date: '2026-12-06',
  })
  assert.match(markdown, /## 待解决 \/ 待验证/)
  assert.match(markdown, /- \[ \] 存疑：「答一。」需要验证/)
  assert.doesNotMatch(markdown, /藏着/)
})

test('为什么节点在导出里标「追问依据」，和画布发散区分开', () => {
  const nodes = [
    { id: 'a', parentId: null, turn: 1, title: '问一', summary: '答一。', brief: '' },
    { id: 'w1', parentId: 'a', turn: null, kind: 'why', title: '为什么', summary: '依据有几条。', brief: '', answer: 'x' },
  ]
  const markdown = assembleNote({ nodes, qas: [], title: 'why 测试', category: '电源设计', summary: 's', source: 'DSH', path: 'p', date: '2026-12-06' })
  assert.match(markdown, /- \*\*依据有几条。\*\* 〈追问依据〉/)
})

test('assembleNote 把分类、标题、树都写进笔记', () => {
  const markdown = assembleNote({
    nodes,
    qas: [],
    title: '反激调试笔记',
    category: '电源设计',
    tags: ['TreeTalk'],
    summary: '共 3 个泡泡。',
    source: 'DSH 会话 s1',
    path: '日常学习有感/杂乱但是很有趣的知识？/电源设计',
    date: '2026-12-06',
  })
  assert.match(markdown, /^---\n分类: 电源设计/)
  assert.match(markdown, /# 反激调试笔记/)
  assert.match(markdown, /- \*\*答一。\*\*/)
  assert.match(markdown, /  - \*\*答二。\*\*/)
  assert.match(markdown, /创建日期: 2026-12-06/)
})
