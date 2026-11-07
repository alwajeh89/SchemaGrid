import { expect, test } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { organizationProject, organizationScreenshotProject } from './fixtures/highDegree'
import { THEMES, THEME_IDS } from '../src/lib/themes'
import { audit, download, followEach, saved } from './helpers/diagram'

const evidence = 'qa-results/screenshots/fully-visible'
const open = async (page: import('@playwright/test').Page, project: unknown, tables: number) => {
  await page.getByLabel('Import project file').setInputFiles({ name: 'hub.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) })
  await expect(page.locator('.table-node')).toHaveCount(tables); await expect(page.locator('.layout-progress')).toHaveCount(0)
}
const focusHub = async (page: import('@playwright/test').Page) => { await page.getByLabel('Search tables').fill('organization'); await page.getByLabel('Search tables').press('Enter'); await page.waitForTimeout(300) }
const bounds = (schema: { tables: Array<{ position: { x: number; y: number }; columns: unknown[] }> }) => {
  const xs = schema.tables.flatMap(table => [table.position.x, table.position.x + 304]), ys = schema.tables.flatMap(table => [table.position.y, table.position.y + 44 + table.columns.length * 32])
  return { width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
}

for (const degree of [3, 5, 10, 20]) test(`organization.id referenced by ${degree} FKs: every relationship visible through layout, zoom, drag, navigation, export and reload`, async ({ page }) => {
  test.setTimeout(180000)
  await mkdir(evidence, { recursive: true })
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
  await page.setViewportSize({ width: 1600, height: 1000 }); await page.goto('/'); await page.getByRole('button', { name: /start designing/i }).click()
  await open(page, organizationProject(degree, false), degree + 1)
  await focusHub(page)
  const imported = await saved(page), fixture = await audit(page)
  expect(fixture.constrained).toBe(0); expect(fixture.markerCollisions).toBe(0)
  // Auto Layout: corridors around the busy key; the diagram may grow, nothing collapses.
  await page.getByRole('button', { name: 'Auto layout', exact: true }).click(); await expect(page.getByRole('button', { name: 'Auto layout', exact: true })).toBeEnabled({ timeout: 60000 }); await expect(page.locator('.layout-progress')).toHaveCount(0)
  const laid = await saved(page)
  expect(laid.schema.relationships).toEqual(imported.schema.relationships)
  await focusHub(page)
  const normal = await audit(page); expect(normal.constrained).toBe(0); expect(normal.markerCollisions).toBe(0)
  if (normal.minGap !== null) expect(normal.minGap).toBeGreaterThanOrEqual(6.99)
  await page.screenshot({ path: `${evidence}/org-${degree}-normal.png`, animations: 'disabled' })
  for (let step = 0; step < 2; step++) { await page.getByRole('button', { name: 'Zoom in', exact: true }).click(); await page.waitForTimeout(220) }
  await audit(page); await page.screenshot({ path: `${evidence}/org-${degree}-high.png`, animations: 'disabled' })
  await page.getByRole('button', { name: 'Reset view', exact: true }).click(); await page.waitForTimeout(400)
  await audit(page); await page.screenshot({ path: `${evidence}/org-${degree}-fit.png`, animations: 'disabled' })
  // Navigation: frame the hub's neighborhood (all related tables), then follow each relationship.
  await page.evaluate(async () => { const path = '/src/stores/useAppStore.ts'; const { useAppStore } = await import(path); useAppStore.getState().selectTable('organization') })
  await page.getByRole('button', { name: 'Fit table neighborhood', exact: true }).click(); await page.waitForTimeout(400)
  const inView = await page.evaluate(() => { const pane = document.querySelector('#erd-export .flow-wrap')!.getBoundingClientRect(); return [...document.querySelectorAll('.react-flow__node')].filter(node => { const box = node.getBoundingClientRect(); return box.left >= pane.left - 2 && box.right <= pane.right + 2 && box.top >= pane.top - 2 && box.bottom <= pane.bottom + 2 }).length })
  expect(inView).toBe(degree + 1)
  await expect(page.locator('.table-node.dimmed')).toHaveCount(0)
  await followEach(page, laid.schema.relationships.slice(0, Math.min(degree, 5)).map(edge => edge.id))
  await page.keyboard.press('Escape'); await page.evaluate(async () => { const path = '/src/stores/useAppStore.ts'; const { useAppStore } = await import(path); useAppStore.getState().selectRelationship(undefined) })
  // Export: the complete diagram, one group per relationship with its own route and symbols.
  const svg = (await download(page, 'svg')).toString()
  expect(svg.match(/data-relationship-id=/g)).toHaveLength(degree); expect(svg).toContain(`data-relationship-count="${degree}"`)
  expect(svg.match(/data-marker="true" d="M/g)).toHaveLength(degree); expect(svg).not.toMatch(/data-connection-bundle|data-bundle-mode|<circle /)
  await download(page, 'png')
  // A manual drag keeps the user's intent: only the dragged table moves; every relationship stays drawn.
  await focusHub(page)
  const head = page.locator('.react-flow__node[data-id="organization"] .table-node-head'), box = (await head.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + 16); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 10, box.y + 30, { steps: 8 }); await page.mouse.up()
  const moved = await saved(page)
  expect(moved.schema.tables.filter(table => table.id !== 'organization')).toEqual(laid.schema.tables.filter(table => table.id !== 'organization'))
  expect(moved.past).toBe(laid.past + 1)
  await audit(page)
  await expect(page.locator('.save-indicator')).toHaveText('Saved locally'); await page.reload(); await expect(page.locator('.table-node')).toHaveCount(degree + 1); await expect(page.locator('.layout-progress')).toHaveCount(0)
  expect((await saved(page)).schema.tables.map(table => table.position)).toEqual(moved.schema.tables.map(table => table.position))
  await audit(page)
  expect(errors).toEqual([])
  await writeFile(`${evidence}/org-${degree}-metrics.json`, JSON.stringify({ degree, fixture, afterLayout: normal, bounds: { fixture: bounds(imported.schema), afterLayout: bounds(laid.schema) } }, null, 2))
})

test('a manually cramped hub is never collapsed: it is reported, and Make room opens a corridor without rearranging', async ({ page }) => {
  test.setTimeout(120000)
  await mkdir(evidence, { recursive: true })
  await page.setViewportSize({ width: 1600, height: 1000 }); await page.goto('/'); await page.getByRole('button', { name: /start designing/i }).click()
  await open(page, organizationScreenshotProject(10, 92), 11)
  await focusHub(page)
  const before = await saved(page), cramped = await audit(page)
  expect(cramped.constrained).toBeGreaterThan(0)
  const notice = page.getByRole('status', { name: 'Crowded relationships' }); await expect(notice).toBeVisible()
  await page.screenshot({ path: `${evidence}/cramped-10-before.png`, animations: 'disabled' })
  await notice.getByRole('button', { name: 'Make room' }).click()
  await expect(notice).toHaveCount(0)
  const after = await saved(page), opened = await audit(page)
  expect(opened.constrained).toBe(0); expect(opened.markerCollisions).toBe(0)
  // The hub stays where the user put it; the crowded side's column moves as one block.
  expect(after.schema.tables[0].position).toEqual(before.schema.tables[0].position)
  const shifts = new Set(after.schema.tables.slice(1).map((table, index) => JSON.stringify({ x: table.position.x - before.schema.tables[index + 1].position.x, y: table.position.y - before.schema.tables[index + 1].position.y })))
  expect(shifts.size).toBe(1)
  await page.screenshot({ path: `${evidence}/cramped-10-after.png`, animations: 'disabled' })
  await page.getByRole('button', { name: 'Undo', exact: true }).click(); expect((await saved(page)).schema.tables).toEqual(before.schema.tables)
})

test('fully visible relationships render and export identically in all four themes', async ({ page }) => {
  test.setTimeout(120000)
  await mkdir(evidence, { recursive: true })
  await page.setViewportSize({ width: 1600, height: 1000 }); await page.goto('/'); await page.getByRole('button', { name: /start designing/i }).click()
  await open(page, organizationProject(10, false), 11)
  await focusHub(page)
  const paths = await page.locator('.relationship-path').evaluateAll(nodes => nodes.map(node => node.getAttribute('d')))
  for (const theme of THEME_IDS) {
    await page.getByRole('button', { name: 'Appearance settings', exact: true }).click(); await page.getByRole('radio', { name: THEMES[theme].name, exact: true }).click(); await page.getByRole('button', { name: 'Close Appearance settings' }).click()
    expect(await page.locator('.relationship-path').evaluateAll(nodes => nodes.map(node => node.getAttribute('d')))).toEqual(paths)
    await audit(page); await page.screenshot({ path: `${evidence}/org-10-${theme}.png`, animations: 'disabled' })
    const svg = (await download(page, 'svg')).toString(); expect(svg).toContain(THEMES[theme].palette.edge); expect(svg.match(/data-relationship-id=/g)).toHaveLength(10)
  }
})
