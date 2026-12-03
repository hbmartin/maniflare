import type { BroadcastPayload } from 'common/api/websockets'
import { tryGetContext } from 'shared/runtime/context'

// Messages for the clients following a topic. They go to the request's
// outbox (shared/realtime/outbox), which sends them on to the Realtime
// object together. Outside a request, as in unit tests, they go nowhere.

export function broadcastMulti(topics: string[], data: BroadcastPayload) {
  tryGetContext()?.outbox?.push(topics, data)
}

export function broadcast(topic: string, data: BroadcastPayload) {
  broadcastMulti([topic], data)
}
