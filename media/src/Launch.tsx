import React from 'react'
import { AbsoluteFill, Sequence, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion'
import { AppWindow, Backdrop, Chip, Clip, Glint, Key, Kicker, Logo, Scramble, Words, ease, fade } from './kit'
import { type Cue, type Hit, Music, Sfx, Voice, checkCues } from './sound'
import { c, mono, sans } from './theme'
import timing from './timing.json'

const Center: React.FC<{ children: React.ReactNode; style?: React.CSSProperties }> = ({ children, style }) => (
  <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'column', ...style }}>{children}</AbsoluteFill>
)

const Need: React.FC = () => (
  <Center>
    <Words text="Your agents need secrets." size={128} align="center" accent={{ secrets: c.lime }} stagger={5} at={6} out={78} />
  </Center>
)

const SECRETS = ['OPENAI_API_KEY', 'GH_TOKEN', 'ssh prod', 'AWS · 2FA', 'STRIPE_SECRET', 'id_ed25519', 'DATABASE_URL', 'Kraken · 2FA']

const Flurry: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  return (
    <AbsoluteFill>
      <Center style={{ top: -330 }}>
        <Words text="Keys. Tokens. Codes." size={64} weight={600} color={c.muted} align="center" at={2} out={78} />
      </Center>
      {SECRETS.map((s, i) => {
        const col = i % 4
        const row = Math.floor(i / 4)
        const p = spring({ frame: f - 6 - i * 4, fps, config: { damping: 18, mass: 0.7 } })
        const leave = fade(f, 74 + i, 88 + i)
        const x = (col - 1.5) * 420 + (row ? 120 : -120)
        const y = (row - 0.5) * 150 + 40
        return (
          <div
            key={s}
            style={{
              position: 'absolute',
              left: 960 + x,
              top: 540 + y,
              transform: `translate(-50%, -50%) scale(${0.4 + p * 0.6 - leave * 0.2}) rotate(${(1 - p) * (i % 2 ? 8 : -8)}deg)`,
              opacity: Math.min(1, p) * (1 - leave),
              filter: `blur(${(1 - Math.min(1, p)) * 10 + leave * 8}px)`,
            }}
          >
            <Chip hot={i === 1}>
              <Scramble text={s} at={6 + i * 4} dur={16} seed={s} />
            </Chip>
          </div>
        )
      })}
    </AbsoluteFill>
  )
}

const Never: React.FC = () => {
  const f = useCurrentFrame()
  const bar = interpolate(f, [58, 76], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease })
  const swapped = f > 70
  const out = fade(f, 104, 116)
  return (
    <Center style={{ gap: 70, opacity: 1 - out, filter: `blur(${out * 10}px)` }}>
      <Words text="They should never see them." size={112} align="center" accent={{ never: c.lime }} stagger={4} at={2} />
      <div
        style={{
          fontFamily: mono,
          fontSize: 40,
          padding: '28px 40px',
          borderRadius: 18,
          background: 'rgba(16,18,16,0.85)',
          border: `1px solid ${c.line}`,
          boxShadow: '0 30px 80px rgba(0,0,0,0.5)',
          opacity: fade(f, 20, 34),
          transform: `translateY(${(1 - fade(f, 20, 34)) * 30}px)`,
          display: 'flex',
          gap: 22,
          minWidth: 1040,
        }}
      >
        <span style={{ color: c.dim }}>$</span>
        <span style={{ color: c.muted }}>pkc run -- curl api.github.com</span>
      </div>
      <div style={{ position: 'relative', fontFamily: mono, fontSize: 40, height: 50, opacity: fade(f, 30, 40) }}>
        <span style={{ color: swapped ? c.lime : c.text }}>
          {swapped ? 'Authorization: token [redacted by pkc]' : <Scramble text="Authorization: token ghp_7Hq2kV9xLm0Rt" at={32} dur={22} seed="gh" />}
        </span>
        <div
          style={{
            position: 'absolute',
            left: -16,
            top: -8,
            bottom: -8,
            width: `calc(${bar * 100}% + 32px)`,
            background: c.lime,
            borderRadius: 8,
            opacity: bar < 1 ? 1 : fade(f, 76, 86, 1, 0),
            boxShadow: '0 0 40px rgba(200,255,0,0.6)',
          }}
        />
      </div>
    </Center>
  )
}

const FLASHES: { src: string; from: number; keys: Key[] }[] = [
  { src: '05-entry', from: 9, keys: [[9, 2.6, 0.62, 0.17]] },
  { src: '03-icons', from: 25, keys: [[25, 2.4, 0.24, 0.35]] },
  { src: '01-ring', from: 9, keys: [[9, 1.5, 0.5, 0.55]] },
]

const Tease: React.FC = () => {
  const f = useCurrentFrame()
  const len = 17
  const i = Math.min(FLASHES.length - 1, Math.floor(f / len))
  const local = f - i * len
  const flash = interpolate(local, [0, 3], [0.7, 0], { extrapolateRight: 'clamp' })
  const push = interpolate(local, [0, len], [1.08, 1], { extrapolateRight: 'clamp' })
  const x = FLASHES[i]
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ transform: `scale(${push}) rotate(${(i - 1) * 2}deg)`, filter: `blur(${interpolate(local, [0, 5], [8, 0], { extrapolateRight: 'clamp' })}px) saturate(1.2)` }}>
        <Sequence from={i * len} layout="none">
          <Clip src={x.src} from={x.from} keys={x.keys} width={1920} height={1200} />
        </Sequence>
      </AbsoluteFill>
      <AbsoluteFill style={{ background: 'radial-gradient(70% 70% at 50% 50%, transparent 30%, rgba(7,8,10,0.95))' }} />
      <AbsoluteFill style={{ background: c.lime, opacity: flash, mixBlendMode: 'screen' }} />
    </AbsoluteFill>
  )
}

const Punchline: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const inL = spring({ frame: f - 2, fps, config: { damping: 16, mass: 0.9 } })
  const inR = spring({ frame: f - 8, fps, config: { damping: 16, mass: 0.9 } })
  const meets = fade(f, 16, 30)
  const lift = fade(f, 74, 100)
  const brand = spring({ frame: f - 84, fps, config: { damping: 200 } })
  const shock = interpolate(f, [12, 16, 40], [0, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ background: `radial-gradient(40% 40% at 50% 50%, rgba(200,255,0,${0.25 * shock}), transparent 70%)` }} />
      <Center style={{ transform: `translateY(${lift * -250}px) scale(${1 - lift * 0.55})`, opacity: 1 - lift * 0.35 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 48, fontFamily: sans, fontWeight: 800, fontSize: 168, letterSpacing: '-0.05em' }}>
          <span style={{ color: c.text, transform: `translateX(${(1 - inL) * -900}px)`, filter: `blur(${(1 - inL) * 20}px)` }}>Pubky</span>
          <span style={{ fontFamily: mono, fontWeight: 500, fontSize: 64, letterSpacing: 0, color: c.lime, opacity: meets, transform: `scale(${0.6 + meets * 0.4})` }}>meets</span>
          <span style={{ color: c.text, transform: `translateX(${(1 - inR) * 900}px)`, filter: `blur(${(1 - inR) * 20}px)` }}>KeePass</span>
        </div>
      </Center>
      <Center style={{ gap: 40, top: 90, opacity: brand, transform: `translateY(${(1 - brand) * 60}px)` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 40 }}>
          <Logo size={150} draw={interpolate(f, [84, 120], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })} glow={24} />
          <div style={{ fontFamily: sans, fontWeight: 800, fontSize: 150, letterSpacing: '-0.05em' }}>
            <Glint a={104} b={150}>Pubkeychain</Glint>
          </div>
        </div>
        <Words text="Your KeePass vault, synced over Pubky, safe for agents." size={44} weight={500} color={c.muted} align="center" at={112} stagger={2} tracking={-0.01} />
      </Center>
    </AbsoluteFill>
  )
}

type Beat = {
  n: string
  kicker: string
  title: string
  body: string
  src: string
  from: number
  rate: number
  keys?: Key[]
  size?: [number, number]
}

const BEATS: Beat[] = [
  { n: '01', kicker: 'KeePass inside', title: 'Bring your .kdbx', body: 'The standard KeePass format. Open the same file in KeePassXC any day.', src: '02-import', from: 11.2, rate: 1.6, size: [680, 800] },
  { n: '02', kicker: 'Pubky sync', title: 'Synced to your homeserver', body: 'Sign in with Pubky Ring. The vault is encrypted before it leaves.', src: '01-ring', from: 6, rate: 1.3, size: [680, 800] },
  { n: '03', kicker: 'Agent-safe', title: 'Agents use secrets, never see them', body: 'pkc run injects them and redacts the output. Every use lands in the log.', src: '07-agents', from: 2, rate: 1.4, keys: [[2, 1.2, 0.4, 0.3], [6.5, 1.75, 0.45, 0.62]] },
  { n: '04', kicker: 'One-time codes', title: '2FA from a screenshot', body: 'Drop a rough QR grab. It finds the code and fills the entry.', src: '06-new-entry', from: 1.5, rate: 1.25, keys: [[1.5, 1.3, 0.6, 0.3], [5, 1.45, 0.6, 0.26]] },
  { n: '05', kicker: 'Icons', title: 'Every entry gets its icon', body: 'Fetched from the website, or picked from a gallery.', src: '03-icons', from: 24.05, rate: 0.8, keys: [[24.05, 2, 0.3, 0.3], [26.4, 1.7, 0.3, 0.45]] },
  { n: '06', kicker: 'Keyboard-first', title: 'Search. Arrow. Copy.', body: 'A mini mode that fits beside anything, driven from the keyboard.', src: '08-mini', from: 0.6, rate: 1.35, size: [420, 780] },
  { n: '07', kicker: 'Menu bar', title: 'A generator in your menu bar', body: 'Strong passwords, one click away, without opening the vault.', src: '09-generator', from: 0.6, rate: 1.7, size: [380, 250] },
]

export const BEAT = 96

const Feature: React.FC<{ beat: Beat; flip: boolean }> = ({ beat, flip }) => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const enter = spring({ frame: f, fps, config: { damping: 22, mass: 0.9 } })
  const leave = fade(f, BEAT - 12, BEAT)
  const [sw, sh] = beat.size ?? [1280, 820]
  const portrait = sh > sw
  const tall = portrait ? 780 : 0
  const w = portrait ? (tall * sw) / sh : sh < 300 ? 860 : 1040
  const h = (w * sh) / sw
  const dir = flip ? -1 : 1
  const rotY = (-15 + enter * 5 + f * 0.05) * dir
  const sweep = interpolate(f, [8, 40], [-30, 130], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
  const winX = flip ? 80 + (1040 - w) / 2 : 1920 - 80 - 1040 + (1040 - w) / 2
  return (
    <AbsoluteFill style={{ opacity: 1 - leave, filter: `blur(${leave * 12}px)` }}>
      <div
        style={{
          position: 'absolute',
          left: flip ? 1920 - 130 - 600 : 130,
          top: 0,
          bottom: 0,
          width: 600,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 30,
          transform: `translateX(${leave * -40 * dir}px)`,
        }}
      >
        <div style={{ fontFamily: mono, fontSize: 120, fontWeight: 600, color: 'transparent', WebkitTextStroke: `1.5px rgba(200,255,0,0.35)`, lineHeight: 1, opacity: fade(f, 0, 14) }}>{beat.n}</div>
        <Kicker at={4}>{beat.kicker}</Kicker>
        <Words text={beat.title} size={76} at={8} stagger={3} />
        <Words text={beat.body} size={32} weight={400} color={c.muted} at={20} stagger={1} tracking={-0.005} />
      </div>
      <div style={{ position: 'absolute', left: winX, top: 540 - h / 2 - 15, perspective: 2200 }}>
        <div
          style={{
            transform: `translateX(${(1 - enter) * 260 * dir}px) rotateY(${rotY}deg) rotateX(${4 - enter * 2}deg) scale(${0.92 + enter * 0.08})`,
            transformStyle: 'preserve-3d',
            transformOrigin: flip ? 'left center' : 'right center',
            opacity: Math.min(1, enter * 1.4),
          }}
        >
          <AppWindow width={w} height={h} radius={(17 * w) / sw}>
            <Clip src={beat.src} from={beat.from} rate={beat.rate} keys={beat.keys} width={w} height={h} source={[sw, sh]} />
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background: `linear-gradient(105deg, transparent ${sweep - 12}%, rgba(255,255,255,0.16) ${sweep}%, transparent ${sweep + 12}%)`,
                pointerEvents: 'none',
              }}
            />
          </AppWindow>
        </div>
      </div>
    </AbsoluteFill>
  )
}

const Outro: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const s = spring({ frame: f, fps, config: { damping: 200 } })
  return (
    <Center style={{ gap: 44 }}>
      <div style={{ transform: `scale(${0.8 + s * 0.2})`, opacity: s }}>
        <Logo size={180} draw={interpolate(f, [0, 36], [0, 1], { extrapolateRight: 'clamp' })} glow={40} />
      </div>
      <div style={{ fontFamily: sans, fontWeight: 800, fontSize: 128, letterSpacing: '-0.05em', opacity: s }}>
        <Glint a={20} b={70}>Pubkeychain</Glint>
      </div>
      <Words text="Pubky meets KeePass." size={52} weight={600} color={c.lime} align="center" at={22} stagger={4} />
      <div style={{ opacity: fade(f, 40, 56), transform: `translateY(${(1 - fade(f, 40, 56)) * 20}px)`, display: 'flex', gap: 20, marginTop: 20 }}>
        <Chip hot>github.com/ovitrif/pubkeychain</Chip>
      </div>
      <div style={{ opacity: fade(f, 52, 68), fontFamily: mono, fontSize: 26, color: c.dim, letterSpacing: '0.12em', textTransform: 'uppercase' }}>
        Desktop app · CLI for agents · optional MCP
      </div>
    </Center>
  )
}

const { need, flurry, never, tease, punch, outro: OUTRO } = timing.launch
const SCENES = { need, flurry, never, tease, punch }
const AT = { flurry: need, never: need + flurry, tease: need + flurry + never, punch: need + flurry + never + tease }
const FEATURES_AT = AT.punch + punch
const OUTRO_AT = FEATURES_AT + BEATS.length * BEAT
export const LAUNCH_FRAMES = OUTRO_AT + OUTRO

const CUES: Cue[] = checkCues(
  [
    { id: 'launch-need', at: 8 },
    { id: 'launch-flurry', at: AT.flurry + 4 },
    { id: 'launch-never', at: AT.never + 6 },
    { id: 'launch-meets', at: AT.punch + 6 },
    { id: 'launch-brand', at: AT.punch + 82 },
    ...BEATS.map((b, i) => ({ id: `launch-${b.n}`, at: FEATURES_AT + i * BEAT + 8 })),
    { id: 'launch-outro', at: OUTRO_AT + 12 },
  ],
  LAUNCH_FRAMES,
)

const HITS: Hit[] = [
  ...SECRETS.map((_, i) => ({ name: 'tick' as const, at: AT.flurry + 6 + i * 4, volume: 0.22 })),
  { name: 'whoosh', at: AT.never + 54, volume: 0.35 },
  { name: 'tick', at: AT.never + 70, volume: 0.4 },
  ...FLASHES.map((_, i) => ({ name: 'hit' as const, at: AT.tease + i * 17, volume: 0.55 })),
  { name: 'impact', at: AT.punch + 12, volume: 0.8 },
  { name: 'shimmer', at: AT.punch + 104, volume: 0.45 },
  ...BEATS.map((_, i) => ({ name: 'whoosh' as const, at: FEATURES_AT + i * BEAT - 6, volume: 0.45 })),
  { name: 'shimmer', at: OUTRO_AT + 20, volume: 0.45 },
]

export const Launch: React.FC = () => {
  let at = 0
  const seq = (dur: number, node: React.ReactNode) => {
    const el = (
      <Sequence key={at} from={at} durationInFrames={dur}>
        {node}
      </Sequence>
    )
    at += dur
    return el
  }
  return (
    <AbsoluteFill style={{ background: c.bg }}>
      <Backdrop />
      {seq(SCENES.need, <Need />)}
      {seq(SCENES.flurry, <Flurry />)}
      {seq(SCENES.never, <Never />)}
      {seq(SCENES.tease, <Tease />)}
      {seq(SCENES.punch, <Punchline />)}
      {BEATS.map((b, i) => seq(BEAT, <Feature beat={b} flip={i % 2 === 1} />))}
      {seq(OUTRO, <Outro />)}
      <Music src="audio/launch-music.wav" cues={CUES} base={0.75} under={0.32} total={LAUNCH_FRAMES} fadeOut={20} />
      <Sfx hits={HITS} />
      <Voice cues={CUES} />
    </AbsoluteFill>
  )
}
