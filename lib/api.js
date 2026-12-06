/** Host 侧的树接口：读树、读一问答、给下一问挂旁支。 */

import { readTree, writeTree } from './store.js'
import { withStaleFlags, ensureContextFp } from './stale.js'
import { textOfMessage } from './tree.js'

export const API_PREFIX = '/tree-talk/api'

/** 最近若干次路由命中（内存里，进程重启即清零）。用来回答「面板的请求到底有没有到 Host」。 */
const HIT_LIMIT = 40
const hits = []

function recordHit(req, pathname, status) {
  const headers = req?.headers ?? {}
  hits.push({
    at: Date.now(),
    method: req?.method ?? '',
    path: pathname,
    status,
    ua: String(headers['user-agent'] ?? '').slice(0, 48),
    origin: String(headers.origin ?? ''),
  })
  if (hits.length > HIT_LIMIT) hits.shift()
}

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

/** 读一个小 JSON body（上限 64 KiB）。 */
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > 64 * 1024) {
        reject(new Error('body-too-large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(text === '' ? {} : JSON.parse(text))
      } catch {
        reject(new Error('bad-json'))
      }
    })
    req.on('error', reject)
  })
}

/**
 * GET  /session/<id>        → 整棵树
 * GET  /turn/<id>/<turn>    → 某一问一答的原文
 * POST /side                → { sessionId, anchorId } 把下一问挂成 <anchorId> 的旁支
 * POST /side/cancel         → { sessionId } 取消
 */
export function makeApiHandler(options = {}) {
  const prefix = options.prefix ?? API_PREFIX
  const getSession = options.getSession ?? (() => undefined)
  const backfill = options.backfill ?? (async () => {})
  const refine = options.refine ?? (() => {})
  const setSide = options.setSide ?? (async () => null)

  const handlePost = async (req, res, rest) => {
    const action = rest === '/side' ? 'arm' : rest === '/side/cancel' ? 'cancel' : null
    if (action === null) {
      // 读接口不接受写：明确 405，别让人以为是路径写错
      const readOnly = /^\/(session|turn)\//.test(rest)
      json(res, readOnly ? 405 : 404, { error: readOnly ? 'method-not-allowed' : 'not-found' })
      return
    }
    let body
    try {
      body = await readJsonBody(req)
    } catch (error) {
      json(res, 400, { error: String(error?.message ?? error) })
      return
    }
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
    if (sessionId === '') {
      json(res, 400, { error: 'missing-session' })
      return
    }
    const anchorId = action === 'arm' && typeof body.anchorId === 'string' && body.anchorId !== '' ? body.anchorId : null
    if (action === 'arm' && anchorId === null) {
      json(res, 400, { error: 'missing-anchor' })
      return
    }
    try {
      const doc = await setSide(sessionId, anchorId)
      if (doc === null) {
        json(res, 404, { error: 'session-not-found' })
        return
      }
      json(res, 200, doc)
    } catch (error) {
      json(res, 500, { error: 'side-failed', message: String(error?.message ?? error) })
    }
  }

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

    // 记一笔：谁、什么时候、打到哪个地址、结果多少。健康检查就是靠这个自证的。
    const pathname = url.pathname
    const writeHead = res.writeHead
    if (typeof writeHead === 'function') {
      res.writeHead = function recordedWriteHead(status, headers) {
        recordHit(req, pathname, status)
        return writeHead.call(res, status, headers)
      }
    }

    let rest
    try {
      rest = decodeURIComponent(url.pathname.slice(prefix.length))
    } catch {
      json(res, 400, { error: 'bad-path' })
      return
    }

    if (req.method === 'GET' && rest === '/health') {
      json(res, 200, {
        ok: true,
        prefix,
        now: Date.now(),
        uptimeMs: Math.round(process.uptime() * 1000),
        hits,
      })
      return
    }

    if (req.method === 'POST') {
      // 画布物件：便签与分组框。整表替换，形状不对一律 400。
      if (rest === '/canvas') {
        let body
        try {
          body = await readJsonBody(req)
        } catch (error) {
          json(res, 400, { error: String(error?.message ?? error) })
          return
        }
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
        if (sessionId === '') {
          json(res, 400, { error: 'missing-session' })
          return
        }
        const noteOk = (note) => note !== null && typeof note === 'object' &&
          typeof note.id === 'string' && typeof note.text === 'string' &&
          Number.isFinite(note.x) && Number.isFinite(note.y)
        const groupOk = (group) => group !== null && typeof group === 'object' &&
          typeof group.id === 'string' && typeof group.title === 'string' &&
          Number.isFinite(group.x) && Number.isFinite(group.y)
        const notes = body.notes
        const groups = body.groups
        if (!Array.isArray(notes) || !Array.isArray(groups) || !notes.every(noteOk) || !groups.every(groupOk)) {
          json(res, 400, { error: 'bad-canvas' })
          return
        }
        try {
          const doc = await readTree(sessionId)
          const merged = { ...doc, notes, groups }
          await writeTree(merged)
          json(res, 200, { ok: true, notes: notes.length, groups: groups.length })
        } catch (error) {
          json(res, 500, { error: 'canvas-failed', message: String(error?.message ?? error) })
        }
        return
      }
      // 连线状态：实线 / 虚线 / 断开。只合并 edgeKinds，不碰节点本身。
      if (rest === '/edges') {
        let body
        try {
          body = await readJsonBody(req)
        } catch (error) {
          json(res, 400, { error: String(error?.message ?? error) })
          return
        }
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
        const edgeKinds = body.edgeKinds
        if (sessionId === '') {
          json(res, 400, { error: 'missing-session' })
          return
        }
        if (edgeKinds === null || typeof edgeKinds !== 'object' || Array.isArray(edgeKinds)) {
          json(res, 400, { error: 'bad-edges' })
          return
        }
        const allowed = new Set(['solid', 'dashed', 'cut'])
        for (const value of Object.values(edgeKinds)) {
          if (typeof value !== 'string' || !allowed.has(value)) {
            json(res, 400, { error: 'bad-edge-kind' })
            return
          }
        }
        try {
          const doc = await readTree(sessionId)
          const merged = { ...doc, edgeKinds }
          await writeTree(merged)
          json(res, 200, { ok: true, count: Object.keys(edgeKinds).length })
        } catch (error) {
          json(res, 500, { error: 'edges-failed', message: String(error?.message ?? error) })
        }
        return
      }
      // 摆位置：视觉记忆。只合并 positions，不碰节点本身。
      if (rest === '/layout') {
        let body
        try {
          body = await readJsonBody(req)
        } catch (error) {
          json(res, 400, { error: String(error?.message ?? error) })
          return
        }
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
        const positions = body.positions
        if (sessionId === '') {
          json(res, 400, { error: 'missing-session' })
          return
        }
        if (positions === null || typeof positions !== 'object' || Array.isArray(positions)) {
          json(res, 400, { error: 'bad-positions' })
          return
        }
        try {
          const doc = await readTree(sessionId)
          const merged = { ...doc, positions }
          await writeTree(merged)
          json(res, 200, { ok: true, count: Object.keys(positions).length })
        } catch (error) {
          json(res, 500, { error: 'layout-failed', message: String(error?.message ?? error) })
        }
        return
      }
      await handlePost(req, res, rest)
      return
    }

    if (req.method !== 'GET') {
      json(res, 405, { error: 'method-not-allowed' })
      return
    }

    // 会话 id 里可能带 `/`（DSH 的 id 形如 `--D--OneDrive-ws--/session-<uuid>`），
    // 所以这里允许剩余部分含斜杠；`%2F` 在 decode 之后已经是普通字符了。
    const sessionMatch = /^\/session\/(.+)$/.exec(rest)
    if (sessionMatch !== null) {
      const sessionId = sessionMatch[1]
      const session = getSession(sessionId)
      if (session !== undefined) {
        try {
          await backfill(session)
        } catch {
          // 补建失败不影响读数
        }
        try {
          refine(session)
        } catch {
          // 总结是后台动作，失败就下次再说
        }
      }
      try {
        // 老节点先补一次上下文基线（升级前没有指纹），再算「上下文变了没」。
        let doc = await readTree(sessionId)
        const baselined = ensureContextFp(doc)
        if (baselined !== doc) {
          await writeTree(baselined).catch(() => {})
          doc = baselined
        }
        json(res, 200, withStaleFlags(doc))
      } catch (error) {
        json(res, 500, { error: 'read-failed', message: String(error?.message ?? error) })
      }
      return
    }

    const turnMatch = /^\/turn\/(.+)\/(\d+)$/.exec(rest)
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
