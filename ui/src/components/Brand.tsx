import { strength } from '@/lib/helpers'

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
