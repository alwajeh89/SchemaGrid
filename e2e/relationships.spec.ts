import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { THEMES, THEME_IDS, type ThemeId } from '../src/lib/themes'
import type { SchemaProject } from '../src/models/schema'
import { stressProject } from './fixtures/stress'

function denseHub(): SchemaProject {
  const fixture = stressProject(10)
  fixture.id = 'dense-relationship-baseline'; fixture.name = 'Dense relationship hub'
  for (const relationship of fixture.schema.relationships.filter(edge => edge.id.startsWith('fk'))) {
    relationship.targetTableId = 't0'; relationship.targetColumnId = 't0_id'
  }
  return fixture
}

async function ready(page: Page, count: number) {
  await expect(page.locator('.table-node')).toHaveCount(count)
  await expect(page.locator('.layout-progress')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Auto layout', exact: true })).toBeEnabled()
  await expect.poll(() => page.evaluate(async () => {
    const path = '/src/stores/useAppStore.ts'; const { useAppStore } = await import(path)
    const state = useAppStore.getState()
    return !state.layoutPending && state.schema.relationships.length === document.querySelectorAll('.relationship-path').length
  })).toBe(true)
}

async function start(page: Page) {
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.goto('/'); await page.getByRole('button', { name: /explore an example/i }).click()
  await ready(page, 6)
}

async function importProject(page: Page, fixture: SchemaProject) {
  await page.getByLabel('Import project file').setInputFiles({ name: 'relationships.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)) })
  await ready(page, fixture.schema.tables.length)
}

async function model(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/stores/useAppStore.ts'; const { useAppStore } = await import(path)
    const state = useAppStore.getState()
    return { schema: state.schema, projectId: state.projectId, json: state.jsonInput, past: state.past, future: state.future, diagram: state.diagram }
  })
}

async function appearance(page: Page, theme: ThemeId) {
  await page.getByRole('button', { name: 'Appearance settings', exact: true }).click()
  await page.getByRole('radio', { name: THEMES[theme].name, exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
  await page.getByRole('button', { name: 'Close Appearance settings' }).click()
}

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `qa-results/screenshots/relationships/${name}.png`, animations: 'disabled' })
}

async function hoverVisibleRoute(page: Page) {
  const point = await page.evaluate(() => {
    const bounds = document.querySelector('.react-flow')!.getBoundingClientRect()
    const tables = [...document.querySelectorAll('.react-flow__node')].map(node => node.getBoundingClientRect())
    const labels = [...document.querySelectorAll('.relationship-label')].map(node => node.getBoundingClientRect())
    for (const path of document.querySelectorAll<SVGPathElement>('.relationship-path')) {
      const matrix = path.getScreenCTM(); if (!matrix) continue
      const length = path.getTotalLength()
      for (let distance = 36; distance < length - 36; distance += 8) {
        const point = path.getPointAtLength(distance).matrixTransform(matrix)
        if (point.x > bounds.left + 16 && point.x < bounds.right - 16 && point.y > bounds.top + 16 && point.y < bounds.bottom - 16
          && ![...tables, ...labels].some(rect => point.x > rect.left - 12 && point.x < rect.right + 12 && point.y > rect.top - 12 && point.y < rect.bottom + 12)
          // A fan throat belongs to several relationships; hover a point only one owns.
          && new Set(document.elementsFromPoint(point.x, point.y).map(element => element.closest('.react-flow__edge')?.getAttribute('data-id')).filter(Boolean)).size === 1
          && document.elementFromPoint(point.x, point.y)?.closest('.react-flow__edge')?.getAttribute('data-id') === path.closest('.react-flow__edge')!.getAttribute('data-id')) {
          return { x: point.x, y: point.y, id: path.closest('.react-flow__edge')!.getAttribute('data-id')! }
        }
      }
    }
    return null
  })
  expect(point).not.toBeNull()
  await page.mouse.move(point!.x, point!.y)
  return point!
}

async function fieldGeometry(page: Page) {
  return page.evaluate(async () => {
    const storePath = '/src/stores/useAppStore.ts'; const { useAppStore } = await import(storePath)
    const schema = useAppStore.getState().schema
    const viewport = document.querySelector('.react-flow__viewport')!
    const zoom = new DOMMatrix(getComputedStyle(viewport).transform).a
    const errors: string[] = []; let maximumEndpointError = 0; let bodyIntersections = 0; let markerNodeIntersections = 0
    const tables = [...document.querySelectorAll('.react-flow__node')].map(node => node.getBoundingClientRect())
    for (const relationship of schema.relationships) {
      const group = [...document.querySelectorAll('.react-flow__edge')].find(node => node.getAttribute('data-id') === relationship.id)
      const path = group?.querySelector<SVGPathElement>('.relationship-path')
      if (!path) { errors.push(`Missing route ${relationship.id}`); continue }
      const matrix = path.getScreenCTM()!; const length = path.getTotalLength()
      for (const [endpoint, distance] of [['source', 0], ['target', length]] as const) {
        const columnId = endpoint === 'source' ? relationship.sourceColumnId : relationship.targetColumnId
        const tableId = endpoint === 'source' ? relationship.sourceTableId : relationship.targetTableId
        const table = [...document.querySelectorAll('.react-flow__node')].find(node => node.getAttribute('data-id') === tableId)!
        const row = [...table.querySelectorAll('.table-col')].find(node => node.getAttribute('data-column-id') === columnId)
        const handle = [...table.querySelectorAll('[data-handleid]')].find(node => node.getAttribute('data-handleid')?.startsWith(`${columnId}:${endpoint}-`) && node.getAttribute('data-handleid')?.endsWith(`:${relationship.id}`))
        if (!row || !handle) { errors.push(`Missing field anchor ${relationship.id}:${endpoint}`); continue }
        const rowBox = row.getBoundingClientRect(); const handleBox = handle.getBoundingClientRect()
        const point = path.getPointAtLength(distance).matrixTransform(matrix)
        maximumEndpointError = Math.max(maximumEndpointError, Math.hypot(point.x - handleBox.x - handleBox.width / 2, point.y - handleBox.y - handleBox.height / 2) / zoom)
        if (point.y < rowBox.top - .75 || point.y > rowBox.bottom + .75) errors.push(`Endpoint outside field row ${relationship.id}:${endpoint}`)
        if (!handle.classList.contains('react-flow__handle-left') && !handle.classList.contains('react-flow__handle-right')) errors.push(`Arbitrary vertical anchor ${relationship.id}:${endpoint}`)
      }
      for (let distance = 3; distance < length - 3; distance += 3) {
        const point = path.getPointAtLength(distance).matrixTransform(matrix)
        if (tables.some(rect => point.x > rect.left + 1 && point.x < rect.right - 1 && point.y > rect.top + 1 && point.y < rect.bottom - 1)) { bodyIntersections++; break }
      }
      const marker = group!.querySelector<SVGPathElement>('.cardinality-mark')
      if (marker) for (let distance = 0; distance < marker.getTotalLength(); distance += 1) {
        const point = marker.getPointAtLength(distance).matrixTransform(marker.getScreenCTM()!)
        if (tables.some(rect => point.x > rect.left && point.x < rect.right && point.y > rect.top && point.y < rect.bottom)) { markerNodeIntersections++; break }
      }
    }
    const labels = [...document.querySelectorAll('.relationship-label')].map(label => label.getBoundingClientRect())
    const overlap = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) > Math.max(a.left, b.left) + .1 && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) + .1
    let labelPairs = 0
    for (let a = 0; a < labels.length; a++) for (let b = a + 1; b < labels.length; b++) if (overlap(labels[a], labels[b])) labelPairs++
    return { errors, maximumEndpointError, bodyIntersections, markerNodeIntersections, labelNodeIntersections: labels.filter(label => tables.some(rect => overlap(label, rect))).length, labelPairs }
  })
}

async function expectCorrectGeometry(page: Page) {
  const metrics = await fieldGeometry(page)
  expect(metrics.errors).toEqual([])
  expect(metrics.maximumEndpointError).toBeLessThanOrEqual(1.5)
  expect(metrics).toMatchObject({ bodyIntersections: 0, markerNodeIntersections: 0, labelNodeIntersections: 0, labelPairs: 0 })
  if (await page.locator('.relationship-label').count()) {
    const layers = await page.evaluate(() => {
      const labelLayer = Number(getComputedStyle(document.querySelector('.react-flow__edgelabel-renderer')!).zIndex) || 0
      const edgeLayer = Math.max(0, ...[...document.querySelectorAll('.react-flow__edge')].map(edge => Number(getComputedStyle(edge.closest('svg')!).zIndex) || 0))
      return { labelLayer, edgeLayer }
    })
    expect(layers.labelLayer).toBeGreaterThan(layers.edgeLayer)
  }
  return metrics
}

async function routeQuality(page: Page) {
  return page.evaluate(async () => {
    const storePath = '/src/stores/useAppStore.ts'; const routingPath = '/src/features/erd-editor/routing.ts'
    const [{ useAppStore }, routing] = await Promise.all([import(storePath), import(routingPath)])
    const state = useAppStore.getState(); const graph = routing.prepareSchemaRouting(state.schema.tables, state.schema.relationships, state.diagram.layoutDirection, state.diagram.edgeClearance)
    const occupied: Array<{ a: { x: number; y: number }; b: { x: number; y: number } }> = []
    let crossings = 0; let overlaps = 0; let totalLength = 0; let bends = 0; let blocked = 0; let topBottomEndpoints = 0
    for (const relationship of state.schema.relationships) {
      const route = graph.routes.get(relationship.id); if (!route || route.blocked) { blocked++; continue }
      const metric = routing.routeMetrics(route.points, [], 0, occupied)
      crossings += metric.crossings; overlaps += metric.overlappingParallelSegments; totalLength += metric.totalLength; bends += metric.bends
      occupied.push(...routing.routeSegments(route.points))
      const port = graph.ports.get(relationship.id)
      for (const endpoint of ['source', 'target']) if (port[endpoint].side === 'top' || port[endpoint].side === 'bottom') topBottomEndpoints++
    }
    return { tables: state.schema.tables.length, relationships: state.schema.relationships.length, totalLength, bends, crossings, overlappingParallelSegments: overlaps, blocked, topBottomEndpoints }
  })
}

async function download(page: Page, format: 'svg' | 'png') {
  const summary = page.getByLabel('Export diagram', { exact: true })
  if (!await summary.evaluate(node => node.parentElement!.hasAttribute('open'))) await summary.click()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: format === 'svg' ? /SVG · full diagram/ : /PNG · full diagram/ }).click()
  return readFile((await (await pending).path())!)
}

test('all four themes retain exact field anchors and unobstructed relationship hover and selection', async ({ page }) => {
  test.setTimeout(90000); await start(page)
  for (const theme of THEME_IDS) {
    await page.mouse.move(10, 10); const beforeTheme = await model(page)
    const paths = await page.locator('.relationship-path').evaluateAll(nodes => nodes.map(node => node.getAttribute('d')))
    await appearance(page, theme)
    expect(await model(page)).toEqual(beforeTheme)
    expect(await page.locator('.relationship-path').evaluateAll(nodes => nodes.map(node => node.getAttribute('d')))).toEqual(paths)
    console.log(`RELATIONSHIP DOM ${theme}`, JSON.stringify(await expectCorrectGeometry(page)))
    await expect(page.locator('.table-col[title],.table-col [title],.table-node-head[title],.table-node-head [title]')).toHaveCount(0)
    const point = await hoverVisibleRoute(page)
    const relationship = beforeTheme.schema.relationships.find(relationship => relationship.id === point.id)!
    await expect.poll(() => page.locator('.table-col.connection-highlight').evaluateAll(rows => rows.map(row => row.getAttribute('data-column-id')).sort())).toEqual([relationship.sourceColumnId, relationship.targetColumnId].sort())
    const tooltip = page.getByRole('tooltip'); await expect(tooltip).toBeVisible()
    await expect(tooltip).toContainText(beforeTheme.schema.tables.find(table => table.id === relationship.sourceTableId)!.name)
    const tooltipGeometry = await tooltip.evaluate(node => {
      const rect = node.getBoundingClientRect()
      return { inViewport: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight, pointerEvents: getComputedStyle(node).pointerEvents,
        overlapsTable: [...document.querySelectorAll('.react-flow__node')].some(table => { const box = table.getBoundingClientRect(); return Math.min(box.right, rect.right) > Math.max(box.left, rect.left) && Math.min(box.bottom, rect.bottom) > Math.max(box.top, rect.top) }) }
    })
    if (tooltipGeometry.overlapsTable) console.log('RELATIONSHIP TOOLTIP COLLISION', JSON.stringify(await tooltip.evaluate(node => {
      const rect = node.getBoundingClientRect(); const bounds = (rect: DOMRect) => ({ x: rect.x, y: rect.y, width: rect.width, height: rect.height })
      return { theme: document.documentElement.dataset.theme, tooltip: bounds(rect), left: (node as HTMLElement).style.left, top: (node as HTMLElement).style.top,
        tables: [...document.querySelectorAll('.react-flow__node')].map(table => ({ id: table.getAttribute('data-id'), ...bounds(table.getBoundingClientRect()) })).filter(table => Math.min(table.x + table.width, rect.right) > Math.max(table.x, rect.left) && Math.min(table.y + table.height, rect.bottom) > Math.max(table.y, rect.top)) }
    })))
    await shot(page, `${theme}-commerce-hover`)
    expect(tooltipGeometry).toEqual({ inViewport: true, pointerEvents: 'none', overlapsTable: false })
    await page.mouse.click(point.x, point.y); await page.mouse.move(10, 10)
    await expect(page.getByLabel('Relationship cardinality')).toBeVisible()
    await expect(page.locator('.inspector')).toContainText(relationship.name)
    await expect(page.locator('.relationship-path.selected')).toHaveCount(1)
    const accent = THEMES[theme].palette.accent
    const expectedAccent = `rgb(${[1, 3, 5].map(index => parseInt(accent.slice(index, index + 2), 16)).join(', ')})`
    await expect(page.locator('.relationship-path.selected')).toHaveCSS('stroke', expectedAccent)
    await expectCorrectGeometry(page)
    await shot(page, `${theme}-commerce-selected`)
    const keyboardEdge = page.locator(`.react-flow__edge[data-id="${point.id}"]`)
    await keyboardEdge.focus(); await expect(keyboardEdge).toBeFocused(); await page.keyboard.press('Escape')
    await expect(page.locator('.relationship-path.selected')).toHaveCount(0)
    await keyboardEdge.focus(); await expect(keyboardEdge).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.locator('.relationship-path.selected')).toHaveCount(1)
    await expect(keyboardEdge).toBeFocused()
    await page.keyboard.press('Escape'); await expect(page.locator('.relationship-path.selected')).toHaveCount(0)
    await expect(keyboardEdge).toBeFocused()
    await page.keyboard.press('Space'); await expect(page.locator('.relationship-path.selected')).toHaveCount(1)
    await page.getByLabel('Search tables').focus(); await expect(page.getByLabel('Search tables')).toBeFocused()
    const pane = page.locator('.react-flow__pane')
    const canvas = (await pane.boundingBox())!
    await pane.click({ position: { x: 15, y: canvas.height - 20 } })
    await expect(page.locator('.relationship-path.selected')).toHaveCount(0); await page.mouse.move(10, 10)
  }
  await page.getByRole('button', { name: 'Reset view', exact: true }).click(); await page.waitForTimeout(260)
  await shot(page, 'commerce-fit'); console.log('RELATIONSHIP AFTER commerce', JSON.stringify(await routeQuality(page)))
  await page.getByRole('button', { name: 'Reset view', exact: true }).click(); await page.waitForTimeout(260); await shot(page, 'commerce-normal')
  for (let index = 0; index < 2; index++) { await page.getByRole('button', { name: 'Zoom in', exact: true }).click(); await page.waitForTimeout(220) }
  await expectCorrectGeometry(page); await shot(page, 'commerce-high')
})

test('dense and 10, 24, 50 table diagrams preserve accurate endpoints through layout, dragging and reload', async ({ page }) => {
  test.setTimeout(120000); await start(page)
  for (const fixture of [stressProject(10), stressProject(24), stressProject(50), denseHub()]) {
    await importProject(page, fixture)
    await page.getByRole('button', { name: 'Auto layout', exact: true }).click(); await ready(page, fixture.schema.tables.length)
    await page.getByRole('button', { name: 'Reset view', exact: true }).click(); await page.waitForTimeout(260)
    await expectCorrectGeometry(page)
    const quality = await routeQuality(page); console.log(`RELATIONSHIP AFTER ${fixture.id}`, JSON.stringify(quality))
    expect(quality.blocked).toBe(0); expect(quality.topBottomEndpoints).toBe(0)
    const arranged = await model(page)
    expect(arranged.schema.tables.map(({ position: _position, ...table }) => table)).toEqual(fixture.schema.tables.map(({ position: _position, ...table }) => table))
    expect(arranged.schema.relationships).toEqual(fixture.schema.relationships)
    await shot(page, `${fixture.id}-fit`)
  }
  await page.getByLabel('Search tables').fill('entity_0'); await page.getByLabel('Search tables').press('Enter'); await page.waitForTimeout(260)
  if (await page.getByRole('button', { name: 'Clear table focus' }).count()) await page.getByRole('button', { name: 'Clear table focus' }).click()
  await shot(page, 'dense-normal')
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click(); await page.waitForTimeout(220); await shot(page, 'dense-high')
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click(); await page.waitForTimeout(220)
  const before = await model(page); const heading = page.locator('.react-flow__node[data-id="t0"] .table-node-head'); const box = await heading.boundingBox()
  expect(box).not.toBeNull(); await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2); await page.mouse.down()
  await page.mouse.move(box!.x + box!.width / 2 + 24, box!.y + box!.height / 2 + 12, { steps: 10 }); await page.mouse.up()
  const after = await model(page)
  expect(after.schema.tables.filter(table => table.id !== 't0')).toEqual(before.schema.tables.filter(table => table.id !== 't0'))
  expect(after.schema.relationships).toEqual(before.schema.relationships)
  await expectCorrectGeometry(page); await shot(page, 'dense-after-drag')
  await page.getByRole('button', { name: 'Auto layout', exact: true }).click(); await ready(page, 10)
  await expectCorrectGeometry(page); await shot(page, 'dense-after-auto-layout')
  await expect(page.locator('.save-indicator')).toHaveText('Saved locally'); const saved = await model(page)
  await page.reload(); await ready(page, 10)
  expect((await model(page)).schema).toEqual(saved.schema); await expectCorrectGeometry(page)
})

test('native SVG and PNG share the browser relationship paths, notation, labels and theme colors', async ({ page }) => {
  test.setTimeout(120000); await start(page)
  for (const theme of THEME_IDS) {
    await appearance(page, theme); await page.mouse.move(10, 10)
    const browser = await page.evaluate(() => [...document.querySelectorAll('.react-flow__edge')].map(group => ({ id: group.getAttribute('data-id'), path: group.querySelector('.relationship-path')?.getAttribute('d'), marker: group.querySelector('.cardinality-mark')?.getAttribute('d') })))
    const schemaBefore = (await model(page)).schema
    const svg = (await download(page, 'svg')).toString('utf8')
    const parsed = await page.evaluate(svg => {
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml'); const root = doc.documentElement
      const view = root.getAttribute('viewBox')!.split(' ').map(Number)
      const host = document.importNode(root, true); host.setAttribute('style', 'position:fixed;left:-100000px;top:0;visibility:hidden'); document.body.append(host)
      const outside: string[] = []
      const edges = [...host.querySelectorAll('[data-relationship-id]')].map(group => {
        const route = group.querySelector('path[data-route]'); const marker = group.querySelector('path[data-marker]')
        for (const path of group.querySelectorAll<SVGPathElement>('path')) { const box = path.getBBox(); if (box.x < view[0] - 1 || box.y < view[1] - 1 || box.x + box.width > view[0] + view[2] + 1 || box.y + box.height > view[1] + view[3] + 1) outside.push(group.getAttribute('data-relationship-id')!) }
        return { id: group.getAttribute('data-relationship-id'), path: route?.getAttribute('d'), marker: marker?.getAttribute('d'), color: route?.getAttribute('stroke') }
      })
      const labels = [...host.querySelectorAll('[data-label]')].map(node => node.closest('[data-relationship-id]')?.getAttribute('data-relationship-id')).filter(Boolean)
      const result = { error: !!doc.querySelector('parsererror'), width: Number(root.getAttribute('width')), height: Number(root.getAttribute('height')), edges, labels: [...new Set(labels)], outside, tables: host.querySelectorAll('[data-table-id]').length }
      host.remove(); return result
    }, svg)
    expect(parsed.error).toBe(false); expect(parsed.tables).toBe(6); expect(parsed.outside).toEqual([])
    expect(parsed.edges.map(({ color: _color, ...edge }) => edge)).toEqual(browser)
    expect(parsed.edges.every(edge => edge.color === THEMES[theme].palette.edge)).toBe(true)
    const browserLabels = await page.locator('.relationship-label').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-relationship-id')).sort())
    expect(parsed.labels.sort()).toEqual(browserLabels)
    const png = await download(page, 'png')
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    expect(png.readUInt32BE(16)).toBe(parsed.width * 2); expect(png.readUInt32BE(20)).toBe(parsed.height * 2)
    const raster = await page.evaluate(async ({ base64, svg, edgeColor }) => {
      const data = Uint8Array.from(atob(base64), character => character.charCodeAt(0)); const bitmap = await createImageBitmap(new Blob([data], { type: 'image/png' }))
      const source = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
      const view = source.getAttribute('viewBox')!.split(' ').map(Number)
      const root = document.importNode(source, true); root.setAttribute('style', 'position:fixed;left:-100000px;top:0;visibility:hidden'); document.body.append(root)
      const canvas = document.createElement('canvas'); canvas.width = 5; canvas.height = 5; const context = canvas.getContext('2d')!
      const expected = [1, 3, 5].map(index => parseInt(edgeColor.slice(index, index + 2), 16)); const matches: number[] = []
      for (const path of root.querySelectorAll<SVGPathElement>('[data-marker]')) {
        if (path.getTotalLength() < 1) continue
        const point = path.getPointAtLength(Math.min(5, path.getTotalLength() / 2))
        context.clearRect(0, 0, 5, 5); context.drawImage(bitmap, Math.round((point.x - view[0]) * 2) - 2, Math.round((point.y - view[1]) * 2) - 2, 5, 5, 0, 0, 5, 5)
        const pixels = context.getImageData(0, 0, 5, 5).data; let minimum = Infinity
        for (let index = 0; index < pixels.length; index += 4) minimum = Math.min(minimum, Math.abs(pixels[index] - expected[0]) + Math.abs(pixels[index + 1] - expected[1]) + Math.abs(pixels[index + 2] - expected[2]))
        matches.push(minimum)
      }
      root.remove(); bitmap.close(); canvas.width = 0; canvas.height = 0; return matches
    }, { base64: png.toString('base64'), svg, edgeColor: THEMES[theme].palette.edge })
    expect(raster.length).toBeGreaterThan(0); expect(Math.max(...raster)).toBeLessThan(24)
    expect((await model(page)).schema).toEqual(schemaBefore)
  }
})

test('manual field connections preserve colon-containing column identities after rename and node resizing', async ({ page }) => {
  await start(page)
  const fixture = stressProject(2); fixture.schema.relationships = []
  fixture.schema.tables[1].position = { x: 500, y: 0 }
  for (const table of fixture.schema.tables) for (const column of table.columns) column.id += ':canonical'
  await importProject(page, fixture)
  await page.getByRole('button', { name: 'Reset view', exact: true }).click(); await page.waitForTimeout(260)
  const source = page.locator('[data-handleid="t0_parent_id:canonical:source-right"]')
  const target = page.locator('[data-handleid="t1_id:canonical:target-left"]')
  const sourceBox = await source.boundingBox(); const targetBox = await target.boundingBox()
  expect(sourceBox).not.toBeNull(); expect(targetBox).not.toBeNull()
  await page.mouse.move(sourceBox!.x + sourceBox!.width / 2, sourceBox!.y + sourceBox!.height / 2); await page.mouse.down()
  await page.mouse.move(targetBox!.x + targetBox!.width / 2, targetBox!.y + targetBox!.height / 2, { steps: 12 }); await page.mouse.up()
  await expect(page.locator('.relationship-path')).toHaveCount(1)
  const connected = await model(page)
  expect(connected.schema.relationships[0]).toMatchObject({ sourceTableId: 't0', sourceColumnId: 't0_parent_id:canonical', targetTableId: 't1', targetColumnId: 't1_id:canonical' })
  await page.locator('.react-flow__node[data-id="t0"] .table-node-head').click()
  const name = page.getByRole('textbox', { name: 'Column name', exact: true }).nth(1)
  await name.fill('customer_reference'); await name.blur()
  await expect(page.locator('.table-col[data-column-id="t0_parent_id:canonical"]')).toContainText('customer_reference')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.locator('.react-flow__node[data-id="t0"] .table-col')).toHaveCount(9)
  expect((await model(page)).schema.relationships.map(({ provenance: _provenance, ...relationship }) => relationship)).toEqual(connected.schema.relationships.map(({ provenance: _provenance, ...relationship }) => relationship))
  await expectCorrectGeometry(page)
  await shot(page, 'manual-field-connection-renamed-resized')
})
