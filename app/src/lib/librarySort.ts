export type LibrarySort = 'recent' | 'relevant' | 'shuffled'

const STORAGE_KEY = 'fovica.library-sort.v1'
const SORTS: readonly string[] = ['recent', 'relevant', 'shuffled']

/** The order last picked on the Library page; newest first until then. */
export function readLibrarySort(): LibrarySort {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored && SORTS.includes(stored)) return stored as LibrarySort
  } catch {
    // Storage can be blocked; the default order still works.
  }
  return 'recent'
}

export function storeLibrarySort(sort: LibrarySort): void {
  try {
    localStorage.setItem(STORAGE_KEY, sort)
  } catch {
    // The choice then lasts until the app closes.
  }
}
