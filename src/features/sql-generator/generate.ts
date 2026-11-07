import { Column, DataType, DatabaseSchema, referenceableAlone } from '../../models/schema'

export type Dialect = 'postgresql' | 'mysql'
export const quoteIdentifier = (name: string, dialect: Dialect) => dialect === 'postgresql' ? `"${name.replace(/"/g, '""')}"` : `\`${name.replace(/`/g, '``')}\``

const typeMap: Record<Dialect, Record<DataType, string>> = {
  postgresql: { string: 'VARCHAR(255)', text: 'TEXT', integer: 'INTEGER', bigint: 'BIGINT', decimal: 'NUMERIC(18, 4)', boolean: 'BOOLEAN', date: 'DATE', datetime: 'TIMESTAMPTZ', json: 'JSONB' },
  mysql: { string: 'VARCHAR(255)', text: 'TEXT', integer: 'INT', bigint: 'BIGINT', decimal: 'DECIMAL(18, 4)', boolean: 'BOOLEAN', date: 'DATE', datetime: 'DATETIME', json: 'JSON' },
}

const hash = (value: string) => {
  let result = 2166136261
  for (const character of value) result = Math.imul(result ^ character.charCodeAt(0), 16777619)
  return (result >>> 0).toString(36)
}

function generatedIdentifier(name: string, dialect: Dialect, used: Set<string>) {
  const limit = dialect === 'postgresql' ? 63 : 64
  let candidate = name
  if (new TextEncoder().encode(candidate).length > limit) {
    const suffix = `_${hash(name).slice(0, 8)}`
    candidate = ''
    for (const character of name) {
      if (new TextEncoder().encode(candidate + character + suffix).length > limit) break
      candidate += character
    }
    candidate += suffix
  }
  const base = candidate
  let counter = 2
  while (used.has(candidate.toLowerCase())) {
    const suffix = `_${counter++}`
    candidate = `${base.slice(0, Math.max(1, limit - suffix.length))}${suffix}`
  }
  used.add(candidate.toLowerCase())
  return candidate
}

const keyable = (column: Column, dialect: Dialect) => column.dataType !== 'json' && !(dialect === 'mysql' && column.dataType === 'text')

export interface SqlResult { sql: string; warnings: string[] }

export function generateSql(schema: DatabaseSchema, dialect: Dialect): SqlResult {
  const q = (name: string) => quoteIdentifier(name, dialect)
  const warnings: string[] = []
  const validTables = new Set<string>()
  const seenTables = new Set<string>()
  const usedTableNames = new Set<string>()
  const usedObjectNames = new Set<string>()
  const tableSqlNames = new Map<string, string>()
  const columnSqlNames = new Map<string, string>()
  const statements: string[] = []

  for (const table of schema.tables) {
    const tableKey = table.name.toLowerCase()
    if (seenTables.has(tableKey)) {
      warnings.push(`Table “${table.name}” duplicates another SQL identifier and was omitted.`)
      continue
    }
    seenTables.add(tableKey)
    if (!table.columns.length) {
      warnings.push(`Table “${table.name}” has no columns and was omitted because empty CREATE TABLE syntax is not portable.`)
      continue
    }
    const seenColumns = new Set<string>()
    const duplicateColumn = table.columns.find(column => {
      const key = column.name.toLowerCase()
      if (seenColumns.has(key)) return true
      seenColumns.add(key)
      return false
    })
    if (duplicateColumn) {
      warnings.push(`Table “${table.name}” contains duplicate column “${duplicateColumn.name}” and was omitted.`)
      continue
    }

    validTables.add(table.id)
    const sqlTableName = generatedIdentifier(table.name, dialect, usedTableNames)
    tableSqlNames.set(table.id, sqlTableName)
    if (sqlTableName !== table.name) warnings.push(`Table identifier “${table.name}” exceeds dialect limits and is emitted as “${sqlTableName}”.`)
    const usedColumnNames = new Set<string>()
    for (const column of table.columns) {
      const sqlColumnName = generatedIdentifier(column.name, dialect, usedColumnNames)
      columnSqlNames.set(column.id, sqlColumnName)
      if (sqlColumnName !== column.name) warnings.push(`Column identifier “${table.name}.${column.name}” exceeds dialect limits and is emitted as “${sqlColumnName}”.`)
    }
    const lines = table.columns.map(column => {
      const parts = [`  ${q(columnSqlNames.get(column.id)!)} ${typeMap[dialect][column.dataType]}`]
      if (!column.nullable) parts.push('NOT NULL')
      if (column.unique && !column.primaryKey) {
        if (keyable(column, dialect)) parts.push('UNIQUE')
        else warnings.push(`${table.name}.${column.name} cannot use a portable UNIQUE constraint in ${dialect}; the constraint was omitted.`)
      }
      if (column.defaultValue?.trim()) {
        const expression = column.defaultValue.trim()
        if (/;|--|\/\*/.test(expression)) warnings.push(`Default for ${table.name}.${column.name} contains a statement delimiter or comment and was omitted.`)
        // MySQL accepts TEXT/JSON defaults only as parenthesized expressions (MySQL 8.0.13+).
        else if (dialect === 'mysql' && (column.dataType === 'text' || column.dataType === 'json') && !/^\(.*\)$/s.test(expression)) {
          parts.push(`DEFAULT (${expression})`)
          warnings.push(`Default for ${table.name}.${column.name} is emitted as the expression DEFAULT (${expression}); MySQL accepts TEXT/JSON defaults only as expressions (MySQL 8.0.13 or later).`)
        }
        else parts.push(`DEFAULT ${expression}`)
      }
      return parts.join(' ')
    })
    const primary = table.columns.filter(column => column.primaryKey)
    if (primary.length) {
      if (primary.every(column => keyable(column, dialect))) {
        const name = generatedIdentifier(`pk_${table.name}`, dialect, usedObjectNames)
        lines.push(`  CONSTRAINT ${q(name)} PRIMARY KEY (${primary.map(column => q(columnSqlNames.get(column.id)!)).join(', ')})`)
      } else warnings.push(`Primary key on “${table.name}” uses a non-indexable JSON${dialect === 'mysql' ? '/TEXT' : ''} column and was omitted.`)
    }
    statements.push(`CREATE TABLE ${q(sqlTableName)} (\n${lines.join(',\n')}\n);`)
  }

  const foreignKeys: string[] = []
  for (const relationship of schema.relationships) {
    const source = schema.tables.find(table => table.id === relationship.sourceTableId)
    const target = schema.tables.find(table => table.id === relationship.targetTableId)
    const sourceColumn = source?.columns.find(column => column.id === relationship.sourceColumnId)
    const targetColumn = target?.columns.find(column => column.id === relationship.targetColumnId)
    if (!source || !target || !sourceColumn || !targetColumn || !validTables.has(source.id) || !validTables.has(target.id)) {
      warnings.push(`Relationship “${relationship.name}” has an invalid or omitted endpoint and was omitted.`)
      continue
    }
    if (sourceColumn.dataType !== targetColumn.dataType) {
      warnings.push(`Relationship “${relationship.name}” has incompatible column types and was omitted.`)
      continue
    }
    if (sourceColumn.id === targetColumn.id) {
      warnings.push(`Relationship “${relationship.name}” makes a column reference itself, which constrains nothing (MySQL rejects it), and was omitted.`)
      continue
    }
    if (!referenceableAlone(target, targetColumn)) {
      warnings.push(`Relationship “${relationship.name}” references a non-unique target column (it must be unique by itself; one column of a composite primary key is not) and was omitted.`)
      continue
    }
    if (!keyable(sourceColumn, dialect) || !keyable(targetColumn, dialect)) {
      warnings.push(`Relationship “${relationship.name}” uses a non-indexable type in ${dialect} and was omitted.`)
      continue
    }
    if (relationship.cardinality === 'one-to-one' && !sourceColumn.unique && !sourceColumn.primaryKey) warnings.push(`Relationship “${relationship.name}” is labeled one-to-one, but its source column is not unique.`)
    const name = generatedIdentifier(relationship.name, dialect, usedObjectNames)
    foreignKeys.push(`ALTER TABLE ${q(tableSqlNames.get(source.id)!)} ADD CONSTRAINT ${q(name)} FOREIGN KEY (${q(columnSqlNames.get(sourceColumn.id)!)}) REFERENCES ${q(tableSqlNames.get(target.id)!)} (${q(columnSqlNames.get(targetColumn.id)!)});`)
  }

  const indexes: string[] = []
  for (const table of schema.tables.filter(candidate => validTables.has(candidate.id))) {
    for (const index of table.indexes) {
      const columns = index.columnIds.map(id => table.columns.find(column => column.id === id))
      if (!columns.length || columns.some(column => !column)) {
        warnings.push(`Index “${index.name}” references a missing column and was omitted.`)
        continue
      }
      if (columns.some(column => !keyable(column!, dialect))) {
        warnings.push(`Index “${index.name}” uses a non-indexable JSON${dialect === 'mysql' ? '/TEXT' : ''} column and was omitted.`)
        continue
      }
      const name = generatedIdentifier(index.name, dialect, usedObjectNames)
      indexes.push(`CREATE ${index.unique ? 'UNIQUE ' : ''}INDEX ${q(name)} ON ${q(tableSqlNames.get(table.id)!)} (${columns.map(column => q(columnSqlNames.get(column!.id)!)).join(', ')});`)
    }
  }

  const warningHeader = warnings.map(warning => `-- Warning: ${warning.replace(/\r?\n/g, ' ')}`).join('\n')
  const header = `-- SchemaGrid generated ${dialect === 'postgresql' ? 'PostgreSQL' : 'MySQL'} DDL\n-- Schema: ${schema.name}\n${warningHeader ? `${warningHeader}\n` : ''}`
  return { sql: `${header}\n${[...statements, ...foreignKeys, ...indexes].join('\n\n')}\n`, warnings }
}
