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

/** 树 → 缩进列表。seq：节点数组（已按主干顺序），每项 { title, brief, tag, children }。 */
export function renderTreeLines(rows, depth = 0) {
  const out = []
  for (const row of rows ?? []) {
    const brief = row.brief ? ` — ${row.brief.replace(/\s*\n\s*/g, '；')}` : ''
    const tag = row.tag ? ` 〈${row.tag}〉` : ''
    const verdict = row.verdict ? ` 〔${row.verdict}〕` : ''
    out.push(`${indent(depth)}- **${row.title}**${brief}${tag}${verdict}`)
    if (Array.isArray(row.children) && row.children.length > 0) {
      out.push(...renderTreeLines(row.children, depth + 1))
    }
  }
  return out
}

export function renderNote({ title, summary, tree, qas = [], todos = [], links = [], refs = [], meta = {} }) {
  const parts = [renderFrontmatter({ 分类: meta.category, 标签: meta.tags, 创建日期: meta.date, 状态: meta.status ?? '待整理', 来源: meta.source, 项目: meta.project, TreeTalk: true })]
  parts.push('', `# ${title}`, '')
  parts.push('> [!info] 来源')
  parts.push(`> - ${meta.source ?? 'DSH 会话'}`)
  if (meta.path) parts.push(`> - 路径：${meta.path}`)
  if (meta.provenance) parts.push(`> - 构成：${meta.provenance}`)
  parts.push('', '## 一句话总结', '', summary || '（待补充）', '')
  parts.push('## 思维路径', '', ...(renderTreeLines(tree).length > 0 ? renderTreeLines(tree) : ['- （空）']), '')
  if (refs.length > 0) {
    parts.push('## 引用关系', '')
    for (const ref of refs) parts.push(`- ⇢ 《${ref.from}》 进入了 《${ref.to}》 的上下文`)
    parts.push('')
  }
  if (qas.length > 0) {
    parts.push('## 关键问答', '')
    for (const qa of qas) {
      parts.push(`### ${qa.title}`, '', `**问**：${qa.question}`, '', `**答**（摘）：${cleanBrief(qa.answer, 400)}`, '')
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

/**
 * 把一段回答洗成「适合放进笔记的一小截」：
 * 去掉图片、链接只留文字、去代码块与 markdown 标记，压掉空白再截断。
 * 原文里常带本地图片路径，直接搬进笔记只会留下一堆无效引用。
 */
export function cleanBrief(text, limit = 120) {
  let out = String(text ?? '')
  out = out.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
  out = out.replace(/!\[[^\]]*\]/g, ' ')
  out = out.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  out = out.replace(/```[\s\S]*?```/g, ' ')
  out = out.replace(/`([^`]*)`/g, '$1')
  out = out.replace(/<[^>]+>/g, ' ')
  out = out.replace(/[#>*_~|]/g, ' ')
  out = out.replace(/\s+/g, ' ').trim()
  if (out.length > limit) out = `${out.slice(0, limit)}…`
  return out
}

/** 追加段的标题：带日期，同一篇笔记被追加多次也能看出先后。 */
export function appendHeading(date) {
  return `## 追加 · ${date ?? ''}`.trim()
}

/** 一次「追加」的正文：只放这次导出的那部分，不重复已有内容。 */
export function renderAppendSection({ title, tree = [], briefs = [], date }) {
  const parts = [appendHeading(date), '']
  if (title) parts.push(`**${title}**`, '')
  const lines = renderTreeLines(tree)
  parts.push(...(lines.length > 0 ? lines : ['- （空）']))
  // 树段里已经写着这句话了，就别在下面再抄一遍
  const treeText = lines.join('\n')
  const rows = briefs
    .map((item) => ({ title: cleanBrief(item.title, 40), text: cleanBrief(item.text, 120) }))
    .filter((item) => item.title !== '' && item.text !== '' && !treeText.includes(item.text))
  if (rows.length > 0) {
    parts.push('')
    for (const item of rows) parts.push(`- **${item.title}**：${item.text}`)
  }
  return `${parts.join('\n').trim()}\n`
}

/** 把新段落接到已有笔记末尾，保留原内容一个字节都不动。 */
export function mergeAppend(existing, section) {
  const base = String(existing ?? '').replace(/\s+$/, '')
  if (base === '') return section
  return `${base}\n\n${section}`
}
