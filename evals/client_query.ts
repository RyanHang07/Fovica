/**
 * Run the app's own query engine against DB-exported assets so the eval can
 * compare it with the sidecar route. Invoked by evals/run.py through tsx.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { buildClusterResult } from '../app/src/lib/query'
import type { Asset, RegionDef } from '../app/src/types'

const [assetsPath, queriesPath, outPath, regionsPath] = process.argv.slice(2)
if (!assetsPath || !queriesPath || !outPath) {
  throw new Error('usage: tsx client_query.ts <assets.json> <queries.json> <out.json> [regions.json]')
}

const assets = JSON.parse(readFileSync(assetsPath, 'utf8')) as Asset[]
const queries = JSON.parse(readFileSync(queriesPath, 'utf8')) as string[]

// Prefer the sidecar's persisted region list so both sides rank the same way.
const regions: RegionDef[] = regionsPath
  ? (JSON.parse(readFileSync(regionsPath, 'utf8')) as RegionDef[])
  : Array.from(
      new Map(
        assets.map((asset) => [
          asset.region,
          {
            id: asset.region,
            name: asset.regionName,
            count: assets.filter((other) => other.region === asset.region).length,
          },
        ]),
      ).values(),
    )

const canonical = (result: ReturnType<typeof buildClusterResult>) => ({
  grade: result.grade,
  memberIds: [...result.memberIds].sort(),
  evidenceIds: result.evidence.map((item) => item.assetId),
  nearMissIds: result.nearMisses.map((item) => item.assetId),
  winnerRegion: result.winnerRegion ?? null,
  stats: {
    references: result.stats.references ?? 0,
    origins: result.stats.origins ?? 0,
    partial: result.stats.partial ?? 0,
    nearest: result.stats.nearest ?? 0,
  },
})

const results = queries.map((query) => canonical(buildClusterResult(query, assets, regions)))
writeFileSync(outPath, JSON.stringify(results, null, 2))
