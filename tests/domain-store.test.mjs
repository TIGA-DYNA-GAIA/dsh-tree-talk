/** 官方 storageDomain 镜像：双写、回灌只补缺、坏数据拒写。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { importMissing, openDomainStore } from '../lib/domain-store.js'

/** 假的 storageDomain：只要 open() 返回带 table() 的 domain 就够验逻辑。 */
function fakeStorage(initial = {}) {
  const rows = new Map(Object.entries(initial))
  const calls = { opened: 0, closed: 0, puts: 0 }
  const storageDomain = {
    async open(spec) {
      calls.opened += 1
      assert.equal(typeof spec.name, 'string', 'spec 要有名字')
      assert.equal(typeof spec.version, 'number')
      return {
        name: spec.name,
        table(name) {
          assert.equal(name, 'sessions')
          return {
            get: (key) => rows.get(key),
            put: async (key, value) => { calls.puts += 1; rows.set(key, value) },
            keys: () => rows.keys(),
          }
        },
        async close() { calls.closed += 1 },
      }
    },
  }
  return { storageDomain, rows, calls }
}

const SPEC = { name: 'tree_talk', version: 1, tables: { sessions: { valueSchema: null } } }

test('没有 storageDomain 时返回 null，不抛错', async () => {
  assert.equal(await openDomainStore(undefined, { spec: SPEC }), null)
  assert.equal(await openDomainStore({}, { spec: SPEC }), null)
})

test('写入 / 读回 / 列出 key', async () => {
  const { storageDomain, rows } = fakeStorage()
  const store = await openDomainStore(storageDomain, { spec: SPEC })
  assert.equal(await store.write({ sessionId: 's1', version: 1, nodes: [] }), true)
  assert.equal(rows.has('s1'), true)
  assert.deepEqual((await store.read('s1')).sessionId, 's1')
  assert.deepEqual(await store.keys(), ['s1'])
  assert.equal(await store.read('nope'), null)
})

test('形状不对的文档拒绝写，别污染 domain', async () => {
  const { storageDomain, calls } = fakeStorage()
  const store = await openDomainStore(storageDomain, { spec: SPEC })
  assert.equal(await store.write({ version: 1, nodes: [] }), false, '缺 sessionId')
  assert.equal(await store.write({ sessionId: 's1', version: 1 }), false, 'nodes 不是数组')
  assert.equal(await store.write(null), false)
  assert.equal(calls.puts, 0, '一次都不该真的写进去')
})

test('回灌只补缺，不覆盖已有的', async () => {
  const { storageDomain, rows } = fakeStorage({ s1: { sessionId: 's1', version: 1, nodes: [{ id: 'new' }] } })
  const store = await openDomainStore(storageDomain, { spec: SPEC })
  const imported = await importMissing(store, [
    { sessionId: 's1', version: 1, nodes: [{ id: 'old' }] },
    { sessionId: 's2', version: 1, nodes: [] },
  ])
  assert.equal(imported, 1, '只有缺的那份被写进去')
  assert.deepEqual(rows.get('s1').nodes, [{ id: 'new' }], '已有的不被覆盖')
  assert.equal(rows.has('s2'), true)
})

test('close 会转给底下的 domain', async () => {
  const { storageDomain, calls } = fakeStorage()
  const store = await openDomainStore(storageDomain, { spec: SPEC })
  await store.close()
  assert.equal(calls.closed, 1)
})
