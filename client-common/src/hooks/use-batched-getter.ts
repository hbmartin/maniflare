import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { useRequestGeneration } from 'client-common/hooks/use-request-generation'
import { useEffect, useState } from 'react'
import { useEvent } from 'client-common/hooks/use-event'
import { Contract } from 'common/contract'
import { Reaction } from 'common/reaction'
import { DisplayUser } from 'common/api/user-types'
import { debounce } from 'lodash'

const pendingRequests: {
  queryType: string
  ids: Set<string>
  userId?: string
}[] = []

// A query that depends on the User (contract-metrics) is batched, answered
// and cached per User, so one User's answer is never handed to another's
// hook, as when the cached User gives way to the signed-in one.
const batchKey = (queryType: string, userId: string | undefined, id: string) =>
  `${queryType}-${userId ?? ''}-${id}`

export const pendingCallbacks: Map<string, ((data: any) => void)[]> = new Map()

type FilterCallback<T> = (data: T[], id: string) => T | undefined

const executeBatchQuery = debounce(async (handlers: QueryHandlers) => {
  const requestsToProcess = pendingRequests.splice(0, pendingRequests.length)

  const batchPromises = requestsToProcess.map(async ({ queryType, ids, userId }) => {
    if (!ids.size) return

    try {
      const handler = handlers[queryType as keyof QueryHandlers]
      if (!handler) {
        console.error(`No handler found for query type: ${queryType}`)
        return
      }

      const data = await handler({ ids, userId })

      ids.forEach((id) => {
        const key = batchKey(queryType, userId, id)
        const callbacks = pendingCallbacks.get(key) || []
        pendingCallbacks.delete(key)
        const filteredData = filtersByQueryType[queryType](data, id)
        callbacks.forEach((callback) => callback(filteredData))
      })
    } catch (error) {
      console.error(`Error fetching batch data for ${queryType}:`, error)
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

  const MAX_BATCH_SIZE = 38

  // Asks for `id` in the next batch, and returns what withdraws the request.
  // The first batch to answer for `id` answers every request then waiting.
  const read = useEvent(() => {
    const requestGeneration = generation.current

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
      }
      pendingRequests.push(currentBatch)
    }

    currentBatch.ids.add(id)

    if (!pendingCallbacks.has(key)) {
      pendingCallbacks.set(key, [])
    }
    // Live updates can change state before the batch query finishes. Keep
    // successful loading separate from those updates and from cached state.
    const onLoad = (data: T) => {
      if (generation.current !== requestGeneration) return
      setState((held) => (reconcile && held != null && data != null ? reconcile(held, data) : data))
      setLoadedKey(data == null ? undefined : key)
    }
    pendingCallbacks.get(key)!.push(onLoad)

    executeBatchQuery(handlers)

    return () => {
      const callbacks = pendingCallbacks.get(key)
      if (callbacks) {
        const index = callbacks.indexOf(onLoad)
        if (index > -1) {
          callbacks.splice(index, 1)
        }
        if (callbacks.length === 0) {
          pendingCallbacks.delete(key)
        }
      }
    }
  })

  useEffect(() => (enabled ? read() : undefined), [queryType, id, enabled, userId, read])

  // Reads again, as when a live connection has caught up on what it missed.
  const refresh = useEvent(() => {
    if (enabled) read()
  })

  return [state, setState, loadedKey === key, refresh] as const
}
