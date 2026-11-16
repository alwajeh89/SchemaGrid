import { useNodesInitialized } from '@xyflow/react'
import { animate, useReducedMotion } from 'motion/react'
import { useEffect, useRef } from 'react'

/** Runs once per measured node. Geometry, handles and React Flow transforms are never animated. */
export function TableEntrance({ schemaId, tableIds, pending }: { schemaId: string; tableIds: string; pending: boolean }) {
  const initialized = useNodesInitialized()
  const reduced = useReducedMotion()
  const seen = useRef({ schemaId, ids: new Set<string>() })
  useEffect(() => {
    if (seen.current.schemaId !== schemaId) seen.current = { schemaId, ids: new Set() }
    if (pending || !initialized) return
    const tables = [...document.querySelectorAll<HTMLElement>('#erd-export .table-node')]
    const animations: ReturnType<typeof animate>[] = []
    const entering: HTMLElement[] = []
    const surfaces: HTMLElement[] = []
    tables.forEach((table, index) => {
      const id = table.dataset.tableId!
      if (seen.current.ids.has(id)) return
      seen.current.ids.add(id)
      if (reduced) return
      const delay = Math.min(index * .035, .24)
      table.style.setProperty('--entrance-delay', `${delay}s`)
      if (tables.length <= 50) { table.dataset.entering = 'true'; entering.push(table) }
      for (const surface of table.querySelectorAll<HTMLElement>(':scope > .table-node-head,:scope > .table-cols')) {
        surfaces.push(surface)
        const animation = animate(surface, { opacity: [.45, 1] }, { delay, duration: tables.length > 50 ? .18 : .32 })
        animations.push(animation)
      }
    })
    return () => { animations.forEach(animation => animation.stop()); surfaces.forEach(surface => surface.style.removeProperty('opacity')); entering.forEach(table => { delete table.dataset.entering; table.style.removeProperty('--entrance-delay') }) }
  }, [initialized, pending, reduced, schemaId, tableIds])
  return null
}
