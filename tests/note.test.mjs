import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanFileName, obsidianUri, renderFrontmatter, renderNote, renderTreeLines } from '../lib/note.js'

test('cleanFileName 去掉非法字符并补后缀', () => {
  assert.equal(cleanFileName('反激/调试:要点?'), '反激 调试 要点.md')
  assert.equal(cleanFileName('   '), '未命名.md')
  assert.equal(cleanFileName('一'.repeat(80)).length, 63)
})

test('renderFrontmatter 按库里的字段顺序', () => {
  const text = renderFrontmatter({
    TreeTalk: true,
    标签: ['TreeTalk', '反激'],
    分类: '电源设计',
    创建日期: '2026-12-05',
    状态: '待整理',
  })
  const lines = text.split('\n')
  assert.equal(lines[0], '---')
  assert.equal(lines[1], '分类: 电源设计')
  assert.equal(lines[2], '标签: [TreeTalk, 反激]')
  assert.equal(lines[lines.length - 1], '---')
  assert.ok(text.includes('TreeTalk: true'))
})

test('renderTreeLines 缩进表达层级', () => {
  const lines = renderTreeLines([
    { title: '二', brief: '结论', children: [{ title: '二点一' }] },
  ])
  assert.deepEqual(lines, ['- **二** — 结论', '  - **二点一**'])
})

test('renderNote 有骨架章节', () => {
  const note = renderNote({
    title: '反激调试',
    summary: '先建立器件基线。',
    tree: [{ title: '先筛管子', brief: '建立基线' }],
    qas: [{ title: '先筛管子', question: '为什么？', answer: '因为后面对比要靠它。' }],
    todos: ['160°C 是壳温还是结温'],
    links: ['可疑技术点清单'],
    meta: { category: '电源设计', tags: ['TreeTalk'], date: '2026-12-05', source: 'DSH 会话 session-1' },
  })
  assert.ok(note.startsWith('---\n分类: 电源设计'))
  assert.ok(note.includes('# 反激调试'))
  assert.ok(note.includes('> [!info] 来源'))
  assert.ok(note.includes('## 一句话总结'))
  assert.ok(note.includes('## 思维路径'))
  assert.ok(note.includes('- **先筛管子** — 建立基线'))
  assert.ok(note.includes('## 关键问答'))
  assert.ok(note.includes('## 待解决 / 待验证'))
  assert.ok(note.includes('- [ ] 160°C 是壳温还是结温'))
  assert.ok(note.includes('- [[可疑技术点清单]]'))
  assert.ok(note.endsWith('\n'))
})

test('obsidianUri 编码中文与空格，去掉 .md', () => {
  const uri = obsidianUri({ vault: 'PCB设计', relPath: '日常学习有感/0049底板/反激 调试.md' })
  assert.equal(uri, `obsidian://open?vault=${encodeURIComponent('PCB设计')}&file=${encodeURIComponent('日常学习有感/0049底板/反激 调试')}`)
  assert.ok(!uri.includes('.md'))
})
