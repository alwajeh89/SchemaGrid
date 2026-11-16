import { useReactFlow } from '@xyflow/react'
import { ArrowDown, ArrowUp, CornerDownLeft, KeyRound, Link2, Search, Table2, TextSearch, X } from 'lucide-react'
import { AnimatePresence, useReducedMotion } from 'motion/react'
import * as m from 'motion/react-m'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { DatabaseSchema } from '../../models/schema'
import { useAppStore } from '../../stores/useAppStore'
import { matchingRange, searchIndex, type SearchEntry } from './searchIndex'
import { useSearchIndex } from './useSearchIndex'
import { highlightSearchTarget } from './targetHighlight'

function Match({ text, query }: { text: string; query: string }) {
  const range = matchingRange(text, query)
  return <>{range ? <>{text.slice(0, range[0])}<mark>{text.slice(...range)}</mark>{text.slice(range[1])}</> : text}</>
}

export function SmartSearch({ schema, onFocusTable }: { schema: DatabaseSchema; onFocusTable(id: string): void }) {
  const flow = useReactFlow()
  const reduced = useReducedMotion()
  const index = useSearchIndex(schema)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [message, setMessage] = useState('')
  const [anchor, setAnchor] = useState({ top: 0, left: 0, width: 480 })
  const input = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const cleanupHighlight = useRef<() => void>()
  const highlightTimer = useRef<ReturnType<typeof setTimeout>>()
  const navigationFrame = useRef<number>()
  const sequence = useRef(0)
  const skipFocusOpen = useRef(false)
  const listId = useId()
  const results = useMemo(() => searchIndex(index, query), [index, query])
  const visible = results.slice(0, 60)
  const activeIndex = Math.min(active, Math.max(0, visible.length - 1))
  const clearHighlight = useCallback(() => {
    cleanupHighlight.current?.(); cleanupHighlight.current = undefined
    clearTimeout(highlightTimer.current)
  }, [])
  const cancelNavigation = useCallback(() => {
    sequence.current++
    if (navigationFrame.current !== undefined) cancelAnimationFrame(navigationFrame.current)
  }, [])
  const close = useCallback(() => { setOpen(false); clearHighlight(); cancelNavigation() }, [clearHighlight, cancelNavigation])
  useEffect(() => () => { clearHighlight(); cancelNavigation() }, [clearHighlight, cancelNavigation])
  useEffect(() => { close(); setQuery(''); setMessage('') }, [schema.id, close])
  useEffect(() => { clearHighlight(); cancelNavigation() }, [index, clearHighlight, cancelNavigation])
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.key.toLowerCase() !== 'f') return
      if (event.target instanceof Element && event.target.closest('.monaco-editor,textarea,[contenteditable=true]')) return
      if (document.querySelector('[role=dialog]')) return
      event.preventDefault(); input.current?.focus(); setOpen(true)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const rect = input.current?.parentElement?.getBoundingClientRect()
      if (rect) {
        const width = Math.min(500, window.innerWidth - 24)
        setAnchor({ left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)), top: Math.min(rect.bottom + 9, Math.max(12, window.innerHeight - 340)), width })
      }
    }
    place()
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      const target = event.target as Node
      if (!input.current?.parentElement?.contains(target) && !panel.current?.contains(target)) close()
    }
    window.addEventListener('pointerdown', outside, true)
    return () => window.removeEventListener('pointerdown', outside, true)
  }, [open, close])
  useEffect(() => { if (open) document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: 'nearest' }) }, [activeIndex, open, listId])

  const navigate = (entry: SearchEntry) => {
    cancelNavigation(); clearHighlight()
    const ticket = sequence.current
    setMessage('Locating result…')
    const locate = (attempt = 0) => {
      if (sequence.current !== ticket) return
      const current = useAppStore.getState()
      const table = current.schema.tables.find(table => table.id === entry.tableId)
      if (current.schema.id !== schema.id || !table || (entry.columnId && !table.columns.some(column => column.id === entry.columnId))) { setMessage('This result is no longer in the diagram.'); return }
      const node = flow.getInternalNode(entry.tableId)
      if (current.layoutPending || !flow.viewportInitialized || !node?.measured.width || !node.measured.height) {
        if (attempt < 120) navigationFrame.current = requestAnimationFrame(() => locate(attempt + 1))
        else setMessage('The diagram is still preparing. Select the result again.')
        return
      }
      const root = input.current?.closest<HTMLElement>('.erd-panel')
      if (root) cleanupHighlight.current = highlightSearchTarget(root, entry)
      highlightTimer.current = setTimeout(clearHighlight, 4000)
      // Keep the existing search-to-inspector selection workflow. It does not edit the schema.
      current.selectTable(entry.tableId)
      onFocusTable(entry.tableId)
      // fitView cancels the previous camera transition. Only this adapter touches the viewport.
      // Let the contextual inspector and React Flow's ResizeObserver settle before fitting.
      navigationFrame.current = requestAnimationFrame(() => { navigationFrame.current = requestAnimationFrame(() => {
        if (sequence.current !== ticket) return
        void flow.fitView({ nodes: [{ id: entry.tableId }], padding: .35, minZoom: .12, maxZoom: 1.05, duration: reduced ? 0 : 450 }).then(ok => {
          if (sequence.current === ticket) setMessage(ok ? `Centered on ${entry.tableName}${entry.columnId ? ` → ${entry.name}` : ''}` : 'The diagram is not ready. Select the result again.')
        }).catch(() => { if (sequence.current === ticket) { clearHighlight(); setMessage('Could not navigate. Please select the result again.') } })
      }) })
    }
    locate()
  }
  const dot = query.lastIndexOf('.')
  const fieldQuery = dot >= 0 ? query.slice(dot + 1) : query
  const tableQuery = dot >= 0 ? query.slice(0, dot) : query
  return <>
    <div className={`diagram-search smart-search ${open ? 'is-open' : ''}`}>
      <Search size={14} aria-hidden="true"/>
      <input ref={input} aria-label="Search tables" title="Search tables and columns · Ctrl / ⌘ Shift F" placeholder="Find tables or columns…" role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={open ? listId : undefined} aria-activedescendant={open && visible.length ? `${listId}-${activeIndex}` : undefined} value={query}
        onFocus={() => { if (skipFocusOpen.current) { skipFocusOpen.current = false; return } setOpen(true) }} onChange={event => { cancelNavigation(); setQuery(event.target.value); setActive(0); setMessage(''); clearHighlight(); setOpen(true) }}
        onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
          else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); setActive((activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + Math.max(visible.length, 1)) % Math.max(visible.length, 1)) }
          else if (event.key === 'Enter' && visible[activeIndex]) { event.preventDefault(); navigate(visible[activeIndex]) }
          else if (event.key === 'Tab') close()
        }}/>
      <kbd aria-hidden="true">⇧ F</kbd>
    </div>
    {createPortal(<AnimatePresence>{open && <m.div key="search" ref={panel} className="smart-search-panel" style={anchor} initial={reduced ? false : { opacity: 0, y: -5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reduced ? 0 : -4 }} transition={{ duration: .15 }} aria-label="Smart ERD search">
      <header><span><TextSearch size={16}/> Diagram search</span><button type="button" className="icon-btn" aria-label="Close diagram search" onClick={() => { close(); if (document.activeElement !== input.current) { skipFocusOpen.current = true; input.current?.focus() } }}><X size={14}/></button></header>
      <div className="search-summary" role="status">{query.trim() ? `${results.length} ${results.length === 1 ? 'result' : 'results'} in this diagram` : `${schema.tables.length} tables · ${index.length - schema.tables.length} columns`}</div>
      <div id={listId} role="listbox" aria-label="Table and column results" className="search-results">
        {!visible.length ? <div className="search-empty"><Search size={25}/><strong>{query.trim() ? 'No matching tables or columns' : 'Your schema, one search away.'}</strong><p>{query.trim() ? 'Try a shorter name or a table.column identifier.' : 'Search table names, column names, or try users.email.'}</p></div> : visible.map((entry, i) => <div key={entry.id}>
          {(i === 0 || visible[i - 1].kind !== entry.kind) && <div className="search-group" aria-hidden="true">{entry.kind === 'table' ? 'Tables' : 'Columns'}</div>}
          <div id={`${listId}-${i}`} role="option" aria-selected={activeIndex === i} className="search-result" onPointerMove={() => setActive(i)} onPointerDown={event => event.preventDefault()} onClick={() => { setActive(i); navigate(entry) }}>
            <span className={`search-result-icon ${entry.kind}`}><Table2 size={16}/></span>
            <span className="search-result-name"><strong dir="auto"><Match text={entry.name} query={entry.kind === 'table' ? tableQuery : fieldQuery}/></strong><small dir="auto">{entry.kind === 'column' ? <><Match text={entry.tableName} query={dot >= 0 ? tableQuery : ''}/> <span>→ column</span></> : `${schema.tables.find(table => table.id === entry.tableId)?.columns.length ?? 0} columns`}</small></span>
            <span className="search-result-meta">{entry.primaryKey && <span className="search-key primary"><KeyRound size={10}/>PK</span>}{entry.foreignKey && <span className="search-key foreign"><Link2 size={10}/>FK</span>}{entry.dataType && <code>{entry.dataType}</code>}<CornerDownLeft size={13}/></span>
          </div>
        </div>)}
      </div>
      {results.length > visible.length && <p className="search-more">Showing the first {visible.length} results. Refine your search to find more.</p>}
      <div className="search-navigation-status" role="status" aria-live="polite">{message}</div>
      <footer><span><ArrowUp size={11}/><ArrowDown size={11}/> navigate <CornerDownLeft size={12}/> go to result</span><span>Ctrl / ⌘ ⇧ F</span></footer>
    </m.div>}</AnimatePresence>, document.body)}
  </>
}
