// @vitest-environment node
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { normalizeName } from '../../features/schema-inference/infer'
import { addColumn, addRelationship, addTable, confirmRelationship, deleteColumn, deleteRelationship, deleteTable, renameTable, updateColumn, updatePosition, updateRelationship } from '../../features/schema-inspector/operations'
import { type DataType, type DatabaseSchema, referenceableAlone } from '../../models/schema'
import { DATA_TYPES, buildSchema } from './generators'
import { property } from './harness'
import { expectEditorIntegrity } from './schemaInvariants'

const FAMILY = 'Schema editing'
const NAMES = ['users', 'PRODUCTS', 'customers', 'Line Items', 'select', 'user', 'Città', '', '   ', '<script>x</script>', 'x'.repeat(100), 'order', 'ORDER', 'naïve', '9lives', 'a-b-c', 'snake_case']
const operation = fc.record({ kind: fc.integer({ min: 0, max: 11 }), a: fc.nat(), b: fc.nat(), c: fc.nat(), d: fc.nat(), name: fc.oneof(fc.constantFrom(...NAMES), fc.string({ maxLength: 12 })), type: fc.constantFrom(...DATA_TYPES), flag: fc.boolean() })
type Operation = typeof operation extends fc.Arbitrary<infer T> ? T : never
const at = <T,>(items: T[], index: number) => items.length ? items[index % items.length] : undefined

/** Applies one operation and checks its specific postconditions. Returns the next schema. */
function step(schema: DatabaseSchema, op: Operation): DatabaseSchema {
  const before = JSON.stringify(schema)
  const table = at(schema.tables, op.a), other = at(schema.tables, op.b)
  const column = table && at(table.columns, op.c), otherColumn = other && at(other.columns, op.d)
  let next: DatabaseSchema | undefined, error: unknown
  const attempt = (run: () => DatabaseSchema) => { try { next = run() } catch (caught) { error = caught } }
  switch (op.kind) {
    case 0: attempt(() => addTable(schema, op.name)); {
      const duplicate = schema.tables.some(item => item.name.toLowerCase() === normalizeName(op.name).toLowerCase())
      expect(!!error).toBe(duplicate)
      if (next) { expect(next.tables).toHaveLength(schema.tables.length + 1); const added = next.tables.at(-1)!; expect(added.name).toBe(normalizeName(op.name)); expect(added.columns.filter(item => item.primaryKey)).toHaveLength(1) }
    } break
    case 1: if (!table) return schema; attempt(() => renameTable(schema, table.id, op.name)); {
      const duplicate = schema.tables.some(item => item.id !== table.id && item.name.toLowerCase() === normalizeName(op.name).toLowerCase())
      expect(!!error).toBe(duplicate)
      if (next) {
        expect(next.tables.find(item => item.id === table.id)!.name).toBe(normalizeName(op.name))
        for (const relationship of next.relationships.filter(item => item.sourceTableId === table.id || item.targetTableId === table.id)) expect(relationship.provenance.ruleId).toBe('INFERENCE_REVIEW_REQUIRED')
      }
    } break
    case 2: if (!table) return schema; attempt(() => deleteTable(schema, table.id))
      expect(next!.tables.some(item => item.id === table.id)).toBe(false)
      expect(next!.relationships).toEqual(schema.relationships.filter(item => item.sourceTableId !== table.id && item.targetTableId !== table.id))
      break
    case 3: if (!table) return schema; attempt(() => addColumn(schema, table.id, { name: op.name, dataType: op.type, primaryKey: op.flag && op.c % 4 === 0, nullable: op.flag }))
      expect(next!.tables.find(item => item.id === table.id)!.columns).toHaveLength(table.columns.length + 1)
      break
    case 4: if (!table || !column) return schema; attempt(() => updateColumn(schema, table.id, column.id, { name: op.name }))
      expect(!!error).toBe(table.columns.some(item => item.id !== column.id && item.name === normalizeName(op.name)))
      if (next) expect(next.tables.find(item => item.id === table.id)!.columns.find(item => item.id === column.id)!.provenance.ruleId).toBe('USER_MODIFIED')
      break
    case 5: if (!table || !column) return schema; attempt(() => updateColumn(schema, table.id, column.id, { dataType: op.type, nullable: op.flag, unique: op.c % 3 === 0, primaryKey: op.d % 5 === 0 }))
      if (next) { const updated = next.tables.find(item => item.id === table.id)!.columns.find(item => item.id === column.id)!; expect(updated.dataType).toBe(op.type); if (updated.primaryKey) { expect(updated.nullable).toBe(false); expect(updated.unique).toBe(true) } }
      break
    case 6: if (!table || !column) return schema; attempt(() => deleteColumn(schema, table.id, column.id))
      expect(!!error).toBe(table.columns.length === 1)
      if (next) {
        expect(next.relationships.some(item => item.sourceColumnId === column.id || item.targetColumnId === column.id)).toBe(false)
        expect(next.tables.find(item => item.id === table.id)!.indexes.some(index => index.columnIds.includes(column.id))).toBe(false)
      }
      break
    case 7: case 8: if (!table || !column || !other || !otherColumn) return schema; attempt(() => addRelationship(schema, table.id, column.id, other.id, otherColumn.id)); {
      const valid = column.id !== otherColumn.id && column.dataType === otherColumn.dataType && referenceableAlone(other, otherColumn) && !schema.relationships.some(item => item.sourceColumnId === column.id && item.targetColumnId === otherColumn.id)
      expect(!!error, `addRelationship validity ${table.name}.${column.name} → ${other.name}.${otherColumn.name}`).toBe(!valid)
      if (next) expect(next.relationships).toHaveLength(schema.relationships.length + 1)
    } break
    case 9: { const relationship = at(schema.relationships, op.a); if (!relationship) return schema; attempt(() => deleteRelationship(schema, relationship.id)); expect(next!.relationships).toHaveLength(schema.relationships.length - 1) } break
    case 10: { const relationship = at(schema.relationships, op.a); if (!relationship) return schema; attempt(() => op.flag ? updateRelationship(schema, relationship.id, { cardinality: (['one-to-one', 'one-to-many', 'many-to-many'] as const)[op.b % 3] }) : confirmRelationship(schema, relationship.id)); expect(next!.relationships.find(item => item.id === relationship.id)!.provenance.confirmed).toBe(true) } break
    case 11: if (!table) return schema; attempt(() => updatePosition(schema, table.id, { x: op.b % 4000 - 2000, y: op.c % 4000 - 2000 })); expect(next!.tables.find(item => item.id === table.id)!.position).toEqual({ x: op.b % 4000 - 2000, y: op.c % 4000 - 2000 }); break
  }
  // Immutability: the previous state is never changed, whether the edit succeeded or was rejected.
  expect(JSON.stringify(schema)).toBe(before)
  if (error) { expect(error).toBeInstanceOf(Error); expect((error as Error).message.length).toBeGreaterThan(8); return schema }
  return next!
}

describe('Schema editing — generated', () => {
  it('keeps the canonical model valid through random operation sequences', () => property(FAMILY, 'editing random sequences', fc.tuple(fc.integer(), fc.array(operation, { minLength: 4, maxLength: 14 })), ([seed, operations]) => {
    let schema = buildSchema(seed, { maxTables: 6 })
    expectEditorIntegrity(schema)
    for (const op of operations) { schema = step(schema, op); expectEditorIntegrity(schema) }
  }, 450))

  it('restores the model when an operation is followed by its inverse', () => property(FAMILY, 'editing inverse operations', fc.tuple(fc.integer(), fc.constantFrom('table', 'column', 'relationship', 'rename', 'column-name'), fc.nat(), fc.constantFrom(...NAMES.filter(Boolean))), ([seed, kind, pick, name]) => {
    const schema = buildSchema(seed, { maxTables: 5 }), table = at(schema.tables, pick)!
    const strip = (value: DatabaseSchema) => ({ tables: value.tables.map(item => ({ id: item.id, name: item.name, position: item.position, columns: item.columns.map(column => ({ ...column, provenance: undefined })), indexes: item.indexes })), relationships: value.relationships.map(item => ({ ...item, provenance: undefined })) })
    let restored: DatabaseSchema
    try {
      switch (kind) {
        case 'table': { const added = addTable(schema, `${name}_${pick}`); restored = deleteTable(added, added.tables.at(-1)!.id); break }
        case 'column': { const added = addColumn(schema, table.id, { name }); restored = deleteColumn(added, table.id, added.tables.find(item => item.id === table.id)!.columns.at(-1)!.id); break }
        case 'relationship': {
          const target = schema.tables.find(item => item.columns.some(column => column.primaryKey && referenceableAlone(item, column)))
          if (!target) return
          const key = target.columns.find(column => column.primaryKey)!
          let withColumn = addColumn(schema, table.id, { name: `${name}_ref`, dataType: key.dataType })
          const column = withColumn.tables.find(item => item.id === table.id)!.columns.at(-1)!
          withColumn = addRelationship(withColumn, table.id, column.id, target.id, key.id)
          restored = deleteColumn(withColumn, table.id, column.id); break
        }
        case 'rename': { const original = table.name; const renamed = renameTable(schema, table.id, `${name}_${pick}_renamed`); restored = renameTable(renamed, table.id, original); expect(restored.tables.find(item => item.id === table.id)!.name).toBe(normalizeName(original)); if (normalizeName(original) !== original) return; break }
        case 'column-name': { const column = at(table.columns, pick)!; const original = column.name; if (normalizeName(original) !== original) return; restored = updateColumn(updateColumn(schema, table.id, column.id, { name: `${name}_${pick}_tmp` }), table.id, column.id, { name: original }); break }
      }
    } catch (error) { if (/already exists/.test((error as Error).message)) return; throw error }
    expect(strip(restored!)).toEqual(strip(schema))
  }, 500))

  it('rejects invalid edits with a clear error and no partial change', () => property(FAMILY, 'editing rejections', fc.tuple(fc.integer(), fc.nat(), fc.constantFrom<DataType>(...DATA_TYPES)), ([seed, pick, type]) => {
    const schema = buildSchema(seed, { maxTables: 4 }), before = JSON.stringify(schema), table = at(schema.tables, pick)!
    const expectRejected = (run: () => unknown, pattern: RegExp) => { expect(run).toThrow(pattern); expect(JSON.stringify(schema)).toBe(before) }
    expectRejected(() => renameTable(schema, 'missing-table', 'x'), /no longer exists/)
    expectRejected(() => addColumn(schema, 'missing-table'), /no longer exists/)
    expectRejected(() => updateColumn(schema, table.id, 'missing-column', { name: 'x' }), /no longer exists/)
    expectRejected(() => deleteRelationship(schema, 'missing') && updateRelationship(schema, 'missing', { cardinality: 'one-to-one' }), /no longer exists/)
    // Renames are normalized, so only an existing normalized name can collide (case-insensitively).
    const taken = schema.tables.find(item => item.id !== table.id && normalizeName(item.name) === item.name)
    if (taken) expectRejected(() => renameTable(schema, table.id, taken.name.toUpperCase()), /already exists/)
    const single = buildSchema(seed, { maxTables: 1 }); const only = single.tables[0]
    if (only.columns.length === 1) expect(() => deleteColumn(single, only.id, only.columns[0].id)).toThrow(/at least one column/)
    const key = table.columns.find(column => column.primaryKey)
    const mismatch = table.columns.find(column => key && column.dataType !== key.dataType)
    if (key && mismatch && referenceableAlone(table, key)) expectRejected(() => addRelationship(schema, table.id, mismatch.id, table.id, key.id), /same data type/)
    const nonUnique = table.columns.find(column => !column.unique && !column.primaryKey && column.dataType === type)
    const source = table.columns.find(column => column.dataType === type && column !== nonUnique)
    if (nonUnique && source) expectRejected(() => addRelationship(schema, table.id, source.id, table.id, nonUnique.id), /primary key or unique/)
  }, 450))
})
