import { useEffect, useRef, useState } from 'react'
import { DatabaseIcon, FingerprintIcon, FolderPlusIcon, LockOpenIcon, Loader2Icon, RotateCcwIcon } from 'lucide-react'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { PasswordInput } from '@/components/PasswordInput'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { AddVaultDialog } from '@/components/AddVaultDialog'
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
  const [addOpen, setAddOpen] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const prompted = useRef(false)
  const vaultName = state.vault ?? 'main'
  const vaultFile = state.vault_path?.split(/[\\/]/).pop() ?? 'vault.kdbx'
  const vaults = state.vaults && state.vaults.length > 0 ? state.vaults : [vaultName]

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
    <div className={cn('flex items-center justify-center', desktopLayout ? 'min-h-full pt-8 pb-2' : 'min-h-screen p-6')}>
      <form
        onSubmit={submit}
        className={cn(
          'w-full max-w-sm',
          desktopLayout
            ? 'space-y-4 px-7 py-5'
            : 'bg-card surface glint space-y-5 rounded-2xl border border-transparent p-7 shadow-2xl shadow-black/10 dark:shadow-black/40',
        )}
      >
        <Brand />
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">Unlock {vaultName}</h1>
          <p className="text-muted-foreground text-sm">
            {state.pubky ? <span className="font-mono">{shortPubky(state.pubky)}</span> : 'Local vault'}
            {' · '}
            <span className="font-mono text-xs" title={state.vault_path}>{vaultFile}</span>
            {state.agent.running && !state.agent.hosted && ' · agent running'}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label>Database</Label>
          <Select
            value={vaultName}
            disabled={busy}
            onValueChange={async (name) => {
              if (name === '__add__') {
                setAddOpen(true)
                return
              }
              setError(undefined)
              try {
                await api.selectVault(name)
                onUnlocked()
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err))
              }
            }}
          >
            <SelectTrigger className="w-full" data-testid="unlock-vault-switcher" aria-label="Database">
              <div className="flex min-w-0 items-center gap-2">
                <DatabaseIcon className="text-muted-foreground size-3.5 shrink-0" />
                <SelectValue />
              </div>
            </SelectTrigger>
            <SelectContent>
              {vaults.map((v) => (
                <SelectItem key={v} value={v}>
                  {v}
                  {v === state.default_vault && vaults.length > 1 ? ' (default)' : ''}
                </SelectItem>
              ))}
              <SelectSeparator />
              <SelectItem value="__add__">+ Add or import vault…</SelectItem>
            </SelectContent>
          </Select>
        </div>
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
        <div className="flex items-center justify-between gap-2 border-t pt-3">
          <Button type="button" variant="ghost" size="xs" className="text-muted-foreground -ml-2" disabled={busy} onClick={() => setAddOpen(true)} data-testid="unlock-add-vault">
            <FolderPlusIcon />Add vault…
          </Button>
          <Button type="button" variant="ghost" size="xs" className="text-muted-foreground -mr-2" disabled={busy} onClick={() => setResetOpen(true)} data-testid="unlock-start-over">
            <RotateCcwIcon />Start over…
          </Button>
        </div>
        <p className="text-muted-foreground text-xs leading-relaxed">
          Unlocking also lets your agents use secrets through <code>pkc run</code>, <code>pkc http</code>,{' '}
          <code>pkc totp</code> and <code>pkc mcp</code> until the vault locks.
        </p>
      </form>

      <AddVaultDialog open={addOpen} onOpenChange={setAddOpen} onCreated={onUnlocked} />

      <AlertDialog open={resetOpen} onOpenChange={setResetOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive current vaults and start setup over?</AlertDialogTitle>
            <AlertDialogDescription>
              Your current config and KDBX files are moved safely into a timestamped backup folder inside{' '}
              <code className="break-all">{state.home}/backups</code> (nothing is deleted), then Pubkeychain returns to
              the setup wizard so you can open another database or set up a new Pubky identity.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                try {
                  const r = await api.resetProfile()
                  toast.success(`Previous vault archived to ${r.backup_dir}`)
                  onUnlocked()
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : String(err))
                }
              }}
            >
              Archive &amp; start over
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
