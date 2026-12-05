/** Host 侧的只读 HTTP 接口：给浏览器里的树面板取数据。 */

import { readTree } from './store.js'

export const API_PREFIX = '/tree-talk/api'

function json(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(text)
}

/**
 * 处理 `/tree-talk/api/session/<id>`。
 * 只读、只 GET；sessionId 走 readTree 的安全化路径。
 */
export function makeApiHandler(prefix = API_PREFIX) {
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
    const matched = /^\/session\/([^/]+)$/.exec(rest)
    if (matched === null) {
      json(res, 404, { error: 'not-found' })
      return
    }

    let sessionId
    try {
      sessionId = decodeURIComponent(matched[1])
    } catch {
      json(res, 400, { error: 'bad-session-id' })
      return
    }

    try {
      const doc = await readTree(sessionId)
      json(res, 200, doc)
    } catch (error) {
      json(res, 500, { error: 'read-failed', message: String(error?.message ?? error) })
    }
  }
}
