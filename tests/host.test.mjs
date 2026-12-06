import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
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

function fakeResponse() {
  const out = { status: 0, headers: null, body: '' }
  return {
    out,
    writeHead(status, headers) { out.status = status; out.headers = headers },
    end(body) { out.body = body ?? '' },
  }
}

function postReq(url, body) {
  const req = new EventEmitter()
  req.method = 'POST'
  req.url = url
  setImmediate(() => {
    req.emit('data', Buffer.from(JSON.stringify(body)))
    req.emit('end')
  })
  return req
}

function fakeCtx(options = {}) {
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
    inject(_deps, callback) {
      return callback({ get: (name) => (name === 'llm' ? options.llm : undefined) })
    },
    get(name) {
      return name === 'llm' ? options.llm : undefined
    },
    webServer: {
      register(definition) {
        ctx.route = definition
        return () => {}
      },
    },
    sessions: { list: () => [...live.values()], get: (id) => live.get(id) },
    logger: { warn() {} },
  }
  apply(ctx)
  assert.equal(typeof handlers.get('session/event'), 'function', 'apply 应该订阅 session/event')
  return { emit: handlers.get('session/event'), created: handlers.get('session/created'), live, ctx }
}

const turn = (session, n, question, answer) => [
  { type: 'user/message', seq: n * 10, data: { role: 'user', content: [{ type: 'text', text: question }] } },
  { type: 'assistant/message', seq: n * 10 + 1, data: { turn: n, message: { role: 'assistant', content: [{ type: 'text', text: answer }] } } },
  { type: 'turn/end', seq: n * 10 + 2, data: { turn: n, reason: { kind: 'completed' } } },
]

test('正常完成的回合会落盘成节点', async () => {
  await withHome(async (home) => {
    const { emit } = fakeCtx()
    const session = { id: 'session-9' }
    for (const event of turn(session, 1, '第一问', '第一答。')) emit(session, event)

    const ok = await waitFor(async () => (await readTree('session-9', home)).nodes.length === 1)
    assert.ok(ok, '节点应在 1.5 秒内落盘')
    const doc = await readTree('session-9', home)
    assert.equal(doc.nodes[0].title, '第一问')
    assert.equal(doc.nodes[0].summary, '第一答。')
    assert.equal(doc.nodes[0].userSeq, 10)
    assert.equal(doc.nodes[0].assistantSeq, 11)
    assert.equal(doc.trunkCursor, 't1')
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
    for (const event of turn(session, 1, '第 1 问', '答 1。')) emit(session, event)
    for (const event of turn(session, 2, '第 2 问', '答 2。')) emit(session, event)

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
        { type: 'assistant/message', seq: 3, data: { turn: 1, message: { role: 'assistant', content: [{ type: 'text', text: '老答案一。' }] } } },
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
    assert.equal(doc.nodes[0].summary, '老答案一。')
    assert.equal(doc.nodes[1].parentId, 't1')
    assert.equal(doc.trunkCursor, 't2')
  })
})

test('挂成旁支后，下一问挂在锚点下、并自动回主干', async () => {
  await withHome(async (home) => {
    const { emit, ctx } = fakeCtx()
    const session = { id: 'session-13' }
    for (const event of turn(session, 1, '主线一', '答一。')) emit(session, event)
    await waitFor(async () => (await readTree('session-13', home)).nodes.length === 1)

    const res = fakeResponse()
    await ctx.route.handler(postReq('/tree-talk/api/side', { sessionId: 'session-13', anchorId: 't1' }), res)
    assert.equal(res.out.status, 200)
    assert.equal(JSON.parse(res.out.body).pendingSide.anchorId, 't1')

    for (const event of turn(session, 2, '插一句', '旁支回答。')) emit(session, event)
    const ok = await waitFor(async () => (await readTree('session-13', home)).nodes.length === 2)
    assert.ok(ok)

    const doc = await readTree('session-13', home)
    assert.equal(doc.nodes[1].kind, 'side')
    assert.equal(doc.nodes[1].parentId, 't1')
    assert.equal(doc.pendingSide, null, '问完应清空待挂状态')
    assert.equal(doc.trunkCursor, 't1', '主干游标不应被旁支推进')
  })
})

test('取消旁支后，下一问回到主干', async () => {
  await withHome(async (home) => {
    const { emit, ctx } = fakeCtx()
    const session = { id: 'session-14' }
    for (const event of turn(session, 1, '主线一', '答一。')) emit(session, event)
    await waitFor(async () => (await readTree('session-14', home)).nodes.length === 1)

    await ctx.route.handler(postReq('/tree-talk/api/side', { sessionId: 'session-14', anchorId: 't1' }), fakeResponse())
    const res = fakeResponse()
    await ctx.route.handler(postReq('/tree-talk/api/side/cancel', { sessionId: 'session-14' }), res)
    assert.equal(res.out.status, 200)
    assert.equal(JSON.parse(res.out.body).pendingSide, null)

    for (const event of turn(session, 2, '接着主线', '答二。')) emit(session, event)
    await waitFor(async () => (await readTree('session-14', home)).nodes.length === 2)
    const doc = await readTree('session-14', home)
    assert.equal(doc.nodes[1].kind, 'main')
    assert.equal(doc.nodes[1].parentId, 't1')
  })
})
