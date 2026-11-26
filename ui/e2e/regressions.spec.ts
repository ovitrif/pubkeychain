import { expect, setup, test } from './pkc'

const MASTER = 'ui-e2e-reg-pass-1'

test('malformed and javascript URLs render safely without crashing the app', async ({ page, pkc }) => {
  await page.goto(pkc.url)
  await setup(page, { server: /This device only/, identity: /Create a new identity/, password: MASTER })
  await page.getByText('I wrote it down').click()
  await page.getByRole('button', { name: 'Open my vault' }).click()

  // Entry with malformed URL text (e.g. imported from KeePass).
  await page.getByTestId('new-entry').click()
  const editor = page.getByTestId('editor')
  await editor.getByLabel('Title').fill('Weird URL')
  await editor.getByLabel('Website').fill('not a valid url {REF:A@I:123}')
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(editor).toBeHidden()

  const view = page.getByTestId('entry-view')
  await expect(view.getByTestId('entry-title')).toHaveText('Weird URL')
  await expect(view.getByText('not a valid url {REF:A@I:123}')).toBeVisible()

  // Entry with javascript: URL must NOT render a clickable javascript: anchor.
  await page.getByTestId('new-entry').click()
  await editor.getByLabel('Title').fill('JS Scheme')
  await editor.getByLabel('Website').fill('javascript:alert(1)')
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(editor).toBeHidden()

  await expect(view.getByTestId('entry-title')).toHaveText('JS Scheme')
  await expect(view.locator('a[href^="javascript:"]')).toHaveCount(0)
})

test('setting unlock TTL to Never keeps vault unlocked and renders Never in Agents', async ({ page, pkc }) => {
  await page.goto(pkc.url)
  await setup(page, { server: /This device only/, identity: /Create a new identity/, password: MASTER })
  await page.getByText('I wrote it down').click()
  await page.getByRole('button', { name: 'Open my vault' }).click()

  await page.getByTestId('nav-settings').click()
  const ttlTrigger = page.getByRole('combobox', { name: 'Lock after inactivity' })
  await ttlTrigger.click()
  await page.getByRole('option', { name: 'Never' }).click()
  await expect(ttlTrigger).toContainText('Never')

  // Reloading must keep the vault unlocked (not auto-lock on ttl=0).
  await page.reload()
  await expect(page.getByTestId('nav-agents')).toBeVisible()
  await page.getByTestId('nav-agents').click()
  await expect(page.getByTestId('agents-panel')).toContainText('Never')
  await expect(page.getByTestId('agents-panel')).not.toContainText('0 h')
})
