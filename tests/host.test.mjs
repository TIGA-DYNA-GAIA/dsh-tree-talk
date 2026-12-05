import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { readTree } from '../lib/store.js'

const waitFor = async (check, timeoutMs = 1500) => {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await check()) return true
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return false
}

async function withHome(run) {
  const home = await mkdtemp(join(tmpdir(), 'tt-host-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    return await run(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
}

function fakeCtx() {
  const handlers = new Map()
  const live = new Map()
  const ctx = {
    on(name, fn) {
      handlers.set(name, fn)
    },
    effect(fn) {
      const dispose = fn()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    webServer: { register: () => () => {} },
    sessions: { list: () => [...live.values()], get: (id) => live.get(id) },
    logger: { warn() {} },
  }
  apply(ctx)
  assert.equal(typeof handlers.get('session/event'), 'function', 'apply 应该订阅 session/event')
  return { emit: handlers.get('session/event'), created: handlers.get('session/created'), live }
}

test('正常完成的回合会落盘成节点', async () => {
  await withHome(async (home) => {
    const { emit } = fakeCtx()
    const session = { id: 'session-9' }
    emit(session, { type: 'user/message', seq: 1, data: { role: 'user', content: [{ type: 'text', text: '第一问' }] } })
    emit(session, { type: 'assistant/message', seq: 2, data: { turn: 1 } })
    emit(session, { type: 'turn/end', seq: 3, data: { turn: 1, reason: { kind: 'completed' } } })

    const ok = await waitFor(async () => (await readTree('session-9', home)).nodes.length === 1)
    assert.ok(ok, '节点应在 1.5 秒内落盘')
    const doc = await readTree('session-9', home)
    assert.equal(doc.nodes[0].title, '第一问')
    assert.equal(doc.nodes[0].userSeq, 1)
    assert.equal(doc.nodes[0].assistantSeq, 2)
    assert.equal(doc.trunkCursor, 't1')
    assert.equal(doc.focus, 't1')
  })
})

test('被打断的回合不落节点', async () => {
  await withHome(async (home) => {
    const { emit } = fakeCtx()
    const session = { id: 'session-10' }
    emit(session, { type: 'user/message', seq: 1, data: { role: 'user', content: [{ type: 'text', text: '被打断' }] } })
    emit(session, { type: 'assistant/message', seq: 2, data: { turn: 1 } })
    emit(session, { type: 'turn/end', seq: 3, data: { turn: 1, reason: { kind: 'aborted' } } })
    await new Promise((resolve) => setTimeout(resolve, 120))
    const doc = await readTree('session-10', home)
    assert.equal(doc.nodes.length, 0)
  })
})

test('两个回合串成父子关系', async () => {
  await withHome(async (home) => {
    const { emit } = fakeCtx()
    const session = { id: 'session-11' }
    for (const turn of [1, 2]) {
      emit(session, { type: 'user/message', seq: turn * 10, data: { role: 'user', content: [{ type: 'text', text: `第 ${turn} 问` }] } })
      emit(session, { type: 'assistant/message', seq: turn * 10 + 1, data: { turn } })
      emit(session, { type: 'turn/end', seq: turn * 10 + 2, data: { turn, reason: { kind: 'completed' } } })
    }
    const ok = await waitFor(async () => (await readTree('session-11', home)).nodes.length === 2)
    assert.ok(ok)
    const doc = await readTree('session-11', home)
    assert.equal(doc.nodes[1].parentId, 't1')
    assert.equal(doc.trunkCursor, 't2')
  })
})

test('session/created 会把历史回合回填成树', async () => {
  await withHome(async (home) => {
    const { created, live } = fakeCtx()
    const session = {
      id: 'session-12',
      snapshotEvents: () => [
        { type: 'turn/start', seq: 1, data: { turn: 1 } },
        { type: 'user/message', seq: 2, data: { role: 'user', content: [{ type: 'text', text: '老问题一' }] } },
        { type: 'assistant/message', seq: 3, data: { turn: 1, message: { role: 'assistant', content: [] } } },
        { type: 'turn/end', seq: 4, data: { turn: 1, reason: { kind: 'completed' } } },
        { type: 'user/message', seq: 5, data: { role: 'user', content: [{ type: 'text', text: '老问题二' }] } },
        { type: 'assistant/message', seq: 6, data: { turn: 2 } },
        { type: 'turn/end', seq: 7, data: { turn: 2, reason: { kind: 'completed' } } },
      ],
    }
    live.set('session-12', session)
    created(session)
    const ok = await waitFor(async () => (await readTree('session-12', home)).nodes.length === 2)
    assert.ok(ok, '历史回合应在 1.5 秒内被回填')
    const doc = await readTree('session-12', home)
    assert.equal(doc.nodes[0].title, '老问题一')
    assert.equal(doc.nodes[1].parentId, 't1')
    assert.equal(doc.trunkCursor, 't2')
  })
})
