import { describe, expect, it } from 'vitest'
import { organizationProject, organizationScreenshotProject } from '../../e2e/fixtures/highDegree'
import { blogProject, commerceProject, saasProject } from '../../e2e/fixtures/realistic'
import { stressProject } from '../../e2e/fixtures/stress'
import { LABEL_CLEARANCE, prepareRelationshipVisuals, visualBoundsIntersect } from '../features/erd-editor/diagramVisuals'
import { createDiagramSvg } from '../features/erd-editor/exportDiagram'
import { finalizeManualMove, hasHardConflicts, inspectGeometry, layoutAndRepair, makeRoomForCrowdedFields, previewDragRouting, repairGeometry } from '../features/erd-editor/geometry'
import { TABLE_NODE_WIDTH, corridorReservations, hasSatelliteHub, layoutSchema, tableNodeHeight } from '../features/erd-editor/layout'
import { FAN_OUT_SETTINGS, fanReach, prepareSchemaRouting, relationshipAnchorPoint, routeIntersectsObstacles } from '../features/erd-editor/routing'
import { generateSql } from '../features/sql-generator/generate'
import type { DatabaseSchema } from '../models/schema'
import { unintendedOverlaps } from './geometryMetrics'
import { buildGraph } from './qa/generators'

const options = { direction: 'balanced' as const, spacing: 88, clearance: 24 }
const routingOf = (schema: DatabaseSchema) => prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)
const boundsOf = (schema: DatabaseSchema) => {
  const rects = schema.tables.map(table => ({ x: table.position.x, y: table.position.y, width: TABLE_NODE_WIDTH, height: tableNodeHeight(table.columns.length) }))
  const width = Math.max(...rects.map(rect => rect.x + rect.width)) - Math.min(...rects.map(rect => rect.x)), height = Math.max(...rects.map(rect => rect.y + rect.height)) - Math.min(...rects.map(rect => rect.y))
  return { rects, width, height }
}

/** The contract of this engine: every relationship is drawn on its own. */
function expectEveryRelationshipVisible(schema: DatabaseSchema, routing: ReturnType<typeof routingOf>) {
  expect(routing).not.toHaveProperty('bundles')
  expect(routing).not.toHaveProperty('groups')
  const visuals = prepareRelationshipVisuals(schema, routing)
  expect([...routing.routes.keys()].sort()).toEqual(schema.relationships.map(edge => edge.id).sort())
  for (const edge of schema.relationships) {
    const route = routing.routes.get(edge.id)!, ports = routing.ports.get(edge.id)!, visual = visuals.get(edge.id)!
    const source = schema.tables.find(table => table.id === edge.sourceTableId)!, target = schema.tables.find(table => table.id === edge.targetTableId)!
    expect(route.blocked).toBe(false)
    // Exact field endpoints: the FK row and the referenced key row.
    expect(route.points[0]).toEqual(relationshipAnchorPoint(source, edge.sourceColumnId, ports.source.side, ports.source.offset))
    expect(route.points.at(-1)).toEqual(relationshipAnchorPoint(target, edge.targetColumnId, ports.target.side, ports.target.offset))
    expect(routeIntersectsObstacles(route.points, routing.obstacles, 0)).toBe(false)
    // Its own visible path and its own two Crow's Foot symbols.
    expect(visual.path).not.toBe('')
    expect(visual.sourceMarker.suppressed).toBe(false); expect(visual.targetMarker.suppressed).toBe(false)
  }
  const markers = [...visuals.values()].flatMap(visual => [visual.sourceMarker, visual.targetMarker])
  for (const [index, marker] of markers.entries()) for (const other of markers.slice(index + 1)) expect(visualBoundsIntersect(marker.bounds, other.bounds)).toBe(false)
  return visuals
}

describe('fully visible relationships: one central key referenced many times', () => {
  it.each([3, 5, 10, 20])('draws all %i references to organization.id individually, from one side and from both', degree => {
    for (const sameSide of [true, false]) {
      const schema = organizationProject(degree, sameSide).schema, routing = routingOf(schema)
      expectEveryRelationshipVisible(schema, routing)
      expect(routing.constrained).toEqual([])
      // Each PK-side endpoint has its own fan slot: separated by at least one whole symbol pitch.
      for (const side of ['left', 'right'] as const) {
        const slots = schema.relationships.map(edge => routing.ports.get(edge.id)!.target).filter(port => port.side === side && port.fan).map(port => port.fan!.points.at(-1)!.y).sort((a, b) => a - b)
        for (let index = 1; index < slots.length; index++) expect(slots[index] - slots[index - 1]).toBeGreaterThanOrEqual(FAN_OUT_SETTINGS.markerSpacing - .001)
      }
      expect(unintendedOverlaps(routing)).toBe(0)
    }
  })

  it('grows a fan’s reach with its size instead of collapsing large groups', () => {
    const small = fanReach(5, 26), twenty = fanReach(20, 26), forty = fanReach(40, 26)
    expect(twenty.leader).toBeGreaterThan(small.leader); expect(forty.leader).toBeGreaterThan(twenty.leader)
    expect(forty.depth).toBeGreaterThan(twenty.depth)
    expect(small.depth).toBe(FAN_OUT_SETTINGS.maxDepth); expect(small.leader).toBeGreaterThanOrEqual(FAN_OUT_SETTINGS.maxLeaderLength)
  })

  it('keeps every relationship individual even in a manually cramped corridor, and reports what lacks room', () => {
    const schema = organizationScreenshotProject(10, 92).schema, routing = routingOf(schema)
    expect(routing).not.toHaveProperty('bundles')
    const points = new Set<string>()
    for (const edge of schema.relationships) {
      const route = routing.routes.get(edge.id)!
      expect(route.blocked).toBe(false)
      expect(routeIntersectsObstacles(route.points, routing.obstacles, 0)).toBe(false)
      const port = routing.ports.get(edge.id)!.target
      // A constrained endpoint returns to its own row port; otherwise it owns a fan slot.
      if (!port.fan) expect(routing.constrained.some(item => item.relationshipId === edge.id && item.endpoint === 'target')).toBe(true)
      points.add(JSON.stringify(port.fan ? port.fan.points.at(-1) : port.point))
    }
    expect(points.size).toBe(schema.relationships.length)
    const diagnostics = inspectGeometry(schema, routing, 'PROJECT_RESTORE', 24)
    expect(diagnostics.constrainedEndpointIds).toEqual([...new Set(routing.constrained.map(item => item.relationshipId))].sort())
    for (const visual of prepareRelationshipVisuals(schema, routing).values()) expect(visual.targetMarker.path).not.toBe('')
  })

  it.each([3, 5, 10, 20])('Auto Layout gives %i references room: no constrained endpoint, no conflict, a larger diagram as needed', async degree => {
    for (const sameSide of [true, false]) {
      const schema = organizationProject(degree, sameSide).schema
      const result = await layoutAndRepair(schema, options, 'AUTO_LAYOUT')
      expect(hasHardConflicts(result.diagnostics)).toBe(false)
      expect(result.diagnostics.constrainedEndpointIds).toEqual([])
      expectEveryRelationshipVisible(result.schema, result.routing)
      expect(unintendedOverlaps(result.routing)).toBeLessThanOrEqual(1)
    }
  }, 60000)

  it('reserves routing corridors around busy tables only, growing with the number of references', () => {
    const area = async (degree: number) => { const { width, height } = boundsOf(await layoutSchema(organizationProject(degree, false).schema, 'balanced', 88)); return width * height }
    const reserved = (degree: number) => corridorReservations(organizationProject(degree, false).schema, 88)
    expect(reserved(3).size).toBe(0)
    const ten = reserved(10).get('organization')!, twenty = reserved(20).get('organization')!
    expect(ten.busiestField).toBe(10); expect(twenty.busiestField).toBe(20)
    expect(twenty.x).toBeGreaterThan(ten.x); expect(twenty.y).toBeGreaterThanOrEqual(ten.y)
    expect([...reserved(20).keys()]).toEqual(['organization'])
    // From 24 references, the alternative padded arrangement also gives the surrounding tables room
    // for the lanes that pass between them; the default arrangement does not.
    const forty = corridorReservations(organizationProject(40, false).schema, 88, true)
    expect(forty.size).toBe(41); expect(reserved(40).size).toBe(1); expect(forty.get('organization')).toEqual(reserved(40).get('organization'))
    expect(hasSatelliteHub(organizationProject(40, false).schema)).toBe(true); expect(hasSatelliteHub(organizationProject(20, false).schema)).toBe(false)
    expect(reserved(20)).toEqual(reserved(20))
    return Promise.all([area(5), area(20)]).then(([five, twentyArea]) => expect(twentyArea).toBeGreaterThan(five * 2))
  }, 30000)

  it('keeps the padded arrangement of a 40-reference hub only when it beats the default one', async () => {
    // Measured overlap pairs (default / padded): star seed 3 is 35 / 4; hub seed 4 is 1 / 5.
    const improved = await layoutAndRepair(buildGraph({ topology: 'star', size: 41, seed: 3 }), options, 'AUTO_LAYOUT')
    const kept = await layoutAndRepair(buildGraph({ topology: 'hub', size: 41, seed: 4 }), options, 'AUTO_LAYOUT')
    expect(improved.diagnostics.parallelOverlaps).toBeLessThanOrEqual(4)
    expect(kept.diagnostics.parallelOverlaps).toBeLessThanOrEqual(1)
    for (const result of [improved, kept]) {
      expect(hasHardConflicts(result.diagnostics)).toBe(false); expect(result.diagnostics.constrainedEndpointIds).toEqual([])
      expectEveryRelationshipVisible(result.schema, result.routing)
    }
  }, 120000)
})

describe('fully visible relationships: editing behavior', () => {
  it('keeps each fan individual while the hub is dragged, and never mutates the cached routing', () => {
    const schema = organizationProject(10, false).schema, routing = routingOf(schema), before = structuredClone(schema)
    const cachedPorts = structuredClone([...routing.ports]), cachedRoutes = structuredClone([...routing.routes])
    const hub = schema.tables.find(table => table.id === 'organization')!
    const preview = previewDragRouting(schema, routing, 'organization', { x: hub.position.x + 12, y: hub.position.y + 40 }, options)
    const slots = new Set<string>()
    for (const edge of schema.relationships) {
      const route = preview.routes.get(edge.id)!, port = preview.ports.get(edge.id)!.target
      expect(route.blocked).toBe(false)
      expect(route.points.at(-1)!.y).toBe(relationshipAnchorPoint(hub, edge.targetColumnId, port.side).y + 40)
      slots.add(JSON.stringify(port.fan?.points.at(-1) ?? port.point))
    }
    expect(slots.size).toBe(schema.relationships.length)
    expect([...routing.ports]).toEqual(cachedPorts); expect([...routing.routes]).toEqual(cachedRoutes)
    expect(schema).toEqual(before)
  })

  it('reuses every route when dragging an unrelated table', () => {
    const schema = organizationProject(10, false).schema
    schema.tables.push({ ...structuredClone(schema.tables[0]), id: 'isolated', position: { x: 4000, y: -1000 } })
    const routing = routingOf(schema)
    const preview = previewDragRouting(schema, routing, 'isolated', { x: 4010, y: -990 }, options)
    for (const [id, route] of routing.routes) expect(preview.routes.get(id)).toBe(route)
  })

  it('preserves manual positions: restore and drop never move tables just to make fan room', () => {
    const schema = organizationScreenshotProject(10, 92).schema
    const restored = repairGeometry(schema, options, 'PROJECT_RESTORE')
    expect(restored.schema.tables.map(table => table.position)).toEqual(schema.tables.map(table => table.position))
    const target = { x: schema.tables[1].position.x - 40, y: schema.tables[1].position.y }
    const dropped = finalizeManualMove(schema, schema.tables[1].id, target, schema.tables[1].position, options)
    expect(dropped.position).toEqual(target)
    expect(dropped.schema.tables.filter(table => table.id !== schema.tables[1].id).map(table => table.position)).toEqual(schema.tables.slice(0).filter(table => table.id !== schema.tables[1].id).map(table => table.position))
  })
})

describe('fully visible relationships: making room locally', () => {
  it.each([5, 10, 20])('opens a corridor for %i crowded references without moving the hub or rearranging anything', degree => {
    const schema = organizationScreenshotProject(degree, 92).schema, before = structuredClone(schema)
    expect(routingOf(schema).constrained.length).toBeGreaterThan(0)
    const result = makeRoomForCrowdedFields(schema, options, 'PROGRAMMATIC_UPDATE')
    expect(result.routing.constrained).toEqual([]); expect(hasHardConflicts(result.diagnostics)).toBe(false)
    expectEveryRelationshipVisible(result.schema, result.routing)
    // The hub stays; the crowded side's column moves as one block, so its internal layout is unchanged.
    expect(result.schema.tables[0].position).toEqual(schema.tables[0].position)
    const shifts = result.schema.tables.slice(1).map((table, index) => ({ x: table.position.x - schema.tables[index + 1].position.x, y: table.position.y - schema.tables[index + 1].position.y }))
    expect(new Set(shifts.map(shift => JSON.stringify(shift))).size).toBe(1)
    expect(shifts[0].x).toBeLessThan(0)
    expect(result.schema.relationships).toEqual(schema.relationships); expect(schema).toEqual(before)
  })

  it('leaves an uncrowded arrangement untouched', () => {
    const schema = organizationProject(10, false).schema
    expect(makeRoomForCrowdedFields(schema, options, 'PROGRAMMATIC_UPDATE').schema).toBe(schema)
  })
})

describe('fully visible relationships: semantics and exports', () => {
  it('never changes SQL or the canonical schema while routing, laying out or exporting', async () => {
    const schema = saasProject().schema, before = structuredClone(schema)
    const sql = [generateSql(schema, 'postgresql').sql, generateSql(schema, 'mysql').sql]
    const laid = await layoutAndRepair(schema, options, 'AUTO_LAYOUT')
    await createDiagramSvg({ schema: laid.schema, routing: laid.routing, dark: true, relationshipLabels: true })
    expect(schema).toEqual(before)
    expect(laid.schema.relationships).toEqual(schema.relationships)
    expect(laid.schema.tables.map(({ position: _position, ...table }) => table)).toEqual(schema.tables.map(({ position: _position, ...table }) => table))
    expect([generateSql(laid.schema, 'postgresql').sql, generateSql(laid.schema, 'mysql').sql]).toEqual(sql)
  }, 30000)

  it.each([10, 20])('exports every one of %i hub relationships with its own path and symbols, and no grouping', async degree => {
    const schema = organizationProject(degree, false).schema, routing = routingOf(schema)
    const { svg, commands } = await createDiagramSvg({ schema, routing, theme: 'light-studio', dark: false, relationshipLabels: true })
    expect(svg.match(/data-relationship-id=/g)).toHaveLength(degree)
    expect(svg).toContain(`data-relationship-count="${degree}"`)
    expect(svg).not.toMatch(/data-connection-bundle|data-bundle-mode| links<\/text>/)
    expect(svg).not.toContain('<circle ')
    expect(svg.match(/data-marker="true" d="M/g)).toHaveLength(degree)
    expect(commands.some(command => command.kind === 'circle')).toBe(false)
    expect(svg).not.toContain('NaN')
  })
})

describe('fully visible relationships: realistic and large diagrams', () => {
  it.each([['blog', blogProject], ['commerce', commerceProject], ['saas', saasProject]] as const)('lays out and routes the %s fixture cleanly and deterministically', async (_name, project) => {
    const schema = project().schema
    const first = await layoutAndRepair(schema, options, 'AUTO_LAYOUT'), second = await layoutAndRepair(schema, options, 'AUTO_LAYOUT')
    expect(first.schema.tables.map(table => table.position)).toEqual(second.schema.tables.map(table => table.position))
    expect(hasHardConflicts(first.diagnostics)).toBe(false)
    expect(first.diagnostics.constrainedEndpointIds).toEqual([])
    const visuals = expectEveryRelationshipVisible(first.schema, first.routing)
    const labels = [...visuals.values()].flatMap(visual => visual.labelBounds ? [visual.labelBounds] : [])
    for (const [index, label] of labels.entries()) {
      for (const node of first.routing.obstacles) expect(visualBoundsIntersect(label, node)).toBe(false)
      for (const other of labels.slice(index + 1)) expect(visualBoundsIntersect({ ...label, x: label.x - LABEL_CLEARANCE, width: label.width + LABEL_CLEARANCE * 2 }, other)).toBe(false)
    }
    expect(unintendedOverlaps(first.routing)).toBeLessThanOrEqual(Math.max(1, Math.ceil(first.schema.relationships.length * .05)))
  }, 30000)

  it.each([10, 24, 50, 100])('keeps all relationships of a %i-table diagram visible and conflict-free after Auto Layout', async count => {
    const schema = stressProject(count).schema
    const result = await layoutAndRepair(schema, options, 'AUTO_LAYOUT')
    expect(hasHardConflicts(result.diagnostics)).toBe(false)
    expect(result.routing.routes.size).toBe(schema.relationships.length)
    for (const edge of result.schema.relationships) expect(result.routing.routes.get(edge.id)!.blocked).toBe(false)
    const visuals = prepareRelationshipVisuals(result.schema, result.routing)
    for (const visual of visuals.values()) expect(visual.path).not.toBe('')
    expect(result.diagnostics.parallelOverlaps).toBeLessThanOrEqual(Math.max(3, Math.ceil(schema.relationships.length * .05)))
  }, 120000)

  it('keeps balanced layouts compact and landscape without overlapping tables', async () => {
    const { rects, width, height } = boundsOf(await layoutSchema(saasProject().schema, 'balanced', 88))
    for (const [index, rect] of rects.entries()) for (const other of rects.slice(index + 1)) expect(visualBoundsIntersect(rect, other)).toBe(false)
    const tableArea = rects.reduce((sum, rect) => sum + rect.width * rect.height, 0)
    expect(width / height).toBeGreaterThan(.8); expect(width / height).toBeLessThan(2.4)
    expect(width * height / tableArea).toBeLessThan(6)
  }, 30000)
})
