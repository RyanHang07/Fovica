/** The query lens runs off the paint path: 85 fixed ticks produce target
    positions, then the renderer tweens to them. Positions themselves never
    change while a frame is being painted. */

export interface LensNode {
  id: string
  x: number
  y: number
  z: number
}

export interface LensTarget {
  id: string
  x: number
  y: number
  z: number
  /** Milliseconds before this node starts moving. Far nodes start late. */
  delay: number
}

const TICKS = 85
const FRICTION = 0.45
const MAX_STEP = 12
const MIN_GAP = 34
const MATCHED_PULL = 0.006
const UNMATCHED_PUSH = 0.18
const UNMATCHED_DRIFT = 120
const MATCHED_DRIFT = 170

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

/** Returns a target for every input node. With no matches this is an exact
    copy of the home positions, which is what makes clearing a query restore
    the field exactly. */
export function computeLensTargets(
  nodes: LensNode[],
  matchedIds: Set<string>,
): Map<string, LensTarget> {
  const targets = new Map<string, LensTarget>()
  if (!nodes.length) return targets

  const matched = nodes.filter((node) => matchedIds.has(node.id))
  if (!matched.length) {
    for (const node of nodes) {
      targets.set(node.id, { ...node, delay: 0 })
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

  const positions = nodes.map((node) => ({ ...node }))
  const velocities = nodes.map(() => ({ x: 0, y: 0 }))

  for (let tick = 0; tick < TICKS; tick += 1) {
    for (let index = 0; index < positions.length; index += 1) {
      const point = positions[index]
      const velocity = velocities[index]
      let ax = 0
      let ay = 0

      if (matchedIds.has(point.id)) {
        ax = (centroid.x - point.x) * MATCHED_PULL
        ay = (centroid.y - point.y) * MATCHED_PULL
      } else {
        let dx = point.x - centroid.x
        let dy = point.y - centroid.y
        let distance = Math.hypot(dx, dy)
        if (distance < 0.001) {
          const angle = index * 2.399963
          dx = Math.cos(angle)
          dy = Math.sin(angle)
          distance = 1
        }
        ax = (dx / distance) * UNMATCHED_PUSH
        ay = (dy / distance) * UNMATCHED_PUSH
      }

      velocity.x = (velocity.x + ax) * FRICTION
      velocity.y = (velocity.y + ay) * FRICTION
      const speed = Math.hypot(velocity.x, velocity.y)
      if (speed > MAX_STEP) {
        const k = MAX_STEP / speed
        velocity.x *= k
        velocity.y *= k
      }
      point.x += velocity.x
      point.y += velocity.y
    }

    // Keep the gathering wave from collapsing into one mark. This is a light
    // positional push, not a second integrator.
    for (let index = 0; index < positions.length; index += 1) {
      for (let other = index + 1; other < positions.length; other += 1) {
        const a = positions[index]
        const b = positions[other]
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
        const nx = (dx / distance) * push
        const ny = (dy / distance) * push
        a.x -= nx
        a.y -= ny
        b.x += nx
        b.y += ny
      }
    }

    // Unmatched references drift at most 120 world units. Matched ones get a
    // little more room so a looser cluster can still gather.
    for (let index = 0; index < positions.length; index += 1) {
      const point = positions[index]
      const home = nodes[index]
      const dx = point.x - home.x
      const dy = point.y - home.y
      const drift = Math.hypot(dx, dy)
      const limit = matchedIds.has(point.id) ? MATCHED_DRIFT : UNMATCHED_DRIFT
      if (drift <= limit) continue
      const k = limit / drift
      point.x = home.x + dx * k
      point.y = home.y + dy * k
    }
  }

  const maxDistance = Math.max(
    1,
    ...nodes.map((node) => Math.hypot(node.x - centroid.x, node.y - centroid.y)),
  )
  for (const point of positions) {
    const distance = Math.hypot(point.x - centroid.x, point.y - centroid.y)
    targets.set(point.id, {
      id: point.id,
      x: point.x,
      y: point.y,
      z: point.z,
      delay: matchedIds.has(point.id) ? 0 : clamp((distance / maxDistance) * 260, 0, 260),
    })
  }
  return targets
}
