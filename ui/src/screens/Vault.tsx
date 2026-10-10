import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BotIcon,
  ChevronRightIcon,
  CloudIcon,
  FolderIcon,
  KeyRoundIcon,
  LayersIcon,
  LockIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SettingsIcon,
  TimerIcon,
  WandSparklesIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { AgentsPanel } from '@/components/AgentsPanel'
import { Brand, shortPubky } from '@/components/Brand'
import { EntryEditor, blankEntry } from '@/components/EntryEditor'
import { EntryView } from '@/components/EntryView'
import { Generator } from '@/components/Generator'
import { SettingsPanel } from '@/components/SettingsPanel'
import { api, overlayTitleBar, type AppState, type EntryDetail, type EntryInfo, type EntryInput } from '@/lib/api'
import { cn } from '@/lib/utils'

type View = { kind: 'all' } | { kind: 'totp' } | { kind: 'group'; path: string } | { kind: 'agents' } | { kind: 'settings' }

function NavItem({ active, icon, label, count, depth = 0, onClick, testid }: {
  active: boolean
  icon: React.ReactNode
  label: string
  count?: number
  depth?: number
  onClick: () => void
  testid?: string
}) {
  return (
    <button
      onClick={onClick}
      data-testid={testid}
      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm ${active ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground'}`}
      style={{ paddingLeft: `${0.625 + depth * 0.875}rem` }}
    >
      {icon}
      <span className="flex-1 truncate">{label}</span>
      {count !== undefined && <span className="text-xs tabular-nums opacity-70">{count}</span>}
    </button>
  )
}

function syncAge(last?: string | null) {
  if (!last) return 'not synced yet'
  const [ts, ...rest] = last.split(' ')
  const s = Math.max(0, Math.round(Date.now() / 1000 - Number(ts)))
  const ago = s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`
  return `synced ${ago} ${rest.join(' ')}`
}

export function Vault({ state, refresh }: { state: AppState; refresh: () => void }) {
  const [entries, setEntries] = useState<EntryInfo[]>([])
  const [groups, setGroups] = useState<string[]>([])
  const [view, setView] = useState<View>({ kind: 'all' })
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string>()
  const [detail, setDetail] = useState<EntryDetail>()
  const [editing, setEditing] = useState<EntryDetail | EntryInput>()
  const [genOpen, setGenOpen] = useState(false)
  const [syncing, setSyncing] = useState(false)

  const load = useCallback(async () => {
    try {
      const r = await api.entries()
      setEntries(r.entries)
      setGroups(r.groups)
    } catch {
      refresh()
    }
  }, [refresh])

  const loadDetail = useCallback(async (id?: string) => {
    if (!id) return setDetail(undefined)
    try {
      setDetail(await api.entry(id))
    } catch {
      setDetail(undefined)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])
  useEffect(() => {
    loadDetail(selected)
  }, [selected, loadDetail])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return entries.filter((e) => {
      if (view.kind === 'totp' && !e.has_totp) return false
      if (view.kind === 'group' && !(e.path.startsWith(`${view.path}/`))) return false
      if (!q) return true
      return [e.path, e.username ?? '', e.url ?? '', ...e.tags].some((s) => s.toLowerCase().includes(q))
    })
  }, [entries, view, query])

  const counts = useMemo(() => {
    const m: Record<string, number> = {}
    for (const e of entries) {
      const parts = e.path.split('/').slice(0, -1)
      for (let i = 1; i <= parts.length; i++) {
        const g = parts.slice(0, i).join('/')
        m[g] = (m[g] ?? 0) + 1
      }
    }
    return m
  }, [entries])

  async function doSync() {
    setSyncing(true)
    try {
      const r = await api.sync()
      toast.success(`Sync: ${r.message}`)
      await load()
      if (selected) await loadDetail(selected)
      refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setSyncing(false)
    }
  }

  const listView = view.kind === 'all' || view.kind === 'totp' || view.kind === 'group'
  const groupForNew = view.kind === 'group' ? view.path : ''

  return (
    <div className="flex h-screen flex-col">
      <header
        data-tauri-drag-region={overlayTitleBar || undefined}
        className={cn('flex items-center gap-4 border-b px-4 py-2.5', overlayTitleBar && 'pl-22 select-none')}
      >
        <Brand />
        <div className="relative mx-auto w-full max-w-md">
          <SearchIcon className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input
            placeholder="Search entries"
            className="pl-9"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              if (!listView) setView({ kind: 'all' })
            }}
            aria-label="Search"
          />
        </div>
        <div className="flex items-center gap-1">
          {state.pubky && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="sm" onClick={doSync} disabled={syncing} data-testid="sync">
                  {syncing ? <RefreshCwIcon className="animate-spin" /> : <CloudIcon />}
                  <span className="hidden lg:inline">Sync</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>{syncAge(state.last_sync)}</TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" onClick={() => setGenOpen(true)} aria-label="Password generator">
                <WandSparklesIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Password generator</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" onClick={async () => { await api.lock(); refresh() }} aria-label="Lock">
                <LockIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Lock (agents lose access too)</TooltipContent>
          </Tooltip>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-60 shrink-0 flex-col border-r p-3">
          <div className="space-y-0.5">
            <NavItem testid="nav-all" active={view.kind === 'all'} icon={<LayersIcon className="size-4" />} label="All entries" count={entries.length} onClick={() => setView({ kind: 'all' })} />
            <NavItem active={view.kind === 'totp'} icon={<TimerIcon className="size-4" />} label="One-time codes" count={entries.filter((e) => e.has_totp).length} onClick={() => setView({ kind: 'totp' })} />
          </div>
          <p className="text-muted-foreground mt-5 mb-1 px-2.5 text-xs font-medium">Groups</p>
          <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto" data-testid="groups">
            {groups.length === 0 && <p className="text-muted-foreground px-2.5 text-xs">None yet</p>}
            {groups.map((g) => {
              const depth = g.split('/').length - 1
              return (
                <NavItem
                  key={g}
                  depth={depth}
                  active={view.kind === 'group' && view.path === g}
                  icon={<FolderIcon className="size-4" />}
                  label={g.split('/').pop() ?? g}
                  count={counts[g] ?? 0}
                  onClick={() => setView({ kind: 'group', path: g })}
                />
              )
            })}
          </div>
          <div className="space-y-0.5 border-t pt-3">
            <NavItem testid="nav-agents" active={view.kind === 'agents'} icon={<BotIcon className="size-4" />} label="Agents" onClick={() => setView({ kind: 'agents' })} />
            <NavItem testid="nav-settings" active={view.kind === 'settings'} icon={<SettingsIcon className="size-4" />} label="Settings" onClick={() => setView({ kind: 'settings' })} />
            <div className="text-muted-foreground flex items-center gap-2 px-2.5 pt-2 text-xs">
              <span className={`size-2 rounded-full ${state.agent.running ? 'bg-primary' : 'bg-muted-foreground/40'}`} />
              <span className="truncate">{state.pubky ? shortPubky(state.pubky) : 'local vault'}</span>
            </div>
          </div>
        </aside>

        {listView ? (
          <>
            <section className="flex w-80 shrink-0 flex-col border-r">
              <div className="flex items-center justify-between px-4 py-3">
                <h2 className="truncate text-sm font-medium">
                  {view.kind === 'group' ? view.path : view.kind === 'totp' ? 'One-time codes' : 'All entries'}
                </h2>
                <Button size="sm" onClick={() => setEditing(blankEntry(groupForNew))} data-testid="new-entry">
                  <PlusIcon />New
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" data-testid="entry-list">
                {visible.length === 0 && (
                  <div className="text-muted-foreground flex flex-col items-center gap-2 py-16 text-sm">
                    <KeyRoundIcon className="size-6 opacity-50" />
                    {entries.length === 0 ? 'Your vault is empty' : 'No matches'}
                  </div>
                )}
                {visible.map((e) => (
                  <button
                    key={e.uuid}
                    onClick={() => setSelected(e.uuid)}
                    className={`group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left ${selected === e.uuid ? 'bg-accent' : 'hover:bg-accent/50'}`}
                  >
                    <div className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-lg text-sm font-semibold uppercase">
                      {e.title.slice(0, 1) || '?'}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{e.title}</p>
                      <p className="text-muted-foreground truncate text-xs">
                        {e.username || e.url || e.path.split('/').slice(0, -1).join('/') || '—'}
                      </p>
                    </div>
                    {e.has_totp && <Badge variant="outline" className="text-[10px]">2FA</Badge>}
                    <ChevronRightIcon className="text-muted-foreground size-4 opacity-0 group-hover:opacity-100" />
                  </button>
                ))}
              </div>
            </section>
            <main className="min-w-0 flex-1">
              {detail ? (
                <EntryView
                  key={detail.uuid}
                  entry={detail}
                  allowTotp={state.allow_totp !== false}
                  onEdit={() => setEditing(detail)}
                  onChanged={() => { loadDetail(detail.uuid); load() }}
                  onDeleted={() => { setSelected(undefined); setDetail(undefined); load() }}
                />
              ) : (
                <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-2 text-sm">
                  <KeyRoundIcon className="size-8 opacity-30" />
                  Select an entry
                </div>
              )}
            </main>
          </>
        ) : view.kind === 'agents' ? (
          <main className="min-w-0 flex-1 overflow-y-auto"><AgentsPanel state={state} /></main>
        ) : (
          <main className="min-w-0 flex-1 overflow-y-auto"><SettingsPanel state={state} refresh={refresh} /></main>
        )}
      </div>

      {editing && (
        <EntryEditor
          open
          initial={editing}
          groups={groups}
          onClose={() => setEditing(undefined)}
          onSaved={(uuid) => {
            setEditing(undefined)
            load()
            setSelected(uuid)
            loadDetail(uuid)
            refresh()
          }}
        />
      )}

      <Dialog open={genOpen} onOpenChange={setGenOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Password generator</DialogTitle></DialogHeader>
          <Generator />
        </DialogContent>
      </Dialog>
    </div>
  )
}
