import type { Cardinality, DatabaseSchema, Relationship } from '../../models/schema'
import { roundedOrthogonalPath, routeSegments, type RouteResult, type RoutePoint, type RouteRect, type RouteSegment, type RouteSide, type prepareSchemaRouting } from './routing'
import { relationshipNotation, type EndpointNotation, type RelationshipNotation } from './relationshipNotation'
import { markerEnvelope } from './markerEnvelope'
export { relationshipNotation, type EndpointNotation, type RelationshipNotation } from './relationshipNotation'

export const edgeLabel = (cardinality: Cardinality) => cardinality === 'one-to-many' ? 'N : 1' : cardinality === 'one-to-one' ? '1 : 1' : 'N : N'
export interface VisualBounds { x: number; y: number; width: number; height: number }
export interface EndpointMarker { path: string; bounds: VisualBounds; point: RoutePoint; side: RouteSide; halfWidth: number; shift: number; suppressed: boolean; crowded: boolean; strokeSegments: RouteSegment[]; circle?: { center: RoutePoint; radius: number }; lineGap?: { start: number; end: number } }
export interface RelationshipVisual { path: string; markerPath: string; sourceMarker: EndpointMarker; targetMarker: EndpointMarker; notation: RelationshipNotation; label?: RoutePoint; labelBounds?: VisualBounds; crossings: RoutePoint[]; markerCrossings: RoutePoint[]; visibleSegments: RouteSegment[] }
export const RELATIONSHIP_LABEL_WIDTH = 44
export const RELATIONSHIP_LABEL_HEIGHT = 18
export const LABEL_CLEARANCE = 8
const BEND_LABEL_CLEARANCE = 16
const CROSSOVER_HALF_GAP = 4
const EPSILON = .001
type PreparedRouting = ReturnType<typeof prepareSchemaRouting>
const distance = (a: RoutePoint, b: RoutePoint) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
const expanded = (rect: VisualBounds, margin: number): VisualBounds => ({ x: rect.x - margin, y: rect.y - margin, width: rect.width + margin * 2, height: rect.height + margin * 2 })
export const visualBoundsIntersect = (a: VisualBounds, b: VisualBounds) => a.x < b.x + b.width - EPSILON && b.x < a.x + a.width - EPSILON && a.y < b.y + b.height - EPSILON && b.y < a.y + a.height - EPSILON
const pointAlong = (a: RoutePoint, b: RoutePoint, length: number): RoutePoint => ({ x: a.x + Math.sign(b.x - a.x) * length, y: a.y + Math.sign(b.y - a.y) * length })
const segmentBounds = (a: RoutePoint, b: RoutePoint): VisualBounds => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) })
export function segmentIntersectsVisualBounds(a: RoutePoint, b: RoutePoint, rect: VisualBounds) {
  if (a.x === b.x) return a.x > rect.x + EPSILON && a.x < rect.x + rect.width - EPSILON && Math.max(a.y, b.y) > rect.y + EPSILON && Math.min(a.y, b.y) < rect.y + rect.height - EPSILON
  return a.y > rect.y + EPSILON && a.y < rect.y + rect.height - EPSILON && Math.max(a.x, b.x) > rect.x + EPSILON && Math.min(a.x, b.x) < rect.x + rect.width - EPSILON
}
function pointSegmentDistance(point: RoutePoint, a: RoutePoint, b: RoutePoint) {
  const dx = b.x - a.x; const dy = b.y - a.y; const squared = dx * dx + dy * dy
  const fraction = squared ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / squared)) : 0
  return Math.hypot(point.x - a.x - dx * fraction, point.y - a.y - dy * fraction)
}
function segmentDistance(a: RoutePoint, b: RoutePoint, c: RoutePoint, d: RoutePoint) {
  const cross = (p: RoutePoint, q: RoutePoint, r: RoutePoint) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
  if (Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) <= Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) + EPSILON && Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) <= Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) + EPSILON && cross(a, b, c) * cross(a, b, d) <= EPSILON && cross(c, d, a) * cross(c, d, b) <= EPSILON) return 0
  return Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d), pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b))
}
// Actual glyph strokes, not just their enclosing rectangles: a vertical edge
// between two cardinality bars is not itself a marker collision.
export function markerIntersectsSegment(marker: EndpointMarker, a: RoutePoint, b: RoutePoint, clearance = 0) {
  if (marker.suppressed) return false
  return marker.strokeSegments.some(segment => segmentDistance(segment.a, segment.b, a, b) < 1.5 + clearance - EPSILON) || !!marker.circle && pointSegmentDistance(marker.circle.center, a, b) < marker.circle.radius + 1.5 + clearance - EPSILON
}

const normalFor = (side: RouteSide) => side === 'left' ? { x: -1, y: 0 } : side === 'right' ? { x: 1, y: 0 } : side === 'top' ? { x: 0, y: -1 } : { x: 0, y: 1 }
const markerLastDepth = (notation: EndpointNotation, halfWidth: number) => notation.minimum === 'unknown' ? notation.maximum === 'many' ? 20 : 12 : notation.minimum === 'zero' ? 24 + Math.min(3, halfWidth) : 24
const DEEPEST_SYMBOL = 27
/** Room a route leaves for an endpoint symbol: its stub up to the first bend (or the fan's marker
 * anchor), less a small gap before that bend. */
const symbolRoom = (route: Pick<RouteResult, 'points' | 'markerAnchors'>, endpoint: 'source' | 'target') => { const start = endpoint === 'source' ? route.points[0] : route.points.at(-1)!, next = endpoint === 'source' ? route.points[1] : route.points.at(-2)!; return (route.markerAnchors?.[endpoint]?.available ?? distance(start, next)) - 8 }
/** Whether an endpoint stub is too short for its cardinality symbol, which would then not be drawn.
 * Geometry diagnostics report it as missing clearance so the arrangement is offered for repair. */
export function symbolRoomMissing(schema: Pick<DatabaseSchema, 'tables'>, relationship: Relationship, route: Pick<RouteResult, 'points' | 'markerAnchors'>) {
  if (route.points.length < 2) return false
  const room = { source: symbolRoom(route, 'source'), target: symbolRoom(route, 'target') }
  if (room.source + EPSILON >= DEEPEST_SYMBOL && room.target + EPSILON >= DEEPEST_SYMBOL) return false
  const notation = relationshipNotation(schema, relationship)
  return (['source', 'target'] as const).some(endpoint => markerLastDepth(notation[endpoint], 5) > room[endpoint] + EPSILON)
}
export function buildCardinalityMarker(point: RoutePoint, side: RouteSide, notation: EndpointNotation, halfWidth = 5, shift = 0): EndpointMarker {
  const normal = normalFor(side)
  const coordinate = (depth: number, lateral: number) => ({ x: point.x + normal.x * (depth + shift) - normal.y * lateral, y: point.y + normal.y * (depth + shift) + normal.x * lateral })
  const at = (depth: number, lateral: number) => { const value = coordinate(depth, lateral); return `${value.x} ${value.y}` }
  const strokeSegments: RouteSegment[] = notation.maximum === 'many' ? [{ a: coordinate(20, 0), b: coordinate(8, -halfWidth) }, { a: coordinate(20, 0), b: coordinate(8, halfWidth) }] : [{ a: coordinate(12, -halfWidth), b: coordinate(12, halfWidth) }]
  let path = notation.maximum === 'many' ? `M ${at(20, 0)} L ${at(8, -halfWidth)} M ${at(20, 0)} L ${at(8, halfWidth)}` : `M ${at(12, -halfWidth)} L ${at(12, halfWidth)}`
  let lineGap: EndpointMarker['lineGap']
  let circle: EndpointMarker['circle']
  if (notation.minimum === 'one') { path += ` M ${at(24, -halfWidth)} L ${at(24, halfWidth)}`; strokeSegments.push({ a: coordinate(24, -halfWidth), b: coordinate(24, halfWidth) }) }
  if (notation.minimum === 'zero') {
    const radius = Math.min(3, halfWidth); const center = coordinate(24, 0)
    circle = { center, radius }
    path += ` M ${center.x - radius} ${center.y} A ${radius} ${radius} 0 1 0 ${center.x + radius} ${center.y} A ${radius} ${radius} 0 1 0 ${center.x - radius} ${center.y}`
    lineGap = { start: 24 + shift - radius - 1, end: 24 + shift + radius + 1 }
  }
  const { near, far } = markerEnvelope(notation, halfWidth)
  const corners = [coordinate(near, -halfWidth), coordinate(far, halfWidth), coordinate(near, halfWidth), coordinate(far, -halfWidth)]
  const xs = corners.map(value => value.x); const ys = corners.map(value => value.y)
  return { path, bounds: { x: Math.min(...xs) - 1, y: Math.min(...ys) - 1, width: Math.max(...xs) - Math.min(...xs) + 2, height: Math.max(...ys) - Math.min(...ys) + 2 }, point, side, halfWidth, shift, suppressed: false, crowded: false, strokeSegments, circle, lineGap }
}
// Maximum-only compatibility helper shares the full presentation's geometry.
export const cardinalityMark = (point: RoutePoint, side: RouteSide, many: boolean) => buildCardinalityMarker(point, side, { maximum: many ? 'many' : 'one', minimum: 'unknown' }).path

// A bounded uniform-grid lookup avoids scanning every segment per candidate.
class VisualIndex<T> {
  private cells = new Map<string, Set<T>>()
  private large = new Set<T>()
  private keys(rect: VisualBounds): string[] | undefined {
    const left = Math.floor(rect.x / 128); const right = Math.floor((rect.x + rect.width) / 128); const top = Math.floor(rect.y / 128); const bottom = Math.floor((rect.y + rect.height) / 128)
    if (![left, right, top, bottom].every(Number.isFinite) || (right - left + 1) * (bottom - top + 1) > 4096) return undefined
    const result: string[] = []
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) result.push(`${x}:${y}`)
    return result
  }
  add(rect: VisualBounds, value: T) { const keys = this.keys(rect); if (!keys) { this.large.add(value); return } for (const key of keys) { let cell = this.cells.get(key); if (!cell) { cell = new Set<T>(); this.cells.set(key, cell) } cell.add(value) } }
  query(rect: VisualBounds) { const result = new Set(this.large); const keys = this.keys(rect); if (!keys) { for (const cell of this.cells.values()) for (const value of cell) result.add(value) } else for (const key of keys) for (const value of this.cells.get(key) ?? []) result.add(value); return result }
}
interface VisualSegment { relationshipId: string; index: number; a: RoutePoint; b: RoutePoint }
interface Hole { start: number; end: number }
function pathWithHoles(points: RoutePoint[], holes: Map<number, Hole[]>) {
  if (!holes.size) return { path: roundedOrthogonalPath(points), segments: routeSegments(points) }
  const pieces: string[] = []; const visibleSegments: RouteSegment[] = []; let current = [points[0]]
  const flush = () => { if (current.length > 1) { pieces.push(roundedOrthogonalPath(current)); visibleSegments.push(...routeSegments(current)) } current = [] }
  for (const [index, segment] of routeSegments(points).entries()) {
    const length = distance(segment.a, segment.b)
    const cuts = [...(holes.get(index) ?? [])].map(hole => ({ start: Math.max(0, hole.start), end: Math.min(length, hole.end) })).filter(hole => hole.end > hole.start).sort((a, b) => a.start - b.start)
    let cursor = 0
    for (const cut of cuts) {
      if (cut.end <= cursor) continue
      if (cut.start > cursor) current.push(pointAlong(segment.a, segment.b, cut.start))
      flush(); cursor = cut.end; current = [pointAlong(segment.a, segment.b, cursor)]
    }
    if (cursor < length) current.push(segment.b)
  }
  flush(); return { path: pieces.join(' '), segments: visibleSegments }
}
function markerCut(marker: EndpointMarker, segment: VisualSegment): Hole | undefined {
  const vertical = segment.a.x === segment.b.x; const values: number[] = []
  const axis = (point: RoutePoint) => vertical ? point.y : point.x
  const across = (point: RoutePoint) => vertical ? point.x : point.y
  const fixed = across(segment.a)
  for (const stroke of marker.strokeSegments) {
    const delta = across(stroke.b) - across(stroke.a)
    if (Math.abs(delta) < EPSILON) { if (Math.abs(fixed - across(stroke.a)) < 1.5) values.push(axis(stroke.a), axis(stroke.b)) }
    else { const fraction = (fixed - across(stroke.a)) / delta; if (fraction >= 0 && fraction <= 1) values.push(axis(stroke.a) + fraction * (axis(stroke.b) - axis(stroke.a))) }
  }
  if (marker.circle) {
    const offset = Math.abs(fixed - across(marker.circle.center))
    if (offset < marker.circle.radius + 1.5) { const radius = Math.sqrt(Math.max(0, marker.circle.radius ** 2 - offset ** 2)); values.push(axis(marker.circle.center) - radius, axis(marker.circle.center) + radius) }
  }
  const low = Math.min(axis(segment.a), axis(segment.b)); const high = Math.max(axis(segment.a), axis(segment.b))
  const relevant = values.filter(value => value >= low - 1.5 && value <= high + 1.5)
  if (!relevant.length) return undefined
  const from = Math.min(...relevant) - 1.75; const to = Math.max(...relevant) + 1.75
  // The glyph may not erase a long section of another relationship. Narrower
  // crowded marks permit at most eight graph pixels of protective gap.
  if (to - from > 8 + EPSILON) return undefined
  const distances = [Math.abs(from - axis(segment.a)), Math.abs(to - axis(segment.a))]
  return { start: Math.min(...distances), end: Math.max(...distances) }
}
function crossing(left: VisualSegment, right: VisualSegment): RoutePoint | undefined {
  const leftVertical = left.a.x === left.b.x; const rightVertical = right.a.x === right.b.x
  if (leftVertical === rightVertical) return undefined
  const vertical = leftVertical ? left : right; const horizontal = leftVertical ? right : left
  const point = { x: vertical.a.x, y: horizontal.a.y }
  return point.x > Math.min(horizontal.a.x, horizontal.b.x) + 10 && point.x < Math.max(horizontal.a.x, horizontal.b.x) - 10 && point.y > Math.min(vertical.a.y, vertical.b.y) + 10 && point.y < Math.max(vertical.a.y, vertical.b.y) - 10 ? point : undefined
}
const visualCache = new WeakMap<DatabaseSchema, WeakMap<PreparedRouting, Map<string, RelationshipVisual>>>()
export function prepareRelationshipVisuals(schema: DatabaseSchema, routing: PreparedRouting): Map<string, RelationshipVisual> {
  let byRouting = visualCache.get(schema); if (!byRouting) { byRouting = new WeakMap(); visualCache.set(schema, byRouting) }
  const cached = byRouting.get(routing); if (cached) return cached
  const result = new Map<string, RelationshipVisual>(); const segmentIndex = new VisualIndex<VisualSegment>(); const segments: VisualSegment[] = []
  const ordered = [...schema.relationships].sort((a, b) => a.id.localeCompare(b.id))
  const nodes = new VisualIndex<RouteRect>(); for (const obstacle of routing.obstacles) nodes.add(expanded(obstacle, LABEL_CLEARANCE), obstacle)
  for (const relationship of ordered) for (const [index, segment] of routeSegments(routing.routes.get(relationship.id)?.points ?? []).entries()) { const entry = { ...segment, relationshipId: relationship.id, index }; segments.push(entry); segmentIndex.add(expanded(segmentBounds(entry.a, entry.b), 1), entry) }
  const markerIndex = new VisualIndex<EndpointMarker>()
  const endpointGroups = new Map<string, Array<{ key: string; coordinate: number }>>()
  for (const relationship of ordered) {
    const ports = routing.ports.get(relationship.id); if (!ports) continue
    for (const endpoint of ['source', 'target'] as const) {
      const port = ports[endpoint]; const tableId = endpoint === 'source' ? relationship.sourceTableId : relationship.targetTableId; const key = `${tableId}:${port.side}`
      const point = routing.routes.get(relationship.id)?.markerAnchors?.[endpoint]?.point ?? port.point
      const group = endpointGroups.get(key) ?? []; group.push({ key: `${relationship.id}:${endpoint}`, coordinate: port.side === 'left' || port.side === 'right' ? point.y : point.x }); endpointGroups.set(key, group)
    }
  }
  const nearestGap = new Map<string, number>()
  for (const group of endpointGroups.values()) { group.sort((a, b) => a.coordinate - b.coordinate || a.key.localeCompare(b.key)); group.forEach((item, index) => nearestGap.set(item.key, Math.min(index ? item.coordinate - group[index - 1].coordinate : Infinity, index + 1 < group.length ? group[index + 1].coordinate - item.coordinate : Infinity))) }
  for (const relationship of ordered) {
    const route = routing.routes.get(relationship.id); const ports = routing.ports.get(relationship.id); if (!route || route.blocked || route.points.length < 2 || !ports) continue
    const notation = relationshipNotation(schema, relationship)
    const marker = (endpoint: 'source' | 'target') => {
      const port = ports[endpoint]; const anchor = route.markerAnchors?.[endpoint]; const available = symbolRoom(route, endpoint)
      const point = anchor?.point ?? port.point
      const halfWidth = Math.max(2, Math.min(5, (nearestGap.get(`${relationship.id}:${endpoint}`) ?? Infinity) / 2 - 1))
      const ownTableId = endpoint === 'source' ? relationship.sourceTableId : relationship.targetTableId
      let chosen = buildCardinalityMarker(point, port.side, notation[endpoint], halfWidth); let bestConflicts = Infinity
      const shifts = notation[endpoint].maximum === 'one' ? [0, -4, 4, 8, 12, 24, 36] : [0, 4, 8, 12, 24, 36]
      candidateLoop: for (const width of [...new Set([halfWidth, Math.max(2, halfWidth - 1)])]) for (const shift of shifts) {
        const candidate = buildCardinalityMarker(point, port.side, notation[endpoint], width, shift)
        if (markerLastDepth(notation[endpoint], width) + shift > available + EPSILON) continue
        if ([...nodes.query(candidate.bounds)].some(node => node.id !== ownTableId && visualBoundsIntersect(candidate.bounds, node))) continue
        const conflicts = [...markerIndex.query(candidate.bounds)].filter(other => visualBoundsIntersect(candidate.bounds, other.bounds)).length + [...segmentIndex.query(expanded(candidate.bounds, 3))].filter(other => other.relationshipId !== relationship.id && markerIntersectsSegment(candidate, other.a, other.b, 2)).length
        if (conflicts < bestConflicts) { chosen = candidate; bestConflicts = conflicts; chosen.crowded = conflicts > 0 }
        if (!conflicts) break candidateLoop
      }
      const tooShort = markerLastDepth(notation[endpoint], chosen.halfWidth) > available + EPSILON
      // A symbol is never dropped for crowding: an endpoint without room for its own fan slot is
      // drawn at its own row port, marked crowded, and explained in the relationship description.
      if (!anchor && routing.constrained.some(item => item.relationshipId === relationship.id && item.endpoint === endpoint)) notation.description += ` The ${endpoint} endpoint is drawn at its own field row because this busy field has no collision-free fan slot in the current arrangement; Auto layout adds room.`
      if (tooShort || [...nodes.query(chosen.bounds)].some(node => node.id !== ownTableId && visualBoundsIntersect(chosen.bounds, node))) { chosen.suppressed = true; chosen.path = ''; chosen.lineGap = undefined }
      else markerIndex.add(chosen.bounds, chosen)
      return chosen
    }
    const sourceMarker = marker('source'); const targetMarker = marker('target')
    result.set(relationship.id, { path: '', markerPath: `${sourceMarker.path} ${targetMarker.path}`.trim(), sourceMarker, targetMarker, notation, crossings: [], markerCrossings: [], visibleSegments: [] })
  }
  const holes = new Map<string, Map<number, Hole[]>>()
  const addHole = (id: string, index: number, hole: Hole) => { let routeHoles = holes.get(id); if (!routeHoles) { routeHoles = new Map(); holes.set(id, routeHoles) } routeHoles.set(index, [...(routeHoles.get(index) ?? []), hole]) }
  for (const segment of segments) for (const other of segmentIndex.query(expanded(segmentBounds(segment.a, segment.b), 1))) {
    if (segment.relationshipId.localeCompare(other.relationshipId) <= 0) continue
    const point = crossing(segment, other); if (!point) continue
    const route = routing.routes.get(segment.relationshipId)!; const otherRoute = routing.routes.get(other.relationshipId)!
    if ([route, otherRoute].some(item => distance(point, item.points[0]) < 36 || distance(point, item.points.at(-1)!) < 36)) continue
    const gapBounds = { x: point.x - CROSSOVER_HALF_GAP, y: point.y - CROSSOVER_HALF_GAP, width: CROSSOVER_HALF_GAP * 2, height: CROSSOVER_HALF_GAP * 2 }
    if ([...markerIndex.query(gapBounds)].some(marker => visualBoundsIntersect(gapBounds, marker.bounds))) continue
    const visual = result.get(segment.relationshipId); if (!visual) continue
    addHole(segment.relationshipId, segment.index, { start: distance(segment.a, point) - CROSSOVER_HALF_GAP, end: distance(segment.a, point) + CROSSOVER_HALF_GAP }); visual.crossings.push(point)
  }
  for (const [id, visual] of result) for (const endpoint of ['source', 'target'] as const) {
    const marker = endpoint === 'source' ? visual.sourceMarker : visual.targetMarker
    if (marker.suppressed) continue
    const candidates = [...segmentIndex.query(expanded(marker.bounds, 2))].filter(segment => segment.relationshipId !== id && markerIntersectsSegment(marker, segment.a, segment.b))
    if (candidates.length && marker.halfWidth > 2) Object.assign(marker, buildCardinalityMarker(marker.point, marker.side, visual.notation[endpoint], 2, marker.shift))
    for (const segment of candidates) {
      if (!markerIntersectsSegment(marker, segment.a, segment.b)) continue
      const cut = markerCut(marker, segment); if (!cut || cut.start < 8 || cut.end > distance(segment.a, segment.b) - 8) continue
      const other = result.get(segment.relationshipId); if (!other) continue
      const a = pointAlong(segment.a, segment.b, cut.start); const b = pointAlong(segment.a, segment.b, cut.end)
      if ([other.sourceMarker, other.targetMarker].some(own => markerIntersectsSegment(own, a, b))) continue
      addHole(segment.relationshipId, segment.index, cut); other.markerCrossings.push(pointAlong(segment.a, segment.b, (cut.start + cut.end) / 2))
    }
    visual.markerPath = `${visual.sourceMarker.path} ${visual.targetMarker.path}`.trim()
  }
  const labels = new VisualIndex<VisualBounds>()
  for (const relationship of ordered) {
    const visual = result.get(relationship.id); const route = routing.routes.get(relationship.id); if (!visual || !route) continue
    for (const endpoint of ['source', 'target'] as const) {
      const gap = visual[endpoint === 'source' ? 'sourceMarker' : 'targetMarker'].lineGap; if (!gap) continue
      const anchor = route.markerAnchors?.[endpoint]
      const index = anchor?.segmentIndex ?? (endpoint === 'source' ? 0 : route.points.length - 2); const length = distance(route.points[index], route.points[index + 1]); const along = anchor?.along ?? (endpoint === 'source' ? 0 : length)
      addHole(relationship.id, index, endpoint === 'source' ? { start: along + gap.start, end: along + gap.end } : { start: along - gap.end, end: along - gap.start })
    }
    const rendered = pathWithHoles(route.points, holes.get(relationship.id) ?? new Map()); visual.path = rendered.path; visual.visibleSegments = rendered.segments
    const candidates = routeSegments(route.points).map((segment, index) => ({ ...segment, index, length: distance(segment.a, segment.b) })).sort((a, b) => b.length - a.length || a.index - b.index)
    candidateLoop: for (const segment of candidates) {
      const alongHalf = (segment.a.y === segment.b.y ? RELATIONSHIP_LABEL_WIDTH : RELATIONSHIP_LABEL_HEIGHT) / 2
      if (segment.length < alongHalf * 2 + BEND_LABEL_CLEARANCE * 2) continue
      for (const fraction of [.5, .35, .65, .2, .8]) {
        const along = Math.max(alongHalf + BEND_LABEL_CLEARANCE, Math.min(segment.length - alongHalf - BEND_LABEL_CLEARANCE, segment.length * fraction)); const point = pointAlong(segment.a, segment.b, along)
        const bounds = { x: point.x - RELATIONSHIP_LABEL_WIDTH / 2, y: point.y - RELATIONSHIP_LABEL_HEIGHT / 2, width: RELATIONSHIP_LABEL_WIDTH, height: RELATIONSHIP_LABEL_HEIGHT }; const safe = expanded(bounds, LABEL_CLEARANCE)
        if ([...nodes.query(safe)].some(node => visualBoundsIntersect(safe, node))) continue
        if ([...markerIndex.query(safe)].some(marker => visualBoundsIntersect(safe, marker.bounds))) continue
        if ([...labels.query(safe)].some(label => visualBoundsIntersect(safe, label))) continue
        if ([...segmentIndex.query(safe)].some(other => !(other.relationshipId === relationship.id && other.index === segment.index) && segmentIntersectsVisualBounds(other.a, other.b, safe))) continue
        visual.label = point; visual.labelBounds = bounds; labels.add(bounds, bounds); break candidateLoop
      }
    }
  }
  const visibleIndex = new VisualIndex<VisualSegment>()
  for (const [id, visual] of result) for (const [index, segment] of visual.visibleSegments.entries()) visibleIndex.add(expanded(segmentBounds(segment.a, segment.b), 2), { ...segment, index, relationshipId: id })
  for (const [id, visual] of result) for (const marker of [visual.sourceMarker, visual.targetMarker]) if (!marker.suppressed) marker.crowded = [...visibleIndex.query(expanded(marker.bounds, 2))].some(segment => segment.relationshipId !== id && markerIntersectsSegment(marker, segment.a, segment.b)) || [...markerIndex.query(marker.bounds)].some(other => marker !== other && visualBoundsIntersect(marker.bounds, other.bounds))
  byRouting.set(routing, result); return result
}
