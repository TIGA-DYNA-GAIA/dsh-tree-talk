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

/**
 * 自动注入的上下文段落：它们也是 user/message，但不是人敲的字。
 * 命中这些前缀的块在取标题时会被跳过。
 */
const INJECTED_PREFIXES = [
  '<system-reminder',
  '<hindsight',
  '<timer',
  '<skills',
  '<available_skills',
  'Time sampled while preparing',
  'Current working directory:',
  'Elapsed since',
  'Browser time zone',
  // 自动续跑目标的那一轮：内容是系统指令，不是人问的
  '<goal_round>',
  '<goal-round>',
]

/** 自动续跑的一轮没有「人话」，给个能读懂的标题，别把标签当提问。 */
export const GOAL_ROUND_TITLE = '继续推进目标'

/**
 * 取「人真正敲进去的那句话」：最后一个不像注入上下文的 text 块。
 * 全是注入内容时返回空串，调用方据此跳过这个回合（不往树里塞噪音）。
 */
export function humanTextOf(message) {
  const content = message && Array.isArray(message.content) ? message.content : []
  const raw = content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text.trim())
    .filter((text) => text !== '')
  // 这一轮是「自动续跑目标」：把标签里的目标读出来当标题，别把 <goal_round> 当提问
  const goalBlock = raw.find((text) => text.startsWith('<goal_round>') || text.startsWith('<goal-round>'))
  if (goalBlock !== undefined) {
    const objective = /<goal[_-]round>[\s\S]*?objective:\s*"([^"]+)"/i.exec(goalBlock)
    const hint = objective === null ? '' : objective[1].trim()
    return hint === '' ? GOAL_ROUND_TITLE : `${GOAL_ROUND_TITLE} · ${hint.slice(0, 20)}`
  }
  const texts = raw.filter((text) => !INJECTED_PREFIXES.some((prefix) => text.startsWith(prefix)))
  return texts.length === 0 ? '' : texts[texts.length - 1]
}

/**
 * 修历史遗留：早期把「自动续跑目标」的标签写成了标题（`<goalround>`）。
 * 有会话日志就按新规则重算一次，没有日志的保持原样。
 */
export function repairGoalTitles(doc, events) {
  const bySeq = new Map((events ?? []).map((event) => [event.seq, event]))
  let touched = false
  const nodes = (Array.isArray(doc?.nodes) ? doc.nodes : []).map((node) => {
    const squashed = String(node.title ?? '').replace(/[_\-\s]/g, '').toLowerCase()
    if (!squashed.startsWith('<goalround') && !squashed.startsWith('goalround')) return node
    const event = bySeq.get(node.userSeq)
    if (event === undefined) return node
    const fixed = titleOf(humanTextOf(event.data))
    if (fixed === '' || fixed === node.title) return node
    touched = true
    return { ...node, title: fixed }
  })
  return touched ? { ...doc, nodes } : doc
}

/** 提问 → 泡泡标题：首行、去 markdown、截断。零模型调用。 */export function titleOf(text, limit = 40) {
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

/**
 * 回答 → 泡泡上那一行短结论（零模型调用）。
 * 取第一句正经话，去掉 markdown 标记、标题、列表符号。
 */
export function summaryOf(text, limit = 26) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('```') && !/^\|?-{3,}/.test(line))
    .filter((line) => !/^#{1,6}\s/.test(line))
  const first = lines[0] ?? ''
  const cleaned = first
    .replace(/^#{1,6}\s*/, '')
    .replace(/^[>\-*+]\s*/, '')
    .replace(/^\d+\.\s*/, '')
    .replace(/[*_`~]/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleaned === '') return ''
  const sentence = cleaned.split(/(?<=[。！？!?])\s*/)[0] ?? cleaned
  return sentence.length > limit ? `${sentence.slice(0, limit)}…` : sentence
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
    summary: input.summary ?? '',
    brief: input.brief ?? '',
    flag: 'normal',
    status: 'seed',
    weakParent: false,
    createdAt: input.createdAt ?? 0,
    /** 这一回合花了多久（毫秒）；0 表示不知道。 */
    durationMs: typeof input.durationMs === 'number' && Number.isFinite(input.durationMs) ? input.durationMs : 0,
    /** 这一回合调了几次工具；0 表示没有/不知道。 */
    tools: typeof input.tools === 'number' && Number.isFinite(input.tools) ? input.tools : 0,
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
/**
 * 事件流 → 「已完成的回合」清单。
 *
 * 这是唯一的解释器：建树（nodesFromEvents）、补漏、以及插件中途被重载后
 * 靠留下的日志把那一回合捞回来，全都走它，避免三处逻辑各自记错。
 */
export function turnsFromEvents(events) {
  const out = []
  let pending = null
  for (const event of events ?? []) {
    if (!event || typeof event.type !== 'string') continue
    if (event.type === 'user/message') {
      const text = humanTextOf(event.data)
      if (pending === null || pending.text !== '') {
        // 上一回合没等到 turn/end（中断了）：丢掉，别把两个回合算成一段
        pending = { userSeq: event.seq, text, turn: undefined, assistantSeq: undefined, startedAt: event.time ?? 0, tools: 0 }
      } else {
        // 同一回合里注入上下文排在前面时，用后面那句人话补上
        pending.userSeq = event.seq
        pending.text = text
      }
      continue
    }
    if (pending === null) continue
    if (event.type === 'turn/start') {
      pending.turn ??= event.data?.turn
      if (pending.startedAt === 0) pending.startedAt = event.time ?? 0
    } else if (event.type === 'tool/call') {
      pending.tools += 1
    } else if (event.type === 'assistant/message') {
      pending.assistantSeq = event.seq
      pending.turn ??= event.data?.turn
      pending.answer = textOfMessage(event.data?.message)
    } else if (event.type === 'turn/end') {
      const completed = event.data?.reason?.kind === 'completed'
      const turn = event.data?.turn ?? pending.turn
      if (completed && pending.assistantSeq !== undefined && turn !== undefined && pending.text !== '') {
        const endedAt = event.time ?? 0
        out.push({
          turn,
          userSeq: pending.userSeq,
          assistantSeq: pending.assistantSeq,
          text: pending.text,
          answer: pending.answer ?? '',
          createdAt: endedAt,
          durationMs: pending.startedAt > 0 && endedAt > pending.startedAt ? endedAt - pending.startedAt : 0,
          tools: pending.tools,
        })
      }
      pending = null
    }
  }
  return out
}

export function nodesFromEvents(events, options = {}) {
  let tree = options.tree ?? emptyTree()
  const created = []
  for (const info of turnsFromEvents(events)) {
    tree = commitTurn(tree, {
      id: `t${info.turn}`,
      turn: info.turn,
      userSeq: info.userSeq,
      assistantSeq: info.assistantSeq,
      text: info.text,
      summary: summaryOf(info.answer),
      createdAt: info.createdAt,
      durationMs: info.durationMs,
      tools: info.tools,
    })
    created.push(tree.nodes[tree.nodes.length - 1])
  }
  return { tree, created }
}
