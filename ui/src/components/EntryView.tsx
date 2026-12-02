import { useRef, useState } from 'react'
import {
  BotIcon,
  ChevronDownIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  HistoryIcon,
  EyeIcon,
  EyeOffIcon,
  PaperclipIcon,
  PencilIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react'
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
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { TotpCode } from '@/components/Totp'
import { EntryIcon } from '@/components/EntryIcon'
import { EntryHistory } from '@/components/EntryHistory'
import { cn } from '@/lib/utils'
import { api, copySecret, downloadBase64, external, fileToBase64, type EntryDetail } from '@/lib/api'
import { syncToast, useTotp } from '@/lib/helpers'


const shq = (s: string) => (/^[\w@%+=:,./#-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`)

export function Row({
  label,
  value,
  secret,
  mono,
  href,
  testid,
}: {
  label: string
  value: string
  secret?: boolean
  mono?: boolean
  href?: string
  testid?: string
}) {
  const [shown, setShown] = useState(false)
  if (!value) return null
  return (
    <div className="group grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-start gap-3 py-2 @lg:grid-cols-[7.5rem_minmax(0,1fr)_auto]">
      <div className="text-muted-foreground truncate pt-1.5 text-sm">{label}</div>
      <div
        className={cn('min-w-0 pt-1.5 text-sm', (mono || secret) && 'font-mono', href || (secret && !shown) ? 'truncate' : 'max-h-64 overflow-y-auto break-all whitespace-pre-wrap')}
        data-testid={testid}
      >
        {secret && !shown ? '••••••••••••' : href ? (
          <a href={href} onClick={external} className="hover:underline">{value}</a>
        ) : value}
      </div>
      <div className="flex opacity-60 group-hover:opacity-100">
        {secret && (
          <Button variant="ghost" size="icon-sm" onClick={() => setShown((s) => !s)} aria-label={shown ? `Hide ${label}` : `Show ${label}`}>
            {shown ? <EyeOffIcon /> : <EyeIcon />}
          </Button>
        )}
        {href && (
          <Button variant="ghost" size="icon-sm" asChild aria-label="Open">
            <a href={href} onClick={external}><ExternalLinkIcon /></a>
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Copy ${label}`}
          onClick={() =>
            (secret ? copySecret(value) : navigator.clipboard.writeText(value))
              .then(() => toast(`${label} copied${secret ? '; the clipboard clears in 30 s' : ''}`))
              .catch(() => toast.error('Could not copy to clipboard'))
          }
        >
          <CopyIcon />
        </Button>
      </div>
    </div>
  )
}

function refFor(path: string, field?: string) {
  return field ? `${path}#${field}` : path
}

function safeUrl(raw: string): URL | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  try {
    const u = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : undefined
  } catch {
    return undefined
  }
}

export function EntryView({
  entry,
  iconSrc,
  inline,
  bindToEntryHost,
  onEdit,
  onChanged,
  onDeleted,
}: {
  entry: EntryDetail
  iconSrc?: string | null
  /** Rendered under its list row (mini mode): grows with its content instead of filling the pane. */
  inline?: boolean
  bindToEntryHost: boolean
  onEdit: () => void
  onChanged: () => void
  onDeleted: () => void
}) {
  const totp = useTotp(entry.uuid, !!entry.otp)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [cmdsOpen, setCmdsOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const parsedUrl = safeUrl(entry.url)
  const href = parsedUrl?.href
  const mainSecret = entry.password ? undefined : entry.fields.find((f) => f.protected)?.name

  async function upload(file: File) {
    try {
      const r = await api.attach(entry.uuid, file.name, await fileToBase64(file))
      syncToast(`Attached ${file.name}`, r.sync)
      onChanged()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div className={cn('@container flex flex-col', !inline && 'h-full')} data-testid="entry-view">
      <div className={cn('hairline-b flex items-start justify-between gap-4 border-b bg-linear-to-b from-primary/[0.06] to-transparent px-4 @lg:px-6', inline ? 'py-3' : 'py-5')}>
        <div className="flex min-w-0 items-center gap-3">
        <EntryIcon src={iconSrc} title={entry.title} className={inline ? 'size-10' : 'size-12 rounded-xl'} />
        <div className="min-w-0">
          <p className="text-muted-foreground truncate text-xs">{entry.group || 'Root'}</p>
          <h2 className="truncate text-xl font-semibold" data-testid="entry-title">{entry.title}</h2>
          {entry.tags.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {entry.tags.map((t) => <Badge key={t} variant="secondary">{t}</Badge>)}
            </div>
          )}
        </div>
        </div>
        <div className="flex gap-1">
          <Button variant="outline" size="sm" onClick={onEdit}><PencilIcon />Edit</Button>
          <Button variant="ghost" size="icon-sm" onClick={() => setConfirmDelete(true)} aria-label="Delete"><Trash2Icon /></Button>
        </div>
      </div>

      <div className={cn('flex-1 space-y-6 px-4 py-4 @lg:px-6', !inline && 'overflow-y-auto')}>
        <div className="divide-y">
          <Row label="Username" value={entry.username} testid="username" />
          <Row label="Password" value={entry.password} secret testid="password" />
          {entry.otp && (
            <div className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-3 py-2 @lg:grid-cols-[7.5rem_minmax(0,1fr)_auto]">
              <div className="text-muted-foreground text-sm">One-time code</div>
              <div className="flex items-center gap-2">
                {totp ? (
                  <TotpCode code={totp.code} remaining={totp.remaining} period={totp.period} />
                ) : <span className="text-muted-foreground text-sm">…</span>}
              </div>
              {totp && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Copy code"
                  onClick={() =>
                    copySecret(totp.code)
                      .then(() => toast('Code copied; the clipboard clears in 30 s'))
                      .catch(() => toast.error('Could not copy to clipboard'))
                  }
                >
                  <CopyIcon />
                </Button>
              )}
            </div>
          )}
          <Row label="Website" value={entry.url} href={href} />
          {entry.fields.map((f) => <Row key={f.name} label={f.name} value={f.value} secret={f.protected} mono />)}
        </div>

        {entry.notes && (
          <div className="space-y-2">
            <h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">Notes</h3>
            <p className="bg-muted/50 rounded-lg p-3 text-sm whitespace-pre-wrap">{entry.notes}</p>
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">Attachments</h3>
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              data-testid="attach-file"
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) upload(f)
              }}
            />
            <Button variant="ghost" size="sm" onClick={() => fileRef.current?.click()}><PaperclipIcon />Attach</Button>
          </div>
          {entry.attachments.length === 0 && <p className="text-muted-foreground text-sm">None</p>}
          {entry.attachments.map((a) => (
            <div key={a.name} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
              <PaperclipIcon className="text-muted-foreground size-4" />
              <span className="flex-1 truncate">{a.name}</span>
              <span className="text-muted-foreground text-xs">{a.size < 1024 ? `${a.size} B` : `${(a.size / 1024).toFixed(1)} KB`}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Download ${a.name}`}
                onClick={async () => {
                  try {
                    await downloadBase64(a.name, (await api.attachment(entry.uuid, a.name)).b64)
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : String(e))
                  }
                }}
              >
                <DownloadIcon />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${a.name}`}
                onClick={async () => {
                  try {
                    syncToast(`Removed ${a.name}`, (await api.detach(entry.uuid, a.name)).sync)
                    onChanged()
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : String(e))
                  }
                }}
              >
                <XIcon />
              </Button>
            </div>
          ))}
        </div>

        <div className="glint surface space-y-3 rounded-xl border border-transparent p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-medium"><BotIcon className="text-primary-ink size-4" />Agent access</h3>
            <Button variant="ghost" size="xs" className="text-muted-foreground -mr-2" onClick={() => setCmdsOpen((o) => !o)}>
              {cmdsOpen ? 'Hide commands' : 'CLI commands'}
              <ChevronDownIcon className={cn('transition-transform', cmdsOpen && 'rotate-180')} />
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            <Badge variant="outline">commands: {entry.policy.cmds?.join(', ') ?? 'any'}</Badge>
            <Badge variant="outline">hosts: {entry.policy.hosts?.join(', ') ?? (parsedUrl && bindToEntryHost ? 'website host' : 'any')}</Badge>
            <Badge variant={entry.policy.reveal ? 'destructive' : 'outline'}>{entry.policy.reveal ? 'agents may read it' : 'hidden from agents'}</Badge>
          </div>
          {cmdsOpen && (() => {
            const field = mainSecret
            const ref = refFor(entry.path, field)
            const host = entry.policy.hosts?.find((h) => !h.includes('*')) ?? parsedUrl?.host
            const lines = [
              `pkc run -e ${shq(`SECRET=${ref}`)} -- ${entry.policy.cmds?.[0] ?? 'your-command'}`,
              ...(host ? [`pkc http https://${host}/… -H "Authorization: Bearer {{${ref}}}"`] : []),
              ...(entry.otp ? [`pkc totp ${shq(entry.path)}`] : []),
            ]
            return (
              <div className="space-y-1">
                {lines.map((l) => (
                  <Tooltip key={l}>
                    <TooltipTrigger asChild>
                      <button
                        className="bg-muted hover:bg-muted/70 block w-full truncate rounded-md px-3 py-1.5 text-left font-mono text-xs"
                        onClick={() => navigator.clipboard.writeText(l).then(() => toast('Command copied'))}
                      >
                        {l}
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>Copy</TooltipContent>
                  </Tooltip>
                ))}
              </div>
            )
          })()}
        </div>

        <Separator />
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
          {entry.modified && <span>Modified {new Date(entry.modified).toLocaleString()}</span>}
          {entry.history > 0 && (
            <Button variant="ghost" size="xs" className="text-muted-foreground -ml-1.5" onClick={() => setHistoryOpen(true)}>
              <HistoryIcon />
              {entry.history} earlier version{entry.history > 1 ? 's' : ''}
            </Button>
          )}
        </div>
        <EntryHistory entry={entry} open={historyOpen} onOpenChange={setHistoryOpen} onChanged={onChanged} />
      </div>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {entry.title}?</AlertDialogTitle>
            <AlertDialogDescription>It moves to Trash, where you can restore it here or in any KeePass app.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={async () => {
                try {
                  syncToast(`Deleted ${entry.title}`, (await api.remove(entry.uuid)).sync)
                  onDeleted()
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : String(e))
                }
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
