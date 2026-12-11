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
  if (!res.ok) throw new Error(`api ${path} failed: ${res.status}`)
  return (await res.json()) as T
}
