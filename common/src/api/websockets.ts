import { z } from 'zod'

export const CLIENT_MESSAGE_SCHEMAS = {
  identify: z.object({
    type: z.literal('identify'),
    txid: z.number(),
    uid: z.string(),
  }),
  subscribe: z.object({
    type: z.literal('subscribe'),
    txid: z.number(),
    topics: z.array(z.string()),
  }),
  unsubscribe: z.object({
    type: z.literal('unsubscribe'),
    txid: z.number(),
    topics: z.array(z.string()),
  }),
  ping: z.object({
    type: z.literal('ping'),
    txid: z.number(),
  }),
} as const

/** The most topics one connection may follow. The realtime hub refuses a subscribe past it. */
export const MAX_TOPICS_PER_SOCKET = 1000

// mqp: it may be not unusual for clients to subscribe to topics in ways such that they
// receive multiple messages at the same time if there is something like a new bet.
// in that case i'm not sure if it would be worthwhile to implement a message format
// so that multiple broadcasts can come down in a single websocket frame. for now,
// default to simplicity

type ServerMessages = {
  ack: {
    type: 'ack'
    txid?: number | undefined
    success: boolean
    error?: string | undefined
  }
  broadcast: {
    type: 'broadcast'
    topic: string
    data: Record<string, unknown>
  }
}

export type ClientMessageType = keyof typeof CLIENT_MESSAGE_SCHEMAS
export type ClientMessage<T extends ClientMessageType = ClientMessageType> = z.infer<
  (typeof CLIENT_MESSAGE_SCHEMAS)[T]
>

export type ServerMessageType = keyof ServerMessages
export type ServerMessage<T extends ServerMessageType = ServerMessageType> = ServerMessages[T]

export type BroadcastPayload = ServerMessage<'broadcast'>['data']
