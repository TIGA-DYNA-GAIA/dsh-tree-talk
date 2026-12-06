/**
 * 跨会话搜索：在磁盘上所有树里找泡泡。
 *
 * 纯函数，便于单测；Host 只负责把文件读进来。
 */

const normalize = (value) => String(value ?? '').toLowerCase()

/**
 * 在若干份树里按关键词找节点。
 * @param docs 每份 { sessionId, sessionTitle, nodes[] }
 * @param query 关键词（空串返回空数组，别把整库倒出来）
 * @param limit 最多几条
 * @returns [{ sessionId, sessionTitle, nodeId, title, summary, kind }]
 */
export function searchDocs(docs, query, limit = 20) {
  const needle = normalize(query).trim()
  if (needle === '') return []
  const out = []
  for (const doc of Array.isArray(docs) ? docs : []) {
    const nodes = Array.isArray(doc?.nodes) ? doc.nodes : []
    for (const node of nodes) {
      if (node?.hidden === true) continue
      const haystack = `${normalize(node.title)}\n${normalize(node.summary)}\n${normalize(node.aiSummary)}`
      if (!haystack.includes(needle)) continue
      out.push({
        sessionId: doc.sessionId,
        sessionTitle: doc.sessionTitle || '',
        nodeId: node.id,
        title: node.aiSummary || node.summary || node.title || '',
        question: node.title || '',
        kind: typeof node.turn === 'number' ? 'session' : (node.kind === 'why' ? 'why' : 'canvas'),
      })
      if (out.length >= limit) return out
    }
  }
  return out
}
