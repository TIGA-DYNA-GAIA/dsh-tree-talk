/**
 * TreeTalk（树语）Host 半。
 *
 * M2：监听会话事件，把每个正常完成的回合落成一个节点，写完立刻原子落盘。
 * M3：只读 HTTP 路由，供浏览器里的树面板取数据。
 * M4：会话一出现就把历史回填成树 —— 「打开就能看到」。
 * 纯逻辑在 lib/tree.js，落盘在 lib/store.js，路由在 lib/api.js。
 */

import { commitTurn, humanTextOf, nodesFromEvents } from './lib/tree.js'
import { readTree, writeTree } from './lib/store.js'
import { makeApiHandler, API_PREFIX } from './lib/api.js'

/** 硬依赖：路由要 webServer，回填要 sessions。 */
export const inject = ['webServer', 'sessions']

export function apply(ctx) {
  /** sessionId → 串行写队列，保证同一会话不会被并发写乱 */
  const queues = new Map()
  /** sessionId → Promise<doc>，首次用到时才读盘 */
  const docs = new Map()
  /** sessionId → 当前回合的 user 消息（等 turn/end 再提交） */
  const pending = new Map()

  const docFor = (sessionId) => {
    if (!docs.has(sessionId)) docs.set(sessionId, readTree(sessionId))
    return docs.get(sessionId)
  }

  const enqueue = (sessionId, task) => {
    const previous = queues.get(sessionId) ?? Promise.resolve()
    const next = previous.then(task).catch((error) => {
      ctx.logger?.warn?.(`tree-talk: 保存 ${sessionId} 失败：${error?.message ?? error}`)
    })
    queues.set(sessionId, next)
  }

  /**
   * 把一个已经在跑的会话的历史回合补建成树。
   * 已经有节点就跳过 —— 只补「空树」，不重算、不覆盖用户改过的标题。
   */
  const backfill = (session) => {
    const events = session?.snapshotEvents?.() ?? []
    if (!Array.isArray(events) || events.length === 0) return
    return docFor(session.id).then(async (doc) => {
      if (doc.nodes.length > 0) return
      const { tree } = nodesFromEvents(events)
      if (tree.nodes.length === 0) return
      const merged = { ...doc, sessionTitle: doc.sessionTitle || '', ...tree }
      docs.set(session.id, Promise.resolve(merged))
      await writeTree(merged)
    })
  }

  // 插件挂载时，当前已经在内存里的会话先补一遍（比如正在用的这个）
  try {
    for (const session of ctx.sessions?.list?.() ?? []) {
      enqueue(session.id, () => backfill(session))
    }
  } catch {
    // 拿不到会话列表就等 session/created
  }

  // 新打开 / 恢复的会话一出现就回填，不等用户点开面板
  ctx.on('session/created', (session) => {
    enqueue(session.id, () => backfill(session))
  })

  ctx.on('session/event', (session, event) => {
    const sessionId = session.id

    if (event.type === 'user/message') {
      const text = humanTextOf(event.data)
      const existing = pending.get(sessionId)
      if (existing === undefined) {
        pending.set(sessionId, { userSeq: event.seq, text })
      } else if (existing.text === '' && text !== '') {
        existing.userSeq = event.seq
        existing.text = text
      }
      return
    }

    const current = pending.get(sessionId)
    if (current === undefined) return

    if (event.type === 'assistant/message') {
      current.assistantSeq = event.seq
      current.turn ??= event.data?.turn
      return
    }

    if (event.type !== 'turn/end') return

    const completed = event.data?.reason?.kind === 'completed'
    const turn = event.data?.turn ?? current.turn
    pending.delete(sessionId)

    if (!completed || current.assistantSeq === undefined || turn === undefined || current.text === '') return

    enqueue(sessionId, async () => {
      const doc = await docFor(sessionId)
      const tree = commitTurn(doc, {
        id: `t${turn}`,
        turn,
        userSeq: current.userSeq,
        assistantSeq: current.assistantSeq,
        text: current.text,
        createdAt: event.time ?? Date.now(),
      })
      const merged = { ...doc, ...tree }
      docs.set(sessionId, Promise.resolve(merged))
      await writeTree(merged)
    })
  })

  // 浏览器只会对同源的 GET 发请求；这条路由只读，不改任何状态。
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: API_PREFIX,
    handler: makeApiHandler({
      getSession: (sessionId) => ctx.sessions?.get?.(sessionId),
      backfill,
    }),
  }))
}
