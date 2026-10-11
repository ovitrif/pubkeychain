import QRCode from 'qrcode'
import { expect, setup, shot, test } from './pkc'

const MASTER = 'ui-e2e-master-pass-2'
const URI = 'otpauth://totp/GitHub:ovi@example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub'

test.use({ viewport: { width: 400, height: 760 } })

test('mini mode: QR screenshot drop, keyboard search, inline detail, copy shortcuts', async ({ page, pkc }) => {
  await page.goto(pkc.url)
  await setup(page, { server: /This device only/, identity: /Create a new identity/, password: MASTER })
  await page.getByText('I wrote it down').click()
  await page.getByRole('button', { name: 'Open my vault' }).click()
  await expect(page.getByText('Your vault is empty')).toBeVisible()
  await expect(page.getByTestId('nav-all')).toBeHidden()
  await expect(page.getByTestId('view-picker')).toBeVisible()

  // A loose screen grab: the QR sits off-centre among other content.
  const qr = await QRCode.toDataURL(URI, { margin: 2, scale: 5 })
  await page.getByTestId('new-entry').click()
  const editor = page.getByTestId('editor')
  await page.getByTestId('otp-field').evaluate(async (el, src) => {
    const img = new Image()
    img.src = src
    await img.decode()
    const c = document.createElement('canvas')
    c.width = 900
    c.height = 600
    const g = c.getContext('2d')!
    g.fillStyle = '#e8e8ef'
    g.fillRect(0, 0, 900, 600)
    g.fillStyle = '#333'
    g.font = '28px sans-serif'
    g.fillText('Scan this code with your authenticator app', 30, 60)
    g.fillRect(30, 90, 300, 14)
    g.drawImage(img, 480, 160)
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'))
    const dt = new DataTransfer()
    dt.items.add(new File([blob], 'CleanShot 2026-10-10.png', { type: 'image/png' }))
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, qr)
  await expect(editor.getByLabel('One-time code (TOTP)')).toHaveValue(URI)
  await expect(editor.getByLabel('Title')).toHaveValue('GitHub')
  await expect(editor.getByLabel('Username')).toHaveValue('ovi@example.com')
  await editor.getByLabel('Password', { exact: true }).fill('gh-pass-123')
  await shot(page, '20-mini-editor-qr')
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(editor).toBeHidden()

  await page.getByTestId('new-entry').click()
  await editor.getByLabel('Title').fill('Gitea')
  await editor.getByLabel('Username').fill('ovi-gitea')
  await editor.getByLabel('Password', { exact: true }).fill('gitea-pass-456')
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(editor).toBeHidden()

  // Keyboard only: focus search, filter, move, open, copy.
  await page.locator('body').click({ position: { x: 5, y: 700 } })
  await page.keyboard.press('/')
  await expect(page.getByLabel('Search')).toBeFocused()
  await page.keyboard.type('git')
  await expect(page.getByRole('option')).toHaveCount(2)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  const inline = page.getByTestId('inline-detail')
  await expect(inline).toBeVisible()
  const first = await inline.getByTestId('entry-title').textContent()
  await page.keyboard.press('ArrowDown')
  await expect(inline.getByTestId('entry-title')).not.toHaveText(first!)
  await shot(page, '21-mini-inline-detail')

  await page.keyboard.press('ControlOrMeta+c')
  const title = await inline.getByTestId('entry-title').textContent()
  const want = title === 'GitHub' ? 'gh-pass-123' : 'gitea-pass-456'
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(want)
  await page.keyboard.press('ControlOrMeta+b')
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(title === 'GitHub' ? 'ovi@example.com' : 'ovi-gitea')

  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('option')).toHaveCount(2)
  await page.getByLabel('Search').blur()
  await page.keyboard.press('Escape')
  await expect(inline).toBeHidden()
  await page.keyboard.press('ArrowRight')
  await expect(inline).toBeVisible()
  await page.keyboard.press('ArrowLeft')
  await expect(inline).toBeHidden()
})
