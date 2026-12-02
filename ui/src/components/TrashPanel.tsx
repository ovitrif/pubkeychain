import { useCallback, useEffect, useState } from 'react'
import { RotateCcwIcon, Trash2Icon } from 'lucide-react'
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
import { EntryIcon } from '@/components/EntryIcon'
import { syncToast } from '@/lib/helpers'
import { api, type EntryInfo } from '@/lib/api'

export function TrashPanel({ onChanged }: { onChanged: () => void }) {
  const [entries, setEntries] = useState<EntryInfo[]>([])
  const [icons, setIcons] = useState<Record<string, string>>({})
  const [purging, setPurging] = useState<EntryInfo | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const r = await api.trash()
      setEntries(r.entries)
      setIcons(r.icons ?? {})
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    let live = true
    void api.trash().then(
      (r) => {
        if (!live) return
        setEntries(r.entries)
        setIcons(r.icons ?? {})
      },
      (e) => {
        if (live) toast.error(e instanceof Error ? e.message : String(e))
      },
    )
    return () => {
      live = false
    }
  }, [])

  async function restore(e: EntryInfo) {
    setBusy(true)
    try {
      const r = await api.trashRestore(e.uuid)
      syncToast(`Restored ${e.title}`, r.sync)
      await load()
      onChanged()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function purge(e: EntryInfo) {
    setBusy(true)
    try {
      const r = await api.trashDelete(e.uuid)
      syncToast(`Permanently deleted ${e.title}`, r.sync)
      setPurging(null)
      await load()
      onChanged()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4 sm:p-8" data-testid="trash-panel">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold">Trash</h2>
        <p className="text-muted-foreground text-sm">
          Deleted entries sit in the KeePass Recycle Bin until you restore them or delete them permanently.
        </p>
      </div>

      {entries.length === 0 ? (
        <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-xl border py-16 text-sm">
          <Trash2Icon className="size-6 opacity-40" />
          Trash is empty
        </div>
      ) : (
        <div className="divide-y rounded-xl border">
          {entries.map((e) => (
            <div key={e.uuid} className="flex items-center gap-3 px-4 py-3" data-testid="trash-item">
              <EntryIcon src={e.icon && icons[e.icon]} title={e.title} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{e.title}</p>
                <p className="text-muted-foreground truncate text-xs">{e.username || e.url || '—'}</p>
              </div>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => restore(e)}>
                <RotateCcwIcon />
                Restore
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={busy}
                aria-label={`Delete ${e.title} permanently`}
                onClick={() => setPurging(e)}
              >
                <Trash2Icon />
              </Button>
            </div>
          ))}
        </div>
      )}

      <AlertDialog open={!!purging} onOpenChange={(o) => !o && setPurging(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {purging?.title} permanently?</AlertDialogTitle>
            <AlertDialogDescription>This removes the entry and its history from the vault permanently and cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => purging && purge(purging)}>
              Delete permanently
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
