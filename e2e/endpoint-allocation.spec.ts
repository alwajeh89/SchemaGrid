import { expect, test } from '@playwright/test'
import { organizationScreenshotProject } from './fixtures/highDegree'
import { THEMES, THEME_IDS } from '../src/lib/themes'
import { audit, download } from './helpers/diagram'

test('screenshot PK region keeps complete individual symbols; a cramped corridor is reported and opened locally', async ({ page }) => {
  test.setTimeout(150000)
  await page.setViewportSize({ width: 1600, height: 1000 }); await page.goto('/'); await page.getByRole('button', { name: /start designing/i }).click()
  for (const degree of [5, 10]) for (const gap of [148, 92]) {
    const fixture = organizationScreenshotProject(degree, gap)
    await page.getByLabel('Import project file').setInputFiles({ name: 'screenshot.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)) })
    await expect(page.locator('.table-node')).toHaveCount(degree + 1); await expect(page.locator('.relationship-path')).toHaveCount(degree); await expect(page.locator('.layout-progress')).toHaveCount(0)
    const focus = async () => { await page.getByLabel('Search tables').fill('organization'); await page.getByLabel('Search tables').press('Enter'); await page.waitForTimeout(280) }
    const check = async () => {
      const errors = await page.evaluate(async () => {
        const storePath = '/src/stores/useAppStore.ts', routingPath = '/src/features/erd-editor/routing.ts'
        const [{ useAppStore }, router] = await Promise.all([import(storePath), import(routingPath)])
        const state = useAppStore.getState(), routing = router.prepareSchemaRouting(state.schema.tables, state.schema.relationships, state.diagram.layoutDirection, state.diagram.edgeClearance)
        const errors: string[] = []
        for (const edge of state.schema.relationships) {
          const route = routing.routes.get(edge.id), port = routing.ports.get(edge.id).target, table = state.schema.tables.find(table => table.id === edge.targetTableId)
          if (route.blocked) errors.push('blocked')
          // Always on the PK row: a fanned endpoint leaves from the row center, an unfanned one from inside the row.
          if (Math.abs(port.point.y - router.relationshipAnchorPoint(table, edge.targetColumnId, port.side).y) > 13) errors.push('wrong PK row')
          if (port.fan && !route.markerAnchors?.target) errors.push('silent fan fallback')
        }
        return errors
      })
      expect(errors).toEqual([])
      return audit(page)
    }
    await focus(); const initial = await check(); console.log('SCREENSHOT ENDPOINTS', degree, gap, JSON.stringify(initial))
    if (gap === 148) { expect(initial.constrained).toBe(0); expect(initial.markerCollisions).toBe(0) }
    for (const zoom of ['normal', 'high']) { if (zoom === 'high') { await page.getByRole('button', { name: 'Zoom in', exact: true }).click(); await page.waitForTimeout(220) } await page.screenshot({ path: `qa-results/screenshots/endpoint-allocation/${degree}-${gap}-${zoom}.png`, animations: 'disabled' }) }
    if (gap === 92) {
      // Too little room for every fan: nothing is merged; the editor says so and can make room locally.
      expect(initial.constrained).toBeGreaterThan(0)
      const notice = page.getByRole('status', { name: 'Crowded relationships' }); await expect(notice).toBeVisible()
      await notice.getByRole('button', { name: 'Make room' }).click(); await expect(notice).toHaveCount(0)
      await focus(); const opened = await check(); expect(opened.constrained).toBe(0); expect(opened.markerCollisions).toBe(0)
      await page.screenshot({ path: `qa-results/screenshots/endpoint-allocation/${degree}-${gap}-room.png`, animations: 'disabled' })
      const svg = (await download(page, 'svg')).toString()
      expect(svg).toContain(`data-relationship-count="${degree}"`); expect(svg.match(/data-relationship-id=/g)).toHaveLength(degree); expect(svg).not.toContain('data-connection-bundle')
      if (degree === 5) for (const theme of THEME_IDS) {
        const paths = await page.locator('.relationship-path').evaluateAll(nodes => nodes.map(node => node.getAttribute('d')))
        await page.getByRole('button', { name: 'Appearance settings', exact: true }).click(); await page.getByRole('radio', { name: THEMES[theme].name, exact: true }).click(); await page.getByRole('button', { name: 'Close Appearance settings' }).click()
        expect(await page.locator('.relationship-path').evaluateAll(nodes => nodes.map(node => node.getAttribute('d')))).toEqual(paths)
        await check(); await page.screenshot({ path: `qa-results/screenshots/endpoint-allocation/room-${theme}.png`, animations: 'disabled' })
        expect((await download(page, 'svg')).toString()).toContain(THEMES[theme].palette.edge); await download(page, 'png')
      }
    }
    const head = page.locator('.react-flow__node[data-id="organization"] .table-node-head'), box = (await head.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + 15); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 8, box.y + 21, { steps: 8 }); await page.mouse.up()
    await check(); await page.screenshot({ path: `qa-results/screenshots/endpoint-allocation/${degree}-${gap}-drag-high.png`, animations: 'disabled' })
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click(); await page.waitForTimeout(220); await check(); await page.screenshot({ path: `qa-results/screenshots/endpoint-allocation/${degree}-${gap}-drag-normal.png`, animations: 'disabled' })
    await page.getByRole('button', { name: 'Auto layout', exact: true }).click(); await expect(page.getByRole('button', { name: 'Auto layout', exact: true })).toBeEnabled({ timeout: 60000 }); await expect(page.locator('.layout-progress')).toHaveCount(0)
    // Auto Layout gives every reference its own fan slot.
    await focus(); const afterLayout = await check(); expect(afterLayout.constrained).toBe(0); expect(afterLayout.markerCollisions).toBe(0); console.log('LAYOUT ENDPOINTS', degree, gap, JSON.stringify(afterLayout)); await page.screenshot({ path: `qa-results/screenshots/endpoint-allocation/${degree}-${gap}-layout-normal.png`, animations: 'disabled' })
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click(); await page.waitForTimeout(220); await check(); await page.screenshot({ path: `qa-results/screenshots/endpoint-allocation/${degree}-${gap}-layout-high.png`, animations: 'disabled' })
    const movedHead = (await head.boundingBox())!
    await page.mouse.move(movedHead.x + movedHead.width / 2, movedHead.y + 15); await page.mouse.down(); await page.mouse.move(movedHead.x + movedHead.width / 2 + 8, movedHead.y + 21, { steps: 8 }); await page.mouse.up()
    await check(); await page.screenshot({ path: `qa-results/screenshots/endpoint-allocation/${degree}-${gap}-layout-drag-high.png`, animations: 'disabled' })
  }
})
