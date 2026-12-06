/**
 * 让模型给一段思考树提一份「笔记元信息」：标题 / 分类 / 标签 / 一句话总结。
 *
 * 纯函数在这里：拼提示词、解析回答、把分类对齐到库里真实存在的目录。
 * 模型再聪明也不该自己造目录名 —— 那是路由层的事，这里只做「对齐」。
 */

/** 拼提示词：给出候选分类，要求一行 JSON。 */
export function buildSuggestPrompt({ nodes = [], candidates = [] }) {
  const lines = nodes.slice(0, 8).map((node, index) => `${index + 1}. 问：${node.title}\n   答：${node.summary || node.aiSummary || ''}`)
  return [
    '你要把下面这段思考整理成一篇 Obsidian 笔记的元信息。',
    '只输出一行 JSON，不要代码块、不要解释、不要多余的话。字段如下：',
    '{"title":"不超过 20 字的笔记标题","category":"分类名。优先从候选里挑一个；候选都不合适时才给一个新名字（只写名字，不要带路径）","newCategory":false,"tags":["2-4 个中文标签"],"summary":"一句话总结，不超过 40 字"}',
    'newCategory 只在你自己新起分类名时设为 true。',
    '',
    `候选分类（优先选这些）：${candidates.join(' / ')}`,
    '',
    '思考内容：',
    ...lines,
  ].join('\n')
}

const normalize = (value) => String(value ?? '').normalize('NFKC').replace(/\s+/g, '').toLowerCase()

/** 模型可能只给短名（电源设计）或全路径（…/电源设计），都对齐回候选里的那一个。 */
export function matchCategory(value, candidates = []) {
  const wanted = normalize(value)
  if (wanted === '') return ''
  const exact = candidates.find((candidate) => normalize(candidate) === wanted || normalize(candidate.split('/').pop()) === wanted)
  if (exact !== undefined) return exact
  const loose = candidates.find((candidate) => {
    const name = normalize(candidate.split('/').pop())
    return name !== '' && (normalize(candidate).includes(wanted) || wanted.includes(name))
  })
  return loose ?? ''
}

/**
 * 解析模型回答。
 * @returns {{ title, category, categoryIsNew, tags, summary } | null} 解析不出来返回 null，调用方好回退。
 */
export function parseSuggest(text, candidates = []) {
  const raw = String(text ?? '').trim()
  if (raw === '') return null
  const match = raw.match(/\{[\s\S]*\}/)
  if (match === null) return null
  let data
  try {
    data = JSON.parse(match[0])
  } catch {
    return null
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return null

  const title = typeof data.title === 'string' ? data.title.trim().slice(0, 40) : ''
  const summary = typeof data.summary === 'string' ? data.summary.trim().slice(0, 80) : ''
  const tags = Array.isArray(data.tags)
    ? data.tags.filter((tag) => typeof tag === 'string').map((tag) => tag.trim()).filter((tag) => tag !== '').slice(0, 4)
    : []

  // 模型只能「提议」新分类：它给的名字若不在候选里，就把它当新分类，
  // 由界面上标出来、由人去点「写进库」——建目录这件事不问过人就不做。
  const proposed = typeof data.category === 'string' ? data.category.trim() : ''
  const aligned = matchCategory(proposed, candidates)
  const bareName = proposed.split('/').filter((part) => part !== '').pop() ?? ''
  const category = aligned !== '' ? aligned : bareName
  const categoryIsNew = category !== '' && aligned === ''

  if (title === '' && category === '' && tags.length === 0 && summary === '') return null
  return { title, category, categoryIsNew, tags, summary }
}
