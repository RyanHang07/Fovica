import { useSyncExternalStore } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { isTauri } from './platform'

/** Mirrors `UpdateState` in `app/src-tauri/src/updates.rs`. */
export interface UpdateState {
  version: string
  folder: string | null
  /** A newer version in the folder. */
  available: string | null
  missing: boolean
}

interface Updates {
  /** Null in the browser, and until the first answer. */
  state: UpdateState | null
  installing: boolean
  error: string | null
  /** The version set aside until the next launch. */
  later: string | null
}

const CHECK_EVERY_MS = 30 * 60 * 1000

let current: Updates = { state: null, installing: false, error: null, later: null }
const subscribers = new Set<() => void>()

function set(change: Partial<Updates>): void {
  current = { ...current, ...change }
  subscribers.forEach((notify) => notify())
}

async function read(command: 'update_state' | 'choose_update_folder'): Promise<void> {
  if (!isTauri()) return
  try {
    set({ state: await invoke<UpdateState>(command), error: null })
  } catch (error) {
    set({ error: String(error) })
  }
}

export const checkForUpdate = () => read('update_state')
export const chooseUpdateFolder = () => read('choose_update_folder')
export const setUpdateAside = () => set({ later: current.state?.available ?? null })

/** On success the app closes, updates and opens again. */
export async function installUpdate(): Promise<void> {
  if (current.installing) return
  set({ installing: true, error: null })
  try {
    await invoke('install_update')
  } catch (error) {
    set({ installing: false, error: String(error) })
  }
}

let started = false

/** Look at launch, when the window comes back, and every half hour. */
export function watchForUpdates(): void {
  if (started || !isTauri()) return
  started = true
  void checkForUpdate()
  window.addEventListener('focus', () => void checkForUpdate())
  window.setInterval(() => void checkForUpdate(), CHECK_EVERY_MS)
}

export function useUpdates(): Updates {
  return useSyncExternalStore(
    (notify) => {
      subscribers.add(notify)
      return () => subscribers.delete(notify)
    },
    () => current,
  )
}
