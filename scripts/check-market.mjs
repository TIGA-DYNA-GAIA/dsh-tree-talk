/**
 * 校验 market/index.json 是否符合 DSH 插件市场索引（format 1）的约定。
 *
 *   node scripts/check-market.mjs
 *
 * 说明：官方解析器 `@deepseek-ai/dsh-plugin-market-index` 在打包后的 DSH 里，
 * 本机没有独立的 npm 包可直接 import；所以这里按**运行时 schema**（从 DSH 包里
 * 读出来的 zod 定义）把硬性要求逐条实现一遍。它能挡住格式错误，但它不是官方解析器。
 */
import { readFile, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

const here = dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const root = resolve(here, '..')
const indexPath = join(root, 'market', 'index.json')

const problems = []
const warn = (message) => problems.push(message)

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const COMMIT = /^[0-9a-f]{40}$/
const ICON_MAX_BYTES = 32 * 1024

/** 本地化文本：字符串，或必须含 en 的对象。 */
function checkLocalized(value, where) {
  if (typeof value === 'string') return
  if (value !== null && typeof value === 'object' && typeof value.en === 'string') return
  warn(`${where}: 本地化文本要么是字符串，要么是含 en 的对象`)
}

const raw = await readFile(indexPath, 'utf8')
let index
try {
  index = JSON.parse(raw)
} catch (error) {
  console.error(`index.json 不是合法 JSON: ${error.message}`)
  process.exit(1)
}

if (index.format !== 1) warn('format 必须是 1')
checkLocalized(index.title, 'title')
checkLocalized(index.description, 'description')

const categories = index.metadata?.categories ?? {}
const labels = index.metadata?.labels ?? {}
for (const [id, entry] of Object.entries(categories)) checkLocalized(entry?.title, `categories.${id}.title`)
for (const [id, entry] of Object.entries(labels)) checkLocalized(entry?.title, `labels.${id}.title`)
for (const [id, entry] of Object.entries(index.metadata?.sortKeys ?? {})) {
  checkLocalized(entry?.title, `sortKeys.${id}.title`)
  if (entry?.order !== 'asc' && entry?.order !== 'desc') warn(`sortKeys.${id}.order 必须是 asc 或 desc`)
}

const plugins = Array.isArray(index.plugins) ? index.plugins : []
if (plugins.length === 0) warn('plugins 不能为空')

for (const [position, plugin] of plugins.entries()) {
  const where = `plugins[${position}]`
  if (typeof plugin?.name !== 'string' || plugin.name === '') warn(`${where}.name 必填`)
  checkLocalized(plugin?.title, `${where}.title`)
  checkLocalized(plugin?.description, `${where}.description`)
  if (typeof plugin?.author !== 'string') warn(`${where}.author 必填`)
  if (typeof plugin?.homepage !== 'string' || !/^https?:\/\//.test(plugin.homepage)) warn(`${where}.homepage 要是 http(s) URL`)
  if (typeof plugin?.repository?.url !== 'string') warn(`${where}.repository.url 必填`)

  if (typeof plugin?.icon === 'string') {
    if (plugin.icon.startsWith('data:')) {
      if (Buffer.byteLength(plugin.icon, 'utf8') > ICON_MAX_BYTES) warn(`${where}.icon 的 data URL 超过 32 KiB`)
    } else {
      const iconPath = resolve(dirname(indexPath), plugin.icon)
      const exists = await stat(iconPath).then(() => true).catch(() => false)
      if (!exists) warn(`${where}.icon 指向的文件不存在: ${plugin.icon}`)
    }
  }

  const metadata = plugin?.metadata ?? {}
  if (typeof metadata.category === 'string' && !(metadata.category in categories)) {
    warn(`${where}.metadata.category「${metadata.category}」没在 categories 里声明`)
  }
  for (const label of metadata.labels ?? []) {
    if (!(label in labels)) warn(`${where}.metadata.labels 里的「${label}」没在 labels 里声明`)
  }
  for (const key of metadata.sortKeys ?? []) {
    if (!(key in (index.metadata?.sortKeys ?? {}))) warn(`${where}.metadata.sortKeys 里的「${key}」没声明`)
  }

  const versions = Array.isArray(plugin?.versions) ? plugin.versions : []
  if (versions.length === 0) warn(`${where}.versions 不能为空`)
  const seen = new Set()
  for (const [versionIndex, version] of versions.entries()) {
    const at = `${where}.versions[${versionIndex}]`
    if (typeof version?.version !== 'string' || !SEMVER.test(version.version)) warn(`${at}.version 必须是精确 SemVer`)
    else if (seen.has(version.version)) warn(`${at}.version 重复: ${version.version}`)
    else seen.add(version.version)

    if (!Number.isInteger(version?.publishTimestamp)) warn(`${at}.publishTimestamp 必须是整数（Unix 秒）`)
    else if (version.publishTimestamp > 1e12) warn(`${at}.publishTimestamp 看起来是毫秒，这里要秒`)

    const source = version?.source ?? {}
    if (source.type === 'npm') {
      // registry 可选
    } else if (source.type === 'git') {
      if (typeof source.url !== 'string' || !/^https:\/\//.test(source.url)) warn(`${at}.source.url 要是 https 仓库地址`)
      if (typeof source.commit !== 'string' || !COMMIT.test(source.commit)) warn(`${at}.source.commit 必须是 40 位小写十六进制`)
      if (source.path !== undefined && (typeof source.path !== 'string' || source.path.startsWith('/') || source.path.includes('\\'))) {
        warn(`${at}.source.path 必须是相对 POSIX 路径`)
      }
    } else {
      warn(`${at}.source.type 必须是 npm 或 git`)
    }

    if (version?.engines?.dsh !== undefined && typeof version.engines.dsh !== 'string') warn(`${at}.engines.dsh 要是版本范围字符串`)
  }
}

if (problems.length === 0) {
  console.log(`market/index.json 通过结构校验：${plugins.length} 个插件，${plugins.reduce((sum, plugin) => sum + (plugin.versions?.length ?? 0), 0)} 个版本`)
  process.exit(0)
}
console.error(`market/index.json 有 ${problems.length} 处问题：`)
for (const item of problems) console.error(`  - ${item}`)
process.exit(1)
