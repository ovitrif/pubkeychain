import React from 'react'
import { AbsoluteFill, Sequence, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion'
import { AppWindow, Backdrop, Clip, Glint, Key, Kicker, Logo, Words, fade } from './kit'
import { FPS, c, mono, sans } from './theme'

/** [clip second, title, subtitle] */
type Cap = [number, string, string?]

type Shot = {
  src: string
  from: number
  to: number
  rate: number
  keys?: Key[]
  caps: Cap[]
  size?: [number, number]
}

type Chapter = { title: string; shots: Shot[] }

const CHAPTERS: Chapter[] = [
  {
    title: 'Set up',
    shots: [
      {
        src: '01-ring', from: 0, to: 16.4, rate: 1.8,
        keys: [[0, 1.75, 0.5, 0.24], [2.6, 1.75, 0.5, 0.24], [3.6, 1.65, 0.5, 0.3], [6.8, 1.65, 0.5, 0.3], [8, 1.8, 0.5, 0.48]],
        caps: [[0.2, 'Welcome', 'A vault your agents can use, but never read'], [3, 'Choose where it lives', 'Your Pubky homeserver, or this device only'], [7.4, 'Sign in with Pubky Ring', 'Scan the code with the Ring app']],
      },
      {
        src: '02-import', from: 6, to: 25.6, rate: 2,
        keys: [[6, 1.7, 0.5, 0.3], [11, 1.7, 0.5, 0.3], [12, 1.75, 0.5, 0.36], [22.6, 1.75, 0.5, 0.42], [23.8, 1, 0.5, 0.5]],
        caps: [[6.2, 'Or stay on this device', 'A new identity, no homeserver needed'], [11.6, 'Bring an existing vault', 'Any KeePass .kdbx file'], [15.4, 'Set the master password'], [19.4, 'Keep the recovery words'], [23.6, 'Your vault, ready']],
      },
    ],
  },
  {
    title: 'Your vault',
    shots: [
      {
        src: '03-icons', from: 24, to: 26.6, rate: 0.75,
        keys: [[24.2, 1.55, 0.24, 0.32], [26.3, 1, 0.5, 0.5]],
        caps: [[24.1, 'Icons for every entry', 'Fetched from each website, kept inside the vault']],
      },
      {
        src: '05-entry', from: 0, to: 22.4, rate: 1.8,
        keys: [[0, 1, 0.5, 0.5], [2.5, 1, 0.5, 0.5], [4, 1.5, 0.7, 0.24], [13.5, 1.5, 0.7, 0.24], [15.5, 1.55, 0.62, 0.62]],
        caps: [[0.3, 'Find anything', '⌘F and type'], [4.4, 'Reveal only when you ask'], [7.8, 'Live one-time codes', 'The ring fills and reddens as the code runs out'], [15.2, 'Agent access, per entry', 'Which commands and hosts may use it']],
      },
    ],
  },
  {
    title: 'Keyboard',
    shots: [
      {
        src: '04-keyboard', from: 0, to: 16.4, rate: 1.7,
        keys: [[0, 1.35, 0.5, 0.18], [3.4, 1.35, 0.5, 0.18], [5, 1, 0.5, 0.5]],
        caps: [[0.2, 'Press / to search'], [2.4, 'Arrows to move'], [5.4, '⌘C  ⌘B  ⌘T', 'Copy the password, username or code']],
      },
      {
        src: '08-mini', from: 0, to: 10.2, rate: 1.25, size: [420, 800],
        caps: [[0.3, 'Mini mode', 'Resize it small: → opens an entry, ← closes it']],
      },
    ],
  },
  {
    title: 'New entry',
    shots: [
      {
        src: '06-new-entry', from: 0, to: 28.2, rate: 1.8,
        keys: [[0, 1, 0.5, 0.5], [1.4, 1.45, 0.66, 0.28], [7.2, 1.45, 0.66, 0.28], [8.2, 1.45, 0.66, 0.36], [11.4, 1.45, 0.66, 0.36], [12.4, 1.4, 0.6, 0.42], [20.6, 1.4, 0.6, 0.42], [22, 1, 0.5, 0.5]],
        caps: [[1.2, 'Drop a QR screenshot', 'Even a rough grab works'], [4.8, 'Title, account and secret, filled in'], [7.8, 'Generate a strong password'], [11.8, 'Pick an icon', 'Search the gallery and tint it'], [21.6, 'Saved']],
      },
    ],
  },
  {
    title: 'Agents',
    shots: [
      {
        src: '07-agents', from: 0, to: 10.1, rate: 1.1,
        keys: [[0, 1, 0.5, 0.5], [1.6, 1, 0.5, 0.5], [3, 1.3, 0.45, 0.32], [5.6, 1.7, 0.45, 0.62]],
        caps: [[0.3, 'Connect an agent', 'MCP for Cursor, Claude Code and Codex, or the CLI'], [5.4, 'Every use is logged', 'pkc run and pkc totp, with secrets redacted']],
      },
    ],
  },
  {
    title: 'Tray',
    shots: [
      {
        src: '09-generator', from: 0, to: 13.7, rate: 1.4, size: [380, 250],
        caps: [[0.3, 'A generator in the tray', 'No need to open the vault'], [5.2, 'Length, symbols, copy', 'The clipboard clears after 30 s']],
      },
    ],
  },
]

const CARD = 46
const INTRO = 96
const OUTRO = 130
const shotFrames = (s: Shot) => Math.round(((s.to - s.from) / s.rate) * FPS)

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

const Caption: React.FC<{ shot: Shot }> = ({ shot }) => {
  const f = useCurrentFrame()
  const t = shot.from + (f / FPS) * shot.rate
  let i = -1
  shot.caps.forEach((cap, k) => {
    if (t >= cap[0]) i = k
  })
  if (i < 0) return null
  const [at, title, sub] = shot.caps[i]
  const local = Math.round(((at - shot.from) / shot.rate) * FPS)
  const nextAt = shot.caps[i + 1]?.[0]
  const end = nextAt === undefined ? shotFrames(shot) : Math.round(((nextAt - shot.from) / shot.rate) * FPS)
  const o = fade(f, local, local + 10) * (1 - fade(f, end - 6, end))
  return (
    <div
      style={{
        position: 'absolute',
        left: 110,
        bottom: 100,
        padding: '26px 34px 28px',
        borderRadius: 22,
        background: 'rgba(10,12,9,0.72)',
        backdropFilter: 'blur(18px)',
        border: '1px solid rgba(200,255,0,0.22)',
        boxShadow: '0 30px 70px rgba(0,0,0,0.55), 0 0 50px rgba(200,255,0,0.08)',
        opacity: o,
        transform: `translateY(${(1 - o) * 24}px)`,
        maxWidth: 900,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <Sequence from={local} layout="none">
        <Words text={title} size={50} stagger={2} />
        {sub && <Words text={sub} size={28} weight={400} color={c.muted} at={6} stagger={1} tracking={-0.005} />}
      </Sequence>
    </div>
  )
}

const ShotView: React.FC<{ shot: Shot; dur: number }> = ({ shot, dur }) => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const s = spring({ frame: f, fps, config: { damping: 200 } })
  const out = fade(f, dur - 8, dur)
  const [sw, sh] = shot.size ?? [1440, 900]
  const portrait = sh > sw
  const w = portrait ? (860 * sw) / sh : sh < 300 ? 1000 : 1400
  const h = (w * sh) / sw
  const bar = !portrait && sh > 300
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', opacity: 1 - out }}>
      <div style={{ transform: `scale(${0.96 + s * 0.04 - out * 0.02})`, opacity: s, marginTop: 6 }}>
        <AppWindow width={w} height={h} bar={bar} radius={portrait ? 22 : 16}>
          <Clip src={shot.src} from={shot.from} rate={shot.rate} keys={shot.keys} width={w} height={h} />
        </AppWindow>
      </div>
      <Caption shot={shot} />
    </AbsoluteFill>
  )
}

const ChapterCard: React.FC<{ n: number; title: string }> = ({ n, title }) => {
  const f = useCurrentFrame()
  const out = fade(f, CARD - 10, CARD)
  const wipe = interpolate(f, [0, 22], [0, 100], { extrapolateRight: 'clamp' })
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', gap: 26, opacity: 1 - out, filter: `blur(${out * 10}px)`, flexDirection: 'column' }}>
      <div style={{ fontFamily: mono, fontSize: 220, fontWeight: 600, lineHeight: 1, color: 'transparent', WebkitTextStroke: '2px rgba(200,255,0,0.5)', clipPath: `inset(0 ${100 - wipe}% 0 0)` }}>
        {String(n + 1).padStart(2, '0')}
      </div>
      <Words text={title} size={110} align="center" at={6} stagger={4} />
    </AbsoluteFill>
  )
}

const Chrome: React.FC = () => {
  const f = useCurrentFrame()
  const cur = timeline.findLast((t) => f >= t.start)
  const vis = fade(f, INTRO - 10, INTRO) * (1 - fade(f, WALK_FRAMES - OUTRO, WALK_FRAMES - OUTRO + 12))
  return (
    <AbsoluteFill style={{ opacity: vis, pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', left: 56, top: 22, display: 'flex', alignItems: 'center', gap: 14, fontFamily: sans, fontSize: 24, fontWeight: 600, color: c.text }}>
        <Logo size={30} />
        Pubkeychain
        <span style={{ color: c.dim, fontWeight: 400 }}>/</span>
        <span style={{ color: c.muted, fontWeight: 500 }}>{cur?.ch.title}</span>
      </div>
      <div style={{ position: 'absolute', left: 56, right: 56, bottom: 30, display: 'flex', gap: 12 }}>
        {timeline.map((t) => {
          const p = interpolate(f, [t.start, t.end], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
          const on = f >= t.start && f < t.end
          return (
            <div key={t.i} style={{ flex: t.end - t.start, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontFamily: mono, fontSize: 16, letterSpacing: '0.1em', textTransform: 'uppercase', color: on ? c.lime : c.dim }}>{t.ch.title}</div>
              <div style={{ height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                <div style={{ width: `${p * 100}%`, height: '100%', background: c.lime, boxShadow: on ? '0 0 12px rgba(200,255,0,0.8)' : undefined }} />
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
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 34, opacity: 1 - out, filter: `blur(${out * 12}px)` }}>
      <Logo size={140} draw={interpolate(f, [0, 30], [0, 1], { extrapolateRight: 'clamp' })} glow={30} />
      <div style={{ fontFamily: sans, fontWeight: 800, fontSize: 120, letterSpacing: '-0.05em', opacity: fade(f, 8, 22) }}>
        <Glint a={18} b={64}>Pubkeychain</Glint>
      </div>
      <Kicker at={24}>A walkthrough</Kicker>
    </AbsoluteFill>
  )
}

const End: React.FC = () => {
  const f = useCurrentFrame()
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 30 }}>
      <Logo size={120} glow={30} draw={interpolate(f, [0, 30], [0, 1], { extrapolateRight: 'clamp' })} />
      <Words text="Pubky meets KeePass." size={84} align="center" accent={{ Pubky: c.lime, KeePass: c.lime }} at={6} stagger={4} />
      <div style={{ fontFamily: mono, fontSize: 32, color: c.muted, opacity: fade(f, 24, 40) }}>github.com/ovitrif/pubkeychain</div>
    </AbsoluteFill>
  )
}

export const Walkthrough: React.FC = () => (
  <AbsoluteFill style={{ background: c.bg }}>
    <Backdrop glow={0.8} grid={0.6} />
    <Sequence durationInFrames={INTRO}>
      <Intro />
    </Sequence>
    {timeline.map((t) => (
      <React.Fragment key={t.i}>
        <Sequence from={t.start} durationInFrames={CARD}>
          <ChapterCard n={t.i} title={t.ch.title} />
        </Sequence>
        {t.shots.map((s) => (
          <Sequence key={s.at} from={s.at} durationInFrames={s.dur}>
            <ShotView shot={s.shot} dur={s.dur} />
          </Sequence>
        ))}
      </React.Fragment>
    ))}
    <Sequence from={WALK_FRAMES - OUTRO}>
      <End />
    </Sequence>
    <Chrome />
  </AbsoluteFill>
)
