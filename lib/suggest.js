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
    '{"title":"不超过 20 字的笔记标题","category":"必须从候选里挑一个，原样返回","tags":["2-4 个中文标签"],"summary":"一句话总结，不超过 40 字"}',
    '',
    `候选分类（只能选这些）：${candidates.join(' / ')}`,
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
 * @returns {{ title, category, tags, summary } | null} 解析不出来返回 null，调用方好回退。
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
  const category = matchCategory(typeof data.category === 'string' ? data.category : '', candidates)

  if (title === '' && category === '' && tags.length === 0 && summary === '') return null
  return { title, category, tags, summary }
}
