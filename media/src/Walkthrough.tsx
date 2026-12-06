import React from 'react'
import { AbsoluteFill, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion'
import { AppWindow, Backdrop, Clip, Glint, Logo, MacMenuBar, Words, fade } from './kit'
import { type Cue, type Hit, Music, Sfx, Voice, checkCues, voFrames } from './sound'
import { FPS, c, mono, sans } from './theme'

/** [clip second, title, subtitle, narration id] */
type Cap = [number, string, string | undefined, string]

type Shot = {
  src: string
  from: number
  to: number
  /** Fastest playback; automatically slowed when a caption's narration needs more time. */
  rate: number
  caps: Cap[]
  size?: [number, number]
  menuBar?: boolean
}

type Chapter = { title: string; shots: Shot[] }

const KEY_RE = /(⌘[A-Z]|(?<=Press )\/|(?<=Press )F|[→←])/g

/** Renders keyboard shortcut tokens as crisp bordered monospace keycap badges. */
const CapText: React.FC<{ text: string; keySize?: number }> = ({ text, keySize = 0.84 }) => (
  <>
    {text.split(KEY_RE).map((part, i) =>
      i % 2 === 1 ? (
        <span
          key={i}
          style={{
            display: 'inline-block',
            fontFamily: mono,
            fontSize: `${keySize}em`,
            fontWeight: 600,
            padding: '0.08em 0.38em',
            margin: '0 0.08em',
            borderRadius: 8,
            background: 'rgba(255,255,255,0.09)',
            border: '1px solid rgba(0,255,170,0.36)',
            color: c.text,
            lineHeight: 1.15,
            verticalAlign: 'baseline',
          }}
        >
          {part}
        </span>
      ) : (
        <React.Fragment key={i}>{part}</React.Fragment>
      ),
    )}
  </>
)

const CHAPTERS: Chapter[] = [
  {
    title: 'Set up',
    shots: [
      {
        src: '01-ring',
        from: 0,
        to: 14.5,
        rate: 1.4,
        size: [680, 800],
        caps: [
          [0.05, 'You own the database', 'Decide where your encrypted vault lives from day one.', 'walk-ring-0'],
          [2.7, 'Sync to your own server', 'Use Pubky or your own self-hosted server, with no subscription lock-in.', 'walk-ring-1'],
          [5.9, 'Pair with a phone scan', 'Approve this laptop in Pubky Ring without typing your recovery phrase.', 'walk-ring-2'],
        ],
      },
      {
        src: '02-import',
        from: 1.5,
        to: 13.0,
        rate: 1.35,
        size: [680, 800],
        caps: [
          [1.6, '100% offline anytime', 'Keep your vault on this device only, with zero network calls.', 'walk-import-0'],
          [3.9, 'Standard KeePass (.kdbx)', 'Import your existing vault and open it in KeePassXC or Strongbox anytime.', 'walk-import-1'],
          [6.4, "Unlock and you're in", 'Enter your master password to open every login right away.', 'walk-import-2'],
        ],
      },
    ],
  },
  {
    title: 'Your vault',
    shots: [
      {
        src: '03-icons',
        from: 18.8,
        to: 30.8,
        rate: 1.3,
        caps: [[19.0, 'Icons saved in your vault', 'Fetch site icons once and store them encrypted inside your .kdbx file.', 'walk-icons-0']],
      },
      {
        src: '05-entry',
        from: 0.4,
        to: 21.5,
        rate: 1.35,
        caps: [
          [0.5, 'Jump with ⌘F', 'Find any login across your vault in a keystroke.', 'walk-entry-0'],
          [3.4, 'Masked by default', 'Passwords stay hidden over your shoulder until you reveal them.', 'walk-entry-1'],
          [6.8, 'Live 2FA codes', 'Built-in authenticator with a live countdown ring.', 'walk-entry-2'],
          [13.5, 'Per-secret agent rules', 'Set who can use an entry and copy ready-made pkc commands.', 'walk-entry-3'],
        ],
      },
    ],
  },
  {
    title: 'Shortcuts',
    shots: [
      {
        src: '04-keyboard',
        from: 0.4,
        to: 18.5,
        rate: 1.35,
        caps: [
          [0.5, 'Press / to search', 'Start filtering your vault without leaving the keyboard.', 'walk-keys-0'],
          [4.9, 'Arrow through results', 'Move cleanly across logins from the home row.', 'walk-keys-1'],
          [9.7, '⌘C password   ⌘B user   ⌘T 2FA', 'Every copied secret wipes itself from the clipboard after 30 seconds.', 'walk-keys-2'],
        ],
      },
      {
        src: '08-mini',
        from: 0.2,
        to: 10.4,
        rate: 1.25,
        size: [420, 780],
        menuBar: true,
        caps: [[0.3, 'Compact mini mode', 'Press F or click the menu bar icon; → expands inline, ← folds back.', 'walk-mini-0']],
      },
    ],
  },
  {
    title: 'Quick add',
    shots: [
      {
        src: '06-new-entry',
        from: 0.2,
        to: 23.0,
        rate: 1.65,
        caps: [
          [0.3, 'Drop any QR screenshot', 'Paste a full uncropped screenshot straight onto the 2FA field.', 'walk-new-0'],
          [2.6, 'Auto-filled from the QR', 'Title, username, and live 2FA secret populate at once.', 'walk-new-1'],
          [4.0, 'Built-in password generator', 'Create a strong random password without leaving the form.', 'walk-new-2'],
          [7.5, 'Pick an icon and save', 'Choose a custom icon or color tint so accounts stand out.', 'walk-new-3'],
        ],
      },
    ],
  },
  {
    title: 'AI agents',
    shots: [
      {
        src: '07-agents',
        from: 0.1,
        to: 5.85,
        rate: 0.85,
        caps: [
          [0.2, 'Agents act, never read', 'Claude Code, Codex, and Cursor use CLI or MCP while passwords stay hidden.', 'walk-agents-0'],
          [4.4, 'Scrubbed and audited locally', 'Every allowed or blocked agent request is logged on your machine.', 'walk-agents-1'],
        ],
      },
    ],
  },
  {
    title: 'Menu bar',
    shots: [
      {
        src: '09-generator',
        from: 0.15,
        to: 8.45,
        rate: 1.2,
        size: [380, 250],
        menuBar: true,
        caps: [
          [0.25, 'Standalone menu bar generator', 'Roll a fresh password anytime without unlocking your vault.', 'walk-gen-0'],
          [3.0, 'Tune, copy, 30s auto-clear', 'Pick length and character rules; the clipboard clears after 30 seconds.', 'walk-gen-1'],
        ],
      },
    ],
  },
]

const CARD = 42
const INTRO = 168
const OUTRO = 162
const LEAD = 0.45

/** Plays each shot as fast as its `rate` allows while every caption's narration fits comfortably. */
const paced = (s: Shot): Shot => {
  const fits = s.caps.map((cap, i) => ((s.caps[i + 1]?.[0] ?? s.to) - cap[0]) / (voFrames(cap[3]) / FPS + LEAD))
  return { ...s, rate: Math.max(0.32, Math.min(s.rate, ...fits)) }
}
CHAPTERS.forEach((ch) => (ch.shots = ch.shots.map(paced)))

const shotFrames = (s: Shot) => Math.round(((s.to - s.from) / s.rate) * FPS)
const capFrame = (s: Shot, sec: number) => Math.round(((sec - s.from) / s.rate) * FPS)

const timeline = (() => {
  let at = INTRO
  return CHAPTERS.map((ch, i) => {
    const start = at
    at += CARD
    const shots = ch.shots.map((s) => {
      const r = { shot: s, at, dur: shotFrames(s) }
      at += r.dur
      return r
    })
    return { ch, i, start, end: at, shots }
  })
})()

export const WALK_FRAMES = timeline.at(-1)!.end + OUTRO

const CUES: Cue[] = checkCues(
  [
    { id: 'walk-intro', at: 18 },
    ...timeline.flatMap((t) => t.shots.flatMap(({ shot, at }) => shot.caps.map((cap) => ({ id: cap[3], at: at + capFrame(shot, cap[0]) + 4 })))),
    { id: 'walk-end', at: WALK_FRAMES - OUTRO + 12 },
  ],
  WALK_FRAMES,
)

const HITS: Hit[] = [
  { name: 'shimmer', at: 14, volume: 0.3 },
  ...timeline.map((t) => ({ name: 'whoosh' as const, at: t.start - 4, volume: 0.28 })),
  ...timeline.flatMap((t) => t.shots.flatMap(({ shot, at }) => shot.caps.map((cap) => ({ name: 'tick' as const, at: at + capFrame(shot, cap[0]), volume: 0.1 })))),
  { name: 'shimmer', at: WALK_FRAMES - OUTRO + 8, volume: 0.3 },
]

function activeCaption(shot: Shot, f: number) {
  const t = shot.from + (f / FPS) * shot.rate
  let i = -1
  shot.caps.forEach((cap, k) => {
    if (t >= cap[0]) i = k
  })
  if (i < 0) return null
  const [at, title, sub] = shot.caps[i]
  const local = capFrame(shot, at)
  const nextAt = shot.caps[i + 1]?.[0]
  const end = nextAt === undefined ? shotFrames(shot) : capFrame(shot, nextAt)
  const o = fade(f, local, local + 10) * (1 - fade(f, end - 6, end))
  return { title, sub, o }
}

const ShotView: React.FC<{ shot: Shot; dur: number; chapter: string }> = ({ shot, dur, chapter }) => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const s = spring({ frame: f, fps, config: { damping: 24, mass: 0.9 } })
  const out = fade(f, dur - 10, dur)
  const [sw, sh] = shot.size ?? [1280, 820]
  const cap = activeCaption(shot, f)

  // Compact windows (Setup, Mini mode, Menu bar generator) use a clean two-column stage at true native scale.
  const isCompact = sw < 900
  if (isCompact) {
    const k = sh < 300 ? 1.0 : sw < 500 ? 0.92 : 0.9
    const w = Math.round(sw * k)
    const h = Math.round(sh * k)
    const rightMargin = sw < 500 ? 250 : 175
    return (
      <AbsoluteFill style={{ opacity: 1 - out }}>
        {shot.menuBar && <MacMenuBar />}

        <div
          style={{
            position: 'absolute',
            left: 150,
            top: shot.menuBar ? 34 : 0,
            bottom: 84,
            width: 660,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            gap: 20,
          }}
        >
          <div style={{ fontFamily: sans, fontSize: 18, fontWeight: 500, color: c.lime }}>{chapter}</div>
          {cap && (
            <div style={{ opacity: cap.o, transform: `translateY(${(1 - cap.o) * 10}px)`, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ fontFamily: sans, fontSize: 48, fontWeight: 700, letterSpacing: '-0.03em', lineHeight: 1.08, color: c.text }}>
                <CapText text={cap.title} />
              </div>
              {cap.sub && (
                <div style={{ fontFamily: sans, fontSize: 25, lineHeight: 1.48, color: c.muted }}>
                  <CapText text={cap.sub} />
                </div>
              )}
            </div>
          )}
        </div>

        <div
          style={{
            position: 'absolute',
            right: rightMargin,
            top: sh < 300 ? 280 : (1080 - 64 - h) / 2 + (shot.menuBar ? 20 : 0),
            display: 'flex',
            flexDirection: 'column',
            gap: 28,
            opacity: Math.min(1, s * 1.4),
            transform: `translateY(${(1 - s) * 18}px)`,
          }}
        >
          <AppWindow width={w} height={h} radius={Math.round(17 * k)}>
            <Clip src={shot.src} from={shot.from} rate={shot.rate} width={w} height={h} source={[sw, sh]} />
          </AppWindow>
          {sh < 300 && (
            <div style={{ width: w, borderTop: '1px solid rgba(255,255,255,0.09)', paddingTop: 18, fontFamily: sans, fontSize: 18, color: c.muted, lineHeight: 1.5 }}>
              Works while your vault stays locked. Clipboard auto-clears in 30 seconds.
            </div>
          )}
        </div>
      </AbsoluteFill>
    )
  }

  // Full desktop shots (1280x820 at 0.9x = 1152x738) with editorial caption cleanly BELOW the window (zero overlap!).
  const w = 1152
  const h = 738
  const left = (1920 - w) / 2
  const top = 80
  return (
    <AbsoluteFill style={{ opacity: 1 - out }}>
      <div
        style={{
          position: 'absolute',
          left,
          top,
          opacity: Math.min(1, s * 1.4),
          transform: `translateY(${(1 - s) * 16}px) scale(${0.985 + s * 0.015})`,
        }}
      >
        <AppWindow width={w} height={h} radius={15}>
          <Clip src={shot.src} from={shot.from} rate={shot.rate} width={w} height={h} source={[sw, sh]} />
        </AppWindow>
      </div>

      {cap && (
        <div
          style={{
            position: 'absolute',
            left,
            right: left,
            top: top + h + 30,
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            gap: 32,
            opacity: cap.o,
            transform: `translateY(${(1 - cap.o) * 8}px)`,
          }}
        >
          <div style={{ fontFamily: sans, fontSize: 30, fontWeight: 700, letterSpacing: '-0.025em', color: c.text, whiteSpace: 'nowrap' }}>
            <CapText text={cap.title} />
          </div>
          {cap.sub && (
            <div style={{ fontFamily: sans, fontSize: 21, color: c.muted, textAlign: 'right' }}>
              <CapText text={cap.sub} />
            </div>
          )}
        </div>
      )}
    </AbsoluteFill>
  )
}

const ChapterCard: React.FC<{ n: number; total: number; title: string }> = ({ n, total, title }) => {
  const f = useCurrentFrame()
  const out = fade(f, CARD - 10, CARD)
  const enter = fade(f, 0, 12)
  const lineW = interpolate(f, [6, 22], [0, 64], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
  return (
    <AbsoluteFill
      style={{
        alignItems: 'center',
        justifyContent: 'center',
        gap: 20,
        opacity: (1 - out) * enter,
        transform: `translateY(${(1 - enter) * 10 - out * 8}px)`,
        flexDirection: 'column',
      }}
    >
      <div style={{ fontFamily: sans, fontSize: 22, fontWeight: 500, color: c.muted }}>
        Part {n + 1} of {total}
      </div>
      <Words text={title} size={86} weight={700} align="center" at={3} stagger={3} tracking={-0.035} />
      <div style={{ width: lineW, height: 3, borderRadius: 2, background: c.lime, marginTop: 6 }} />
    </AbsoluteFill>
  )
}

const Chrome: React.FC = () => {
  const f = useCurrentFrame()
  const cur = timeline.findLast((t) => f >= t.start)
  const activeShot = cur?.shots.find((s) => f >= s.at && f < s.at + s.dur)
  const hideTop = !!activeShot?.shot.menuBar
  const vis = fade(f, INTRO - 10, INTRO) * (1 - fade(f, WALK_FRAMES - OUTRO, WALK_FRAMES - OUTRO + 12))
  return (
    <AbsoluteFill style={{ opacity: vis, pointerEvents: 'none' }}>
      {!hideTop && (
        <div
          style={{
            position: 'absolute',
            left: 56,
            top: 24,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            fontFamily: sans,
            fontSize: 20,
            fontWeight: 600,
            color: c.text,
          }}
        >
          <Logo size={28} plate={true} />
          <span>Pubkeychain</span>
          <span style={{ color: c.dim, fontWeight: 400 }}>/</span>
          <span style={{ color: c.muted, fontWeight: 500 }}>{cur?.ch.title}</span>
        </div>
      )}
      <div style={{ position: 'absolute', left: 56, right: 56, bottom: 24, display: 'flex', gap: 14 }}>
        {timeline.map((t) => {
          const p = interpolate(f, [t.start, t.end], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
          const on = f >= t.start && f < t.end
          return (
            <div key={t.i} style={{ flex: t.end - t.start, display: 'flex', flexDirection: 'column', gap: 7 }}>
              <div style={{ fontFamily: sans, fontSize: 15, fontWeight: on ? 600 : 400, color: on ? c.lime : c.dim }}>{t.ch.title}</div>
              <div style={{ height: 3, borderRadius: 2, background: 'rgba(255,255,255,0.09)', overflow: 'hidden' }}>
                <div style={{ width: `${p * 100}%`, height: '100%', background: c.lime }} />
              </div>
            </div>
          )
        })}
      </div>
    </AbsoluteFill>
  )
}

const Intro: React.FC = () => {
  const f = useCurrentFrame()
  const out = fade(f, INTRO - 14, INTRO)
  return (
    <AbsoluteFill
      style={{
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'column',
        gap: 28,
        opacity: 1 - out,
        transform: `translateY(${out * -10}px)`,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 32 }}>
        <Logo size={118} draw={interpolate(f, [0, 28], [0, 1], { extrapolateRight: 'clamp' })} />
        <div style={{ fontFamily: sans, fontWeight: 800, fontSize: 112, letterSpacing: '-0.045em', lineHeight: 1, opacity: fade(f, 6, 18) }}>
          <Glint a={16} b={60}>Pubkeychain</Glint>
        </div>
      </div>
      <Words text="The password manager on your own server. Built for AI agents." size={34} weight={500} color={c.muted} align="center" at={18} stagger={2} tracking={-0.015} />
    </AbsoluteFill>
  )
}

const QR_SIZE = 29
const QR_PATH =
  'M0,0h7v1h-7zM9,0h1v1h-1zM11,0h1v1h-1zM13,0h4v1h-4zM19,0h1v1h-1zM22,0h7v1h-7zM0,1h1v1h-1zM6,1h1v1h-1zM8,1h3v1h-3zM12,1h1v1h-1zM14,1h2v1h-2zM17,1h1v1h-1zM19,1h1v1h-1zM22,1h1v1h-1zM28,1h1v1h-1zM0,2h1v1h-1zM2,2h3v1h-3zM6,2h1v1h-1zM9,2h2v1h-2zM15,2h1v1h-1zM18,2h1v1h-1zM20,2h1v1h-1zM22,2h1v1h-1zM24,2h3v1h-3zM28,2h1v1h-1zM0,3h1v1h-1zM2,3h3v1h-3zM6,3h1v1h-1zM13,3h1v1h-1zM18,3h3v1h-3zM22,3h1v1h-1zM24,3h3v1h-3zM28,3h1v1h-1zM0,4h1v1h-1zM2,4h3v1h-3zM6,4h1v1h-1zM8,4h2v1h-2zM13,4h3v1h-3zM19,4h1v1h-1zM22,4h1v1h-1zM24,4h3v1h-3zM28,4h1v1h-1zM0,5h1v1h-1zM6,5h1v1h-1zM9,5h4v1h-4zM14,5h3v1h-3zM19,5h2v1h-2zM22,5h1v1h-1zM28,5h1v1h-1zM0,6h7v1h-7zM8,6h1v1h-1zM10,6h1v1h-1zM12,6h1v1h-1zM14,6h1v1h-1zM16,6h1v1h-1zM18,6h1v1h-1zM20,6h1v1h-1zM22,6h7v1h-7zM10,7h1v1h-1zM15,7h1v1h-1zM17,7h3v1h-3zM0,8h1v1h-1zM2,8h1v1h-1zM4,8h1v1h-1zM6,8h1v1h-1zM9,8h1v1h-1zM15,8h4v1h-4zM20,8h1v1h-1zM24,8h1v1h-1zM27,8h1v1h-1zM0,9h1v1h-1zM2,9h3v1h-3zM7,9h2v1h-2zM10,9h4v1h-4zM16,9h1v1h-1zM20,9h1v1h-1zM22,9h1v1h-1zM25,9h1v1h-1zM28,9h1v1h-1zM0,10h2v1h-2zM3,10h2v1h-2zM6,10h1v1h-1zM9,10h3v1h-3zM14,10h1v1h-1zM17,10h1v1h-1zM22,10h1v1h-1zM24,10h1v1h-1zM26,10h3v1h-3zM0,11h1v1h-1zM4,11h1v1h-1zM8,11h1v1h-1zM11,11h5v1h-5zM17,11h2v1h-2zM20,11h3v1h-3zM27,11h1v1h-1zM0,12h1v1h-1zM2,12h1v1h-1zM6,12h2v1h-2zM9,12h2v1h-2zM12,12h1v1h-1zM14,12h1v1h-1zM16,12h2v1h-2zM19,12h5v1h-5zM25,12h1v1h-1zM27,12h2v1h-2zM0,13h2v1h-2zM3,13h1v1h-1zM7,13h1v1h-1zM14,13h1v1h-1zM16,13h3v1h-3zM21,13h2v1h-2zM25,13h1v1h-1zM28,13h1v1h-1zM5,14h2v1h-2zM8,14h1v1h-1zM13,14h1v1h-1zM16,14h1v1h-1zM18,14h1v1h-1zM23,14h3v1h-3zM27,14h2v1h-2zM0,15h3v1h-3zM5,15h1v1h-1zM7,15h1v1h-1zM15,15h1v1h-1zM17,15h1v1h-1zM19,15h2v1h-2zM23,15h3v1h-3zM27,15h1v1h-1zM2,16h3v1h-3zM6,16h1v1h-1zM8,16h5v1h-5zM15,16h3v1h-3zM19,16h4v1h-4zM25,16h1v1h-1zM27,16h2v1h-2zM1,17h1v1h-1zM3,17h3v1h-3zM7,17h3v1h-3zM13,17h1v1h-1zM16,17h3v1h-3zM20,17h3v1h-3zM25,17h2v1h-2zM28,17h1v1h-1zM0,18h1v1h-1zM2,18h1v1h-1zM6,18h1v1h-1zM9,18h1v1h-1zM11,18h2v1h-2zM14,18h1v1h-1zM21,18h2v1h-2zM27,18h2v1h-2zM1,19h5v1h-5zM7,19h1v1h-1zM9,19h1v1h-1zM11,19h1v1h-1zM13,19h2v1h-2zM17,19h2v1h-2zM20,19h3v1h-3zM25,19h1v1h-1zM27,19h1v1h-1zM0,20h1v1h-1zM6,20h1v1h-1zM8,20h1v1h-1zM10,20h1v1h-1zM12,20h1v1h-1zM14,20h1v1h-1zM16,20h2v1h-2zM19,20h6v1h-6zM8,21h1v1h-1zM10,21h3v1h-3zM14,21h1v1h-1zM16,21h2v1h-2zM19,21h2v1h-2zM24,21h1v1h-1zM26,21h3v1h-3zM0,22h7v1h-7zM9,22h5v1h-5zM17,22h4v1h-4zM22,22h1v1h-1zM24,22h2v1h-2zM27,22h2v1h-2zM0,23h1v1h-1zM6,23h1v1h-1zM9,23h1v1h-1zM12,23h1v1h-1zM15,23h1v1h-1zM17,23h1v1h-1zM20,23h1v1h-1zM24,23h2v1h-2zM0,24h1v1h-1zM2,24h3v1h-3zM6,24h1v1h-1zM8,24h1v1h-1zM10,24h1v1h-1zM15,24h1v1h-1zM17,24h1v1h-1zM20,24h5v1h-5zM27,24h2v1h-2zM0,25h1v1h-1zM2,25h3v1h-3zM6,25h1v1h-1zM9,25h1v1h-1zM11,25h1v1h-1zM13,25h1v1h-1zM16,25h1v1h-1zM20,25h2v1h-2zM24,25h1v1h-1zM26,25h3v1h-3zM0,26h1v1h-1zM2,26h3v1h-3zM6,26h1v1h-1zM8,26h1v1h-1zM11,26h2v1h-2zM14,26h1v1h-1zM17,26h2v1h-2zM20,26h1v1h-1zM23,26h3v1h-3zM28,26h1v1h-1zM0,27h1v1h-1zM6,27h1v1h-1zM11,27h2v1h-2zM15,27h6v1h-6zM22,27h1v1h-1zM24,27h1v1h-1zM27,27h1v1h-1zM0,28h7v1h-7zM8,28h2v1h-2zM16,28h2v1h-2zM19,28h2v1h-2zM23,28h1v1h-1zM27,28h2v1h-2z'

const End: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const s = spring({ frame: f, fps, config: { damping: 24, mass: 0.85 } })
  const qrIn = spring({ frame: f - 20, fps, config: { damping: 22, mass: 0.85 } })
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 28 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 32, opacity: s, transform: `translateY(${(1 - s) * 18}px)` }}>
        <Logo size={116} draw={interpolate(f, [0, 28], [0, 1], { extrapolateRight: 'clamp' })} />
        <div style={{ fontFamily: sans, fontWeight: 800, fontSize: 118, letterSpacing: '-0.045em', lineHeight: 1 }}>
          <Glint a={18} b={64}>Pubkeychain</Glint>
        </div>
      </div>
      <Words text="Get it free on GitHub." size={46} weight={600} color={c.text} accent={{ GitHub: c.lime }} align="center" at={12} stagger={3} tracking={-0.025} />

      <div
        style={{
          marginTop: 12,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 14,
          opacity: qrIn,
          transform: `translateY(${(1 - qrIn) * 18}px) scale(${0.94 + qrIn * 0.06})`,
        }}
      >
        <div
          style={{
            padding: 18,
            borderRadius: 24,
            background: '#ffffff',
            boxShadow: '0 0 0 1px rgba(0,255,170,0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <svg width="212" height="212" viewBox={`0 0 ${QR_SIZE} ${QR_SIZE}`} shapeRendering="crispEdges">
            <path d={QR_PATH} fill="#090a09" />
          </svg>
        </div>
        <div style={{ fontFamily: mono, fontSize: 24, color: 'rgba(255,255,255,0.92)', letterSpacing: '0.01em' }}>
          ovitrif.com/apps/pubkeychain
        </div>
        <div style={{ fontFamily: mono, fontSize: 16, color: 'rgba(255,255,255,0.62)', letterSpacing: '0.08em', textTransform: 'uppercase', marginTop: -6 }}>
          Scan to open website
        </div>
      </div>

      <div style={{ display: 'flex', gap: 36, fontFamily: mono, fontSize: 20, color: 'rgba(244,244,246,0.62)', letterSpacing: '0.08em', textTransform: 'uppercase', opacity: fade(f, 36, 52), marginTop: 4 }}>
        <span>github.com/ovitrif/pubkeychain</span>
        <span>macOS</span>
        <span>Linux</span>
        <span>CLI</span>
        <span>MCP</span>
      </div>
    </AbsoluteFill>
  )
}

/** Smooth crossfading Two-Way B3 Obsidian Prism Lattice backdrops matching the launch video & website. */
const WalkBackdrops: React.FC = () => {
  const f = useCurrentFrame()
  const stages: { src: string; from: number }[] = [
    { src: 'bg-intro.png', from: 0 },
    ...timeline.map((t, idx) => ({ src: idx % 2 === 0 ? 'bg-right.png' : 'bg-left.png', from: t.start })),
    { src: 'outro-bg.png', from: WALK_FRAMES - OUTRO },
  ]
  return (
    <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden' }}>
      {stages.map((st, idx) => {
        const nextFrom = stages[idx + 1]?.from ?? WALK_FRAMES + 100
        if (f < st.from - 2 || f > nextFrom + 16) return null
        const opacity = idx === 0 ? 1 : fade(f, st.from, st.from + 14)
        return (
          <Img
            key={`${st.src}-${st.from}`}
            src={staticFile(st.src)}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity }}
          />
        )
      })}
    </AbsoluteFill>
  )
}

export const Walkthrough: React.FC = () => (
  <AbsoluteFill style={{ background: c.bg }}>
    <Backdrop />
    <WalkBackdrops />
    <Sequence durationInFrames={INTRO}>
      <Intro />
    </Sequence>
    {timeline.map((t) => (
      <React.Fragment key={t.i}>
        <Sequence from={t.start} durationInFrames={CARD}>
          <ChapterCard n={t.i} total={CHAPTERS.length} title={t.ch.title} />
        </Sequence>
        {t.shots.map((s) => (
          <Sequence key={s.at} from={s.at} durationInFrames={s.dur}>
            <ShotView shot={s.shot} dur={s.dur} chapter={t.ch.title} />
          </Sequence>
        ))}
      </React.Fragment>
    ))}
    <Sequence from={WALK_FRAMES - OUTRO}>
      <End />
    </Sequence>
    <Chrome />
    <Music src="audio/walk-music.wav" cues={CUES} base={0.44} under={0.18} total={WALK_FRAMES} fadeOut={60} />
    <Sfx hits={HITS} />
    <Voice cues={CUES} />
  </AbsoluteFill>
)
