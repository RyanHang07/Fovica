import { Application, Container, Graphics, Rectangle, Sprite, Text, Texture } from 'pixi.js'
import type { Asset, Edge, LayoutRow } from '../types'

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
const DOT = 3.35
/** Looser packing than the sidecar layout: more room between nodes to look through. */
const SPREAD = 1.2
/** Minimum 3D gap between two nodes, enforced by a packing pass. Dense library
    groups are the point of the map, but at the fitted zoom two references
    inside one lobe must still read as separate marks. */
const MIN_GAP = 40
const RELAX_PASSES = 80
/** The soft dot texture is 64px; the visible core is about 34% of that. */
const TEX = 64
const SPRITE = 3.8
/** The camera sits off-axis so the cloud has visible depth, not just a tilted
    plane. Drag orbits from here. */
const DEFAULT_YAW = 0.62
const DEFAULT_PITCH = -0.34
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
}

export interface SceneData {
  assets: Asset[]
  layout: LayoutRow[]
  edges: Edge[]
}

export interface SceneOptions {
  reducedMotion: boolean
  darkMode: boolean
}

interface SceneNode {
  asset: Asset
  x: number
  y: number
  z: number
  sx: number
  sy: number
  scale: number
  near: number
  /** Stable star size. Most nodes sit near 1; a few carry the field. */
  mass: number
  dot: Sprite
  glow: Sprite
}

interface RGB {
  dot: number
  edge: number
  signal: number
  signalHi: number
  ink: number
}

const DARK: RGB = {
  dot: 0xb6b2c2,
  edge: 0x928ea0,
  signal: 0x7c5cff,
  signalHi: 0xa78bfa,
  ink: 0xf2f1f4,
}

const LIGHT: RGB = {
  dot: 0x55535e,
  edge: 0x8a8794,
  signal: 0x5b3df5,
  signalHi: 0x7c5cff,
  ink: 0x101014,
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

/** Stable 0..1 value for an id. Layout and depth must survive a reload. */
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
  private texture: Texture | null = null
  private glowTexture: Texture | null = null
  private edgeLayer = new Graphics()
  private nodeLayer = new Container()
  private overlay = new Container()
  private ring = new Graphics()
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
    fromX: number
    fromY: number
    fromZoom: number
    toX: number
    toY: number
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
  private camX = 0
  private camY = 0
  private targetCamX = 0
  private targetCamY = 0
  private parallaxX = 0
  private parallaxY = 0
  private targetParallaxX = 0
  private targetParallaxY = 0

  private dragging = false
  private dragMode: 'orbit' | 'pan' = 'orbit'
  private dragDistance = 0
  private lastPointer = { x: 0, y: 0 }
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
  private colors: RGB
  private dataKey = ''
  private disposed = false
  private started = false
  private observer: ResizeObserver | null = null

  constructor(host: HTMLElement, options: SceneOptions, callbacks: SceneCallbacks) {
    this.host = host
    this.callbacks = callbacks
    this.reducedMotion = options.reducedMotion
    this.colors = options.darkMode ? DARK : LIGHT
  }

  async init(): Promise<void> {
    const app = new Application()
    await app.init({
      resizeTo: this.host,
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
    app.stage.eventMode = 'static'
    app.stage.hitArea = app.screen

    this.texture = makeDotTexture()
    this.glowTexture = makeGlowTexture()
    app.stage.addChild(this.edgeLayer)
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

    this.bind()
    this.resize()
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(this.host)
    app.ticker.add(() => this.tick())
    this.started = true
  }

  setData(data: SceneData): void {
    const key = data.layout.map((row) => `${row.assetId}:${row.x}:${row.y}:${row.z ?? 0}`).join('|')
    this.allEdges = [...data.edges].sort((a, b) => (b.a ?? 0) - (a.a ?? 0))
    this.refreshEdgeBudget()
    if (key === this.dataKey) return
    this.dataKey = key
    this.buildNodes(data.assets, data.layout)
    this.computeNeighbourhood()
    if (this.started) {
      this.applyHighlight()
      this.fit(false)
    }
  }

  setHighlight(litIds: Set<string>, selectedId: string | null, hoveredId: string | null): void {
    const changedSelection = selectedId !== this.selectedId
    this.lit = litIds
    this.selectedId = selectedId
    this.hoveredId = hoveredId
    if (changedSelection) {
      // Detail keeps only the selected node's strongest edges, so a new
      // selection can change the visible edge set even before the camera lands.
      if (this.edgeTierBudget === EDGE_BUDGETS.detail) this.refreshEdgeBudget()
      this.computeNeighbourhood()
    }
    this.applyHighlight()
    if (changedSelection && selectedId) {
      const node = this.nodes.get(selectedId)
      if (node) {
        // Pan to the node and lean in only slightly: at most 25%, and only when
        // the view is still near the fitted overview.
        const fit = this.fitZoom()
        const toZoom = clamp(Math.max(this.zoom, fit * 1.2), this.zoom, this.zoom * 1.25)
        this.focusOn(node.x, node.y, toZoom)
      }
    }
    if (this.started) this.render(performance.now())
  }

  setTheme(darkMode: boolean): void {
    this.colors = darkMode ? DARK : LIGHT
    this.label.style.fill = darkMode ? '#f2f1f4' : '#101014'
    this.labelSub.style.fill = darkMode ? '#a6a4ae' : '#4b4a52'
    this.applyHighlight()
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced
  }

  /** Ease the camera to a point. Slow-in, slow-out, and a duration that grows
      with the distance travelled, so short hops stay short. */
  private focusOn(x: number, y: number, zoom: number): void {
    if (this.reducedMotion) {
      this.focusMove = null
      this.camX = this.targetCamX = x
      this.camY = this.targetCamY = y
      this.zoom = this.targetZoom = zoom
      return
    }
    const distance = Math.hypot(x - this.camX, y - this.camY) * this.zoom
    this.focusMove = {
      fromX: this.camX,
      fromY: this.camY,
      fromZoom: this.zoom,
      toX: x,
      toY: y,
      toZoom: zoom,
      start: performance.now(),
      duration: clamp(700 + distance * 0.9, 800, 1300),
    }
  }

  private computeNeighbourhood(): void {
    this.linked = new Set()
    this.nearby = new Set()
    const selected = this.selectedId ? this.nodes.get(this.selectedId) : null
    if (!selected) return
    for (const relation of this.edges) {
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
  }

  /** Corner-preview mode while a page has taken over the screen: no labels,
   *  and half the frame rate since the preview is small and secondary. */
  setCompact(compact: boolean): void {
    this.compact = compact
    if (compact) {
      this.label.visible = false
      this.labelSub.visible = false
    }
  }

  fit(animate = true): void {
    if (!this.nodes.size) return
    this.focusMove = null
    this.targetCamX = 0
    this.targetCamY = 0
    this.targetYaw = DEFAULT_YAW
    this.targetPitch = DEFAULT_PITCH
    this.targetZoom = this.fitZoom()
    if (!animate) {
      this.zoom = this.targetZoom
      this.yaw = this.targetYaw
      this.pitch = this.targetPitch
      this.camX = 0
      this.camY = 0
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
        insetRight: this.insetRight,
      },
    }
  }

  // ---- data ----------------------------------------------------------------

  private buildNodes(assets: Asset[], layout: LayoutRow[]): void {
    this.nodeLayer.removeChildren().forEach((child) => child.destroy())
    this.nodes.clear()
    this.order = []
    const assetById = new Map(assets.map((asset) => [asset.id, asset]))
    const degree = new Map<string, number>()
    for (const relation of this.edges) {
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
      const node: SceneNode = {
        asset,
        x: row.x * SPREAD,
        y: row.y * SPREAD,
        z,
        sx: -9999,
        sy: -9999,
        scale: 1,
        near: 0.5,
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
      }
      this.nodes.set(asset.id, node)
      this.order.push(node)
      // Start hidden; the first render places them.
      dot.position.set(-9999, -9999)
      glow.position.set(-9999, -9999)
    }

    this.normaliseSpace()
    this.normaliseDepth()
    this.spreadNodes()
    this.spreadInView()
  }

  /**
   * A deterministic packing pass over the layout. The sidecar places one lobe
   * per library group; at fit zoom those lobes can still collapse into blobs.
   * Pushing overlapping pairs apart in x, y *and* z keeps every group where it
   * is while giving each dot room to be seen and clicked. A 2D pass would let
   * nodes separated only in depth project on top of one another.
   */
  private spreadNodes(): void {
    const nodes = this.order
    for (let pass = 0; pass < RELAX_PASSES; pass += 1) {
      let moved = false
      for (let index = 0; index < nodes.length; index += 1) {
        const a = nodes[index]
        for (let other = index + 1; other < nodes.length; other += 1) {
          const b = nodes[other]
          let dx = b.x - a.x
          let dy = b.y - a.y
          let dz = b.z - a.z
          let distance = Math.hypot(dx, dy, dz)
          if (distance >= MIN_GAP) continue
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
          const push = (MIN_GAP - distance) * 0.5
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
        }
      }
      if (!moved) break
    }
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
  private spreadInView(): void {
    const cosY = Math.cos(DEFAULT_YAW)
    const sinY = Math.sin(DEFAULT_YAW)
    const cosP = Math.cos(DEFAULT_PITCH)
    const sinP = Math.sin(DEFAULT_PITCH)
    // Screen axes and view direction in node coordinates. project() negates
    // node.z, so the depth terms carry the opposite sign to its matrix.
    const u = { x: cosY, y: 0, z: -sinY }
    const v = { x: sinY * sinP, y: cosP, z: cosY * sinP }
    const w = { x: -sinY * cosP, y: sinP, z: -cosY * cosP }
    // The 3D gap, as it reads at the centre of the view.
    const gap = MIN_GAP * (FOCAL / CAMERA)
    const nodes = this.order
    const sx = new Float64Array(nodes.length)
    const sy = new Float64Array(nodes.length)
    const sp = new Float64Array(nodes.length)
    for (let pass = 0; pass < RELAX_PASSES; pass += 1) {
      for (let index = 0; index < nodes.length; index += 1) {
        const node = nodes[index]
        const depth = node.x * w.x + node.y * w.y + node.z * w.z
        const perspective = FOCAL / (CAMERA + depth)
        sp[index] = perspective
        sx[index] = (node.x * u.x + node.y * u.y + node.z * u.z) * perspective
        sy[index] = (node.x * v.x + node.y * v.y + node.z * v.z) * perspective
      }
      let moved = false
      for (let index = 0; index < nodes.length; index += 1) {
        for (let other = index + 1; other < nodes.length; other += 1) {
          let dx = sx[other] - sx[index]
          let dy = sy[other] - sy[index]
          let distance = Math.hypot(dx, dy)
          if (distance >= gap) continue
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
        }
      }
      if (!moved) break
    }
  }

  private applyHighlight(): void {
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
              ? 0.32 + node.near * 0.4
              : 0.48 + node.near * 0.5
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
    if (this.zoom >= 2) return EDGE_BUDGETS.detail
    if (this.zoom >= 1.2) return EDGE_BUDGETS.region
    return EDGE_BUDGETS.library
  }

  /** Keep the visible edge list inside the current tier's budget. */
  private refreshEdgeBudget(): void {
    const budget = this.budgetForZoom()
    this.edgeTierBudget = budget
    const pool =
      budget === EDGE_BUDGETS.detail && this.selectedId
        ? this.allEdges.filter(
            (edge) => edge.source === this.selectedId || edge.target === this.selectedId,
          )
        : this.allEdges
    this.edges = pool.slice(0, budget)
  }

  private fitZoom(): number {
    const pad = 36
    // The right window is opaque. Fit to the exposed map area left of it,
    // not to the full canvas, or a third of the cloud hides behind the panel.
    const availW = Math.max(160, this.width - this.insetRight - pad * 2)
    const availH = Math.max(160, this.height - this.insetTop - this.insetBottom - pad * 2)
    const cx = this.insetRight > 0 ? (this.width - this.insetRight) / 2 : this.width / 2
    const cy = (this.height + this.insetTop - this.insetBottom) / 2
    // Fit the farthest node on each side of the view centre, at the angles
    // fit() is about to restore, so the whole cloud lands inside the frame
    // even when its projection is not centred.
    let halfW = 0
    let halfH = 0
    for (const node of this.order) {
      const point = this.project(node, 1, DEFAULT_YAW, DEFAULT_PITCH, 0, 0)
      halfW = Math.max(halfW, Math.abs(point.x - cx))
      halfH = Math.max(halfH, Math.abs(point.y - cy))
    }
    if (!halfW || !halfH) return 1
    return clamp(Math.min(availW / (2 * halfW), availH / (2 * halfH)) * 0.96, 0.08, 4)
  }


  private project(
    node: { x: number; y: number; z: number },
    zoom: number,
    yaw: number,
    pitch: number,
    camX: number,
    camY: number,
  ): { x: number; y: number; scale: number; depth: number } {
    // The cloud fills the exposed area. With the window open that is the left
    // side of the screen; without it, the whole canvas.
    const cx = this.insetRight > 0 ? (this.width - this.insetRight) / 2 : this.width / 2
    const cy = (this.height + this.insetTop - this.insetBottom) / 2
    const x = node.x - camX
    const y = node.y - camY
    // Layout positive z is toward the camera, so it shortens the camera
    // distance. The scene stores z in world units, not normalised units.
    const z = -node.z

    const cosY = Math.cos(yaw)
    const sinY = Math.sin(yaw)
    const cosP = Math.cos(pitch)
    const sinP = Math.sin(pitch)

    const rx = x * cosY + z * sinY
    const rz = -x * sinY + z * cosY
    const ry = y * cosP - rz * sinP
    const rz2 = y * sinP + rz * cosP

    const perspective = FOCAL / (CAMERA + rz2)
    return {
      x: cx + rx * perspective * zoom,
      y: cy + ry * perspective * zoom,
      scale: perspective * zoom,
      depth: rz2,
    }
  }

  private hitTest(x: number, y: number): SceneNode | null {
    let best: SceneNode | null = null
    let bestScore = Infinity
    for (const node of this.order) {
      if (node.sx < -9000) continue
      const dx = x - node.sx
      const dy = y - node.sy
      const distance = Math.hypot(dx, dy)
      const reach = Math.max(10, node.scale * 4.4)
      if (distance > reach) continue
      // Nearer nodes win a tie: add depth, which is positive away from camera.
      const score = distance + node.near * -6
      if (score < bestScore) {
        bestScore = score
        best = node
      }
    }
    return best
  }

  // ---- render --------------------------------------------------------------

  private resize(): void {
    const app = this.app
    if (!app) return
    const width = Math.max(1, this.host.clientWidth)
    const height = Math.max(1, this.host.clientHeight)
    if (width === this.width && height === this.height) return
    this.width = width
    this.height = height
    this.measureInsets()
    app.renderer.resize(width, height)
    app.stage.hitArea = app.screen
    this.fit(false)
  }

  private tick(): void {
    this.frame += 1
    if (this.compact && this.frame % 2 === 1) return
    this.render(performance.now())
    if (this.compact) {
      this.label.visible = false
      this.labelSub.visible = false
    }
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
      this.camX = this.targetCamX = move.fromX + (move.toX - move.fromX) * e
      this.camY = this.targetCamY = move.fromY + (move.toY - move.fromY) * e
      this.zoom = this.targetZoom = move.fromZoom + (move.toZoom - move.fromZoom) * e
      if (t >= 1) this.focusMove = null
    }
    this.zoom += (this.targetZoom - this.zoom) * 0.16
    if (this.budgetForZoom() !== this.edgeTierBudget) {
      this.refreshEdgeBudget()
      this.computeNeighbourhood()
    }
    this.camX += (this.targetCamX - this.camX) * 0.12
    this.camY += (this.targetCamY - this.camY) * 0.12
    this.yaw += (this.targetYaw - this.yaw) * 0.12
    this.pitch += (this.targetPitch - this.pitch) * 0.12
    this.parallaxX += (this.targetParallaxX - this.parallaxX) * 0.06
    this.parallaxY += (this.targetParallaxY - this.parallaxY) * 0.06

    // A slow idle sway so parallax shows the volume. Reduced motion holds still.
    const drift = this.reducedMotion ? 0 : Math.sin(now * 0.00011) * 0.025
    const yaw = this.yaw + this.parallaxX * 0.055 + drift
    const pitch = clamp(this.pitch + this.parallaxY * 0.04, -0.7, 0.7)

    for (const node of this.order) {
      const point = this.project(node, this.zoom, yaw, pitch, this.camX, this.camY)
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
      dot.alpha = lit || selected || hovered ? 1 : 0.48 + node.near * 0.5
      // Selected nodes read as the signal; only the wireframe tone for the rest.
      if (selected || lit) dot.tint = this.colors.signalHi
      else if (hovered) dot.tint = this.colors.ink
      else dot.tint = this.colors.dot
      dot.zIndex = -point.depth

      const glow = node.glow
      glow.position.set(point.x, point.y)
      glow.tint = this.colors.signalHi
      const glowSize = size * 2.8
      glow.scale.set(glowSize)
      glow.alpha = selected ? 0.2 : 0
      glow.zIndex = -point.depth - 0.5
    }

    this.drawEdges()

    const focus = this.hoveredId ?? this.selectedId
    const focusNode = focus ? this.nodes.get(focus) ?? null : null
    if (focusNode) {
      const selected = this.selectedId === focusNode.asset.id
      const pulse = this.reducedMotion ? 0 : (Math.sin(now * 0.0032) + 1) / 2
      const radius = focusNode.scale * (3 + (selected ? pulse * 0.7 : 0))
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
        this.labelSub.text = focusNode.asset.regionName
        this.labelSub.visible = focusNode.asset.regionName.length > 0
      }
      const gap = radius + 10
      const labelWidth = Math.max(this.label.width, this.labelSub.width)
      const maxX = this.width - 12
      let labelX = focusNode.sx + gap
      if (labelX + labelWidth > maxX) {
        labelX = focusNode.sx - gap - labelWidth
      }
      this.label.position.set(labelX, focusNode.sy - (this.labelSub.visible ? 4 : 0))
      this.label.visible = true
      this.labelSub.position.set(labelX, focusNode.sy + 7)
      const targetAlpha = this.hoveredId === focusNode.asset.id ? 0.96 : selected ? 0.72 : 0.52
      this.label.alpha += (targetAlpha - this.label.alpha) * 0.2
      this.labelSub.alpha += (targetAlpha * 0.62 - this.labelSub.alpha) * 0.2
    } else {
      this.ring.visible = false
      this.label.alpha += (0 - this.label.alpha) * 0.2
      this.labelSub.alpha += (0 - this.labelSub.alpha) * 0.2
      if (this.label.alpha < 0.02) {
        this.label.visible = false
        this.labelSub.visible = false
      }
      this.labelFor = null
    }
  }

  private drawEdges(): void {
    const edge = this.edgeLayer
    edge.clear()
    if (!this.edges.length) return
    const c = this.colors
    const litEdges: Array<[SceneNode, SceneNode, number]> = []

    for (const relation of this.edges) {
      const a = this.nodes.get(relation.source)
      const b = this.nodes.get(relation.target)
      if (!a || !b || a.sx < -9000 || b.sx < -9000) continue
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
        (0.08 + strength * 0.16) * (0.5 + near * 0.8) * lengthFade * locality
      edge
        .moveTo(a.sx, a.sy)
        .lineTo(b.sx, b.sy)
        .stroke({ width: 1, color: c.edge, alpha: baseAlpha })
    }

    for (const [a, b, strength] of litEdges) {
      edge
        .moveTo(a.sx, a.sy)
        .lineTo(b.sx, b.sy)
        .stroke({
          width: 3.2 + strength * 1.4,
          color: c.signal,
          alpha: 0.05 + strength * 0.04,
        })
        .moveTo(a.sx, a.sy)
        .lineTo(b.sx, b.sy)
        .stroke({
          width: 1.1 + strength * 0.9,
          color: c.signalHi,
          alpha: 0.32 + strength * 0.4,
        })
    }

    // Hover shows the connected neighbourhood: the hovered node's edges glow,
    // everything else stays quiet. It is the fastest way to read what a node
    // points at without opening a detail panel.
    // Selection does the same, a little quieter, so the neighbourhood stays
    // readable while the pointer moves elsewhere.
    for (const [focus, width, alpha] of [
      [this.selectedId, 1.8, 0.55],
      [this.hoveredId, 2.4, 0.75],
    ] as const) {
      if (!focus) continue
      for (const relation of this.edges) {
        const a = this.nodes.get(relation.source)
        const b = this.nodes.get(relation.target)
        if (!a || !b || a.sx < -9000 || b.sx < -9000) continue
        if (a.asset.id !== focus && b.asset.id !== focus) continue
        edge
          .moveTo(a.sx, a.sy)
          .lineTo(b.sx, b.sy)
          .stroke({ width, color: this.colors.signalHi, alpha })
      }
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
  }

  private localPoint(event: PointerEvent | WheelEvent | MouseEvent): { x: number; y: number } {
    const rect = this.host.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  private onPointerDown = (event: PointerEvent): void => {
    // Left drag orbits; middle or right drag pans the cloud.
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return
    this.focusMove = null
    this.dragging = true
    this.dragMode = event.button === 0 ? 'orbit' : 'pan'
    this.dragDistance = 0
    this.lastPointer = { x: event.clientX, y: event.clientY }
    this.host.setPointerCapture(event.pointerId)
    this.host.dataset.dragging = 'true'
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
        this.targetYaw += dx * 0.0045
        this.targetPitch = clamp(this.targetPitch + dy * 0.003, -0.7, 0.7)
        this.targetCamX = this.camX
        this.targetCamY = this.camY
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
    this.host.style.cursor = id ? 'pointer' : 'grab'
  }

  private onPointerUp = (event: PointerEvent): void => {
    if (!this.dragging) return
    this.dragging = false
    this.host.dataset.dragging = 'false'
    if (this.host.hasPointerCapture(event.pointerId)) {
      this.host.releasePointerCapture(event.pointerId)
    }
    // Pan drags should not collapse nodes: only orbit gestures select.
    if (this.dragMode === 'orbit' && this.dragDistance <= 4) {
      const point = this.localPoint(event)
      const node = this.hitTest(point.x, point.y)
      this.callbacks.onSelect(node?.asset.id ?? null)
    }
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
  }

  private onWheel = (event: WheelEvent): void => {
    event.preventDefault()
    this.focusMove = null
    // Shift-drag on the wheel changes pitch; plain wheel still zooms.
    if (event.shiftKey) {
      this.targetPitch = clamp(this.targetPitch - event.deltaY * 0.0022, -0.7, 0.7)
      return
    }
    this.targetZoom = clamp(
      this.targetZoom * Math.exp(-event.deltaY * 0.0013),
      0.4,
      5,
    )
  }

  private onDoubleClick = (event: MouseEvent): void => {
    const point = this.localPoint(event)
    const node = this.hitTest(point.x, point.y)
    if (!node) return
    // Double-click is the deliberate "look closer": the same eased move with
    // more zoom.
    this.focusOn(node.x, node.y, clamp(Math.max(this.zoom * 1.6, 2), this.zoom, 2.8))
  }

  private onContextMenu = (event: MouseEvent): void => {
    event.preventDefault()
  }
}
