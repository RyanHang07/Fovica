import { useSyncExternalStore } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { isTauri, resetSidecarBase, setSidecarEndpoint, sidecarToken } from './platform'

export type SidecarStatus = 'starting' | 'ready' | 'failed' | 'stopped' | 'external'

/** Mirrors `SidecarInfo` in `app/src-tauri/src/lib.rs`. */
export interface SidecarInfo {
  status: SidecarStatus
  base: string
  token: string
  port: number | null
  db: string
  library: string
  error: string | null
  pid: number | null
}

function starting(overrides: Partial<SidecarInfo> = {}): SidecarInfo {
  return {
    status: 'starting',
    base: '',
    token: '',
    port: null,
    db: '',
    library: '',
    error: null,
    pid: null,
    ...overrides,
  }
}

let current: SidecarInfo = starting()
const subscribers = new Set<() => void>()

function publish(next: SidecarInfo): void {
  current = next
  if (next.base) setSidecarEndpoint(next.base, next.token)
  else resetSidecarBase()
  subscribers.forEach((notify) => notify())
}

export function getSidecarInfo(): SidecarInfo {
  return current
}

export function subscribeSidecar(notify: () => void): () => void {
  subscribers.add(notify)
  return () => subscribers.delete(notify)
}

export function useSidecarInfo(): SidecarInfo {
  return useSyncExternalStore(subscribeSidecar, getSidecarInfo, getSidecarInfo)
}

let started = false

/**
 * Reads the endpoint Tauri picked and keeps it in sync with restart/failure
 * events. Rendering does not wait for this: the map shows the fixture until a
 * ready event invalidates the queries.
 */
export async function initSidecar(onReady?: (info: SidecarInfo) => void): Promise<void> {
  if (started) return
  started = true

  if (!isTauri()) {
    publish(starting({ status: 'external', base: 'http://127.0.0.1:8765', token: sidecarToken() }))
    return
  }

  await listen<SidecarInfo>('sidecar://status', (event) => {
    publish(event.payload)
    if (event.payload.status === 'ready') onReady?.(event.payload)
  })

  try {
    const info = await invoke<SidecarInfo>('sidecar_info')
    publish(info)
    if (info.status === 'ready') onReady?.(info)
  } catch (error) {
    publish(starting({ status: 'failed', error: String(error) }))
  }
}

/** The installed app's own MCP command, or null where `fovica-mcp` is used. */
export async function mcpCommand(): Promise<string | null> {
  return isTauri() ? invoke<string | null>('mcp_command').catch(() => null) : null
}

export async function restartSidecar(): Promise<void> {
  if (!isTauri()) return
  publish({ ...current, status: 'starting', error: null, port: null, base: '' })
  try {
    await invoke('sidecar_restart')
  } catch (error) {
    publish({ ...current, status: 'failed', error: String(error) })
  }
}
