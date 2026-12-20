import { groupBy, uniq } from 'lodash'

import {
  CLIENT_MESSAGE_SCHEMAS,
  MAX_TOPICS_PER_SOCKET,
  type BroadcastPayload,
  type ClientMessage,
  type ServerMessage,
} from 'common/api/websockets'

// The Realtime Durable Object's logic; the class itself is in worker/, where
// the Workers runtime types are. One instance holds every websocket. Its
// sockets hibernate, so nothing stays in memory between events: each socket
// carries its id and User in its attachment (and as tags, to find it by
// either), and the topics it follows are rows in the object's SQLite.
//
// The protocol is the one the Express server spoke (common/api/websockets):
// every JSON message is acked by txid. The heartbeat is the plain text
// `ping`, which the runtime answers `pong` itself, without waking the
// object.

/** A websocket, as the hub uses it. */
export type RealtimeSocket = {
  send(message: string): void
  close(code?: number, reason?: string): void
  serializeAttachment(value: unknown): void
  deserializeAttachment(): unknown
}

export type SocketAttachment = {
  sid: string
  uid: string
  /** When the socket last sent a message. */
  seen: number
  authGeneration: number
}

type StoredSocketAttachment = Omit<SocketAttachment, 'authGeneration'> & {
  // Older hibernated sockets were accepted before generations were recorded.
  authGeneration?: number
}

/** What the hub needs of the Durable Object's state. */
export type HubState = {
  sql: {
    exec(query: string, ...bindings: any[]): { toArray(): Record<string, unknown>[] }
  }
  getWebSockets(tag?: string): RealtimeSocket[]
  /** When the runtime last answered this socket's ping, if it has. */
  lastPing(ws: RealtimeSocket): number | null
  /** Records a metric of the hub's work (shared/metrics.ts). */
  measure?: RealtimeMeasure
}

/** A realtime metric: the operation, how it went, and how many it touched. */
export type RealtimeMeasure = (
  name: 'connect' | 'subscribe' | 'close' | 'broadcast' | 'sweep',
  outcome: string,
  opts?: { count?: number; userId?: string }
) => void

/** Messages for the subscribers of each of their topics. */
export type BroadcastBatch = { topics: string[]; data: BroadcastPayload }[]

export const PING = 'ping'
export const PONG = 'pong'
/** A socket that has sent nothing, not even a ping, for this long is closed. */
export const STALE_MS = 60_000
/** Who's online is worked out again after this long. */
export const ONLINE_MS = 30_000
const MAX_TOPIC_LENGTH = 200

/**
 * Closed by the hub: no heartbeat, or accepted before generations were
 * recorded (the client reconnects at its current generation); or the User
 * was Deactivated.
 */
export const CLOSE_STALE = 4000
export const CLOSE_DEACTIVATED = 4001

// Topics that carry one User's private state, followed only by that User.
const OWNED_TOPIC_PREFIXES = [
  'private-user/',
  'user-notifications/',
  'user-notification-status/',
  'user-unlisted-orders/',
]

const userTag = (uid: string) => `uid:${uid}`
/** The tags a socket is accepted with: its id, and its User. */
export const socketTags = (sid: string, uid: string) => [sid, userTag(uid)]

/** Why `uid` may not follow `topic`, or undefined if they may. */
function topicRefusal(uid: string, topic: string) {
  if (!topic || topic.length > MAX_TOPIC_LENGTH) return `Invalid topic`
  const owned = OWNED_TOPIC_PREFIXES.find((p) => topic.startsWith(p))
  if (owned && topic.slice(owned.length) !== uid) return `Only its User may follow ${topic}`
  return undefined
}

const ack = (txid: number | undefined, error?: string): ServerMessage<'ack'> =>
  error === undefined
    ? { type: 'ack', txid, success: true }
    : { type: 'ack', txid, success: false, error }

export class RealtimeHub {
  // Who's online, as last worked out (onlineMembers).
  private online: { at: number; ids: string[] } | undefined

  constructor(private readonly state: HubState) {
    state.sql.exec(
      `create table if not exists subscriptions (
        topic text not null,
        sid text not null,
        primary key (topic, sid)
      ) without rowid`
    )
    state.sql.exec(`create index if not exists subscriptions_sid on subscriptions (sid)`)
    // An earlier version kept timestamp cutoffs in `revocations`. They mean
    // nothing to generations, and only guarded the seconds a socket's User
    // check ran: D1 refuses a Deactivated User by itself.
    state.sql.exec(`drop table if exists revocations`)
    // Keep the latest generation from each User's Deactivation across wakes
    // so an outstanding User check can't admit an old socket.
    state.sql.exec(
      `create table if not exists revoked_generations (
        uid text primary key,
        generation integer not null
      ) without rowid`
    )
  }

  /** Whether the User's generation is still current after the D1 check. */
  admits(uid: string, authGeneration: number) {
    const [revoked] = this.state.sql
      .exec(`select generation from revoked_generations where uid = ?`, uid)
      .toArray() as { generation: number }[]
    return !revoked || authGeneration >= revoked.generation
  }

  /** A new socket's attachment. */
  attachment(sid: string, uid: string, authGeneration: number, now = Date.now()): SocketAttachment {
    return { sid, uid, seen: now, authGeneration }
  }

  /** Handles a message from a socket, and returns the reply to send it. */
  receive(ws: RealtimeSocket, raw: string | ArrayBuffer, now = Date.now()) {
    const socket = attachmentOf(ws)
    ws.serializeAttachment({ ...socket, seen: now })
    const parsed = parseMessage(raw)
    if (typeof parsed === 'string') return JSON.stringify(ack(undefined, parsed))
    return JSON.stringify(this.handle(socket, parsed))
  }

  private handle(socket: StoredSocketAttachment, msg: ClientMessage) {
    switch (msg.type) {
      // The session names the User, so identify has nothing to change.
      case 'identify':
      case 'ping':
        return ack(msg.txid)
      case 'subscribe':
        return this.subscribe(socket, msg.txid, msg.topics)
      case 'unsubscribe':
        this.state.sql.exec(
          `delete from subscriptions
          where sid = ? and topic in (select value from json_each(?))`,
          socket.sid,
          JSON.stringify(msg.topics)
        )
        return ack(msg.txid)
    }
  }

  // Follows the topics the User may follow, and says which they may not.
  private subscribe(socket: StoredSocketAttachment, txid: number, topics: string[]) {
    const wanted = uniq(topics)
    const refused = wanted.filter((t) => topicRefusal(socket.uid, t))
    const allowed = wanted.filter((t) => !topicRefusal(socket.uid, t))
    const [{ n }] = this.state.sql
      .exec(`select count(*) as n from subscriptions where sid = ?`, socket.sid)
      .toArray() as { n: number }[]
    const measure = (outcome: string) =>
      this.state.measure?.('subscribe', outcome, { count: allowed.length, userId: socket.uid })
    if (n + allowed.length > MAX_TOPICS_PER_SOCKET) {
      measure('over-limit')
      return ack(txid, `A connection follows at most ${MAX_TOPICS_PER_SOCKET} topics`)
    }
    if (allowed.length)
      this.state.sql.exec(
        `insert or ignore into subscriptions (topic, sid)
        select value, ? from json_each(?)`,
        socket.sid,
        JSON.stringify(allowed)
      )
    measure(refused.length ? 'refused' : 'ok')
    return refused.length
      ? ack(txid, refused.map((t) => topicRefusal(socket.uid, t)).join('; '))
      : ack(txid)
  }

  /** Forgets a socket's topics, once it has closed. */
  closed(ws: RealtimeSocket) {
    const { sid, uid } = attachmentOf(ws)
    this.forget([sid])
    this.state.measure?.('close', 'closed', { userId: uid })
  }

  /**
   * Sends each message to the sockets following each of its topics, one
   * frame per topic. Returns how many frames were sent.
   */
  broadcast(batch: BroadcastBatch) {
    const topics = uniq(batch.flatMap((b) => b.topics))
    if (!topics.length) return 0
    const rows = this.state.sql
      .exec(
        `select topic, sid from subscriptions
        where topic in (select value from json_each(?))`,
        JSON.stringify(topics)
      )
      .toArray() as { topic: string; sid: string }[]
    const sidsByTopic = groupBy(rows, 'topic')
    const sockets: Record<string, RealtimeSocket | null> = {}
    const socketOf = (sid: string) => {
      if (!(sid in sockets)) sockets[sid] = this.state.getWebSockets(sid)[0]
      return sockets[sid] ?? null
    }
    const gone: string[] = []
    let sent = 0
    for (const { topics, data } of batch) {
      for (const topic of uniq(topics)) {
        const followers = sidsByTopic[topic]
        if (!followers) continue
        const frame = JSON.stringify({ type: 'broadcast', topic, data })
        for (const { sid } of followers) {
          const ws = socketOf(sid)
          if (!ws) {
            gone.push(sid)
            continue
          }
          try {
            ws.send(frame)
            sent++
          } catch {
            // Closing: its close event forgets it.
          }
        }
      }
    }
    // Sockets that went without a close event, as when the object restarted.
    this.forget(uniq(gone))
    this.state.measure?.('broadcast', 'sent', { count: sent })
    return sent
  }

  /**
   * Sets the User's minimum generation and closes their older sockets.
   */
  disconnectUser(uid: string, authGeneration: number) {
    const [revoked] = this.state.sql
      .exec(
        `insert into revoked_generations (uid, generation) values (?, ?)
        on conflict (uid) do update set
          generation = max(generation, excluded.generation)
        returning generation`,
        uid,
        authGeneration
      )
      .toArray() as { generation: number }[]
    const sockets = this.state.getWebSockets(userTag(uid)).filter((ws) => {
      const generation = attachmentOf(ws).authGeneration
      return generation === undefined || generation < revoked.generation
    })
    this.forget(sockets.map((ws) => attachmentOf(ws).sid))
    for (const ws of sockets) closeQuietly(ws, CLOSE_DEACTIVATED, 'Deactivated')
    // A Deactivated Member leaves who's online at once.
    if (sockets.length) this.online = undefined
  }

  /**
   * The Members with a socket open: who has the site open right now. Each
   * open Home asks every minute, and the answer reads every socket's
   * attachment, so it's kept for ONLINE_MS while this object is awake.
   */
  onlineMembers(now = Date.now()) {
    if (this.online && now - this.online.at < ONLINE_MS) return this.online.ids
    const ids = uniq(this.state.getWebSockets().map((ws) => attachmentOf(ws).uid))
    this.online = { at: now, ids }
    return ids
  }

  /**
   * Closes the sockets that have gone quiet, and those accepted before
   * generations were recorded, and forgets the topics of any socket no longer
   * open. Returns how many sockets stay open.
   */
  sweep(now = Date.now()) {
    const open: string[] = []
    for (const ws of this.state.getWebSockets()) {
      const { sid, seen, authGeneration } = attachmentOf(ws)
      // A Deactivation while the previous version ran left these open, and
      // nothing else will close them. The reconnect is checked as any is.
      if (authGeneration === undefined) closeQuietly(ws, CLOSE_STALE, 'Reconnect to reauthorize')
      else if (Math.max(seen, this.state.lastPing(ws) ?? 0) < now - STALE_MS)
        closeQuietly(ws, CLOSE_STALE, 'No heartbeat')
      else open.push(sid)
    }
    this.state.sql.exec(
      `delete from subscriptions
      where sid not in (select value from json_each(?))`,
      JSON.stringify(open)
    )
    // Once a minute while any are open: how many sockets are.
    this.state.measure?.('sweep', 'open', { count: open.length })
    return open.length
  }

  private forget(sids: string[]) {
    if (!sids.length) return
    this.state.sql.exec(
      `delete from subscriptions where sid in (select value from json_each(?))`,
      JSON.stringify(sids)
    )
  }
}

const attachmentOf = (ws: RealtimeSocket) => ws.deserializeAttachment() as StoredSocketAttachment

const closeQuietly = (ws: RealtimeSocket, code: number, reason: string) => {
  try {
    ws.close(code, reason)
  } catch {
    // Already closed.
  }
}

/** The message, or why it isn't one. */
function parseMessage(raw: string | ArrayBuffer): ClientMessage | string {
  let json: unknown
  try {
    json = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw))
  } catch {
    return 'Message was not valid UTF-8 encoded JSON.'
  }
  // By its type, for errors that say what was wrong with it.
  const type = (json as { type?: unknown } | null)?.type
  if (typeof type !== 'string' || !(type in CLIENT_MESSAGE_SCHEMAS))
    return `Unknown message type: ${String(type)}`
  const result = CLIENT_MESSAGE_SCHEMAS[type as ClientMessage['type']].safeParse(json)
  if (!result.success)
    return `Error parsing message: ${result.error.issues
      .map((i) => `${i.path.join('.') || 'message'}: ${i.message}`)
      .join('; ')}`
  return result.data
}
