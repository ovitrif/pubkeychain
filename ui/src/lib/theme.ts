import { useSyncExternalStore } from 'react'

export type ThemePref = 'system' | 'light' | 'dark'
const KEY = 'pkc.theme'
const media = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()

export const themePref = (): ThemePref => (localStorage.getItem(KEY) as ThemePref | null) ?? 'system'
const resolved = (): 'light' | 'dark' => {
  const p = themePref()
  return p === 'system' ? (media.matches ? 'dark' : 'light') : p
}

function apply() {
  const dark = resolved() === 'dark'
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  listeners.forEach((l) => l())
}

export function setThemePref(p: ThemePref) {
  localStorage.setItem(KEY, p)
  apply()
}

/** Other windows (the tray generator) follow a change made in Settings. */
window.addEventListener('storage', (e) => e.key === KEY && apply())
media.addEventListener('change', apply)
apply()

export function useTheme() {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), resolved)
}

export function useThemePref() {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), themePref)
}
