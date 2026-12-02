import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { api, type EntryInput, type SyncResult } from '@/lib/api'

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

export function syncToast(prefix: string, sync: SyncResult) {
  if (!sync) toast.success(prefix)
  else if (sync.ok) toast.success(`${prefix} (${sync.message})`)
  else toast.warning(`${prefix}, sync failed (kept locally): ${sync.message}`)
}

export function blankEntry(group = ''): EntryInput {
  return {
    group,
    title: '',
    username: '',
    password: '',
    url: '',
    notes: '',
    otp: '',
    fields: [],
    tags: [],
    policy: { cmds: null, hosts: null, reveal: false },
  }
}

export function useTotp(id: string | undefined, enabled: boolean) {
  const [state, setState] = useState<{ id: string; code: string; remaining: number; period: number }>()
  useEffect(() => {
    if (!id || !enabled) return
    let stop = false
    let timer: ReturnType<typeof setTimeout>
    const load = async () => {
      try {
        const c = await api.totp(id)
        if (stop) return
        setState({ id, ...c })
        timer = setTimeout(load, Math.max(c.remaining, 1) * 1000 + 150)
      } catch {
        if (!stop) timer = setTimeout(load, 5000)
      }
    }
    void load()
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [id, enabled])
  return id && enabled && state?.id === id ? state : undefined
}
