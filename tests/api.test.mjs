import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { API_PREFIX, makeApiHandler } from '../lib/api.js'
import { emptyDoc, writeTree } from '../lib/store.js'

function fakeResponse() {
  const out = { status: 0, headers: null, body: '' }
  return {
    out,
    writeHead(status, headers) { out.status = status; out.headers = headers },
    end(body) { out.body = body ?? '' },
  }
}

async function withHome(run) {
  const home = await mkdtemp(join(tmpdir(), 'tt-api-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    return await run(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
}

const handler = makeApiHandler()

test('GET 会话返回树 JSON', async () => {
  await withHome(async () => {
    await writeTree({ ...emptyDoc('s1'), nodes: [{ id: 't1', parentId: null, title: '问' }], trunkCursor: 't1' })
    const res = fakeResponse()
    await handler({ method: 'GET', url: `${API_PREFIX}/session/s1` }, res)
    assert.equal(res.out.status, 200)
    const body = JSON.parse(res.out.body)
    assert.equal(body.nodes.length, 1)
    assert.equal(body.trunkCursor, 't1')
  })
})

test('不是 GET 就 405', async () => {
  const res = fakeResponse()
  await handler({ method: 'POST', url: `${API_PREFIX}/session/s1` }, res)
  assert.equal(res.out.status, 405)
})

/** 一个最小的可读请求流：监听器一注册 'end' 就异步把 body 推出去。 */
function streamRequest(url, body) {
  const listeners = new Map()
  const payload = Buffer.from(JSON.stringify(body), 'utf8')
  const req = {
    method: 'POST',
    url,
    headers: {},
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      if (event === 'end') {
        queueMicrotask(() => {
          for (const emit of listeners.get('data') ?? []) emit(payload)
          for (const emit of listeners.get('end') ?? []) emit()
        })
      }
      return req
    },
  }
  return req
}

test('POST /layout 把位置写进树（视觉记忆）', async () => {
  await withHome(async () => {
    const res = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/layout`, { sessionId: 's-layout', positions: { t1: { x: 24, y: 96 } } }), res)
    assert.equal(res.out.status, 200)
    assert.equal(JSON.parse(res.out.body).count, 1)

    const read = fakeResponse()
    await handler({ method: 'GET', url: `${API_PREFIX}/session/s-layout` }, read)
    assert.deepEqual(JSON.parse(read.out.body).positions, { t1: { x: 24, y: 96 } })
  })
})

test('POST /layout 少了位置就 400，不会写坏树', async () => {
  await withHome(async () => {
    const res = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/layout`, { sessionId: 's-layout' }), res)
    assert.equal(res.out.status, 400)
  })
})

test('POST /edges 保存连线状态；不认识的形态一律 400', async () => {
  await withHome(async () => {
    const ok = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/edges`, {
      sessionId: 's-edges',
      edgeKinds: { 't1->t2': 'dashed', 't2->t3': 'cut' },
    }), ok)
    assert.equal(ok.out.status, 200)
    assert.equal(JSON.parse(ok.out.body).count, 2)

    const read = fakeResponse()
    await handler({ method: 'GET', url: `${API_PREFIX}/session/s-edges` }, read)
    assert.deepEqual(JSON.parse(read.out.body).edgeKinds, { 't1->t2': 'dashed', 't2->t3': 'cut' })

    const bad = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/edges`, { sessionId: 's-edges', edgeKinds: { 'a->b': 'rainbow' } }), bad)
    assert.equal(bad.out.status, 400)
  })
})

test('POST /layout 传空表就是「整理」：位置全清掉', async () => {
  await withHome(async () => {
    await writeTree({ ...emptyDoc('s-reset'), positions: { t1: { x: 8, y: 8 } } })
    const res = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/layout`, { sessionId: 's-reset', positions: {} }), res)
    assert.equal(res.out.status, 200)
    const read = fakeResponse()
    await handler({ method: 'GET', url: `${API_PREFIX}/session/s-reset` }, read)
    assert.deepEqual(JSON.parse(read.out.body).positions, {})
  })
})

test('POST /suggest 返回模型建议与候选分类；空树 400', async () => {
  await withHome(async () => {
    await writeTree({
      ...emptyDoc('s-sug'),
      nodes: [{ id: 't1', parentId: null, title: '问', summary: '答', brief: '' }],
    })
    const custom = makeApiHandler({
      suggest: async () => ({ title: '反激调试', category: '电源设计', tags: ['电源', '调试'], summary: '一句话总结' }),
    })
    const res = fakeResponse()
    await custom(streamRequest(`${API_PREFIX}/suggest`, { sessionId: 's-sug' }), res)
    assert.equal(res.out.status, 200)
    const body = JSON.parse(res.out.body)
    assert.equal(body.title, '反激调试')
    assert.equal(body.category, '电源设计')
    assert.deepEqual(body.tags, ['电源', '调试'])
    assert.ok(Array.isArray(body.candidates), '要把候选一起带回来，前端好校验')

    const empty = fakeResponse()
    await custom(streamRequest(`${API_PREFIX}/suggest`, { sessionId: 's-none' }), empty)
    assert.equal(empty.out.status, 400)
  })
})

test('GET /events 订阅后，写树立刻推给订阅者（SSE）', async () => {
  await withHome(async () => {
    const frames = []
    const stream = {
      status: 0,
      headers: null,
      writeHead(status, headers) { this.status = status; this.headers = headers },
      write(chunk) { frames.push(chunk); return true },
      end() {},
    }
    const req = { method: 'GET', url: `${API_PREFIX}/events?sessionId=s-live`, headers: {}, on() {} }
    await handler(req, stream)
    assert.equal(stream.status, 200)
    assert.match(String(stream.headers['content-type']), /text\/event-stream/)
    assert.ok(frames.some((frame) => frame.includes('connected')), '连上先发一帧握手')

    const write = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/layout`, { sessionId: 's-live', positions: { t1: { x: 8, y: 8 } } }), write)
    assert.equal(write.out.status, 200)

    const change = frames.find((frame) => frame.includes('event: change'))
    assert.ok(change, '写完之后应该收到 change 帧')
    const payload = JSON.parse(change.split('data: ')[1])
    assert.deepEqual(payload.positions, { t1: { x: 8, y: 8 } })
  })
})

test('POST /stale/rebuild：按现在的连线重标基线，stale 清零', async () => {
  await withHome(async () => {
    const { upstreamFingerprint } = await import('../lib/stale.js')
    const base = {
      ...emptyDoc('s-rebuild'),
      nodes: [
        { id: 't1', parentId: null, turn: 1, title: '根', summary: '根结论', brief: '' },
        { id: 't2', parentId: 't1', turn: 2, title: '二', summary: '二结论', brief: '' },
      ],
      edgeKinds: { 't1->t2': 'dashed' },
    }
    // 故意用「全实线」时的指纹当基线，让 t2 变 stale
    const staleDoc = { ...base, nodes: base.nodes.map((node) => ({ ...node, contextFp: upstreamFingerprint({ ...base, edgeKinds: {} }, node.id) })) }
    await writeTree(staleDoc)

    const before = fakeResponse()
    await handler({ method: 'GET', url: `${API_PREFIX}/session/s-rebuild`, headers: {} }, before)
    assert.equal(JSON.parse(before.out.body).nodes.find((node) => node.id === 't2').stale, true, '先确认它是 stale')

    const res = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/stale/rebuild`, { sessionId: 's-rebuild' }), res)
    assert.equal(res.out.status, 200)
    const body = JSON.parse(res.out.body)
    assert.equal(body.rebuilt, 1, '报告修了几个')
    assert.equal(body.nodes.some((node) => node.stale === true), false, '重标之后没有 stale')
  })
})

test('POST /nodes/verdict：标成立/存疑/清空，非法值 400', async () => {
  await withHome(async () => {
    await writeTree({ ...emptyDoc('s-verdict'), nodes: [{ id: 't1', parentId: null, turn: 1, title: '问', summary: '答', brief: '' }] })

    for (const [verdict, expected] of [['solid', 'solid'], ['shaky', 'shaky'], ['', '']]) {
      const res = fakeResponse()
      await handler(streamRequest(`${API_PREFIX}/nodes/verdict`, { sessionId: 's-verdict', nodeId: 't1', verdict }), res)
      assert.equal(res.out.status, 200, `标 ${verdict || '清空'} 应该成功`)
      assert.equal(JSON.parse(res.out.body).nodes[0].verdict, expected)
    }

    const bad = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/nodes/verdict`, { sessionId: 's-verdict', nodeId: 't1', verdict: 'great' }), bad)
    assert.equal(bad.out.status, 400)
    assert.equal(JSON.parse(bad.out.body).error, 'bad-verdict')

    const missing = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/nodes/verdict`, { sessionId: 's-verdict', nodeId: 'nope', verdict: 'solid' }), missing)
    assert.equal(missing.out.status, 404)
  })
})

test('POST /fanout 支持 kind=why 与自定义标题（why 层）', async () => {
  await withHome(async () => {
    await writeTree({
      ...emptyDoc('s-why'),
      nodes: [{ id: 't1', parentId: null, turn: 1, kind: 'main', title: '根', summary: '根结论', brief: '' }],
    })
    const ok = makeApiHandler({ fanout: async () => ({ answer: '依据是上下文里的两条事实。', question: '为什么' }) })
    const res = fakeResponse()
    await ok(streamRequest(`${API_PREFIX}/fanout`, {
      sessionId: 's-why',
      parentId: 't1',
      kind: 'why',
      title: '为什么：这一步凭什么成立',
      question: '这一步的结论凭什么成立？',
      contextText: '上下文',
    }), res)
    assert.equal(res.out.status, 200)
    const node = JSON.parse(res.out.body).nodes.find((item) => item.kind === 'why')
    assert.ok(node, '应该多出一个 why 节点')
    assert.equal(node.title, '为什么：这一步凭什么成立')
    assert.equal(node.turn, null)
  })
})

test('POST /nodes/regenerate：画布节点原地重写、旧答案留档、会话回合拒绝', async () => {
  await withHome(async () => {
    await writeTree({
      ...emptyDoc('s-regen'),
      nodes: [
        { id: 't1', parentId: null, turn: 1, title: '会话回合', summary: '根结论', brief: '' },
        {
          id: 'f1',
          parentId: 't1',
          turn: null,
          kind: 'fanout',
          title: '画布问题',
          summary: '旧结论',
          answer: '旧的答案。',
          brief: '',
          regeneratedAt: 111,
        },
      ],
    })
    const custom = makeApiHandler({
      fanout: async (_session, input) => ({ answer: `新答案（读到 ${input.contextText.length} 字上下文）`, question: input.question }),
    })

    const res = fakeResponse()
    await custom(streamRequest(`${API_PREFIX}/nodes/regenerate`, {
      sessionId: 's-regen',
      nodeId: 'f1',
      contextText: '上下文正文',
    }), res)
    assert.equal(res.out.status, 200)
    const node = JSON.parse(res.out.body).nodes.find((item) => item.id === 'f1')
    assert.match(node.answer, /^新答案/, '答案被替换')
    assert.equal(node.versions.length, 1, '旧答案进了版本')
    assert.equal(node.versions[0].answer, '旧的答案。')
    assert.ok(node.regeneratedAt > 111, '记录重新生成时间')
    assert.equal(typeof node.contextFp, 'string', '重写后要重置指纹，橙点才会消失')

    const sessionNode = fakeResponse()
    await custom(streamRequest(`${API_PREFIX}/nodes/regenerate`, { sessionId: 's-regen', nodeId: 't1' }), sessionNode)
    assert.equal(sessionNode.out.status, 400)
    assert.equal(JSON.parse(sessionNode.out.body).error, 'session-node')

    const broken = makeApiHandler({ fanout: async () => ({ error: 'empty-output' }) })
    const fail = fakeResponse()
    await broken(streamRequest(`${API_PREFIX}/nodes/regenerate`, { sessionId: 's-regen', nodeId: 'f1' }), fail)
    assert.equal(fail.out.status, 502)
  })
})

test('GET /search 跨会话找泡泡；空查询 400', async () => {
  await withHome(async () => {
    await writeTree({
      ...emptyDoc('s-a'),
      sessionTitle: '电源会话',
      nodes: [{ id: 't1', parentId: null, turn: 1, title: '反激变压器', summary: '先算匝比', brief: '' }],
    })
    await writeTree({
      ...emptyDoc('s-b'),
      sessionTitle: '插件会话',
      nodes: [{ id: 'f1', parentId: null, turn: null, kind: 'why', title: '为什么导出失败', summary: '分类路由缺失', brief: '' }],
    })

    const res = fakeResponse()
    await handler({ method: 'GET', url: `${API_PREFIX}/search?q=${encodeURIComponent('匝比')}`, headers: {} }, res)
    assert.equal(res.out.status, 200)
    const body = JSON.parse(res.out.body)
    assert.equal(body.total, 1)
    assert.equal(body.hits[0].nodeId, 't1')
    assert.equal(body.hits[0].sessionTitle, '电源会话')

    const why = fakeResponse()
    await handler({ method: 'GET', url: `${API_PREFIX}/search?q=${encodeURIComponent('路由')}`, headers: {} }, why)
    assert.equal(JSON.parse(why.out.body).hits[0].kind, 'why')

    const empty = fakeResponse()
    await handler({ method: 'GET', url: `${API_PREFIX}/search`, headers: {} }, empty)
    assert.equal(empty.out.status, 400)
  })
})

test('GET /sessions 列出磁盘上的树（含节点数、画布节点数、是否在线）', async () => {
  await withHome(async () => {
    await writeTree({ ...emptyDoc('session-a'), nodes: [{ id: 't1', parentId: null, turn: 1, title: '第一句问话', summary: '答', brief: '' }] })
    await writeTree({
      ...emptyDoc('session-b'),
      nodes: [
        { id: 't1', parentId: null, turn: 1, title: 'B 的问', summary: '答', brief: '' },
        { id: 'f1', parentId: 't1', turn: null, kind: 'fanout', title: '画布', summary: '画布答', brief: '' },
      ],
    })
    const live = makeApiHandler({ getSession: (id) => (id === 'session-b' ? { id } : undefined) })
    const res = fakeResponse()
    await live({ method: 'GET', url: `${API_PREFIX}/sessions`, headers: {} }, res)
    assert.equal(res.out.status, 200)
    const body = JSON.parse(res.out.body)
    assert.equal(body.total, 2)
    const b = body.sessions.find((item) => item.sessionId === 'session-b')
    assert.equal(b.nodeCount, 2)
    assert.equal(b.canvasCount, 1)
    assert.equal(b.live, true)
    const a = body.sessions.find((item) => item.sessionId === 'session-a')
    assert.equal(a.live, false, '不在线就是 false')
    assert.equal(a.title, '第一句问话', '没有会话标题时退回第一个泡泡的标题')
  })
})

test('POST /nodes：画布节点可删（并清掉对它的引用），会话回合只能藏', async () => {
  await withHome(async () => {
    await writeTree({
      ...emptyDoc('s-del'),
      nodes: [
        { id: 't1', parentId: null, turn: 1, title: '会话回合', summary: '根结论', brief: '' },
        { id: 'f1', parentId: 't1', turn: null, kind: 'fanout', title: '画布节点', summary: '画布结论', answer: '答', brief: '' },
        { id: 'f2', parentId: 'f1', turn: null, kind: 'fanout', title: '子节点', summary: '子结论', answer: '答2', brief: '', extraParents: ['f3'] },
        { id: 'f3', parentId: 't1', turn: null, kind: 'fanout', title: '另一颗', summary: '结论3', answer: '答3', brief: '' },
      ],
      positions: { f3: { x: 8, y: 8 } },
    })

    // 会话回合不许删
    const sessionNode = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/nodes/delete`, { sessionId: 's-del', nodeId: 't1' }), sessionNode)
    assert.equal(sessionNode.out.status, 400)
    assert.equal(JSON.parse(sessionNode.out.body).error, 'session-node')

    // 有子节点不许删（f1 下面还有 f2）
    const hasChild = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/nodes/delete`, { sessionId: 's-del', nodeId: 'f1' }), hasChild)
    assert.equal(hasChild.out.status, 400)
    assert.equal(JSON.parse(hasChild.out.body).error, 'has-children')

    // 画布叶子节点可以删，引用与位置一起清掉
    const ok = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/nodes/delete`, { sessionId: 's-del', nodeId: 'f3' }), ok)
    assert.equal(ok.out.status, 200)
    const body = JSON.parse(ok.out.body)
    assert.equal(body.nodes.some((node) => node.id === 'f3'), false, '节点没了')
    assert.deepEqual(body.nodes.find((node) => node.id === 'f2').extraParents, [], '引用被清掉')
    assert.equal(body.positions.f3, undefined, '位置也清掉')

    // 隐藏：会话回合可以藏
    const hide = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/nodes/hide`, { sessionId: 's-del', nodeId: 't1', hidden: true }), hide)
    assert.equal(hide.out.status, 200)
    assert.equal(JSON.parse(hide.out.body).nodes.find((node) => node.id === 't1').hidden, true)

    const show = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/nodes/hide`, { sessionId: 's-del', nodeId: 't1', hidden: false }), show)
    assert.equal(JSON.parse(show.out.body).nodes.find((node) => node.id === 't1').hidden, false)
  })
})

test('POST /fanout 落成画布节点；缺参数 400，模型失败 502', async () => {
  await withHome(async () => {
    await writeTree({
      ...emptyDoc('s-fan'),
      nodes: [{ id: 't1', parentId: null, turn: 1, kind: 'main', title: '根', summary: '根结论', brief: '' }],
    })
    const ok = makeApiHandler({ fanout: async () => ({ answer: '这是画布生成的答案。', question: '问' }) })
    const res = fakeResponse()
    await ok(streamRequest(`${API_PREFIX}/fanout`, {
      sessionId: 's-fan',
      parentId: 't1',
      question: '多选发散问一句',
      contextText: '上下文正文',
    }), res)
    assert.equal(res.out.status, 200)
    const node = JSON.parse(res.out.body).nodes.find((item) => item.kind === 'fanout')
    assert.ok(node, '应该多出一个 fanout 节点')
    assert.equal(node.parentId, 't1')
    assert.equal(node.turn, null, '画布节点没有会话回合号')
    assert.equal(node.answer, '这是画布生成的答案。')
    assert.equal(node.title, '多选发散问一句')

    const missing = fakeResponse()
    await ok(streamRequest(`${API_PREFIX}/fanout`, { sessionId: 's-fan', parentId: 't1' }), missing)
    assert.equal(missing.out.status, 400)

    const broken = makeApiHandler({ fanout: async () => ({ error: 'empty-output' }) })
    const fail = fakeResponse()
    await broken(streamRequest(`${API_PREFIX}/fanout`, { sessionId: 's-fan', parentId: 't1', question: '问' }), fail)
    assert.equal(fail.out.status, 502)
    assert.equal(JSON.parse(fail.out.body).error, 'empty-output')
  })
})

test('POST /refs 设引用支线；引用自己或自己的下游会被拒', async () => {
  await withHome(async () => {
    await writeTree({
      ...emptyDoc('s-ref'),
      nodes: [
        { id: 't1', parentId: null, title: '根', summary: '根结论', brief: '' },
        { id: 't2', parentId: 't1', title: '中', summary: '中结论', brief: '' },
        { id: 't3', parentId: 't2', title: '叶', summary: '叶结论', brief: '' },
        { id: 'x1', parentId: null, title: '旁支', summary: '旁支结论', brief: '' },
      ],
    })

    const ok = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/refs`, { sessionId: 's-ref', nodeId: 't2', refs: ['x1'] }), ok)
    assert.equal(ok.out.status, 200)
    const saved = JSON.parse(ok.out.body)
    assert.deepEqual(saved.nodes.find((node) => node.id === 't2').extraParents, ['x1'])

    const self = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/refs`, { sessionId: 's-ref', nodeId: 't2', refs: ['t2'] }), self)
    assert.equal(self.out.status, 400, '只给了自己：明确拒绝')
    assert.equal(JSON.parse(self.out.body).error, 'bad-refs')

    const readBack = fakeResponse()
    await handler({ method: 'GET', url: `${API_PREFIX}/session/s-ref` }, readBack)
    assert.deepEqual(JSON.parse(readBack.out.body).nodes.find((node) => node.id === 't2').extraParents, ['x1'], '被拒的请求不该改坏已有引用')

    const cycle = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/refs`, { sessionId: 's-ref', nodeId: 't2', refs: ['t3'] }), cycle)
    assert.equal(cycle.out.status, 400, '引用自己的下游会成环')
    assert.equal(JSON.parse(cycle.out.body).error, 'cycle')

    const clear = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/refs`, { sessionId: 's-ref', nodeId: 't2', refs: [] }), clear)
    assert.deepEqual(JSON.parse(clear.out.body).nodes.find((node) => node.id === 't2').extraParents, [])
  })
})

test('POST /export 的 scope：默认带后代，scope=node 只要选中的那几个', async () => {
  await withHome(async (home) => {
    const vault = join(home, 'vault')
    await mkdir(join(vault, '日常学习有感', '杂乱但是很有趣的知识？', '电源设计'), { recursive: true })
    const previousVault = process.env.TREE_TALK_VAULT
    process.env.TREE_TALK_VAULT = vault
    try {
      await writeTree({
        ...emptyDoc('s-scope'),
        nodes: [
          { id: 't1', parentId: null, title: '根', summary: '根结论', brief: '' },
          { id: 't2', parentId: 't1', title: '中', summary: '中结论', brief: '' },
          { id: 't3', parentId: 't2', title: '叶', summary: '叶结论', brief: '' },
        ],
      })

      const withDescendants = fakeResponse()
      await handler(streamRequest(`${API_PREFIX}/export`, {
        sessionId: 's-scope',
        nodeIds: ['t2'],
        axis: 'topic',
        category: '电源设计',
        dryRun: true,
      }), withDescendants)
      assert.equal(JSON.parse(withDescendants.out.body).nodeCount, 2, '默认带上 t3')

      const onlyOne = fakeResponse()
      await handler(streamRequest(`${API_PREFIX}/export`, {
        sessionId: 's-scope',
        nodeIds: ['t2'],
        scope: 'node',
        axis: 'topic',
        category: '电源设计',
        dryRun: true,
      }), onlyOne)
      const body = JSON.parse(onlyOne.out.body)
      assert.equal(body.nodeCount, 1, 'scope=node 时只有 t2')
      assert.doesNotMatch(body.markdown, /叶结论/, '后代不该出现在笔记里')
    } finally {
      if (previousVault === undefined) delete process.env.TREE_TALK_VAULT
      else process.env.TREE_TALK_VAULT = previousVault
    }
  })
})

test('POST /export：dryRun 只出预览，dryRun:false 才落盘', async () => {
  await withHome(async (home) => {
    const vault = join(home, 'vault')
    await mkdir(join(vault, '日常学习有感', '杂乱但是很有趣的知识？', '电源设计'), { recursive: true })
    const previousVault = process.env.TREE_TALK_VAULT
    process.env.TREE_TALK_VAULT = vault
    try {
      await writeTree({
        ...emptyDoc('s-exp'),
        nodes: [
          { id: 't1', parentId: null, title: '根问题', summary: '根结论', brief: '' },
          { id: 't2', parentId: 't1', title: '第二问', summary: '第二结论', brief: '' },
        ],
      })

      const preview = fakeResponse()
      await handler(streamRequest(`${API_PREFIX}/export`, {
        sessionId: 's-exp',
        nodeIds: ['t2'],
        axis: 'topic',
        category: '电源设计',
        dryRun: true,
      }), preview)
      assert.equal(preview.out.status, 200)
      const draft = JSON.parse(preview.out.body)
      assert.equal(draft.written, false)
      assert.match(draft.markdown, /第二结论/)
      assert.equal(existsSync(join(vault, ...draft.relPath.split('/'))), false, '预览不该落盘')

      const write = fakeResponse()
      await handler(streamRequest(`${API_PREFIX}/export`, {
        sessionId: 's-exp',
        nodeIds: ['t2'],
        axis: 'topic',
        category: '电源设计',
        title: '测试笔记',
        dryRun: false,
      }), write)
      assert.equal(write.out.status, 200)
      const done = JSON.parse(write.out.body)
      assert.equal(done.written, true)
      const file = join(vault, ...done.relPath.split('/'))
      assert.equal(existsSync(file), true, '写盘后文件应该存在')
      assert.match(readFileSync(file, 'utf8'), /# 测试笔记/)
    } finally {
      if (previousVault === undefined) delete process.env.TREE_TALK_VAULT
      else process.env.TREE_TALK_VAULT = previousVault
    }
  })
})

test('POST /export 追加模式：预览不动文件，写盘也只在末尾接一段', async () => {
  await withHome(async (home) => {
    const vault = join(home, 'vault')
    const relDir = '日常学习有感/杂乱但是很有趣的知识？/电源设计'
    const dir = join(vault, ...relDir.split('/'))
    await mkdir(dir, { recursive: true })
    const target = `${relDir}/已有笔记.md`
    const original = '# 已有笔记\n\n旧内容\n'
    await writeFile(join(dir, '已有笔记.md'), original, 'utf8')

    const previousVault = process.env.TREE_TALK_VAULT
    process.env.TREE_TALK_VAULT = vault
    try {
      await writeTree({
        ...emptyDoc('s-app'),
        nodes: [{ id: 't1', parentId: null, title: '新问题', summary: '新结论', brief: '' }],
      })

      const preview = fakeResponse()
      await handler(streamRequest(`${API_PREFIX}/export`, {
        sessionId: 's-app',
        mode: 'append',
        targetFile: target,
        axis: 'topic',
        category: '电源设计',
        dryRun: true,
      }), preview)
      assert.equal(preview.out.status, 200)
      const draft = JSON.parse(preview.out.body)
      assert.equal(draft.mode, 'append')
      assert.ok(draft.markdown.startsWith(original.trim()), '原文要在最前面')
      assert.match(draft.section, /## 追加 · /)
      assert.equal(readFileSync(join(dir, '已有笔记.md'), 'utf8'), original, '预览不许改文件')

      const real = fakeResponse()
      await handler(streamRequest(`${API_PREFIX}/export`, {
        sessionId: 's-app',
        mode: 'append',
        targetFile: target,
        axis: 'topic',
        category: '电源设计',
        dryRun: false,
      }), real)
      assert.equal(real.out.status, 200)
      const after = readFileSync(join(dir, '已有笔记.md'), 'utf8')
      assert.ok(after.startsWith(original.trim()))
      assert.match(after, /## 追加 · /)
      assert.match(after, /新结论/)
    } finally {
      if (previousVault === undefined) delete process.env.TREE_TALK_VAULT
      else process.env.TREE_TALK_VAULT = previousVault
    }
  })
})

test('POST /canvas 存便签与分组框；形状不对 400', async () => {
  await withHome(async () => {
    const ok = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/canvas`, {
      sessionId: 's-canvas',
      notes: [{ id: 'n1', x: 8, y: 16, w: 200, h: 80, text: '记得回来看这条' }],
      groups: [{ id: 'g1', x: 0, y: 0, w: 320, h: 200, title: '一组' }],
    }), ok)
    assert.equal(ok.out.status, 200)
    assert.equal(JSON.parse(ok.out.body).notes, 1)

    const read = fakeResponse()
    await handler({ method: 'GET', url: `${API_PREFIX}/session/s-canvas` }, read)
    const body = JSON.parse(read.out.body)
    assert.equal(body.notes[0].text, '记得回来看这条')
    assert.equal(body.groups[0].title, '一组')

    const bad = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/canvas`, { sessionId: 's-canvas', notes: [{ id: 'n2' }], groups: [] }), bad)
    assert.equal(bad.out.status, 400)
  })
})

test('改了连线之后，GET 会话会带上 stale 标记', async () => {
  await withHome(async () => {
    const { upstreamFingerprint } = await import('../lib/stale.js')
    const doc = {
      ...emptyDoc('s-stale'),
      nodes: [
        { id: 't1', parentId: null, title: '根', summary: '根结论' },
        { id: 't2', parentId: 't1', title: '第二', summary: '第二结论' },
      ],
    }
    await writeTree({ ...doc, nodes: doc.nodes.map((node) => ({ ...node, contextFp: upstreamFingerprint(doc, node.id) })) })

    const edges = fakeResponse()
    await handler(streamRequest(`${API_PREFIX}/edges`, { sessionId: 's-stale', edgeKinds: { 't1->t2': 'dashed' } }), edges)
    assert.equal(edges.out.status, 200)

    const read = fakeResponse()
    await handler({ method: 'GET', url: `${API_PREFIX}/session/s-stale` }, read)
    const body = JSON.parse(read.out.body)
    assert.equal(body.nodes.find((node) => node.id === 't2').stale, true)
    assert.equal(body.nodes.find((node) => node.id === 't1').stale, undefined)
  })
})

test('会话 id 里带斜杠也能读（完整 id 的 %2F）', async () => {
  await withHome(async () => {
    const id = '--D-OneDrive-ws--/session-abc'
    await writeTree({ ...emptyDoc(id), nodes: [{ id: 't1', parentId: null, title: '问' }] })
    const res = fakeResponse()
    await handler({ method: 'GET', url: `${API_PREFIX}/session/${encodeURIComponent(id)}` }, res)
    assert.equal(res.out.status, 200)
    assert.equal(JSON.parse(res.out.body).sessionId, id)
  })
})

test('/health 报出最近命中的请求（自证路由真的被调到）', async () => {  await withHome(async () => {
    const first = fakeResponse()
    await handler({ method: 'GET', url: `${API_PREFIX}/session/s-health`, headers: { 'user-agent': 'probe/1' } }, first)
    assert.equal(first.out.status, 200)

    const res = fakeResponse()
    await handler({ method: 'GET', url: `${API_PREFIX}/health` }, res)
    assert.equal(res.out.status, 200)
    const body = JSON.parse(res.out.body)
    assert.equal(body.ok, true)
    const hit = body.hits.find((item) => item.path.endsWith('/session/s-health'))
    assert.ok(hit, '健康检查里应该有刚才那次请求')
    assert.equal(hit.status, 200)
    assert.equal(hit.ua, 'probe/1')
  })
})

test('别的路径 404', async () => {
  const res = fakeResponse()
  await handler({ method: 'GET', url: `${API_PREFIX}/nope` }, res)
  assert.equal(res.out.status, 404)
})

test('没写过的会话返回空树而不是 404', async () => {
  await withHome(async () => {
    const res = fakeResponse()
    await handler({ method: 'GET', url: `${API_PREFIX}/session/never-seen` }, res)
    assert.equal(res.out.status, 200)
    assert.deepEqual(JSON.parse(res.out.body).nodes, [])
  })
})

test('坏掉的编码 400', async () => {
  const res = fakeResponse()
  await handler({ method: 'GET', url: `${API_PREFIX}/session/%E0%A4%A` }, res)
  assert.equal(res.out.status, 400)
})

const liveSession = {
  id: 's9',
  snapshotEvents: () => [
    { type: 'user/message', seq: 10, data: { role: 'user', content: [{ type: 'text', text: '问' }] } },
    { type: 'assistant/message', seq: 11, data: { message: { role: 'assistant', content: [{ type: 'text', text: '答' }] } } },
  ],
}
const withSession = makeApiHandler({ getSession: (id) => (id === 's9' ? liveSession : undefined) })

test('turn 路由返回问与答', async () => {
  await withHome(async () => {
    await writeTree({ ...emptyDoc('s9'), nodes: [{ id: 't1', turn: 1, userSeq: 10, assistantSeq: 11, title: '问' }] })
    const res = fakeResponse()
    await withSession({ method: 'GET', url: `${API_PREFIX}/turn/s9/1` }, res)
    assert.equal(res.out.status, 200)
    const body = JSON.parse(res.out.body)
    assert.equal(body.question, '问')
    assert.equal(body.answer, '答')
  })
})

test('冷会话的 turn 返回 409', async () => {
  const res = fakeResponse()
  await withSession({ method: 'GET', url: `${API_PREFIX}/turn/cold/1` }, res)
  assert.equal(res.out.status, 409)
})
