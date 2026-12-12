import { type PersistentBackend } from 'client-common/hooks/use-persistent-state'
import { safeLocalStorage } from 'web/lib/util/local'

// Values set through usePersistentLocalState reach localStorage a moment
// later, in one batch: a burst of sets costs one JSON.stringify and one
// setItem per key. Reads see a value as soon as it's set. Hiding or leaving
// the page writes everything at once, so a crash loses at most the last
// quarter second.
const WRITE_DELAY_MS = 250

const unwritten: Record<string, { value: unknown }> = {}
const isUnwritten = (key: string) =>
  Object.prototype.hasOwnProperty.call(unwritten, key)
let writeTimer: ReturnType<typeof setTimeout> | undefined
let listening = false

/** Writes every value set but not yet in localStorage. */
export function flushPersistentLocalState() {
  if (writeTimer !== undefined) {
    clearTimeout(writeTimer)
    writeTimer = undefined
  }
  for (const key of Object.keys(unwritten)) {
    const { value } = unwritten[key]
    delete unwritten[key]
    writeToStorage(key, value)
  }
}

function writeToStorage(key: string, value: unknown) {
  try {
    if (value === undefined) safeLocalStorage?.removeItem(key)
    else safeLocalStorage?.setItem(key, JSON.stringify(value))
  } catch (e) {
    console.warn(`Couldn't save ${key} to local storage`, e)
  }
}

// Hidden is the last moment a page is sure to get: a page closed from the
// app switcher never sees pagehide.
function listenForLeaving() {
  if (listening || typeof window === 'undefined') return
  listening = true
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPersistentLocalState()
  })
  window.addEventListener('pagehide', flushPersistentLocalState)
}

export const persistentLocalBackend: PersistentBackend = {
  read: (key) => {
    if (isUnwritten(key)) {
      const { value } = unwritten[key]
      return value === undefined ? undefined : { value }
    }
    const json = safeLocalStorage?.getItem(key)
    if (json == null) return undefined
    try {
      return { value: JSON.parse(json) }
    } catch {
      return undefined
    }
  },
  write: (key, value) => {
    unwritten[key] = { value }
    listenForLeaving()
    if (writeTimer === undefined)
      writeTimer = setTimeout(flushPersistentLocalState, WRITE_DELAY_MS)
  },
}

export const immediateLocalBackend: PersistentBackend = {
  read: persistentLocalBackend.read,
  write: (key, value) => {
    delete unwritten[key]
    writeToStorage(key, value)
  },
}

/** What's stored under `key`, including a value not written yet, or null. */
export const getPersistentLocalState = <T = any>(key: string) =>
  (persistentLocalBackend.read(key)?.value ?? null) as T | null

export const setPersistentLocalState = <T>(key: string, value: T) =>
  persistentLocalBackend.write(key, value)

/**
 * Removes `key` now, and any value for it still to be written. Removing it
 * from localStorage directly would let that value come back.
 */
export const removePersistentLocalState = (key: string) => {
  delete unwritten[key]
  safeLocalStorage?.removeItem(key)
}

/** Clears localStorage, dropping every value still to be written. */
export const clearPersistentLocalState = () => {
  for (const key of Object.keys(unwritten)) delete unwritten[key]
  if (writeTimer !== undefined) {
    clearTimeout(writeTimer)
    writeTimer = undefined
  }
  try {
    window.localStorage.clear()
  } catch {
    // Storage blocked: nothing stored to clear.
  }
}
