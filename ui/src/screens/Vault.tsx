import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  Trash2Icon,
  WandSparklesIcon,
  XIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { AgentsPanel } from '@/components/AgentsPanel'
import { AddVaultDialog } from '@/components/AddVaultDialog'
import { Brand, Logo } from '@/components/Brand'
import { EntryEditor } from '@/components/EntryEditor'
import { blankEntry, shortPubky } from '@/lib/helpers'
import { EntryView } from '@/components/EntryView'
import { EntryIcon } from '@/components/EntryIcon'
import { Generator } from '@/components/Generator'
import { SettingsPanel } from '@/components/SettingsPanel'
import { TrashPanel } from '@/components/TrashPanel'
import { api, copySecret, desktopLayout, overlayTitleBar, shell, type AppState, type EntryDetail, type EntryInfo, type EntryInput } from '@/lib/api'
import { toggleMini } from '@/lib/window'
import { cn } from '@/lib/utils'

type View = { kind: 'all' } | { kind: 'totp' } | { kind: 'group'; path: string } | { kind: 'trash' } | { kind: 'agents' } | { kind: 'settings' }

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
      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm ${active ? 'bg-linear-to-r from-primary/15 to-primary/0 text-primary-ink' : 'text-muted-foreground hover:bg-accent hover:text-foreground'}`}
      style={{ paddingLeft: `${0.625 + depth * 0.875}rem` }}
    >
      {icon}
      <span className="flex-1 truncate">{label}</span>
      {count !== undefined && <span className="text-xs tabular-nums opacity-70">{count}</span>}
    </button>
  )
}

/** `wide`: sidebar, list and detail; `medium`: list and detail; `mini`: one column, details open under their row. */
function useLayout() {
  const [w, setW] = useState(() => window.innerWidth)
  useEffect(() => {
    const on = () => setW(window.innerWidth)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  return w < 720 ? 'mini' : w < 1080 ? 'medium' : 'wide'
}

const viewKey = (v: View) => (v.kind === 'group' ? `group:${v.path}` : v.kind)
const keyView = (k: string): View => (k.startsWith('group:') ? { kind: 'group', path: k.slice(6) } : ({ kind: k } as View))

function editable(t: EventTarget | null) {
  return t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))
}

const mod = navigator.userAgent.includes('Mac') ? '⌘' : 'Ctrl+'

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
  const [icons, setIcons] = useState<Record<string, string>>({})
  const [view, setView] = useState<View>({ kind: 'all' })
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string>()
  const [detail, setDetail] = useState<EntryDetail>()
  const [editing, setEditing] = useState<EntryDetail | EntryInput>()
  const [genOpen, setGenOpen] = useState(false)
  const [addVaultOpen, setAddVaultOpen] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const layout = useLayout()
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    try {
      const r = await api.entries()
      setEntries(r.entries)
      setGroups(r.groups)
      setIcons(r.icons ?? {})
    } catch {
      refresh()
    }
  }, [refresh])

  // Only the latest request may set the detail; an older reply would show stale fields.
  const detailSeq = useRef(0)
  const loadDetail = useCallback(async (id?: string) => {
    const seq = ++detailSeq.current
    if (!id) return setDetail(undefined)
    try {
      const d = await api.entry(id)
      if (seq === detailSeq.current) setDetail(d)
    } catch {
      if (seq === detailSeq.current) setDetail(undefined)
    }
  }, [])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return entries.filter((e) => {
      if (view.kind === 'totp' && !e.has_totp) return false
      if (view.kind === 'group' && !(e.path.startsWith(`${view.path}/`))) return false
      if (!q) return true
      return [e.path, e.username ?? '', e.url ?? '', ...e.tags].some((s) => s.toLowerCase().includes(q))
    })
  }, [entries, view, query])

  const activeId = query.trim() && visible.length && !visible.some((e) => e.uuid === selected) ? visible[0].uuid : selected
  const activeIdRef = useRef<string>(undefined)
  useEffect(() => {
    activeIdRef.current = activeId
  }, [activeId])

  useEffect(() => {
    let live = true
    const reload = () => {
      void api.entries().then(
        (r) => {
          if (!live) return
          setEntries(r.entries)
          setGroups(r.groups)
          setIcons(r.icons ?? {})
        },
        () => {
          if (live) refresh()
        },
      )
    }
    reload()
    const on = () => {
      reload()
      void loadDetail(activeIdRef.current)
    }
    window.addEventListener('pkc:icons', on)
    return () => {
      live = false
      window.removeEventListener('pkc:icons', on)
    }
  }, [refresh, loadDetail])
  // Reload entries only when vault contents actually changed (writes, reloads, pulls/merges),
  // not on no-op periodic background syncs which would otherwise reset the idle-lock timer.
  const editingRef = useRef(editing)
  useEffect(() => {
    editingRef.current = editing
  }, [editing])
  const prevRev = useRef<number | undefined>(state.vault_rev)
  useEffect(() => {
    if (state.vault_rev === undefined || state.vault_rev === prevRev.current) return
    prevRev.current = state.vault_rev
    let live = true
    void api.entries().then(
      (r) => {
        if (!live) return
        setEntries(r.entries)
        setGroups(r.groups)
        setIcons(r.icons ?? {})
      },
      () => {
        if (live) refresh()
      },
    )
    if (!editingRef.current && activeIdRef.current) {
      const id = activeIdRef.current
      const seq = ++detailSeq.current
      void api.entry(id).then(
        (d) => {
          if (live && seq === detailSeq.current) setDetail(d)
        },
        () => {
          if (live && seq === detailSeq.current) setDetail(undefined)
        },
      )
    }
    return () => {
      live = false
    }
  }, [state.vault_rev, refresh])

  useEffect(() => {
    const seq = ++detailSeq.current
    if (!activeId) return
    let live = true
    void api.entry(activeId).then(
      (d) => {
        if (live && seq === detailSeq.current) setDetail(d)
      },
      () => {
        if (live && seq === detailSeq.current) setDetail(undefined)
      },
    )
    return () => {
      live = false
    }
  }, [activeId])

  const activeDetail = activeId && detail?.uuid === activeId ? detail : undefined

  useEffect(() => {
    list.current?.querySelector(`[data-entry="${activeId}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [activeId, expanded])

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
  const mini = layout === 'mini'

  async function copy(what: 'password' | 'username' | 'code') {
    const e = activeDetail
    if (!e) return
    try {
      if (what === 'code') {
        if (!e.otp) return toast('No one-time code on this entry')
        const { code } = await api.totp(e.uuid)
        await copySecret(code)
        return toast('Code copied; the clipboard clears in 30 s')
      }
      const value = what === 'password' ? e.password || e.fields.find((f) => f.protected)?.value : e.username
      if (!value) return toast(`No ${what} on this entry`)
      await (what === 'password' ? copySecret(value) : navigator.clipboard.writeText(value))
      toast(`${what === 'password' ? 'Password' : 'Username'} copied${what === 'password' ? '; the clipboard clears in 30 s' : ''}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not copy to clipboard')
    }
  }

  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  useEffect(() => {
    keys.current = (e: KeyboardEvent) => {
      if (editing || genOpen || document.querySelector('[role="dialog"]')) return
      const meta = e.metaKey || e.ctrlKey
      const inSearch = e.target === search.current
      const inField = editable(e.target) && !inSearch
      const k = e.key.toLowerCase()
      if ((meta && (k === 'f' || k === 'k')) || (!inField && !inSearch && e.key === '/')) {
        e.preventDefault()
        search.current?.focus()
        search.current?.select()
        return
      }
      if (meta && e.key === ',') {
        e.preventDefault()
        setView({ kind: 'settings' })
        return
      }
      if (inField) return
      if (meta && !e.shiftKey && !e.altKey) {
        const action = { n: () => setEditing(blankEntry(groupForNew)), e: () => activeDetail && setEditing(activeDetail), l: async () => { await api.lock(); refresh() }, g: () => setGenOpen(true), b: () => copy('username'), t: () => copy('code') }[k]
        if (k === 'c' && activeId && !window.getSelection()?.toString() && !(inSearch && search.current!.selectionStart !== search.current!.selectionEnd)) {
          e.preventDefault()
          copy('password')
        } else if (action) {
          e.preventDefault()
          action()
        }
        return
      }
      if (shell === 'desktop' && !inSearch && k === 'f' && !e.altKey && !e.shiftKey) {
        e.preventDefault()
        toggleMini()
        return
      }
      if (!listView) return
      const i = visible.findIndex((x) => x.uuid === activeId)
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const next = visible[Math.min(visible.length - 1, Math.max(0, i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1)))]
        if (next) setSelected(next.uuid)
      } else if (mini && activeId && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !(inSearch && query)) {
        e.preventDefault()
        setExpanded(e.key === 'ArrowRight')
      } else if (e.key === 'Enter' && activeId) {
        e.preventDefault()
        if (mini) setExpanded((x) => !x)
      } else if (e.key === 'Escape') {
        if (inSearch && query) setQuery('')
        else if (mini && expanded) setExpanded(false)
        else (e.target as HTMLElement).blur?.()
      } else if (!inSearch && e.key.length === 1 && !e.altKey && /\S/.test(e.key)) {
        search.current?.focus()
      }
    }
  })
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])

  const pickerRow = (label: string, count: number, indent = 0) => (
    <span className="flex w-full min-w-0 items-center justify-between gap-3">
      <span
        className="truncate [[data-slot=select-value]_&]:pl-0!"
        style={indent ? { paddingLeft: `${indent * 0.75}rem` } : undefined}
      >
        {label}
      </span>
      <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{count}</span>
    </span>
  )

  const viewPicker = (
    <Select value={viewKey(view)} onValueChange={(k) => setView(keyView(k))}>
      <SelectTrigger size="sm" className="min-w-0 flex-1 border-none px-1 font-medium shadow-none" data-testid="view-picker">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{pickerRow('All entries', entries.length)}</SelectItem>
        <SelectItem value="totp">{pickerRow('One-time codes', entries.filter((e) => e.has_totp).length)}</SelectItem>
        {groups.length > 0 && <SelectSeparator />}
        {groups.map((g) => (
          <SelectItem key={g} value={`group:${g}`}>
            {pickerRow(g.split('/').pop() ?? g, counts[g] ?? 0, g.split('/').length - 1)}
          </SelectItem>
        ))}
        <SelectSeparator />
        {((state.trash_count ?? 0) > 0 || view.kind === 'trash') && (
          <SelectItem value="trash">{pickerRow('Trash', state.trash_count ?? 0)}</SelectItem>
        )}
        <SelectItem value="agents">Agents</SelectItem>
        <SelectItem value="settings">Settings</SelectItem>
      </SelectContent>
    </Select>
  )

  const entryView = (d: EntryDetail) => (
    <EntryView
      key={d.uuid}
      entry={d}
      iconSrc={d.icon ? icons[d.icon] : null}
      inline={mini}
      bindToEntryHost={state.bind_to_entry_host !== false}
      onEdit={() => setEditing(d)}
      onChanged={() => { loadDetail(d.uuid); load(); refresh() }}
      onDeleted={() => { setSelected(undefined); setDetail(undefined); load(); refresh() }}
    />
  )

  return (
    <div className="flex h-screen flex-col">
      <header
        data-tauri-drag-region={overlayTitleBar || undefined}
        className={cn('hairline-b flex items-center border-b', overlayTitleBar ? 'py-[5px]' : 'py-2.5', mini ? 'gap-2 px-3' : 'gap-4 px-4', overlayTitleBar && 'pl-25', overlayTitleBar && 'select-none')}
      >
        {mini ? <Logo className="size-6 shrink-0" plate={false} /> : <Brand plate={false} />}
        <div className="relative mx-auto w-full max-w-md">
          <SearchIcon className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input
            ref={search}
            placeholder={mini ? 'Search' : `Search  (${mod}F)`}
            className={cn('pl-9', query && 'pr-8')}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              if (!listView) setView({ kind: 'all' })
            }}
            aria-label="Search"
          />
          {query && (
            <button
              type="button"
              onClick={() => { setQuery(''); search.current?.focus() }}
              aria-label="Clear filter"
              className="text-muted-foreground hover:text-foreground absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5"
            >
              <XIcon className="size-3.5" />
            </button>
          )}
        </div>
        <div className="flex items-center gap-1">
          {(state.synced || state.auto_sync) && (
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
            <TooltipContent>Lock vault</TooltipContent>
          </Tooltip>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {layout === 'wide' && <aside className="flex w-60 shrink-0 flex-col border-r p-3">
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
            {((state.trash_count ?? 0) > 0 || view.kind === 'trash') && (
              <NavItem testid="nav-trash" active={view.kind === 'trash'} icon={<Trash2Icon className="size-4" />} label="Trash" count={state.trash_count ?? 0} onClick={() => setView({ kind: 'trash' })} />
            )}
            <NavItem testid="nav-agents" active={view.kind === 'agents'} icon={<BotIcon className="size-4" />} label="Agents" onClick={() => setView({ kind: 'agents' })} />
            <NavItem testid="nav-settings" active={view.kind === 'settings'} icon={<SettingsIcon className="size-4" />} label="Settings" onClick={() => setView({ kind: 'settings' })} />
            <div className="text-muted-foreground flex items-center gap-2 px-2.5 pt-2 text-xs">
              <span className={`size-2 shrink-0 rounded-full ${state.agent.running ? 'bg-primary' : 'bg-muted-foreground/40'}`} />
              <span className="min-w-0 flex-1 truncate">
                {state.synced || state.auto_sync ? shortPubky(state.pubky) : 'Local only'}
              </span>
              {state.vault && (
                <Select
                  value={state.vault}
                  onValueChange={async (name) => {
                    if (name === '__add__') {
                      setAddVaultOpen(true)
                      return
                    }
                    if (name === state.vault) return
                    try {
                      await api.selectVault(name)
                      refresh()
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : String(err))
                    }
                  }}
                >
                  <SelectTrigger size="sm" className="h-6 w-auto max-w-28 gap-1 px-2 text-[11px]" data-testid="vault-switcher" aria-label="Switch vault">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="end">
                    {(state.vaults && state.vaults.length > 0 ? state.vaults : [state.vault]).map((v) => (
                      <SelectItem key={v} value={v}>
                        {v}
                      </SelectItem>
                    ))}
                    <SelectSeparator />
                    <SelectItem value="__add__">+ Add vault…</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </div>
          </div>
        </aside>}

        {listView ? (
          <>
            <section className={cn('flex flex-col', mini ? 'min-w-0 flex-1' : 'shrink-0 border-r', layout === 'medium' && 'w-72', layout === 'wide' && 'w-80')}>
              <div className={cn('flex items-center justify-between gap-2 py-3', mini ? 'px-3' : 'px-4')}>
                {layout === 'wide' ? (
                  <h2 className="truncate text-sm font-medium">
                    {view.kind === 'group' ? view.path : view.kind === 'totp' ? 'One-time codes' : 'All entries'}
                  </h2>
                ) : viewPicker}
                <Button size="sm" onClick={() => setEditing(blankEntry(groupForNew))} data-testid="new-entry">
                  <PlusIcon />New
                </Button>
              </div>
              <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" data-testid="entry-list" role="listbox" aria-label="Entries">
                {visible.length === 0 && (
                  <div className="text-muted-foreground flex flex-col items-center gap-2 py-16 text-sm">
                    <KeyRoundIcon className="size-6 opacity-50" />
                    {entries.length === 0
                      ? 'Your vault is empty'
                      : query.trim()
                        ? 'No matches'
                        : view.kind === 'totp'
                          ? 'No entries with one-time codes'
                          : 'No entries in this group'}
                  </div>
                )}
                {visible.map((e) => (
                  <div key={e.uuid}>
                  <button
                    data-entry={e.uuid}
                    role="option"
                    aria-selected={activeId === e.uuid}
                    onClick={() => {
                      if (mini) setExpanded(activeId !== e.uuid || !expanded)
                      setSelected(e.uuid)
                    }}
                    className={`group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left ${activeId === e.uuid ? 'glint bg-linear-to-r from-primary/10 via-accent/60 to-accent/40' : 'hover:bg-accent/50'}`}
                  >
                    <EntryIcon src={e.icon && icons[e.icon]} title={e.title} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{e.title}</p>
                      <p className="text-muted-foreground truncate text-xs">
                        {e.username || e.url || e.path.split('/').slice(0, -1).join('/') || '—'}
                      </p>
                    </div>
                    {e.has_totp && <Badge variant="outline" className="text-[10px]">2FA</Badge>}
                    <ChevronRightIcon className={cn('text-muted-foreground size-4 transition-transform', mini && activeId === e.uuid && expanded ? 'rotate-90' : 'opacity-0 group-hover:opacity-100')} />
                  </button>
                  {mini && expanded && activeId === e.uuid && activeDetail && (
                    <div className="surface my-1 overflow-hidden rounded-xl border" data-testid="inline-detail">{entryView(activeDetail)}</div>
                  )}
                  </div>
                ))}
              </div>
              {visible.length > 0 && (
                <div
                  className="text-muted-foreground flex items-center gap-2.5 overflow-hidden border-t px-4 py-1.5 text-[11px] whitespace-nowrap"
                  data-testid="key-hints"
                >
                  <span>↑↓ move</span>
                  {mini && <span>←→ open</span>}
                  {desktopLayout && <span>F {mini ? 'full' : 'mini'}</span>}
                  <span>{mod}C pass</span>
                  <span>{mod}B user</span>
                  <span>{mod}T code</span>
                </div>
              )}
            </section>
            {!mini && (
              <main className="min-w-0 flex-1">
                {activeDetail ? entryView(activeDetail) : (
                  <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-2 text-sm">
                    <KeyRoundIcon className="size-8 opacity-30" />
                    Select an entry
                  </div>
                )}
              </main>
            )}
          </>
        ) : (
          <main className="min-w-0 flex-1 overflow-y-auto">
            {layout !== 'wide' && <div className="border-b px-3 py-2">{viewPicker}</div>}
            {view.kind === 'trash' ? (
              <TrashPanel onChanged={() => { load(); refresh() }} />
            ) : view.kind === 'agents' ? (
              <AgentsPanel state={state} />
            ) : (
              <SettingsPanel state={state} refresh={refresh} />
            )}
          </main>
        )}
      </div>

      {editing && (
        <EntryEditor
          open
          initial={editing}
          groups={groups}
          canScanScreen={!!state.can_scan_screen}
          iconSrc={'icon' in editing && editing.icon ? icons[editing.icon] : null}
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

      <AddVaultDialog open={addVaultOpen} onOpenChange={setAddVaultOpen} onCreated={refresh} />
    </div>
  )
}
