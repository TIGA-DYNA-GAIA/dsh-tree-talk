/** 归档路由：轴上判定 + 目录归一化 + 已有目录复用。纯函数。 */

export const PROJECT_ROOT = '日常学习有感'
export const TOPIC_ROOT = '日常学习有感/杂乱但是很有趣的知识？'
export const VIDEO_ROOT = '视频笔记'
export const STUDY_ROOT = 'PCB设计学习'

/** 目录名归一化：全角转半角、去空格、去「（副本）」、去末尾问号、忽略大小写。 */
export function normalizeDirName(name) {
  return String(name ?? '')
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[（(]\s*副本\s*[）)]/g, '')
    .replace(/[?？]+$/g, '')
    .toLowerCase()
}

/** 在已有目录里找同一个目录：先全等，再包含。返回原样路径或 null。 */
export function findExistingDir(dirs, wanted) {
  const target = normalizeDirName(wanted)
  if (target === '') return null
  const list = Array.isArray(dirs) ? dirs.filter((dir) => typeof dir === 'string') : []
  const exact = list.find((dir) => normalizeDirName(dir) === target)
  if (exact !== undefined) return exact
  const looser = list.find((dir) => {
    const name = normalizeDirName(dir)
    return name !== '' && (name.includes(target) || target.includes(name))
  })
  return looser ?? null
}

/** 只算「应该放哪」，不看库里有没有。 */
export function targetFor({ axis, category, project }) {
  if (axis === 'project') return project ? `${PROJECT_ROOT}/${project}` : null
  if (axis === 'video') return category ? `${VIDEO_ROOT}/${category}` : VIDEO_ROOT
  if (axis === 'study') return category ? `${STUDY_ROOT}/${category}` : STUDY_ROOT
  if (axis === 'topic') return category ? `${TOPIC_ROOT}/${category}` : TOPIC_ROOT
  return null
}

/**
 * 归档决策：已有的直接放，没有的标记为待新建（人确认后才建）。
 * dirs: 库里现有目录的完整相对路径数组。
 */
export function planTarget({ axis, category, project, dirs = [] }) {
  const wanted = targetFor({ axis, category, project })
  if (wanted === null) return { dir: null, wanted: null, isNew: false, reason: 'needs-project' }
  const existing = findExistingDir(dirs, wanted)
  if (existing !== null) return { dir: existing, wanted, isNew: false }
  return { dir: wanted, wanted, isNew: true }
}

/** 一批节点按目标目录分组，供「拆篇」使用。 */
export function groupByDir(items, dirOf) {
  const groups = new Map()
  for (const item of items) {
    const dir = dirOf(item)
    const key = dir ?? ''
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(item)
  }
  return [...groups.entries()].map(([dir, members]) => ({ dir: dir === '' ? null : dir, members }))
}
