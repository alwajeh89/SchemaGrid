// @vitest-environment node
import fc from 'fast-check'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { inferSchema } from '../../features/schema-inference/infer'
import { generateSql } from '../../features/sql-generator/generate'
import { addColumn, addRelationship, deleteColumn, renameTable, updateColumn } from '../../features/schema-inspector/operations'
import type { DatabaseSchema } from '../../models/schema'
import { buildSchema, jsonDocument, recordCollection } from './generators'
import { asyncProperty, prng } from './harness'
import { expectedObjects } from './sqlOracle'

// Live execution against a real PostgreSQL engine (PGlite: PostgreSQL compiled to WebAssembly, in
// process, in memory). Each case runs in its own schema, which is dropped afterwards. MySQL has no
// comparable embedded engine here, so MySQL output is verified by grammar and structure only.
const FAMILY = 'SQL live PostgreSQL'
let db: PGlite
let counter = 0
beforeAll(async () => { db = await PGlite.create() }, 120_000)
afterAll(async () => { await db?.close() })

async function execute(schema: DatabaseSchema) {
  const name = `qa_${counter++}`, { sql } = generateSql(schema, 'postgresql'), expected = expectedObjects(schema, 'postgresql')
  await db.exec(`CREATE SCHEMA ${name}; SET search_path TO ${name};`)
  try {
    try { await db.exec(sql) } catch (error) { throw new Error(`PostgreSQL rejected generated DDL: ${(error as Error).message}\n${sql}`) }
    const count = async (query: string) => Number((await db.query<{ count: number }>(query, [name])).rows[0].count)
    expect(await count(`select count(*)::int as count from information_schema.tables where table_schema = $1`)).toBe(expected.tables.size)
    expect(await count(`select count(*)::int as count from information_schema.table_constraints where table_schema = $1 and constraint_type = 'FOREIGN KEY'`)).toBe(expected.relationships.length)
    const tables = schema.tables.filter(table => expected.tables.has(table.id))
    const primaryKeys = tables.filter(table => table.columns.some(column => column.primaryKey) && table.columns.filter(column => column.primaryKey).every(column => column.dataType !== 'json')).length
    expect(await count(`select count(*)::int as count from information_schema.table_constraints where table_schema = $1 and constraint_type = 'PRIMARY KEY'`)).toBe(primaryKeys)
    expect(await count(`select count(*)::int as count from information_schema.columns where table_schema = $1`)).toBe(tables.reduce((sum, table) => sum + table.columns.length, 0))
    expect(await count(`select count(*)::int as count from information_schema.columns where table_schema = $1 and is_nullable = 'NO'`)).toBe(tables.reduce((sum, table) => sum + table.columns.filter(column => !column.nullable || column.primaryKey && column.dataType !== 'json').length, 0))
  } finally { await db.exec(`SET search_path TO public; DROP SCHEMA ${name} CASCADE;`) }
}

describe('SQL generation — live PostgreSQL (PGlite)', () => {
  it('QA-003: PostgreSQL rejects a foreign key to one column of a composite key, so it is never emitted', async () => {
    // The exact shape the generator emitted before the fix.
    await db.exec('CREATE SCHEMA qa_composite; SET search_path TO qa_composite; CREATE TABLE "parent" ("id" BIGINT NOT NULL, "col_1" BIGINT NOT NULL, CONSTRAINT "pk_parent" PRIMARY KEY ("id", "col_1")); CREATE TABLE "child" ("id" BIGINT NOT NULL, CONSTRAINT "pk_child" PRIMARY KEY ("id"));')
    await expect(db.exec('ALTER TABLE "child" ADD CONSTRAINT "fk" FOREIGN KEY ("id") REFERENCES "parent" ("id");')).rejects.toThrow(/no unique constraint/)
    await db.exec('SET search_path TO public; DROP SCHEMA qa_composite CASCADE;')
    const schema = buildSchema(-23, { invalidRelationships: true, defaults: true })
    expect(generateSql(schema, 'postgresql').warnings.join('\n')).toMatch(/composite primary key/)
    await execute(schema)
  })

  it('executes generated DDL for arbitrary editor schemas and matches the catalog', () => asyncProperty(FAMILY, 'live pg editor schemas', fc.integer(), seed => execute(buildSchema(seed, { invalidRelationships: true, defaults: true })), 350))

  it('executes generated DDL for inferred schemas', () => asyncProperty(FAMILY, 'live pg inferred schemas', fc.oneof(jsonDocument, recordCollection), input => execute(inferSchema(input)), 250))

  it('executes generated DDL after random inspector edits', () => asyncProperty(FAMILY, 'live pg edited schemas', fc.integer(), async seed => {
    const random = prng(seed); let schema = buildSchema(seed, { maxTables: 5 })
    for (let step = 0; step < 6; step++) {
      const table = random.pick(schema.tables)
      try {
        switch (random.int(0, 4)) {
          case 0: schema = addColumn(schema, table.id, { name: random.pick(['ref_id', 'note', 'select', 'Order Date']), dataType: random.pick(['bigint', 'string', 'integer', 'datetime'] as const), nullable: random.chance(.5) }); break
          case 1: schema = renameTable(schema, table.id, random.pick(['customers', 'user', 'line items', 'Groups'])); break
          case 2: { const column = random.pick(table.columns); schema = updateColumn(schema, table.id, column.id, { primaryKey: !column.primaryKey, unique: random.chance(.3) }); break }
          case 3: if (table.columns.length > 1) schema = deleteColumn(schema, table.id, random.pick(table.columns).id); break
          case 4: { const target = random.pick(schema.tables), key = target.columns.find(column => column.primaryKey); const source = random.pick(schema.tables.filter(item => item.id !== target.id).concat(target)); const column = source.columns.find(item => key && item.dataType === key.dataType && item.id !== key.id); if (key && column) schema = addRelationship(schema, source.id, column.id, target.id, key.id); break }
        }
      } catch { /* rejected edits leave the schema unchanged; covered by the editing suite */ }
    }
    await execute(schema)
  }, 200))
})
