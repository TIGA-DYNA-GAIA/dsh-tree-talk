/** 导出核心：把一批节点整理成一篇笔记 + 决定放哪个目录。纯函数。 */

import { renderNote } from './note.js'
import { groupByDir, planTarget } from './route.js'

/** 节点 → renderTreeLines 吃的嵌套行。旁支排在主干子节点后面。 */
export function toTreeRows(nodes) {
  const list = Array.isArray(nodes) ? nodes : []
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
      children: childrenOf(node.id).filter((child) => !guard.has(child.id)).map((child) => rowOf(child, guard)),
    }
  }
  return roots.map((node) => rowOf(node, new Set()))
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

/** 组装导出用的 markdown：纯函数，便于单测。 */
export function assembleNote({ nodes = [], qas = [], title, category, project, tags = [], summary, source, path, date }) {
  return renderNote({
    title,
    summary,
    tree: toTreeRows(nodes),
    qas,
    todos: [],
    links: [],
    meta: { category, project, tags, source, path, date, status: '待整理' },
  })
}

