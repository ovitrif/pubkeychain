import { loadFont as loadSans } from '@remotion/google-fonts/Geist'
import { loadFont as loadMono } from '@remotion/google-fonts/GeistMono'

export const sans = loadSans('normal', { weights: ['400', '500', '600', '700', '800'], subsets: ['latin'] }).fontFamily
export const mono = loadMono('normal', { weights: ['400', '500', '600'], subsets: ['latin'] }).fontFamily

export const FPS = 30

export const c = {
  bg: '#07080a',
  panel: '#101210',
  lime: '#c8ff00',
  limeDeep: '#7fae00',
  text: '#ffffff',
  muted: 'rgba(255,255,255,0.74)',
  dim: 'rgba(255,255,255,0.52)',
  line: 'rgba(255,255,255,0.09)',
}
