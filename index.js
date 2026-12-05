/**
 * TreeTalk（树语）Host 半。
 *
 * M2：监听会话事件，把每个正常完成的回合落成一个节点，写完立刻原子落盘。
 * M3：加一条只读 HTTP 路由，供浏览器里的树面板取数据。
 * 纯逻辑在 lib/tree.js，落盘在 lib/store.js，路由在 lib/api.js。
 */

import { commitTurn, textOfMessage } from './lib/tree.js'
import { readTree, writeTree } from './lib/store.js'
import { makeApiHandler, API_PREFIX } from './lib/api.js'

/** 硬依赖：没有 webServer 就装不了路由；没有它 Cordis 会等它出现再 mount。 */
export const inject = ['webServer']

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

  ctx.on('session/event', (session, event) => {
    const sessionId = session.id

    if (event.type === 'user/message') {
      pending.set(sessionId, { userSeq: event.seq, text: textOfMessage(event.data) })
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

    if (!completed || current.assistantSeq === undefined || turn === undefined) return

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
    handler: makeApiHandler(),
  }))
}
