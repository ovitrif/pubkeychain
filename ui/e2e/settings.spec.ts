import { expect, setup, test } from './pkc'

test('settings: ⌘, opens them; appearance is Auto by default and switches between Auto, Light and Dark', async ({ page, pkc }) => {
  await page.goto(pkc.url)
  await setup(page, { server: /This device only/, password: 'ui-e2e-settings-pass-1' })
  await page.getByRole('button', { name: 'Open my vault' }).click()

  await page.getByLabel('Search').focus()
  await page.keyboard.press('ControlOrMeta+Comma')
  const appearance = page.getByRole('radiogroup', { name: 'Appearance' })
  await expect(appearance).toBeVisible()
  await expect(appearance.getByRole('radio', { name: 'Auto' })).toHaveAttribute('aria-checked', 'true')

  const html = page.locator('html')
  await expect(html).toHaveClass(/dark/)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(html).not.toHaveClass(/dark/)

  await appearance.getByRole('radio', { name: 'Dark' }).click()
  await expect(html).toHaveClass(/dark/)
  await page.reload()
  await expect(page.locator('html')).toHaveClass(/dark/)

  await page.keyboard.press('ControlOrMeta+Comma')
  await appearance.getByRole('radio', { name: 'Light' }).click()
  await expect(html).not.toHaveClass(/dark/)
  await appearance.getByRole('radio', { name: 'Auto' }).click()
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(html).toHaveClass(/dark/)

  const accent = page.getByRole('radiogroup', { name: 'Accent color' })
  await expect(accent.getByRole('radio', { name: 'Emerald' })).toHaveAttribute('aria-checked', 'true')
  await expect(html).not.toHaveAttribute('data-accent')
  await accent.getByRole('radio', { name: 'Glacier' }).click()
  await expect(html).toHaveAttribute('data-accent', 'glacier')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'glacier')
  await page.keyboard.press('ControlOrMeta+Comma')
  await page.getByRole('radiogroup', { name: 'Accent color' }).getByRole('radio', { name: 'Emerald' }).click()
  await expect(page.locator('html')).not.toHaveAttribute('data-accent')
})
