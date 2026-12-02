import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PKC, expect, setup, shot, test } from './pkc'

// Uses a signed-up disposable staging identity: PKC_STAGING_PHRASE, PKC_STAGING_PASSWORD.
const phrase = process.env.PKC_STAGING_PHRASE
const password = process.env.PKC_STAGING_PASSWORD

test.skip(!phrase || !password, 'PKC_STAGING_PHRASE / PKC_STAGING_PASSWORD not set')

test('staging: restore, edit and sync to a second device', async ({ page, pkc }) => {
  await page.goto(pkc.url)
  await setup(page, { server: /Pubky staging/, identity: /Restore with a recovery phrase/, phrase, password: password!, existing: true })
  await expect(page.getByText(/restored from the homeserver/)).toBeVisible()
  await shot(page, '10-staging-restored')
  await page.getByRole('button', { name: 'Open my vault' }).click()

  const title = `UI-${Date.now()}`
  await page.getByTestId('new-entry').click()
  const editor = page.getByTestId('editor')
  await editor.getByLabel('Title').fill(title)
  await editor.getByLabel('Group').fill('E2E')
  await editor.getByLabel('Password', { exact: true }).fill('staging-ui-secret')
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText(/Saved .* \(pushed\)/)).toBeVisible({ timeout: 30_000 })
  await shot(page, '11-staging-saved')

  // A second device sees it after restoring the same identity.
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'pkc-ui-b-'))
  const env = { ...process.env, PKC_HOME: other, PKC_SECRET_BACKEND: 'file' }
  try {
    execFileSync(PKC, ['init', '--phrase-stdin', '--password-stdin'], { env, input: `${password}\n${phrase}\n` })
    execFileSync(PKC, ['unlock', '--password-stdin', '--ttl', '2m'], { env, input: `${password}\n` })
    expect(execFileSync(PKC, ['ls', 'E2E/'], { env, encoding: 'utf8' })).toContain(`E2E/${title}`)
  } finally {
    try {
      execFileSync(PKC, ['lock'], { env })
    } catch {
      /* not running */
    }
    fs.rmSync(other, { recursive: true, force: true })
  }

  // Clean up through the UI; the deletion syncs too.
  await page.getByText(title).first().click()
  await page.getByTestId('entry-view').getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText(/Deleted .* \(pushed\)/)).toBeVisible({ timeout: 30_000 })
})
