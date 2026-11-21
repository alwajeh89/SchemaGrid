import { getViewportForBounds, useNodesInitialized, useReactFlow, useStore, type Viewport } from '@xyflow/react'
import { useLayoutEffect } from 'react'
import type { Table } from '../../models/schema'
import type { prepareSchemaRouting } from './routing'
import { diagramBounds } from './viewportFraming'

interface InitialViewportProps {
  tables: Table[]
  routing: ReturnType<typeof prepareSchemaRouting>
  restored?: Viewport
  onReady(viewport: Viewport): void
}

/** Mounted only while a newly opened diagram is waiting for its first visible camera. */
export function InitialViewport({ tables, routing, restored, onReady }: InitialViewportProps) {
  const flow = useReactFlow()
  // The controlled nodes carry explicit dimensions. Check their actual handle
  // measurements too, including those temporarily concealed for the entrance.
  const initialized = useNodesInitialized({ includeHiddenNodes: true })
  const width = useStore(state => state.width)
  const height = useStore(state => state.height)
  const canvas = useStore(state => state.domNode)
  const minZoom = useStore(state => state.minZoom)
  const committed = useStore(state => state.nodeLookup.size === tables.length && tables.every(table => {
    const node = state.nodeLookup.get(table.id)
    return node?.measured.width && node.measured.height && node.internals.handleBounds &&
      node.internals.positionAbsolute.x === table.position.x && node.internals.positionAbsolute.y === table.position.y
  }))

  useLayoutEffect(() => {
    if (!initialized || !committed || !flow.viewportInitialized || !canvas || !width || !height) return
    // An offscreen Suspense tree can temporarily have zero dimensions. React Flow's
    // resize observer publishes the actual dimensions when its canvas becomes visible.
    if (!canvas.clientWidth || !canvas.clientHeight) return
    if (restored) {
      // React Flow has already applied defaultViewport on this generation's provider.
      onReady(flow.getViewport())
      return
    }
    const nodes = flow.getNodesBounds(tables.map(table => table.id))
    const bounds = diagramBounds([nodes], routing.routes.values())!
    const target = getViewportForBounds(
      { x: bounds.left, y: bounds.top, width: bounds.right - bounds.left, height: bounds.bottom - bounds.top },
      canvas.clientWidth, canvas.clientHeight, minZoom, 1, .16,
    )
    let current = true
    const frame = requestAnimationFrame(() => {
      void flow.setViewport(target, { duration: 0 }).then(applied => {
        if (applied && current) onReady(flow.getViewport())
      })
    })
    return () => { current = false; cancelAnimationFrame(frame) }
  }, [initialized, committed, flow, canvas, width, height, minZoom, tables, routing, restored, onReady])
  return null
}
