import { useEffect, useState } from 'react'
import { api } from '@/lib/api'

export function useTotp(id: string | undefined, enabled: boolean) {
  const [code, setCode] = useState<{ code: string; remaining: number; period: number }>()
  useEffect(() => {
    if (!id || !enabled) {
      setCode(undefined)
      return
    }
    let stop = false
    let timer: ReturnType<typeof setTimeout>
    const load = async () => {
      try {
        const c = await api.totp(id)
        if (stop) return
        setCode(c)
        timer = setTimeout(load, Math.max(c.remaining, 1) * 1000 + 150)
      } catch {
        if (!stop) timer = setTimeout(load, 5000)
      }
    }
    load()
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [id, enabled])
  return code
}

/** Seconds left until `remaining` (as of when it arrived) runs out, updated every frame. */
function useCountdown(remaining: number, code: string) {
  const [left, setLeft] = useState(remaining)
  useEffect(() => {
    const end = performance.now() + remaining * 1000
    let raf = 0
    const tick = () => {
      setLeft(Math.max((end - performance.now()) / 1000, 0))
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [remaining, code])
  return left
}

const WARN_SECS = 10

/** lime, then amber, then red over the last `WARN_SECS` seconds. */
function urgencyColor(left: number, base: string) {
  const u = Math.min(Math.max(1 - left / WARN_SECS, 0), 1)
  if (u === 0) return base
  return u < 0.5
    ? `color-mix(in oklch, oklch(0.83 0.17 75) ${u * 200}%, ${base})`
    : `color-mix(in oklch, var(--destructive) ${(u - 0.5) * 200}%, oklch(0.83 0.17 75))`
}

/** A ring that drains smoothly over the code's period. */
export function TotpRing({ left, period }: { left: number; period: number }) {
  const r = 8
  const c = 2 * Math.PI * r
  return (
    <svg viewBox="0 0 20 20" className="size-5 -rotate-90" aria-label={`${Math.ceil(left)}s left`}>
      <circle cx="10" cy="10" r={r} fill="none" className="stroke-muted" strokeWidth="2.5" />
      <circle
        cx="10"
        cy="10"
        r={r}
        fill="none"
        stroke={urgencyColor(left, 'var(--primary)')}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - left / period)}
      />
    </svg>
  )
}

/** The current code with its countdown; the digits turn amber, then red, as the code expires. */
export function TotpCode({ code, remaining, period }: { code: string; remaining: number; period: number }) {
  const left = useCountdown(remaining, code)
  return (
    <>
      <span
        className="font-mono text-lg tracking-[0.2em] tabular-nums"
        style={{ color: urgencyColor(left, 'var(--foreground)') }}
        data-testid="totp"
      >
        {`${code.slice(0, code.length >> 1)} ${code.slice(code.length >> 1)}`}
      </span>
      <TotpRing left={left} period={period} />
    </>
  )
}
