import React from 'react'
import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame } from 'remotion'
import { Lights, easeInOut } from './kit'

export const HERO_FPS = 60
const HOLD = 2.4 * HERO_FPS
const SLIDE = 0.42 * HERO_FPS
const PAGES = ['hero-1-list', 'hero-2-entry', 'hero-3-agents']
export const HERO_FRAMES = Math.round(PAGES.length * (HOLD + SLIDE))
export const HERO_W = 824
export const HERO_H = 1040

const WIN_W = 728
const SRC_W = 824
/** The stills are 412 pt wide mini windows. */
const K = WIN_W / 412
const CROP_H = 1060
const WIN_H = Math.round((CROP_H * WIN_W) / SRC_W)

/** Mini-mode pages sliding in a transparent, shadowed window, looping back to the first page. */
export const Hero: React.FC = () => {
  const f = useCurrentFrame()
  const step = HOLD + SLIDE
  const i = Math.floor(f / step)
  const p = interpolate(f - i * step, [HOLD, step], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: easeInOut })
  const x = -(i + p) * WIN_W
  const pages = [...PAGES, PAGES[0]]
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
      <div
        style={{
          width: WIN_W,
          height: WIN_H,
          borderRadius: 30,
          overflow: 'hidden',
          position: 'relative',
          background: '#0b0c0a',
          boxShadow: '0 22px 48px rgba(0,0,0,0.38), 0 0 0 1.5px rgba(255,255,255,0.10)',
        }}
      >
        <div style={{ position: 'absolute', top: 0, left: 0, display: 'flex', transform: `translateX(${x}px)` }}>
          {pages.map((pg, k) => (
            <div key={k} style={{ width: WIN_W, height: WIN_H, overflow: 'hidden' }}>
              <Img src={staticFile(`footage/stills/${pg}.png`)} style={{ width: WIN_W, display: 'block' }} />
            </div>
          ))}
        </div>
        <Lights k={K} cy={25.25} />
        <div style={{ position: 'absolute', inset: 0, borderRadius: 30, boxShadow: 'inset 0 1.5px 0 rgba(255,255,255,0.08)', pointerEvents: 'none' }} />
      </div>
    </AbsoluteFill>
  )
}
