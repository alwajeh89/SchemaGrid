import { describe, expect, it } from 'vitest'
import { stressProject } from '../../e2e/fixtures/stress'
import { buildCardinalityMarker, LABEL_CLEARANCE, markerIntersectsSegment, prepareRelationshipVisuals, relationshipNotation, segmentIntersectsVisualBounds, visualBoundsIntersect, type VisualBounds } from '../features/erd-editor/diagramVisuals'
import { createDiagramSvg } from '../features/erd-editor/exportDiagram'
import { layoutSchema } from '../features/erd-editor/layout'
import { prepareSchemaRouting, routeSegments, type RelationshipPorts, type RoutePoint, type RouteResult, type RouteSide } from '../features/erd-editor/routing'
import { THEMES, THEME_IDS } from '../lib/themes'
import { createEmptySchema, emptyProvenance, type Relationship } from '../models/schema'

const expanded = (rect: VisualBounds, margin: number) => ({ x: rect.x - margin, y: rect.y - margin, width: rect.width + margin * 2, height: rect.height + margin * 2 })
function single() {
  const schema = stressProject(2).schema
  schema.relationships = [schema.relationships[0]]
  const relationship = schema.relationships[0]
  const table = schema.tables.find(item => item.id === relationship.sourceTableId)!
  const column = table.columns.find(item => item.id === relationship.sourceColumnId)!
  return { schema, relationship, table, column }
}
function customRoutes(routes: RoutePoint[][]) {
  const schema = createEmptySchema('Visual geometry')
  schema.relationships = routes.map((_, index): Relationship => ({ id: `edge-${index}`, name: `relationship_${index}`, sourceTableId: `source-${index}`, sourceColumnId: `fk-${index}`, targetTableId: `target-${index}`, targetColumnId: `pk-${index}`, cardinality: 'one-to-many', provenance: emptyProvenance() }))
  const routing = { ...prepareSchemaRouting([], [], 'balanced', 24), routes: new Map<string, RouteResult>(), ports: new Map<string, RelationshipPorts>() }
  routes.forEach((points, index) => {
    const side = (a: RoutePoint, b: RoutePoint): RouteSide => a.x === b.x ? b.y > a.y ? 'bottom' : 'top' : b.x > a.x ? 'right' : 'left'
    const source = points[0]; const target = points.at(-1)!
    routing.routes.set(`edge-${index}`, { points, blocked: false, label: { x: 0, y: 0 } })
    routing.ports.set(`edge-${index}`, { source: { point: source, side: side(source, points[1]), offset: 0 }, target: { point: target, side: side(target, points.at(-2)!), offset: 0 } })
  })
  return { schema, routing }
}

describe('semantic relationship notation', () => {
  it('puts the many maximum on the foreign-key row and required one on the referenced-key row', () => {
    const { schema, relationship } = single(); const notation = relationshipNotation(schema, relationship)
    expect(notation.source).toEqual({ maximum: 'many', minimum: 'unknown' })
    expect(notation.target).toEqual({ maximum: 'one', minimum: 'one' })
    expect(notation.label).toBe('N : 1'); expect(notation.description).toContain('foreign key is required')
  })
  it('uses nullable FK metadata only for the referenced endpoint, leaving the dependent minimum unknown', () => {
    const { schema, relationship, column } = single(); column.nullable = true
    const notation = relationshipNotation(schema, relationship)
    expect(notation.source.minimum).toBe('unknown'); expect(notation.target.minimum).toBe('zero')
    expect(notation.description).toContain('zero or one referenced row')
  })
  it('requires individual uniqueness or confirmed metadata before drawing one-to-one', () => {
    const { schema, relationship, column, table } = single()
    relationship.cardinality = 'one-to-one'; relationship.provenance.confirmed = false
    expect(relationshipNotation(schema, relationship).label).toBe('N : 1')
    column.unique = true; expect(relationshipNotation(schema, relationship).label).toBe('1 : 1')
    column.unique = false; table.indexes.push({ id: 'unique-fk', name: 'uq_fk', columnIds: [column.id], unique: true })
    expect(relationshipNotation(schema, relationship).label).toBe('1 : 1')
    table.indexes = []; relationship.provenance.confirmed = true
    expect(relationshipNotation(schema, relationship).label).toBe('1 : 1')
  })
  it('does not mistake composite primary keys or composite unique indexes for unique FK columns', () => {
    const { schema, relationship, column, table } = single()
    column.primaryKey = true
    table.indexes.push({ id: 'composite', name: 'uq_pair', columnIds: [column.id, table.columns[0].id], unique: true })
    expect(relationshipNotation(schema, relationship).source.maximum).toBe('many')
    table.columns[0].primaryKey = false
    expect(relationshipNotation(schema, relationship).source.maximum).toBe('one')
  })
  it('does not trust uniqueness of an FK when the referenced column is not individually unique', () => {
    const { schema, relationship, column } = single(); column.unique = true
    const referenced = schema.tables.find(item => item.id === relationship.targetTableId)!.columns.find(item => item.id === relationship.targetColumnId)!
    referenced.unique = false; referenced.primaryKey = false
    expect(relationshipNotation(schema, relationship).source.maximum).toBe('many')
  })
  it('retains confirmed many-to-many metadata without inventing minimum participation', () => {
    const { schema, relationship, column } = single(); column.nullable = true; relationship.cardinality = 'many-to-many'; relationship.provenance.confirmed = true
    expect(relationshipNotation(schema, relationship)).toMatchObject({ label: 'N : N', source: { maximum: 'many', minimum: 'unknown' }, target: { maximum: 'many', minimum: 'unknown' } })
    relationship.provenance.confirmed = false; expect(relationshipNotation(schema, relationship).label).toBe('N : 1')
  })
  it('treats each junction-table foreign key independently without inventing a direct many-to-many FK', () => {
    const schema = stressProject(3).schema
    for (const relationship of schema.relationships) expect(relationshipNotation(schema, relationship).label).toBe('N : 1')
  })
})

describe('shared marker, label and crossover geometry', () => {
  it.each(['left', 'right', 'top', 'bottom'] as const)('orients symbols outward on the %s side with a visible border gap', side => {
    const point = { x: 100, y: 100 }; const marker = buildCardinalityMarker(point, side, { maximum: 'many', minimum: 'unknown' })
    const bounds = marker.bounds
    if (side === 'left') expect(bounds.x + bounds.width).toBeLessThanOrEqual(93)
    if (side === 'right') expect(bounds.x).toBeGreaterThanOrEqual(107)
    if (side === 'top') expect(bounds.y + bounds.height).toBeLessThanOrEqual(93)
    if (side === 'bottom') expect(bounds.y).toBeGreaterThanOrEqual(107)
    expect(marker.path.match(/ L /g)).toHaveLength(2)
  })
  it('distinguishes unknown minima, required one and optional one without a line through the optional circle', () => {
    const point = { x: 0, y: 0 }
    const unknown = buildCardinalityMarker(point, 'right', { maximum: 'one', minimum: 'unknown' })
    const required = buildCardinalityMarker(point, 'right', { maximum: 'one', minimum: 'one' })
    const optional = buildCardinalityMarker(point, 'right', { maximum: 'one', minimum: 'zero' })
    expect(unknown.path.match(/ L /g)).toHaveLength(1); expect(required.path.match(/ L /g)).toHaveLength(2)
    expect(optional.path).toContain(' A 3 3 '); expect(optional.lineGap).toEqual({ start: 20, end: 28 })
    const { schema, relationship, column } = single(); column.nullable = true
    const routing = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24); const visual = prepareRelationshipVisuals(schema, routing).get(relationship.id)!
    expect(visual.targetMarker.path).toContain(' A '); expect(visual.path.match(/M /g)!.length).toBeGreaterThanOrEqual(2)
  })
  it('uses independent crossover gaps without junction dots or changes to canonical route points', () => {
    const { schema, routing } = customRoutes([[{ x: 0, y: 100 }, { x: 400, y: 100 }], [{ x: 200, y: -100 }, { x: 200, y: 300 }]])
    const before = structuredClone([...routing.routes]); const visuals = prepareRelationshipVisuals(schema, routing)
    expect(visuals.get('edge-0')!.crossings).toEqual([])
    expect(visuals.get('edge-1')!.crossings).toEqual([{ x: 200, y: 100 }])
    expect(visuals.get('edge-1')!.path).toContain('L 200 96 M 200 104')
    expect([...routing.routes]).toEqual(before)
  })
  it('chooses deterministic long straight segments and keeps labels clear of other lines, nodes, markers and labels', () => {
    const schema = stressProject(25).schema; const routing = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)
    const visuals = prepareRelationshipVisuals(schema, routing); const labels = [...visuals.values()].filter(visual => visual.labelBounds)
    expect(labels.length).toBeGreaterThan(0)
    for (const [id, visual] of visuals) if (visual.labelBounds) {
      const safe = expanded(visual.labelBounds, LABEL_CLEARANCE)
      for (const node of routing.obstacles) expect(visualBoundsIntersect(safe, node), `${id} label touches ${node.id}`).toBe(false)
      for (const other of visuals.values()) for (const marker of [other.sourceMarker, other.targetMarker]) if (!marker.suppressed) expect(visualBoundsIntersect(safe, marker.bounds)).toBe(false)
      for (const [otherId, route] of routing.routes) if (otherId !== id) for (const segment of routeSegments(route.points)) expect(segmentIntersectsVisualBounds(segment.a, segment.b, safe), `${id} label intersects ${otherId}`).toBe(false)
      for (const other of labels) if (other !== visual) expect(visualBoundsIntersect(safe, other.labelBounds!)).toBe(false)
    }
    expect(prepareRelationshipVisuals(schema, routing)).toBe(visuals)
    expect([...prepareRelationshipVisuals(structuredClone(schema), routing)]).toEqual([...visuals])
  })
  it('hides a redundant label when there is no safely sized straight segment', () => {
    const { schema, routing } = customRoutes([[{ x: 0, y: 0 }, { x: 40, y: 0 }]])
    expect(prepareRelationshipVisuals(schema, routing).get('edge-0')!.label).toBeUndefined()
  })
  it('keeps markers outside table bodies and narrows only where a nearby line forces it', () => {
    const schema = stressProject(10).schema; const routing = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24); const visuals = prepareRelationshipVisuals(schema, routing)
    let adapted = 0
    for (const visual of visuals.values()) for (const marker of [visual.sourceMarker, visual.targetMarker]) {
      expect(marker.suppressed).toBe(false)
      for (const node of routing.obstacles) expect(visualBoundsIntersect(marker.bounds, node)).toBe(false)
      if (marker.halfWidth < 5) adapted++
    }
    // Shared key rows no longer use sub-row offsets (the old cause of stacked, narrowed symbols);
    // the narrow form remains only as a local fallback beside a crossing connector.
    expect(adapted).toBeLessThanOrEqual(2)
  })
  it('locally staggers an endpoint mark when an unrelated connector crosses its original symbol area', () => {
    const { schema, routing } = customRoutes([[{ x: 0, y: 0 }, { x: 400, y: 0 }], [{ x: 16, y: -100 }, { x: 16, y: 100 }]])
    const marker = prepareRelationshipVisuals(schema, routing).get('edge-0')!.sourceMarker
    expect(marker.shift).toBeGreaterThan(0); expect(marker.suppressed).toBe(false); expect(marker.crowded).toBe(false)
    expect(segmentIntersectsVisualBounds({ x: 16, y: -100 }, { x: 16, y: 100 }, marker.bounds)).toBe(false)
  })
  it('measures actual marker strokes rather than treating the empty area between cardinality bars as a collision', () => {
    const marker = buildCardinalityMarker({ x: 0, y: 0 }, 'right', { maximum: 'one', minimum: 'one' })
    expect(segmentIntersectsVisualBounds({ x: 18, y: -50 }, { x: 18, y: 50 }, marker.bounds)).toBe(true)
    expect(markerIntersectsSegment(marker, { x: 18, y: -50 }, { x: 18, y: 50 })).toBe(false)
    expect(markerIntersectsSegment(marker, { x: 12, y: -50 }, { x: 12, y: 50 })).toBe(true)
  })
  it('adds a bounded gap in the independent connector when a short endpoint stub has no safe marker slot', () => {
    const { schema, routing } = customRoutes([[{ x: 0, y: 0 }, { x: 36, y: 0 }, { x: 36, y: 100 }, { x: 400, y: 100 }], [{ x: 16, y: -100 }, { x: 16, y: 100 }]])
    const visuals = prepareRelationshipVisuals(schema, routing); const marker = visuals.get('edge-0')!.sourceMarker; const other = visuals.get('edge-1')!
    expect(other.markerCrossings.length).toBeGreaterThan(0); expect(marker.suppressed).toBe(false); expect(marker.crowded).toBe(false)
    expect(other.visibleSegments.some(segment => markerIntersectsSegment(marker, segment.a, segment.b))).toBe(false)
    const gap = other.visibleSegments[1].a.y - other.visibleSegments[0].b.y
    expect(gap).toBeGreaterThan(0); expect(gap).toBeLessThanOrEqual(8)
  })
  it('recomputes optionality after immutable schema edits even when routing coordinates are cached', () => {
    const { schema, relationship } = single(); const routing = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)
    const before = prepareRelationshipVisuals(schema, routing); const edited = structuredClone(schema)
    edited.tables.find(table => table.id === relationship.sourceTableId)!.columns.find(column => column.id === relationship.sourceColumnId)!.nullable = true
    const after = prepareRelationshipVisuals(edited, routing)
    expect(before.get(relationship.id)!.notation.target.minimum).toBe('one'); expect(after.get(relationship.id)!.notation.target.minimum).toBe('zero')
    expect(before).not.toBe(after)
  })
  it('shares exact paths, endpoint marks and label geometry between themes, SVG and PNG draw commands without mutating schema', async () => {
    const { schema, relationship, column } = single(); column.nullable = true
    const routing = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24); const before = structuredClone(schema); const visuals = prepareRelationshipVisuals(schema, routing)
    for (const themeId of THEME_IDS) {
      const theme=THEMES[themeId]
      const { svg, commands, bounds } = await createDiagramSvg({ schema, routing, dark: theme.dark, theme: themeId, relationshipLabels: true })
      const document = new DOMParser().parseFromString(svg, 'image/svg+xml'); const visual = visuals.get(relationship.id)!
      expect(document.querySelector('[data-route]')!.getAttribute('d')).toBe(visual.path)
      expect(document.querySelector('[data-marker]')!.getAttribute('d')).toBe(visual.markerPath)
      expect(commands).toContainEqual({ kind: 'path', d: visual.path, color: theme.palette.edge, lineCap: 'round', lineJoin: 'round' })
      expect(commands).toContainEqual({ kind: 'path', d: visual.markerPath, color: theme.palette.edge, lineCap: 'round', lineJoin: 'round' })
      expect(document.querySelector('[data-route]')!.getAttribute('stroke-linecap')).toBe('round')
      expect(document.querySelector('[data-marker]')!.getAttribute('stroke-linejoin')).toBe('round')
      for (const marker of [visual.sourceMarker, visual.targetMarker]) { expect(marker.bounds.x).toBeGreaterThan(bounds.x); expect(marker.bounds.x + marker.bounds.width).toBeLessThan(bounds.x + bounds.width) }
      expect(prepareRelationshipVisuals(schema, routing)).toBe(visuals)
    }
    expect(schema).toEqual(before)
  })
  it.each([10, 24, 50, 100])('bounds presentation work and audits labels and markers on a %i-table diagram', async count => {
    const schema = await layoutSchema(stressProject(count).schema, 'balanced', 88); const routingStarted = performance.now(); const routing = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24); const routingMs = performance.now() - routingStarted
    const started = performance.now(); const visuals = prepareRelationshipVisuals(schema, routing); const elapsed = performance.now() - started
    const markers = [...visuals].flatMap(([id, visual]) => [visual.sourceMarker, visual.targetMarker].map(marker => ({ id, marker })))
    const labels = [...visuals.values()].flatMap(visual => visual.labelBounds ? [visual.labelBounds] : [])
    let markerRouteCollisions = 0; let markerMarkerCollisions = 0; let labelCollisions = 0
    for (const [index, { id, marker }] of markers.entries()) if (!marker.suppressed) {
      for (const [otherId, otherVisual] of visuals) if (otherId !== id && otherVisual.visibleSegments.some(segment => markerIntersectsSegment(marker, segment.a, segment.b))) markerRouteCollisions++
      for (const other of markers.slice(index + 1)) if (!other.marker.suppressed && visualBoundsIntersect(marker.bounds, other.marker.bounds)) markerMarkerCollisions++
      for (const obstacle of routing.obstacles) expect(visualBoundsIntersect(marker.bounds, obstacle)).toBe(false)
    }
    labels.forEach((label, index) => { for (const other of labels.slice(index + 1)) if (visualBoundsIntersect(expanded(label, LABEL_CLEARANCE), other)) labelCollisions++ })
    console.info(`Relationship geometry ${count}: ${JSON.stringify({ routingMs: +routingMs.toFixed(2), presentationMs: +elapsed.toFixed(2), labels: labels.length, relationships: schema.relationships.length, labelCollisions, markerRouteCollisions, markerMarkerCollisions, suppressedMarkers: markers.filter(item => item.marker.suppressed).length, crowdedMarkers: markers.filter(item => item.marker.crowded).length, crossoverGaps: [...visuals.values()].reduce((sum, visual) => sum + visual.crossings.length, 0), markerProtectionGaps: [...visuals.values()].reduce((sum, visual) => sum + visual.markerCrossings.length, 0) })}`)
    expect(labelCollisions).toBe(0); expect(markerRouteCollisions).toBe(0); expect(markerMarkerCollisions).toBe(0); expect(markers.filter(item => item.marker.suppressed)).toHaveLength(0)
    expect(visuals.size).toBe(schema.relationships.length); expect(elapsed).toBeLessThan(500)
    expect(prepareRelationshipVisuals(schema, routing)).toBe(visuals)
  }, 20000)
})
