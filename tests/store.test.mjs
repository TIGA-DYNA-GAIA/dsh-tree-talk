import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptyDoc, readTree, safeSessionId, treePath, writeTree } from '../lib/store.js'

const makeHome = () => mkdtemp(join(tmpdir(), 'tt-store-'))

test('safeSessionId 挡路径穿越', () => {
  assert.equal(safeSessionId('session-1'), 'session-1')
  assert.equal(safeSessionId('../evil'), '.._evil')
  assert.equal(safeSessionId('a/b\\c'), 'a_b_c')
  assert.equal(safeSessionId(''), 'unknown')
})

test('treePath 落在 tree-talk/sessions 下', async () => {
  const home = await makeHome()
  assert.ok(treePath('session-1', home).endsWith(join('tree-talk', 'sessions', 'session-1.json')))
})

test('读不到文件时返回空树', async () => {
  const home = await makeHome()
  const doc = await readTree('session-x', home)
  assert.deepEqual(doc.nodes, [])
  assert.equal(doc.version, 1)
  assert.equal(doc.sessionId, 'session-x')
})

test('写进去能原样读回', async () => {
  const home = await makeHome()
  const doc = {
    ...emptyDoc('s1'),
    nodes: [{ id: 't1', parentId: null, kind: 'main', title: '问题' }],
    trunkCursor: 't1',
    focus: 't1',
  }
  const file = await writeTree(doc, home)
  const back = await readTree('s1', home)
  assert.equal(back.nodes.length, 1)
  assert.equal(back.trunkCursor, 't1')
  assert.equal(back.focus, 't1')
  const raw = await readFile(file, 'utf8')
  assert.ok(raw.startsWith('{\n  "version": 1'))
})

test('损坏的 JSON 会被备份，不覆盖、不抛错', async () => {
  const home = await makeHome()
  const file = treePath('s2', home)
  const doc = { ...emptyDoc('s2'), nodes: [{ id: 't1' }] }
  await writeTree(doc, home)
  await writeFile(file, '{ 这不是 JSON', 'utf8')

  const back = await readTree('s2', home)
  assert.deepEqual(back.nodes, [])

  const files = await readdir(join(home, 'tree-talk', 'sessions'))
  assert.ok(files.some((name) => name.startsWith('s2.json.corrupt-')))
})

test('不认识的 version 也按损坏处理', async () => {
  const home = await makeHome()
  const file = treePath('s3', home)
  await writeTree(emptyDoc('s3'), home)
  await writeFile(file, JSON.stringify({ version: 99, nodes: [] }), 'utf8')
  const back = await readTree('s3', home)
  assert.equal(back.version, 1)
  assert.deepEqual(back.nodes, [])
})
