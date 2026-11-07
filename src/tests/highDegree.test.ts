import { describe, expect, it } from 'vitest'
import { organizationProject, organizationScreenshotProject } from '../../e2e/fixtures/highDegree'
import { stressProject } from '../../e2e/fixtures/stress'
import { prepareRelationshipVisuals, markerIntersectsSegment, visualBoundsIntersect } from '../features/erd-editor/diagramVisuals'
import { createDiagramSvg } from '../features/erd-editor/exportDiagram'
import { layoutAndRepair, previewDragRouting } from '../features/erd-editor/geometry'
import { TABLE_HEADER_HEIGHT, TABLE_ROW_HEIGHT } from '../features/erd-editor/layout'
import { FAN_OUT_SETTINGS, fanReach, isSharedFieldThroat, prepareSchemaRouting, relationshipAnchorPoint, routeMetrics, routeSegments } from '../features/erd-editor/routing'
import { THEMES, THEME_IDS } from '../lib/themes'

const options = { direction: 'balanced' as const, spacing: 88, clearance: 24 }
const length = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)

function check(schema: ReturnType<typeof organizationProject>['schema'], routing = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)) {
  const visuals = prepareRelationshipVisuals(schema, routing)
  for (const edge of schema.relationships) {
    const route = routing.routes.get(edge.id)!, ports = routing.ports.get(edge.id)!, visual = visuals.get(edge.id)!
    expect(route.blocked, edge.id).toBe(false)
    expect(routeMetrics(route.points, routing.obstacles).nodeIntersections).toBe(0)
    for (const endpoint of ['source', 'target'] as const) {
      const port = ports[endpoint], marker = endpoint === 'source' ? visual.sourceMarker : visual.targetMarker
      const table = schema.tables.find(table => table.id === (endpoint === 'source' ? edge.sourceTableId : edge.targetTableId))!
      const columnId = endpoint === 'source' ? edge.sourceColumnId : edge.targetColumnId
      expect(port.point).toEqual(relationshipAnchorPoint(table, columnId, port.side, port.offset))
      const center = table.position.y + TABLE_HEADER_HEIGHT + (table.columns.findIndex(column => column.id === columnId) + .5) * TABLE_ROW_HEIGHT
      // Always inside the field row: split ports sit at most 13px from its center.
      expect(Math.abs(port.point.y - center)).toBeLessThanOrEqual(TABLE_ROW_HEIGHT / 2 - 3)
      expect(endpoint === 'source' ? route.points[0] : route.points.at(-1)).toEqual(port.point)
      for (const node of routing.obstacles) if (!marker.suppressed) expect(visualBoundsIntersect(marker.bounds, node), `${edge.id} marker in ${node.id}`).toBe(false)
      const anchor = route.markerAnchors?.[endpoint]
      if (anchor) {
        expect(anchor.available).toBeGreaterThanOrEqual(36)
        expect(marker.point).toEqual(anchor.point)
        const segment = routeSegments(route.points)[anchor.segmentIndex]
        expect(segment.a.y).toBe(segment.b.y)
        expect(length(segment.a, anchor.point) + length(anchor.point, segment.b)).toBeCloseTo(length(segment.a, segment.b))
      }
    }
  }
  return { routing, visuals }
}

describe('adaptive shared-field fan-out', () => {
  it.each([2, 5, 10, 20])('keeps %i same-side references on the PK row with distinct outside markers', degree => {
    const schema = organizationProject(degree, true).schema, before = structuredClone(schema)
    // No group is too large to fan: every reference gets its own slot by default.
    const { routing, visuals } = check(schema)
    expect(routing.constrained).toEqual([])
    const occupied: ReturnType<typeof routeSegments> = []
    const previous: Array<{ id: string; segment: ReturnType<typeof routeSegments>[number] }> = []
    for (const [id, route] of routing.routes) {
      const metric = routeMetrics(route.points, [], 0, occupied)
      expect(metric.crossings).toBe(0)
      for (const segment of routeSegments(route.points)) for (const other of previous) if (routeMetrics([segment.a, segment.b], [], 0, [other.segment]).overlaps) expect(isSharedFieldThroat(segment, other.segment, routing.ports.get(id)!.target, routing.ports.get(other.id)!.target)).toBe(true)
      previous.push(...routeSegments(route.points).map(segment => ({ id, segment })))
      occupied.push(...routeSegments(route.points))
    }
    const markers = [...visuals.values()].map(visual => visual.targetMarker)
    for (const [index, marker] of markers.entries()) {
      expect(marker.suppressed).toBe(false)
      for (const other of markers.slice(index + 1)) expect(visualBoundsIntersect(marker.bounds, other.bounds)).toBe(false)
      for (const [id, other] of visuals) if (other.targetMarker !== marker) for (const segment of other.visibleSegments) expect(markerIntersectsSegment(marker, segment.a, segment.b), id).toBe(false)
    }
    // Two references split the row into two straight ports; larger groups fan out.
    const fans = [...routing.routes.values()].map(route => route.markerAnchors?.target).filter(Boolean)
    expect(fans).toHaveLength(degree === 2 ? 0 : degree)
    if (degree === 2) { const [a, b] = [...routing.ports.values()].map(pair => pair.target.point.y); expect(Math.abs(a - b)).toBeGreaterThanOrEqual(26) }
    {
      const y = fans.map(anchor => anchor!.point.y).sort((a, b) => a - b)
      for (let i = 1; i < y.length; i++) expect(y[i] - y[i - 1]).toBeGreaterThanOrEqual(FAN_OUT_SETTINGS.markerSpacing - .001)
    }
    // Reach is bounded by the group's own size (strict reach, or 1.5× in the relaxed pass).
    const reach = fanReach(degree, 26)
    for (const port of routing.ports.values()) if (port.target.fan) {
      const segments = routeSegments(port.target.fan.points)
      expect(segments.reduce((sum, segment) => sum + length(segment.a, segment.b), 0)).toBeLessThanOrEqual(reach.leader * 1.5)
      expect(Math.abs(port.target.fan.points.at(-1)!.x - port.target.point.x)).toBeLessThanOrEqual(reach.depth * 1.5)
    }
    for (const [id, route] of routing.routes) {
      const port = routing.ports.get(id)!
      expect(routeMetrics(route.points, []).totalLength / length(port.source.point, port.target.point)).toBeLessThan(1.15)
    }
    expect(schema).toEqual(before)
  })

  it('detects field density across both sides and applies configurable, cached spacing', () => {
    const schema = organizationProject(5).schema
    const { routing } = check(schema)
    // Three references fan on one side; the other side's two split their row into two straight ports.
    expect([...routing.routes.values()].filter(route => route.markerAnchors?.target)).toHaveLength(3)
    expect([...routing.density.values()].filter(value => value.fieldDegree === 5).map(value => value.sideDegree).sort()).toEqual([2, 3])
    const custom = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24, { markerSpacing: 30 })
    expect(custom).not.toBe(routing)
    expect(prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24, { markerSpacing: 30 })).toBe(custom)
    const disabled = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24, { highDegreeThreshold: 6 })
    expect([...disabled.ports.values()].some(port => port.target.fan)).toBe(false)
  })

  it('is invariant under model iteration order, renames, reload copies, and minor translation', () => {
    const schema = organizationProject(10, true).schema
    for (const options of [{}, { markerSpacing: 30 }]) {
      const first = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24, options)
      const renamed = structuredClone(schema); renamed.tables.forEach(table => { table.name += '_renamed'; table.columns.forEach(column => { column.name += '_renamed' }) })
      expect(prepareSchemaRouting(renamed.tables, renamed.relationships, 'balanced', 24, options)).toBe(first)
      renamed.tables.reverse(); renamed.relationships.reverse()
      const reordered = prepareSchemaRouting(renamed.tables, renamed.relationships, 'balanced', 24, options)
      for (const [id, route] of first.routes) expect(reordered.routes.get(id)).toEqual(route)
      const translated = structuredClone(schema); translated.tables.forEach(table => { table.position.x += .5; table.position.y += .5 })
      const next = prepareSchemaRouting(translated.tables, translated.relationships, 'balanced', 24, options)
      const shift = (point: { x: number; y: number }) => ({ x: point.x + .5, y: point.y + .5 })
      for (const [id, port] of first.ports) expect(next.ports.get(id)!.target.fan!.points).toEqual(port.target.fan!.points.map(shift))
    }
  })

  it('moves only local leaders during drag, preserves unrelated route identities, and never mutates baseline', () => {
    const schema = organizationProject(10, true).schema
    const other = stressProject(2).schema
    other.tables.forEach(table => { table.position.x += 6000; table.position.y += 6000 })
    schema.tables.push(...other.tables); schema.relationships.push(...other.relationships)
    const baseline = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24), before = structuredClone(schema)
    const origin = schema.tables[0].position
    const started = performance.now()
    const preview = previewDragRouting(schema, baseline, 'organization', { x: origin.x + 8, y: origin.y + 6 }, options)
    const elapsed = performance.now() - started
    expect(elapsed).toBeLessThan(250)
    expect(preview.routes.get(other.relationships[0].id)).toBe(baseline.routes.get(other.relationships[0].id))
    expect(preview.ports.get(other.relationships[0].id)).toBe(baseline.ports.get(other.relationships[0].id))
    const moved = { ...schema, tables: schema.tables.map(table => table.id === 'organization' ? { ...table, position: { x: origin.x + 8, y: origin.y + 6 } } : table) }
    check(moved, preview)
    expect(schema).toEqual(before)
    const repeat = previewDragRouting(schema, baseline, 'organization', moved.tables[0].position, options)
    expect([...repeat.routes]).toEqual([...preview.routes])
  })

  it('handles multiple FK fields and composite junction keys without changing cardinality or anchors', () => {
    const schema = organizationProject(5).schema
    const junction = schema.tables[1]
    junction.position = { x: -600, y: 800 }
    schema.relationships.forEach((edge, index) => {
      const column = { ...junction.columns[5], id: `junction_fk_${index}`, name: `fk_${index}`, primaryKey: true, unique: false, nullable: index % 2 === 0 }
      junction.columns.push(column)
      edge.sourceTableId = junction.id; edge.sourceColumnId = column.id
      const target = schema.tables[index === 0 ? 0 : index + 1]
      edge.targetTableId = target.id; edge.targetColumnId = target.columns.find(column => column.primaryKey)!.id
    })
    const { visuals } = check(schema)
    for (const [index, edge] of schema.relationships.entries()) expect(visuals.get(edge.id)!.notation).toMatchObject({ source: { maximum: 'many', minimum: 'unknown' }, target: { maximum: 'one', minimum: index % 2 === 0 ? 'zero' : 'one' } })
  })

  it('bounds fans in a tight corridor and keeps every relationship individually drawn', () => {
    const schema = organizationProject(10, true).schema
    schema.tables.slice(1).forEach(table => { table.position.x = 1500 })
    const obstacle = structuredClone(schema.tables[0]); obstacle.id = 'obstacle'; obstacle.position = { x: 1100, y: schema.tables[0].position.y - 200 }; obstacle.columns = Array.from({ length: 20 }, (_, index) => ({ ...obstacle.columns[0], id: `block_${index}` }))
    schema.tables.push(obstacle)
    const { routing, visuals } = check(schema)
    expect(routing.routes.size).toBe(10); expect(visuals.size).toBe(10)
    expect(routing).not.toHaveProperty('bundles')
    const reach = fanReach(10, 26), slots = new Set<string>()
    for (const [id, pair] of routing.ports) {
      const port = pair.target
      // Each endpoint owns a fan slot, or is reported and keeps its own row port: never shared.
      if (port.fan) expect(Math.abs(port.fan.points.at(-1)!.x - port.point.x)).toBeLessThanOrEqual(reach.depth * 1.5)
      else expect(routing.constrained.some(item => item.relationshipId === id)).toBe(true)
      slots.add(JSON.stringify(port.fan?.points.at(-1) ?? port.point))
      expect(visuals.get(id)!.targetMarker.path).not.toBe('')
    }
    expect(slots.size).toBe(10)
  })

  it('exports identical fan-out and optionality geometry in all four themes, including circle knockouts', async () => {
    const schema = organizationProject(5).schema, { routing, visuals } = check(schema)
    const before = structuredClone(schema)
    for (const theme of THEME_IDS) {
      const { svg } = await createDiagramSvg({ schema, routing, theme, dark: THEMES[theme].dark, relationshipLabels: true })
      for (const visual of visuals.values()) {
        expect(svg).toContain(`d="${visual.path}"`)
        expect(svg).toContain(`d="${visual.markerPath}"`)
        if (visual.targetMarker.circle) {
          const { center, radius } = visual.targetMarker.circle
          expect(visual.visibleSegments.some(segment => segment.a.y === center.y && segment.b.y === center.y && Math.min(segment.a.x, segment.b.x) < center.x + radius - .01 && Math.max(segment.a.x, segment.b.x) > center.x - radius + .01)).toBe(false)
        }
      }
    }
    expect(schema).toEqual(before)
  })
})

describe('atomic visual endpoint allocation in the supplied screenshot arrangement', () => {
  it.each([4, 5, 10])('resolves all %i key ports together, without losing a failed planned fan', degree => {
    for (const gap of [148, 92]) {
      const schema = organizationScreenshotProject(degree, gap).schema, before = structuredClone(schema)
      const { routing, visuals } = check(schema)
      for (const edge of schema.relationships) {
        const port = routing.ports.get(edge.id)!.target
        if (port.fan) {
          expect(port.point).toEqual(relationshipAnchorPoint(schema.tables[0], 'organization:id', port.side))
          expect(routing.routes.get(edge.id)!.markerAnchors?.target).toBeDefined()
        } else expect(routing.constrained.some(item => item.relationshipId === edge.id)).toBe(true)
        expect(visuals.get(edge.id)!.targetMarker.suppressed).toBe(false)
      }
      // Every fanned symbol keeps clear whitespace from every other fanned symbol.
      const markers = [...visuals].filter(([id]) => routing.ports.get(id)!.target.fan).map(([, visual]) => visual.targetMarker)
      for (const [index, marker] of markers.entries()) for (const other of markers.slice(index + 1)) {
        const a = marker.bounds, b = other.bounds
        const gap = Math.hypot(Math.max(0, a.x - b.x - b.width, b.x - a.x - a.width), Math.max(0, a.y - b.y - b.height, b.y - a.y - a.height))
        expect(gap).toBeGreaterThanOrEqual(7 - .001)
      }
      if (gap === 148) expect(routing.constrained).toEqual([])
      expect(schema).toEqual(before)
    }
  })

  it('invalidates footprint allocation when nullable/unique/cardinality constraints change', () => {
    const schema = organizationScreenshotProject(5).schema
    const first = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)
    schema.tables[1].columns[5].nullable = !schema.tables[1].columns[5].nullable
    expect(prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)).not.toBe(first)
  })

  it('returns a boxed-in fan endpoint to its own row during a tight drag preview without mutating cached ports', () => {
    const schema = organizationScreenshotProject(5, 148).schema, first = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)
    const before = structuredClone([...first.ports])
    const position = { x: 396, y: 160 }, preview = previewDragRouting(schema, first, 'organization', position, options)
    const moved = { ...schema, tables: schema.tables.map(table => table.id === 'organization' ? { ...table, position } : table) }
    check(moved, preview)
    for (const [id, pair] of preview.ports) if (pair.target.fan) expect(preview.routes.get(id)!.markerAnchors?.target).toBeDefined()
    expect(new Set([...preview.ports.values()].map(pair => JSON.stringify(pair.target.fan?.points.at(-1) ?? pair.target.point))).size).toBe(5)
    expect([...first.ports]).toEqual(before)
  })

  it('exports every individual path and symbol in native SVG and PNG drawing commands for every theme', async () => {
    const schema = organizationProject(10, true).schema, { routing, visuals } = check(schema)
    for (const theme of THEME_IDS) {
      const { svg, commands } = await createDiagramSvg({ schema, routing, theme, dark: THEMES[theme].dark, relationshipLabels: true })
      expect(svg).toContain('data-relationship-count="10"'); expect(svg).not.toContain('data-connection-bundle')
      for (const visual of visuals.values()) {
        expect(commands.filter(command => command.kind === 'path' && command.d === visual.path)).toHaveLength(1)
        expect(commands.filter(command => command.kind === 'path' && command.d === visual.markerPath)).toHaveLength(1)
      }
      expect(commands.some(command => command.kind === 'circle')).toBe(false)
    }
  })

  it('explicit Auto Layout supplies enough space for every reference of a cramped ten-reference star without semantic edits', async () => {
    const schema = organizationScreenshotProject(10, 92).schema, before = structuredClone(schema)
    const result = await layoutAndRepair(schema, options, 'AUTO_LAYOUT')
    // The cramped manual arrangement is replaced by one where every reference owns a fan slot.
    expect(result.diagnostics.constrainedEndpointIds).toEqual([])
    const { routing } = check(result.schema, result.routing)
    for (const pair of routing.ports.values()) expect(pair.target.fan).toBeDefined()
    expect(result.schema.relationships).toEqual(schema.relationships)
    expect(result.schema.tables.map(({ position: _position, ...table }) => table)).toEqual(schema.tables.map(({ position: _position, ...table }) => table))
    expect(schema).toEqual(before)
  }, 20000)
})
