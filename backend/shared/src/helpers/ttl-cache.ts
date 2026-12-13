// Caches each key's result for ttlMs. Failures are not cached. The cache is
// per isolate, so each isolate computes a key at most once per TTL, apart
// from callers that miss at the same moment: each computes it. They aren't
// handed one shared computation, because that would be I/O started by one
// request and awaited by another, which the Workers runtime cancels with the
// first request.
export const createTtlCache = <T>(props: {
  ttlMs: number
  maxEntries: number
}) => {
  const { ttlMs, maxEntries } = props
  const cached = new Map<string, { value: T; cachedAt: number }>()
  // Keep the newest publication while an older miss is still in flight, even
  // if the cached value has already expired or been evicted.
  const activity = new Map<string, { pending: number; latestWrite: number }>()
  let nextStart = 0

  // Map iteration follows insertion order and every write re-inserts its key,
  // so the front of the map holds the oldest entries.
  const trim = () => {
    const now = Date.now()
    for (const [key, { cachedAt }] of cached) {
      if (now - cachedAt <= ttlMs && cached.size <= maxEntries) return
      cached.delete(key)
    }
  }

  const get = async (
    key: string,
    compute: () => Promise<T>,
    signal?: AbortSignal
  ) => {
    signal?.throwIfAborted()
    const hit = cached.get(key)
    if (hit && Date.now() - hit.cachedAt <= ttlMs) return hit.value

    const start = ++nextStart
    const current = activity.get(key) ?? { pending: 0, latestWrite: 0 }
    activity.set(key, current)
    current.pending++
    let pending = true
    const finish = () => {
      if (!pending) return
      pending = false
      signal?.removeEventListener('abort', finish)
      current.pending--
      if (current.pending === 0) activity.delete(key)
    }
    signal?.addEventListener('abort', finish, { once: true })
    try {
      const value = await compute()
      signal?.throwIfAborted()
      if (start > current.latestWrite) {
        current.latestWrite = start
        cached.delete(key)
        cached.set(key, { value, cachedAt: Date.now() })
        trim()
      }
      return value
    } finally {
      finish()
    }
  }

  return { get }
}
