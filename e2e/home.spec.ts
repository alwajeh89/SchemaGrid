import { expect, test } from '@playwright/test'

test('returns home from the logo and resumes the same saved workspace', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Local-first · No account', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: /explore an example/i }).click()
  await expect(page.locator('.table-node')).toHaveCount(6)
  await expect(page.locator('.layout-progress')).toHaveCount(0)
  await page.getByRole('textbox', { name: 'Project name', exact: true }).fill('Preserved home project')
  await page.getByRole('button', { name: 'SchemaGrid — Back to home', exact: true }).click()
  await expect(page.getByRole('heading', { name: /Turn JSON into a database/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Resume project' })).toBeVisible()
  await page.getByRole('button', { name: 'Resume project' }).click()
  await expect(page.getByRole('textbox', { name: 'Project name', exact: true })).toHaveValue('Preserved home project')
  await expect(page.locator('.table-node')).toHaveCount(6)
  await page.reload()
  await expect(page.getByRole('textbox', { name: 'Project name', exact: true })).toHaveValue('Preserved home project')
  await expect(page.locator('.table-node')).toHaveCount(6)
})

test('the home control is keyboard accessible at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/')
  await page.getByRole('button', { name: /start designing/i }).click()
  const home = page.getByRole('button', { name: 'SchemaGrid — Back to home', exact: true })
  await home.focus(); await home.press('Enter')
  await expect(page.getByRole('heading', { name: /Turn JSON into a database/ })).toBeVisible()
})
