// Packs the rendered Hero PNG sequence into the README's lossless animated webp,
// merging identical consecutive frames into one longer frame.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const dir = 'out/hero'
const out = '../assets/hero.webp'
const ms = 1000 / 60

const frames = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort()
const runs = []
for (const f of frames) {
  const hash = createHash('sha1').update(fs.readFileSync(path.join(dir, f))).digest('hex')
  const last = runs.at(-1)
  if (last && last.hash === hash) last.n++
  else runs.push({ file: path.join(dir, f), hash, n: 1 })
}

// Held pages stay lossless; frames in motion are on screen for 17 ms, so they go lossy.
const args = ['-loop', '0', '-m', '6', '-exact']
for (const r of runs) {
  const quality = r.n > 1 ? ['-lossless', '-q', '100'] : ['-lossy', '-q', '88']
  args.push('-d', String(Math.round(r.n * ms)), ...quality, r.file)
}
fs.mkdirSync(path.dirname(out), { recursive: true })
execFileSync('img2webp', [...args, '-o', out], { stdio: 'inherit' })
console.log(`${out}: ${runs.length} frames from ${frames.length}, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`)
