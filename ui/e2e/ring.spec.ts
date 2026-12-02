import { expect, shot, test } from './pkc'

// Reaches the Pubky Ring relay; the QR shows without any click on the identity step.
test('setup offers Pubky Ring first, with its QR already open', async ({ page, pkc }) => {
  await page.goto(pkc.url)
  await page.getByRole('button', { name: 'Get started' }).click()
  await page.getByText(/Pubky staging/).click()
  await page.getByRole('button', { name: 'Continue' }).click()
  const radios = page.getByRole('radio')
  await expect(radios.first()).toHaveAccessibleName(/Sign in with Pubky Ring/)
  await expect(radios.first()).toBeChecked()
  await expect(page.getByAltText('Pubky Ring QR code')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('Scan with Pubky Ring and approve')).toBeVisible()
  await shot(page, '02-ring-qr')

  // Without a homeserver, the Pubky identity step is skipped and setup goes straight to Your vault.
  await page.getByRole('button', { name: 'Back' }).click()
  await page.getByText(/This device only/).click()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('heading', { name: 'Your vault' })).toBeVisible()
  await expect(page.getByText('Sign in with Pubky Ring')).toHaveCount(0)
})
