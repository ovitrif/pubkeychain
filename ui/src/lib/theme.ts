import { useSyncExternalStore } from 'react'

export type ThemePref = 'system' | 'light' | 'dark'
export type AccentPref = 'emerald' | 'glacier' | 'indigo' | 'brass' | 'coral' | 'titanium' | 'lime'

export const ACCENTS: { id: AccentPref; label: string; swatch: string }[] = [
  { id: 'emerald', label: 'Emerald', swatch: '#00ffaa' },
  { id: 'glacier', label: 'Glacier', swatch: '#38bdf8' },
  { id: 'indigo', label: 'Indigo', swatch: '#818cf8' },
  { id: 'brass', label: 'Brass', swatch: '#f5b942' },
  { id: 'coral', label: 'Coral', swatch: '#fb7185' },
  { id: 'titanium', label: 'Titanium', swatch: '#d4d8dc' },
  { id: 'lime', label: 'Lime', swatch: '#c8ff00' },
]

const THEME_KEY = 'pkc.theme'
const ACCENT_KEY = 'pkc.accent'
const VALID_ACCENTS = new Set<string>(ACCENTS.map((a) => a.id))

const media = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()

export const themePref = (): ThemePref => (localStorage.getItem(THEME_KEY) as ThemePref | null) ?? 'system'
export const accentPref = (): AccentPref => {
  const v = localStorage.getItem(ACCENT_KEY)
  return v && VALID_ACCENTS.has(v) ? (v as AccentPref) : 'emerald'
}

const resolved = (): 'light' | 'dark' => {
  const p = themePref()
  return p === 'system' ? (media.matches ? 'dark' : 'light') : p
}

function apply() {
  const dark = resolved() === 'dark'
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  const accent = accentPref()
  if (accent === 'emerald') {
    delete document.documentElement.dataset.accent
  } else {
    document.documentElement.dataset.accent = accent
  }
  listeners.forEach((l) => l())
}

export function setThemePref(p: ThemePref) {
  localStorage.setItem(THEME_KEY, p)
  apply()
}

export function setAccentPref(a: AccentPref) {
  localStorage.setItem(ACCENT_KEY, a)
  apply()
}

/** Other windows (mini mode & tray generator) follow changes made in Settings. */
window.addEventListener('storage', (e) => {
  if (e.key === THEME_KEY || e.key === ACCENT_KEY) apply()
})
media.addEventListener('change', apply)
apply()

export function useTheme() {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), resolved)
}

export function useThemePref() {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), themePref)
}

export function useAccentPref() {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), accentPref)
}
