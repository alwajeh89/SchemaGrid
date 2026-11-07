import { expect, test, type Page } from '@playwright/test'
import { stressProject } from './fixtures/stress'
import { organizationProject } from './fixtures/highDegree'
import { audit, download, saved } from './helpers/diagram'

const start = async (page: Page) => { await page.setViewportSize({ width: 1600, height: 1000 }); await page.goto('/'); await page.getByRole('button', { name: /start designing/i }).click() }
const importText = (page: Page, name: string, text: string) => page.getByLabel('Import project file').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) })

test('invalid JSON is rejected in the editor and keeps the current schema and history', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
  await start(page)
  await importText(page, 'hub.json', JSON.stringify(organizationProject(3)))
  await expect(page.locator('.table-node')).toHaveCount(4); await expect(page.locator('.layout-progress')).toHaveCount(0)
  const before = await saved(page)
  const editor = page.locator('.json-panel .monaco-editor').first(); await expect(editor).toBeVisible({ timeout: 30000 })
  await editor.click(); await page.keyboard.press('Control+A'); await page.keyboard.type('{"users": [ {"id": 1,, }')
  await expect(page.locator('.json-panel .editor-status-invalid')).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: 'Generate schema' }).click()
  await expect(page.locator('.toast-error')).toBeVisible()
  const after = await saved(page)
  expect(after.schema).toEqual(before.schema); expect(after.past).toBe(before.past)
  expect(errors).toEqual([])
})

test('corrupted, unsupported and oversized imports are refused without touching the open project', async ({ page }) => {
  test.setTimeout(120000)
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
  await start(page)
  await importText(page, 'hub.json', JSON.stringify(organizationProject(5)))
  await expect(page.locator('.table-node')).toHaveCount(6); await expect(page.locator('.layout-progress')).toHaveCount(0)
  const before = await saved(page), valid = JSON.stringify(organizationProject(5))
  for (const [name, text] of [['truncated.json', valid.slice(0, valid.length / 2)], ['other.json', JSON.stringify({ format: 'other' })], ['dangling.json', valid.replace('"targetColumnId":"organization:id"', '"targetColumnId":"missing"')], ['empty.json', ''], ['not-json.json', 'SELECT * FROM users;']] as const) {
    await importText(page, name, text)
    await expect(page.locator('.toast-error')).toBeVisible()
    const after = await saved(page)
    expect(after.projectId).toBe(before.projectId); expect(after.schema).toEqual(before.schema)
    // Clear the notice so the next refusal is observed on its own.
    await page.evaluate(async () => { const path = '/src/stores/useAppStore.ts'; const { useAppStore } = await import(path); useAppStore.getState().clearNotice() })
    await expect(page.locator('.toast-error')).toHaveCount(0)
  }
  await importText(page, 'huge.json', ' '.repeat(10_000_001))
  await expect(page.locator('.toast-error')).toContainText(/10 MB/)
  expect((await saved(page)).schema).toEqual(before.schema)
  expect(errors).toEqual([])
})

test('the app stays usable and says so when browser storage is unavailable', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { configurable: true, get() { return { open() { throw new DOMException('Storage disabled for this test', 'SecurityError') } } } }) })
  await start(page)
  await importText(page, 'hub.json', JSON.stringify(organizationProject(3)))
  await expect(page.locator('.table-node')).toHaveCount(4)
  await expect(page.locator('.save-indicator')).toHaveText('Save failed', { timeout: 15000 })
  // Editing still works: Auto layout runs and every relationship stays drawn.
  await page.getByRole('button', { name: 'Auto layout', exact: true }).click(); await expect(page.getByRole('button', { name: 'Auto layout', exact: true })).toBeEnabled({ timeout: 60000 })
  await audit(page)
  expect(errors).toEqual([])
})

test('hostile table and column names render as inert text everywhere', async ({ page }) => {
  const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss() })
  await start(page)
  const project = organizationProject(3)
  project.schema.tables[0].name = '<img src=x onerror="window.__xss=1">'
  project.schema.tables[1].columns[1].name = '<script>window.__xss=2</script>'
  await importText(page, 'hostile.json', JSON.stringify(project))
  await expect(page.locator('.table-node')).toHaveCount(4); await expect(page.locator('.layout-progress')).toHaveCount(0)
  await expect(page.locator('.table-node strong', { hasText: '<img src=x onerror="window.__xss=1">' })).toBeVisible()
  for (const tab of ['Explain', 'Analyze', 'Compare', 'Design']) { await page.getByRole('tab', { name: tab }).click(); await page.waitForTimeout(250) }
  const svg = (await download(page, 'svg')).toString()
  expect(svg).not.toMatch(/<img |<script>/)
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined()
  expect(await page.locator('img[src="x"], script:not([src])').evaluateAll(nodes => nodes.filter(node => node.textContent?.includes('__xss')).length)).toBe(0)
  expect(dialogs).toEqual([])
})

test('a 50-table diagram: Auto Layout, every relationship drawn, search, move, Make room if needed, export', async ({ page }) => {
  test.setTimeout(240000)
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
  await start(page)
  const project = stressProject(50)
  await importText(page, 'stress.json', JSON.stringify(project))
  await expect(page.locator('.table-node')).toHaveCount(50, { timeout: 60000 }); await expect(page.locator('.layout-progress')).toHaveCount(0, { timeout: 60000 })
  await page.getByRole('button', { name: 'Auto layout', exact: true }).click(); await expect(page.getByRole('button', { name: 'Auto layout', exact: true })).toBeEnabled({ timeout: 120000 })
  await page.getByRole('button', { name: 'Reset view', exact: true }).click(); await page.waitForTimeout(400)
  const laid = await audit(page)
  expect(laid.relationships).toBe(project.schema.relationships.length); expect(laid.constrained).toBe(0)
  await page.getByLabel('Search tables').fill('entity_25'); await page.getByLabel('Search tables').press('Enter'); await page.waitForTimeout(400)
  await page.getByRole('button', { name: 'Fit table neighborhood', exact: true }).click(); await page.waitForTimeout(400)
  const head = page.locator('.react-flow__node[data-id="t25"] .table-node-head'), box = (await head.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + 14); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 40, box.y + 50, { steps: 10 }); await page.mouse.up()
  const notice = page.getByRole('status', { name: 'Crowded relationships' })
  if (await notice.isVisible()) await notice.getByRole('button', { name: 'Make room' }).click()
  // A drop that leaves an endpoint without room for its symbol is reported as a move conflict (QA-010).
  const conflict = page.getByLabel('Move conflict')
  if (await conflict.isVisible()) await conflict.getByRole('button', { name: 'Fix Automatically' }).click()
  await audit(page)
  const svg = (await download(page, 'svg')).toString()
  expect(svg.match(/data-relationship-id=/g)).toHaveLength(project.schema.relationships.length)
  expect(svg.match(/data-table-id=/g)).toHaveLength(50)
  await download(page, 'png')
  expect(errors).toEqual([])
})
