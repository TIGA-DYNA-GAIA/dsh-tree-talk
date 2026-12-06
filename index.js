/**
 * TreeTalk（树语）Host 半。
 *
 * M2：监听会话事件，把每个正常完成的回合落成一个节点，写完立刻原子落盘。
 * M3：只读 HTTP 路由，供浏览器里的树面板取数据。
 * M4：会话一出现就把历史回填成树 —— 「打开就能看到」。
 * 纯逻辑在 lib/tree.js，落盘在 lib/store.js，路由在 lib/api.js。
 */

import { commitTurn, humanTextOf, nodesFromEvents, summaryOf, textOfMessage } from './lib/tree.js'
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
   * 空树直接建；旧版本留下的「没有 summary」的树也会重建一次（只重建没被人改过的节点）。
   */
  const backfill = (session) => {
    const events = session?.snapshotEvents?.() ?? []
    if (!Array.isArray(events) || events.length === 0) return
    return docFor(session.id).then(async (doc) => {
      if (doc.nodes.length > 0) {
        const pristine = doc.nodes.every((node) => node.status === 'seed' && node.flag === 'normal' && node.kind === 'main')
        const complete = doc.nodes.every((node) => typeof node.summary === 'string' && node.summary !== '')
        if (complete || !pristine) return
      }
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

  /**
   * 给下一问挂旁支（anchorId），或取消（null）。
   * 写盘后再返回，保证客户端下一次轮询能看到横幅。
   */
  const setSide = (sessionId, anchorId) => new Promise((resolve, reject) => {
    enqueue(sessionId, async () => {
      try {
        const doc = await docFor(sessionId)
        if (anchorId !== null && !doc.nodes.some((node) => node.id === anchorId)) {
          resolve(null)
          return
        }
        const merged = { ...doc, pendingSide: anchorId === null ? null : { anchorId, since: Date.now() } }
        docs.set(sessionId, Promise.resolve(merged))
        await writeTree(merged)
        resolve(merged)
      } catch (error) {
        reject(error)
      }
    })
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
      current.answer = textOfMessage(event.data?.message)
      return
    }

    if (event.type !== 'turn/end') return

    const completed = event.data?.reason?.kind === 'completed'
    const turn = event.data?.turn ?? current.turn
    pending.delete(sessionId)

    if (!completed || current.assistantSeq === undefined || turn === undefined || current.text === '') return

    enqueue(sessionId, async () => {
      const doc = await docFor(sessionId)
      const side = doc.pendingSide ?? null
      const tree = commitTurn(doc, {
        id: `t${turn}`,
        turn,
        kind: side === null ? 'main' : 'side',
        parentId: side === null ? undefined : side.anchorId,
        userSeq: current.userSeq,
        assistantSeq: current.assistantSeq,
        text: current.text,
        summary: summaryOf(current.answer),
        createdAt: event.time ?? Date.now(),
      })
      // 旁支问完自动回主干：焦点回到主干游标，待挂状态清空
      const merged = { ...doc, ...tree, pendingSide: null, focus: tree.trunkCursor }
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
      setSide,
    }),
  }))
}
