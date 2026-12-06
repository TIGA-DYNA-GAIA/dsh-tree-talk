import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { readTree } from '../lib/store.js'

const waitFor = async (check, timeoutMs = 2000) => {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await check()) return true
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return false
}

async function withHome(run) {
  const home = await mkdtemp(join(tmpdir(), 'tt-refine-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    return await run(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
}

function fakeCtx(llm) {
  const handlers = new Map()
  const ctx = {
    on(name, fn) { handlers.set(name, fn) },
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    inject(_deps, callback) { return callback({ get: (name) => (name === 'llm' ? llm : undefined) }) },
    get(name) { return name === 'llm' ? llm : undefined },
    webServer: { register: () => () => {} },
    sessions: { list: () => [], get: () => undefined },
    logger: { warn() {} },
  }
  apply(ctx)
  return handlers.get('session/event')
}

const round = (seq, turn, question, answer) => [
  { type: 'user/message', seq, data: { role: 'user', content: [{ type: 'text', text: question }] } },
  { type: 'assistant/message', seq: seq + 1, data: { turn, message: { role: 'assistant', content: [{ type: 'text', text: answer }] } } },
  { type: 'turn/end', seq: seq + 2, data: { turn, reason: { kind: 'completed' } } },
]

test('模型总结会写进节点的 aiSummary', async () => {
  await withHome(async (home) => {
    const llm = {
      async *stream() {
        yield { type: 'text-delta', text: '先建基线再对比' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }
    const emit = fakeCtx(llm)
    const session = { id: 'session-20', requestHeader: () => ({ config: { provider: 'p', model: 'm' } }) }
    for (const event of round(10, 1, '为什么先筛管子', '因为要先建立基线，后面的异常才有对照。')) emit(session, event)

    const ok = await waitFor(async () => (await readTree('session-20', home)).nodes[0]?.aiSummary === '先建基线再对比')
    assert.ok(ok, 'aiSummary 应在 2 秒内写回')
    const doc = await readTree('session-20', home)
    assert.equal(doc.nodes[0].aiSummary, '先建基线再对比')
    assert.equal(doc.nodes[0].aiTried, true)
    assert.equal(doc.nodes[0].summary, '因为要先建立基线，后面的异常才有对照。')
  })
})

test('没有模型时不阻塞，只标记 aiTried', async () => {
  await withHome(async (home) => {
    const emit = fakeCtx(undefined)
    const session = { id: 'session-21' }
    for (const event of round(10, 1, '问', '答。')) emit(session, event)

    const ok = await waitFor(async () => (await readTree('session-21', home)).nodes[0]?.aiTried === true)
    assert.ok(ok)
    const doc = await readTree('session-21', home)
    assert.equal(doc.nodes[0].aiSummary, '')
  })
})

test('总结失败（抛错）也不影响树', async () => {
  await withHome(async (home) => {
    const llm = {
      async *stream() {
        throw new Error('boom')
      },
    }
    const emit = fakeCtx(llm)
    const session = { id: 'session-22', requestHeader: () => ({ config: { provider: 'p', model: 'm' } }) }
    for (const event of round(10, 1, '问', '答。')) emit(session, event)

    const ok = await waitFor(async () => (await readTree('session-22', home)).nodes.length === 1)
    assert.ok(ok)
    const doc = await readTree('session-22', home)
    assert.equal(doc.nodes[0].title, '问')
  })
})
