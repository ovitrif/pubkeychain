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

test.use({
  viewport: SETUP,
  deviceScaleFactor: 2,
  launchOptions: { args: ['--force-device-scale-factor=2'] },
})
test.setTimeout(10 * 60_000)

/** Key-press badge overlay: cursor + click ripples are rendered analytically at 4K in Remotion from recorded telemetry. */
const OVERLAY = `
(() => {
  const css = document.createElement('style');
  css.textContent = \`
    * { cursor: none !important; }
    #pkc-keys{position:fixed;left:50%;bottom:24px;transform:translateX(-50%) translateY(10px);opacity:0;z-index:2147483647;pointer-events:none;
      font:500 14px/1 'Geist Variable',system-ui;color:#f4f4f5;background:rgba(12,16,15,.92);border:1px solid rgba(0,255,170,.32);
      box-shadow:0 10px 28px rgba(0,0,0,.5),0 0 0 1px rgba(255,255,255,.04) inset;border-radius:10px;padding:9px 14px;letter-spacing:.01em;transition:all .16s ease-out}
    #pkc-keys.on{opacity:1;transform:translateX(-50%)}
  \`;
  const keys = document.createElement('div');
  keys.id = 'pkc-keys';
  const mount = () => { document.head.append(css); document.body.append(keys); };
  if (document.body) mount(); else addEventListener('DOMContentLoaded', mount);
  let t;
  window.__pkcKeys = (label) => { keys.textContent = label; keys.classList.add('on'); clearTimeout(t); t = setTimeout(() => keys.classList.remove('on'), 1100); };
  window.__pkcCursor = () => {};
})();
`

type CursorSeg = { t0: number; t1: number; x0: number; y0: number; x1: number; y1: number }
type ClickEvt = { t: number; x: number; y: number }
type ClipMeta = {
  width: number
  height: number
  cssWidth: number
  cssHeight: number
  duration: number
  marks: Record<string, number>
  cursorHidden?: boolean
  cursor: CursorSeg[]
  clicks: ClickEvt[]
}

const nowSec = () => performance.timeOrigin / 1000 + performance.now() / 1000
const activeRec = new WeakMap<Page, Recorder>()

class Recorder {
  private cdp?: CDPSession
  private frames: { t: number; wallT: number; file: string }[] = []
  private pendingWrites: Promise<void>[] = []
  private marks: { name: string; wallT: number }[] = []
  private rawCursor: CursorSeg[] = []
  private rawClicks: ClickEvt[] = []
  private showCursor = true
  private dir = ''
  private cssSize = { width: 0, height: 0 }
  readonly meta: Record<string, ClipMeta> = {}
  constructor(private page: Page) {}

  async start(name: string, showCursor = true) {
    this.dir = path.join(MEDIA, '.frames', name)
    fs.rmSync(this.dir, { recursive: true, force: true })
    fs.mkdirSync(this.dir, { recursive: true })
    this.frames = []
    this.pendingWrites = []
    this.marks = []
    this.rawCursor = []
    this.rawClicks = []
    this.showCursor = showCursor
    const vp = this.page.viewportSize() ?? MAIN
    this.cssSize = { width: vp.width, height: vp.height }
    const initPos = cursorPos.get(this.page)
    if (showCursor && initPos) {
      const t = nowSec()
      this.rawCursor.push({ t0: t, t1: t, x0: initPos.x, y0: initPos.y, x1: initPos.x, y1: initPos.y })
    }
    activeRec.set(this.page, this)
    this.cdp = await this.page.context().newCDPSession(this.page)
    this.cdp.on('Page.screencastFrame', (f) => {
      // Ack IMMEDIATELY so Chromium never stalls the next compositor frame.
      void this.cdp?.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
      const idx = this.frames.length
      const file = path.join(this.dir, `${String(idx).padStart(5, '0')}.jpg`)
      const wallT = nowSec()
      this.frames.push({ t: f.metadata.timestamp ?? wallT, wallT, file })
      this.pendingWrites.push(fs.promises.writeFile(file, Buffer.from(f.data, 'base64')))
    })
    await this.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 96, maxWidth: 2880, maxHeight: 1800, everyNthFrame: 1 })
    await this.page.waitForTimeout(350)
  }

  mark(name: string) {
    this.marks.push({ name, wallT: nowSec() })
  }

  logCursor(seg: CursorSeg) {
    if (this.showCursor) this.rawCursor.push(seg)
  }

  logClick(x: number, y: number) {
    if (this.showCursor) this.rawClicks.push({ t: nowSec(), x, y })
  }

  /** Stop and encode a constant-frame-rate 2x Retina clip, mapping telemetry to exact video seconds. */
  async stop(name: string) {
    await this.page.waitForTimeout(550)
    activeRec.delete(this.page)
    await this.cdp?.send('Page.stopScreencast')
    await this.cdp?.detach()
    await Promise.all(this.pendingWrites)
    const durs: number[] = []
    const cum: number[] = [0]
    const list = this.frames
      .map((f, i) => {
        const next = this.frames[i + 1]?.t ?? f.t + 0.55
        const d = Math.max(next - f.t, 1 / FPS)
        durs.push(d)
        cum.push(cum[i] + d)
        return `file '${f.file}'\nduration ${d.toFixed(4)}`
      })
      .join('\n')
    const vidTime = (wallT: number) => {
      if (!this.frames.length) return 0
      if (wallT <= this.frames[0].wallT) return 0
      for (let i = 0; i < this.frames.length - 1; i++) {
        const a = this.frames[i].wallT
        const b = this.frames[i + 1].wallT
        if (wallT <= b) {
          const frac = b > a ? (wallT - a) / (b - a) : 0
          return cum[i] + frac * durs[i]
        }
      }
      const last = this.frames.length - 1
      return cum[last] + Math.max(0, Math.min(durs[last], wallT - this.frames[last].wallT))
    }
    const listFile = path.join(this.dir, 'list.txt')
    fs.writeFileSync(listFile, `${list}\nfile '${this.frames.at(-1)!.file}'\n`)
    const outFile = path.join(OUT, `${name}.mp4`)
    execFileSync('ffmpeg', [
      '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile,
      '-vf', `fps=${FPS},scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=lanczos,scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv444p`,
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '0',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      '-movflags', '+faststart',
      outFile,
    ])
    const probe = execFileSync(
      'ffprobe',
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,duration', '-of', 'csv=p=0', outFile],
      { encoding: 'utf8' },
    ).trim().split(',')
    const r3 = (v: number) => Number(v.toFixed(3))
    const r1 = (v: number) => Number(v.toFixed(1))
    const markMap: Record<string, number> = {}
    for (const m of this.marks) markMap[m.name] = Number(vidTime(m.wallT).toFixed(2))
    this.meta[name] = {
      width: Number(probe[0]),
      height: Number(probe[1]),
      cssWidth: this.cssSize.width,
      cssHeight: this.cssSize.height,
      duration: Number(Number(probe[2]).toFixed(2)),
      marks: markMap,
      ...(this.showCursor ? {} : { cursorHidden: true }),
      cursor: this.rawCursor.map((s) => ({
        t0: r3(vidTime(s.t0)),
        t1: r3(vidTime(s.t1)),
        x0: r1(s.x0),
        y0: r1(s.y0),
        x1: r1(s.x1),
        y1: r1(s.y1),
      })),
      clicks: this.rawClicks.map((c) => ({ t: r3(vidTime(c.t)), x: r1(c.x), y: r1(c.y) })),
    }
  }
}

const cursorPos = new WeakMap<Page, { x: number; y: number }>()

/** Smooth cubic-eased cursor glide: triggers real DOM hovers while logging exact telemetry for 4K Remotion vector rendering. */
async function glideTo(page: Page, tx: number, ty: number, durationMs = 340) {
  const from = cursorPos.get(page) ?? { x: tx, y: ty }
  const dist = Math.hypot(tx - from.x, ty - from.y)
  if (dist < 2) {
    const t = nowSec()
    await page.mouse.move(tx, ty)
    activeRec.get(page)?.logCursor({ t0: t, t1: t, x0: from.x, y0: from.y, x1: tx, y1: ty })
    cursorPos.set(page, { x: tx, y: ty })
    return
  }
  const ms = Math.max(200, Math.min(480, Math.round(durationMs * Math.min(1.3, Math.max(0.7, dist / 320)))))
  const steps = Math.max(8, Math.round(ms / 24))
  const startWall = nowSec()
  const start = Date.now()
  for (let i = 1; i <= steps; i++) {
    const u = i / steps
    const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2
    const x = from.x + (tx - from.x) * e
    const y = from.y + (ty - from.y) * e
    await page.mouse.move(x, y)
    const targetTime = start + (ms * i) / steps
    const wait = targetTime - Date.now()
    if (wait > 2) await page.waitForTimeout(wait)
  }
  const endWall = nowSec()
  activeRec.get(page)?.logCursor({ t0: startWall, t1: endWall, x0: from.x, y0: from.y, x1: tx, y1: ty })
  cursorPos.set(page, { x: tx, y: ty })
}

async function setCursor(page: Page, x: number, y: number) {
  const t = nowSec()
  await page.mouse.move(x, y)
  activeRec.get(page)?.logCursor({ t0: t, t1: t, x0: x, y0: y, x1: x, y1: y })
  cursorPos.set(page, { x, y })
}

async function moveTo(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded()
  const box = await target.boundingBox()
  if (!box) throw new Error('target has no box')
  await glideTo(page, box.x + box.width / 2, box.y + box.height / 2)
}

async function click(page: Page, target: Locator, pause = 350) {
  await moveTo(page, target)
  await page.waitForTimeout(90)
  const pos = cursorPos.get(page)
  if (pos) {
    activeRec.get(page)?.logClick(pos.x, pos.y)
    await page.mouse.click(pos.x, pos.y)
  } else {
    await target.click()
  }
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
  await setCursor(page, 340, 520)

  // 1. Setup offers Pubky Ring first, its QR already open.
  await rec.start('01-ring')
  await expect(page.getByRole('heading', { name: /agents can use, but never read/ })).toBeVisible()
  rec.mark('welcome')
  await hold(page, 1400)
  await click(page, page.getByRole('button', { name: 'Get started' }))
  rec.mark('server')
  await hold(page, 900)
  await click(page, page.getByText('Pubky production'))
  await click(page, page.getByRole('button', { name: 'Continue' }))
  await expect(page.locator('svg').filter({ has: page.locator('path') }).first()).toBeVisible()
  rec.mark('ring')
  await hold(page, 3800)
  await rec.stop('01-ring')

  // 2. Bring an existing KeePass vault (offline-only skips Pubky identity).
  await page.reload()
  await setCursor(page, 340, 520)
  await rec.start('02-import')
  await hold(page, 400)
  await click(page, page.getByRole('button', { name: 'Get started' }))
  rec.mark('server')
  await click(page, page.getByText('This device only'))
  await hold(page, 500)
  await click(page, page.getByRole('button', { name: 'Continue' }))
  rec.mark('vault')
  await moveTo(page, page.getByRole('button', { name: 'Import KeePass file' }))
  await page.getByTestId('import-file').setInputFiles(DEMO)
  await hold(page, 900)
  await click(page, page.getByRole('button', { name: 'Continue' }))
  rec.mark('password')
  await typeIn(page, page.getByLabel('Master password'), DEMO_PASSWORD, 35)
  await click(page, page.getByRole('button', { name: 'Import vault' }))
  await expect(page.getByRole('heading', { name: "You're set" })).toBeVisible({ timeout: 60_000 })
  rec.mark('done')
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
  rec.mark('settings')
  await click(page, page.getByTestId('fetch-icons'))
  await expect(page.getByText(/Added \d+ website icon/)).toBeVisible({ timeout: 90_000 })
  rec.mark('fetched')
  await hold(page, 500)
  await click(page, page.getByTestId('nav-all'), 600)
  rec.mark('all')
  await click(page, page.getByRole('option', { name: /GitHub/ }), 1800)
  await hold(page, 1800)
  await rec.stop('03-icons')

  // 4. Keyboard first: full vault with all icons -> search -> move -> copy.
  await click(page, page.getByTestId('nav-all'), 300)
  await page.getByTestId('entry-list').evaluate((el) => (el.scrollTop = 0))
  await click(page, page.getByRole('option', { name: /GitHub/ }), 300)
  await setCursor(page, 1180, 780)
  await rec.start('04-keyboard', false)
  rec.mark('overview')
  await hold(page, 1800)
  await key(page, '/', '/', 350)
  rec.mark('search')
  await page.keyboard.type('git', { delay: 130 })
  await hold(page, 700)
  await key(page, 'ArrowDown', '↓')
  await key(page, 'ArrowUp', '↑', 800)
  await page.locator('body').click({ position: { x: 1260, y: 806 } })
  rec.mark('copy')
  await key(page, 'ControlOrMeta+c', '⌘C  copy password', 1300)
  await key(page, 'ControlOrMeta+b', '⌘B  copy username', 1300)
  await key(page, 'ControlOrMeta+t', '⌘T  copy code', 1500)
  await rec.stop('04-keyboard')

  // 5. An entry: live one-time code, reveal, agent access.
  if (await page.getByLabel('Clear filter').isVisible()) await page.getByLabel('Clear filter').click()
  await hold(page, 300)
  await rec.start('05-entry')
  rec.mark('search')
  await key(page, 'ControlOrMeta+f', '⌘F', 300)
  await page.keyboard.type('aws', { delay: 110 })
  await hold(page, 800)
  const view = page.getByTestId('entry-view')
  rec.mark('reveal')
  await click(page, view.getByRole('button', { name: 'Show Password' }), 1100)
  rec.mark('totp')
  await moveTo(page, view.getByTestId('totp'))
  await hold(page, 3000)
  rec.mark('agentAccess')
  await click(page, view.getByRole('button', { name: /CLI commands/ }), 1800)
  await hold(page, 1200)
  await rec.stop('05-entry')

  // 6. A new entry: 2FA from a screenshot, an icon from the gallery, a generated password.
  if (await page.getByLabel('Clear filter').isVisible()) await page.getByLabel('Clear filter').click()
  await hold(page, 300)
  const qr = await QRCode.toDataURL('otpauth://totp/Linear:ovi@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Linear', { margin: 2, scale: 6 })
  await click(page, page.getByTestId('new-entry'), 500)
  const editor = page.getByTestId('editor')
  await expect(editor).toBeVisible()
  await rec.start('06-new-entry')
  rec.mark('open')
  await moveTo(page, editor.getByTestId('otp-field'))
  await hold(page, 450)
  rec.mark('drop')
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
    await new Promise((r) => setTimeout(r, 650))
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, qr)
  await expect(editor.getByLabel('Title')).toHaveValue('Linear')
  rec.mark('filled')
  await hold(page, 1300)
  rec.mark('generate')
  await click(page, editor.getByRole('button', { name: 'Generate' }), 700)
  await click(page, editor.getByRole('button', { name: 'Use this password' }), 650)
  rec.mark('icon')
  await click(page, editor.getByTestId('icon-button'), 500)
  const picker = page.getByTestId('icon-picker')
  await click(page, picker.getByRole('tab', { name: 'Gallery' }), 300)
  await typeIn(page, picker.getByLabel('Search icons'), 'chart', 80)
  await click(page, picker.getByRole('radio', { name: 'Violet' }), 450)
  await click(page, picker.getByTestId('icon-gallery').getByRole('button').first(), 650)
  rec.mark('save')
  await click(page, editor.getByRole('button', { name: 'Save' }), 1800)
  await rec.stop('06-new-entry')

  // 7. Agents use secrets they never see.
  await click(page, page.getByTestId('nav-agents'), 500)
  await rec.start('07-agents')
  rec.mark('panel')
  await hold(page, 900)
  pkc.cli(['run', '-e', 'GH_TOKEN=Work/Dev/GitHub#token', '--', 'sh', '-c', 'echo "$GH_TOKEN"'])
  await hold(page, 600)
  pkc.cli(['totp', 'Work/Infra/AWS'])
  await hold(page, 600)
  pkc.cli(['run', '-e', 'OPENAI_API_KEY=Work/Dev/OpenAI#api_key', '--', 'true'])
  await expect(page.getByTestId('audit')).toContainText('OpenAI', { timeout: 15_000 })
  rec.mark('activity')
  await moveTo(page, page.getByTestId('audit'))
  await hold(page, 3400)
  await rec.stop('07-agents')

  // 8. Mini mode: select the very first entry at the top BEFORE resizing so inline expand has maximum room below.
  await click(page, page.getByTestId('nav-all'), 300)
  if (await page.getByLabel('Clear filter').isVisible()) await page.getByLabel('Clear filter').click()
  await page.getByTestId('entry-list').evaluate((el) => (el.scrollTop = 0))
  await page.getByRole('option').first().click()
  await page.setViewportSize(MINI)
  await page.getByTestId('entry-list').evaluate((el) => (el.scrollTop = 0))
  await page.locator('body').click({ position: { x: 405, y: 760 } })
  await hold(page, 400)
  await rec.start('08-mini', false)
  rec.mark('list')
  await hold(page, 900)
  // Expand item #2 (Kraken — has 2FA) and item #3 (Revolut), both right near the top with zero bottom clipping.
  await key(page, 'ArrowDown', '↓', 420)
  rec.mark('open1')
  await key(page, 'ArrowRight', '→  open', 2400)
  await key(page, 'ArrowLeft', '←  close', 650)
  await key(page, 'ArrowDown', '↓', 420)
  rec.mark('open2')
  await key(page, 'ArrowRight', '→  open', 2600)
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
  await setCursor(gen, 300, 200)
  const grec = new Recorder(gen)
  await grec.start('09-generator')
  grec.mark('start')
  await hold(gen, 700)
  await click(gen, gen.getByRole('button', { name: 'Regenerate' }), 650)
  await click(gen, gen.getByRole('button', { name: 'Regenerate' }), 650)
  grec.mark('slider')
  const slider = gen.getByRole('slider')
  await moveTo(gen, slider)
  const box = (await slider.boundingBox())!
  await gen.mouse.down()
  await glideTo(gen, box.x + box.width / 2 + 80, box.y + box.height / 2, 420)
  await gen.mouse.up()
  await hold(gen, 650)
  await click(gen, gen.getByRole('switch'), 850)
  grec.mark('copy')
  await click(gen, gen.getByRole('button', { name: 'Copy' }), 1400)
  await grec.stop('09-generator')

  fs.writeFileSync(
    path.join(MEDIA, 'src/footage-meta.json'),
    JSON.stringify({ ...rec.meta, ...grec.meta }, null, 2) + '\n',
  )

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
