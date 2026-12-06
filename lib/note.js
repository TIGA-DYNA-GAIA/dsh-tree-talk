/** Obsidian 笔记渲染：文件名清洗、frontmatter、正文、obar URI。纯函数。 */

const ILLEGAL = /[\\/:*?"<>|]/g

export function cleanFileName(title, max = 60) {
  let name = String(title ?? '')
    .replace(ILLEGAL, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // 标题里常带着自己写的 `.md`（比如从文件名摘出来的），别叠成 `.md.md`
    .replace(/\.(md|markdown)$/i, '')
    .trim()
    .replace(/\.+$/g, '')
  if (name === '') name = '未命名'
  if (name.length > max) name = name.slice(0, max).trim()
  return `${name}.md`
}

function yamlScalar(value) {
  const text = String(value ?? '')
  if (text === '') return '""'
  if (/[:#\[\]{}&*!|>'"%@`]/.test(text) || /^\s|\s$/.test(text)) return JSON.stringify(text)
  return text
}

/** 按库里的字段顺序输出 frontmatter。 */
export function renderFrontmatter(fields = {}) {
  const order = ['分类', '标签', '创建日期', '状态', '来源', '项目', 'TreeTalk']
  const lines = ['---']
  for (const key of order) {
    const value = fields[key]
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) lines.push(`${key}: [${value.map((item) => yamlScalar(item)).join(', ')}]`)
    else if (typeof value === 'boolean') lines.push(`${key}: ${String(value)}`)
    else lines.push(`${key}: ${yamlScalar(value)}`)
  }
  lines.push('---')
  return lines.join('\n')
}

const indent = (depth) => '  '.repeat(Math.max(0, depth))

/** 树 → 缩进列表。seq：节点数组（已按主干顺序），每项 { title, brief, children }。 */
export function renderTreeLines(rows, depth = 0) {
  const out = []
  for (const row of rows ?? []) {
    const brief = row.brief ? ` — ${row.brief.replace(/\s*\n\s*/g, '；')}` : ''
    out.push(`${indent(depth)}- **${row.title}**${brief}`)
    if (Array.isArray(row.children) && row.children.length > 0) {
      out.push(...renderTreeLines(row.children, depth + 1))
    }
  }
  return out
}

export function renderNote({ title, summary, tree, qas = [], todos = [], links = [], meta = {} }) {
  const parts = [renderFrontmatter({ 分类: meta.category, 标签: meta.tags, 创建日期: meta.date, 状态: meta.status ?? '待整理', 来源: meta.source, 项目: meta.project, TreeTalk: true })]
  parts.push('', `# ${title}`, '')
  parts.push('> [!info] 来源')
  parts.push(`> - ${meta.source ?? 'DSH 会话'}`)
  if (meta.path) parts.push(`> - 路径：${meta.path}`)
  parts.push('', '## 一句话总结', '', summary || '（待补充）', '')
  parts.push('## 思维路径', '', ...(renderTreeLines(tree).length > 0 ? renderTreeLines(tree) : ['- （空）']), '')
  if (qas.length > 0) {
    parts.push('## 关键问答', '')
    for (const qa of qas) {
      parts.push(`### ${qa.title}`, '', `**问**：${qa.question}`, '', `**答**（摘）：${qa.answer}`, '')
    }
  }
  if (todos.length > 0) parts.push('## 待解决 / 待验证', '', ...todos.map((todo) => `- [ ] ${todo}`), '')
  if (links.length > 0) parts.push('## 关联', '', ...links.map((link) => `- [[${link}]]`), '')
  return `${parts.join('\n').trim()}\n`
}

/** Obsidian 直达链接（相对路径不含 .md）。 */
export function obsidianUri({ vault, relPath }) {
  const file = String(relPath ?? '').replace(/\.md$/i, '')
  return `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(file)}`
}
