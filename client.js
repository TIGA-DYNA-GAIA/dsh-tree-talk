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

    const API = '/tree-talk/api/session/'
    const TAB_KIND = 'tree-talk'
    const TAB_ID = 'dsh-tree-talk'

    const NODE_W = 206
    const NODE_H = 48
    const GAP_Y = 10
    const INDENT = 42
    const ANCHOR = 17

    let openTreeTab = () => {}

    const styles = {
      wrap: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, fontSize: 12.5, lineHeight: 1.5 },
      head: {
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '8px 10px 6px',
        flex: '0 0 auto',
      },
      title: { fontWeight: 600, letterSpacing: 0.2 },
      count: { opacity: 0.55, fontSize: 11.5, flex: '1 1 auto' },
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
      canvas: { flex: '1 1 auto', overflow: 'auto', padding: '4px 10px 16px 6px', minHeight: 0 },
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
      inner: { position: 'relative' },
      edge: {
        fill: 'none',
        stroke: 'var(--dsw-alias-brand-primary, #7c8cf8)',
        strokeWidth: 2,
        strokeLinecap: 'round',
        opacity: 0.5,
      },
      edgeSide: { stroke: 'var(--dsw-alias-state-warn-primary, #d9a441)', strokeDasharray: '4 4', opacity: 0.65 },
      node: {
        position: 'absolute',
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        width: NODE_W,
        height: NODE_H,
        padding: '0 8px 0 7px',
        borderRadius: 17,
        boxSizing: 'border-box',
        cursor: 'pointer',
        background: 'var(--dsw-alias-bg-layer-1, rgba(127,127,127,.09))',
        border: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.25))',
        transition: 'border-color .12s ease, background .12s ease',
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
      err: { color: 'var(--dsw-alias-state-error-primary, #c0392b)', padding: 10 },
    }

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

    /**
     * 竖向「树根」布局：一条主干往下爬，旁支往右让一格再继续爬。
     * 窄面板友好 —— 不需要横向滚动就能读完一条链。
     */
    function layoutTree(doc, collapsed) {
      const nodes = Array.isArray(doc?.nodes) ? doc.nodes : []
      const byParent = new Map()
      for (const node of nodes) {
        const key = node.parentId ?? '__root__'
        if (!byParent.has(key)) byParent.set(key, [])
        byParent.get(key).push(node)
      }

      const order = []
      let maxCol = 0
      const walk = (node, col) => {
        order.push({ node, col })
        maxCol = Math.max(maxCol, col)
        if (collapsed.has(node.id)) return
        for (const child of byParent.get(node.id) ?? []) {
          walk(child, child.kind === 'side' || child.kind === 'follow-up' ? col + 1 : col)
        }
      }
      for (const root of byParent.get('__root__') ?? []) walk(root, 0)

      const placed = order.map((item, index) => ({
        ...item,
        x: item.col * INDENT,
        y: index * (NODE_H + GAP_Y),
        childCount: (byParent.get(item.node.id) ?? []).length,
      }))

      const index = new Map(placed.map((item) => [item.node.id, item]))
      const edges = []
      let bowIndex = 0
      for (const item of placed) {
        const parentId = item.node.parentId
        const parent = parentId === null || parentId === undefined ? undefined : index.get(parentId)
        if (parent === undefined) continue
        const isSide = item.node.kind === 'side' || item.node.kind === 'follow-up'
        // 主干之间左右交替鼓一点，看起来像藤蔓而不是直尺
        const bow = isSide ? 10 : (bowIndex++ % 2 === 0 ? 14 : -14)
        edges.push({
          key: `${parent.node.id}->${item.node.id}`,
          side: isSide,
          bow,
          x1: parent.x + ANCHOR,
          y1: parent.y + NODE_H,
          x2: item.x + ANCHOR,
          y2: item.y,
        })
      }

      return {
        placed,
        edges,
        width: maxCol * INDENT + NODE_W + 4,
        height: Math.max(placed.length, 1) * (NODE_H + GAP_Y) + 4,
      }
    }

    const edgePath = (edge) => {
      const gap = Math.max(0, edge.y2 - edge.y1)
      const bend = Math.min(28, Math.max(6, gap / 2))
      const bow = edge.bow ?? 0
      return `M ${edge.x1} ${edge.y1} C ${edge.x1 + bow} ${edge.y1 + bend}, ${edge.x2 + bow} ${edge.y2 - bend}, ${edge.x2} ${edge.y2}`
    }

    function TreePanel(props) {
      const sessionId = props?.sessionId ?? props?.session?.id
      const seeded = props?.initialDoc ?? null
      const [doc, setDoc] = useState(seeded)
      const [error, setError] = useState(null)
      const [collapsed, setCollapsed] = useState(() => new Set())
      const [selected, setSelected] = useState(null)
      const [turn, setTurn] = useState(null)
      const [turnError, setTurnError] = useState(null)
      const [hoverId, setHoverId] = useState(null)
      const [hoverTurn, setHoverTurn] = useState(null)
      const [hoverClosing, setHoverClosing] = useState(false)
      const [cardIn, setCardIn] = useState(false)
      const hoverTimer = useRef(null)
      const closeTimer = useRef(null)
      const hoverCache = useRef(new Map())
      const scrollRef = useRef(null)
      const lastNodeRef = useRef(null)

      const load = useCallback(async (alive) => {
        if (!sessionId) return
        try {
          const response = await fetch(`${API}${encodeURIComponent(sessionId)}`, { credentials: 'same-origin' })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          const json = await response.json()
          if (alive()) {
            setDoc(json)
            setError(null)
          }
        } catch (failure) {
          if (alive()) {
            const message = String(failure?.message ?? failure)
            setError(message.includes('404') ? 'Host 端还没加载（重启 DSH 后生效）' : message)
          }
        }
      }, [sessionId])

      useEffect(() => {
        if (seeded !== null) return undefined
        let mounted = true
        const alive = () => mounted
        load(alive)
        const timer = setInterval(() => load(alive), 3000)
        return () => {
          mounted = false
          clearInterval(timer)
        }
      }, [load, seeded])

      const graph = useMemo(() => layoutTree(doc, collapsed), [doc, collapsed])

      // 第一次画出来时滚到最新那颗
      useLayoutEffect(() => {
        const newest = graph.placed[graph.placed.length - 1]
        const box = scrollRef.current
        if (newest === undefined || box === null) return
        if (lastNodeRef.current === newest.node.id) return
        lastNodeRef.current = newest.node.id
        box.scrollTop = Math.max(0, newest.y - box.clientHeight + NODE_H + 40)
        box.scrollLeft = 0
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
        setSelected(node.id)
        setTurn(null)
        setTurnError(null)
        try {
          const response = await fetch(`${API}turn/${encodeURIComponent(sessionId)}/${node.turn}`, { credentials: 'same-origin' })
          if (response.status === 409) {
            setTurnError('这个会话现在没有加载，打开它之后再看原文')
            return
          }
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          setTurn(await response.json())
        } catch (failure) {
          setTurnError(String(failure?.message ?? failure))
        }
      }, [sessionId])

      const selectedNode = selected === null ? null : (doc?.nodes ?? []).find((node) => node.id === selected) ?? null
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
          h('span', { style: styles.count }, `${doc?.nodes?.length ?? 0} 个泡泡`),
          h('button', { style: styles.iconBtn, onClick: () => { setDoc(null); setError(null); load(() => true) }, title: '刷新' }, '⟳'),
        ),
        pending === null
          ? null
          : h(
            'div',
            { style: styles.sideBar },
            h('span', { style: styles.sideText }, `🌿 旁支：下一问挂在《${anchorNode?.summary || anchorNode?.title || '…'}》下，问完自动回主干`),
            h('button', { style: styles.sideCancel, onClick: cancelSide }, '取消'),
          ),
        error !== null
          ? h('div', { style: styles.err }, error)
          : graph.placed.length === 0
            ? h('div', { style: styles.muted }, '问一个问题，根就开始长。')
            : h(
              'div',
              { style: styles.canvas, ref: scrollRef },
              h(
                'div',
                { style: { ...styles.inner, width: graph.width, height: graph.height } },
                h(
                  'svg',
                  { width: graph.width, height: graph.height, style: { position: 'absolute', left: 0, top: 0, pointerEvents: 'none' } },
                  graph.edges.map((edge) => h('path', {
                    key: edge.key,
                    d: edgePath(edge),
                    style: edge.side ? { ...styles.edge, ...styles.edgeSide } : styles.edge,
                  })),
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
                      ...(hoverId === item.node.id ? styles.nodeHover : {}),
                    },
                    title: item.node.title,
                    onClick: () => pick(item.node),
                    onMouseEnter: () => openHover(item.node),
                    onMouseLeave: closeHover,
                  },
                  h('span', { style: styles.emoji }, emojiOf(item.node)),
                  h(
                    'span',
                    { style: styles.lines },
                    h('span', { style: styles.question }, shortOf(item.node.title, 16)),
                    h('span', { style: styles.answer }, shortOf(item.node.summary || '…', 16)),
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
            ),
            h('div', { style: { opacity: 0.5, fontSize: 11 } }, `第 ${selectedNode.turn} 问`),
            turnError !== null
              ? h('div', { style: styles.err }, turnError)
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

    function HeaderButton() {
      return h(
        'button',
        {
          type: 'button',
          title: 'TreeTalk 树',
          style: {
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            color: 'inherit',
            padding: '2px 6px',
            borderRadius: 6,
            fontSize: 13,
            lineHeight: 1.2,
          },
          onClick: () => openTreeTab(),
        },
        '🌳',
      )
    }

    return {
      inject: ['slots', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        ctx.inject(['sidebarRightTabs', 'sidebarRight'], (injected) => {
          const tabs = injected.get('sidebarRightTabs')
          const right = injected.get('sidebarRight')
          if (!tabs) return
          openTreeTab = (options) => {
            try {
              right?.openTab?.(TAB_KIND, options)
            } catch {
              // 右栏不可用时静默
            }
          }

          const disposeTab = tabs.register({
            id: TAB_ID,
            kind: TAB_KIND,
            title: () => '🌳 TreeTalk',
            guide: [{
              id: TAB_KIND,
              order: 40,
              title: () => '🌳 思考树',
              description: () => '把这段对话画成一棵树',
            }],
          })

          const disposeBody = ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
            name: 'sidebar.right.pane.tab',
            key: TAB_ID,
          }, TreePanel))

          return () => {
            disposeBody()
            disposeTab()
          }
        })

        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'tree-talk',
          order: 40,
          label: 'TreeTalk',
        }, HeaderButton))
      },
    }
  },
})
