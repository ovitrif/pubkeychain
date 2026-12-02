// Records the footage for the launch and walkthrough videos (media/). Not part of the test run:
// PKC_CAPTURE=1 pnpm exec playwright test capture --workers 1
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { CDPSession, Locator, Page } from '@playwright/test'
import QRCode from 'qrcode'
import { expect, test } from './pkc'

const MEDIA = path.resolve(import.meta.dirname, '../../media')
const OUT = path.join(MEDIA, 'public/footage')
const DEMO = path.join(MEDIA, 'assets/demo.kdbx')
const DEMO_PASSWORD = 'Desk-Test-Passphrase-42'
const FPS = 30

test.skip(!process.env.PKC_CAPTURE, 'footage capture runs only with PKC_CAPTURE=1')
// Window sizes match the desktop app: compact setup, the main window, the tray's mini window.
const SETUP = { width: 680, height: 800 }
const MAIN = { width: 1280, height: 820 }
const MINI = { width: 420, height: 780 }

test.use({ viewport: SETUP, deviceScaleFactor: 2 })
test.setTimeout(10 * 60_000)

/** A drawn cursor with click ripples and a key-press badge: CDP screencasts show neither. */
const OVERLAY = `
(() => {
  const css = document.createElement('style');
  css.textContent = \`
    #pkc-cursor{position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none;transform:translate(-4px,-3px);transition:opacity .2s}
    .pkc-ripple{position:fixed;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:2px solid #c8ff00;z-index:2147483646;pointer-events:none;animation:pkc-r .55s ease-out forwards}
    @keyframes pkc-r{from{transform:scale(.3);opacity:.9}to{transform:scale(1.5);opacity:0}}
    #pkc-keys{position:fixed;left:50%;bottom:28px;transform:translateX(-50%) translateY(12px);opacity:0;z-index:2147483647;pointer-events:none;
      font:600 17px/1 'Geist Variable',system-ui;color:#f4f4f5;background:rgba(20,22,16,.88);border:1px solid rgba(200,255,0,.35);
      box-shadow:0 8px 30px rgba(0,0,0,.45),0 0 0 1px rgba(255,255,255,.04) inset;border-radius:12px;padding:11px 16px;letter-spacing:.02em;transition:all .18s ease-out}
    #pkc-keys.on{opacity:1;transform:translateX(-50%)}
  \`;
  const cur = document.createElement('div');
  cur.id = 'pkc-cursor';
  cur.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2l15 10.5-6.5 1.2 3.9 7.4-2.9 1.5-3.9-7.5L4 20z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  const keys = document.createElement('div');
  keys.id = 'pkc-keys';
  const mount = () => { document.head.append(css); document.body.append(cur, keys); };
  if (document.body) mount(); else addEventListener('DOMContentLoaded', mount);
  addEventListener('mousemove', (e) => { cur.style.left = e.clientX + 'px'; cur.style.top = e.clientY + 'px'; }, true);
  addEventListener('mousedown', (e) => {
    const r = document.createElement('div'); r.className = 'pkc-ripple';
    r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px';
    document.body.append(r); setTimeout(() => r.remove(), 600);
  }, true);
  let t;
  window.__pkcKeys = (label) => { keys.textContent = label; keys.classList.add('on'); clearTimeout(t); t = setTimeout(() => keys.classList.remove('on'), 1100); };
  window.__pkcCursor = (show) => { cur.style.opacity = show ? '1' : '0'; };
})();
`

class Recorder {
  private cdp?: CDPSession
  private frames: { t: number; file: string }[] = []
  private dir = ''
  constructor(private page: Page) {}

  async start(name: string) {
    this.dir = path.join(MEDIA, '.frames', name)
    fs.rmSync(this.dir, { recursive: true, force: true })
    fs.mkdirSync(this.dir, { recursive: true })
    this.frames = []
    this.cdp = await this.page.context().newCDPSession(this.page)
    this.cdp.on('Page.screencastFrame', async (f) => {
      const file = path.join(this.dir, `${String(this.frames.length).padStart(5, '0')}.jpg`)
      fs.writeFileSync(file, Buffer.from(f.data, 'base64'))
      this.frames.push({ t: f.metadata.timestamp ?? Date.now() / 1000, file })
      await this.cdp?.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
    })
    await this.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 94, maxWidth: 2880, maxHeight: 1800, everyNthFrame: 1 })
    await this.page.waitForTimeout(400)
  }

  /** Stop and encode a constant-frame-rate clip, holding each frame until the next one. */
  async stop(name: string) {
    await this.page.waitForTimeout(600)
    await this.cdp?.send('Page.stopScreencast')
    await this.cdp?.detach()
    const list = this.frames
      .map((f, i) => {
        const next = this.frames[i + 1]?.t ?? f.t + 0.6
        return `file '${f.file}'\nduration ${Math.max(next - f.t, 1 / FPS).toFixed(4)}`
      })
      .join('\n')
    const listFile = path.join(this.dir, 'list.txt')
    fs.writeFileSync(listFile, `${list}\nfile '${this.frames.at(-1)!.file}'\n`)
    execFileSync('ffmpeg', [
      '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile,
      '-vf', `fps=${FPS},scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=lanczos,format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '12', '-movflags', '+faststart',
      path.join(OUT, `${name}.mp4`),
    ])
  }
}

async function moveTo(page: Page, target: Locator, steps = 28) {
  await target.scrollIntoViewIfNeeded()
  const box = await target.boundingBox()
  if (!box) throw new Error('target has no box')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps })
}

async function click(page: Page, target: Locator, pause = 350) {
  await moveTo(page, target)
  await page.waitForTimeout(120)
  await target.click()
  await page.waitForTimeout(pause)
}

async function typeIn(page: Page, target: Locator, text: string, delay = 55) {
  await click(page, target, 150)
  await target.pressSequentially(text, { delay })
}

async function key(page: Page, combo: string, label: string, pause = 450) {
  await page.evaluate((l) => (window as unknown as { __pkcKeys: (l: string) => void }).__pkcKeys(l), label)
  await page.keyboard.press(combo)
  await page.waitForTimeout(pause)
}

const hold = (page: Page, ms: number) => page.waitForTimeout(ms)

test('capture footage', async ({ page, pkc }) => {
  fs.mkdirSync(OUT, { recursive: true })
  await page.addInitScript(OVERLAY)
  const rec = new Recorder(page)
  const url = new URL(pkc.url)
  url.searchParams.set('chrome', 'desktop')
  await page.goto(url.href)
  await page.mouse.move(340, 520)

  // 1. Setup offers Pubky Ring first, its QR already open.
  await rec.start('01-ring')
  await expect(page.getByRole('heading', { name: /agents can use, but never read/ })).toBeVisible()
  await hold(page, 1600)
  await click(page, page.getByRole('button', { name: 'Get started' }))
  await click(page, page.getByText('Pubky production'))
  await click(page, page.getByRole('button', { name: 'Continue' }))
  await expect(page.locator('svg').filter({ has: page.locator('path') }).first()).toBeVisible()
  await hold(page, 3200)
  await rec.stop('01-ring')

  // 2. Bring an existing KeePass vault.
  await page.reload()
  await page.mouse.move(340, 520)
  await rec.start('02-import')
  await hold(page, 500)
  await click(page, page.getByRole('button', { name: 'Get started' }))
  await click(page, page.getByText('This device only'))
  await click(page, page.getByRole('button', { name: 'Continue' }))
  await moveTo(page, page.getByRole('button', { name: 'Import KeePass file' }))
  await page.getByTestId('import-file').setInputFiles(DEMO)
  await hold(page, 900)
  await click(page, page.getByRole('button', { name: 'Continue' }))
  await typeIn(page, page.getByLabel('Master password'), DEMO_PASSWORD, 35)
  await click(page, page.getByRole('button', { name: 'Import vault' }))
  await expect(page.getByRole('heading', { name: "You're set" })).toBeVisible({ timeout: 60_000 })
  await hold(page, 1200)
  await click(page, page.getByRole('button', { name: 'Open my vault' }), 100)
  await rec.stop('02-import')
  await page.setViewportSize(MAIN)
  await hold(page, 800)

  // 3. Website icons for every entry (demo.kdbx ships pre-populated, so clear website icons first for the clip).
  await page.evaluate(async () => {
    const call = (m: string, p: unknown = {}) =>
      fetch(`/api/${m}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-pkc-request': '1' },
        body: JSON.stringify(p),
      }).then((r) => r.json())
    const { result } = await call('entries')
    for (const e of result.entries) {
      if (e.url && /^https?:\/\//i.test(e.url)) await call('entry.set_icon', { id: e.uuid, png_b64: null })
    }
  })
  await rec.start('03-icons')
  await click(page, page.getByTestId('nav-settings'), 600)
  await click(page, page.getByTestId('fetch-icons'))
  await expect(page.getByText(/Added \d+ website icon/)).toBeVisible({ timeout: 90_000 })
  await click(page, page.getByTestId('nav-all'), 1800)
  await rec.stop('03-icons')

  // 4. Keyboard first: search, move, copy.
  await page.mouse.move(1180, 780)
  await rec.start('04-keyboard')
  await key(page, '/', '/')
  await page.keyboard.type('git', { delay: 140 })
  await hold(page, 700)
  await key(page, 'ArrowDown', '↓')
  await key(page, 'ArrowUp', '↑', 900)
  await page.locator('body').click({ position: { x: 1260, y: 806 } })
  await key(page, 'ControlOrMeta+c', '⌘C  copy password', 1300)
  await key(page, 'ControlOrMeta+b', '⌘B  copy username', 1300)
  await key(page, 'ControlOrMeta+t', '⌘T  copy code', 1500)
  await rec.stop('04-keyboard')

  // 5. An entry: live one-time code, reveal, agent snippets.
  await rec.start('05-entry')
  await key(page, 'ControlOrMeta+f', '⌘F', 300)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('aws', { delay: 120 })
  await hold(page, 900)
  const view = page.getByTestId('entry-view')
  await click(page, view.getByRole('button', { name: 'Show Password' }), 1200)
  await moveTo(page, view.getByTestId('totp'))
  await hold(page, 3500)
  await moveTo(page, view.getByText('Agent access'))
  await hold(page, 1800)
  await rec.stop('05-entry')

  // 6. A new entry: 2FA from a screenshot, an icon from the gallery, a generated password.
  const qr = await QRCode.toDataURL('otpauth://totp/Linear:ovi@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Linear', { margin: 2, scale: 6 })
  await rec.start('06-new-entry')
  await click(page, page.getByTestId('new-entry'), 600)
  const editor = page.getByTestId('editor')
  await moveTo(page, editor.getByTestId('otp-field'))
  await hold(page, 500)
  await editor.getByTestId('otp-field').evaluate(async (el, src) => {
    const img = new Image()
    img.src = src
    await img.decode()
    const c = document.createElement('canvas')
    c.width = 1100
    c.height = 680
    const g = c.getContext('2d')!
    g.fillStyle = '#f3f4f6'
    g.fillRect(0, 0, 1100, 680)
    g.fillStyle = '#111827'
    g.font = '600 34px sans-serif'
    g.fillText('Set up two-factor authentication', 40, 70)
    g.font = '24px sans-serif'
    g.fillStyle = '#6b7280'
    g.fillText('Scan this QR code with your authenticator app', 40, 112)
    g.drawImage(img, 600, 170)
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'))
    const dt = new DataTransfer()
    dt.items.add(new File([blob], 'CleanShot 2026-10-11 at 03.12.png', { type: 'image/png' }))
    el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }))
    await new Promise((r) => setTimeout(r, 700))
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, qr)
  await expect(editor.getByLabel('Title')).toHaveValue('Linear')
  await hold(page, 1400)
  await click(page, editor.getByRole('button', { name: 'Generate' }), 800)
  await click(page, editor.getByRole('button', { name: 'Use this password' }), 700)
  await click(page, editor.getByTestId('icon-button'), 600)
  const picker = page.getByTestId('icon-picker')
  await click(page, picker.getByRole('tab', { name: 'Gallery' }), 300)
  await typeIn(page, picker.getByLabel('Search icons'), 'chart', 90)
  await click(page, picker.getByRole('radio', { name: 'Violet' }), 500)
  await click(page, picker.getByTestId('icon-gallery').getByRole('button').first(), 700)
  await click(page, editor.getByRole('button', { name: 'Save' }), 1800)
  await rec.stop('06-new-entry')

  // 7. Agents use secrets they never see.
  await rec.start('07-agents')
  await click(page, page.getByTestId('nav-agents'), 800)
  pkc.cli(['run', '-e', 'GH_TOKEN=Work/Dev/GitHub#token', '--', 'sh', '-c', 'echo "$GH_TOKEN"'])
  pkc.cli(['totp', 'Work/Infra/AWS'])
  pkc.cli(['run', '-e', 'OPENAI_API_KEY=Work/Dev/OpenAI#api_key', '--', 'true'])
  await expect(page.getByTestId('audit')).toContainText('OpenAI', { timeout: 15_000 })
  await moveTo(page, page.getByTestId('audit'))
  await hold(page, 3000)
  await rec.stop('07-agents')

  // 8. Mini mode.
  await page.setViewportSize(MINI)
  await page.mouse.move(400, 760)
  await page.evaluate(() => (window as unknown as { __pkcCursor: (s: boolean) => void }).__pkcCursor(false))
  await click(page, page.getByTestId('view-picker').first(), 200).catch(() => {})
  await page.keyboard.press('Escape')
  await rec.start('08-mini')
  await hold(page, 900)
  await key(page, '/', '/', 300)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await page.locator('body').click({ position: { x: 410, y: 770 } })
  await key(page, 'ArrowDown', '↓')
  await key(page, 'ArrowDown', '↓')
  await key(page, 'ArrowRight', '→  open', 2200)
  await key(page, 'ArrowLeft', '←  close', 700)
  await key(page, 'ArrowDown', '↓')
  await key(page, 'ArrowRight', '→  open', 2400)
  await rec.stop('08-mini')

  // 9. The tray's standalone generator (shares the browser context's HttpOnly session cookie).
  const gen = await page.context().newPage()
  await gen.setViewportSize({ width: 380, height: 250 })
  await gen.emulateMedia({ colorScheme: 'dark' })
  await gen.addInitScript(OVERLAY)
  const genUrl = new URL(url.origin)
  genUrl.searchParams.set('chrome', 'desktop')
  genUrl.hash = 'generator'
  await gen.goto(genUrl.href)
  await gen.waitForLoadState('load')
  await expect(gen.getByText('Generate password')).toBeVisible()
  await gen.mouse.move(300, 200)
  const grec = new Recorder(gen)
  await grec.start('09-generator')
  await hold(gen, 800)
  await click(gen, gen.getByRole('button', { name: 'Regenerate' }), 600)
  await click(gen, gen.getByRole('button', { name: 'Regenerate' }), 600)
  const slider = gen.getByRole('slider')
  await moveTo(gen, slider)
  const box = (await slider.boundingBox())!
  await gen.mouse.down()
  await gen.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2, { steps: 30 })
  await gen.mouse.up()
  await hold(gen, 700)
  await click(gen, gen.getByRole('switch'), 900)
  await click(gen, gen.getByRole('button', { name: 'Copy' }), 1400)
  await grec.stop('09-generator')

  // Stills for the README hero, in mini mode.
  await page.setViewportSize({ width: 412, height: 720 })
  await page.evaluate(() => (window as unknown as { __pkcCursor: (s: boolean) => void }).__pkcCursor(false))
  fs.mkdirSync(path.join(OUT, 'stills'), { recursive: true })
  const still = (n: string) => page.screenshot({ path: path.join(OUT, 'stills', `${n}.png`) })
  await page.keyboard.press('Escape')
  await page.keyboard.press('ArrowLeft')
  await page.getByTestId('entry-list').evaluate((el) => (el.scrollTop = 0))
  await hold(page, 500)
  await still('hero-1-list')
  await page.getByRole('option', { name: /GitHub/ }).click()
  await hold(page, 600)
  await page.locator('[aria-selected="true"]').evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await hold(page, 900)
  await still('hero-2-entry')
  await page.getByRole('option', { name: /GitHub/ }).click()
  await page.getByTestId('view-picker').first().click()
  await page.getByRole('option', { name: 'Agents' }).click()
  await hold(page, 800)
  await still('hero-3-agents')
})
