/** 导出核心：把一批节点整理成一篇笔记 + 决定放哪个目录。纯函数。 */

import { renderNote } from './note.js'
import { groupByDir, planTarget } from './route.js'

/** 节点 → renderTreeLines 吃的嵌套行。旁支排在主干子节点后面。 */
export function toTreeRows(nodes) {
  const list = (Array.isArray(nodes) ? nodes : []).filter((node) => node.hidden !== true)
  const present = new Set(list.map((node) => node.id))
  const childrenOf = (id) => list.filter((node) => (node.parentId ?? null) === id)
  // 只导出一棵子树时，根节点的父节点不在列表里 —— 那它就是这份笔记的根。
  const roots = list.filter((node) => {
    const parent = node.parentId ?? null
    return parent === null || !present.has(parent)
  })
  const rowOf = (node, seen) => {
    const guard = new Set([...seen, node.id])
    return {
      title: node.summary || node.title,
      brief: node.brief ?? '',
      // 画布生成的节点要标出来：它不是在真实对话里发生的
      tag: node.kind === 'why' ? '追问依据' : (node.source === 'canvas' || node.kind === 'fanout' ? '画布生成' : ''),
      // 人给的可信度：有才写，没标就不写
      verdict: node.verdict === 'solid' ? '成立' : node.verdict === 'shaky' ? '存疑' : '',
      children: childrenOf(node.id).filter((child) => !guard.has(child.id)).map((child) => rowOf(child, guard)),
    }
  }
  return roots.map((node) => rowOf(node, new Set()))
}

/** 导出范围内的来源构成与引用关系（给笔记的「来源」段用）。 */
export function describeProvenance(nodes) {
  const list = (Array.isArray(nodes) ? nodes : []).filter((node) => node.hidden !== true)
  const byId = new Map(list.map((node) => [node.id, node]))
  const canvas = list.filter((node) => node.source === 'canvas' || node.kind === 'fanout').length
  const refs = []
  for (const node of list) {
    for (const refId of Array.isArray(node.extraParents) ? node.extraParents : []) {
      const target = byId.get(refId)
      if (target === undefined) continue
      refs.push({ from: target.summary || target.title, to: node.summary || node.title })
    }
  }
  return {
    total: list.length,
    session: list.length - canvas,
    canvas,
    refs,
  }
}

/** 生成整篇 markdown。qas: [{ title, question, answer }]。 */
export function buildNote({ title, summary, nodes, qas = [], todos = [], links = [], meta = {} }) {
  return renderNote({
    title,
    summary,
    tree: toTreeRows(nodes),
    qas,
    todos,
    links,
    meta,
  })
}

/**
 * 归档决策 + 分组。
 * items 是要导出的节点，dirs 是库里现有目录。
 */
export function planExport({ items = [], dirs = [], axis, category, project }) {
  const decision = planTarget({ axis, category, project, dirs })
  return {
    decision,
    groups: groupByDir(items, () => decision.dir),
  }
}

/**
 * 选中的泡泡 + 它们的后代。不传 ids 就是整棵树。
 * 「选一片导出」比「整篇复制」更接近人想要的东西。
 */
export function selectSubtree(nodes, ids) {
  const list = Array.isArray(nodes) ? nodes : []
  if (!Array.isArray(ids) || ids.length === 0) return list
  const keep = new Set(ids)
  let grew = true
  while (grew) {
    grew = false
    for (const node of list) {
      const parentId = node.parentId ?? null
      if (!keep.has(node.id) && parentId !== null && keep.has(parentId)) {
        keep.add(node.id)
        grew = true
      }
    }
  }
  return list.filter((node) => keep.has(node.id))
}

/**
 * 组装导出用的 markdown：纯函数，便于单测。
 * todos 是「回头看清单」：人标的存疑、以及上游变过导致答案过时的。
 */
export function assembleNote({ nodes = [], qas = [], title, category, project, tags = [], summary, source, path, date, todos = [] }) {
  const facts = describeProvenance(nodes)
  return renderNote({
    title,
    summary,
    tree: toTreeRows(nodes),
    qas,
    todos,
    links: [],
    refs: facts.refs,
    meta: {
      category,
      project,
      tags,
      source,
      path,
      date,
      status: '待整理',
      provenance: facts.total === 0
        ? ''
        : `会话回合 ${facts.session} 个${facts.canvas > 0 ? ` · 画布生成 ${facts.canvas} 个` : ''}`,
    },
  })
}

/**
 * 从导出范围里挑出「值得回头再看」的条目。
 * @param staleIds 上游变过、答案可能过时的节点 id 集合
 */
export function collectTodos(nodes, staleIds = new Set()) {
  const todos = []
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (node?.hidden === true) continue
    const label = node.aiSummary || node.summary || node.title || node.id
    if (node.verdict === 'shaky') todos.push(`存疑：「${label}」需要验证`)
    else if (staleIds.has(node.id)) todos.push(`上下文已变：「${label}」是对着旧上游写的`)
  }
  return todos
}

