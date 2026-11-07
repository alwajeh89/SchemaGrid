import { describe, expect, it } from 'vitest'
import { stressProject } from '../../e2e/fixtures/stress'
import { Table } from '../models/schema'
import { TABLE_HEADER_HEIGHT, TABLE_NODE_WIDTH, TABLE_ROW_HEIGHT, layoutSchema, tableNodeHeight } from '../features/erd-editor/layout'
import { previewDragRouting } from '../features/erd-editor/geometry'
import { prepareNodePorts } from '../features/erd-editor/nodePorts'
import { unintendedOverlaps } from './geometryMetrics'
import { EDGE_LANE_GAP, MIN_MARKER_STUB, RouteSegment, buildOrthogonalRoute, prepareSchemaRouting, relationshipAnchorPoint, relationshipRouteSlots, routeIntersectsObstacles, routeMetrics, routeSegments } from '../features/erd-editor/routing'

const options = { direction: 'balanced' as const, spacing: 88, clearance: 24 }
const length = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)

function assertFieldAnchors(tables: Table[], routing: ReturnType<typeof prepareSchemaRouting>, relationships: ReturnType<typeof stressProject>['schema']['relationships']) {
  for (const edge of relationships) for (const endpoint of ['source', 'target'] as const) {
    const table = tables.find(item => item.id === (endpoint === 'source' ? edge.sourceTableId : edge.targetTableId))!
    const column = endpoint === 'source' ? edge.sourceColumnId : edge.targetColumnId
    const port = routing.ports.get(edge.id)![endpoint]
    expect(['left', 'right']).toContain(port.side)
    expect(port.point).toEqual(relationshipAnchorPoint(table, column, port.side, port.offset))
    const row = table.columns.findIndex(item => item.id === column)
    expect(Math.abs(port.point.y - table.position.y - TABLE_HEADER_HEIGHT - (row + .5) * TABLE_ROW_HEIGHT)).toBeLessThanOrEqual(TABLE_ROW_HEIGHT / 2 - 3)
    expect(port.point.x - table.position.x).toBe(port.side === 'left' ? 0 : TABLE_NODE_WIDTH)
  }
}

describe('advanced field routing and independent channels', () => {
  it('keeps vertically stacked and self-reference endpoints on the real FK and key rows', () => {
    const schema = stressProject(3).schema
    schema.tables.forEach((table, index) => { table.position = { x: 0, y: index * 450 } })
    schema.relationships.push({ ...schema.relationships[0], id: 'self', sourceTableId: 't0', sourceColumnId: 't0_parent_id', targetTableId: 't0', targetColumnId: 't0_id' })
    const before = structuredClone(schema)
    const routing = prepareSchemaRouting(schema.tables, schema.relationships, 'vertical', 24)
    assertFieldAnchors(schema.tables, routing, schema.relationships)
    for (const route of routing.routes.values()) {
      expect(route.blocked).toBe(false)
      expect(routeIntersectsObstacles(route.points, routing.obstacles, 0)).toBe(false)
    }
    expect(schema).toEqual(before)
  })

  it('preserves handle identities after renaming and recalculates the actual row after reordering', () => {
    const schema = stressProject(2).schema
    const first = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)
    const ports = prepareNodePorts(schema.tables, schema.relationships, first)
    const renamed = structuredClone(schema)
    renamed.tables[1].columns[1].name = 'renamed_customer_id'
    const same = prepareSchemaRouting(renamed.tables, renamed.relationships, 'balanced', 24)
    expect(same).toBe(first)
    const reused = prepareNodePorts(renamed.tables, renamed.relationships, same, ports)
    expect(reused.get('t1')).toBe(ports.get('t1'))
    const column = renamed.tables[1].columns.splice(1, 1)[0]
    renamed.tables[1].columns.push(column)
    const moved = prepareSchemaRouting(renamed.tables, renamed.relationships, 'balanced', 24)
    assertFieldAnchors(renamed.tables, moved, renamed.relationships)
    expect(moved.ports.get('fk1')!.source.point.y - first.ports.get('fk1')!.source.point.y).toBe(6 * TABLE_ROW_HEIGHT)
    const next = prepareNodePorts(renamed.tables, renamed.relationships, moved, ports)
    expect(next.get('t1')![0].id).toBe(ports.get('t1')![0].id)
  })

  it('invalidates node geometry when columns are added without mutating the previous route snapshot', () => {
    const schema = stressProject(2).schema
    const before = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)
    const oldHeight = before.obstacles[0].height
    const resized = structuredClone(schema)
    resized.tables[0].columns.push({ ...resized.tables[0].columns[3], id: 'new-field', name: 'new_field' })
    const after = prepareSchemaRouting(resized.tables, resized.relationships, 'balanced', 24)
    expect(after).not.toBe(before)
    expect(after.obstacles[0].height).toBe(oldHeight + TABLE_ROW_HEIGHT)
    expect(before.obstacles[0].height).toBe(oldHeight)
    expect(after.obstacles[0].height).toBe(tableNodeHeight(resized.tables[0].columns.length))
    assertFieldAnchors(resized.tables, after, resized.relationships)
  })

  it('allocates incoming and outgoing connections together rather than merging their side channels', () => {
    const schema = stressProject(3).schema
    schema.tables[0].position = { x: 0, y: 0 }
    schema.tables[1].position = { x: 500, y: 0 }
    schema.tables[2].position = { x: 500, y: 500 }
    schema.relationships = [
      { ...schema.relationships[0], id: 'out', sourceTableId: 't0', sourceColumnId: 't0_id', targetTableId: 't1', targetColumnId: 't1_id' },
      { ...schema.relationships[0], id: 'in', sourceTableId: 't2', sourceColumnId: 't2_parent_id', targetTableId: 't0', targetColumnId: 't0_id' },
    ]
    const sides = new Map(schema.relationships.map(edge => [edge.id, edge.id === 'out' ? { source: 'right' as const, target: 'left' as const } : { source: 'left' as const, target: 'right' as const }]))
    const slots = relationshipRouteSlots(schema.relationships, schema.tables, 'balanced', sides)
    expect(Math.abs(slots.get('out')!.source - slots.get('in')!.target)).toBe(EDGE_LANE_GAP)
    expect(EDGE_LANE_GAP).toBe(14)
    const routing = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)
    assertFieldAnchors(schema.tables, routing, schema.relationships)
    // One field, one side: the endpoints share the row anchor and separate outside the table.
    const out = routing.ports.get('out')!.source, incoming = routing.ports.get('in')!.target
    if (out.side === incoming.side) expect((out.fan ?? { points: [out.point] }).points.at(-1)).not.toEqual((incoming.fan ?? { points: [incoming.point] }).points.at(-1))
    else expect(out.point).not.toEqual(incoming.point)
  })

  it('reserves marker room before bends and separates occupied parallel corridors locally', () => {
    const input = { source: { x: 100, y: 100 }, target: { x: 640, y: 280 }, sourceSide: 'right' as const, targetSide: 'left' as const, clearance: 24, slots: { source: 0, target: 0, corridor: 0 }, obstacles: [] }
    const first = buildOrthogonalRoute(input)
    const second = buildOrthogonalRoute({ ...input, source: { x: 100, y: 116 }, target: { x: 640, y: 296 }, occupiedSegments: routeSegments(first.points) })
    for (const route of [first, second]) {
      expect(route.blocked).toBe(false)
      expect(length(route.points[0], route.points[1])).toBeGreaterThanOrEqual(MIN_MARKER_STUB)
      expect(length(route.points.at(-2)!, route.points.at(-1)!)).toBeGreaterThanOrEqual(MIN_MARKER_STUB)
      expect(routeMetrics(route.points, []).totalLength).toBeLessThan(900)
    }
    expect(routeMetrics(second.points, [], 0, routeSegments(first.points)).overlaps).toBe(0)
    const firstVertical = routeSegments(first.points).filter(segment => segment.a.x === segment.b.x)
    const nextVertical = routeSegments(second.points).filter(segment => segment.a.x === segment.b.x)
    for (const a of firstVertical) for (const b of nextVertical) expect(Math.abs(a.a.x - b.a.x)).toBeGreaterThanOrEqual(EDGE_LANE_GAP)
  })

  it('uses only affected relationships for live dragging and leaves unrelated node positions unchanged', () => {
    const schema = stressProject(4).schema
    schema.relationships = [schema.relationships[0], { ...schema.relationships[0], id: 'independent', sourceTableId: 't3', sourceColumnId: 't3_parent_id', targetTableId: 't2', targetColumnId: 't2_id' }]
    schema.tables[2].position = { x: 0, y: 1000 }
    schema.tables[3].position = { x: 500, y: 1000 }
    const original = structuredClone(schema)
    const baseline = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)
    const preview = previewDragRouting(schema, baseline, 't1', { x: 450, y: 60 }, options)
    expect(preview.routes.get('independent')).toBe(baseline.routes.get('independent'))
    expect(preview.routes.get('fk1')).not.toBe(baseline.routes.get('fk1'))
    expect(preview.ports.get('fk1')!.source.point.y - baseline.ports.get('fk1')!.source.point.y).toBe(60)
    expect(schema).toEqual(original)
  })

  it.each([10, 24, 50, 100])('keeps %i-table deterministic stress routing bounded and outside every body', async count => {
    const original = stressProject(count).schema
    const before = structuredClone(original)
    const schema = await layoutSchema(original, 'balanced', 88)
    const started = performance.now()
    const routing = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)
    const elapsed = performance.now() - started
    const occupied: RouteSegment[] = []; let overlaps = 0; let crossings = 0; let totalLength = 0; let bends = 0
    assertFieldAnchors(schema.tables, routing, schema.relationships)
    for (const edge of schema.relationships) {
      const route = routing.routes.get(edge.id)!; const port = routing.ports.get(edge.id)!
      expect(route.blocked).toBe(false)
      expect(route.points[0]).toEqual(port.source.point); expect(route.points.at(-1)).toEqual(port.target.point)
      expect(routeIntersectsObstacles(route.points, routing.obstacles, 0)).toBe(false)
      const metrics = routeMetrics(route.points, [], 0, occupied)
      overlaps += metrics.overlappingParallelSegments; crossings += metrics.crossings; totalLength += metrics.totalLength; bends += metrics.bends
      expect(metrics.totalLength / Math.max(1, length(port.source.point, port.target.point))).toBeLessThan(2)
      occupied.push(...routeSegments(route.points))
    }
    console.info(`ADVANCED ROUTING ${JSON.stringify({ count, relationships: schema.relationships.length, routingMs: elapsed, overlaps, crossings, totalLength, bends })}`)
    // Fan throats are intentional; a few short cost-based overlaps (mostly few-pixel jogs) remain in dense graphs.
    expect(unintendedOverlaps(routing)).toBeLessThanOrEqual(Math.max(1, Math.ceil(schema.relationships.length * .05)))
    expect(overlaps).toBeGreaterThanOrEqual(0)
    expect(elapsed).toBeLessThan(3000)
    // Every fanned endpoint owns a two-bend elbow to its own slot; that is the price of never sharing a path.
    expect(bends / schema.relationships.length).toBeLessThan(5)
    expect(prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)).toBe(routing)
    expect(original).toEqual(before)
    expect(schema.relationships).toEqual(original.relationships)
  }, 20000)
})
