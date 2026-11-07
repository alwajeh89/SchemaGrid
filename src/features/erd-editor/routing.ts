import { LayoutDirection, Relationship, Table } from '../../models/schema'
import { TABLE_HEADER_HEIGHT, TABLE_NODE_WIDTH, TABLE_ROW_HEIGHT, tableNodeHeight } from './layout'
import { markerEnvelope } from './markerEnvelope'
import { relationshipNotation } from './relationshipNotation'

export interface RoutePoint { x: number; y: number }
export interface RouteRect { id: string; x: number; y: number; width: number; height: number }
/** `weight` scales the cost of crossing this occupied segment (a reserved endpoint-symbol stub). */
export interface RouteSegment { a: RoutePoint; b: RoutePoint; weight?: number }
export interface EdgeRouteSlots { source: number; target: number; corridor: number }
export type RouteSide = 'left' | 'right' | 'top' | 'bottom'
export interface AnchorSides { source: RouteSide; target: RouteSide }
export interface MarkerAnchor { point: RoutePoint; segmentIndex: number; along: number; available: number }
export interface RouteResult { points: RoutePoint[]; label: RoutePoint; blocked: boolean; markerAnchors?: Partial<Record<'source' | 'target', MarkerAnchor>> }
export interface FanOut { points: RoutePoint[] }
/** `rowOffset` is the endpoint's own position within its field row. A fanned endpoint leaves the
 * row through a short elbow to its own outer slot; one that cannot fan returns to `rowOffset`. */
export interface ConnectionPort { point: RoutePoint; side: RouteSide; offset: number; rowOffset?: number; fan?: FanOut; fanGroup?: string }
export interface RelationshipPorts { source: ConnectionPort; target: ConnectionPort }
/** A field endpoint that could not receive a collision-free individual fan slot. It keeps its own
 * row port and route (never a shared or collapsed one) and is reported so layout can make room. */
export interface ConstrainedEndpoint { relationshipId: string; endpoint: 'source' | 'target'; tableId: string; columnId: string; side: RouteSide; fanGroup: string }

const fieldKey = (tableId: string, columnId: string) => JSON.stringify([tableId, columnId])

// Graph units, independent of zoom/theme. A field referenced from one side by at least
// `highDegreeThreshold` relationships is allocated an adaptive fan: every relationship keeps its own
// elbow, lane, endpoint symbol and hit target. Nothing is ever collapsed or summarized.
// `maxDepth` / `maxLeaderLength` are base reaches; `fanReach` grows them with the group's size.
export const FAN_OUT_SETTINGS = Object.freeze({ highDegreeThreshold: 2, markerSpacing: 24, markerClearance: 14, channelSpacing: 14, maxDepth: 224, maxLeaderLength: 320 })
export type FanOutSettings = { -readonly [K in keyof typeof FAN_OUT_SETTINGS]: number }
export type RoutingOptions = Partial<FanOutSettings>
/** Reach of a fan with `count` endpoints on one side: nested elbows step out one channel per rank
 * and the outermost leader travels half the fan's height, so no group is too large to show. */
export function fanReach(count: number, pitch: number, settings: Pick<FanOutSettings, 'channelSpacing' | 'maxDepth' | 'maxLeaderLength'> = FAN_OUT_SETTINGS) {
  const half = Math.ceil(Math.max(1, count) / 2)
  const depth = Math.max(settings.maxDepth, 24 + half * settings.channelSpacing + 56)
  return { depth, leader: Math.max(settings.maxLeaderLength, depth + half * pitch + 48) }
}

export const EDGE_LANE_GAP = 14
/** A default symbol envelope (12) plus marker clearance (14): two split row ports this far apart never touch. */
const SPLIT_ROW_PITCH = 26
// Reserve a straight section for the endpoint glyph (8–28px) before the first bend.
export const MIN_MARKER_STUB = 36
const BEND_COST = 22
const CROSSING_COST = 48
const EPSILON = .001
const keyOf = (point: RoutePoint) => `${point.x}:${point.y}`
const halfPixel = (value: number) => Math.round(value * 2) / 2
const manhattan = (a: RoutePoint, b: RoutePoint) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
export const routeSegments = (points: RoutePoint[]): RouteSegment[] => points.slice(1).map((point, index) => ({ a: points[index], b: point }))
/** Only an explicitly allocated common field leader may be treated as a shared throat. */
export function isSharedFieldThroat(left: RouteSegment, right: RouteSegment, a: ConnectionPort, b: ConnectionPort) {
  // Only the short horizontal throat between the field row and a fan's own elbow may coincide.
  if (!a.fan || !b.fan || !a.fanGroup || a.fanGroup !== b.fanGroup || manhattan(a.point, b.point) > EPSILON) return false
  if (left.a.y !== a.point.y || left.b.y !== a.point.y || right.a.y !== a.point.y || right.b.y !== a.point.y) return false
  const low = Math.max(Math.min(left.a.x, left.b.x), Math.min(right.a.x, right.b.x)), high = Math.min(Math.max(left.a.x, left.b.x), Math.max(right.a.x, right.b.x))
  return high > low && [a, b].every(port => { const end = port.fan?.points[1] ?? exitPoint(port.point, port.side, MIN_MARKER_STUB); return low >= Math.min(port.point.x, end.x) - EPSILON && high <= Math.max(port.point.x, end.x) + EPSILON })
}
const compactPoints = (points: RoutePoint[]) => {
  const result: RoutePoint[] = []
  for (const point of points) {
    if (result.length && manhattan(result[result.length - 1], point) < EPSILON) continue
    while (result.length > 1) {
      const previous = result[result.length - 1]; const before = result[result.length - 2]
      if ((previous.x === before.x && previous.x === point.x) || (previous.y === before.y && previous.y === point.y)) result.pop()
      else break
    }
    result.push(point)
  }
  return result
}

export function relationshipAnchorSides(relationships: Relationship[], tables: Table[]) {
  const tableById = new Map(tables.map(table => [table.id, table]))
  return new Map(relationships.map(relationship => {
    const source = tableById.get(relationship.sourceTableId); const target = tableById.get(relationship.targetTableId)
    if (!source || !target) return [relationship.id, { source: 'right', target: 'left' } satisfies AnchorSides]
    if (source.id === target.id) return [relationship.id, { source: 'right', target: 'right' } satisfies AnchorSides]
    const sourceCenter = { x: source.position.x + TABLE_NODE_WIDTH / 2, y: source.position.y + tableNodeHeight(source.columns.length) / 2 }
    const targetCenter = { x: target.position.x + TABLE_NODE_WIDTH / 2, y: target.position.y + tableNodeHeight(target.columns.length) / 2 }
    const horizontalGap = Math.abs(targetCenter.x - sourceCenter.x) - TABLE_NODE_WIDTH
    // Even vertically stacked tables use actual field rows, not arbitrary header/footer ports.
    // A shared outside side keeps these routes local without traversing either table body.
    const sides: AnchorSides = horizontalGap >= 52
      ? targetCenter.x >= sourceCenter.x ? { source: 'right', target: 'left' } : { source: 'left', target: 'right' }
      : targetCenter.x > sourceCenter.x ? { source: 'left', target: 'left' } : { source: 'right', target: 'right' }
    return [relationship.id, sides]
  }))
}

export function relationshipRouteSlots(relationships: Relationship[], tables: Table[], _direction: LayoutDirection, chosenSides?: Map<string, AnchorSides>) {
  const sides = chosenSides ?? relationshipAnchorSides(relationships, tables)
  const tableById = new Map(tables.map(table => [table.id, table]))
  // Incoming and outgoing connectors share the same channel allocator. Separate source/target
  // ranks used to put two unrelated relationships into the exact same side corridor.
  const ranks = new Map<string, number>(); const groups = new Map<string, Array<{ relationship: Relationship; endpoint: 'source' | 'target' }>>()
  for (const relationship of relationships) for (const endpoint of ['source', 'target'] as const) {
      const tableId = endpoint === 'source' ? relationship.sourceTableId : relationship.targetTableId
      const side = sides.get(relationship.id)![endpoint]; const key = `${tableId}:${side}`
      const group = groups.get(key) ?? []; group.push({ relationship, endpoint }); groups.set(key, group)
  }
  for (const group of groups.values()) {
      const position = ({ relationship, endpoint }: typeof group[number]) => {
        const table = tableById.get(endpoint === 'source' ? relationship.targetTableId : relationship.sourceTableId)
        const side = sides.get(relationship.id)![endpoint]
        return side === 'left' || side === 'right' ? table?.position.y ?? 0 : table?.position.x ?? 0
      }
      group.sort((a, b) => position(a) - position(b) || a.relationship.id.localeCompare(b.relationship.id) || a.endpoint.localeCompare(b.endpoint)).forEach(({ relationship, endpoint }, index) => ranks.set(`${relationship.id}:${endpoint}`, index * EDGE_LANE_GAP))
  }
  const corridor = new Map<string, number>(); const pairs = new Map<string, Relationship[]>()
  for (const relationship of relationships) {
    const pair = [relationship.sourceTableId, relationship.targetTableId].sort().join(':')
    pairs.set(pair, [...(pairs.get(pair) ?? []), relationship])
  }
  for (const group of pairs.values()) group.sort((a, b) => a.id.localeCompare(b.id)).forEach((relationship, index) => corridor.set(relationship.id, Math.max(-48, Math.min(48, (index - (group.length - 1) / 2) * EDGE_LANE_GAP))))
  return new Map(relationships.map(relationship => [relationship.id, { source: ranks.get(`${relationship.id}:source`) ?? 0, target: ranks.get(`${relationship.id}:target`) ?? 0, corridor: corridor.get(relationship.id) ?? 0 } satisfies EdgeRouteSlots]))
}

function relationshipPortOffsets(relationships: Relationship[], anchors: Map<string, AnchorSides>, tableById?: Map<string, Table>) {
  const groups = new Map<string, Array<{ id: string; endpoint: 'source' | 'target'; position: number }>>()
  for (const item of relationships) for (const endpoint of ['source', 'target'] as const) {
    const key = JSON.stringify([endpoint === 'source' ? item.sourceTableId : item.targetTableId, endpoint === 'source' ? item.sourceColumnId : item.targetColumnId, anchors.get(item.id)?.[endpoint]])
    const remote = tableById?.get(endpoint === 'source' ? item.targetTableId : item.sourceTableId)
    const column = endpoint === 'source' ? item.targetColumnId : item.sourceColumnId
    const side = anchors.get(item.id)?.[endpoint === 'source' ? 'target' : 'source'] ?? 'left'
    const point = remote && relationshipAnchorPoint(remote, column, side)
    const position = point ? side === 'left' || side === 'right' ? point.y : point.x : 0
    const group = groups.get(key) ?? []; group.push({ id: item.id, endpoint, position }); groups.set(key, group)
  }
  const offsets = new Map<string, number>()
  for (const group of groups.values()) {
    group.sort((a, b) => a.position - b.position || a.id.localeCompare(b.id) || a.endpoint.localeCompare(b.endpoint))
    // Two references split the row into two ports one whole symbol pitch apart (±13 of a 32px row),
    // so each leaves straight with its own symbol and no shared throat; larger groups fan out.
    const step = group.length === 2 ? SPLIT_ROW_PITCH : Math.min(10, 24 / Math.max(1, group.length - 1))
    // Half-pixel offsets are exact in binary floating point, so routing does not depend on where
    // the diagram sits (a fractional offset's last bits would change with the absolute position).
    group.forEach((item, index) => offsets.set(`${item.id}:${item.endpoint}`, halfPixel((index - (group.length - 1) / 2) * step)))
  }
  return offsets
}

export function relationshipPortOffset(relationship: Relationship, endpoint: 'source' | 'target', side: RouteSide, relationships: Relationship[], anchors: Map<string, AnchorSides>) {
  // Keep this public helper for callers; the full graph computes this index once, not O(E²).
  if (anchors.get(relationship.id)?.[endpoint] !== side) return 0
  return relationshipPortOffsets(relationships, anchors).get(`${relationship.id}:${endpoint}`) ?? 0
}

export function relationshipAnchorPoint(table: Table, columnId: string, side: RouteSide, offset = 0): RoutePoint {
  const columnIndex = Math.max(0, table.columns.findIndex(column => column.id === columnId))
  if (side === 'left' || side === 'right') return { x: table.position.x + (side === 'right' ? TABLE_NODE_WIDTH : 0), y: table.position.y + TABLE_HEADER_HEIGHT + (columnIndex + .5) * TABLE_ROW_HEIGHT + offset }
  return { x: table.position.x + ((columnIndex + 1) / (table.columns.length + 1)) * TABLE_NODE_WIDTH + offset, y: table.position.y + (side === 'bottom' ? tableNodeHeight(table.columns.length) : 0) }
}

// Endpoint bodies remain obstacles. Only their direct outward anchor stubs are exempted.
export const routingObstacles = (tables: Table[], _excludedIds: string[] = []): RouteRect[] => tables.map(table => ({ id: table.id, x: table.position.x, y: table.position.y, width: TABLE_NODE_WIDTH, height: tableNodeHeight(table.columns.length) }))

function segmentHitsRect(a: RoutePoint, b: RoutePoint, rect: RouteRect, clearance: number) {
  const left = rect.x - clearance; const right = rect.x + rect.width + clearance; const top = rect.y - clearance; const bottom = rect.y + rect.height + clearance
  if (a.x === b.x) return a.x > left + EPSILON && a.x < right - EPSILON && Math.max(a.y, b.y) > top + EPSILON && Math.min(a.y, b.y) < bottom - EPSILON
  if (a.y === b.y) return a.y > top + EPSILON && a.y < bottom - EPSILON && Math.max(a.x, b.x) > left + EPSILON && Math.min(a.x, b.x) < right - EPSILON
  return true
}

export function routeIntersectsObstacles(points: RoutePoint[], obstacles: RouteRect[], clearance: number) { return routeSegments(points).some(segment => obstacles.some(rect => segmentHitsRect(segment.a, segment.b, rect, clearance))) }

function segmentsCross(left: RouteSegment, right: RouteSegment) {
  const leftVertical = left.a.x === left.b.x; const rightVertical = right.a.x === right.b.x
  if (leftVertical === rightVertical) return false
  const vertical = leftVertical ? left : right; const horizontal = leftVertical ? right : left
  return vertical.a.x > Math.min(horizontal.a.x, horizontal.b.x) + EPSILON && vertical.a.x < Math.max(horizontal.a.x, horizontal.b.x) - EPSILON && horizontal.a.y > Math.min(vertical.a.y, vertical.b.y) + EPSILON && horizontal.a.y < Math.max(vertical.a.y, vertical.b.y) - EPSILON
}

/** Length shared by two collinear segments (0 when they are not on the same line). */
export const segmentOverlapLength = (left: RouteSegment, right: RouteSegment) => parallelOverlap(left, right)
function parallelOverlap(left: RouteSegment, right: RouteSegment, gap = 0) {
  if (left.a.x === left.b.x && right.a.x === right.b.x && Math.abs(left.a.x - right.a.x) <= gap + EPSILON) return Math.max(0, Math.min(Math.max(left.a.y, left.b.y), Math.max(right.a.y, right.b.y)) - Math.max(Math.min(left.a.y, left.b.y), Math.min(right.a.y, right.b.y)))
  if (left.a.y === left.b.y && right.a.y === right.b.y && Math.abs(left.a.y - right.a.y) <= gap + EPSILON) return Math.max(0, Math.min(Math.max(left.a.x, left.b.x), Math.max(right.a.x, right.b.x)) - Math.max(Math.min(left.a.x, left.b.x), Math.min(right.a.x, right.b.x)))
  return 0
}

function exitPoint(point: RoutePoint, side: RouteSide, distance: number): RoutePoint {
  if (side === 'left') return { x: point.x - distance, y: point.y }
  if (side === 'right') return { x: point.x + distance, y: point.y }
  if (side === 'top') return { x: point.x, y: point.y - distance }
  return { x: point.x, y: point.y + distance }
}

interface SearchState { id: number; direction: number; cost: number; estimate: number; parent?: SearchState }
class SearchHeap {
  private items: SearchState[] = []
  private less(a: SearchState, b: SearchState) { return a.estimate < b.estimate || (a.estimate === b.estimate && (a.cost < b.cost || (a.cost === b.cost && a.id * 3 + a.direction < b.id * 3 + b.direction))) }
  push(value: SearchState) {
    this.items.push(value); let index = this.items.length - 1
    while (index > 0) { const parent = (index - 1) >> 1; if (!this.less(value, this.items[parent])) break; this.items[index] = this.items[parent]; index = parent }
    this.items[index] = value
  }
  pop() {
    const first = this.items[0]; const last = this.items.pop()
    if (!last || !this.items.length) return first
    let index = 0
    while (index * 2 + 1 < this.items.length) {
      const left = index * 2 + 1; const right = left + 1; const child = right < this.items.length && this.less(this.items[right], this.items[left]) ? right : left
      if (!this.less(this.items[child], last)) break
      this.items[index] = this.items[child]; index = child
    }
    this.items[index] = last; return first
  }
  get length() { return this.items.length }
}

function localRoute(start: RoutePoint, end: RoutePoint, obstacles: RouteRect[], clearance: number, lane: number, occupied: RouteSegment[], margin: number, sourceSide: RouteSide, targetSide: RouteSide, crossingCost: number): RoutePoint[] | undefined {
  const region = { left: Math.min(start.x, end.x) - margin, right: Math.max(start.x, end.x) + margin, top: Math.min(start.y, end.y) - margin, bottom: Math.max(start.y, end.y) + margin }
  const localObstacles = obstacles.filter(rect => rect.x + rect.width + clearance >= region.left && rect.x - clearance <= region.right && rect.y + rect.height + clearance >= region.top && rect.y - clearance <= region.bottom)
  const inside = (point: RoutePoint) => localObstacles.some(rect => point.x > rect.x - clearance + EPSILON && point.x < rect.x + rect.width + clearance - EPSILON && point.y > rect.y - clearance + EPSILON && point.y < rect.y + rect.height + clearance - EPSILON)
  if (inside(start) || inside(end)) return undefined
  const xs = new Set([start.x, end.x, (start.x + end.x) / 2 + lane, region.left, region.right]); const ys = new Set([start.y, end.y, (start.y + end.y) / 2 + lane, region.top, region.bottom])
  for (const rect of localObstacles) { xs.add(rect.x - clearance); xs.add(rect.x + rect.width + clearance); ys.add(rect.y - clearance); ys.add(rect.y + rect.height + clearance) }
  const nearbyOccupied = occupied.filter(segment => Math.max(segment.a.x, segment.b.x) >= region.left && Math.min(segment.a.x, segment.b.x) <= region.right && Math.max(segment.a.y, segment.b.y) >= region.top && Math.min(segment.a.y, segment.b.y) <= region.bottom)
  // Add real alternate lanes, rather than merely penalizing a corridor that has no alternatives.
  const nearest = [...nearbyOccupied].sort((a, b) => Math.min(manhattan(a.a, start), manhattan(a.b, end)) - Math.min(manhattan(b.a, start), manhattan(b.b, end))).slice(0, 16)
  for (const segment of nearest) {
    if (segment.a.x === segment.b.x) { xs.add(segment.a.x - EDGE_LANE_GAP); xs.add(segment.a.x + EDGE_LANE_GAP) }
    else { ys.add(segment.a.y - EDGE_LANE_GAP); ys.add(segment.a.y + EDGE_LANE_GAP) }
  }
  // Bucket occupied segments by their lane-expanded bounds: only those meeting an edge's bounds can
  // cross it, overlap it or run within one lane of it, so the congestion sum is unchanged.
  const OCCUPIED_CELL = 128, occupiedCells = new Map<string, number[]>()
  const visitCells = (minX: number, maxX: number, minY: number, maxY: number, visit: (key: string) => void) => { for (let x = Math.floor(minX / OCCUPIED_CELL); x <= Math.floor(maxX / OCCUPIED_CELL); x++) for (let y = Math.floor(minY / OCCUPIED_CELL); y <= Math.floor(maxY / OCCUPIED_CELL); y++) visit(`${x}:${y}`) }
  nearbyOccupied.forEach((segment, index) => visitCells(Math.min(segment.a.x, segment.b.x) - EDGE_LANE_GAP, Math.max(segment.a.x, segment.b.x) + EDGE_LANE_GAP, Math.min(segment.a.y, segment.b.y) - EDGE_LANE_GAP, Math.max(segment.a.y, segment.b.y) + EDGE_LANE_GAP, key => { const cell = occupiedCells.get(key); if (cell) cell.push(index); else occupiedCells.set(key, [index]) }))
  const occupiedNear = (a: RoutePoint, b: RoutePoint) => { const found = new Set<number>(); visitCells(Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y), key => { for (const index of occupiedCells.get(key) ?? []) found.add(index) }); return found }
  const xValues = [...xs].filter(value => value >= region.left && value <= region.right).sort((a, b) => a - b)
  const yValues = [...ys].filter(value => value >= region.top && value <= region.bottom).sort((a, b) => a - b)
  const points: RoutePoint[] = []; const neighbors: Array<Array<{ id: number; cost: number; direction: number }>> = []; const byKey = new Map<string, number>()
  const grid = yValues.map(y => xValues.map(x => {
    const point = { x, y }; if (inside(point)) return -1
    const id = points.length; points.push(point); neighbors.push([]); byKey.set(keyOf(point), id); return id
  }))
  const connect = (left: number, right: number) => {
    if (left < 0 || right < 0) return
    const a = points[left]; const b = points[right]
    if (localObstacles.some(rect => segmentHitsRect(a, b, rect, clearance))) return
    const segment = { a, b }; const distance = manhattan(a, b); const midpoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const deviation = Math.max(0, Math.min(start.x, end.x) - midpoint.x, midpoint.x - Math.max(start.x, end.x)) + Math.max(0, Math.min(start.y, end.y) - midpoint.y, midpoint.y - Math.max(start.y, end.y))
    let congestion = 0
    for (const index of occupiedNear(a, b)) {
      const other = nearbyOccupied[index]
      if (segmentsCross(segment, other)) congestion += crossingCost * (other.weight ?? 1)
      const overlap = parallelOverlap(segment, other); const nearby = parallelOverlap(segment, other, EDGE_LANE_GAP - .1)
      // A shared corridor used to cost less than one inexpensive 14px lane change.
      // Charge by visible overlap length, while keeping normal perpendicular crossings cheap.
      congestion += overlap > 0 ? overlap * 12 + 24 : nearby > 0 ? nearby * 1.5 + 8 : 0
    }
    const direction = a.x === b.x ? 2 : 1; const cost = distance + congestion + deviation * .05
    neighbors[left].push({ id: right, cost, direction }); neighbors[right].push({ id: left, cost, direction })
  }
  // Row/column sweeps create only immediate visibility neighbors: O(V), not O(V²).
  for (const row of grid) { let previous = -1; for (const id of row) if (id >= 0) { connect(previous, id); previous = id } }
  for (let column = 0; column < xValues.length; column += 1) { let previous = -1; for (const row of grid) { const id = row[column]; if (id >= 0) { connect(previous, id); previous = id } } }
  const source = byKey.get(keyOf(start)); const target = byKey.get(keyOf(end)); if (source === undefined || target === undefined) return undefined
  const queue = new SearchHeap(); queue.push({ id: source, direction: 0, cost: 0, estimate: manhattan(start, end) })
  const best = new Float64Array(points.length * 3).fill(Infinity)
  const pointsOutward = (from: RoutePoint, to: RoutePoint, side: RouteSide) => side === 'left' ? to.x <= from.x : side === 'right' ? to.x >= from.x : side === 'top' ? to.y <= from.y : to.y >= from.y
  while (queue.length) {
    const current = queue.pop()!; const stateKey = current.id * 3 + current.direction
    if (best[stateKey] <= current.cost) continue
    best[stateKey] = current.cost
    if (current.id === target) {
      const path: RoutePoint[] = []; let state: SearchState | undefined = current
      while (state) { path.push(points[state.id]); state = state.parent }
      return compactPoints(path.reverse())
    }
    for (const next of neighbors[current.id]) {
      // Never immediately reverse over a reserved marker stub: compacting that reversal
      // would silently shorten it to the ordinary node-clearance distance.
      if (current.id === source && !pointsOutward(start, points[next.id], sourceSide)) continue
      if (next.id === target && !pointsOutward(end, points[current.id], targetSide)) continue
      const cost = current.cost + next.cost + (current.direction && current.direction !== next.direction ? BEND_COST : 0)
      if (best[next.id * 3 + next.direction] <= cost) continue
      queue.push({ id: next.id, direction: next.direction, cost, estimate: cost + manhattan(points[next.id], end), parent: current })
    }
  }
  return undefined
}

function endpointBody(point: RoutePoint, side: RouteSide, obstacles: RouteRect[], tableId?: string) {
  if (tableId) return obstacles.find(rect => rect.id === tableId)
  return obstacles.find(rect => (side === 'left' ? Math.abs(point.x - rect.x) < 1 : side === 'right' ? Math.abs(point.x - rect.x - rect.width) < 1 : side === 'top' ? Math.abs(point.y - rect.y) < 1 : Math.abs(point.y - rect.y - rect.height) < 1) && point.x >= rect.x - 1 && point.x <= rect.x + rect.width + 1 && point.y >= rect.y - 1 && point.y <= rect.y + rect.height + 1)
}

/** How far the router searches: around the endpoints, the whole diagram, then the whole diagram
 * with a narrow clearance. A relationship is reported blocked only when no orthogonal path exists. */
export type RouteReach = 'local' | 'diagram' | 'narrow'
/** Diagram-wide searches are bounded so a manual, extremely crowded diagram cannot freeze the editor. */
const DIAGRAM_SEARCH_LIMIT = 150
export function buildOrthogonalRoute(input: { source: RoutePoint; target: RoutePoint; sourceTableId?: string; targetTableId?: string; direction?: LayoutDirection; sourceSide?: RouteSide; targetSide?: RouteSide; sourceFan?: FanOut; targetFan?: FanOut; clearance: number; slots: EdgeRouteSlots; obstacles: RouteRect[]; occupiedSegments?: RouteSegment[]; crossingCost?: number; reach?: RouteReach }): RouteResult {
  const sourceSide = input.sourceSide ?? (input.direction === 'vertical' ? 'bottom' : 'right'); const targetSide = input.targetSide ?? (input.direction === 'vertical' ? 'top' : 'left')
  const clearance = Math.max(0, input.clearance)
  const occupied = input.occupiedSegments ?? []
  const sourceBody = endpointBody(input.source, sourceSide, input.obstacles, input.sourceTableId); const targetBody = endpointBody(input.target, targetSide, input.obstacles, input.targetTableId)
  // Clamp fan-out to the available corridor; a large slot must never enter a neighboring body.
  const stub = (point: RoutePoint, side: RouteSide, slot: number, own?: RouteRect) => {
    const requested = Math.min(70, Math.max(0, slot)); const offsets: number[] = []
    for (let offset = requested; offset > 0; offset -= EDGE_LANE_GAP) offsets.push(offset)
    offsets.push(0)
    let best: { exit: RoutePoint; cost: number } | undefined
    for (const distance of offsets.map(offset => Math.max(MIN_MARKER_STUB, clearance) + offset)) {
      const exit = exitPoint(point, side, distance)
      if (input.obstacles.some(rect => rect.id !== own?.id && segmentHitsRect(point, exit, rect, clearance))) continue
      let cost = Math.abs(distance - Math.max(MIN_MARKER_STUB, clearance) - requested) * .05
      for (const other of occupied) {
        cost += parallelOverlap({ a: point, b: exit }, other) * 12
        // Reserve a separate bend channel too, not just a distinct horizontal stub.
        const vertical = side === 'left' || side === 'right'
        if (vertical !== (other.a.x === other.b.x)) continue
        const separation = vertical ? Math.abs(exit.x - other.a.x) : Math.abs(exit.y - other.a.y)
        const along = vertical ? Math.max(0, Math.min(other.a.y, other.b.y) - exit.y, exit.y - Math.max(other.a.y, other.b.y)) : Math.max(0, Math.min(other.a.x, other.b.x) - exit.x, exit.x - Math.max(other.a.x, other.b.x))
        if (separation < EDGE_LANE_GAP && along < MIN_MARKER_STUB) cost += (EDGE_LANE_GAP - separation) * 8
      }
      if (!best || cost < best.cost) best = { exit, cost }
    }
    if (best) return best.exit
    const fallback = exitPoint(point, side, clearance)
    if (!input.obstacles.some(rect => rect.id !== own?.id && segmentHitsRect(point, fallback, rect, clearance))) return fallback
    return undefined
  }
  // Recheck translated leaders during local drag; never reuse a leader through a new obstacle.
  const validFan = (fan: FanOut | undefined, own?: RouteRect) => fan && !routeIntersectsObstacles(fan.points, input.obstacles.filter(rect => rect.id !== own?.id), clearance) && !routeIntersectsObstacles(fan.points, input.obstacles, 0) ? fan : undefined
  const sourceFan = validFan(input.sourceFan, sourceBody); const targetFan = validFan(input.targetFan, targetBody)
  const sourceStart = sourceFan?.points.at(-1) ?? input.source; const targetStart = targetFan?.points.at(-1) ?? input.target
  const fanStub = (point: RoutePoint, side: RouteSide) => { const exit = exitPoint(point, side, MIN_MARKER_STUB); return routeIntersectsObstacles([point, exit], input.obstacles, clearance) ? undefined : exit }
  const sourceExit = sourceFan ? fanStub(sourceStart, sourceSide) : stub(input.source, sourceSide, input.slots.source, sourceBody); const targetExit = targetFan ? fanStub(targetStart, targetSide) : stub(input.target, targetSide, input.slots.target, targetBody)
  const reach = input.reach ?? 'local'
  // Before a relationship is reported blocked (and so not drawn): drop the fan, search the whole
  // diagram, then accept a narrow clearance, which diagnostics report as a clearance issue.
  const fallback = (): RouteResult => {
    if (sourceFan || targetFan) return buildOrthogonalRoute({ ...input, sourceFan: undefined, targetFan: undefined })
    if (reach === 'local' && input.obstacles.length <= DIAGRAM_SEARCH_LIMIT) return buildOrthogonalRoute({ ...input, reach: 'diagram' })
    if (reach !== 'narrow' && clearance > 8) return buildOrthogonalRoute({ ...input, reach: 'narrow', clearance: 8 })
    return { points: [], label: input.source, blocked: true }
  }
  if (!sourceExit || !targetExit) return fallback()
  const diagramMargin = () => {
    const left = Math.min(sourceExit.x, targetExit.x), right = Math.max(sourceExit.x, targetExit.x), top = Math.min(sourceExit.y, targetExit.y), bottom = Math.max(sourceExit.y, targetExit.y)
    let margin = 0
    for (const rect of input.obstacles) margin = Math.max(margin, left - rect.x, rect.x + rect.width - right, top - rect.y, rect.y + rect.height - bottom)
    return margin + clearance * 2 + 48
  }
  const local = [Math.max(72, clearance * 3), Math.max(160, clearance * 6), 320]
  const margins = reach === 'local' ? local : reach === 'diagram' ? [diagramMargin()] : [...local, ...(input.obstacles.length <= DIAGRAM_SEARCH_LIMIT ? [diagramMargin()] : [])]
  for (const margin of margins) {
    const middle = localRoute(sourceExit, targetExit, input.obstacles, clearance, input.slots.corridor, occupied, margin, sourceSide, targetSide, input.crossingCost ?? CROSSING_COST)
    if (!middle) continue
    const points = compactPoints([...(sourceFan?.points ?? [input.source]), ...middle, ...(targetFan ? [...targetFan.points].reverse() : [input.target])])
    // Validate against every body, including distant nodes and the two endpoint bodies.
    if (routeIntersectsObstacles(points, input.obstacles, 0)) continue
    const longest = routeSegments(points).sort((a, b) => manhattan(b.a, b.b) - manhattan(a.a, a.b))[0]
    const markerAnchors: RouteResult['markerAnchors'] = {}
    for (const endpoint of ['source', 'target'] as const) {
      const fan = endpoint === 'source' ? sourceFan : targetFan; if (!fan) continue
      const point = fan.points.at(-1)!; const outward = exitPoint(point, endpoint === 'source' ? sourceSide : targetSide, 1)
      for (const [segmentIndex, segment] of routeSegments(points).entries()) {
        if (manhattan(segment.a, point) + manhattan(point, segment.b) > manhattan(segment.a, segment.b) + EPSILON) continue
        const next = endpoint === 'source' ? segment.b : segment.a
        if ((next.x - point.x) * (outward.x - point.x) + (next.y - point.y) * (outward.y - point.y) <= 0) continue
        markerAnchors[endpoint] = { point, segmentIndex, along: manhattan(segment.a, point), available: manhattan(point, next) }; break
      }
    }
    return { points, markerAnchors, label: longest ? { x: (longest.a.x + longest.b.x) / 2, y: (longest.a.y + longest.b.y) / 2 } : input.source, blocked: false }
  }
  // Overlapping manually arranged nodes can make a valid anchor route impossible.
  // Never render a fallback that cuts through a table to make an edge appear connected.
  return fallback()
}

/** Minimum-displacement ordered projection. Crowded blocks expand; separated rows stay put. */
function separatedCoordinates(values: number[], spacing: number) {
  const blocks: Array<{ start: number; end: number; sum: number; count: number }> = []
  values.forEach((value, index) => {
    blocks.push({ start: index, end: index, sum: value - index * spacing, count: 1 })
    while (blocks.length > 1) {
      const a = blocks[blocks.length - 2]; const b = blocks[blocks.length - 1]
      if (a.sum / a.count <= b.sum / b.count) break
      blocks.splice(-2, 2, { start: a.start, end: b.end, sum: a.sum + b.sum, count: a.count + b.count })
    }
  })
  const result: Array<{ coordinate: number; rank: number }> = []
  for (const block of blocks) for (let index = block.start; index <= block.end; index++) result[index] = { coordinate: halfPixel(block.sum / block.count) + index * spacing, rank: Math.min(index - block.start, block.end - index) }
  return result
}

function distributeFanOut(tables: Table[], relationships: Relationship[], ports: Map<string, RelationshipPorts>, obstacles: RouteRect[], clearance: number, settings: FanOutSettings) {
  const tableById = new Map(tables.map(table => [table.id, table]))
  const fieldDegree = new Map<string, number>(); const tableDegree = new Map<string, number>(); const sideDegree = new Map<string, number>()
  const groups = new Map<string, Array<{ key: string; relationshipId: string; endpoint: 'source' | 'target'; tableId: string; columnId: string; field: string; fieldSide: string; port: ConnectionPort; height: number; near: number; far: number }>>()
  for (const relationship of relationships) for (const endpoint of ['source', 'target'] as const) {
    const port = ports.get(relationship.id)?.[endpoint]; if (!port) continue
    const tableId = endpoint === 'source' ? relationship.sourceTableId : relationship.targetTableId
    const columnId = endpoint === 'source' ? relationship.sourceColumnId : relationship.targetColumnId
    const field = fieldKey(tableId, columnId); fieldDegree.set(field, (fieldDegree.get(field) ?? 0) + 1); tableDegree.set(tableId, (tableDegree.get(tableId) ?? 0) + 1)
    const fieldSide = JSON.stringify([tableId, columnId, port.side]); sideDegree.set(fieldSide, (sideDegree.get(fieldSide) ?? 0) + 1)
    const key = JSON.stringify([tableId, port.side]); const group = groups.get(key) ?? []
    const envelope = markerEnvelope(relationshipNotation({ tables }, relationship)[endpoint])
    port.rowOffset = port.offset
    group.push({ key: `${relationship.id}:${endpoint}`, relationshipId: relationship.id, endpoint, tableId, columnId, field, fieldSide, port, ...envelope }); groups.set(key, group)
  }
  const anchorOf = (item: { tableId: string; columnId: string; port: ConnectionPort }, offset = 0) => relationshipAnchorPoint(tableById.get(item.tableId)!, item.columnId, item.port.side, offset)
  /** The endpoint returns to its own row port: individually drawn, never merged with its siblings. */
  const release = (item: { tableId: string; columnId: string; port: ConnectionPort }) => { const { port } = item; port.fan = undefined; port.fanGroup = undefined; port.offset = port.rowOffset ?? 0; port.point = anchorOf(item, port.offset) }
  const density = new Map<string, { tableDegree: number; sideDegree: number; fieldDegree: number; minimumGap: number; expanded: number; constrained: number }>()
  const constrained: ConstrainedEndpoint[] = []
  // Shared across every table side: two tables' fans may face each other in one corridor.
  const leaders: RouteSegment[] = []
  const markerBoxes: RouteRect[] = []
  const intersects = (a: RouteRect, b: RouteRect, gap = 0) => a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap
  for (const [key, entries] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    // Port offsets are ordered by the remote endpoint, so slots keep destination order (no fan crossings).
    entries.sort((a, b) => a.port.point.y - b.port.point.y || a.key.localeCompare(b.key))
    const minimumGap = Math.min(Infinity, ...entries.slice(1).map((item, index) => item.port.point.y - entries[index].port.point.y))
    const stats = { tableDegree: tableDegree.get(entries[0].tableId)!, sideDegree: entries.length, fieldDegree: Math.max(...entries.map(item => fieldDegree.get(item.field)!)), minimumGap, expanded: 0, constrained: 0 }; density.set(key, stats)
    const shared = (item: typeof entries[number]) => sideDegree.get(item.fieldSide)! >= settings.highDegreeThreshold
    if ((entries[0].port.side !== 'left' && entries[0].port.side !== 'right') || !entries.some(shared)) continue
    // Whole glyph height + clear whitespace. Do not shrink symbols to make a row fit.
    const pitch = Math.max(settings.markerSpacing, ...entries.map(item => item.height + settings.markerClearance))
    const reach = fanReach(entries.length, pitch, settings)
    const allocated = separatedCoordinates(entries.map(item => item.port.point.y), pitch)
    for (const [index, item] of entries.entries()) {
      const { port } = item
      const { coordinate, rank } = allocated[index]
      // An endpoint whose own row port already keeps a whole pitch from its neighbors needs no fan.
      if ((!shared(item) || sideDegree.get(item.fieldSide) === 2) && Math.abs(coordinate - port.point.y) < EPSILON) continue
      // References to one field leave it through a short marker-free throat, then each turns onto
      // its own elbow and lane. Nested elbows (deeper toward the middle) never cross each other.
      const id = item.fieldSide; port.fanGroup = id; port.offset = 0; port.point = anchorOf(item)
      const depth = Math.max(clearance, 24) + rank * settings.channelSpacing
      let best: { points: RoutePoint[]; score: number; box: RouteRect } | undefined
      // Fixed candidate lists, not a graph-wide optimizer. A crowded corridor first relaxes lane and
      // glyph whitespace (never table clearance) and reaches further out before the endpoint gives up.
      // The last pass keeps only hard limits: half table clearance and non-overlapping symbols.
      for (const pass of [0, 1, 2]) {
        const relaxed = pass > 0, lane = [settings.channelSpacing, settings.channelSpacing / 2, 2][pass], glyphGap = [settings.markerClearance, settings.markerClearance / 2, 1][pass], scale = [1, 1.5, 2][pass], bodyClearance = pass === 2 ? clearance / 2 : clearance
        for (const delta of relaxed ? [56, 70, 84, 112, -42, 140, 168, 196] : [0, 14, 28, 42, -14, -28]) {
          const distance = depth + delta; if (distance < Math.max(clearance, 24) || distance > reach.depth * scale) continue
          const elbow = exitPoint(port.point, port.side, distance); const outer = { x: elbow.x, y: coordinate }
          const points = compactPoints([port.point, elbow, outer]); const reserve = exitPoint(outer, port.side, MIN_MARKER_STUB)
          if (distance + Math.abs(coordinate - port.point.y) > reach.leader * scale) continue
          if (routeIntersectsObstacles([...points, reserve], obstacles.filter(rect => rect.id !== item.tableId), bodyClearance) || routeIntersectsObstacles(points, obstacles, 0)) continue
          // A cheaper but nearly coincident elbow is not a valid visual port.
          if (routeSegments(points).slice(1).some(segment => leaders.some(other => parallelOverlap(segment, other, lane - .1) > EPSILON))) continue
          const sign = port.side === 'left' ? -1 : 1
          const box = { id: item.key, x: outer.x + (sign < 0 ? -item.far - 1 : item.near - 1), y: coordinate - item.height / 2, width: item.far - item.near + 2, height: item.height }
          if (obstacles.some(node => intersects(box, node, 8)) || markerBoxes.some(other => intersects(box, other, glyphGap - .001))) continue
          // The first few pixels share one physical field row. Penalizing that
          // unavoidable proximity collapses inner elbows back onto outer lanes.
          const score = routeSegments(points).slice(1).reduce((sum, segment) => sum + leaders.reduce((value, other) => value + parallelOverlap(segment, other, settings.channelSpacing - .1) * 20 + (segmentsCross(segment, other) ? 100 : 0), 0), Math.abs(delta))
          if (!best || score < best.score) best = { points, score, box }
        }
        if (best) break
      }
      if (best) { port.fan = { points: best.points }; leaders.push(...routeSegments(best.points)); markerBoxes.push(best.box); stats.expanded++ }
      else {
        stats.constrained++
        if (shared(item)) constrained.push({ relationshipId: item.relationshipId, endpoint: item.endpoint, tableId: item.tableId, columnId: item.columnId, side: port.side, fanGroup: id })
        release(item)
      }
    }
  }
  return { density, constrained, release }
}

type PreparedRouting = ReturnType<typeof computeSchemaRouting>
const routingCache=new Map<string,PreparedRouting>()
export function prepareSchemaRouting(tables: Table[], relationships: Relationship[], direction: LayoutDirection, clearance: number, options: RoutingOptions = {}) {
  const settings: FanOutSettings = { ...FAN_OUT_SETTINGS }
  for (const name of Object.keys(settings) as Array<keyof FanOutSettings>) { const value = options[name]; if (value !== undefined && Number.isFinite(value)) settings[name] = Math.max(1, Math.min(1000, value)) }
  // Content keys also handle imported/in-place fixture updates; no canonical model is retained.
  const key=JSON.stringify([direction,clearance,settings,tables.map(table=>[table.id,table.position.x,table.position.y,table.columns.map(column=>[column.id,column.nullable,column.primaryKey,column.unique]),table.indexes.map(index=>[index.unique,index.columnIds])]),relationships.map(edge=>[edge.id,edge.sourceTableId,edge.sourceColumnId,edge.targetTableId,edge.targetColumnId,edge.cardinality,edge.provenance.confirmed])])
  const cached=routingCache.get(key);if(cached) return cached
  const routing=computeSchemaRouting(tables,relationships,direction,clearance,settings);routingCache.set(key,routing)
  if(routingCache.size>6) routingCache.delete(routingCache.keys().next().value!)
  return routing
}
function computeSchemaRouting(tables: Table[], relationships: Relationship[], direction: LayoutDirection, clearance: number, settings: FanOutSettings) {
  const tableById = new Map(tables.map(table => [table.id, table])); const anchors = relationshipAnchorSides(relationships, tables)
  const obstacles = routingObstacles(tables); const ports = new Map<string, RelationshipPorts>(); const routes = new Map<string, RouteResult>(); const occupied: RouteSegment[] = []
  const provisional: RouteSegment[] = []; let sideTrials = 0
  const fieldDegree = new Map<string, number>()
  for (const edge of relationships) for (const field of [JSON.stringify([edge.sourceTableId, edge.sourceColumnId]), JSON.stringify([edge.targetTableId, edge.targetColumnId])]) fieldDegree.set(field, (fieldDegree.get(field) ?? 0) + 1)
  const distance = (relationship: Relationship) => {
    const source = tableById.get(relationship.sourceTableId); const target = tableById.get(relationship.targetTableId); const sides = anchors.get(relationship.id)
    return source && target && sides ? manhattan(relationshipAnchorPoint(source, relationship.sourceColumnId, sides.source), relationshipAnchorPoint(target, relationship.targetColumnId, sides.target)) : Infinity
  }
  // Probe short relationships first; only congested/blocked routes receive a bounded side search.
  // This is a refinement of the same obstacle router, not a second layout/routing engine.
  const initialOrder = [...relationships].sort((a, b) => distance(a) - distance(b) || a.id.localeCompare(b.id))
  for (const relationship of initialOrder) {
    const source = tableById.get(relationship.sourceTableId); const target = tableById.get(relationship.targetTableId); const preferred = anchors.get(relationship.id)
    if (!source || !target || !preferred) continue
    const probe = (sides: AnchorSides) => buildOrthogonalRoute({ source: relationshipAnchorPoint(source, relationship.sourceColumnId, sides.source), target: relationshipAnchorPoint(target, relationship.targetColumnId, sides.target), sourceSide: sides.source, targetSide: sides.target, sourceTableId: source.id, targetTableId: target.id, clearance, slots: { source: 0, target: 0, corridor: 0 }, obstacles, occupiedSegments: provisional })
    const cost = (route: RouteResult) => {
      if (route.blocked) return Infinity
      const metrics = routeMetrics(route.points, [], 0, provisional)
      return metrics.totalLength + metrics.bends * BEND_COST + metrics.crossings * 120 + metrics.overlaps * 3
    }
    let chosen = probe(preferred); let chosenCost = cost(chosen); let chosenSides = preferred
    const metrics = routeMetrics(chosen.points, [], 0, provisional)
    const candidates: AnchorSides[] = [{source:'left',target:'right'},{source:'right',target:'left'},{source:'left',target:'left'},{source:'right',target:'right'}]
    const denseField = [JSON.stringify([relationship.sourceTableId, relationship.sourceColumnId]), JSON.stringify([relationship.targetTableId, relationship.targetColumnId])].some(key => fieldDegree.get(key)! >= Math.max(4, settings.highDegreeThreshold))
    // Congestion at a shared row is resolved by the batch fan, not by sending the
    // last few siblings around the opposite side of the same table.
    if (chosen.blocked || !denseField && (metrics.crossings || metrics.overlaps || metrics.totalLength > distance(relationship) + 96)) for (const sides of candidates) {
      if (sideTrials >= 192 || (sides.source === preferred.source && sides.target === preferred.target)) continue
      sideTrials += 1
      const route = probe(sides); const nextCost = cost(route)
      // Side changes may not buy clarity with a canvas-wide detour.
      if (nextCost >= chosenCost || (!chosen.blocked && routeMetrics(route.points, []).totalLength > metrics.totalLength + 160)) continue
      chosen = route; chosenCost = nextCost; chosenSides = sides
    }
    anchors.set(relationship.id, chosenSides); provisional.push(...routeSegments(chosen.points))
  }
  const slots = relationshipRouteSlots(relationships, tables, direction, anchors)
  const offsets = relationshipPortOffsets(relationships, anchors, tableById)
  for (const relationship of relationships) {
    const source = tableById.get(relationship.sourceTableId); const target = tableById.get(relationship.targetTableId); const sides = anchors.get(relationship.id)
    if (!source || !target || !sides) continue
    const sourceOffset = offsets.get(`${relationship.id}:source`) ?? 0; const targetOffset = offsets.get(`${relationship.id}:target`) ?? 0
    ports.set(relationship.id, { source: { side: sides.source, offset: sourceOffset, point: relationshipAnchorPoint(source, relationship.sourceColumnId, sides.source, sourceOffset) }, target: { side: sides.target, offset: targetOffset, point: relationshipAnchorPoint(target, relationship.targetColumnId, sides.target, targetOffset) } })
  }
  const allocation = distributeFanOut(tables, relationships, ports, obstacles, clearance, settings)
  const { density } = allocation
  // Other routes should pass behind a fan, not through an endpoint symbol: its stub costs more to cross.
  const fanReservations = [...ports].flatMap(([id, pair]) => [pair.source, pair.target].flatMap(port => port.fan ? [{ id, segments: [...routeSegments(port.fan.points), { a: port.fan.points.at(-1)!, b: exitPoint(port.fan.points.at(-1)!, port.side, MIN_MARKER_STUB), weight: 1.5 }] }] : []))
  const reserved = (id: string) => fanReservations.filter(item => item.id !== id).flatMap(item => item.segments)
  const ordered = [...relationships].sort((a, b) => {
    const left = ports.get(a.id); const right = ports.get(b.id)
    return (left ? manhattan(left.source.point, left.target.point) : Infinity) - (right ? manhattan(right.source.point, right.target.point) : Infinity) || a.id.localeCompare(b.id)
  })
  const routeOf = (relationship: Relationship, others: RouteSegment[], crossingCost?: number) => {
    const port = ports.get(relationship.id)!
    return buildOrthogonalRoute({ source: port.source.point, target: port.target.point, sourceSide: port.source.side, targetSide: port.target.side, sourceFan: port.source.fan, targetFan: port.target.fan, sourceTableId: relationship.sourceTableId, targetTableId: relationship.targetTableId, clearance, slots: slots.get(relationship.id)!, obstacles, occupiedSegments: others, crossingCost })
  }
  for (const relationship of ordered) {
    if (!ports.get(relationship.id)) continue
    const result = routeOf(relationship, [...occupied, ...reserved(relationship.id)])
    routes.set(relationship.id, result); occupied.push(...routeSegments(result.points))
  }
  // One bounded local pass sees both earlier and later routes. It may buy a 14px
  // lane change, never a whole-canvas detour or a node move, to remove avoidable clashes.
  const congestionMetrics = (id: string, points: RoutePoint[], others: Array<[string, RouteResult]>) => {
    const metric = routeMetrics(points, [], 0, others.flatMap(([, route]) => routeSegments(route.points)))
    if (!metric.overlaps) return metric
    const pair = ports.get(id)!
    for (const [otherId, route] of others) {
      const remote = ports.get(otherId)!
      if (![pair.source, pair.target].some(a => [remote.source, remote.target].some(b => a.fanGroup && a.fanGroup === b.fanGroup))) continue
      for (const segment of routeSegments(points)) for (const other of routeSegments(route.points)) if ([pair.source, pair.target].some(a => [remote.source, remote.target].some(b => isSharedFieldThroat(segment, other, a, b)))) metric.overlaps -= parallelOverlap(segment, other)
    }
    // Do not run A* repeatedly to separate an intentional common logical leader.
    metric.overlaps = Math.max(0, metric.overlaps); return metric
  }
  // Score every relationship in one pairwise pass over all segments (same result as measuring
  // each route against all others, without rebuilding those segment lists per relationship).
  const tally = new Map(ordered.map(relationship => [relationship.id, { overlaps: 0, crossings: 0 }]))
  const owned = [...routes].flatMap(([id, route]) => routeSegments(route.points).map(segment => ({ id, segment })))
  // Uniform grid buckets: only segments sharing a cell can cross or overlap.
  const CELL = 256, buckets = new Map<string, number[]>()
  const cellsOf = (segment: RouteSegment) => { const keys: string[] = []; for (let x = Math.floor(Math.min(segment.a.x, segment.b.x) / CELL); x <= Math.floor(Math.max(segment.a.x, segment.b.x) / CELL); x++) for (let y = Math.floor(Math.min(segment.a.y, segment.b.y) / CELL); y <= Math.floor(Math.max(segment.a.y, segment.b.y) / CELL); y++) keys.push(`${x}:${y}`); return keys }
  owned.forEach((item, index) => { for (const key of cellsOf(item.segment)) { const bucket = buckets.get(key); if (bucket) bucket.push(index); else buckets.set(key, [index]) } })
  for (let first = 0; first < owned.length; first++) for (const second of new Set(cellsOf(owned[first].segment).flatMap(key => buckets.get(key)!.filter(index => index > first)))) {
    const a = owned[first], b = owned[second]; if (a.id === b.id) continue
    if (segmentsCross(a.segment, b.segment)) { tally.get(a.id)!.crossings++; tally.get(b.id)!.crossings++; continue }
    const length = parallelOverlap(a.segment, b.segment); if (length <= EPSILON) continue
    const left = ports.get(a.id)!, right = ports.get(b.id)!
    if ([left.source, left.target].some(x => [right.source, right.target].some(y => isSharedFieldThroat(a.segment, b.segment, x, y)))) continue
    tally.get(a.id)!.overlaps += length; tally.get(b.id)!.overlaps += length
  }
  const candidates = ordered.map(relationship => {
    const metrics = tally.get(relationship.id)!
    return { relationship, priority: (metrics.overlaps > EPSILON ? 100000 : 0) + metrics.overlaps * 20 + metrics.crossings * 120 }
  }).filter(item => item.priority > 0).sort((a, b) => b.priority - a.priority || a.relationship.id.localeCompare(b.relationship.id)).slice(0, 24)
  for (const { relationship } of candidates) {
    const old = routes.get(relationship.id)!
    if (!ports.get(relationship.id) || old.blocked) continue
    const entries = [...routes].filter(([id]) => id !== relationship.id), others = entries.flatMap(([, route]) => routeSegments(route.points))
    const before = congestionMetrics(relationship.id, old.points, entries)
    const next = routeOf(relationship, [...others, ...reserved(relationship.id)], before.overlaps ? 24 : 144)
    if (next.blocked) continue
    const after = congestionMetrics(relationship.id, next.points, entries)
    if (after.totalLength > before.totalLength + 160 || after.overlaps > before.overlaps || (after.overlaps === before.overlaps && after.crossings > before.crossings)) continue
    if (after.overlaps * 20 + after.crossings * 120 + after.totalLength >= before.overlaps * 20 + before.crossings * 120 + before.totalLength) continue
    routes.set(relationship.id, next)
  }
  // A fan slot the router could not leave (its outer stub is boxed in) would put this endpoint's
  // symbol on the shared field point. Return it to its own row port and route it individually.
  const constrained = [...allocation.constrained]
  const fallback = new Set<string>()
  const edgeById = new Map(relationships.map(edge => [edge.id, edge]))
  for (const [id, pair] of ports) for (const endpoint of ['source', 'target'] as const) {
    const port = pair[endpoint]; if (!port.fan || routes.get(id)?.markerAnchors?.[endpoint]) continue
    const edge = edgeById.get(id)!, tableId = endpoint === 'source' ? edge.sourceTableId : edge.targetTableId, columnId = endpoint === 'source' ? edge.sourceColumnId : edge.targetColumnId
    constrained.push({ relationshipId: id, endpoint, tableId, columnId, side: port.side, fanGroup: port.fanGroup! })
    allocation.release({ tableId, columnId, port }); fallback.add(id)
  }
  // The row center is where fanned siblings' common throat starts. A released endpoint there moves a
  // whole split pitch off it, toward its destination, when that position is free; otherwise it keeps
  // its own distinct row offset. Two endpoints never share a port.
  const fanned = new Set([...ports.values()].flatMap(pair => [pair.source, pair.target]).flatMap(port => port.fan && port.fanGroup ? [port.fanGroup] : []))
  const used = new Map<string, Set<number>>()
  for (const item of constrained) { const port = ports.get(item.relationshipId)![item.endpoint]; if (!port.fan) used.set(item.fanGroup, (used.get(item.fanGroup) ?? new Set()).add(Math.round(port.offset))) }
  for (const item of constrained) {
    const pair = ports.get(item.relationshipId)!, port = pair[item.endpoint], taken = used.get(item.fanGroup)!
    if (port.fan || !fanned.has(item.fanGroup) || Math.abs(port.offset) >= SPLIT_ROW_PITCH / 2) continue
    const toward = pair[item.endpoint === 'source' ? 'target' : 'source'].point.y < port.point.y - port.offset ? -1 : 1
    const offset = [toward, -toward].map(sign => sign * SPLIT_ROW_PITCH / 2).find(value => !taken.has(value)); if (offset === undefined) continue
    taken.delete(Math.round(port.offset)); taken.add(offset)
    port.offset = offset; port.rowOffset = offset; port.point = relationshipAnchorPoint(tableById.get(item.tableId)!, item.columnId, port.side, offset); fallback.add(item.relationshipId)
  }
  if (fallback.size) {
    const others = [...routes].filter(([id]) => !fallback.has(id)).flatMap(([, route]) => routeSegments(route.points))
    for (const relationship of ordered) if (fallback.has(relationship.id)) { const result = routeOf(relationship, others); routes.set(relationship.id, result); others.push(...routeSegments(result.points)) }
  }
  occupied.length = 0; for (const route of routes.values()) occupied.push(...routeSegments(route.points))
  return { anchors, slots, obstacles, ports, routes, occupied, density, constrained }
}

function segmentClearance(segment: RouteSegment, rect: RouteRect) {
  const dx = Math.max(0, rect.x - Math.max(segment.a.x, segment.b.x), Math.min(segment.a.x, segment.b.x) - rect.x - rect.width)
  const dy = Math.max(0, rect.y - Math.max(segment.a.y, segment.b.y), Math.min(segment.a.y, segment.b.y) - rect.y - rect.height)
  return Math.hypot(dx, dy)
}

export function routeMetrics(points: RoutePoint[], obstacles: RouteRect[], clearance = 0, occupied: RouteSegment[] = []) {
  const segments = routeSegments(points)
  return {
    totalLength: segments.reduce((sum, segment) => sum + manhattan(segment.a, segment.b), 0), bends: Math.max(0, points.length - 2),
    nodeIntersections: obstacles.filter(rect => segments.some(segment => segmentHitsRect(segment.a, segment.b, rect, clearance))).length,
    overlaps: segments.reduce((sum, segment) => sum + occupied.reduce((value, other) => value + parallelOverlap(segment, other), 0), 0),
    overlappingParallelSegments: segments.reduce((sum, segment) => sum + occupied.filter(other => parallelOverlap(segment, other) > EPSILON).length, 0),
    crossings: segments.reduce((sum, segment) => sum + occupied.filter(other => segmentsCross(segment, other)).length, 0),
    minimumClearance: Math.min(Infinity, ...segments.flatMap(segment => obstacles.map(rect => segmentClearance(segment, rect)))),
  }
}

export function roundedOrthogonalPath(points: RoutePoint[], radius = 5) {
  if (points.length < 2) return ''
  let path = `M ${points[0].x} ${points[0].y}`
  for (let index = 1; index < points.length; index += 1) {
    const current = points[index]; const next = points[index + 1]
    if (!next) { path += ` L ${current.x} ${current.y}`; continue }
    const previous = points[index - 1]; const incoming = manhattan(current, previous); const outgoing = manhattan(current, next); const bend = Math.min(radius, incoming / 2, outgoing / 2)
    const before = { x: current.x + Math.sign(previous.x - current.x) * bend, y: current.y + Math.sign(previous.y - current.y) * bend }; const after = { x: current.x + Math.sign(next.x - current.x) * bend, y: current.y + Math.sign(next.y - current.y) * bend }
    path += ` L ${before.x} ${before.y} Q ${current.x} ${current.y} ${after.x} ${after.y}`
  }
  return path
}
