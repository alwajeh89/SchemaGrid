import { describe, expect, it } from 'vitest'
import { DatabaseSchema, Relationship, Table, createEmptySchema, emptyProvenance } from '../models/schema'
import { TABLE_HEADER_HEIGHT, TABLE_NODE_WIDTH, TABLE_ROW_HEIGHT, layoutSchema, tableNodeHeight } from '../features/erd-editor/layout'
import { RouteSegment, buildOrthogonalRoute, prepareSchemaRouting, relationshipAnchorPoint, routeIntersectsObstacles, routeMetrics, routeSegments } from '../features/erd-editor/routing'
import { unintendedOverlaps } from './geometryMetrics'

function graphFixture(count: number): DatabaseSchema {
  const schema = createEmptySchema(`Geometry ${count}`)
  schema.tables = Array.from({ length: count }, (_, index): Table => ({
    id: `table-${index}`, name: `entity_${String(index).padStart(2, '0')}`, indexes: [], position: { x: 0, y: 0 }, provenance: emptyProvenance(),
    columns: Array.from({ length: 3 + index % 7 }, (_, column) => ({ id: `column-${index}-${column}`, name: column ? `field_${column}` : 'id', dataType: 'integer', nullable: false, unique: column === 0, primaryKey: column === 0, provenance: emptyProvenance() })),
  }))
  const connect = (source: number, target: number) => {
    const table = schema.tables[source]
    const relationship: Relationship = { id: `edge-${source}-${target}`, name: `fk_${source}_${target}`, sourceTableId: table.id, sourceColumnId: table.columns[1].id, targetTableId: schema.tables[target].id, targetColumnId: schema.tables[target].columns[0].id, cardinality: 'one-to-many', provenance: emptyProvenance() }
    if (!schema.relationships.some(edge => edge.id === relationship.id)) schema.relationships.push(relationship)
  }
  const connected = count > 5 ? count - 2 : count
  for (let index = 1; index < connected; index += 1) connect(index, Math.floor((index - 1) / 2))
  // Cycles, junctions, multiple branches, and a disconnected two-node component.
  for (let index = 3; index < connected; index += 5) { connect(index, (index + 2) % connected); connect(index, Math.max(0, index - 2)) }
  if (connected !== count) connect(count - 1, count - 2)
  return schema
}

function geometry(schema: DatabaseSchema) {
  const routing = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)
  let intersections = 0; let crossings = 0; let overlappingParallelSegments = 0; let totalLength = 0; let maximumLength = 0; let totalBends = 0; let minimumClearance = Infinity; let maximumStretch = 0
  const occupied: RouteSegment[] = []
  for (const relationship of schema.relationships) {
    const route = routing.routes.get(relationship.id)!; const port = routing.ports.get(relationship.id)!
    expect(route.blocked, `${relationship.id} has no route`).toBe(false)
    expect(route.points[0]).toEqual(port.source.point); expect(route.points.at(-1)).toEqual(port.target.point)
    expect(routeIntersectsObstacles(route.points, routing.obstacles, 0)).toBe(false)
    const unrelated = routing.obstacles.filter(rect => rect.id !== relationship.sourceTableId && rect.id !== relationship.targetTableId)
    const metrics = routeMetrics(route.points, unrelated, 0, occupied)
    intersections += metrics.nodeIntersections; crossings += metrics.crossings; overlappingParallelSegments += metrics.overlappingParallelSegments
    totalLength += metrics.totalLength; maximumLength = Math.max(maximumLength, metrics.totalLength); totalBends += metrics.bends; minimumClearance = Math.min(minimumClearance, metrics.minimumClearance)
    const direct = Math.abs(port.source.point.x - port.target.point.x) + Math.abs(port.source.point.y - port.target.point.y)
    maximumStretch = Math.max(maximumStretch, metrics.totalLength / Math.max(1, direct)); occupied.push(...routeSegments(route.points))
  }
  let nodeOverlaps = 0
  for (let left = 0; left < routing.obstacles.length; left += 1) for (let right = left + 1; right < routing.obstacles.length; right += 1) {
    const a = routing.obstacles[left]; const b = routing.obstacles[right]
    if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) nodeOverlaps += 1
  }
  const width = Math.max(...routing.obstacles.map(rect => rect.x + rect.width)) - Math.min(...routing.obstacles.map(rect => rect.x))
  const height = Math.max(...routing.obstacles.map(rect => rect.y + rect.height)) - Math.min(...routing.obstacles.map(rect => rect.y))
  // Shared trunks/fan throats of one field group are intentional; count only the rest.
  overlappingParallelSegments = unintendedOverlaps(routing)
  return { intersections, crossings, overlappingParallelSegments, totalLength, maximumLength, averageBends: totalBends / schema.relationships.length, minimumClearance, nodeOverlaps, area: width * height, aspectRatio: Math.max(width / height, height / width), maximumStretch }
}

describe('professional graph geometry', () => {
  it.each([4, 12, 24, 55])('keeps %i variable-size tables balanced and every relationship outside bodies', async count => {
    const fixture = graphFixture(count); const before = structuredClone(fixture)
    const first = await layoutSchema(fixture, 'balanced', 88); const second = await layoutSchema(fixture, 'balanced', 88)
    expect(first.tables.map(table => table.position)).toEqual(second.tables.map(table => table.position))
    expect(first.relationships).toEqual(before.relationships); expect(fixture).toEqual(before)
    const started = performance.now(); const metrics = geometry(first); const elapsed = performance.now() - started
    console.info(`ERD ${count}: ${JSON.stringify({ ...metrics, routingMs: Math.round(elapsed) })}`)
    expect(metrics.intersections).toBe(0); expect(metrics.nodeOverlaps).toBe(0); expect(metrics.minimumClearance).toBeGreaterThanOrEqual(24 - .001)
    // Individual fans add a two-bend elbow per fanned endpoint instead of sharing a trunk.
    expect(metrics.averageBends).toBeLessThan(6); expect(metrics.maximumStretch).toBeLessThan(3)
    expect(metrics.aspectRatio).toBeLessThan(3); expect(metrics.area).toBeGreaterThan(0)
    expect(metrics.totalLength).toBeGreaterThan(0); expect(metrics.maximumLength).toBeLessThan(1600)
    expect(metrics.crossings).toBeLessThanOrEqual(first.relationships.length)
    expect(metrics.overlappingParallelSegments).toBeLessThanOrEqual(Math.ceil(first.relationships.length * .1))
    expect(elapsed).toBeLessThan(3000)
  }, 20000)

  it('uses precise row centers and keeps shared-column connection ports distinct', async () => {
    const fixture = await layoutSchema(graphFixture(12), 'balanced', 88); const routing = prepareSchemaRouting(fixture.tables, fixture.relationships, 'balanced', 22)
    const signatures = new Set<string>()
    for (const relationship of fixture.relationships) {
      const table = fixture.tables.find(item => item.id === relationship.sourceTableId)!
      const port = routing.ports.get(relationship.id)!.source
      const row = table.columns.findIndex(column => column.id === relationship.sourceColumnId)
      if (port.side === 'left' || port.side === 'right') expect(port.point.y).toBe(table.position.y + TABLE_HEADER_HEIGHT + (row + .5) * TABLE_ROW_HEIGHT + port.offset)
      signatures.add(JSON.stringify(routing.routes.get(relationship.id)!.points))
    }
    expect(signatures.size).toBe(fixture.relationships.length)
  })

  it('does not route a return segment through either endpoint table', () => {
    const source = { id: 'source', x: 0, y: 0, width: 304, height: 204 }; const target = { id: 'target', x: 470, y: 30, width: 304, height: 204 }
    const obstacle = { id: 'middle', x: 350, y: -60, width: 60, height: 300 }
    const route = buildOrthogonalRoute({ source: { x: 304, y: 120 }, target: { x: 470, y: 140 }, sourceSide: 'right', targetSide: 'left', clearance: 22, slots: { source: 0, target: 0, corridor: 0 }, obstacles: [source, target, obstacle], sourceTableId: 'source', targetTableId: 'target' })
    expect(route.blocked).toBe(false); expect(routeIntersectsObstacles(route.points, [source, target, obstacle], 0)).toBe(false)
    expect(routeMetrics(route.points, [obstacle]).bends).toBeLessThanOrEqual(6)
  })

  it('spreads incoming and outgoing anchors sharing the same table field and side', () => {
    const fixture = graphFixture(4); const [a, b, c] = fixture.tables
    a.position = { x: 0, y: 0 }; b.position = { x: 500, y: 0 }; c.position = { x: 500, y: 400 }
    fixture.tables = [a, b, c]
    fixture.relationships = [{ ...fixture.relationships[0], id: 'outgoing', sourceTableId: a.id, sourceColumnId: a.columns[0].id, targetTableId: b.id, targetColumnId: b.columns[0].id }, { ...fixture.relationships[0], id: 'incoming', sourceTableId: c.id, sourceColumnId: c.columns[1].id, targetTableId: a.id, targetColumnId: a.columns[0].id }]
    const routing = prepareSchemaRouting(fixture.tables, fixture.relationships, 'balanced', 24)
    const outgoing = routing.ports.get('outgoing')!.source; const incoming = routing.ports.get('incoming')!.target
    expect(outgoing.side).toBe('right'); expect(incoming.side).toBe('right')
    // Two endpoints on one field row and side split that row into two ports a whole symbol pitch
    // apart, both inside the row: each leaves straight with its own symbol, nothing shared.
    expect(Math.abs(outgoing.point.y - incoming.point.y)).toBeGreaterThanOrEqual(26)
    expect(outgoing.fan ?? incoming.fan).toBeUndefined()
    const row = TABLE_HEADER_HEIGHT + TABLE_ROW_HEIGHT / 2
    for (const port of [outgoing, incoming]) expect(Math.abs(port.point.y - row)).toBeLessThan(TABLE_ROW_HEIGHT / 2)
    expect([...routing.routes.values()].every(route => !route.blocked)).toBe(true)
  })

  it('returns a safe blocked result when a dragged node covers another relationship anchor', () => {
    const route = buildOrthogonalRoute({ source: { x: 304, y: 80 }, target: { x: 450, y: 80 }, sourceSide: 'right', targetSide: 'left', clearance: 22, slots: { source: 0, target: 0, corridor: 0 }, obstacles: [{ id: 'source', x: 0, y: 0, width: 304, height: 172 }, { id: 'covering', x: 270, y: 20, width: 304, height: 172 }] })
    expect(route.blocked).toBe(true); expect(route.points).toEqual([])
  })

  it('keeps self-reference routes outside the table and preserves the real column endpoints', async () => {
    const fixture = graphFixture(4); const table = fixture.tables[0]
    table.position = { x: 0, y: 0 }; fixture.tables = [table]; fixture.relationships = [{ ...fixture.relationships[0], id: 'self', sourceTableId: table.id, sourceColumnId: table.columns[1].id, targetTableId: table.id, targetColumnId: table.columns[0].id }]
    const routing = prepareSchemaRouting(fixture.tables, fixture.relationships, 'balanced', 22); const route = routing.routes.get('self')!
    expect(route.blocked).toBe(false); expect(routeIntersectsObstacles(route.points, routing.obstacles, 0)).toBe(false)
    expect(route.points[0]).toEqual(relationshipAnchorPoint(table, table.columns[1].id, 'right'))
    expect(route.points.at(-1)).toEqual(relationshipAnchorPoint(table, table.columns[0].id, 'right'))
    expect(TABLE_NODE_WIDTH).toBe(304); expect(tableNodeHeight(3)).toBe(140)
  })

  it('separates occupied parallel corridors without introducing an outer diagram loop', () => {
    const input = { source: { x: 100, y: 100 }, target: { x: 640, y: 280 }, sourceSide: 'right' as const, targetSide: 'left' as const, clearance: 22, slots: { source: 0, target: 0, corridor: 0 }, obstacles: [] }
    const first = buildOrthogonalRoute(input); const second = buildOrthogonalRoute({ ...input, source: { x: 100, y: 110 }, target: { x: 640, y: 290 }, occupiedSegments: routeSegments(first.points) })
    expect(second.points).not.toEqual(first.points)
    const metrics = routeMetrics(second.points, [], 0, routeSegments(first.points))
    expect(metrics.overlaps).toBe(0); expect(metrics.totalLength).toBeLessThan(900)
  })
})
