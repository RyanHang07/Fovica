import { sidecarBase, sidecarToken } from './platform'

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const base = sidecarBase()
  if (!base) throw new Error('sidecar not ready')
  const token = sidecarToken()
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers['Authorization'] = `Bearer ${token}`
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { ...headers, ...(init?.headers as Record<string, string>) },
  })
  if (!res.ok) {
    const detail = await res.json().then((body) => body?.detail).catch(() => null)
    throw new Error(
      typeof detail === 'string' ? detail : `The local service refused the request (${res.status}).`,
    )
  }
  return (await res.json()) as T
}
