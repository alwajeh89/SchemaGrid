import { test, expect, type Page } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { organizationProject } from './fixtures/highDegree'
import { stressProject } from './fixtures/stress'
import { THEMES, THEME_IDS } from '../src/lib/themes'

async function load(page: Page, degree: number, sameSide = false) {
  await page.getByLabel('Import project file').setInputFiles({ name: 'organization.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(organizationProject(degree, sameSide))) })
  await expect(page.locator('.table-node')).toHaveCount(degree + 1)
  await expect(page.locator('.layout-progress')).toHaveCount(0)
  await expect(page.locator('.relationship-path')).toHaveCount(degree)
  await page.getByLabel('Search tables').fill('organization'); await page.getByLabel('Search tables').press('Enter')
  await expect(page.locator('.table-node.selected')).toContainText('organization')
  await expect(page.locator('.search-navigation-status')).toHaveText('Centered on organization')
}
async function model(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/stores/useAppStore.ts'; const { useAppStore } = await import(path); const state = useAppStore.getState()
    return { schema: state.schema, projectId: state.projectId, past: state.past, future: state.future, diagram: state.diagram }
  })
}
async function fieldAnchors(page: Page) {
  const result = await page.evaluate(async () => {
    const path = '/src/stores/useAppStore.ts'; const { useAppStore } = await import(path)
    const errors: string[] = []; let maxError = 0
    const zoom = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform).a
    for (const edge of useAppStore.getState().schema.relationships) {
      const group = [...document.querySelectorAll('.react-flow__edge')].find(node => node.getAttribute('data-id') === edge.id)!
      const path = group?.querySelector<SVGPathElement>('.relationship-path'); if (!path) { errors.push(`Missing ${edge.id}`); continue }
      for (const endpoint of ['source', 'target'] as const) {
        const columnId = endpoint === 'source' ? edge.sourceColumnId : edge.targetColumnId
        const tableId = endpoint === 'source' ? edge.sourceTableId : edge.targetTableId
        const table = [...document.querySelectorAll('.react-flow__node')].find(node => node.getAttribute('data-id') === tableId)!
        const row = [...table.querySelectorAll('.table-col')].find(node => node.getAttribute('data-column-id') === columnId)!
        const handle = [...table.querySelectorAll('[data-handleid]')].find(node => node.getAttribute('data-handleid')?.startsWith(`${columnId}:${endpoint}-`) && node.getAttribute('data-handleid')?.endsWith(`:${edge.id}`))!
        const rect = row.getBoundingClientRect(), handleRect = handle.getBoundingClientRect()
        const point = path.getPointAtLength(endpoint === 'source' ? 0 : path.getTotalLength()).matrixTransform(path.getScreenCTM()!)
        maxError = Math.max(maxError, Math.hypot(point.x - handleRect.x - handleRect.width / 2, point.y - handleRect.y - handleRect.height / 2) / zoom)
        if (point.y < rect.top - .75 || point.y > rect.bottom + .75) errors.push(`Wrong field ${edge.id}:${endpoint}`)
      }
    }
    return { errors, maxError }
  })
  expect(result.errors).toEqual([]); expect(result.maxError).toBeLessThan(1.5)
}
async function download(page: Page, format: 'svg' | 'png') {
  const summary = page.getByLabel('Export diagram', { exact: true })
  if (!await summary.evaluate(node => node.parentElement!.hasAttribute('open'))) await summary.click()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: format === 'svg' ? /SVG · full diagram/ : /PNG · full diagram/ }).click()
  const bytes = await readFile((await (await pending).path())!)
  if (await summary.evaluate(node => node.parentElement!.hasAttribute('open'))) await summary.click()
  return bytes
}
async function metrics(page: Page) {
  return page.evaluate(async () => {
    const storePath = '/src/stores/useAppStore.ts', routerPath = '/src/features/erd-editor/routing.ts', visualsPath = '/src/features/erd-editor/diagramVisuals.ts'
    const [{ useAppStore }, router, presentation] = await Promise.all([import(storePath), import(routerPath), import(visualsPath)])
    const state = useAppStore.getState(), schema = { ...state.schema, tables: state.schema.tables.map((table: typeof state.schema.tables[number]) => ({ ...table, position: { ...table.position, x: table.position.x + .017 } })) }
    const started = performance.now(), routing = router.prepareSchemaRouting(schema.tables, schema.relationships, 'balanced', 24), routingMs = performance.now() - started
    const visuals = presentation.prepareRelationshipVisuals(schema, routing)
    const geometryPath = '/src/features/erd-editor/geometry.ts'; const geometry = await import(geometryPath)
    const hub = schema.tables.find((table: typeof schema.tables[number]) => table.id === 'organization')
    const previewStart = performance.now(); geometry.previewDragRouting(schema, routing, hub.id, { x: hub.position.x + 8, y: hub.position.y + 6 }, { direction: 'balanced', spacing: 88, clearance: 24 }); const localRoutingMs = performance.now() - previewStart
    const occupied: Array<{ a: { x: number; y: number }; b: { x: number; y: number } }> = []
    const previous: Array<{ id: string; segment: typeof occupied[number] }> = []
    let unintendedOverlaps = 0, sharedThroatOverlaps = 0
    let overlaps = 0, crossings = 0, length = 0, bends = 0, nodeHits = 0, markerPairs = 0, markerNodeHits = 0, markerRouteHits = 0, suppressed = 0, maxStretch = 0
    const markers = schema.relationships.map((edge: typeof schema.relationships[number]) => visuals.get(edge.id).targetMarker)
    let minimumMarkerGap = Infinity
    for (const edge of schema.relationships) {
      const route = routing.routes.get(edge.id), port = routing.ports.get(edge.id)
      if (route.blocked) throw new Error(`Blocked ${edge.id}`)
      const m = router.routeMetrics(route.points, routing.obstacles, 0, occupied)
      overlaps += m.overlappingParallelSegments; crossings += m.crossings; length += m.totalLength; bends += m.bends; nodeHits += m.nodeIntersections
      for (const segment of router.routeSegments(route.points)) for (const other of previous) if (router.routeMetrics([segment.a, segment.b], [], 0, [other.segment]).overlaps) {
        if (router.isSharedFieldThroat(segment, other.segment, port.target, routing.ports.get(other.id).target)) sharedThroatOverlaps++
        else unintendedOverlaps++
      }
      previous.push(...router.routeSegments(route.points).map((segment: typeof occupied[number]) => ({ id: edge.id, segment })))
      maxStretch = Math.max(maxStretch, m.totalLength / Math.max(1, Math.abs(port.source.point.x - port.target.point.x) + Math.abs(port.source.point.y - port.target.point.y)))
      occupied.push(...router.routeSegments(route.points))
    }
    markers.forEach((marker: typeof markers[number], index: number) => {
      if (marker.suppressed) suppressed++
      for (const other of markers.slice(index + 1)) { if (presentation.visualBoundsIntersect(marker.bounds, other.bounds)) markerPairs++; const a = marker.bounds, b = other.bounds; minimumMarkerGap = Math.min(minimumMarkerGap, Math.hypot(Math.max(0, a.x - b.x - b.width, b.x - a.x - a.width), Math.max(0, a.y - b.y - b.height, b.y - a.y - a.height))) }
      for (const obstacle of routing.obstacles) if (presentation.visualBoundsIntersect(marker.bounds, obstacle)) markerNodeHits++
      for (const edge of schema.relationships) if (visuals.get(edge.id).targetMarker !== marker && visuals.get(edge.id).visibleSegments.some((segment: typeof occupied[number]) => presentation.markerIntersectsSegment(marker, segment.a, segment.b))) markerRouteHits++
    })
    return { relationships: schema.relationships.length, constrained: routing.constrained.length, groupingUi: document.querySelectorAll('.connection-bundle, .bundle-panel').length, routingMs, localRoutingMs, overlaps, sharedThroatOverlaps, unintendedOverlaps, crossings, length, bends, nodeHits, markerPairs, markerNodeHits, markerRouteHits, suppressed, minimumMarkerGap, maxStretch }
  })
}

test('organization high-degree distribution remains traceable and exportable', async ({ page }) => {
  test.setTimeout(120000)
  const baseline = process.env.HIGH_DEGREE_BASELINE === '1'
  if (baseline && (await readFile('src/features/erd-editor/routing.ts', 'utf8')).includes('FAN_OUT_SETTINGS')) throw new Error('Refusing to overwrite pre-repair evidence.')
  const folder = baseline ? 'qa-results/screenshots/high-degree-before' : 'qa-results/screenshots/high-degree'
  await page.setViewportSize({ width: 1600, height: 1000 }); await page.goto('/'); await page.getByRole('button', { name: /start designing/i }).click()
  const results = []
  for (const degree of [2, 5, 10, 20]) {
    await load(page, degree, true)
    const result = await metrics(page); results.push({ degree, ...result }); console.log('ORGANIZATION', JSON.stringify(results.at(-1)))
    expect(result.nodeHits).toBe(0); expect(result.markerNodeHits).toBe(0)
    if (!baseline) {
      expect(result.markerPairs).toBe(0); expect(result.markerRouteHits).toBe(0); expect(result.suppressed).toBe(0)
      expect(result.unintendedOverlaps).toBe(0); expect(result.crossings).toBe(0); expect(result.maxStretch).toBeLessThan(1.15)
      if (degree >= 5) expect(result.minimumMarkerGap).toBeGreaterThanOrEqual(12 - .01)
      // Every reference keeps its own fan slot and symbol; nothing is collapsed at any degree.
      expect(result.constrained).toBe(0); expect(result.groupingUi).toBe(0)
      await fieldAnchors(page)
    }
    await page.screenshot({ path: `${folder}/organization-${degree}-normal.png`, animations: 'disabled' })
    if (degree === 5 || degree === 20) { await page.getByRole('button', { name: 'Zoom in', exact: true }).click(); await page.waitForTimeout(220); await page.screenshot({ path: `${folder}/organization-${degree}-high.png`, animations: 'disabled' }) }
  }
  await load(page, 5)
  await page.screenshot({ path: `${folder}/organization-reference.png`, animations: 'disabled' })
  await mkdir(folder, { recursive: true }); await writeFile(`${folder}/metrics.json`, JSON.stringify(results, null, 2))
})

test('shared-field fans retain selection, themes, native exports, drag history and persisted identity', async ({ page }) => {
  test.setTimeout(120000)
  await page.setViewportSize({ width: 1600, height: 1000 }); await page.goto('/'); await page.getByRole('button', { name: /start designing/i }).click(); await load(page, 5)
  const original = await model(page)
  const paths = await page.locator('.relationship-path').evaluateAll(nodes => nodes.map(node => node.getAttribute('d')))
  for (const theme of THEME_IDS) {
    const before = await model(page)
    await page.getByRole('button', { name: 'Appearance settings', exact: true }).click()
    await page.getByRole('radio', { name: THEMES[theme].name, exact: true }).click()
    await page.getByRole('button', { name: 'Close Appearance settings' }).click()
    expect(await model(page)).toEqual(before)
    expect(await page.locator('.relationship-path').evaluateAll(nodes => nodes.map(node => node.getAttribute('d')))).toEqual(paths)
    await fieldAnchors(page)
    const browser = await page.locator('.react-flow__edge').evaluateAll(nodes => nodes.map(node => ({ id: node.getAttribute('data-id'), path: node.querySelector('.relationship-path')?.getAttribute('d'), marker: node.querySelector('.cardinality-mark')?.getAttribute('d') })))
    const svg = (await download(page, 'svg')).toString('utf8')
    const exported = await page.evaluate(svg => {
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
      return { invalid: !!doc.querySelector('parsererror'), edges: [...doc.querySelectorAll('[data-relationship-id]')].map(node => ({ id: node.getAttribute('data-relationship-id'), path: node.querySelector('[data-route]')?.getAttribute('d'), marker: node.querySelector('[data-marker]')?.getAttribute('d') })), colors: [...doc.querySelectorAll('[data-route]')].map(node => node.getAttribute('stroke')) }
    }, svg)
    expect(exported.invalid).toBe(false); expect(exported.edges).toEqual(browser); expect(exported.colors.every(color => color === THEMES[theme].palette.edge)).toBe(true)
    const png = await download(page, 'png'); expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    await page.evaluate(async base64 => { const image = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), character => character.charCodeAt(0))], { type: 'image/png' })); if (!image.width || !image.height) throw new Error('Empty PNG'); image.close() }, png.toString('base64'))
    const point = await page.locator('.react-flow__edge[data-id="org_fk_00"] .relationship-path').evaluate((path: SVGPathElement) => {
      const rect = document.querySelector('.react-flow')!.getBoundingClientRect()
      for (let distance = path.getTotalLength() - 40; distance > 36; distance -= 8) {
        const point = path.getPointAtLength(distance).matrixTransform(path.getScreenCTM()!)
        const hit = document.elementFromPoint(point.x, point.y)
        if (point.x > rect.left + 12 && point.x < rect.right - 12 && point.y > rect.top + 12 && point.y < rect.bottom - 12 && hit?.closest('.react-flow__edge')?.getAttribute('data-id') === 'org_fk_00') return { x: point.x, y: point.y }
      }
      throw new Error('No selectable segment of organization relationship in viewport')
    })
    await page.mouse.move(point.x, point.y)
    await expect(page.locator('.react-flow__edge[data-id="org_fk_00"] .relationship-path.hovered')).toHaveCount(1)
    await page.mouse.click(point.x, point.y); await page.mouse.move(10, 10)
    await expect(page.locator('.relationship-path.selected')).toHaveCount(1)
    await expect(page.locator('.inspector')).toContainText('fk_integration_configs_organization')
    await expect(page.locator('.table-col.connection-highlight')).toHaveCount(2)
    await page.screenshot({ path: `qa-results/screenshots/endpoint-allocation/${theme}-selected.png`, animations: 'disabled' })
    await page.locator('.react-flow__pane').click({ position: { x: 15, y: 15 } })
  }
  const beforeDrag = await model(page), box = await page.locator('.react-flow__node[data-id="organization"] .table-node-head').boundingBox()
  expect(box).not.toBeNull(); await page.mouse.move(box!.x + box!.width / 2, box!.y + 15); await page.mouse.down()
  await page.mouse.move(box!.x + box!.width / 2 + 18, box!.y + 27, { steps: 8 }); await page.mouse.up()
  const dragged = await model(page)
  expect(dragged.schema.tables[0].position).not.toEqual(beforeDrag.schema.tables[0].position)
  expect(dragged.schema.tables.slice(1)).toEqual(beforeDrag.schema.tables.slice(1)); expect(dragged.schema.relationships).toEqual(original.schema.relationships)
  await fieldAnchors(page)
  await page.getByRole('button', { name: /Undo/ }).click(); expect((await model(page)).schema).toEqual(beforeDrag.schema)
  await page.getByRole('button', { name: /Redo/ }).click(); expect((await model(page)).schema).toEqual(dragged.schema)
  await page.getByRole('button', { name: 'Auto layout', exact: true }).click(); await expect(page.locator('.layout-progress')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Auto layout', exact: true })).toBeEnabled(); await fieldAnchors(page)
  await expect(page.locator('.save-indicator')).toHaveText('Saved locally')
  const saved = await model(page); await page.reload(); await expect(page.locator('.table-node')).toHaveCount(6)
  const restored = await model(page); expect(restored.schema).toEqual(saved.schema); expect(restored.projectId).toBe(original.projectId); await fieldAnchors(page)
})

test('100-table stress geometry remains field-accurate at normal and high zoom', async ({ page }) => {
  test.setTimeout(90000)
  await page.setViewportSize({ width: 1600, height: 1000 }); await page.goto('/'); await page.getByRole('button', { name: /start designing/i }).click()
  const project = stressProject(100)
  await page.getByLabel('Import project file').setInputFiles({ name: 'stress-100.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) })
  await expect(page.locator('.table-node')).toHaveCount(100); await expect(page.locator('.relationship-path')).toHaveCount(project.schema.relationships.length)
  const layoutStart = Date.now()
  await page.getByRole('button', { name: 'Auto layout', exact: true }).click()
  // ELK has a 15-second worker budget; the default 5-second assertion timeout
  // incorrectly classifies a still-running cold worker as failed under load.
  await expect(page.getByRole('button', { name: 'Auto layout', exact: true })).toBeEnabled({ timeout: 20000 })
  console.log('100-table cold Auto Layout including render:', Date.now() - layoutStart, 'ms')
  const arranged = await model(page)
  expect(arranged.past).toHaveLength(1)
  expect(arranged.schema.tables.map(table => table.position)).not.toEqual(project.schema.tables.map(table => table.position))
  await page.getByRole('button', { name: 'Reset view', exact: true }).click(); await page.waitForTimeout(270)
  await fieldAnchors(page); await page.screenshot({ path: 'qa-results/screenshots/endpoint-allocation/stress-100-fit.png', animations: 'disabled' })
  await page.getByLabel('Search tables').fill('entity_0'); await page.getByLabel('Search tables').press('Enter'); await page.waitForTimeout(270)
  await page.screenshot({ path: 'qa-results/screenshots/endpoint-allocation/stress-100-normal.png', animations: 'disabled' })
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click(); await page.waitForTimeout(220)
  await fieldAnchors(page); await page.screenshot({ path: 'qa-results/screenshots/endpoint-allocation/stress-100-high.png', animations: 'disabled' })
})
