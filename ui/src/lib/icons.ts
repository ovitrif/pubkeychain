// Entry icons are stored in the vault as small PNGs (KeePass custom icons), so they sync and show
// in KeePassXC and Strongbox too. Everything is rasterized here, in the browser.

import { api } from '@/lib/api'

export const ICON_PX = 128

export const TINTS = [
  { name: 'Emerald', value: '#00ffaa' },
  { name: 'Sky', value: '#5cc8ff' },
  { name: 'Violet', value: '#a78bfa' },
  { name: 'Rose', value: '#fb7185' },
  { name: 'Amber', value: '#fbbf24' },
  { name: 'Silver', value: '#d4d4d8' },
  { name: 'Lime', value: '#c8ff00' },
]

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('the image could not be read'))
    img.src = src
  })
}

function canvas() {
  const c = document.createElement('canvas')
  c.width = c.height = ICON_PX
  return [c, c.getContext('2d')!] as const
}

const toB64 = (c: HTMLCanvasElement) => c.toDataURL('image/png').split(',')[1]

function draw(g: CanvasRenderingContext2D, img: HTMLImageElement, box: number) {
  const w = img.naturalWidth || ICON_PX
  const h = img.naturalHeight || ICON_PX
  const scale = Math.min(box / w, box / h)
  g.imageSmoothingQuality = 'high'
  g.drawImage(img, (ICON_PX - w * scale) / 2, (ICON_PX - h * scale) / 2, w * scale, h * scale)
}

/** A dark logo on a transparent background (GitHub, Apple…) would vanish on the dark theme. */
function darkOnClear(g: CanvasRenderingContext2D) {
  const { data } = g.getImageData(0, 0, ICON_PX, ICON_PX)
  let clear = 0
  let ink = 0
  let lum = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 40) clear++
    else if (data[i + 3] > 128) {
      ink++
      lum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255
    }
  }
  return ink > 0 && clear / (ICON_PX * ICON_PX) > 0.15 && lum / ink < 0.25
}

/** Any image (PNG, ICO, SVG, JPEG…) as a square PNG, scaled to fit; dark logos get a light plate. */
export async function imageToIcon(src: string) {
  const img = await loadImage(src)
  const [c, g] = canvas()
  draw(g, img, ICON_PX)
  if (darkOnClear(g)) {
    g.clearRect(0, 0, ICON_PX, ICON_PX)
    g.beginPath()
    g.roundRect(0, 0, ICON_PX, ICON_PX, 30)
    g.fillStyle = '#f4f4f5'
    g.fill()
    draw(g, img, ICON_PX * 0.66)
  }
  return toB64(c)
}

/** The website's own icon, as a PNG. */
export async function websiteIcon(url: string) {
  const { b64, mime } = await api.fetchIcon(url)
  return imageToIcon(`data:${mime};base64,${b64}`)
}

/** A gallery glyph (an inline `<svg>`) drawn in `tint` on a dark tile with a soft gradient. */
export async function glyphIcon(svg: SVGSVGElement, tint: string) {
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute('width', '64')
  clone.setAttribute('height', '64')
  clone.setAttribute('stroke', tint)
  clone.removeAttribute('class')
  const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`)
  const [c, g] = canvas()
  const r = 30
  g.beginPath()
  g.roundRect(0, 0, ICON_PX, ICON_PX, r)
  const bg = g.createLinearGradient(0, 0, ICON_PX, ICON_PX)
  bg.addColorStop(0, `${tint}40`)
  bg.addColorStop(1, `${tint}12`)
  g.fillStyle = '#12160d'
  g.fill()
  g.fillStyle = bg
  g.fill()
  g.drawImage(img, 32, 32, 64, 64)
  return toB64(c)
}

/** Give entries that have a website but no icon their site's icon; returns how many got one. */
export async function fillMissingIcons(entries: { uuid: string; url: string | null; icon?: string }[]) {
  let done = 0
  for (const e of entries) {
    if (e.icon || !e.url) continue
    try {
      await api.setIcon(e.uuid, await websiteIcon(e.url))
      done++
    } catch {
      // Sites without a usable icon keep the letter tile.
    }
  }
  if (done) window.dispatchEvent(new Event('pkc:icons'))
  return done
}
