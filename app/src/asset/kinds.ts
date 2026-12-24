import type { Asset } from '../types'

export const KIND_LABEL: Record<Asset['kind'], string> = {
  image: 'Image',
  font: 'Font',
  pdf: 'PDF',
  web: 'Web',
  font_specimen: 'Font',
  pdf_page: 'PDF page',
  website_screenshot: 'Website',
}
