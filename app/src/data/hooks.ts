import { useQuery } from '@tanstack/react-query'
import { fetchAnalysis, fetchAssets, fetchEdges, fetchLayout } from './client'

export function useAssets() {
  return useQuery({ queryKey: ['assets'], queryFn: fetchAssets, staleTime: 5_000 })
}

export function useLayout() {
  return useQuery({ queryKey: ['layout'], queryFn: fetchLayout, staleTime: 5_000 })
}

/** The recorded agent run behind one asset. Off for fixture data. */
export function useAssetAnalysis(assetId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['analysis', assetId],
    queryFn: () => fetchAnalysis(assetId as string),
    enabled: enabled && Boolean(assetId),
    staleTime: 5_000,
    retry: false,
  })
}

export function useEdges() {
  return useQuery({ queryKey: ['edges'], queryFn: fetchEdges, staleTime: 5_000 })
}
