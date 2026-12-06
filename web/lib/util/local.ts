export interface Store {
  getItem: (key: string) => string | null
  setItem: (key: string, val: string) => void
  removeItem: (key: string) => void
}

function getStorageProxy(store: Storage): Store | undefined {
  try {
    store.setItem('test', '')
    store.getItem('test')
    store.removeItem('test')
  } catch (e) {
    console.warn(e)
    return undefined
  }
  return {
    getItem: (key: string) => store.getItem(key) ?? null,
    setItem: (key: string, value: string) => {
      try {
        store.setItem(key, value)
      } catch {
        store.clear()
        // try again
        store.setItem(key, value)
      }
    },
    removeItem: (key: string) => store.removeItem(key),
  }
}

export let safeLocalStorage: Store | undefined
export let safeSessionStorage: Store | undefined

// Server runtimes may define these globals without a usable store (Node 25+
// exposes an undefined localStorage unless --localstorage-file is set).
if (typeof window !== 'undefined') {
  try {
    safeLocalStorage = getStorageProxy(window.localStorage)
  } catch {}

  try {
    safeSessionStorage = getStorageProxy(window.sessionStorage)
  } catch {}
}

export function newInMemoryStore(): Store {
  const store: Record<string, string> = {}
  return {
    getItem: (key: string) => store[key],
    setItem: (key: string, value: string) => {
      store[key] = value
    },
    removeItem: (key: string) => {
      delete store[key]
    },
  }
}
