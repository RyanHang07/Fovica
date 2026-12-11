import { useQuery } from '@tanstack/react-query'
import { fetchAssets, fetchEdges, fetchLayout } from './client'

export function useAssets() {
  return useQuery({ queryKey: ['assets'], queryFn: fetchAssets, staleTime: 5_000 })
}

export function useLayout() {
  return useQuery({ queryKey: ['layout'], queryFn: fetchLayout, staleTime: 5_000 })
}

export function useEdges() {
  return useQuery({ queryKey: ['edges'], queryFn: fetchEdges, staleTime: 5_000 })
}
