import { useEffect, useState } from 'react'
import { useEvent } from 'client-common/hooks/use-event'

/**
 * `asyncFn(prop)`'s result, or null until it resolves.
 *
 * `prop` must be JSON-serializable: it is compared by its JSON, not its
 * identity, so a caller passing a fresh array or object on every render does
 * not run `asyncFn` again (and loop, when it resolves at once). A falsy `prop`
 * runs nothing. A result shows only for the `prop` it was fetched for, and
 * one that arrives after `prop` changed is dropped.
 */
export function useAsyncData<T, R>(
  prop: T | undefined,
  asyncFn: (prop: T) => Promise<R>
) {
  const key = prop ? JSON.stringify(prop) : undefined
  const [result, setResult] = useState<{ key: string; data: R }>()
  // The latest asyncFn, kept out of the effect's dependencies.
  const run = useEvent(asyncFn)

  useEffect(() => {
    if (!prop || key === undefined) return
    let cancelled = false
    run(prop)
      .then((data) => {
        if (!cancelled) setResult({ key, data })
      })
      .catch(console.error)
    return () => {
      cancelled = true
    }
  }, [key])

  return result && result.key === key ? result.data : null
}
