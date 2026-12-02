// One transport for both shells: Tauri `invoke` in the desktop app, HTTP to `pkc web` in a browser.

export type AppState = {
  version: string
  configured: boolean
  home: string
  unlocked: boolean
  agent: { running: boolean; hosted: boolean }
  shell: 'desktop' | 'web'
  pubky?: string
  homeserver?: string
  homeserver_key?: string
  identity?: 'key' | 'ring' | 'none'
  testnet?: boolean
  vault_path?: string
  remote_path?: string
  auto_sync?: boolean
  synced?: boolean
  unlock_ttl_secs?: number
  allow_totp?: boolean
  bind_to_entry_host?: boolean
  entries?: number
  trash_count?: number
  last_sync?: string | null
  vault_rev?: number
  idle_lock_in_secs?: number
  can_scan_screen?: boolean
  vault?: string
  default_vault?: string
  vaults?: string[]
}

export type EntryInfo = {
  uuid: string
  path: string
  title: string
  username: string | null
  url: string | null
  tags: string[]
  fields: string[]
  attachments: string[]
  has_totp: boolean
  icon?: string
}

export type Field = { name: string; value: string; protected: boolean }
export type Policy = { cmds: string[] | null; hosts: string[] | null; reveal: boolean }

export type EntryDetail = {
  uuid: string
  path: string
  group: string
  title: string
  username: string
  password: string
  url: string
  notes: string
  otp: string
  fields: Field[]
  tags: string[]
  attachments: { name: string; size: number }[]
  icon: string | null
  policy: Policy
  created: string | null
  modified: string | null
  history: number
}

/** An earlier version of an entry, from its KeePass history. */
export type Version = Pick<EntryDetail, 'modified' | 'title' | 'username' | 'password' | 'url' | 'notes' | 'otp' | 'fields'>

export type EntryInput = Omit<EntryDetail, 'uuid' | 'path' | 'attachments' | 'icon' | 'created' | 'modified' | 'history'> & {
  uuid?: string
  expected_modified?: string | null
  force?: boolean
}

export type SyncResult = { ok: boolean; message: string } | null

export class ApiError extends Error {}

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

const authReady: Promise<void> = isTauri
  ? Promise.resolve()
  : (async () => {
      const params = new URLSearchParams(window.location.hash.slice(1))
      const code = params.get('code')
      if (!code) return
      params.delete('code')
      const rest = params.toString()
      history.replaceState(null, '', window.location.pathname + window.location.search + (rest ? `#${rest}` : ''))
      const res = await fetch('/api/auth/exchange', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-pkc-request': '1' },
        body: JSON.stringify({ code }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as { error?: string }
        throw new ApiError(body.error ?? 'failed to start web session')
      }
    })()

export async function call<T = unknown>(method: string, params: unknown = {}): Promise<T> {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core')
    try {
      return await invoke<T>('api', { method, params })
    } catch (e) {
      throw new ApiError(String(e))
    }
  }
  await authReady
  const res = await fetch(`/api/${method}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-pkc-request': '1' },
    body: JSON.stringify(params),
  })
  const body = (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as {
    ok: boolean
    result?: T
    error?: string
  }
  if (!body.ok) throw new ApiError(body.error ?? 'request failed')
  return body.result as T
}

export const shell: AppState['shell'] = isTauri ? 'desktop' : 'web'
/** `?chrome=desktop` lays the web UI out like the macOS app, for recording the videos in a browser. */
const desktopChrome = new URLSearchParams(location.search).get('chrome') === 'desktop'
/** Whether to lay out like the desktop app: compact setup and unlock windows that are the card. */
export const desktopLayout = shell === 'desktop' || desktopChrome
/** The desktop window on macOS has no title bar; the page draws under the window buttons. */
export const overlayTitleBar = (isTauri && navigator.userAgent.includes('Mac')) || desktopChrome

export const api = {
  state: async () => ({ ...(await call<Omit<AppState, 'shell'>>('state')), shell }),
  ringStart: (p: { homeserver: string; invite?: string; connect?: boolean }) =>
    call<{ url: string; svg: string }>('setup.ring_start', p),
  ringPoll: () => call<{ status: 'pending' | 'approved' | 'failed'; pubky?: string; error?: string }>('setup.ring_poll'),
  setup: (p: {
    homeserver: string
    identity: 'none' | 'new' | 'phrase' | 'ring'
    phrase?: string
    invite?: string
    password: string
    import_b64?: string
    offline?: boolean
  }) =>
    call<{ pubky: string | null; recovery_phrase: string | null; vault_source: string; sync: string | null }>('setup.run', p),
  connect: (p: { homeserver: string; identity: 'new' | 'key' | 'phrase' | 'ring'; phrase?: string; invite?: string }) =>
    call<{ pubky: string; sync: string; recovery_phrase?: string | null }>('connect', p),
  unlock: (password: string) => call<{ unlocked: boolean; hosting_agent?: boolean; recovered?: boolean }>('unlock', { password }),
  lock: () => call('lock'),
  selectVault: (name: string) => call<{ vault: string; unlocked: boolean }>('vault.select', { name }),
  createVault: (p: { name: string; password: string; import_b64?: string; select?: boolean }) =>
    call<{ name: string; source: string; sync: string | null; unlocked: boolean }>('vault.create', p),
  setDefaultVault: (name: string) => call<{ default_vault: string }>('vault.set_default', { name }),
  removeVault: (name: string) => call<{ removed: string }>('vault.remove', { name }),
  exportVault: () => call<{ filename: string; b64: string }>('vault.export'),
  resetProfile: () => call<{ backup_dir: string }>('profile.reset'),
  passwd: (current: string, next: string) =>
    call<{ changed: boolean; sync: string | null; sync_error?: string | null }>('passwd', { current, new: next }),
  entries: (filter?: string) => call<{ entries: EntryInfo[]; groups: string[]; icons: Record<string, string> }>('entries', { filter }),
  trash: () => call<{ entries: EntryInfo[]; icons: Record<string, string> }>('trash.list'),
  trashRestore: (id: string) => call<{ uuid: string; sync: SyncResult }>('trash.restore', { id }),
  trashDelete: (id: string) => call<{ sync: SyncResult }>('trash.delete', { id }),
  fetchIcon: (url: string) => call<{ b64: string; mime: string }>('icon.fetch', { url }),
  setIcon: (id: string, png_b64: string | null) => call<{ sync: SyncResult }>('entry.set_icon', { id, png_b64 }),
  entry: (id: string) => call<EntryDetail>('entry.get', { id }),
  save: (entry: EntryInput) => call<{ uuid: string; sync: SyncResult }>('entry.save', { entry }),
  remove: (id: string) => call<{ sync: SyncResult }>('entry.delete', { id }),
  history: (id: string) => call<{ versions: Version[] }>('entry.history', { id }),
  restore: (id: string, modified: string | null, index?: number) => call<{ sync: SyncResult }>('entry.restore', { id, modified, index }),
  totp: (id: string) => call<{ code: string; remaining: number; period: number }>('entry.totp', { id }),
  attachment: (id: string, name: string) => call<{ b64: string }>('attachment.get', { id, name }),
  attach: (id: string, name: string, b64: string) => call<{ sync: SyncResult }>('attachment.add', { id, name, b64 }),
  detach: (id: string, name: string) => call<{ sync: SyncResult }>('attachment.remove', { id, name }),
  qrDecode: (b64: string) => call<{ text: string }>('qr.decode', { b64 }),
  qrScanScreen: () => call<{ text: string | null }>('qr.scan_screen'),
  generate: (length: number, symbols: boolean) => call<{ password: string }>('generate', { length, symbols }),
  sync: () => call<{ message: string }>('sync'),
  setSetting: (key: string, value: string) => call('settings.set', { key, value }),
  audit: (limit = 200) => call<{ lines: string[] }>('audit', { limit }),
  phrase: (password: string) => call<{ phrase: string }>('identity.phrase', { password }),
  scheduleClipboardClear: (expected_sha256: string, delay_secs = 30) =>
    call<{ scheduled: boolean }>('clipboard.schedule_clear', { expected_sha256, delay_secs }),
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
    r.onerror = () => reject(r.error)
    r.readAsDataURL(file)
  })
}

export type TouchIdStatus = { available: boolean; enabled: boolean }

async function touchIdCall<T>(action: string, password?: string): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core')
  try {
    return await invoke<T>('touch_id', { action, password })
  } catch (e) {
    throw new ApiError(String(e))
  }
}

/** Touch ID unlock in the macOS app; the web UI never has it. */
export const touchId = {
  status: (): Promise<TouchIdStatus> => (isTauri ? touchIdCall('status') : Promise.resolve({ available: false, enabled: false })),
  unlock: () => touchIdCall<void>('unlock'),
  enable: (password: string) => touchIdCall<void>('enable', password),
  disable: () => touchIdCall<void>('disable'),
}

export type CliToolStatus = {
  bundled: boolean
  bundled_path: string | null
  installed: boolean
  installed_path: string | null
  target_path: string
  in_path: boolean
}

async function cliToolCall(action: 'status' | 'install' | 'uninstall'): Promise<CliToolStatus> {
  const { invoke } = await import('@tauri-apps/api/core')
  try {
    return await invoke<CliToolStatus>('cli_tool', { action })
  } catch (e) {
    throw new ApiError(String(e))
  }
}

/** Manage the `pkc` CLI symlink bundled inside the desktop app. */
export const cliTool = {
  status: (): Promise<CliToolStatus> =>
    isTauri
      ? cliToolCall('status')
      : Promise.resolve({ bundled: false, bundled_path: null, installed: false, installed_path: null, target_path: '', in_path: false }),
  install: () => cliToolCall('install'),
  uninstall: () => cliToolCall('uninstall'),
}

export async function downloadBase64(name: string, b64: string) {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('save_file', { name, b64 })
    return
  }
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([bytes]))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Open a link in the system browser (the desktop webview would otherwise navigate away). */
export async function openExternal(url: string) {
  if (isTauri) {
    const { openUrl } = await import('@tauri-apps/plugin-opener')
    await openUrl(url)
  } else {
    window.open(url, '_blank', 'noopener,noreferrer')
  }
}

/** Click handler for `<a>` tags that must leave the app. */
export function external(e: React.MouseEvent<HTMLAnchorElement>) {
  e.preventDefault()
  openExternal(e.currentTarget.href)
}

async function sha256Hex(value: string): Promise<string | null> {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return null
  }
}

let clearTimer: ReturnType<typeof setTimeout> | undefined
/** Copy a secret and clear the clipboard after 30 s (backend hash-checked so it never wipes newer copies). */
export async function copySecret(value: string) {
  await navigator.clipboard.writeText(value)
  clearTimeout(clearTimer)
  const hash = await sha256Hex(value)
  if (hash) {
    try {
      await api.scheduleClipboardClear(hash, 30)
      return
    } catch {
      // Fall back to JS timer only when backend scheduling is unavailable.
    }
  }
  clearTimer = setTimeout(() => {
    navigator.clipboard.writeText('').catch(() => {})
  }, 30_000)
}
