import { Application, CanvasSource, Container, ImageSource, Graphics, Rectangle, Sprite, Text, Texture } from 'pixi.js'
// Pixi builds functions from strings by default, which the desktop app's
// content policy blocks. Without this the packaged map is blank.
import 'pixi.js/unsafe-eval'
import type { Asset, Edge, LayoutRow } from '../types'
import { explainEdge, type EdgeExplanation } from './explain'
import { computeLensTargets } from './lens'
import { nearbyPairs } from './nearby'

/**
 * The field: a small 3D projection of the library, drawn with Pixi.
 *
 * World positions come from the sidecar layout (x, y, z in [-1, 1]). Nodes are
 * projected through a fixed perspective camera, sorted by depth, and drawn as
 * dots. Edges are thin lines behind them. Nothing here decides grouping: the
 * layout already did, so the field is only a camera over it.
 */

const FOCAL = 900
const CAMERA = 1150
/** World units per unit of layout z. Kept in sync with sidecar `DEPTH_UNITS`. */
const DEPTH = 260
/** S5 edge budgets by semantic zoom. Library is the fitted overview; region
    starts as soon as nodes carry thumbnails; detail is the close inspection
    tier, where only the selected node's strongest links survive. */
const EDGE_BUDGETS = { library: 120, region: 24, detail: 6 } as const
/** Per-node ceiling while choosing an edge tier, so the strongest hub does not
    swallow the budget and groups stay legible as groups. */
const EDGE_DEGREE_CAP = { library: 3, region: 2 } as const
/** Semantic zoom tiers, measured against the fitted overview rather than as
    absolute zoom, so the overview always reads the same whatever the window or
    library size. At the overview every reference is a dot; from TIER_IMAGE up
    previews crossfade in; from TIER_DETAIL up they grow into the close
    inspection size. Edge budgets follow the same tiers. */
const TIER_IMAGE = 1.5
const TIER_DETAIL = 2.5
/** Preview size (longest side, CSS px) at TIER_IMAGE, at TIER_DETAIL, and the cap. */
const IMAGE_MIN = 18
const IMAGE_MID = 42
const IMAGE_MAX = 120
/** No preview grows past this share of the projected packing gap, so
    neighbours at the same depth never overlap. */
const IMAGE_ROOM = 0.92
/** Longest side of a map preview texture. The map never draws a preview
    larger than this on a 2x screen, so decoding the full preview only costs
    memory and shimmers when it is minified without mipmaps. */
const THUMB_TEXTURE = 256
/** Previews start loading a few at a time, so zooming into a large library
    spreads decoding over frames instead of stalling one. */
const THUMB_STARTS_PER_FRAME = 4
const THUMB_IN_FLIGHT = 8
/** How many of the selected node's links are drawn, strongest first. */
const SELECTION_LINKS = 12
/** The selected node's ring pulses for this long, then holds still so the map
    can stop drawing. */
const PULSE_MS = 2400
/** Spatial index cell and edge pick tolerance, both in screen pixels. The
    world 128-unit cell projects to roughly this after the fitted camera. */
const HIT_CELL = 128
const EDGE_TOLERANCE = 8
/** Samples per edge when filling the spatial index; denser than the cell so no
    cell an edge crosses is missed. */
const EDGE_SAMPLES = 24
/** Chords per arc when measuring how near the pointer is to an edge. */
const ARC_CHORDS = 12
const LENS_DURATION = 680
/** Edges bow gently: the control point sits this fraction of the edge's
    length off the straight line, capped, so long links read as arcs and
    crossings meet at an angle instead of merging. */
const EDGE_BEND = 0.08
const EDGE_BEND_MAX = 26
/** A ground-coloured line under bright edges, so a highlighted link stays
    readable where it crosses the receded web. */
const EDGE_CASING = 3
/** World units a cluster must shift to count as visibly moving. */
const LENS_VISIBLE_SHIFT = 12
/** More clusters than this moving at once dissolve instead. */
const LENS_MAX_MOVING = 4
/** Edges, hull and labels step back to this while nodes move. */
const LENS_CHROME_LOW = 0.2
const LIT_PULSE_MS = 300

/** One regroup's timeline, in ms from its start. Exit fades the chrome, the
    camera moves before the nodes, the move runs, and enter brings the chrome
    back over the move's last 200 ms. A dissolve fades out, snaps, fades in. */
interface LensPlan {
  mode: 'move' | 'dissolve'
  camera: number
  exit: number
  moveStart: number
  move: number
  enterStart: number
  enter: number
  end: number
}

const DOT = 3.35
/** Looser packing than the sidecar layout: more room between nodes to look through. */
const SPREAD = 1.2
/** Minimum 3D gap between two nodes, enforced by a packing pass. Dense library
    groups are the point of the map, but at the fitted zoom two references
    inside one lobe must still read as separate marks. */
const MIN_GAP = 40
const RELAX_PASSES = 160
/** Minimum projected gap in view-plane units for the default camera. The
    sidecar already spaces nodes in 3D; this only stops pairs aligned in depth
    from landing on the same pixel at fit. It is deliberately far below
    MIN_GAP: at 500 nodes a full 40-unit screen gap cannot fit in the exposed
    map and trying to enforce it tears groups apart. */
const VIEW_GAP = 12
/** Below this many nodes there is room for a wider gap, and a small cloud fits
    at a lower zoom that would otherwise shrink the gap on screen. */
const VIEW_GAP_FULL = 250
const VIEW_PASSES = 280
const VIEW_PUSH_EPSILON = 0.1
/** The view-plane pass can move two nodes toward each other in 3D when other
    screen overlaps push them. Repair any pair below this floor and re-settle
    the home view until both gaps hold. */
const SETTLE_GAP = 32
const SETTLE_PASSES = 60
const SETTLE_ROUNDS = 16
/** The soft dot texture is 64px; the visible core is about 34% of that. */
const TEX = 64
const SPRITE = 3.8
/** The camera sits off-axis so the cloud has visible depth, not just a tilted
    plane. Drag orbits from here, and around the selection when one is open. */
const DEFAULT_YAW = 0.62
const DEFAULT_PITCH = -0.34
/** How far the camera may tilt. ±72° looks over and under the cloud without
    going edge-on, where every node lands on one line and depth stops reading. */
const PITCH_LIMIT = 1.25
/** A pan drag stops at the cloud's own rotated extent, with a few units of
    slack for float comfort. Panning further would only push the map behind the
    library window or off the frame, so bringing the farthest node to the middle
    of the view is as far as it goes. */
const PAN_SLACK = 8
/** Depth spread relative to the x/y spread. 1 would be a sphere; below ~0.5
    the cloud reads as a tilted sheet. */
const DEPTH_RATIO = 0.85
/** How many spatially nearest nodes brighten around a selection. */
const NEAREST = 6
/** Every layout is rescaled to this x/y spread (standard deviation, world
    units) and centred, so depth, packing gaps and the camera distance mean the
    same thing whatever units the layout source uses. Matches the sidecar's
    native spread. */
const SPREAD_TARGET = 165

export interface SceneCallbacks {
  onSelect: (assetId: string | null) => void
  onHover: (assetId: string | null) => void
  onEdgeHover: (explanation: EdgeExplanation | null) => void
}

export interface SceneData {
  assets: Asset[]
  layout: LayoutRow[]
  edges: Edge[]
}

export interface SceneOptions {
  reducedMotion: boolean
  darkMode: boolean
  /** Multiplier on the base-field edge alpha. */
  edgeBrightness?: number
}

interface SceneNode {
  asset: Asset
  x: number
  y: number
  z: number
  /** Positions before any query lens. Clearing a query returns to these. */
  homeX: number
  homeY: number
  homeZ: number
  sx: number
  sy: number
  scale: number
  near: number
  /** Stable star size. Most nodes sit near 1; a few carry the field. */
  mass: number
  screenRadius: number
  hitRadius: number
  dot: Sprite
  glow: Sprite
  thumb: Sprite
  /** Thin frame behind a preview so light images keep an edge on a light map. */
  plate: Sprite
  thumbUrl: string
  thumbAspect: number
  thumbReady: boolean
  /** Previews load on demand, the first time the node is drawn as an image. */
  thumbRequested: boolean
  /** Half extents of the drawn preview, or 0 when the node is a dot. */
  halfW: number
  halfH: number
  /** Visible radius of the dot core, in screen px. */
  markR: number
  lensFromX: number
  lensFromY: number
  lensFromZ: number
  lensToX: number
  lensToY: number
  lensToZ: number
  lensDelay: number
  lensDuration: number
}

interface RGB {
  dot: number
  edge: number
  /** Preview frame colour, drawn at PLATE_ALPHA, mirroring --line-strong. */
  plate: number
  signal: number
  signalHi: number
  ink: number
  /** The map's ground, mirroring --bg, for the casing under bright edges. */
  ground: number
}

interface ScreenPoint {
  x: number
  y: number
}

interface ScreenRect {
  x: number
  y: number
  w: number
  h: number
}

const PLATE_ALPHA = 0.22

const DARK: RGB = {
  dot: 0xc6c2d2,
  edge: 0x9d99ab,
  plate: 0xffffff,
  signal: 0x8466ff,
  signalHi: 0xa78bfa,
  ink: 0xf2f1f4,
  ground: 0x101014,
}

const LIGHT: RGB = {
  dot: 0x55535e,
  edge: 0x8a8794,
  plate: 0x000000,
  signal: 0x5b3df5,
  signalHi: 0x7c5cff,
  ink: 0x101014,
  ground: 0xf3f2f0,
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

/** Stable 0..1 value for an id. Layout and depth must survive a reload. */
/** Whether a label rectangle touches a circular mark (dot, hit disc or ring). */
function rectHitsCircle(rect: ScreenRect, cx: number, cy: number, radius: number): boolean {
  const nx = Math.max(rect.x, Math.min(cx, rect.x + rect.w))
  const ny = Math.max(rect.y, Math.min(cy, rect.y + rect.h))
  return Math.hypot(cx - nx, cy - ny) <= radius
}

function hash(text: string): number {
  let total = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    total ^= text.charCodeAt(index)
    total = Math.imul(total, 16777619)
  }
  return ((total >>> 0) % 10000) / 10000
}


/** A crisp disc. Unselected nodes are marks, not lights; only the selected
    reference gets a soft halo from the second texture. */
function makeDotTexture(): Texture {
  const canvas = document.createElement('canvas')
  canvas.width = TEX
  canvas.height = TEX
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const half = TEX / 2
    const gradient = ctx.createRadialGradient(half, half, 0, half, half, half)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(0.3, 'rgba(255,255,255,1)')
    gradient.addColorStop(0.36, 'rgba(255,255,255,0.85)')
    gradient.addColorStop(0.41, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, TEX, TEX)
  }
  return Texture.from(canvas)
}

/** The soft halo, used only for the selected node. */
function makeGlowTexture(): Texture {
  const canvas = document.createElement('canvas')
  canvas.width = TEX
  canvas.height = TEX
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const half = TEX / 2
    const gradient = ctx.createRadialGradient(half, half, 0, half, half, half)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(0.14, 'rgba(255,255,255,0.97)')
    gradient.addColorStop(0.26, 'rgba(255,255,255,0.6)')
    gradient.addColorStop(0.42, 'rgba(255,255,255,0.15)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, TEX, TEX)
  }
  return Texture.from(canvas)
}

/** A wide, soft wash for the 3% region tint. No hard edge, because a crisp
    boundary would imply membership the data does not have. */
function makeRegionTexture(): Texture {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const half = 64
    const gradient = ctx.createRadialGradient(half, half, 0, half, half, half)
    gradient.addColorStop(0, 'rgba(255,255,255,0.55)')
    gradient.addColorStop(0.45, 'rgba(255,255,255,0.32)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 128, 128)
  }
  return Texture.from(canvas)
}

/** Decode a preview once, downscale it to the map's texture size and upload it
    with mipmaps, so small thumbnails stay crisp instead of shimmering. */
/** Exponential ease that lands exactly on the target once within `snap`, so
    the map can tell it has settled and stop drawing. */
function ease(current: number, target: number, rate: number, snap: number): number {
  const next = current + (target - current) * rate
  return Math.abs(target - next) <= snap ? target : next
}

async function loadMapTexture(url: string): Promise<Texture> {
  // Raster previews decode and downscale off the main thread. SVG cannot be
  // decoded by createImageBitmap from a blob, so it takes the image path.
  if (!url.startsWith('data:image/svg') && !url.endsWith('.svg') && 'createImageBitmap' in window) {
    try {
      const response = await fetch(url)
      if (!response.ok) throw new Error(`Preview ${response.status}`)
      const blob = await response.blob()
      const probe = await createImageBitmap(blob)
      const fit = Math.min(1, THUMB_TEXTURE / Math.max(probe.width, probe.height))
      let bitmap = probe
      if (fit < 1) {
        bitmap = await createImageBitmap(blob, {
          resizeWidth: Math.max(1, Math.round(probe.width * fit)),
          resizeHeight: Math.max(1, Math.round(probe.height * fit)),
          resizeQuality: 'high',
        })
        probe.close()
      }
      return new Texture({
        source: new ImageSource({ resource: bitmap, autoGenerateMipmaps: true, scaleMode: 'linear' }),
      })
    } catch {
      // Fall through to the image path, which also handles cross-origin cases.
    }
  }
  const image = new Image()
  image.decoding = 'async'
  if (!url.startsWith('data:') && !url.startsWith('blob:')) image.crossOrigin = 'anonymous'
  image.src = url
  await image.decode()
  const naturalW = image.naturalWidth || THUMB_TEXTURE
  const naturalH = image.naturalHeight || THUMB_TEXTURE
  const fit = Math.min(1, THUMB_TEXTURE / Math.max(naturalW, naturalH))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(naturalW * fit))
  canvas.height = Math.max(1, Math.round(naturalH * fit))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No 2D context for the preview')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  return new Texture({
    source: new CanvasSource({ resource: canvas, autoGenerateMipmaps: true, scaleMode: 'linear' }),
  })
}

export class FieldScene {
  private app: Application | null = null
  private host: HTMLElement
  private callbacks: SceneCallbacks
  private nodes = new Map<string, SceneNode>()
  private order: SceneNode[] = []
  /** Every edge, strongest first. The visible subset is capped per zoom tier. */
  private allEdges: Edge[] = []
  private edges: Edge[] = []
  private edgeTierBudget: number = EDGE_BUDGETS.library
  /** Membership hash of the nodes in the exposed map at region tier. Edges
      are reselected only after the camera settles and this changes. */
  private regionEdgeKey = ''
  private texture: Texture | null = null
  private glowTexture: Texture | null = null
  private regionTexture: Texture | null = null
  private regionTintLayer = new Container()
  private regionHull = new Graphics()
  private regionSprites = new Map<string, Sprite>()
  private edgeLayer = new Graphics()
  private dashLayer = new Graphics()
  private nodeLayer = new Container()
  private overlay = new Container()
  private ring = new Graphics()
  private tooltip = new Container()
  private tooltipBg = new Graphics()
  private tooltipTitle = new Text({
    text: '',
    style: {
      fontFamily: 'Noto Sans, system-ui, sans-serif',
      fontSize: 11,
      fontWeight: '600',
      fill: '#f2f1f4',
    },
  })
  private tooltipDetail = new Text({
    text: '',
    style: {
      fontFamily: 'Noto Sans, system-ui, sans-serif',
      fontSize: 10,
      fontWeight: '400',
      fill: '#a6a4ae',
      wordWrap: true,
      wordWrapWidth: 230,
      lineHeight: 14,
    },
  })
  private thumbnailCache = new Map<string, Texture>()
  private loadingThumbnails = new Set<string>()
  private nodeGrid = new Map<string, SceneNode[]>()
  private edgeGrid = new Map<string, Edge[]>()
  private hoveredEdge: Edge | null = null
  private pinnedEdge: Edge | null = null
  private tooltipPoint = { x: 0, y: 0 }
  private queryRegion: string | null = null
  private lensRunning = false
  private lensStart = 0
  /** How the current regroup plays out, in ms from lensStart. */
  private lensPlan: LensPlan = {
    mode: 'move',
    camera: 0,
    exit: 0,
    moveStart: 0,
    move: 0,
    enterStart: 0,
    enter: 0,
    end: 0,
  }
  private lensSnapped = false
  /** 0..1 strength of the edges, hull and labels while a regroup runs. */
  private lensChrome = 1
  /** 0..1 strength of the whole field during a dissolve. */
  private lensFade = 1
  /** A short highlight on the lit cluster in place of motion. */
  private litPulseUntil = 0
  private darkMode = true
  private visibleThumbs = 0
  /** Region that currently owns the hull. Exposed for the dev-only tests. */
  private hullRegionId: string | null = null
  private label = new Text({
    text: '',
    style: {
      fontFamily: 'Noto Sans, system-ui, sans-serif',
      fontSize: 11,
      fontWeight: '500',
      fill: '#f2f1f4',
      letterSpacing: 0.2,
      dropShadow: { color: '#000000', alpha: 0.75, blur: 4, angle: 0, distance: 0 },
    },
  })
  private labelSub = new Text({
    text: '',
    style: {
      fontFamily: 'Noto Sans, system-ui, sans-serif',
      fontSize: 9,
      fontWeight: '400',
      fill: '#a6a4ae',
      letterSpacing: 0.3,
      dropShadow: { color: '#000000', alpha: 0.75, blur: 4, angle: 0, distance: 0 },
    },
  })
  private lit = new Set<string>()
  private selectedId: string | null = null
  private hoveredId: string | null = null
  /** Around the selection: nodes joined to it by an edge, and the nearest few
      in 3D space. Both brighten so a selection reads as a neighbourhood. */
  private linked = new Set<string>()
  private nearby = new Set<string>()
  /** A timed camera move. While it runs it owns the camera; any drag or wheel
      input cancels it and hands control back to the user. */
  private focusMove: {
    fromPanX: number
    fromPanY: number
    fromZoom: number
    toPanX: number
    toPanY: number
    toZoom: number
    start: number
    duration: number
  } | null = null
  private labelFor: string | null = null

  private yaw = DEFAULT_YAW
  private pitch = DEFAULT_PITCH
  private targetYaw = DEFAULT_YAW
  private targetPitch = DEFAULT_PITCH
  private zoom = 1
  private targetZoom = 1
  /** Pan in rotated view space, applied after yaw and pitch. Keeping it out of
      world space is what makes pointer-anchored zoom and pivot orbit one-line
      operations instead of degenerate inversions at yaw ±90°. */
  private panX = 0
  private panY = 0
  private targetPanX = 0
  private targetPanY = 0
  private parallaxX = 0
  private parallaxY = 0
  private targetParallaxX = 0
  private targetParallaxY = 0

  private dragging = false
  private dragMode: 'orbit' | 'pan' = 'orbit'
  private dragDistance = 0
  private lastPointer = { x: 0, y: 0 }
  /** Held Space turns a left drag into a pan. Tracked on window so the gesture
      works without the canvas owning keyboard focus. */
  private spaceHeld = false
  /** The node an orbit is turning around: the selection, sampled when the drag
      starts, with the screen point it must keep. Null orbits the view centre. */
  private orbitPivot: { x: number; y: number; z: number; sx: number; sy: number } | null = null
  private width = 1
  private height = 1
  // Screen space covered by the library window, measured by FieldCanvas from
  // the real panel element. Zero in the compact corner preview.
  private insetRight = 0
  private insetTop = 118
  private insetBottom = 48
  private insets = { right: 0, top: 118, bottom: 48 }
  private compact = false
  private frame = 0

  private reducedMotion: boolean
  /** Base-field edge alpha multiplier from Settings. Selection glow is not
      affected; only the unlit web that carries the cluster shape. */
  private edgeBrightness: number
  private colors: RGB
  private dataKey = ''
  private disposed = false
  private started = false
  private observer: ResizeObserver | null = null
  /** The map draws only when something changed. Anything that changes what is
      on screen sets this; camera easing and animations keep frames coming on
      their own until they settle. */
  private dirty = true
  private pulseUntil = 0
  private labelEasing = false
  /** Camera values the last frame was drawn with. A change from outside the
      scene (tests, devtools) still gets a frame. */
  private drawn = { zoom: NaN, panX: NaN, panY: NaN, yaw: NaN, pitch: NaN }
  /** The fitted overview zoom. Tiers and the wheel limits are relative to it. */
  private fitRef = 1
  /** 0 = dots, 1 = previews. Eases between the two when the tier changes. */
  private imageMix = 0
  /** Incident edges per node id, strongest first. Cleared on new data. */
  private linkCache = new Map<string, Edge[]>()
  private selectionLinks: Edge[] = []
  private selectionHidden = 0
  private thumbsInFlight = 0
  private thumbStartsThisFrame = 0
  /** A preview was wanted this frame but the start budget ran out. */
  private thumbsWaiting = false

  constructor(host: HTMLElement, options: SceneOptions, callbacks: SceneCallbacks) {
    this.host = host
    this.callbacks = callbacks
    this.reducedMotion = options.reducedMotion
    this.darkMode = options.darkMode
    this.edgeBrightness = clamp(options.edgeBrightness ?? 1, 0.5, 3)
    this.colors = options.darkMode ? DARK : LIGHT
  }

  async init(): Promise<void> {
    const app = new Application()
    await app.init({
      // Sized by our own observer (see resize), not resizeTo: in the corner
      // preview the drawing buffer must keep its full size.
      width: Math.max(1, this.host.clientWidth),
      height: Math.max(1, this.host.clientHeight),
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(2, window.devicePixelRatio || 1),
    })
    if (this.disposed) {
      app.destroy(true, { children: true })
      return
    }
    this.app = app
    app.canvas.className = 'fld-canvas'
    this.host.appendChild(app.canvas)
    // A driver reset or sleep empties the canvas; Pixi rebuilds its buffers, and
    // the next tick has to draw even though nothing moved.
    app.canvas.addEventListener('webglcontextrestored', () => {
      this.dirty = true
    })
    app.stage.eventMode = 'static'
    app.stage.hitArea = app.screen

    this.texture = makeDotTexture()
    this.glowTexture = makeGlowTexture()
    this.regionTexture = makeRegionTexture()
    app.stage.addChild(this.regionTintLayer)
    app.stage.addChild(this.edgeLayer)
    app.stage.addChild(this.dashLayer)
    // The hull sits above the edges so its 1px line stays legible, but below
    // the nodes so thumbnails always sit on top of it.
    app.stage.addChild(this.regionHull)
    app.stage.addChild(this.nodeLayer)
    app.stage.addChild(this.overlay)
    this.nodeLayer.sortableChildren = true

    this.ring.visible = false
    this.overlay.addChild(this.ring)

    this.label.visible = false
    this.label.alpha = 0
    this.label.anchor.set(0, 0.5)
    this.label.resolution = 2
    this.overlay.addChild(this.label)

    this.labelSub.visible = false
    this.labelSub.alpha = 0
    this.labelSub.anchor.set(0, 0.5)
    this.labelSub.resolution = 2
    this.overlay.addChild(this.labelSub)

    this.tooltip.visible = false
    this.tooltip.eventMode = 'none'
    this.tooltipTitle.anchor.set(0, 0)
    this.tooltipTitle.resolution = 2
    this.tooltipDetail.anchor.set(0, 0)
    this.tooltipDetail.resolution = 2
    this.tooltip.addChild(this.tooltipBg)
    this.tooltip.addChild(this.tooltipTitle)
    this.tooltip.addChild(this.tooltipDetail)
    this.overlay.addChild(this.tooltip)

    this.bind()
    this.resize()
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(this.host)
    // The ticker only decides whether a frame is needed; the stage is drawn
    // by tick() when something changed instead of on every vsync.
    app.ticker.remove(app.render, app)
    this.warmShaders(app)
    app.ticker.add(() => this.tick())
    this.started = true
  }

  setData(data: SceneData): void {
    const layoutKey = data.layout
      .map((row) => `${row.assetId}:${row.x}:${row.y}:${row.z ?? 0}`)
      .join('|')
    this.allEdges = [...data.edges].sort((a, b) => (b.a ?? 0) - (a.a ?? 0))
    this.linkCache.clear()
    this.regionEdgeKey = ''
    this.dirty = true
    if (layoutKey === this.dataKey) {
      // Layout is stable but labels, thumbnails or facets may have changed.
      // Refresh the asset references without resetting the camera or home
      // coordinates.
      this.updateAssets(data.assets)
      if (this.selectedId) this.computeNeighbourhood()
      this.refreshEdgeBudget()
      return
    }
    this.dataKey = layoutKey
    this.buildNodes(data.assets, data.layout)
    this.computeNeighbourhood()
    // Edge selection reads region memberships and degrees, so nodes must exist.
    this.refreshEdgeBudget()
    if (this.lit.size) this.applyLens()
    if (this.started) {
      this.applyHighlight()
      this.fit(false)
    }
  }

  setHighlight(
    litIds: Set<string>,
    selectedId: string | null,
    hoveredId: string | null,
    queryRegion: string | null = null,
  ): void {
    const changedSelection = selectedId !== this.selectedId
    const changedLens = litIds !== this.lit || queryRegion !== this.queryRegion
    const previousLit = this.lit
    this.lit = litIds
    this.selectedId = selectedId
    this.hoveredId = hoveredId
    this.queryRegion = queryRegion
    if (changedLens) this.clearEdgeHover(true)
    if (changedSelection) {
      this.clearEdgeHover(true)
      // Detail keeps only the selected node's strongest edges, so a new
      // selection can change the visible edge set even before the camera lands.
      if (this.edgeTierBudget === EDGE_BUDGETS.detail) this.refreshEdgeBudget()
      this.computeNeighbourhood()
    }
    if (changedLens) this.applyLens(previousLit)
    this.applyHighlight()
    if (changedSelection) {
      this.pulseUntil = selectedId && !this.reducedMotion ? performance.now() + PULSE_MS : 0
    }
    if (changedSelection && selectedId) {
      const node = this.nodes.get(selectedId)
      if (node) {
        // Pan to the node and lean in only slightly: at most 25%, and only when
        // the view is still near the fitted overview.
        const fit = this.fitZoom()
        const toZoom = clamp(Math.max(this.zoom, fit * 1.2), this.zoom, this.zoom * 1.25)
        this.focusOn(node.homeX, node.homeY, toZoom, undefined, node.homeZ)
      }
    }
    this.dirty = true
  }

  setTheme(darkMode: boolean): void {
    this.darkMode = darkMode
    this.colors = darkMode ? DARK : LIGHT
    this.label.style.fill = darkMode ? '#f2f1f4' : '#101014'
    this.labelSub.style.fill = darkMode ? '#a6a4ae' : '#4b4a52'
    this.tooltipTitle.style.fill = darkMode ? '#f2f1f4' : '#101014'
    this.tooltipDetail.style.fill = darkMode ? '#a6a4ae' : '#4b4a52'
    this.dirty = true
    if (this.hoveredEdge) {
      const explanation = this.explainFor(this.hoveredEdge)
      if (explanation) this.showEdgeTooltip(explanation, this.tooltipPoint)
    }
    this.applyHighlight()
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced
    if (reduced) this.pulseUntil = 0
    this.dirty = true
  }

  /** Scale the unlit base field without touching the selection glow. */
  setEdgeBrightness(value: number): void {
    const next = clamp(value, 0.5, 3)
    if (next === this.edgeBrightness) return
    this.edgeBrightness = next
    this.dirty = true
  }

  /** Ease the camera to a point. Slow-in, slow-out, and a duration that grows
      with the distance travelled, so short hops stay short. `z` is the layout
      depth, so a node is centred exactly rather than approximately. */
  private focusOn(x: number, y: number, zoom: number, duration?: number, z = 0): number {
    const target = this.rotate(x, y, z, this.targetYaw, this.targetPitch)
    if (this.reducedMotion) {
      this.focusMove = null
      this.panX = this.targetPanX = target.x
      this.panY = this.targetPanY = target.y
      this.zoom = this.targetZoom = zoom
      return 0
    }
    const distance = Math.hypot(target.x - this.panX, target.y - this.panY) * this.zoom
    const ms = duration ?? clamp(700 + distance * 0.9, 800, 1300)
    this.focusMove = {
      fromPanX: this.panX,
      fromPanY: this.panY,
      fromZoom: this.zoom,
      toPanX: target.x,
      toPanY: target.y,
      toZoom: zoom,
      start: performance.now(),
      duration: ms,
    }
    return ms
  }

  private computeNeighbourhood(): void {
    this.linked = new Set()
    this.nearby = new Set()
    this.selectionLinks = []
    this.selectionHidden = 0
    const selected = this.selectedId ? this.nodes.get(this.selectedId) : null
    if (!selected) return
    // The selection's links come from every edge, not the zoom tier's budget,
    // so what a reference is linked to does not change as you zoom.
    const incident = this.incident(selected.asset.id)
    this.selectionLinks = incident.slice(0, SELECTION_LINKS)
    this.selectionHidden = incident.length - this.selectionLinks.length
    for (const relation of this.selectionLinks) {
      if (relation.source === selected.asset.id) this.linked.add(relation.target)
      else if (relation.target === selected.asset.id) this.linked.add(relation.source)
    }
    const ranked = this.order
      .filter((node) => node !== selected && !this.linked.has(node.asset.id))
      .map((node) => ({
        id: node.asset.id,
        d: Math.hypot(node.x - selected.x, node.y - selected.y, node.z - selected.z),
      }))
      .sort((a, b) => a.d - b.d)
    for (const entry of ranked.slice(0, NEAREST)) this.nearby.add(entry.id)
  }

  /** Every edge touching a node, strongest first. */
  private incident(id: string): Edge[] {
    let list = this.linkCache.get(id)
    if (!list) {
      list = this.allEdges.filter((edge) => edge.source === id || edge.target === id)
      this.linkCache.set(id, list)
    }
    return list
  }

  // ---- query lens ----------------------------------------------------------

  /**
   * Compute targets once, off the paint path, then let the renderer play the
   * change in stages: edges, hull and labels fade back, the camera moves if it
   * must, nodes move together with a symmetric ease, then the chrome returns.
   * A change too big to follow, or any change under reduced motion, dissolves
   * instead of moving.
   */
  private applyLens(previousLit: Set<string> = new Set()): void {
    if (!this.order.length) return
    const targets = computeLensTargets(
      this.order.map((node) => ({
        id: node.asset.id,
        x: node.homeX,
        y: node.homeY,
        z: node.homeZ,
        group: node.asset.region,
      })),
      this.lit,
    )
    let farthest = 0
    const shiftByGroup = new Map<string, number>()
    for (const node of this.order) {
      const target = targets.get(node.asset.id)
      if (!target) continue
      node.lensFromX = node.x
      node.lensFromY = node.y
      node.lensFromZ = node.z
      node.lensToX = target.x
      node.lensToY = target.y
      node.lensToZ = target.z
      node.lensDelay = 0
      const shift = Math.hypot(target.x - node.x, target.y - node.y)
      farthest = Math.max(farthest, shift)
      const key = this.lit.has(node.asset.id) ? '\u0000lit' : node.asset.region
      shiftByGroup.set(key, Math.max(shiftByGroup.get(key) ?? 0, shift))
    }
    // Unmatched clusters that visibly move. The gathering matches are what the
    // eye follows, so they don't count. Past about four, nobody can follow.
    shiftByGroup.delete('\u0000lit')
    const moving = [...shiftByGroup.values()].filter((shift) => shift > LENS_VISIBLE_SHIFT).length
    let shared = 0
    for (const id of this.lit) if (previousLit.has(id)) shared += 1
    const replaced =
      previousLit.size > 0 &&
      this.lit.size > 0 &&
      shared / Math.max(previousLit.size, this.lit.size) < 0.5
    const dissolve = this.reducedMotion || moving > LENS_MAX_MOVING || replaced

    const camera = this.lit.size ? this.queryFocus() : 0
    const clearing = !this.lit.size
    if (dissolve) {
      const half = this.reducedMotion ? 90 : 125
      this.lensPlan = {
        mode: 'dissolve',
        camera,
        exit: half,
        moveStart: camera + half,
        move: 0,
        enterStart: camera + half,
        enter: half,
        end: camera + half * 2,
      }
      // Under reduced motion the lit cluster gets a short highlight instead.
      this.litPulseUntil =
        this.reducedMotion && this.lit.size ? performance.now() + camera + half * 2 + LIT_PULSE_MS : 0
      if (this.litPulseUntil) this.lensPlan.end += LIT_PULSE_MS
    } else {
      const exit = clearing ? 150 : 180
      const move = clearing
        ? 550
        : clamp(600 + farthest * this.zoom * 0.6, 700, 1000)
      const moveStart = Math.max(camera, exit * 0.6)
      const enterStart = moveStart + move - 200
      this.lensPlan = {
        mode: 'move',
        camera,
        exit,
        moveStart,
        move,
        enterStart,
        enter: 280,
        end: Math.max(moveStart + move, enterStart + 280),
      }
      this.litPulseUntil = 0
    }
    this.lensStart = performance.now()
    this.lensSnapped = false
    this.lensRunning = true
    this.dirty = true
  }

  private snapLens(): void {
    this.dirty = true
    for (const node of this.order) {
      node.x = node.lensToX
      node.y = node.lensToY
      node.z = node.lensToZ
    }
  }

  private updateLens(now: number): void {
    const plan = this.lensPlan
    const t = now - this.lensStart
    const progress = (from: number, length: number) => clamp((t - from) / Math.max(1, length), 0, 1)
    if (plan.mode === 'dissolve') {
      if (t < plan.moveStart) {
        this.lensFade = 1 - 0.85 * progress(plan.camera, plan.exit)
      } else {
        if (!this.lensSnapped) {
          this.snapLens()
          this.lensSnapped = true
        }
        this.lensFade = 0.15 + 0.85 * progress(plan.enterStart, plan.enter)
      }
      this.lensChrome = 1
    } else {
      // Symmetric slow-in, slow-out for the move, so speed is predictable.
      const p = progress(plan.moveStart, plan.move)
      const e = 0.5 - 0.5 * Math.cos(Math.PI * p)
      for (const node of this.order) {
        node.x = node.lensFromX + (node.lensToX - node.lensFromX) * e
        node.y = node.lensFromY + (node.lensToY - node.lensFromY) * e
        node.z = node.lensFromZ + (node.lensToZ - node.lensFromZ) * e
      }
      this.lensChrome =
        t < plan.enterStart
          ? 1 - (1 - LENS_CHROME_LOW) * progress(0, plan.exit)
          : LENS_CHROME_LOW + (1 - LENS_CHROME_LOW) * progress(plan.enterStart, plan.enter)
      this.lensFade = 1
    }
    if (t >= plan.end) {
      if (!this.lensSnapped && plan.mode === 'dissolve') this.snapLens()
      this.lensRunning = false
      this.lensChrome = 1
      this.lensFade = 1
    }
  }

  /** Decide on the camera when the query lands, not after the nodes settle:
      move only when most of the winning region is off-screen, and move first.
      Returns how long the camera move takes, or 0. */
  private queryFocus(): number {
    if (!this.queryRegion || !this.lit.size) return 0
    const nodes = this.order.filter((node) => node.asset.region === this.queryRegion)
    if (!nodes.length) return 0
    const left = 40
    const right = Math.max(left + 1, this.width - this.insetRight - 40)
    const top = 40
    const bottom = Math.max(top + 1, this.height - 40)
    let visible = 0
    for (const node of nodes) {
      if (node.sx >= left && node.sx <= right && node.sy >= top && node.sy <= bottom) {
        visible += 1
      }
    }
    if (visible / nodes.length >= 0.5) return 0
    const centre = nodes.reduce(
      (sum, node) => ({ x: sum.x + node.homeX / nodes.length, y: sum.y + node.homeY / nodes.length }),
      { x: 0, y: 0 },
    )
    const distance = Math.hypot(centre.x - this.panX, centre.y - this.panY) * this.zoom
    return this.focusOn(centre.x, centre.y, this.zoom, clamp(0.8 * (500 + distance * 0.6), 400, 700))
  }

  /** Centre the cloud on the origin and rescale it to SPREAD_TARGET. */
  private normaliseSpace(): void {
    const nodes = this.order
    if (!nodes.length) return
    const mean = (pick: (n: SceneNode) => number) =>
      nodes.reduce((sum, node) => sum + pick(node), 0) / nodes.length
    const mx = mean((n) => n.x)
    const my = mean((n) => n.y)
    const mz = mean((n) => n.z)
    const spread =
      Math.sqrt(
        nodes.reduce((sum, node) => sum + (node.x - mx) ** 2 + (node.y - my) ** 2, 0) /
          (2 * nodes.length),
      ) || 1
    const k = SPREAD_TARGET / spread
    for (const node of nodes) {
      node.x = (node.x - mx) * k
      node.y = (node.y - my) * k
      node.z = (node.z - mz) * k
    }
  }

  /**
   * Give the cloud real volume. The layout's z can be lopsided or, for the
   * offline fixture, absent; either way the map reads as a tilted sheet. Centre
   * z and scale it to DEPTH_RATIO of the x/y spread. With no depth at all,
   * each group gets its own depth band so groups sit in front of and behind
   * one another, with a small stable jitter inside the band.
   */
  private normaliseDepth(): void {
    const nodes = this.order
    if (nodes.length < 2) return
    const mean = (pick: (n: SceneNode) => number) =>
      nodes.reduce((sum, node) => sum + pick(node), 0) / nodes.length
    const std = (pick: (n: SceneNode) => number, m: number) =>
      Math.sqrt(nodes.reduce((sum, node) => sum + (pick(node) - m) ** 2, 0) / nodes.length)
    const mx = mean((n) => n.x)
    const my = mean((n) => n.y)
    const spread = (std((n) => n.x, mx) + std((n) => n.y, my)) / 2
    const target = spread * DEPTH_RATIO
    const mz = mean((n) => n.z)
    const sz = std((n) => n.z, mz)
    if (sz > 1) {
      const k = target / sz
      for (const node of nodes) node.z = (node.z - mz) * k
      return
    }
    const regions = [...new Set(nodes.map((node) => node.asset.region))].sort()
    const band = regions.length > 1 ? 2 / (regions.length - 1) : 0
    for (const node of nodes) {
      const index = regions.indexOf(node.asset.region)
      // Interleave bands so neighbouring groups on the page differ in depth.
      const order = index % 2 === 0 ? index / 2 : regions.length - 1 - (index - 1) / 2
      const centre = regions.length > 1 ? -1 + order * band : 0
      node.z = (centre * 1.1 + (hash(node.asset.id) - 0.5) * 0.7) * target
    }
  }

  /** The area the library window covers, so the cloud centres in what's left. */
  setInsets(insets: { right: number; top: number; bottom: number }): void {
    const same =
      insets.right === this.insets.right &&
      insets.top === this.insets.top &&
      insets.bottom === this.insets.bottom
    if (same) return
    this.insets = { ...insets }
    this.measureInsets()
    this.fit(false)
    this.dirty = true
  }

  /** Corner-preview mode while a page has taken over the screen: no labels,
   *  and half the frame rate since the preview is small and secondary. */
  setCompact(compact: boolean): void {
    if (compact === this.compact) return
    this.compact = compact
    if (compact) {
      this.label.visible = false
      this.labelSub.visible = false
      this.clearEdgeHover(true)
    }
    // Entering the preview scales the full-size canvas down; leaving it
    // removes the scale, and only reallocates if the window changed meanwhile.
    this.resize()
    this.dirty = true
  }

  fit(animate = true): void {
    if (!this.nodes.size) return
    this.focusMove = null
    this.targetPanX = 0
    this.targetPanY = 0
    this.targetYaw = DEFAULT_YAW
    this.targetPitch = DEFAULT_PITCH
    this.targetZoom = this.fitZoom()
    this.fitRef = this.targetZoom
    this.dirty = true
    if (!animate) {
      this.zoom = this.targetZoom
      this.yaw = this.targetYaw
      this.pitch = this.targetPitch
      this.panX = 0
      this.panY = 0
      this.parallaxX = 0
      this.parallaxY = 0
    }
  }

  destroy(): void {
    this.disposed = true
    this.unbind()
    this.observer?.disconnect()
    this.observer = null
    const app = this.app
    this.app = null
    if (app) app.destroy(true, { children: true })
  }

  /** Development-only: a PNG of the field and the current camera numbers. */
  snapshot(): { image: string | null; info: Record<string, number> } {
    const app = this.app
    if (!app) return { image: null, info: {} }
    const canvas = app.renderer.extract.canvas({
      target: app.stage,
      frame: new Rectangle(0, 0, this.width, this.height),
    }) as HTMLCanvasElement
    return {
      image: canvas.toDataURL('image/png'),
      info: {
        width: this.width,
        height: this.height,
        nodes: this.nodes.size,
        edges: this.edges.length,
        lit: this.lit.size,
        zoom: this.zoom,
        yaw: this.yaw,
        pitch: this.pitch,
        panX: this.panX,
        panY: this.panY,
        insetRight: this.insetRight,
        thumbs: this.visibleThumbs,
        edgeHover: this.hoveredEdge ? 1 : 0,
        edgeBrightness: this.edgeBrightness,
      },
    }
  }

  // ---- data ----------------------------------------------------------------

  /** Development-only: the region that owns the hull this frame. */
  get hullRegion(): string | null {
    return this.hullRegionId
  }

  private buildNodes(assets: Asset[], layout: LayoutRow[]): void {
    this.nodeLayer.removeChildren().forEach((child) => child.destroy())
    this.nodes.clear()
    this.order = []
    const assetById = new Map(assets.map((asset) => [asset.id, asset]))
    const degree = new Map<string, number>()
    for (const relation of this.allEdges) {
      degree.set(relation.source, (degree.get(relation.source) ?? 0) + 1)
      degree.set(relation.target, (degree.get(relation.target) ?? 0) + 1)
    }
    const texture = this.texture
    const glowTexture = this.glowTexture
    if (!texture) return

    for (const row of layout) {
      const asset = assetById.get(row.assetId)
      if (!asset) continue
      // z is a real third axis. The sidecar already distributes group centres
      // and their members through a volume; here it is converted from the
      // normalised transport value into the same world units as x and y.
      const z = clamp(row.z ?? 0, -1, 1) * DEPTH
      const dot = new Sprite(texture)
      dot.anchor.set(0.5)
      dot.eventMode = 'none'
      this.nodeLayer.addChild(dot)
      const glow = new Sprite(glowTexture ?? texture)
      glow.anchor.set(0.5)
      glow.eventMode = 'none'
      glow.alpha = 0
      glow.tint = this.colors.signalHi
      this.nodeLayer.addChild(glow)
      const plate = new Sprite(Texture.WHITE)
      plate.anchor.set(0.5)
      plate.eventMode = 'none'
      plate.visible = false
      this.nodeLayer.addChild(plate)
      const thumb = new Sprite(Texture.WHITE)
      thumb.anchor.set(0.5)
      thumb.eventMode = 'none'
      thumb.visible = false
      this.nodeLayer.addChild(thumb)
      const node: SceneNode = {
        asset,
        x: row.x * SPREAD,
        y: row.y * SPREAD,
        z,
        homeX: row.x * SPREAD,
        homeY: row.y * SPREAD,
        homeZ: z,
        sx: -9999,
        sy: -9999,
        scale: 1,
        near: 0.5,
        screenRadius: 8,
        hitRadius: 10,
        // Hubs earn their light from connection count, with a little breath
        // from the stable hash so two equal degrees do not look stamped.
        mass:
          0.8 +
          Math.min(
            1.35,
            Math.sqrt(degree.get(asset.id) ?? 0) * 0.3 + hash(asset.id) * 0.26,
          ),
        dot,
        glow,
        thumb,
        plate,
        thumbUrl: asset.thumbnail,
        thumbAspect: asset.width && asset.height ? asset.width / asset.height : 0.8,
        thumbReady: false,
        thumbRequested: false,
        halfW: 0,
        halfH: 0,
        markR: 3,
        lensFromX: row.x * SPREAD,
        lensFromY: row.y * SPREAD,
        lensFromZ: z,
        lensToX: row.x * SPREAD,
        lensToY: row.y * SPREAD,
        lensToZ: z,
        lensDelay: 0,
        lensDuration: LENS_DURATION,
      }
      this.nodes.set(asset.id, node)
      this.order.push(node)
      // Start hidden; the first render places them.
      dot.position.set(-9999, -9999)
      glow.position.set(-9999, -9999)
      thumb.position.set(-9999, -9999)
      plate.position.set(-9999, -9999)
      // Previews load when the node is first drawn as an image (see render).
      const cached = asset.thumbnail ? this.thumbnailCache.get(asset.thumbnail) : undefined
      if (cached) {
        thumb.texture = cached
        node.thumbReady = true
        node.thumbRequested = true
      }
    }

    this.normaliseSpace()
    this.normaliseDepth()
    this.spreadNodes()
    for (let round = 0; round < SETTLE_ROUNDS; round += 1) {
      const repaired = this.spreadNodes(SETTLE_GAP, SETTLE_PASSES)
      const settled = this.spreadInView()
      if (!repaired && !settled) break
    }
    for (const node of this.order) {
      node.homeX = node.x
      node.homeY = node.y
      node.homeZ = node.z
      node.lensFromX = node.x
      node.lensFromY = node.y
      node.lensFromZ = node.z
      node.lensToX = node.x
      node.lensToY = node.y
      node.lensToZ = node.z
    }
  }

  /** Refresh node metadata without rebuilding layout or resetting the camera. */
  private updateAssets(assets: Asset[]): void {
    const byId = new Map(assets.map((asset) => [asset.id, asset]))
    for (const node of this.order) {
      const next = byId.get(node.asset.id)
      if (!next) continue
      node.asset = next
      node.thumbAspect = next.width && next.height ? next.width / next.height : 0.8
      if (next.thumbnail !== node.thumbUrl) {
        node.thumbUrl = next.thumbnail
        node.thumbReady = false
        node.thumbRequested = false
        node.thumb.visible = false
        node.plate.visible = false
      }
    }
    this.dirty = true
  }

  /** Load one preview into the shared texture cache. Failures stay dots. */
  private loadThumbnail(node: SceneNode): void {
    node.thumbRequested = true
    const url = node.thumbUrl
    if (!url) return
    const cached = this.thumbnailCache.get(url)
    if (cached) {
      node.thumb.texture = cached
      node.thumbReady = true
      this.dirty = true
      return
    }
    if (this.loadingThumbnails.has(url)) return
    this.loadingThumbnails.add(url)
    this.thumbStartsThisFrame += 1
    this.thumbsInFlight += 1
    void loadMapTexture(url)
      .then((texture) => {
        if (this.disposed) {
          texture.destroy(true)
          return
        }
        this.thumbnailCache.set(url, texture)
        for (const candidate of this.order) {
          if (candidate.thumbUrl !== url) continue
          candidate.thumb.texture = texture
          candidate.thumbReady = true
        }
        this.dirty = true
      })
      .catch(() => {
        // A broken preview leaves the node as a dot.
      })
      .finally(() => {
        this.loadingThumbnails.delete(url)
        this.thumbsInFlight = Math.max(0, this.thumbsInFlight - 1)
        this.dirty = true
      })
  }

  /**
   * A deterministic packing pass over the layout. The sidecar places one lobe
   * per library group; at fit zoom those lobes can still collapse into blobs.
   * Pushing overlapping pairs apart in x, y *and* z keeps every group where it
   * is while giving each dot room to be seen and clicked. A 2D pass would let
   * nodes separated only in depth project on top of one another.
   */
  private spreadNodes(minGap = MIN_GAP, maxPasses = RELAX_PASSES): boolean {
    const nodes = this.order
    const xs = new Float64Array(nodes.length)
    const ys = new Float64Array(nodes.length)
    const zs = new Float64Array(nodes.length)
    let movedAny = false
    for (let pass = 0; pass < maxPasses; pass += 1) {
      let moved = false
      for (let index = 0; index < nodes.length; index += 1) {
        xs[index] = nodes[index].x
        ys[index] = nodes[index].y
        zs[index] = nodes[index].z
      }
      // Cells two gaps wide also list pairs that drift into range during the
      // pass, so the result matches checking every pair.
      const { start, list } = nearbyPairs(xs, ys, zs, minGap * 2)
      for (let index = 0; index < nodes.length; index += 1) {
        const a = nodes[index]
        for (let slot = start[index]; slot < start[index + 1]; slot += 1) {
          const other = list[slot]
          const b = nodes[other]
          let dx = b.x - a.x
          let dy = b.y - a.y
          let dz = b.z - a.z
          let distance = Math.hypot(dx, dy, dz)
          if (distance >= minGap) continue
          if (distance < 0.001) {
            // Two references with the same seed get a stable direction in the
            // full volume, not a line on the page.
            const angle = hash(`${a.asset.id}:${b.asset.id}`) * Math.PI * 2
            const tilt = (hash(`${b.asset.id}:${a.asset.id}`) - 0.5) * Math.PI
            dx = Math.cos(angle) * Math.cos(tilt)
            dy = Math.sin(angle) * Math.cos(tilt)
            dz = Math.sin(tilt)
            distance = 1
          }
          const push = (minGap - distance) * 0.5
          const nx = (dx / distance) * push
          const ny = (dy / distance) * push
          const nz = (dz / distance) * push
          a.x -= nx
          a.y -= ny
          a.z -= nz
          b.x += nx
          b.y += ny
          b.z += nz
          moved = true
          movedAny = true
        }
      }
      if (!moved) break
    }
    return movedAny
  }

  /**
   * Depth lets two nodes far apart front-to-back land on the same pixel. After
   * the 3D packing, pack again as the default camera sees the cloud: each pass
   * projects every node with the same rotation and perspective as `project()`
   * (DEFAULT_YAW / DEFAULT_PITCH, zoom 1, centred), and pairs closer than the
   * gap on screen are pushed apart sideways in the view plane. Each push is
   * divided by that node's perspective factor so it lands in world units, and
   * depth along the view direction is left alone.
   */
  private spreadInView(): boolean {
    const cosY = Math.cos(DEFAULT_YAW)
    const sinY = Math.sin(DEFAULT_YAW)
    const cosP = Math.cos(DEFAULT_PITCH)
    const sinP = Math.sin(DEFAULT_PITCH)
    // Screen axes and view direction in node coordinates. project() negates
    // node.z, so the depth terms carry the opposite sign to its matrix.
    const u = { x: cosY, y: 0, z: -sinY }
    const v = { x: sinY * sinP, y: cosP, z: cosY * sinP }
    const w = { x: -sinY * cosP, y: sinP, z: -cosY * cosP }
    const nodes = this.order
    const gap =
      VIEW_GAP * clamp(Math.sqrt(VIEW_GAP_FULL / Math.max(1, nodes.length)), 1, 1.5)
    const sx = new Float64Array(nodes.length)
    const sy = new Float64Array(nodes.length)
    const sp = new Float64Array(nodes.length)
    let movedAny = false
    for (let pass = 0; pass < VIEW_PASSES; pass += 1) {
      for (let index = 0; index < nodes.length; index += 1) {
        const node = nodes[index]
        const depth = node.x * w.x + node.y * w.y + node.z * w.z
        const perspective = FOCAL / (CAMERA + depth)
        sp[index] = perspective
        sx[index] = (node.x * u.x + node.y * u.y + node.z * u.z) * perspective
        sy[index] = (node.x * v.x + node.y * v.y + node.z * v.z) * perspective
      }
      let moved = false
      const { start, list } = nearbyPairs(sx, sy, null, gap * 2)
      for (let index = 0; index < nodes.length; index += 1) {
        for (let slot = start[index]; slot < start[index + 1]; slot += 1) {
          const other = list[slot]
          let dx = sx[other] - sx[index]
          let dy = sy[other] - sy[index]
          let distance = Math.hypot(dx, dy)
          if (distance >= gap - VIEW_PUSH_EPSILON) continue
          if (distance < 0.001) {
            const angle =
              hash(`${nodes[index].asset.id}|${nodes[other].asset.id}`) * Math.PI * 2
            dx = Math.cos(angle)
            dy = Math.sin(angle)
            distance = 1
          }
          const push = ((gap - distance) * 0.5) / distance
          for (const [node, slot, sign] of [
            [nodes[index], index, -1],
            [nodes[other], other, 1],
          ] as const) {
            // Screen-space push, back to world units at this node's depth.
            const k = (sign * push) / sp[slot]
            const du = dx * k
            const dv = dy * k
            node.x += du * u.x + dv * v.x
            node.y += du * u.y + dv * v.y
            node.z += du * u.z + dv * v.z
            sx[slot] += dx * sign * push
            sy[slot] += dy * sign * push
          }
          moved = true
          movedAny = true
        }
      }
      if (!moved) break
    }
    return movedAny
  }

  private applyHighlight(): void {
    this.dirty = true
    const c = this.colors
    for (const node of this.order) {
      const lit = this.lit.has(node.asset.id)
      const selected = node.asset.id === this.selectedId
      const hovered = node.asset.id === this.hoveredId
      const linked = this.linked.has(node.asset.id)
      const nearby = this.nearby.has(node.asset.id)
      let tint = c.dot
      if (lit || hovered || linked) tint = c.ink
      node.dot.tint = tint
      node.dot.alpha =
        lit || selected || hovered || linked
          ? 1
          : nearby
            ? 0.9
            : this.selectedId
              ? 0.4 + node.near * 0.45
              : 0.58 + node.near * 0.4
      // A halo is selection feedback, not decoration. Unselected nodes carry no
      // glow at all, so only the chosen reference blooms.
      node.glow.tint = c.signalHi
      node.glow.alpha = selected ? 0.2 : 0
    }
  }

  // ---- camera --------------------------------------------------------------

  private measureInsets(): void {
    this.insetRight = this.insets.right
    this.insetTop = this.insets.top
    this.insetBottom = this.insets.bottom
  }

  /** Which S5 edge budget applies at the current zoom. */
  private budgetForZoom(): number {
    const relative = this.zoom / Math.max(1e-3, this.fitRef)
    if (relative >= TIER_DETAIL) return EDGE_BUDGETS.detail
    if (relative >= TIER_IMAGE) return EDGE_BUDGETS.region
    return EDGE_BUDGETS.library
  }

  /** True when a node currently projects into the exposed map area. */
  private inExposedMap(node: SceneNode): boolean {
    if (node.sx < -9000) return false
    return (
      node.sx >= 0 &&
      node.sx <= this.width - this.insetRight &&
      node.sy >= 0 &&
      node.sy <= this.height
    )
  }

  /** Hash of which nodes are inside the exposed map, used to defer region-tier
      edge reselection until the camera has settled. */
  private regionVisibilityKey(): string {
    let value = 2166136261
    let count = 0
    for (const node of this.order) {
      if (!this.inExposedMap(node)) continue
      count += 1
      const id = node.asset.id
      for (let i = 0; i < id.length; i += 1) {
        value = Math.imul(value ^ id.charCodeAt(i), 16777619)
      }
    }
    return `${count}:${value >>> 0}`
  }

  /** Greedily choose up to `budget` edges without exceeding `degreeCap` per
      node. Nodes with no visible edge yet are covered first, ties broken by
      strength; each region gets a quota proportional to its node count so one
      dense group cannot take the whole budget. */
  private selectEdges(
    pool: Edge[],
    budget: number,
    degreeCap: number,
    visibleOnly: boolean,
  ): Edge[] {
    if (!this.nodes.size || budget <= 0) return []
    const eligible: Edge[] = []
    for (const relation of pool) {
      const a = this.nodes.get(relation.source)
      const b = this.nodes.get(relation.target)
      if (!a || !b) continue
      if (visibleOnly && (!this.inExposedMap(a) || !this.inExposedMap(b))) continue
      eligible.push(relation)
    }
    if (!eligible.length) return []

    const regionCounts = new Map<string, number>()
    let total = 0
    for (const node of this.nodes.values()) {
      if (visibleOnly && !this.inExposedMap(node)) continue
      total += 1
      const region = node.asset.region
      regionCounts.set(region, (regionCounts.get(region) ?? 0) + 1)
    }
    const quotas = new Map<string, number>()
    let quotaSum = 0
    for (const [region, count] of regionCounts) {
      const quota = Math.max(1, Math.floor((budget * count) / Math.max(1, total)))
      quotas.set(region, quota)
      quotaSum += quota
    }
    while (quotaSum > budget) {
      let largest: string | null = null
      for (const [region, quota] of quotas) {
        if (quota <= 1) continue
        if (largest === null || quota > (quotas.get(largest) ?? 0)) largest = region
      }
      if (!largest) break
      quotas.set(largest, (quotas.get(largest) ?? 1) - 1)
      quotaSum -= 1
    }

    const selected: Edge[] = []
    const used = new Set<string>()
    const degree = new Map<string, number>()
    const edgeRegion = (relation: Edge): string => {
      const a = this.nodes.get(relation.source)
      const b = this.nodes.get(relation.target)
      if (!a || !b) return ''
      return a.asset.region === b.asset.region ? a.asset.region : ''
    }
    // Keep overview edges mostly inside groups. Small regions run out of local
    // edges before the budget is full, so allow a small cross-group share to
    // keep wide node coverage without turning the map into a web of long links.
    const crossBudget = Math.floor(budget * 0.08)
    let crossSelected = 0
    const pick = (allow: (relation: Edge) => boolean): boolean => {
      let best: Edge | null = null
      let bestScore = -Infinity
      for (const relation of eligible) {
        if (used.has(relation.id) || !allow(relation)) continue
        const da = degree.get(relation.source) ?? 0
        const db = degree.get(relation.target) ?? 0
        if (da >= degreeCap || db >= degreeCap) continue
        if (!edgeRegion(relation) && crossSelected >= crossBudget) continue
        const fresh = (da === 0 ? 1 : 0) + (db === 0 ? 1 : 0)
        const score = fresh * 10 + clamp(relation.a ?? 0.4, 0, 1)
        if (score > bestScore) {
          bestScore = score
          best = relation
        }
      }
      if (!best) return false
      used.add(best.id)
      selected.push(best)
      if (!edgeRegion(best)) crossSelected += 1
      degree.set(best.source, (degree.get(best.source) ?? 0) + 1)
      degree.set(best.target, (degree.get(best.target) ?? 0) + 1)
      return true
    }

    const regionOrder = [...regionCounts.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    )
    for (const [region] of regionOrder) {
      const quota = quotas.get(region) ?? 0
      let taken = 0
      while (taken < quota && selected.length < budget) {
        if (!pick((relation) => edgeRegion(relation) === region)) break
        taken += 1
      }
    }
    while (selected.length < budget && pick(() => true)) {
      // Fill any unused quota or leave the loop when no edge can be added
      // without exceeding the degree cap.
    }
    return selected
  }

  /** Keep the visible edge list inside the current tier's budget. */
  private refreshEdgeBudget(): void {
    const budget = this.budgetForZoom()
    this.edgeTierBudget = budget
    if (budget === EDGE_BUDGETS.detail) {
      const pool = this.selectedId
        ? this.allEdges.filter(
            (edge) => edge.source === this.selectedId || edge.target === this.selectedId,
          )
        : this.allEdges
      this.edges = pool.slice(0, budget)
      this.regionEdgeKey = ''
      return
    }
    if (budget === EDGE_BUDGETS.library) {
      this.edges = this.selectEdges(this.allEdges, budget, EDGE_DEGREE_CAP.library, false)
      this.regionEdgeKey = ''
      return
    }
    this.edges = this.selectEdges(this.allEdges, budget, EDGE_DEGREE_CAP.region, true)
    this.regionEdgeKey = this.regionVisibilityKey()
  }

  private fitZoom(): number {
    const pad = 36
    // The right window is opaque. Fit to the exposed map area left of it,
    // not to the full canvas, or a third of the cloud hides behind the panel.
    const availW = Math.max(160, this.width - this.insetRight - pad * 2)
    const availH = Math.max(160, this.height - this.insetTop - this.insetBottom - pad * 2)
    const centre = this.viewCentre()
    // Fit the farthest node on each side of the view centre, at the angles
    // fit() is about to restore, so the whole cloud lands inside the frame
    // even when its projection is not centred.
    let halfW = 0
    let halfH = 0
    for (const node of this.order) {
      const point = this.project(node, 1, DEFAULT_YAW, DEFAULT_PITCH, 0, 0)
      halfW = Math.max(halfW, Math.abs(point.x - centre.x))
      halfH = Math.max(halfH, Math.abs(point.y - centre.y))
    }
    if (!halfW || !halfH) return 1
    return clamp(Math.min(availW / (2 * halfW), availH / (2 * halfH)) * 0.96, 0.08, 4)
  }

  /** Centre of the exposed map area: the canvas minus the library window. */
  private viewCentre(): { x: number; y: number } {
    return {
      x: this.insetRight > 0 ? (this.width - this.insetRight) / 2 : this.width / 2,
      y: (this.height + this.insetTop - this.insetBottom) / 2,
    }
  }

  /** Rotated view-space position of a layout point, before pan and zoom.
      Layout z is negated because it points toward the camera. */
  private rotate(
    x: number,
    y: number,
    z: number,
    yaw: number,
    pitch: number,
  ): { x: number; y: number; depth: number } {
    const cosY = Math.cos(yaw)
    const sinY = Math.sin(yaw)
    const cosP = Math.cos(pitch)
    const sinP = Math.sin(pitch)
    const rx = x * cosY - z * sinY
    const rz = -x * sinY - z * cosY
    return { x: rx, y: y * cosP - rz * sinP, depth: y * sinP + rz * cosP }
  }

  private project(
    node: { x: number; y: number; z: number },
    zoom: number,
    yaw: number,
    pitch: number,
    panX: number,
    panY: number,
  ): { x: number; y: number; scale: number; depth: number } {
    const centre = this.viewCentre()
    const r = this.rotate(node.x, node.y, node.z, yaw, pitch)
    const perspective = FOCAL / (CAMERA + r.depth)
    return {
      x: centre.x + (r.x - panX) * perspective * zoom,
      y: centre.y + (r.y - panY) * perspective * zoom,
      scale: perspective * zoom,
      depth: r.depth,
    }
  }

  private hitTest(x: number, y: number): SceneNode | null {
    let best: SceneNode | null = null
    let bestScore = Infinity
    const cellX = Math.floor(x / HIT_CELL)
    const cellY = Math.floor(y / HIT_CELL)
    const buckets: SceneNode[][] = []
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const bucket = this.nodeGrid.get(`${cellX + dx},${cellY + dy}`)
        if (bucket) buckets.push(bucket)
      }
    }
    // Before the first frame the index is empty, so fall back to a linear scan.
    const candidates = buckets.length ? buckets : [this.order]
    for (const bucket of candidates) {
      for (const node of bucket) {
        if (node.sx < -9000) continue
        const distance = Math.hypot(x - node.sx, y - node.sy)
        if (distance > node.hitRadius) continue
        // Nearer nodes win a tie: subtract their depth so the top mark is hit.
        const score = distance - node.near * 6
        if (score < bestScore) {
          bestScore = score
          best = node
        }
      }
    }
    return best
  }

  private hitEdge(x: number, y: number): Edge | null {
    const cellX = Math.floor(x / HIT_CELL)
    const cellY = Math.floor(y / HIT_CELL)
    const seen = new Set<string>()
    let best: Edge | null = null
    let bestDistance = EDGE_TOLERANCE
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const bucket = this.edgeGrid.get(`${cellX + dx},${cellY + dy}`)
        if (!bucket) continue
        for (const relation of bucket) {
          if (seen.has(relation.id)) continue
          seen.add(relation.id)
          const a = this.nodes.get(relation.source)
          const b = this.nodes.get(relation.target)
          if (!a || !b || a.sx < -9000 || b.sx < -9000) continue
          const distance = this.arcDistance(x, y, a, b)
          if (distance < bestDistance) {
            bestDistance = distance
            best = relation
          }
        }
      }
    }
    return best
  }

  /** Distance from a point to an edge's arc, by short chords along it. */
  private arcDistance(px: number, py: number, a: SceneNode, b: SceneNode): number {
    const c = this.edgeControl(a, b)
    let best = Infinity
    let ax = a.sx
    let ay = a.sy
    for (let i = 1; i <= ARC_CHORDS; i += 1) {
      const t = i / ARC_CHORDS
      const u = 1 - t
      const bx = u * u * a.sx + 2 * u * t * c.x + t * t * b.sx
      const by = u * u * a.sy + 2 * u * t * c.y + t * t * b.sy
      best = Math.min(best, this.segmentDistance(px, py, ax, ay, bx, by))
      ax = bx
      ay = by
    }
    return best
  }

  private segmentDistance(
    px: number,
    py: number,
    ax: number,
    ay: number,
    bx: number,
    by: number,
  ): number {
    const dx = bx - ax
    const dy = by - ay
    const lengthSq = dx * dx + dy * dy
    if (lengthSq === 0) return Math.hypot(px - ax, py - ay)
    const t = clamp(((px - ax) * dx + (py - ay) * dy) / lengthSq, 0, 1)
    return Math.hypot(px - (ax + dx * t), py - (ay + dy * t))
  }

  /** Refresh the world-grid index that both hit tests read. It is rebuilt from
      the projected positions each frame, so the index can never lag the paint. */
  private rebuildSpatialIndex(): void {
    this.nodeGrid.clear()
    for (const node of this.order) {
      if (node.sx < -9000) continue
      const key = `${Math.floor(node.sx / HIT_CELL)},${Math.floor(node.sy / HIT_CELL)}`
      const bucket = this.nodeGrid.get(key)
      if (bucket) bucket.push(node)
      else this.nodeGrid.set(key, [node])
    }
    this.edgeGrid.clear()
    for (const relation of this.edges) {
      const a = this.nodes.get(relation.source)
      const b = this.nodes.get(relation.target)
      if (!a || !b || a.sx < -9000 || b.sx < -9000) continue
      let last = ''
      const c = this.edgeControl(a, b)
      for (let sample = 0; sample <= EDGE_SAMPLES; sample += 1) {
        const t = sample / EDGE_SAMPLES
        const u = 1 - t
        const ex = u * u * a.sx + 2 * u * t * c.x + t * t * b.sx
        const ey = u * u * a.sy + 2 * u * t * c.y + t * t * b.sy
        const key = `${Math.floor(ex / HIT_CELL)},${Math.floor(ey / HIT_CELL)}`
        if (key === last) continue
        last = key
        const bucket = this.edgeGrid.get(key)
        if (bucket) bucket.push(relation)
        else this.edgeGrid.set(key, [relation])
      }
    }
  }

  // ---- region tint and hull ------------------------------------------------

  /** A 3% radial wash per region, plus one 1px hull on the region that owns the
      current question: the query winner when a query is active, otherwise the
      selected asset's region. */
  private drawRegions(): void {
    const texture = this.regionTexture
    const hull = this.regionHull
    hull.clear()
    this.hullRegionId = null
    if (!texture) return

    const byRegion = new Map<string, SceneNode[]>()
    for (const node of this.order) {
      if (node.sx < -9000) continue
      const group = byRegion.get(node.asset.region)
      if (group) group.push(node)
      else byRegion.set(node.asset.region, [node])
    }

    const c = this.colors
    const tint = this.darkMode ? c.signalHi : c.signal
    for (const [region, nodes] of byRegion) {
      let sprite = this.regionSprites.get(region)
      if (!sprite) {
        sprite = new Sprite(texture)
        sprite.anchor.set(0.5)
        sprite.eventMode = 'none'
        this.regionTintLayer.addChild(sprite)
        this.regionSprites.set(region, sprite)
      }
      let cx = 0
      let cy = 0
      for (const node of nodes) {
        cx += node.sx
        cy += node.sy
      }
      cx /= nodes.length
      cy /= nodes.length
      let spread = 0
      for (const node of nodes) {
        spread = Math.max(spread, Math.hypot(node.sx - cx, node.sy - cy))
      }
      const radius = Math.max(46, spread * 1.5)
      sprite.position.set(cx, cy)
      sprite.width = radius * 2
      sprite.height = radius * 2
      sprite.tint = tint
      // The wash texture peaks at 0.55, so 0.06 lands at roughly a 3% tint.
      sprite.alpha = 0.06
    }
    for (const [region, sprite] of [...this.regionSprites]) {
      if (byRegion.has(region)) continue
      sprite.destroy()
      this.regionSprites.delete(region)
    }

    const selectedRegion = this.selectedId
      ? this.nodes.get(this.selectedId)?.asset.region ?? null
      : null
    const hullRegion = this.queryRegion ?? selectedRegion
    this.hullRegionId = hullRegion
    if (!hullRegion) return
    const nodes = byRegion.get(hullRegion)
    if (!nodes?.length) return

    let hx = 0
    let hy = 0
    for (const node of nodes) {
      hx += node.sx
      hy += node.sy
    }
    hx /= nodes.length
    hy /= nodes.length
    const points = nodes.map((node) => ({ x: node.sx, y: node.sy }))
    const outline = this.hull(points)
    if (outline.length >= 3) {
      const padded = outline.map((point) => {
        const dx = point.x - hx
        const dy = point.y - hy
        const distance = Math.hypot(dx, dy) || 1
        return { x: point.x + (dx / distance) * 12, y: point.y + (dy / distance) * 12 }
      })
      hull.moveTo(padded[0].x, padded[0].y)
      for (let index = 1; index < padded.length; index += 1) {
        hull.lineTo(padded[index].x, padded[index].y)
      }
      hull.closePath()
      hull.stroke({ width: 1, color: c.signalHi, alpha: 0.42 })
    } else {
      hull.circle(hx, hy, 22).stroke({ width: 1, color: c.signalHi, alpha: 0.42 })
    }
  }

  /** Andrew's monotone chain: the convex outline of a region's projected
      nodes. Returns the input untouched when there are fewer than three. */
  private hull(points: ScreenPoint[]): ScreenPoint[] {
    if (points.length < 3) return points
    const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
    const cross = (o: ScreenPoint, a: ScreenPoint, b: ScreenPoint): number =>
      (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
    const build = (list: ScreenPoint[]): ScreenPoint[] => {
      const stack: ScreenPoint[] = []
      for (const point of list) {
        while (
          stack.length >= 2 &&
          cross(stack[stack.length - 2], stack[stack.length - 1], point) <= 0
        ) {
          stack.pop()
        }
        stack.push(point)
      }
      stack.pop()
      return stack
    }
    return [...build(sorted), ...build([...sorted].reverse())]
  }

  // ---- edge explanation ----------------------------------------------------

  private explainFor(edge: Edge): EdgeExplanation | null {
    const a = this.nodes.get(edge.source)
    const b = this.nodes.get(edge.target)
    if (!a || !b) return null
    return explainEdge(edge, a.asset, b.asset)
  }

  /** One canvas tooltip for every edge. The text also goes to the hidden live
      region through `onEdgeHover`, so the explanation is not pointer-only. */
  private showEdgeTooltip(explanation: EdgeExplanation, point: ScreenPoint): void {
    this.dirty = true
    this.tooltipPoint = { x: point.x, y: point.y }
    this.tooltipTitle.text = explanation.title
    this.tooltipDetail.text = explanation.detail
    const padX = 9
    const padY = 7
    const gap = 14
    const titleH = this.tooltipTitle.height
    const detailH = this.tooltipDetail.height
    const w = Math.ceil(Math.max(this.tooltipTitle.width, this.tooltipDetail.width) + padX * 2)
    const h = Math.ceil(titleH + detailH + 4 + padY * 2)
    let x = point.x + gap
    let y = point.y + gap
    if (x + w > this.width - 8) x = point.x - gap - w
    if (y + h > this.height - 8) y = point.y - gap - h
    x = clamp(x, 8, Math.max(8, this.width - w - 8))
    y = clamp(y, 8, Math.max(8, this.height - h - 8))
    this.tooltip.position.set(Math.round(x), Math.round(y))
    this.tooltipTitle.position.set(padX, padY)
    this.tooltipDetail.position.set(padX, padY + titleH + 4)
    this.tooltipBg.clear()
    this.tooltipBg
      .roundRect(0, 0, w, h, 7)
      .fill({ color: this.darkMode ? 0x141217 : 0xffffff, alpha: this.darkMode ? 0.94 : 0.96 })
      .stroke({ width: 1, color: this.darkMode ? 0x3a3644 : 0xd6d3dc, alpha: 0.9 })
    this.tooltip.visible = true
  }

  private setHoveredEdge(edge: Edge | null, point: ScreenPoint): void {
    this.dirty = true
    if (edge === this.hoveredEdge) {
      if (edge) {
        const explanation = this.explainFor(edge)
        if (explanation) this.showEdgeTooltip(explanation, point)
      }
      return
    }
    this.hoveredEdge = edge
    if (!edge) {
      this.tooltip.visible = false
      this.callbacks.onEdgeHover(null)
      return
    }
    const explanation = this.explainFor(edge)
    if (!explanation) {
      this.hoveredEdge = null
      this.tooltip.visible = false
      this.callbacks.onEdgeHover(null)
      return
    }
    this.showEdgeTooltip(explanation, point)
    this.callbacks.onEdgeHover(explanation)
  }

  /** Clear edge hover. A pinned edge survives unless `force` is set. */
  private clearEdgeHover(force = false): void {
    if (this.pinnedEdge && !force) return
    if (force) this.pinnedEdge = null
    this.setHoveredEdge(null, this.tooltipPoint)
  }

  /** Dashes laid along the same arc a solid edge would follow. */
  private dashedArc(g: Graphics, a: SceneNode, b: SceneNode): void {
    const c = this.edgeControl(a, b)
    const length = Math.hypot(b.sx - a.sx, b.sy - a.sy)
    if (length < 1) return
    const dash = 5
    const gap = 4
    const steps = Math.max(8, Math.ceil(length / 3))
    let px = a.sx
    let py = a.sy
    let along = 0
    let drawing = true
    g.moveTo(px, py)
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps
      const u = 1 - t
      const x = u * u * a.sx + 2 * u * t * c.x + t * t * b.sx
      const y = u * u * a.sy + 2 * u * t * c.y + t * t * b.sy
      along += Math.hypot(x - px, y - py)
      if (drawing) g.lineTo(x, y)
      else g.moveTo(x, y)
      if (along >= (drawing ? dash : gap)) {
        along = 0
        drawing = !drawing
      }
      px = x
      py = y
    }
  }


  // ---- render --------------------------------------------------------------

  private resize(): void {
    const app = this.app
    if (!app) return
    const hostW = Math.max(1, this.host.clientWidth)
    const hostH = Math.max(1, this.host.clientHeight)
    if (this.compact) {
      // The corner preview shows the same map, scaled. Reallocating the WebGL
      // drawing buffer twice per page switch (in and out) was the long frame
      // behind the takeover spike, so the buffer keeps its full size and CSS
      // scales the canvas into the box instead.
      this.scaleCanvasToHost(hostW, hostH)
      return
    }
    this.clearCanvasScale()
    if (hostW === this.width && hostH === this.height) return
    this.width = hostW
    this.height = hostH
    this.measureInsets()
    app.renderer.resize(hostW, hostH)
    app.stage.hitArea = app.screen
    this.fit(false)
    this.dirty = true
  }

  private scaleCanvasToHost(hostW: number, hostH: number): void {
    const canvas = this.app?.canvas
    if (!canvas || this.width <= 0 || this.height <= 0) return
    const scale = Math.max(hostW / this.width, hostH / this.height)
    const offsetX = (hostW - this.width * scale) / 2
    const offsetY = (hostH - this.height * scale) / 2
    canvas.style.width = `${this.width}px`
    canvas.style.height = `${this.height}px`
    canvas.style.transformOrigin = '0 0'
    canvas.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${scale})`
  }

  private clearCanvasScale(): void {
    const canvas = this.app?.canvas
    if (!canvas || !canvas.style.transform) return
    canvas.style.transform = ''
    canvas.style.transformOrigin = ''
    canvas.style.width = `${this.width}px`
    canvas.style.height = `${this.height}px`
  }

  /** Compile the unbatched graphics shader while the map is loading. Pixi
      compiles it the first time a Graphics grows past its batch limit, which
      otherwise lands as a one-off stall on the first zoom into previews. */
  private warmShaders(app: Application): void {
    const warm = new Graphics()
    for (let i = 0; i < 80; i += 1) warm.circle(-40, -40, 2)
    warm.fill({ color: 0xffffff, alpha: 0.01 })
    app.stage.addChild(warm)
    app.render()
    app.stage.removeChild(warm)
    warm.destroy()
  }

  /** True while anything on screen is still moving toward its target. */
  private needsFrame(now: number): boolean {
    if (this.dirty || this.focusMove || this.lensRunning || this.dragging) return true
    if (now < this.pulseUntil || this.labelEasing || this.thumbsWaiting) return true
    const d = this.drawn
    if (
      d.zoom !== this.zoom ||
      d.panX !== this.panX ||
      d.panY !== this.panY ||
      d.yaw !== this.yaw ||
      d.pitch !== this.pitch
    ) {
      return true
    }
    const zoomRef = Math.max(1e-3, this.zoom)
    if (Math.abs(this.targetZoom - this.zoom) / zoomRef > 1e-4) return true
    if (Math.abs(this.targetPanX - this.panX) * zoomRef > 0.05) return true
    if (Math.abs(this.targetPanY - this.panY) * zoomRef > 0.05) return true
    if (Math.abs(this.targetYaw - this.yaw) > 1e-4) return true
    if (Math.abs(this.targetPitch - this.pitch) > 1e-4) return true
    if (Math.abs(this.targetParallaxX - this.parallaxX) > 1e-3) return true
    if (Math.abs(this.targetParallaxY - this.parallaxY) > 1e-3) return true
    const imageTarget = this.imageTarget()
    if (this.imageMix !== imageTarget) return true
    return false
  }

  private tick(): void {
    this.frame += 1
    const app = this.app
    if (!app) return
    const now = performance.now()
    if (!this.needsFrame(now)) return
    if (this.compact && this.frame % 2 === 1) return
    this.dirty = false
    this.render(now)
    if (this.compact) {
      this.label.visible = false
      this.labelSub.visible = false
    }
    app.render()
  }

  /** Relative zoom: 1 is the fitted overview. */
  private relativeZoom(): number {
    return this.zoom / Math.max(1e-3, this.fitRef)
  }

  private imageTarget(): number {
    return !this.compact && this.relativeZoom() >= TIER_IMAGE ? 1 : 0
  }

  private render(now: number): void {
    const app = this.app
    if (!app) return
    const width = Math.max(1, app.screen.width)
    const height = Math.max(1, app.screen.height)
    if (width !== this.width || height !== this.height) {
      this.width = width
      this.height = height
      this.measureInsets()
    }

    const move = this.focusMove
    if (move) {
      const t = clamp((now - move.start) / move.duration, 0, 1)
      // easeInOutCubic: slow-in, slow-out.
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
      this.panX = this.targetPanX = move.fromPanX + (move.toPanX - move.fromPanX) * e
      this.panY = this.targetPanY = move.fromPanY + (move.toPanY - move.fromPanY) * e
      this.zoom = this.targetZoom = move.fromZoom + (move.toZoom - move.fromZoom) * e
      if (t >= 1) this.focusMove = null
    }
    this.zoom = ease(this.zoom, this.targetZoom, 0.16, this.zoom * 1e-4)
    if (this.lensRunning) this.updateLens(now)
    if (this.budgetForZoom() !== this.edgeTierBudget) {
      this.refreshEdgeBudget()
      this.computeNeighbourhood()
    }
    const camSnap = 0.05 / Math.max(1e-3, this.zoom)
    this.panX = ease(this.panX, this.targetPanX, 0.12, camSnap)
    this.panY = ease(this.panY, this.targetPanY, 0.12, camSnap)
    this.yaw = ease(this.yaw, this.targetYaw, 0.12, 1e-4)
    this.pitch = ease(this.pitch, this.targetPitch, 0.12, 1e-4)
    this.parallaxX = ease(this.parallaxX, this.targetParallaxX, 0.06, 1e-3)
    this.parallaxY = ease(this.parallaxY, this.targetParallaxY, 0.06, 1e-3)

    // No idle sway: the map holds still at rest so it costs nothing to leave
    // open. Pointer parallax still shows the volume while you move.
    const yaw = this.yaw + this.parallaxX * 0.055
    const pitch = clamp(this.pitch + this.parallaxY * 0.04, -PITCH_LIMIT, PITCH_LIMIT)

    const relative = this.relativeZoom()
    const imageTarget = this.imageTarget()
    this.imageMix = this.reducedMotion
      ? imageTarget
      : ease(this.imageMix, imageTarget, 0.2, 0.01)
    // Preview size grows continuously with zoom rather than jumping at a tier.
    const imageBase =
      relative <= TIER_DETAIL
        ? IMAGE_MIN +
          clamp((relative - TIER_IMAGE) / (TIER_DETAIL - TIER_IMAGE), 0, 1) *
            (IMAGE_MID - IMAGE_MIN)
        : Math.min(IMAGE_MAX, IMAGE_MID + (relative - TIER_DETAIL) * 30)
    const focusActive = Boolean(this.selectedId) || this.lit.size > 0
    // Under reduced motion the lit cluster glows briefly in place of moving.
    const litPulse = now < this.litPulseUntil ? clamp((this.litPulseUntil - now) / LIT_PULSE_MS, 0, 1) : 0
    const margin = 120
    let visibleThumbs = 0
    this.thumbStartsThisFrame = 0
    this.thumbsWaiting = false

    for (const node of this.order) {
      const point = this.project(node, this.zoom, yaw, pitch, this.panX, this.panY)
      node.sx = point.x
      node.sy = point.y
      // 1 is nearest the camera, 0 is farthest. This is the depth cue used by
      // size, opacity and edge weight.
      node.near = clamp((DEPTH - point.depth) / (DEPTH * 2), 0, 1)
      const selected = node.asset.id === this.selectedId
      const hovered = node.asset.id === this.hoveredId
      const lit = this.lit.has(node.asset.id)
      let scale =
        DOT *
        node.mass *
        (0.78 + node.near * 0.42) *
        (0.72 + 0.5 * Math.sqrt(this.zoom)) *
        (0.94 + point.scale * 0.06)
      if (lit) scale *= 1.9
      else if (this.linked.has(node.asset.id)) scale *= 1.45
      else if (this.nearby.has(node.asset.id)) scale *= 1.2
      if (hovered && !selected) scale *= 1.7
      if (selected) scale *= 2
      node.scale = scale

      const dot = node.dot
      dot.position.set(point.x, point.y)
      const size = (scale * SPRITE) / TEX
      dot.scale.set(size)
      dot.alpha = lit || selected || hovered ? 1 : 0.58 + node.near * 0.4
      // Selected nodes read as the signal; only the wireframe tone for the rest.
      if (selected || lit) dot.tint = this.colors.signalHi
      else if (hovered) dot.tint = this.colors.ink
      else dot.tint = this.colors.dot
      dot.zIndex = -point.depth

      // Semantic zoom: every reference is a dot at the overview. Closer in,
      // previews crossfade in and grow with zoom, capped so neighbours never
      // overlap. The selected reference always shows its preview.
      node.markR = Math.max(2, scale * SPRITE * 0.2)
      const mix = selected && !this.compact ? 1 : this.imageMix
      const onScreen =
        point.x > -margin &&
        point.y > -margin &&
        point.x < this.width + margin &&
        point.y < this.height + margin
      if (mix > 0 && onScreen && !node.thumbRequested && node.thumbUrl) {
        if (
          this.thumbStartsThisFrame < THUMB_STARTS_PER_FRAME &&
          this.thumbsInFlight < THUMB_IN_FLIGHT
        ) {
          this.loadThumbnail(node)
        } else {
          this.thumbsWaiting = true
        }
      }
      const showThumb = mix > 0.01 && node.thumbReady && onScreen
      if (showThumb) {
        visibleThumbs += 1
        const aspect = clamp(node.thumbAspect || 1, 0.45, 2.4)
        const room = MIN_GAP * point.scale * this.zoom * IMAGE_ROOM
        const depth = 0.84 + node.near * 0.34
        let target = Math.min(imageBase * depth, Math.max(IMAGE_MIN, room))
        if (selected) target = Math.max(target * 1.12, IMAGE_MID)
        else if (hovered) target *= 1.06
        const thumbW = aspect >= 1 ? target : target * aspect
        const thumbH = aspect >= 1 ? target / aspect : target
        node.thumb.position.set(point.x, point.y)
        node.thumb.width = thumbW
        node.thumb.height = thumbH
        // Full strength at rest. While a selection or query is active the
        // unrelated previews step back so the neighbourhood reads first.
        const related = lit || selected || hovered || this.linked.has(node.asset.id)
        const restAlpha = focusActive && !related ? 0.55 + node.near * 0.25 : 1
        node.thumb.alpha = restAlpha * mix
        node.thumb.zIndex = -point.depth + 0.25
        node.thumb.visible = true
        // A hairline frame so light previews keep an edge on a light map and
        // dark ones on a dark map.
        node.plate.position.set(point.x, point.y)
        node.plate.width = thumbW + 2
        node.plate.height = thumbH + 2
        node.plate.tint = selected ? this.colors.signalHi : this.colors.plate
        node.plate.alpha = (selected ? 0.9 : PLATE_ALPHA) * node.thumb.alpha
        node.plate.zIndex = -point.depth + 0.2
        node.plate.visible = true
        node.halfW = (thumbW / 2) * mix
        node.halfH = (thumbH / 2) * mix
        dot.alpha *= 1 - mix
        dot.visible = mix < 0.99
        node.screenRadius = Math.hypot(thumbW, thumbH) / 2
        node.hitRadius = Math.max(12, node.screenRadius * 0.86)
      } else {
        node.thumb.visible = false
        node.plate.visible = false
        node.halfW = 0
        node.halfH = 0
        dot.visible = true
        node.screenRadius = scale * 3.2
        node.hitRadius = Math.max(10, scale * 4.4)
      }

      const glow = node.glow
      glow.position.set(point.x, point.y)
      glow.tint = this.colors.signalHi
      const glowSize = node.screenRadius * 3.4
      glow.width = glowSize
      glow.height = glowSize
      glow.alpha = selected ? 0.2 : lit && now < this.litPulseUntil ? 0.22 * litPulse : 0
      glow.zIndex = -point.depth - 0.5
    }

    // Region tier shows only local edges. Wait until the camera has stopped
    // before reselecting them, so a pan or zoom does not churn the edge list
    // every frame; the projection above is current for this frame.
    if (this.edgeTierBudget === EDGE_BUDGETS.region) {
      const zoomRef = Math.max(1e-3, this.zoom)
      const settled =
        !this.focusMove &&
        !this.dragging &&
        !this.lensRunning &&
        Math.abs(this.targetZoom - this.zoom) / zoomRef <= 1e-4 &&
        Math.abs(this.targetPanX - this.panX) * zoomRef <= 0.05 &&
        Math.abs(this.targetPanY - this.panY) * zoomRef <= 0.05 &&
        Math.abs(this.targetYaw - this.yaw) <= 1e-4 &&
        Math.abs(this.targetPitch - this.pitch) <= 1e-4
      if (settled && this.regionVisibilityKey() !== this.regionEdgeKey) {
        this.refreshEdgeBudget()
      }
    }
    this.drawRegions()
    this.drawEdges()
    // While a regroup runs, edges and the hull step back so the moving
    // clusters read first; a dissolve fades the whole field.
    this.edgeLayer.alpha = this.lensChrome * this.lensFade
    this.dashLayer.alpha = this.lensChrome * this.lensFade
    this.regionHull.alpha = this.lensChrome * this.lensFade
    this.regionTintLayer.alpha = this.lensFade
    this.nodeLayer.alpha = this.lensFade
    this.rebuildSpatialIndex()
    this.visibleThumbs = visibleThumbs

    const focus = this.hoveredId ?? this.selectedId
    const focusNode = focus ? this.nodes.get(focus) ?? null : null
    if (focusNode) {
      const selected = this.selectedId === focusNode.asset.id
      const pulse =
        this.reducedMotion || now >= this.pulseUntil ? 0 : (Math.sin(now * 0.0032) + 1) / 2
      const radius = focusNode.screenRadius + (selected ? 3 + pulse * 2 : 2)
      this.ring.visible = true
      this.ring.position.set(focusNode.sx, focusNode.sy)
      this.ring.clear()
      this.ring.circle(0, 0, radius).stroke({
        width: selected ? 1 : 0.8,
        color: this.colors.signalHi,
        alpha: selected ? 0.32 + pulse * 0.12 : 0.28,
      })

      if (this.labelFor !== focusNode.asset.id) {
        this.labelFor = focusNode.asset.id
        this.label.text = focusNode.asset.label
        this.label.style.fontSize = focusNode.asset.label.length > 34 ? 10 : 11
      }
      // The selected reference names its group and how many of its links are
      // not drawn, so a capped neighbourhood never reads as the whole story.
      const hidden = selected && focusNode.asset.id === this.selectedId ? this.selectionHidden : 0
      const subText = hidden
        ? `${focusNode.asset.regionName ? `${focusNode.asset.regionName} · ` : ''}${hidden} more ${hidden === 1 ? 'link' : 'links'}`
        : focusNode.asset.regionName
      if (this.labelSub.text !== subText) this.labelSub.text = subText
      this.labelSub.visible = subText.length > 0
      const subVisible = this.labelSub.visible
      const gap = radius + 10
      const stackGap = 3
      const labelH = this.label.height
      const subH = subVisible ? this.labelSub.height : 0
      const stackW = Math.max(this.label.width, subVisible ? this.labelSub.width : 0)
      const stackH = labelH + (subVisible ? stackGap + subH : 0)
      const margin = 8
      const rightEdge = this.width - this.insetRight - margin
      const bottomEdge = this.height - margin
      const candidates: Array<{ x: number; top: number; distance: number }> = []
      const labelAngles = [
        0,
        Math.PI,
        -Math.PI / 2,
        Math.PI / 2,
        -Math.PI / 4,
        Math.PI / 4,
        -3 * Math.PI / 4,
        3 * Math.PI / 4,
        -Math.PI / 8,
        Math.PI / 8,
        -3 * Math.PI / 8,
        3 * Math.PI / 8,
        -5 * Math.PI / 8,
        5 * Math.PI / 8,
        -7 * Math.PI / 8,
        7 * Math.PI / 8,
      ]
      const halfStackW = stackW / 2
      const halfStackH = stackH / 2
      for (const factor of [1, 1.35, 1.75, 2.25, 2.85, 3.6, 4.5, 5.6, 7, 9, 11.5]) {
        const reach = gap * factor
        for (const angle of labelAngles) {
          const dx = Math.cos(angle)
          const dy = Math.sin(angle)
          // Place the box just outside a circle of radius `reach` around the
          // focus, so every direction keeps the same clearance from the mark.
          const support = Math.abs(dx) * halfStackW + Math.abs(dy) * halfStackH
          const distance = reach + support
          candidates.push({
            x: focusNode.sx + dx * distance - halfStackW,
            top: focusNode.sy + dy * distance - halfStackH,
            distance,
          })
        }
      }
      // Node dots must stay clear; a few hit targets under the label are
      // tolerable, but too many read as a broken click area. Distance keeps
      // the label next to its mark instead of fleeing to the nearest empty
      // corner of the map.
      const labelScore = (dots: number, discs: number, distance: number) =>
        dots * 1_000_000 +
        Math.max(0, discs - 4) * 10_000 +
        discs * 25 +
        distance
      const scoreLabel = (
        x: number,
        top: number,
        distance: number,
        limitScore: number,
      ) => {
        const labelBox: ScreenRect = { x, y: top, w: this.label.width, h: labelH }
        const subBox: ScreenRect | null = subVisible
          ? { x, y: top + labelH + stackGap, w: this.labelSub.width, h: subH }
          : null
        let dots = 0
        let discs = 0
        let score = labelScore(0, 0, distance)
        for (const node of this.order) {
          if (node === focusNode || node.sx < -9000) continue
          const dotR = Math.max(3, node.markR)
          if (rectHitsCircle(labelBox, node.sx, node.sy, dotR)) dots += 1
          if (rectHitsCircle(labelBox, node.sx, node.sy, node.hitRadius)) discs += 1
          if (subBox) {
            if (rectHitsCircle(subBox, node.sx, node.sy, dotR)) dots += 1
            if (rectHitsCircle(subBox, node.sx, node.sy, node.hitRadius)) discs += 1
          }
          score = labelScore(dots, discs, distance)
          if (score >= limitScore) break
        }
        return { x, top, dots, discs, score }
      }
      let bestLabel: { x: number; top: number; dots: number; discs: number; score: number } | null =
        null
      for (const candidate of candidates) {
        if (candidate.x < margin || candidate.x + stackW > rightEdge) continue
        if (candidate.top < margin || candidate.top + stackH > bottomEdge) continue
        const scored = scoreLabel(
          candidate.x,
          candidate.top,
          candidate.distance,
          bestLabel ? bestLabel.score : Infinity,
        )
        if (!bestLabel || scored.score < bestLabel.score) {
          bestLabel = scored
        }
      }
      if (!bestLabel) {
        const fallback = candidates[0]
        const x = clamp(fallback.x, margin, Math.max(margin, rightEdge - stackW))
        const top = clamp(fallback.top, margin, Math.max(margin, bottomEdge - stackH))
        bestLabel = scoreLabel(x, top, fallback.distance, Infinity)
      }
      this.label.position.set(bestLabel.x, bestLabel.top + labelH / 2)
      this.label.visible = true
      if (subVisible) {
        this.labelSub.position.set(bestLabel.x, bestLabel.top + labelH + stackGap + subH / 2)
      }
      const targetAlpha =
        (this.hoveredId === focusNode.asset.id ? 0.96 : selected ? 0.72 : 0.52) * this.lensChrome
      this.label.alpha = ease(this.label.alpha, targetAlpha, 0.2, 0.004)
      this.labelSub.alpha = ease(this.labelSub.alpha, targetAlpha * 0.62, 0.2, 0.004)
      this.labelEasing =
        this.label.alpha !== targetAlpha || this.labelSub.alpha !== targetAlpha * 0.62
    } else {
      this.ring.visible = false
      this.label.alpha = ease(this.label.alpha, 0, 0.2, 0.02)
      this.labelSub.alpha = ease(this.labelSub.alpha, 0, 0.2, 0.02)
      if (this.label.alpha === 0) {
        this.label.visible = false
        this.labelSub.visible = false
      }
      this.labelEasing = this.label.alpha !== 0 || this.labelSub.alpha !== 0
      this.labelFor = null
    }
    const drawn = this.drawn
    drawn.zoom = this.zoom
    drawn.panX = this.panX
    drawn.panY = this.panY
    drawn.yaw = this.yaw
    drawn.pitch = this.pitch
  }

  /** Distance from a node's centre to where an edge should stop, so lines
      meet the edge of a preview or dot instead of crossing it. */
  private exitDistance(node: SceneNode, ux: number, uy: number): number {
    if (node.halfW > 0 && node.halfH > 0) {
      const tx = Math.abs(ux) > 1e-6 ? (node.halfW + 1) / Math.abs(ux) : Infinity
      const ty = Math.abs(uy) > 1e-6 ? (node.halfH + 1) / Math.abs(uy) : Infinity
      return Math.min(tx, ty) + 2
    }
    return node.markR + 2
  }

  /** The control point of the gentle arc between two nodes. The bow side is
      fixed by the pair's ids, so an edge keeps its shape whichever end is
      listed first, and it is derived from the current positions each frame,
      so the curve can never drift loose from its nodes during a move. */
  private edgeControl(a: SceneNode, b: SceneNode): ScreenPoint {
    const dx = b.sx - a.sx
    const dy = b.sy - a.sy
    const length = Math.hypot(dx, dy)
    const mx = (a.sx + b.sx) / 2
    const my = (a.sy + b.sy) / 2
    if (length < 1) return { x: mx, y: my }
    const side = a.asset.id < b.asset.id ? 1 : -1
    const bend = Math.min(length * EDGE_BEND, EDGE_BEND_MAX) * side
    return { x: mx - (dy / length) * bend, y: my + (dx / length) * bend }
  }

  /** Add one trimmed arc to a path. Returns false when the nodes overlap. */
  private segment(g: Graphics, a: SceneNode, b: SceneNode): boolean {
    const dx = b.sx - a.sx
    const dy = b.sy - a.sy
    const length = Math.hypot(dx, dy)
    if (length < 1) return false
    const ux = dx / length
    const uy = dy / length
    const startT = this.exitDistance(a, ux, uy)
    const endT = length - this.exitDistance(b, -ux, -uy)
    if (endT - startT < 2) return false
    // The piece of the full arc between the two trims is itself a quadratic.
    const t0 = startT / length
    const t1 = endT / length
    const c = this.edgeControl(a, b)
    const point = (t: number): ScreenPoint => {
      const u = 1 - t
      return {
        x: u * u * a.sx + 2 * u * t * c.x + t * t * b.sx,
        y: u * u * a.sy + 2 * u * t * c.y + t * t * b.sy,
      }
    }
    const p0 = point(t0)
    const p2 = point(t1)
    const w0 = (1 - t0) * (1 - t1)
    const w1 = (1 - t0) * t1 + t0 * (1 - t1)
    const w2 = t0 * t1
    g.moveTo(p0.x, p0.y).quadraticCurveTo(
      w0 * a.sx + w1 * c.x + w2 * b.sx,
      w0 * a.sy + w1 * c.y + w2 * b.sy,
      p2.x,
      p2.y,
    )
    return true
  }

  /** Stroke a bright edge over a ground-coloured casing a little wider. */
  private casedStroke(
    g: Graphics,
    a: SceneNode,
    b: SceneNode,
    width: number,
    color: number,
    alpha: number,
  ): void {
    if (!this.segment(g, a, b)) return
    g.stroke({ width: width + EDGE_CASING, color: this.colors.ground, alpha: 0.85 })
    this.segment(g, a, b)
    g.stroke({ width, color, alpha })
  }

  private drawEdges(): void {
    const edge = this.edgeLayer
    edge.clear()
    const dash = this.dashLayer
    dash.clear()
    const c = this.colors
    const visible = (n: SceneNode | undefined): n is SceneNode => Boolean(n && n.sx >= -9000)
    const selectedId = this.selectedId
    // While a reference is selected the rest of the web recedes, so its own
    // links (drawn bright below) are the first thing you see.
    const recede = selectedId ? 0.4 : 1
    const litEdges: Array<[SceneNode, SceneNode, number]> = []
    let hasDash = false
    // Solid edges are grouped by alpha into one stroke per bucket instead of
    // one stroke per edge.
    const buckets = new Map<number, Array<[SceneNode, SceneNode]>>()

    for (const relation of this.edges) {
      const a = this.nodes.get(relation.source)
      const b = this.nodes.get(relation.target)
      if (!visible(a) || !visible(b)) continue
      if (selectedId && (a.asset.id === selectedId || b.asset.id === selectedId)) continue
      const strength = clamp(relation.a ?? 0.4, 0, 1)
      const bothLit = this.lit.has(a.asset.id) && this.lit.has(b.asset.id)
      const near = (a.near + b.near) / 2
      if (bothLit) {
        litEdges.push([a, b, strength])
        continue
      }
      const span = Math.hypot(b.sx - a.sx, b.sy - a.sy)
      const lengthFade = clamp(1 - (span - 260) / 700, 0.05, 1)
      // Local links carry the cluster shape; cross-group links stay present but
      // recede, so the field reads as groups rather than one uniform web.
      const locality = a.asset.regionName === b.asset.regionName ? 1 : 0.35
      const baseAlpha =
        (0.11 + strength * 0.2) * (0.55 + near * 0.75) * lengthFade * locality * recede
      // Settings can raise the base web so it stays legible over thumbnails.
      const litAlpha = clamp(baseAlpha * this.edgeBrightness, 0, 1)
      // Trait and group edges claim shared vocabulary, not likeness. Dashes
      // keep that distinction visible without a second colour.
      if (relation.kind === 'trait' || relation.kind === 'group') {
        this.dashedArc(dash, a, b)
        hasDash = true
      } else {
        const key = Math.round(litAlpha * 50)
        if (key <= 0) continue
        const list = buckets.get(key)
        if (list) list.push([a, b])
        else buckets.set(key, [[a, b]])
      }
    }

    for (const [key, pairs] of buckets) {
      let drew = false
      for (const [a, b] of pairs) drew = this.segment(edge, a, b) || drew
      if (drew) edge.stroke({ width: 1, color: c.edge, alpha: key / 50 })
    }

    if (hasDash) {
      dash.stroke({
        width: 1,
        color: c.edge,
        alpha: clamp((this.darkMode ? 0.2 : 0.22) * this.edgeBrightness * recede, 0, 1),
      })
    }

    for (const [a, b, strength] of litEdges) {
      if (this.segment(edge, a, b)) {
        edge.stroke({ width: 3.2 + strength * 1.4, color: c.signal, alpha: 0.05 + strength * 0.04 })
      }
      this.casedStroke(edge, a, b, 1.1 + strength * 0.9, c.signalHi, 0.32 + strength * 0.4)
    }

    // The selected reference's links, strongest first and capped, drawn
    // bright over the receded web. They come from every edge, not the zoom
    // tier's budget, so the neighbourhood does not change as you zoom.
    const focusSets: Array<[Edge[], number]> = []
    if (selectedId) focusSets.push([this.selectionLinks, 0.9])
    if (this.hoveredId && this.hoveredId !== selectedId) {
      focusSets.push([this.incident(this.hoveredId).slice(0, SELECTION_LINKS), 0.75])
    }
    for (const [links, alpha] of focusSets) {
      for (const relation of links) {
        const a = this.nodes.get(relation.source)
        const b = this.nodes.get(relation.target)
        if (!visible(a) || !visible(b)) continue
        const strength = clamp(relation.a ?? 0.4, 0, 1)
        this.casedStroke(edge, a, b, 1.6 + strength * 0.8, c.signalHi, alpha)
      }
    }

    // The edge under the pointer, or a pinned one, gets a solid highlight so
    // the connection the tooltip describes is unambiguous.
    const focusEdge = this.pinnedEdge ?? this.hoveredEdge
    if (focusEdge) {
      const a = this.nodes.get(focusEdge.source)
      const b = this.nodes.get(focusEdge.target)
      if (visible(a) && visible(b)) this.casedStroke(edge, a, b, 2.4, c.signalHi, 0.95)
    }
  }

  // ---- input ---------------------------------------------------------------

  private bind(): void {
    const host = this.host
    host.addEventListener('pointerdown', this.onPointerDown)
    host.addEventListener('pointermove', this.onPointerMove)
    host.addEventListener('pointerup', this.onPointerUp)
    host.addEventListener('pointerleave', this.onPointerLeave)
    host.addEventListener('wheel', this.onWheel, { passive: false })
    host.addEventListener('dblclick', this.onDoubleClick)
    host.addEventListener('contextmenu', this.onContextMenu)
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
    window.addEventListener('blur', this.onWindowBlur)
  }

  private unbind(): void {
    const host = this.host
    host.removeEventListener('pointerdown', this.onPointerDown)
    host.removeEventListener('pointermove', this.onPointerMove)
    host.removeEventListener('pointerup', this.onPointerUp)
    host.removeEventListener('pointerleave', this.onPointerLeave)
    host.removeEventListener('wheel', this.onWheel)
    host.removeEventListener('dblclick', this.onDoubleClick)
    host.removeEventListener('contextmenu', this.onContextMenu)
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    window.removeEventListener('blur', this.onWindowBlur)
  }

  private localPoint(event: PointerEvent | WheelEvent | MouseEvent): { x: number; y: number } {
    const rect = this.host.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  private onPointerDown = (event: PointerEvent): void => {
    // Left drag orbits, and orbits the selection when one is open. Middle,
    // right or Space + left drag pans.
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return
    this.focusMove = null
    if (!this.pinnedEdge && this.hoveredEdge) this.setHoveredEdge(null, this.tooltipPoint)
    this.dragging = true
    const orbit = event.button === 0 && !this.spaceHeld
    this.dragMode = orbit ? 'orbit' : 'pan'
    this.orbitPivot = orbit ? this.pivotForDrag() : null
    this.dragDistance = 0
    this.lastPointer = { x: event.clientX, y: event.clientY }
    this.host.setPointerCapture(event.pointerId)
    this.host.dataset.dragging = 'true'
  }

  /** The node an orbit turns around: the selection, at its current screen
      point. Null means the view centre, as before. A selection that has been
      panned out of the free area is not a useful pivot, so it falls back too. */
  private pivotForDrag(): { x: number; y: number; z: number; sx: number; sy: number } | null {
    const node = this.selectedId ? this.nodes.get(this.selectedId) : null
    if (!node || !Number.isFinite(node.sx) || !Number.isFinite(node.sy)) return null
    const right = this.width - this.insetRight
    const onScreen =
      node.sx > 24 && node.sx < right - 24 && node.sy > 24 && node.sy < this.height - 24
    if (!onScreen) return null
    return { x: node.x, y: node.y, z: node.z, sx: node.sx, sy: node.sy }
  }

  /** Hold the orbit pivot still while the angles change, by moving the pan to
      compensate. This is what lets you inspect one reference from any side. */
  private holdPivot(): void {
    const pivot = this.orbitPivot
    if (!pivot) return
    const r = this.rotate(pivot.x, pivot.y, pivot.z, this.targetYaw, this.targetPitch)
    const perspective = FOCAL / (CAMERA + r.depth)
    const centre = this.viewCentre()
    this.targetPanX = r.x - (pivot.sx - centre.x) / (perspective * this.targetZoom)
    this.targetPanY = r.y - (pivot.sy - centre.y) / (perspective * this.targetZoom)
  }

  /** Rotated extents of the cloud at the current angles, with slack so a drag
      can reach the edges but can never push the map out of sight. */
  private panLimits(): { minX: number; maxX: number; minY: number; maxY: number } {
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const node of this.order) {
      const r = this.rotate(node.x, node.y, node.z, this.targetYaw, this.targetPitch)
      if (r.x < minX) minX = r.x
      if (r.x > maxX) maxX = r.x
      if (r.y < minY) minY = r.y
      if (r.y > maxY) maxY = r.y
    }
    if (!Number.isFinite(minX)) return { minX: -200, maxX: 200, minY: -200, maxY: 200 }
    return {
      minX: minX - PAN_SLACK,
      maxX: maxX + PAN_SLACK,
      minY: minY - PAN_SLACK,
      maxY: maxY + PAN_SLACK,
    }
  }

  private onPointerMove = (event: PointerEvent): void => {
    const point = this.localPoint(event)
    this.targetParallaxX = (point.x / Math.max(1, this.width) - 0.5) * 2
    this.targetParallaxY = (point.y / Math.max(1, this.height) - 0.5) * 2

    if (this.dragging) {
      const dx = event.clientX - this.lastPointer.x
      const dy = event.clientY - this.lastPointer.y
      this.lastPointer = { x: event.clientX, y: event.clientY }
      this.dragDistance += Math.abs(dx) + Math.abs(dy)
      if (this.dragDistance > 2) {
        if (this.dragMode === 'pan') {
          // One screen pixel is one divided by the projected scale in rotated
          // units. The perspective is sampled at the view centre, where there
          // is no depth term to apply.
          const scale = (FOCAL / CAMERA) * this.zoom
          const limits = this.panLimits()
          this.targetPanX = clamp(this.targetPanX - dx / scale, limits.minX, limits.maxX)
          this.targetPanY = clamp(this.targetPanY - dy / scale, limits.minY, limits.maxY)
        } else {
          this.targetYaw += dx * 0.0045
          this.targetPitch = clamp(this.targetPitch + dy * 0.003, -PITCH_LIMIT, PITCH_LIMIT)
          this.holdPivot()
        }
      }
      return
    }

    const node = this.hitTest(point.x, point.y)
    const id = node?.asset.id ?? null
    if (id !== this.hoveredId) {
      this.hoveredId = id
      this.applyHighlight()
      this.callbacks.onHover(id)
    }

    // A pinned edge keeps its explanation until the user clicks elsewhere.
    if (this.pinnedEdge) {
      this.host.style.cursor = id ? 'pointer' : 'grab'
      return
    }

    if (id) {
      if (this.hoveredEdge) this.setHoveredEdge(null, point)
      this.host.style.cursor = 'pointer'
      return
    }

    const edge = this.hitEdge(point.x, point.y)
    this.setHoveredEdge(edge, point)
    this.host.style.cursor = edge ? 'crosshair' : 'grab'
  }

  private onPointerUp = (event: PointerEvent): void => {
    if (!this.dragging) return
    this.dragging = false
    this.orbitPivot = null
    this.host.dataset.dragging = 'false'
    if (this.host.hasPointerCapture(event.pointerId)) {
      this.host.releasePointerCapture(event.pointerId)
    }
    // Pan drags should not collapse nodes: only orbit gestures select.
    if (this.dragMode !== 'orbit' || this.dragDistance > 4) return
    const point = this.localPoint(event)
    const node = this.hitTest(point.x, point.y)
    if (node) {
      if (this.pinnedEdge) this.clearEdgeHover(true)
      this.callbacks.onSelect(node.asset.id)
      return
    }

    const edge = this.hitEdge(point.x, point.y)
    if (edge && this.pinnedEdge?.id === edge.id) {
      // Clicking the pinned edge again releases it.
      this.clearEdgeHover(true)
      return
    }
    if (edge) {
      const explanation = this.explainFor(edge)
      if (explanation) {
        this.pinnedEdge = edge
        this.hoveredEdge = edge
        this.showEdgeTooltip(explanation, point)
        this.callbacks.onEdgeHover(explanation)
      }
      return
    }

    const hadPin = Boolean(this.pinnedEdge)
    this.clearEdgeHover(true)
    if (!hadPin && this.hoveredEdge) this.setHoveredEdge(null, point)
    this.callbacks.onSelect(null)
  }

  private onPointerLeave = (): void => {
    if (this.dragging) return
    this.targetParallaxX = 0
    this.targetParallaxY = 0
    if (this.hoveredId) {
      this.hoveredId = null
      this.applyHighlight()
      this.callbacks.onHover(null)
    }
    if (!this.pinnedEdge) this.setHoveredEdge(null, this.tooltipPoint)
  }

  private onWheel = (event: WheelEvent): void => {
    event.preventDefault()
    this.focusMove = null
    // Shift-drag on the wheel changes pitch; plain wheel still zooms.
    if (event.shiftKey) {
      this.targetPitch = clamp(this.targetPitch - event.deltaY * 0.0022, -PITCH_LIMIT, PITCH_LIMIT)
      return
    }
    // Limits follow the fitted overview, so a large library can still zoom
    // out to its fit and in far enough to read previews.
    const next = clamp(
      this.targetZoom * Math.exp(-event.deltaY * 0.0013),
      Math.min(0.4, this.fitRef * 0.8),
      this.maxZoom(),
    )
    if (next !== this.targetZoom) this.zoomToward(next, this.localPoint(event))
  }

  /** The zoom ceiling: enough to read a preview at detail tier on any library. */
  private maxZoom(): number {
    return Math.max(5, this.fitRef * 6)
  }

  /** Zoom while keeping the point under the pointer still, so a wheel step on
      an item near the edge does not push it further out. Exact for a node,
      because its own depth sets the perspective; over empty space the view
      centre is the anchor, which is the old behaviour. */
  private zoomToward(zoom: number, point: { x: number; y: number }): void {
    const node = this.hitTest(point.x, point.y)
    const r = node
      ? this.rotate(node.x, node.y, node.z, this.targetYaw, this.targetPitch)
      : { x: this.targetPanX, y: this.targetPanY }
    const k = this.targetZoom / zoom
    this.targetPanX = r.x - (r.x - this.targetPanX) * k
    this.targetPanY = r.y - (r.y - this.targetPanY) * k
    this.targetZoom = zoom
  }

  private onDoubleClick = (event: MouseEvent): void => {
    const point = this.localPoint(event)
    const node = this.hitTest(point.x, point.y)
    if (!node) return
    // Double-click is the deliberate "look closer": the same eased move with
    // more zoom, up to the same ceiling the wheel uses.
    const detail = this.fitRef * TIER_DETAIL
    this.focusOn(
      node.x,
      node.y,
      clamp(Math.max(this.zoom * 1.6, detail), this.zoom, this.maxZoom()),
      undefined,
      node.z,
    )
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.code !== 'Space' || event.defaultPrevented || this.spaceHeld) return
    const target = event.target as HTMLElement | null
    if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(target.tagName))) {
      return
    }
    // Only over the map: Space elsewhere belongs to the focused control.
    if (!this.host.matches(':hover')) return
    event.preventDefault()
    this.spaceHeld = true
    this.host.style.cursor = 'grab'
  }

  private onKeyUp = (event: KeyboardEvent): void => {
    if (event.code === 'Space') this.spaceHeld = false
  }

  private onWindowBlur = (): void => {
    this.spaceHeld = false
  }

  private onContextMenu = (event: MouseEvent): void => {
    event.preventDefault()
  }
}
