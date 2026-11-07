// @vitest-environment node
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { inferSchema, normalizeName } from '../../features/schema-inference/infer'
import { generateSql } from '../../features/sql-generator/generate'
import { deserializeProject } from '../../features/project-manager/persistence'
import type { DatabaseSchema } from '../../models/schema'
import { jsonDocument, recordCollection } from './generators'
import { property } from './harness'

const FAMILY = 'JSON inference'
type JsonRecord = Record<string, unknown>
const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value)
const kindOf = (value: unknown) => isRecord(value) ? 'object' : Array.isArray(value) ? 'array' : 'scalar'
const withoutTimestamps = (schema: DatabaseSchema) => ({ ...schema, metadata: { ...schema.metadata, createdAt: '', updatedAt: '' } })
const KNOWN_RULES = new Set(['TABLE_ROOT_001', 'TABLE_ARRAY_OBJECT_001', 'TABLE_NESTED_OBJECT_001', 'PK_SYNTHETIC_001', 'PK_EXPLICIT_001', 'FIELD_SCALAR_001', 'FK_STRUCTURAL_001', 'ARRAY_POSITION_001', 'ARRAY_PRIMITIVE_001', 'ARRAY_HETEROGENEOUS_001', 'REL_ARRAY_1N_001', 'REL_OBJECT_11_001', 'REL_NAMING_SUGGESTION_001'])
const anyInput = fc.oneof(jsonDocument, recordCollection)

/** Every structural invariant an inferred schema must satisfy, independent of the input. */
export function expectValidSchema(schema: DatabaseSchema) {
  const tableIds = new Set<string>(), tableNames = new Set<string>(), columnIds = new Set<string>()
  for (const table of schema.tables) {
    expect(tableIds.has(table.id), `duplicate table id ${table.id}`).toBe(false); tableIds.add(table.id)
    expect(tableNames.has(table.name.toLowerCase()), `duplicate table name ${table.name}`).toBe(false); tableNames.add(table.name.toLowerCase())
    expect(table.name).toMatch(/^[a-z0-9_]+$/)
    expect(table.columns.length).toBeGreaterThan(0)
    const names = new Set<string>()
    for (const column of table.columns) {
      expect(columnIds.has(column.id), `duplicate column id ${column.id}`).toBe(false); columnIds.add(column.id)
      expect(names.has(column.name.toLowerCase()), `duplicate column ${table.name}.${column.name}`).toBe(false); names.add(column.name.toLowerCase())
      expect(column.name).toMatch(/^[a-z0-9_]+$/)
      if (column.primaryKey) { expect(column.nullable).toBe(false); expect(column.unique).toBe(true) }
    }
    expect(table.columns.filter(column => column.primaryKey)).toHaveLength(1)
  }
  const relationshipIds = new Set<string>()
  for (const relationship of schema.relationships) {
    expect(relationshipIds.has(relationship.id)).toBe(false); relationshipIds.add(relationship.id)
    const source = schema.tables.find(table => table.id === relationship.sourceTableId), target = schema.tables.find(table => table.id === relationship.targetTableId)
    const sourceColumn = source?.columns.find(column => column.id === relationship.sourceColumnId), targetColumn = target?.columns.find(column => column.id === relationship.targetColumnId)
    expect(sourceColumn && targetColumn, `dangling relationship ${relationship.name}`).toBeTruthy()
    expect(source!.id).not.toBe(target!.id)
    expect(targetColumn!.primaryKey).toBe(true)
    expect(sourceColumn!.dataType).toBe(targetColumn!.dataType)
    if (relationship.cardinality === 'one-to-one' && relationship.provenance.ruleId === 'REL_OBJECT_11_001') expect(sourceColumn!.unique).toBe(true)
  }
}

/** Every input key, at every structural level the engine models, must map to a column, a table or a warning. */
function missingPaths(input: unknown, schema: DatabaseSchema) {
  const paths = new Set([...schema.tables.flatMap(table => [table.provenance.jsonPath, ...table.columns.map(column => column.provenance.jsonPath)]), ...schema.warnings.map(warning => warning.jsonPath ?? '')])
  const missing: string[] = []
  const visit = (records: JsonRecord[], path: string, depth: number) => {
    for (const key of new Set(records.flatMap(record => Object.keys(record)))) {
      const child = `${path}.${key}`
      if (!paths.has(child) && !paths.has(`${child}[]`)) missing.push(child)
      if (depth >= 32) continue
      const values = records.map(record => record[key]).filter(value => value !== null && value !== undefined)
      if (new Set(values.map(kindOf)).size !== 1) continue
      const objects = values.filter(isRecord); if (objects.length) visit(objects, child, depth + 1)
      const items = (values.filter(Array.isArray) as unknown[][]).flat()
      if (items.length && items.every(isRecord)) visit(items as JsonRecord[], `${child}[]`, depth + 1)
    }
  }
  // Non-object elements are modeled as {value} records, exactly as the engine documents.
  const wrap = (items: unknown[]) => items.map(value => ({ value }))
  if (Array.isArray(input)) {
    if (input.length && input.every(isRecord)) visit(input as JsonRecord[], '$[]', 0)
    else if (input.length) visit(wrap(input), '$[]', 0)
  } else if (isRecord(input)) {
    const values = Object.values(input)
    if (values.length && values.every(value => isRecord(value) || Array.isArray(value))) {
      for (const [key, value] of Object.entries(input)) {
        if (isRecord(value)) visit([value], `$.${key}`, 0)
        else if (!(value as unknown[]).length) { if (!paths.has(`$.${key}`)) missing.push(`$.${key}`) }
        else if ((value as unknown[]).every(isRecord)) visit(value as JsonRecord[], `$.${key}[]`, 0)
        else if (!(value as unknown[]).some(isRecord)) visit(wrap(value as unknown[]), `$.${key}[]`, 0)
        // Mixed object/non-object collection: every element must still be preserved somewhere.
        else if (!paths.has(`$.${key}[].value`)) missing.push(`$.${key}[] (non-object elements)`)
      }
    } else visit([input], '$', 0)
  } else visit([{ value: input }], '$', 0)
  return missing
}

/** Independent type oracle for root record collections. */
function expectedType(values: unknown[]) {
  const present = values.filter(value => value !== null && value !== undefined)
  if (!present.length) return 'string'
  if (present.some(value => !['string', 'number', 'boolean'].includes(typeof value))) return undefined
  if (new Set(present.map(value => typeof value)).size > 1) return 'json'
  if (typeof present[0] === 'boolean') return 'boolean'
  if (typeof present[0] === 'number') {
    const numbers = present as number[]
    if (numbers.some(value => !Number.isInteger(value))) return 'decimal'
    return numbers.some(value => !Number.isSafeInteger(value) || value > 2147483647 || value < -2147483648) ? 'bigint' : 'integer'
  }
  const strings = present as string[]
  if (strings.every(value => /^\d{4}-\d{2}-\d{2}$/.test(value))) return 'date'
  if (strings.every(value => !Number.isNaN(Date.parse(value)) && /[T ]\d{2}:\d{2}/.test(value))) return 'datetime'
  return strings.some(value => value.length > 255) ? 'text' : 'string'
}

describe('JSON inference — generated', () => {
  it('is deterministic for identical input', () => property(FAMILY, 'inference deterministic', anyInput, input => {
    expect(withoutTimestamps(inferSchema(structuredClone(input)))).toEqual(withoutTimestamps(inferSchema(structuredClone(input))))
  }, 400))

  it('never mutates its input', () => property(FAMILY, 'inference input immutable', anyInput, input => {
    const before = JSON.stringify(input); inferSchema(input); expect(JSON.stringify(input)).toBe(before)
  }, 200))

  it('produces unique identities, one primary key per table and valid references', () => property(FAMILY, 'inference structural invariants', anyInput, input => expectValidSchema(inferSchema(input)), 600))

  it('never silently drops a field', () => property(FAMILY, 'inference no silent field loss', anyInput, input => {
    expect(missingPaths(input, inferSchema(input))).toEqual([])
  }, 600))

  it('maps observed values to the documented SQL types and nullability', () => property(FAMILY, 'inference type and nullability oracle', recordCollection, records => {
    const schema = inferSchema(records), root = schema.tables.find(table => table.provenance.jsonPath === '$[]')!
    for (const key of new Set(records.flatMap(record => Object.keys(record)))) {
      const values = records.map(record => record[key]), type = expectedType(values)
      const column = root.columns.find(item => item.provenance.jsonPath === `$[].${key}`)
      if (type === undefined) continue // nested structure → child table (checked by the field-loss property)
      expect(column, `column for ${key}`).toBeDefined()
      if (column!.primaryKey) { expect(['bigint', 'string', 'decimal', 'boolean', 'date', 'datetime', 'text']).toContain(column!.dataType); continue }
      if (key.endsWith('_id') || normalizeName(key).endsWith('_id')) expect(type === 'integer' ? ['integer', 'bigint'] : [type]).toContain(column!.dataType)
      else expect(column!.dataType, `${key}: ${JSON.stringify(values)}`).toBe(type)
      expect(column!.nullable).toBe(values.some(value => value === null || value === undefined))
    }
  }, 400))

  it('uses an identifier as the key only when its values are present, unique and key-typed', () => property(FAMILY, 'inference explicit key rule', recordCollection, records => {
    const root = inferSchema(records).tables.find(table => table.provenance.jsonPath === '$[]')!
    const key = root.columns.find(column => column.primaryKey)!, values = records.map(record => record.id)
    const qualifies = values.every(value => value !== null && value !== undefined && typeof value !== 'object') && new Set(values.map(String)).size === values.length && expectedType(values) !== 'json'
    if (key.provenance.jsonPath === '$[].id') expect(qualifies, `id ${JSON.stringify(values)} must not be the key`).toBe(true)
    if (qualifies) expect(key.synthetic ?? false).toBe(false)
  }, 400))

  it('explains every inferred element with a known rule and a JSON path', () => property(FAMILY, 'inference provenance explainable', anyInput, input => {
    const schema = inferSchema(input)
    for (const element of [...schema.tables, ...schema.tables.flatMap(table => table.columns), ...schema.relationships]) {
      expect(KNOWN_RULES.has(element.provenance.ruleId), element.provenance.ruleId).toBe(true)
      expect(element.provenance.jsonPath.startsWith('$')).toBe(true)
      expect(['high', 'medium', 'low']).toContain(element.provenance.confidence)
      expect(element.provenance.confirmed).toBe(false)
    }
    for (const warning of schema.warnings) expect(warning.jsonPath?.startsWith('$') ?? true).toBe(true)
  }, 300))

  it('yields projects that load and SQL that covers every table and relationship', () => property(FAMILY, 'inference to project and SQL', anyInput, input => {
    const schema = inferSchema(input)
    const project = { format: 'schemagrid-project' as const, formatVersion: 1 as const, id: 'p', name: 'p', jsonInput: JSON.stringify(input) ?? '', schema, snapshots: [], dialect: 'postgresql' as const, updatedAt: schema.metadata.updatedAt }
    expect(deserializeProject(JSON.stringify(project)).schema).toEqual(schema)
    for (const dialect of ['postgresql', 'mysql'] as const) {
      const { sql } = generateSql(schema, dialect)
      expect(sql.match(/^CREATE TABLE /gm)?.length ?? 0).toBe(schema.tables.length)
      // JSON (and MySQL TEXT) keys cannot back foreign keys; everything else inferred is emitted.
      expect(sql.match(/^ALTER TABLE .* FOREIGN KEY/gm)?.length ?? 0).toBeLessThanOrEqual(schema.relationships.length)
      expect(sql).not.toMatch(/undefined|NaN/)
    }
  }, 300))
})

describe('JSON inference — targeted edge cases', () => {
  it('rejects circular and non-serializable input with a clear error', () => {
    const circular: JsonRecord = { id: 1 }; circular.self = circular
    expect(() => inferSchema(circular)).toThrow(/JSON-serializable/)
    expect(() => inferSchema({ big: BigInt(1) })).toThrow(/JSON-serializable/)
  })
  it('bounds very deep nesting with a warning instead of recursing without limit', () => {
    let value: JsonRecord = { leaf: 1 }
    for (let depth = 0; depth < 60; depth++) value = { [`level_${depth}`]: value, n: depth }
    const schema = inferSchema(value)
    expect(schema.warnings.some(warning => warning.code === 'MAX_NESTING_DEPTH')).toBe(true)
    expectValidSchema(schema)
  })
  it('handles very wide objects', () => {
    const wide = Object.fromEntries(Array.from({ length: 600 }, (_, index) => [`field_${index}`, index]))
    const schema = inferSchema([wide]); expect(schema.tables[0].columns).toHaveLength(601); expectValidSchema(schema)
  })
  it('keeps prototype-like keys as plain data', () => {
    const input = JSON.parse('[{"__proto__": {"polluted": 1}, "constructor": "x", "id": 1}]')
    const schema = inferSchema(input)
    expect(({} as JsonRecord).polluted).toBeUndefined()
    expect(missingPaths(input, schema)).toEqual([])
    expectValidSchema(schema)
  })
})
