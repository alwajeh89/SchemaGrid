// @vitest-environment node
import fc from 'fast-check'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { generateSql, quoteIdentifier, type Dialect } from '../../features/sql-generator/generate'
import type { Column } from '../../models/schema'
import { expectedObjects, statements } from './sqlOracle'
import { buildSchema } from './generators'
import { property } from './harness'

const FAMILY = 'SQL generation'
const { Parser } = createRequire(import.meta.url)('node-sql-parser') as { Parser: new () => { astify(sql: string, options: { database: string }): unknown } }
const parser = new Parser()
const DIALECTS: Dialect[] = ['postgresql', 'mysql']
const LIMIT: Record<Dialect, number> = { postgresql: 63, mysql: 64 }
const bytes = (text: string) => new TextEncoder().encode(text).length
const TYPE: Record<Dialect, Record<Column['dataType'], string>> = {
  postgresql: { string: 'VARCHAR(255)', text: 'TEXT', integer: 'INTEGER', bigint: 'BIGINT', decimal: 'NUMERIC(18, 4)', boolean: 'BOOLEAN', date: 'DATE', datetime: 'TIMESTAMPTZ', json: 'JSONB' },
  mysql: { string: 'VARCHAR(255)', text: 'TEXT', integer: 'INT', bigint: 'BIGINT', decimal: 'DECIMAL(18, 4)', boolean: 'BOOLEAN', date: 'DATE', datetime: 'DATETIME', json: 'JSON' },
}
describe('SQL generation — generated', () => {
  it('quotes every identifier reversibly in both dialects', () => property(FAMILY, 'sql identifier quoting round-trip', fc.string({ maxLength: 40, unit: 'grapheme' }), name => {
    for (const dialect of DIALECTS) {
      const delimiter = dialect === 'postgresql' ? '"' : '`', quoted = quoteIdentifier(name, dialect)
      expect(quoted.startsWith(delimiter) && quoted.endsWith(delimiter)).toBe(true)
      const inner = quoted.slice(1, -1)
      expect(inner.replaceAll(delimiter + delimiter, '')).not.toContain(delimiter)
      expect(inner.replaceAll(delimiter + delimiter, delimiter)).toBe(name)
    }
  }, 500))

  it('emits exactly the tables, keys and foreign keys the documented rules allow, in dependency-safe order', () => property(FAMILY, 'sql structural oracle', fc.integer(), seed => {
    const schema = buildSchema(seed, { invalidRelationships: true, defaults: true })
    for (const dialect of DIALECTS) {
      const { sql, warnings } = generateSql(schema, dialect), parts = statements(sql)
      const expected = expectedObjects(schema, dialect)
      const creates = parts.filter(part => part.startsWith('CREATE TABLE')), alters = parts.filter(part => part.startsWith('ALTER TABLE')), indexes = parts.filter(part => /^CREATE (UNIQUE )?INDEX/.test(part))
      expect(creates).toHaveLength(expected.tables.size)
      expect(alters, `${dialect} foreign keys`).toHaveLength(expected.relationships.length)
      expect(parts).toHaveLength(creates.length + alters.length + indexes.length)
      // All tables exist before any constraint or index refers to them (cycles stay valid).
      const lastCreate = parts.map(part => part.startsWith('CREATE TABLE')).lastIndexOf(true), firstOther = parts.findIndex(part => !part.startsWith('CREATE TABLE'))
      if (firstOther >= 0) expect(lastCreate).toBeLessThan(firstOther)
      for (const table of schema.tables.filter(item => expected.tables.has(item.id))) {
        const create = creates.find(part => part.includes(`(\n  ${quoteIdentifier(table.columns[0].name.length && bytes(table.columns[0].name) <= LIMIT[dialect] ? table.columns[0].name : '', dialect).slice(0, 1)}`) && part.split('\n').length === table.columns.length + 2 + Number(table.columns.some(column => column.primaryKey) && table.columns.filter(column => column.primaryKey).every(column => column.dataType !== 'json' && !(dialect === 'mysql' && column.dataType === 'text'))))
        expect(create, `CREATE TABLE for ${table.name}`).toBeDefined()
      }
      for (const table of schema.tables.filter(item => expected.tables.has(item.id))) for (const column of table.columns) {
        if (bytes(column.name) > LIMIT[dialect]) continue
        const line = sql.split('\n').find(text => text.startsWith(`  ${quoteIdentifier(column.name, dialect)} ${TYPE[dialect][column.dataType]}`))
        expect(line, `${dialect} column ${table.name}.${column.name}`).toBeDefined()
      }
      // Every omission is explained; nothing undefined leaks into SQL.
      const omittedRelationships = schema.relationships.length - expected.relationships.length
      expect(warnings.filter(warning => /^Relationship “/.test(warning) && /omitted/.test(warning))).toHaveLength(omittedRelationships)
      expect(sql).not.toMatch(/undefined|NaN|\[object Object\]/)
    }
  }, 500))

  it('keeps generated identifiers within dialect limits, unique and deterministic', () => property(FAMILY, 'sql identifier limits', fc.tuple(fc.integer(), fc.array(fc.string({ minLength: 50, maxLength: 140, unit: fc.constantFrom('a', 'b', 'é', '字', '_', '😀') }), { minLength: 1, maxLength: 6 })), ([seed, names]) => {
    const schema = buildSchema(seed, { maxTables: 6 })
    schema.tables.forEach((table, index) => { if (names[index] !== undefined) table.name = `${names[index]}_${index}`; table.columns.forEach((column, position) => { if (position && names[(index + position) % names.length]) column.name = `${names[(index + position) % names.length]}_${position}` }) })
    for (const dialect of DIALECTS) {
      const first = generateSql(schema, dialect)
      expect(generateSql(schema, dialect)).toEqual(first)
      // Comment lines (warnings) quote names in prose; only statements carry identifiers.
      const body = statements(first.sql).join('\n')
      const quoted = [...body.matchAll(dialect === 'postgresql' ? /"((?:[^"]|"")*)"/g : /`((?:[^`]|``)*)`/g)].map(match => match[1].replaceAll(dialect === 'postgresql' ? '""' : '``', dialect === 'postgresql' ? '"' : '`'))
      for (const identifier of quoted) expect(bytes(identifier), identifier).toBeLessThanOrEqual(LIMIT[dialect])
      const tableNames = statements(first.sql).filter(part => part.startsWith('CREATE TABLE')).map(part => part.split('\n')[0].toLowerCase())
      expect(new Set(tableNames).size).toBe(tableNames.length)
      const constraintNames = [...body.matchAll(/(?:CONSTRAINT|INDEX) ("(?:[^"]|"")*"|`(?:[^`]|``)*`)/g)].map(match => match[1].toLowerCase())
      expect(new Set(constraintNames).size).toBe(constraintNames.length)
    }
  }, 400))

  it('never emits a default containing a statement delimiter or comment', () => property(FAMILY, 'sql default sanitization', fc.tuple(fc.integer(), fc.string({ maxLength: 24 })), ([seed, expression]) => {
    const schema = buildSchema(seed, { maxTables: 3 })
    for (const table of schema.tables) for (const column of table.columns) if (!column.primaryKey) column.defaultValue = expression
    for (const dialect of DIALECTS) for (const line of generateSql(schema, dialect).sql.split('\n').filter(text => !text.startsWith('--') && text.includes(' DEFAULT '))) {
      const value = line.slice(line.indexOf(' DEFAULT ') + 9)
      expect(value).not.toMatch(/;|--|\/\*/)
    }
  }, 300))

  it('emits MySQL TEXT/JSON defaults only as expression defaults', () => property(FAMILY, 'sql mysql text defaults are expressions', fc.integer(), seed => {
    const schema = buildSchema(seed, { maxTables: 4 })
    for (const table of schema.tables) for (const column of table.columns) if (!column.primaryKey) column.defaultValue = column.dataType === 'json' ? "'{}'" : "''"
    for (const line of generateSql(schema, 'mysql').sql.split('\n').filter(text => / (TEXT|JSON)( NOT NULL)?( UNIQUE)? DEFAULT /.test(text))) expect(line).toMatch(/ DEFAULT \(.*\),?$/)
  }, 200))

  it('produces MySQL DDL that a MySQL grammar parses statement by statement', () => property(FAMILY, 'sql mysql parses', fc.integer(), seed => {
    const schema = buildSchema(seed, { invalidRelationships: true, defaults: true })
    for (const statement of statements(generateSql(schema, 'mysql').sql)) expect(() => parser.astify(statement, { database: 'MySQL' }), statement).not.toThrow()
  }, 400))

  it('produces PostgreSQL DDL that a PostgreSQL grammar parses (identifiers without embedded quotes)', () => property(FAMILY, 'sql postgresql parses', fc.integer(), seed => {
    const schema = buildSchema(seed, { invalidRelationships: true, awkwardNames: false })
    for (const statement of statements(generateSql(schema, 'postgresql').sql)) expect(() => parser.astify(statement, { database: 'PostgresQL' }), statement).not.toThrow()
  }, 300))

  it('is deterministic and never mutates the schema', () => property(FAMILY, 'sql deterministic and pure', fc.integer(), seed => {
    const schema = buildSchema(seed, { invalidRelationships: true }), before = structuredClone(schema)
    for (const dialect of DIALECTS) expect(generateSql(schema, dialect)).toEqual(generateSql(structuredClone(schema), dialect))
    expect(schema).toEqual(before)
  }, 300))
})
