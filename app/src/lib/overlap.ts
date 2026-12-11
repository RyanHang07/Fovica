// VPSC-style overlap removal for the polar layout.
// Proximity-preserving: pushes overlapping nodes apart by minimal displacement
// while keeping them within their region's angular sector.

interface NodeBounds { id: string; x: number; y: number; w: number; h: number; region: string }

/**
 * Remove overlaps from a set of positioned nodes.
 * @param positions  Array of {id, x, y, w, h, region}
 * @param sectorCenter  Map from region id to its angular center (radians)
 * @param sectorHalf  Half-width of each region sector (radians)
 * @param maxIterations  Maximum VPSC iterations
 * @param boundaryTolerance  Pixels of tolerance before clamping to sector boundary
 */
export function removeOverlaps(
  positions: NodeBounds[],
  sectorCenter: Map<string, number>,
  sectorHalf: number,
  maxIterations = 50,
  boundaryTolerance = 5,
): Map<string, { x: number; y: number }> {
  const result = new Map<string, { x: number; y: number }>()
  const pts = positions.map((p) => ({ ...p }))

  for (let iter = 0; iter < maxIterations; iter++) {
    let moved = false

    // X-axis pass
    pts.sort((a, b) => a.x - b.x)
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]
      const b = pts[i + 1]
      const overlap = (a.x + a.w / 2) - (b.x - b.w / 2) + 2 // 2px margin
      if (overlap > 0) {
        a.x -= overlap / 2
        b.x += overlap / 2
        moved = true
      }
    }

    // Y-axis pass
    pts.sort((a, b) => a.y - b.y)
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]
      const b = pts[i + 1]
      const overlap = (a.y + a.h / 2) - (b.y - b.h / 2) + 2
      if (overlap > 0) {
        a.y -= overlap / 2
        b.y += overlap / 2
        moved = true
      }
    }

    if (!moved) break
  }

  // Clamp to region sector boundaries
  for (const p of pts) {
    const sc = sectorCenter.get(p.region)
    if (sc === undefined) continue
    const angle = Math.atan2(p.y, p.x)
    const radius = Math.hypot(p.x, p.y)
    // Check if outside sector (with tolerance)
    let delta = angle - sc
    // Normalize to [-pi, pi]
    while (delta > Math.PI) delta -= 2 * Math.PI
    while (delta < -Math.PI) delta += 2 * Math.PI

    const limit = sectorHalf - boundaryTolerance / radius
    if (Math.abs(delta) > limit) {
      // Clamp angle
      const clampedDelta = Math.sign(delta) * limit
      const newAngle = sc + clampedDelta
      p.x = Math.cos(newAngle) * radius
      p.y = Math.sin(newAngle) * radius
    }
  }

  for (const p of pts) {
    result.set(p.id, { x: p.x, y: p.y })
  }
  return result
}