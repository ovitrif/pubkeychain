/** The key mark; `plate` adds its dark tile, which top bars leave out. */
export function Logo({ className = 'size-7', plate = true }: { className?: string; plate?: boolean }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      {plate && <rect width="64" height="64" rx="14" fill="#141a0c" />}
      <circle cx="24" cy="32" r="11" fill="none" stroke="#C8FF00" strokeWidth="6" />
      <path d="M35 32h20M47 32v9M53 32v6" stroke="#C8FF00" strokeWidth="6" strokeLinecap="round" />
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

export function shortPubky(pk?: string | null) {
  if (!pk) return ''
  const k = pk.replace(/^pubky/, '')
  return `pubky${k.slice(0, 6)}…${k.slice(-6)}`
}

export function strength(pw: string): { score: number; label: string } {
  if (!pw) return { score: 0, label: '' }
  let pool = 0
  if (/[a-z]/.test(pw)) pool += 26
  if (/[A-Z]/.test(pw)) pool += 26
  if (/[0-9]/.test(pw)) pool += 10
  if (/[^a-zA-Z0-9]/.test(pw)) pool += 33
  const bits = pw.length * Math.log2(Math.max(pool, 1))
  if (bits < 40) return { score: 1, label: 'weak' }
  if (bits < 64) return { score: 2, label: 'fair' }
  if (bits < 90) return { score: 3, label: 'good' }
  return { score: 4, label: 'strong' }
}

export function StrengthBar({ password }: { password: string }) {
  const { score, label } = strength(password)
  const colors = ['bg-muted', 'bg-red-500', 'bg-amber-500', 'bg-lime-400', 'bg-primary']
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
