/**
 * TreeTalk（树语）Client 半：右栏一个 tab，把当前会话的思考树画成一张图。
 *
 * 布局：自左向右的树根式铺排（父节点在左，子节点在右，曲线连枝），
 * 数据来自 Host 的只读路由 /tree-talk/api/session/<id>。
 */
window.__ModuleLoader__.load({
  id: 'dsh-tree-talk',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } = React

    const API_ROOT = '/tree-talk/api'
    const API = `${API_ROOT}/session/`
    const TAB_KIND = 'tree-talk'
    const TAB_ID = 'dsh-tree-talk'

    const NODE_W = 228
    const NODE_H = 50
    const GAP_X = 30
    const GAP_Y = 34

    /** 宿主官方的 typed RPC（ctx.connection）。拿不到就说明这台机器没接上，功能降级但界面不崩。 */
    let rpcRef = null

    const styles = {
      wrap: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, fontSize: 12.5, lineHeight: 1.5 },
      head: {
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '8px 10px 6px',
        flex: '0 0 auto',
      },
      title: { fontWeight: 600, letterSpacing: 0.2, flex: '0 0 auto' },
      /** 标题行：名字与统计各占一行，别和按钮抢同一行 */
      count: { opacity: 0.55, fontSize: 11.5, flex: '1 1 auto', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
      /** 工具条：图标化，窄面板下自动换行，不再把文字挤成半个 */
      toolbar: {
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        flexWrap: 'wrap',
        padding: '0 8px 6px',
        flex: '0 0 auto',
      },
      iconBtn: {
        background: 'none',
        border: 'none',
        cursor: 'pointer',
        color: 'inherit',
        opacity: 0.6,
        padding: '2px 4px',
        borderRadius: 6,
        fontSize: 12,
        lineHeight: 1,
      },
      canvas: {
        flex: '1 1 auto',
        overflow: 'auto',
        padding: '8px 10px 20px 10px',
        minHeight: 0,
        backgroundImage: 'radial-gradient(circle, rgba(127,127,127,.22) 1px, transparent 1px)',
        backgroundSize: '16px 16px',
      },
      sideBar: {
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        margin: '0 10px 6px',
        padding: '5px 8px',
        borderRadius: 8,
        background: 'var(--tt-warn-soft, rgba(217,164,65,.14))',
        border: '1px solid var(--dsw-alias-state-warn-primary, #d9a441)',
        fontSize: 11.5,
      },
      sideText: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      sideCancel: {
        flex: '0 0 auto',
        background: 'none',
        border: 'none',
        color: 'inherit',
        opacity: 0.7,
        cursor: 'pointer',
        fontSize: 11.5,
        padding: 0,
      },
      armBtn: {
        flex: '0 0 auto',
        background: 'var(--tt-warn-soft, rgba(217,164,65,.14))',
        border: '1px solid var(--dsw-alias-state-warn-primary, #d9a441)',
        color: 'inherit',
        borderRadius: 8,
        padding: '3px 8px',
        fontSize: 11.5,
        cursor: 'pointer',
      },
      continueBtn: {
        flex: '0 0 auto',
        background: 'transparent',
        border: '1px solid var(--dsw-alias-border-l2, #c9c9d2)',
        color: 'inherit',
        borderRadius: 8,
        padding: '3px 8px',
        fontSize: 11.5,
        cursor: 'pointer',
      },
      notice: {
        margin: '0 10px 6px',
        padding: '4px 8px',
        borderRadius: 8,
        background: 'var(--dsw-alias-bg-layer-2, #f4f4f7)',
        fontSize: 11.5,
        opacity: 0.85,
      },
      preview: {
        marginTop: 6,
        padding: '6px 8px',
        border: '1px solid var(--dsw-alias-border-l1, #e3e3ea)',
        borderRadius: 8,
        background: 'var(--dsw-alias-bg-layer-2, #f7f7fa)',
      },
      previewHead: { fontSize: 11, opacity: 0.6, marginBottom: 4 },
      previewBody: {
        margin: 0,
        fontSize: 11,
        lineHeight: 1.5,
        whiteSpace: 'pre-wrap',
        maxHeight: 160,
        overflow: 'auto',
        fontFamily: 'inherit',
      },
      exportPanel: {
        margin: '0 10px 8px',
        padding: '8px 10px',
        border: '1px solid var(--dsw-alias-border-l2, #c9c9d2)',
        borderRadius: 10,
        background: 'var(--dsw-alias-bg-layer-1, #fff)',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      },
      exportInput: {
        flex: '1 1 120px',
        minWidth: 0,
        border: '1px solid var(--dsw-alias-border-l1, #e3e3ea)',
        borderRadius: 6,
        background: 'transparent',
        color: 'inherit',
        font: 'inherit',
        fontSize: 11.5,
        padding: '3px 6px',
      },
      inner: { position: 'relative' },
      edge: {
        fill: 'none',
        stroke: 'var(--dsw-alias-border-l2, #c9c9d2)',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        opacity: 0.9,
      },
      edgeSide: { stroke: 'var(--dsw-alias-state-warn-primary, #d9a441)', strokeWidth: 1.6, strokeDasharray: '4 4', opacity: 0.9 },
      /** 虚线连线 = 只引用一句，不进入完整上下文。 */
      edgeQuote: { strokeDasharray: '2 5', strokeWidth: 1.2, opacity: 0.55 },
      /** 引用另一支：蓝色点线，横跨画布，表示这段内容也进上下文。 */
      edgeRef: {
        stroke: 'var(--dsw-alias-brand-primary, #4d6bfe)',
        strokeWidth: 1.4,
        strokeDasharray: '1 6',
        strokeLinecap: 'round',
        opacity: 0.75,
      },
      /** 上下文已经变了：右上角一个小橙点，不打扰但看得见。 */
      staleDot: {
        position: 'absolute',
        top: 5,
        right: 5,
        width: 6,
        height: 6,
        borderRadius: '50%',
        background: 'var(--dsw-alias-state-warn-primary, #d9a441)',
      },
      nodePicked: { boxShadow: '0 0 0 2px var(--dsw-alias-brand-primary, #4d6bfe)' },
      /** 搜索时没命中的泡泡暗下去，但不隐藏（布局不跳）。 */
      nodeDim: { opacity: 0.18 },
      searchRow: { display: 'flex', alignItems: 'center', gap: 6, margin: '0 10px 6px' },
      searchInput: {
        flex: '1 1 auto',
        minWidth: 0,
        border: '1px solid var(--dsw-alias-border-l1, #e3e3ea)',
        borderRadius: 8,
        background: 'transparent',
        color: 'inherit',
        font: 'inherit',
        fontSize: 12,
        padding: '3px 8px',
      },
      searchCount: { fontSize: 11, opacity: 0.6, flex: 'none' },
      costRow: {
        display: 'flex',
        alignItems: 'baseline',
        gap: 8,
        padding: '1px 0',
      },
      costLink: {
        flex: '1 1 auto',
        minWidth: 0,
        textAlign: 'left',
        background: 'none',
        border: 'none',
        padding: 0,
        color: 'inherit',
        font: 'inherit',
        fontSize: 11.5,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      },
      costMeta: { flex: 'none', opacity: 0.55, fontSize: 11, whiteSpace: 'nowrap' },
      readonlyBar: {
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        margin: '0 10px 6px',
        padding: '3px 8px',
        borderRadius: 8,
        background: 'var(--dsw-alias-bg-layer-2, #f4f4f7)',
        fontSize: 11.5,
        opacity: 0.9,
      },
      /** 工具条里把缩放推到右边 */
      toolbarGap: { flex: '1 1 auto', minWidth: 4 },
      sessionPicker: {
        flex: '0 1 140px',
        minWidth: 0,
        border: '1px solid var(--dsw-alias-border-l1, #e3e3ea)',
        borderRadius: 6,
        background: 'transparent',
        color: 'inherit',
        font: 'inherit',
        fontSize: 11,
        padding: '1px 2px',
      },
      /** 分组框：半透明底 + 虚线边，压在所有泡泡下面。 */
      group: {
        position: 'absolute',
        borderRadius: 12,
        border: '1px dashed var(--dsw-alias-border-l2, #c9c9d2)',
        background: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,.05))',
        boxSizing: 'border-box',
        zIndex: 0,
      },
      groupHead: {
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        padding: '3px 6px',
        cursor: 'grab',
        borderBottom: '1px dashed var(--dsw-alias-border-l1, #e3e3ea)',
      },
      groupTitle: {
        flex: '1 1 auto',
        minWidth: 0,
        border: 'none',
        outline: 'none',
        background: 'transparent',
        color: 'inherit',
        font: 'inherit',
        fontSize: 11.5,
        fontWeight: 600,
        padding: 0,
      },
      /** 便签：淡黄底，头部是拖拽把手。 */
      note: {
        position: 'absolute',
        display: 'flex',
        flexDirection: 'column',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-state-warn-primary, #d9a441)',
        background: 'color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d9a441) 10%, var(--dsw-alias-bg-layer-1, #fff))',
        boxSizing: 'border-box',
        zIndex: 1,
        overflow: 'hidden',
      },
      noteHead: {
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        padding: '2px 4px 0 6px',
        cursor: 'grab',
        flex: '0 0 auto',
      },
      noteGrip: { flex: '1 1 auto', opacity: 0.35, fontSize: 9, letterSpacing: 1 },
      noteBody: {
        flex: '1 1 auto',
        minHeight: 0,
        resize: 'none',
        border: 'none',
        outline: 'none',
        background: 'transparent',
        color: 'inherit',
        font: 'inherit',
        fontSize: 11.5,
        lineHeight: 1.5,
        padding: '0 8px 6px',
      },
      staleNote: {
        fontSize: 11,
        color: 'var(--dsw-alias-state-warn-primary, #b8860b)',
        margin: '2px 0 4px',
      },
      /** 这棵树最贵的一步：琥珀色描边 + 右上角沙漏。 */
      nodeCostly: {
        borderColor: 'var(--dsw-alias-state-warn-primary, #d9a441)',
        boxShadow: '0 0 0 1px var(--dsw-alias-state-warn-primary, #d9a441)',
      },
      costBadge: {
        position: 'absolute',
        top: 4,
        left: 5,
        fontSize: 9,
        lineHeight: 1,
        opacity: 0.75,
      },
      /** 人标的可信度：右下角一个小记号 */
      verdictBadge: {
        position: 'absolute',
        bottom: 2,
        right: 5,
        fontSize: 9,
        lineHeight: 1,
        opacity: 0.85,
      },
      node: {
        position: 'absolute',
        zIndex: 2,
        display: 'flex',
        alignItems: 'center',
        gap: 7,
        width: NODE_W,
        height: NODE_H,
        padding: '0 9px 0 8px',
        borderRadius: 10,
        boxSizing: 'border-box',
        cursor: 'pointer',
        background: 'var(--dsw-alias-bg-layer-1, #ffffff)',
        border: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.25))',
        boxShadow: '0 1px 2px rgba(0,0,0,.05)',
        transition: 'border-color .12s ease, background .12s ease, box-shadow .12s ease',
      },
      nodeActive: {
        borderColor: 'var(--dsw-alias-brand-primary, #7c8cf8)',
        background: 'var(--dsw-alias-bg-layer-2, rgba(124,140,248,.14))',
      },
      nodeSide: {
        borderColor: 'var(--dsw-alias-state-warn-primary, #d9a441)',
        borderStyle: 'solid',
        background: 'var(--tt-warn-soft, rgba(217,164,65,.12))',
        boxShadow: 'inset 3px 0 0 var(--dsw-alias-state-warn-primary, #d9a441)',
      },
      nodeHover: {
        borderColor: 'var(--dsw-alias-brand-primary, #7c8cf8)',
        background: 'var(--dsw-alias-bg-layer-2, rgba(124,140,248,.12))',
      },
      emoji: { flex: '0 0 auto', fontSize: 13, lineHeight: 1 },
      label: {
        flex: '1 1 auto',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontSize: 12.5,
        opacity: 0.92,
      },
      lines: {
        flex: '1 1 auto',
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
        overflow: 'hidden',
      },
      question: {
        fontSize: 11,
        lineHeight: 1.3,
        opacity: 0.55,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      answer: {
        fontSize: 12.5,
        lineHeight: 1.3,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      toggle: {
        flex: '0 0 auto',
        fontSize: 11,
        opacity: 0.55,
        width: 14,
        textAlign: 'center',
        borderRadius: 7,
      },
      detail: {
        flex: '0 0 auto',
        maxHeight: '42%',
        overflowY: 'auto',
        borderTop: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.22))',
        padding: '8px 10px',
      },
      qLabel: { fontSize: 11, opacity: 0.5, marginTop: 6 },
      qText: {
        marginTop: 2,
        padding: '6px 8px',
        borderRadius: 8,
        background: 'var(--dsw-alias-bg-layer-1, rgba(127,127,127,.09))',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        maxHeight: 150,
        overflowY: 'auto',
      },
      muted: { opacity: 0.55, padding: 10 },
      err: {
        color: 'var(--dsw-alias-state-error-primary, #c0392b)',
        padding: '8px 10px',
        fontSize: 11,
        lineHeight: 1.5,
        display: 'flex',
        alignItems: 'flex-start',
        gap: 8,
        whiteSpace: 'pre-wrap',
      },
      errText: { flex: '1 1 auto', minWidth: 0, wordBreak: 'break-word' },
      retry: {
        flex: 'none',
        background: 'transparent',
        border: '1px solid currentColor',
        borderRadius: 6,
        color: 'inherit',
        cursor: 'pointer',
        fontSize: 11,
        padding: '1px 7px',
        opacity: 0.85,
      },
    }

    /** 一行错误 + 重试：出错时不清空已有的树，只把它顶在上面，避免「一直显示 404」卡死。 */
    const errorRow = (message, onRetry) => h(
      'div',
      { style: styles.err },
      h('span', { style: styles.errText }, message),
      h('button', { style: styles.retry, onClick: onRetry, type: 'button' }, '重试'),
    )

    const EMOJI = { root: '🌱', main: '🌿', side: '🍃', followUp: '🔎' }
    const emojiOf = (node) => {
      if (node.parentId === null || node.parentId === undefined) return EMOJI.root
      if (node.kind === 'side') return EMOJI.side
      if (node.kind === 'follow-up') return EMOJI.followUp
      return EMOJI.main
    }

    /** 泡泡上只留最干练的一小截，全量留给悬停卡片。 */
    const shortOf = (text, limit = 14) => {
      const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
      if (clean === '') return '（空）'
      return clean.length > limit ? `${clean.slice(0, limit)}…` : clean
    }

    /** 连线的三种状态：实线=完整上游、虚线=只引用一句、断开=不进入上下文。 */
    const EDGE_SOLID = 'solid'
    const EDGE_DASHED = 'dashed'
    const EDGE_CUT = 'cut'
    const QUOTE_CHARS = 40

    const edgeKeyOf = (parentId, childId) => `${parentId}->${childId}`

    const edgeKindsFor = (doc, draft) => ({ ...(doc?.edgeKinds ?? {}), ...(draft ?? {}) })

    const kindOfEdge = (table, parentId, childId) => {
      const value = table === null || table === undefined ? undefined : table[edgeKeyOf(parentId, childId)]
      return value === EDGE_DASHED || value === EDGE_CUT ? value : EDGE_SOLID
    }

    /**
     * 「连线即上下文」的核心：从目标节点往上走，按每条线的状态组装上下文。
     * 实线 → 上游整段问答；虚线 → 只留一句引用；断开 → 到此为止，上面都不进来。
     * 语义内核，单独导出给测试验。
     */
    function composeContext(doc, nodeId, draft) {
      const nodes = Array.isArray(doc?.nodes) ? doc.nodes : []
      const byId = new Map(nodes.map((item) => [item.id, item]))
      const start = byId.get(nodeId)
      if (start === undefined) return { path: [], text: '', solid: 0, dashed: 0, cut: 0, refs: 0, chars: 0 }

      const table = edgeKindsFor(doc, draft)
      const chain = [{ node: start, mode: 'self' }]
      let cursor = start
      let cut = 0
      const guard = new Set([start.id])
      while (cursor?.parentId !== null && cursor?.parentId !== undefined && !guard.has(cursor.parentId)) {
        const parent = byId.get(cursor.parentId)
        if (parent === undefined) break
        const mode = kindOfEdge(table, parent.id, cursor.id)
        if (mode === EDGE_CUT) {
          cut += 1
          break
        }
        chain.unshift({ node: parent, mode })
        guard.add(parent.id)
        cursor = parent
      }

      const lines = []
      let solid = 0
      let dashed = 0
      let refs = 0
      const path = []
      for (const step of chain) {
        const body = step.node.aiSummary || step.node.summary || ''
        path.push(step.node)
        if (step.mode === EDGE_DASHED) {
          dashed += 1
          const quote = body.length > QUOTE_CHARS ? `${body.slice(0, QUOTE_CHARS)}…` : body
          lines.push(`${lines.length + 1}. 引用《${step.node.title}》：${quote}`)
        } else {
          solid += 1
          lines.push(`${lines.length + 1}. 问：${step.node.title}\n   答：${body}`)
        }
      }

      // 被「引用」的其它支线：连同它自己的上游一起进来，用 ⇢ 标出来，
      // 让模型知道这段不是这条主线的祖先，而是旁边那一支。
      for (const refId of Array.isArray(start.extraParents) ? start.extraParents : []) {
        if (guard.has(refId)) continue
        const line = []
        let node = byId.get(refId)
        let hops = 0
        while (node !== undefined && !guard.has(node.id) && hops < 200) {
          hops += 1
          line.unshift(node)
          guard.add(node.id)
          const parentId = node.parentId
          if (parentId === null || parentId === undefined) break
          if (kindOfEdge(table, parentId, node.id) === EDGE_CUT) break
          node = byId.get(parentId)
        }
        for (const item of line) {
          const body = item.aiSummary || item.summary || ''
          refs += 1
          path.push(item)
          lines.push(`${lines.length + 1}. ⇢ 引用另一支《${item.title}》\n   答：${body}`)
        }
      }

      const text = [
        '接着下面这条思考路径继续往下，别复述已经说过的内容：',
        '',
        ...lines,
        '',
        '请给出这一步的推进。',
      ].join('\n')

      return { path, text, solid, dashed, cut, refs, chars: text.length }
    }

    /**
     * 画布要装得下便签和分组框 —— 它们可以被拖到树范围之外，
     * 只按树的尺寸算宽高，远处那张便签就点不到了。
     */
    function canvasExtent(graph, notes, groups) {
      let width = graph.width
      let height = graph.height
      for (const item of [...(notes ?? []), ...(groups ?? [])]) {
        const x = Number(item?.x)
        const y = Number(item?.y)
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue
        const w = Number.isFinite(item?.w) ? item.w : NODE_W
        const h = Number.isFinite(item?.h) ? item.h : NODE_H
        width = Math.max(width, x + w + 16)
        height = Math.max(height, y + h + 16)
      }
      return { width, height }
    }

    /** 「问这一支」真正发出去的正文：这一支的上下文 + 你这句话。 */
    const buildAskPrompt = (contextText, question) => `${contextText}\n\n我的问题：${question}`

    /**
     * 整棵树的成本概览：多少回合、花了多久、调了多少次工具、最贵的是哪几步。
     * 只有带元信息的节点参与统计（老节点没有数据，不能算成 0 拉低平均）。
     */
    function summarizeCost(nodes, topN = 3) {
      const list = (Array.isArray(nodes) ? nodes : []).filter((node) => node.hidden !== true)
      const withMeta = list.filter((node) => (Number.isFinite(node.durationMs) && node.durationMs > 0)
        || (Number.isFinite(node.tools) && node.tools > 0))
      const durationMs = withMeta.reduce((sum, node) => sum + (Number.isFinite(node.durationMs) ? node.durationMs : 0), 0)
      const tools = withMeta.reduce((sum, node) => sum + (Number.isFinite(node.tools) ? node.tools : 0), 0)
      const top = [...withMeta]
        .sort((left, right) => (right.durationMs ?? 0) - (left.durationMs ?? 0))
        .slice(0, topN)
        .map((node) => ({
          id: node.id,
          title: node.aiSummary || node.summary || node.title || '',
          durationMs: node.durationMs ?? 0,
          tools: node.tools ?? 0,
        }))
      return {
        total: list.length,
        measured: withMeta.length,
        durationMs,
        tools,
        averageMs: withMeta.length === 0 ? 0 : Math.round(durationMs / withMeta.length),
        top,
      }
    }

    /** 毫秒 → 人看的短时长（0 表示不知道，就返回空串）。 */
    const formatDuration = (ms) => {
      if (!Number.isFinite(ms) || ms <= 0) return ''
      if (ms < 1000) return `${Math.round(ms)}ms`
      if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`
      const minutes = Math.floor(ms / 60000)
      return `${minutes}m${Math.round((ms % 60000) / 1000)}s`
    }

    /**
     * 这棵树里「最贵的一步」。
     * 有耗时就比耗时；全都没耗时（老节点）才退回比工具次数。
     * 两种量纲不混着比。
     */
    function pickCostliest(nodes) {
      const list = Array.isArray(nodes) ? nodes : []
      const withDuration = list.filter((node) => Number.isFinite(node.durationMs) && node.durationMs > 0)
      if (withDuration.length > 0) {
        return withDuration.reduce((best, node) => (node.durationMs > best.durationMs ? node : best), withDuration[0])
      }
      const withTools = list.filter((node) => Number.isFinite(node.tools) && node.tools > 0)
      if (withTools.length === 0) return null
      return withTools.reduce((best, node) => (node.tools > best.tools ? node : best), withTools[0])
    }

    /**
     * 搜索：标题、本地摘要、AI 摘要，任一处命中就算。
     * 空查询等于「全命中」，这样界面不用为两种状态写两套逻辑。
     */
    function matchNodes(nodes, query) {
      const list = Array.isArray(nodes) ? nodes : []
      const needle = String(query ?? '').trim().toLowerCase()
      if (needle === '') return new Set(list.map((node) => node.id))
      const out = new Set()
      for (const node of list) {
        const haystack = `${node.title ?? ''}\n${node.summary ?? ''}\n${node.aiSummary ?? ''}`.toLowerCase()
        if (haystack.includes(needle)) out.add(node.id)
      }
      return out
    }

    /**
     * 自上而下的思维导图布局：根在最上，子节点往下展开；
     * 叶子横向排开，父节点落在子节点中间。一条直链就是一根竖线，不占宽度。
     *
     * `positions` 是「视觉记忆」：用户拖过的泡泡位置优先于自动布局，
     * 记在会话树里，下次打开还在原处。
     */
    function layoutTree(doc, collapsed, positions, edgeTable) {
      const nodes = (Array.isArray(doc?.nodes) ? doc.nodes : []).filter((node) => node.hidden !== true)
      const pinned = positions !== null && typeof positions === 'object' ? positions : {}
      const byParent = new Map()
      for (const node of nodes) {
        const key = node.parentId ?? '__root__'
        if (!byParent.has(key)) byParent.set(key, [])
        byParent.get(key).push(node)
      }

      const placed = []
      let cursorX = 0
      let maxDepth = 0
      let maxX = 0
      let maxY = 0

      const visit = (node, depth) => {
        const children = collapsed.has(node.id) ? [] : byParent.get(node.id) ?? []
        let x
        if (children.length === 0) {
          x = cursorX
          cursorX += NODE_W + GAP_X
        } else {
          const xs = children.map((child) => visit(child, depth + 1))
          x = (xs[0] + xs[xs.length - 1]) / 2
        }
        maxDepth = Math.max(maxDepth, depth)
        const saved = pinned[node.id]
        const itemX = saved !== null && saved !== undefined && typeof saved.x === 'number' ? saved.x : x
        const itemY = saved !== null && saved !== undefined && typeof saved.y === 'number' ? saved.y : depth * (NODE_H + GAP_Y)
        maxX = Math.max(maxX, itemX)
        maxY = Math.max(maxY, itemY)
        placed.push({
          node,
          depth,
          x: itemX,
          y: itemY,
          childCount: children.length,
        })
        return x
      }

      for (const root of byParent.get('__root__') ?? []) visit(root, 0)

      const index = new Map(placed.map((item) => [item.node.id, item]))

      const edges = []
      for (const item of placed) {
        const parentId = item.node.parentId
        const parent = parentId === null || parentId === undefined ? undefined : index.get(parentId)
        if (parent === undefined) continue
        edges.push({
          key: `${parent.node.id}->${item.node.id}`,
          parentId: parent.node.id,
          childId: item.node.id,
          kind: kindOfEdge(edgeTable, parent.node.id, item.node.id),
          side: item.node.kind === 'side' || item.node.kind === 'follow-up',
          x1: parent.x + NODE_W / 2,
          y1: parent.y + NODE_H,
          x2: item.x + NODE_W / 2,
          y2: item.y,
        })
      }

      // 引用支线：从被引用的节点拉一条蓝点线到目标（横跨画布，不参与父子布局）
      for (const item of placed) {
        for (const refId of Array.isArray(item.node.extraParents) ? item.node.extraParents : []) {
          const from = index.get(refId)
          if (from === undefined) continue
          edges.push({
            key: `ref:${refId}->${item.node.id}`,
            ref: true,
            x1: from.x + NODE_W / 2,
            y1: from.y + NODE_H / 2,
            x2: item.x + NODE_W / 2,
            y2: item.y + NODE_H / 2,
          })
        }
      }

      return {
        placed,
        edges,
        width: Math.max(maxX + NODE_W, cursorX - GAP_X, NODE_W) + 8,
        height: Math.max(maxY + NODE_H, (maxDepth + 1) * (NODE_H + GAP_Y)) + 8,
      }
    }

    const edgePath = (edge) => {
      const dy = Math.max(12, (edge.y2 - edge.y1) / 2)
      return `M ${edge.x1} ${edge.y1} C ${edge.x1} ${edge.y1 + dy}, ${edge.x2} ${edge.y2 - dy}, ${edge.x2} ${edge.y2}`
    }

    function TreePanel(props) {
      const sessionId = props?.sessionId ?? props?.session?.id
      /** 会话列表（由 Host 的 /sessions 提供）：用来在树页里翻别的会话。 */
      const [sessions, setSessions] = useState([])
      /** 正在查看哪个会话；null = 就是当前会话。 */
      const [viewId, setViewId] = useState(null)
      const viewing = viewId !== null && viewId !== sessionId ? viewId : sessionId
      const readOnly = viewing !== sessionId

      const seeded = props?.initialDoc ?? null
      const [doc, setDoc] = useState(seeded)

      /** 会话列表：拉一次就够（树长出新节点时会重拉，见依赖） */
      useEffect(() => {
        let alive = true
        fetch(`${API_ROOT}/sessions`, { credentials: 'same-origin' })
          .then((response) => (response.ok ? response.json() : null))
          .then((data) => { if (alive && Array.isArray(data?.sessions)) setSessions(data.sessions) })
          .catch(() => {})
        return () => { alive = false }
      }, [doc?.nodes?.length, viewing])
      const [error, setError] = useState(null)
      const [collapsed, setCollapsed] = useState(() => new Set())
      const [selected, setSelected] = useState(null)
      const [turn, setTurn] = useState(null)
      const [turnError, setTurnError] = useState(null)
      const [notice, setNotice] = useState(null)
      /** 拖动中的临时坐标：松手才写盘，拖动过程不打扰后端。 */
      const [dragPos, setDragPos] = useState({})
      /** 连线状态的本地乐观副本：点了立刻变样，落盘在后台。 */
      const [edgeDraft, setEdgeDraft] = useState({})
      /** 便签与分组框的本地副本（整表替换，松手/失焦落盘）。 */
      const [canvasDraft, setCanvasDraft] = useState({})
      /** Shift 多选出来的泡泡：只用来「成组」。 */
      const [picked, setPicked] = useState(() => new Set())
      /** 搜索：命中的泡泡亮、其余暗下去；不重排，位置记忆不被打乱。 */
      const [searchOpen, setSearchOpen] = useState(false)
      const [query, setQuery] = useState('')
      const [matchCursor, setMatchCursor] = useState(0)
      /** 发送前预览：ThoughtDAG 的「先看清模型会读到什么，再发」。 */
      const [preview, setPreview] = useState(null)
      /** 「问这一支」输入框里的那句话。 */
      const [askText, setAskText] = useState('')
      const dragRef = useRef(null)
      /** 平移画布时的起点（scroll 偏移 + 指针位置）。 */
      const panRef = useRef(null)
      const [hoverId, setHoverId] = useState(null)
      const [hoverTurn, setHoverTurn] = useState(null)
      const [hoverClosing, setHoverClosing] = useState(false)
      const [cardIn, setCardIn] = useState(false)
      const [scale, setScale] = useState(1)
      const hoverTimer = useRef(null)
      const closeTimer = useRef(null)
      const hoverCache = useRef(new Map())
      const scrollRef = useRef(null)
      const lastNodeRef = useRef(null)

      const load = useCallback(async (alive) => {
        if (!viewing) return
        const url = `${API}${encodeURIComponent(viewing)}`
        try {
          const response = await fetch(url, { credentials: 'same-origin' })
          if (!response.ok) throw new Error(`HTTP ${response.status} · ${url}`)
          const json = await response.json()
          if (alive()) {
            setDoc(json)
            setError(null)
          }
        } catch (failure) {
          if (alive()) {
            const message = String(failure?.message ?? failure)
            // 404 只有一种合理解释：Host 半没挂上这条路由。把地址也带上，别只给个状态码。
            setError(
              message.includes('HTTP 404')
                ? `404 打不到 Host 路由：${url}\n插件 Host 半没加载（重启 DSH 后生效）`
                : message,
            )
          }
        }
      }, [viewing])

      useEffect(() => {
        if (seeded !== null) return undefined
        let mounted = true
        const alive = () => mounted
        load(alive)
        // 兜底轮询放慢：实时靠下面的 SSE，这条只在推送断掉时补一刀
        const timer = setInterval(() => load(alive), 15000)
        return () => {
          mounted = false
          clearInterval(timer)
        }
      }, [load, seeded])

      /** 实时：Host 一写树就推过来，别的窗口改了这边立刻同步。 */
      useEffect(() => {
        if (!viewing || typeof EventSource === 'undefined') return undefined
        const source = new EventSource(`${API_ROOT}/events?sessionId=${encodeURIComponent(viewing)}`)
        source.addEventListener('change', (event) => {
          try {
            setDoc(JSON.parse(event.data))
            setError(null)
          } catch {
            // 帧坏了就等下一次
          }
        })
        return () => { source.close() }
      }, [viewing])

      const matches = useMemo(() => matchNodes(doc?.nodes, query), [doc, query])
      const notes = canvasDraft.notes ?? doc?.notes ?? []
      const groups = canvasDraft.groups ?? doc?.groups ?? []
      const matchList = useMemo(() => (doc?.nodes ?? []).filter((node) => matches.has(node.id)), [doc, matches])
      const costliest = useMemo(() => pickCostliest(doc?.nodes), [doc])
      const cost = useMemo(() => summarizeCost(doc?.nodes), [doc])
      const [costOpen, setCostOpen] = useState(false)
      /** 跨会话搜索：在磁盘上所有树里找泡泡 */
      const [crossMode, setCrossMode] = useState(false)
      const [crossHits, setCrossHits] = useState(null)
      const runCrossSearch = useCallback(async (text) => {
        const query = String(text ?? '').trim()
        if (query === '') {
          setCrossHits(null)
          return
        }
        try {
          const response = await fetch(`${API_ROOT}/search?q=${encodeURIComponent(query)}&limit=20`, { credentials: 'same-origin' })
          const data = await response.json().catch(() => ({}))
          setCrossHits(response.ok && Array.isArray(data?.hits) ? data.hits : [])
        } catch {
          setCrossHits([])
        }
      }, [])

      const graph = useMemo(
        () => layoutTree(doc, collapsed, { ...(doc?.positions ?? {}), ...dragPos }, edgeKindsFor(doc, edgeDraft)),
        [doc, collapsed, dragPos, edgeDraft],
      )
      const extent = useMemo(() => canvasExtent(graph, notes, groups), [graph, notes, groups])

      /** 把某个泡泡滚到视口里（搜索跳转用）。 */
      const focusNode = useCallback((node) => {
        const element = scrollRef.current
        if (element === null || node === undefined) return
        const placed = graph.placed.find((item) => item.node.id === node.id)
        if (placed === undefined) return
        element.scrollTo({
          left: Math.max(0, placed.x * scale - 60),
          top: Math.max(0, placed.y * scale - 60),
          behavior: 'smooth',
        })
        setSelected(node.id)
      }, [graph.placed, scale])

      const stepMatch = useCallback((delta) => {
        if (matchList.length === 0) return
        const next = (matchCursor + delta + matchList.length) % matchList.length
        setMatchCursor(next)
        focusNode(matchList[next])
      }, [focusNode, matchCursor, matchList])

      useEffect(() => {
        if (query === '') return
        setMatchCursor(0)
        focusNode(matchList[0])
        // 只在查询变化时跳第一次，matchList 变化不重复抢视口
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [query])

      // 1:1 画布：思维导图靠滚动查看，不缩放文字
      useLayoutEffect(() => {
        setScale(1)
      }, [graph])

      useLayoutEffect(() => {
        const newest = graph.placed[graph.placed.length - 1]
        const box = scrollRef.current
        if (newest === undefined || box === null) return
        if (lastNodeRef.current === newest.node.id) return
        lastNodeRef.current = newest.node.id
        box.scrollTop = Math.max(0, newest.y - box.clientHeight / 2)
        box.scrollLeft = Math.max(0, newest.x + NODE_W / 2 - box.clientWidth / 2)
      }, [graph])

      const toggle = useCallback((id) => {
        setCollapsed((current) => {
          const next = new Set(current)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }, [])

      const pick = useCallback(async (node) => {
        if (hoverTimer.current !== null) { clearTimeout(hoverTimer.current); hoverTimer.current = null }
        setHoverId(null)
        setHoverTurn(null)
        setSelected(node.id)
        setTurn(null)
        setTurnError(null)
        // 画布原生节点不是会话回合：answer 就存在节点上，不用去问 Host
        if (typeof node.turn !== 'number') {
          setTurn({ question: node.title, answer: node.answer ?? '' })
          return
        }
        try {
          const response = await fetch(`${API}turn/${encodeURIComponent(sessionId)}/${node.turn}`, { credentials: 'same-origin' })
          if (response.status === 409) {
            setTurnError('这个会话现在没有加载，打开它之后再看原文')
            return
          }
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          setTurn(await response.json())
        } catch (failure) {
          const message = String(failure?.message ?? failure)
          setTurnError(
            message.includes('HTTP 404')
              ? '这一问在 Host 那边找不到（HTTP 404）。点重试；仍旧不行就刷新面板。'
              : message,
          )
        }
      }, [sessionId])

      /**
       * 从根到该节点的整条路径 —— 这就是 ThoughtDAG 说的「连线即上下文」：
       * 线的状态决定上游进不进、进多少。
       */
      const buildPathText = useCallback((node) => {
        const built = composeContext(doc, node.id, edgeDraft)
        return {
          path: built.path,
          text: built.text,
          solid: built.solid,
          dashed: built.dashed,
          cut: built.cut,
          refs: built.refs,
          chars: built.chars,
        }
      }, [doc, edgeDraft])

      /** 把选出来的几个泡泡挂成这个节点的「引用支线」（要进上下文的那种）。 */
      const setRefs = useCallback(async (node, refIds) => {
        try {
          const response = await fetch(`${API_ROOT}/refs`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, nodeId: node.id, refs: refIds }),
          })
          const data = await response.json().catch(() => ({}))
          if (!response.ok) {
            setNotice(`引用没设上：${data?.error ?? data?.message ?? `HTTP ${response.status}`}`)
            return
          }
          setDoc(data)
          setPicked(new Set())
          setNotice(refIds.length === 0 ? '已去掉引用' : `已引用 ${refIds.length} 个泡泡进上下文`)
        } catch (failure) {
          setNotice(`引用没设上：${String(failure?.message ?? failure)}`)
        }
      }, [sessionId])

      /** 点连线：实线 → 虚线 → 断开 → 实线。落盘在后台，失败只影响下次打开。 */
      const cycleEdge = useCallback((parentId, childId) => {
        const table = edgeKindsFor(doc, edgeDraft)
        const current = kindOfEdge(table, parentId, childId)
        const next = current === EDGE_SOLID ? EDGE_DASHED : current === EDGE_DASHED ? EDGE_CUT : EDGE_SOLID
        const merged = { ...table, [edgeKeyOf(parentId, childId)]: next }
        setEdgeDraft(merged)
        setNotice(next === EDGE_CUT
          ? '这条线断开：上游不再进入上下文'
          : next === EDGE_DASHED
            ? '改成虚线：上游只留一句引用'
            : '改成实线：上游整段进入上下文')
        fetch(`${API_ROOT}/edges`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, edgeKinds: merged }),
        }).catch(() => {})
      }, [doc, edgeDraft, sessionId])

      /** 「从这里继续」：把这条路径当上下文，通过官方会话 API 排一句继续往下思考。 */
      const continueFrom = useCallback(async (node, textOverride) => {
        const sessionsApi = rpcRef?.api?.sessions
        if (sessionsApi === undefined || typeof sessionsApi.prompt !== 'function') {
          setNotice('没接上会话 API（connection 未就绪），刷新一次页面再试')
          return
        }
        const { path, text } = buildPathText(node)
        try {
          const envelope = await sessionsApi.prompt({
            sessionId,
            mode: 'queue',
            content: [{ type: 'text', text: textOverride ?? text }],
          })
          const result = envelope?.result
          if (result?.ok === true) setNotice(`已把 ${path.length} 个泡泡的路径作为上下文排进输入队列`)
          else setNotice(`发送失败：${result?.error?.message ?? 'unknown'}`)
        } catch (failure) {
          setNotice(`发送失败：${String(failure?.message ?? failure)}`)
        }
      }, [buildPathText, sessionId])

      /**
       * 「问这一支」：先把这一支设成旁支锚点（下一问就挂在它下面），
       * 再把这一支的上下文 + 你这句话一起发给模型。
       * 这样答案是会话里真实的一回合，不是画布上的假节点。
       */
      const askBranch = useCallback(async (node) => {
        const question = askText.trim()
        if (question === '') return
        const sessionsApi = rpcRef?.api?.sessions
        if (sessionsApi === undefined || typeof sessionsApi.prompt !== 'function') {
          setNotice('没接上会话 API（connection 未就绪），刷新一次页面再试')
          return
        }
        const built = buildPathText(node)
        try {
          const armed = await fetch(`${API}side`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, anchorId: node.id }),
          })
          if (armed.ok) setDoc(await armed.json())
          const envelope = await sessionsApi.prompt({
            sessionId,
            mode: 'queue',
            content: [{ type: 'text', text: buildAskPrompt(built.text, question) }],
          })
          const result = envelope?.result
          if (result?.ok === true) {
            setAskText('')
            setNotice(`已带着 ${built.path.length} 个泡泡问出去，答案会挂在这颗下面`)
          } else {
            setNotice(`发送失败：${result?.error?.message ?? 'unknown'}`)
          }
        } catch (failure) {
          setNotice(`发送失败：${String(failure?.message ?? failure)}`)
        }
      }, [askText, buildPathText, sessionId])

      /** 多选发散：把选中的几支并成一份上下文（先给第一支设引用），
       * 向模型问一次，答案落成「画布节点」挂在第一支下面。
       */
      const fanoutSelected = useCallback(async () => {
        const question = askText.trim()
        if (question === '') {
          setNotice('先在输入框里写一句要问的')
          return
        }
        const pickedIds = [...picked]
        if (pickedIds.length === 0) {
          setNotice('先 Shift 点选至少一个泡泡（第一个会成为它的父亲）')
          return
        }
        const [first, ...rest] = pickedIds
        const parent = (doc?.nodes ?? []).find((node) => node.id === first)
        if (parent === undefined) return
        try {
          let currentDoc = doc
          if (rest.length > 0) {
            const arm = await fetch(`${API_ROOT}/refs`, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                sessionId,
                nodeId: first,
                refs: [...new Set([...(parent.extraParents ?? []), ...rest])],
              }),
            })
            const armed = await arm.json().catch(() => ({}))
            if (!arm.ok) {
              setNotice(`并支失败：${armed?.error ?? armed?.message ?? `HTTP ${arm.status}`}`)
              return
            }
            currentDoc = armed
            setDoc(armed)
          }
          const built = composeContext(currentDoc, first)
          const response = await fetch(`${API_ROOT}/fanout`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, parentId: first, question, contextText: built.text }),
          })
          const data = await response.json().catch(() => ({}))
          if (!response.ok) {
            setNotice(`发散失败：${data?.error ?? data?.message ?? `HTTP ${response.status}`}`)
            return
          }
          setDoc(data)
          setAskText('')
          setPicked(new Set())
          setNotice(`已用 ${built.path.length} 个泡泡的上下文问了一次，答案挂在 ${first} 下面`)
        } catch (failure) {
          setNotice(`发散失败：${String(failure?.message ?? failure)}`)
        }
      }, [askText, doc, picked, sessionId])

      /** 位置写盘：拖动松手时把整张位置表合并进去，视觉记忆就靠它。 */
      const savePositions = useCallback(async (patch) => {
        setDoc((prev) => {
          if (prev === null) return prev
          const merged = { ...(prev.positions ?? {}), ...dragPos, ...patch }
          fetch(`${API_ROOT}/layout`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, positions: merged }),
          }).catch(() => {})
          return { ...prev, positions: merged }
        })
        setDragPos({})
      }, [dragPos, sessionId])

      /** 画布物件整表落盘。 */
      const saveCanvas = useCallback((nextNotes, nextGroups) => {
        setCanvasDraft({ notes: nextNotes, groups: nextGroups })
        fetch(`${API_ROOT}/canvas`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, notes: nextNotes, groups: nextGroups }),
        }).catch(() => {})
      }, [sessionId])

      const addNote = useCallback(() => {
        // 视口偏移是「屏幕像素」，要除回缩放比例才是画布坐标
        const offset = scrollRef.current === null ? 0 : scrollRef.current.scrollLeft / (scale || 1)
        const note = {
          id: `n${Date.now().toString(36)}`,
          x: Math.max(8, Math.round(offset + 16)),
          y: 8,
          w: 200,
          h: 92,
          text: '',
        }
        saveCanvas([...notes, note], groups)
      }, [groups, notes, saveCanvas, scale])

      /** 把 Shift 多选（或当前选中）的泡泡圈成一个组框。 */
      const groupPicked = useCallback(() => {
        const ids = picked.size > 0 ? [...picked] : (selected === null ? [] : [selected])
        if (ids.length === 0) {
          setNotice('先点几个泡泡（Shift 多选），再点「成组」')
          return
        }
        const placed = graph.placed.filter((item) => ids.includes(item.node.id))
        if (placed.length === 0) return
        const minX = Math.min(...placed.map((item) => item.x)) - 24
        const minY = Math.min(...placed.map((item) => item.y)) - 36
        const maxX = Math.max(...placed.map((item) => item.x + NODE_W)) + 24
        const maxY = Math.max(...placed.map((item) => item.y + NODE_H)) + 24
        saveCanvas(notes, [...groups, {
          id: `g${Date.now().toString(36)}`,
          x: minX,
          y: minY,
          w: maxX - minX,
          h: maxY - minY,
          title: `${placed.length} 个泡泡`,
        }])
        setPicked(new Set())
        setNotice('圈好了，标题可以直接改')
      }, [graph.placed, groups, notes, picked, saveCanvas, selected])

      const beginDrag = useCallback((event, kind, id, x, y) => {
        if (event.button !== 0) return
        event.stopPropagation()
        dragRef.current = { kind, id, px: event.clientX, py: event.clientY, x, y }
      }, [])

      const moveDrag = useCallback((event) => {
        const drag = dragRef.current
        if (drag === null) return
        const step = drag.kind === 'node' ? 8 : 4
        const nextX = Math.max(0, Math.round((drag.x + (event.clientX - drag.px) / scale) / step) * step)
        const nextY = Math.max(0, Math.round((drag.y + (event.clientY - drag.py) / scale) / step) * step)
        if (drag.kind === 'node') {
          setDragPos((prev) => ({ ...prev, [drag.id]: { x: nextX, y: nextY } }))
          return
        }
        if (drag.kind === 'note') {
          setCanvasDraft({ notes: notes.map((note) => (note.id === drag.id ? { ...note, x: nextX, y: nextY } : note)), groups })
          return
        }
        setCanvasDraft({ notes, groups: groups.map((group) => (group.id === drag.id ? { ...group, x: nextX, y: nextY } : group)) })
      }, [groups, notes, scale])

      const endDrag = useCallback(() => {
        const drag = dragRef.current
        if (drag === null) return
        dragRef.current = null
        if (drag.kind === 'node') {
          const moved = dragPos[drag.id]
          if (moved !== undefined) savePositions({ [drag.id]: moved })
          return
        }
        saveCanvas(notes, groups)
      }, [dragPos, groups, notes, saveCanvas, savePositions])

      const onNodePointerDown = (event, item) => beginDrag(event, 'node', item.node.id, item.x, item.y)

      /** 空白处拖动 = 平移整张图（直接改 scroll，不改任何数据）。 */
      const onCanvasPointerDown = (event) => {
        if (event.button !== 0) return
        if (event.target !== event.currentTarget) return
        const element = scrollRef.current
        if (element === null) return
        panRef.current = { px: event.clientX, py: event.clientY, sx: element.scrollLeft, sy: element.scrollTop }
        event.currentTarget.setPointerCapture?.(event.pointerId)
      }

      const onCanvasPointerMove = (event) => {
        const pan = panRef.current
        const element = scrollRef.current
        if (pan === null || element === null) return
        element.scrollLeft = pan.sx - (event.clientX - pan.px)
        element.scrollTop = pan.sy - (event.clientY - pan.py)
      }

      const onCanvasPointerUp = () => { panRef.current = null }

      /** 整理：清掉所有手动位置，回到自动布局。 */
      const relayout = useCallback(() => {
        setDragPos({})
        setDoc((prev) => (prev === null ? prev : { ...prev, positions: {} }))
        fetch(`${API_ROOT}/layout`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, positions: {} }),
        }).catch(() => {})
        setNotice('位置已清空，回到自动布局')
      }, [sessionId])

      /** 全部展开 / 全部收起：有子节点的才收起。 */
      const parentIds = useMemo(() => {
        const out = new Set()
        for (const node of doc?.nodes ?? []) {
          if (node.parentId !== null && node.parentId !== undefined) out.add(node.parentId)
        }
        return out
      }, [doc])

      const toggleAll = useCallback(() => {
        setCollapsed((prev) => (prev.size > 0 ? new Set() : new Set(parentIds)))
      }, [parentIds])

      /** 导出到 Obsidian 的面板状态。 */
      const [exporter, setExporter] = useState(null)

      /** 导出：默认导出「选中的泡泡 + 它们的后代」，没选就是整棵树。 */
      const runExport = useCallback(async (options) => {
        const scopeIds = Array.isArray(options.nodeIds) && options.nodeIds.length > 0
          ? options.nodeIds
          : (picked.size > 0 ? [...picked] : (selected === null ? [] : [selected]))
        const response = await fetch(`${API_ROOT}/export`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            sessionId,
            nodeIds: scopeIds,
            axis: options.axis ?? 'topic',
            category: options.category ?? '',
            project: options.project ?? '',
            title: options.title ?? '',
            tags: Array.isArray(options.tags) ? options.tags : undefined,
            mode: options.mode === 'append' ? 'append' : 'new',
            targetFile: options.targetFile ?? '',
            scope: options.scope === 'node' ? 'node' : 'subtree',
            dryRun: options.dryRun !== false,
          }),
        })
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data?.message ?? data?.error ?? `HTTP ${response.status}`)
        return data
      }, [picked, selected, sessionId])

      /** 目标目录里现有哪些笔记（「追加到…」用）。 */
      const loadNotes = useCallback(async (dir) => {
        if (typeof dir !== 'string' || dir === '') return []
        try {
          const response = await fetch(`${API_ROOT}/export/notes?dir=${encodeURIComponent(dir)}`, { credentials: 'same-origin' })
          const data = await response.json().catch(() => ({}))
          return Array.isArray(data?.files) ? data.files : []
        } catch {
          return []
        }
      }, [])

      const openExporter = useCallback(async () => {
        try {
          const meta = await (await fetch(`${API_ROOT}/export/meta`, { credentials: 'same-origin' })).json()
          const category = (meta.topics ?? [])[0] ?? ''
          const preview = await runExport({ axis: 'topic', category, dryRun: true })
          const files = await loadNotes(category)
          setExporter({
            meta,
            axis: 'topic',
            category,
            title: preview.title ?? '',
            tags: [],
            files,
            mode: 'new',
            scope: 'subtree',
            targetFile: files.length > 0 ? `${category}/${files[0]}` : '',
            preview,
            error: null,
            suggesting: false,
          })
        } catch (failure) {
          setNotice(`导出没跑通：${String(failure?.message ?? failure)}`)
        }
      }, [loadNotes, runExport])

      const applyExporter = useCallback(async (next) => {
        // 换分类要顺带换「已有笔记」列表
        const extra = typeof next.category === 'string'
          ? await loadNotes(next.category).then((files) => ({
            files,
            targetFile: files.length > 0 ? `${next.category}/${files[0]}` : '',
          }))
          : {}
        const merged = { ...(exporter ?? {}), ...next, ...extra }
        setExporter({ ...merged, error: null })
        try {
          const preview = await runExport({
            axis: merged.axis,
            category: merged.category,
            title: merged.title,
            tags: merged.tags,
            mode: merged.mode,
            scope: merged.scope,
            targetFile: merged.targetFile,
            dryRun: true,
          })
          setExporter((prev) => (prev === null ? prev : { ...prev, preview, title: preview.title ?? prev.title }))
        } catch (failure) {
          setExporter((prev) => (prev === null ? prev : { ...prev, error: String(failure?.message ?? failure) }))
        }
      }, [exporter, loadNotes, runExport])

      /** 让模型提一份笔记元信息；它给不出来就保留现状，不挡导出。 */
      const suggestExport = useCallback(async () => {
        if (exporter === null) return
        setExporter({ ...exporter, suggesting: true, error: null })
        try {
          const scopeIds = picked.size > 0 ? [...picked] : (selected === null ? [] : [selected])
          const response = await fetch(`${API_ROOT}/suggest`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, nodeIds: scopeIds }),
          })
          const data = await response.json().catch(() => ({}))
          if (!response.ok || typeof data?.title !== 'string' || data.title === '') {
            setExporter((prev) => (prev === null ? prev : { ...prev, suggesting: false, error: `模型没给出建议：${data?.error ?? data?.message ?? 'unknown'}` }))
            return
          }
          setExporter((prev) => (prev === null ? prev : { ...prev, suggesting: false }))
          await applyExporter({
            title: data.title,
            ...(data.category !== '' && data.category !== undefined ? { category: data.category } : {}),
            categoryIsNew: data.categoryIsNew === true,
            tags: Array.isArray(data.tags) ? data.tags : [],
          })
          setNotice(`模型建议：${data.title}${data.categoryIsNew === true ? `（新分类「${data.category}」，写进库才会建目录）` : ''}${data.summary ? ` · ${data.summary}` : ''}`)
        } catch (failure) {
          setExporter((prev) => (prev === null ? prev : { ...prev, suggesting: false, error: String(failure?.message ?? failure) }))
        }
      }, [applyExporter, exporter, picked, selected, sessionId])

      const commitExport = useCallback(async () => {
        if (exporter === null) return
        try {
          const result = await runExport({ axis: exporter.axis, category: exporter.category, title: exporter.title, tags: exporter.tags, mode: exporter.mode, targetFile: exporter.targetFile, scope: exporter.scope, dryRun: false })
          setExporter({ ...exporter, preview: result, error: null })
          setNotice(`已写进库：${result.relPath}`)
        } catch (failure) {
          setExporter((prev) => (prev === null ? prev : { ...prev, error: String(failure?.message ?? failure) }))
        }
      }, [exporter, runExport])

      /** 结论可信度：成立 / 存疑 / 清掉。 */
      const setVerdict = useCallback(async (node, verdict) => {
        try {
          const response = await fetch(`${API_ROOT}/nodes/verdict`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, nodeId: node.id, verdict }),
          })
          const data = await response.json().catch(() => ({}))
          if (!response.ok) {
            setNotice(`没标上：${data?.error ?? data?.message ?? `HTTP ${response.status}`}`)
            return
          }
          setDoc(data)
          setNotice(verdict === 'solid' ? '标成「成立」' : verdict === 'shaky' ? '标成「存疑」' : '已清掉标记')
        } catch (failure) {
          setNotice(`没标上：${String(failure?.message ?? failure)}`)
        }
      }, [sessionId])

      /** why 层：对这一步的结论追问「凭什么成立」。 */
      const askWhy = useCallback(async (node) => {
        const conclusion = String(node.aiSummary || node.summary || node.title || '').replace(/\s+/g, ' ').trim()
        const built = composeContext(doc, node.id, edgeDraft)
        const question = [
          `这一步的结论是「${conclusion}」。`,
          '它凭什么成立？请给出：',
          '1. 依据（上下文里哪些内容支撑它）',
          '2. 推理链（从依据到结论的关键判断）',
          '3. 不确定的地方（证据不足就直说，不要补全）',
        ].join('\n')
        try {
          setNotice('正在追问依据…')
          const response = await fetch(`${API_ROOT}/fanout`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              sessionId,
              parentId: node.id,
              kind: 'why',
              title: `为什么：${conclusion.slice(0, 12)}`,
              question,
              contextText: built.text,
            }),
          })
          const data = await response.json().catch(() => ({}))
          if (!response.ok) {
            setNotice(`追问失败：${data?.error ?? data?.message ?? `HTTP ${response.status}`}`)
            return
          }
          setDoc(data)
          const made = (data.nodes ?? []).filter((item) => item.kind === 'why').slice(-1)[0]
          setNotice(made === undefined ? '追问已发出' : '依据已挂在这颗下面')
        } catch (failure) {
          setNotice(`追问失败：${String(failure?.message ?? failure)}`)
        }
      }, [doc, edgeDraft, sessionId])

      /** 画布节点重新生成：按现在的引用重问一次。 */
      const regenerateNode = useCallback(async (node) => {
        try {
          const built = composeContext(doc, node.id, edgeDraft)
          setNotice('正在按现在的引用重问…')
          const response = await fetch(`${API_ROOT}/nodes/regenerate`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, nodeId: node.id, contextText: built.text }),
          })
          const data = await response.json().catch(() => ({}))
          if (!response.ok) {
            setNotice(`重问失败：${data?.message ?? data?.error ?? `HTTP ${response.status}`}`)
            return
          }
          setDoc(data)
          setTurn(null)
          setNotice('已按现在的引用重新生成，旧答案留在版本里')
        } catch (failure) {
          setNotice(`重问失败：${String(failure?.message ?? failure)}`)
        }
      }, [doc, edgeDraft, sessionId])

      /** 隐藏/取消隐藏：会话回合不能删，只能藏。 */
      const toggleHidden = useCallback(async (node) => {
        try {
          const response = await fetch(`${API_ROOT}/nodes/hide`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, nodeId: node.id, hidden: node.hidden !== true }),
          })
          const data = await response.json().catch(() => ({}))
          if (!response.ok) {
            setNotice(`没改成：${data?.error ?? data?.message ?? `HTTP ${response.status}`}`)
            return
          }
          setDoc(data)
          setSelected(null)
          setNotice(node.hidden === true ? '已取消隐藏' : '已在这棵树里隐藏（会话记录本身没动）')
        } catch (failure) {
          setNotice(`没改成：${String(failure?.message ?? failure)}`)
        }
      }, [sessionId])

      /** 删除画布节点（会话回合不让删）。 */
      const deleteNode = useCallback(async (node) => {
        try {
          const response = await fetch(`${API_ROOT}/nodes/delete`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, nodeId: node.id }),
          })
          const data = await response.json().catch(() => ({}))
          if (!response.ok) {
            setNotice(`删不掉：${data?.message ?? data?.error ?? `HTTP ${response.status}`}`)
            return
          }
          setDoc(data)
          setSelected(null)
          setNotice('已删掉这颗画布节点')
        } catch (failure) {
          setNotice(`删不掉：${String(failure?.message ?? failure)}`)
        }
      }, [sessionId])

      const selectedNode = selected === null ? null : (doc?.nodes ?? []).find((node) => node.id === selected) ?? null
      const hiddenCount = useMemo(() => (doc?.nodes ?? []).filter((node) => node.hidden === true).length, [doc])
      const staleCount = useMemo(() => (doc?.nodes ?? []).filter((node) => node.stale === true).length, [doc])

      /** 重新标定上下文基线：连线折腾过之后，把 stale 清成「以现在为准」。 */
      const rebuildStale = useCallback(async () => {
        try {
          const response = await fetch(`${API_ROOT}/stale/rebuild`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId }),
          })
          const data = await response.json().catch(() => ({}))
          if (!response.ok) {
            setNotice(`标定失败：${data?.error ?? data?.message ?? `HTTP ${response.status}`}`)
            return
          }
          setDoc(data)
          setNotice(`已按现在的连线重新标定 ${data.rebuilt ?? 0} 个泡泡`)
        } catch (failure) {
          setNotice(`标定失败：${String(failure?.message ?? failure)}`)
        }
      }, [sessionId])

      /** 把藏起来的全部放出来。 */
      const showAllHidden = useCallback(async () => {
        const hidden = (doc?.nodes ?? []).filter((node) => node.hidden === true)
        let last = null
        for (const node of hidden) {
          const response = await fetch(`${API_ROOT}/nodes/hide`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, nodeId: node.id, hidden: false }),
          }).catch(() => null)
          if (response !== null && response.ok) last = await response.json().catch(() => null)
        }
        if (last !== null) setDoc(last)
        setNotice(`放出来 ${hidden.length} 个`)
      }, [doc, sessionId])
      const hoverNode = hoverId === null ? null : (doc?.nodes ?? []).find((node) => node.id === hoverId) ?? null
      const pending = doc?.pendingSide ?? null
      const anchorNode = pending === null ? null : (doc?.nodes ?? []).find((node) => node.id === pending.anchorId) ?? null

      const openHover = useCallback((node) => {
        if (closeTimer.current !== null) { clearTimeout(closeTimer.current); closeTimer.current = null }
        if (hoverTimer.current !== null) clearTimeout(hoverTimer.current)
        setHoverClosing(false)
        hoverTimer.current = setTimeout(() => {
          hoverTimer.current = null
          setHoverId(node.id)
          const cached = hoverCache.current.get(node.turn)
          if (cached !== undefined) {
            setHoverTurn(cached)
            return
          }
          fetch(`${API}turn/${encodeURIComponent(sessionId)}/${node.turn}`, { credentials: 'same-origin' })
            .then((response) => (response.ok ? response.json() : null))
            .then((data) => {
              if (data !== null) {
                hoverCache.current.set(node.turn, data)
                setHoverTurn(data)
              }
            })
            .catch(() => {})
        }, 380)
      }, [sessionId])

      const closeHover = useCallback(() => {
        if (hoverTimer.current !== null) { clearTimeout(hoverTimer.current); hoverTimer.current = null }
        if (closeTimer.current !== null) clearTimeout(closeTimer.current)
        setHoverClosing(true)
        closeTimer.current = setTimeout(() => {
          setHoverId(null)
          setHoverTurn(null)
          setHoverClosing(false)
          closeTimer.current = null
        }, 150)
      }, [])

      useEffect(() => () => {
        if (hoverTimer.current !== null) clearTimeout(hoverTimer.current)
        if (closeTimer.current !== null) clearTimeout(closeTimer.current)
      }, [])

      useEffect(() => {
        if (hoverId === null) { setCardIn(false); return undefined }
        const raf = requestAnimationFrame(() => setCardIn(true))
        return () => cancelAnimationFrame(raf)
      }, [hoverId])

      const armSide = useCallback(async (anchorId) => {
        try {
          const response = await fetch(`${API}side`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, anchorId }),
          })
          if (response.ok) setDoc(await response.json())
        } catch {
          // 失败就保持原状，下一次轮询会纠正
        }
      }, [sessionId])

      const cancelSide = useCallback(async () => {
        try {
          const response = await fetch(`${API}side/cancel`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId }),
          })
          if (response.ok) setDoc(await response.json())
        } catch {
          // 同上
        }
      }, [sessionId])

      if (!sessionId) return h('div', { style: styles.muted }, '打开一个会话后，这里会画出它的思考树。')

      return h(
        'div',
        { style: styles.wrap },
        h('style', null, [
          '.tt-hover{position:absolute;z-index:30;width:250px;padding:10px 12px;border-radius:12px;',
          'background:var(--dsw-alias-bg-overlay,#ffffff);border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));',
          'box-shadow:0 16px 40px rgba(0,0,0,.22);opacity:0;transform:translateY(8px) scale(.96);',
          'transition:opacity .16s ease,transform .2s cubic-bezier(.2,.9,.25,1);pointer-events:none;}',
          '.tt-hover-in{opacity:1;transform:none;pointer-events:auto;}',
          '.tt-hover-q{font-weight:600;font-size:12px;margin-bottom:5px;line-height:1.4;color:var(--dsw-alias-label-primary,inherit);}',
          '.tt-hover-a{font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-secondary,inherit);max-height:150px;overflow:hidden;white-space:pre-wrap;}',
        ].join('')),
        h(
          'div',
          { style: styles.head },
          h('span', null, '🌳'),
          h('span', { style: styles.title }, 'TreeTalk'),
          h('span', { style: styles.count },
            `${doc?.nodes?.length ?? 0} 个泡泡` +
            (costliest === null
              ? ''
              : ` · 最贵 ${formatDuration(costliest.durationMs) || `${costliest.tools} 次工具`}`)),
        ),
        h(
          'div',
          { style: styles.toolbar },
          h('button', { style: styles.iconBtn, onClick: () => setSearchOpen((open) => !open), title: '搜索泡泡' }, '🔍'),
          h('button', { style: styles.iconBtn, onClick: addNote, title: '在画布上贴一张便签' }, '📝'),
          h('button', { style: styles.iconBtn, onClick: groupPicked, title: '把选中的泡泡圈成一组（Shift 点选多个）' }, '▦'),
          h('button', {
            style: styles.iconBtn,
            onClick: toggleAll,
            title: collapsed.size > 0 ? '全部展开' : '全部收起（只留主干）',
          }, collapsed.size > 0 ? '⤢' : '⤡'),
          h('button', { style: styles.iconBtn, onClick: relayout, title: '清空手动位置，回到自动布局' }, '⟲'),
          hiddenCount > 0
            ? h('button', {
              style: styles.iconBtn,
              onClick: showAllHidden,
              title: `把藏起来的 ${hiddenCount} 个泡泡放出来`,
            }, `👁${hiddenCount}`)
            : null,
          h('button', { style: styles.iconBtn, onClick: openExporter, title: '把选中的泡泡整理成一篇笔记写进 Obsidian 库' }, '⤓'),
          h('button', {
            style: styles.iconBtn,
            onClick: () => setCostOpen((open) => !open),
            title: '这棵树一共花了多少',
          }, 'Σ'),
          h('button', { style: styles.iconBtn, onClick: () => { setDoc(null); setError(null); load(() => true) }, title: '刷新' }, '⟳'),
          sessions.length > 1
            ? h('select', {
              value: viewing ?? '',
              style: styles.sessionPicker,
              title: '换个会话看它的树（只读浏览）',
              onChange: (event) => {
                const next = event.target.value
                setViewId(next === sessionId ? null : next)
                setDoc(null)
                setSelected(null)
              },
            }, sessions.map((item) => h(
              'option',
              { key: item.sessionId, value: item.sessionId },
              `${item.sessionId === sessionId ? '当前：' : ''}${(item.title || item.sessionId.slice(-8)).slice(0, 18)}（${item.nodeCount}）`,
            )))
            : null,
          h('span', { style: styles.toolbarGap }),
          h('button', {
            style: styles.iconBtn,
            onClick: () => setScale((current) => Math.max(0.4, Math.round((current - 0.1) * 10) / 10)),
            title: '缩小',
          }, '−'),
          h('button', {
            style: styles.iconBtn,
            onClick: () => setScale(1),
            title: '复位到 100%',
          }, `${Math.round(scale * 100)}%`),
          h('button', {
            style: styles.iconBtn,
            onClick: () => setScale((current) => Math.min(2, Math.round((current + 0.1) * 10) / 10)),
            title: '放大',
          }, '+'),
        ),
        readOnly
          ? h(
            'div',
            { style: styles.readonlyBar },
            h('span', { style: { flex: '1 1 auto' } }, '只读浏览另一个会话的树'),
            h('button', {
              style: styles.continueBtn,
              onClick: () => { setViewId(null); setDoc(null); setSelected(null) },
            }, '回到当前会话'),
          )
          : null,
        costOpen
          ? h(
            'div',
            { style: styles.exportPanel },
            h('div', { style: styles.previewHead },
              `${cost.measured}/${cost.total} 个泡泡有代价数据 · 合计 ${formatDuration(cost.durationMs) || '—'} · `
              + `${cost.tools} 次工具 · 平均 ${formatDuration(cost.averageMs) || '—'}/回合`),
            staleCount > 0
              ? h('div', { style: styles.costRow },
                h('span', { style: styles.costMeta }, `${staleCount} 个泡泡的上下文基线过时了`),
                h('button', {
                  style: styles.continueBtn,
                  title: '把这些泡泡的上下文基线重置成现在的连线状态',
                  onClick: rebuildStale,
                }, '重新标定'),
              )
              : null,
            cost.top.length === 0
              ? h('div', { style: styles.muted }, '还没有代价数据（从这一版之后的新回合才开始记）')
              : cost.top.map((item) => h(
                'div',
                { key: item.id, style: styles.costRow },
                h('button', {
                  style: styles.costLink,
                  onClick: () => focusNode({ id: item.id }),
                  title: '跳到这一步',
                }, item.title || item.id),
                h('span', { style: styles.costMeta },
                  `${formatDuration(item.durationMs) || '—'} · ${item.tools} 次工具`),
              )),
          )
          : null,
        searchOpen
          ? h(
            'div',
            { style: styles.searchRow },
            h('input', {
              value: query,
              placeholder: '搜标题 / 摘要…',
              style: styles.searchInput,
              onChange: (event) => setQuery(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter') {
                  if (crossMode) runCrossSearch(query)
                  else stepMatch(event.shiftKey ? -1 : 1)
                }
                if (event.key === 'Escape') { setSearchOpen(false); setQuery(''); setCrossHits(null) }
              },
            }),
            h('button', {
              style: { ...styles.iconBtn, opacity: crossMode ? 1 : 0.5 },
              onClick: () => {
                const next = !crossMode
                setCrossMode(next)
                if (next) runCrossSearch(query)
                else setCrossHits(null)
              },
              title: crossMode ? '正在跨会话搜（回车搜全部会话）' : '只搜当前会话；点一下改成跨会话',
            }, '🌐'),
            crossMode
              ? h('button', { style: styles.iconBtn, onClick: () => runCrossSearch(query), title: '搜全部会话' }, '↵')
              : null,
            query === '' || crossMode ? null : h('span', { style: styles.searchCount }, `${matchList.length} 个匹配`),
            query === '' || crossMode ? null : h('button', { style: styles.iconBtn, onClick: () => stepMatch(-1), title: '上一个' }, '‹'),
            query === '' || crossMode ? null : h('button', { style: styles.iconBtn, onClick: () => stepMatch(1), title: '下一个' }, '›'),
            h('button', {
              style: styles.iconBtn,
              onClick: () => { setSearchOpen(false); setQuery('') },
              title: '关闭搜索',
            }, '×'),
          )
          : null,
        crossHits === null
          ? null
          : h(
            'div',
            { style: styles.exportPanel },
            h('div', { style: styles.previewHead },
              crossHits.length === 0 ? '没有匹配（换个别词试试）' : `${crossHits.length} 条结果 · 点一条跳过去`),
            crossHits.slice(0, 20).map((hit) => h(
              'div',
              { key: `${hit.sessionId}:${hit.nodeId}`, style: styles.costRow },
              h('button', {
                style: styles.costLink,
                title: hit.question || hit.title,
                onClick: () => {
                  setViewId(hit.sessionId === sessionId ? null : hit.sessionId)
                  setDoc(null)
                  setSelected(hit.nodeId)
                  setCrossHits(null)
                  setQuery('')
                  setSearchOpen(false)
                },
              }, `${hit.kind === 'why' ? '❓' : hit.kind === 'canvas' ? '✦' : '•'} ${hit.title}`),
              h('span', { style: styles.costMeta }, (hit.sessionTitle || hit.sessionId.slice(-6)).slice(0, 10)),
            )),
          ),
        pending === null
          ? null
          : h(
            'div',
            { style: styles.sideBar },
            h('span', { style: styles.sideText }, `🌿 旁支：下一问挂在《${anchorNode?.summary || anchorNode?.title || '…'}》下，问完自动回主干`),
            h('button', { style: styles.sideCancel, onClick: cancelSide }, '取消'),
          ),
        notice === null
          ? null
          : h(
            'div',
            { style: styles.notice },
            notice,
            h('button', { style: styles.iconBtn, onClick: () => setNotice(null), title: '关掉' }, '×'),
          ),
        exporter === null
          ? null
          : h(
            'div',
            { style: styles.exportPanel },
            h('div', { style: styles.previewHead },
              `导出到库：${exporter.meta.root}${exporter.meta.exists === false ? '（这个库不存在）' : ''}`),
            h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
              h('input', {
                value: exporter.title,
                placeholder: '笔记标题',
                style: styles.exportInput,
                onChange: (event) => setExporter({ ...exporter, title: event.target.value }),
                onBlur: () => applyExporter({ title: exporter.title }),
              }),
              h('select', {
                value: exporter.category,
                style: styles.exportInput,
                onChange: (event) => applyExporter({
                  category: event.target.value,
                  categoryIsNew: !(exporter.meta.topics ?? []).includes(event.target.value),
                }),
              }, ((exporter.meta.topics ?? []).includes(exporter.category) || exporter.category === ''
                ? (exporter.meta.topics ?? [])
                : [...(exporter.meta.topics ?? []), exporter.category]
              ).map((name) => h('option', { key: name, value: name }, name))),
              h('select', {
                value: exporter.scope ?? 'subtree',
                style: styles.exportInput,
                onChange: (event) => applyExporter({ scope: event.target.value }),
              }, [
                h('option', { key: 'subtree', value: 'subtree' }, '连后代一起'),
                h('option', { key: 'node', value: 'node' }, '只导这一个'),
              ]),
              h('select', {
                value: exporter.mode ?? 'new',
                style: styles.exportInput,
                onChange: (event) => applyExporter({ mode: event.target.value }),
              }, [
                h('option', { key: 'new', value: 'new' }, '写新笔记'),
                h('option', { key: 'append', value: 'append' }, '追加到已有'),
              ]),
              (exporter.mode ?? 'new') === 'append'
                ? h('select', {
                  value: exporter.targetFile ?? '',
                  style: styles.exportInput,
                  onChange: (event) => applyExporter({ targetFile: event.target.value }),
                }, (exporter.files ?? []).length === 0
                  ? [h('option', { key: '__none', value: '' }, '这个目录里还没有笔记')]
                  : (exporter.files ?? []).map((name) => h(
                    'option',
                    { key: name, value: `${exporter.category}/${name}` },
                    name,
                  )))
                : null,
              h('button', { style: styles.continueBtn, onClick: commitExport }, '写进库'),
              h('button', { style: styles.continueBtn, onClick: () => setExporter(null) }, '关掉'),
            ),
            h('div', { style: styles.previewHead },
              exporter.preview === null
                ? '正在准备预览…'
                : `目标：${exporter.preview.target?.dir ?? '?'}${exporter.preview.target?.isNew === true ? ' · 会新建这个目录' : ''} · ${exporter.preview.nodeCount} 个泡泡` +
                  (Array.isArray(exporter.tags) && exporter.tags.length > 0 ? ` · 标签 ${exporter.tags.join('/')}` : '')),
            h('div', { style: { display: 'flex', gap: 6 } },
              h('button', {
                style: styles.continueBtn,
                onClick: suggestExport,
                title: '让模型读这段思考，给出标题、分类和标签',
              }, exporter.suggesting === true ? '✨ 想…' : '✨ 让模型建议'),
            ),
            exporter.preview === null
              ? null
              : h('pre', { style: styles.previewBody }, (exporter.mode ?? 'new') === 'append'
                ? (exporter.preview.section ?? exporter.preview.markdown)
                : exporter.preview.markdown),
            exporter.error === null ? null : h('div', { style: styles.staleNote }, exporter.error),
          ),
        error !== null
          ? errorRow(error, () => load(() => true))
          : null,
        graph.placed.length === 0
          ? h('div', { style: styles.muted }, error === null ? '问一个问题，根就开始长。' : '')
          : h(
              'div',
              { style: styles.canvas, ref: scrollRef },
              h(
                'div',
                { style: { position: 'relative', width: extent.width * scale, height: extent.height * scale } },
                h(
                  'div',
                  {
                    style: {
                      ...styles.inner,
                      width: extent.width,
                      height: extent.height,
                      transform: `scale(${scale})`,
                      transformOrigin: 'top left',
                      cursor: 'grab',
                      touchAction: 'none',
                    },
                    onPointerDown: onCanvasPointerDown,
                    onPointerMove: onCanvasPointerMove,
                    onPointerUp: onCanvasPointerUp,
                    onPointerCancel: onCanvasPointerUp,
                  },
                groups.map((group) => h('div', {
                  key: group.id,
                  style: { ...styles.group, left: group.x, top: group.y, width: group.w, height: group.h },
                },
                  h(
                    'div',
                    {
                      style: styles.groupHead,
                      onPointerDown: (event) => beginDrag(event, 'group', group.id, group.x, group.y),
                      onPointerMove: moveDrag,
                      onPointerUp: endDrag,
                      onPointerCancel: endDrag,
                    },
                    h('input', {
                      value: group.title,
                      placeholder: '组名',
                      style: styles.groupTitle,
                      onPointerDown: (event) => event.stopPropagation(),
                      onChange: (event) => setCanvasDraft({
                        notes,
                        groups: groups.map((item) => (item.id === group.id ? { ...item, title: event.target.value } : item)),
                      }),
                      onBlur: () => saveCanvas(notes, groups),
                    }),
                    h('button', {
                      style: styles.iconBtn,
                      title: '删掉这个组（泡泡不受影响）',
                      onClick: () => saveCanvas(notes, groups.filter((item) => item.id !== group.id)),
                    }, '×'),
                  ),
                )),
                notes.map((note) => h('div', {
                  key: note.id,
                  style: { ...styles.note, left: note.x, top: note.y, width: note.w, height: note.h },
                },
                  h(
                    'div',
                    {
                      style: styles.noteHead,
                      onPointerDown: (event) => beginDrag(event, 'note', note.id, note.x, note.y),
                      onPointerMove: moveDrag,
                      onPointerUp: endDrag,
                      onPointerCancel: endDrag,
                    },
                    h('span', { style: styles.noteGrip }, '⋮⋮'),
                    h('button', {
                      style: styles.iconBtn,
                      title: '删掉便签',
                      onClick: () => saveCanvas(notes.filter((item) => item.id !== note.id), groups),
                    }, '×'),
                  ),
                  h('textarea', {
                    value: note.text,
                    placeholder: '写点什么…',
                    style: styles.noteBody,
                    onChange: (event) => setCanvasDraft({
                      notes: notes.map((item) => (item.id === note.id ? { ...item, text: event.target.value } : item)),
                      groups,
                    }),
                    onBlur: () => saveCanvas(notes, groups),
                  }),
                )),
                h(
                  'svg',
                  { width: graph.width, height: graph.height, style: { position: 'absolute', left: 0, top: 0, pointerEvents: 'none' } },
                  graph.edges
                    .filter((edge) => edge.kind !== EDGE_CUT)
                    .map((edge) => (edge.ref === true
                      // 引用支线只画出来，不参与「点线切三态」
                      ? h('path', {
                        key: edge.key,
                        d: edgePath(edge),
                        style: { ...styles.edgeRef, pointerEvents: 'none' },
                        title: '这一支被引用进了上下文',
                      })
                      : [
                        // 透明的宽命中层：细线几乎点不中，这一条专门负责接点击。
                        h('path', {
                          key: `${edge.key}-hit`,
                          d: edgePath(edge),
                          style: { fill: 'none', stroke: 'transparent', strokeWidth: 14, pointerEvents: 'stroke', cursor: 'pointer' },
                          onClick: (event) => {
                            event.stopPropagation()
                            cycleEdge(edge.parentId, edge.childId)
                          },
                        }),
                        h('path', {
                          key: edge.key,
                          d: edgePath(edge),
                          style: {
                            ...styles.edge,
                            ...(edge.side ? styles.edgeSide : {}),
                            ...(edge.kind === EDGE_DASHED ? styles.edgeQuote : {}),
                            pointerEvents: 'none',
                          },
                          title: edge.kind === EDGE_DASHED ? '虚线：只引用一句（点击切成断开）' : '实线：完整上游上下文（点击切成虚线）',
                        }),
                      ])),
                ),
                graph.placed.map((item) => h(
                  'div',
                  {
                    key: item.node.id,
                    style: {
                      ...styles.node,
                      left: item.x,
                      top: item.y,
                      ...(item.node.kind === 'side' ? styles.nodeSide : {}),
                      ...(selected === item.node.id ? styles.nodeActive : {}),
                      ...(picked.has(item.node.id) ? styles.nodePicked : {}),
                      ...(costliest !== null && costliest.id === item.node.id ? styles.nodeCostly : {}),
                      ...(query !== '' && !matches.has(item.node.id) ? styles.nodeDim : {}),
                      ...(hoverId === item.node.id ? styles.nodeHover : {}),
                    },
                    title: [
                      item.node.title,
                      [formatDuration(item.node.durationMs), item.node.tools > 0 ? `${item.node.tools} 次工具` : '']
                        .filter((part) => part !== '')
                        .join(' · '),
                      '（拖动可摆位置 · 双击看原文 · Shift 点选来成组）',
                    ].filter((part) => part !== '').join('\n'),
                    onClick: (event) => {
                      if (event.shiftKey) {
                        setPicked((prev) => {
                          const next = new Set(prev)
                          if (next.has(item.node.id)) next.delete(item.node.id)
                          else next.add(item.node.id)
                          return next
                        })
                        return
                      }
                      setSelected(item.node.id)
                    },
                    onDoubleClick: () => pick(item.node),
                    onMouseEnter: () => openHover(item.node),
                    onMouseLeave: closeHover,
                    onPointerDown: (event) => onNodePointerDown(event, item),
                    onPointerMove: moveDrag,
                    onPointerUp: endDrag,
                    onPointerCancel: endDrag,
                  },
                  h('span', { style: styles.emoji }, emojiOf(item.node)),
                  h(
                    'span',
                    { style: styles.lines },
                    h('span', { style: styles.question }, shortOf(item.node.title, 18)),
                    h('span', { style: styles.answer }, shortOf(item.node.aiSummary || item.node.summary || '…', 18)),
                  ),
                  item.childCount > 0
                    ? h('span', {
                      style: styles.toggle,
                      onClick: (event) => {
                        event.stopPropagation()
                        toggle(item.node.id)
                      },
                    }, collapsed.has(item.node.id) ? '+' : '–')
                    : null,
                  item.node.stale === true
                    ? h('span', {
                      style: styles.staleDot,
                      title: '上下文已变：这条答案是对着旧上游写的',
                    })
                    : null,
                  costliest !== null && costliest.id === item.node.id
                    ? h('span', {
                      style: styles.costBadge,
                      title: `这棵树最贵的一步：${formatDuration(item.node.durationMs) || `${item.node.tools} 次工具`}`,
                    }, '⏱')
                    : null,
                  item.node.verdict === 'solid' || item.node.verdict === 'shaky'
                    ? h('span', {
                      style: {
                        ...styles.verdictBadge,
                        color: item.node.verdict === 'solid'
                          ? 'var(--dsw-alias-state-success-primary, #2e7d32)'
                          : 'var(--dsw-alias-state-warn-primary, #b57a12)',
                      },
                      title: item.node.verdict === 'solid' ? '人标：结论成立' : '人标：证据不足 / 存疑',
                    }, item.node.verdict === 'solid' ? '✔' : '⚠')
                    : null,
                )),
                hoverNode === null
                  ? null
                  : h(
                    'div',
                    {
                      className: `tt-hover${cardIn && !hoverClosing ? ' tt-hover-in' : ''}`,
                      style: { left: 8, top: Math.max(0, (graph.placed.find((item) => item.node.id === hoverNode.id)?.y ?? 0) + NODE_H + 8) },
                      onMouseEnter: () => { if (closeTimer.current !== null) { clearTimeout(closeTimer.current); closeTimer.current = null } },
                      onMouseLeave: closeHover,
                    },
                    h('div', { className: 'tt-hover-q' }, hoverNode.title),
                    h('div', { className: 'tt-hover-a' }, hoverTurn === null ? '读取原文…' : (hoverTurn.answer || '（空）')),
                  ),
                ),
              ),
            ),
        selectedNode === null
          ? null
          : h(
            'div',
            { style: styles.detail },
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: 8 } },
              h('div', { style: { fontWeight: 600, flex: '1 1 auto' } }, selectedNode.title),
              h('button', {
                style: styles.armBtn,
                title: '把下一问挂成这颗的旁支',
                onClick: () => (pending?.anchorId === selectedNode.id ? cancelSide() : armSide(selectedNode.id)),
              }, pending?.anchorId === selectedNode.id ? '取消旁支' : '🌿 插一句'),
              h('button', {
                style: styles.continueBtn,
                title: '把从根到这儿的路径作为上下文，继续往下问',
                onClick: () => continueFrom(selectedNode),
              }, '↩ 继续'),
              h('button', {
                style: styles.continueBtn,
                title: '先看看模型会读到什么，再决定发不发',
                onClick: () => {
                  const built = buildPathText(selectedNode)
                  setPreview((current) => (current !== null && current.nodeId === selectedNode.id ? null : {
                    nodeId: selectedNode.id,
                    count: built.path.length,
                    text: built.text,
                    solid: built.solid,
                    dashed: built.dashed,
                    cut: built.cut,
                    refs: built.refs,
                  }))
                },
              }, '👁 上下文'),
              picked.size > 0
                ? h('button', {
                  style: styles.continueBtn,
                  title: '把 Shift 选中的泡泡作为「引用支线」加进这颗的上下文',
                  onClick: () => setRefs(selectedNode, [...new Set([...(selectedNode.extraParents ?? []), ...picked])]),
                }, `⇄ 引用选中 ${picked.size}`)
                : null,
              Array.isArray(selectedNode.extraParents) && selectedNode.extraParents.length > 0
                ? h('button', {
                  style: styles.continueBtn,
                  title: '去掉所有引用支线',
                  onClick: () => setRefs(selectedNode, []),
                }, `✕ 取消引用 ${selectedNode.extraParents.length}`)
                : null,
            ),
            preview !== null && preview.nodeId === selectedNode.id
              ? h(
                'div',
                { style: styles.preview },
                h('div', { style: styles.previewHead },
                  `模型将读到 ${preview.count} 个泡泡 · ${preview.text.length} 字 · 实线 ${preview.solid} / 虚线 ${preview.dashed}${preview.refs > 0 ? ` / 引用支线 ${preview.refs}` : ''}${preview.cut > 0 ? ' / 已断开' : ''}`),
                h('pre', { style: styles.previewBody }, preview.text),
                h('div', { style: { display: 'flex', gap: 6, marginTop: 6 } },
                  h('button', {
                    style: styles.continueBtn,
                    onClick: () => continueFrom(selectedNode),
                  }, '就按这个发出去'),
                  h('button', {
                    style: styles.continueBtn,
                    onClick: () => setPreview(null),
                  }, '算了'),
                ),
              )
              : null,
            h('div', { style: { display: 'flex', gap: 6, margin: '6px 0 2px' } },
              h('input', {
                value: askText,
                placeholder: '带着这一支问一句…',
                style: styles.exportInput,
                onChange: (event) => setAskText(event.target.value),
                onKeyDown: (event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    askBranch(selectedNode)
                  }
                },
              }),
              h('button', {
                style: styles.continueBtn,
                title: '带这一支的上下文提问；答案会挂在这颗泡泡下面',
                onClick: () => askBranch(selectedNode),
              }, '问'),
              picked.size > 0
                ? h('button', {
                  style: styles.continueBtn,
                  title: '把选中的几支并成一份上下文，问一次，答案落成画布节点',
                  onClick: fanoutSelected,
                }, `⑃ 发散 ${picked.size}`)
                : null,
              h('button', {
                style: styles.continueBtn,
                title: '对这一步的结论追问依据，答案挂在这颗下面',
                onClick: () => askWhy(selectedNode),
              }, '❓为什么'),
              h('button', {
                style: styles.continueBtn,
                title: selectedNode.verdict === 'solid' ? '点一下取消「成立」' : '标成结论成立',
                onClick: () => setVerdict(selectedNode, selectedNode.verdict === 'solid' ? '' : 'solid'),
              }, selectedNode.verdict === 'solid' ? '✔ 成立 ✓' : '✔ 成立'),
              h('button', {
                style: styles.continueBtn,
                title: selectedNode.verdict === 'shaky' ? '点一下取消「存疑」' : '标成证据不足',
                onClick: () => setVerdict(selectedNode, selectedNode.verdict === 'shaky' ? '' : 'shaky'),
              }, selectedNode.verdict === 'shaky' ? '⚠ 存疑 ✓' : '⚠ 存疑'),
              typeof selectedNode.turn === 'number'
                ? h('button', {
                  style: styles.continueBtn,
                  title: '会话回合不能删，但可以在这棵树里藏起来',
                  onClick: () => toggleHidden(selectedNode),
                }, selectedNode.hidden === true ? '👁 取消隐藏' : '🙈 隐藏')
                : h('button', {
                  style: styles.continueBtn,
                  title: '删掉这颗画布节点（它的子孙要先处理）',
                  onClick: () => deleteNode(selectedNode),
                }, '🗑 删掉'),
              typeof selectedNode.turn !== 'number'
                ? h('button', {
                  style: styles.continueBtn,
                  title: '按现在的引用支线重新问一次；旧答案会留档',
                  onClick: () => regenerateNode(selectedNode),
                }, '↻ 重新生成')
                : null,
            ),
            h('div', { style: { opacity: 0.5, fontSize: 11 } },
              [
                typeof selectedNode.turn === 'number' ? `第 ${selectedNode.turn} 问` : '画布生成',
                formatDuration(selectedNode.durationMs),
                selectedNode.tools > 0 ? `${selectedNode.tools} 次工具` : '',
              ].filter((part) => part !== '').join(' · ')),
            selectedNode.stale === true
              ? h('div', { style: styles.staleNote },
                '⚠ 上下文已变：这条答案是对着旧上游写的，点「👁 上下文」看现在会发什么')
              : null,
            costliest !== null && costliest.id === selectedNode.id
              ? h('div', { style: styles.staleNote }, '⏱ 这棵树最贵的一步')
              : null,
            turnError !== null
              ? errorRow(turnError, () => pick(selectedNode))
              : turn === null
                ? h('div', { style: styles.muted }, '读取原文…')
                : h(
                  'div',
                  null,
                  h('div', { style: styles.qLabel }, '问'),
                  h('div', { style: styles.qText }, turn.question || '（空）'),
                  h('div', { style: styles.qLabel }, '答'),
                  h('div', { style: styles.qText }, turn.answer || '（空）'),
                ),
          ),
      )
    }

    return {
      /** 给测试用的语义内核：连线状态 → 上下文。 */
      composeContext,
      matchNodes,
      formatDuration,
      pickCostliest,
      summarizeCost,
      buildAskPrompt,
      canvasExtent,
      EDGE_SOLID,
      EDGE_DASHED,
      EDGE_CUT,
      inject: ['slots', 'connection'],
      apply(ctx) {
        // 官方的 typed RPC（ctx.connection）——「继续」按钮就是走这条路，不自己拼 URL。
        ctx.inject(['connection'], (injected) => {
          rpcRef = injected.get('connection') ?? null
          return () => { rpcRef = null }
        })

        // 在对话区单开一页：和聊天 / 轨迹 / 上下文并列的切换页，不再是右栏抽屉。
        ctx.slots.inject('conversation.view', () => ctx.slots.register({
          name: 'conversation.view',
          id: 'tree',
          order: 40,
          label: () => '🌳 树',
        }, TreePanel))
      },
    }
  },
})
