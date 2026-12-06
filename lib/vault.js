/** 库这一侧：根目录、现有分类、落盘。纯 IO，不含业务判断。 */

import { access, mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { TOPIC_ROOT, VIDEO_ROOT, PROJECT_ROOT } from './route.js'

/** 库根：环境变量优先，默认本机那个 vault。 */
export function vaultRoot() {
  const fromEnv = process.env.TREE_TALK_VAULT
  return typeof fromEnv === 'string' && fromEnv.trim() !== '' ? fromEnv.trim() : 'D:\\Obsidian all vault\\PCB设计'
}

async function pathExists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function dirNames(path) {
  try {
    const entries = await readdir(path, { withFileTypes: true })
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
  } catch {
    return []
  }
}

/** 库里现有什么：给「归到哪一类」提供候选，不猜、不自造目录。 */
export async function vaultMeta(root = vaultRoot()) {
  if (!(await pathExists(root))) return { root, exists: false, topics: [], videos: [], projects: [] }
  // 候选一律给「相对库根的完整路径」——planTarget 比的就是完整路径，
  // 只给文件夹名会把它归到库根下面去。
  const topics = (await dirNames(join(root, ...TOPIC_ROOT.split('/')))).map((name) => `${TOPIC_ROOT}/${name}`)
  const videos = (await dirNames(join(root, ...VIDEO_ROOT.split('/')))).map((name) => `${VIDEO_ROOT}/${name}`)
  const projects = (await dirNames(join(root, ...PROJECT_ROOT.split('/')))).map((name) => `${PROJECT_ROOT}/${name}`)
  return { root, exists: true, topics, videos, projects }
}

/** 同名文件不覆盖：`标题.md` → `标题 (2).md`。 */
async function uniquePath(dir, fileName) {
  const bare = fileName.replace(/\.md$/i, '')
  let candidate = `${bare}.md`
  let counter = 1
  while (await pathExists(join(dir, candidate))) {
    counter += 1
    candidate = `${bare} (${counter}).md`
  }
  return candidate
}

/**
 * 写一篇笔记进库。
 * @returns {{ relPath: string, file: string, reused: boolean }}
 */
export async function writeNote({ root = vaultRoot(), relDir, fileName, markdown }) {
  const dir = join(root, ...relDir.split('/'))
  await mkdir(dir, { recursive: true })
  const name = await uniquePath(dir, fileName)
  const file = join(dir, name)
  await writeFile(file, markdown, 'utf8')
  return { relPath: `${relDir}/${name}`, file, reused: name !== fileName }
}
