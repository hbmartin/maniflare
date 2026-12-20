import { DurableObject } from 'cloudflare:workers'

import { createRunner, execCommand, runCommand, type Command } from 'shared/coordinator/commands'
import { recordMetric } from 'shared/metrics'
import { REALTIME_AUTH_GENERATION_HEADER, REALTIME_UID_HEADER } from 'shared/realtime/client'
import {
  PING,
  PONG,
  RealtimeHub,
  socketTags,
  STALE_MS,
  type BroadcastBatch,
  type RealtimeMeasure,
} from 'shared/realtime/hub'
import { createOutbox } from 'shared/realtime/outbox'
import { runWithContext, type RuntimeContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'

// Declared from the first deploy so their storage class (SQLite) is fixed by
// migration v1. The classes stay here; their logic lives in backend/shared.

// The commands are the API's mana-moving code, loaded on the first command.
let commands: Promise<unknown> | undefined
const loadCommands = () => (commands ??= import('api/coordinator'))

/**
 * Serializes every mana-moving command (ADR 0002). One instance, named
 * 'global', runs them one at a time.
 */
export class WriteCoordinator extends DurableObject<Env> {
  private readonly runner = createRunner()
  private readonly context: RuntimeContext = {
    env: this.env,
    waitUntil: (promise) => this.ctx.waitUntil(promise),
    outbox: createOutbox(this.env, (promise) => this.ctx.waitUntil(promise)),
    coordinator: (command) => runCommand(this.runner, command as Command),
  }

  async exec(command: Command) {
    await loadCommands()
    return runWithContext(this.context, () => execCommand(this.runner, command))
  }
}

/**
 * Holds every realtime websocket (shared/realtime/hub). One instance, named
 * 'global'. Its sockets hibernate; the runtime answers their pings.
 */
export class Realtime extends DurableObject<Env> {
  private readonly hub: RealtimeHub
  // The object runs outside a runtime context, so it hands over its own env.
  private readonly measure: RealtimeMeasure = (name, outcome, opts) =>
    recordMetric({ kind: 'realtime', name, outcome, ...opts }, this.env)

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG))
    this.hub = new RealtimeHub({
      sql: ctx.storage.sql,
      getWebSockets: (tag) => ctx.getWebSockets(tag),
      lastPing: (ws) => ctx.getWebSocketAutoResponseTimestamp(ws as WebSocket)?.getTime() ?? null,
      measure: this.measure,
    })
  }

  /** A websocket upgrade, forwarded by the Worker once it checked the User. */
  async fetch(request: Request) {
    const uid = request.headers.get(REALTIME_UID_HEADER)
    if (!uid || request.headers.get('upgrade')?.toLowerCase() !== 'websocket')
      return new Response('Expected a websocket upgrade', { status: 426 })
    const generationHeader = request.headers.get(REALTIME_AUTH_GENERATION_HEADER)
    const authGeneration = Number(generationHeader)
    if (!generationHeader || !Number.isSafeInteger(authGeneration) || authGeneration < 0)
      return new Response('Sign in to continue', { status: 403 })
    const user = await this.env.DB.prepare(
      `select id from users where id = ? and deactivated_time is null
       and coalesce(auth_revoked_before, 0) = ?`
    )
      .bind(uid, authGeneration)
      .first()
    // A Deactivation can close the User's sockets while D1 answers, before
    // this one is among them. The object's own storage reads synchronously,
    // so nothing runs between this check and the accept.
    if (!user || !this.hub.admits(uid, authGeneration)) {
      this.measure('connect', 'refused', { userId: uid })
      return new Response('Sign in to continue', { status: 403 })
    }
    const [client, server] = Object.values(new WebSocketPair())
    const sid = crypto.randomUUID()
    this.ctx.acceptWebSocket(server, socketTags(sid, uid))
    server.serializeAttachment(this.hub.attachment(sid, uid, authGeneration))
    if ((await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + STALE_MS)
    this.measure('connect', 'accepted', { userId: uid })
    return new Response(null, { status: 101, webSocket: client })
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const reply = this.hub.receive(ws, message)
    try {
      ws.send(reply)
    } catch {
      // Closed meanwhile: webSocketClose cleans up.
    }
  }

  webSocketClose(ws: WebSocket) {
    this.hub.closed(ws)
  }

  webSocketError(ws: WebSocket) {
    this.hub.closed(ws)
  }

  // Closes sockets gone quiet, every minute while any are open.
  async alarm() {
    if (this.hub.sweep() > 0) await this.ctx.storage.setAlarm(Date.now() + STALE_MS)
  }

  broadcast(batch: BroadcastBatch) {
    return this.hub.broadcast(batch)
  }

  disconnectUser(uid: string, authGeneration: number) {
    this.hub.disconnectUser(uid, authGeneration)
  }

  // Called over RPC through RealtimeStub (backend/api/src/club-presence.ts),
  // which the checker can't follow to this class.
  // fallow-ignore-next-line unused-class-member
  onlineMembers() {
    return this.hub.onlineMembers()
  }
}
