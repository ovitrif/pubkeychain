import { useEffect, useState } from 'react'
import { ChevronDownIcon, HistoryIcon, RotateCcwIcon } from 'lucide-react'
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
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Row } from '@/components/EntryView'
import { syncToast } from '@/lib/helpers'
import { cn } from '@/lib/utils'
import { api, type EntryDetail, type Version } from '@/lib/api'

type Change = { what: string; from?: string; to?: string }

/** What changed going from `before` to `after`; secret values are named, never shown. */
function changes(before: Version, after: Version): Change[] {
  const out: Change[] = []
  const plain = (label: string, a: string, b: string) => {
    if (a === b) return
    if (!a) out.push({ what: `${label} added`, to: b })
    else if (!b) out.push({ what: `${label} removed`, from: a })
    else out.push({ what: label, from: a, to: b })
  }
  const secret = (label: string, a: string, b: string) => {
    if (a === b) return
    out.push({ what: !a ? `${label} added` : !b ? `${label} removed` : `${label} changed` })
  }
  plain('Title', before.title, after.title)
  plain('Username', before.username, after.username)
  secret('Password', before.password, after.password)
  plain('Website', before.url, after.url)
  secret('TOTP', before.otp, after.otp)
  if (before.notes !== after.notes) out.push({ what: !before.notes ? 'Notes added' : !after.notes ? 'Notes removed' : 'Notes changed' })
  const names = new Set([...before.fields, ...after.fields].map((f) => f.name))
  for (const name of [...names].sort()) {
    const a = before.fields.find((f) => f.name === name)
    const b = after.fields.find((f) => f.name === name)
    if (a?.protected || b?.protected) secret(name, a?.value ?? '', b?.value ?? '')
    else plain(name, a?.value ?? '', b?.value ?? '')
  }
  return out
}

const when = (t: string | null) =>
  t ? new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Unknown date'

function Changes({ list }: { list: Change[] | null }) {
  if (!list) return <p className="text-muted-foreground text-xs">Earliest kept version</p>
  if (!list.length) return <p className="text-muted-foreground text-xs">No field changes (icon, tags or attachments)</p>
  return (
    <ul className="space-y-0.5 text-xs">
      {list.map((c) => (
        <li key={c.what} className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
          <span className="font-medium">{c.what}</span>
          {c.from !== undefined && <span className="text-muted-foreground truncate line-through">{c.from}</span>}
          {c.from !== undefined && c.to !== undefined && <span className="text-muted-foreground">→</span>}
          {c.to !== undefined && <span className="truncate">{c.to}</span>}
        </li>
      ))}
    </ul>
  )
}

function VersionCard({ version, previous, current, onRestore }: { version: Version; previous?: Version; current?: boolean; onRestore?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={cn('rounded-lg border p-3', current && 'border-primary/40 bg-primary/5')} data-testid="version">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="text-sm font-medium">
            {when(version.modified)}
            {current && <span className="text-primary-ink ml-2 text-xs">Current</span>}
          </div>
          <Changes list={previous ? changes(previous, version) : null} />
        </div>
        <Button variant="ghost" size="icon-sm" aria-label={open ? 'Hide fields' : 'Show fields'} onClick={() => setOpen((o) => !o)}>
          <ChevronDownIcon className={cn('transition-transform', open && 'rotate-180')} />
        </Button>
        {onRestore && (
          <Button variant="outline" size="sm" onClick={onRestore}>
            <RotateCcwIcon />
            Restore
          </Button>
        )}
      </div>
      {open && (
        <div className="mt-2 border-t pt-1">
          <Row label="Title" value={version.title} />
          <Row label="Username" value={version.username} mono />
          <Row label="Password" value={version.password} secret />
          <Row label="Website" value={version.url} />
          <Row label="TOTP" value={version.otp} secret />
          <Row label="Notes" value={version.notes} />
          {version.fields.map((f) => (
            <Row key={f.name} label={f.name} value={f.value} secret={f.protected} mono />
          ))}
        </div>
      )}
    </div>
  )
}

/** The entry's earlier versions with what each edit changed, and a way back to any of them. */
export function EntryHistory({ entry, open, onOpenChange, onChanged }: { entry: EntryDetail; open: boolean; onOpenChange: (o: boolean) => void; onChanged: () => void }) {
  const [versions, setVersions] = useState<Version[] | null>(null)
  const [restoring, setRestoring] = useState<{ version: Version; index: number } | null>(null)

  useEffect(() => {
    if (!open) return
    let live = true
    api.history(entry.uuid)
      .then((r) => live && setVersions(r.versions))
      .catch((e) => live && toast.error(e instanceof Error ? e.message : String(e)))
    return () => {
      live = false
    }
  }, [open, entry.uuid, entry.modified])

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><HistoryIcon className="size-4" />History of {entry.title}</DialogTitle>
            <DialogDescription>Every edit keeps the version before it, on this device and after sync merges.</DialogDescription>
          </DialogHeader>
          {versions && (
            <div className="space-y-2">
              <VersionCard version={entry} previous={versions[0]} current />
              {versions.map((v, i) => (
                <VersionCard key={`${v.modified ?? 'none'}-${i}`} version={v} previous={versions[i + 1]} onRestore={() => setRestoring({ version: v, index: i })} />
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!restoring} onOpenChange={(o) => !o && setRestoring(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restore the version from {when(restoring?.version.modified ?? null)}?</AlertDialogTitle>
            <AlertDialogDescription>Its fields replace the current ones (agent policies stay unchanged). The current version stays in the history.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                if (!restoring) return
                try {
                  syncToast('Version restored', (await api.restore(entry.uuid, restoring.version.modified, restoring.index)).sync)
                  setRestoring(null)
                  onOpenChange(false)
                  onChanged()
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : String(e))
                }
              }}
            >
              Restore
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
