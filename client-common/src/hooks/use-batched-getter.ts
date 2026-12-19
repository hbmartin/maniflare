import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { useRequestGeneration } from 'client-common/hooks/use-request-generation'
import { useEffect, useRef, useState } from 'react'
import { useEvent } from 'client-common/hooks/use-event'
import { useSafeLayoutEffect } from 'client-common/hooks/use-safe-layout-effect'
import { Contract } from 'common/contract'
import { Reaction } from 'common/reaction'
import { DisplayUser } from 'common/api/user-types'
import { debounce } from 'lodash'

// What a request does with its batch's answer, or with its failure
type Request = { onLoad: (data: any) => void; onFail: () => void }

// Reads of one query type for one User, sent together, with each key's
// requests. A request is answered by its own batch, never by one sent
// before it.
type Batch = {
  queryType: string
  ids: Set<string>
  userId?: string
  requests: Map<string, Request[]>
}

const pendingRequests: Batch[] = []
// Batches sent and not yet answered
const inFlight = new Set<Batch>()

// A query that depends on the User (contract-metrics) is batched, answered
// and cached per User, so one User's answer is never handed to another's
// hook, as when the cached User gives way to the signed-in one.
const batchKey = (queryType: string, userId: string | undefined, id: string) =>
  `${queryType}-${userId ?? ''}-${id}`

/** Every request still waiting for its batch's answer, by key. */
export const pendingCallbacks = () =>
  [...pendingRequests, ...inFlight].flatMap((batch) =>
    [...batch.requests].map(([key, requests]) => [key, requests.map((r) => r.onLoad)] as const)
  )

type FilterCallback<T> = (data: T[], id: string) => T | undefined

const executeBatchQuery = debounce(async (handlers: QueryHandlers) => {
  const requestsToProcess = pendingRequests.splice(0, pendingRequests.length)

  const batchPromises = requestsToProcess.map(async (batch) => {
    const { queryType, ids, userId, requests } = batch
    if (!ids.size) return
    const waiting = (id: string) => requests.get(batchKey(queryType, userId, id)) ?? []

    inFlight.add(batch)
    try {
      const handler = handlers[queryType as keyof QueryHandlers]
      if (!handler) throw new Error(`No handler found for query type: ${queryType}`)

      const data = await handler({ ids, userId })

      ids.forEach((id) => {
        const filteredData = filtersByQueryType[queryType](data, id)
        for (const request of waiting(id)) request.onLoad(filteredData)
      })
    } catch (error) {
      console.error(`Error fetching batch data for ${queryType}:`, error)
      ids.forEach((id) => {
        for (const request of waiting(id)) request.onFail()
      })
    } finally {
      inFlight.delete(batch)
    }
  })

  await Promise.allSettled(batchPromises)

  // If there are new pending requests, trigger another batch
  if (pendingRequests.length > 0) {
    executeBatchQuery(handlers)
  }
}, 10)

const reactionsFilter = (data: Reaction[], id: string) =>
  data.filter((item) => item.content_id === id)

const filtersByQueryType: Record<string, FilterCallback<any>> = {
  markets: (data: Contract[], id: string) => data.find((item) => item.id === id),
  'comment-reactions': reactionsFilter,
  'contract-reactions': reactionsFilter,
  'contract-metrics': (data: string[], id: string) => data.includes(id),
  user: (data: DisplayUser[], id: string) => data.find((item) => item.id === id),
  users: (data: DisplayUser[], id: string) =>
    id.split(',').map((userId) => data.find((u) => u.id === userId) ?? null),
}

/**
 * What a read does with the live updates heard while it is out: `settle`
 * gives what the read shows, with them, and `end` stops listening.
 */
export type ReadWindow<T> = { settle: (read: T) => T; end: () => void }

export type BatchedGetterOptions<T> = {
  /** Called as each read is asked for. By default a read replaces what the hook holds. */
  startRead?: () => ReadWindow<T>
  /** How many times a failed read is tried again: after 1s, then 2s, 4s… */
  retries?: number
  /**
   * Called when the latest read fails and won't be tried again. A read that a
   * later one replaced doesn't call it: the later read decides.
   */
  onFailed?: () => void
  /**
   * Whether a value read is older than one held. With it, every read out
   * stays eligible, as reads can reach the server in another order than they
   * were asked for: a read applies unless it is older than what the hook
   * holds, or as old and asked for before the read that brought it. A read
   * that finds nothing applies only if it was asked for after every read that
   * found a value, applied or not, and drops the reads asked for before it.
   * The cache that hooks of the same key share keeps the newest. Without it,
   * only the latest read applies.
   */
  isOlder?: (read: T, held: T) => boolean
}

const RETRY_MS = 1000

export type BatchQueryParams = { ids: Set<string>; userId?: string }
export type QueryHandler<T> = (params: BatchQueryParams) => Promise<T>
export type QueryHandlers = {
  [queryType: string]: QueryHandler<Contract[] | Reaction[] | string[] | DisplayUser[]>
}

export const useBatchedGetter = <T>(
  handlers: QueryHandlers,
  queryType:
    | 'markets'
    | 'comment-reactions'
    | 'contract-reactions'
    | 'contract-metrics'
    | 'user'
    | 'users',
  id: string,
  initialValue: T,
  enabled = true,
  userId?: string,
  options?: BatchedGetterOptions<T>
) => {
  const key = batchKey(queryType, userId, id)
  const generation = useRequestGeneration(JSON.stringify([key, enabled]))
  const isOlder = options?.isOlder
  const [state, setState] = usePersistentInMemoryState<T>(initialValue, key, isOlder)
  const [loadedKey, setLoadedKey] = useState<string>()
  // The last read asked for. Without isOlder only it applies: one asked for
  // before it is dropped, whether it lands first or last.
  const latestRead = useRef(0)
  // With isOlder: what the hook holds, kept in step at each commit and as a
  // read applies; which read of this key brought it, and the last asked for
  // of the reads that landed with a value, applied or not (0: none yet).
  const held = useRef(state)
  useSafeLayoutEffect(() => {
    held.current = state
  })
  const applied = useRef({ generation: -1, held: 0, last: 0 })
  // The hook's reads still out, each with what withdraws it: its request
  // leaves its batch and its window closes.
  const outstanding = useRef(new Map<number, () => void>())
  const retry = useRef<ReturnType<typeof setTimeout>>(undefined)

  const MAX_BATCH_SIZE = 38

  // Withdraws the reads still out that `which` picks.
  const withdrawReads = (which: (read: number) => boolean) => {
    for (const [read, withdraw] of [...outstanding.current]) if (which(read)) withdraw()
  }

  // Asks for `id` in the next batch, and returns what withdraws the request.
  const read = useEvent((attempt = 0) => {
    clearTimeout(retry.current)
    retry.current = undefined
    const requestGeneration = generation.current
    const thisRead = ++latestRead.current
    const isCurrent = () => generation.current === requestGeneration
    const isLatest = () => isCurrent() && latestRead.current === thisRead
    // The reads before it can no longer apply, unless one that isn't older
    // than what the hook holds still can.
    if (!isOlder) withdrawReads((read) => read < thisRead)
    const window = options?.startRead?.()

    // Find the latest batch for this query type and User
    let currentBatch = pendingRequests.findLast(
      (batch) => batch.queryType === queryType && batch.userId === userId
    )

    // Create new batch if needed
    if (!currentBatch || currentBatch.ids.size >= MAX_BATCH_SIZE) {
      currentBatch = {
        queryType,
        ids: new Set(),
        userId,
        requests: new Map(),
      }
      pendingRequests.push(currentBatch)
    }

    currentBatch.ids.add(id)
    const { requests } = currentBatch
    // No longer out: answered, failed or withdrawn.
    const done = () => {
      outstanding.current.delete(thisRead)
      window?.end()
    }
    // Live updates can change state before the batch query finishes. Keep
    // successful loading separate from those updates and from cached state.
    const onLoad = (data: T) => {
      done()
      if (!(isOlder ? isCurrent() : isLatest())) return
      if (isOlder) {
        const { held: heldRead, last } =
          applied.current.generation === requestGeneration ? applied.current : { held: 0, last: 0 }
        // Asked for after every read that found it, and so the latest word.
        const latest = Math.max(last, thisRead)
        if (data == null) {
          // Gone, unless a read asked for after this one found it, whether
          // or not the hook took its value. The reads asked for before it
          // would bring it back.
          if (thisRead < last) return
          withdrawReads((read) => read < thisRead)
        } else {
          const current = held.current
          const older =
            current != null &&
            (isOlder(data, current) || (!isOlder(current, data) && thisRead < heldRead))
          if (older) {
            // Found, if older than what the hook holds: no read asked for
            // before it that finds nothing can clear the market.
            applied.current = { generation: requestGeneration, held: heldRead, last: latest }
            return
          }
        }
        applied.current = { generation: requestGeneration, held: thisRead, last: latest }
      }
      const settled = window && data != null ? window.settle(data) : data
      held.current = settled
      setState(settled)
      setLoadedKey(data == null ? undefined : key)
    }
    const onFail = () => {
      done()
      if (!isLatest()) return
      if (attempt >= (options?.retries ?? 0)) return options?.onFailed?.()
      retry.current = setTimeout(
        () => {
          // Only while it would still be the read asked for.
          if (generation.current === requestGeneration) read(attempt + 1)
        },
        RETRY_MS * 2 ** attempt
      )
    }
    const request = { onLoad, onFail }
    requests.set(key, [...(requests.get(key) ?? []), request])
    const withdraw = () => {
      const remaining = (requests.get(key) ?? []).filter((r) => r !== request)
      if (remaining.length) requests.set(key, remaining)
      else requests.delete(key)
      done()
    }
    outstanding.current.set(thisRead, withdraw)

    executeBatchQuery(handlers)
    return withdraw
  })

  useEffect(() => {
    if (!enabled) return undefined
    read()
    // Unmounted, turned off or moved to another key: nothing of it is out.
    return () => {
      withdrawReads(() => true)
      clearTimeout(retry.current)
      retry.current = undefined
    }
  }, [queryType, id, enabled, userId, read])

  // Reads again, as when a live connection has caught up on what it missed.
  const refresh = useEvent(() => {
    if (enabled) read()
  })

  return [state, setState, loadedKey === key, refresh] as const
}
