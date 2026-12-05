/**
 * TreeTalk（树语）Client 半：右栏一个 tab，把当前会话的思考树画出来。
 *
 * 数据来自 Host 的只读路由 /tree-talk/api/session/<id>；
 * tab 类型通过 ctx.sidebarRightTabs 注册（公开扩展点），
 * 正文通过 sidebar.right.pane.tab 的 keyed 槽位挂进去。
 */
window.__ModuleLoader__.load({
  id: 'dsh-tree-talk',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useState } = React

    const API = '/tree-talk/api/session/'
    const TAB_KIND = 'tree-talk'
    const TAB_ID = 'dsh-tree-talk'

    /** 由 apply 注入：打开自己的 tab（右栏控制器在插件加载时可能还没就绪）。 */
    let openTreeTab = () => {}

    const styles = {
      wrap: {
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        fontSize: 13,
        lineHeight: 1.55,
      },
      head: {
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '8px 10px',
        borderBottom: '1px solid var(--dsw-border-subtle, rgba(127,127,127,.22))',
        flex: '0 0 auto',
      },
      title: { fontWeight: 600, flex: '1 1 auto' },
      count: { opacity: 0.6, fontSize: 12 },
      body: { flex: '1 1 auto', overflowY: 'auto', padding: '4px 6px' },
      row: {
        display: 'flex',
        alignItems: 'flex-start',
        gap: 4,
        padding: '3px 6px',
        borderRadius: 6,
        cursor: 'pointer',
        userSelect: 'none',
      },
      rowActive: { background: 'var(--dsw-fill-subtle, rgba(127,127,127,.14))' },
      chevron: {
        width: 14,
        flex: '0 0 auto',
        opacity: 0.55,
        fontFamily: 'monospace',
        textAlign: 'center',
      },
      text: { flex: '1 1 auto', wordBreak: 'break-word' },
      side: { opacity: 0.75, fontStyle: 'italic' },
      badge: {
        flex: '0 0 auto',
        fontSize: 11,
        opacity: 0.5,
        border: '1px solid currentColor',
        borderRadius: 4,
        padding: '0 4px',
        marginLeft: 4,
      },
      detail: {
        flex: '0 0 auto',
        maxHeight: '38%',
        overflowY: 'auto',
        borderTop: '1px solid var(--dsw-border-subtle, rgba(127,127,127,.22))',
        padding: '8px 10px',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      },
      muted: { opacity: 0.6, padding: '10px' },
      err: { color: 'var(--dsw-danger, #c0392b)', padding: '10px' },
      qaLabel: { fontSize: 11, opacity: 0.55, marginTop: 6 },
      qaText: {
        marginTop: 2,
        padding: '6px 8px',
        borderRadius: 6,
        background: 'var(--dsw-fill-subtle, rgba(127,127,127,.10))',
        maxHeight: 160,
        overflowY: 'auto',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      },
      link: {
        background: 'none',
        border: 'none',
        color: 'inherit',
        opacity: 0.65,
        cursor: 'pointer',
        padding: 0,
        fontSize: 12,
      },
    }

    /** 把节点摊平成可渲染的行，跳过被折叠的子树。 */
    function flatten(doc, collapsed) {
      const nodes = Array.isArray(doc?.nodes) ? doc.nodes : []
      const byParent = new Map()
      for (const node of nodes) {
        const key = node.parentId ?? '__root__'
        if (!byParent.has(key)) byParent.set(key, [])
        byParent.get(key).push(node)
      }
      const rows = []
      const walk = (parentKey, depth) => {
        for (const node of byParent.get(parentKey) ?? []) {
          const children = byParent.get(node.id) ?? []
          rows.push({ node, depth, hasChildren: children.length > 0 })
          if (children.length > 0 && !collapsed.has(node.id)) walk(node.id, depth + 1)
        }
      }
      walk('__root__', 0)
      return rows
    }

    function TreeRow({ row, active, collapsed, onToggle, onPick }) {
      const { node, depth, hasChildren } = row
      const rowStyle = { ...styles.row, paddingLeft: 6 + depth * 14 }
      if (active) Object.assign(rowStyle, styles.rowActive)
      return h(
        'div',
        { style: rowStyle, onClick: () => onPick(node) },
        h(
          'span',
          {
            style: styles.chevron,
            onClick: (event) => {
              if (!hasChildren) return
              event.stopPropagation()
              onToggle(node.id)
            },
          },
          hasChildren ? (collapsed.has(node.id) ? '▸' : '▾') : '·',
        ),
        h('span', { style: { ...styles.text, ...(node.kind === 'side' ? styles.side : {}) } }, node.title || '（未命名）'),
        node.kind === 'side' ? h('span', { style: styles.badge }, '旁支') : null,
      )
    }

    function TreePanel(props) {
      const sessionId = props?.sessionId ?? props?.session?.id
      const [doc, setDoc] = useState(null)
      const [error, setError] = useState(null)
      const [collapsed, setCollapsed] = useState(() => new Set())
      const [picked, setPicked] = useState(null)
      const [turn, setTurn] = useState(null)
      const [turnError, setTurnError] = useState(null)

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
            setError(message.includes('404')
              ? 'Host 端还没加载（重启 DSH 后生效）'
              : message)
          }
        }
      }, [sessionId])

      useEffect(() => {
        let mounted = true
        const alive = () => mounted
        load(alive)
        const timer = setInterval(() => load(alive), 3000)
        return () => {
          mounted = false
          clearInterval(timer)
        }
      }, [load])

      const rows = useMemo(() => flatten(doc, collapsed), [doc, collapsed])

      const toggle = useCallback((id) => {
        setCollapsed((current) => {
          const next = new Set(current)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }, [])

      const pick = useCallback(async (node) => {
        setPicked(node)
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

      const refresh = () => {
        setDoc(null)
        setError(null)
        load(() => true)
      }

      if (!sessionId) return h('div', { style: styles.muted }, '打开一个会话后，这里会显示它的思考树。')

      return h(
        'div',
        { style: styles.wrap },
        h(
          'div',
          { style: styles.head },
          h('span', { style: styles.title }, 'TreeTalk'),
          h('span', { style: styles.count }, `${doc?.nodes?.length ?? 0} 个泡泡`),
          h('button', { style: styles.link, onClick: refresh, title: '刷新' }, '刷新'),
        ),
        error !== null
          ? h('div', { style: styles.err }, `读取失败：${error}`)
          : h(
            'div',
            { style: styles.body },
            rows.length === 0
              ? h('div', { style: styles.muted }, '问一个问题，树就开始长。')
              : rows.map((row) => h(TreeRow, {
                key: row.node.id,
                row,
                active: picked?.id === row.node.id,
                collapsed,
                onToggle: toggle,
                onPick: pick,
              })),
          ),
        picked === null
          ? null
          : h(
            'div',
            { style: styles.detail },
            h('div', { style: { fontWeight: 600, marginBottom: 2 } }, picked.title),
            h('div', { style: { opacity: 0.55, fontSize: 12, marginBottom: 6 } }, `第 ${picked.turn} 问 · 用户事件 #${picked.userSeq} · 回答事件 #${picked.assistantSeq}`),
            turnError !== null
              ? h('div', { style: styles.err }, turnError)
              : turn === null
                ? h('div', { style: { opacity: 0.6 } }, '读取原文…')
                : h(
                  'div',
                  null,
                  h('div', { style: styles.qaLabel }, '问'),
                  h('div', { style: styles.qaText }, turn.question || '（空）'),
                  h('div', { style: styles.qaLabel }, '答'),
                  h('div', { style: styles.qaText }, turn.answer || '（空）'),
                ),
          ),
      )
    }

    /** 会话标题栏右侧的小按钮，直接打开树 tab。 */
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
              // 右栏不可用时静默：按钮不该因此报错
            }
          }

          const disposeTab = tabs.register({
            id: TAB_ID,
            kind: TAB_KIND,
            title: () => 'TreeTalk',
            guide: [{
              id: TAB_KIND,
              order: 40,
              title: () => 'TreeTalk 树',
              description: () => '把这段对话变成可回看的思考树',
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
