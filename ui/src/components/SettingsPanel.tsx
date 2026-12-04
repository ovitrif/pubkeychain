import { useEffect, useState } from 'react'
import { CheckIcon, CloudIcon, CopyIcon, DownloadIcon, FolderPlusIcon, ImagesIcon, KeyRoundIcon, Loader2Icon, LockKeyholeIcon, RotateCcwIcon, TerminalIcon, Trash2Icon } from 'lucide-react'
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
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { PasswordInput } from '@/components/PasswordInput'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { AddVaultDialog } from '@/components/AddVaultDialog'
import { StrengthBar } from '@/components/Brand'
import { ACCENTS, setAccentPref, setThemePref, useAccentPref, useThemePref, type ThemePref } from '@/lib/theme'
import { api, cliTool, copySecret, downloadBase64, external, touchId, type AppState, type CliToolStatus, type TouchIdStatus } from '@/lib/api'
import { cn } from '@/lib/utils'
import { fillMissingIcons } from '@/lib/icons'

const HOMESERVERS: Record<string, string> = {
  ufibwbmed6jeq9k4p583go95wofakh9fwpp4k734trq79pd9u1uy: 'Pubky staging',
  '8um71us3fyw6h8wbcxb5ar3rwusy1a6u49956ikzojg3gcwd1dty': 'Pubky production',
  '8pinxxgqs41n4aididenw5apqp1urfmzdztr8jt4abrkdn435ewo': 'Local testnet',
}

const THEMES: [ThemePref, string][] = [
  ['system', 'Auto'],
  ['light', 'Light'],
  ['dark', 'Dark'],
]

const TTLS = [
  ['900', '15 minutes'],
  ['3600', '1 hour'],
  ['28800', '8 hours'],
  ['86400', '1 day'],
  ['604800', '7 days'],
  ['0', 'Never'],
]

/** `last_sync` is "<unix seconds> (<outcome>)". */
function lastSync(s: string | null | undefined) {
  const at = Number(s?.split(' ')[0])
  return at ? `Last ${new Date(at * 1000).toLocaleTimeString(undefined, { timeStyle: 'short' })}` : 'Automatic'
}

function Item({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
      </div>
      <div className="min-w-0 sm:shrink-0">{children}</div>
    </div>
  )
}

/** Shown only where Touch ID works; turning it on asks for the master password once. */
function TouchIdItem() {
  const [bio, setBio] = useState<TouchIdStatus>()
  const [asking, setAsking] = useState(false)
  const [pw, setPw] = useState('')
  const [err, setErr] = useState<string>()
  const [busy, setBusy] = useState(false)
  const reload = () => touchId.status().then(setBio, () => {})
  useEffect(() => {
    reload()
  }, [])
  if (!bio?.available) return null

  async function toggle(on: boolean) {
    if (on) return setAsking(true)
    try {
      await touchId.disable()
      toast.success('Touch ID unlock is off')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    }
    reload()
  }

  async function enable(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr(undefined)
    try {
      await touchId.enable(pw)
      toast.success('Touch ID unlock is on')
      close()
      reload()
    } catch (x) {
      const msg = x instanceof Error ? x.message : String(x)
      setErr(msg.includes('Incorrect key') || msg.includes('wrong master password') ? 'Wrong master password' : msg)
    } finally {
      setBusy(false)
    }
  }

  function close() {
    setAsking(false)
    setPw('')
    setErr(undefined)
  }

  return (
    <>
      <Item title="Unlock with Touch ID" hint="Your master password still works">
        <Switch checked={bio.enabled} onCheckedChange={toggle} aria-label="Unlock with Touch ID" />
      </Item>
      <Dialog open={asking} onOpenChange={(o) => !o && close()}>
        <DialogContent>
          <DialogHeader><DialogTitle>Unlock with Touch ID</DialogTitle></DialogHeader>
          <form id="touch-id-form" className="space-y-2" onSubmit={enable}>
            <Label htmlFor="tid">Confirm with your master password</Label>
            <PasswordInput id="tid" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} />
            {err && <p className="text-destructive text-sm">{err}</p>}
          </form>
          <DialogFooter>
            <Button type="submit" form="touch-id-form" disabled={!pw || busy}>
              {busy && <Loader2Icon className="animate-spin" />}Turn on
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Shown only in the desktop app when `pkc` is bundled next to the executable. */
function CliToolItem() {
  const [status, setStatus] = useState<CliToolStatus>()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    cliTool.status().then(setStatus, () => {})
  }, [])

  if (!status?.bundled) return null

  async function toggle() {
    setBusy(true)
    try {
      const next = status?.installed ? await cliTool.uninstall() : await cliTool.install()
      setStatus(next)
      if (next.installed) {
        toast.success(`Installed pkc at ${next.installed_path}`)
      } else {
        toast.success('Removed pkc symlink')
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const hint = status.installed
    ? status.in_path
      ? `Installed at ${status.installed_path}`
      : `Installed at ${status.installed_path} (add its folder to PATH)`
    : `Install the pkc CLI at ${status.target_path} so terminal tools and agents can connect`

  return (
    <Item title="Command-line tool" hint={hint}>
      <Button variant="outline" size="sm" onClick={toggle} disabled={busy} data-testid="cli-tool-toggle">
        {busy ? <Loader2Icon className="animate-spin" /> : <TerminalIcon />}
        {status.installed ? 'Remove' : 'Install pkc'}
      </Button>
    </Item>
  )
}

export function SettingsPanel({ state, refresh }: { state: AppState; refresh: () => void }) {
  const theme = useThemePref()
  const accent = useAccentPref()
  const [phraseOpen, setPhraseOpen] = useState(false)
  const [pw, setPw] = useState('')
  const [phrase, setPhrase] = useState<string>()
  const [err, setErr] = useState<string>()
  const [fetching, setFetching] = useState(false)

  // Add/import vault, remove vault, backup, and profile reset
  const [newVaultOpen, setNewVaultOpen] = useState(false)
  const [removeVaultOpen, setRemoveVaultOpen] = useState(false)
  const [resetProfileOpen, setResetProfileOpen] = useState(false)
  const [exporting, setExporting] = useState(false)

  async function backupVault() {
    setExporting(true)
    try {
      const r = await api.exportVault()
      await downloadBase64(r.filename, r.b64)
      toast.success(`Saved backup ${r.filename}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setExporting(false)
    }
  }

  // Change master password dialog
  const [passwdOpen, setPasswdOpen] = useState(false)
  const [curPw, setCurPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [confirmPw, setConfirmPw] = useState('')
  const [passwdBusy, setPasswdBusy] = useState(false)
  const [passwdErr, setPasswdErr] = useState<string>()

  // Connect offline vault to Pubky homeserver dialog
  const [connectOpen, setConnectOpen] = useState(false)
  const [connectServer, setConnectServer] = useState<'production' | 'staging' | 'custom'>('production')
  const [connectCustom, setConnectCustom] = useState('')
  const [connectId, setConnectId] = useState<'new' | 'key' | 'phrase' | 'ring'>(state.identity === 'key' ? 'key' : 'ring')
  const [connectPhrase, setConnectPhrase] = useState('')
  const [connectInvite, setConnectInvite] = useState('')
  const [connectRing, setConnectRing] = useState<{ url: string; svg: string; pubky?: string; error?: string }>()
  const [connectCreatedPhrase, setConnectCreatedPhrase] = useState<string | null>(null)
  const [connectBusy, setConnectBusy] = useState(false)
  const [connectErr, setConnectErr] = useState<string>()

  const connectHs = connectServer === 'custom' ? connectCustom.trim() : connectServer

  useEffect(() => {
    if (!connectOpen || connectId !== 'ring' || !connectRing || connectRing.pubky || connectRing.error) return
    const t = setInterval(async () => {
      try {
        const r = await api.ringPoll()
        if (r.status === 'approved') setConnectRing((v) => v && { ...v, pubky: r.pubky })
        if (r.status === 'failed') setConnectRing((v) => v && { ...v, error: r.error })
      } catch {
        /* keep polling */
      }
    }, 1500)
    return () => clearInterval(t)
  }, [connectOpen, connectId, connectRing])

  async function startConnectRing() {
    setConnectErr(undefined)
    try {
      setConnectRing(await api.ringStart({ homeserver: connectHs, invite: connectInvite.trim() || undefined, connect: true }))
    } catch (e) {
      setConnectErr(e instanceof Error ? e.message : String(e))
    }
  }

  async function submitConnect(e: React.FormEvent) {
    e.preventDefault()
    setConnectBusy(true)
    setConnectErr(undefined)
    try {
      const r = await api.connect({
        homeserver: connectHs,
        identity: connectId,
        phrase: connectId === 'phrase' ? connectPhrase : undefined,
        invite: connectInvite.trim() || undefined,
      })
      toast.success(`Connected and synced (${r.sync})`)
      refresh()
      if (r.recovery_phrase) {
        setConnectCreatedPhrase(r.recovery_phrase)
      } else {
        setConnectOpen(false)
      }
    } catch (x) {
      setConnectErr(x instanceof Error ? x.message : String(x))
    } finally {
      setConnectBusy(false)
    }
  }

  async function submitPasswd(e: React.FormEvent) {
    e.preventDefault()
    if (newPw.length < 8) return setPasswdErr('Choose a master password of at least 8 characters')
    if (newPw !== confirmPw) return setPasswdErr('The new passwords differ')
    setPasswdBusy(true)
    setPasswdErr(undefined)
    try {
      const r = await api.passwd(curPw, newPw)
      if (r.sync_error) {
        toast.warning(`Master password changed locally, sync failed: ${r.sync_error}`)
      } else {
        toast.success(r.sync ? `Master password changed (${r.sync})` : 'Master password changed')
      }
      setPasswdOpen(false)
      setCurPw('')
      setNewPw('')
      setConfirmPw('')
      refresh()
    } catch (x) {
      setPasswdErr(x instanceof Error ? x.message : String(x))
    } finally {
      setPasswdBusy(false)
    }
  }

  async function fetchIcons() {
    setFetching(true)
    try {
      const n = await fillMissingIcons((await api.entries()).entries)
      toast.success(n ? `Added ${n} website icon${n === 1 ? '' : 's'}` : 'No new icons found')
    } finally {
      setFetching(false)
    }
  }

  async function set(key: string, value: string) {
    try {
      await api.setSetting(key, value)
      toast.success('Saved')
      refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    }
  }

  const hs = state.homeserver_key ?? state.homeserver ?? ''
  const isSynced = !!(state.synced || state.auto_sync)
  return (
    <div className="mx-auto max-w-3xl space-y-8 p-4 sm:p-8" data-testid="settings-panel">
      <h2 className="text-xl font-semibold">Settings</h2>

      <section className="space-y-1">
        <h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">Identity</h3>
        <div className="divide-y rounded-xl border px-4">
          <Item
            title="Pubky"
            hint={
              state.identity === 'ring'
                ? 'Signed in with Pubky Ring'
                : state.identity === 'key'
                  ? 'Secret key on this device'
                  : 'Local vault only — connect a Pubky identity anytime to sync'
            }
          >
            <div className="flex items-center gap-1.5">
              {state.pubky ? (
                <>
                  <code className="max-w-72 truncate text-xs" title={state.pubky} data-testid="settings-pubky">{state.pubky}</code>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Copy pubky"
                    onClick={() => navigator.clipboard.writeText(state.pubky ?? '').then(() => toast('Pubky copied'))}
                  >
                    <CopyIcon />
                  </Button>
                </>
              ) : (
                <span className="text-muted-foreground text-sm" data-testid="settings-pubky">Not connected</span>
              )}
            </div>
          </Item>
          <Item title="Homeserver" hint={isSynced ? state.remote_path : 'Not syncing; vault lives on this device only'}>
            {isSynced ? (
              <span className="text-sm">{HOMESERVERS[hs] ?? <code className="text-xs">{hs.slice(0, 16)}…</code>}</span>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setConnectErr(undefined)
                  setConnectRing(undefined)
                  setConnectCreatedPhrase(null)
                  setConnectId(state.identity === 'key' ? 'key' : 'ring')
                  setConnectOpen(true)
                }}
                data-testid="connect-homeserver"
              >
                <CloudIcon />Connect…
              </Button>
            )}
          </Item>
          {state.identity === 'key' && (
            <Item title="Recovery phrase" hint="Restores this identity here or in Pubky Ring">
              <Button variant="outline" size="sm" onClick={() => setPhraseOpen(true)}><KeyRoundIcon />Show</Button>
            </Item>
          )}
        </div>
      </section>

      <section className="space-y-1">
        <h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">Vault</h3>
        <div className="divide-y rounded-xl border px-4">
          <Item
            title="Vaults"
            hint={
              state.vaults && state.vaults.length > 1
                ? `Active: ${state.vault ?? 'main'}${state.default_vault ? `, default: ${state.default_vault}` : ''}`
                : 'Keep separate password vaults in this profile'
            }
          >
            <div className="flex flex-wrap items-center gap-2">
              {state.vaults && state.vaults.length > 1 && (
                <Select
                  value={state.vault ?? 'main'}
                  onValueChange={async (name) => {
                    if (name === state.vault) return
                    try {
                      await api.selectVault(name)
                      refresh()
                    } catch (e) {
                      toast.error(e instanceof Error ? e.message : String(e))
                    }
                  }}
                >
                  <SelectTrigger className="w-36" data-testid="settings-vault-select" aria-label="Active vault">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {state.vaults.map((v) => (
                      <SelectItem key={v} value={v}>
                        {v}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {state.vault && state.default_vault && state.vault !== state.default_vault && (
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid="set-default-vault"
                  onClick={async () => {
                    try {
                      await api.setDefaultVault(state.vault!)
                      toast.success(`${state.vault} is now the default vault`)
                      refresh()
                    } catch (e) {
                      toast.error(e instanceof Error ? e.message : String(e))
                    }
                  }}
                >
                  Make default
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                data-testid="new-vault"
                onClick={() => setNewVaultOpen(true)}
              >
                <FolderPlusIcon />Add vault…
              </Button>
              {state.vault && state.vault !== 'main' && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove vault ${state.vault}`}
                  data-testid="remove-vault"
                  onClick={() => setRemoveVaultOpen(true)}
                >
                  <Trash2Icon />
                </Button>
              )}
            </div>
          </Item>
          {isSynced && (
            <Item title="Sync" hint="Syncs automatically; offline changes merge when you reconnect">
              <span className="text-muted-foreground text-sm" data-testid="settings-sync">{lastSync(state.last_sync)}</span>
            </Item>
          )}
          <Item title="Appearance" hint="Auto follows your system">
            <div role="radiogroup" aria-label="Appearance" data-testid="theme" className="bg-muted inline-flex h-8 rounded-lg p-[3px]">
              {THEMES.map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={theme === v}
                  onClick={() => setThemePref(v)}
                  className={cn(
                    'text-foreground/60 hover:text-foreground focus-visible:ring-ring/50 rounded-md border border-transparent px-3 text-sm font-medium transition-all outline-none focus-visible:ring-[3px]',
                    theme === v && 'bg-background text-foreground dark:border-input dark:bg-input/30 shadow-sm',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </Item>
          <Item title="Accent color" hint="Synced across main window, mini mode, and menu-bar generator">
            <div role="radiogroup" aria-label="Accent color" data-testid="accent-picker" className="flex flex-wrap items-center gap-1.5">
              {ACCENTS.map((a) => {
                const on = accent === a.id
                return (
                  <button
                    key={a.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-label={a.label}
                    title={a.label}
                    onClick={() => setAccentPref(a.id)}
                    className={cn(
                      'focus-visible:ring-ring/50 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-all outline-none focus-visible:ring-[3px]',
                      on
                        ? 'border-primary/60 bg-primary/15 text-foreground shadow-xs'
                        : 'border-border bg-background/60 text-muted-foreground hover:text-foreground hover:bg-muted/70',
                    )}
                  >
                    <span
                      className="size-2.5 shrink-0 rounded-full ring-1 ring-black/15 dark:ring-white/20"
                      style={{ backgroundColor: a.swatch }}
                    />
                    {a.label}
                  </button>
                )
              })}
            </div>
          </Item>
          <TouchIdItem />
          <Item title="Master password" hint={isSynced ? 'Re-encrypts this vault and updates your synced copy' : 'Re-encrypts this local vault'}>
            <Button variant="outline" size="sm" onClick={() => { setPasswdErr(undefined); setPasswdOpen(true) }} data-testid="change-password">
              <LockKeyholeIcon />Change…
            </Button>
          </Item>
          <Item title="Lock after inactivity" hint="Applies to this app and to agents">
            {(() => {
              const cur = String(state.unlock_ttl_secs ?? 28800)
              const opts = TTLS.some(([v]) => v === cur)
                ? TTLS
                : [...TTLS, [cur, `${Math.max(1, Math.round(Number(cur) / 60))} min`] as [string, string]]
              return (
                <Select value={cur} onValueChange={(v) => set('unlock_ttl', v === '0' ? 'never' : `${v}s`)}>
                  <SelectTrigger className="w-36" aria-label="Lock after inactivity"><SelectValue /></SelectTrigger>
                  <SelectContent>{opts.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
                </Select>
              )
            })()}
          </Item>
          <Item title="Website icons" hint="Fetch the site icon for entries that have a website and no icon">
            <Button variant="outline" size="sm" onClick={fetchIcons} disabled={fetching} data-testid="fetch-icons">
              {fetching ? <Loader2Icon className="animate-spin" /> : <ImagesIcon />}Fetch missing
            </Button>
          </Item>
          <Item title="File & backup" hint="Standard KeePass file — open it in any KeePass app">
            <div className="flex flex-wrap items-center gap-1.5">
              <code className="max-w-full truncate text-xs sm:max-w-56" title={state.vault_path}>{state.vault_path}</code>
              {state.vault_path && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Copy vault path"
                  onClick={() => navigator.clipboard.writeText(state.vault_path ?? '').then(() => toast('Path copied'))}
                >
                  <CopyIcon />
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={backupVault} disabled={exporting} data-testid="backup-vault">
                {exporting ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />}Export backup
              </Button>
            </div>
          </Item>
          <Item title="Start over" hint="Back up your current vaults and return to setup">
            <Button variant="outline" size="sm" onClick={() => setResetProfileOpen(true)} data-testid="settings-start-over">
              <RotateCcwIcon />Start over…
            </Button>
          </Item>
        </div>
      </section>

      <section className="space-y-1">
        <h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">Agents</h3>
        <div className="divide-y rounded-xl border px-4">
          <CliToolItem />
          <Item title="One-time codes" hint="Allow agents to request 2FA codes while unlocked">
            <Switch checked={!!state.allow_totp} onCheckedChange={(v) => set('allow_totp', String(v))} aria-label="One-time codes" />
          </Item>
          <Item title="Restrict secrets to their website" hint="Only send a secret to its saved website unless other hosts are allowed">
            <Switch checked={!!state.bind_to_entry_host} onCheckedChange={(v) => set('bind_to_entry_host', String(v))} aria-label="Restrict secrets to their website" />
          </Item>
        </div>
      </section>

      <div className="text-muted-foreground flex items-center gap-3 text-xs">
        <span>Pubkeychain {state.version}</span>
        <span>{state.vault ?? 'main'}</span>
      </div>

      <AddVaultDialog open={newVaultOpen} onOpenChange={setNewVaultOpen} onCreated={refresh} />

      <AlertDialog open={removeVaultOpen} onOpenChange={setRemoveVaultOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove vault {state.vault} from this device?</AlertDialogTitle>
            <AlertDialogDescription>
              The local copy is removed (refused if it has unsynced changes). If synced to Pubky, the homeserver copy stays intact.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={async () => {
                if (!state.vault) return
                try {
                  await api.removeVault(state.vault)
                  toast.success(`Removed vault ${state.vault}`)
                  refresh()
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : String(e))
                }
              }}
            >
              Remove vault
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={resetProfileOpen} onOpenChange={setResetProfileOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Start setup over?</AlertDialogTitle>
            <AlertDialogDescription>
              Your current vaults and settings are safely backed up first (nothing is deleted), then Pubkeychain
              returns to setup.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                try {
                  const r = await api.resetProfile()
                  toast.success(`Previous vault backed up to ${r.backup_dir}`)
                  refresh()
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : String(e))
                }
              }}
            >
              Back up &amp; start over
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={phraseOpen} onOpenChange={(o) => { setPhraseOpen(o); if (!o) { setPhrase(undefined); setPw(''); setErr(undefined) } }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Recovery phrase</DialogTitle></DialogHeader>
          {phrase ? (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                {phrase.split(' ').map((w, i) => (
                  <div key={i} className="bg-muted rounded-lg px-3 py-2 font-mono text-sm">
                    <span className="text-muted-foreground mr-2 text-xs">{i + 1}</span>{w}
                  </div>
                ))}
              </div>
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => copySecret(phrase).then(() => toast('Copied; the clipboard clears in 30 s'))}
              >
                <CopyIcon />Copy recovery phrase
              </Button>
            </div>
          ) : (
            <form
              id="phrase-form"
              className="space-y-2"
              onSubmit={async (e) => {
                e.preventDefault()
                try { setPhrase((await api.phrase(pw)).phrase) } catch (x) { setErr(x instanceof Error ? x.message : String(x)) }
              }}
            >
              <Label htmlFor="pp">Confirm with your master password</Label>
              <PasswordInput id="pp" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} />
              {err && <p className="text-destructive text-sm">{err}</p>}
            </form>
          )}
          <DialogFooter>
            {!phrase && <Button type="submit" form="phrase-form" disabled={!pw}>Show</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={passwdOpen} onOpenChange={(o) => { setPasswdOpen(o); if (!o) { setCurPw(''); setNewPw(''); setConfirmPw(''); setPasswdErr(undefined) } }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Change master password</DialogTitle></DialogHeader>
          <form id="passwd-form" className="space-y-3" onSubmit={submitPasswd}>
            <div className="space-y-1.5">
              <Label htmlFor="pw-cur">Current master password</Label>
              <PasswordInput id="pw-cur" autoFocus autoComplete="current-password" value={curPw} onChange={(e) => setCurPw(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pw-new">New master password</Label>
              <PasswordInput id="pw-new" autoComplete="new-password" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
              {newPw && <StrengthBar password={newPw} />}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pw-confirm">Repeat new master password</Label>
              <PasswordInput id="pw-confirm" autoComplete="new-password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} />
              {confirmPw && confirmPw !== newPw && <p className="text-destructive text-xs">The passwords differ</p>}
            </div>
            {passwdErr && <p className="text-destructive text-sm" role="alert">{passwdErr}</p>}
          </form>
          <DialogFooter>
            <Button variant="ghost" type="button" onClick={() => setPasswdOpen(false)}>Cancel</Button>
            <Button type="submit" form="passwd-form" disabled={passwdBusy || !curPw || newPw.length < 8 || newPw !== confirmPw}>
              {passwdBusy && <Loader2Icon className="animate-spin" />}
              Update password
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={connectOpen}
        onOpenChange={(o) => {
          setConnectOpen(o)
          if (!o) {
            setConnectCreatedPhrase(null)
            setConnectErr(undefined)
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>{connectCreatedPhrase ? 'Save your recovery phrase' : 'Connect to a Pubky homeserver'}</DialogTitle></DialogHeader>
          {connectCreatedPhrase ? (
            <div className="space-y-4">
              <p className="text-muted-foreground text-sm">
                Your new Pubky identity is connected and syncing. Write these 12 words down — they restore your identity here or in Pubky Ring.
              </p>
              <div className="grid grid-cols-3 gap-2">
                {connectCreatedPhrase.split(' ').map((w, i) => (
                  <div key={i} className="bg-muted rounded-lg px-3 py-2 font-mono text-sm">
                    <span className="text-muted-foreground mr-2 text-xs">{i + 1}</span>{w}
                  </div>
                ))}
              </div>
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => copySecret(connectCreatedPhrase).then(() => toast('Copied; the clipboard clears in 30 s'))}
              >
                <CopyIcon />Copy recovery phrase
              </Button>
              <DialogFooter>
                <Button type="button" onClick={() => { setConnectCreatedPhrase(null); setConnectOpen(false) }}>Done</Button>
              </DialogFooter>
            </div>
          ) : (
          <>
          <form id="connect-form" className="space-y-4" onSubmit={submitConnect}>
            <div className="space-y-2">
              <Label>Homeserver</Label>
              <RadioGroup
                value={connectServer}
                onValueChange={(v) => { setConnectServer(v as typeof connectServer); setConnectRing(undefined) }}
                className="grid gap-1.5"
              >
                <Label htmlFor="chs-prod" className="flex cursor-pointer items-center gap-2 font-normal"><RadioGroupItem id="chs-prod" value="production" />Pubky production</Label>
                <Label htmlFor="chs-staging" className="flex cursor-pointer items-center gap-2 font-normal"><RadioGroupItem id="chs-staging" value="staging" />Pubky staging</Label>
                <Label htmlFor="chs-custom" className="flex cursor-pointer items-center gap-2 font-normal"><RadioGroupItem id="chs-custom" value="custom" />Custom homeserver key</Label>
              </RadioGroup>
              {connectServer === 'custom' && (
                <Input placeholder="Homeserver public key" value={connectCustom} onChange={(e) => setConnectCustom(e.target.value)} className="font-mono" />
              )}
            </div>

            <div className="space-y-2">
              <Label>Identity</Label>
              <RadioGroup
                value={connectId}
                onValueChange={(v) => { setConnectId(v as typeof connectId); setConnectRing(undefined) }}
                className="grid gap-1.5"
              >
                {state.identity === 'key' && (
                  <Label htmlFor="cid-key" className="flex cursor-pointer items-center gap-2 font-normal"><RadioGroupItem id="cid-key" value="key" />Use this device's identity key</Label>
                )}
                <Label htmlFor="cid-ring" className="flex cursor-pointer items-center gap-2 font-normal"><RadioGroupItem id="cid-ring" value="ring" />Sign in with Pubky Ring</Label>
                <Label htmlFor="cid-new" className="flex cursor-pointer items-center gap-2 font-normal"><RadioGroupItem id="cid-new" value="new" />Create a new identity</Label>
                <Label htmlFor="cid-phrase" className="flex cursor-pointer items-center gap-2 font-normal"><RadioGroupItem id="cid-phrase" value="phrase" />Restore with a 12-word recovery phrase</Label>
              </RadioGroup>
            </div>

            {connectId === 'phrase' && (
              <Textarea rows={2} placeholder="twelve words separated by spaces" value={connectPhrase} onChange={(e) => setConnectPhrase(e.target.value)} className="font-mono" />
            )}

            {connectId !== 'ring' && (
              <div className="space-y-1.5">
                <Label htmlFor="connect-invite">
                  Invite code {connectId !== 'new' && <span className="text-muted-foreground">(only for new accounts)</span>}
                </Label>
                <Input id="connect-invite" placeholder="XXXX-XXXX-XXXX" value={connectInvite} onChange={(e) => setConnectInvite(e.target.value)} className="font-mono" />
              </div>
            )}

            {connectId === 'ring' && (
              <div className="flex flex-col items-center gap-2 rounded-xl border p-4">
                {connectRing ? (
                  <>
                    <img src={`data:image/svg+xml;utf8,${encodeURIComponent(connectRing.svg)}`} alt="Pubky Ring QR code" className="size-44 rounded-lg bg-white p-2" />
                    {connectRing.pubky ? (
                      <p className="text-primary-ink flex items-center gap-1.5 text-sm"><CheckIcon className="size-4" />Approved in Ring</p>
                    ) : connectRing.error ? (
                      <p className="text-destructive text-sm">{connectRing.error}</p>
                    ) : (
                      <p className="text-muted-foreground flex items-center gap-1.5 text-xs"><Loader2Icon className="size-3.5 animate-spin" />Scan with Pubky Ring and approve</p>
                    )}
                    <a href={connectRing.url} onClick={external} className="text-muted-foreground text-xs underline">Open link on this device</a>
                  </>
                ) : (
                  <Button type="button" variant="outline" size="sm" onClick={startConnectRing}>Generate QR code</Button>
                )}
              </div>
            )}

            {connectErr && <p className="text-destructive text-sm" role="alert">{connectErr}</p>}
          </form>
          <DialogFooter>
            <Button variant="ghost" type="button" onClick={() => setConnectOpen(false)}>Cancel</Button>
            <Button
              type="submit"
              form="connect-form"
              disabled={
                connectBusy ||
                (connectServer === 'custom' && connectCustom.trim().length <= 40) ||
                (connectId === 'phrase' && connectPhrase.trim().split(/\s+/).length !== 12) ||
                (connectId === 'ring' && !connectRing?.pubky)
              }
            >
              {connectBusy && <Loader2Icon className="animate-spin" />}
              Connect and sync
            </Button>
          </DialogFooter>
          </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
