import { expect, test, type Page } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { organizationProject } from './fixtures/highDegree'
import { THEMES, THEME_IDS } from '../src/lib/themes'

// Automated WCAG 2.1 A/AA scan with axe-core (open source) on every major view in every theme.
// Automated scans cannot prove accessibility; keyboard workflows are covered in other specs.
type Violation = { id: string; impact: string | null; help: string; nodes: Array<{ target: string[] }> }
async function scan(page: Page, view: string, theme: string, results: object[]) {
  await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })
  const started = Date.now()
  const violations = await page.evaluate(async () => {
    const report = await (window as unknown as { axe: { run(context: Document, options: object): Promise<{ violations: Violation[] }> } }).axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] })
    return report.violations.map(item => ({ id: item.id, impact: item.impact, help: item.help, nodes: item.nodes.slice(0, 5).map(node => ({ target: node.target })), count: item.nodes.length }))
  })
  results.push({ theme, view, ms: Date.now() - started, violations })
  return violations as Array<Violation & { count: number }>
}

test('axe-core finds no critical WCAG 2.1 A/AA violations across views and themes', async ({ page }) => {
  // 24 full-page scans over editors and the canvas: give the audit its own generous budget.
  test.setTimeout(900000)
  const results: object[] = []
  // Steady state: entrance animations would otherwise be measured mid-fade (reduced motion is honored).
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/')
  const welcome = await scan(page, 'welcome', 'default', results)
  await page.getByRole('button', { name: /start designing/i }).click()
  await page.getByLabel('Import project file').setInputFiles({ name: 'hub.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(organizationProject(5))) })
  await expect(page.locator('.table-node')).toHaveCount(6); await expect(page.locator('.layout-progress')).toHaveCount(0)
  const critical: string[] = welcome.filter(item => item.impact === 'critical').map(item => `welcome: ${item.id}`)
  for (const theme of THEME_IDS) {
    await page.getByRole('button', { name: 'Appearance settings', exact: true }).click()
    await page.getByRole('radio', { name: THEMES[theme].name, exact: true }).click()
    const dialog = await scan(page, 'appearance dialog', theme, results)
    await page.getByRole('button', { name: 'Close Appearance settings' }).click()
    critical.push(...dialog.filter(item => item.impact === 'critical').map(item => `${theme} appearance: ${item.id}`))
    for (const tab of ['Design', 'Explain', 'Analyze', 'Compare']) {
      await page.getByRole('tab', { name: tab }).click(); await page.waitForTimeout(350)
      critical.push(...(await scan(page, tab, theme, results)).filter(item => item.impact === 'critical').map(item => `${theme} ${tab}: ${item.id}`))
    }
    await page.getByRole('tab', { name: 'Design' }).click()
    await page.keyboard.press('Control+k'); await expect(page.getByRole('combobox', { name: 'Search commands' })).toBeVisible()
    critical.push(...(await scan(page, 'command palette', theme, results)).filter(item => item.impact === 'critical').map(item => `${theme} palette: ${item.id}`))
    await page.keyboard.press('Escape')
  }
  await mkdir('docs/qa', { recursive: true }); await writeFile('docs/qa/accessibility.json', JSON.stringify({ recordedAt: new Date().toISOString(), tool: 'axe-core 4.14.0', tags: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'], results }, null, 2))
  expect(critical).toEqual([])
})
