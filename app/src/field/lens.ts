import { nearbyPairs } from './nearby'

/** The query lens runs off the paint path: 85 fixed ticks produce target
    positions, then the renderer tweens to them. Positions themselves never
    change while a frame is being painted. */

export interface LensNode {
  id: string
  x: number
  y: number
  z: number
  /** The cluster a node belongs to. Unmatched nodes move with their cluster. */
  group?: string
}

export interface LensTarget {
  id: string
  x: number
  y: number
  z: number
  /** Milliseconds before this node starts moving. Always 0: nodes start
      together, because staggered starts break common motion. */
  delay: number
}

const TICKS = 85
const FRICTION = 0.45
const MAX_STEP = 12
const MIN_GAP = 34
const MATCHED_PULL = 0.006
const UNMATCHED_DRIFT = 120
const MATCHED_DRIFT = 170

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

/**
 * Targets for a query. Matched references gather toward their centroid. Every
 * other cluster either stays exactly where it is or, if it sits where the
 * gathered matches will be, steps aside as one rigid piece along one vector.
 * A viewer can follow a few clusters moving as units, not a hundred dots each
 * drifting its own way.
 *
 * With no matches this is an exact copy of the home positions, which is what
 * makes clearing a query restore the field exactly.
 */
export function computeLensTargets(
  nodes: LensNode[],
  matchedIds: Set<string>,
): Map<string, LensTarget> {
  const targets = new Map<string, LensTarget>()
  if (!nodes.length) return targets

  const matched = nodes.filter((node) => matchedIds.has(node.id))
  if (!matched.length) {
    for (const node of nodes) {
      targets.set(node.id, { id: node.id, x: node.x, y: node.y, z: node.z, delay: 0 })
    }
    return targets
  }

  const centroid = matched.reduce(
    (centre, node) => ({
      x: centre.x + node.x / matched.length,
      y: centre.y + node.y / matched.length,
    }),
    { x: 0, y: 0 },
  )

  // Gather the matches, keeping them apart so the group never collapses.
  const points = matched.map((node) => ({ x: node.x, y: node.y }))
  const velocities = matched.map(() => ({ x: 0, y: 0 }))
  const xs = new Float64Array(points.length)
  const ys = new Float64Array(points.length)
  for (let tick = 0; tick < TICKS; tick += 1) {
    for (let index = 0; index < points.length; index += 1) {
      const point = points[index]
      const velocity = velocities[index]
      velocity.x = (velocity.x + (centroid.x - point.x) * MATCHED_PULL) * FRICTION
      velocity.y = (velocity.y + (centroid.y - point.y) * MATCHED_PULL) * FRICTION
      const speed = Math.hypot(velocity.x, velocity.y)
      if (speed > MAX_STEP) {
        velocity.x *= MAX_STEP / speed
        velocity.y *= MAX_STEP / speed
      }
      point.x += velocity.x
      point.y += velocity.y
      xs[index] = point.x
      ys[index] = point.y
    }
    const { start, list } = nearbyPairs(xs, ys, null, MIN_GAP * 2)
    for (let index = 0; index < points.length; index += 1) {
      for (let slot = start[index]; slot < start[index + 1]; slot += 1) {
        const other = list[slot]
        const a = points[index]
        const b = points[other]
        let dx = b.x - a.x
        let dy = b.y - a.y
        let distance = Math.hypot(dx, dy)
        if (distance >= MIN_GAP) continue
        if (distance < 0.001) {
          const angle = (index * 31 + other * 17) * 0.61803398875
          dx = Math.cos(angle)
          dy = Math.sin(angle)
          distance = 1
        }
        const push = (MIN_GAP - distance) * 0.5
        a.x -= (dx / distance) * push
        a.y -= (dy / distance) * push
        b.x += (dx / distance) * push
        b.y += (dy / distance) * push
      }
    }
    for (let index = 0; index < points.length; index += 1) {
      const home = matched[index]
      const point = points[index]
      const drift = Math.hypot(point.x - home.x, point.y - home.y)
      if (drift <= MATCHED_DRIFT) continue
      const k = MATCHED_DRIFT / drift
      point.x = home.x + (point.x - home.x) * k
      point.y = home.y + (point.y - home.y) * k
    }
  }

  const gathered: { x: number; y: number }[] = []
  matched.forEach((node, index) => {
    const point = points[index]
    targets.set(node.id, { id: node.id, x: point.x, y: point.y, z: node.z, delay: 0 })
    gathered.push(point)
  })

  // How close an unmatched node may sit to any gathered match. A cluster only
  // steps aside when one of its nodes would actually crowd the gathered set.
  const claim = MIN_GAP * 1.25
  const claimSq = claim * claim
  const crowds = (x: number, y: number): boolean => {
    for (const point of gathered) {
      const dx = x - point.x
      const dy = y - point.y
      if (dx * dx + dy * dy < claimSq) return true
    }
    return false
  }

  // Unmatched nodes move by cluster: one shared vector, or not at all.
  const groups = new Map<string, LensNode[]>()
  for (const node of nodes) {
    if (matchedIds.has(node.id)) continue
    const key = node.group ?? node.id
    const group = groups.get(key)
    if (group) group.push(node)
    else groups.set(key, [node])
  }
  let groupIndex = 0
  for (const group of groups.values()) {
    groupIndex += 1
    let shiftX = 0
    let shiftY = 0
    if (group.some((node) => crowds(node.x, node.y))) {
      const centre = group.reduce(
        (sum, node) => ({ x: sum.x + node.x / group.length, y: sum.y + node.y / group.length }),
        { x: 0, y: 0 },
      )
      let dx = centre.x - centroid.x
      let dy = centre.y - centroid.y
      let length = Math.hypot(dx, dy)
      if (length < 1) {
        const angle = groupIndex * 2.399963
        dx = Math.cos(angle)
        dy = Math.sin(angle)
        length = 1
      }
      dx /= length
      dy /= length
      // The smallest step along (dx, dy), in coarse increments, that leaves
      // no node of this cluster crowding the gathered matches.
      let step = 0
      while (step < UNMATCHED_DRIFT) {
        step += 6
        const sx = dx * step
        const sy = dy * step
        if (!group.some((node) => crowds(node.x + sx, node.y + sy))) break
      }
      step = clamp(step, 0, UNMATCHED_DRIFT)
      shiftX = dx * step
      shiftY = dy * step
    }
    for (const node of group) {
      targets.set(node.id, { id: node.id, x: node.x + shiftX, y: node.y + shiftY, z: node.z, delay: 0 })
    }
  }
  return targets
}
