import { DatabaseSchema, LayoutDirection, Table, cloneSchema } from '../../models/schema'
import { TABLE_NODE_WIDTH, hasSatelliteHub, layoutSchema, tableNodeHeight } from './layout'
import { symbolRoomMissing } from './diagramVisuals'
import { ConnectionPort, RoutePoint, RouteRect, buildOrthogonalRoute, isSharedFieldThroat, prepareSchemaRouting, relationshipAnchorPoint, type RoutingOptions, routeIntersectsObstacles, routeMetrics, routeSegments, segmentOverlapLength } from './routing'

export type InteractionOrigin = 'INITIAL_GENERATION' | 'AUTO_LAYOUT' | 'PROJECT_RESTORE' | 'WINDOW_RESIZE' | 'USER_NODE_DRAG' | 'USER_RELATIONSHIP_EDIT' | 'PROGRAMMATIC_UPDATE'
export type SchemaRouting = ReturnType<typeof prepareSchemaRouting>
export type MeasuredDimensions = Map<string, { width: number; height: number }>
export interface GeometryDiagnostics {
  origin: InteractionOrigin
  overlappingTableIds: string[]
  blockedRelationshipIds: string[]
  intersectingRelationshipIds: string[]
  insufficientClearanceIds: string[]
  /** Relationships with an endpoint on a busy field that did not get its own fan slot (drawn individually at its row). */
  constrainedEndpointIds: string[]
  parallelOverlaps: number
  passes: number
  elapsedMs: number
  budgetExhausted: boolean
}
export interface GeometryOptions { direction: LayoutDirection; spacing: number; clearance: number; dimensions?: MeasuredDimensions; routing?: RoutingOptions }
export const tableRect = (table: Table, dimensions?: MeasuredDimensions): RouteRect => ({ id: table.id, ...table.position, width: dimensions?.get(table.id)?.width ?? TABLE_NODE_WIDTH, height: dimensions?.get(table.id)?.height ?? tableNodeHeight(table.columns.length) })
const overlap = (a: RouteRect, b: RouteRect, gap = 0) => a.x < b.x + b.width + gap - .01 && b.x < a.x + a.width + gap - .01 && a.y < b.y + b.height + gap - .01 && b.y < a.y + a.height + gap - .01
const distance = (a: RoutePoint, b: RoutePoint) => Math.hypot(a.x - b.x, a.y - b.y)

export function collisionIds(tables: Table[], tableId: string, dimensions?: MeasuredDimensions) {
  const table = tables.find(table => table.id === tableId)
  if (!table) return []
  const rect = tableRect(table, dimensions)
  return tables.filter(other => other.id !== tableId && overlap(rect, tableRect(other, dimensions))).map(other => other.id)
}

export function inspectGeometry(schema: DatabaseSchema, routing: SchemaRouting, origin: InteractionOrigin, clearance: number, dimensions?: MeasuredDimensions): GeometryDiagnostics {
  const rectangles = schema.tables.map(table => tableRect(table, dimensions)); const colliding = new Set<string>()
  for (let left = 0; left < rectangles.length; left += 1) for (let right = left + 1; right < rectangles.length; right += 1) if (overlap(rectangles[left], rectangles[right])) { colliding.add(rectangles[left].id); colliding.add(rectangles[right].id) }
  const blocked: string[] = []; const intersecting: string[] = []; const insufficient: string[] = []; let parallelOverlaps = 0
  // Only collinear segments can overlap: index earlier segments by their line (vertical x or
  // horizontal y) so each check stays local instead of scanning every earlier segment.
  const lanes = new Map<string, Array<{ id: string; segment: ReturnType<typeof routeSegments>[number] }>>()
  const laneOf = (segment: ReturnType<typeof routeSegments>[number]) => segment.a.x === segment.b.x ? `v${segment.a.x}` : segment.a.y === segment.b.y ? `h${segment.a.y}` : undefined
  for (const relationship of schema.relationships) {
    const route = routing.routes.get(relationship.id)
    if (!route || route.blocked) { blocked.push(relationship.id); continue }
    if (routeIntersectsObstacles(route.points, rectangles, 0)) intersecting.push(relationship.id)
    // Only tables within `clearance` of the route's bounds can violate clearance.
    const xs = route.points.map(point => point.x), ys = route.points.map(point => point.y)
    const left = Math.min(...xs) - clearance, right = Math.max(...xs) + clearance, top = Math.min(...ys) - clearance, bottom = Math.max(...ys) + clearance
    const nearby = rectangles.filter(rect => rect.id !== relationship.sourceTableId && rect.id !== relationship.targetTableId && rect.x < right && rect.x + rect.width > left && rect.y < bottom && rect.y + rect.height > top)
    if (nearby.length && routeMetrics(route.points, nearby, 0).minimumClearance < clearance - .1) insufficient.push(relationship.id)
    // An endpoint whose stub cannot hold its cardinality symbol lacks clearance too: the symbol
    // would not be drawn, so the arrangement is reported and offered for repair instead.
    else if (symbolRoomMissing(schema, relationship, route)) insufficient.push(relationship.id)
    const segments = routeSegments(route.points), ports = routing.ports.get(relationship.id)!
    for (const segment of segments) for (const other of lanes.get(laneOf(segment) ?? '') ?? []) {
      if (segmentOverlapLength(segment, other.segment) <= .001) continue
      // Explicitly allocated shared trunks/throats of one field group are not defects.
      const right = routing.ports.get(other.id)!
      if (![ports.source, ports.target].some(a => [right.source, right.target].some(b => isSharedFieldThroat(segment, other.segment, a, b)))) parallelOverlaps++
    }
    for (const segment of segments) { const key = laneOf(segment); if (key) { const lane = lanes.get(key) ?? []; lane.push({ id: relationship.id, segment }); lanes.set(key, lane) } }
  }
  return { origin, overlappingTableIds: [...colliding].sort(), blockedRelationshipIds: blocked.sort(), intersectingRelationshipIds: intersecting.sort(), insufficientClearanceIds: insufficient.sort(), constrainedEndpointIds: [...new Set(routing.constrained.map(item => item.relationshipId))].sort(), parallelOverlaps, passes: 0, elapsedMs: 0, budgetExhausted: false }
}

export const hasHardConflicts = (diagnostics: GeometryDiagnostics) => diagnostics.overlappingTableIds.length > 0 || diagnostics.blockedRelationshipIds.length > 0 || diagnostics.intersectingRelationshipIds.length > 0 || diagnostics.insufficientClearanceIds.length > 0
const score = (diagnostics: GeometryDiagnostics) => diagnostics.overlappingTableIds.length * 100000 + diagnostics.intersectingRelationshipIds.length * 100000 + diagnostics.blockedRelationshipIds.length * 10000 + diagnostics.insufficientClearanceIds.length * 1000 + diagnostics.constrainedEndpointIds.length * 500 + diagnostics.parallelOverlaps

function placementCandidates(tables: Table[], tableId: string, desired: RoutePoint, gap: number, dimensions?: MeasuredDimensions, radius = 540) {
  const table = tables.find(table => table.id === tableId)
  if (!table) return []
  const own = tableRect(table, dimensions); const others = tables.filter(table => table.id !== tableId).map(table => tableRect(table, dimensions))
  const candidates: RoutePoint[] = [desired]
  // Project to the nearest local obstacle boundaries before considering a coarser search.
  for (const other of others) {
    if (distance(desired, other) > radius + Math.max(other.width, other.height)) continue
    const xs = [other.x - own.width - gap, other.x + other.width + gap]
    const ys = [other.y - own.height - gap, other.y + other.height + gap]
    candidates.push(...xs.map(x => ({ x, y: desired.y })), ...ys.map(y => ({ x: desired.x, y })), ...xs.flatMap(x => ys.map(y => ({ x, y }))))
  }
  for (const offset of [48, 96, 160, 240, 360, 520]) for (const [x, y] of [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[1,-1],[-1,1],[1,1]]) candidates.push({ x: desired.x + x * offset, y: desired.y + y * offset })
  const unique = new Map(candidates.map(point => { const rounded = { x: Math.round(point.x), y: Math.round(point.y) }; return [`${rounded.x}:${rounded.y}`, rounded] as const }))
  return [...unique.values()].filter(point => distance(point, desired) <= radius && !others.some(other => overlap({ ...own, ...point }, other, gap))).sort((a, b) => distance(a, desired) - distance(b, desired) || a.x - b.x || a.y - b.y).slice(0, 32)
}

export function safeDropPosition(tables: Table[], tableId: string, desired: RoutePoint, original: RoutePoint, dimensions?: MeasuredDimensions) {
  const moved = tables.map(table => table.id === tableId ? { ...table, position: desired } : table)
  if (!collisionIds(moved, tableId, dimensions).length) return { position: desired, snapped: false, reverted: false }
  const candidates = placementCandidates(moved, tableId, desired, 20, dimensions)
  if (candidates[0]) return { position: candidates[0], snapped: true, reverted: false }
  return { position: original, snapped: false, reverted: true }
}

function moveTable(schema: DatabaseSchema, tableId: string, position: RoutePoint) {
  return {...schema,metadata:{...schema.metadata},tables:schema.tables.map(table=>table.id===tableId?{...table,position:{...position}}:table)}
}

/** No global re-layout: only invalid/eligible tables are moved, within a bounded local radius. */
export function repairGeometry(schema: DatabaseSchema, options: GeometryOptions, origin: InteractionOrigin, movableIds?: Set<string>) {
  const started = performance.now(); const budgetMs = 350; const maxPasses = 3
  let best = cloneSchema(schema); let routing = prepareSchemaRouting(best.tables, best.relationships, options.direction, options.clearance, options.routing)
  let diagnostics = inspectGeometry(best, routing, origin, options.clearance, options.dimensions); let passes = 0
  for (; passes < maxPasses && hasHardConflicts(diagnostics); passes += 1) {
    if (performance.now() - started > budgetMs) break
    const eligible = new Set(diagnostics.overlappingTableIds)
    // Restore valid saved positions; blocked routes that cannot be locally rerouted stay in diagnostics.
    if (origin !== 'PROJECT_RESTORE') for (const relationship of best.relationships) if (diagnostics.blockedRelationshipIds.includes(relationship.id) || diagnostics.insufficientClearanceIds.includes(relationship.id)) { eligible.add(relationship.sourceTableId); eligible.add(relationship.targetTableId) }
    const ids = [...eligible].filter(id => !movableIds || movableIds.has(id)).sort()
    let improved = false
    for (const id of ids) {
      const table = best.tables.find(table => table.id === id)!
      const candidates = placementCandidates(best.tables, id, table.position, Math.max(24, options.clearance * 2 + 12), options.dimensions)
      for (const point of candidates) {
        if (performance.now() - started > budgetMs) break
        if (distance(point, table.position) < .1) continue
        const candidate = moveTable(best, id, point)
        const candidateRouting = prepareSchemaRouting(candidate.tables, candidate.relationships, options.direction, options.clearance, options.routing)
        const candidateDiagnostics = inspectGeometry(candidate, candidateRouting, origin, options.clearance, options.dimensions)
        if (score(candidateDiagnostics) >= score(diagnostics)) continue
        best = candidate; routing = candidateRouting; diagnostics = candidateDiagnostics; improved = true; break
      }
      if (!hasHardConflicts(diagnostics) || performance.now() - started > budgetMs) break
    }
    if (!improved) break
  }
  diagnostics = { ...diagnostics, passes, elapsedMs: Math.round(performance.now() - started), budgetExhausted: hasHardConflicts(diagnostics) && (passes >= maxPasses || performance.now() - started > budgetMs) }
  return { schema: best, routing, diagnostics }
}

/** Compares arrangements: hard conflicts first, then field endpoints that could not receive their
 * own fan slot, then unintended parallel overlaps. */
const quality = (result: { diagnostics: GeometryDiagnostics }) => score(result.diagnostics)
/** Opens a routing corridor beside every table side whose referenced field could not fan all of its
 * relationships individually. Space is inserted next to that side: every table entirely beyond it
 * shifts outward by the missing width (and, where a table still blocks the fan's height, every table
 * entirely above or below shifts too). Relative arrangement and manual alignment are preserved, the
 * crowded table itself never moves, and monotone shifts cannot create overlaps. Bounded passes. */
export function makeRoomForCrowdedFields(schema: DatabaseSchema, options: GeometryOptions, origin: InteractionOrigin) {
  let current = schema, routing = prepareSchemaRouting(current.tables, current.relationships, options.direction, options.clearance, options.routing)
  let diagnostics = inspectGeometry(current, routing, origin, options.clearance, options.dimensions)
  for (let pass = 0; pass < (schema.tables.length > 60 ? 2 : 3) && routing.constrained.length; pass++) {
    const tables = current.tables.map(table => ({ ...table, position: { ...table.position } }))
    const sides = [...new Map(routing.constrained.map(item => [JSON.stringify([item.tableId, item.columnId, item.side]), item])).values()].sort((a, b) => a.fanGroup.localeCompare(b.fanGroup))
    for (const item of sides) {
      const table = tables.find(entry => entry.id === item.tableId)!, rect = tableRect(table, options.dimensions)
      const count = current.relationships.reduce((sum, edge) => sum + (['source', 'target'] as const).filter(endpoint => (endpoint === 'source' ? edge.sourceTableId : edge.targetTableId) === item.tableId && (endpoint === 'source' ? edge.sourceColumnId : edge.targetColumnId) === item.columnId && routing.ports.get(edge.id)?.[endpoint].side === item.side).length, 0)
      // Nested elbows, the symbol stub, one channel per relationship, and clearance on both sides.
      const need = 24 + EDGE_CHANNEL * Math.floor((count - 1) / 2) + 36 + EDGE_CHANNEL * count + 2 * options.clearance
      const row = relationshipAnchorPoint(table, item.columnId, item.side).y, half = count * 13 + options.clearance
      const top = Math.min(rect.y, row - half), bottom = Math.max(rect.y + rect.height, row + half)
      const right = item.side === 'right', rects = tables.filter(entry => entry.id !== table.id).map(entry => ({ table: entry, rect: tableRect(entry, options.dimensions) }))
      const beyond = (other: RouteRect) => right ? other.x >= rect.x + rect.width - 1 : other.x + other.width <= rect.x + 1
      const facing = rects.filter(({ rect: other }) => beyond(other) && other.y < bottom && other.y + other.height > top)
      const gap = Math.min(Infinity, ...facing.map(({ rect: other }) => right ? other.x - rect.x - rect.width : rect.x - other.x - other.width))
      if (gap < need) for (const { table: other, rect: box } of rects) if (beyond(box)) other.position.x += (right ? 1 : -1) * (need - gap)
      // Tables beside the corridor (above or below the crowded table) that still cut the fan's height.
      const zone = { x: right ? rect.x + rect.width : rect.x - need, width: need, y: top, height: bottom - top }
      const blockers = rects.map(({ table: other }) => ({ table: other, rect: tableRect(other, options.dimensions) })).filter(({ rect: other }) => other.x < zone.x + zone.width && other.x + other.width > zone.x && other.y < zone.y + zone.height && other.y + other.height > zone.y)
      const lift = Math.max(0, ...blockers.filter(({ rect: other }) => other.y + other.height / 2 < row).map(({ rect: other }) => other.y + other.height + options.clearance - top))
      const drop = Math.max(0, ...blockers.filter(({ rect: other }) => other.y + other.height / 2 >= row).map(({ rect: other }) => bottom + options.clearance - other.y))
      for (const { table: other } of rects) {
        const box = tableRect(other, options.dimensions)
        if (lift && box.y + box.height <= rect.y + 1) other.position.y -= lift
        if (drop && box.y >= rect.y + rect.height - 1) other.position.y += drop
      }
    }
    const next = { ...current, metadata: { ...current.metadata }, tables }
    const nextRouting = prepareSchemaRouting(next.tables, next.relationships, options.direction, options.clearance, options.routing)
    const nextDiagnostics = inspectGeometry(next, nextRouting, origin, options.clearance, options.dimensions)
    if (score(nextDiagnostics) >= score(diagnostics)) break
    current = next; routing = nextRouting; diagnostics = nextDiagnostics
  }
  return { schema: current, routing, diagnostics }
}
const EDGE_CHANNEL = 14

export async function layoutAndRepair(schema: DatabaseSchema, options: GeometryOptions, origin: InteractionOrigin) {
  const started = performance.now()
  let result = await arrange(schema, options, origin, false)
  // A key referenced 24+ times: routes to the far side of its ring pass between the surrounding
  // tables. Padding those tables usually removes most shared corridor segments, but not on every
  // diagram, so both finished arrangements are compared and the better one is kept (up to 60 tables).
  // A flawless default arrangement cannot be beaten, so it skips the second layout.
  if (schema.tables.length <= 60 && quality(result) > 0 && hasSatelliteHub(schema)) {
    const padded = await arrange(schema, options, origin, true)
    if (quality(padded) < quality(result)) result = padded
  }
  return { ...result, diagnostics: { ...result.diagnostics, elapsedMs: Math.round(performance.now() - started) } }
}

async function arrange(schema: DatabaseSchema, options: GeometryOptions, origin: InteractionOrigin, satellites: boolean) {
  let result = repairGeometry(await layoutSchema(schema, options.direction, options.spacing, satellites), options, origin)
  // Bounded spacing retries. Layout already reserves corridors around busy tables; when a busy
  // field still cannot fan every relationship individually, or hard conflicts remain, the whole
  // arrangement is redone with wider corridors. The diagram grows instead of hiding anything.
  // Gated by size, not elapsed time, so repeating Auto Layout yields the same arrangement.
  for (const extra of [80, 176]) {
    const crowded = result.diagnostics.constrainedEndpointIds.length > 0 && schema.tables.length <= 60
    if (!crowded && !(hasHardConflicts(result.diagnostics) && schema.tables.length <= 100 && extra === 80)) break
    const retry = repairGeometry(await layoutSchema(schema, options.direction, Math.min(320, options.spacing + extra), satellites), options, origin)
    if (quality(retry) < quality(result)) result = retry
  }
  // Anything still crowded gets a local corridor (any diagram size): space is inserted, never hidden.
  if (result.diagnostics.constrainedEndpointIds.length) {
    const opened = makeRoomForCrowdedFields(result.schema, options, origin)
    if (quality(opened) < quality(result)) result = { ...opened, diagnostics: { ...opened.diagnostics, passes: result.diagnostics.passes } }
  }
  return result
}

export function finalizeManualMove(schema: DatabaseSchema, tableId: string, desired: RoutePoint, original: RoutePoint, options: GeometryOptions) {
  const drop = safeDropPosition(schema.tables, tableId, desired, original, options.dimensions)
  const next = moveTable(schema, tableId, drop.position); next.metadata.updatedAt = new Date().toISOString()
  const routing = prepareSchemaRouting(next.tables, next.relationships, options.direction, options.clearance, options.routing)
  const diagnostics = inspectGeometry(next, routing, 'USER_NODE_DRAG', options.clearance, options.dimensions)
  return { ...drop, schema: next, routing, diagnostics }
}

export function affectedDragConflicts(before: GeometryDiagnostics, after: GeometryDiagnostics) {
  return after.blockedRelationshipIds.some(id => !before.blockedRelationshipIds.includes(id)) || after.intersectingRelationshipIds.some(id => !before.intersectingRelationshipIds.includes(id)) || after.insufficientClearanceIds.some(id => !before.insufficientClearanceIds.includes(id)) || after.overlappingTableIds.length > 0
}

/** Reuse all routes except edges attached to, or obstructed by, the moving node. */
export function previewDragRouting(schema: DatabaseSchema, baseline: SchemaRouting, tableId: string, position: RoutePoint, options: GeometryOptions): SchemaRouting {
  const tables = schema.tables.map(table => table.id === tableId ? { ...table, position } : table)
  const tableById = new Map(tables.map(table => [table.id, table])); const obstacles = tables.map(table => tableRect(table, options.dimensions))
  const movedRect = obstacles.find(rect => rect.id === tableId)!
  const affected = new Set(schema.relationships.filter(relationship => relationship.sourceTableId === tableId || relationship.targetTableId === tableId || routeIntersectsObstacles(baseline.routes.get(relationship.id)?.points ?? [], [movedRect], options.clearance)).map(relationship => relationship.id))
  const routes = new Map(baseline.routes); const ports = new Map(baseline.ports)
  const occupied = [...routes].filter(([id]) => !affected.has(id)).flatMap(([, route]) => routeSegments(route.points))
  for (const relationship of schema.relationships) {
    if (!affected.has(relationship.id)) continue
    const port = baseline.ports.get(relationship.id); const source = tableById.get(relationship.sourceTableId); const target = tableById.get(relationship.targetTableId)
    if (!port || !source || !target) continue
    const sourcePoint = relationshipAnchorPoint(source, relationship.sourceColumnId, port.source.side, port.source.offset); const targetPoint = relationshipAnchorPoint(target, relationship.targetColumnId, port.target.side, port.target.offset)
    const translate = (old: ConnectionPort, point: RoutePoint): ConnectionPort => ({ ...old, point, fan: old.fan && { points: old.fan.points.map(value => ({ x: value.x + point.x - old.point.x, y: value.y + point.y - old.point.y })) } })
    const sourcePort = translate(port.source, sourcePoint); const targetPort = translate(port.target, targetPoint)
    ports.set(relationship.id, { source: sourcePort, target: targetPort })
  }
  for (const relationship of schema.relationships) {
    if (!affected.has(relationship.id)) continue
    const pair = ports.get(relationship.id); if (!pair) continue
    const route = buildOrthogonalRoute({ source: pair.source.point, target: pair.target.point, sourceFan: pair.source.fan, targetFan: pair.target.fan, sourceTableId: relationship.sourceTableId, targetTableId: relationship.targetTableId, sourceSide: pair.source.side, targetSide: pair.target.side, clearance: options.clearance, slots: baseline.slots.get(relationship.id)!, obstacles, occupiedSegments: occupied })
    routes.set(relationship.id, route); occupied.push(...routeSegments(route.points))
  }
  // A translated fan slot that no longer clears its neighbors returns to its own row port for this
  // preview frame (never to a shared one); the drop recomputes the full allocation.
  const released = new Set<string>()
  for (const relationship of schema.relationships) {
    const pair = affected.has(relationship.id) ? ports.get(relationship.id) : undefined; if (!pair) continue
    let next = pair
    for (const endpoint of ['source', 'target'] as const) {
      const port = next[endpoint]; if (!port.fan || routes.get(relationship.id)?.markerAnchors?.[endpoint]) continue
      const table = tableById.get(endpoint === 'source' ? relationship.sourceTableId : relationship.targetTableId)!, offset = port.rowOffset ?? 0
      next = { ...next, [endpoint]: { ...port, fan: undefined, fanGroup: undefined, offset, point: relationshipAnchorPoint(table, endpoint === 'source' ? relationship.sourceColumnId : relationship.targetColumnId, port.side, offset) } }
    }
    if (next !== pair) { ports.set(relationship.id, next); released.add(relationship.id) }
  }
  if (released.size) {
    const reserved = [...routes].filter(([id]) => !released.has(id)).flatMap(([, route]) => routeSegments(route.points))
    for (const edge of schema.relationships) if (released.has(edge.id)) {
      const pair = ports.get(edge.id)!
      const route = buildOrthogonalRoute({ source: pair.source.point, target: pair.target.point, sourceFan: pair.source.fan, targetFan: pair.target.fan, sourceTableId: edge.sourceTableId, targetTableId: edge.targetTableId, sourceSide: pair.source.side, targetSide: pair.target.side, clearance: options.clearance, slots: baseline.slots.get(edge.id)!, obstacles, occupiedSegments: reserved })
      routes.set(edge.id, route); reserved.push(...routeSegments(route.points))
    }
    occupied.length = 0; for (const route of routes.values()) occupied.push(...routeSegments(route.points))
  }
  return { ...baseline, routes, ports, obstacles, occupied }
}
