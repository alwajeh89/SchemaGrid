import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { LayoutDirection } from '../src/models/schema'

interface Scenario {
  count: number
  size: [number, number]
  panels: 'both' | 'source' | 'none'
  direction?: LayoutDirection
  tallFields?: boolean
  theme?: 'dark' | 'light'
}

const cases: Scenario[] = [
  { count: 1, size: [1440, 900], panels: 'both' },
  { count: 2, size: [1366, 768], panels: 'both', theme: 'light' },
  { count: 5, size: [390, 844], panels: 'none', tallFields: true },
  { count: 10, size: [1440, 900], panels: 'source', direction: 'horizontal' },
  { count: 10, size: [768, 1024], panels: 'none', direction: 'vertical' },
  { count: 25, size: [1024, 768], panels: 'none', theme: 'light' },
  { count: 50, size: [1920, 1080], panels: 'both' },
  { count: 100, size: [1440, 900], panels: 'both' },
  { count: 108, size: [1366, 768], panels: 'none' },
]

function sourceFor({ count, direction, tallFields }: Scenario) {
  const names = ['accounts', 'invoices', 'payments', 'subscriptions', 'products', 'shipments', 'locations', 'customers', 'employees', 'devices']
  const source: Record<string, Record<string, unknown>[]> = {}
  let previous = ''
  let relationships = 0
  for (let i = 0; i < count; i++) {
    let name = names[i % names.length] + (i < names.length ? '' : '_' + Math.floor(i / names.length))
    if (tallFields && i === 0) name = 'enterprise_customer_communication_preferences_and_notification_channels'
    const record: Record<string, unknown> = { id: 1, name: name, active: true }
    // Directional chains test extreme aspect ratios. Larger fixtures include disconnected groups.
    if (i > 0 && (direction || i % 3 !== 0)) {
      record[previous + '_id'] = 1
      relationships++
    }
    if (tallFields && i === 0) for (let field = 0; field < 38; field++) record['notification_channel_' + field] = false
    source[name] = [record]
    previous = name
  }
  return { json: JSON.stringify(source, null, 2), relationships }
}

interface Frame {
  transform: string
  zoom: number
  nodes: number
  edges: number
  pane: [number, number]
  margins: [number, number, number, number]
}
interface Observation {
  frames: Frame[]
  measure(): Frame | null
  stop(): void
}
declare global { interface Window { overviewObservation: Observation } }

// Sample at rendering boundaries from the actual generate action. A later correct fit must
// never mask a frame that already displayed the tables in an incorrect camera position.
async function observeGeneration(button: Locator) {
  await button.evaluate(target => {
    window.overviewObservation?.stop()
    let raf = 0
    const frames: Frame[] = []
    const root = () => document.querySelector('#erd-export .react-flow')
    const measure = (): Frame | null => {
      const flow = root()
      const viewport = flow?.querySelector<HTMLElement>('.react-flow__viewport')
      const nodes = Array.from(flow?.querySelectorAll<HTMLElement>('.react-flow__node') ?? [])
      if (!flow || !viewport || !nodes.length || !nodes.some(node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true }))) return null
      const pane = flow.getBoundingClientRect()
      const edges = flow.querySelectorAll<SVGPathElement>('.relationship-path')
      const boxes = [...nodes, ...edges].map(el => el.getBoundingClientRect())
      return {
        transform: viewport.style.transform, zoom: new DOMMatrix(getComputedStyle(viewport).transform).a,
        nodes: nodes.length, edges: edges.length, pane: [pane.width, pane.height],
        margins: [Math.min(...boxes.map(b => b.left)) - pane.left, Math.min(...boxes.map(b => b.top)) - pane.top,
          pane.right - Math.max(...boxes.map(b => b.right)), pane.bottom - Math.max(...boxes.map(b => b.bottom))],
      }
    }
    const sample = () => {
      const current = measure()
      if (current && JSON.stringify(current) !== JSON.stringify(frames.at(-1))) frames.push(current)
      raf = requestAnimationFrame(sample)
    }
    window.overviewObservation = { frames, measure, stop: () => cancelAnimationFrame(raf) }
    target.addEventListener('click', () => { raf = requestAnimationFrame(sample) }, { capture: true, once: true })
  })
}

async function setPanel(page: Page, name: string, open: boolean) {
  const toggle = page.getByRole('button', { name, exact: true })
  if ((await toggle.getAttribute('aria-pressed')) !== String(open)) await toggle.click()
}

async function upload(page: Page, json: string) {
  await setPanel(page, 'Toggle JSON source', true)
  await page.locator('.json-panel input[type=file]').setInputFiles({ name: 'catalog.json', mimeType: 'application/json', buffer: Buffer.from(json) })
  await expect(page.locator('.editor-character-count')).toHaveText(json.length.toLocaleString('en-US') + ' characters')
}

async function generate(page: Page, scenario: Scenario, repeat = false) {
  const fixture = sourceFor(scenario)
  if (!repeat) await upload(page, fixture.json)
  const drawer = page.getByRole('dialog', { name: 'Edit JSON' })
  const fromDrawer = await drawer.isVisible()
  if (!fromDrawer) {
    await setPanel(page, 'Toggle JSON source', scenario.panels !== 'none')
    await setPanel(page, 'Toggle inspector', scenario.panels === 'both')
  }
  let button = page.getByRole('button', { name: 'Generate schema', exact: true })
  if (scenario.panels === 'none' && !fromDrawer) {
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox', { name: 'Search commands' }).fill('Generate Schema')
    button = page.getByRole('option', { name: 'Generate Schema', exact: true })
  }
  await observeGeneration(button)
  await button.click()
  if (fromDrawer) await expect(drawer).toHaveCount(0)
  await expect(page.locator('.react-flow__node')).toHaveCount(scenario.count, { timeout: 120000 })
  await expect(page.locator('.relationship-path')).toHaveCount(fixture.relationships, { timeout: 120000 })
  await page.waitForFunction(() => window.overviewObservation.frames.length > 0)
  await page.waitForFunction(() => {
    const nodes = document.querySelector('.react-flow__nodes')
    return nodes && !nodes.getAnimations({ subtree: true }).some(animation => animation.playState === 'running' || animation.pending)
  })
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  const frames = await page.evaluate(() => {
    window.overviewObservation.stop()
    return window.overviewObservation.frames
  })
  return { frames, relationships: fixture.relationships }
}

async function saveEvidence(page: Page, label: string, result: unknown) {
  const folder = process.env.SCHEMAGRID_VIEWPORT_EVIDENCE
  if (!folder) return
  await mkdir(folder, { recursive: true })
  await page.screenshot({ path: join(folder, label + '.png'), timeout: 30000 })
  await writeFile(join(folder, label + '.json'), JSON.stringify(result, null, 2))
}

async function measureAttachmentError(page: Page) {
  return page.evaluate(() => {
    const handles = [...document.querySelectorAll<HTMLElement>('.relationship-port')]
    let largest = 0
    for (const edge of document.querySelectorAll('.react-flow__edge')) {
      const path = edge.querySelector<SVGPathElement>('.relationship-path')!
      const id = edge.getAttribute('data-id')
      for (const endpoint of ['source', 'target']) {
        const handle = handles.find(el => el.classList.contains(endpoint) && el.dataset.handleid?.endsWith(':' + id))
        if (!handle) throw new Error('Missing ' + endpoint + ' handle for ' + id)
        const handleBox = handle.getBoundingClientRect()
        const point = path.getPointAtLength(endpoint === 'source' ? 0 : path.getTotalLength()).matrixTransform(path.getScreenCTM()!)
        largest = Math.max(largest, Math.hypot(point.x - handleBox.x - handleBox.width / 2, point.y - handleBox.y - handleBox.height / 2))
      }
    }
    return largest
  })
}

function assertOverview(scenario: Scenario, frames: Frame[]) {
  expect(frames.length).toBeGreaterThan(0)
  const settled = frames.at(-1)!
  expect(settled.nodes).toBe(scenario.count)
  const [left, top, right, bottom] = settled.margins
  expect(Math.abs(left - right), 'horizontal margins match').toBeLessThan(5)
  expect(Math.abs(top - bottom), 'vertical margins match').toBeLessThan(5)
  for (const frame of frames) {
    expect(frame.zoom).toBeLessThanOrEqual(1.001)
    expect(Math.min(...frame.margins), 'all tables and paths are inside the pane from their first visible frame').toBeGreaterThan(4)
    expect(frame.transform, 'camera does not jump after reveal').toBe(settled.transform)
  }
  // Large fitted diagrams should use the available canvas along the limiting axis.
  if (settled.zoom < .89) {
    expect(Math.min((left + right) / settled.pane[0], (top + bottom) / settled.pane[1])).toBeLessThan(.42)
  }
  if (scenario.count === 1) expect(settled.zoom).toBeGreaterThanOrEqual(.85)
  const ratio = (settled.pane[0] - left - right) / (settled.pane[1] - top - bottom)
  if (scenario.direction === 'horizontal') expect(ratio).toBeGreaterThan(3)
  if (scenario.direction === 'vertical') expect(ratio).toBeLessThan(.5)
}

async function start(page: Page, scenario: Scenario) {
  await page.setViewportSize({ width: scenario.size[0], height: scenario.size[1] })
  await page.emulateMedia({ colorScheme: scenario.theme ?? 'dark' })
  await page.goto('/')
  await page.getByRole('button', { name: /start designing/i }).click()
  if (scenario.direction) {
    // Pick a direction using the normal diagram menu before generating the directional fixture.
    await page.getByRole('button', { name: 'Toggle JSON source' }).waitFor()
    if (!await page.getByRole('button', { name: 'Generate schema', exact: true }).isVisible()) await setPanel(page, 'Toggle JSON source', true)
    await page.getByRole('button', { name: 'Generate schema', exact: true }).click()
    await expect(page.locator('.table-node')).toHaveCount(6, { timeout: 30000 })
    await page.getByLabel('Layout options', { exact: true }).click()
    await page.getByLabel('Use ' + scenario.direction + ' layout', { exact: true }).click()
    await page.getByLabel('Layout options', { exact: true }).click()
  }
}

for (const scenario of cases) {
  const label = `${scenario.count}-tables-${scenario.size.join('x')}-${scenario.panels}${scenario.direction ? '-' + scenario.direction : ''}`
  test('generation fits the first visible frame / ' + label, async ({ page }) => {
    test.setTimeout(180000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await start(page, scenario)
    const result = await generate(page, scenario)
    const maxEndpointErrorPx = await measureAttachmentError(page)
    await saveEvidence(page, label, { ...scenario, ...result, maxEndpointErrorPx })
    assertOverview(scenario, result.frames)
    expect(maxEndpointErrorPx, 'drawn endpoints meet their rendered handles').toBeLessThan(3)
    const pane = await page.locator('.react-flow').boundingBox()
    for (const selector of ['.json-panel', '.inspector']) {
      const candidate = page.locator(selector).first()
      if (!await candidate.isVisible()) continue
      const panel = (await candidate.boundingBox())!
      expect(Math.min(pane!.x + pane!.width, panel.x + panel.width) - Math.max(pane!.x, panel.x),
        'open panels are beside the fitted canvas').toBeLessThanOrEqual(1)
    }
    expect(errors).toEqual([])
  })
}

async function settledCamera(page: Page) {
  return page.evaluate(() => new Promise<string>(resolve => {
    let last = '', stable = 0
    const sample = () => {
      const current = document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform
      if (current && current === last) stable++
      else stable = 0
      last = current ?? ''
      if (stable >= 4) resolve(last)
      else requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  }))
}

test('table surfaces reveal once per generation and respect reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    const started = new Set<Element>()
    Object.defineProperty(window, 'revealingTableCount', { get: () => started.size })
    new MutationObserver(records => {
      for (const { target } of records)
        if (target instanceof HTMLElement && target.matches('.table-entrance-layer') && Number(target.style.opacity) > 0)
          started.add(target)
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['style'] })
  })
  const revealed = () => page.evaluate(() => Reflect.get(window, 'revealingTableCount'))
  await page.goto('/')
  await page.getByRole('button', { name: 'Explore an example' }).click()
  await expect(page.locator('.table-entrance-layer')).toHaveCount(6, { timeout: 30000 })
  await expect.poll(revealed).toBe(6)
  await expect(page.locator('.table-entrance-layer').last()).toHaveCSS('opacity', '0')

  for (const view of ['Analyze', 'Design']) {
    await page.getByRole('tab', { name: view }).click()
    await expect(page.locator('.flow-wrap')).toHaveAttribute('data-camera', 'ready')
    expect(await revealed()).toBe(6)
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('button', { name: 'Generate schema', exact: true }).click()
  await expect(page.locator('.toast')).toContainText('Generated 6 tables')
  await expect(page.locator('.flow-wrap')).toHaveAttribute('data-camera', 'ready')
  await expect(page.locator('.table-entrance-layer').first()).toHaveCSS('opacity', '0')
  expect(await revealed()).toBe(6)
})

test('manual camera survives normal interactions and reload; each generation gets a fresh overview', async ({ page }) => {
  test.setTimeout(120000)
  const scenario: Scenario = { count: 2, size: [1440, 900], panels: 'both' }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await start(page, scenario)
  assertOverview(scenario, (await generate(page, scenario)).frames)
  const initial = await settledCamera(page)
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  const zoomed = await settledCamera(page)
  const pane = (await page.locator('.react-flow__pane').boundingBox())!
  await page.mouse.move(pane.x + 10, pane.y + pane.height - 15)
  await page.mouse.down()
  await page.mouse.move(pane.x + 37, pane.y + pane.height - 42, { steps: 4 })
  await page.mouse.up()
  const manual = await settledCamera(page)
  expect(manual).not.toBe(zoomed)
  expect(manual).not.toBe(initial)
  await page.locator('.table-node-head').first().hover()
  await page.locator('.table-node-head').first().click()
  await expect(page.getByRole('region', { name: 'Table inspector' })).toBeVisible()
  expect(await settledCamera(page)).toBe(manual)
  const header = (await page.locator('.table-node-head').first().boundingBox())!
  await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2)
  await page.mouse.down()
  await page.mouse.move(header.x + header.width / 2 + 12, header.y + header.height / 2 + 14, { steps: 5 })
  await page.mouse.up()
  expect(await settledCamera(page)).toBe(manual)
  await page.getByLabel('Layout options', { exact: true }).click()
  await page.getByLabel('Layout options', { exact: true }).click()
  await page.locator('.json-panel .monaco-editor textarea').focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Space')
  await page.getByRole('textbox', { name: 'Project name', exact: true }).fill('Viewport verification')
  await page.getByRole('button', { name: 'Appearance settings', exact: true }).click()
  await page.getByRole('radio', { name: 'Light Studio', exact: true }).click()
  await page.getByRole('button', { name: 'Close Appearance settings' }).click()
  expect(await settledCamera(page)).toBe(manual)
  const separator = page.getByRole('separator', { name: 'Resize JSON panel' })
  await separator.press('ArrowRight')
  expect(await settledCamera(page)).toBe(manual)
  await setPanel(page, 'Toggle inspector', false)
  await setPanel(page, 'Toggle JSON source', false)
  expect(await settledCamera(page)).toBe(manual)
  await expect.poll(() => page.evaluate(async camera => {
    const path = '/src/features/project-manager/persistence.ts'
    const saved = await (await import(path)).loadAutosave()
    const viewport = saved?.diagram.viewport
    const matrix = new DOMMatrix(camera)
    return saved?.name === 'Viewport verification' && viewport && Math.abs(matrix.a - viewport.zoom) < .001 && Math.abs(matrix.e - viewport.x) < .1 && Math.abs(matrix.f - viewport.y) < .1
  }, manual)).toBe(true)
  await page.reload()
  await expect(page.locator('.table-node')).toHaveCount(2)
  await expect(page.locator('.flow-wrap')).toHaveAttribute('data-camera', 'ready')
  expect(await settledCamera(page)).toBe(manual)

  const next: Scenario = { ...scenario, count: 5 }
  assertOverview(next, (await generate(page, next)).frames)
  const nextCamera = await settledCamera(page)
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click()
  expect(await settledCamera(page)).not.toBe(nextCamera)
  const repeated = await generate(page, next, true)
  assertOverview(next, repeated.frames)
  expect(await settledCamera(page)).toBe(nextCamera)
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click()
  await page.getByRole('button', { name: 'Reset view', exact: true }).click()
  await settledCamera(page)
  const reset = await page.evaluate(() => window.overviewObservation.measure()!)
  assertOverview(next, [reset])
  await saveEvidence(page, 'repeat-and-reset', { initial, manual, repeated: repeated.frames, reset })
})
