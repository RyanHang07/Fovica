import type { Asset, FacetName } from '../types'

/* Local, deterministic previews for the development fixture. They are not
   pretends at real thumbnails: every card says synthetic in the inspector. */

const PALETTES: Record<string, { paper: string; wash: string; ink: string; mid: string; accent: string }> = {
  red: { paper: '#f2e6de', wash: '#e6c4b8', ink: '#6e241c', mid: '#b96350', accent: '#9f3325' },
  orange: { paper: '#f4e9dc', wash: '#ecd0b2', ink: '#6f3a16', mid: '#c07a45', accent: '#a95422' },
  yellow: { paper: '#f4efe0', wash: '#e9dba9', ink: '#5c4a16', mid: '#b79a3e', accent: '#8f7420' },
  green: { paper: '#e9ede3', wash: '#c5d2ba', ink: '#2c4530', mid: '#6f8a68', accent: '#456b47' },
  blue: { paper: '#e6ebef', wash: '#bdcbd7', ink: '#22384d', mid: '#67839b', accent: '#315576' },
  purple: { paper: '#ece7ed', wash: '#d3c6d7', ink: '#413047', mid: '#8a7392', accent: '#5e4566' },
  pink: { paper: '#f2e5e7', wash: '#e5c4c9', ink: '#5c2934', mid: '#b06f7c', accent: '#944b5c' },
  brown: { paper: '#efe7dc', wash: '#d9c6ae', ink: '#493323', mid: '#9e7d5f', accent: '#77543a' },
  neutral: { paper: '#efede7', wash: '#d6d1c5', ink: '#302d28', mid: '#7d776c', accent: '#57534b' },
}

const GLYPHS = ['A', 'R', 'g', 'M', '&', 'Q', 'S', 'a', 'K', 'e', 'N', 'V', 'W', 'y', 'B', 'T']

function hashSeed(input: number): number {
  let t = input + 0x6d2b79f5
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return (t ^ (t >>> 14)) >>> 0
}

function rngFrom(seed: number): () => number {
  let a = hashSeed(seed)
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hueOf(asset: Pick<Asset, 'facets'>): string {
  return asset.facets.hue?.[0] ?? 'neutral'
}

function fontMark(asset: Pick<Asset, 'seed' | 'label'>): string {
  const glyph = GLYPHS[Math.floor(rngFrom(asset.seed)() * GLYPHS.length)]
  return glyph || asset.label.slice(0, 1) || 'A'
}

function imageBody(rng: () => number, p: typeof PALETTES[string]): string {
  const rectX = 18 + rng() * 48
  const rectY = 34 + rng() * 48
  const rectW = 110 + rng() * 70
  const rectH = 96 + rng() * 76
  const cx = 54 + rng() * 120
  const cy = 70 + rng() * 130
  const r = 26 + rng() * 44
  const dots: string[] = []
  for (let row = 0; row < 6; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      dots.push(`<circle cx="${28 + col * 25}" cy="${190 + row * 14}" r="${1.1 + rng() * 1.4}" fill="${p.ink}" opacity="${0.2 + rng() * 0.5}"/>`)
    }
  }
  return `
    <rect x="0" y="0" width="240" height="300" fill="${p.paper}"/>
    <rect x="${rectX}" y="${rectY}" width="${rectW}" height="${rectH}" fill="${p.mid}"/>
    <rect x="${rectX + 22}" y="${rectY + 20}" width="${rectW * 0.55}" height="${rectH * 0.5}" fill="${p.wash}" opacity="0.9"/>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="${p.accent}" opacity="0.88"/>
    <path d="M${rectX - 6} 168 L${rectX + rectW + 10} ${118 + rng() * 40}" stroke="${p.ink}" stroke-width="1.2" opacity="0.55"/>
    ${dots.join('')}
  `
}

function fontBody(asset: Pick<Asset, 'seed' | 'label' | 'facets'>, p: typeof PALETTES[string]): string {
  const glyph = fontMark(asset)
  const lines = Array.from({ length: 4 }, (_, i) => {
    const w = 52 + ((asset.seed >> (i * 3)) % 92)
    return `<rect x="26" y="${222 + i * 9}" width="${w}" height="2" fill="${p.ink}" opacity="${0.52 - i * 0.07}"/>`
  }).join('')
  const spacing = (asset.facets.type_style ?? []).includes('condensed') ? 0.78 : (asset.facets.type_style ?? []).includes('extended') ? 1.34 : 1
  return `
    <rect x="0" y="0" width="240" height="300" fill="${p.paper}"/>
    <rect x="0" y="0" width="240" height="8" fill="${p.ink}"/>
    <text x="120" y="190" text-anchor="middle" fill="${p.ink}" font-family="Georgia, 'Times New Roman', serif" font-size="${150 * spacing}" font-weight="400" letter-spacing="${(spacing - 1) * 18}">${glyph}</text>
    <rect x="24" y="206" width="192" height="1" fill="${p.ink}" opacity="0.4"/>
    ${lines}
    <text x="26" y="274" fill="${p.ink}" font-family="monospace" font-size="8" letter-spacing="1.4">SYNTHETIC SPECIMEN</text>
    <text x="214" y="274" text-anchor="end" fill="${p.ink}" font-family="monospace" font-size="8">${String(asset.seed % 97).padStart(2, '0')}</text>
  `
}

function pdfBody(rng: () => number, p: typeof PALETTES[string]): string {
  const col = (x: number) => Array.from({ length: 8 }, (_, i) => {
    const w = 48 + rng() * 40
    return `<rect x="${x}" y="${96 + i * 13}" width="${w}" height="2.1" fill="${p.ink}" opacity="${0.62 - i * 0.035}"/>`
  }).join('')
  return `
    <rect x="0" y="0" width="240" height="300" fill="${p.paper}"/>
    <rect x="0" y="0" width="240" height="12" fill="${p.accent}" opacity="0.8"/>
    <rect x="20" y="26" width="138" height="10" fill="${p.ink}" opacity="0.88"/>
    <rect x="20" y="43" width="94" height="4" fill="${p.ink}" opacity="0.45"/>
    <path d="M20 62 H220" stroke="${p.ink}" stroke-width="1" opacity="0.4"/>
    <rect x="20" y="72" width="70" height="3" fill="${p.accent}" opacity="0.7"/>
    ${col(20)}
    ${col(124)}
    <rect x="196" y="286" width="24" height="2" fill="${p.ink}" opacity="0.4"/>
    <text x="20" y="290" fill="${p.ink}" font-family="monospace" font-size="7" letter-spacing="1.2">SYNTHETIC PAGE</text>
  `
}

function webBody(rng: () => number, p: typeof PALETTES[string]): string {
  return `
    <rect x="0" y="0" width="240" height="300" fill="${p.paper}"/>
    <rect x="0" y="0" width="240" height="19" fill="${p.ink}" opacity="0.9"/>
    <circle cx="11" cy="9.5" r="2.4" fill="${p.paper}" opacity="0.8"/>
    <circle cx="20" cy="9.5" r="2.4" fill="${p.paper}" opacity="0.55"/>
    <circle cx="29" cy="9.5" r="2.4" fill="${p.paper}" opacity="0.35"/>
    <rect x="148" y="6" width="68" height="7" rx="3.5" fill="${p.paper}" opacity="0.22"/>
    <rect x="18" y="40" width="88" height="9" fill="${p.ink}" opacity="0.86"/>
    <rect x="18" y="56" width="62" height="4" fill="${p.ink}" opacity="0.45"/>
    <rect x="18" y="80" width="204" height="126" fill="${p.mid}"/>
    <rect x="18" y="80" width="204" height="126" fill="url(#g)" opacity="0.7"/>
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p.wash}" stop-opacity="0.2"/><stop offset="1" stop-color="${p.accent}" stop-opacity="0.55"/></linearGradient></defs>
    <circle cx="${52 + rng() * 120}" cy="${120 + rng() * 50}" r="${20 + rng() * 22}" fill="${p.paper}" opacity="0.35"/>
    <rect x="18" y="222" width="64" height="5" fill="${p.ink}" opacity="0.8"/>
    <rect x="18" y="234" width="204" height="2" fill="${p.ink}" opacity="0.35"/>
    <rect x="18" y="242" width="160" height="2" fill="${p.ink}" opacity="0.28"/>
    <rect x="18" y="258" width="50" height="18" fill="${p.accent}" opacity="0.8"/>
    <text x="43" y="270" text-anchor="middle" fill="${p.paper}" font-family="monospace" font-size="6" letter-spacing="1">ENTER</text>
  `
}

export function makeThumbnail(asset: Pick<Asset, 'kind' | 'seed' | 'facets' | 'label'>): string {
  const p = PALETTES[hueOf(asset)] ?? PALETTES.neutral
  const rng = rngFrom(asset.seed)
  let body: string
  if (asset.kind === 'font') body = fontBody(asset, p)
  else if (asset.kind === 'pdf') body = pdfBody(rng, p)
  else if (asset.kind === 'web') body = webBody(rng, p)
  else body = imageBody(rng, p)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="300" viewBox="0 0 240 300">${body}</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

export const FACET_HUES: Record<FacetName, string> = {
  format: '#1f78b4',
  composition: '#ff7f00',
  type_class: '#6a3d9a',
  type_style: '#33a02c',
  hue: '#e31a1c',
  color_treatment: '#b15928',
  image_kind: '#a6cee3',
  technique: '#fdbf6f',
  style: '#cab2d6',
}
