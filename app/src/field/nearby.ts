/**
 * For each node, the later nodes in its own or a touching grid cell, in index
 * order, packed flat: node i's list is `list[start[i]]` up to `list[start[i + 1]]`.
 * With the cell as wide as the packing gap, every pair closer than the gap is
 * listed, so a packing pass checks neighbours instead of all pairs. Pass `zs`
 * as null for a flat (screen-space) pass.
 */
export function nearbyPairs(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  zs: ArrayLike<number> | null,
  cell: number,
): { start: Int32Array; list: Int32Array } {
  const count = xs.length
  const cellKey = (gx: number, gy: number, gz: number) =>
    (Math.imul(gx, 73856093) ^ Math.imul(gy, 19349663) ^ Math.imul(gz, 83492791)) | 0
  const gx = new Int32Array(count)
  const gy = new Int32Array(count)
  const gz = new Int32Array(count)
  const head = new Map<number, number>()
  const next = new Int32Array(count).fill(-1)
  // Insert in reverse so each cell's chain runs in ascending index order.
  for (let index = count - 1; index >= 0; index -= 1) {
    gx[index] = Math.floor(xs[index] / cell)
    gy[index] = Math.floor(ys[index] / cell)
    gz[index] = zs ? Math.floor(zs[index] / cell) : 0
    const key = cellKey(gx[index], gy[index], gz[index])
    const first = head.get(key)
    if (first !== undefined) next[index] = first
    head.set(key, index)
  }
  const reach = zs ? 1 : 0
  const start = new Int32Array(count + 1)
  let list = new Int32Array(count * 8)
  let length = 0
  const keys: number[] = []
  for (let index = 0; index < count; index += 1) {
    start[index] = length
    keys.length = 0
    for (let ox = -1; ox <= 1; ox += 1) {
      for (let oy = -1; oy <= 1; oy += 1) {
        for (let oz = -reach; oz <= reach; oz += 1) {
          const key = cellKey(gx[index] + ox, gy[index] + oy, gz[index] + oz)
          // A hash collision can repeat a cell; visit each chain once.
          if (keys.includes(key)) continue
          keys.push(key)
          for (let other = head.get(key) ?? -1; other !== -1; other = next[other]) {
            if (other <= index) continue
            if (length === list.length) {
              const grown = new Int32Array(list.length * 2)
              grown.set(list)
              list = grown
            }
            list[length] = other
            length += 1
          }
        }
      }
    }
    // Ascending order, so pushes apply in the same order as an all-pairs loop.
    list.subarray(start[index], length).sort()
  }
  start[count] = length
  return { start, list }
}
