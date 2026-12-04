import { useId } from 'react'
import { strength } from '@/lib/helpers'

const PUBKY_CROWN =
  'M 0.1 84.7 l 80.5 17.1 15.8-74.5 73.8 44.2 L 224.9 0 l 55.2 71.5 70.3-44.2 19.4 74.5 81.6-17.1 -74.5 121.5 c -40.5-35.3 -93.5-56.6 -151.4-56.6 -57.8 0 -110.7 21.3 -151.2 56.4 Z'

/** The Pubkeychain F4 crown-key mark; `plate` adds the Liquid Glass dark tile. */
export function Logo({ className = 'size-7', plate = true }: { className?: string; plate?: boolean }) {
  const uid = useId().replace(/:/g, '')
  const maskId = `pkc-weave-${uid}`
  const bgId = `pkc-bg-${uid}`
  const rimId = `pkc-rim-${uid}`

  return (
    <svg viewBox="0 0 512 512" className={className} fill="none" aria-hidden>
      <defs>
        {plate && (
          <>
            <linearGradient id={bgId} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="512" y2="512">
              <stop offset="0%" stopColor="#19282c" />
              <stop offset="52%" stopColor="#0f1719" />
              <stop offset="100%" stopColor="#070c0e" />
            </linearGradient>
            <linearGradient id={rimId} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="512" y2="512">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.58" />
              <stop offset="22%" stopColor="var(--primary)" stopOpacity="0.45" />
              <stop offset="55%" stopColor="#ffffff" stopOpacity="0.06" />
              <stop offset="100%" stopColor="var(--primary)" stopOpacity="0.42" />
            </linearGradient>
          </>
        )}
        <mask id={maskId} maskUnits="userSpaceOnUse" x="-280" y="-280" width="560" height="560">
          <rect x="-280" y="-280" width="560" height="560" fill="white" />
          <path d="M -22 30 C -4 6 14 -8 44 -8 H 164" stroke="black" strokeWidth="96" strokeLinecap="round" fill="none" />
        </mask>
      </defs>
      {plate && (
        <>
          <rect x="6" y="6" width="500" height="500" rx="116" fill={`url(#${bgId})`} />
          <rect x="6" y="6" width="500" height="500" rx="116" stroke={`url(#${rimId})`} strokeWidth="10" />
        </>
      )}
      <g transform={plate ? 'translate(256, 304) scale(0.92)' : 'translate(256, 314) scale(1.12)'}>
        <path
          d="M -156 2 A 70 70 0 0 1 -22 -26 C -10 -12 -4 0 2 14"
          stroke={plate ? 'var(--primary)' : 'var(--primary-ink)'}
          strokeOpacity="0.82"
          strokeWidth="48"
          strokeLinecap="round"
          fill="none"
          mask={`url(#${maskId})`}
        />
        <path
          d="M -156 2 A 70 70 0 0 0 -22 30 C -4 6 14 -8 44 -8 H 164"
          stroke={plate ? 'var(--primary)' : 'var(--primary-ink)'}
          strokeWidth="48"
          strokeLinecap="butt"
          strokeLinejoin="round"
          fill="none"
        />
        <circle cx="164" cy="-8" r="24" fill={plate ? 'var(--primary)' : 'var(--primary-ink)'} />
        <path d="M 96 -8 V 58" stroke={plate ? 'var(--primary)' : 'var(--primary-ink)'} strokeWidth="44" strokeLinecap="round" />
        <path d="M 154 -8 V 40" stroke={plate ? 'var(--primary)' : 'var(--primary-ink)'} strokeWidth="44" strokeLinecap="round" />
        <g transform="translate(-86, -12) scale(0.52) translate(-225.5, -378.5)">
          <path d={PUBKY_CROWN} fill={plate ? 'var(--primary)' : 'var(--primary-ink)'} />
        </g>
      </g>
    </svg>
  )
}

export function Brand({ plate = true }: { plate?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <Logo plate={plate} />
      <span className="text-gradient font-semibold tracking-tight">Pubkeychain</span>
    </div>
  )
}

export function StrengthBar({ password }: { password: string }) {
  const { score, label } = strength(password)
  const colors = ['bg-muted', 'bg-red-500', 'bg-amber-500', 'bg-emerald-400', 'bg-primary']
  return (
    <div className="flex items-center gap-2">
      <div className="flex flex-1 gap-1">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className={`h-1 flex-1 rounded-full ${i <= score ? colors[score] : 'bg-muted'}`} />
        ))}
      </div>
      <span className="text-muted-foreground w-12 text-right text-xs">{label}</span>
    </div>
  )
}
