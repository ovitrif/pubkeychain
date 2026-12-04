import React from 'react'
import { AbsoluteFill, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion'
import { AppWindow, Backdrop, Chip, Clip, Glint, type Key, Kicker, Logo, MacMenuBar, Scramble, Words, ease, fade } from './kit'
import { type Cue, type Hit, Music, Sfx, Voice, checkCues } from './sound'
import { c, mono, sans } from './theme'
import timing from './timing.json'

const { need, flurry, never, tease, punch, beat: BEAT, outro: OUTRO } = timing.launch
const AT = {
  need: 0,
  flurry: need,
  never: need + flurry,
  tease: need + flurry + never,
  punch: need + flurry + never + tease,
}
const FEATURES_AT = AT.punch + punch

const QR_SIZE = 29
const QR_PATH =
  'M0,0h7v1h-7zM9,0h1v1h-1zM11,0h1v1h-1zM13,0h4v1h-4zM19,0h1v1h-1zM22,0h7v1h-7zM0,1h1v1h-1zM6,1h1v1h-1zM8,1h3v1h-3zM12,1h1v1h-1zM14,1h2v1h-2zM17,1h1v1h-1zM19,1h1v1h-1zM22,1h1v1h-1zM28,1h1v1h-1zM0,2h1v1h-1zM2,2h3v1h-3zM6,2h1v1h-1zM9,2h2v1h-2zM15,2h1v1h-1zM18,2h1v1h-1zM20,2h1v1h-1zM22,2h1v1h-1zM24,2h3v1h-3zM28,2h1v1h-1zM0,3h1v1h-1zM2,3h3v1h-3zM6,3h1v1h-1zM13,3h1v1h-1zM18,3h3v1h-3zM22,3h1v1h-1zM24,3h3v1h-3zM28,3h1v1h-1zM0,4h1v1h-1zM2,4h3v1h-3zM6,4h1v1h-1zM8,4h2v1h-2zM13,4h3v1h-3zM19,4h1v1h-1zM22,4h1v1h-1zM24,4h3v1h-3zM28,4h1v1h-1zM0,5h1v1h-1zM6,5h1v1h-1zM9,5h4v1h-4zM14,5h3v1h-3zM19,5h2v1h-2zM22,5h1v1h-1zM28,5h1v1h-1zM0,6h7v1h-7zM8,6h1v1h-1zM10,6h1v1h-1zM12,6h1v1h-1zM14,6h1v1h-1zM16,6h1v1h-1zM18,6h1v1h-1zM20,6h1v1h-1zM22,6h7v1h-7zM10,7h1v1h-1zM15,7h1v1h-1zM17,7h3v1h-3zM0,8h1v1h-1zM2,8h1v1h-1zM4,8h1v1h-1zM6,8h1v1h-1zM9,8h1v1h-1zM15,8h4v1h-4zM20,8h1v1h-1zM24,8h1v1h-1zM27,8h1v1h-1zM0,9h1v1h-1zM2,9h3v1h-3zM7,9h2v1h-2zM10,9h4v1h-4zM16,9h1v1h-1zM20,9h1v1h-1zM22,9h1v1h-1zM25,9h1v1h-1zM28,9h1v1h-1zM0,10h2v1h-2zM3,10h2v1h-2zM6,10h1v1h-1zM9,10h3v1h-3zM14,10h1v1h-1zM17,10h1v1h-1zM22,10h1v1h-1zM24,10h1v1h-1zM26,10h3v1h-3zM0,11h1v1h-1zM4,11h1v1h-1zM8,11h1v1h-1zM11,11h5v1h-5zM17,11h2v1h-2zM20,11h3v1h-3zM27,11h1v1h-1zM0,12h1v1h-1zM2,12h1v1h-1zM6,12h2v1h-2zM9,12h2v1h-2zM12,12h1v1h-1zM14,12h1v1h-1zM16,12h2v1h-2zM19,12h5v1h-5zM25,12h1v1h-1zM27,12h2v1h-2zM0,13h2v1h-2zM3,13h1v1h-1zM7,13h1v1h-1zM14,13h1v1h-1zM16,13h3v1h-3zM21,13h2v1h-2zM25,13h1v1h-1zM28,13h1v1h-1zM5,14h2v1h-2zM8,14h1v1h-1zM13,14h1v1h-1zM16,14h1v1h-1zM18,14h1v1h-1zM23,14h3v1h-3zM27,14h2v1h-2zM0,15h3v1h-3zM5,15h1v1h-1zM7,15h1v1h-1zM15,15h1v1h-1zM17,15h1v1h-1zM19,15h2v1h-2zM23,15h3v1h-3zM27,15h1v1h-1zM2,16h3v1h-3zM6,16h1v1h-1zM8,16h5v1h-5zM15,16h3v1h-3zM19,16h4v1h-4zM25,16h1v1h-1zM27,16h2v1h-2zM1,17h1v1h-1zM3,17h3v1h-3zM7,17h3v1h-3zM13,17h1v1h-1zM16,17h3v1h-3zM20,17h3v1h-3zM25,17h2v1h-2zM28,17h1v1h-1zM0,18h1v1h-1zM2,18h1v1h-1zM6,18h1v1h-1zM9,18h1v1h-1zM11,18h2v1h-2zM14,18h1v1h-1zM21,18h2v1h-2zM27,18h2v1h-2zM1,19h5v1h-5zM7,19h1v1h-1zM9,19h1v1h-1zM11,19h1v1h-1zM13,19h2v1h-2zM17,19h2v1h-2zM20,19h3v1h-3zM25,19h1v1h-1zM27,19h1v1h-1zM0,20h1v1h-1zM6,20h1v1h-1zM8,20h1v1h-1zM10,20h1v1h-1zM12,20h1v1h-1zM14,20h1v1h-1zM16,20h2v1h-2zM19,20h6v1h-6zM8,21h1v1h-1zM10,21h3v1h-3zM14,21h1v1h-1zM16,21h2v1h-2zM19,21h2v1h-2zM24,21h1v1h-1zM26,21h3v1h-3zM0,22h7v1h-7zM9,22h5v1h-5zM17,22h4v1h-4zM22,22h1v1h-1zM24,22h2v1h-2zM27,22h2v1h-2zM0,23h1v1h-1zM6,23h1v1h-1zM9,23h1v1h-1zM12,23h1v1h-1zM15,23h1v1h-1zM17,23h1v1h-1zM20,23h1v1h-1zM24,23h2v1h-2zM0,24h1v1h-1zM2,24h3v1h-3zM6,24h1v1h-1zM8,24h1v1h-1zM10,24h1v1h-1zM15,24h1v1h-1zM17,24h1v1h-1zM20,24h5v1h-5zM27,24h2v1h-2zM0,25h1v1h-1zM2,25h3v1h-3zM6,25h1v1h-1zM9,25h1v1h-1zM11,25h1v1h-1zM13,25h1v1h-1zM16,25h1v1h-1zM20,25h2v1h-2zM24,25h1v1h-1zM26,25h3v1h-3zM0,26h1v1h-1zM2,26h3v1h-3zM6,26h1v1h-1zM8,26h1v1h-1zM11,26h2v1h-2zM14,26h1v1h-1zM17,26h2v1h-2zM20,26h1v1h-1zM23,26h3v1h-3zM28,26h1v1h-1zM0,27h1v1h-1zM6,27h1v1h-1zM11,27h2v1h-2zM15,27h6v1h-6zM22,27h1v1h-1zM24,27h1v1h-1zM27,27h1v1h-1zM0,28h7v1h-7zM8,28h2v1h-2zM16,28h2v1h-2zM19,28h2v1h-2zM23,28h1v1h-1zM27,28h2v1h-2z'

const Center: React.FC<{ children: React.ReactNode; style?: React.CSSProperties }> = ({ children, style }) => (
  <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'column', ...style }}>{children}</AbsoluteFill>
)

/** Clean solid sans beat numeral (1, 2, 3...) — no outline stroke, no slashed zero. */
const BeatNum: React.FC<{ n: string; at?: number }> = ({ n, at = 0 }) => {
  const f = useCurrentFrame()
  return (
    <div
      style={{
        fontFamily: sans,
        fontSize: 82,
        fontWeight: 800,
        letterSpacing: '-0.04em',
        lineHeight: 1,
        color: 'rgba(0,255,170,0.48)',
        fontVariantNumeric: 'tabular-nums',
        opacity: fade(f, at, at + 12),
      }}
    >
      {n}
    </div>
  )
}

/** Scene 1: Kinetic hook. */
const Need: React.FC = () => (
  <Center>
    <Words text="Your agents need secrets." size={124} align="center" accent={{ secrets: c.lime }} stagger={4} at={4} out={need - 14} />
  </Center>
)

const SECRETS = ['OPENAI_API_KEY', 'GH_TOKEN', 'ssh m5a', 'AWS 2FA', 'STRIPE_SECRET', 'id_ed25519', 'DATABASE_URL', 'Kraken 2FA']

/** Scene 2: Scrambled credential flurry — crisp 1px chips, zero middots or muddy shadows. */
const Flurry: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  return (
    <AbsoluteFill>
      <Center style={{ top: -320 }}>
        <Words text="API keys. Tokens. Two-factor codes." size={58} weight={600} color={c.muted} align="center" at={2} stagger={3} out={flurry - 14} />
      </Center>
      {SECRETS.map((s, i) => {
        const col = i % 4
        const row = Math.floor(i / 4)
        const p = spring({ frame: f - 5 - i * 3, fps, config: { damping: 18, mass: 0.7 } })
        const leave = fade(f, flurry - 16 + i, flurry - 4 + i)
        const x = (col - 1.5) * 420 + (row ? 110 : -110)
        const y = (row - 0.5) * 150 + 40
        return (
          <div
            key={s}
            style={{
              position: 'absolute',
              left: 960 + x,
              top: 540 + y,
              transform: `translate(-50%, -50%) scale(${0.45 + p * 0.55 - leave * 0.18}) rotate(${(1 - p) * (i % 2 ? 7 : -7)}deg)`,
              opacity: Math.min(1, p) * (1 - leave),
            }}
          >
            <Chip hot={i === 1}>
              <Scramble text={s} at={5 + i * 3} dur={14} seed={s} />
            </Chip>
          </div>
        )
      })}
    </AbsoluteFill>
  )
}

/** Scene 3: Redaction wipe — connected flow from the credential flurry. */
const Never: React.FC = () => {
  const f = useCurrentFrame()
  const bar = interpolate(f, [54, 72], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease })
  const swapped = f > 66
  const out = fade(f, never - 14, never)
  return (
    <Center style={{ gap: 60, opacity: 1 - out, transform: `translateY(${out * -14}px)` }}>
      <Words text="But they should never see them." size={102} align="center" accent={{ never: c.lime }} stagger={4} at={2} />
      <div
        style={{
          fontFamily: mono,
          fontSize: 38,
          padding: '26px 38px',
          borderRadius: 16,
          background: '#111310',
          border: '1px solid rgba(255,255,255,0.14)',
          opacity: fade(f, 18, 30),
          transform: `translateY(${(1 - fade(f, 18, 30)) * 24}px)`,
          display: 'flex',
          gap: 20,
          minWidth: 1020,
        }}
      >
        <span style={{ color: c.lime }}>$</span>
        <span style={{ color: c.text }}>pkc run -- curl api.github.com</span>
      </div>
      <div style={{ position: 'relative', fontFamily: mono, fontSize: 38, height: 48, opacity: fade(f, 28, 38) }}>
        <span style={{ color: swapped ? c.lime : '#fca5a5', fontWeight: swapped ? 600 : 400 }}>
          {swapped ? 'Authorization: token [redacted by pkc]' : <Scramble text="Authorization: token ghp_7Hq2kV9xLm0Rt" at={30} dur={22} seed="gh" />}
        </span>
        <div
          style={{
            position: 'absolute',
            left: -14,
            top: -6,
            bottom: -6,
            width: `calc(${bar * 100}% + 28px)`,
            background: c.lime,
            borderRadius: 8,
            opacity: bar < 1 ? 1 : fade(f, 72, 82, 1, 0),
          }}
        />
      </div>
    </Center>
  )
}

const FLASHES: { src: string; from: number; size?: [number, number] }[] = [
  { src: '01-ring', from: 6.4, size: [680, 800] },
  { src: '07-agents', from: 5.0 },
  { src: '05-entry', from: 7.2 },
]

/** Scene 4: 3 rapid percussion-synced full-window app flashes (1.0x uncropped, zero sliced edges). */
const Tease: React.FC = () => {
  const f = useCurrentFrame()
  const len = 17
  const i = Math.min(FLASHES.length - 1, Math.floor(f / len))
  const local = f - i * len
  const flash = interpolate(local, [0, 4], [0.45, 0], { extrapolateRight: 'clamp' })
  const push = interpolate(local, [0, len], [1.03, 1], { extrapolateRight: 'clamp' })
  const x = FLASHES[i]
  const [sw, sh] = x.size ?? [1280, 820]
  const h = sh > sw ? 780 : 740
  const w = Math.round((h * sw) / sh)
  return (
    <Center>
      <div style={{ transform: `scale(${push})` }}>
        <AppWindow width={w} height={h} radius={(17 * w) / sw}>
          <Clip src={x.src} from={x.from} width={w} height={h} source={[sw, sh]} />
        </AppWindow>
      </div>
      <AbsoluteFill style={{ background: c.lime, opacity: flash * 0.22, pointerEvents: 'none' }} />
    </Center>
  )
}

/** Scene 5: Cohesive "KeePass meets Pubky" lockup (Inter sans throughout, Pubky in lime) -> Pubkeychain. */
const Punchline: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const inL = spring({ frame: f - 4, fps, config: { damping: 18, mass: 0.7 } })
  const inR = spring({ frame: f - 10, fps, config: { damping: 18, mass: 0.7 } })
  const meets = spring({ frame: f - 16, fps, config: { damping: 20, mass: 0.6 } })
  const lift = interpolate(f, [62, 82], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease })
  const brand = spring({ frame: f - 74, fps, config: { damping: 22, mass: 0.8 } })
  const out = fade(f, punch - 14, punch)

  return (
    <AbsoluteFill style={{ opacity: 1 - out }}>
      <Center
        style={{
          transform: `translateY(${lift * -158}px) scale(${1 - lift * 0.36})`,
          opacity: 1 - lift * 0.12,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'baseline',
            gap: 28,
            fontFamily: sans,
            fontSize: 118,
            letterSpacing: '-0.045em',
            lineHeight: 1,
          }}
        >
          <span style={{ fontWeight: 800, color: c.text, transform: `translateX(${(1 - inL) * -760}px)` }}>KeePass</span>
          <span
            style={{
              fontFamily: sans,
              fontWeight: 500,
              fontSize: 96,
              letterSpacing: '-0.03em',
              color: c.muted,
              opacity: meets,
              transform: `translateY(${(1 - meets) * 14}px)`,
            }}
          >
            meets
          </span>
          <span style={{ fontWeight: 800, color: c.pubky, transform: `translateX(${(1 - inR) * 760}px)` }}>Pubky</span>
        </div>
      </Center>

      <Center style={{ gap: 32, top: 100, opacity: brand, transform: `translateY(${(1 - brand) * 48}px)` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 36 }}>
          <Logo size={136} draw={interpolate(f, [74, 110], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })} />
          <div style={{ fontFamily: sans, fontWeight: 800, fontSize: 138, letterSpacing: '-0.05em', lineHeight: 1 }}>
            <Glint a={96} b={144}>Pubkeychain</Glint>
          </div>
        </div>
        <Words
          text="Synced over Pubky. Built for AI."
          size={42}
          weight={500}
          color={c.muted}
          align="center"
          at={102}
          stagger={2}
          tracking={-0.015}
        />
      </Center>
    </AbsoluteFill>
  )
}

type Beat = {
  id: string
  n: string
  kicker: string
  title: string
  accent?: Record<string, string>
  body: string
  src: string
  from: number
  rate: number
  keys?: Key[]
  size?: [number, number]
}

const BEATS: Beat[] = [
  {
    id: '01',
    n: '1',
    kicker: 'Own your backup',
    title: 'Synced over Pubky',
    accent: { Pubky: c.lime },
    body: 'Encrypted end-to-end on your Pubky homeserver, signed in with Pubky Ring. No cloud lock-in.',
    src: '01-ring',
    from: 5.5,
    rate: 1.15,
    size: [680, 800],
  },
  {
    id: '02',
    n: '2',
    kicker: 'Built for AI',
    title: 'Use keys, never expose them',
    accent: { never: c.lime },
    body: 'CLI and MCP inject secrets inside the daemon, redact output, and write every call to the activity log.',
    src: '07-agents',
    from: 0.1,
    rate: 0.9,
  },
  {
    id: '03',
    n: '3',
    kicker: 'Open KeePass format',
    title: 'Bring your own KeePass vault',
    accent: { KeePass: c.lime },
    body: 'Standard KDBX 4 encrypted with Argon2id. Open the same file in any KeePass client, or stay offline anytime.',
    src: '02-import',
    from: 3.8,
    rate: 1.2,
    size: [680, 800],
  },
  {
    id: '04',
    n: '4',
    kicker: 'Live 2FA and icons',
    title: '2FA from any screenshot',
    accent: { '2FA': c.lime },
    body: 'Scan your screen to automatically grab 2FA codes. Website icons travel inside your encrypted vault.',
    src: '06-new-entry',
    from: 1.0,
    rate: 1.25,
  },
]

/** Product beat: bold editorial left/right + crisp true-proportion macOS window. */
const Feature: React.FC<{ beat: Beat; flip: boolean }> = ({ beat, flip }) => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const enter = spring({ frame: f, fps, config: { damping: 24, mass: 0.9 } })
  const leave = fade(f, BEAT - 12, BEAT)
  const [sw, sh] = beat.size ?? [1280, 820]
  const portrait = sh > sw
  const h = portrait ? 760 : 666
  const w = Math.round((h * sw) / sh)
  const dir = flip ? -1 : 1
  const textX = flip ? 1920 - 110 - 620 : 110
  const stageLeft = flip ? 90 : 1920 - 90 - 1040
  const winX = stageLeft + Math.round((1040 - w) / 2)

  return (
    <AbsoluteFill style={{ opacity: 1 - leave }}>
      <div
        style={{
          position: 'absolute',
          left: textX,
          top: 0,
          bottom: 0,
          width: 620,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 24,
          transform: `translateX(${leave * -28 * dir}px)`,
        }}
      >
        <BeatNum n={beat.n} />
        <Kicker at={4}>{beat.kicker}</Kicker>
        <Words text={beat.title} size={66} accent={beat.accent} at={6} stagger={2} tracking={-0.035} />
        <div
          style={{
            fontFamily: sans,
            fontSize: 27,
            lineHeight: 1.5,
            color: c.muted,
            opacity: fade(f, 16, 28),
            transform: `translateY(${(1 - fade(f, 16, 28)) * 10}px)`,
          }}
        >
          {beat.body}
        </div>
      </div>

      <div
        style={{
          position: 'absolute',
          left: winX,
          top: Math.round((1080 - h) / 2),
          transform: `translateX(${(1 - enter) * 80 * dir}px) scale(${0.97 + enter * 0.03})`,
          opacity: Math.min(1, enter * 1.4),
        }}
      >
        <AppWindow width={w} height={h} radius={(17 * w) / sw}>
          <Clip src={beat.src} from={beat.from} rate={beat.rate} keys={beat.keys} width={w} height={h} source={[sw, sh]} />
        </AppWindow>
      </div>
    </AbsoluteFill>
  )
}

/** Beat 5: Authentic macOS menu bar with Mini mode (420x780) + Generator (380x250) at TRUE 1:1 native scale. */
const MenuBarBeat: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const miniIn = spring({ frame: f - 2, fps, config: { damping: 24, mass: 0.9 } })
  const genIn = spring({ frame: f - 12, fps, config: { damping: 24, mass: 0.9 } })
  const leave = fade(f, BEAT - 12, BEAT)

  return (
    <AbsoluteFill style={{ opacity: 1 - leave }}>
      <MacMenuBar />
      <div
        style={{
          position: 'absolute',
          left: 110,
          top: 34,
          bottom: 0,
          width: 600,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 24,
        }}
      >
        <BeatNum n="5" />
        <Kicker at={4}>Menu bar</Kicker>
        <Words text="Ready in your menu bar" size={66} accent={{ bar: c.lime }} at={6} stagger={2} tracking={-0.035} />
        <div style={{ fontFamily: sans, fontSize: 27, lineHeight: 1.5, color: c.muted, opacity: fade(f, 16, 28) }}>
          Mini mode for quick lookups and a standalone password generator at true native macOS size — even while locked.
        </div>
      </div>

      <div style={{ position: 'absolute', left: 820, top: 96, opacity: Math.min(1, miniIn * 1.4), transform: `translateY(${(1 - miniIn) * 22}px)` }}>
        <AppWindow width={420} height={780} radius={17}>
          <Clip src="08-mini" from={0.2} rate={1.55} width={420} height={780} source={[420, 780]} />
        </AppWindow>
      </div>

      <div
        style={{
          position: 'absolute',
          left: 1300,
          top: 96,
          width: 380,
          display: 'flex',
          flexDirection: 'column',
          gap: 32,
          opacity: Math.min(1, genIn * 1.4),
          transform: `translateY(${(1 - genIn) * 22}px)`,
        }}
      >
        <AppWindow width={380} height={250} radius={17}>
          <Clip src="09-generator" from={0.2} rate={1.4} width={380} height={250} source={[380, 250]} />
        </AppWindow>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, paddingLeft: 4, opacity: fade(f, 22, 36) }}>
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.09)', paddingTop: 18 }}>
            <div style={{ fontFamily: sans, fontSize: 20, fontWeight: 600, color: c.text }}>Standalone generator</div>
            <div style={{ fontFamily: sans, fontSize: 17, color: c.muted, marginTop: 4, lineHeight: 1.45 }}>
              Open from the tray without unlocking your vault.
            </div>
          </div>
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.09)', paddingTop: 18 }}>
            <div style={{ fontFamily: sans, fontSize: 20, fontWeight: 600, color: c.text }}>30s auto-clear</div>
            <div style={{ fontFamily: sans, fontSize: 17, color: c.muted, marginTop: 4, lineHeight: 1.45 }}>
              Copied secrets clear automatically after 30 seconds.
            </div>
          </div>
        </div>
      </div>
    </AbsoluteFill>
  )
}

/**
 * Smooth crossfading colored blob backdrops across the entire video:
 * every background is pre-rendered in float64 with Triangular-PDF (TPDF) dithering so
 * H.264 encodes rich Pubky lime, emerald, and deep teal blobs with zero 8-bit banding rings.
 */
const SceneBackdrops: React.FC = () => {
  const f = useCurrentFrame()
  const stages: { src: string; from: number }[] = [
    { src: 'bg-intro.png', from: 0 },
    { src: 'bg-punch.png', from: AT.punch },
    ...BEATS.map((_, i) => ({ src: i % 2 === 1 ? 'bg-left.png' : 'bg-right.png', from: FEATURES_AT + i * BEAT })),
    { src: 'bg-right.png', from: FEATURES_AT + BEATS.length * BEAT },
    { src: 'outro-bg.png', from: OUTRO_AT },
  ]
  return (
    <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden' }}>
      {stages.map((st, idx) => {
        const nextFrom = stages[idx + 1]?.from ?? LAUNCH_FRAMES + 100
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

/** Scene 7: Confident outro with scannable QR code for https://ovitrif.com/apps/pubkeychain/. */
const Outro: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const s = spring({ frame: f, fps, config: { damping: 24, mass: 0.85 } })
  const qrIn = spring({ frame: f - 20, fps, config: { damping: 22, mass: 0.85 } })
  return (
    <AbsoluteFill>
      <Center style={{ gap: 28 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 32, opacity: s, transform: `translateY(${(1 - s) * 18}px)` }}>
          <Logo size={116} draw={interpolate(f, [0, 28], [0, 1], { extrapolateRight: 'clamp' })} />
          <div style={{ fontFamily: sans, fontWeight: 800, fontSize: 118, letterSpacing: '-0.045em', lineHeight: 1 }}>
            <Glint a={18} b={64}>Pubkeychain</Glint>
          </div>
        </div>
        <Words text="Get it on GitHub." size={46} weight={600} color={c.text} accent={{ GitHub: c.lime }} align="center" at={12} stagger={3} tracking={-0.025} />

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
          <span>macOS</span>
          <span>Linux</span>
          <span>CLI</span>
          <span>MCP</span>
        </div>
      </Center>
    </AbsoluteFill>
  )
}

const TOTAL_BEATS = BEATS.length + 1
const OUTRO_AT = FEATURES_AT + TOTAL_BEATS * BEAT
export const LAUNCH_FRAMES = OUTRO_AT + OUTRO

const CUES: Cue[] = checkCues(
  [
    { id: 'launch-need', at: AT.need + 6 },
    { id: 'launch-flurry', at: AT.flurry + 4 },
    { id: 'launch-never', at: AT.never + 6 },
    { id: 'launch-meets', at: AT.punch + 6 },
    { id: 'launch-brand', at: AT.punch + 62 },
    ...BEATS.map((b, i) => ({ id: `launch-${b.id}`, at: FEATURES_AT + i * BEAT + 6 })),
    { id: 'launch-05', at: FEATURES_AT + BEATS.length * BEAT + 6 },
    { id: 'launch-outro', at: OUTRO_AT + 12 },
  ],
  LAUNCH_FRAMES,
)

const HITS: Hit[] = [
  ...SECRETS.map((_, i) => ({ name: 'tick' as const, at: AT.flurry + 5 + i * 3, volume: 0.2 })),
  { name: 'whoosh', at: AT.never + 50, volume: 0.34 },
  { name: 'tick', at: AT.never + 66, volume: 0.38 },
  ...FLASHES.map((_, i) => ({ name: 'hit' as const, at: AT.tease + i * 17, volume: 0.52 })),
  { name: 'impact', at: AT.punch + 10, volume: 0.78 },
  { name: 'shimmer', at: AT.punch + 84, volume: 0.42 },
  ...Array.from({ length: TOTAL_BEATS }, (_, i) => ({ name: 'whoosh' as const, at: FEATURES_AT + i * BEAT - 6, volume: 0.35 })),
  { name: 'shimmer', at: OUTRO_AT + 14, volume: 0.42 },
]

export const Launch: React.FC = () => (
  <AbsoluteFill style={{ background: c.bg }}>
    <Backdrop />
    <SceneBackdrops />
    <Sequence from={AT.need} durationInFrames={need}>
      <Need />
    </Sequence>
    <Sequence from={AT.flurry} durationInFrames={flurry}>
      <Flurry />
    </Sequence>
    <Sequence from={AT.never} durationInFrames={never}>
      <Never />
    </Sequence>
    <Sequence from={AT.tease} durationInFrames={tease}>
      <Tease />
    </Sequence>
    <Sequence from={AT.punch} durationInFrames={punch}>
      <Punchline />
    </Sequence>
    {BEATS.map((b, i) => (
      <Sequence key={b.id} from={FEATURES_AT + i * BEAT} durationInFrames={BEAT}>
        <Feature beat={b} flip={i % 2 === 1} />
      </Sequence>
    ))}
    <Sequence from={FEATURES_AT + BEATS.length * BEAT} durationInFrames={BEAT}>
      <MenuBarBeat />
    </Sequence>
    <Sequence from={OUTRO_AT} durationInFrames={OUTRO}>
      <Outro />
    </Sequence>
    <Music src="audio/launch-music.wav" cues={CUES} base={0.75} under={0.32} total={LAUNCH_FRAMES} fadeOut={24} />
    <Sfx hits={HITS} />
    <Voice cues={CUES} />
  </AbsoluteFill>
)
