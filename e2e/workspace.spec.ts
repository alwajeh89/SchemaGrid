import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { loadExample, showSql } from './helpers/diagram'

async function completeSqlOutput(page: Page) {
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: '.sql', exact: true }).click()
  const download = await pending
  return readFile((await download.path())!, 'utf8')
}

test('completes the integrated SchemaGrid acceptance workflow', async ({ page }) => {
  test.setTimeout(60_000)
  await page.goto('/')
  await page.getByRole('button', { name: /start designing/i }).click()
  await loadExample(page, 'commerce')
  await expect(page.getByRole('region', { name: 'Entity relationship diagram', exact: true })).toBeVisible()
  await expect(page.locator('.table-node')).toHaveCount(6)

  const tableName = page.getByLabel('Table name', { exact: true })
  await tableName.fill('accounts')
  await tableName.press('Tab')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.locator('.table-node').first()).toContainText('accounts')
  await expect(page.locator('.table-node').first()).toContainText('new_column')
  await showSql(page)
  await expect(page.locator('.sql-editor')).toContainText('accounts')
  expect(await completeSqlOutput(page)).toContain('new_column')

  await page.getByLabel('SQL dialect').selectOption('mysql')
  await expect(page.locator('.sql-editor')).toContainText('MySQL DDL')
  await expect(page.locator('.sql-editor')).toContainText('`accounts`')

  await page.getByRole('tab', { name: 'Compare' }).click()
  await page.getByRole('button', { name: /save current version/i }).click()
  await page.getByRole('tab', { name: 'Design' }).click()
  await page.getByLabel('Table name', { exact: true }).fill('members')
  await page.getByLabel('Table name', { exact: true }).press('Tab')
  await page.getByRole('tab', { name: 'Compare' }).click()
  await expect(page.getByText('accounts → members')).toBeVisible()

  await page.getByRole('tab', { name: 'Explain' }).click()
  await expect(page.getByText('Why this exists')).toBeVisible()
  await page.getByRole('tab', { name: 'Analyze' }).click()
  await expect(page.getByText('Design analyzer')).toBeVisible()

  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('button', { name: 'Open projects' }).click()
  await expect(page.getByRole('heading', { name: 'Local projects' })).toBeVisible()
  await expect(page.getByText(/6 tables · Updated/)).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()

  await page.locator('.export-menu > summary').click()
  const projectPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: /Project JSON/ }).click()
  const projectDownload = await projectPromise
  const projectPath = await projectDownload.path()
  expect(projectPath).not.toBeNull()
  const exportedProject = JSON.parse(await readFile(projectPath!, 'utf8')) as { dialect: string; schema: { tables: unknown[] } }
  expect(exportedProject.dialect).toBe('mysql')
  expect(exportedProject.schema.tables).toHaveLength(6)

  const svgPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: /ERD SVG/ }).click()
  const svgDownload = await svgPromise
  expect(svgDownload.suggestedFilename()).toContain('erd.svg')
  const svgPath = await svgDownload.path()
  expect(svgPath).not.toBeNull()
  expect(await readFile(svgPath!, 'utf8')).toContain('<svg')
  const pngPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: /ERD PNG/ }).click()
  const pngDownload = await pngPromise
  expect(pngDownload.suggestedFilename()).toContain('erd.png')
  const pngPath = await pngDownload.path()
  expect(pngPath).not.toBeNull()
  expect((await readFile(pngPath!)).subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '.sql' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toContain('mysql.sql')
  const sqlPath = await download.path()
  expect(sqlPath).not.toBeNull()
  expect(await readFile(sqlPath!, 'utf8')).toContain('CREATE TABLE `members`')
})

test('preserves project identity and empty workspaces across autosave reloads', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: /start designing/i }).click()
  await page.getByLabel('Project name').fill('Autosave audit')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.locator('.save-indicator')).toHaveText('Saved locally')
  await page.reload()
  await expect(page.getByLabel('Project name')).toHaveValue('Autosave audit')
  await page.getByLabel('Project name').fill('Autosave audit restored')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('button', { name: 'Open projects' }).click()
  await expect(page.locator('.modal-body article')).toHaveCount(1)
  await expect(page.getByText('Autosave audit restored', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
})

test('keeps edits, SQL, analysis, and undo-redo synchronized', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: /start designing/i }).click()
  await loadExample(page, 'blog')
  const tableName = page.getByLabel('Table name', { exact: true })
  await tableName.fill('writers')
  await tableName.press('Tab')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await showSql(page)
  await expect(page.locator('.sql-editor')).toContainText('writers')
  expect(await completeSqlOutput(page)).toContain('new_column')
  await page.getByRole('button', { name: 'Undo' }).click()
  expect(await completeSqlOutput(page)).not.toContain('new_column')
  await page.getByRole('button', { name: 'Redo' }).click()
  expect(await completeSqlOutput(page)).toContain('new_column')
  await page.getByRole('tab', { name: 'Explain' }).click()
  await expect(page.getByText('User decision', { exact: false }).or(page.getByText('Manual', { exact: true }))).toBeVisible()
  await page.getByRole('tab', { name: 'Analyze' }).click()
  await expect(page.getByText('Design analyzer')).toBeVisible()
})

test('keeps essential controls reachable at a mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.getByRole('button', { name: /start designing/i }).click()
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible()
  await page.getByRole('button',{name:'Appearance settings',exact:true}).click(); await page.getByRole('radio',{name:'Light Studio',exact:true}).click(); await page.getByRole('button',{name:'Close Appearance settings'}).click()
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  await page.getByRole('button',{name:'Appearance settings',exact:true}).click(); await page.getByRole('radio',{name:'Graphite Pro',exact:true}).click(); await page.getByRole('button',{name:'Close Appearance settings'}).click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(page.getByRole('tab', { name: 'Design' })).toBeVisible()
  await expect(page.getByText('JSON source')).toBeVisible()
  await page.getByRole('tab', { name: 'Analyze' }).click()
  await expect(page.getByText('Design analyzer')).toBeVisible()
})

test('keeps the editor, diagram, and inspector usable at a tablet viewport', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 1024 })
  await page.goto('/')
  await page.getByRole('button', { name: /start designing/i }).click()
  await loadExample(page, 'hotel')
  await expect(page.getByText('JSON source')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Entity relationship diagram', exact: true })).toBeVisible()
  // The inspector is contextual: the example opens with a table selected.
  await expect(page.getByRole('region', { name: 'Table inspector' })).toBeVisible()
  await expect(page.getByLabel('Table name', { exact: true })).toBeVisible()
  await showSql(page)
  await expect(page.getByLabel('SQL dialect')).toBeVisible()
})

test('provides professional ERD layout, focus, relationship, and export controls without a Mini Map', async ({ page }) => {
  test.setTimeout(60_000)
  await page.goto('/')
  await page.getByRole('button', { name: /start designing/i }).click()
  await loadExample(page, 'commerce')
  await expect(page.getByLabel('Diagram toolbar')).toBeVisible()
  // The Mini Map is removed entirely: no map, no toggles.
  await expect(page.locator('.react-flow__minimap, .minimap-shell, .minimap-expand')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /mini ?map/i })).toHaveCount(0)

  const before = await page.locator('.react-flow__node').evaluateAll(nodes => nodes.map(node => (node as HTMLElement).style.transform))
  await page.getByLabel('Layout options').click()
  await page.getByRole('button', { name: 'Use vertical layout' }).click()
  await page.getByRole('button', { name: 'Auto layout', exact: true }).click()
  await expect(page.getByText('Vertical layout applied.')).toBeVisible()
  await page.getByRole('button', { name: 'Reset view', exact: true }).click()
  const after = await page.locator('.react-flow__node').evaluateAll(nodes => nodes.map(node => (node as HTMLElement).style.transform))
  expect(after).not.toEqual(before)
  const edgePaths = await page.locator('.relationship-path').evaluateAll(paths => paths.map(path => path.getAttribute('d')))
  expect(edgePaths.length).toBeGreaterThan(1)
  expect(new Set(edgePaths).size).toBe(edgePaths.length)
  const routeMetrics = await page.locator('.relationship-path').evaluateAll(paths => paths.map(path => {
    const svgPath = path as SVGPathElement; const length = svgPath.getTotalLength(); const start = svgPath.getPointAtLength(0); const end = svgPath.getPointAtLength(length)
    return { length, stretch: length / Math.max(1, Math.abs(end.x - start.x) + Math.abs(end.y - start.y)) }
  }))
  expect(Math.max(...routeMetrics.map(metric => metric.stretch))).toBeLessThan(4.5)
  const nodeIntersections = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll<HTMLElement>('.react-flow__node')].map(node => node.getBoundingClientRect())
    return [...document.querySelectorAll<SVGPathElement>('.relationship-path')].reduce((total, path) => {
      const length = path.getTotalLength(); const matrix = path.getScreenCTM(); if (!matrix) return total
      for (let index = 1; index < 50; index += 1) { const point = path.getPointAtLength(length * index / 50).matrixTransform(matrix); if (nodes.some(node => point.x > node.left + 2 && point.x < node.right - 2 && point.y > node.top + 2 && point.y < node.bottom - 2)) return total + 1 }
      return total
    }, 0)
  })
  expect(nodeIntersections).toBe(0)
  await page.getByLabel('Layout options').click()
  await page.getByLabel('Edge clearance').selectOption('28')
  const wideEdgePaths = await page.locator('.relationship-path').evaluateAll(paths => paths.map(path => path.getAttribute('d')))
  expect(wideEdgePaths).not.toEqual(edgePaths)
  await showSql(page)
  await expect(page.locator('.sql-editor')).toBeVisible()
  await page.screenshot({ path: 'test-results/erd-routing-desktop.png', fullPage: true })

  await page.getByLabel('Layout options').click()
  await page.getByLabel('Search tables').fill('order')
  await page.getByLabel('Search tables').press('Enter')
  await expect(page.locator('.table-node.selected')).toContainText(/order/i)
  await expect(page.locator('.table-node.dimmed').first()).toBeVisible()

  await page.getByLabel('Diagram display settings').click()
  await page.getByRole('button', { name: 'Hide relationship labels' }).click()
  await page.getByLabel('Diagram display settings').click()
  await expect(page.locator('.relationship-label')).toHaveCount(0)
  await page.locator('.react-flow__edge').first().focus()
  await page.locator('.react-flow__edge').first().press('Enter')
  await expect(page.getByText('Foreign key', { exact: true })).toBeVisible()
  await expect(page.getByText('References', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Relationship cardinality')).toBeVisible()

  await page.getByLabel('Export diagram').click()
  const svgPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: /SVG · full diagram/i }).click()
  const download = await svgPromise
  expect(download.suggestedFilename()).toContain('erd.svg')
  const path = await download.path()
  expect(path).not.toBeNull()
  const svg = await readFile(path!, 'utf8')
  expect(svg).toContain('<svg')
  expect(svg).not.toContain('diagram-toolbar')

  await page.waitForTimeout(900)
  await page.reload()
  await page.getByLabel('Layout options').click()
  await expect(page.getByRole('button', { name: 'Use vertical layout' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByLabel('Edge clearance')).toHaveValue('28')
  await page.getByLabel('Diagram display settings').click()
  await expect(page.getByRole('button', { name: 'Show relationship labels' })).toBeVisible()
})
