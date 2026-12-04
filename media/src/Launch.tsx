import React from 'react'
import { AbsoluteFill, Sequence, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion'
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

const Center: React.FC<{ children: React.ReactNode; style?: React.CSSProperties }> = ({ children, style }) => (
  <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'column', ...style }}>{children}</AbsoluteFill>
)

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

/** Scene 3: Redaction wipe — agents run commands, never see the secret. */
const Never: React.FC = () => {
  const f = useCurrentFrame()
  const bar = interpolate(f, [54, 72], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease })
  const swapped = f > 66
  const out = fade(f, never - 14, never)
  return (
    <Center style={{ gap: 60, opacity: 1 - out, transform: `translateY(${out * -14}px)` }}>
      <Words text="They should never see them." size={108} align="center" accent={{ never: c.lime }} stagger={4} at={2} />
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

const FLASHES: { src: string; from: number; keys: Key[]; size?: [number, number] }[] = [
  { src: '01-ring', from: 7.5, keys: [[7.5, 1.35, 0.5, 0.52]], size: [680, 800] },
  { src: '07-agents', from: 2.0, keys: [[2.0, 1.45, 0.55, 0.45]] },
  { src: '05-entry', from: 9.0, keys: [[9.0, 1.75, 0.56, 0.34]] },
]

/** Scene 4: 3 rapid percussion-synced app flashes leading into the collision impact. */
const Tease: React.FC = () => {
  const f = useCurrentFrame()
  const len = 17
  const i = Math.min(FLASHES.length - 1, Math.floor(f / len))
  const local = f - i * len
  const flash = interpolate(local, [0, 4], [0.45, 0], { extrapolateRight: 'clamp' })
  const push = interpolate(local, [0, len], [1.05, 1], { extrapolateRight: 'clamp' })
  const x = FLASHES[i]
  const [sw, sh] = x.size ?? [1280, 820]
  const h = 760
  const w = Math.round((h * sw) / sh)
  return (
    <Center>
      <div style={{ transform: `scale(${push})` }}>
        <AppWindow width={w} height={h} radius={17}>
          <Clip src={x.src} from={x.from} keys={x.keys} width={w} height={h} source={[sw, sh]} />
        </AppWindow>
      </div>
      <AbsoluteFill style={{ background: c.lime, opacity: flash * 0.22, pointerEvents: 'none' }} />
    </Center>
  )
}

/** Scene 5: The collision punchline — KeePass meets Pubky -> Pubkeychain. */
const Punchline: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const inL = spring({ frame: f - 4, fps, config: { damping: 18, mass: 0.7 } })
  const inR = spring({ frame: f - 10, fps, config: { damping: 18, mass: 0.7 } })
  const meets = spring({ frame: f - 18, fps, config: { damping: 20, mass: 0.6 } })
  const lift = interpolate(f, [62, 82], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease })
  const brand = spring({ frame: f - 76, fps, config: { damping: 22, mass: 0.8 } })
  const out = fade(f, punch - 14, punch)

  return (
    <AbsoluteFill style={{ opacity: 1 - out }}>
      <Center
        style={{
          transform: `translateY(${lift * -155}px) scale(${1 - lift * 0.36})`,
          opacity: 1 - lift * 0.15,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'baseline',
            gap: 34,
            fontFamily: sans,
            fontWeight: 800,
            fontSize: 118,
            letterSpacing: '-0.045em',
            lineHeight: 1,
          }}
        >
          <span style={{ color: c.text, transform: `translateX(${(1 - inL) * -760}px)` }}>KeePass</span>
          <span style={{ fontFamily: mono, fontWeight: 600, fontSize: 58, letterSpacing: 0, color: c.lime, opacity: meets, transform: `scale(${0.65 + meets * 0.35})` }}>
            meets
          </span>
          <span style={{ color: c.text, transform: `translateX(${(1 - inR) * 760}px)` }}>Pubky</span>
        </div>
      </Center>

      <Center style={{ gap: 32, top: 100, opacity: brand, transform: `translateY(${(1 - brand) * 48}px)` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 36 }}>
          <Logo size={136} draw={interpolate(f, [76, 112], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })} />
          <div style={{ fontFamily: sans, fontWeight: 800, fontSize: 138, letterSpacing: '-0.05em', lineHeight: 1 }}>
            <Glint a={98} b={146}>Pubkeychain</Glint>
          </div>
        </div>
        <Words
          text="Decentralized KeePass sync over Pubky — built for AI agents."
          size={40}
          weight={500}
          color={c.muted}
          align="center"
          at={104}
          stagger={2}
          tracking={-0.015}
        />
      </Center>
    </AbsoluteFill>
  )
}

type Beat = {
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
    n: '01',
    kicker: 'Decentralized sync',
    title: 'Synced over Pubky',
    accent: { Pubky: c.lime },
    body: 'Encrypted end-to-end on your Pubky homeserver, signed in with Pubky Ring. No cloud lock-in.',
    src: '01-ring',
    from: 4.8,
    rate: 1.2,
    size: [680, 800],
  },
  {
    n: '02',
    kicker: 'Built for AI agents',
    title: 'Agents use keys, never read them',
    accent: { never: c.lime },
    body: 'CLI and MCP inject secrets inside the daemon, redact output, and write every call to the activity log.',
    src: '07-agents',
    from: 0.05,
    rate: 0.88,
  },
  {
    n: '03',
    kicker: 'Open KeePass format',
    title: 'Bring your .kdbx',
    accent: { '.kdbx': c.lime },
    body: 'Standard KDBX 4 encrypted with Argon2id. Open the same file in KeePassXC or stay offline anytime.',
    src: '02-import',
    from: 4.6,
    rate: 1.75,
    size: [680, 800],
  },
  {
    n: '04',
    kicker: 'Live 2FA and icons',
    title: '2FA from any screenshot',
    accent: { '2FA': c.lime },
    body: 'Drop an uncropped QR grab to auto-fill title, account, and TOTP secret. Website icons travel in the vault.',
    src: '06-new-entry',
    from: 1.2,
    rate: 1.15,
  },
]

/** Product beat: bold editorial left/right + crisp true-proportion macOS window (no 3D clipping). */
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
        <div style={{ fontFamily: mono, fontSize: 108, fontWeight: 600, color: 'transparent', WebkitTextStroke: '1.5px rgba(200,255,0,0.38)', lineHeight: 1, opacity: fade(f, 0, 12) }}>
          {beat.n}
        </div>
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

/** Beat 05: Authentic macOS menu bar with Mini mode (420x780) + Generator (380x250) at TRUE 1:1 native scale. */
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
        <div style={{ fontFamily: mono, fontSize: 108, fontWeight: 600, color: 'transparent', WebkitTextStroke: '1.5px rgba(200,255,0,0.38)', lineHeight: 1, opacity: fade(f, 0, 12) }}>
          05
        </div>
        <Kicker at={4}>Menu bar</Kicker>
        <Words text="Ready in your menu bar" size={66} accent={{ bar: c.lime }} at={6} stagger={2} tracking={-0.035} />
        <div style={{ fontFamily: sans, fontSize: 27, lineHeight: 1.5, color: c.muted, opacity: fade(f, 16, 28) }}>
          Mini mode for quick lookups and a standalone password generator at true native macOS size — even while locked.
        </div>
      </div>

      <div style={{ position: 'absolute', left: 820, top: 96, opacity: Math.min(1, miniIn * 1.4), transform: `translateY(${(1 - miniIn) * 22}px)` }}>
        <AppWindow width={420} height={780} radius={17}>
          <Clip src="08-mini" from={0.1} rate={1.45} width={420} height={780} source={[420, 780]} />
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
          <Clip src="09-generator" from={0.2} rate={1.65} width={380} height={250} source={[380, 250]} />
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

/** Scene 7: Confident outro. */
const Outro: React.FC = () => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const s = spring({ frame: f, fps, config: { damping: 24, mass: 0.85 } })
  return (
    <Center style={{ gap: 32 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 34, opacity: s, transform: `translateY(${(1 - s) * 18}px)` }}>
        <Logo size={124} draw={interpolate(f, [0, 30], [0, 1], { extrapolateRight: 'clamp' })} />
        <div style={{ fontFamily: sans, fontWeight: 800, fontSize: 124, letterSpacing: '-0.045em', lineHeight: 1 }}>
          <Glint a={18} b={64}>Pubkeychain</Glint>
        </div>
      </div>
      <Words text="KeePass meets Pubky." size={48} weight={600} color={c.text} accent={{ Pubky: c.lime }} align="center" at={14} stagger={3} tracking={-0.025} />
      <div style={{ opacity: fade(f, 28, 42), transform: `translateY(${(1 - fade(f, 28, 42)) * 12}px)`, marginTop: 8 }}>
        <Chip hot>ovitrif.com/apps/pubkeychain</Chip>
      </div>
      <div style={{ display: 'flex', gap: 36, fontFamily: mono, fontSize: 21, color: c.dim, letterSpacing: '0.08em', textTransform: 'uppercase', opacity: fade(f, 40, 54) }}>
        <span>macOS</span>
        <span>Linux</span>
        <span>CLI</span>
        <span>MCP</span>
      </div>
    </Center>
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
    { id: 'launch-brand', at: AT.punch + 64 },
    ...BEATS.map((b, i) => ({ id: `launch-${b.n}`, at: FEATURES_AT + i * BEAT + 8 })),
    { id: 'launch-05', at: FEATURES_AT + BEATS.length * BEAT + 8 },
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
  { name: 'shimmer', at: AT.punch + 86, volume: 0.42 },
  ...Array.from({ length: TOTAL_BEATS }, (_, i) => ({ name: 'whoosh' as const, at: FEATURES_AT + i * BEAT - 6, volume: 0.35 })),
  { name: 'shimmer', at: OUTRO_AT + 14, volume: 0.42 },
]

export const Launch: React.FC = () => (
  <AbsoluteFill style={{ background: c.bg }}>
    <Backdrop />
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
      <Sequence key={b.n} from={FEATURES_AT + i * BEAT} durationInFrames={BEAT}>
        <Feature beat={b} flip={i % 2 === 1} />
      </Sequence>
    ))}
    <Sequence from={FEATURES_AT + BEATS.length * BEAT} durationInFrames={BEAT}>
      <MenuBarBeat />
    </Sequence>
    <Sequence from={OUTRO_AT} durationInFrames={OUTRO}>
      <Outro />
    </Sequence>
    <Music src="audio/launch-music.wav" cues={CUES} base={0.68} under={0.26} total={LAUNCH_FRAMES} fadeOut={24} />
    <Sfx hits={HITS} />
    <Voice cues={CUES} />
  </AbsoluteFill>
)
