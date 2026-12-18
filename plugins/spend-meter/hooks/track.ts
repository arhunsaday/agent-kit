// The budget track, drawn as plan-progress draws its bars: a pill on a grey rail, a fill that warms from grey to the
// level colour with a scatter of dots denser towards the head, and a knob pill at the head that carries the figure.
// The terminal gets Raster cells (braille dots on true-colour backgrounds), the desktop an SVG of the same shape.

import type { Level } from './money'

export const LEVEL_HEX: Record<Level, string> = { ok: '#18883A', near: '#AD6400', over: '#C5353E' }
export const TRACK_H = 22
// the desktop image is taller than the track, so stacked rows keep a few pixels between them
export const SVG_H = 30

const DEFAULT = 0x01000000
const INK = [255, 255, 255]
const hex = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
const mix = (a: number[], b: number[], m: number) => a.map((v, i) => Math.round(v + ((b[i] ?? 0) - v) * m))
const rgb = (c: number[]) => `rgb(${c.join(',')})`
const pack = (c: number[]) => ((c[0] ?? 0) << 16) | ((c[1] ?? 0) << 8) | (c[2] ?? 0)
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)
const hash = (a: number, b: number, k: number) => {
  const x = Math.sin(a * 127.1 + b * 311.7 + k * 74.7) * 43758.5453
  return x - Math.floor(x)
}
const clamp01 = (f: number) => Math.max(0, Math.min(1, f))
// A Raster cell takes one printable character one column wide: the knob's figure is ASCII, anything else a dot.
const ascii = (s: string) => s.replace(/[^\x20-\x7e]/g, '·')

const BRAILLE_BITS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
]

/** One row of Raster cells, base64 of [character, foreground, background] words, as the host's Raster takes them. */
export function trackCells(f: number, W: number, level: Level, isLight: boolean, figure: string): string {
  const cells: [number, number, number][] = Array.from({ length: W }, () => [32, DEFAULT, DEFAULT])
  const back = isLight ? [255, 255, 255] : [24, 24, 27]
  const acc = hex(LEVEL_HEX[level])
  const light = mix(acc, INK, 0.35)
  const grey = [120, 118, 128]
  const rail = mix(back, [128, 128, 128], isLight ? 0.14 : 0.18)
  const fill = mix(rail, acc, 0.17)
  const fx = clamp01(f) * W
  for (let x = 0; x < W; x++) cells[x] = [32, DEFAULT, pack(x + 0.5 < fx ? fill : rail)]

  // braille dots, denser and warmer towards the head
  for (let col = 0; col < Math.min(W, Math.ceil(fx)); col++) {
    const u = Math.min(1, (col + 0.5) / Math.max(1, fx))
    const dense = 0.22 + 0.78 * Math.pow(u, 1.5)
    let bits = 0
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 2; c++) {
        const sx = col * 2 + c
        if (sx / 2 >= fx || hash(sx, r, 1) > dense * 0.6) continue
        bits |= BRAILLE_BITS[r]?.[c] ?? 0
      }
    }
    if (bits === 0) continue
    const tone = mix(grey, light, Math.min(1, Math.pow(u, 0.9) * 1.1))
    cells[col] = [0x2800 + bits, pack(mix(fill, tone, 0.35 + 0.65 * dense)), pack(fill)]
  }

  // the knob: a pill in the level colour at the head, carrying the figure
  const text = W >= 16 ? ascii(figure) : ''
  const kw = Math.min(W, text.length + 2)
  const kx = Math.round(Math.max(0, Math.min(W - kw, fx - kw / 2)))
  for (let x = kx; x < kx + kw; x++) cells[x] = [32, DEFAULT, pack(acc)]
  for (let i = 0; i < text.length && kx + 1 + i < W; i++) cells[kx + 1 + i] = [text.charCodeAt(i), pack(INK), pack(acc)]

  const words = new Uint32Array(W * 3)
  cells.forEach((c, i) => words.set(c, i * 3))
  return (new Uint8Array(words.buffer) as Uint8Array & { toBase64: () => string }).toBase64()
}

const textWidth = (s: string, px = 6.7) => [...s].reduce((w, ch) => w + (/[ilI.,:;'|!]/.test(ch) ? 3.4 : /[mwMW]/.test(ch) ? 9.5 : px), 0)

/** The same track as an SVG, W px wide and SVG_H tall, the track centred; its background stays see-through. */
export function trackSvg(f: number, W: number, level: Level, figure: string): string {
  const H = TRACK_H
  const top = (SVG_H - H) / 2
  const fx = clamp01(f) * W
  const acc = hex(LEVEL_HEX[level])
  const light = mix(acc, INK, 0.32)
  const grey = [132, 130, 138]

  // pixels on a 3 px grid, 7 rows: a sparse grey field along the whole rail, and in the fill a scatter that grows
  // denser and warmer towards the head and twinkles, as plan-progress draws its bars
  let px = ''
  for (let col = 0; col * 3 < W; col++) {
    const x = col * 3
    if (x >= fx) {
      for (let r = 0; r < 7; r++) {
        if (hash(col, r, 3) < 0.3) px += `<rect x="${x}" y="${1 + r * 3}" width="2" height="2" class="g"/>`
      }
      continue
    }
    const u = Math.min(1, (x + 1.5) / Math.max(1, fx))
    const dense = 0.22 + 0.78 * Math.pow(u, 1.5)
    const tone = rgb(mix(grey, light, Math.min(1, Math.pow(u, 0.9) * 1.1)))
    const opacity = (0.35 + 0.65 * dense).toFixed(2)
    for (let r = 0; r < 7; r++) {
      if (hash(col, r, 1) > dense + 0.1) continue
      px += `<rect x="${x}" y="${1 + r * 3}" width="2" height="2" fill="${tone}" fill-opacity="${opacity}" class="t${Math.floor(hash(col, r, 2) * 4)}"/>`
    }
  }

  const text = W >= 160 ? figure : ''
  const kw = text ? textWidth(text) + 20 : H
  const kx = Math.max(kw / 2, Math.min(W - kw / 2, fx))
  const knob =
    `<rect x="${(-kw / 2).toFixed(1)}" y="0" width="${kw.toFixed(1)}" height="${H}" rx="${H / 2}" fill="${LEVEL_HEX[level]}"/>` +
    (text ? `<text x="0" y="${H / 2 + 4.2}" text-anchor="middle" class="kt">${esc(text)}</text>` : '')
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${SVG_H}" viewBox="0 0 ${W} ${SVG_H}">` +
    `<style>.kt{font:500 12px 'Anthropic Sans',ui-sans-serif,system-ui,-apple-system,'Segoe UI','Helvetica Neue',Helvetica,Arial,sans-serif;fill:#FFFFFF}` +
    `.g{fill:#8A8892;fill-opacity:.22}` +
    `.t0,.t1,.t2,.t3{animation:tw 2.2s ease-in-out infinite}.t1{animation-duration:2.8s;animation-delay:-.7s}.t2{animation-duration:1.9s;animation-delay:-1.3s}.t3{animation-duration:3.3s;animation-delay:-.4s}` +
    `@keyframes tw{0%,100%{opacity:1}50%{opacity:.45}}@media (prefers-reduced-motion:reduce){.t0,.t1,.t2,.t3{animation:none}}</style>` +
    `<defs><clipPath id="pill"><rect width="${W}" height="${H}" rx="${H / 2}"/></clipPath>` +
    `<linearGradient id="base" x1="0" x2="${fx.toFixed(1)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${rgb(acc)}" stop-opacity=".05"/><stop offset="1" stop-color="${rgb(acc)}" stop-opacity=".33"/></linearGradient></defs>` +
    `<g transform="translate(0 ${top})"><g clip-path="url(#pill)"><rect width="${W}" height="${H}" fill="#808080" fill-opacity=".16"/>` +
    `<rect width="${fx.toFixed(1)}" height="${H}" fill="url(#base)"/>${px}</g>` +
    `<g transform="translate(${kx.toFixed(1)} 0)">${knob}</g></g></svg>`
  )
}
