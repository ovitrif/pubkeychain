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

const CHAPTERS: Chapter[] = [
  {
    title: 'Set up',
    shots: [
      {
        src: '01-ring',
        from: 0,
        to: 11.2,
        rate: 1.4,
        size: [680, 800],
        caps: [
          [0.05, 'Welcome to Pubkeychain', 'A KeePass vault your agents can use, without ever reading it.', 'walk-ring-0'],
          [2.2, 'Choose where your vault syncs', 'Your Pubky homeserver, or strictly this device.', 'walk-ring-1'],
          [4.9, 'Sign in with Pubky Ring', 'Scan the QR code so this machine never holds your identity key.', 'walk-ring-2'],
        ],
      },
      {
        src: '02-import',
        from: 1.3,
        to: 10.6,
        rate: 1.35,
        size: [680, 800],
        caps: [
          [1.4, 'Or stay strictly offline', 'This device only skips Pubky setup altogether.', 'walk-import-0'],
          [3.3, 'Import an existing KeePass file', 'Standard .kdbx format, compatible with KeePassXC and Strongbox.', 'walk-import-1'],
          [5.2, 'Unlock with your master password', 'Your entries and icons come straight in.', 'walk-import-2'],
        ],
      },
    ],
  },
  {
    title: 'Your vault',
    shots: [
      {
        src: '03-icons',
        from: 9.2,
        to: 19.5,
        rate: 1.3,
        caps: [[9.4, 'Website icons for every entry', 'Fetched in one click and stored inside your encrypted vault.', 'walk-icons-0']],
      },
      {
        src: '05-entry',
        from: 0.2,
        to: 11.4,
        rate: 1.25,
        caps: [
          [0.3, 'Jump to any account with ⌘F', 'Filter across titles, usernames, and groups instantly.', 'walk-entry-0'],
          [1.75, 'Passwords stay hidden until you ask', 'Reveal only the field you need.', 'walk-entry-1'],
          [3.4, 'Live two-factor codes', 'Countdown ring ticks in real time and rolls over automatically.', 'walk-entry-2'],
          [6.8, 'Per-entry agent policies', 'See allowed commands, hosts, and ready-to-copy CLI commands.', 'walk-entry-3'],
        ],
      },
    ],
  },
  {
    title: 'Keyboard',
    shots: [
      {
        src: '04-keyboard',
        from: 0.3,
        to: 11.2,
        rate: 1.25,
        caps: [
          [0.4, 'Press / to search', 'Filter the entire vault without leaving the keyboard.', 'walk-keys-0'],
          [2.4, 'Arrow keys to move', 'Step through results in real time.', 'walk-keys-1'],
          [4.8, '⌘C   ⌘B   ⌘T', 'Copy password, username, or 2FA code with 30 s auto-clear.', 'walk-keys-2'],
        ],
      },
      {
        src: '08-mini',
        from: 0.1,
        to: 11.4,
        rate: 1.35,
        size: [420, 780],
        menuBar: true,
        caps: [[0.3, 'Mini mode from the menu bar', 'Press F or click the menu bar icon. → expands inline, ← folds it back.', 'walk-mini-0']],
      },
    ],
  },
  {
    title: 'New entry',
    shots: [
      {
        src: '06-new-entry',
        from: 0.2,
        to: 22.8,
        rate: 1.65,
        caps: [
          [0.3, 'Drop an uncropped QR screenshot', 'Drag or paste straight onto the one-time code field.', 'walk-new-0'],
          [2.4, 'Auto-filled in one step', 'Title, username, and 2FA secret populate automatically.', 'walk-new-1'],
          [3.8, 'Generate a strong password', 'Pick length and symbols right inside the editor.', 'walk-new-2'],
          [7.3, 'Pick and tint an icon, then save', 'Search the gallery or fetch the website icon automatically.', 'walk-new-3'],
        ],
      },
    ],
  },
  {
    title: 'Agents',
    shots: [
      {
        src: '07-agents',
        from: 0.05,
        to: 6.5,
        rate: 0.85,
        caps: [
          [0.2, 'Brokered access via CLI or MCP', 'Agents run commands and API calls without ever reading raw secrets.', 'walk-agents-0'],
          [4.4, 'Every request lands in Activity', 'Inspect every command and one-time code your agents used.', 'walk-agents-1'],
        ],
      },
    ],
  },
  {
    title: 'Menu bar',
    shots: [
      {
        src: '09-generator',
        from: 0.05,
        to: 10.1,
        rate: 1.2,
        size: [380, 250],
        menuBar: true,
        caps: [
          [0.15, 'Password generator in the menu bar', 'Open straight from the tray without unlocking your vault.', 'walk-gen-0'],
          [2.7, 'Length, symbols, and auto-clear copy', 'Copied passwords clear from your clipboard after 30 seconds.', 'walk-gen-1'],
        ],
      },
    ],
  },
]

const CARD = 42
const INTRO = 90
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
                {cap.title}
              </div>
              {cap.sub && (
                <div style={{ fontFamily: sans, fontSize: 25, lineHeight: 1.48, color: c.muted }}>
                  {cap.sub}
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
              Runs directly from the menu bar — no vault unlock needed.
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
            {cap.title}
          </div>
          {cap.sub && (
            <div style={{ fontFamily: sans, fontSize: 21, color: c.muted, textAlign: 'right' }}>
              {cap.sub}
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
      <Words text="A complete walkthrough" size={34} weight={500} color={c.muted} align="center" at={18} stagger={2} tracking={-0.015} />
    </AbsoluteFill>
  )
}

const End: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const s = spring({ frame: f, fps, config: { damping: 24, mass: 0.85 } })
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 30 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 30, opacity: s, transform: `translateY(${(1 - s) * 16}px)` }}>
        <Logo size={114} draw={interpolate(f, [0, 28], [0, 1], { extrapolateRight: 'clamp' })} />
        <div style={{ fontFamily: sans, fontWeight: 800, fontSize: 108, letterSpacing: '-0.045em', lineHeight: 1 }}>
          <Glint a={16} b={60}>Pubkeychain</Glint>
        </div>
      </div>
      <Words text="KeePass meets Pubky." size={44} weight={600} color={c.text} accent={{ Pubky: c.pubky }} align="center" at={14} stagger={3} tracking={-0.025} />
      <div style={{ fontFamily: mono, fontSize: 28, color: c.text, marginTop: 10, opacity: fade(f, 26, 40) }}>ovitrif.com/apps/pubkeychain</div>
      <div style={{ display: 'flex', gap: 34, fontFamily: mono, fontSize: 19, color: c.dim, letterSpacing: '0.06em', textTransform: 'uppercase', opacity: fade(f, 36, 50) }}>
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
