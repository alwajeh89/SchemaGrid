// @vitest-environment node
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { prepareRelationshipVisuals, relationshipNotation, visualBoundsIntersect } from '../../features/erd-editor/diagramVisuals'
import { hasHardConflicts, inspectGeometry, layoutAndRepair, makeRoomForCrowdedFields, previewDragRouting, safeDropPosition, tableRect } from '../../features/erd-editor/geometry'
import { TABLE_NODE_WIDTH, tableNodeHeight } from '../../features/erd-editor/layout'
import { prepareSchemaRouting, routeIntersectsObstacles, routeSegments } from '../../features/erd-editor/routing'
import type { DatabaseSchema } from '../../models/schema'
import { TOPOLOGIES, type Topology, buildGraph, rowCenter } from './generators'
import { appendFileSync, mkdirSync } from 'node:fs'
import { asyncProperty, property, prng } from './harness'

const FAMILY = 'ERD geometry and routing'
const options = { direction: 'balanced' as const, spacing: 88, clearance: 24 }
const routingOf = (schema: DatabaseSchema) => prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)
const graph = (maxSize: number) => fc.record({ topology: fc.constantFrom<Topology>(...TOPOLOGIES), size: fc.integer({ min: 1, max: maxSize }), seed: fc.integer() })
const overlapping = (schema: DatabaseSchema) => schema.tables.some((table, index) => schema.tables.slice(index + 1).some(other => visualBoundsIntersect(tableRect(table), tableRect(other))))
/** Quality metrics are recorded (not asserted) so aesthetics are reported separately from correctness. */
function metrics(name: string, schema: DatabaseSchema, routing: ReturnType<typeof routingOf>) {
  const visuals = prepareRelationshipVisuals(schema, routing)
  const markers = [...visuals.values()].flatMap(visual => [visual.sourceMarker, visual.targetMarker]).filter(marker => !marker.suppressed)
  let markerCollisions = 0
  for (let index = 0; index < markers.length; index++) for (let other = index + 1; other < markers.length; other++) if (visualBoundsIntersect(markers[index].bounds, markers[other].bounds)) markerCollisions++
  const labels = [...visuals.values()].flatMap(visual => visual.labelBounds ? [visual.labelBounds] : [])
  const labelCollisions = labels.filter(label => routing.obstacles.some(node => visualBoundsIntersect(label, node))).length
  const diagnostics = inspectGeometry(schema, routing, 'AUTO_LAYOUT', 24)
  const bends = [...routing.routes.values()].reduce((sum, route) => sum + Math.max(0, route.points.length - 2), 0)
  const length = [...routing.routes.values()].reduce((sum, route) => sum + routeSegments(route.points).reduce((total, segment) => total + Math.abs(segment.a.x - segment.b.x) + Math.abs(segment.a.y - segment.b.y), 0), 0)
  const xs = schema.tables.flatMap(table => [table.position.x, table.position.x + TABLE_NODE_WIDTH]), ys = schema.tables.flatMap(table => [table.position.y, table.position.y + tableNodeHeight(table.columns.length)])
  mkdirSync('qa-results', { recursive: true })
  appendFileSync('qa-results/geometry-metrics.jsonl', `${JSON.stringify({ name, tables: schema.tables.length, relationships: schema.relationships.length, markerCollisions, labelCollisions, suppressedMarkers: [...visuals.values()].flatMap(visual => [visual.sourceMarker, visual.targetMarker]).filter(marker => marker.suppressed).length, parallelOverlaps: diagnostics.parallelOverlaps, clearanceIssues: diagnostics.insufficientClearanceIds.length, constrained: routing.constrained.length, bends, length: Math.round(length), bbox: [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)] })}\n`)
}

/** Correctness invariants for any routed diagram whose tables do not overlap. */
function expectRoutedCorrectly(schema: DatabaseSchema, routing: ReturnType<typeof routingOf>) {
  expect(routing).not.toHaveProperty('bundles')
  expect([...routing.routes.keys()].sort()).toEqual(schema.relationships.map(edge => edge.id).sort())
  const visuals = prepareRelationshipVisuals(schema, routing)
  for (const edge of schema.relationships) {
    const route = routing.routes.get(edge.id)!, ports = routing.ports.get(edge.id)!
    expect(route.blocked, `${edge.id} blocked`).toBe(false)
    for (const point of route.points) expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true)
    for (const segment of routeSegments(route.points)) expect(segment.a.x === segment.b.x || segment.a.y === segment.b.y).toBe(true)
    const source = schema.tables.find(table => table.id === edge.sourceTableId)!, target = schema.tables.find(table => table.id === edge.targetTableId)!
    expect(route.points[0]).toEqual(ports.source.point); expect(route.points.at(-1)).toEqual(ports.target.point)
    // Field-level anchors: on the table's side edge, inside the column's own row.
    for (const [table, port, columnId] of [[source, ports.source, edge.sourceColumnId], [target, ports.target, edge.targetColumnId]] as const) {
      expect([table.position.x, table.position.x + TABLE_NODE_WIDTH]).toContain(port.point.x)
      expect(Math.abs(port.point.y - rowCenter(table, columnId))).toBeLessThanOrEqual(13)
    }
    const unrelated = routing.obstacles.filter(rect => rect.id !== edge.sourceTableId && rect.id !== edge.targetTableId)
    expect(routeIntersectsObstacles(route.points, unrelated, 0), `${edge.id} crosses an unrelated table`).toBe(false)
    expect(visuals.get(edge.id)!.path).not.toBe('')
  }
}

describe('ERD geometry — generated', () => {
  it('routes every relationship of arbitrary topologies individually, orthogonally and outside unrelated tables', () => property(FAMILY, 'geometry routing invariants', graph(28), spec => {
    const schema = buildGraph(spec), before = structuredClone(schema), routing = routingOf(schema)
    expectRoutedCorrectly(schema, routing)
    expect(schema).toEqual(before)
    if (spec.seed % 7 === 0) metrics(`grid ${spec.topology} ${spec.size}`, schema, routing)
  }, 900))

  it('is translation invariant (metamorphic): moving the whole diagram moves every route identically', () => property(FAMILY, 'geometry translation invariance', fc.tuple(graph(16), fc.integer({ min: -3000, max: 3000 }), fc.integer({ min: -3000, max: 3000 })), ([spec, dx, dy]) => {
    const schema = buildGraph(spec), moved = structuredClone(schema)
    moved.tables.forEach(table => { table.position = { x: table.position.x + dx, y: table.position.y + dy } })
    const a = routingOf(schema), b = routingOf(moved)
    // Fractional row offsets make the last bits of a coordinate depend on magnitude; compare to 1e-6.
    for (const [id, route] of a.routes) {
      const moved = b.routes.get(id)!.points
      expect(moved).toHaveLength(route.points.length)
      route.points.forEach((point, index) => { expect(moved[index].x - dx).toBeCloseTo(point.x, 6); expect(moved[index].y - dy).toBeCloseTo(point.y, 6) })
    }
  }, 300))

  it('Auto Layout separates tables, routes everything and gives every busy field its own fan slots', () => asyncProperty(FAMILY, 'geometry auto layout', graph(24), async spec => {
    const schema = buildGraph(spec), result = await layoutAndRepair(schema, options, 'AUTO_LAYOUT')
    expect(overlapping(result.schema)).toBe(false)
    expect(result.schema.relationships).toEqual(schema.relationships)
    expect(result.schema.tables.map(({ position: _position, ...table }) => table)).toEqual(schema.tables.map(({ position: _position, ...table }) => table))
    expect(hasHardConflicts(result.diagnostics), JSON.stringify({ ...result.diagnostics, origin: undefined })).toBe(false)
    expect(result.diagnostics.constrainedEndpointIds).toEqual([])
    expectRoutedCorrectly(result.schema, result.routing)
    if (spec.seed % 5 === 0) metrics(`auto ${spec.topology} ${spec.size}`, result.schema, result.routing)
  }, 350))

  it('Auto Layout is deterministic', () => asyncProperty(FAMILY, 'geometry auto layout deterministic', graph(16), async spec => {
    const schema = buildGraph(spec)
    const [first, second] = [await layoutAndRepair(schema, options, 'AUTO_LAYOUT'), await layoutAndRepair(structuredClone(schema), options, 'AUTO_LAYOUT')]
    expect(second.schema.tables.map(table => table.position)).toEqual(first.schema.tables.map(table => table.position))
  }, 100))

  it('keeps 3–40 references to one key individually visible after Auto Layout', () => asyncProperty(FAMILY, 'geometry high-degree hubs', fc.record({ degree: fc.constantFrom(3, 5, 10, 20, 40), seed: fc.integer(), extra: fc.integer({ min: 0, max: 4 }) }), async ({ degree, seed, extra }) => {
    const schema = buildGraph({ topology: 'star', size: degree + 1, seed })
    // Extra unrelated tables and a few cross links make the hub's neighborhood realistic.
    const random = prng(seed)
    for (let index = 0; index < extra; index++) schema.tables.push({ ...structuredClone(schema.tables[1]), id: `extra_${index}`, name: `extra_${index}`, columns: schema.tables[1].columns.map(column => ({ ...column, id: `extra_${index}_${column.id}` })) })
    if (random.chance(.5) && schema.tables.length > 3) schema.relationships.push({ ...structuredClone(schema.relationships[0]), id: 'cross', name: 'fk_cross', sourceTableId: schema.tables[2].id, sourceColumnId: schema.tables[2].columns.at(-1)!.id, targetTableId: schema.tables[1].id, targetColumnId: schema.tables[1].columns[0].id })
    const result = await layoutAndRepair(schema, options, 'AUTO_LAYOUT')
    expect(hasHardConflicts(result.diagnostics)).toBe(false)
    expect(result.diagnostics.constrainedEndpointIds).toEqual([])
    expectRoutedCorrectly(result.schema, result.routing)
    const hubSlots = schema.relationships.filter(edge => edge.targetTableId === schema.tables[0].id).map(edge => { const port = result.routing.ports.get(edge.id)!.target; return JSON.stringify(port.fan?.points.at(-1) ?? port.point) })
    expect(new Set(hubSlots).size).toBe(hubSlots.length)
    const markers = [...prepareRelationshipVisuals(result.schema, result.routing).values()].flatMap(visual => [visual.sourceMarker, visual.targetMarker])
    expect(markers.every(marker => !marker.suppressed)).toBe(true)
    for (let index = 0; index < markers.length; index++) for (let other = index + 1; other < markers.length; other++) expect(visualBoundsIntersect(markers[index].bounds, markers[other].bounds)).toBe(false)
    metrics(`hub ${degree}`, result.schema, result.routing)
  }, 60))

  it('Make room never moves a crowded table, never creates overlaps and never makes geometry worse', () => property(FAMILY, 'geometry make room', fc.record({ degree: fc.integer({ min: 3, max: 14 }), gap: fc.integer({ min: 30, max: 160 }), seed: fc.integer(), side: fc.boolean() }), ({ degree, gap, seed, side }) => {
    const schema = buildGraph({ topology: 'star', size: degree + 1, seed })
    schema.tables[0].position = { x: side ? TABLE_NODE_WIDTH + gap : -TABLE_NODE_WIDTH - gap, y: 200 }
    let y = 0
    for (const table of schema.tables.slice(1)) { table.position = { x: 0, y }; y += tableNodeHeight(table.columns.length) + 60 }
    const before = inspectGeometry(schema, routingOf(schema), 'PROGRAMMATIC_UPDATE', 24)
    const result = makeRoomForCrowdedFields(schema, options, 'PROGRAMMATIC_UPDATE')
    expect(overlapping(result.schema)).toBe(false)
    expect(result.schema.relationships).toEqual(schema.relationships)
    const crowded = new Set(routingOf(schema).constrained.map(item => item.tableId))
    for (const id of crowded) expect(result.schema.tables.find(table => table.id === id)!.position).toEqual(schema.tables.find(table => table.id === id)!.position)
    expect(result.diagnostics.constrainedEndpointIds.length).toBeLessThanOrEqual(before.constrainedEndpointIds.length)
    expect(result.diagnostics.overlappingTableIds).toEqual([])
  }, 300))

  it('drag preview reroutes only what the move affects and never mutates the baseline', () => property(FAMILY, 'geometry drag preview', fc.tuple(graph(14), fc.nat(), fc.integer({ min: -300, max: 300 }), fc.integer({ min: -300, max: 300 })), ([spec, pick, dx, dy]) => {
    const schema = buildGraph(spec), baseline = routingOf(schema), table = schema.tables[pick % schema.tables.length]
    const snapshot = structuredClone([...baseline.routes]), ports = structuredClone([...baseline.ports])
    const preview = previewDragRouting(schema, baseline, table.id, { x: table.position.x + dx, y: table.position.y + dy }, options)
    expect([...baseline.routes]).toEqual(snapshot); expect([...baseline.ports]).toEqual(ports)
    for (const edge of schema.relationships) {
      const route = preview.routes.get(edge.id)!
      for (const point of route.points) expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true)
      const attached = edge.sourceTableId === table.id || edge.targetTableId === table.id
      if (!attached && !routeIntersectsObstacles(baseline.routes.get(edge.id)!.points, [tableRect({ ...table, position: { x: table.position.x + dx, y: table.position.y + dy } })], 24)) expect(route).toBe(baseline.routes.get(edge.id))
    }
  }, 300))

  it('safe drop never lands on another table', () => property(FAMILY, 'geometry safe drop', fc.tuple(graph(12), fc.nat(), fc.integer({ min: -1500, max: 1500 }), fc.integer({ min: -1500, max: 1500 })), ([spec, pick, x, y]) => {
    const schema = buildGraph(spec), table = schema.tables[pick % schema.tables.length]
    const drop = safeDropPosition(schema.tables, table.id, { x, y }, table.position)
    const moved = schema.tables.map(item => item.id === table.id ? { ...item, position: drop.position } : item)
    if (!drop.reverted) expect(moved.filter(item => item.id !== table.id).some(item => visualBoundsIntersect(tableRect(item), tableRect(moved.find(entry => entry.id === table.id)!)))).toBe(false)
    else expect(drop.position).toEqual(table.position)
  }, 200))

  it("draws Crow's Foot notation that matches the confirmed semantics", () => property(FAMILY, 'geometry crows foot semantics', fc.record({ seed: fc.integer(), nullable: fc.boolean(), unique: fc.boolean(), cardinality: fc.constantFrom('one-to-one', 'one-to-many', 'many-to-many' as const), confirmed: fc.boolean() }), ({ seed, nullable, unique, cardinality, confirmed }) => {
    const schema = buildGraph({ topology: 'chain', size: 2, seed }), edge = schema.relationships[0]
    const column = schema.tables[1].columns.find(item => item.id === edge.sourceColumnId)!
    column.nullable = nullable; column.unique = unique; edge.cardinality = cardinality; edge.provenance.confirmed = confirmed
    const notation = relationshipNotation(schema, edge), manyToMany = cardinality === 'many-to-many' && confirmed
    // Independent oracle: the dependent-side minimum is never inferred from a non-null FK.
    expect(notation.source.minimum).toBe('unknown')
    expect(notation.target).toEqual(manyToMany ? { maximum: 'many', minimum: 'unknown' } : { maximum: 'one', minimum: nullable ? 'zero' : 'one' })
    expect(notation.source.maximum).toBe(!manyToMany && (unique || (cardinality === 'one-to-one' && confirmed)) ? 'one' : 'many')
    const visual = prepareRelationshipVisuals(schema, routingOf(schema)).get(edge.id)!
    expect(!!visual.targetMarker.circle).toBe(notation.target.minimum === 'zero')
  }, 300))

  it('handles 50, 100 and 200-table diagrams without losing or blocking a relationship', () => asyncProperty(FAMILY, 'geometry large diagrams', fc.record({ size: fc.constantFrom(50, 100, 200), topology: fc.constantFrom<Topology>('tree', 'dag', 'disconnected', 'hub'), seed: fc.integer() }), async spec => {
    const schema = buildGraph(spec), started = performance.now(), result = await layoutAndRepair(schema, options, 'AUTO_LAYOUT'), ms = performance.now() - started
    expect(overlapping(result.schema)).toBe(false)
    expect(result.routing.routes.size).toBe(schema.relationships.length)
    for (const route of result.routing.routes.values()) expect(route.blocked).toBe(false)
    expect(result.diagnostics.intersectingRelationshipIds).toEqual([])
    metrics(`large ${spec.topology} ${spec.size} (${Math.round(ms)} ms)`, result.schema, result.routing)
  }, 8))
})
