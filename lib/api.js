/** Host 侧的只读 HTTP 接口：给浏览器里的树面板取数据。 */

import { readTree } from './store.js'
import { textOfMessage } from './tree.js'

export const API_PREFIX = '/tree-talk/api'

function json(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(text)
}

function textOfEvent(event) {
  if (event === undefined) return ''
  const data = event.data
  if (data !== null && typeof data === 'object' && data.message !== undefined) return textOfMessage(data.message)
  return textOfMessage(data)
}

/**
 * `/tree-talk/api/session/<id>`   → 整棵树
 * `/tree-talk/api/turn/<id>/<turn>` → 某一问一答的原文
 *
 * 只读、只 GET。会话不在内存里时（冷会话）返回 409，由界面提示。
 */
export function makeApiHandler(options = {}) {
  const prefix = options.prefix ?? API_PREFIX
  const getSession = options.getSession ?? (() => undefined)
  const backfill = options.backfill ?? (async () => {})

  return async function handler(req, res) {
    let url
    try {
      url = new URL(req.url ?? '/', 'http://dsh.internal')
    } catch {
      json(res, 400, { error: 'bad-url' })
      return
    }

    if (!url.pathname.startsWith(prefix)) {
      json(res, 404, { error: 'not-found' })
      return
    }
    if (req.method !== 'GET') {
      json(res, 405, { error: 'method-not-allowed' })
      return
    }

    const rest = url.pathname.slice(prefix.length)
    let decoded = null
    try {
      decoded = decodeURIComponent(rest)
    } catch {
      json(res, 400, { error: 'bad-session-id' })
      return
    }

    const sessionMatch = /^\/session\/([^/]+)$/.exec(decoded)
    if (sessionMatch !== null) {
      const sessionId = sessionMatch[1]
      const session = getSession(sessionId)
      if (session !== undefined) {
        try {
          await backfill(session)
        } catch {
          // 补建失败不影响读数：可能是正在写入，下次刷新再来
        }
      }
      try {
        json(res, 200, await readTree(sessionId))
      } catch (error) {
        json(res, 500, { error: 'read-failed', message: String(error?.message ?? error) })
      }
      return
    }

    const turnMatch = /^\/turn\/([^/]+)\/(\d+)$/.exec(decoded)
    if (turnMatch !== null) {
      const sessionId = turnMatch[1]
      const turn = Number(turnMatch[2])

      const session = getSession(sessionId)
      if (session === undefined) {
        json(res, 409, { error: 'session-not-live', message: '这个会话现在没有加载，打开它之后再试' })
        return
      }

      const doc = await readTree(sessionId)
      const node = doc.nodes.find((item) => item.turn === turn)
      if (node === undefined) {
        json(res, 404, { error: 'no-such-turn' })
        return
      }

      const events = session.snapshotEvents?.() ?? []
      const userEvent = events.find((event) => event.seq === node.userSeq)
      const assistantEvent = events.find((event) => event.seq === node.assistantSeq)

      json(res, 200, {
        turn,
        title: node.title,
        kind: node.kind,
        question: textOfEvent(userEvent),
        answer: textOfEvent(assistantEvent),
      })
      return
    }

    json(res, 404, { error: 'not-found' })
  }
}
