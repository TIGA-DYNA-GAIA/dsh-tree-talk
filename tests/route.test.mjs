import test from 'node:test'
import assert from 'node:assert/strict'
import { TOPIC_ROOT, findExistingDir, groupByDir, normalizeDirName, planTarget, targetFor } from '../lib/route.js'

const dirs = [
  '日常学习有感/0049',
  '日常学习有感/0049底板',
  '日常学习有感/杂乱但是很有趣的知识？/电源设计',
  '日常学习有感/杂乱但是很有趣的知识？/功率器件',
  '视频笔记/电源设计',
]

test('normalizeDirName 抹平空格/全角/问号/大小写', () => {
  assert.equal(normalizeDirName('电源设计？'), '电源设计')
  assert.equal(normalizeDirName(' 电源 设计 '), '电源设计')
  assert.equal(normalizeDirName('ＥＤＡ－ＰＣＢ'), 'eda-pcb')
  assert.equal(normalizeDirName('电源设计（副本）'), '电源设计')
})

test('findExistingDir 先全等再包含', () => {
  assert.equal(findExistingDir(dirs, '日常学习有感/杂乱但是很有趣的知识？/电源设计 '), '日常学习有感/杂乱但是很有趣的知识？/电源设计')
  assert.equal(findExistingDir(dirs, '日常学习有感/0049'), '日常学习有感/0049')
  assert.equal(findExistingDir(dirs, '日常学习有感/0049底板'), '日常学习有感/0049底板')
  assert.equal(findExistingDir(dirs, '日常学习有感/电磁兼容'), null)
})

test('targetFor 四条轴', () => {
  assert.equal(targetFor({ axis: 'topic', category: '电源设计' }), `${TOPIC_ROOT}/电源设计`)
  assert.equal(targetFor({ axis: 'project', project: '0049底板' }), '日常学习有感/0049底板')
  assert.equal(targetFor({ axis: 'video', category: '电源设计' }), '视频笔记/电源设计')
  assert.equal(targetFor({ axis: 'study', category: '大师篇' }), 'PCB设计学习/大师篇')
  assert.equal(targetFor({ axis: 'project' }), null)
})

test('planTarget：已有目录直接放，没有才标记新建', () => {
  const hit = planTarget({ axis: 'topic', category: '电源设计', dirs })
  assert.deepEqual(hit, { dir: `${TOPIC_ROOT}/电源设计`, wanted: `${TOPIC_ROOT}/电源设计`, isNew: false })

  const miss = planTarget({ axis: 'topic', category: '电磁兼容', dirs })
  assert.equal(miss.dir, `${TOPIC_ROOT}/电磁兼容`)
  assert.equal(miss.isNew, true)

  const project = planTarget({ axis: 'project', project: '0049底板', dirs })
  assert.equal(project.isNew, false)
  assert.equal(project.dir, '日常学习有感/0049底板')

  assert.deepEqual(planTarget({ axis: 'project', dirs }), { dir: null, wanted: null, isNew: false, reason: 'needs-project' })
})

test('groupByDir 跨目录拆篇', () => {
  const items = [
    { id: 'a', dir: 'X' },
    { id: 'b', dir: 'Y' },
    { id: 'c', dir: 'X' },
    { id: 'd', dir: null },
  ]
  const groups = groupByDir(items, (item) => item.dir)
  assert.equal(groups.length, 3)
  assert.deepEqual(groups.find((group) => group.dir === 'X').members.map((item) => item.id), ['a', 'c'])
  assert.equal(groups.find((group) => group.dir === null).members.length, 1)
})
