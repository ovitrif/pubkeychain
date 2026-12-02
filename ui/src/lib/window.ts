import { shell } from '@/lib/api'

const MINI_WIDTH = 420
const FULL_KEY = 'pkc.fullSize'

/** Desktop only: shrink the window to mini mode, or grow it back to the size it had before. */
export async function toggleMini() {
  if (shell !== 'desktop') return
  const { getCurrentWindow, LogicalSize } = await import('@tauri-apps/api/window')
  const w = getCurrentWindow()
  if (await w.isFullscreen()) await w.setFullscreen(false)
  if (await w.isMaximized()) await w.unmaximize()
  const size = (await w.innerSize()).toLogical(await w.scaleFactor())
  if (size.width > MINI_WIDTH + 40) {
    localStorage.setItem(FULL_KEY, JSON.stringify([size.width, size.height]))
    await w.setSize(new LogicalSize(MINI_WIDTH, Math.min(Math.max(size.height, 640), 860)))
  } else {
    const [width, height] = JSON.parse(localStorage.getItem(FULL_KEY) ?? '[1280, 820]') as [number, number]
    await w.setSize(new LogicalSize(width, height))
  }
}

const VAULT_KEY = 'pkc.vaultSize'
const COMPACT: Record<'setup' | 'unlock', [number, number]> = { setup: [680, 800], unlock: [420, 580] }

/** Desktop only: a window just big enough for setup or unlock, and the vault's own size back after. */
export async function fitWindow(screen: 'setup' | 'unlock' | 'vault') {
  if (shell !== 'desktop') return
  const { getCurrentWindow, LogicalSize } = await import('@tauri-apps/api/window')
  const w = getCurrentWindow()
  if ((await w.isFullscreen()) || (await w.isMaximized())) return
  const size = (await w.innerSize()).toLogical(await w.scaleFactor())
  const compact = Object.values(COMPACT).some(([cw, ch]) => Math.abs(size.width - cw) < 2 && Math.abs(size.height - ch) < 2)
  if (screen === 'vault') {
    if (!compact) return
    const [width, height] = JSON.parse(localStorage.getItem(VAULT_KEY) ?? '[1280, 820]') as [number, number]
    await w.setSize(new LogicalSize(width, height))
  } else {
    if (!compact) localStorage.setItem(VAULT_KEY, JSON.stringify([size.width, size.height]))
    await w.setSize(new LogicalSize(...COMPACT[screen]))
  }
  await w.center()
}
