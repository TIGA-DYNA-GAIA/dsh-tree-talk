/** 会话树的落盘：每个会话一份 JSON，tmp + rename 原子写；坏文件不覆盖。 */

import { mkdir, readFile, rename, writeFile, copyFile, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

/** DSH_HOME；没设置时退回 ~/.dsh（与 DSH 自身的解析顺序一致）。 */
export function homeDir() {
  const fromEnv = process.env.DSH_HOME
  return typeof fromEnv === 'string' && fromEnv.trim() !== '' ? fromEnv.trim() : join(homedir(), '.dsh')
}

export function treeDir(home = homeDir()) {
  return join(home, 'tree-talk', 'sessions')
}

/** 会话 id 只保留安全字符，避免路径穿越。 */
export function safeSessionId(sessionId) {
  const raw = String(sessionId ?? '').trim()
  const safe = raw.replace(/[^A-Za-z0-9._-]/g, '_')
  return safe === '' ? 'unknown' : safe
}

export function treePath(sessionId, home = homeDir()) {
  return join(treeDir(home), `${safeSessionId(sessionId)}.json`)
}

export function emptyDoc(sessionId) {
  return {
    version: 1,
    sessionId: String(sessionId ?? ''),
    sessionTitle: '',
    project: null,
    origin: null,
    nodes: [],
    branches: [],
    /** 用户手动摆过的位置：nodeId → { x, y }。这就是「视觉记忆」。 */
    positions: {},
    /** 连线状态：`parentId->childId` → solid | dashed | cut。 */
    edgeKinds: {},
    /** 画布上的便签：{ id, x, y, w, h, text }。 */
    notes: [],
    /** 分组框：{ id, x, y, w, h, title }。 */
    groups: [],
    trunkCursor: null,
    focus: null,
    pendingSide: null,
    settings: { autoRefine: false },
  }
}

/**
 * 读一个会话的树。文件不存在 → 空树；文件损坏 → 备份成 .corrupt-<ts> 后返回空树。
 */
export async function readTree(sessionId, home = homeDir()) {
  const file = treePath(sessionId, home)
  let raw
  try {
    raw = await readFile(file, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return emptyDoc(sessionId)
    throw error
  }
  try {
    const parsed = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
    if (parsed.version !== 1 || !Array.isArray(parsed.nodes)) throw new Error('unsupported shape')
    return { ...emptyDoc(sessionId), ...parsed }
  } catch {
    await copyFile(file, `${file}.corrupt-${Date.now()}`).catch(() => {})
    return emptyDoc(sessionId)
  }
}

/** 原子写：先写 tmp 再 rename，避免写一半断电留下半个 JSON。 */
export async function writeTree(doc, home = homeDir()) {
  const file = treePath(doc.sessionId, home)
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, `${JSON.stringify(doc, null, 2)}\n`, 'utf8')
  await rename(tmp, file)
  return file
}

/** 磁盘上所有能读的树（坏文件跳过，不做备份——调用方只是回灌用）。 */
export async function listDocs(home = homeDir()) {
  const dir = treeDir(home)
  let names = []
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const out = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    let raw
    try {
      raw = await readFile(join(dir, name), 'utf8')
    } catch {
      continue
    }
    try {
      const doc = JSON.parse(raw)
      if (doc !== null && typeof doc === 'object' && typeof doc.sessionId === 'string' && Array.isArray(doc.nodes)) out.push(doc)
    } catch {
      // 坏文件留给 readTree 去备份，这里只管能读的
    }
  }
  return out
}
