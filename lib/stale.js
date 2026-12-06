/**
 * 「这条答案是对着旧上游写的」——ThoughtDAG 的 stale 思路，落在我们这棵树上：
 *
 *   1. 每生成一个节点，把它当时的上游（祖先链 + 每条线的状态 + 上游内容）
 *      算成一个指纹，记在节点自己的 `contextFp` 上；
 *   2. 之后每次读树，用同一个算法再算一遍；对不上 → 这个泡泡的答案
 *      不再对应「现在这条路径会发给模型的内容」，标 stale。
 *
 * 为什么只算上游、不算自己：自己没变，变的是它读到的上下文。
 * 为什么用 summary 而不是 aiSummary：AI 总结会被反复重写，那不该引起 stale。
 */

const SOLID = 'solid'
const DASHED = 'dashed'
const CUT = 'cut'

/** 稳定的小字符串哈希：同一份上下文永远得到同一个指纹。 */
function djb2(text) {
  let hash = 5381
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) | 0
  }
  return (hash >>> 0).toString(36)
}

export const edgeKeyOf = (parentId, childId) => `${parentId}->${childId}`

/** 一条线现在的状态；没写过就是实线。 */
export function edgeKindOf(doc, parentId, childId) {
  const table = doc === null || doc === undefined ? undefined : doc.edgeKinds
  if (table === null || table === undefined || typeof table !== 'object') return SOLID
  const value = table[edgeKeyOf(parentId, childId)]
  return value === DASHED || value === CUT ? value : SOLID
}

/**
 * 一个节点「当时读到的上游」的指纹。
 * @param doc 整份树（含 edgeKinds）
 * @param nodeId 目标节点
 * @returns 指纹；节点不存在返回空串
 */
export function upstreamFingerprint(doc, nodeId) {
  const nodes = Array.isArray(doc?.nodes) ? doc.nodes : []
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const start = byId.get(nodeId)
  if (start === undefined) return ''

  const parts = []
  const guard = new Set([start.id])
  let cursor = start
  while (cursor?.parentId !== null && cursor?.parentId !== undefined && !guard.has(cursor.parentId)) {
    const parent = byId.get(cursor.parentId)
    if (parent === undefined) break
    const kind = edgeKindOf(doc, parent.id, cursor.id)
    if (kind === CUT) {
      // 断开的线本身就改变了上下文，要记进指纹里
      parts.unshift(`${kind}|${parent.id}|cut`)
      break
    }
    parts.unshift(`${kind}|${parent.id}|${parent.title ?? ''}|${parent.summary ?? ''}`)
    guard.add(parent.id)
    cursor = parent
  }
  return djb2([...parts, ...(Array.isArray(start.extraParents) ? start.extraParents.slice().sort().map((id) => `ref|${id}`) : [])].join('\n'))
}

/** 写入时补指纹：新节点补、老节点（升级前生成的）也补一次基线，之后才谈得上「变了」。 */
export function ensureContextFp(doc) {
  const nodes = Array.isArray(doc?.nodes) ? doc.nodes : []
  let touched = false
  const next = nodes.map((node) => {
    if (typeof node.contextFp === 'string' && node.contextFp !== '') return node
    touched = true
    return { ...node, contextFp: upstreamFingerprint(doc, node.id) }
  })
  return touched ? { ...doc, nodes: next } : doc
}

/** 读的时候算：哪些节点的上下文已经和记下时不一样了。 */
export function staleIds(doc) {
  const nodes = Array.isArray(doc?.nodes) ? doc.nodes : []
  const out = new Set()
  for (const node of nodes) {
    if (typeof node.contextFp !== 'string' || node.contextFp === '') continue
    if (upstreamFingerprint(doc, node.id) !== node.contextFp) out.add(node.id)
  }
  return out
}

/** 给前端：把 stale 摊到每个节点上，界面上直接看得到。 */
export function withStaleFlags(doc) {
  const flags = staleIds(doc)
  if (flags.size === 0) return doc
  return { ...doc, nodes: doc.nodes.map((node) => (flags.has(node.id) ? { ...node, stale: true } : node)) }
}
