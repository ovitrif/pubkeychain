import { loadFont as loadSans } from '@remotion/google-fonts/Geist'
import { loadFont as loadMono } from '@remotion/google-fonts/GeistMono'

export const sans = loadSans('normal', { weights: ['400', '500', '600', '700', '800'], subsets: ['latin'] }).fontFamily
export const mono = loadMono('normal', { weights: ['400', '500', '600'], subsets: ['latin'] }).fontFamily

export const FPS = 30

export const c = {
  bg: '#060909',
  panel: '#0e1312',
  /** Primary Pubkeychain vivid emerald-mint accent (#00ffaa). */
  lime: '#00ffaa',
  limeDeep: '#00a86b',
  /** Pubky brand lime (#c8ff00) — reserved for "Pubky" in the KeePass meets Pubky punchline. */
  pubky: '#c8ff00',
  text: '#ffffff',
  muted: 'rgba(255,255,255,0.78)',
  dim: 'rgba(255,255,255,0.55)',
  line: 'rgba(255,255,255,0.09)',
}
