import React from 'react'
import {
  AbsoluteFill,
  Easing,
  OffthreadVideo,
  interpolate,
  random,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion'
import footageMeta from './footage-meta.json'
import { c, mono, sans } from './theme'

type CursorSeg = { t0: number; t1: number; x0: number; y0: number; x1: number; y1: number }
type ClickEvt = { t: number; x: number; y: number }
type FootageEntry = {
  width: number
  height: number
  cssWidth: number
  cssHeight: number
  duration: number
  marks: Record<string, number>
  cursorHidden?: boolean
  cursor?: CursorSeg[]
  clicks?: ClickEvt[]
}
const FOOTAGE = footageMeta as Record<string, FootageEntry>

export const ease = Easing.bezier(0.16, 1, 0.3, 1)
export const easeInOut = Easing.bezier(0.65, 0, 0.35, 1)

export const fade = (f: number, a: number, b: number, from = 0, to = 1) =>
  interpolate(f, [a, b], [from, to], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease })

/** Clean solid dark studio canvas — zero 8-bit radial banding, zero animated noise macroblocks. */
export const Backdrop: React.FC<{ glow?: number; grid?: number }> = ({ grid = 0 }) => {
  const f = useCurrentFrame()
  return (
    <AbsoluteFill style={{ background: '#090a09', overflow: 'hidden' }}>
      {grid > 0 && (
        <AbsoluteFill style={{ perspective: 900, opacity: 0.45 * grid }}>
          <div
            style={{
              position: 'absolute',
              left: '-50%',
              right: '-50%',
              top: '55%',
              height: '120%',
              transform: 'rotateX(72deg)',
              transformOrigin: 'top center',
              backgroundImage: `linear-gradient(${c.line} 1px, transparent 1px), linear-gradient(90deg, ${c.line} 1px, transparent 1px)`,
              backgroundSize: '80px 80px',
              backgroundPosition: `0 ${(f * 1.2) % 80}px`,
              maskImage: 'linear-gradient(to bottom, transparent, black 30%, transparent 85%)',
            }}
          />
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  )
}

const PUBKY_CROWN =
  'M 0.1 84.7 l 80.5 17.1 15.8-74.5 73.8 44.2 L 224.9 0 l 55.2 71.5 70.3-44.2 19.4 74.5 81.6-17.1 -74.5 121.5 c -40.5-35.3 -93.5-56.6 -151.4-56.6 -57.8 0 -110.7 21.3 -151.2 56.4 Z'

/** The Pubkeychain F4 crown-key mark (Liquid Glass tile when `plate`, pure glyph for menu bar). */
export const Logo: React.FC<{ size: number; draw?: number; plate?: boolean; glow?: number }> = ({
  size,
  draw = 1,
  plate = true,
}) => {
  const uid = React.useId().replace(/:/g, '')
  const maskId = `v-weave-${uid}`
  const clipId = `v-clip-${uid}`
  const bgId = `v-bg-${uid}`
  const rimId = `v-rim-${uid}`
  const trId = `v-tr-${uid}`
  const blId = `v-bl-${uid}`
  const domeId = `v-dome-${uid}`
  const mintId = `v-mint-${uid}`
  const underId = `v-under-${uid}`
  const p = Math.max(0, Math.min(1, draw))
  const crownO = Math.max(0, Math.min(1, (p - 0.35) / 0.55))

  return (
    <svg
      width={size}
      height={size}
      viewBox={plate ? '0 0 512 512' : '52 56 408 408'}
      fill="none"
      style={{ overflow: 'visible' }}
    >
      <defs>
        {plate && (
          <>
            <linearGradient id={bgId} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="512" y2="512">
              <stop offset="0%" stopColor="#19282c" />
              <stop offset="48%" stopColor="#0f1719" />
              <stop offset="100%" stopColor="#070c0e" />
            </linearGradient>
            <radialGradient id={trId} gradientUnits="userSpaceOnUse" cx="400" cy="112" r="320">
              <stop offset="0%" stopColor="#00ffaa" stopOpacity="0.24" />
              <stop offset="55%" stopColor="#00d896" stopOpacity="0.06" />
              <stop offset="100%" stopColor="#00ffaa" stopOpacity="0" />
            </radialGradient>
            <radialGradient id={blId} gradientUnits="userSpaceOnUse" cx="102" cy="420" r="290">
              <stop offset="0%" stopColor="#c8ff00" stopOpacity="0.14" />
              <stop offset="55%" stopColor="#c8ff00" stopOpacity="0.03" />
              <stop offset="100%" stopColor="#c8ff00" stopOpacity="0" />
            </radialGradient>
            <linearGradient id={domeId} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="260">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.18" />
              <stop offset="40%" stopColor="#b8ffe8" stopOpacity="0.04" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
            <linearGradient id={rimId} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="512" y2="512">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.72" />
              <stop offset="16%" stopColor="#7dffcf" stopOpacity="0.48" />
              <stop offset="40%" stopColor="#ffffff" stopOpacity="0.09" />
              <stop offset="68%" stopColor="#ffffff" stopOpacity="0.08" />
              <stop offset="86%" stopColor="#00ffaa" stopOpacity="0.42" />
              <stop offset="100%" stopColor="#d8ff5c" stopOpacity="0.52" />
            </linearGradient>
            <clipPath id={clipId}>
              <rect x="4" y="4" width="504" height="504" rx="116" />
            </clipPath>
          </>
        )}
        <linearGradient id={mintId} gradientUnits="userSpaceOnUse" x1="-160" y1="-160" x2="170" y2="120">
          <stop offset="0%" stopColor="#58ffc7" />
          <stop offset="45%" stopColor="#00ffaa" />
          <stop offset="100%" stopColor="#00cf91" />
        </linearGradient>
        <linearGradient id={underId} gradientUnits="userSpaceOnUse" x1="-160" y1="0" x2="-10" y2="-20">
          <stop offset="0%" stopColor="#3effbe" />
          <stop offset="48%" stopColor="#00f2a2" />
          <stop offset="78%" stopColor="#00c482" />
          <stop offset="100%" stopColor="#007d54" />
        </linearGradient>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="-280" y="-280" width="560" height="560">
          <rect x="-280" y="-280" width="560" height="560" fill="white" />
          <path d="M -22 30 C -4 6 14 -8 44 -8 H 164" stroke="black" strokeWidth={plate ? 94 : 108} strokeLinecap="round" fill="none" />
        </mask>
      </defs>
      {plate && (
        <g>
          <g clipPath={`url(#${clipId})`}>
            <rect x="4" y="4" width="504" height="504" rx="116" fill={`url(#${bgId})`} />
            <rect x="4" y="4" width="504" height="504" rx="116" fill={`url(#${trId})`} />
            <rect x="4" y="4" width="504" height="504" rx="116" fill={`url(#${blId})`} />
            <ellipse cx="256" cy="40" rx="310" ry="140" fill={`url(#${domeId})`} />
          </g>
          <rect x="4" y="4" width="504" height="504" rx="116" stroke={`url(#${rimId})`} strokeWidth="8" />
        </g>
      )}
      <g transform={plate ? 'translate(256, 304) scale(0.94)' : 'translate(256, 312) scale(0.98)'}>
        <path
          d="M -156 2 A 70 70 0 0 1 -22 -26 C -10 -12 -4 0 2 14"
          stroke={plate ? `url(#${underId})` : '#ffffff'}
          strokeWidth={plate ? 48 : 50}
          strokeLinecap="round"
          fill="none"
          mask={`url(#${maskId})`}
          pathLength={1}
          strokeDasharray={1}
          strokeDashoffset={1 - Math.min(1, p * 1.4)}
        />
        <path
          d="M -156 2 A 70 70 0 0 0 -22 30 C -4 6 14 -8 44 -8 H 164"
          stroke={plate ? `url(#${mintId})` : '#ffffff'}
          strokeWidth={plate ? 48 : 50}
          strokeLinecap="butt"
          strokeLinejoin="round"
          fill="none"
          pathLength={1}
          strokeDasharray={1}
          strokeDashoffset={1 - p}
        />
        <circle cx="164" cy="-8" r={plate ? 24 : 25} fill={plate ? `url(#${mintId})` : '#ffffff'} opacity={p > 0.85 ? 1 : 0} />
        <path
          d="M 96 -8 V 58"
          stroke={plate ? `url(#${mintId})` : '#ffffff'}
          strokeWidth="44"
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray={1}
          strokeDashoffset={1 - Math.max(0, Math.min(1, (p - 0.55) / 0.45))}
        />
        <path
          d="M 154 -8 V 40"
          stroke={plate ? `url(#${mintId})` : '#ffffff'}
          strokeWidth="44"
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray={1}
          strokeDashoffset={1 - Math.max(0, Math.min(1, (p - 0.65) / 0.35))}
        />
        <g transform="translate(-86, -12) scale(0.52) translate(-225.5, -378.5)" opacity={crownO}>
          <path d={PUBKY_CROWN} fill={plate ? `url(#${mintId})` : '#ffffff'} />
        </g>
      </g>
    </svg>
  )
}

type WordsProps = {
  text: string
  at?: number
  stagger?: number
  size: number
  weight?: number
  color?: string
  accent?: Record<string, string>
  font?: string
  tracking?: number
  align?: 'left' | 'center'
  out?: number
}

/** Words that rise out of a blur one after another, and leave the same way at `out`. */
export const Words: React.FC<WordsProps> = ({
  text,
  at = 0,
  stagger = 4,
  size,
  weight = 700,
  color = c.text,
  accent = {},
  font = sans,
  tracking = -0.035,
  align = 'left',
  out,
}) => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const words = text.split(' ')
  return (
    <div
      style={{
        fontFamily: font,
        fontSize: size,
        fontWeight: weight,
        letterSpacing: `${tracking}em`,
        lineHeight: 1.05,
        color,
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: align === 'center' ? 'center' : 'flex-start',
        columnGap: '0.26em',
      }}
    >
      {words.map((w, i) => {
        const s = spring({ frame: f - at - i * stagger, fps, config: { damping: 200, mass: 0.6 } })
        const leave = out === undefined ? 0 : fade(f, out + i * 2, out + i * 2 + 10)
        return (
          <span
            key={i}
            style={{
              display: 'inline-block',
              color: accent[w.replace(/[.,!?]/g, '')] ?? color,
              opacity: s * (1 - leave),
              transform: `translateY(${(1 - s) * 0.45 + leave * -0.3}em)`,
              filter: `blur(${(1 - s) * 12 + leave * 10}px)`,
            }}
          >
            {w}
          </span>
        )
      })}
    </div>
  )
}

/** Text with a light sweep crossing it between frames a and b. */
export const Glint: React.FC<{ a: number; b: number; base?: string; children: React.ReactNode; style?: React.CSSProperties }> = ({
  a,
  b,
  base = c.text,
  children,
  style,
}) => {
  const f = useCurrentFrame()
  const p = interpolate(f, [a, b], [120, -40], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: easeInOut })
  return (
    <span
      style={{
        backgroundImage: `linear-gradient(105deg, ${base} 0%, ${base} 42%, #ffffff 50%, ${base} 58%, ${base} 100%)`,
        backgroundSize: '260% 100%',
        backgroundPosition: `${p}% 0`,
        WebkitBackgroundClip: 'text',
        backgroundClip: 'text',
        color: 'transparent',
        ...style,
      }}
    >
      {children}
    </span>
  )
}

const GLYPHS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz0123456789$#*+=/'

/** Characters that resolve left to right out of noise. */
export const Scramble: React.FC<{ text: string; at: number; dur: number; seed?: string }> = ({ text, at, dur, seed = 's' }) => {
  const f = useCurrentFrame()
  const done = interpolate(f, [at, at + dur], [0, text.length], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
  return (
    <>
      {[...text].map((ch, i) =>
        i < done || ch === ' '
          ? ch
          : f < at
            ? ''
            : GLYPHS[Math.floor(random(`${seed}${i}${Math.floor(f / 2)}`) * GLYPHS.length)],
      )}
    </>
  )
}

export const Chip: React.FC<{ children: React.ReactNode; style?: React.CSSProperties; hot?: boolean }> = ({ children, style, hot }) => (
  <div
    style={{
      fontFamily: mono,
      fontSize: 34,
      fontWeight: 500,
      padding: '16px 30px',
      borderRadius: 999,
      color: hot ? c.lime : c.text,
      background: hot ? '#0d1c17' : '#111615',
      border: `1px solid ${hot ? 'rgba(0,255,170,0.5)' : 'rgba(255,255,255,0.14)'}`,
      whiteSpace: 'nowrap',
      ...style,
    }}
  >
    {children}
  </div>
)

/** [clip second, zoom, focus x 0..1, focus y 0..1] */
export type Key = [number, number, number, number]

type ClipProps = {
  src: string
  from: number
  rate?: number
  keys?: Key[]
  width: number
  height: number
  /** Recorded size in CSS px; with it, macOS window buttons are drawn where the app has them. */
  source?: [number, number]
}

/** The app's window buttons: 12 pt circles, 20 pt from the left, centred on the top bar (y in pt). */
export const Lights: React.FC<{ k: number; cy: number }> = ({ k, cy }) => (
  <div style={{ position: 'absolute', left: 20 * k, top: (cy - 6) * k, display: 'flex', gap: 8 * k }}>
    {['#ff5f57', '#febc2e', '#28c840'].map((col) => (
      <div key={col} style={{ width: 12 * k, height: 12 * k, borderRadius: '50%', background: col, boxShadow: `inset 0 0 0 ${0.5 * k}px rgba(0,0,0,0.25)` }} />
    ))}
  </div>
)

/** Analytically interpolated 4K vector cursor + click ripples from recorded clip telemetry (zero lag at any playback rate). */
const VectorCursor: React.FC<{ src: string; t: number; scale: number }> = ({ src, t, scale }) => {
  const meta = FOOTAGE[src]
  if (!meta || meta.cursorHidden || !meta.cursor?.length) return null

  let cx = meta.cursor[0].x0
  let cy = meta.cursor[0].y0
  for (const seg of meta.cursor) {
    if (t < seg.t0) break
    if (t >= seg.t1 || seg.t1 <= seg.t0) {
      cx = seg.x1
      cy = seg.y1
    } else {
      const u = (t - seg.t0) / (seg.t1 - seg.t0)
      const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2
      cx = seg.x0 + (seg.x1 - seg.x0) * e
      cy = seg.y0 + (seg.y1 - seg.y0) * e
      break
    }
  }

  const clicks = (meta.clicks ?? []).filter((cl) => t >= cl.t && t <= cl.t + 0.5)
  const pressing = (meta.clicks ?? []).some((cl) => t >= cl.t && t <= cl.t + 0.09)
  const size = 23 * scale

  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 20 }}>
      {clicks.map((cl) => {
        const u = Math.min(1, Math.max(0, (t - cl.t) / 0.5))
        const easeOut = 1 - Math.pow(1 - u, 3)
        const rSize = 32 * scale
        const sc = 0.32 + easeOut * 1.18
        const op = (1 - easeOut) * 0.88
        return (
          <div
            key={cl.t}
            style={{
              position: 'absolute',
              left: cl.x * scale - rSize / 2,
              top: cl.y * scale - rSize / 2,
              width: rSize,
              height: rSize,
              borderRadius: '50%',
              border: `${Math.max(1.2, 1.6 * scale)}px solid #00ffaa`,
              transform: `scale(${sc})`,
              opacity: op,
            }}
          />
        )
      })}
      <div
        style={{
          position: 'absolute',
          left: (cx - 3.2) * scale,
          top: (cy - 2.2) * scale,
          width: size,
          height: size,
          transform: pressing ? 'scale(0.88)' : 'scale(1)',
          transformOrigin: `${3.2 * scale}px ${2.2 * scale}px`,
          filter: `drop-shadow(0 ${2 * scale}px ${4 * scale}px rgba(0,0,0,0.58))`,
        }}
      >
        <svg viewBox="0 0 24 24" width={size} height={size}>
          <path
            d="M4 2l15 10.5-6.5 1.2 3.9 7.4-2.9 1.5-3.9-7.5L4 20z"
            fill="#ffffff"
            stroke="#101413"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    </div>
  )
}

/** A recorded clip, played from `from` seconds at `rate`, with an optional camera over `keys`. */
export const Clip: React.FC<ClipProps> = ({ src, from, rate = 1, keys, width, height, source }) => {
  const f = useCurrentFrame()
  const { fps } = useVideoConfig()
  const t = from + (f / fps) * rate
  const k = keys && keys.length ? keys : [[from, 1, 0.5, 0.5] as Key]
  const at = (i: number) =>
    k.length === 1
      ? k[0][i]
      : interpolate(
          t,
          k.map((x) => x[0]),
          k.map((x) => x[i]),
          { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: easeInOut },
        )
  const s = at(1)
  const tx = Math.max(0, Math.min(width * s - width, at(2) * width * s - width / 2))
  const ty = Math.max(0, Math.min(height * s - height, at(3) * height * s - height / 2))
  const cssW = source?.[0] ?? FOOTAGE[src]?.cssWidth ?? 1280
  const uiScale = width / cssW
  return (
    <div style={{ width, height, overflow: 'hidden', position: 'relative', background: c.bg }}>
      <div style={{ position: 'absolute', inset: 0, transformOrigin: '0 0', transform: `translate(${-tx}px, ${-ty}px) scale(${s})` }}>
        <OffthreadVideo
          src={staticFile(`footage/${src}.mp4`)}
          trimBefore={Math.round(from * fps)}
          playbackRate={rate}
          muted
          style={{ width, height, objectFit: 'contain' }}
        />
        <VectorCursor src={src} t={t} scale={uiScale} />
      </div>
      {source && <Lights k={width / source[0]} cy={src === '09-generator' ? 24 : 25.25} />}
    </div>
  )
}

/** A frameless macOS desktop window with a crisp diagonal two-way glint rim. */
export const AppWindow: React.FC<{ width: number; height: number; children: React.ReactNode; radius: number }> = ({ width, height, children, radius }) => {
  return (
    <div
      style={{
        width,
        height,
        borderRadius: radius,
        overflow: 'hidden',
        position: 'relative',
        background: '#0b0f0e',
        boxShadow: '0 0 0 1px rgba(255,255,255,0.12)',
      }}
    >
      {children}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          borderRadius: radius,
          padding: 1.5,
          pointerEvents: 'none',
          background: 'linear-gradient(135deg, rgba(0,255,170,0.45) 0%, rgba(255,255,255,0.12) 16%, transparent 34%, transparent 68%, rgba(200,255,0,0.32) 100%)',
          WebkitMask: 'linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)',
          WebkitMaskComposite: 'xor',
          mask: 'linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0)',
        }}
      />
    </div>
  )
}

/** Subtle macOS menu bar along the top of the canvas to ground menu-bar popovers at true 1:1 scale. */
export const MacMenuBar: React.FC = () => (
  <div
    style={{
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      height: 34,
      background: 'rgba(14,16,13,0.78)',
      borderBottom: '1px solid rgba(255,255,255,0.08)',
      display: 'flex',
      alignItems: 'center',
      padding: '0 22px',
      fontFamily: sans,
      fontSize: 14,
      color: 'rgba(244,244,245,0.72)',
      zIndex: 10,
    }}
  >
    <div style={{ display: 'flex', alignItems: 'center', gap: 22 }}>
      <span style={{ fontWeight: 600, color: c.text }}>Pubkeychain</span>
      <span>Vault</span>
      <span>Edit</span>
      <span>View</span>
      <span>Window</span>
    </div>
    <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 16, fontVariantNumeric: 'tabular-nums', color: 'rgba(244,244,245,0.68)' }}>
      <div
        style={{
          width: 30,
          height: 22,
          borderRadius: 5,
          background: 'rgba(255,255,255,0.12)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Logo size={18} plate={false} />
      </div>
      <span>Thu 18:04</span>
    </div>
  </div>
)

/** Small mono label above a heading, with a lime tick. */
export const Kicker: React.FC<{ children: React.ReactNode; at?: number }> = ({ children, at = 0 }) => {
  const f = useCurrentFrame()
  const o = fade(f, at, at + 14)
  const w = interpolate(f, [at, at + 18], [0, 44], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease })
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16, opacity: o, fontFamily: mono, fontSize: 22, letterSpacing: '0.14em', color: c.lime, textTransform: 'uppercase' }}>
      <div style={{ width: w, height: 3, borderRadius: 2, background: c.lime }} />
      {children}
    </div>
  )
}
