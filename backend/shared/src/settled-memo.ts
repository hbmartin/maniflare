/**
 * Keeps what `load` returned for `ms`, per isolate, under one key at a time.
 * Only a settled value is kept: a request never waits on a read another
 * request started. Workers ties a read to the request that made it and can
 * cancel it when that request ends, which would leave anyone else waiting
 * on it forever. Until a value lands, each miss reads for itself. A failed
 * read keeps nothing, so the next request tries again. Reads finish in any
 * order: one kept is replaced only by a read begun after it, so a slow
 * older read (last week's, at the turn of the week) can't replace a newer
 * one or restart its time. A read begun before `forget` still answers its
 * own request, but isn't kept.
 */
export function settledMemo<A, T>(
  ms: number,
  load: (arg: A, key: string) => Promise<T>,
  now: () => number = Date.now
) {
  // `read`: which read brought it, counted as they begin.
  let held: { key: string; at: number; value: T; read: number } | undefined
  let begun = 0
  // Reads begun up to here, before the last forget, aren't kept.
  let forgotten = 0
  const get = async (arg: A, key: string): Promise<T> => {
    if (held && held.key === key && now() - held.at < ms) return held.value
    const read = ++begun
    const value = await load(arg, key)
    if (read > forgotten && (!held || read > held.read)) held = { key, at: now(), value, read }
    return value
  }
  const forget = () => {
    forgotten = begun
    held = undefined
  }
  return { get, forget }
}
