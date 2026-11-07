import type { Dialect } from '../../features/sql-generator/generate'
import type { Column, DatabaseSchema, Relationship } from '../../models/schema'

// Independent SQL oracles shared by the generated and live suites (kept out of test files so that
// importing them never re-registers tests).
/** Splits generated DDL into statements, respecting quoted identifiers and string literals. */
export function statements(sql: string) {
  const result: string[] = []; let current = '', quote: string | undefined
  for (const line of sql.split('\n')) { if (!quote && line.startsWith('--')) continue; current += `${line}\n` }
  const body = current; current = ''
  for (const character of body) {
    current += character
    if (quote) { if (character === quote) quote = undefined }
    else if (character === '"' || character === '`' || character === "'") quote = character
    else if (character === ';') { result.push(current.trim()); current = '' }
  }
  if (current.trim()) result.push(current.trim())
  return result
}

/** Independent oracle: which tables and relationships the documented rules say must be emitted. */
export function expectedObjects(schema: DatabaseSchema, dialect: Dialect) {
  const keyable = (column: Column) => column.dataType !== 'json' && !(dialect === 'mysql' && column.dataType === 'text')
  const seen = new Set<string>(), tables = new Set<string>()
  for (const table of schema.tables) {
    if (seen.has(table.name.toLowerCase())) continue
    seen.add(table.name.toLowerCase())
    const names = table.columns.map(column => column.name.toLowerCase())
    if (!table.columns.length || new Set(names).size !== names.length) continue
    tables.add(table.id)
  }
  const relationships = schema.relationships.filter((relationship: Relationship) => {
    const source = schema.tables.find(table => table.id === relationship.sourceTableId), target = schema.tables.find(table => table.id === relationship.targetTableId)
    const sourceColumn = source?.columns.find(column => column.id === relationship.sourceColumnId), targetColumn = target?.columns.find(column => column.id === relationship.targetColumnId)
    if (!sourceColumn || !targetColumn || !tables.has(source!.id) || !tables.has(target!.id)) return false
    if (sourceColumn.id === targetColumn.id) return false
    if (sourceColumn.dataType !== targetColumn.dataType || !keyable(sourceColumn) || !keyable(targetColumn)) return false
    // A referenced column must be unique by itself: unique, or the table's only primary-key column.
    const primary = target!.columns.filter(column => column.primaryKey)
    return (targetColumn.unique && !targetColumn.primaryKey && keyable(targetColumn)) || (targetColumn.primaryKey && primary.length === 1 && primary.every(keyable))
  })
  return { tables, relationships }
}
