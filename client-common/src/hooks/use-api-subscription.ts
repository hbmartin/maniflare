import { useEffect } from 'react'

import { getWebsocketUrl } from 'common/api/utils'
import { ServerMessage } from 'common/api/websockets'
import { APIRealtimeClient } from 'common/api/websocket-client'
import { useEvent } from './use-event'

const client =
  typeof window !== 'undefined'
    ? new APIRealtimeClient(getWebsocketUrl())
    : undefined

export type SubscriptionOptions = {
  topics: string[]
  onBroadcast: (msg: ServerMessage<'broadcast'>) => void
  onError?: (err: Error) => void
  enabled?: boolean
}

/**
 * Calls `onBroadcast` with each message on `topics`. The subscription lasts
 * while the topics stay the same, and `onBroadcast` is always the latest
 * render's, so it sees current props and state.
 */
export function useApiSubscription(opts: SubscriptionOptions) {
  const onBroadcast = useEvent(opts.onBroadcast)
  const onError = useEvent((err: Error) =>
    opts.onError
      ? opts.onError(err)
      : console.error('Subscription failed', opts.topics, err)
  )
  useEffect(() => {
    const ws = client
    if (ws != null && (opts.enabled ?? true)) {
      ws.subscribe(opts.topics, onBroadcast).catch(onError)
      return () => {
        ws.unsubscribe(opts.topics, onBroadcast).catch(onError)
      }
    }
    return undefined
  }, [opts.enabled, JSON.stringify(opts.topics)])
}
