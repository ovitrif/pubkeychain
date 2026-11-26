import { useState } from 'react'
import { Loader2Icon, PlusIcon, ShieldIcon, WandSparklesIcon, XIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Generator } from '@/components/Generator'
import { StrengthBar } from '@/components/Brand'
import { OtpField } from '@/components/OtpField'
import { EntryIcon, IconPicker } from '@/components/EntryIcon'
import { websiteIcon } from '@/lib/icons'
import { syncToast } from '@/components/EntryView'
import { api, type EntryDetail, type EntryInput, type Field } from '@/lib/api'

const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean)
const RESERVED_FIELDS = new Set(['Title', 'UserName', 'Password', 'URL', 'Notes', 'otp', 'pkc.cmds', 'pkc.hosts', 'pkc.reveal'])

/** A one-line field that grows to fit long or multiline values such as SSH keys. */
function SecretInput({ value, onChange, ...props }: { value: string; onChange: (v: string) => void; id?: string; 'aria-label'?: string }) {
  return (
    <Textarea
      {...props}
      rows={Math.min(8, value.split('\n').length)}
      className="max-h-48 min-h-9 flex-1 resize-none font-mono break-all"
      value={value}
      onChange={(x) => onChange(x.target.value)}
      autoComplete="off"
      spellCheck={false}
    />
  )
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

export function EntryEditor({
  open,
  initial,
  groups,
  canScanScreen,
  iconSrc,
  onClose,
  onSaved,
}: {
  open: boolean
  initial: EntryDetail | EntryInput
  groups: string[]
  canScanScreen: boolean
  iconSrc?: string | null
  onClose: () => void
  onSaved: (uuid: string) => void
}) {
  const [e, setE] = useState<EntryInput>(() => ({ ...blankEntry(), ...initial }))
  const [cmds, setCmds] = useState(initial.policy.cmds?.join(', ') ?? '')
  const [hosts, setHosts] = useState(initial.policy.hosts?.join(', ') ?? '')
  const [tags, setTags] = useState(initial.tags.join(', '))
  const [gen, setGen] = useState(false)
  const [busy, setBusy] = useState(false)
  /** A new icon (PNG base64), `null` to remove it, or `undefined` to keep the current one. */
  const [icon, setIcon] = useState<string | null>()
  const [picking, setPicking] = useState(false)
  const [error, setError] = useState<string>()
  const [conflict, setConflict] = useState(false)
  const expectedModified = 'modified' in initial ? initial.modified : null
  const set = <K extends keyof EntryInput>(k: K, v: EntryInput[K]) => setE((x) => ({ ...x, [k]: v }))
  const setField = (i: number, patch: Partial<Field>) =>
    set('fields', e.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)))

  async function save(force = false) {
    setError(undefined)
    setConflict(false)
    const seen = new Set<string>()
    for (const f of e.fields) {
      const name = f.name.trim()
      if (!name) {
        setError('Custom field names cannot be empty')
        return
      }
      if (RESERVED_FIELDS.has(name)) {
        setError(`"${name}" is a reserved field name; use the dedicated input instead`)
        return
      }
      if (seen.has(name)) {
        setError(`Duplicate custom field "${name}"`)
        return
      }
      seen.add(name)
    }
    setBusy(true)
    try {
      const r = await api.save({
        ...e,
        tags: list(tags),
        policy: { cmds: cmds.trim() ? list(cmds) : null, hosts: hosts.trim() ? list(hosts) : null, reveal: e.policy.reveal },
        expected_modified: expectedModified,
        force,
      })
      syncToast(`Saved ${e.title}`, r.sync)
      if (icon !== undefined) {
        await api.setIcon(r.uuid, icon)
      } else if (!iconSrc && e.url.trim()) {
        const url = e.url
        websiteIcon(url)
          .then((png) => api.setIcon(r.uuid, png))
          .then(() => window.dispatchEvent(new Event('pkc:icons')))
          .catch(() => {})
      }
      onSaved(r.uuid)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setConflict(msg.includes('CONFLICT:'))
      setError(msg.replace(/^CONFLICT:\s*/, ''))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="flex max-h-[90vh] flex-col overflow-hidden sm:max-w-2xl"
        data-testid="editor"
        onKeyDown={(ev) => {
          if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter' && !busy && e.title.trim()) {
            ev.preventDefault()
            save()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{e.uuid ? `Edit ${initial.title}` : 'New entry'}</DialogTitle>
        </DialogHeader>
        <div className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4">
        <div className="grid gap-4 pb-2 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="title">Title</Label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPicking(true)}
                className="hover:ring-primary/50 shrink-0 rounded-lg ring-1 ring-transparent transition"
                aria-label="Choose icon"
                title="Choose icon"
                data-testid="icon-button"
              >
                <EntryIcon src={icon === undefined ? iconSrc : icon} title={e.title} className="size-9" />
              </button>
              <Input id="title" autoFocus value={e.title} onChange={(x) => set('title', x.target.value)} placeholder="GitHub" />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="group">Group</Label>
            <Input id="group" list="groups" value={e.group} onChange={(x) => set('group', x.target.value)} placeholder="Work/Dev" />
            <datalist id="groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
          </div>
          <div className="space-y-2">
            <Label htmlFor="username">Username</Label>
            <Input id="username" value={e.username} onChange={(x) => set('username', x.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="url">Website</Label>
            <Input id="url" value={e.url} onChange={(x) => set('url', x.target.value)} placeholder="https://github.com" />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="password">Password</Label>
            <div className="flex gap-2">
              <SecretInput id="password" value={e.password} onChange={(v) => set('password', v)} />
              <Button variant="outline" onClick={() => setGen((g) => !g)}><WandSparklesIcon />Generate</Button>
            </div>
            {e.password && <StrengthBar password={e.password} />}
            {gen && (
              <div className="rounded-xl border p-4">
                <Generator onUse={(pw) => { set('password', pw); setGen(false) }} />
              </div>
            )}
          </div>
          <OtpField
            value={e.otp}
            canScanScreen={canScanScreen}
            onChange={(otp) => set('otp', otp)}
            onAccount={({ issuer, account }) =>
              setE((x) => ({ ...x, title: x.title || issuer || '', username: x.username || account || '' }))
            }
          />
          <div className="space-y-2 sm:col-span-2">
            <div className="flex items-center justify-between">
              <Label>Custom fields</Label>
              <Button variant="ghost" size="sm" onClick={() => set('fields', [...e.fields, { name: '', value: '', protected: true }])}>
                <PlusIcon />Add field
              </Button>
            </div>
            {e.fields.map((f, i) => (
              <div key={i} className="flex items-start gap-2">
                <Input aria-label="Field name" placeholder="api_key" value={f.name} onChange={(x) => setField(i, { name: x.target.value })} className="w-40" />
                <SecretInput aria-label="Field value" value={f.value} onChange={(v) => setField(i, { value: v })} />
                <Label className="text-muted-foreground flex h-9 items-center gap-1.5 text-xs font-normal" title="Protected fields are encrypted in memory and hidden by default">
                  <Switch checked={f.protected} onCheckedChange={(v) => setField(i, { protected: v })} />
                  secret
                </Label>
                <Button variant="ghost" size="icon-sm" className="mt-1" aria-label="Remove field" onClick={() => set('fields', e.fields.filter((_, j) => j !== i))}>
                  <XIcon />
                </Button>
              </div>
            ))}
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="notes">Notes</Label>
            <Textarea id="notes" rows={3} value={e.notes} onChange={(x) => set('notes', x.target.value)} />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="tags">Tags</Label>
            <Input id="tags" value={tags} onChange={(x) => setTags(x.target.value)} placeholder="work, infra" />
          </div>
          <div className="bg-muted/30 space-y-4 rounded-xl border p-4 sm:col-span-2">
            <h3 className="flex items-center gap-2 text-sm font-medium"><ShieldIcon className="text-primary-ink size-4" />Agent access</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="cmds">Only these commands</Label>
                <Input id="cmds" value={cmds} onChange={(x) => setCmds(x.target.value)} placeholder="gh, git (empty: any)" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="hosts">Only these hosts</Label>
                <Input id="hosts" value={hosts} onChange={(x) => setHosts(x.target.value)} placeholder="api.github.com, *.github.com" />
              </div>
            </div>
            <label className="flex items-center justify-between gap-3 border-t pt-3">
              <div>
                <p className="text-sm font-medium">Allow agents to read raw value</p>
                <p className="text-muted-foreground text-xs">Lets <code>pkc get</code> print this entry without the master password (<code>pkc.reveal</code>)</p>
              </div>
              <Switch
                checked={e.policy.reveal}
                onCheckedChange={(v) => set('policy', { ...e.policy, reveal: v })}
                aria-label="Allow agents to read raw value"
              />
            </label>
          </div>
        </div>
        </div>
        {error && (
          <div className="bg-destructive/10 text-destructive flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm" role="alert">
            <span>{error}</span>
            {conflict && (
              <Button variant="destructive" size="sm" onClick={() => save(true)} disabled={busy}>
                Overwrite anyway
              </Button>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" type="button" onClick={onClose}>Cancel</Button>
          <Button type="button" onClick={() => save(false)} disabled={busy || !e.title.trim()}>
            {busy && <Loader2Icon className="animate-spin" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
      <IconPicker
        open={picking}
        url={e.url}
        title={e.title}
        hasIcon={icon === undefined ? !!iconSrc : !!icon}
        onClose={() => setPicking(false)}
        onPick={setIcon}
      />
    </Dialog>
  )
}
