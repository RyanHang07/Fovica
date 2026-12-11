import { MOCK_ASSETS, MOCK_CAPTURES, MOCK_EDGES, MOCK_LAYOUT, MOCK_REVIEW_ITEMS } from './mock'
import type { Asset, CaptureItem, Edge, LayoutRow, ReviewItem } from '../types'

export function loadFallback(): {
  assets: Asset[]
  layout: LayoutRow[]
  edges: Edge[]
  reviewItems: ReviewItem[]
  captures: CaptureItem[]
} {
  return {
    assets: MOCK_ASSETS,
    layout: MOCK_LAYOUT,
    edges: MOCK_EDGES,
    reviewItems: MOCK_REVIEW_ITEMS,
    captures: MOCK_CAPTURES,
  }
}