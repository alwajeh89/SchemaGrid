import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test('large SVG export preserves every field without blocking browser interaction', async ({ page }) => {
  test.setTimeout(120000)
  await page.goto('/')
  const download = page.waitForEvent('download')
  const metrics = await page.evaluate(async () => {
    const exportPath = '/src/features/erd-editor/exportDiagram.ts'
    const routingPath = '/src/features/erd-editor/routing.ts'
    const fixturePath = '/e2e/fixtures/stress.ts'
    const [{ exportFullDiagram }, { prepareSchemaRouting }, { stressProject }] = await Promise.all([import(exportPath), import(routingPath), import(fixturePath)])
    const schema = stressProject(1).schema
    const column = schema.tables[0].columns[0]
    schema.tables[0].columns = Array.from({ length: 20000 }, (_, index) => ({ ...column, id: `large-${index}`, name: `field_${index}`, primaryKey: index === 0, unique: index === 0 }))
    const routing = prepareSchemaRouting(schema.tables, [], 'balanced', 24)
    let previous = performance.now(), longestGap = 0, ticks = 0
    const timer = setInterval(() => { const now = performance.now(); longestGap = Math.max(longestGap, now - previous); previous = now; ticks++ }, 10)
    const started = performance.now()
    try {
      const result = await exportFullDiagram({ schema, routing, dark: true, relationshipLabels: true }, 'svg', 'huge-schema')
      await new Promise(resolve => setTimeout(resolve, 30))
      return { ...result, longestGap, ticks, durationMs: performance.now() - started }
    } finally { clearInterval(timer) }
  })
  const svg = await readFile((await (await download).path())!, 'utf8')
  expect(svg.match(/data-column-id=/g)).toHaveLength(20000)
  expect(svg).toContain('field_19999')
  expect(metrics.longestGap).toBeLessThan(200)
  expect(metrics.ticks).toBeGreaterThan(2)
  console.log('LARGE_SVG', JSON.stringify(metrics))
})

test('large SVG export can be cancelled before any file is downloaded and then retried', async ({ page }) => {
  test.setTimeout(120000)
  await page.goto('/')
  const downloads: string[] = []
  page.on('download', download => downloads.push(download.suggestedFilename()))
  const result = await page.evaluate(async () => {
    const exportPath = '/src/features/erd-editor/exportDiagram.ts', routingPath = '/src/features/erd-editor/routing.ts', fixturePath = '/e2e/fixtures/stress.ts'
    const [{ exportFullDiagram }, { prepareSchemaRouting }, { stressProject }] = await Promise.all([import(exportPath), import(routingPath), import(fixturePath)])
    const schema = stressProject(1).schema, column = schema.tables[0].columns[0]
    schema.tables[0].columns = Array.from({ length: 20000 }, (_, index) => ({ ...column, id: `cancel-${index}`, name: `field_${index}` }))
    const snapshot = { schema, routing: prepareSchemaRouting(schema.tables, [], 'balanced', 24), dark: true, relationshipLabels: true }
    const controller = new AbortController(), started = performance.now()
    const timer = setTimeout(() => controller.abort(), 20)
    let outcome = 'downloaded'
    try { await exportFullDiagram(snapshot, 'svg', 'cancelled-schema', { signal: controller.signal }) }
    catch (error) { outcome = (error as Error).name }
    finally { clearTimeout(timer) }
    const cancelledMs = performance.now() - started
    const small = stressProject(1).schema
    await exportFullDiagram({ ...snapshot, schema: small, routing: prepareSchemaRouting(small.tables, [], 'balanced', 24) }, 'svg', 'retry-schema')
    return { outcome, cancelledMs }
  })
  await expect.poll(() => downloads).toContain('retry-schema-erd.svg')
  expect(result.outcome).toBe('AbortError')
  expect(result.cancelledMs).toBeLessThan(1000)
  expect(downloads).toEqual(['retry-schema-erd.svg'])
})

test('huge PNG offers a safe resolution, stays responsive and releases its resources', async ({ page }) => {
  test.setTimeout(120000)
  await page.goto('/')
  const download = page.waitForEvent('download')
  const metrics = await page.evaluate(async () => {
    const exportPath = '/src/features/erd-editor/exportDiagram.ts', routingPath = '/src/features/erd-editor/routing.ts', fixturePath = '/e2e/fixtures/stress.ts'
    const [{ exportFullDiagram, OversizedPngError }, { prepareSchemaRouting }, { stressProject }] = await Promise.all([import(exportPath), import(routingPath), import(fixturePath)])
    const schema = stressProject(1).schema, column = schema.tables[0].columns[0]
    schema.tables[0].columns = Array.from({ length: 20000 }, (_, index) => ({ ...column, id: `png-${index}`, name: `field_${index}` }))
    const snapshot = { schema, routing: prepareSchemaRouting(schema.tables, [], 'balanced', 24), dark: true, relationshipLabels: true }
    let scale = 0
    try { await exportFullDiagram(snapshot, 'png', 'huge-png') }
    catch (error) { if (!(error instanceof OversizedPngError) || !error.alternative.safe) throw error; scale = error.alternative.scale }
    if (!scale) throw new Error('Oversized PNG did not offer a safe resolution')
    let previous = performance.now(), longestGap = 0, ticks = 0
    const timer = setInterval(() => { const now = performance.now(); longestGap = Math.max(longestGap, now - previous); previous = now; ticks++ }, 10)
    try {
      const result = await exportFullDiagram(snapshot, 'png', 'huge-png', { scale })
      await new Promise(resolve => setTimeout(resolve, 30))
      return { ...result, longestGap, ticks }
    } finally { clearInterval(timer) }
  })
  const bytes = await readFile((await (await download).path())!)
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  expect(metrics.width).toBeLessThanOrEqual(8192); expect(metrics.height).toBeLessThanOrEqual(8192)
  expect(metrics.width * metrics.height).toBeLessThanOrEqual(16000000)
  expect(metrics.longestGap).toBeLessThan(200); expect(metrics.ticks).toBeGreaterThan(2)
  console.log('LARGE_PNG', JSON.stringify(metrics))
})

test('PNG rendering can be interrupted without downloading an incomplete file', async ({ page }) => {
  test.setTimeout(120000)
  await page.goto('/')
  const downloads: string[] = []
  page.on('download', download => downloads.push(download.suggestedFilename()))
  const result = await page.evaluate(async () => {
    const exportPath = '/src/features/erd-editor/exportDiagram.ts', routingPath = '/src/features/erd-editor/routing.ts', fixturePath = '/e2e/fixtures/stress.ts'
    const [{ exportFullDiagram }, { prepareSchemaRouting }, { stressProject }] = await Promise.all([import(exportPath), import(routingPath), import(fixturePath)])
    const schema = stressProject(1).schema, column = schema.tables[0].columns[0]
    schema.tables[0].columns = Array.from({ length: 20000 }, (_, index) => ({ ...column, id: `cancel-png-${index}`, name: `field_${index}` }))
    const controller = new AbortController()
    let cancelledAt = 0, outcome = 'downloaded'
    try { await exportFullDiagram({ schema, routing: prepareSchemaRouting(schema.tables, [], 'balanced', 24), dark: true, relationshipLabels: true }, 'png', 'cancel-png', { scale: .01, signal: controller.signal, onProgress: (phase: string) => { if (phase === 'rendering') { cancelledAt = performance.now(); controller.abort() } } }) }
    catch (error) { outcome = (error as Error).name }
    return { outcome, cancelledAt, cancellationMs: performance.now() - cancelledAt }
  })
  expect(result.outcome).toBe('AbortError'); expect(result.cancelledAt).toBeGreaterThan(0)
  expect(result.cancellationMs).toBeLessThan(1000); expect(downloads).toEqual([])
})
