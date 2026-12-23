export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

const TOKEN_KEY = 'fovica.sidecar.token'
/** Browser-only dev: the sidecar started by hand, with this token. */
const BROWSER_BASE = 'http://127.0.0.1:8765'
const DEFAULT_TOKEN = 'dev'

let base = ''
let token = ''

function readStorage(key: string): string {
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

/**
 * Called by the sidecar bootstrap once Tauri reports the chosen loopback port.
 * The base stays empty inside Tauri until then, so a stale port from a previous
 * launch is never used.
 */
export function setSidecarEndpoint(nextBase: string, nextToken: string): void {
  if (nextBase) {
    base = nextBase
  }
  if (nextToken) {
    token = nextToken
  }
}

/** Forget the endpoint while a restart is in flight. */
export function resetSidecarBase(): void {
  base = ''
}

export function sidecarBase(): string {
  if (base) return base
  // Inside Tauri the port is chosen per launch; until the ready event arrives
  // there is no endpoint. The browser-only fallback is the hand-started port.
  return isTauri() ? '' : BROWSER_BASE
}

export function sidecarToken(): string {
  // The desktop token is new each launch and arrives with the ready event.
  if (token || isTauri()) return token
  token = readStorage(TOKEN_KEY) || DEFAULT_TOKEN
  return token
}
