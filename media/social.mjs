// Generates social/OG preview card (1200x630) and 5 Product Hunt / social gallery slides (1270x760)
// from real 2x Retina footage frames. Output: media/out/social/
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const ROOT = path.resolve(import.meta.dirname)
const FOOTAGE = path.join(ROOT, 'public/footage')
const OUT = path.join(ROOT, 'out/social')
const TMP = path.join(ROOT, '.social-tmp')
fs.mkdirSync(OUT, { recursive: true })
fs.mkdirSync(TMP, { recursive: true })

const require = createRequire(path.resolve(ROOT, '../ui/package.json'))
const { chromium } = require('@playwright/test')

function grab(mp4, sec, name) {
  const out = path.join(TMP, `${name}.png`)
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(sec), '-i', path.join(FOOTAGE, `${mp4}.mp4`), '-frames:v', '1', out])
  return `data:image/png;base64,${fs.readFileSync(out).toString('base64')}`
}

const imgs = {
  vault: grab('04-keyboard', 1.2, 'vault'),
  ring: grab('01-ring', 8.0, 'ring'),
  importDone: grab('02-import', 6.2, 'import'),
  agents: grab('07-agents', 6.5, 'agents'),
  mini: `data:image/png;base64,${fs.readFileSync(path.join(FOOTAGE, 'stills/hero-2-entry.png')).toString('base64')}`,
  gen: grab('09-generator', 7.5, 'gen'),
  miniHero: `data:image/png;base64,${fs.readFileSync(path.join(FOOTAGE, 'stills/hero-1-list.png')).toString('base64')}`,
}

const LOGO_SVG = (size = 38) => `
<svg width="${size}" height="${size}" viewBox="0 0 64 64" fill="none">
  <rect width="64" height="64" rx="15" fill="#141a0c" stroke="rgba(200,255,0,0.3)" stroke-width="1"/>
  <circle cx="24" cy="32" r="11" stroke="#c8ff00" stroke-width="6"/>
  <path d="M35 32h20M47 32v9M53 32v6" stroke="#c8ff00" stroke-width="6" stroke-linecap="round"/>
</svg>`

const LIGHTS = (k = 1, cy = 25.25) => `
<div style="position:absolute;left:${20 * k}px;top:${(cy - 6) * k}px;display:flex;gap:${8 * k}px;z-index:5;pointer-events:none;">
  <span style="width:${12 * k}px;height:${12 * k}px;border-radius:50%;background:#ff5f57;box-shadow:inset 0 0 0 ${0.5 * k}px rgba(0,0,0,.25)"></span>
  <span style="width:${12 * k}px;height:${12 * k}px;border-radius:50%;background:#febc2e;box-shadow:inset 0 0 0 ${0.5 * k}px rgba(0,0,0,.25)"></span>
  <span style="width:${12 * k}px;height:${12 * k}px;border-radius:50%;background:#28c840;box-shadow:inset 0 0 0 ${0.5 * k}px rgba(0,0,0,.25)"></span>
</div>`

const BASE_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    background: #0b0c0a;
    color: #f4f4f5;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
    overflow: hidden;
  }
  .stage {
    position: relative;
    width: 100vw;
    height: 100vh;
    overflow: hidden;
    background:
      radial-gradient(56% 56% at 24% 20%, rgba(200,255,0,0.11), transparent 72%),
      radial-gradient(48% 52% at 80% 82%, rgba(88,138,0,0.13), transparent 72%),
      #090a09;
  }
  .win {
    position: relative;
    overflow: hidden;
    background: #0b0c0a;
    box-shadow: 0 32px 90px rgba(0,0,0,0.72), 0 8px 24px rgba(0,0,0,0.45), 0 0 0 1px rgba(255,255,255,0.12);
  }
  .win img { display: block; width: 100%; height: 100%; object-fit: cover; }
  .mono { font-family: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace; }
  .lime { color: #c8ff00; }
  .muted { color: #9a9f92; }
`

const pageHtml = (body) => `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}</style></head><body><div class="stage">${body}</div></body></html>`

const cards = [
  // 1. Open Graph / Social Share card (1200x630 exact)
  {
    file: 'og.png',
    w: 1200,
    h: 630,
    dpr: 1,
    html: pageHtml(`
      <div style="position:absolute;left:64px;top:0;bottom:0;width:620px;display:flex;flex-direction:column;justify-content:center;gap:22px;">
        <div style="display:flex;align-items:center;gap:14px;">
          ${LOGO_SVG(42)}
          <span style="font-size:28px;font-weight:700;letter-spacing:-0.03em;">Pubkeychain</span>
        </div>
        <h1 style="font-size:52px;font-weight:800;line-height:1.05;letter-spacing:-0.04em;">
          A KeePass vault for humans and <span class="lime">AI agents.</span>
        </h1>
        <p class="muted" style="font-size:20px;line-height:1.48;max-width:500px;">
          Let agents run commands, call APIs, and get 2FA codes without ever seeing the keys. Sync over Pubky or stay offline.
        </p>
        <div class="mono" style="margin-top:6px;padding:12px 16px;border-radius:11px;background:#0e100d;border:1px solid rgba(255,255,255,0.1);font-size:13.5px;display:flex;flex-direction:column;gap:5px;width:fit-content;white-space:nowrap;">
          <div><span class="lime">$</span> pkc run -e GH_TOKEN=Work/Dev/GitHub#token -- echo "$GH_TOKEN"</div>
          <div class="lime" style="padding-left:16px;font-weight:600;">[redacted by pkc]</div>
        </div>
      </div>

      <div style="position:absolute;right:56px;top:44px;width:366px;height:640px;">
        <div class="win" style="width:366px;height:640px;border-radius:16px;">
          <img src="${imgs.miniHero}" />
          ${LIGHTS(366 / 412, 25.25)}
        </div>
      </div>
    `),
  },

  // 2. Product Hunt Slide 1: Hero — Agent-safe secrets
  {
    file: 'ph-1-hero.png',
    w: 1270,
    h: 760,
    html: pageHtml(`
      <div style="position:absolute;left:72px;top:0;bottom:0;width:650px;display:flex;flex-direction:column;justify-content:center;gap:24px;">
        <div style="display:flex;align-items:center;gap:14px;">
          ${LOGO_SVG(46)}
          <span style="font-size:32px;font-weight:800;letter-spacing:-0.035em;">Pubkeychain</span>
        </div>
        <h1 style="font-size:56px;font-weight:800;line-height:1.05;letter-spacing:-0.04em;">
          Your vault. Usable by agents, <span class="lime">unreadable to them.</span>
        </h1>
        <p class="muted" style="font-size:21px;line-height:1.5;max-width:560px;">
          Standard KeePass (.kdbx) desktop app and local secret broker for Claude Code, Codex, Cursor, and shell scripts.
        </p>
        <div class="mono" style="margin-top:6px;padding:16px 20px;border-radius:12px;background:#0e100d;border:1px solid rgba(255,255,255,0.1);font-size:14px;display:flex;flex-direction:column;gap:6px;width:fit-content;white-space:nowrap;">
          <div><span class="lime">$</span> pkc run -e GH_TOKEN=Work/Dev/GitHub#token -- gh pr list</div>
          <div style="padding-left:18px;color:#86efac;">#42  Fix token refresh on reconnect   <span style="color:#6c7166">open</span></div>
          <div style="margin-top:4px;"><span class="lime">$</span> pkc run -e GH_TOKEN=Work/Dev/GitHub#token -- echo "$GH_TOKEN"</div>
          <div class="lime" style="padding-left:18px;font-weight:600;">[redacted by pkc]</div>
        </div>
      </div>

      <div style="position:absolute;right:64px;top:40px;">
        <div class="win" style="width:388px;height:680px;border-radius:16px;">
          <img src="${imgs.miniHero}" />
          ${LIGHTS(388 / 412, 25.25)}
        </div>
      </div>
    `),
  },

  // 3. Product Hunt Slide 2: Fast, familiar desktop app
  {
    file: 'ph-2-vault.png',
    w: 1270,
    h: 760,
    html: pageHtml(`
      <div style="position:absolute;left:135px;right:135px;top:38px;display:flex;align-items:baseline;justify-content:space-between;">
        <h2 style="font-size:32px;font-weight:700;letter-spacing:-0.03em;">Fast, familiar, keyboard-first.</h2>
        <div class="muted" style="font-size:17px;display:flex;gap:22px;">
          <span>Search with /</span>
          <span>Copy ⌘C  ⌘B  ⌘T</span>
          <span>Live 2FA codes</span>
        </div>
      </div>
      <div style="position:absolute;left:135px;top:102px;">
        <div class="win" style="width:1000px;height:640px;border-radius:14px;">
          <img src="${imgs.vault}" />
          ${LIGHTS(1000 / 1280, 25.25)}
        </div>
      </div>
    `),
  },

  // 4. Product Hunt Slide 3: Standard KeePass + Pubky sync or offline
  {
    file: 'ph-3-sync.png',
    w: 1270,
    h: 760,
    html: pageHtml(`
      <div style="position:absolute;left:72px;top:0;bottom:0;width:480px;display:flex;flex-direction:column;justify-content:center;gap:22px;">
        <h2 style="font-size:48px;font-weight:800;line-height:1.06;letter-spacing:-0.035em;">
          Standard KeePass.<br>Sync on <span class="lime">your terms.</span>
        </h2>
        <p class="muted" style="font-size:20px;line-height:1.5;">
          Plain KDBX 4 files you can open in KeePassXC or Strongbox anytime. Stay strictly offline on this device, or sync encrypted to your Pubky homeserver by scanning with Pubky Ring.
        </p>
        <div style="margin-top:8px;padding-top:18px;border-top:1px solid rgba(255,255,255,0.09);display:flex;gap:24px;font-size:16px;color:#c8ff00;font-weight:500;">
          <span>KeePassXC compatible</span>
          <span>Pubky Ring QR</span>
          <span>Offline mode</span>
        </div>
      </div>
      <div style="position:absolute;right:72px;top:68px;">
        <div class="win" style="width:530px;height:624px;border-radius:14px;">
          <img src="${imgs.ring}" />
          ${LIGHTS(530 / 680, 25.25)}
        </div>
      </div>
    `),
  },

  // 5. Product Hunt Slide 4: Agent broker + Live audit log
  {
    file: 'ph-4-agents.png',
    w: 1270,
    h: 760,
    html: pageHtml(`
      <div style="position:absolute;left:135px;right:135px;top:38px;display:flex;align-items:baseline;justify-content:space-between;">
        <h2 style="font-size:32px;font-weight:700;letter-spacing:-0.03em;">Brokered access for every agent.</h2>
        <div class="muted" style="font-size:17px;display:flex;gap:22px;">
          <span>CLI and MCP</span>
          <span>Per-entry policies</span>
          <span>Live audit log</span>
        </div>
      </div>
      <div style="position:absolute;left:135px;top:102px;">
        <div class="win" style="width:1000px;height:640px;border-radius:14px;">
          <img src="${imgs.agents}" />
          ${LIGHTS(1000 / 1280, 25.25)}
        </div>
      </div>
    `),
  },

  // 6. Product Hunt Slide 5: Menu bar mini mode + standalone generator
  {
    file: 'ph-5-menubar.png',
    w: 1270,
    h: 760,
    html: pageHtml(`
      <div style="position:absolute;top:0;left:0;right:0;height:30px;background:rgba(14,16,13,0.8);border-bottom:1px solid rgba(255,255,255,0.08);display:flex;align-items:center;padding:0 18px;font-size:13px;color:rgba(244,244,245,0.72);">
        <div style="display:flex;gap:18px;"><span style="font-weight:600;color:#f4f4f5">Pubkeychain</span><span>Vault</span><span>Edit</span><span>View</span></div>
        <div style="margin-left:auto;display:flex;align-items:center;gap:12px;">
          <div style="width:28px;height:22px;border-radius:5px;background:rgba(200,255,0,0.14);border:1px solid rgba(200,255,0,0.28);display:flex;align-items:center;justify-content:center;">${LOGO_SVG(14)}</div>
          <span>Thu 18:04</span>
        </div>
      </div>
      <div style="position:absolute;left:64px;top:30px;bottom:0;width:360px;display:flex;flex-direction:column;justify-content:center;gap:18px;">
        <h2 style="font-size:44px;font-weight:800;line-height:1.06;letter-spacing:-0.035em;">Always one shortcut away.</h2>
        <p class="muted" style="font-size:19px;line-height:1.5;">
          Open mini mode from the menu bar to browse and copy from the keyboard, or generate a strong password without unlocking your vault.
        </p>
      </div>
      <div style="position:absolute;left:470px;top:64px;">
        <div class="win" style="width:356px;height:662px;border-radius:15px;">
          <img src="${imgs.mini}" />
          ${LIGHTS(356 / 420, 25.25)}
        </div>
      </div>
      <div style="position:absolute;left:858px;top:64px;width:350px;display:flex;flex-direction:column;gap:26px;">
        <div class="win" style="width:350px;height:230px;border-radius:15px;">
          <img src="${imgs.gen}" />
          ${LIGHTS(350 / 380, 24)}
        </div>
        <div style="border-top:1px solid rgba(255,255,255,0.09);padding-top:16px;">
          <div style="font-size:18px;font-weight:600;">Menu bar generator</div>
          <div class="muted" style="font-size:15px;margin-top:4px;line-height:1.45;">Generate strong passwords straight from the tray without unlocking.</div>
        </div>
        <div style="border-top:1px solid rgba(255,255,255,0.09);padding-top:16px;">
          <div style="font-size:18px;font-weight:600;">Auto-clearing clipboard</div>
          <div class="muted" style="font-size:15px;margin-top:4px;line-height:1.45;">Copied passwords and 2FA codes clear automatically after 30 seconds.</div>
        </div>
      </div>
    `),
  },
]

const browser = await chromium.launch({ args: ['--force-device-scale-factor=2'] })
try {
  for (const c of cards) {
    const dpr = c.dpr ?? 2
    const ctx = await browser.newContext({ viewport: { width: c.w, height: c.h }, deviceScaleFactor: dpr })
    const page = await ctx.newPage()
    await page.setContent(c.html, { waitUntil: 'load' })
    await page.screenshot({ path: path.join(OUT, c.file) })
    await ctx.close()
    console.log(`wrote ${c.file} (${c.w}x${c.h} @${dpr}x)`)
  }
} finally {
  await browser.close()
  fs.rmSync(TMP, { recursive: true, force: true })
}
