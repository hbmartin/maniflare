import { ClientMessage, ClientMessageType, ServerMessage } from './websockets'

// mqp: useful for debugging
const VERBOSE_LOGGING = false

// mqp: no way should our server ever take 5 seconds to reply
const TIMEOUT_MS = 5000
// The heartbeat is the plain text `ping`, answered `pong` by the server's
// runtime without waking it. A ping still unanswered when the next is due
// means the connection is gone.
const HEARTBEAT_MS = 10_000
const PING = 'ping'
const PONG = 'pong'
// Reconnecting waits 5 s, doubling up to a minute, each wait jittered so
// every open page doesn't come back at the same moment after an outage.
const RECONNECT_MIN_MS = 5000
const RECONNECT_MAX_MS = 60_000

type ConnectingState = typeof WebSocket.CONNECTING
type OpenState = typeof WebSocket.OPEN
type ClosingState = typeof WebSocket.CLOSING
type ClosedState = typeof WebSocket.CLOSED

export type ReadyState =
  | OpenState
  | ConnectingState
  | ClosedState
  | ClosingState

export function formatState(state: ReadyState) {
  switch (state) {
    case WebSocket.CONNECTING:
      return 'connecting'
    case WebSocket.OPEN:
      return 'open'
    case WebSocket.CLOSING:
      return 'closing'
    case WebSocket.CLOSED:
      return 'closed'
    default:
      throw new Error('Invalid websocket state.')
  }
}

export type BroadcastHandler = (msg: ServerMessage<'broadcast'>) => void

type OutstandingTxn = {
  resolve: () => void
  reject: (err: Error) => void
  timeout?: NodeJS.Timeout
}

/** Client for the API websocket realtime server. Automatically manages reconnection
 * and resubscription on disconnect, and allows subscribers to get a callback
 * when something is broadcasted. It connects on the first subscription, so a
 * page that subscribes to nothing (sign-in, onboarding) opens no socket. */
export class APIRealtimeClient {
  ws?: WebSocket
  url: string
  txid: number
  // all txns that are in flight, with no ack/error/timeout
  txns: Map<number, OutstandingTxn>
  // subscribers by the topic they are subscribed to
  subscriptions: Map<string, BroadcastHandler[]>
  connectTimeout?: NodeJS.Timeout
  heartbeat?: NodeJS.Timeout
  awaitingPong = false
  // Reconnections since the socket was last open.
  attempts = 0
  closed = false

  constructor(url: string) {
    this.url = url
    this.txid = 0
    this.txns = new Map()
    this.subscriptions = new Map()
  }

  get state() {
    return (this.ws?.readyState ?? WebSocket.CLOSED) as ReadyState
  }

  close() {
    this.closed = true
    clearTimeout(this.connectTimeout)
    this.connectTimeout = undefined
    this.dropSocket(1000, 'Closed manually.')
  }

  connect() {
    // you may wish to refer to https://websockets.spec.whatwg.org/
    // in order to check the semantics of events etc.
    const ws = new WebSocket(this.url)
    this.ws = ws
    // A socket that has been replaced may still report: it is ignored.
    const current = () => this.ws === ws
    ws.onmessage = (ev) => {
      if (!current()) return
      if (ev.data === PONG) {
        this.awaitingPong = false
        return
      }
      let msg: ServerMessage
      try {
        msg = JSON.parse(ev.data)
      } catch {
        console.error('API websocket sent a message that is not JSON.')
        return
      }
      this.receiveMessage(msg)
    }
    ws.onerror = (ev) => {
      if (!current()) return
      console.error('API websocket error: ', ev)
      // this can fire without an onclose if this is the first time we ever try
      // to connect, so we need to turn on our reconnect in that case
      this.waitAndReconnect()
    }
    ws.onopen = (_ev) => {
      if (!current()) return
      if (VERBOSE_LOGGING) {
        console.info('API websocket opened.')
      }
      this.attempts = 0
      if (this.heartbeat) {
        clearInterval(this.heartbeat)
      }
      this.awaitingPong = false
      this.heartbeat = setInterval(() => this.ping(), HEARTBEAT_MS)
      if (this.subscriptions.size > 0) {
        this.sendMessage('subscribe', {
          topics: Array.from(this.subscriptions.keys()),
        }).catch(console.error)
      }
    }
    ws.onclose = (ev) => {
      if (!current()) return
      // note that if the connection closes due to an error, onerror fires and then this
      if (VERBOSE_LOGGING) {
        console.info(`API websocket closed with code=${ev.code}: ${ev.reason}`)
      }
      this.endSocket()
      // 1000 is RFC code for normal on-purpose closure
      if (ev.code !== 1000) {
        this.waitAndReconnect()
      }
    }
  }

  /**
   * Stops the heartbeat and fails the messages awaiting an answer.
   *
   * mqp: we might need to change how the txn stuff works if we ever want to
   * implement "wait until i am subscribed, and then do something" in a
   * component. right now it cannot be reliably used to detect that in the
   * presence of reconnects
   */
  private endSocket() {
    clearInterval(this.heartbeat)
    this.heartbeat = undefined
    for (const txn of Array.from(this.txns.values())) {
      clearTimeout(txn.timeout)
      txn.reject(new Error('Websocket was closed.'))
    }
    this.txns.clear()
  }

  /** Closes the socket and forgets it, so its late events are ignored. */
  private dropSocket(code?: number, reason?: string) {
    const ws = this.ws
    this.ws = undefined
    this.endSocket()
    if (ws && ws.readyState !== WebSocket.CLOSED) ws.close(code, reason)
  }

  ping() {
    if (this.state !== WebSocket.OPEN) return
    if (this.awaitingPong) {
      console.error('Heartbeat failed, attempting to reconnect.')
      this.dropSocket()
      this.waitAndReconnect()
      return
    }
    this.awaitingPong = true
    this.ws?.send(PING)
  }

  waitAndReconnect() {
    if (
      this.closed ||
      this.connectTimeout != null ||
      this.subscriptions.size === 0
    )
      return
    const wait = Math.min(
      RECONNECT_MAX_MS,
      RECONNECT_MIN_MS * 2 ** Math.min(this.attempts, 4)
    )
    this.attempts++
    this.connectTimeout = setTimeout(() => {
      this.connectTimeout = undefined
      this.connect()
    }, wait / 2 + Math.random() * (wait / 2))
  }

  /** Connects, unless a socket is open, opening or about to be. */
  private ensureConnected() {
    if (this.closed || this.ws || this.connectTimeout != null) return
    this.connect()
  }

  receiveMessage(msg: ServerMessage) {
    if (VERBOSE_LOGGING) {
      console.info('< Incoming API websocket message: ', msg)
    }
    switch (msg.type) {
      case 'broadcast': {
        const handlers = this.subscriptions.get(msg.topic)
        if (handlers == null) {
          // it's not exceptional for a message to come in with no handlers --
          // maybe the server didn't get our unsubscribe yet
          return
        }
        for (const handler of handlers) {
          handler(msg)
        }
        return
      }
      case 'ack': {
        if (msg.txid != null) {
          const txn = this.txns.get(msg.txid)
          if (txn == null) {
            // mqp: only reason this should happen is getting an ack after timeout
            console.warn(`Websocket message with old txid=${msg.txid}.`)
          } else {
            clearTimeout(txn.timeout)
            if (msg.error != null) {
              txn.reject(new Error(msg.error))
            } else {
              txn.resolve()
            }
            this.txns.delete(msg.txid)
          }
        }
        return
      }
      default:
        console.warn(`Unknown API websocket message type received: ${msg}`)
    }
  }

  async sendMessage<T extends ClientMessageType>(
    type: T,
    data: Omit<ClientMessage<T>, 'type' | 'txid'>
  ) {
    if (VERBOSE_LOGGING) {
      console.info(`> Outgoing API websocket ${type} message: `, data)
    }
    if (this.state === WebSocket.OPEN) {
      return new Promise<void>((resolve, reject) => {
        const txid = this.txid++
        const timeout = setTimeout(() => {
          this.txns.delete(txid)
          reject(new Error(`Websocket message with txid ${txid} timed out.`))
        }, TIMEOUT_MS)
        this.txns.set(txid, { resolve, reject, timeout })
        this.ws?.send(JSON.stringify({ type, txid, ...data }))
      })
    } else {
      // expected if components in the code try to subscribe or unsubscribe
      // while the socket is closed -- in this case we expect to get the state
      // fixed up in the websocket onopen handler when we reconnect
    }
  }

  async subscribe(topics: string[], handler: BroadcastHandler) {
    // Register every topic locally first, then tell the server about the new
    // ones in a single message. (Returning from inside the loop used to drop
    // every topic after the first new one when several were passed at once.)
    const newTopics: string[] = []
    for (const topic of new Set(topics)) {
      const existingHandlers = this.subscriptions.get(topic)
      if (existingHandlers == null) {
        this.subscriptions.set(topic, [handler])
        newTopics.push(topic)
      } else {
        existingHandlers.push(handler)
      }
    }
    if (newTopics.length > 0) {
      // Once open, the socket subscribes to every topic held.
      this.ensureConnected()
      return await this.sendMessage('subscribe', { topics: newTopics })
    }
  }

  async unsubscribe(topics: string[], handler: BroadcastHandler) {
    const droppedTopics: string[] = []
    for (const topic of new Set(topics)) {
      const existingHandlers = this.subscriptions.get(topic)
      if (existingHandlers == null) {
        console.error(`Subscription mapping busted -- ${topic} handlers null.`)
      } else {
        const remainingHandlers = existingHandlers.filter((h) => h != handler)
        if (remainingHandlers.length > 0) {
          this.subscriptions.set(topic, remainingHandlers)
        } else {
          this.subscriptions.delete(topic)
          droppedTopics.push(topic)
        }
      }
    }
    if (this.subscriptions.size === 0) {
      clearTimeout(this.connectTimeout)
      this.connectTimeout = undefined
      this.attempts = 0
      this.dropSocket(1000, 'No subscriptions')
      return
    }
    if (droppedTopics.length > 0) {
      return await this.sendMessage('unsubscribe', { topics: droppedTopics })
    }
  }
}
