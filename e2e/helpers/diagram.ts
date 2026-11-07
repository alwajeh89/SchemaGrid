import { expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'

/** Deterministic readiness: the canvas has caught up with the store (layout finished, one rendered
 * path per relationship, every table node at its stored position). Replaces fixed delays. */
export async function rendered(page: Page) {
  await page.waitForFunction(async () => {
    const path = '/src/stores/useAppStore.ts'; const { useAppStore } = await import(path)
    const state = useAppStore.getState()
    if (state.layoutPending) return false
    const edges = new Map([...document.querySelectorAll('.react-flow__edge')].map(node => [node.getAttribute('data-id'), node]))
    if (!state.schema.relationships.every((edge: { id: string }) => edges.get(edge.id)?.querySelector('.relationship-path')?.getAttribute('d'))) return false
    const nodes = new Map([...document.querySelectorAll<HTMLElement>('.react-flow__node')].map(node => [node.dataset.id, node]))
    return state.schema.tables.every((table: { id: string; position: { x: number; y: number } }) => {
      const node = nodes.get(table.id); if (!node) return false
      const matrix = new DOMMatrix(getComputedStyle(node).transform)
      return Math.abs(matrix.m41 - table.position.x) < .5 && Math.abs(matrix.m42 - table.position.y) < .5
    })
  }, undefined, { timeout: 30000 })
}

/** Geometry audit of what the editor renders: every relationship must be drawn on its own, with its
 * own path, its own two symbols on its own field rows, and no grouping UI anywhere. */
export async function audit(page: Page) {
  await rendered(page)
  const result = await page.evaluate(async () => {
    const paths = ['/src/stores/useAppStore.ts', '/src/features/erd-editor/routing.ts', '/src/features/erd-editor/diagramVisuals.ts']
    const [{ useAppStore }, router, presentation] = await Promise.all(paths.map(path => import(path)))
    const state = useAppStore.getState()
    const schema = { ...state.schema, tables: state.schema.tables.map((table: { id: string }) => {
      const node = [...document.querySelectorAll<HTMLElement>('.react-flow__node')].find(item => item.dataset.id === table.id)!, matrix = new DOMMatrix(getComputedStyle(node).transform)
      return { ...table, position: { x: matrix.m41, y: matrix.m42 } }
    }) }
    const routing = router.prepareSchemaRouting(schema.tables, schema.relationships, state.diagram.layoutDirection, state.diagram.edgeClearance)
    const visuals = presentation.prepareRelationshipVisuals(schema, routing)
    const markers = [...visuals.values()].flatMap(visual => [visual.sourceMarker, visual.targetMarker]).filter(marker => !marker.suppressed)
    let bodyHits = 0, markerCollisions = 0, minGap = Infinity, maxAnchorError = 0, drawnEdges = 0
    for (const [index, marker] of markers.entries()) for (const other of markers.slice(index + 1)) {
      const a = marker.bounds, b = other.bounds
      if (presentation.visualBoundsIntersect(a, b)) markerCollisions++
      minGap = Math.min(minGap, Math.hypot(Math.max(0, a.x - b.x - b.width, b.x - a.x - a.width), Math.max(0, a.y - b.y - b.height, b.y - a.y - a.height)))
    }
    for (const edge of schema.relationships) {
      const route = routing.routes.get(edge.id), pair = routing.ports.get(edge.id)
      bodyHits += router.routeMetrics(route.points, routing.obstacles.filter((node: { id: string }) => node.id !== edge.sourceTableId && node.id !== edge.targetTableId)).nodeIntersections
      const group = [...document.querySelectorAll('.react-flow__edge')].find(node => node.getAttribute('data-id') === edge.id)!, path = group.querySelector<SVGPathElement>('.relationship-path')!
      if (path.getAttribute('d') && group.querySelector('.cardinality-mark')?.getAttribute('d')) drawnEdges++
      for (const endpoint of ['source', 'target'] as const) {
        const tableId = endpoint === 'source' ? edge.sourceTableId : edge.targetTableId, columnId = endpoint === 'source' ? edge.sourceColumnId : edge.targetColumnId
        const table = [...document.querySelectorAll('.react-flow__node')].find(node => node.getAttribute('data-id') === tableId)!, row = [...table.querySelectorAll('.table-col')].find(node => node.getAttribute('data-column-id') === columnId)!
        const screen = path.getPointAtLength(endpoint === 'source' ? 0 : path.getTotalLength()).matrixTransform(path.getScreenCTM()!), rect = row.getBoundingClientRect()
        if (screen.y < rect.top - 1 || screen.y > rect.bottom + 1) throw new Error(`Wrong field row for ${edge.id} ${endpoint}`)
        const point = endpoint === 'source' ? route.points[0] : route.points.at(-1)
        maxAnchorError = Math.max(maxAnchorError, Math.hypot(point.x - pair[endpoint].point.x, point.y - pair[endpoint].point.y))
      }
    }
    const canvasText = document.querySelector('#erd-export .flow-wrap')?.textContent ?? ''
    return { relationships: schema.relationships.length, drawnEdges, bodyHits, markerCollisions, minGap: Number.isFinite(minGap) ? minGap : null, maxAnchorError, symbols: markers.length, constrained: routing.constrained.length, groupingUi: document.querySelectorAll('.connection-bundle, .bundle-panel, .bundle-junction').length, countBadges: /\b\d+ (links|connections)\b/.test(canvasText) }
  })
  // Nothing is collapsed or summarized: one drawn edge and two symbols per relationship.
  expect(result.groupingUi).toBe(0); expect(result.countBadges).toBe(false)
  expect(result.drawnEdges).toBe(result.relationships); expect(result.symbols).toBe(result.relationships * 2)
  expect(result.bodyHits).toBe(0); expect(result.maxAnchorError).toBeLessThan(.01)
  return result
}

export async function saved(page: Page) {
  return page.evaluate(async () => { const path = '/src/stores/useAppStore.ts'; const { useAppStore } = await import(path); const state = useAppStore.getState(); return { schema: state.schema, projectId: state.projectId, past: state.past.length, future: state.future.length, project: state.toProject() } })
}

export async function download(page: Page, format: 'svg' | 'png') {
  await page.getByLabel('Export diagram', { exact: true }).click()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: format === 'svg' ? /SVG · full diagram/ : /PNG · full diagram/ }).click()
  const alternative = page.getByRole('button', { name: /Export lower-resolution PNG/ })
  const outcome = await Promise.race([pending.then(file => ({ file })), alternative.waitFor({ state: 'visible' }).then(() => ({ file: undefined }))])
  if (!outcome.file) await alternative.click()
  const bytes = await readFile((await (outcome.file ?? await pending).path())!)
  await page.getByLabel('Export diagram', { exact: true }).click()
  if (format === 'png') {
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    await page.evaluate(async base64 => { const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), char => char.charCodeAt(0))], { type: 'image/png' })); if (!bitmap.width || !bitmap.height) throw new Error('Empty PNG'); bitmap.close() }, bytes.toString('base64'))
  }
  return bytes
}

/** Follows every relationship: select it, frame its two tables, and check it alone is traced. */
export async function followEach(page: Page, ids: string[]) {
  for (const id of ids) {
    await page.evaluate(async relationshipId => { const path = '/src/stores/useAppStore.ts'; const { useAppStore } = await import(path); useAppStore.getState().selectRelationship(relationshipId) }, id)
    await page.getByRole('button', { name: 'Fit selected relationship', exact: true }).click(); await page.waitForTimeout(450)
    await expect(page.locator('.relationship-path.selected')).toHaveCount(1)
    await expect(page.locator('.table-col.connection-highlight')).toHaveCount(2)
    const visible = await page.evaluate(relationshipId => {
      const edge = [...document.querySelectorAll('.react-flow__edge')].find(node => node.getAttribute('data-id') === relationshipId)!
      const box = edge.getBoundingClientRect(), pane = document.querySelector('#erd-export .flow-wrap')!.getBoundingClientRect()
      return box.width + box.height > 0 && box.left >= pane.left - 2 && box.right <= pane.right + 2 && box.top >= pane.top - 2 && box.bottom <= pane.bottom + 2
    }, id)
    expect(visible, `${id} framed in view`).toBe(true)
  }
}

/** Examples are loaded from the Projects dialog. */
export async function loadExample(page: Page, id: string) {
  await page.getByRole('button', { name: 'Open projects' }).click()
  await page.getByLabel('Load example').selectOption(id)
}

/** The SQL panel starts closed (canvas first); open it where a test reads generated SQL. */
export async function showSql(page: Page) {
  const toggle = page.getByRole('button', { name: 'Toggle SQL output' })
  if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click()
  await expect(page.locator('.sql-panel')).toBeVisible()
}
