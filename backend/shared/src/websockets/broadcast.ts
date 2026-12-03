import type { BroadcastPayload } from 'common/api/websockets'

// Messages for the clients subscribed to a topic. Nothing delivers them yet:
// the websocket server ran inside the Express app, and its replacement, the
// Realtime Durable Object, comes in Phase 4 of the Cloudflare port. Callers
// already use these, so they keep working unchanged when it does.

export function broadcastMulti(_topics: string[], _data: BroadcastPayload) {
  // Phase 4: queue for the Realtime DO, sent after the request's writes commit.
}

export function broadcast(topic: string, data: BroadcastPayload) {
  broadcastMulti([topic], data)
}
