import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test as base, expect, type Page } from '@playwright/test'

const root = path.resolve(import.meta.dirname, '../..')
export const PKC = process.env.PKC_BIN ?? path.join(root, 'target/debug/pkc')
export const FIXTURES = path.join(root, 'tests/fixtures')
export const SHOTS = path.join(import.meta.dirname, 'screenshots')

export type Pkc = {
  home: string
  url: string
  /** Run the CLI against the same profile, as an agent would. */
  cli: (args: string[], input?: string) => string
}

function startWeb(home: string): Promise<{ proc: ChildProcess; url: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(PKC, ['web', '--no-open'], {
      env: { ...process.env, PKC_HOME: home, PKC_SECRET_BACKEND: 'file' },
    })
    let out = ''
    const timer = setTimeout(() => reject(new Error(`pkc web did not start: ${out}`)), 15_000)
    proc.stdout.on('data', (d) => {
      out += d
      const m = out.match(/pkc web: (\S+)/)
      if (m) {
        clearTimeout(timer)
        resolve({ proc, url: m[1] })
      }
    })
    proc.stderr.on('data', (d) => (out += d))
    proc.on('exit', (c) => reject(new Error(`pkc web exited ${c}: ${out}`)))
  })
}

export const test = base.extend<{ pkc: Pkc }>({
  pkc: async ({}, use) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pkc-ui-'))
    const { proc, url } = await startWeb(home)
    const env = { ...process.env, PKC_HOME: home, PKC_SECRET_BACKEND: 'file' }
    await use({
      home,
      url,
      cli: (args, input) => execFileSync(PKC, args, { env, input, encoding: 'utf8' }),
    })
    try {
      execFileSync(PKC, ['lock'], { env })
    } catch {
      /* already locked */
    }
    proc.kill('SIGINT')
    fs.rmSync(home, { recursive: true, force: true })
  },
})

export { expect }

export async function shot(page: Page, name: string) {
  if (process.env.PKC_SHOTS !== '1') return
  fs.mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
}

/** Walk the setup wizard. */
export async function setup(
  page: Page,
  o: { server: RegExp; identity?: RegExp; phrase?: string; invite?: string; importFile?: string; password: string; existing?: boolean },
) {
  await expect(page.getByRole('heading', { name: /agents can use, but never read/ })).toBeVisible()
  await page.getByRole('button', { name: 'Get started' }).click()
  await page.getByText(o.server).click()
  await page.getByRole('button', { name: 'Continue' }).click()
  if (o.identity && !o.server.test('This device only')) {
    await page.getByText(o.identity).click()
    if (o.phrase) await page.getByRole('textbox', { name: 'Recovery phrase' }).fill(o.phrase)
    if (o.invite) await page.getByLabel(/Invite code/).fill(o.invite)
    await page.getByRole('button', { name: 'Continue' }).click()
  }
  if (o.importFile) await page.getByTestId('import-file').setInputFiles(o.importFile)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel('Master password').fill(o.password)
  if (!o.existing) await page.getByLabel('Repeat it').fill(o.password)
  const submitLabel = o.importFile ? 'Import vault' : o.existing ? 'Open vault' : 'Create vault'
  await page.getByRole('button', { name: submitLabel }).click()
  await expect(page.getByRole('heading', { name: "You're set" })).toBeVisible({ timeout: 60_000 })
}
