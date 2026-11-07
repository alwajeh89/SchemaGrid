// @vitest-environment node
import fc from 'fast-check'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { inferSchema } from '../../features/schema-inference/infer'
import { generateSql, quoteIdentifier } from '../../features/sql-generator/generate'
import { addColumn, addRelationship, deleteColumn, renameTable, updateColumn } from '../../features/schema-inspector/operations'
import type { DatabaseSchema } from '../../models/schema'
import { buildSchema, jsonDocument, recordCollection } from './generators'
import { asyncProperty, prng } from './harness'
import { expectedObjects, statements } from './sqlOracle'

// Live execution against a real MySQL server in an isolated, disposable container (never a user
// database). Gated: set SCHEMAGRID_MYSQL_CONTAINER to a test container's name, e.g.
//   docker run -d --name schemagrid-qa-mysql --memory 1g -e MYSQL_ROOT_PASSWORD=audit mysql:8.4
// Each case creates its own database, compares information_schema with the expected model, and
// drops the database. Without the variable these tests are reported as skipped, never as passed.
const container = process.env.SCHEMAGRID_MYSQL_CONTAINER
const { execFileSync } = createRequire(import.meta.url)('node:child_process') as { execFileSync(file: string, args: string[], options: { input: string; encoding: 'utf8'; stdio?: unknown }): string }
const FAMILY = 'SQL live MySQL'
let counter = 0
const RUN = Date.now().toString(36)
const mysql = (input: string) => execFileSync('docker', ['exec', '-i', container!, 'mysql', '--user=root', '--password=audit', '--batch', '--skip-column-names', '--default-character-set=utf8mb4'], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
const failure = (error: unknown) => String((error as { stderr?: string }).stderr ?? (error as Error).message).replace(/mysql: \[Warning\][^\n]*\n?/g, '').trim()

function execute(schema: DatabaseSchema) {
  const database = `qa_${RUN}_${counter++}`, { sql } = generateSql(schema, 'mysql'), expected = expectedObjects(schema, 'mysql')
  const tables = schema.tables.filter(table => expected.tables.has(table.id))
  const keyable = (type: string) => type !== 'json' && type !== 'text'
  const metadata = (name: string, query: string) => `SELECT '${name}', (${query.replaceAll('$db', `'${database}'`)});`
  let output: string
  try {
    output = mysql([`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4; USE \`${database}\`;`, sql,
      metadata('tables', 'SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = $db'),
      metadata('fks', 'SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = $db'),
      metadata('pks', "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = $db AND CONSTRAINT_TYPE = 'PRIMARY KEY'"),
      metadata('columns', 'SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = $db'),
      metadata('notnull', "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = $db AND IS_NULLABLE = 'NO'"),
      metadata('expression_defaults', "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = $db AND DATA_TYPE IN ('text', 'json') AND COLUMN_DEFAULT IS NOT NULL"),
      `SELECT 'index', INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${database}' GROUP BY TABLE_NAME, INDEX_NAME;`,
      `DROP DATABASE \`${database}\`;`].join('\n'))
  } catch (error) {
    try { mysql(`DROP DATABASE IF EXISTS \`${database}\`;`) } catch { /* best effort */ }
    throw new Error(`MySQL rejected generated DDL: ${failure(error)}\n${sql}`)
  }
  const rows = output.trim().split('\n').map(line => line.split('\t'))
  const value = (name: string) => Number(rows.find(row => row[0] === name)?.[1])
  expect(value('tables')).toBe(expected.tables.size)
  expect(value('fks')).toBe(expected.relationships.length)
  expect(value('pks')).toBe(tables.filter(table => table.columns.some(column => column.primaryKey) && table.columns.filter(column => column.primaryKey).every(column => keyable(column.dataType))).length)
  expect(value('columns')).toBe(tables.reduce((sum, table) => sum + table.columns.length, 0))
  expect(value('notnull')).toBe(tables.reduce((sum, table) => sum + table.columns.filter(column => !column.nullable).length, 0))
  expect(value('expression_defaults')).toBe(tables.reduce((sum, table) => sum + table.columns.filter(column => !column.primaryKey && (column.dataType === 'text' || column.dataType === 'json') && column.defaultValue?.trim() && !/;|--|\/\*/.test(column.defaultValue)).length, 0))
  // Every explicitly emitted index exists under its emitted name.
  const indexes = new Set(rows.filter(row => row[0] === 'index').map(row => row[1]))
  for (const statement of statements(sql).filter(part => /^CREATE (UNIQUE )?INDEX/.test(part))) expect(indexes.has(statement.match(/INDEX `((?:[^`]|``)*)`/)![1].replaceAll('``', '`'))).toBe(true)
}

describe.runIf(Boolean(container))('SQL generation — live MySQL', () => {
  it('QA-003 and QA-004 shapes: MySQL rejects what the generator no longer emits, and accepts what it emits', () => {
    // Exactly the DDL shapes the generator produced before the fixes.
    expect(() => mysql('CREATE DATABASE qa_shapes; USE qa_shapes; CREATE TABLE `parent` (`id` BIGINT NOT NULL, `col_1` BIGINT NOT NULL, CONSTRAINT `pk` PRIMARY KEY (`id`, `col_1`)); CREATE TABLE `child` (`id` BIGINT NOT NULL, CONSTRAINT `pk_child` PRIMARY KEY (`id`)); ALTER TABLE `child` ADD CONSTRAINT `fk` FOREIGN KEY (`id`) REFERENCES `parent` (`id`);')).toThrow()
    expect(() => mysql('USE qa_shapes; CREATE TABLE `notes` (`id` BIGINT NOT NULL, `body` TEXT DEFAULT \'\', PRIMARY KEY (`id`));')).toThrow()
    expect(() => mysql("USE qa_shapes; CREATE TABLE `notes2` (`id` BIGINT NOT NULL, `body` TEXT DEFAULT (''), `meta` JSON DEFAULT ('{}'), PRIMARY KEY (`id`));")).not.toThrow()
    mysql('DROP DATABASE qa_shapes;')
    const schema = buildSchema(-23, { invalidRelationships: true, defaults: true })
    expect(generateSql(schema, 'mysql').warnings.join('\n')).toMatch(/composite primary key/)
    execute(schema)
  })

  it('quotes reserved and awkward identifiers so MySQL accepts them exactly', () => {
    const schema = buildSchema(7, { maxTables: 1 })
    const names = ['select', 'order', 'group', 'key', 'quote"name', 'tick`name', "o'brien", 'naïve café', 'Order Lines']
    schema.tables = names.map((name, index) => ({ ...structuredClone(schema.tables[0]), id: `t${index}`, name, columns: schema.tables[0].columns.map(column => ({ ...column, id: `t${index}_${column.id}` })) }))
    schema.relationships = []; schema.tables.forEach(table => { table.indexes = [] })
    const output = mysql([`CREATE DATABASE qa_names; USE qa_names;`, generateSql(schema, 'mysql').sql, "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'qa_names';", 'DROP DATABASE qa_names;'].join('\n'))
    expect(output.trim().split('\n').sort()).toEqual(names.map(name => name).sort())
    for (const name of names) expect(quoteIdentifier(name, 'mysql').slice(1, -1).replaceAll('``', '`')).toBe(name)
  })

  it('executes generated DDL for arbitrary editor schemas, including cycles, composite keys and defaults', () => asyncProperty(FAMILY, 'live mysql editor schemas', fc.integer(), async seed => execute(buildSchema(seed, { invalidRelationships: true, defaults: true })), 150))

  it('executes generated DDL for inferred schemas', () => asyncProperty(FAMILY, 'live mysql inferred schemas', fc.oneof(jsonDocument, recordCollection), async input => execute(inferSchema(input)), 100))

  it('executes generated DDL after random inspector edits', () => asyncProperty(FAMILY, 'live mysql edited schemas', fc.integer(), async seed => {
    const random = prng(seed); let schema = buildSchema(seed, { maxTables: 5 })
    for (let step = 0; step < 6; step++) {
      const table = random.pick(schema.tables)
      try {
        switch (random.int(0, 4)) {
          case 0: { const dataType = random.pick(['bigint', 'string', 'integer', 'datetime', 'text', 'json'] as const), defaults: Record<string, string> = { text: "''", json: "'{}'", string: "'pending'", integer: '0' }; schema = addColumn(schema, table.id, { name: random.pick(['ref_id', 'note', 'select', 'Order Date']), dataType, nullable: random.chance(.5), defaultValue: random.chance(.5) ? defaults[dataType] : undefined }); break }
          case 1: schema = renameTable(schema, table.id, random.pick(['customers', 'user', 'line items', 'Groups'])); break
          case 2: { const column = random.pick(table.columns); schema = updateColumn(schema, table.id, column.id, { primaryKey: !column.primaryKey, unique: random.chance(.3) }); break }
          case 3: if (table.columns.length > 1) schema = deleteColumn(schema, table.id, random.pick(table.columns).id); break
          case 4: { const target = random.pick(schema.tables), key = target.columns.find(column => column.primaryKey); const source = random.pick(schema.tables); const column = source.columns.find(item => key && item.dataType === key.dataType && item.id !== key.id); if (key && column) schema = addRelationship(schema, source.id, column.id, target.id, key.id); break }
        }
      } catch { /* rejected edits leave the schema unchanged; covered by the editing suite */ }
    }
    execute(schema)
  }, 80))
})
