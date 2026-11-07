import { describe, expect, it } from 'vitest'
import { analyzeSchema } from '../features/analyzer/analyze'
import { inferSchema } from '../features/schema-inference/infer'
import { addColumn, addRelationship, addTable } from '../features/schema-inspector/operations'
import { generateSql } from '../features/sql-generator/generate'
import { createEmptySchema, emptyProvenance } from '../models/schema'
import { prepareSchemaRouting, routeIntersectsObstacles } from '../features/erd-editor/routing'
import { prepareRelationshipVisuals } from '../features/erd-editor/diagramVisuals'
import { inspectGeometry } from '../features/erd-editor/geometry'
import { TABLE_NODE_WIDTH } from '../features/erd-editor/layout'
import { buildGraph } from './qa/generators'
import { deserializeProject } from '../features/project-manager/persistence'

// Deterministic regressions for defects found by the generated QA tiers (src/tests/qa).
// Each case is the minimal counterexample fast-check reported; see docs/QUALITY_ASSURANCE_REPORT.md.
describe('QA regressions', () => {
  it('QA-001: a field observed only as null is kept as a nullable column with a warning', () => {
    const schema = inferSchema([{ select: null }])
    const column = schema.tables[0].columns.find(item => item.provenance.jsonPath === '$[].select')
    expect(column).toMatchObject({ name: 'select', dataType: 'string', nullable: true, primaryKey: false })
    expect(column!.provenance.confidence).toBe('low')
    expect(column!.provenance.warnings.join(' ')).toMatch(/Only null or missing values/)
    const mixed = inferSchema([{ id: 1, deleted_at: null }, { id: 2 }])
    expect(mixed.tables[0].columns.map(item => item.name).sort()).toEqual(['deleted_at', 'id'])
  })

  it('QA-002: a root collection mixing objects and non-objects preserves every element', () => {
    const schema = inferSchema({ id: [{}, 0] })
    const table = schema.tables.find(item => item.provenance.jsonPath === '$.id[]')!
    expect(table.columns.find(column => column.name === 'value')).toMatchObject({ dataType: 'json' })
    expect(schema.warnings.map(warning => warning.code)).toContain('HETEROGENEOUS_ROOT_ARRAY')
    const objectsOnly = inferSchema({ users: [{ id: 1 }, { id: 2 }] })
    expect(objectsOnly.tables[0].columns.map(column => column.name)).toEqual(['id'])
  })
})

describe('QA regressions — referenced keys', () => {
  const composite = () => {
    let schema = addTable(addTable(createEmptySchema('composite'), 'parent'), 'child')
    const parent = schema.tables[0]
    schema = addColumn(schema, parent.id, { name: 'tenant_id', dataType: 'bigint', primaryKey: true })
    return schema
  }
  it('QA-003: a foreign key to one column of a composite primary key is rejected, flagged and never emitted', () => {
    const schema = composite(), parent = schema.tables[0], child = schema.tables[1]
    expect(parent.columns.filter(column => column.primaryKey)).toHaveLength(2)
    expect(() => addRelationship(schema, child.id, child.columns[0].id, parent.id, parent.columns[0].id)).toThrow(/composite primary key/)
    // A model that already holds such a relationship (imported or legacy) is flagged and not emitted.
    const legacy = structuredClone(schema)
    legacy.relationships.push({ id: 'legacy', name: 'fk_child_parent', sourceTableId: child.id, sourceColumnId: child.columns[0].id, targetTableId: parent.id, targetColumnId: parent.columns[0].id, cardinality: 'one-to-many', provenance: emptyProvenance() })
    expect(analyzeSchema(legacy).find(issue => issue.code === 'REL_TARGET_NOT_UNIQUE')?.explanation).toMatch(/composite primary key/)
    for (const dialect of ['postgresql', 'mysql'] as const) {
      const { sql, warnings } = generateSql(legacy, dialect)
      expect(sql).not.toMatch(/FOREIGN KEY/)
      expect(warnings.join(' ')).toMatch(/composite primary key/)
    }
  })
})

describe('QA regressions — dialect rules', () => {
  it('QA-004: MySQL TEXT and JSON defaults are emitted as expressions; PostgreSQL keeps literals', () => {
    let schema = addTable(createEmptySchema('defaults'), 'notes')
    const table = schema.tables[0]
    schema = addColumn(schema, table.id, { name: 'body', dataType: 'text', defaultValue: "''" })
    schema = addColumn(schema, table.id, { name: 'meta', dataType: 'json', defaultValue: "'{}'" })
    schema = addColumn(schema, table.id, { name: 'status', dataType: 'string', defaultValue: "'new'" })
    const mysql = generateSql(schema, 'mysql').sql, postgres = generateSql(schema, 'postgresql').sql
    expect(mysql).toContain("`body` TEXT DEFAULT ('')"); expect(mysql).toContain("`meta` JSON DEFAULT ('{}')"); expect(mysql).toContain("`status` VARCHAR(255) DEFAULT 'new'")
    expect(postgres).toContain(`"body" TEXT DEFAULT ''`); expect(postgres).toContain(`"meta" JSONB DEFAULT '{}'`)
  })
})

describe('QA regressions — inferred keys', () => {
  it('QA-005: a mixed-type identifier is kept as data, and the table gets a synthetic key', () => {
    const schema = inferSchema([{ id: 0, name: 'a' }, { id: 'u1', name: 'b' }])
    const columns = schema.tables[0].columns
    expect(columns.find(column => column.primaryKey)).toMatchObject({ synthetic: true, dataType: 'bigint' })
    expect(columns.find(column => column.name === 'id')).toMatchObject({ primaryKey: false, dataType: 'json' })
    expect(analyzeSchema(schema).filter(issue => issue.severity === 'critical')).toEqual([])
    expect(generateSql(schema, 'postgresql').sql).toMatch(/PRIMARY KEY/)
    // A consistent identifier is still used as the key.
    expect(inferSchema([{ id: 1 }, { id: 2 }]).tables[0].columns[0]).toMatchObject({ name: 'id', primaryKey: true })
  })
})

describe('QA regressions — routing reach', () => {
  it('QA-006: a relationship in a tightly packed manual grid is routed around the grid instead of being dropped', () => {
    const schema = buildGraph({ topology: 'chain', size: 26, seed: -155079327 })
    const routing = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)
    for (const edge of schema.relationships) {
      const route = routing.routes.get(edge.id)!
      expect(route.blocked, edge.id).toBe(false)
      expect(routeIntersectsObstacles(route.points, routing.obstacles.filter(rect => rect.id !== edge.sourceTableId && rect.id !== edge.targetTableId), 0)).toBe(false)
    }
    const dense = buildGraph({ topology: 'dense', size: 13, seed: 10 })
    for (const route of prepareSchemaRouting(dense.tables, dense.relationships, 'balanced', 24).routes.values()) expect(route.blocked).toBe(false)
  })
})

describe('QA regressions — translation invariance', () => {
  it('QA-007: moving a whole diagram moves every route exactly, without a different path', () => {
    const schema = buildGraph({ topology: 'dense', size: 5, seed: 352201668 }), moved = structuredClone(schema)
    moved.tables.forEach(table => { table.position = { x: table.position.x, y: table.position.y - 59 } })
    const a = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24), b = prepareSchemaRouting(moved.tables, moved.relationships, 'balanced', 24)
    for (const [id, route] of a.routes) expect(b.routes.get(id)!.points).toEqual(route.points.map(point => ({ x: point.x, y: point.y - 59 })))
  })
})

describe('QA regressions — self-referencing column', () => {
  it('QA-009: a column referencing itself is rejected by the editor, flagged and never emitted (MySQL rejects it)', () => {
    const schema = addTable(createEmptySchema('self'), 'nodes'), table = schema.tables[0], key = table.columns[0]
    expect(() => addRelationship(schema, table.id, key.id, table.id, key.id)).toThrow(/cannot reference itself/)
    const legacy = structuredClone(schema)
    legacy.relationships.push({ id: 'self', name: 'fk_nodes_nodes', sourceTableId: table.id, sourceColumnId: key.id, targetTableId: table.id, targetColumnId: key.id, cardinality: 'one-to-many', provenance: emptyProvenance() })
    expect(analyzeSchema(legacy).map(issue => issue.code)).toContain('REL_SELF_COLUMN')
    for (const dialect of ['postgresql', 'mysql'] as const) { const { sql, warnings } = generateSql(legacy, dialect); expect(sql).not.toMatch(/FOREIGN KEY/); expect(warnings.join(' ')).toMatch(/reference itself/) }
    // A real self-reference through a separate column is still allowed.
    const withParent = addColumn(schema, table.id, { name: 'parent_id', dataType: key.dataType })
    const parent = withParent.tables[0].columns.at(-1)!
    expect(generateSql(addRelationship(withParent, table.id, parent.id, table.id, key.id), 'mysql').sql).toMatch(/FOREIGN KEY \(`parent_id`\) REFERENCES `nodes` \(`node_id`\)/)
  })
})

describe('QA regressions — symbol room', () => {
  it('QA-010: an endpoint stub too short for its symbol is reported for repair instead of the symbol vanishing silently', () => {
    const build = (gap: number) => {
      let schema = addTable(addTable(createEmptySchema('tight'), 'parent'), 'child')
      const [parent, child] = schema.tables
      schema = addColumn(schema, child.id, { name: 'parent_id', dataType: parent.columns[0].dataType })
      schema = addRelationship(schema, child.id, schema.tables[1].columns.at(-1)!.id, parent.id, parent.columns[0].id)
      schema.tables[0].position = { x: 0, y: 0 }; schema.tables[1].position = { x: TABLE_NODE_WIDTH + gap, y: 0 }
      const routing = prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24)
      const visual = prepareRelationshipVisuals(schema, routing).get(schema.relationships[0].id)!
      return { suppressed: visual.sourceMarker.suppressed || visual.targetMarker.suppressed, reported: inspectGeometry(schema, routing, 'USER_NODE_DRAG', 24).insufficientClearanceIds.includes(schema.relationships[0].id) }
    }
    // Two connected tables 40px apart: the route turns within the gap, leaving no room for the symbols.
    expect(build(40)).toEqual({ suppressed: true, reported: true })
    // With room, every symbol is drawn and nothing is reported.
    expect(build(220)).toEqual({ suppressed: false, reported: false })
  })
})

describe('QA regressions — oversized project imports', () => {
  it('QA-011: a crafted project with a million invalid collection elements is rejected at the first one, without exhausting memory', () => {
    const schema = inferSchema([{ id: 1, items: [{ value: 'x' }] }], 'orders')
    const project = { format: 'schemagrid-project', formatVersion: 1, id: 'p', name: 'p', jsonInput: '', schema, snapshots: [], dialect: 'postgresql', updatedAt: '' }
    const crafted = (key: 'snapshots' | 'tables') => { const text = JSON.stringify(key === 'snapshots' ? project : { ...project, schema: { ...schema, tables: [] } }); const marker = key === 'snapshots' ? '"snapshots":[]' : '"tables":[]'; return text.replace(marker, marker.slice(0, -1) + '{},'.repeat(1_000_000) + '{}]') }
    // z.array() recorded an issue for every element: about 4 s and 1 GB here, 14 s and 3.8 GB at the 10 MB limit.
    const started = performance.now()
    expect(() => deserializeProject(crafted('snapshots'))).toThrow('Invalid SchemaGrid project: snapshots Array must contain at most 100 element(s)')
    expect(() => deserializeProject(crafted('tables'))).toThrow('Invalid SchemaGrid project: schema.tables.0.id Required')
    expect(performance.now() - started).toBeLessThan(3000)
    // Element-by-element validation still reports the full path of a nested invalid element.
    const nested = structuredClone(project) as unknown as { schema: { tables: Array<{ columns: Array<Record<string, unknown>> }> } }
    delete nested.schema.tables[1].columns[0].name
    expect(() => deserializeProject(JSON.stringify(nested))).toThrow('Invalid SchemaGrid project: schema.tables.1.columns.0.name Required')
  })
})
