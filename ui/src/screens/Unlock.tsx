import { useEffect, useRef, useState } from 'react'
import { FingerprintIcon, LockOpenIcon, Loader2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { PasswordInput } from '@/components/PasswordInput'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Brand } from '@/components/Brand'
import { shortPubky } from '@/lib/helpers'
import { api, desktopLayout, touchId, type AppState, type TouchIdStatus } from '@/lib/api'
import { cn } from '@/lib/utils'

export function Unlock({ state, onUnlocked }: { state: AppState; onUnlocked: () => void }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [bio, setBio] = useState<TouchIdStatus>()
  const [rememberBio, setRememberBio] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const prompted = useRef(false)

  async function withTouchId() {
    setBusy(true)
    setError(undefined)
    try {
      await touchId.unlock()
      onUnlocked()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg !== 'cancelled') setError(msg)
      input.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  const prompt = useRef(withTouchId)
  useEffect(() => {
    prompt.current = withTouchId
  })

  useEffect(() => {
    touchId.status().then(setBio, () => {})
  }, [])

  // Ask for a fingerprint once, as soon as the window is in front.
  useEffect(() => {
    if (!bio?.enabled || prompted.current) return
    const go = () => {
      if (prompted.current || !document.hasFocus()) return
      prompted.current = true
      prompt.current()
    }
    go()
    window.addEventListener('focus', go)
    return () => window.removeEventListener('focus', go)
  }, [bio])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      await api.unlock(password)
      // Also refreshes a saved copy after the master password changed.
      if (bio?.available && (bio.enabled || rememberBio)) touchId.enable(password).catch(() => {})
      setPassword('')
      onUnlocked()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={cn('flex min-h-screen items-center justify-center', desktopLayout ? 'pt-6' : 'p-6')}>
      <form
        onSubmit={submit}
        className={cn('w-full max-w-sm space-y-6 p-8', !desktopLayout && 'bg-card surface glint rounded-2xl border border-transparent shadow-2xl shadow-black/10 dark:shadow-black/40')}
      >
        <Brand />
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">
            {state.vault && state.vault !== 'main' ? `Unlock ${state.vault}` : 'Unlock your vault'}
          </h1>
          <p className="text-muted-foreground text-sm">
            {state.pubky ? <span className="font-mono">{shortPubky(state.pubky)}</span> : 'Local vault'}
            {state.agent.running && !state.agent.hosted && ' · an agent is already running'}
          </p>
        </div>
        {state.vaults && state.vaults.length > 1 && (
          <div className="space-y-1.5">
            <Label>Vault</Label>
            <Select
              value={state.vault ?? 'main'}
              disabled={busy}
              onValueChange={async (name) => {
                setError(undefined)
                try {
                  await api.selectVault(name)
                  onUnlocked()
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err))
                }
              }}
            >
              <SelectTrigger className="w-full" data-testid="unlock-vault-switcher" aria-label="Vault">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {state.vaults.map((v) => (
                  <SelectItem key={v} value={v}>
                    {v}
                    {v === state.default_vault ? ' (default)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="master">Master password</Label>
          <PasswordInput
            id="master"
            ref={input}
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
          {bio?.available && !bio.enabled && (
            <label className="text-muted-foreground flex items-center gap-2 pt-1 text-sm">
              <Checkbox checked={rememberBio} onCheckedChange={(v) => setRememberBio(v === true)} />
              Unlock with Touch ID next time
            </label>
          )}
        </div>
        <div className="flex gap-2">
          <Button type="submit" className="flex-1" disabled={busy || !password}>
            {busy ? <Loader2Icon className="animate-spin" /> : <LockOpenIcon />}
            Unlock
          </Button>
          {bio?.enabled && (
            <Button type="button" variant="outline" onClick={withTouchId} disabled={busy} aria-label="Unlock with Touch ID">
              <FingerprintIcon />
              Touch ID
            </Button>
          )}
        </div>
        <p className="text-muted-foreground text-xs leading-relaxed">
          Unlocking also lets your agents use secrets through <code>pkc run</code>, <code>pkc http</code>,{' '}
          <code>pkc totp</code> and <code>pkc mcp</code> until the vault locks.
        </p>
      </form>
    </div>
  )
}
