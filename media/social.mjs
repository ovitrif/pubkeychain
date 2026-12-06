// Generates social/OG preview card (1200x630) and 5 Product Hunt / social gallery slides (1270x760)
// from real 2x Retina footage frames in the obsidian prism & emerald-mint visual direction.
// Output: media/out/social/
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const ROOT = path.resolve(import.meta.dirname)
const PUBLIC = path.join(ROOT, 'public')
const FOOTAGE = path.join(PUBLIC, 'footage')
const OUT = path.join(ROOT, 'out/social')
const TMP = path.join(ROOT, '.social-tmp')
fs.mkdirSync(OUT, { recursive: true })
fs.mkdirSync(TMP, { recursive: true })

const require = createRequire(path.resolve(ROOT, '../ui/package.json'))
const { chromium } = require('@playwright/test')

function dataUri(file) {
  return `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`
}

function grab(mp4, sec, name) {
  const out = path.join(TMP, `${name}.png`)
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(sec), '-i', path.join(FOOTAGE, `${mp4}.mp4`), '-frames:v', '1', out])
  return dataUri(out)
}

const bgs = {
  intro: dataUri(path.join(PUBLIC, 'bg-intro.png')),
  right: dataUri(path.join(PUBLIC, 'bg-right.png')),
  left: dataUri(path.join(PUBLIC, 'bg-left.png')),
  outro: dataUri(path.join(PUBLIC, 'outro-bg.png')),
}

const imgs = {
  vault: grab('04-keyboard', 1.2, 'vault'),
  ring: grab('01-ring', 7.5, 'ring'),
  agents: grab('07-agents', 5.4, 'agents'),
  mini: dataUri(path.join(FOOTAGE, 'stills/hero-2-entry.png')),
  gen: grab('09-generator', 7.0, 'gen'),
  miniHero: dataUri(path.join(FOOTAGE, 'stills/hero-1-list.png')),
}

const PUBKY_CROWN =
  'M 0.1 84.7 l 80.5 17.1 15.8-74.5 73.8 44.2 L 224.9 0 l 55.2 71.5 70.3-44.2 19.4 74.5 81.6-17.1 -74.5 121.5 c -40.5-35.3 -93.5-56.6 -151.4-56.6 -57.8 0 -110.7 21.3 -151.2 56.4 Z'

let uidCounter = 0
const LOGO_SVG = (size = 42, plate = true) => {
  const id = `pkc-${++uidCounter}`
  return `
<svg width="${size}" height="${size}" viewBox="${plate ? '0 0 512 512' : '52 56 408 408'}" fill="none">
  <defs>
    ${
      plate
        ? `
      <linearGradient id="${id}-bg" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="512" y2="512">
        <stop offset="0%" stop-color="#19282c"/>
        <stop offset="48%" stop-color="#0f1719"/>
        <stop offset="100%" stop-color="#070c0e"/>
      </linearGradient>
      <radialGradient id="${id}-tr" gradientUnits="userSpaceOnUse" cx="400" cy="112" r="320">
        <stop offset="0%" stop-color="#00ffaa" stop-opacity="0.24"/>
        <stop offset="55%" stop-color="#00d896" stop-opacity="0.06"/>
        <stop offset="100%" stop-color="#00ffaa" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="${id}-bl" gradientUnits="userSpaceOnUse" cx="102" cy="420" r="290">
        <stop offset="0%" stop-color="#c8ff00" stop-opacity="0.14"/>
        <stop offset="55%" stop-color="#c8ff00" stop-opacity="0.03"/>
        <stop offset="100%" stop-color="#c8ff00" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="${id}-dome" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="260">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.18"/>
        <stop offset="40%" stop-color="#b8ffe8" stop-opacity="0.04"/>
        <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="${id}-rim" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="512" y2="512">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.72"/>
        <stop offset="16%" stop-color="#7dffcf" stop-opacity="0.48"/>
        <stop offset="40%" stop-color="#ffffff" stop-opacity="0.09"/>
        <stop offset="68%" stop-color="#ffffff" stop-opacity="0.08"/>
        <stop offset="86%" stop-color="#00ffaa" stop-opacity="0.42"/>
        <stop offset="100%" stop-color="#d8ff5c" stop-opacity="0.52"/>
      </linearGradient>
      <clipPath id="${id}-clip"><rect x="4" y="4" width="504" height="504" rx="116"/></clipPath>
    `
        : ''
    }
    <linearGradient id="${id}-mint" gradientUnits="userSpaceOnUse" x1="-160" y1="-160" x2="170" y2="120">
      <stop offset="0%" stop-color="#58ffc7"/>
      <stop offset="45%" stop-color="#00ffaa"/>
      <stop offset="100%" stop-color="#00cf91"/>
    </linearGradient>
    <linearGradient id="${id}-under" gradientUnits="userSpaceOnUse" x1="-160" y1="0" x2="-10" y2="-20">
      <stop offset="0%" stop-color="#3effbe"/>
      <stop offset="48%" stop-color="#00f2a2"/>
      <stop offset="78%" stop-color="#00c482"/>
      <stop offset="100%" stop-color="#007d54"/>
    </linearGradient>
    <mask id="${id}-weave" maskUnits="userSpaceOnUse" x="-280" y="-280" width="560" height="560">
      <rect x="-280" y="-280" width="560" height="560" fill="white"/>
      <path d="M -22 30 C -4 6 14 -8 44 -8 H 164" stroke="black" stroke-width="${plate ? 94 : 108}" stroke-linecap="round" fill="none"/>
    </mask>
  </defs>
  ${
    plate
      ? `
    <g clip-path="url(#${id}-clip)">
      <rect x="4" y="4" width="504" height="504" rx="116" fill="url(#${id}-bg)"/>
      <rect x="4" y="4" width="504" height="504" rx="116" fill="url(#${id}-tr)"/>
      <rect x="4" y="4" width="504" height="504" rx="116" fill="url(#${id}-bl)"/>
      <ellipse cx="256" cy="40" rx="310" ry="140" fill="url(#${id}-dome)"/>
    </g>
    <rect x="4" y="4" width="504" height="504" rx="116" stroke="url(#${id}-rim)" stroke-width="8"/>
  `
      : ''
  }
  <g transform="${plate ? 'translate(256, 304) scale(0.94)' : 'translate(256, 312) scale(0.98)'}">
    <path d="M -156 2 A 70 70 0 0 1 -22 -26 C -10 -12 -4 0 2 14" stroke="${plate ? `url(#${id}-under)` : '#ffffff'}" stroke-width="${plate ? 48 : 50}" stroke-linecap="round" fill="none" mask="url(#${id}-weave)"/>
    <path d="M -156 2 A 70 70 0 0 0 -22 30 C -4 6 14 -8 44 -8 H 164" stroke="${plate ? `url(#${id}-mint)` : '#ffffff'}" stroke-width="${plate ? 48 : 50}" stroke-linecap="butt" stroke-linejoin="round" fill="none"/>
    <circle cx="164" cy="-8" r="${plate ? 24 : 25}" fill="${plate ? `url(#${id}-mint)` : '#ffffff'}"/>
    <path d="M 96 -8 V 58" stroke="${plate ? `url(#${id}-mint)` : '#ffffff'}" stroke-width="44" stroke-linecap="round"/>
    <path d="M 154 -8 V 40" stroke="${plate ? `url(#${id}-mint)` : '#ffffff'}" stroke-width="44" stroke-linecap="round"/>
    <g transform="translate(-86, -12) scale(0.52) translate(-225.5, -378.5)">
      <path d="${PUBKY_CROWN}" fill="${plate ? `url(#${id}-mint)` : '#ffffff'}"/>
    </g>
  </g>
</svg>`
}

const LIGHTS = (k = 1, cy = 25.25) => `
<div style="position:absolute;left:${20 * k}px;top:${(cy - 6) * k}px;display:flex;gap:${8 * k}px;z-index:5;pointer-events:none;">
  <span style="width:${12 * k}px;height:${12 * k}px;border-radius:50%;background:#ff5f57;box-shadow:inset 0 0 0 ${0.5 * k}px rgba(0,0,0,.25)"></span>
  <span style="width:${12 * k}px;height:${12 * k}px;border-radius:50%;background:#febc2e;box-shadow:inset 0 0 0 ${0.5 * k}px rgba(0,0,0,.25)"></span>
  <span style="width:${12 * k}px;height:${12 * k}px;border-radius:50%;background:#28c840;box-shadow:inset 0 0 0 ${0.5 * k}px rgba(0,0,0,.25)"></span>
</div>`

const BASE_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    background: #060909;
    color: #ffffff;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
    overflow: hidden;
  }
  .stage {
    position: relative;
    width: 100vw;
    height: 100vh;
    overflow: hidden;
    background: #060909;
  }
  .bg-img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    pointer-events: none;
  }
  .win {
    position: relative;
    overflow: hidden;
    background: #0b0f0e;
    box-shadow: 0 34px 92px rgba(0,0,0,0.74), 0 10px 28px rgba(0,0,0,0.48), 0 0 0 1px rgba(255,255,255,0.11);
  }
  .win::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: inherit;
    padding: 1.5px;
    pointer-events: none;
    background: linear-gradient(135deg, rgba(0,255,170,0.48) 0%, rgba(255,255,255,0.14) 16%, transparent 34%, transparent 68%, rgba(200,255,0,0.34) 100%);
    -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    -webkit-mask-composite: xor;
    mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0);
  }
  .win img { display: block; width: 100%; height: 100%; object-fit: cover; }
  .terminal {
    position: relative;
    border-radius: 12px;
    background: linear-gradient(160deg, rgba(16, 23, 21, 0.90) 0%, rgba(10, 14, 13, 0.94) 100%);
    border: 1px solid rgba(255,255,255,0.10);
    box-shadow: 0 18px 46px rgba(0,0,0,0.48);
  }
  .terminal::before {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: inherit;
    padding: 1px;
    pointer-events: none;
    background: linear-gradient(135deg, rgba(0,255,170,0.42) 0%, rgba(255,255,255,0.12) 18%, transparent 36%, transparent 70%, rgba(200,255,0,0.28) 100%);
    -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    -webkit-mask-composite: xor;
    mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0);
  }
  .mono { font-family: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace; }
  .mint { color: #00ffaa; }
  .pubky { color: #c8ff00; }
  .muted { color: rgba(255, 255, 255, 0.76); }
  .faint { color: rgba(255, 255, 255, 0.56); }
`

const pageHtml = (bg, body) =>
  `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}</style></head><body><div class="stage"><img class="bg-img" src="${bg}" />${body}</div></body></html>`

const cards = [
  // 1. Open Graph / Social Share card (1200x630 exact)
  {
    file: 'og.png',
    w: 1200,
    h: 630,
    dpr: 1,
    html: pageHtml(
      bgs.right,
      `
      <div style="position:absolute;left:64px;top:0;bottom:0;width:620px;display:flex;flex-direction:column;justify-content:center;gap:20px;">
        <div style="display:flex;align-items:center;gap:14px;">
          ${LOGO_SVG(46, true)}
          <span style="font-size:28px;font-weight:700;letter-spacing:-0.03em;">Pubkeychain</span>
        </div>
        <h1 style="font-size:50px;font-weight:800;line-height:1.05;letter-spacing:-0.04em;">
          Your passwords.<br><span class="mint">Your own server.</span>
        </h1>
        <p class="muted" style="font-size:20px;line-height:1.48;max-width:540px;">
          An open-source KeePass password manager synced to your own server over <span class="pubky" style="font-weight:600;">Pubky</span> — built so AI agents use secrets without ever reading them.
        </p>
        <div class="terminal mono" style="margin-top:6px;padding:12px 16px;font-size:13.5px;display:flex;flex-direction:column;gap:5px;width:fit-content;white-space:nowrap;">
          <div><span class="mint">$</span> pkc run -e GH_TOKEN=Work/Dev/GitHub#token -- echo "$GH_TOKEN"</div>
          <div class="mint" style="padding-left:16px;font-weight:600;">[redacted by pkc]</div>
        </div>
      </div>

      <div style="position:absolute;right:56px;top:44px;width:366px;height:640px;">
        <div class="win" style="width:366px;height:640px;border-radius:16px;">
          <img src="${imgs.miniHero}" />
          ${LIGHTS(366 / 412, 25.25)}
        </div>
      </div>
    `,
    ),
  },

  // 2. Product Hunt Slide 1: Hero — Password manager for humans & AI agents
  {
    file: 'ph-1-hero.png',
    w: 1270,
    h: 760,
    html: pageHtml(
      bgs.right,
      `
      <div style="position:absolute;left:72px;top:0;bottom:0;width:650px;display:flex;flex-direction:column;justify-content:center;gap:22px;">
        <div style="display:flex;align-items:center;gap:14px;">
          ${LOGO_SVG(48, true)}
          <span style="font-size:32px;font-weight:800;letter-spacing:-0.035em;">Pubkeychain</span>
        </div>
        <h1 style="font-size:54px;font-weight:800;line-height:1.05;letter-spacing:-0.04em;">
          A password manager agents can use, <span class="mint">never read.</span>
        </h1>
        <p class="muted" style="font-size:21px;line-height:1.5;max-width:600px;">
          Open-source KeePass password manager synced to your own server over <span class="pubky" style="font-weight:600;">Pubky</span>, built for AI agents and scripts.
        </p>
        <div class="terminal mono" style="margin-top:6px;padding:16px 20px;font-size:14px;display:flex;flex-direction:column;gap:6px;width:fit-content;white-space:nowrap;">
          <div><span class="mint">$</span> pkc run -e GH_TOKEN=Work/Dev/GitHub#token -- gh pr list</div>
          <div style="padding-left:18px;color:#86efac;">#42  Fix token refresh on reconnect   <span class="faint">open</span></div>
          <div style="margin-top:4px;"><span class="mint">$</span> pkc run -e GH_TOKEN=Work/Dev/GitHub#token -- echo "$GH_TOKEN"</div>
          <div class="mint" style="padding-left:18px;font-weight:600;">[redacted by pkc]</div>
        </div>
      </div>

      <div style="position:absolute;right:64px;top:40px;">
        <div class="win" style="width:388px;height:680px;border-radius:16px;">
          <img src="${imgs.miniHero}" />
          ${LIGHTS(388 / 412, 25.25)}
        </div>
      </div>
    `,
    ),
  },

  // 3. Product Hunt Slide 2: Fast, familiar desktop app
  {
    file: 'ph-2-vault.png',
    w: 1270,
    h: 760,
    html: pageHtml(
      bgs.intro,
      `
      <div style="position:absolute;left:135px;right:135px;top:36px;display:flex;align-items:baseline;justify-content:space-between;">
        <h2 style="font-size:32px;font-weight:700;letter-spacing:-0.03em;">Fast, familiar, keyboard-first.</h2>
        <div class="muted" style="font-size:17px;display:flex;gap:22px;">
          <span>Search with /</span>
          <span>Copy ⌘C  ⌘B  ⌘T</span>
          <span>Live 2FA codes</span>
        </div>
      </div>
      <div style="position:absolute;left:135px;top:100px;">
        <div class="win" style="width:1000px;height:640px;border-radius:14px;">
          <img src="${imgs.vault}" />
          ${LIGHTS(1000 / 1280, 25.25)}
        </div>
      </div>
    `,
    ),
  },

  // 4. Product Hunt Slide 3: Own your passwords + Pubky sync or offline
  {
    file: 'ph-3-sync.png',
    w: 1270,
    h: 760,
    html: pageHtml(
      bgs.right,
      `
      <div style="position:absolute;left:72px;top:0;bottom:0;width:480px;display:flex;flex-direction:column;justify-content:center;gap:22px;">
        <h2 style="font-size:48px;font-weight:800;line-height:1.06;letter-spacing:-0.035em;">
          Sync to your<br><span class="mint">own server.</span>
        </h2>
        <p class="muted" style="font-size:20px;line-height:1.5;">
          Back up and sync your encrypted KeePass vault to your own server over <span class="pubky" style="font-weight:600;">Pubky</span> — pair any laptop with a quick phone scan, or stay 100% offline.
        </p>
        <div style="margin-top:8px;padding-top:18px;border-top:1px solid rgba(255,255,255,0.10);display:flex;gap:24px;font-size:16px;color:#00ffaa;font-weight:500;">
          <span>Own-server sync</span>
          <span>Standard KeePass</span>
          <span>Offline anytime</span>
        </div>
      </div>
      <div style="position:absolute;right:72px;top:68px;">
        <div class="win" style="width:530px;height:624px;border-radius:14px;">
          <img src="${imgs.ring}" />
          ${LIGHTS(530 / 680, 25.25)}
        </div>
      </div>
    `,
    ),
  },

  // 5. Product Hunt Slide 4: Agent broker + Live audit log
  {
    file: 'ph-4-agents.png',
    w: 1270,
    h: 760,
    html: pageHtml(
      bgs.left,
      `
      <div style="position:absolute;left:135px;right:135px;top:36px;display:flex;align-items:baseline;justify-content:space-between;">
        <h2 style="font-size:32px;font-weight:700;letter-spacing:-0.03em;">Brokered access for every AI agent.</h2>
        <div class="muted" style="font-size:17px;display:flex;gap:22px;">
          <span>CLI and MCP</span>
          <span>Per-entry policies</span>
          <span>Live audit log</span>
        </div>
      </div>
      <div style="position:absolute;left:135px;top:100px;">
        <div class="win" style="width:1000px;height:640px;border-radius:14px;">
          <img src="${imgs.agents}" />
          ${LIGHTS(1000 / 1280, 25.25)}
        </div>
      </div>
    `,
    ),
  },

  // 6. Product Hunt Slide 5: Menu bar mini mode + standalone generator
  {
    file: 'ph-5-menubar.png',
    w: 1270,
    h: 760,
    html: pageHtml(
      bgs.outro,
      `
      <div style="position:absolute;top:0;left:0;right:0;height:30px;background:rgba(10,14,13,0.82);border-bottom:1px solid rgba(255,255,255,0.08);display:flex;align-items:center;padding:0 18px;font-size:13px;color:rgba(255,255,255,0.74);">
        <div style="display:flex;gap:18px;"><span style="font-weight:600;color:#ffffff">Pubkeychain</span><span>Vault</span><span>Edit</span><span>View</span></div>
        <div style="margin-left:auto;display:flex;align-items:center;gap:12px;">
          <div style="width:28px;height:22px;border-radius:5px;background:rgba(255,255,255,0.12);display:flex;align-items:center;justify-content:center;">${LOGO_SVG(16, false)}</div>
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
        <div style="border-top:1px solid rgba(255,255,255,0.10);padding-top:16px;">
          <div style="font-size:18px;font-weight:600;">Menu bar generator</div>
          <div class="muted" style="font-size:15px;margin-top:4px;line-height:1.45;">Generate strong passwords straight from the tray without unlocking.</div>
        </div>
        <div style="border-top:1px solid rgba(255,255,255,0.10);padding-top:16px;">
          <div style="font-size:18px;font-weight:600;">Auto-clearing clipboard</div>
          <div class="muted" style="font-size:15px;margin-top:4px;line-height:1.45;">Copied passwords and 2FA codes clear automatically after 30 seconds.</div>
        </div>
      </div>
    `,
    ),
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
