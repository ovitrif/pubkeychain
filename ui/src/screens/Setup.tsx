import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  CopyIcon,
  KeyRoundIcon,
  Loader2Icon,
  QrCodeIcon,
  RotateCcwIcon,
  SparklesIcon,
  UploadIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { PasswordInput } from '@/components/PasswordInput'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Textarea } from '@/components/ui/textarea'
import { Brand, StrengthBar } from '@/components/Brand'
import { api, copySecret, desktopLayout, external, fileToBase64 } from '@/lib/api'
import { cn } from '@/lib/utils'

type Step = 'welcome' | 'server' | 'identity' | 'vault' | 'password' | 'working' | 'done'

const SERVERS = [
  { id: 'production', label: 'Pubky production', hint: 'homeserver.pubky.app' },
  { id: 'staging', label: 'Pubky staging', hint: 'Test accounts and development' },
  { id: 'custom', label: 'Your own homeserver', hint: 'Paste its public key' },
  { id: 'local', label: 'This device only', hint: 'No sync or Pubky identity needed; connect later' },
]

type Outcome = { pubky: string | null; recovery_phrase: string | null; vault_source: string; sync: string | null }

function Choice({ value, title, hint, icon }: { value: string; title: string; hint: string; icon?: React.ReactNode }) {
  return (
    <Label
      htmlFor={`opt-${value}`}
      className="hover:bg-accent/40 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5 flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 font-normal"
    >
      <RadioGroupItem value={value} id={`opt-${value}`} className="mt-0.5" />
      <div className="flex-1 space-y-0.5">
        <div className="flex items-center gap-2 font-medium">
          {icon}
          {title}
        </div>
        <div className="text-muted-foreground text-sm">{hint}</div>
      </div>
    </Label>
  )
}

export function Setup({ onStart, onFinish }: { onStart: () => void; onFinish: () => void }) {
  const [step, setStep] = useState<Step>('welcome')
  const [server, setServer] = useState('production')
  const [customKey, setCustomKey] = useState('')
  const [identity, setIdentity] = useState<'new' | 'phrase' | 'ring'>('ring')
  const [phrase, setPhrase] = useState('')
  const [invite, setInvite] = useState('')
  const [ring, setRing] = useState<{ url: string; svg: string; pubky?: string; error?: string }>()
  const [importFile, setImportFile] = useState<File>()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string>()
  const [outcome, setOutcome] = useState<Outcome>()
  const [saved, setSaved] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const offline = server === 'local'
  const steps: Step[] = offline
    ? ['welcome', 'server', 'vault', 'password']
    : ['welcome', 'server', 'identity', 'vault', 'password']
  const homeserver = server === 'custom' ? customKey.trim() : offline ? 'production' : server
  const existing = (!offline && identity !== 'new') || !!importFile
  const idx = steps.indexOf(step)

  useEffect(() => setRing(undefined), [homeserver])

  useEffect(() => {
    if (step === 'identity' && identity === 'ring' && !offline && !ring) startRing()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, identity, offline, ring])

  useEffect(() => {
    if (!ring || ring.pubky || ring.error || identity !== 'ring') return
    const t = setInterval(async () => {
      try {
        const r = await api.ringPoll()
        if (r.status === 'approved') setRing((v) => v && { ...v, pubky: r.pubky })
        if (r.status === 'failed') setRing((v) => v && { ...v, error: r.error })
      } catch {
        /* keep polling */
      }
    }, 1500)
    return () => clearInterval(t)
  }, [ring, identity])

  async function startRing() {
    setError(undefined)
    try {
      onStart()
      setRing(await api.ringStart({ homeserver, invite: invite || undefined }))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  function canNext(): boolean {
    switch (step) {
      case 'server':
        return server !== 'custom' || customKey.trim().length > 40
      case 'identity':
        if (identity === 'phrase') return phrase.trim().split(/\s+/).length === 12
        if (identity === 'ring') return !!ring?.pubky
        return offline || true
      case 'password':
        return existing ? password.length > 0 : password.length >= 8 && password === confirm
      default:
        return true
    }
  }

  async function run() {
    setStep('working')
    setError(undefined)
    onStart()
    try {
      const out = await api.setup({
        homeserver,
        identity: offline ? 'none' : identity,
        phrase: !offline && identity === 'phrase' ? phrase : undefined,
        invite: !offline ? invite.trim() || undefined : undefined,
        password,
        import_b64: importFile ? await fileToBase64(importFile) : undefined,
        offline,
      })
      setOutcome(out)
      await api.unlock(password).catch(() => {})
      setPassword('')
      setConfirm('')
      setStep('done')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setStep('password')
    }
  }

  function next() {
    if (step === 'password') return run()
    setStep(steps[idx + 1])
  }

  return (
    <div className={cn('flex items-center justify-center', desktopLayout ? 'min-h-full pt-7 pb-2' : 'min-h-screen p-6')}>
      <div className={cn('w-full max-w-xl', !desktopLayout && 'bg-card surface glint rounded-2xl border border-transparent shadow-2xl shadow-black/10 dark:shadow-black/40')}>
        <div className="flex items-center justify-between border-b px-8 py-4">
          <Brand />
          {idx > 0 && (
            <div className="flex gap-1.5" aria-label={`step ${idx} of ${steps.length - 1}`}>
              {steps.slice(1).map((s, i) => (
                <div key={s} className={`h-1.5 w-8 rounded-full ${i < idx ? 'bg-primary' : 'bg-muted'}`} />
              ))}
            </div>
          )}
        </div>

        <div className="space-y-5 px-8 py-5">
          {step === 'welcome' && (
            <>
              <div className="space-y-3">
                <h1 className="text-2xl font-semibold tracking-tight">A keychain your agents can use, but never read</h1>
                <p className="text-muted-foreground leading-relaxed">
                  Pubkeychain keeps your passwords in a standard KeePass vault, encrypted on your device and synced
                  through your Pubky identity. You browse and edit it here; your AI agents get secrets injected into
                  commands and requests without ever seeing them.
                </p>
              </div>
              <ul className="text-muted-foreground grid gap-2 text-sm">
                <li className="flex gap-2"><CheckIcon className="text-primary-ink size-4 shrink-0" />Opens in KeePassXC, Strongbox and KeeWeb</li>
                <li className="flex gap-2"><CheckIcon className="text-primary-ink size-4 shrink-0" />Restore anywhere with a 12-word phrase or Pubky Ring</li>
                <li className="flex gap-2"><CheckIcon className="text-primary-ink size-4 shrink-0" />Works with any agent through the pkc CLI, or over MCP</li>
              </ul>
            </>
          )}

          {step === 'server' && (
            <>
              <div className="space-y-1">
                <h2 className="text-lg font-semibold">Where should your vault sync?</h2>
                <p className="text-muted-foreground text-sm">The homeserver only ever stores the encrypted file, in your private space.</p>
              </div>
              <RadioGroup value={server} onValueChange={setServer} className="gap-2">
                {SERVERS.map((s) => (
                  <Choice key={s.id} value={s.id} title={s.label} hint={s.hint} />
                ))}
              </RadioGroup>
              {server === 'custom' && (
                <Input placeholder="Homeserver public key" value={customKey} onChange={(e) => setCustomKey(e.target.value)} className="font-mono" />
              )}
            </>
          )}

          {step === 'identity' && (
            <>
              <div className="space-y-1">
                <h2 className="text-lg font-semibold">Your Pubky identity</h2>
                <p className="text-muted-foreground text-sm">It owns your vault on the homeserver.</p>
              </div>
              <RadioGroup value={identity} onValueChange={(v) => setIdentity(v as typeof identity)} className="gap-2">
                {!offline && (
                  <Choice value="ring" icon={<QrCodeIcon className="size-4" />} title="Sign in with Pubky Ring" hint="Scan a QR code; this device never holds your secret key" />
                )}
                <Choice value="new" icon={<SparklesIcon className="size-4" />} title="Create a new identity" hint="You get a 12-word recovery phrase that also works in Pubky Ring" />
                <Choice value="phrase" icon={<RotateCcwIcon className="size-4" />} title="Restore with a recovery phrase" hint="The same 12 words as your Pubky Ring backup" />
              </RadioGroup>
              {identity === 'phrase' && (
                <Textarea
                  placeholder="twelve words separated by spaces"
                  value={phrase}
                  onChange={(e) => setPhrase(e.target.value)}
                  className="font-mono"
                  rows={3}
                  aria-label="Recovery phrase"
                />
              )}
              {!offline && identity !== 'ring' && (
                <div className="space-y-2">
                  <Label htmlFor="invite">Invite code {identity === 'phrase' && <span className="text-muted-foreground">(only for a new account)</span>}</Label>
                  <Input id="invite" placeholder="XXXX-XXXX-XXXX" value={invite} onChange={(e) => setInvite(e.target.value)} className="font-mono" />
                </div>
              )}
              {identity === 'ring' && (
                <div className="flex flex-col items-center gap-2.5 rounded-xl border p-4">
                  {!ring && !error && <Loader2Icon className="text-muted-foreground size-6 animate-spin" />}
                  {!ring && error && (
                    <>
                      <p className="text-destructive text-sm">{error}</p>
                      <Button variant="outline" size="sm" onClick={startRing}>Try again</Button>
                    </>
                  )}
                  {ring && (
                    <>
                      <img src={`data:image/svg+xml;utf8,${encodeURIComponent(ring.svg)}`} alt="Pubky Ring QR code" className="size-44 rounded-lg bg-white p-2" />
                      {ring.pubky ? (
                        <p className="text-primary-ink flex items-center gap-2 text-sm"><CheckIcon className="size-4" />Approved in Ring</p>
                      ) : ring.error ? (
                        <p className="text-destructive text-sm">{ring.error}</p>
                      ) : (
                        <p className="text-muted-foreground flex items-center gap-2 text-sm"><Loader2Icon className="size-4 animate-spin" />Scan with Pubky Ring and approve</p>
                      )}
                      <a href={ring.url} onClick={external} className="text-muted-foreground text-xs underline">Open the link on this device</a>
                    </>
                  )}
                </div>
              )}
            </>
          )}

          {step === 'vault' && (
            <>
              <div className="space-y-1">
                <h2 className="text-lg font-semibold">Your vault</h2>
                <p className="text-muted-foreground text-sm">
                  {offline || identity === 'new'
                    ? 'Start empty, or bring a KeePass file you already use.'
                    : 'If this identity already has a vault on the homeserver it is downloaded. You can also import a KeePass file.'}
                </p>
              </div>
              <div className="flex items-center gap-3 rounded-xl border p-4">
                <UploadIcon className="text-muted-foreground size-5" />
                <div className="flex-1 text-sm">
                  {importFile ? <span className="font-medium">{importFile.name}</span> : <span className="text-muted-foreground">No file: {offline || identity === 'new' ? 'start with an empty vault' : 'use the synced vault or start empty'}</span>}
                </div>
                <input ref={fileRef} type="file" accept=".kdbx" className="hidden" data-testid="import-file" onChange={(e) => setImportFile(e.target.files?.[0])} />
                {importFile ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setImportFile(undefined)
                      if (fileRef.current) fileRef.current.value = ''
                    }}
                  >
                    Remove
                  </Button>
                ) : (
                  <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>Import .kdbx</Button>
                )}
              </div>
            </>
          )}

          {step === 'password' && (
            <>
              <div className="space-y-1">
                <h2 className="text-lg font-semibold">
                  {importFile ? `Unlock ${importFile.name}` : existing ? 'Vault password' : 'Choose a master password'}
                </h2>
                <p className="text-muted-foreground text-sm">
                  {importFile
                    ? `Enter the master password that unlocks ${importFile.name}.`
                    : existing
                      ? "Enter your synced vault's master password, or choose a new one if this identity doesn't have a vault yet."
                      : 'It encrypts your vault. It is never sent anywhere and cannot be recovered, so make it long and memorable.'}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="pw">Master password</Label>
                <PasswordInput
                  id="pw"
                  autoFocus
                  autoComplete={existing ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && canNext() && next()}
                />
                {!existing && <StrengthBar password={password} />}
              </div>
              {!existing && (
                <div className="space-y-2">
                  <Label htmlFor="pw2">Repeat it</Label>
                  <PasswordInput
                    id="pw2"
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && canNext() && next()}
                  />
                  {confirm && confirm !== password && <p className="text-destructive text-sm">The passwords differ</p>}
                </div>
              )}
              {error && <p className="text-destructive bg-destructive/10 rounded-lg p-3 text-sm" role="alert">{error}</p>}
            </>
          )}

          {step === 'working' && (
            <div className="flex flex-col items-center gap-4 py-10">
              <Loader2Icon className="text-primary-ink size-8 animate-spin" />
              <p className="text-muted-foreground text-sm">
                {importFile ? 'Importing your vault' : existing ? 'Opening your vault' : 'Creating your vault'}
                {offline ? '' : ' and syncing'}…
              </p>
            </div>
          )}

          {step === 'done' && outcome && (
            <>
              <div className="space-y-1">
                <h2 className="text-lg font-semibold">You're set</h2>
                <p className="text-muted-foreground text-sm">
                  Vault {outcome.vault_source === 'homeserver' ? 'restored from the homeserver' : outcome.vault_source === 'imported' ? 'imported' : 'created'}
                  {outcome.sync ? `, ${outcome.sync}` : outcome.pubky ? '' : ' locally. Connect a Pubky identity and homeserver anytime in Settings'}.
                </p>
              </div>
              {outcome.pubky && (
                <div className="space-y-1">
                  <Label>Your pubky</Label>
                  <div className="bg-muted flex items-center gap-2 rounded-lg p-3">
                    <p className="flex-1 font-mono text-xs break-all" data-testid="pubky">{outcome.pubky}</p>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Copy pubky"
                      onClick={() => navigator.clipboard.writeText(outcome.pubky ?? '').then(() => toast('Pubky copied'))}
                    >
                      <CopyIcon />
                    </Button>
                  </div>
                </div>
              )}
              {outcome.recovery_phrase && (
                <div className="space-y-3">
                  <Label className="flex items-center gap-2"><KeyRoundIcon className="size-4" />Recovery phrase</Label>
                  <div className="grid grid-cols-3 gap-2" data-testid="phrase">
                    {outcome.recovery_phrase.split(' ').map((w, i) => (
                      <div key={i} className="bg-muted rounded-lg px-3 py-2 font-mono text-sm">
                        <span className="text-muted-foreground mr-2 text-xs">{i + 1}</span>
                        {w}
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-between">
                    <Label className="flex items-center gap-2 text-sm font-normal">
                      <Checkbox checked={saved} onCheckedChange={(v) => setSaved(v === true)} />
                      I wrote it down. It restores this identity here or in Pubky Ring.
                    </Label>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label="Copy recovery phrase"
                      onClick={() => copySecret(outcome.recovery_phrase ?? '').then(() => toast('Copied; the clipboard clears in 30 s'))}
                    >
                      <CopyIcon />
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-between border-t px-8 py-4">
          {idx > 0 && step !== 'working' ? (
            <Button variant="ghost" className="-ml-2.5" onClick={() => setStep(steps[idx - 1])}>
              <ArrowLeftIcon />
              Back
            </Button>
          ) : (
            <span />
          )}
          {step === 'done' ? (
            <Button onClick={onFinish} disabled={!!outcome?.recovery_phrase && !saved}>
              Open my vault
              <ArrowRightIcon />
            </Button>
          ) : step !== 'working' ? (
            <Button onClick={next} disabled={!canNext()}>
              {step === 'welcome'
                ? 'Get started'
                : step === 'password'
                  ? importFile
                    ? 'Import vault'
                    : existing
                      ? 'Open vault'
                      : 'Create vault'
                  : 'Continue'}
              <ArrowRightIcon />
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
