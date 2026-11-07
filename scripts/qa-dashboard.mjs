// Builds docs/qa/dashboard.html from recorded QA artifacts. Development artifact only: it is not part
// of the application bundle. Every number comes from a results file; missing files are shown as such.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const read = path => existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined
// Prefer fresh qa-results, fall back to the archived copies in docs/qa.
const either = (fresh, archived) => read(fresh) ?? read(archived)
const summary = either('qa-results/summary.json', 'docs/qa/property-summary.json'), mutation = either('qa-results/mutation.json', 'docs/qa/mutation.json'), coverage = either('qa-results/coverage/coverage-summary.json', 'docs/qa/coverage-summary.json')
const accessibility = read('docs/qa/accessibility.json'), browser = read('docs/qa/browser-results.json'), benchmark = read('docs/benchmarks/qa-after.json')
const escape = value => String(value ?? '').replace(/[&<>"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character])
const table = (headers, rows) => `<table><thead><tr>${headers.map(header => `<th>${escape(header)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${escape(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
const missing = name => `<p class="missing">No ${escape(name)} results recorded yet.</p>`

const families = summary ? table(['Family', 'Property tests', 'Executed cases', 'Failed', 'Time (s)'], Object.entries(summary.families).map(([name, family]) => [name, family.properties, family.executed.toLocaleString('en-US'), family.failed, (family.ms / 1000).toFixed(1)])) : missing('property-test')
const total = summary ? `<div class="stat"><b>${summary.total.executed.toLocaleString('en-US')}</b><span>generated cases executed</span></div><div class="stat"><b>${summary.total.properties}</b><span>property tests</span></div><div class="stat ${summary.total.failed ? 'bad' : ''}"><b>${summary.total.failed}</b><span>failing properties</span></div>` : ''
const mutationTable = mutation ? `<p>Score: <b>${mutation.killed}/${mutation.applied}</b> mutations killed.</p>${table(['Mutation', 'File', 'Result'], mutation.results.map(result => [result.name, result.file, result.status]))}` : missing('mutation')
const coverageTable = coverage ? table(['Metric', 'Covered', 'Total', '%'], ['statements', 'branches', 'functions', 'lines'].map(key => [key, coverage.total[key].covered, coverage.total[key].total, coverage.total[key].pct])) : missing('coverage')
const a11y = accessibility ? table(['Theme', 'View', 'Violations (rule · impact · nodes)'], accessibility.results.map(result => [result.theme, result.view, result.violations.map(item => `${item.id} · ${item.impact} · ${item.count}`).join('; ') || 'none'])) : missing('accessibility')
const browserTable = browser ? table(['Run', 'Passed', 'Failed', 'Flaky', 'Duration'], browser.runs.map(run => [run.name, run.passed, run.failed, run.flaky ?? 0, run.duration])) : missing('browser')
const medians = read('docs/benchmarks/fully-visible-medians.json'), release = read('docs/benchmarks/release-medians.json')
const bench = release ? table(['Tables', 'Metric', 'Earlier median (ms)', 'Release median (ms)'], Object.entries(release.rows).flatMap(([tables, metrics]) => Object.entries(metrics).filter(([, value]) => value?.median !== undefined).map(([name, value]) => [tables, name, value.previousMedian ?? '–', value.median]))) : medians ? table(['Tables', 'Metric', 'Before (median ms)', 'After (median ms)'], Object.entries(medians.rows).flatMap(([tables, metrics]) => Object.entries(metrics).map(([name, value]) => [tables, name, value.beforeMedian, value.afterMedian]))) : benchmark ? table(['Tables', 'Initial render', 'Auto Layout', 'Routing', 'SVG', 'PNG'], benchmark.rows.map(row => [row.tables, row.initialRenderMs, row.automaticLayoutMs, row.routingMs, row.exports?.svg?.ms, row.exports?.png?.ms])) : missing('benchmark')

mkdirSync('docs/qa', { recursive: true })
writeFileSync('docs/qa/dashboard.html', `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>SchemaGrid QA</title><style>
:root{--bg:#f7f7f5;--fg:#1d1f22;--muted:#5d636b;--line:#d9dcd8;--card:#fff;--bad:#b42318}
@media (prefers-color-scheme:dark){:root{--bg:#15171a;--fg:#e7e9ec;--muted:#9aa1aa;--line:#2b2f35;--card:#1d2024;--bad:#f97066}}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,sans-serif}main{max-width:1100px;margin:0 auto;padding:24px 16px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px}.muted,.missing{color:var(--muted)}.stats{display:flex;flex-wrap:wrap;gap:12px;margin:16px 0}
.stat{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px 16px;min-width:160px}.stat b{display:block;font-size:22px}.stat span{color:var(--muted)}.stat.bad b{color:var(--bad)}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:8px;overflow:hidden;display:block;overflow-x:auto}th,td{text-align:left;padding:6px 10px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:600}
</style></head><body><main><h1>SchemaGrid quality assurance</h1><p class="muted">Generated ${escape(new Date().toISOString())} from recorded results. See docs/QUALITY_ASSURANCE_REPORT.md for interpretation and limitations.</p>
<div class="stats">${total}</div><h2>Generated property, fuzz and metamorphic tiers</h2>${families}<h2>Browser tiers</h2>${browserTable}<h2>Mutation testing (targeted)</h2>${mutationTable}<h2>Coverage (V8)</h2>${coverageTable}<h2>Accessibility (axe-core, WCAG 2.1 A/AA)</h2>${a11y}<h2>Browser performance benchmark</h2>${bench}</main></body></html>`)
console.log('docs/qa/dashboard.html written')
