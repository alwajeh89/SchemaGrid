import { expect, test, type Page } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { PGlite } from '@electric-sql/pglite'
import type { SchemaProject } from '../../src/models/schema'
import { THEMES, THEME_IDS } from '../../src/lib/themes'
import { statements } from '../../src/tests/qa/sqlOracle'
import { organizationProject } from '../fixtures/highDegree'
import { stressProject } from '../fixtures/stress'

// Release gate for the built dist/, served the way Netlify serves it (scripts/preview-dist.mjs applies
// dist/_headers, including the Content-Security-Policy). Production has no /src modules, so every check
// goes through the interface and the files it downloads. Run: npm run build && npm run test:production

const ORIGIN = 'http://127.0.0.1:4180'
const { Parser } = createRequire(import.meta.url)('node-sql-parser') as { Parser: new () => { astify(sql: string, options: { database: string }): unknown } }

type Audit = { errors: string[]; external: string[] }
/** Fails the test on page errors, console errors, CSP violations, worker fallbacks and any request
 * that leaves the site: SchemaGrid must work entirely from its own origin. */
async function watch(page: Page): Promise<Audit> {
  const audit: Audit = { errors: [], external: [] }
  page.on('pageerror', error => audit.errors.push(`pageerror: ${error.message}`))
  page.on('console', message => { if (message.type() === 'error' || /could not create web worker/i.test(message.text())) audit.errors.push(`console: ${message.text()}`) })
  page.on('request', request => { if (/^https?:/.test(request.url()) && !request.url().startsWith(ORIGIN)) audit.external.push(request.url()) })
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:4180\/)/, route => route.abort())
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', event => console.error(`CSP violation: ${event.violatedDirective} ${event.blockedURI}`)))
  return audit
}
function clean(audit: Audit) { expect(audit.errors).toEqual([]); expect(audit.external).toEqual([]) }

async function start(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/')
  await page.getByRole('button', { name: /start designing/i }).click()
  await expect(page.getByRole('tab', { name: 'Design' })).toBeVisible()
}
async function settled(page: Page, tables: number) {
  await expect(page.locator('.table-node')).toHaveCount(tables, { timeout: 60000 })
  await expect(page.locator('.layout-progress')).toHaveCount(0, { timeout: 60000 })
}
async function importProject(page: Page, project: SchemaProject) {
  await page.getByLabel('Import project file').setInputFiles({ name: `${project.id}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) })
  await settled(page, project.schema.tables.length)
}
async function projectJson(page: Page): Promise<SchemaProject> {
  const menu = page.locator('.export-menu'); await menu.locator('summary').click()
  const pending = page.waitForEvent('download'); await menu.getByRole('button', { name: /Project JSON/ }).click()
  const text = await readFile((await (await pending).path())!, 'utf8'); await menu.locator('summary').click()
  return JSON.parse(text)
}
async function sqlFile(page: Page) {
  const pending = page.waitForEvent('download'); await page.getByRole('button', { name: '.sql', exact: true }).click()
  return readFile((await (await pending).path())!, 'utf8')
}
async function showSql(page: Page) {
  const toggle = page.getByRole('button', { name: 'Toggle SQL output' })
  if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click()
  await expect(page.locator('.sql-editor .monaco-editor')).toBeVisible({ timeout: 30000 })
}
async function diagramFile(page: Page, format: 'svg' | 'png') {
  const menu = page.getByLabel('Export diagram', { exact: true }); await menu.click()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: format === 'svg' ? /SVG · full diagram/ : /PNG · full diagram/ }).click()
  const lower = page.getByRole('button', { name: /Export lower-resolution PNG/ })
  const outcome = await Promise.race([pending.then(file => ({ file })), lower.waitFor({ state: 'visible', timeout: 60000 }).then(() => ({ file: undefined }))])
  if (!outcome.file) await lower.click()
  const bytes = await readFile((await (outcome.file ?? await pending).path())!); await menu.click()
  return bytes
}
/** Independent SVG validation in the browser's XML parser. */
async function checkSvg(page: Page, bytes: Buffer, tables: number, relationships: number) {
  const svg = await page.evaluate(text => {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml'), root = doc.documentElement
    const handlers = [...doc.querySelectorAll('*')].filter(node => [...node.attributes].some(attribute => /^on/i.test(attribute.name) || /javascript:/i.test(attribute.value))).length
    return { error: !!doc.querySelector('parsererror'), tables: doc.querySelectorAll('[data-table-id]').length, routes: doc.querySelectorAll('[data-route]').length, markers: doc.querySelectorAll('[data-marker]').length, declared: Number(root.getAttribute('data-relationship-count')), unsafe: doc.querySelectorAll('script, foreignObject, image, iframe').length + handlers, width: Number(root.getAttribute('width')), height: Number(root.getAttribute('height')) }
  }, bytes.toString('utf8'))
  expect(svg).toMatchObject({ error: false, tables, routes: relationships, markers: relationships, declared: relationships, unsafe: 0 })
  expect(svg.width).toBeGreaterThan(300); expect(svg.height).toBeGreaterThan(100)
  return svg
}
/** Independent PNG validation: signature, decode, dimensions and visible (non-background) content. */
async function checkPng(page: Page, bytes: Buffer) {
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  const png = await page.evaluate(async base64 => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), char => char.charCodeAt(0))], { type: 'image/png' }))
    const width = Math.min(bitmap.width, 1200), height = Math.min(bitmap.height, 1200), canvas = new OffscreenCanvas(width, height), context = canvas.getContext('2d')!
    context.drawImage(bitmap, 0, 0, width, height); const pixels = context.getImageData(0, 0, width, height).data; let content = 0
    for (let index = 0; index < pixels.length; index += 4) if (Math.abs(pixels[index] - pixels[0]) + Math.abs(pixels[index + 1] - pixels[1]) + Math.abs(pixels[index + 2] - pixels[2]) > 24) content++
    const result = { width: bitmap.width, height: bitmap.height, content: content / (width * height) }; bitmap.close(); return result
  }, bytes.toString('base64'))
  expect(png.width).toBeGreaterThan(300); expect(png.content).toBeGreaterThan(.01)
  return png
}
/** Every relationship has its own drawn path and symbol; nothing is grouped or summarized. */
async function individuallyDrawn(page: Page, relationships: number) {
  await expect.poll(() => page.evaluate(() => {
    const edges = [...document.querySelectorAll('#erd-export .react-flow__edge')]
    return { edges: edges.length, complete: edges.filter(edge => edge.querySelector('.relationship-path')?.getAttribute('d') && edge.querySelector('.cardinality-mark')?.getAttribute('d')).length, grouping: document.querySelectorAll('.connection-bundle, .bundle-panel, .bundle-junction').length, badges: /\b\d+ (links|connections)\b/.test(document.querySelector('#erd-export .flow-wrap')?.textContent ?? '') }
  }), { timeout: 60000 }).toEqual({ edges: relationships, complete: relationships, grouping: 0, badges: false })
}
/** Offset between the center of everything drawn and the center of the canvas. */
function centering(page: Page) {
  return page.evaluate(() => new Promise<{ dx: number; dy: number; inside: boolean }>(resolve => {
    let last = '', stable = 0
    const measure = () => {
      const pane = document.querySelector('#erd-export .react-flow')!.getBoundingClientRect(); let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
      for (const element of document.querySelectorAll('#erd-export .react-flow__node, #erd-export .relationship-path')) { const box = element.getBoundingClientRect(); if (!box.width && !box.height) continue; left = Math.min(left, box.left); top = Math.min(top, box.top); right = Math.max(right, box.right); bottom = Math.max(bottom, box.bottom) }
      return { dx: (left + right) / 2 - (pane.left + pane.width / 2), dy: (top + bottom) / 2 - (pane.top + pane.height / 2), inside: left >= pane.left - 1 && right <= pane.right + 1 && top >= pane.top - 1 && bottom <= pane.bottom + 1 }
    }
    const tick = () => { const now = document.querySelector<HTMLElement>('#erd-export .react-flow__viewport')!.style.transform; stable = now === last ? stable + 1 : 0; last = now; if (stable >= 4) resolve(measure()); else requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  }))
}
async function resetView(page: Page) {
  await page.getByRole('button', { name: 'Reset view', exact: true }).click()
  const result = await centering(page)
  expect(Math.abs(result.dx)).toBeLessThanOrEqual(2); expect(Math.abs(result.dy)).toBeLessThanOrEqual(2)
  return result
}
async function pasteIntoJsonEditor(page: Page, text: string) {
  await expect(page.locator('.json-panel .monaco-editor')).toBeVisible({ timeout: 30000 })
  await page.locator('.json-panel .monaco-editor .view-lines').click()
  await page.evaluate(value => navigator.clipboard.writeText(value), text)
  await page.keyboard.press('Control+a'); await page.keyboard.press('Control+v')
}
async function executePostgres(sql: string) {
  const db = await PGlite.create()
  try {
    await db.exec(sql)
    const tables = await db.query<{ count: number }>(`SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public'`)
    const keys = await db.query<{ count: number }>(`SELECT count(*)::int AS count FROM information_schema.table_constraints WHERE constraint_type = 'FOREIGN KEY'`)
    return { tables: tables.rows[0].count, foreignKeys: keys.rows[0].count }
  } finally { await db.close() }
}
function parseMysql(sql: string) { const parser = new Parser(); for (const statement of statements(sql)) expect(() => parser.astify(statement, { database: 'MySQL' }), statement).not.toThrow() }

test('built homepage resumes the same workspace after returning home', async ({ page }) => {
  const audit = await watch(page)
  await page.goto('/')
  await expect(page.getByText('Local-first · No account', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: /explore an example/i }).click()
  await settled(page, 6)
  await page.getByRole('textbox', { name: 'Project name', exact: true }).fill('Production home navigation')
  await page.getByRole('button', { name: 'SchemaGrid — Back to home', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Resume project', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Resume project', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Project name', exact: true })).toHaveValue('Production home navigation')
  await settled(page, 6)
  await page.reload()
  await expect(page.getByRole('textbox', { name: 'Project name', exact: true })).toHaveValue('Production home navigation')
  await settled(page, 6)
  clean(audit)
})

test('serves the build like Netlify: security headers, immutable assets, real 404s', async ({ request }) => {
  const index = await request.get('/')
  expect(index.status()).toBe(200); expect(index.headers()['content-type']).toContain('text/html')
  const headers = index.headers()
  expect(headers['content-security-policy']).toContain("default-src 'self'"); expect(headers['content-security-policy']).toContain("frame-ancestors 'none'")
  expect(headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'strict-origin-when-cross-origin' })
  expect(headers['permissions-policy']).toContain('camera=()'); expect(headers['cache-control']).toContain('max-age=0')
  const html = await index.text(), assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(match => match[1])
  expect(html).toContain('<title>SchemaGrid — JSON to database design</title>')
  expect(html).not.toContain('SchemaSketch')
  expect(assets.length).toBeGreaterThanOrEqual(2); expect(html).not.toMatch(/localhost|\/src\//)
  for (const asset of assets) {
    const response = await request.get(asset)
    expect(response.status(), asset).toBe(200); expect(response.headers()['cache-control']).toBe('public, max-age=31536000, immutable')
    expect(response.headers()['content-type']).toMatch(asset.endsWith('.css') ? /text\/css/ : /javascript/)
  }
  for (const missing of ['/workspace', '/assets/missing-chunk.js', '/_headers', '/src/main.tsx', '/package.json']) expect((await request.get(missing)).status(), missing).toBe(404)
  const notices = await request.get('/THIRD-PARTY-NOTICES.txt')
  expect(notices.status()).toBe(200); expect(await notices.text()).toMatch(/elkjs 0\.10\.2\nLicense: EPL-2\.0/)
})

test('completes the core journey on the production build: generate, edit, SQL, exports, save, refresh, themes', async ({ page, context }) => {
  test.setTimeout(300000)
  const audit = await watch(page); await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN })
  await start(page)
  await page.getByLabel('Project name').fill('Release journey')
  const data = { customers: [1, 2, 3].map(id => ({ id, name: `Customer ${id}`, email: `c${id}@example.test`, vip: id === 2, address: { city: 'Riyadh', postal_code: `1${id}000` }, tags: ['retail', id % 2 ? 'north' : 'south'], orders: [1, 2].map(order => ({ id: id * 10 + order, placed_at: '2026-10-01T10:00:00Z', total: 19.5 * order, items: [{ sku: `SKU-${order}`, quantity: order, price: 9.75 }] })) })) }
  await pasteIntoJsonEditor(page, JSON.stringify(data, null, 2))
  await expect(page.locator('.editor-status-valid')).toBeVisible()
  await page.getByRole('button', { name: 'Generate schema' }).click()
  await expect(page.locator('.table-node').first()).toBeVisible({ timeout: 30000 }); await expect(page.locator('.layout-progress')).toHaveCount(0, { timeout: 60000 })
  const generated = await projectJson(page)
  const tableCount = generated.schema.tables.length, relationshipCount = generated.schema.relationships.length
  expect(tableCount).toBeGreaterThanOrEqual(5); expect(relationshipCount).toBeGreaterThanOrEqual(4)
  await settled(page, tableCount); await individuallyDrawn(page, relationshipCount)

  // Inspect a table and a relationship.
  await page.locator('.table-node', { hasText: 'customers' }).click()
  await expect(page.getByRole('region', { name: 'Table inspector' })).toBeVisible()
  await page.locator('.react-flow__edge').first().focus(); await page.locator('.react-flow__edge').first().press('Enter')
  await expect(page.getByRole('region', { name: 'Relationship inspector' })).toBeVisible()
  await expect(page.getByLabel('Relationship cardinality')).toBeVisible()

  // Auto Layout, then Reset View centers the diagram, including after an extreme pan and zoom.
  await page.getByRole('button', { name: 'Auto layout', exact: true }).click(); await expect(page.locator('.layout-progress')).toHaveCount(0, { timeout: 60000 })
  await individuallyDrawn(page, relationshipCount)
  const centered = await resetView(page); expect(centered.inside).toBe(true)
  const pane = (await page.locator('#erd-export .react-flow__pane').boundingBox())!
  await page.mouse.move(pane.x + 20, pane.y + pane.height - 20); await page.mouse.down(); await page.mouse.move(pane.x + pane.width - 20, pane.y + 20, { steps: 6 }); await page.mouse.up()
  for (let index = 0; index < 3; index++) await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  expect((await centering(page)).inside).toBe(false); expect((await resetView(page)).inside).toBe(true)
  await expect(page.locator('.react-flow__minimap, .minimap-shell')).toHaveCount(0)

  // Edit a table, a column (a non-key one, so every foreign key stays valid) and add a column.
  await page.locator('.table-node', { hasText: 'customers' }).click()
  const tableName = page.getByLabel('Table name', { exact: true }); await tableName.fill('clients'); await tableName.press('Tab')
  await expect(page.locator('.table-node', { hasText: 'clients' })).toHaveCount(1)
  const inspector = page.getByRole('region', { name: 'Table inspector' }), names = inspector.getByLabel('Column name')
  const email = (await names.evaluateAll(nodes => nodes.map(node => (node as HTMLInputElement).value))).indexOf('email'); expect(email).toBeGreaterThanOrEqual(0)
  await names.nth(email).fill('contact_email'); await names.nth(email).press('Tab'); await inspector.getByLabel('Data type').nth(email).selectOption('text')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.locator('.table-node', { hasText: 'clients' })).toContainText('contact_email'); await expect(page.locator('.table-node', { hasText: 'clients' })).toContainText('new_column')
  // Every lazily loaded workspace view opens from the production chunks.
  for (const [tab, text] of [['Explain', 'Why this exists'], ['Analyze', 'Design analyzer'], ['Compare', 'Schema comparison']]) { await page.getByRole('tab', { name: tab }).click(); await expect(page.getByText(text).first()).toBeVisible() }
  await page.getByRole('tab', { name: 'Design' }).click(); await settled(page, tableCount)

  // PostgreSQL DDL executes on a real PostgreSQL engine; MySQL DDL parses statement by statement.
  await showSql(page); await page.getByLabel('SQL dialect').selectOption('postgresql')
  const postgres = await sqlFile(page)
  expect(postgres).toContain('CREATE TABLE "clients"'); expect(postgres).toMatch(/"contact_email" TEXT/)
  expect(await executePostgres(postgres)).toEqual({ tables: tableCount, foreignKeys: relationshipCount })
  await page.getByLabel('SQL dialect').selectOption('mysql'); await expect(page.locator('.sql-editor')).toContainText('MySQL DDL')
  const mysql = await sqlFile(page)
  expect(mysql).toContain('CREATE TABLE `clients`'); expect(mysql.match(/FOREIGN KEY/g)).toHaveLength(relationshipCount); parseMysql(mysql)

  // Diagram exports, twice each, validated independently.
  for (let round = 0; round < 2; round++) {
    await checkSvg(page, await diagramFile(page, 'svg'), tableCount, relationshipCount)
    await checkPng(page, await diagramFile(page, 'png'))
  }

  // Save, refresh, restore.
  await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect(page.locator('.save-indicator')).toHaveText('Saved locally')
  const before = await projectJson(page)
  expect(before.dialect).toBe('mysql'); expect(before.schema.tables.some(table => table.name === 'clients')).toBe(true)
  await page.reload()
  await expect(page.getByLabel('Project name')).toHaveValue('Release journey'); await settled(page, tableCount)
  const after = await projectJson(page)
  expect({ schema: after.schema, dialect: after.dialect, diagram: after.diagram, id: after.id }).toEqual({ schema: before.schema, dialect: before.dialect, diagram: before.diagram, id: before.id })
  await page.getByRole('button', { name: 'Open projects' }).click(); await expect(page.getByText('Release journey', { exact: true })).toBeVisible(); await page.keyboard.press('Escape')

  // Four themes, each persisted across a refresh.
  for (const theme of THEME_IDS) {
    await page.getByRole('button', { name: 'Appearance settings', exact: true }).click()
    await page.getByRole('radio', { name: THEMES[theme].name, exact: true }).click(); await page.getByRole('button', { name: 'Close Appearance settings' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', THEMES[theme].palette.bg)
    await individuallyDrawn(page, relationshipCount)
  }
  await page.reload(); await expect(page.locator('html')).toHaveAttribute('data-theme', THEME_IDS.at(-1)!); await settled(page, tableCount)

  // The exported project file restores the same schema in a fresh import.
  await importProject(page, after)
  const reimported = await projectJson(page)
  expect(reimported.schema.tables).toEqual(after.schema.tables); expect(reimported.schema.relationships).toEqual(after.schema.relationships)
  clean(audit)
})

test('recovers from invalid JSON, malformed or hostile imports and an unavailable chunk', async ({ page, context, browser }) => {
  test.setTimeout(180000)
  const audit = await watch(page); await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN })
  await start(page)
  await pasteIntoJsonEditor(page, '{"orders": [1, 2,}')
  await expect(page.locator('.editor-status-invalid')).toBeVisible()
  await page.getByRole('button', { name: 'Generate schema' }).click(); await expect(page.locator('.toast-error')).toBeVisible()
  await expect(page.locator('.table-node')).toHaveCount(0)
  const reject = async (name: string, text: string, message: RegExp) => {
    const dismiss = page.getByRole('button', { name: 'Dismiss notification' }); if (await dismiss.isVisible()) await dismiss.click()
    await expect(page.locator('.toast-error')).toHaveCount(0)
    await page.getByLabel('Import project file').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) })
    await expect(page.locator('.toast-error')).toContainText(message, { timeout: 20000 })
  }
  await reject('broken.json', 'this is not json', /Invalid SchemaGrid project: file is not valid JSON/)
  await reject('other.json', '{"format":"something-else"}', /Invalid SchemaGrid project/)
  await reject('polluted.json', '{"format":"schemagrid-project","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}', /Invalid SchemaGrid project/)
  expect(await page.evaluate(() => ({} as Record<string, unknown>).polluted)).toBeUndefined()
  // A 9.9 MB file of invalid table entries is rejected quickly, and the interface stays responsive.
  const crafted = JSON.stringify(stressProject(1)).replace(/"tables":\[.*?\],"relationships"/, `"tables":[${'{},'.repeat(3_200_000)}{}],"relationships"`)
  const started = Date.now(); await reject('crafted.json', crafted, /schema\.tables\.0\.id Required/)
  expect(Date.now() - started).toBeLessThan(10000)
  await page.getByRole('tab', { name: 'Analyze' }).click(); await expect(page.getByText('Design analyzer')).toBeVisible(); await page.getByRole('tab', { name: 'Design' }).click()
  // The workspace still works after every rejected input.
  await importProject(page, stressProject(5)); await individuallyDrawn(page, 7)
  // HTML-like names stay text: no element is created from them, on the canvas or in the SVG export.
  const hostile = stressProject(2); hostile.schema.tables[0].name = '<img src=x onerror=alert(1)>'; hostile.schema.tables[1].columns[3].name = '"><script>alert(2)</script>'
  await importProject(page, hostile)
  await expect(page.locator('.table-node img, .table-node script')).toHaveCount(0)
  await checkSvg(page, await diagramFile(page, 'svg'), 2, 1)
  clean(audit)

  // A deploy that lost a lazy chunk (for example an old tab after an update) shows the recovery screen
  // instead of a blank page, and Reload workspace recovers once the file is reachable again.
  const fresh = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } }), broken = await fresh.newPage()
  await broken.route(/\/assets\/ErdPanel-[^/]+\.js$/, route => route.abort())
  await broken.goto('/'); await broken.getByRole('button', { name: /explore an example/i }).click()
  await expect(broken.getByRole('heading', { name: 'SchemaGrid hit an unexpected problem' })).toBeVisible({ timeout: 30000 })
  await broken.unroute(/\/assets\/ErdPanel-[^/]+\.js$/); await broken.getByRole('button', { name: 'Reload workspace' }).click()
  const example = broken.getByRole('button', { name: /explore an example/i })
  await expect(example.or(broken.locator('.table-node').first())).toBeVisible({ timeout: 30000 }); if (await example.isVisible()) await example.click()
  await expect(broken.locator('.table-node')).toHaveCount(6, { timeout: 30000 })
  await fresh.close()
})

test('renders 5 to 100 tables and 20 and 40 references to one key, each relationship drawn and exported individually', async ({ page }) => {
  test.setTimeout(900000)
  const audit = await watch(page); await start(page)
  const metrics: object[] = []
  const cases: Array<[string, SchemaProject]> = [...[5, 10, 25, 50, 100].map(count => [`${count} tables`, stressProject(count)] as [string, SchemaProject]), ['20 references to one key', organizationProject(20)], ['40 references to one key', organizationProject(40)]]
  for (const [label, project] of cases) {
    const tables = project.schema.tables.length, relationships = project.schema.relationships.length
    const started = Date.now(); await importProject(page, project); await individuallyDrawn(page, relationships); const renderMs = Date.now() - started
    const layoutStarted = Date.now(); await page.getByRole('button', { name: 'Auto layout', exact: true }).click(); await expect(page.locator('.layout-progress')).toHaveCount(0, { timeout: 120000 })
    await individuallyDrawn(page, relationships); const layoutMs = Date.now() - layoutStarted
    const view = await resetView(page)
    // Pan (from empty canvas) and zoom stay responsive.
    const box = (await page.locator('#erd-export .react-flow__pane').boundingBox())!
    const empty = await page.evaluate(({ x, y, width, height }) => { for (let top = y + 20; top < y + height - 20; top += 15) for (let left = x + 20; left < x + width - 20; left += 15) if (document.elementFromPoint(left, top)?.classList.contains('react-flow__pane')) return { left, top }; return null }, box)
    expect(empty).not.toBeNull(); const panStarted = Date.now()
    await page.mouse.move(empty!.left, empty!.top); await page.mouse.down(); await page.mouse.move(empty!.left + 160, empty!.top + 90, { steps: 8 }); await page.mouse.up()
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click(); const panMs = Date.now() - panStarted; await resetView(page)
    // Dropping a table can show a notification; it must never cover the canvas controls.
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await page.mouse.move(center.x, center.y); await page.mouse.down(); await page.mouse.move(center.x + 160, center.y + 90, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(400)
    const covered = await page.evaluate(() => ['Zoom in', 'Zoom out', 'Reset view'].filter(name => { const button = document.querySelector(`[aria-label="${name}"]`)!, rect = button.getBoundingClientRect(); return !button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)) }))
    expect(covered, `${label}: controls under a notification`).toEqual([]); await resetView(page)
    const svgStarted = Date.now(); const svg = await checkSvg(page, await diagramFile(page, 'svg'), tables, relationships); const svgMs = Date.now() - svgStarted
    const pngStarted = Date.now(); const png = await checkPng(page, await diagramFile(page, 'png')); const pngMs = Date.now() - pngStarted
    const heapMB = await page.evaluate(() => { const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory; return memory ? Math.round(memory.usedJSHeapSize / 1e6) : null })
    metrics.push({ label, tables, relationships, renderMs, layoutMs, panMs, svgMs, pngMs, svg: `${svg.width}x${svg.height}`, png: `${png.width}x${png.height}`, fullyVisibleAfterReset: view.inside, heapMB })
  }
  // Long names, several foreign keys per table, nested and mixed-type JSON, and a large input.
  const longName = 'customer_preferred_communication_channel_for_marketing_updates_and_notices'
  const records = Array.from({ length: 3000 }, (_, index) => ({ id: index + 1, account_id: index % 40, region_id: index % 7, referrer_id: index % 2 ? index : null, [longName]: index % 3 ? 'email' : 'sms', score: index % 5 ? index * 1.5 : `${index}`, profile: { joined_on: '2026-01-02', settings: { theme: 'dark', alerts: { email: true, depth: { level: index % 4 } } } }, labels: ['a', 'b'], orders: [{ id: index * 2, product_id: index % 11, warehouse_id: index % 3, lines: [{ sku: `S${index}`, qty: 1 }] }] }))
  const large = JSON.stringify({ customers: records }); expect(large.length).toBeGreaterThan(1_000_000)
  await page.locator('.json-panel input[type=file]').setInputFiles({ name: 'large.json', mimeType: 'application/json', buffer: Buffer.from(large) })
  await expect(page.locator('.editor-status-valid')).toBeVisible({ timeout: 30000 })
  const inferStarted = Date.now(); await page.getByRole('button', { name: 'Generate schema' }).click()
  await expect(page.locator('.table-node', { hasText: 'customers' })).toBeVisible({ timeout: 60000 }); await expect(page.locator('.layout-progress')).toHaveCount(0, { timeout: 60000 })
  const inferred = await projectJson(page); const inferMs = Date.now() - inferStarted
  await settled(page, inferred.schema.tables.length); await individuallyDrawn(page, inferred.schema.relationships.length)
  expect(inferred.schema.tables.length).toBeGreaterThanOrEqual(6)
  expect(inferred.schema.tables.flatMap(table => table.columns).some(column => column.name.startsWith('customer_preferred_communication'))).toBe(true)
  await showSql(page); await page.getByLabel('SQL dialect').selectOption('postgresql')
  expect(await executePostgres(await sqlFile(page))).toEqual({ tables: inferred.schema.tables.length, foreignKeys: inferred.schema.relationships.length })
  metrics.push({ label: `${(large.length / 1e6).toFixed(1)} MB nested JSON`, tables: inferred.schema.tables.length, relationships: inferred.schema.relationships.length, inferMs })
  await mkdir('qa-results', { recursive: true }); await writeFile(`qa-results/production-scale-${test.info().project.use.channel ?? 'chromium'}.json`, JSON.stringify(metrics, null, 2))
  console.log(JSON.stringify(metrics))
  clean(audit)
})

test('passes an axe WCAG 2.1 A/AA scan in every theme and keeps keyboard focus visible', async ({ browser }) => {
  test.setTimeout(300000)
  // axe is injected as a script, which the production CSP forbids, so this context bypasses CSP.
  const context = await browser.newContext({ baseURL: ORIGIN, bypassCSP: true, reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } }); const page = await context.newPage()
  const scan = async (view: string) => {
    await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })
    const violations = await page.evaluate(async () => (await (window as unknown as { axe: { run(context: Document, options: object): Promise<{ violations: Array<{ id: string; nodes: Array<{ target: string[]; failureSummary: string }> }> }> } }).axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] })).violations)
    if (violations.length) console.info('ACCESSIBILITY DETAILS', view, JSON.stringify(violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => ({ target: node.target, detail: node.failureSummary })) }))))
    return violations.map(item => `${view}: ${item.id} (${item.nodes.length})`)
  }
  await page.goto('/'); const found = await scan('welcome')
  await page.getByRole('button', { name: /explore an example/i }).click(); await settled(page, 6)
  for (const theme of THEME_IDS) {
    await page.getByRole('button', { name: 'Appearance settings', exact: true }).click(); await page.getByRole('radio', { name: THEMES[theme].name, exact: true }).click()
    found.push(...await scan(`${theme} appearance`)); await page.getByRole('button', { name: 'Close Appearance settings' }).click()
    found.push(...await scan(`${theme} design`))
  }
  expect(found).toEqual([])
  // Keyboard: the command palette opens and closes from the keyboard, and focused controls show a ring.
  await page.keyboard.press('Control+k'); await expect(page.getByRole('combobox', { name: 'Search commands' })).toBeFocused(); await page.keyboard.press('Escape')
  await expect(page.getByRole('combobox', { name: 'Search commands' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Save', exact: true }).focus(); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab')
  const ring = await page.evaluate(() => { const style = getComputedStyle(document.activeElement!); return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 || style.boxShadow !== 'none' })
  expect(ring).toBe(true)
  await context.close()
})

test('fits phone, tablet and laptop widths without horizontal scrolling', async ({ page }) => {
  const audit = await watch(page)
  for (const [width, height] of [[390, 844], [768, 1024], [1024, 768]]) {
    await page.setViewportSize({ width, height }); await page.goto('/')
    await page.getByRole('button', { name: /explore an example/i }).click(); await settled(page, 6)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow, `${width}px`).toBeLessThanOrEqual(1)
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible(); await expect(page.getByRole('tab', { name: 'Design' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Entity relationship diagram', exact: true })).toBeVisible()
    await page.screenshot({ path: `test-results/production/width-${width}.png` })
  }
  clean(audit)
})
