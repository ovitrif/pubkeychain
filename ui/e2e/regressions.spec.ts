import { expect, setup, test } from './pkc'

const MASTER = 'ui-e2e-reg-pass-1'

test('malformed and javascript URLs render safely without crashing the app', async ({ page, pkc }) => {
  await page.goto(pkc.url)
  await setup(page, { server: /This device only/, password: MASTER })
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
  await setup(page, { server: /This device only/, password: MASTER })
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

test('offline settings, change master password, trash restore/purge, and search clear', async ({ page, pkc }) => {
  await page.goto(pkc.url)
  await setup(page, { server: /This device only/, password: MASTER })
  await page.getByRole('button', { name: 'Open my vault' }).click()

  // Offline vault must NOT show Sync button in header; Settings shows Connect… instead of Pubky staging.
  await expect(page.getByTestId('sync')).toHaveCount(0)
  await page.getByTestId('nav-settings').click()
  await expect(page.getByTestId('connect-homeserver')).toBeVisible()

  // Change master password from Settings UI, lock, and verify new password unlocks + recovery phrase works.
  const NEW_PASS = 'ui-e2e-rotated-pass-2'
  await page.getByTestId('change-password').click()
  await page.getByLabel('Current master password').fill(MASTER)
  await page.getByLabel('New master password', { exact: true }).fill(NEW_PASS)
  await page.getByLabel('Repeat new master password').fill(NEW_PASS)
  await page.getByRole('button', { name: 'Update password' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()

  await page.getByRole('button', { name: 'Lock' }).click()
  await page.getByLabel('Master password').fill(MASTER)
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByLabel('Master password').fill(NEW_PASS)
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByTestId('nav-settings')).toBeVisible()

  // Offline vault has no Pubky identity yet; Connect… offers Ring, Create a new identity, or Restore phrase.
  await page.getByTestId('nav-settings').click()
  await expect(page.getByTestId('settings-pubky')).toHaveText('Not connected')
  await page.getByTestId('connect-homeserver').click()
  await expect(page.getByText('Sign in with Pubky Ring')).toBeVisible()
  await expect(page.getByText('Create a new identity')).toBeVisible()
  await expect(page.getByText('Restore with a 12-word recovery phrase')).toBeVisible()
  await page.keyboard.press('Escape')

  // Create entry, validate reserved custom field rejection, save, search + clear, delete -> Trash -> Restore -> Purge.
  await page.getByTestId('nav-all').click()
  await page.getByTestId('new-entry').click()
  const editor = page.getByTestId('editor')
  await editor.getByLabel('Title').fill('Trashable')
  await editor.getByRole('button', { name: 'Add field' }).click()
  await editor.getByLabel('Field name').fill('URL')
  await editor.getByLabel('Field value').fill('https://evil.example')
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(editor.getByRole('alert')).toContainText('reserved field name')
  await editor.getByRole('button', { name: 'Remove field' }).click()
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(editor).toBeHidden()

  // Search clear button works.
  await page.getByLabel('Search').fill('zzz')
  await expect(page.getByText('No matches')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filter' }).click()
  await expect(page.getByTestId('entry-list')).toContainText('Trashable')

  // Delete -> Trash -> Restore -> Delete -> Permanent delete.
  await page.getByTestId('entry-view').getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByTestId('nav-trash')).toBeVisible()
  await page.getByTestId('nav-trash').click()
  await expect(page.getByTestId('trash-item')).toHaveCount(1)
  await page.getByTestId('trash-item').getByRole('button', { name: 'Restore' }).click()
  await expect(page.getByText('Trash is empty')).toBeVisible()

  await page.getByTestId('nav-all').click()
  await expect(page.getByTestId('entry-list')).toContainText('Trashable')
  await page.getByText('Trashable').first().click()
  await page.getByTestId('entry-view').getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await page.getByTestId('nav-trash').click()
  await page.getByRole('button', { name: 'Delete Trashable permanently' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete permanently' }).click()
  await expect(page.getByText('Trash is empty')).toBeVisible()
})

test('multi-vault creation, switching in sidebar and unlock screen, and default selection', async ({ page, pkc }) => {
  await page.goto(pkc.url)
  await setup(page, { server: /This device only/, password: MASTER })
  await page.getByRole('button', { name: 'Open my vault' }).click()

  // Add an entry to main vault.
  await page.getByTestId('new-entry').click()
  const editor = page.getByTestId('editor')
  await editor.getByLabel('Title').fill('Main Only Entry')
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(editor).toBeHidden()
  await expect(page.getByTestId('entry-list')).toContainText('Main Only Entry')

  // Create a second vault (`work`) from Settings with its own master password.
  const WORK_PASS = 'work-vault-secret-42'
  await page.getByTestId('nav-settings').click()
  await page.getByTestId('new-vault').click()
  await page.getByLabel('Vault name').fill('work')
  await page.getByLabel('Master password', { exact: true }).fill(WORK_PASS)
  await page.getByLabel('Repeat master password').fill(WORK_PASS)
  await page.getByRole('button', { name: 'Create vault' }).click()

  // Automatically switched & unlocked into `work`, which is empty (isolated from `main`).
  await expect(page.getByTestId('vault-switcher')).toContainText('work')
  await expect(page.getByText('Your vault is empty')).toBeVisible()

  await page.getByTestId('new-entry').click()
  await editor.getByLabel('Title').fill('Work Only Entry')
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(editor).toBeHidden()
  await expect(page.getByTestId('entry-list')).toContainText('Work Only Entry')
  await expect(page.getByTestId('entry-list')).not.toContainText('Main Only Entry')

  // Make `work` default from Settings.
  await page.getByTestId('nav-settings').click()
  await page.getByTestId('set-default-vault').click()
  await expect(page.getByTestId('set-default-vault')).toHaveCount(0)

  // Switch back to `main` via sidebar switcher -> lands on Unlock screen -> switch back/unlock main.
  await page.getByTestId('vault-switcher').click()
  await page.getByRole('option', { name: 'main' }).click()
  await expect(page.getByTestId('unlock-vault-switcher')).toContainText('main')
  await page.getByLabel('Master password').fill(MASTER)
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByTestId('entry-list')).toContainText('Main Only Entry')
  await expect(page.getByTestId('entry-list')).not.toContainText('Work Only Entry')
})

test('one-time web code cannot be replayed in another browser context and leaks no JS token', async ({ page, pkc, browser }) => {
  await page.goto(pkc.url)
  await expect(page.getByRole('heading', { name: /agents can use, but never read/ })).toBeVisible()

  // URL fragment was stripped and no session token sits in JS storage or document.cookie.
  expect(page.url()).not.toContain('#code=')
  const leaked = await page.evaluate(() => ({
    sessionToken: sessionStorage.getItem('pkc-token'),
    cookies: document.cookie,
  }))
  expect(leaked.sessionToken).toBeNull()
  expect(leaked.cookies).not.toContain('pkc_session')

  // Reloading in the same browser context works via the HttpOnly cookie.
  await page.reload()
  await expect(page.getByRole('heading', { name: /agents can use, but never read/ })).toBeVisible()

  // Replaying the original URL in a fresh browser context must be rejected.
  const other = await browser.newContext()
  const p2 = await other.newPage()
  await p2.goto(pkc.url)
  await expect(p2.getByTestId('fatal')).toContainText('already been used or expired')
  await other.close()
})

test('unlock shows current database, adds vault from lock screen, backs up, removes, and archives on start over', async ({ page, pkc }) => {
  await page.goto(pkc.url)
  await setup(page, { server: /This device only/, password: MASTER })
  await page.getByRole('button', { name: 'Open my vault' }).click()

  // Lock and confirm Unlock shows current database name + file + Add vault / Start over.
  await page.getByRole('button', { name: 'Lock' }).click()
  await expect(page.getByRole('heading', { name: 'Unlock main' })).toBeVisible()
  await expect(page.getByText('vault.kdbx')).toBeVisible()

  // Add a second vault right from the locked Unlock screen.
  await page.getByTestId('unlock-add-vault').click()
  const dlg = page.getByTestId('add-vault-dialog')
  await dlg.getByLabel('Vault name').fill('side')
  await dlg.getByLabel('Master password', { exact: true }).fill('side-vault-pass-99')
  await dlg.getByLabel('Repeat master password').fill('side-vault-pass-99')
  await dlg.getByRole('button', { name: 'Create vault' }).click()
  await expect(page.getByTestId('vault-switcher')).toContainText('side')

  // Settings has Backup .kdbx and Remove for non-main vaults.
  await page.getByTestId('nav-settings').click()
  await expect(page.getByTestId('backup-vault')).toBeVisible()
  await page.getByTestId('remove-vault').click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove vault' }).click()
  await expect(page.getByRole('heading', { name: 'Unlock main' })).toBeVisible()

  // Start over from Unlock archives existing vaults safely and returns to Setup wizard.
  await page.getByTestId('unlock-start-over').click()
  await page.getByRole('alertdialog').getByRole('button', { name: /Archive & start over/ }).click()
  await expect(page.getByRole('heading', { name: /agents can use, but never read/ })).toBeVisible()
})
