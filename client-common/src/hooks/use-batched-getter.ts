import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { useRequestGeneration } from 'client-common/hooks/use-request-generation'
import { useEffect, useRef, useState } from 'react'
import { useEvent } from 'client-common/hooks/use-event'
import { Contract } from 'common/contract'
import { Reaction } from 'common/reaction'
import { DisplayUser } from 'common/api/user-types'
import { debounce } from 'lodash'

type Callback = (data: any) => void

// Reads of one query type for one User, sent together, with what each
// request does with its answer, by key. A request is answered by its own
// batch, never by one sent before it.
type Batch = {
  queryType: string
  ids: Set<string>
  userId?: string
  callbacks: Map<string, Callback[]>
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
  [...pendingRequests, ...inFlight].flatMap((batch) => [...batch.callbacks.entries()])

type FilterCallback<T> = (data: T[], id: string) => T | undefined

const executeBatchQuery = debounce(async (handlers: QueryHandlers) => {
  const requestsToProcess = pendingRequests.splice(0, pendingRequests.length)

  const batchPromises = requestsToProcess.map(async (batch) => {
    const { queryType, ids, userId, callbacks } = batch
    if (!ids.size) return

    inFlight.add(batch)
    try {
      const handler = handlers[queryType as keyof QueryHandlers]
      if (!handler) {
        console.error(`No handler found for query type: ${queryType}`)
        return
      }

      const data = await handler({ ids, userId })

      ids.forEach((id) => {
        const filteredData = filtersByQueryType[queryType](data, id)
        for (const callback of callbacks.get(batchKey(queryType, userId, id)) ?? [])
          callback(filteredData)
      })
    } catch (error) {
      console.error(`Error fetching batch data for ${queryType}:`, error)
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
  /** How a read joins what the hook holds. By default it replaces it. */
  reconcile?: (held: T, read: T) => T
) => {
  const key = batchKey(queryType, userId, id)
  const generation = useRequestGeneration(JSON.stringify([key, enabled]))
  const [state, setState] = usePersistentInMemoryState<T>(initialValue, key)
  const [loadedKey, setLoadedKey] = useState<string>()
  // The last read asked for: only it applies. One asked for before it is
  // dropped, whether it lands first or last.
  const latestRead = useRef(0)

  const MAX_BATCH_SIZE = 38

  // Asks for `id` in the next batch, and returns what withdraws the request.
  const read = useEvent(() => {
    const requestGeneration = generation.current
    const thisRead = ++latestRead.current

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
        callbacks: new Map(),
      }
      pendingRequests.push(currentBatch)
    }

    currentBatch.ids.add(id)
    const { callbacks } = currentBatch
    // Live updates can change state before the batch query finishes. Keep
    // successful loading separate from those updates and from cached state.
    const onLoad = (data: T) => {
      if (generation.current !== requestGeneration || latestRead.current !== thisRead) return
      setState((held) => (reconcile && held != null && data != null ? reconcile(held, data) : data))
      setLoadedKey(data == null ? undefined : key)
    }
    callbacks.set(key, [...(callbacks.get(key) ?? []), onLoad])

    executeBatchQuery(handlers)

    return () => {
      const remaining = (callbacks.get(key) ?? []).filter((callback) => callback !== onLoad)
      if (remaining.length) callbacks.set(key, remaining)
      else callbacks.delete(key)
    }
  })

  useEffect(() => (enabled ? read() : undefined), [queryType, id, enabled, userId, read])

  // Reads again, as when a live connection has caught up on what it missed.
  const refresh = useEvent(() => {
    if (enabled) read()
  })

  return [state, setState, loadedKey === key, refresh] as const
}
