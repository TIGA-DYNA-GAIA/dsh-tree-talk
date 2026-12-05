/** 纯树模型：会话事件 → 节点；主干 / 焦点双游标。不碰 IO，不碰 React。 */

export const KIND = { MAIN: 'main', SIDE: 'side', FOLLOW_UP: 'follow-up' }

/** 取出一条消息里的纯文本（content blocks 里的 text）。 */
export function textOfMessage(message) {
  const content = message && Array.isArray(message.content) ? message.content : []
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim()
}

/** 提问 → 泡泡标题：首行、去 markdown、截断。零模型调用。 */
export function titleOf(text, limit = 40) {
  const line =
    String(text ?? '')
      .split(/\r?\n/)
      .map((part) => part.trim())
      .find((part) => part !== '' && !part.startsWith('```')) ?? ''
  const cleaned = line
    .replace(/^#{1,6}\s*/, '')
    .replace(/^[>\-*+]\s*/, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleaned === '') return '（未命名提问）'
  return cleaned.length > limit ? `${cleaned.slice(0, limit)}…` : cleaned
}

export function emptyTree() {
  return { nodes: [], trunkCursor: null, focus: null }
}

/** 下一次提问该挂谁：主干挂 trunkCursor；旁支/追问挂 focus。 */
export function parentFor(tree, kind = KIND.MAIN) {
  return kind === KIND.MAIN ? tree.trunkCursor : tree.focus ?? tree.trunkCursor
}

/** 提交一个回合，返回新树（不可变）。旁支不推进主干游标。 */
export function commitTurn(tree, input) {
  const kind = input.kind ?? KIND.MAIN
  const node = {
    id: input.id,
    parentId: input.parentId ?? parentFor(tree, kind),
    kind,
    turn: input.turn,
    userSeq: input.userSeq,
    assistantSeq: input.assistantSeq,
    title: input.title ?? titleOf(input.text),
    brief: input.brief ?? '',
    flag: 'normal',
    status: 'seed',
    weakParent: false,
    createdAt: input.createdAt ?? 0,
  }
  const nodes = [...tree.nodes, node]
  if (kind === KIND.MAIN) return { nodes, trunkCursor: node.id, focus: node.id }
  return { nodes, trunkCursor: tree.trunkCursor, focus: node.id }
}

/** 回主线：焦点回到主干游标。 */
export function backToTrunk(tree) {
  return { ...tree, focus: tree.trunkCursor }
}

/** 节点在树上的层数（主干为 1）。 */
export function depthOf(tree, id) {
  const byId = new Map(tree.nodes.map((node) => [node.id, node]))
  let depth = 0
  let cursor = byId.get(id)
  while (cursor !== undefined && depth < 1000) {
    depth += 1
    cursor = cursor.parentId === null || cursor.parentId === undefined ? undefined : byId.get(cursor.parentId)
  }
  return depth
}

/**
 * 会话事件 → 新节点。
 * events: [{ type, seq, data }]，只认 user/message、turn/start、assistant/message、turn/end。
 */
export function nodesFromEvents(events, options = {}) {
  let tree = options.tree ?? emptyTree()
  const created = []
  let pending = null
  for (const event of events) {
    if (!event || typeof event.type !== 'string') continue
    if (event.type === 'user/message') {
      pending = { userSeq: event.seq, text: textOfMessage(event.data), turn: undefined, assistantSeq: undefined }
      continue
    }
    if (pending === null) continue
    if (event.type === 'turn/start') {
      pending.turn ??= event.data?.turn
    } else if (event.type === 'assistant/message') {
      pending.assistantSeq = event.seq
      pending.turn ??= event.data?.turn
    } else if (event.type === 'turn/end') {
      const completed = event.data?.reason?.kind === 'completed'
      const turn = event.data?.turn ?? pending.turn
      if (completed && pending.assistantSeq !== undefined && turn !== undefined) {
        tree = commitTurn(tree, {
          id: `t${turn}`,
          turn,
          userSeq: pending.userSeq,
          assistantSeq: pending.assistantSeq,
          text: pending.text,
          createdAt: event.time ?? 0,
        })
        created.push(tree.nodes[tree.nodes.length - 1])
      }
      pending = null
    }
  }
  return { tree, created }
}
