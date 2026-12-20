/**
 * Keeps what `load` returned for `ms`, per isolate, under one key at a time.
 * Only a settled value is kept: a request never waits on a read another
 * request started. Workers ties a read to the request that made it and can
 * cancel it when that request ends, which would leave anyone else waiting
 * on it forever. Until a value lands, each miss reads for itself. A failed
 * read keeps nothing, so the next request tries again. A read begun before
 * `forget` still answers its own request, but isn't kept.
 */
export function settledMemo<A, T>(
  ms: number,
  load: (arg: A, key: string) => Promise<T>,
  now: () => number = Date.now
) {
  let held: { key: string; at: number; value: T } | undefined
  // Bumped by forget, so a read begun before it isn't kept.
  let generation = 0
  const get = async (arg: A, key: string): Promise<T> => {
    if (held && held.key === key && now() - held.at < ms) return held.value
    const begun = generation
    const value = await load(arg, key)
    if (begun === generation) held = { key, at: now(), value }
    return value
  }
  const forget = () => {
    generation++
    held = undefined
  }
  return { get, forget }
}
