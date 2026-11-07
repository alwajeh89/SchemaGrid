#!/usr/bin/env node
// QA tier runner (cross-platform: npm scripts on Windows run in cmd, which cannot set env inline).
//   node scripts/qa.mjs smoke      fast unit smoke subset
//   node scripts/qa.mjs property   generated property/fuzz/metamorphic tiers (QA_SCALE=1)
//   node scripts/qa.mjs stress     the same tiers at QA_SCALE=3 (larger case counts)
//   node scripts/qa.mjs live       live PostgreSQL (PGlite) tier only
//   node scripts/qa.mjs coverage   unit + generated tiers with V8 coverage (QA_SCALE=0.25)
//   node scripts/qa.mjs mutation   targeted mutation run against the core engines
//   node scripts/qa.mjs report     aggregate qa-results into a JSON + HTML summary
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

const [tier = 'property', ...rest] = process.argv.slice(2)
const vitest = (args, env = {}) => spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', ...args, ...rest], { stdio: 'inherit', env: { ...process.env, ...env } }).status ?? 1
const fresh = () => { rmSync('qa-results/cases.jsonl', { force: true }); rmSync('qa-results/geometry-metrics.jsonl', { force: true }) }

switch (tier) {
  case 'smoke': process.exit(vitest(['src/tests/engines.test.ts', 'src/tests/qaRegressions.test.ts', 'src/tests/exportDiagram.test.ts', 'src/tests/erdEngine.test.ts']))
  case 'property': fresh(); process.exit(vitest(['-c', 'vitest.qa.config.ts'], { QA_SCALE: process.env.QA_SCALE ?? '1' }))
  case 'stress': fresh(); process.exit(vitest(['-c', 'vitest.qa.config.ts'], { QA_SCALE: process.env.QA_SCALE ?? '3' }))
  case 'live': process.exit(vitest(['-c', 'vitest.qa.config.ts', 'src/tests/qa/sqlLive.property.test.ts']))
  case 'coverage': fresh(); process.exit(vitest(['-c', 'vitest.coverage.config.ts', '--coverage'], { QA_SCALE: process.env.QA_SCALE ?? '0.25' }))
  case 'mutation': process.exit((await import('./qa-mutation.mjs')).run())
  case 'report': {
    if (!existsSync('qa-results/cases.jsonl')) { console.error('No QA results yet. Run: npm run test:property'); process.exit(1) }
    const rows = readFileSync('qa-results/cases.jsonl', 'utf8').trim().split('\n').map(line => JSON.parse(line))
    const latest = [...new Map(rows.map(row => [row.name, row])).values()]
    const families = {}
    for (const row of latest) { const family = families[row.family] ??= { properties: 0, executed: 0, passed: 0, failed: 0, ms: 0 }; family.properties++; family.executed += row.runs; family[row.passed ? 'passed' : 'failed'] += row.passed ? row.runs : 1; family.ms += row.ms }
    const total = Object.values(families).reduce((sum, family) => ({ properties: sum.properties + family.properties, executed: sum.executed + family.executed, failed: sum.failed + family.failed }), { properties: 0, executed: 0, failed: 0 })
    mkdirSync('qa-results', { recursive: true })
    writeFileSync('qa-results/summary.json', JSON.stringify({ generatedAt: new Date().toISOString(), total, families, properties: latest }, null, 2))
    console.table(families); console.log('TOTAL', total)
    process.exit(total.failed ? 1 : 0)
  }
  default: console.error(`Unknown tier "${tier}".`); process.exit(2)
}
