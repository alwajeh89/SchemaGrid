import { expect, test, type Page } from '@playwright/test'
import type { SchemaProject } from '../src/models/schema'
import { organizationScreenshotProject } from './fixtures/highDegree'
import { stressProject } from './fixtures/stress'
import { rendered } from './helpers/diagram'

// Reset View is a camera operation: it must center the drawn diagram in the visible canvas, the same
// way every time, and never move a table. These tests read the real React Flow transform and the
// rendered geometry instead of trusting that a button was clicked.

async function start(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/')
  await page.getByRole('button', { name: /explore an example/i }).click()
  // The first diagram of a fresh dev server includes the layout engine's cold start.
  await expect(page.locator('.table-node')).toHaveCount(6, { timeout: 30000 }); await rendered(page)
}
async function importProject(page: Page, project: SchemaProject) {
  await page.getByLabel('Import project file').setInputFiles({ name: `${project.id}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) })
  await expect(page.locator('.table-node')).toHaveCount(project.schema.tables.length, { timeout: 60000 }); await rendered(page)
}
/** The viewport transform once it has stopped changing (covers animated and instant moves). */
function settledTransform(page: Page) {
  return page.evaluate(() => new Promise<string>(resolve => { let last = '', stable = 0; const tick = () => { const now = document.querySelector<HTMLElement>('#erd-export .react-flow__viewport')!.style.transform; stable = now === last ? stable + 1 : 0; last = now; if (stable >= 4) resolve(now); else requestAnimationFrame(tick) }; requestAnimationFrame(tick) }))
}
/** Offset between the center of everything drawn (tables and routes) and the center of the canvas. */
function centering(page: Page) {
  return page.evaluate(() => {
    const pane = document.querySelector('#erd-export .react-flow')!.getBoundingClientRect()
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
    for (const element of document.querySelectorAll('#erd-export .react-flow__node, #erd-export .relationship-path')) { const box = element.getBoundingClientRect(); if (!box.width && !box.height) continue; left = Math.min(left, box.left); top = Math.min(top, box.top); right = Math.max(right, box.right); bottom = Math.max(bottom, box.bottom) }
    return { dx: (left + right) / 2 - (pane.left + pane.width / 2), dy: (top + bottom) / 2 - (pane.top + pane.height / 2), inside: left >= pane.left - 1 && right <= pane.right + 1 && top >= pane.top - 1 && bottom <= pane.bottom + 1, paneWidth: pane.width }
  })
}
function model(page: Page) {
  return page.evaluate(async () => { const path = '/src/stores/useAppStore.ts'; const { useAppStore } = await import(path); const state = useAppStore.getState(); return { positions: JSON.stringify(state.schema.tables.map((table: { position: unknown }) => table.position)), relationships: JSON.stringify(state.schema.relationships), past: state.past.length } })
}
/** Clicks Reset View and asserts the diagram is centered, fully visible, and that nothing moved. */
async function resetAndExpectCentered(page: Page, label: string) {
  const before = await model(page)
  await page.getByRole('button', { name: 'Reset view', exact: true }).click()
  const transform = await settledTransform(page)
  const result = await centering(page)
  expect(Math.abs(result.dx), `${label}: horizontal offset`).toBeLessThanOrEqual(2)
  expect(Math.abs(result.dy), `${label}: vertical offset`).toBeLessThanOrEqual(2)
  expect(result.inside, `${label}: whole diagram visible`).toBe(true)
  expect(await model(page), `${label}: Reset View changes only the camera`).toEqual(before)
  return { transform, ...result }
}
async function panFarAway(page: Page) {
  const pane = (await page.locator('#erd-export .react-flow__pane').boundingBox())!
  await page.mouse.move(pane.x + 14, pane.y + pane.height - 14); await page.mouse.down(); await page.mouse.move(pane.x + pane.width - 14, pane.y + 14, { steps: 6 }); await page.mouse.up()
  for (let index = 0; index < 2; index++) await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await settledTransform(page)
}

test('Reset View centers the current diagram in the visible canvas through every workflow, without drift', async ({ page }) => {
  test.setTimeout(150000)
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
  await start(page)
  // No Mini Map anywhere; the compact controls replace it.
  await expect(page.locator('.react-flow__minimap, .minimap-shell')).toHaveCount(0)
  for (const name of ['Zoom in', 'Zoom out', 'Reset view', 'Auto layout']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible()

  const generated = await resetAndExpectCentered(page, 'after generation')
  await panFarAway(page)
  expect((await centering(page)).inside).toBe(false)
  const afterPan = await resetAndExpectCentered(page, 'after extreme pan and zoom')
  expect(afterPan.transform, 'same bounds and canvas give the same camera').toBe(generated.transform)
  for (let index = 0; index < 3; index++) expect((await resetAndExpectCentered(page, `repeat ${index + 1}`)).transform).toBe(generated.transform)
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click(); await page.getByRole('button', { name: 'Zoom out', exact: true }).click()
  expect((await resetAndExpectCentered(page, 'after zooming out')).transform).toBe(generated.transform)

  // Selecting a relationship opens the inspector beside the canvas: the canvas narrows, Reset View follows.
  await page.locator('.react-flow__edge').first().focus(); await page.locator('.react-flow__edge').first().press('Enter')
  await expect(page.getByRole('region', { name: 'Relationship inspector' })).toBeVisible()
  await resetAndExpectCentered(page, 'relationship selected')
  const withInspector = await centering(page)
  await page.getByRole('button', { name: 'Close inspector' }).click(); await expect(page.locator('.inspector')).toHaveCount(0)
  const closed = await resetAndExpectCentered(page, 'inspector closed')
  expect(closed.paneWidth).toBeGreaterThan(withInspector.paneWidth)
  await page.locator('.table-node-head').first().click(); await expect(page.getByRole('region', { name: 'Table inspector' })).toBeVisible()
  await resetAndExpectCentered(page, 'inspector reopened')

  // Panel resize and browser resize: the current canvas size is used.
  const separator = page.getByRole('separator', { name: 'Resize JSON panel' }); await separator.focus()
  for (let index = 0; index < 4; index++) await page.keyboard.press('ArrowRight')
  await resetAndExpectCentered(page, 'JSON panel resized')
  await page.setViewportSize({ width: 1024, height: 768 }); await rendered(page)
  await resetAndExpectCentered(page, 'browser resized')
  await page.setViewportSize({ width: 1440, height: 900 }); await rendered(page)

  // Dragging a table changes the bounds; Reset View uses the new position.
  const head = (await page.locator('.table-node-head').nth(1).boundingBox())!
  await page.mouse.move(head.x + 40, head.y + head.height / 2); await page.mouse.down(); await page.mouse.move(head.x + 360, head.y + head.height / 2 + 200, { steps: 10 }); await page.mouse.up(); await rendered(page)
  await resetAndExpectCentered(page, 'after dragging a table')

  // Auto Layout repositions tables (that is its job); Reset View then frames the new arrangement.
  await page.getByRole('button', { name: 'Auto layout', exact: true }).click(); await expect(page.getByRole('button', { name: 'Auto layout', exact: true })).toBeEnabled(); await rendered(page)
  const laidOut = await resetAndExpectCentered(page, 'after Auto Layout')

  // Theme switching never moves the camera.
  await page.getByRole('button', { name: 'Appearance settings', exact: true }).click(); await page.getByRole('radio', { name: 'Light Studio', exact: true }).click(); await page.getByRole('button', { name: 'Close Appearance settings' }).click()
  expect(await settledTransform(page)).toBe(laidOut.transform)
  expect((await resetAndExpectCentered(page, 'after theme switch')).transform).toBe(laidOut.transform)

  // A restored project frames the same way.
  await page.waitForTimeout(900); await page.reload(); await expect(page.locator('.table-node')).toHaveCount(6); await rendered(page)
  await panFarAway(page)
  await resetAndExpectCentered(page, 'after reload')
  expect(errors).toEqual([])
})

// One test per size: each diagram gets its own page and budget.
async function startEmpty(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/'); await page.getByRole('button', { name: /start designing/i }).click()
}
for (const count of [1, 2, 5, 24, 50, 100]) test(`Reset View frames a ${count}-table diagram, the same way every time`, async ({ page }) => {
  test.setTimeout(120000)
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
  await startEmpty(page); await importProject(page, stressProject(count))
  await expect(page.getByRole('button', { name: 'Zoom in', exact: true }), `canvas controls present (page errors: ${errors.join(' | ')})`).toBeVisible()
  await panFarAway(page)
  expect(errors).toEqual([])
  const first = await resetAndExpectCentered(page, `${count} tables`)
  expect((await resetAndExpectCentered(page, `${count} tables, again`)).transform).toBe(first.transform)
  const zoom = Number(/scale\(([\d.]+)\)/.exec(first.transform)![1])
  expect(zoom, 'small diagrams are not magnified beyond 100%').toBeLessThanOrEqual(1)
})

test('Reset View frames the diagram after Make Room', async ({ page }) => {
  await startEmpty(page); await importProject(page, organizationScreenshotProject(10, 92))
  const makeRoom = page.getByRole('button', { name: 'Make room' })
  if (await makeRoom.isVisible()) { await makeRoom.click(); await rendered(page) }
  await resetAndExpectCentered(page, 'after Make Room')
})

test('Reset View completes the animated camera move at the same centered position', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/')
  await page.getByRole('button', { name: /explore an example/i }).click(); await expect(page.locator('.table-node')).toHaveCount(6); await rendered(page)
  await panFarAway(page)
  const animated = await resetAndExpectCentered(page, 'animated')
  await page.getByRole('button', { name: 'Reset view', exact: true }).click(); await page.getByRole('button', { name: 'Reset view', exact: true }).click()
  expect(await settledTransform(page), 'double click mid-animation lands on the same camera').toBe(animated.transform)
})

test('an empty diagram has no camera to reset and raises no errors', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
  await page.goto('/'); await page.getByRole('button', { name: /start designing/i }).click()
  page.on('dialog', dialog => void dialog.accept())
  await page.keyboard.press('Control+k'); await page.getByRole('combobox', { name: 'Search commands' }).fill('Create Project'); await page.keyboard.press('Enter')
  await expect(page.getByText('No tables yet')).toBeVisible()
  await expect(page.locator('#erd-export .react-flow')).toHaveCount(0)
  await page.keyboard.press('Control+k'); await page.getByRole('combobox', { name: 'Search commands' }).fill('Reset View')
  await expect(page.getByRole('option', { name: 'Reset View', exact: true })).toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('Escape')
  expect(errors).toEqual([])
})
