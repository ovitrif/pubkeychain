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

/** A countdown ring that drains over the code's period. */
export function TotpRing({ remaining, period }: { remaining: number; period: number }) {
  const [left, setLeft] = useState(remaining)
  useEffect(() => {
    setLeft(remaining)
    const t = setInterval(() => setLeft((l) => Math.max(l - 1, 0)), 1000)
    return () => clearInterval(t)
  }, [remaining])
  const r = 8
  const c = 2 * Math.PI * r
  return (
    <svg viewBox="0 0 20 20" className="size-5 -rotate-90" aria-label={`${left}s left`}>
      <circle cx="10" cy="10" r={r} fill="none" className="stroke-muted" strokeWidth="2.5" />
      <circle
        cx="10"
        cy="10"
        r={r}
        fill="none"
        className={left <= 5 ? 'stroke-amber-400' : 'stroke-primary'}
        strokeWidth="2.5"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - left / period)}
        style={{ transition: 'stroke-dashoffset 1s linear' }}
      />
    </svg>
  )
}
