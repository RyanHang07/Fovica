const STORAGE_KEY = 'fovica.cluster-names.v1'

export function loadClusterNames(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    return JSON.parse(raw) as Record<string, string>
  } catch {
    return {}
  }
}

export function saveClusterName(id: string, name: string): void {
  const current = loadClusterNames()
  if (name.trim()) {
    current[id] = name.trim()
  } else {
    delete current[id]
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current))
  } catch {
    // ignore
  }
}

export function clusterName(id: string, fallback: string): string {
  const names = loadClusterNames()
  return names[id] ?? fallback
}

/** Answers know a group by its own name, so a query for a renamed one asks
    for that instead. */
export function originalClusterQuery(
  query: string,
  groups: Array<{ region: string; regionName: string }>,
): string {
  const text = query.trim().toLowerCase()
  if (!text) return query
  const id = Object.entries(loadClusterNames()).find(([, name]) => name.toLowerCase() === text)?.[0]
  return groups.find((group) => group.region === id)?.regionName ?? query
}
