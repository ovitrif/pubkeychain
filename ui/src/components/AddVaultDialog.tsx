import { useRef, useState } from 'react'
import { Loader2Icon, UploadIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/PasswordInput'
import { StrengthBar } from '@/components/Brand'
import { api, fileToBase64 } from '@/lib/api'

export function AddVaultDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: () => void
}) {
  const [name, setName] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [imp, setImp] = useState<{ name: string; b64: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string>()
  const fileRef = useRef<HTMLInputElement>(null)

  function reset() {
    setName('')
    setPw('')
    setPw2('')
    setImp(null)
    setErr(undefined)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const clean = name.trim()
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(clean)) {
      return setErr('Use 1–32 letters, digits, - or _')
    }
    if (!imp && pw.length < 8) {
      return setErr('Choose a master password of at least 8 characters')
    }
    if (!imp && pw !== pw2) {
      return setErr('The passwords differ')
    }
    setBusy(true)
    setErr(undefined)
    try {
      const r = await api.createVault({
        name: clean,
        password: pw,
        import_b64: imp?.b64,
        select: true,
      })
      toast.success(r.sync ? `Vault ${r.name} ready · ${r.sync}` : `Vault ${r.name} ready`)
      onOpenChange(false)
      reset()
      onCreated()
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o)
        if (!o) reset()
      }}
    >
      <DialogContent data-testid="add-vault-dialog">
        <DialogHeader>
          <DialogTitle>{imp ? 'Import vault' : 'Add vault'}</DialogTitle>
        </DialogHeader>
        <form id="add-vault-form" className="space-y-3" onSubmit={submit}>
          <div className="space-y-1.5">
            <Label htmlFor="av-name">Vault name</Label>
            <Input
              id="av-name"
              autoFocus
              placeholder="work"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="av-pw">{imp ? `Master password for ${imp.name}` : 'Master password'}</Label>
            <PasswordInput
              id="av-pw"
              autoComplete={imp ? 'current-password' : 'new-password'}
              value={pw}
              onChange={(e) => setPw(e.target.value)}
            />
            {!imp && pw && <StrengthBar password={pw} />}
          </div>
          {!imp && (
            <div className="space-y-1.5">
              <Label htmlFor="av-pw2">Repeat master password</Label>
              <PasswordInput
                id="av-pw2"
                autoComplete="new-password"
                value={pw2}
                onChange={(e) => setPw2(e.target.value)}
              />
              {pw2 && pw2 !== pw && <p className="text-destructive text-xs">The passwords differ</p>}
            </div>
          )}
          <div className="flex items-center justify-between gap-2 pt-1">
            <input
              ref={fileRef}
              type="file"
              accept=".kdbx"
              hidden
              data-testid="add-vault-file"
              onChange={async (e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (!f) return
                const b64 = await fileToBase64(f)
                setImp({ name: f.name, b64 })
                if (!name.trim()) {
                  const stem = f.name.replace(/\.kdbx$/i, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 32)
                  if (stem && stem !== 'main') setName(stem)
                }
              }}
            />
            <Button type="button" variant="ghost" size="sm" className="-ml-2.5" onClick={() => fileRef.current?.click()}>
              <UploadIcon />
              {imp ? `Importing ${imp.name}` : 'Import KeePass file (optional)'}
            </Button>
            {imp && (
              <Button type="button" variant="ghost" size="xs" onClick={() => setImp(null)}>
                Clear
              </Button>
            )}
          </div>
          {err && <p className="text-destructive text-sm" role="alert">{err}</p>}
        </form>
        <DialogFooter>
          <Button variant="ghost" type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="add-vault-form"
            disabled={busy || !name.trim() || !pw || (!imp && (pw.length < 8 || pw !== pw2))}
          >
            {busy && <Loader2Icon className="animate-spin" />}
            {imp ? 'Import vault' : 'Create vault'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
