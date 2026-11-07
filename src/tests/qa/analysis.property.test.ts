// @vitest-environment node
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { analyzeSchema, applyAutoFix } from '../../features/analyzer/analyze'
import { compareSchemas } from '../../features/compare/compare'
import { inferSchema } from '../../features/schema-inference/infer'
import { addColumn, addTable, confirmRelationship, deleteColumn, deleteRelationship, deleteTable, renameTable, updateColumn } from '../../features/schema-inspector/operations'
import { type DatabaseSchema, emptyProvenance } from '../../models/schema'
import { buildSchema, jsonDocument, recordCollection } from './generators'
import { property, prng } from './harness'
import { expectEditorIntegrity } from './schemaInvariants'

const FAMILY = 'Explain, analyze and compare'
const CODES = new Set(['STRUCT_DUPLICATE_TABLE', 'STYLE_TABLE_NAMING', 'STRUCT_EMPTY_TABLE', 'STRUCT_MISSING_PRIMARY_KEY', 'STRUCT_DUPLICATE_COLUMN', 'CONSTRAINT_NULLABLE_PRIMARY_KEY', 'CONSTRAINT_JSON_KEY', 'STYLE_COLUMN_NAMING', 'DESIGN_WIDE_TABLE', 'STRUCT_DUPLICATE_INDEX', 'INDEX_BROKEN_REFERENCE', 'REL_BROKEN_REFERENCE', 'REL_TYPE_MISMATCH', 'REL_TARGET_NOT_UNIQUE', 'REL_ONE_TO_ONE_NOT_ENFORCED', 'REL_REDUNDANT', 'PERF_FK_INDEX', 'REL_CIRCULAR_DEPENDENCY', 'DESIGN_MISSING_RELATIONSHIP', 'DESIGN_JUNCTION_REVIEW', 'REL_SELF_COLUMN'])
const stamp = (schema: DatabaseSchema) => ({ ...schema, metadata: { ...schema.metadata, updatedAt: '' } })

type Defect = 'missing-pk' | 'duplicate-table' | 'broken-fk' | 'type-mismatch' | 'nullable-pk' | 'json-key' | 'duplicate-column' | 'broken-index' | 'empty-table'
const DEFECTS: Record<Defect, string> = { 'missing-pk': 'STRUCT_MISSING_PRIMARY_KEY', 'duplicate-table': 'STRUCT_DUPLICATE_TABLE', 'broken-fk': 'REL_BROKEN_REFERENCE', 'type-mismatch': 'REL_TYPE_MISMATCH', 'nullable-pk': 'CONSTRAINT_NULLABLE_PRIMARY_KEY', 'json-key': 'CONSTRAINT_JSON_KEY', 'duplicate-column': 'STRUCT_DUPLICATE_COLUMN', 'broken-index': 'INDEX_BROKEN_REFERENCE', 'empty-table': 'STRUCT_EMPTY_TABLE' }
function inject(schema: DatabaseSchema, defect: Defect, pick: number) {
  const next = structuredClone(schema), table = next.tables[pick % next.tables.length]
  switch (defect) {
    case 'missing-pk': table.columns.forEach(column => { column.primaryKey = false }); break
    case 'duplicate-table': next.tables.push({ ...structuredClone(table), id: `${table.id}_copy`, columns: table.columns.map(column => ({ ...column, id: `${column.id}_copy` })), name: table.name.toUpperCase() }); break
    case 'broken-fk': next.relationships.push({ id: 'broken', name: 'fk_broken', sourceTableId: table.id, sourceColumnId: 'gone', targetTableId: table.id, targetColumnId: table.columns[0].id, cardinality: 'one-to-many', provenance: emptyProvenance() }); break
    case 'type-mismatch': { const key = table.columns[0]; next.relationships.push({ id: 'mismatch', name: 'fk_mismatch', sourceTableId: table.id, sourceColumnId: table.columns.at(-1)!.id, targetTableId: table.id, targetColumnId: key.id, cardinality: 'one-to-many', provenance: emptyProvenance() }); table.columns.at(-1)!.dataType = key.dataType === 'boolean' ? 'date' : 'boolean'; if (table.columns.length === 1) return undefined; break }
    case 'nullable-pk': { const key = table.columns.find(column => column.primaryKey); if (!key) return undefined; key.nullable = true; break }
    case 'json-key': { const key = table.columns.find(column => column.primaryKey); if (!key) return undefined; key.dataType = 'json'; break }
    case 'duplicate-column': table.columns.push({ ...table.columns[0], id: `${table.columns[0].id}_dup`, primaryKey: false, name: table.columns[0].name.toUpperCase() }); break
    case 'broken-index': table.indexes.push({ id: 'broken_index', name: 'idx_broken', columnIds: ['gone'], unique: false }); break
    case 'empty-table': table.columns = []; next.relationships = next.relationships.filter(item => item.sourceTableId !== table.id && item.targetTableId !== table.id); break
  }
  return { schema: next, tableId: table.id }
}

describe('Analyze — generated', () => {
  it('analyzes any schema without throwing, with unique issue ids and valid references', () => property(FAMILY, 'analyze total and well-formed', fc.integer(), seed => {
    const schema = buildSchema(seed, { invalidRelationships: true }), before = JSON.stringify(schema), issues = analyzeSchema(schema)
    expect(JSON.stringify(schema)).toBe(before)
    expect(new Set(issues.map(issue => issue.id)).size).toBe(issues.length)
    for (const issue of issues) {
      expect(CODES.has(issue.code), issue.code).toBe(true)
      expect(['critical', 'warning', 'information']).toContain(issue.severity)
      if (issue.tableId) expect(schema.tables.some(table => table.id === issue.tableId)).toBe(true)
      if (issue.columnId) expect(schema.tables.some(table => table.columns.some(column => column.id === issue.columnId))).toBe(true)
      expect(issue.explanation.length + issue.recommendation.length).toBeGreaterThan(20)
    }
  }, 300))

  it('detects each injected structural defect', () => property(FAMILY, 'analyze detects injected defects', fc.tuple(fc.integer(), fc.constantFrom(...Object.keys(DEFECTS) as Defect[]), fc.nat()), ([seed, defect, pick]) => {
    const injected = inject(buildSchema(seed, { maxTables: 5 }), defect, pick)
    if (!injected) return
    const issues = analyzeSchema(injected.schema)
    expect(issues.some(issue => issue.code === DEFECTS[defect] && issue.severity === 'critical'), `${defect} → ${DEFECTS[defect]}`).toBe(true)
  }, 300))

  it('reports no structural error for schemas inferred from JSON', () => property(FAMILY, 'analyze inferred schemas are structurally clean', fc.oneof(jsonDocument, recordCollection), input => {
    const critical = analyzeSchema(inferSchema(input)).filter(issue => issue.severity === 'critical')
    expect(critical.map(issue => `${issue.code}: ${issue.explanation}`)).toEqual([])
  }, 300))

  it('applies each automatic fix safely: resolves the issue, is idempotent and never deletes data', () => property(FAMILY, 'analyze auto-fix safe and idempotent', fc.tuple(fc.integer(), fc.constantFrom<Defect>('missing-pk', 'type-mismatch'), fc.nat()), ([seed, defect, pick]) => {
    const injected = inject(buildSchema(seed, { maxTables: 5 }), defect, pick)
    const schema = injected?.schema ?? buildSchema(seed)
    for (const issue of analyzeSchema(schema).filter(item => item.autoFix)) {
      const before = JSON.stringify(schema), fixed = applyAutoFix(schema, issue)
      expect(JSON.stringify(schema)).toBe(before)
      expect(stamp(applyAutoFix(fixed, issue))).toEqual(stamp(fixed))
      expect(analyzeSchema(fixed).some(item => item.id === issue.id)).toBe(false)
      expect(fixed.tables.length).toBe(schema.tables.length); expect(fixed.relationships.length).toBe(schema.relationships.length)
      for (const table of schema.tables) expect(fixed.tables.find(item => item.id === table.id)!.columns.length).toBeGreaterThanOrEqual(table.columns.length)
    }
  }, 300))
})

describe('Compare and explain — generated', () => {
  it('reports no change for identical schemas and never mutates either input', () => property(FAMILY, 'compare identity and purity', fc.integer(), seed => {
    const a = buildSchema(seed, { invalidRelationships: true }), b = structuredClone(a), before = [JSON.stringify(a), JSON.stringify(b)]
    expect(compareSchemas(a, b)).toEqual([])
    const other = buildSchema(seed + 1)
    compareSchemas(a, other); compareSchemas(other, a)
    expect([JSON.stringify(a), JSON.stringify(b)]).toEqual(before)
  }, 200))

  it('is symmetric: what one direction adds, the other removes', () => property(FAMILY, 'compare symmetry', fc.tuple(fc.integer(), fc.integer()), ([left, right]) => {
    const a = buildSchema(left), b = structuredClone(a)
    const random = prng(right)
    if (b.tables.length > 1 && random.chance(.5)) b.tables.splice(random.int(0, b.tables.length - 1), 1)
    b.tables.push(...buildSchema(right, { maxTables: 2 }).tables)
    b.relationships = b.relationships.filter(item => b.tables.some(table => table.id === item.sourceTableId) && b.tables.some(table => table.id === item.targetTableId))
    const forward = compareSchemas(a, b), backward = compareSchemas(b, a)
    const keys = (changes: ReturnType<typeof compareSchemas>, kind: string) => changes.filter(change => change.kind === kind && change.entity === 'table').map(change => change.id.slice(8)).sort()
    expect(keys(forward, 'added')).toEqual(keys(backward, 'removed'))
    expect(keys(forward, 'removed')).toEqual(keys(backward, 'added'))
  }, 200))

  it('describes each editor operation with the expected change', () => property(FAMILY, 'compare reflects operations', fc.tuple(fc.integer(), fc.constantFrom('add-table', 'delete-table', 'rename', 'add-column', 'type', 'delete-column', 'delete-relationship'), fc.nat()), ([seed, operation, pick]) => {
    const before = buildSchema(seed, { maxTables: 5 }), table = before.tables[pick % before.tables.length]
    let after: DatabaseSchema, expected: { kind: string; entity: string }
    try {
      switch (operation) {
        case 'add-table': after = addTable(before, `added_${pick}`); expected = { kind: 'added', entity: 'table' }; break
        case 'delete-table': after = deleteTable(before, table.id); expected = { kind: 'removed', entity: 'table' }; break
        case 'rename': after = renameTable(before, table.id, `renamed_${pick}`); expected = { kind: 'renamed', entity: 'table' }; break
        case 'add-column': after = addColumn(before, table.id, { name: `added_${pick}` }); expected = { kind: 'added', entity: 'column' }; break
        case 'type': { const column = table.columns.at(-1)!; after = updateColumn(before, table.id, column.id, { dataType: column.dataType === 'json' ? 'text' : 'json' }); expected = { kind: 'modified', entity: 'column' }; break }
        case 'delete-column': if (table.columns.length < 2) return; after = deleteColumn(before, table.id, table.columns.at(-1)!.id); expected = { kind: 'removed', entity: 'column' }; break
        default: if (!before.relationships.length) return; after = deleteRelationship(before, before.relationships[0].id); expected = { kind: 'removed', entity: 'relationship' }
      }
    } catch (error) { if (/already exists/.test((error as Error).message)) return; throw error }
    expect(compareSchemas(before, after).some(change => change.kind === expected.kind && change.entity === expected.entity)).toBe(true)
  }, 300))

  it('keeps explanations truthful after edits: edited items say so, related relationships ask for review', () => property(FAMILY, 'explain provenance after edits', recordCollection, records => {
    let schema = inferSchema(records)
    const table = schema.tables[0], column = table.columns.at(-1)!
    schema = updateColumn(schema, table.id, column.id, { nullable: !column.nullable })
    expect(schema.tables[0].columns.find(item => item.id === column.id)!.provenance).toMatchObject({ ruleId: 'USER_MODIFIED', confirmed: true, jsonPath: column.provenance.jsonPath })
    for (const relationship of schema.relationships.filter(item => item.sourceColumnId === column.id || item.targetColumnId === column.id)) expect(relationship.provenance).toMatchObject({ ruleId: 'INFERENCE_REVIEW_REQUIRED', confidence: 'low' })
    for (const relationship of schema.relationships) {
      const confirmed = confirmRelationship(schema, relationship.id).relationships.find(item => item.id === relationship.id)!.provenance
      expect(confirmed.confirmed).toBe(true)
      if (relationship.provenance.ruleId === 'REL_NAMING_SUGGESTION_001') expect(confirmed.ruleId).toBe('USER_CONFIRMED_SUGGESTION')
    }
    expectEditorIntegrity(schema)
  }, 300))
})
