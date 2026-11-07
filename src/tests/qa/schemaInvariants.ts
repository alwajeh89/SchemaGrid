import { expect } from 'vitest'
import { analyzeSchema } from '../../features/analyzer/analyze'
import { deserializeProject, serializeProject } from '../../features/project-manager/persistence'
import { generateSql } from '../../features/sql-generator/generate'
import type { DatabaseSchema, SchemaProject } from '../../models/schema'

export const projectOf = (schema: DatabaseSchema, extra: Partial<SchemaProject> = {}): SchemaProject => ({ format: 'schemagrid-project', formatVersion: 1, id: `project_${schema.id}`, name: schema.name, jsonInput: '{}', schema, snapshots: [], dialect: 'postgresql', updatedAt: schema.metadata.updatedAt, ...extra })

/** Canonical-model integrity any editor state must keep: identities, references, keys, and the
 * ability to save, reload, analyze and generate SQL from it. */
export function expectEditorIntegrity(schema: DatabaseSchema) {
  const tableIds = new Set<string>(), tableNames = new Set<string>(), columnIds = new Set<string>()
  for (const table of schema.tables) {
    expect(tableIds.has(table.id)).toBe(false); tableIds.add(table.id)
    expect(tableNames.has(table.name.toLowerCase()), `duplicate table ${table.name}`).toBe(false); tableNames.add(table.name.toLowerCase())
    expect(table.name.length).toBeGreaterThan(0)
    expect(table.columns.length).toBeGreaterThan(0)
    const names = new Set<string>()
    for (const column of table.columns) {
      expect(columnIds.has(column.id)).toBe(false); columnIds.add(column.id)
      expect(names.has(column.name.toLowerCase()), `duplicate column ${table.name}.${column.name}`).toBe(false); names.add(column.name.toLowerCase())
      if (column.primaryKey) { expect(column.nullable).toBe(false); expect(column.unique).toBe(true) }
    }
    for (const index of table.indexes) for (const id of index.columnIds) expect(table.columns.some(column => column.id === id), `index ${index.name} → missing column`).toBe(true)
    expect(Number.isFinite(table.position.x) && Number.isFinite(table.position.y)).toBe(true)
  }
  const relationshipIds = new Set<string>()
  for (const relationship of schema.relationships) {
    expect(relationshipIds.has(relationship.id)).toBe(false); relationshipIds.add(relationship.id)
    const source = schema.tables.find(table => table.id === relationship.sourceTableId), target = schema.tables.find(table => table.id === relationship.targetTableId)
    expect(source?.columns.some(column => column.id === relationship.sourceColumnId), `stale source of ${relationship.name}`).toBe(true)
    expect(target?.columns.some(column => column.id === relationship.targetColumnId), `stale target of ${relationship.name}`).toBe(true)
  }
  expect(deserializeProject(serializeProject(projectOf(schema))).schema).toEqual(schema)
  for (const dialect of ['postgresql', 'mysql'] as const) expect(generateSql(schema, dialect).sql).not.toMatch(/undefined|NaN/)
  analyzeSchema(schema)
}
