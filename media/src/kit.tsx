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
import { c, mono, sans } from './theme'

export const ease = Easing.bezier(0.16, 1, 0.3, 1)
export const easeInOut = Easing.bezier(0.65, 0, 0.35, 1)

export const fade = (f: number, a: number, b: number, from = 0, to = 1) =>
  interpolate(f, [a, b], [from, to], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease })

/** Dark stage with calm ambient lime glows and subtle grain (optional grid off by default). */
export const Backdrop: React.FC<{ glow?: number; grid?: number }> = ({ glow = 1, grid = 0 }) => {
  const f = useCurrentFrame()
  const ax = 28 + Math.sin(f / 110) * 10
  const ay = 18 + Math.cos(f / 130) * 7
  const bx = 76 + Math.cos(f / 150) * 8
  const by = 86 + Math.sin(f / 120) * 6
  return (
    <AbsoluteFill style={{ background: c.bg, overflow: 'hidden' }}>
      <AbsoluteFill
        style={{
          opacity: glow,
          background: `radial-gradient(58% 52% at ${ax}% ${ay}%, rgba(200,255,0,0.09), transparent 72%),
            radial-gradient(48% 48% at ${bx}% ${by}%, rgba(90,140,0,0.11), transparent 72%)`,
        }}
      />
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
      <AbsoluteFill style={{ background: 'radial-gradient(125% 95% at 50% 50%, transparent 55%, rgba(0,0,0,0.68))' }} />
      <AbsoluteFill style={{ opacity: 0.045, mixBlendMode: 'overlay' }}>
        <svg width="100%" height="100%">
          <filter id="grain">
            <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed={f % 7} />
          </filter>
          <rect width="100%" height="100%" filter="url(#grain)" />
        </svg>
      </AbsoluteFill>
    </AbsoluteFill>
  )
}

/** The app's key mark; `draw` runs the strokes from 0 to 1. */
export const Logo: React.FC<{ size: number; draw?: number; plate?: boolean; glow?: number }> = ({
  size,
  draw = 1,
  plate = true,
  glow = 0,
}) => {
  const ring = 2 * Math.PI * 11
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      style={{ filter: glow ? `drop-shadow(0 0 ${glow}px rgba(200,255,0,0.55))` : undefined, overflow: 'visible' }}
    >
      {plate && <rect width="64" height="64" rx="14" fill="#141a0c" stroke="rgba(200,255,0,0.25)" strokeWidth="0.75" />}
      <circle
        cx="24"
        cy="32"
        r="11"
        fill="none"
        stroke={c.lime}
        strokeWidth="6"
        strokeDasharray={ring}
        strokeDashoffset={ring * (1 - Math.min(1, draw * 1.6))}
        transform="rotate(180 24 32)"
      />
      <path
        d="M35 32h20M47 32v9M53 32v6"
        stroke={c.lime}
        strokeWidth="6"
        strokeLinecap="round"
        fill="none"
        pathLength={1}
        strokeDasharray={1}
        strokeDashoffset={1 - Math.max(0, Math.min(1, (draw - 0.35) / 0.65))}
      />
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
      background: 'linear-gradient(180deg, rgba(255,255,255,0.07), rgba(255,255,255,0.02))',
      border: `1px solid ${hot ? 'rgba(200,255,0,0.45)' : c.line}`,
      boxShadow: hot ? '0 0 40px rgba(200,255,0,0.18)' : '0 10px 30px rgba(0,0,0,0.4)',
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
      </div>
      {source && <Lights k={width / source[0]} cy={src === '09-generator' ? 24 : 25.25} />}
    </div>
  )
}

/** A frameless macOS desktop window: crisp hairline rim, calm layered shadow, no fake gloss. */
export const AppWindow: React.FC<{ width: number; height: number; children: React.ReactNode; radius: number }> = ({ width, height, children, radius }) => {
  return (
    <div
      style={{
        width,
        height,
        borderRadius: radius,
        overflow: 'hidden',
        position: 'relative',
        background: '#0b0c0a',
        boxShadow:
          '0 42px 110px rgba(0,0,0,0.72), 0 12px 32px rgba(0,0,0,0.45), 0 0 0 1px rgba(255,255,255,0.11)',
      }}
    >
      {children}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          borderRadius: radius,
          pointerEvents: 'none',
          boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.07)',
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
          width: 32,
          height: 24,
          borderRadius: 6,
          background: 'rgba(200,255,0,0.14)',
          border: '1px solid rgba(200,255,0,0.28)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Logo size={16} plate={false} />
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
    <div style={{ display: 'flex', alignItems: 'center', gap: 16, opacity: o, fontFamily: mono, fontSize: 24, letterSpacing: '0.14em', color: c.lime, textTransform: 'uppercase' }}>
      <div style={{ width: w, height: 3, borderRadius: 2, background: c.lime, boxShadow: '0 0 14px rgba(200,255,0,0.7)' }} />
      {children}
    </div>
  )
}
