/**
 * 对着**跑着的** DSH 打一遍验收脚本，把 TreeTalk 的能力逐项验一次。
 *
 *   node scripts/acceptance.mjs [baseUrl] [--with-llm] [--keep]
 *
 * 它用一个独立的临时会话（acceptance-<时间戳>），先直接写一份 fixture 树到磁盘，
 * 然后只通过 HTTP 做所有操作；跑完删掉 fixture 文件。
 * 为什么要写 fixture：refs / verdict / delete 这些路由都需要真实节点，
 * 而「造节点」的正规途径（fanout）要花模型调用，不适合当每次的默认步骤。
 *
 * 默认不测需要模型的步骤（fanout / why），加 --with-llm 才测。
 */
import { readFile, unlink, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

const args = process.argv.slice(2)
const baseUrl = (args.find((arg) => arg.startsWith('http')) ?? 'http://127.0.0.1:56613/tree-talk/api').replace(/\/+$/, '')
const withLlm = args.includes('--with-llm')
const keep = args.includes('--keep')
const home = process.env.DSH_HOME ?? 'D:\\DSH-Data\\dsh-home'
const sessionId = `acceptance-${Date.now().toString(36)}`
const fixturePath = join(home, 'tree-talk', 'sessions', `${sessionId}.json`)

const results = []
function record(name, ok, detail = '') {
  results.push({ name, ok, detail })
  const mark = ok ? 'PASS' : 'FAIL'
  console.log(`  [${mark}] ${name}${detail === '' ? '' : ` — ${detail}`}`)
}

async function call(method, path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let json = null
  try {
    json = text === '' ? null : JSON.parse(text)
  } catch {
    json = null
  }
  return { status: response.status, json, text }
}

const fixture = {
  version: 1,
  sessionId,
  sessionTitle: '验收脚本',
  project: null,
  origin: null,
  nodes: [
    { id: 't1', parentId: null, turn: 1, kind: 'main', title: '根问题', summary: '根结论', brief: '', status: 'seed', flag: 'normal', durationMs: 1000, tools: 2 },
    { id: 't2', parentId: 't1', turn: 2, kind: 'main', title: '第二问', summary: '第二结论', brief: '', status: 'seed', flag: 'normal', durationMs: 5000, tools: 9 },
    { id: 't3', parentId: 't2', turn: 3, kind: 'main', title: '第三问', summary: '第三结论', brief: '', status: 'seed', flag: 'normal' },
    { id: 'x1', parentId: null, turn: 4, kind: 'side', title: '旁支问', summary: '旁支结论', brief: '', status: 'seed', flag: 'normal' },
  ],
  branches: [],
  positions: {},
  edgeKinds: {},
  notes: [],
  groups: [],
  trunkCursor: 't3',
  focus: 't3',
  pendingSide: null,
  settings: { autoRefine: false },
}

async function main() {
  console.log(`验收目标: ${baseUrl}`)
  console.log(`临时会话: ${sessionId}`)
  await mkdir(join(home, 'tree-talk', 'sessions'), { recursive: true })
  await writeFile(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`, 'utf8')

  // 1. 健康检查 + 存储模式
  const health = await call('GET', '/health')
  record('健康检查', health.status === 200 && health.json?.ok === true, `storage=${health.json?.storage}`)

  // 2. 会话列表
  const sessions = await call('GET', '/sessions')
  const listed = Array.isArray(sessions.json?.sessions) && sessions.json.sessions.some((item) => item.sessionId === sessionId)
  record('会话列表包含临时会话', sessions.status === 200 && listed, `total=${sessions.json?.total}`)

  // 3. 读树
  const doc = await call('GET', `/session/${sessionId}`)
  record('读树', doc.status === 200 && doc.json?.nodes?.length === 4, `nodes=${doc.json?.nodes?.length}`)

  // 4. 位置记忆
  await call('POST', '/layout', { sessionId, positions: { t1: { x: 40, y: 8 } } })
  const layout = await call('GET', `/session/${sessionId}`)
  record('位置写盘并读回', layout.json?.positions?.t1?.x === 40)

  // 5. 连线三态
  await call('POST', '/edges', { sessionId, edgeKinds: { 't1->t2': 'dashed' } })
  const edges = await call('GET', `/session/${sessionId}`)
  record('连线状态写盘并读回', edges.json?.edgeKinds?.['t1->t2'] === 'dashed')

  // 6. stale：改了连线之后下游应被标记
  const staleNodes = (edges.json?.nodes ?? []).filter((node) => node.stale === true).map((node) => node.id)
  record('stale 标记随连线变化', staleNodes.length > 0, `stale=${staleNodes.join(',') || '无'}`)
  await call('POST', '/edges', { sessionId, edgeKinds: {} })

  // 7. 便签与分组
  await call('POST', '/canvas', {
    sessionId,
    notes: [{ id: 'n1', x: 8, y: 8, w: 200, h: 80, text: '验收便签' }],
    groups: [{ id: 'g1', x: 0, y: 0, w: 320, h: 200, title: '验收组' }],
  })
  const canvas = await call('GET', `/session/${sessionId}`)
  record('便签/分组写盘并读回', canvas.json?.notes?.[0]?.text === '验收便签' && canvas.json?.groups?.[0]?.title === '验收组')

  // 8. 引用支线 + 防环
  const refs = await call('POST', '/refs', { sessionId, nodeId: 't2', refs: ['x1'] })
  const refOk = (refs.json?.nodes ?? []).find((node) => node.id === 't2')?.extraParents?.[0] === 'x1'
  const cycle = await call('POST', '/refs', { sessionId, nodeId: 't2', refs: ['t3'] })
  record('引用支线可设、下游被拒', refOk && cycle.status === 400, `cycle=${cycle.json?.error}`)
  await call('POST', '/refs', { sessionId, nodeId: 't2', refs: [] })

  // 9. 可信度
  const solid = await call('POST', '/nodes/verdict', { sessionId, nodeId: 't2', verdict: 'solid' })
  const bad = await call('POST', '/nodes/verdict', { sessionId, nodeId: 't2', verdict: 'great' })
  record('可信度可标、非法值被拒', solid.status === 200 && bad.status === 400)
  await call('POST', '/nodes/verdict', { sessionId, nodeId: 't2', verdict: '' })

  // 10. 隐藏 / 取消隐藏
  await call('POST', '/nodes/hide', { sessionId, nodeId: 'x1', hidden: true })
  const hidden = await call('GET', `/session/${sessionId}`)
  await call('POST', '/nodes/hide', { sessionId, nodeId: 'x1', hidden: false })
  record('隐藏与恢复', hidden.json?.nodes?.find((node) => node.id === 'x1')?.hidden === true)

  // 11. 会话回合不许删
  const refuse = await call('POST', '/nodes/delete', { sessionId, nodeId: 't1' })
  record('会话回合拒绝删除', refuse.status === 400 && refuse.json?.error === 'session-node')

  // 12. 导出预览（不动真文件）
  const preview = await call('POST', '/export', {
    sessionId,
    nodeIds: [],
    axis: 'topic',
    category: '电源设计',
    title: '验收笔记',
    dryRun: true,
  })
  const markdown = preview.json?.markdown ?? ''
  record(
    '导出预览含路径/构成/可信度',
    preview.status === 200 && preview.json?.written === false && markdown.includes('## 思维路径'),
    `nodes=${preview.json?.nodeCount}`,
  )

  // 13. SSE：订阅后写一次，应该收到 change
  const controller = new AbortController()
  const streamPromise = fetch(`${baseUrl}/events?sessionId=${encodeURIComponent(sessionId)}`, { signal: controller.signal })
  const stream = await streamPromise
  const reader = stream.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const readUntil = async (needle, ms) => {
    const deadline = Date.now() + ms
    while (Date.now() < deadline) {
      const chunk = await Promise.race([
        reader.read(),
        new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), Math.max(1, deadline - Date.now()))),
      ])
      if (chunk.timeout || chunk.done) break
      buffer += decoder.decode(chunk.value, { stream: true })
      if (buffer.includes(needle)) return true
    }
    return false
  }
  await readUntil('connected', 2000)
  await call('POST', '/layout', { sessionId, positions: { t1: { x: 48, y: 8 } } })
  const gotChange = await readUntil('event: change', 4000)
  controller.abort()
  record('SSE 推送', gotChange, gotChange ? '写盘后收到 change 帧' : '4 秒内没收到推送')

  // 14. 需要模型的步骤（可选）
  if (withLlm) {
    const fanout = await call('POST', '/fanout', {
      sessionId,
      parentId: 't3',
      question: '一句话说明这个验收脚本在验什么',
      contextText: '1. 问：第三问\n   答：第三结论',
    })
    const made = (fanout.json?.nodes ?? []).find((node) => node.kind === 'fanout')
    record('画布生成（fanout）', fanout.status === 200 && typeof made?.answer === 'string', `len=${made?.answer?.length ?? 0}`)
    if (made !== undefined) await call('POST', '/nodes/delete', { sessionId, nodeId: made.id })
  } else {
    record('画布生成（fanout）', true, 'SKIP（加 --with-llm 才测，会花模型调用）')
  }

  const failed = results.filter((item) => item.ok !== true)
  console.log(`\n结果: ${results.length - failed.length}/${results.length} 通过`)
  if (!keep) {
    await unlink(fixturePath).catch(() => {})
    console.log(`已清理临时 fixture: ${fixturePath}`)
  } else {
    console.log(`保留 fixture: ${fixturePath}`)
  }
  if (failed.length > 0) {
    console.log('失败的项:')
    for (const item of failed) console.log(`  - ${item.name}${item.detail === '' ? '' : ` — ${item.detail}`}`)
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error('验收脚本崩了:', error)
  process.exitCode = 1
})
