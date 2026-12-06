/** Host 侧的树接口：读树、读一问答、给下一问挂旁支。 */

import { readTree, writeTree, listDocs } from './store.js'
import { withStaleFlags, ensureContextFp, upstreamFingerprint, staleIds } from './stale.js'
import { assembleNote, selectSubtree, toTreeRows, collectTodos } from './export.js'
import { planTarget } from './route.js'
import { cleanFileName, obsidianUri, renderAppendSection, mergeAppend } from './note.js'
import { vaultMeta, vaultRoot, writeNote, listNotes, readNote, appendToNote } from './vault.js'
import { basename } from 'node:path'
import { textOfMessage, summaryOf } from './tree.js'
import { searchDocs } from './search.js'

export const API_PREFIX = '/tree-talk/api'

/** 会话 → 打开的 SSE 连接。任何一个窗口写了树，就把新树推给所有窗口。 */
const subscribers = new Map()

/** 挂一个订阅；返回清理函数。 */
export function subscribeSession(sessionId, res, req) {
  const set = subscribers.get(sessionId) ?? new Set()
  set.add(res)
  subscribers.set(sessionId, set)
  const cleanup = () => {
    set.delete(res)
    if (set.size === 0) subscribers.delete(sessionId)
  }
  if (typeof req?.on === 'function') req.on('close', cleanup)
  return cleanup
}

/** 把最新的树推给这个会话的所有订阅者。 */
export function notifySession(sessionId, doc) {
  const set = subscribers.get(sessionId)
  if (set === undefined) return 0
  const frame = `event: change\ndata: ${JSON.stringify(doc)}\n\n`
  for (const res of set) {
    try {
      res.write(frame)
    } catch {
      set.delete(res)
    }
  }
  return set.size
}

/** 写完之后统一出口：补指纹基线、带 stale 标记、再推送。 */
export function publish(sessionId, doc) {
  const next = withStaleFlags(ensureContextFp(doc))
  notifySession(sessionId, next)
  return next
}

/** 最近若干次路由命中的记录（内存里，进程重启即清零）。用来回答「面板的请求到底有没有到 Host」。 */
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
  const suggest = options.suggest ?? (async () => null)
  const storage = options.storage ?? (() => 'json')
  const fanout = options.fanout ?? (async () => ({ error: 'no-fanout' }))
  /**
   * API 写盘的唯一出口。写完必须回调 onWrote —— Host 半在内存里缓存着整棵树，
   * 不通知它的话，下一次回合提交会把这里的改动（删除、连线、便签…）整份覆盖掉。
   */
  const onWrote = options.onWrote ?? (() => {})
  const save = async (sessionId, doc) => {
    await writeTree(doc)
    onWrote(sessionId, doc)
    return publish(sessionId, doc)
  }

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
      publish(sessionId, doc)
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

    if (req.method === 'GET' && rest === '/events') {
      const sessionId = url.searchParams.get('sessionId') ?? ''
      if (sessionId === '') {
        json(res, 400, { error: 'missing-session' })
        return
      }
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
      })
      res.write(': connected\n\n')
      subscribeSession(sessionId, res, req)
      return
    }

    if (req.method === 'GET' && rest === '/search') {
      const query = url.searchParams.get('q') ?? ''
      if (query.trim() === '') {
        json(res, 400, { error: 'missing-query' })
        return
      }
      try {
        const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') ?? 20) || 20))
        const hits = searchDocs(await listDocs(), query, limit)
        json(res, 200, { query, hits, total: hits.length })
      } catch (error) {
        json(res, 500, { error: 'search-failed', message: String(error?.message ?? error) })
      }
      return
    }

    if (req.method === 'GET' && rest === '/sessions') {
      try {
        const docs = await listDocs()
        const sessions = docs.map((doc) => ({
          sessionId: doc.sessionId,
          title: doc.sessionTitle || (Array.isArray(doc.nodes) && doc.nodes.length > 0 ? (doc.nodes[0].title ?? '') : ''),
          nodeCount: Array.isArray(doc.nodes) ? doc.nodes.length : 0,
          canvasCount: Array.isArray(doc.nodes) ? doc.nodes.filter((node) => typeof node.turn !== 'number').length : 0,
          live: getSession(doc.sessionId) !== undefined,
        })).sort((left, right) => right.nodeCount - left.nodeCount)
        json(res, 200, { sessions, total: sessions.length })
      } catch (error) {
        json(res, 500, { error: 'sessions-failed', message: String(error?.message ?? error) })
      }
      return
    }

    if (req.method === 'GET' && rest === '/export/notes') {
      const dir = url.searchParams.get('dir') ?? ''
      if (dir === '') {
        json(res, 400, { error: 'missing-dir' })
        return
      }
      try {
        json(res, 200, { dir, files: await listNotes(dir) })
      } catch (error) {
        json(res, 500, { error: 'notes-failed', message: String(error?.message ?? error) })
      }
      return
    }

    if (req.method === 'GET' && rest === '/export/meta') {
      try {
        const meta = await vaultMeta()
        json(res, 200, { ...meta, axisOptions: ['topic', 'project', 'video'] })
      } catch (error) {
        json(res, 500, { error: 'meta-failed', message: String(error?.message ?? error) })
      }
      return
    }

    if (req.method === 'GET' && rest === '/health') {
      json(res, 200, {
        ok: true,
        prefix,
        storage: storage(),
        now: Date.now(),
        uptimeMs: Math.round(process.uptime() * 1000),
        hits,
      })
      return
    }

    if (req.method === 'POST') {
      // 重新标定：把每个节点的上下文基线重置成「现在这样」。
      // 连线改来改去之后，旧基线会让一堆泡泡长期挂着 stale；人确认现状即可清掉。
      if (rest === '/stale/rebuild') {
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
        try {
          const doc = await readTree(sessionId)
          const before = staleIds(doc).size
          const nodes = doc.nodes.map((node) => ({ ...node, contextFp: upstreamFingerprint(doc, node.id) }))
          const saved = await save(sessionId, { ...doc, nodes })
          json(res, 200, { ...saved, rebuilt: before })
        } catch (error) {
          json(res, 500, { error: 'rebuild-failed', message: String(error?.message ?? error) })
        }
        return
      }
      // 结论可信度：成立 / 存疑 / 清空。why 追问之后给人一个落笔的地方。
      if (rest === '/nodes/verdict') {
        let body
        try {
          body = await readJsonBody(req)
        } catch (error) {
          json(res, 400, { error: String(error?.message ?? error) })
          return
        }
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
        const nodeId = typeof body.nodeId === 'string' ? body.nodeId : ''
        const verdict = typeof body.verdict === 'string' ? body.verdict : ''
        if (sessionId === '' || nodeId === '') {
          json(res, 400, { error: 'missing-args' })
          return
        }
        if (!['', 'solid', 'shaky'].includes(verdict)) {
          json(res, 400, { error: 'bad-verdict' })
          return
        }
        try {
          const doc = await readTree(sessionId)
          if (!doc.nodes.some((node) => node.id === nodeId)) {
            json(res, 404, { error: 'no-such-node' })
            return
          }
          const nodes = doc.nodes.map((node) => (node.id === nodeId
            ? (verdict === '' ? { ...node, verdict: '' } : { ...node, verdict })
            : node))
          json(res, 200, await save(sessionId, { ...doc, nodes }))
        } catch (error) {
          json(res, 500, { error: 'verdict-failed', message: String(error?.message ?? error) })
        }
        return
      }
      // 画布节点重新生成：按现在的引用重问一次，旧答案留档。
      if (rest === '/nodes/regenerate') {
        let body
        try {
          body = await readJsonBody(req)
        } catch (error) {
          json(res, 400, { error: String(error?.message ?? error) })
          return
        }
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
        const nodeId = typeof body.nodeId === 'string' ? body.nodeId : ''
        if (sessionId === '' || nodeId === '') {
          json(res, 400, { error: 'missing-args' })
          return
        }
        try {
          const doc = await readTree(sessionId)
          const node = doc.nodes.find((item) => item.id === nodeId)
          if (node === undefined) {
            json(res, 404, { error: 'no-such-node' })
            return
          }
          if (typeof node.turn === 'number') {
            json(res, 400, {
              error: 'session-node',
              message: '会话回合的答案来自真实对话，不能就地重写；可以在这颗上「问这一支」再生成一颗',
            })
            return
          }
          const result = await fanout(getSession(sessionId), {
            question: node.title,
            contextText: typeof body.contextText === 'string' ? body.contextText : '',
          })
          if (result === null || typeof result.answer !== 'string' || result.answer === '') {
            json(res, 502, { error: result?.error ?? 'no-answer' })
            return
          }
          const versions = Array.isArray(node.versions) ? node.versions.slice(-2) : []
          if (typeof node.answer === 'string' && node.answer !== '') {
            versions.push({ answer: node.answer.slice(0, 1000), at: node.regeneratedAt ?? node.createdAt ?? 0 })
          }
          const nodes = doc.nodes.map((item) => (item.id === nodeId
            ? {
              ...item,
              answer: result.answer.slice(0, 6000),
              summary: summaryOf(result.answer),
              aiSummary: '',
              versions,
              regeneratedAt: Date.now(),
              // 重写之后，它的答案就对应现在这份上下文了：重置指纹，橙点消失
              contextFp: upstreamFingerprint(doc, nodeId),
            }
            : item))
          const merged = { ...doc, nodes }
          json(res, 200, await save(sessionId, merged))
        } catch (error) {
          json(res, 500, { error: 'regenerate-failed', message: String(error?.message ?? error) })
        }
        return
      }
      // 节点管理：画布节点可删，会话回合只能隐藏。
      if (rest === '/nodes/hide' || rest === '/nodes/delete') {
        let body
        try {
          body = await readJsonBody(req)
        } catch (error) {
          json(res, 400, { error: String(error?.message ?? error) })
          return
        }
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
        const nodeId = typeof body.nodeId === 'string' ? body.nodeId : ''
        if (sessionId === '' || nodeId === '') {
          json(res, 400, { error: 'missing-args' })
          return
        }
        try {
          const doc = await readTree(sessionId)
          const node = doc.nodes.find((item) => item.id === nodeId)
          if (node === undefined) {
            json(res, 404, { error: 'no-such-node' })
            return
          }

          if (rest === '/nodes/hide') {
            const hidden = body.hidden !== false
            const nodes = doc.nodes.map((item) => (item.id === nodeId ? { ...item, hidden } : item))
            json(res, 200, await save(sessionId, { ...doc, nodes }))
            return
          }

          // 删除：会话回合是对真实对话的镜像，删了也会被补漏拉回来，所以不许删
          if (typeof node.turn === 'number') {
            json(res, 400, {
              error: 'session-node',
              message: '会话回合不能删（它是对真实对话的镜像，补漏会把它变回来）；可以隐藏',
            })
            return
          }
          const children = doc.nodes.filter((item) => (item.parentId ?? null) === nodeId)
          if (children.length > 0) {
            json(res, 400, { error: 'has-children', message: `先处理它的 ${children.length} 个子节点` })
            return
          }
          const nodes = doc.nodes
            .filter((item) => item.id !== nodeId)
            .map((item) => (Array.isArray(item.extraParents) && item.extraParents.includes(nodeId)
              ? { ...item, extraParents: item.extraParents.filter((id) => id !== nodeId) }
              : item))
          const positions = { ...(doc.positions ?? {}) }
          delete positions[nodeId]
          const merged = { ...doc, nodes, positions }
          json(res, 200, await save(sessionId, merged))
        } catch (error) {
          json(res, 500, { error: 'nodes-failed', message: String(error?.message ?? error) })
        }
        return
      }
      // 画布原生生成：从某一支（含它引用的支线）问一次，答案落成画布节点。
      if (rest === '/fanout') {
        let body
        try {
          body = await readJsonBody(req)
        } catch (error) {
          json(res, 400, { error: String(error?.message ?? error) })
          return
        }
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
        const parentId = typeof body.parentId === 'string' ? body.parentId : ''
        const question = typeof body.question === 'string' ? body.question.trim() : ''
        if (sessionId === '' || parentId === '' || question === '') {
          json(res, 400, { error: 'missing-args' })
          return
        }
        try {
          const doc = await readTree(sessionId)
          const parent = doc.nodes.find((node) => node.id === parentId)
          if (parent === undefined) {
            json(res, 404, { error: 'no-such-node' })
            return
          }
          const result = await fanout(getSession(sessionId), {
            question,
            contextText: typeof body.contextText === 'string' ? body.contextText : '',
          })
          if (result === null || typeof result.answer !== 'string' || result.answer === '') {
            json(res, 502, { error: result?.error ?? 'no-answer' })
            return
          }
          const node = {
            id: `f${Date.now().toString(36)}`,
            parentId,
            turn: null,
            // fanout：多选发散出来的；why：对某个结论追问依据
            kind: body.kind === 'why' ? 'why' : 'fanout',
            title: (typeof body.title === 'string' && body.title.trim() !== '' ? body.title.trim() : question).slice(0, 40),
            summary: summaryOf(result.answer),
            answer: result.answer.slice(0, 6000),
            extraParents: Array.isArray(parent.extraParents) ? [...parent.extraParents] : [],
            createdAt: Date.now(),
            status: 'seed',
            flag: 'normal',
            tools: 0,
            durationMs: 0,
            source: 'canvas',
          }
          const merged = { ...doc, nodes: [...doc.nodes, node], focus: node.id }
          json(res, 200, await save(sessionId, merged))
        } catch (error) {
          json(res, 500, { error: 'fanout-failed', message: String(error?.message ?? error) })
        }
        return
      }
      // 引用另一支：把别的节点（及其上游）算进这个节点的上下文。
      if (rest === '/refs') {
        let body
        try {
          body = await readJsonBody(req)
        } catch (error) {
          json(res, 400, { error: String(error?.message ?? error) })
          return
        }
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
        const nodeId = typeof body.nodeId === 'string' ? body.nodeId : ''
        const refs = Array.isArray(body.refs) ? body.refs.filter((id) => typeof id === 'string') : null
        if (sessionId === '' || nodeId === '') {
          json(res, 400, { error: 'missing-args' })
          return
        }
        if (refs === null) {
          json(res, 400, { error: 'bad-refs' })
          return
        }
        try {
          const doc = await readTree(sessionId)
          const target = doc.nodes.find((node) => node.id === nodeId)
          if (target === undefined) {
            json(res, 404, { error: 'no-such-node' })
            return
          }
          // 只留存在的、且不是自己的
          const known = new Set(doc.nodes.map((node) => node.id))
          const clean = [...new Set(refs)].filter((id) => id !== nodeId && known.has(id))
          // 给了一串却没有一个能用：明确拒绝，而不是偷偷清空
          if (refs.length > 0 && clean.length === 0) {
            json(res, 400, { error: 'bad-refs', message: '没有可用的引用目标（不能引用自己或不存在的节点）' })
            return
          }
          // 不许引用自己的后代：那会让上下文形成环
          const descendants = new Set()
          let grew = true
          while (grew) {
            grew = false
            for (const node of doc.nodes) {
              const parentId = node.parentId ?? null
              if (parentId !== null && (parentId === nodeId || descendants.has(parentId)) && !descendants.has(node.id) && node.id !== nodeId) {
                descendants.add(node.id)
                grew = true
              }
            }
          }
          const cycles = clean.filter((id) => descendants.has(id))
          if (cycles.length > 0) {
            json(res, 400, { error: 'cycle', message: `这些是自己的下游，不能引用：${cycles.join(', ')}` })
            return
          }
          const nodes = doc.nodes.map((node) => (node.id === nodeId
            ? (clean.length === 0 ? { ...node, extraParents: [] } : { ...node, extraParents: clean })
            : node))
          const merged = { ...doc, nodes }
          json(res, 200, await save(sessionId, merged))
        } catch (error) {
          json(res, 500, { error: 'refs-failed', message: String(error?.message ?? error) })
        }
        return
      }
      // 让模型给导出提元信息（标题 / 分类 / 标签 / 一句话）。
      if (rest === '/suggest') {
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
        try {
          const doc = await readTree(sessionId)
          const nodes = selectSubtree(doc.nodes, Array.isArray(body.nodeIds) ? body.nodeIds : [])
          if (nodes.length === 0) {
            json(res, 400, { error: 'empty-tree' })
            return
          }
          const meta = await vaultMeta()
          const candidates = meta.topics ?? []
          const result = await suggest(getSession(sessionId), nodes, candidates)
          json(res, 200, { ...(result === null ? { error: 'no-suggest' } : result), candidates })
        } catch (error) {
          json(res, 500, { error: 'suggest-failed', message: String(error?.message ?? error) })
        }
        return
      }
      // 导出到 Obsidian：dryRun 只出预览，dryRun:false 才落盘。
      if (rest === '/export') {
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
        try {
          const doc = await readTree(sessionId)
          const wanted = Array.isArray(body.nodeIds) ? body.nodeIds : []
          // scope=node 只导选中的那几个；默认连后代一起（「从这里往下这一支」）
          const nodes = body.scope === 'node'
            ? doc.nodes.filter((node) => wanted.includes(node.id))
            : selectSubtree(doc.nodes, wanted)
          if (nodes.length === 0) {
            json(res, 400, { error: 'empty-tree' })
            return
          }
          const axis = ['topic', 'project', 'video'].includes(body.axis) ? body.axis : 'topic'
          const meta = await vaultMeta()
          const dirs = axis === 'video' ? meta.videos : axis === 'project' ? meta.projects : meta.topics
          // 前端传来的候选是「相对库根的完整路径」，planTarget 要的是名字；
          // 名字 + 现有完整路径列表，才能复用到正确的那个目录。
          const nameOf = (value) => String(value ?? '').trim().split('/').filter((part) => part !== '').pop() ?? ''
          const decision = planTarget({
            axis,
            category: nameOf(body.category),
            project: nameOf(body.project),
            dirs,
          })
          if (decision.dir === null) {
            json(res, 400, { error: 'needs-target' })
            return
          }

          const session = getSession(sessionId)
          const events = session?.snapshotEvents?.() ?? []
          const qas = []
          for (const node of nodes.slice(0, 5)) {
            const question = events.find((event) => event.seq === node.userSeq)
            const answer = events.find((event) => event.seq === node.assistantSeq)
            if (question === undefined || answer === undefined) continue
            qas.push({
              title: node.summary || node.title,
              question: textOfEvent(question).slice(0, 300),
              answer: textOfEvent(answer).slice(0, 400),
              // 追加段优先用 AI 的一句话，没有才退回原文摘要
              brief: node.aiSummary || node.summary || '',
            })
          }

          const title = String(body.title ?? '').trim() || nodes[0].summary || nodes[0].title || '思考树'
          const date = new Date().toISOString().slice(0, 10)

          // 追加模式：只把这次选中的那部分接到已有笔记末尾，原有内容一字不改。
          if (body.mode === 'append' && typeof body.targetFile === 'string' && body.targetFile.trim() !== '') {
            const targetFile = body.targetFile.trim()
            let existing
            try {
              existing = await readNote(targetFile)
            } catch {
              json(res, 404, { error: 'note-not-found' })
              return
            }
            // 每个节点一行标题 + 一行 AI 摘要，不再单列「问答」段（那会重复标题）
            const rows = toTreeRows(nodes.map((node) => ({
              ...node,
              brief: typeof node.aiSummary === 'string' ? node.aiSummary : '',
            })))
            const section = renderAppendSection({
              title,
              tree: rows,
              briefs: [],
              date,
            })
            const merged = mergeAppend(existing, section)
            const appendPayload = {
              markdown: merged,
              section,
              title,
              mode: 'append',
              target: decision,
              relPath: targetFile,
              obsidian: obsidianUri({ vault: basename(vaultRoot()), relPath: targetFile }),
              nodeCount: nodes.length,
            }
            if (body.dryRun !== false) {
              json(res, 200, { ...appendPayload, written: false })
              return
            }
            const appended = await appendToNote({ relPath: targetFile, markdown: merged })
            json(res, 200, { ...appendPayload, written: true, file: appended.file })
            return
          }

          const markdown = assembleNote({
            nodes,
            qas,
            todos: collectTodos(nodes, staleIds(doc)),
            title,
            category: body.category,
            project: body.project,
            tags: Array.isArray(body.tags) && body.tags.length > 0
              ? body.tags.filter((tag) => typeof tag === 'string' && tag.trim() !== '').slice(0, 6)
              : ['TreeTalk'],
            summary: `共 ${nodes.length} 个泡泡，来自会话「${doc.sessionTitle || sessionId}」。`,
            source: `DSH 会话 ${sessionId}`,
            path: decision.dir,
            date,
          })
          const fileName = cleanFileName(title)
          const payload = {
            markdown,
            title,
            target: decision,
            relPath: `${decision.dir}/${fileName}`,
            obsidian: obsidianUri({ vault: basename(vaultRoot()), relPath: `${decision.dir}/${fileName}` }),
            nodeCount: nodes.length,
          }

          if (body.dryRun !== false) {
            json(res, 200, { ...payload, written: false })
            return
          }
          const written = await writeNote({ relDir: decision.dir, fileName, markdown })
          json(res, 200, { ...payload, written: true, relPath: written.relPath, file: written.file, renamed: written.reused })
        } catch (error) {
          json(res, 500, { error: 'export-failed', message: String(error?.message ?? error) })
        }
        return
      }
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
          await save(sessionId, merged)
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
          await save(sessionId, merged)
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
          await save(sessionId, merged)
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
