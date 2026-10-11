import { expect, setup, shot, test } from './pkc'

test('entry icons: gallery pick, website icon on save, fetch missing', async ({ page, pkc }) => {
  await page.goto(pkc.url)
  await setup(page, { server: /This device only/, identity: /Create a new identity/, password: 'ui-e2e-icons-pass-1' })
  await page.getByText('I wrote it down').click()
  await page.getByRole('button', { name: 'Open my vault' }).click()

  // Gallery: search, tint, pick.
  await page.getByTestId('new-entry').click()
  const editor = page.getByTestId('editor')
  await editor.getByLabel('Title').fill('Launch')
  await editor.getByTestId('icon-button').click()
  const picker = page.getByTestId('icon-picker')
  await picker.getByRole('tab', { name: 'Gallery' }).click()
  await picker.getByLabel('Search icons').fill('rocket')
  await picker.getByRole('radio', { name: 'Violet' }).click()
  await shot(page, '40-icon-gallery')
  await picker.getByTestId('icon-gallery').getByRole('button').first().click()
  await expect(picker).toBeHidden()
  await expect(editor.getByTestId('icon-button').locator('img')).toBeVisible()
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(editor).toBeHidden()
  await expect(page.getByRole('option', { name: /Launch/ }).locator('img')).toBeVisible()

  // A new entry with a website gets the site's icon in the background.
  const site = new URL(pkc.url).origin
  await page.getByTestId('new-entry').click()
  await editor.getByLabel('Title').fill('Local site')
  await editor.getByLabel('Website').fill(site)
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('option', { name: /Local site/ }).locator('img')).toBeVisible()
  await shot(page, '41-icons-list')

  // Removing an icon falls back to the letter; Settings fetches it again.
  await page.getByTestId('entry-view').getByRole('button', { name: 'Edit' }).click()
  await editor.getByTestId('icon-button').click()
  await page.getByTestId('icon-picker').getByRole('button', { name: 'Use the letter instead' }).click()
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('option', { name: /Local site/ }).locator('img')).toHaveCount(0)
  await page.getByTestId('nav-settings').click()
  await page.getByTestId('fetch-icons').click()
  await expect(page.getByText('Added 1 website icon')).toBeVisible()
  await page.getByTestId('nav-all').click()
  await expect(page.getByRole('option', { name: /Local site/ }).locator('img')).toBeVisible()
})
