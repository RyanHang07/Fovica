import type { Asset, ReviewItem } from '../types'

/** Tags still open for each reference, surest first. Checking a reference
    settles the ones made before it, as the sidecar does; this keeps the screen
    right until the queue comes back. */
export function openClaims(items: ReviewItem[], assets: Asset[]): Map<string, ReviewItem[]> {
  const checkedAt = new Map(assets.map((asset) => [asset.id, asset.checkedAt]))
  const claims = new Map<string, ReviewItem[]>()
  for (const item of items) {
    if (!item.facet || !checkedAt.has(item.assetId)) continue
    const checked = checkedAt.get(item.assetId)
    if (checked && (item.createdAt ?? '') <= checked) continue
    const list = claims.get(item.assetId)
    if (list) list.push(item)
    else claims.set(item.assetId, [item])
  }
  for (const list of claims.values()) list.sort((a, b) => b.confidence - a.confidence)
  return claims
}
