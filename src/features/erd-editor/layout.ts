import type { ElkNode } from 'elkjs/lib/elk-api'
import elkWorkerUrl from 'elkjs/lib/elk-worker.min.js?url'
import { DatabaseSchema, LayoutDirection, Table, cloneSchema } from '../../models/schema'

export const TABLE_NODE_WIDTH = 304
export const TABLE_HEADER_HEIGHT = 44
export const TABLE_ROW_HEIGHT = 32

export const tableNodeHeight = (columnCount: number) => TABLE_HEADER_HEIGHT + Math.max(1, columnCount) * TABLE_ROW_HEIGHT

type LayoutEngine = {layout(graph:ElkNode):Promise<ElkNode>;terminateWorker():void}
let enginePromise:Promise<LayoutEngine>|undefined
const positionCache=new Map<string,Map<string,{x:number;y:number}>>()
const disposeEngine=()=>{const old=enginePromise;enginePromise=undefined;void old?.then(engine=>engine.terminateWorker()).catch(()=>{})}
if(typeof window!=='undefined') window.addEventListener('pagehide',disposeEngine)
const getEngine=()=>enginePromise??=(import.meta.env.MODE==='test'
  ? import('elkjs/lib/elk.bundled.js').then(module=>new module.default())
  : import('elkjs/lib/elk-api.js').then(module=>new module.default({workerUrl:elkWorkerUrl}))).catch(error=>{enginePromise=undefined;throw error})

export function relationshipHandleIds(sourceColumnId: string, targetColumnId: string, direction: LayoutDirection, relationshipId?: string) {
  const suffix = relationshipId ? `:${relationshipId}` : ''
  return direction !== 'vertical'
    ? { sourceHandle: `${sourceColumnId}:source-right${suffix}`, targetHandle: `${targetColumnId}:target-left${suffix}` }
    : { sourceHandle: `${sourceColumnId}:source-bottom${suffix}`, targetHandle: `${targetColumnId}:target-top${suffix}` }
}

const boundsOf = (tables: Table[]) => {
  const left = Math.min(...tables.map(table => table.position.x)); const top = Math.min(...tables.map(table => table.position.y))
  const right = Math.max(...tables.map(table => table.position.x + TABLE_NODE_WIDTH)); const bottom = Math.max(...tables.map(table => table.position.y + tableNodeHeight(table.columns.length)))
  return { left, top, width: right - left, height: bottom - top }
}

/** Routing room reserved around a busy table, in graph units, beyond the configured gap. Every
 * relationship keeps its own fan slot, elbow and lane, so a field referenced N times needs width for
 * nested elbows plus one channel per relationship on a side, and height for its column of endpoint
 * symbols. Deterministic: depends only on the model, never on timing or previous positions. */
export interface CorridorReservation { x: number; y: number; busiestField: number; degree: number }
const FAN_PITCH = 26, CHANNEL = 14
// Satellite pads: an alternative arrangement for keys referenced 24+ times (see layoutAndRepair). On
// 40-reference stars they remove most shared corridor segments; on some diagrams they add overlaps.
const SATELLITE_THRESHOLD = 24, SATELLITE_PAD = 56
export function corridorReservations(schema: DatabaseSchema, gap: number, satellites = false) {
  const fields = new Map<string, number>(); const degree = new Map<string, number>()
  for (const edge of schema.relationships) {
    if (edge.sourceTableId === edge.targetTableId) continue
    for (const [tableId, columnId] of [[edge.sourceTableId, edge.sourceColumnId], [edge.targetTableId, edge.targetColumnId]]) {
      const key = JSON.stringify([tableId, columnId]); fields.set(key, (fields.get(key) ?? 0) + 1); degree.set(tableId, (degree.get(tableId) ?? 0) + 1)
    }
  }
  const result = new Map<string, CorridorReservation>()
  for (const table of schema.tables) {
    const total = degree.get(table.id) ?? 0
    let busiest = 0, row = 0
    table.columns.forEach((column, index) => { const count = fields.get(JSON.stringify([table.id, column.id])) ?? 0; if (count > busiest) { busiest = count; row = TABLE_HEADER_HEIGHT + (index + .5) * TABLE_ROW_HEIGHT } })
    // A field with three references fans within the ordinary gap; reserve only for real hubs.
    if (busiest < 4 && total < 8) continue
    // Relationships usually split across both sides; the busier side decides the corridor.
    const perSide = Math.ceil(busiest / 2), lanes = Math.max(perSide, Math.ceil(total / 2))
    const width = 24 + CHANNEL * Math.floor((perSide - 1) / 2) + 36 + CHANNEL * lanes + 48
    const fan = perSide * FAN_PITCH + 48, height = tableNodeHeight(table.columns.length)
    const y = busiest >= 3 ? Math.max(0, fan / 2 - row, fan / 2 - (height - row)) : 0
    result.set(table.id, { x: Math.min(360, Math.max(0, width - gap)), y: Math.min(360, Math.round(y)), busiestField: busiest, degree: total })
  }
  // Tables around a very busy key: routes to the far side of the ring pass between them, so the
  // corridors between these satellites get room for extra lanes.
  if (satellites) for (const edge of schema.relationships) for (const [hubId, otherId] of [[edge.targetTableId, edge.sourceTableId], [edge.sourceTableId, edge.targetTableId]]) {
    const hub = result.get(hubId); if (!hub || hub.busiestField < SATELLITE_THRESHOLD || otherId === hubId) continue
    const current = result.get(otherId)
    result.set(otherId, { x: Math.max(current?.x ?? 0, SATELLITE_PAD), y: Math.max(current?.y ?? 0, SATELLITE_PAD), busiestField: current?.busiestField ?? 0, degree: current?.degree ?? 0 })
  }
  return result
}
/** Whether some field is referenced often enough for the satellite-padded arrangement to be worth trying. */
export const hasSatelliteHub = (schema: DatabaseSchema) => [...corridorReservations(schema, 72).values()].some(item => item.busiestField >= SATELLITE_THRESHOLD)

/** Stress layouts treat tables as points, so unrelated tables repel far beyond what any
 * corridor needs. Scale the overlap-free arrangement toward its centroid until the tightest
 * pair is exactly its corridor gap apart, then squeeze each axis on its own. Relative placement
 * (and so relationship neighborhoods) is preserved; no pair gets closer than its gap. */
function compactComponent(component: Table[], gapOf: (a: Table, b: Table) => number, padOf: (table: Table) => { x: number; y: number }) {
  if (component.length < 2) return
  // Footprints include each table's reserved routing corridor; positions stay the real table's.
  const items = component.map(table => ({ table, width: TABLE_NODE_WIDTH + 2 * padOf(table).x, height: tableNodeHeight(table.columns.length) + 2 * padOf(table).y, x: table.position.x + TABLE_NODE_WIDTH / 2, y: table.position.y + tableNodeHeight(table.columns.length) / 2 }))
  const cx = items.reduce((sum, item) => sum + item.x, 0) / items.length, cy = items.reduce((sum, item) => sum + item.y, 0) / items.length
  const required = (axis: 'x' | 'y' | 'both') => {
    let factor = 0
    for (let first = 0; first < items.length; first++) for (let second = first + 1; second < items.length; second++) {
      const a = items[first], b = items[second], dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y)
      const gap = gapOf(a.table, b.table), needX = (a.width + b.width) / 2 + gap, needY = (a.height + b.height) / 2 + gap
      // A pair separated along the other axis does not constrain this one.
      if (axis === 'x' && dy >= needY - .01) continue
      if (axis === 'y' && dx >= needX - .01) continue
      const sx = dx > .01 ? needX / dx : Infinity, sy = dy > .01 ? needY / dy : Infinity
      factor = Math.max(factor, axis === 'x' ? sx : axis === 'y' ? sy : Math.min(sx, sy))
    }
    return Math.min(1, Math.max(.2, factor))
  }
  const uniform = required('both'); for (const item of items) { item.x = cx + (item.x - cx) * uniform; item.y = cy + (item.y - cy) * uniform }
  const sx = required('x'); for (const item of items) item.x = cx + (item.x - cx) * sx
  const sy = required('y'); for (const item of items) item.y = cy + (item.y - cy) * sy
  for (const item of items) item.table.position = { x: item.x - TABLE_NODE_WIDTH / 2, y: item.y - tableNodeHeight(item.table.columns.length) / 2 }
}

function balancedPlacement(schema: DatabaseSchema, spacing: number, satellites: boolean) {
  const tableById = new Map(schema.tables.map(table => [table.id, table])); const neighbors = new Map(schema.tables.map(table => [table.id, new Set<string>()]))
  for (const relationship of schema.relationships) {
    if (relationship.sourceTableId === relationship.targetTableId) continue
    neighbors.get(relationship.sourceTableId)?.add(relationship.targetTableId); neighbors.get(relationship.targetTableId)?.add(relationship.sourceTableId)
  }
  const ordered = [...schema.tables].sort((a, b) => (neighbors.get(b.id)?.size ?? 0) - (neighbors.get(a.id)?.size ?? 0) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  const seen = new Set<string>(); const components: Table[][] = []
  for (const root of ordered) {
    if (seen.has(root.id)) continue
    const component: Table[] = []; const queue = [root.id]; seen.add(root.id)
    for (let index = 0; index < queue.length; index += 1) {
      const id = queue[index]; component.push(tableById.get(id)!)
      for (const neighbor of [...(neighbors.get(id) ?? [])].sort((a, b) => (neighbors.get(b)?.size ?? 0) - (neighbors.get(a)?.size ?? 0) || a.localeCompare(b))) if (!seen.has(neighbor)) { seen.add(neighbor); queue.push(neighbor) }
    }
    components.push(component)
  }
  const gap = Math.max(72, spacing)
  // Busy tables reserve wider routing corridors (individual fans and one lane per relationship);
  // ordinary tables keep the configured gap. Applies at every diagram size.
  const reservations = corridorReservations(schema, gap, satellites), none = { x: 0, y: 0 }
  const padOf = (table: Table) => reservations.get(table.id) ?? none
  const gapOf = () => gap
  // Stress preserves graph neighborhoods; separate real variable-size rectangles afterwards.
  const separate = (component: Table[], passes: number) => {
    for (let pass = 0; pass < passes; pass += 1) {
      let overlaps = 0
      for (let first = 0; first < component.length; first += 1) for (let second = first + 1; second < component.length; second += 1) {
        const a = component[first]; const b = component[second]; const aHeight = tableNodeHeight(a.columns.length); const bHeight = tableNodeHeight(b.columns.length)
        const dx = b.position.x - a.position.x; const dy = b.position.y + bHeight / 2 - a.position.y - aHeight / 2
        const pairGap = gapOf(), overlapX = TABLE_NODE_WIDTH + padOf(a).x + padOf(b).x + pairGap - Math.abs(dx); const overlapY = (aHeight + bHeight) / 2 + padOf(a).y + padOf(b).y + pairGap - Math.abs(dy)
        if (overlapX <= .1 || overlapY <= .1) continue
        overlaps += 1
        if (overlapX < overlapY) { const shift = (overlapX + .2) / 2 * (dx >= 0 ? 1 : -1); a.position.x -= shift; b.position.x += shift }
        else { const shift = (overlapY + .2) / 2 * (dy >= 0 ? 1 : -1); a.position.y -= shift; b.position.y += shift }
      }
      if (!overlaps) return true
    }
    return false
  }
  const overlapping = (component: Table[]) => component.some((a, index) => component.slice(index + 1).some(b => { const pairGap = gapOf() - 1, padX = padOf(a).x + padOf(b).x, padY = padOf(a).y + padOf(b).y; return Math.abs(a.position.x - b.position.x) < TABLE_NODE_WIDTH + padX + pairGap && a.position.y < b.position.y + tableNodeHeight(b.columns.length) + padY + pairGap && b.position.y < a.position.y + tableNodeHeight(a.columns.length) + padY + pairGap }))
  const relationshipLength = (component: Table[]) => schema.relationships.reduce((sum, edge) => { const a = tableById.get(edge.sourceTableId)!, b = tableById.get(edge.targetTableId)!; return component.includes(a) && component.includes(b) ? sum + Math.abs(a.position.x - b.position.x) + Math.abs(a.position.y + tableNodeHeight(a.columns.length) / 2 - b.position.y - tableNodeHeight(b.columns.length) / 2) : sum }, 0)
  for (const component of components) {
    // Stress spaces every pair by graph distance, so tables a few hops apart end up far
    // beyond any routing need. Start from shrunken stress coordinates and let the local
    // separation restore real gaps; keep the most compact converged candidate whose
    // relationships are not stretched. Deterministic: fixed factors, fixed pass budget.
    const stress = component.map(table => ({ x: table.position.x + TABLE_NODE_WIDTH / 2, y: table.position.y + tableNodeHeight(table.columns.length) / 2 }))
    const cx = stress.reduce((sum, point) => sum + point.x, 0) / stress.length, cy = stress.reduce((sum, point) => sum + point.y, 0) / stress.length
    let best: { positions: Array<{ x: number; y: number }>; score: number } | undefined
    let reference = Infinity
    // Stress is rotation-invariant; a transposed candidate suits landscape canvases when the
    // stress solution happens to come out tall.
    // Components above 40 tables keep the original single separation pass (and its compact
    // grid fallback): candidate search there costs more than it saves.
    const large = component.length > 40
    for (const transposed of large ? [] : [false, true]) for (const factor of [1, .85, .7, .55]) {
      component.forEach((table, index) => { const dx = stress[index].x - cx, dy = stress[index].y - cy; table.position = { x: cx + (transposed ? dy : dx) * factor - TABLE_NODE_WIDTH / 2, y: cy + (transposed ? dx : dy) * factor - tableNodeHeight(table.columns.length) / 2 } })
      if (!separate(component, 240) || overlapping(component)) continue
      compactComponent(component, gapOf, padOf)
      const bounds = boundsOf(component), length = relationshipLength(component)
      if (factor === 1 && !transposed) reference = length
      if (length > reference * 1.1) continue
      // Prefer compact, mildly landscape arrangements (screens and exports are wider than tall).
      const score = bounds.width * bounds.height * Math.max(1, (bounds.height / bounds.width) / .9, (bounds.width / bounds.height) / 2.2)
      // A candidate must save real space to replace the unscaled arrangement.
      if (!best || score < best.score * (factor === 1 && !transposed ? 1 : .88)) best = { positions: component.map(table => ({ ...table.position })), score }
    }
    if (best) component.forEach((table, index) => { table.position = { ...best!.positions[index] } })
    else { component.forEach((table, index) => { table.position = { x: stress[index].x - TABLE_NODE_WIDTH / 2, y: stress[index].y - tableNodeHeight(table.columns.length) / 2 } }); separate(component, 120) }
    const bounds = boundsOf(component)
    const overlaps = component.some((a, index) => component.slice(index + 1).some(b => Math.abs(a.position.x - b.position.x) < TABLE_NODE_WIDTH + gap - 1 && a.position.y < b.position.y + tableNodeHeight(b.columns.length) + gap - 1 && b.position.y < a.position.y + tableNodeHeight(a.columns.length) + gap - 1))
    if (component.length > 3 && (overlaps || Math.max(bounds.width / bounds.height, bounds.height / bounds.width) > 2.3)) {
      // A chain has no natural 2D stress solution. Fold its stable graph walk locally.
      const averageHeight = component.reduce((sum, table) => sum + tableNodeHeight(table.columns.length), 0) / component.length
      const columns = Math.max(2, Math.round(Math.sqrt(component.length * (averageHeight + gap) / (TABLE_NODE_WIDTH + gap))))
      let y = 0
      for (let start = 0; start < component.length; start += columns) {
        const row = component.slice(start, start + columns); const rowIndex = Math.floor(start / columns)
        row.forEach((table, index) => { const column = rowIndex % 2 ? columns - index - 1 : index; table.position = { x: column * (TABLE_NODE_WIDTH + gap), y: y + (column % 2) * 12 } })
        y += Math.max(...row.map(table => tableNodeHeight(table.columns.length))) + gap + 12
      }
    }
    const localBounds = boundsOf(component)
    component.forEach(table => { table.position = { x: table.position.x - localBounds.left, y: table.position.y - localBounds.top } })
  }
  // Pack disconnected groups near each other without merging their relationships.
  const componentBounds = components.map(component => ({ component, ...boundsOf(component) })).sort((a, b) => b.height - a.height || b.width - a.width || a.component[0].id.localeCompare(b.component[0].id))
  const targetWidth = Math.max(...componentBounds.map(component => component.width), Math.sqrt(componentBounds.reduce((sum, bounds) => sum + (bounds.width + gap) * (bounds.height + gap), 0) * 1.35))
  let x = 24; let y = 24; let rowHeight = 0
  for (const item of componentBounds) {
    if (x > 24 && x + item.width > targetWidth + 24) { x = 24; y += rowHeight + gap; rowHeight = 0 }
    item.component.forEach(table => { table.position = { x: Math.round(table.position.x + x), y: Math.round(table.position.y + y) } })
    x += item.width + gap; rowHeight = Math.max(rowHeight, item.height)
  }
}

export async function layoutSchema(schema: DatabaseSchema, direction: LayoutDirection, spacing = 72, satellites = false): Promise<DatabaseSchema> {
  if (!schema.tables.length) return cloneSchema(schema)
  const orderedTables = [...schema.tables].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  const cacheKey=JSON.stringify([direction,spacing,satellites,orderedTables.map(table=>[table.id,table.name,table.columns.map(column=>column.id)]),schema.relationships.map(edge=>[edge.id,edge.sourceTableId,edge.sourceColumnId,edge.targetTableId,edge.targetColumnId]).sort((a,b)=>a[0].localeCompare(b[0]))])
  const cached=positionCache.get(cacheKey)
  if(cached) {const next=cloneSchema(schema);next.tables.forEach(table=>{table.position={...cached.get(table.id)!}});next.metadata.updatedAt=new Date().toISOString();return next}
  // Layered layouts see a busy table's reserved corridor as part of its node.
  const reservations = corridorReservations(schema, Math.max(72, spacing), satellites), padOf = (id: string) => reservations.get(id) ?? { x: 0, y: 0 }
  const graph: ElkNode = {
    id: 'schemagrid-root',
    layoutOptions: {
      'elk.algorithm': direction === 'balanced' ? 'stress' : 'layered',
      'elk.direction': direction === 'horizontal' ? 'RIGHT' : 'DOWN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.separateConnectedComponents': 'true',
      'elk.spacing.componentComponent': String(spacing * 1.35),
      'elk.spacing.nodeNode': String(spacing),
      'elk.spacing.edgeEdge': String(Math.max(10, spacing * .14)),
      'elk.spacing.edgeNode': String(Math.max(20, spacing * .24)),
      'elk.layered.spacing.edgeEdgeBetweenLayers': String(Math.max(10, spacing * .16)),
      'elk.layered.spacing.edgeNodeBetweenLayers': String(Math.max(20, spacing * .26)),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(spacing * 1.45),
      'elk.layered.mergeEdges': 'false',
      'elk.layered.cycleBreaking.strategy': 'GREEDY',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.layered.thoroughness': '20',
      'elk.randomSeed': '1',
      'elk.stress.desiredEdgeLength': String(TABLE_NODE_WIDTH + spacing + 32),
      'elk.stress.iterationLimit': '120',
      'elk.stress.epsilon': '0.001',
    },
    children: orderedTables.map(table => ({
      id: table.id,
      width: TABLE_NODE_WIDTH + 2 * padOf(table.id).x,
      height: tableNodeHeight(table.columns.length) + 2 * padOf(table.id).y,
    })),
    edges: [...schema.relationships]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(relationship => ({ id: relationship.id, sources: [relationship.sourceTableId], targets: [relationship.targetTableId] })),
  }
  const elk=await getEngine()
  let timer:ReturnType<typeof setTimeout>|undefined
  const laidOut=await Promise.race([elk.layout(graph),new Promise<never>((_resolve,reject)=>{timer=setTimeout(()=>{disposeEngine();reject(new Error('Automatic layout exceeded its 15-second budget. Try a smaller schema.'))},15_000)})]).finally(()=>clearTimeout(timer))
  const positionById = new Map(laidOut.children?.map(node => [node.id, { x: Math.round((node.x ?? 0) + padOf(node.id).x), y: Math.round((node.y ?? 0) + padOf(node.id).y) }]))
  const next = cloneSchema(schema)
  next.tables.forEach(table => { const position = positionById.get(table.id); if (position) table.position = position })
  if (direction === 'balanced') balancedPlacement(next, spacing, satellites)
  next.metadata.updatedAt = new Date().toISOString()
  positionCache.set(cacheKey,new Map(next.tables.map(table=>[table.id,{...table.position}])))
  if(positionCache.size>6) positionCache.delete(positionCache.keys().next().value!)
  return next
}
