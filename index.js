/**
 * TreeTalk（树语）Host 半。
 *
 * M2：监听会话事件，把每个正常完成的回合落成一个节点，写完立刻原子落盘。
 * M3：只读 HTTP 路由，供浏览器里的树面板取数据。
 * M4：会话一出现就把历史回填成树 —— 「打开就能看到」。
 * 纯逻辑在 lib/tree.js，落盘在 lib/store.js，路由在 lib/api.js。
 */

import { commitTurn, humanTextOf, nodesFromEvents, summaryOf, textOfMessage, turnsFromEvents, repairGoalTitles } from './lib/tree.js'
import { readTree, writeTree, listDocs } from './lib/store.js'
import { openDomainStore, importMissing } from './lib/domain-store.js'
import { ensureContextFp } from './lib/stale.js'
import { buildSuggestPrompt, parseSuggest } from './lib/suggest.js'
import { makeApiHandler, API_PREFIX, publish } from './lib/api.js'

/** 硬依赖：路由要 webServer，回填要 sessions。 */
export const inject = ['webServer', 'sessions']

export function apply(ctx) {
  /** sessionId → 串行写队列，保证同一会话不会被并发写乱 */
  const queues = new Map()
  /** sessionId → Promise<doc>，首次用到时才读盘 */
  const docs = new Map()
  /** sessionId → 当前回合的 user 消息（等 turn/end 再提交） */
  const pending = new Map()

  const docFor = (sessionId) => {
    if (!docs.has(sessionId)) docs.set(sessionId, readTree(sessionId))
    return docs.get(sessionId)
  }

  /**
   * 写盘的唯一出口：先给没指纹的节点补一次基线，再原子落盘。
   * 「答案是对着旧上游写的」这个判断全靠这一步记下的指纹。
   */
  const persist = async (sessionId, doc) => {
    const next = ensureContextFp(doc)
    docs.set(sessionId, Promise.resolve(next))
    await writeTree(next)
    // 官方存储镜像（双写）：读仍以 JSON 为准，这里只是把数据同时放一份进 domain
    if (domainStore !== null) {
      domainStore.write(next).catch((error) => {
        ctx.logger?.warn?.(`tree-talk: domain 双写失败：${error?.message ?? error}`)
      })
    }
    // 写完立刻推给所有开着的窗口，不用等前端下一次轮询
    publish(sessionId, next)
    return next
  }

  /** 官方 storageDomain 镜像。打不开就纯走 JSON，不影响功能。 */
  let domainStore = null
  ctx.inject(['storageDomain'], (injected) => {
    const storageDomain = injected.get('storageDomain')
    let disposed = false
    let opened = null
    openDomainStore(storageDomain).then(async (store) => {
      if (store === null) return
      if (disposed) {
        await store.close()
        return
      }
      opened = store
      domainStore = store
      // 把磁盘上已有的树回灌进去：只补缺，不覆盖
      const imported = await importMissing(store, await listDocs())
      ctx.logger?.info?.(`[tree-talk] storage domain 已开（回灌 ${imported} 份），开始双写`)
    }).catch((error) => {
      ctx.logger?.warn?.(`[tree-talk] storage domain 打不开，继续只用 JSON：${error?.message ?? error}`)
    })
    return () => {
      disposed = true
      if (domainStore === opened) domainStore = null
      if (opened !== null) opened.close().catch(() => {})
    }
  })

  const enqueue = (sessionId, task) => {
    const previous = queues.get(sessionId) ?? Promise.resolve()
    const next = previous.then(task).catch((error) => {
      ctx.logger?.warn?.(`tree-talk: 保存 ${sessionId} 失败：${error?.message ?? error}`)
    })
    queues.set(sessionId, next)
  }

  /**
   * 把一个已经在跑的会话补成树。
   * 三件事：空树建全量、旧版本的不完整树重建一次、以及「补漏」——
   * 插件在回合中途被重载时那一回合的 turn/end 会丢，靠会话日志补回来。
   */
  const backfill = (session) => {
    const events = session?.snapshotEvents?.() ?? []
    if (!Array.isArray(events) || events.length === 0) return
    const turns = turnsFromEvents(events)
    if (turns.length === 0) return
    return docFor(session.id).then(async (doc) => {
      // 先修历史标题（早期把 <goal_round> 标签当成了提问）
      const repaired = repairGoalTitles(doc, events)
      if (repaired !== doc) {
        await persist(session.id, repaired)
        doc = repaired
      }
      if (doc.nodes.length > 0) {
        const pristine = doc.nodes.every((node) => node.status === 'seed' && node.flag === 'normal' && node.kind === 'main')
        const complete = doc.nodes.every((node) => typeof node.summary === 'string' && node.summary !== '')
        if (!complete && pristine) {
          const { tree } = nodesFromEvents(events)
          if (tree.nodes.length === 0) return
          await persist(session.id, { ...doc, ...tree })
          refineMissing(session, 2)
          return
        }
      }

      const known = new Set(doc.nodes.map((node) => node.turn))
      const missing = turns.filter((info) => !known.has(info.turn))
      if (missing.length === 0) return

      let tree = { nodes: [...doc.nodes], trunkCursor: doc.trunkCursor, focus: doc.focus }
      for (const info of missing) {
        tree = commitTurn(tree, {
          id: `t${info.turn}`,
          turn: info.turn,
          userSeq: info.userSeq,
          assistantSeq: info.assistantSeq,
          text: info.text,
          summary: summaryOf(info.answer),
          createdAt: info.createdAt,
          durationMs: info.durationMs,
          tools: info.tools,
        })
      }
      await persist(session.id, { ...doc, ...tree })
      refineMissing(session, 2)
    })
  }

  // 插件挂载时，当前已经在内存里的会话先补一遍（比如正在用的这个）
  try {
    for (const session of ctx.sessions?.list?.() ?? []) {
      enqueue(session.id, () => backfill(session))
    }
  } catch {
    // 拿不到会话列表就等 session/created
  }

  // 新打开 / 恢复的会话一出现就回填，不等用户点开面板
  ctx.on('session/created', (session) => {
    enqueue(session.id, () => backfill(session))
  })

  /**
   * 给下一问挂旁支（anchorId），或取消（null）。
   * 写盘后再返回，保证客户端下一次轮询能看到横幅。
   */
  const setSide = (sessionId, anchorId) => new Promise((resolve, reject) => {
    enqueue(sessionId, async () => {
      try {
        const doc = await docFor(sessionId)
        if (anchorId !== null && !doc.nodes.some((node) => node.id === anchorId)) {
          resolve(null)
          return
        }
        const merged = { ...doc, pendingSide: anchorId === null ? null : { anchorId, since: Date.now() } }
        const saved = await persist(sessionId, merged)
        resolve(saved)
      } catch (error) {
        reject(error)
      }
    })
  })

  /** 正在被模型总结的节点，避免同一个节点并发烧两次 */
  const refining = new Set()
  /** llm 服务要等它挂载，别在 apply 时刻硬取 */
  let llmRef = null
  ctx.inject(['llm'], (injected) => {
    llmRef = injected.get('llm')
    return () => { llmRef = null }
  })

  /**
   * 「思考层」用的模型：走官方 agentDefaultModel 的默认选择，
   * 拿不到才退回会话当前所用模型。这样树页的总结不依赖某次对话选了什么。
   */
  let defaultModel = null
  ctx.inject(['agentDefaultModel'], (injected) => {
    const svc = injected.get('agentDefaultModel')
    defaultModel = () => {
      try {
        return svc?.currentSelection?.() ?? null
      } catch {
        return null
      }
    }
    return () => { defaultModel = null }
  })

  const resolveRoute = (session) => {
    const preferred = typeof defaultModel === 'function' ? defaultModel() : null
    if (preferred !== null && typeof preferred?.provider === 'string' && typeof preferred?.model === 'string') return preferred
    const config = session?.requestHeader?.()?.config
    if (config !== null && config !== undefined && typeof config.provider === 'string') return config
    return null
  }

  const cleanSummary = (text) => {
    const first = String(text ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== '')[0] ?? ''
    const bare = first.replace(/^["'“”「」\s]+/, '').replace(/["'“”「」\s]+$/, '').replace(/^[：:、,，。]\s*/, '')
    return bare.length > 24 ? `${bare.slice(0, 24)}…` : bare
  }

  /** 用当前会话的模型把这轮问答压成一句短结论；失败要说清原因，方便排查。 */
  const summarize = async (session, question, answer) => {
    if (llmRef === null || typeof llmRef.stream !== 'function') return { summary: '', error: 'no-llm' }
    const route = resolveRoute(session)
    if (route === null) return { summary: '', error: 'no-route' }
    const prompt = [
      '把这轮问答压成一句不超过 18 个汉字的中文结论，只输出结论本身。',
      '不要引号、不要“回答/结论：”前缀、不要句号开头。',
      '',
      `问：${question}`,
      `答：${String(answer ?? '').slice(0, 1500)}`,
    ].join('\n')
    let out = ''
    try {
      for await (const chunk of llmRef.stream({
        provider: route.provider,
        model: route.model,
        maxTokens: 512,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
      })) {
        if (chunk?.type === 'text-delta') out += chunk.text
        else if (chunk?.type === 'finish') break
      }
    } catch (error) {
      return { summary: '', error: `llm-failed:${String(error?.message ?? error).slice(0, 80)}` }
    }
    const summary = cleanSummary(out)
    return { summary, error: summary === '' ? `empty-output(${out.length})` : '' }
  }

  /**
   * 让模型给导出提元信息（标题/分类/标签/一句话）。
   * 失败只返回 error，界面回退到默认值 —— 提建议不该挡住导出。
   */
  const suggestMeta = async (session, nodes, candidates) => {
    if (llmRef === null || typeof llmRef.stream !== 'function') return { error: 'no-llm' }
    const route = resolveRoute(session)
    if (route === null) return { error: 'no-route' }
    const prompt = buildSuggestPrompt({ nodes, candidates })
    let out = ''
    try {
      for await (const chunk of llmRef.stream({
        provider: route.provider,
        model: route.model,
        // 推理型模型的思考也算 token，给窄了会一个正文字都吐不出来
        maxTokens: 1024,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
      })) {
        if (chunk?.type === 'text-delta') out += chunk.text
        else if (chunk?.type === 'finish') break
      }
    } catch (error) {
      return { error: `llm-failed:${String(error?.message ?? error).slice(0, 80)}` }
    }
    if (out.trim() === '') return { error: 'empty-output' }
    const parsed = parseSuggest(out, candidates)
    if (parsed === null) return { error: `unparsable(${out.slice(0, 80)})` }
    return parsed
  }

  /**
   * 画布原生生成：从选中的那一支（含它引用进来的支线）向模型问一次，
   * 答案作为「画布节点」挂上去。它不是会话里的一回合，所以没有 turn，
   * 但带完整 answer，详情面板照样能看。
   */
  const fanout = async (session, input) => {
    if (llmRef === null || typeof llmRef.stream !== 'function') return { error: 'no-llm' }
    const route = resolveRoute(session)
    if (route === null) return { error: 'no-route' }
    const question = String(input?.question ?? '').trim()
    if (question === '') return { error: 'empty-question' }
    const contextText = String(input?.contextText ?? '')

    let answer = ''
    try {
      for await (const chunk of llmRef.stream({
        provider: route.provider,
        model: route.model,
        // why 层要写「依据 / 推理链 / 不确定处」三段，1024 会被截在半句
        maxTokens: 2048,
        messages: [{ role: 'user', content: [{ type: 'text', text: `${contextText}\n\n请回答：${question}` }] }],
      })) {
        if (chunk?.type === 'text-delta') answer += chunk.text
        else if (chunk?.type === 'finish') break
      }
    } catch (error) {
      return { error: `llm-failed:${String(error?.message ?? error).slice(0, 80)}` }
    }
    if (answer.trim() === '') return { error: 'empty-output' }
    return { answer: answer.trim(), question }
  }

  const refineNode = (session, nodeId, question, answer) => {
    const key = `${session.id}:${nodeId}`
    if (refining.has(key)) return
    refining.add(key)
    const finish = (result) => enqueue(session.id, async () => {
      const doc = await docFor(session.id)
      const nodes = doc.nodes.map((node) => (node.id === nodeId
        ? { ...node, aiSummary: result.summary, aiError: result.error, aiTried: true }
        : node))
      const merged = { ...doc, nodes }
      await persist(session.id, merged)
    })
    summarize(session, question, answer)
      .then((result) => finish(result), (error) => finish({ summary: '', error: String(error?.message ?? error).slice(0, 80) }))
      .catch(() => {})
      .finally(() => refining.delete(key))
  }

  /** 补一批还没总结过的节点（每轮最多 limit 个，别一口气烧完）。 */
  const refineMissing = (session, limit = 2) => {
    const events = session?.snapshotEvents?.() ?? []
    const answerFor = (seq) => {
      const event = events.find((item) => item.seq === seq)
      return event === undefined ? '' : textOfMessage(event.data?.message)
    }
    const needsWork = (node) => node.aiTried !== true
      // 旧版本只写了 aiTried、没写原因也没结果：重试一次把原因记下来
      || (node.aiSummary === '' && node.aiError === undefined)
    docFor(session.id).then((doc) => {
      for (const node of doc.nodes.filter(needsWork).slice(0, limit)) {
        refineNode(session, node.id, node.title, answerFor(node.assistantSeq))
      }
    }).catch(() => {})
  }

  // 挂载后先给内存里的会话补一轮总结
  try {
    for (const session of ctx.sessions?.list?.() ?? []) refineMissing(session, 2)
  } catch {
    // 拿不到会话列表就算了
  }

  ctx.on('session/event', (session, event) => {    const sessionId = session.id

    if (event.type === 'user/message') {
      const text = humanTextOf(event.data)
      const existing = pending.get(sessionId)
      if (existing === undefined) {
        pending.set(sessionId, { userSeq: event.seq, text, startedAt: event.time ?? Date.now(), tools: 0 })
      } else if (existing.text === '' && text !== '') {
        existing.userSeq = event.seq
        existing.text = text
      }
      return
    }

    const current = pending.get(sessionId)

    // 这一回合调了几次工具：用来标「哪一步最贵」
    if (event.type === 'tool/call') {
      if (current !== undefined) current.tools = (current.tools ?? 0) + 1
      return
    }

    if (event.type === 'assistant/message') {
      if (current === undefined) return
      current.assistantSeq = event.seq
      current.turn ??= event.data?.turn
      current.answer = textOfMessage(event.data?.message)
      return
    }

    if (event.type !== 'turn/end') return

    const completed = event.data?.reason?.kind === 'completed'
    const turn = event.data?.turn ?? current?.turn
    pending.delete(sessionId)
    if (!completed || turn === undefined) return

    // 插件在回合中途被重载时内存里的 pending 已经没了；
    // 这时从会话日志把这个回合捞回来，别让那一回合从树里消失。
    let info = current
    if (info === undefined || info.assistantSeq === undefined || info.text === '') {
      const events = session?.snapshotEvents?.() ?? []
      info = turnsFromEvents(events).filter((item) => item.turn === turn).pop() ?? info
    }
    if (info === undefined || info.assistantSeq === undefined || info.text === '') return

    enqueue(sessionId, async () => {
      const doc = await docFor(sessionId)
      // 已经记过（比如补漏先跑过）就别重复插
      if (doc.nodes.some((node) => node.turn === turn)) return
      const side = doc.pendingSide ?? null
      const endedAt = info.createdAt ?? (event.time ?? Date.now())
      const tree = commitTurn(doc, {
        id: `t${turn}`,
        turn,
        kind: side === null ? 'main' : 'side',
        parentId: side === null ? undefined : side.anchorId,
        userSeq: info.userSeq,
        assistantSeq: info.assistantSeq,
        text: info.text,
        summary: summaryOf(info.answer),
        createdAt: endedAt,
        durationMs: info.durationMs ?? 0,
        tools: info.tools ?? 0,
      })
      // 旁支问完自动回主干：焦点回到主干游标，待挂状态清空
      const merged = { ...doc, ...tree, pendingSide: null, focus: tree.trunkCursor }
      await persist(sessionId, merged)
      refineNode(session, `t${turn}`, info.text, info.answer)
    })
  })

  // 浏览器只会对同源的 GET 发请求；这条路由只读，不改任何状态。
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: API_PREFIX,
    handler: makeApiHandler({
      getSession: (sessionId) => ctx.sessions?.get?.(sessionId),
      backfill,
      setSide,
      refine: (session) => refineMissing(session, 2),
      suggest: suggestMeta,
      fanout,
      // 浏览器那边改了树，把 Host 的内存缓存同步过去，免得下次回合提交覆盖它
      onWrote: (sessionId, doc) => { docs.set(sessionId, Promise.resolve(doc)) },
      storage: () => (domainStore === null ? 'json' : 'json+domain'),
    }),
  }))
}
