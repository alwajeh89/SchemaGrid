import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { inferSchema } from '../src/features/schema-inference/infer'
import { generateSql } from '../src/features/sql-generator/generate'

const postgresContainer = process.env.SCHEMAGRID_POSTGRES_CONTAINER
const mysqlContainer = process.env.SCHEMAGRID_MYSQL_CONTAINER

function representativeSchema() {
  const schema = inferSchema({
    user: [{ id: 1, displayName: 'Ada', active: true, createdAt: '2026-01-01T10:00:00Z', tags: ['admin', 'owner'] }],
    order: [{ id: 10, userId: 1, total: 19.95, note: null }],
  }, 'runtime_validation')
  for (const relationship of schema.relationships) relationship.provenance.confirmed = true
  return schema
}

describe('live database DDL validation', () => {
  it.runIf(Boolean(postgresContainer))('executes generated PostgreSQL DDL with errors treated as fatal', () => {
    const result = generateSql(representativeSchema(), 'postgresql')
    expect(result.warnings.filter(warning => /omitted|invalid/i.test(warning))).toEqual([])
    const output = execFileSync('docker', ['exec', '-i', postgresContainer!, 'psql', '--set', 'ON_ERROR_STOP=1', '--username', 'postgres', '--dbname', 'postgres'], { input: result.sql, encoding: 'utf8' })
    expect(output).toContain('CREATE TABLE')
  })

  it.runIf(Boolean(mysqlContainer))('executes generated MySQL DDL with errors treated as fatal', () => {
    const result = generateSql(representativeSchema(), 'mysql')
    expect(result.warnings.filter(warning => /omitted|invalid/i.test(warning))).toEqual([])
    const output = execFileSync('docker', ['exec', '-i', mysqlContainer!, 'mysql', '--user=root', '--password=audit', '--database=schemagrid', '--show-warnings'], { input: result.sql, encoding: 'utf8' })
    expect(output).not.toMatch(/ERROR/i)
  })
})
