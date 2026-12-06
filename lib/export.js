/** 导出核心：把一批节点整理成一篇笔记 + 决定放哪个目录。纯函数。 */

import { renderNote } from './note.js'
import { groupByDir, planTarget } from './route.js'

/** 节点 → renderTreeLines 吃的嵌套行。旁支排在主干子节点后面。 */
export function toTreeRows(nodes, parentId = null) {
  const list = Array.isArray(nodes) ? nodes : []
  const children = (id) => list.filter((node) => (node.parentId ?? null) === id)
  const build = (id) => children(id).map((node) => ({
    title: node.summary || node.title,
    brief: node.brief ?? '',
    children: build(node.id),
  }))
  return build(parentId)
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
