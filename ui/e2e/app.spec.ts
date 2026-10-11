import path from 'node:path'
import { FIXTURES, expect, setup, shot, test } from './pkc'

const MASTER = 'ui-e2e-master-pass-1'

test('local vault: setup, entries, TOTP, attachments, agents, lock', async ({ page, pkc }) => {
  await page.goto(pkc.url)
  await shot(page, '01-welcome')
  await setup(page, { server: /This device only/, identity: /Create a new identity/, password: MASTER })
  const words = await page.getByTestId('phrase').locator('div').allTextContents()
  expect(words).toHaveLength(12)
  await shot(page, '02-recovery-phrase')
  await page.getByText('I wrote it down').click()
  await page.getByRole('button', { name: 'Open my vault' }).click()
  await expect(page.getByText('Your vault is empty')).toBeVisible()

  // New entry with generated password, TOTP, a secret field and an agent policy.
  await page.getByTestId('new-entry').click()
  const editor = page.getByTestId('editor')
  await editor.getByLabel('Title').fill('GitHub')
  await editor.getByLabel('Group').fill('Work/Dev')
  await editor.getByLabel('Username').fill('ovi')
  await editor.getByLabel('Website').fill('https://github.com')
  await editor.getByRole('button', { name: 'Generate' }).click()
  await expect(editor.getByTestId('generated')).not.toBeEmpty()
  await editor.getByRole('button', { name: 'Use this password' }).click()
  await expect(editor.getByLabel('Password', { exact: true })).not.toHaveValue('')
  await editor.getByLabel('One-time code (TOTP)').fill('JBSWY3DPEHPK3PXP')
  await editor.getByRole('button', { name: 'Add field' }).click()
  await editor.getByLabel('Field name').fill('token')
  await editor.getByLabel('Field value').fill('ghp_ui_e2e_SECRET_42')
  await editor.getByLabel('Only these hosts').fill('api.github.com')
  await shot(page, '03-editor')
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(editor).toBeHidden()

  const view = page.getByTestId('entry-view')
  await expect(view.getByTestId('entry-title')).toHaveText('GitHub')
  await expect(view.getByTestId('password')).toHaveText(/•+/)
  await view.getByRole('button', { name: 'Show Password' }).click()
  await expect(view.getByTestId('password')).not.toHaveText(/•/)
  await expect(view.getByTestId('totp')).toHaveText(/^\d{3} \d{3}$/)
  await expect(page.getByTestId('groups')).toContainText('Dev')

  // Attachments round-trip.
  await view.getByTestId('attach-file').setInputFiles({ name: 'deploy.key', mimeType: 'text/plain', buffer: Buffer.from('KEYDATA') })
  await expect(view.getByText('deploy.key')).toBeVisible()
  await shot(page, '04-entry')

  // Agents use the vault the app unlocked, and never see the value.
  const out = pkc.cli(['run', '-e', 'T=Work/Dev/GitHub#token', '--', 'sh', '-c', 'echo agent:$T'])
  expect(out.trim()).toBe('agent:[pkc:redacted]')
  expect(pkc.cli(['totp', 'Work/Dev/GitHub']).trim()).toMatch(/^\d{6}$/)
  await page.getByTestId('nav-agents').click()
  await expect(page.getByTestId('agent-status')).toHaveText(/Served by this app/)
  await expect(page.getByTestId('audit')).toContainText('run:sh', { timeout: 10_000 })
  await shot(page, '05-agents')

  // Edit: rename and move; search finds it.
  await page.getByTestId('nav-all').click()
  await page.getByText('GitHub', { exact: true }).first().click()
  await view.getByRole('button', { name: 'Edit' }).click()
  await editor.getByLabel('Title').fill('GitHub Work')
  await editor.getByLabel('Group').fill('Work')
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(view.getByTestId('entry-title')).toHaveText('GitHub Work')
  expect(pkc.cli(['ls'])).toContain('Work/GitHub Work')
  await page.getByLabel('Search').fill('zzz-nothing')
  await expect(page.getByText('No matches')).toBeVisible()
  await page.getByLabel('Search').fill('github')
  await expect(page.getByTestId('entry-list')).toContainText('GitHub Work')

  // History lists what each edit changed; restoring keeps the current version too.
  await view.getByRole('button', { name: /earlier version/ }).click()
  const history = page.getByRole('dialog')
  const versions = history.getByTestId('version')
  await expect(versions.first()).toContainText(/Title\s*GitHub\s*→\s*GitHub Work/)
  await shot(page, '06-history')
  await versions.nth(1).getByRole('button', { name: 'Restore' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Restore' }).click()
  await expect(view.getByTestId('entry-title')).toHaveText('GitHub')
  // KeePass timestamps have one-second resolution.
  await page.waitForTimeout(1100)
  await view.getByRole('button', { name: /earlier version/ }).click()
  await expect(versions.first()).toContainText(/Title\s*GitHub Work\s*→\s*GitHub/)
  await versions.nth(1).getByRole('button', { name: 'Restore' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Restore' }).click()
  await expect(view.getByTestId('entry-title')).toHaveText('GitHub Work')

  // Settings show the identity.
  await page.getByTestId('nav-settings').click()
  await expect(page.getByTestId('settings-pubky')).toHaveText(/^pubky/)
  await shot(page, '06-settings')

  // Lock: the app and agents lose access; a wrong password is refused.
  await page.getByRole('button', { name: 'Lock' }).click()
  await expect(page.getByRole('heading', { name: 'Unlock your vault' })).toBeVisible()
  expect(() => pkc.cli(['run', '-e', 'T=Work/GitHub Work#token', '--', 'true'])).toThrow()
  await page.getByLabel('Master password').fill('wrong-password')
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByRole('alert')).toHaveText(/Wrong master password|Incorrect/)
  await shot(page, '07-unlock')
  await page.getByLabel('Master password').fill(MASTER)
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByTestId('entry-list')).toContainText('GitHub Work')

  // Delete moves it to the recycle bin.
  await page.getByText('GitHub Work').first().click()
  await view.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('Your vault is empty')).toBeVisible()
})

test('import a KeePass file', async ({ page, pkc }) => {
  await page.goto(pkc.url)
  await setup(page, {
    server: /This device only/,
    identity: /Create a new identity/,
    importFile: path.join(FIXTURES, 'test_db_with_password.kdbx'),
    password: 'demopass',
    existing: true,
  })
  await page.getByText('I wrote it down').click()
  await page.getByRole('button', { name: 'Open my vault' }).click()
  await expect(page.getByTestId('entry-list').locator('button').first()).toBeVisible()
  const n = await page.getByTestId('entry-list').locator('button').count()
  expect(n).toBeGreaterThan(0)
  expect(pkc.cli(['ls']).trim().split('\n').length).toBe(n)
})

test('a page without the token cannot use the API', async ({ page, pkc }) => {
  await page.goto(pkc.url.split('#')[0])
  await expect(page.getByTestId('fatal')).toContainText('needs the link printed by `pkc web`')
})
