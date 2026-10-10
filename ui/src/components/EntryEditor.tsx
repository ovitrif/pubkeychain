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
import { syncToast } from '@/components/EntryView'
import { api, type EntryDetail, type EntryInput, type Field } from '@/lib/api'

const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean)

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
  onClose,
  onSaved,
}: {
  open: boolean
  initial: EntryDetail | EntryInput
  groups: string[]
  onClose: () => void
  onSaved: (uuid: string) => void
}) {
  const [e, setE] = useState<EntryInput>(() => ({ ...blankEntry(), ...initial }))
  const [cmds, setCmds] = useState(initial.policy.cmds?.join(', ') ?? '')
  const [hosts, setHosts] = useState(initial.policy.hosts?.join(', ') ?? '')
  const [tags, setTags] = useState(initial.tags.join(', '))
  const [gen, setGen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const set = <K extends keyof EntryInput>(k: K, v: EntryInput[K]) => setE((x) => ({ ...x, [k]: v }))
  const setField = (i: number, patch: Partial<Field>) =>
    set('fields', e.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)))

  async function save() {
    setBusy(true)
    setError(undefined)
    try {
      const r = await api.save({
        ...e,
        tags: list(tags),
        policy: { cmds: cmds.trim() ? list(cmds) : null, hosts: hosts.trim() ? list(hosts) : null, reveal: e.policy.reveal },
      })
      syncToast(`Saved ${e.title}`, r.sync)
      onSaved(r.uuid)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="editor">
        <DialogHeader>
          <DialogTitle>{e.uuid ? `Edit ${initial.title}` : 'New entry'}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="title">Title</Label>
            <Input id="title" autoFocus value={e.title} onChange={(x) => set('title', x.target.value)} placeholder="GitHub" />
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
              <Input id="password" type="text" className="font-mono" value={e.password} onChange={(x) => set('password', x.target.value)} autoComplete="off" spellCheck={false} />
              <Button variant="outline" onClick={() => setGen((g) => !g)}><WandSparklesIcon />Generate</Button>
            </div>
            {e.password && <StrengthBar password={e.password} />}
            {gen && (
              <div className="rounded-xl border p-4">
                <Generator onUse={(pw) => { set('password', pw); setGen(false) }} />
              </div>
            )}
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="otp">One-time code (TOTP)</Label>
            <Input id="otp" className="font-mono" value={e.otp} onChange={(x) => set('otp', x.target.value)} placeholder="otpauth://totp/… or a base32 secret" />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <div className="flex items-center justify-between">
              <Label>Custom fields</Label>
              <Button variant="ghost" size="sm" onClick={() => set('fields', [...e.fields, { name: '', value: '', protected: true }])}>
                <PlusIcon />Add field
              </Button>
            </div>
            {e.fields.map((f, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input aria-label="Field name" placeholder="api_key" value={f.name} onChange={(x) => setField(i, { name: x.target.value })} className="w-40" />
                <Input aria-label="Field value" className="flex-1 font-mono" value={f.value} onChange={(x) => setField(i, { value: x.target.value })} />
                <Label className="text-muted-foreground flex items-center gap-1.5 text-xs font-normal" title="Protected fields are encrypted in memory and hidden by default">
                  <Switch checked={f.protected} onCheckedChange={(v) => setField(i, { protected: v })} />
                  secret
                </Label>
                <Button variant="ghost" size="icon-sm" aria-label="Remove field" onClick={() => set('fields', e.fields.filter((_, j) => j !== i))}>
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
            <h3 className="flex items-center gap-2 text-sm font-medium"><ShieldIcon className="text-primary size-4" />Agent access</h3>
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
            <Label className="flex items-center justify-between gap-4 font-normal">
              <span>
                Let agents read the value
                <span className="text-muted-foreground block text-xs">Off keeps it injection-only: agents can use it but never see it.</span>
              </span>
              <Switch checked={e.policy.reveal} onCheckedChange={(v) => set('policy', { ...e.policy, reveal: v })} />
            </Label>
          </div>
        </div>
        {error && <p className="text-destructive text-sm" role="alert">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy || !e.title.trim()}>
            {busy && <Loader2Icon className="animate-spin" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
