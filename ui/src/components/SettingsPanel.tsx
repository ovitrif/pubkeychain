import { useEffect, useState } from 'react'
import { ImagesIcon, KeyRoundIcon, Loader2Icon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { PasswordInput } from '@/components/PasswordInput'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { setThemePref, useThemePref, type ThemePref } from '@/lib/theme'
import { api, touchId, type AppState, type TouchIdStatus } from '@/lib/api'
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
    <div className="flex items-center justify-between gap-6 py-4">
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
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

export function SettingsPanel({ state, refresh }: { state: AppState; refresh: () => void }) {
  const theme = useThemePref()
  const [phraseOpen, setPhraseOpen] = useState(false)
  const [pw, setPw] = useState('')
  const [phrase, setPhrase] = useState<string>()
  const [err, setErr] = useState<string>()
  const [fetching, setFetching] = useState(false)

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
  return (
    <div className="mx-auto max-w-3xl space-y-8 p-8" data-testid="settings-panel">
      <h2 className="text-xl font-semibold">Settings</h2>

      <section className="space-y-1">
        <h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">Identity</h3>
        <div className="divide-y rounded-xl border px-4">
          <Item title="Pubky" hint={state.identity === 'ring' ? 'Signed in with Pubky Ring' : 'Secret key on this device'}>
            <code className="text-xs" data-testid="settings-pubky">{state.pubky ?? 'none'}</code>
          </Item>
          <Item title="Homeserver" hint={state.remote_path}>
            <span className="text-sm">{HOMESERVERS[hs] ?? <code className="text-xs">{hs.slice(0, 16)}…</code>}</span>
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
          {state.synced && (
            <Item title="Sync" hint="After every change and every minute; offline edits merge once you're back online">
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
          <TouchIdItem />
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
          <Item title="File" hint="A standard KDBX 4 file; open it in any KeePass app">
            <code className="text-xs">{state.vault_path}</code>
          </Item>
        </div>
      </section>

      <section className="space-y-1">
        <h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">Agents</h3>
        <div className="divide-y rounded-xl border px-4">
          <Item title="One-time codes" hint="Let agents get TOTP codes with pkc totp">
            <Switch checked={!!state.allow_totp} onCheckedChange={(v) => set('allow_totp', String(v))} aria-label="One-time codes" />
          </Item>
          <Item title="Bind secrets to their website" hint="pkc http only sends an entry's secret to its own website unless hosts are set">
            <Switch checked={!!state.bind_to_entry_host} onCheckedChange={(v) => set('bind_to_entry_host', String(v))} aria-label="Bind secrets to their website" />
          </Item>
        </div>
      </section>

      <p className="text-muted-foreground text-xs">pkc {state.version} · {state.shell} · {state.home}</p>

      <Dialog open={phraseOpen} onOpenChange={(o) => { setPhraseOpen(o); if (!o) { setPhrase(undefined); setPw(''); setErr(undefined) } }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Recovery phrase</DialogTitle></DialogHeader>
          {phrase ? (
            <div className="grid grid-cols-3 gap-2">
              {phrase.split(' ').map((w, i) => (
                <div key={i} className="bg-muted rounded-lg px-3 py-2 font-mono text-sm">
                  <span className="text-muted-foreground mr-2 text-xs">{i + 1}</span>{w}
                </div>
              ))}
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
    </div>
  )
}
