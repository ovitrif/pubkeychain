import { useState } from 'react'
import { LockOpenIcon, Loader2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Brand, shortPubky } from '@/components/Brand'
import { api, shell, type AppState } from '@/lib/api'
import { cn } from '@/lib/utils'

export function Unlock({ state, onUnlocked }: { state: AppState; onUnlocked: () => void }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      await api.unlock(password)
      setPassword('')
      onUnlocked()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={cn('flex min-h-screen items-center justify-center', shell === 'desktop' ? 'pt-6' : 'p-6')}>
      <form
        onSubmit={submit}
        className={cn('w-full max-w-sm space-y-6 p-8', shell !== 'desktop' && 'bg-card surface glint rounded-2xl border border-transparent shadow-2xl shadow-black/10 dark:shadow-black/40')}
      >
        <Brand />
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">Unlock your vault</h1>
          <p className="text-muted-foreground text-sm">
            {state.pubky ? <span className="font-mono">{shortPubky(state.pubky)}</span> : 'Local vault'}
            {state.agent.running && !state.agent.hosted && ' · an agent is already running'}
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="master">Master password</Label>
          <Input
            id="master"
            type="password"
            autoFocus
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {error && (
            <p className="text-destructive text-sm" role="alert">
              {error.includes('Incorrect key') ? 'Wrong master password' : error}
            </p>
          )}
        </div>
        <Button type="submit" className="w-full" disabled={busy || !password}>
          {busy ? <Loader2Icon className="animate-spin" /> : <LockOpenIcon />}
          Unlock
        </Button>
        <p className="text-muted-foreground text-xs leading-relaxed">
          Unlocking also lets your agents use secrets through <code>pkc run</code>, <code>pkc http</code> and{' '}
          <code>pkc totp</code> until the vault locks.
        </p>
      </form>
    </div>
  )
}
