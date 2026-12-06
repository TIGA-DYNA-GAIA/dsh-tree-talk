import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { readTree, writeTree, emptyDoc } from '../lib/store.js'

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
    // 插件里有异步尾巴（refine→persist）：等它落地再还原 DSH_HOME，
    // 否则这些收尾写会落到真实的 DSH_HOME 里去污染真数据。
    await new Promise((resolve) => setTimeout(resolve, 250))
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

/** 带时间戳与工具调用的一回合事件（验证元信息与补漏）。 */
function timedTurn(turnNo, question, answer, base = 1000) {
  return [
    { type: 'user/message', seq: turnNo * 10, time: base, data: { role: 'user', content: [{ type: 'text', text: question }] } },
    { type: 'turn/start', seq: turnNo * 10 + 1, time: base, data: { turn: turnNo } },
    { type: 'tool/call', seq: turnNo * 10 + 2, time: base + 200, data: { callId: `c${turnNo}`, name: 'read' } },
    { type: 'assistant/message', seq: turnNo * 10 + 3, time: base + 1800, data: { turn: turnNo, message: { role: 'assistant', content: [{ type: 'text', text: answer }] } } },
    { type: 'turn/end', seq: turnNo * 10 + 4, time: base + 2200, data: { turn: turnNo, reason: { kind: 'completed' } } },
  ]
}

test('插件在回合中途被重载：只收到 turn/end，也要靠日志把这一回合捞回来', async () => {
  await withHome(async (home) => {
    const { emit } = fakeCtx()
    const events = timedTurn(1, '被丢掉的问', '捞回来的答。')
    const session = { id: 'session-recover', snapshotEvents: () => events }
    // 只补发 turn/end：模拟内存里的 pending 已经没了
    emit(session, events[events.length - 1])
    const ok = await waitFor(async () => (await readTree('session-recover', home)).nodes.length === 1)
    assert.ok(ok, '应该从会话日志里把这个回合补回来')
    const doc = await readTree('session-recover', home)
    assert.equal(doc.nodes[0].title, '被丢掉的问')
    assert.equal(doc.nodes[0].tools, 1, '工具次数也要补上')
    assert.equal(doc.nodes[0].durationMs, 2200, '耗时从 turn/start 到 turn/end')
  })
})

test('浏览器改过的树，不会被下一次回合提交覆盖（Host 缓存要同步）', async () => {
  await withHome(async (home) => {
    const { ctx, live, emit } = fakeCtx()
    const events = [...timedTurn(1, '第一问', '第一答。')]
    const session = { id: 'session-race', snapshotEvents: () => events }
    live.set('session-race', session)
    for (const event of events) emit(session, event)
    await waitFor(async () => (await readTree('session-race', home)).nodes.length === 1)

    // 通过 HTTP 把 t1 藏起来（走的是 API 写盘，Host 内存里的缓存要跟着更新）
    const hide = fakeResponse()
    await ctx.route.handler(postReq('/tree-talk/api/nodes/hide', { sessionId: 'session-race', nodeId: 't1', hidden: true }), hide)
    assert.equal(hide.out.status, 200)

    // 再来一个回合：Host 会用自己的缓存整份写盘
    events.push(...timedTurn(2, '第二问', '第二答。', 9000))
    for (const event of events.slice(-5)) emit(session, event)
    await waitFor(async () => (await readTree('session-race', home)).nodes.length === 2)

    const doc = await readTree('session-race', home)
    assert.equal(doc.nodes.length, 2)
    assert.equal(doc.nodes.find((node) => node.id === 't1').hidden, true, 'HTTP 那边设的隐藏不能被回合提交冲掉')
  })
})

test('多选发散：用 llm 生成答案，落成画布节点（不占会话回合）', async () => {
  await withHome(async (home) => {
    const prompts = []
    const llm = {
      async *stream(options) {
        prompts.push(options)
        yield { type: 'text-delta', text: '画布生成的答案。' }
        yield { type: 'finish' }
      },
    }
    const { ctx, live, emit } = fakeCtx({ llm })
    const events = timedTurn(1, '第一问', '第一答。')
    const session = {
      id: 'session-fanout',
      snapshotEvents: () => events,
      requestHeader: () => ({ config: { provider: 'p', model: 'm' } }),
    }
    live.set('session-fanout', session)
    // 先造出 t1
    for (const event of events) emit(session, event)
    await waitFor(async () => (await readTree('session-fanout', home)).nodes.length === 1)

    const res = fakeResponse()
    await ctx.route.handler(postReq('/tree-talk/api/fanout', {
      sessionId: 'session-fanout',
      parentId: 't1',
      question: '换个角度问一句',
      contextText: '这一支的上下文',
    }), res)
    assert.equal(res.out.status, 200, '发散应该成功')
    const doc = JSON.parse(res.out.body)
    const node = doc.nodes.find((item) => item.kind === 'fanout')
    assert.equal(node.parentId, 't1')
    assert.equal(node.turn, null)
    assert.equal(node.answer, '画布生成的答案。')
    assert.ok(prompts.length > 0, 'llm 应该被调用过')
    // 第一次调用是给回合做总结的，发散请求在后面
    const fanoutPrompt = prompts.map((item) => String(item.messages[0].content[0].text)).find((text) => text.includes('这一支的上下文'))
    assert.ok(fanoutPrompt, 'llm 应该收到发散请求')
    assert.match(fanoutPrompt, /换个角度问一句/)
  })
})

test('漏掉的回合会在读树时补上，且补漏是幂等的', async () => {
  await withHome(async (home) => {
    const { ctx, live } = fakeCtx()
    const events = [...timedTurn(1, '第一问', '第一答。'), ...timedTurn(2, '第二问', '第二答。', 5000)]
    await writeTree({
      ...emptyDoc('session-gap'),
      nodes: [{ id: 't1', parentId: null, turn: 1, kind: 'main', title: '第一问', summary: '第一答。', brief: '', status: 'seed', flag: 'normal' }],
      trunkCursor: 't1',
      focus: 't1',
    })
    const session = { id: 'session-gap', snapshotEvents: () => events }
    live.set('session-gap', session)

    const res = fakeResponse()
    await ctx.route.handler({ method: 'GET', url: '/tree-talk/api/session/session-gap', headers: {} }, res)
    assert.equal(res.out.status, 200)
    const body = JSON.parse(res.out.body)
    assert.equal(body.nodes.length, 2, '缺的第二回合应该补上')
    assert.equal(body.nodes[1].turn, 2)
    assert.equal(body.nodes[1].parentId, 't1')

    const again = fakeResponse()
    await ctx.route.handler({ method: 'GET', url: '/tree-talk/api/session/session-gap', headers: {} }, again)
    assert.equal(JSON.parse(again.out.body).nodes.length, 2, '补漏必须幂等')
  })
})
