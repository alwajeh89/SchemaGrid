import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { Column, SchemaProject } from '../src/models/schema'
import { loadExample, showSql } from './helpers/diagram'

const provenance = {
  jsonPath: '$.commerce', ruleId: 'USER_CREATED', reason: 'Explicit database model.',
  explanation: 'This fixture represents an explicit commerce schema with branches, junctions, and a cycle.',
  confidence: 'high' as const, warnings: [], alternatives: [], confirmed: true,
}

function commerceProject(): SchemaProject {
  const definitions: Array<[string, string[], string[]]> = [
    ['accounts', ['default_address_id'], ['email', 'display_name', 'created_at']],
    ['addresses', ['account_id'], ['street', 'city', 'postal_code', 'country']],
    ['orders', ['account_id', 'address_id'], ['status', 'total', 'created_at']],
    ['order_items', ['order_id', 'product_id'], ['quantity', 'unit_price']],
    ['products', ['supplier_id'], ['sku', 'name', 'description', 'price', 'active', 'weight', 'stock_status', 'created_at', 'inventory_reconciliation_reference']],
    ['categories', [], ['name', 'description']],
    ['product_categories', ['product_id', 'category_id'], ['created_at']],
    ['payments', ['order_id'], ['provider', 'amount', 'status', 'created_at']],
    ['refunds', ['payment_id', 'order_item_id'], ['amount', 'reason', 'created_at']],
    ['shipments', ['order_id', 'warehouse_id'], ['tracking_number', 'status', 'shipped_at']],
    ['shipment_items', ['shipment_id', 'order_item_id'], ['quantity']],
    ['warehouses', [], ['name', 'city', 'country']],
    ['inventory', ['product_id', 'warehouse_id'], ['quantity', 'reserved', 'updated_at']],
    ['suppliers', [], ['name', 'email', 'phone']],
    ['product_suppliers', ['product_id', 'supplier_id'], ['cost', 'lead_time']],
    ['reviews', ['account_id', 'product_id'], ['rating', 'title', 'body', 'created_at']],
    ['wishlists', ['account_id'], ['name', 'created_at']],
    ['wishlist_items', ['wishlist_id', 'product_id'], ['created_at']],
    ['carts', ['account_id'], ['status', 'created_at']],
    ['cart_items', ['cart_id', 'product_id'], ['quantity']],
    ['promotions', [], ['code', 'discount', 'expires_at']],
    ['order_promotions', ['order_id', 'promotion_id'], ['amount']],
    ['support_tickets', ['account_id', 'order_id'], ['subject', 'status', 'created_at']],
    ['ticket_messages', ['support_ticket_id', 'account_id'], ['body', 'created_at']],
  ]
  const targets: Record<string, string> = {
    default_address_id: 'addresses', account_id: 'accounts', address_id: 'addresses',
    order_id: 'orders', product_id: 'products', category_id: 'categories', payment_id: 'payments',
    order_item_id: 'order_items', warehouse_id: 'warehouses', shipment_id: 'shipments',
    supplier_id: 'suppliers', wishlist_id: 'wishlists', cart_id: 'carts',
    promotion_id: 'promotions', support_ticket_id: 'support_tickets',
  }
  const tables = definitions.map(([name, foreignKeys, fields], index) => {
    const columns: Column[] = ['id', ...foreignKeys, ...fields].map(field => ({
      id: `column_${name}_${field}`, name: field,
      dataType: field === 'id' || foreignKeys.includes(field) || ['quantity', 'rating', 'reserved', 'lead_time'].includes(field)
        ? 'integer' : ['price', 'unit_price', 'total', 'amount', 'cost', 'discount'].includes(field)
          ? 'decimal' : field.endsWith('_at') ? 'datetime' : field === 'active' ? 'boolean' : 'string',
      nullable: field === 'default_address_id', unique: field === 'id' || ['email', 'sku', 'code'].includes(field),
      primaryKey: field === 'id', provenance: { ...provenance, jsonPath: `$.${name}.${field}` },
    }))
    return {
      id: `table_${name}`, name, columns,
      indexes: foreignKeys.map(field => ({ id: `index_${name}_${field}`, name: `idx_${name}_${field}`, columnIds: [`column_${name}_${field}`], unique: false })),
      position: { x: index % 6 * 430, y: Math.floor(index / 6) * 420 },
      provenance: { ...provenance, jsonPath: `$.${name}` },
    }
  })
  const relationships = definitions.flatMap(([name, foreignKeys]) => foreignKeys.map(field => ({
    id: `relationship_${name}_${field}`, name: `fk_${name}_${field}`,
    sourceTableId: `table_${name}`, sourceColumnId: `column_${name}_${field}`,
    targetTableId: `table_${targets[field]}`, targetColumnId: `column_${targets[field]}_id`,
    cardinality: 'one-to-many' as const, provenance: { ...provenance, jsonPath: `$.${name}.${field}` },
  })))
  const timestamp = '2026-10-14T00:00:00.000Z'
  return {
    format: 'schemagrid-project', formatVersion: 1, id: 'premium-commerce-24', name: 'Commerce · 24 tables',
    jsonInput: '{}', dialect: 'postgresql', snapshots: [], updatedAt: timestamp,
    schema: { version: 1, id: 'schema-commerce-24', name: 'Commerce', tables, relationships, warnings: [], metadata: { createdAt: timestamp, updatedAt: timestamp, sourceHash: 'explicit-commerce-fixture' } },
  }
}

async function startWorkspace(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: /start designing/i }).click()
  await expect(page.getByRole('tab', { name: 'Design', exact: true })).toBeVisible()
}

async function expectNoPageOverflow(page: Page) {
  await expect.poll(() => page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth)).toBeLessThanOrEqual(1)
}

async function capture(page: Page, name: string) {
  // React keeps the previous tab hidden while the next lazy workspace loads.
  await expect(page.locator('.workspace-loading')).toHaveCount(0)
  if (await page.locator('.json-panel').count()) await expect(page.locator('.json-panel .monaco-editor')).toBeVisible({ timeout: 30_000 })
  if (await page.locator('.sql-panel .sql-editor').count()) await expect(page.locator('.sql-editor .monaco-editor')).toBeVisible({ timeout: 30_000 })
  await expectNoPageOverflow(page)
  await page.screenshot({ path: `test-results/premium-${name}.png`, fullPage: true, animations: 'disabled' })
}

async function downloadProject(page: Page) {
  const summary = page.locator('.export-menu > summary')
  if (!(await page.locator('.export-menu').evaluate(node => node.hasAttribute('open')))) await summary.click()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: /Project JSON/ }).click()
  const download = await pending
  const file = await download.path()
  expect(file).not.toBeNull()
  const project = JSON.parse(await readFile(file!, 'utf8')) as SchemaProject
  await page.locator('.export-menu > summary').click()
  return project
}

async function inspectGeometry(page: Page) {
  return page.evaluate(() => {
    const nodes = [...document.querySelectorAll<HTMLElement>('.react-flow__node')].map(node => node.getBoundingClientRect())
    let nodeOverlaps = 0
    for (let left = 0; left < nodes.length; left += 1) for (let right = left + 1; right < nodes.length; right += 1) {
      if (Math.min(nodes[left].right, nodes[right].right) > Math.max(nodes[left].left, nodes[right].left) + 2 && Math.min(nodes[left].bottom, nodes[right].bottom) > Math.max(nodes[left].top, nodes[right].top) + 2) nodeOverlaps += 1
    }
    const routes = [...document.querySelectorAll<SVGPathElement>('.relationship-path')].map(path => {
      const length = path.getTotalLength(); const matrix = path.getScreenCTM()
      const start = path.getPointAtLength(0); const end = path.getPointAtLength(length)
      let bodyIntersections = 0
      if (matrix) {
        const samples = Math.ceil(length / 3)
        for (let index = 1; index < samples; index += 1) {
          const point = path.getPointAtLength(length * index / samples).matrixTransform(matrix)
          if (nodes.some(node => point.x > node.left + 2 && point.x < node.right - 2 && point.y > node.top + 2 && point.y < node.bottom - 2)) { bodyIntersections += 1; break }
        }
      }
      return { path: path.getAttribute('d'), length, stretch: length / Math.max(1, Math.abs(end.x - start.x) + Math.abs(end.y - start.y)), bodyIntersections }
    })
    const left = Math.min(...nodes.map(node => node.left)); const right = Math.max(...nodes.map(node => node.right))
    const top = Math.min(...nodes.map(node => node.top)); const bottom = Math.max(...nodes.map(node => node.bottom))
    return { nodeOverlaps, routes, aspectRatio: (right - left) / Math.max(1, bottom - top) }
  })
}

test('shows a coherent dark and light workspace across all major tools', async ({ page }) => {
  test.setTimeout(90_000)
  const browserErrors: string[] = []
  page.on('pageerror', error => browserErrors.push(error.message))
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.goto('/')
  await expect(page.getByRole('button', { name: /start designing/i })).toBeVisible()
  await capture(page, 'welcome')
  await page.getByRole('button', { name: /explore an example/i }).click()
  await expect(page.locator('.table-node')).toHaveCount(6)
  await expect(page.locator('.json-panel .monaco-editor')).toBeVisible({ timeout: 30_000 })
  await showSql(page)
  await expect(page.locator('.sql-editor .monaco-editor')).toBeVisible({ timeout: 30_000 })
  const sourceResizer = page.getByRole('separator', { name: 'Resize JSON panel' })
  await sourceResizer.focus()
  await page.keyboard.press('ArrowRight')
  await expect(sourceResizer).toHaveAttribute('aria-valuenow', '300')
  await page.keyboard.press('ArrowLeft')
  await expect(sourceResizer).toHaveAttribute('aria-valuenow', '280')
  // The inspector is contextual: closing it clears the selection, and selecting a table reopens it.
  await page.getByRole('button', { name: 'Close inspector' }).click()
  await expect(page.locator('.inspector')).toHaveCount(0)
  await page.locator('.table-node-head').first().click()
  await expect(page.locator('.inspector')).toBeVisible()
  for (const [button, panel] of [['Toggle JSON source', '.json-panel'], ['Toggle SQL output', '.sql-panel']] as const) {
    await page.getByRole('button', { name: button, exact: true }).click()
    await expect(page.locator(panel)).toHaveCount(0)
    await page.getByRole('button', { name: button, exact: true }).click()
    await expect(page.locator(panel)).toBeVisible()
  }
  await capture(page, 'design-dark')

  await page.getByRole('button',{name:'Appearance settings',exact:true}).click(); await page.getByRole('radio',{name:'Light Studio',exact:true}).click(); await page.getByRole('button',{name:'Close Appearance settings'}).click()
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  await capture(page, 'design-light')
  await page.getByRole('button',{name:'Appearance settings',exact:true}).click(); await page.getByRole('radio',{name:'Graphite Pro',exact:true}).click(); await page.getByRole('button',{name:'Close Appearance settings'}).click()

  await page.getByRole('tab', { name: 'Explain', exact: true }).click()
  await expect(page.getByText('Why this exists', { exact: true })).toBeVisible()
  await expect(page.locator('.explain-grid')).toContainText('Source path')
  await capture(page, 'explain-dark')

  await page.getByRole('tab', { name: 'Analyze', exact: true }).click()
  await expect(page.getByText('Design analyzer', { exact: true })).toBeVisible()
  await capture(page, 'analyze-dark')

  await page.getByRole('tab', { name: 'Compare', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'Compare', exact: true })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('button', { name: /save current version/i }).click()
  const baseline = page.locator('.compare-controls select').first()
  await baseline.selectOption({ index: 1 })
  await expect(page.getByText('No structural differences', { exact: true })).toBeVisible()
  await expect(page.getByText('No structural differences', { exact: true })).toBeInViewport()
  await capture(page, 'compare-dark')

  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('button', { name: 'Open projects' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.locator('.modal-body article')).toHaveCount(1)
  await capture(page, 'projects-dark')
  const savedName = await page.getByLabel('Project name').inputValue()
  await page.getByRole('button', { name: `Rename ${savedName}`, exact: true }).click()
  await page.getByRole('textbox', { name: `Rename ${savedName}`, exact: true }).fill('Portfolio commerce')
  await page.getByRole('textbox', { name: `Rename ${savedName}`, exact: true }).press('Enter')
  await expect(page.locator('.modal-body article strong')).toHaveText('Portfolio commerce')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Open projects' })).toBeFocused()

  await page.getByRole('button',{name:'Appearance settings',exact:true}).click(); await page.getByRole('radio',{name:'Light Studio',exact:true}).click(); await page.getByRole('button',{name:'Close Appearance settings'}).click()
  for (const tab of ['Explain', 'Compare', 'Analyze'] as const) {
    await page.getByRole('tab', { name: tab, exact: true }).click()
    await expect(page.getByRole('tab', { name: tab, exact: true })).toHaveAttribute('aria-selected', 'true')
    await capture(page, `${tab.toLowerCase()}-light`)
  }
  await page.getByRole('button', { name: 'Open projects' }).click()
  await capture(page, 'projects-light')
  page.once('dialog', dialog => dialog.dismiss())
  await page.getByRole('button', { name: 'Delete Portfolio commerce', exact: true }).click()
  await expect(page.locator('.modal-body article')).toHaveCount(1)
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Delete Portfolio commerce', exact: true }).click()
  await expect(page.locator('.modal-body article')).toHaveCount(0)
  await expect(page.getByText('No saved projects yet', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  expect(browserErrors).toEqual([])
})

test('balances a 24-table commerce network and preserves manual edits, routing, identity, and exports', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1600, height: 1000 })
  await startWorkspace(page)
  const browserErrors: string[] = []
  page.on('pageerror', error => browserErrors.push(error.message))
  const project = commerceProject()
  await page.getByRole('button', { name: 'Open projects' }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: /import project JSON/i }).click()
  await (await chooser).setFiles({ name: 'commerce-24.schemagrid.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) })
  if (await page.getByRole('dialog').isVisible()) await page.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(page.locator('.table-node')).toHaveCount(24)
  await expect(page.locator('.relationship-path')).toHaveCount(project.schema.relationships.length)

  await page.getByLabel('Layout options').click()
  await page.getByRole('button', { name: 'Use balanced layout' }).click()
  await page.getByRole('button', { name: 'Auto layout', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Auto layout', exact: true })).toBeEnabled({ timeout: 30_000 })
  await page.getByLabel('Layout options').click()
  await expect(page.getByRole('button', { name: 'Use balanced layout' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByLabel('Layout options').click()
  await expect.poll(() => page.locator('.react-flow__viewport').evaluate(node => new DOMMatrix(getComputedStyle(node).transform).a)).toBeGreaterThanOrEqual(.55)
  await page.getByRole('button', { name: 'Reset view', exact: true }).click()
  await expect.poll(() => page.evaluate(() => {
    const canvas = document.querySelector('.flow-wrap .react-flow')!.getBoundingClientRect()
    const nodes = [...document.querySelectorAll('.react-flow__node')].map(node => node.getBoundingClientRect())
    return nodes.length === 24 && nodes.every(node => node.left >= canvas.left - 2 && node.right <= canvas.right + 2 && node.top >= canvas.top - 2 && node.bottom <= canvas.bottom + 2)
  })).toBe(true)
  await expect.poll(async () => {
    const geometry = await inspectGeometry(page)
    return geometry.nodeOverlaps + geometry.routes.reduce((total, route) => total + route.bodyIntersections, 0)
  }).toBe(0)
  const geometry = await inspectGeometry(page)
  const routingQuality = {
    tables: project.schema.tables.length, relationships: geometry.routes.length,
    nodeOverlaps: geometry.nodeOverlaps, bodyIntersections: geometry.routes.reduce((total, route) => total + route.bodyIntersections, 0),
    uniquePaths: new Set(geometry.routes.map(route => route.path)).size,
    totalLength: geometry.routes.reduce((total, route) => total + route.length, 0),
    maximumLength: Math.max(...geometry.routes.map(route => route.length)),
    maximumStretch: Math.max(...geometry.routes.map(route => route.stretch)),
    averageStretch: geometry.routes.reduce((total, route) => total + route.stretch, 0) / geometry.routes.length,
    aspectRatio: geometry.aspectRatio,
  }
  console.log('24-table routing quality', JSON.stringify(routingQuality))
  await test.info().attach('24-table-routing-quality', { body: JSON.stringify(routingQuality, null, 2), contentType: 'application/json' })
  expect(new Set(geometry.routes.map(route => route.path)).size).toBe(project.schema.relationships.length)
  expect(geometry.aspectRatio).toBeGreaterThan(.35)
  expect(geometry.aspectRatio).toBeLessThan(3)
  expect(Math.max(...geometry.routes.map(route => route.stretch))).toBeLessThan(8)
  expect(geometry.routes.reduce((total, route) => total + route.stretch, 0) / geometry.routes.length).toBeLessThan(3.5)
  await capture(page, 'erd-24-overview')
  const arranged = await downloadProject(page)
  const tablePositions = arranged.schema.tables.map(table => ({ id: table.id, position: table.position }))
  await page.getByRole('button', { name: 'Auto layout', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Auto layout', exact: true })).toBeEnabled({ timeout: 30_000 })
  expect((await downloadProject(page)).schema.tables.map(table => ({ id: table.id, position: table.position }))).toEqual(tablePositions)
  expect(arranged.schema.tables.map(({ position: _position, ...table }) => table)).toEqual(project.schema.tables.map(({ position: _position, ...table }) => table))
  expect(arranged.schema.relationships).toEqual(project.schema.relationships)

  await page.getByLabel('Search tables').fill('orders')
  await page.getByLabel('Search tables').press('Enter')
  await expect(page.locator('.table-node.selected')).toContainText('orders')
  await expect.poll(() => page.locator('.react-flow__viewport').evaluate(node => new DOMMatrix(getComputedStyle(node).transform).a)).toBeGreaterThanOrEqual(.65)
  await expect.poll(() => page.evaluate(() => {
    const canvas = document.querySelector('.flow-wrap .react-flow')!.getBoundingClientRect()
    const table = document.querySelector('.react-flow__node[data-id="table_orders"]')!.getBoundingClientRect()
    return Math.abs(table.x + table.width / 2 - canvas.x - canvas.width / 2) + Math.abs(table.y + table.height / 2 - canvas.y - canvas.height / 2)
  })).toBeLessThan(6).catch(async error => {
    const diagnostic = await page.evaluate(() => {
      const canvas = document.querySelector('.flow-wrap')!
      const flow = document.querySelector('.react-flow')!
      const table = document.querySelector('.react-flow__node[data-id="table_orders"]')!
      const viewport = document.querySelector('.react-flow__viewport')!
      const bounds = (node: Element) => { const rect = node.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height } }
      return { canvas: bounds(canvas), flow: bounds(flow), table: bounds(table), viewport: getComputedStyle(viewport).transform, tableTransform: (table as HTMLElement).style.transform }
    })
    console.log('Focus diagnostic', JSON.stringify(diagnostic))
    await test.info().attach('focus-diagnostic', { body: JSON.stringify(diagnostic, null, 2), contentType: 'application/json' })
    await page.screenshot({ path: 'test-results/premium-focus-diagnostic.png', animations: 'disabled' })
    throw error
  })
  await capture(page, 'erd-24-working-zoom')
  await page.getByRole('button', { name: 'Clear table focus' }).click()
  const heading = page.locator('.react-flow__node[data-id="table_orders"] .table-node-head')
  const box = await heading.boundingBox()
  expect(box).not.toBeNull()
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await page.mouse.down()
  await page.mouse.move(box!.x + box!.width / 2 + 42, box!.y + box!.height / 2 + 26, { steps: 12 })
  await page.mouse.up()
  const moved = await downloadProject(page)
  expect(moved.schema.tables.find(table => table.id === 'table_orders')!.position).not.toEqual(arranged.schema.tables.find(table => table.id === 'table_orders')!.position)
  expect(moved.schema.tables.filter(table => table.id !== 'table_orders').map(table => table.position)).toEqual(arranged.schema.tables.filter(table => table.id !== 'table_orders').map(table => table.position))
  await expect.poll(async () => (await inspectGeometry(page)).routes.reduce((total, route) => total + route.bodyIntersections, 0)).toBe(0)

  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.locator('.save-indicator')).toHaveText('Saved locally')
  await page.reload()
  await expect(page.locator('.table-node')).toHaveCount(24)
  const restored = await downloadProject(page)
  expect(restored.id).toBe(project.id)
  expect(restored.schema.tables.map(table => table.position)).toEqual(moved.schema.tables.map(table => table.position))
  expect(restored.schema.relationships).toEqual(project.schema.relationships)
  await page.getByLabel('Export diagram', { exact: true }).click()
  const svgPending = page.waitForEvent('download')
  await page.getByRole('button', { name: /SVG · full diagram/i }).click()
  const svg = await svgPending; const svgFile = await svg.path()
  expect(svgFile).not.toBeNull()
  const content = await readFile(svgFile!, 'utf8')
  expect(content).toContain('<svg')
  expect(content).toContain('ticket_messages')
  expect(content).not.toContain('diagram-toolbar')
  expect(browserErrors).toEqual([])
})

test('keeps all workspaces within a mobile page and honors reduced motion', async ({ page }) => {
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await startWorkspace(page)
  await loadExample(page, 'commerce')
  await expect(page.locator('.table-node')).toHaveCount(6)
  const motionDurations = await page.getByRole('button', { name: 'Save', exact: true }).evaluate(button => {
    const style = getComputedStyle(button)
    return [...style.transitionDuration.split(','), ...style.animationDuration.split(',')].map(value => parseFloat(value))
  })
  expect(Math.max(...motionDurations)).toBeLessThanOrEqual(.01)
  await capture(page, 'mobile-design-dark')
  for (const tab of ['Explain', 'Analyze', 'Compare'] as const) {
    await page.getByRole('tab', { name: tab, exact: true }).click()
    await expect(page.getByRole('tab', { name: tab, exact: true })).toHaveAttribute('aria-selected', 'true')
    if (tab === 'Compare') await expect(page.getByRole('button', { name: /save current version/i })).toBeInViewport({ ratio: .95 })
    await capture(page, `mobile-${tab.toLowerCase()}-dark`)
  }
  await page.getByRole('button',{name:'Appearance settings',exact:true}).click(); await page.getByRole('radio',{name:'Light Studio',exact:true}).click(); await page.getByRole('button',{name:'Close Appearance settings'}).click()
  await page.getByRole('tab', { name: 'Design', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible()
  await capture(page, 'mobile-design-light')
  await page.getByRole('button', { name: 'Open projects' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await capture(page, 'mobile-projects-light')
})
