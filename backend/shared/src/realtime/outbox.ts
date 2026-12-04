import type { BroadcastPayload } from 'common/api/websockets'
import { log } from 'shared/monitoring/log'
import type { Env } from 'shared/runtime/env'
import { realtimeStub, type RealtimeStub } from './client'
import type { BroadcastBatch } from './hub'

/**
 * The broadcasts made while handling a request, or in the write coordinator.
 * They go to the Realtime object together, in one call on the next turn of
 * the event loop. Writes broadcast once they have committed (Tx
 * afterCommit), so what goes out was committed.
 */
export type Outbox = { push(topics: string[], data: BroadcastPayload): void }

export function createOutbox(
  env: Pick<Env, 'REALTIME'>,
  waitUntil: (promise: Promise<unknown>) => void
): Outbox {
  let batch: BroadcastBatch = []
  let scheduled = false
  // One stub per outbox: calls on it arrive in the order they were made.
  let stub: RealtimeStub | undefined

  const flush = async () => {
    const sending = batch
    batch = []
    scheduled = false
    try {
      await (stub ??= realtimeStub(env)).broadcast(sending)
    } catch (error) {
      // A stub whose call failed may be broken for good (the object was
      // reset or moved): the next batch takes a new one.
      stub = undefined
      log.error('broadcast failed', {
        error,
        topics: sending.flatMap((b) => b.topics),
      })
    }
  }

  return {
    push(topics, data) {
      if (!topics.length) return
      batch.push({ topics, data })
      if (scheduled) return
      scheduled = true
      waitUntil(new Promise((resolve) => setTimeout(resolve, 0)).then(flush))
    },
  }
}
