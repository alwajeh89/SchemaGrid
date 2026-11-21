import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const [folder = 'production', port = '4192'] = process.argv.slice(2)
const output = new URL(`./${folder}/`, import.meta.url)
const url = `http://127.0.0.1:${port}/`
const sizes = [[1920, 1080], [1440, 900], [1366, 768], [1024, 768], [768, 1024], [390, 844]]
const errors = []
const measurements = []
await mkdir(output, { recursive: true })

const server = spawn(process.execPath, ['scripts/preview-dist.mjs', '--port', port], { stdio: 'ignore' })
let browser

async function take(page, name) {
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: fileURLToPath(new URL(`${name}.png`, output)), animations: 'disabled' })
}

async function open(colorScheme, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce' })
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', event => { if (event.type() === 'error') errors.push(event.text()) })
  await page.goto(url)
  return page
}

async function dismissNotice(page) {
  const dismiss = page.getByRole('button', { name: 'Dismiss notification' })
  if (await dismiss.isVisible()) await dismiss.click()
}

async function generate(page, width) {
  await page.getByRole('button', { name: 'Explore an example' }).click()
  await page.locator('.table-node').nth(5).waitFor()
  await page.locator('.flow-wrap[data-camera=ready]').waitFor()
  if (width > 1100) await page.locator('.json-panel .monaco-editor').waitFor()
  await page.getByText('Saved locally', { exact: true }).waitFor()
  await dismissNotice(page)
  const measurement = await page.evaluate(() => {
    const table = document.querySelector('.table-node')
    const toolbar = document.querySelector('.diagram-toolbar')
    const search = document.querySelector('.smart-search')
    const navigation = document.querySelector('.canvas-navigation')
    return {
      size: [innerWidth, innerHeight],
      theme: document.documentElement.dataset.theme,
      tableWidth: table.offsetWidth,
      headerHeight: table.querySelector('.table-node-head').offsetHeight,
      rowHeight: table.querySelector('.table-col').offsetHeight,
      inlineSearch: getComputedStyle(search).display === 'flex' && search.offsetHeight <= toolbar.offsetHeight,
      toolbarFits: toolbar.scrollWidth <= toolbar.clientWidth + 1 && navigation.scrollWidth <= navigation.clientWidth + 1,
      logo: document.querySelector('.brand-symbol').naturalWidth > 0,
      fonts: ['Geist', 'Geist Mono'].map(family => Array.from(document.fonts).some(
        font => font.family.replaceAll('"', '') === family && font.status === 'loaded',
      )),
    }
  })
  measurements.push(measurement)
  if (measurement.tableWidth !== 304 || measurement.headerHeight !== 43 || measurement.rowHeight !== 32
    || !measurement.inlineSearch || !measurement.toolbarFits || !measurement.logo || !measurement.fonts.every(Boolean)) {
    throw new Error(`Visual contract failed: ${JSON.stringify(measurement)}`)
  }
}

async function desktopStates(page, color) {
  await page.locator('.table-node').filter({ has: page.getByLabel('customers', { exact: true }) }).click()
  await page.getByRole('region', { name: 'Table inspector' }).waitFor()
  await page.mouse.move(0, 0)
  await take(page, `selected-table-${color}`)
  await page.getByRole('button', { name: 'Toggle SQL output' }).click()
  await page.locator('.sql-panel .monaco-editor').waitFor()
  await take(page, `sql-${color}`)
  await page.getByRole('button', { name: 'Toggle SQL output' }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('button', { name: 'Open projects', exact: true }).click()
  await page.getByRole('dialog').locator('.project-entry strong').getByText('E-commerce', { exact: true }).waitFor()
  await take(page, `projects-${color}`)
  await page.keyboard.press('Escape')
  await dismissNotice(page)
  await page.locator('.topbar .export-menu summary').click()
  await take(page, `export-menu-${color}`)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Appearance settings' }).click()
  await page.getByRole('dialog').waitFor()
  await take(page, `appearance-${color}`)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+k')
  await page.getByRole('combobox', { name: 'Search commands' }).waitFor()
  await take(page, `command-palette-${color}`)
  await page.keyboard.press('Escape')
  for (const [tab, selector] of [['Explain', '.explain-layout'], ['Analyze', '.analyze-panel'], ['Compare', '.compare-panel']]) {
    await page.getByRole('tab', { name: tab }).click()
    await page.locator(selector).waitFor()
    await take(page, `${tab.toLowerCase()}-${color}`)
  }
  await page.getByRole('button', { name: 'SchemaGrid — Back to home' }).click()
  await page.getByRole('button', { name: 'Projects', exact: true }).click()
  await page.getByText('E-commerce', { exact: true }).waitFor()
  await take(page, `saved-projects-${color}`)
}

try {
  for (let attempt = 0; ; attempt++) {
    if (await fetch(url).then(response => response.ok).catch(() => false)) break
    if (server.exitCode !== null || attempt === 120) throw new Error(`Local preview failed to start at ${url}`)
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  browser = await chromium.launch({ channel: 'chrome' })
  for (const [width, height] of sizes) {
    const page = await open('dark', width, height)
    await page.getByRole('heading', { level: 1 }).waitFor()
    await take(page, `home-${width}x${height}`)
    await generate(page, width)
    await take(page, `workspace-${width}x${height}`)
    if (width === 1440) await desktopStates(page, 'dark')
    if (width === 390) {
      await page.getByRole('button', { name: 'Toggle JSON source' }).click()
      await page.locator('.json-panel .monaco-editor').waitFor()
      await take(page, 'json-drawer-390x844')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Toggle inspector' }).click()
      await page.getByRole('dialog').waitFor()
      await take(page, 'inspector-drawer-390x844')
    }
    console.log(`Captured ${width} × ${height}`)
    await page.close()
  }
  const light = await open('light', 1440, 900)
  await light.getByRole('heading', { level: 1 }).waitFor()
  await take(light, 'home-light')
  await generate(light, 1440)
  await take(light, 'workspace-light')
  await desktopStates(light, 'light')
  const phoneLight = await open('light', 390, 844)
  await phoneLight.getByRole('button', { name: 'Inspect items preview' }).press('Enter')
  await take(phoneLight, 'home-light-390x844')
  await phoneLight.getByRole('button', { name: 'Start designing' }).click()
  await phoneLight.getByText('No tables yet').waitFor()
  await take(phoneLight, 'empty-workspace-light-390x844')
  console.log('Captured light theme')
  if (errors.length) throw new Error(errors.join('\n'))
} finally {
  await writeFile(new URL('measurements.json', output), JSON.stringify({ measurements, errors }, null, 2))
  await browser?.close()
  server.kill()
}
