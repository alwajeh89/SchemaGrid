// Targeted mutation testing for the core engines. Each mutation is a deliberate behavioral defect;
// a mutation is "killed" when the relevant tests fail. The source file is always restored, even on
// error. Run only when no dev server or browser tests depend on these files.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const infer = 'src/features/schema-inference/infer.ts', sql = 'src/features/sql-generator/generate.ts', ops = 'src/features/schema-inspector/operations.ts'
const analyze = 'src/features/analyzer/analyze.ts', compare = 'src/features/compare/compare.ts', persist = 'src/features/project-manager/persistence.ts'
const routing = 'src/features/erd-editor/routing.ts', layout = 'src/features/erd-editor/layout.ts', notation = 'src/features/erd-editor/relationshipNotation.ts', model = 'src/models/schema.ts'
const geometry = 'src/features/erd-editor/geometry.ts'
const qa = name => `src/tests/qa/${name}.property.test.ts`
const MUTATIONS = [
  ['M01 nullable always false', infer, "nullable: !isPk && values.some(value => value === null || value === undefined)", 'nullable: false', [qa('inference')]],
  ['M02 date regex unanchored', infer, "/^\\d{4}-\\d{2}-\\d{2}$/.test(v)", "/^\\d{4}-\\d{2}-\\d{2}/.test(v)", [qa('inference')]],
  ['M03 int32 boundary off by one', infer, 'v > 2147483647 || v < -2147483648', 'v > 2147483648 || v < -2147483648', [qa('inference')]],
  ['M04 key uniqueness ignored', infer, 'new Set(values.map(String)).size === values.length', 'true', [qa('inference'), qa('analysis')]],
  ['M05 null-only fields dropped (QA-001 reverted)', infer, "kinds.has('scalar') || kinds.size !== 1", "kinds.has('scalar') || kinds.size > 1", [qa('inference')]],
  ['M06 NOT NULL inverted', sql, "if (!column.nullable) parts.push('NOT NULL')", "if (column.nullable) parts.push('NOT NULL')", [qa('sqlLive'), qa('sql')]],
  ['M07 PostgreSQL quote escape broken', sql, "name.replace(/\"/g, '\"\"')", "name.replace(/\"/g, '\"')", [qa('sql')]],
  ['M08 FK type check removed', sql, 'if (sourceColumn.dataType !== targetColumn.dataType) {', 'if (false) {', [qa('sql'), qa('sqlLive')]],
  ['M09 PostgreSQL identifier limit 64', sql, "dialect === 'postgresql' ? 63 : 64", "dialect === 'postgresql' ? 64 : 64", [qa('sql')]],
  ['M10 JSON keys considered indexable', sql, "const keyable = (column: Column, dialect: Dialect) => column.dataType !== 'json' &&", 'const keyable = (column: Column, dialect: Dialect) => true ||', [qa('sql'), qa('sqlLive')]],
  ['M11 composite-key reference allowed (QA-003 reverted)', model, 'column.primaryKey ? table.columns.filter(item => item.primaryKey).length === 1 : column.unique', 'column.primaryKey || column.unique', [qa('sqlLive'), qa('sql'), qa('editing')]],
  ['M12 deleteColumn keeps stale relationships', ops, 'next.relationships = next.relationships.filter(r => r.sourceColumnId !== columnId && r.targetColumnId !== columnId); return touch(next) }', 'return touch(next) }', [qa('editing')]],
  ['M13 table names case-sensitive', ops, 't.name.toLowerCase() === n.toLowerCase()', 't.name === n', [qa('editing')]],
  ['M14 PK may stay nullable', ops, 'if (column.primaryKey) { column.nullable = false; column.unique = true }', '', [qa('editing')]],
  ['M15 missing primary key undetected', analyze, '!table.columns.some(c => c.primaryKey)', 'false', [qa('analysis')]],
  ['M16 FK type mismatch undetected', analyze, 'if (sourceColumn.dataType !== targetColumn.dataType) issues.push', 'if (false) issues.push', [qa('analysis')]],
  ['M17 renames reported as nothing', compare, "if (old.name !== table.name) changes.push({ id: `table-n-", "if (false) changes.push({ id: `table-n-", [qa('analysis')]],
  ['M18 duplicate column names accepted on import', persist, "if (names.has(column.name.toLowerCase())) throw new Error(`Invalid SchemaGrid project: duplicate column", "if (false) throw new Error(`Invalid SchemaGrid project: duplicate column", [qa('persistence')]],
  ['M19 fan pitch without symbol clearance', routing, '...entries.map(item => item.height + settings.markerClearance))', '...entries.map(item => item.height))', [qa('geometry'), 'src/tests/highDegree.test.ts']],
  ['M20 routes may cross table bodies', routing, '    if (routeIntersectsObstacles(points, input.obstacles, 0)) continue\n', '\n', [qa('geometry')]],
  ['M21 no corridor reservation for hubs', layout, 'if (busiest < 4 && total < 8) continue', 'continue', [qa('geometry'), 'src/tests/erdEngine.test.ts']],
  ['M22 dependent minimum inferred from FK', notation, "const source: EndpointNotation = { maximum: !confirmedMany && (uniqueFk || (relationship.cardinality === 'one-to-one' && relationship.provenance.confirmed)) ? 'one' : 'many', minimum: 'unknown' }", "const source: EndpointNotation = { maximum: !confirmedMany && (uniqueFk || (relationship.cardinality === 'one-to-one' && relationship.provenance.confirmed)) ? 'one' : 'many', minimum: sourceColumn?.nullable ? 'zero' : 'one' }", [qa('geometry')]],
  ['M23 self-referencing column emitted (QA-009 reverted)', sql, 'if (sourceColumn.id === targetColumn.id) {', 'if (false) {', [qa('sql'), qa('sqlLive')]],
  ['M24 padded arrangement kept even when worse', geometry, 'if (quality(padded) < quality(result)) result = padded', 'result = padded', [qa('geometry'), 'src/tests/erdEngine.test.ts']],
]
// Why a run failed: the first failing test or error line, so a crash is not mistaken for a kill.
const execute = (args, env = {}) => {
  const result = spawnSync(process.execPath, args, { env: { ...process.env, ...env }, encoding: 'utf8' })
  const output = `${result.stdout}\n${result.stderr}`.replace(/\x1b\[[0-9;]*m/g, '')
  return { status: result.status, failure: result.status === 0 ? undefined : (output.match(/(FAIL\s.*|AssertionError.*|Error: .*)/)?.[1] ?? `exit ${result.status ?? result.signal}`).trim().slice(0, 240) }
}

export function run() {
  const results = [], only = process.env.QA_MUTATIONS?.split(',')
  for (const [name, file, from, to, tests] of MUTATIONS.filter(([name]) => !only || only.some(id => name.startsWith(id)))) {
    const original = readFileSync(file, 'utf8')
    if (!original.includes(from)) { results.push({ name, file, status: 'not-applied', reason: 'pattern not found' }); console.log(`? ${name}: pattern not found`); continue }
    writeFileSync(file, original.replace(from, to))
    try {
      const qaTests = tests.filter(test => test.startsWith('src/tests/qa/')), unitTests = tests.filter(test => !test.startsWith('src/tests/qa/'))
      const started = Date.now()
      const runs = []
      if (qaTests.length) runs.push(execute(['node_modules/vitest/vitest.mjs', 'run', '-c', 'vitest.qa.config.ts', '--bail', '1', ...qaTests], { QA_SCALE: process.env.QA_SCALE ?? '0.3' }))
      if (unitTests.length) runs.push(execute(['node_modules/vitest/vitest.mjs', 'run', '--bail', '1', ...unitTests]))
      runs.push(execute(['node_modules/vitest/vitest.mjs', 'run', 'src/tests/qaRegressions.test.ts']))
      const killedBy = runs.find(item => item.status !== 0)?.failure
      results.push({ name, file, status: killedBy ? 'killed' : 'survived', ms: Date.now() - started, ...(killedBy ? { killedBy } : {}) })
      console.log(`${killedBy ? 'killed  ' : 'SURVIVED'} ${name} (${Math.round((Date.now() - started) / 1000)} s)${killedBy ? ` — ${killedBy}` : ''}`)
    } finally { writeFileSync(file, original) }
  }
  const applied = results.filter(result => result.status !== 'not-applied'), killed = applied.filter(result => result.status === 'killed').length
  mkdirSync('qa-results', { recursive: true })
  writeFileSync('qa-results/mutation.json', JSON.stringify({ recordedAt: new Date().toISOString(), applied: applied.length, killed, score: applied.length ? +(killed / applied.length).toFixed(3) : null, results }, null, 2))
  console.log(`Mutation score: ${killed}/${applied.length}`)
  return 0
}
