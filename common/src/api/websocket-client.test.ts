import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

import { APIRealtimeClient } from './websocket-client'

// A stand-in for the browser's WebSocket, driven by the test.
class FakeSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static made: FakeSocket[] = []
  readyState = FakeSocket.CONNECTING
  sent: string[] = []
  onopen?: (ev: unknown) => void
  onclose?: (ev: { code: number; reason: string }) => void
  onerror?: (ev: unknown) => void
  onmessage?: (ev: { data: string }) => void
  constructor(public url: string) {
    FakeSocket.made.push(this)
  }
  send(data: string) {
    this.sent.push(data)
  }
  close() {
    this.readyState = FakeSocket.CLOSING
  }
  open() {
    this.readyState = FakeSocket.OPEN
    this.onopen?.({})
  }
  closed(code = 1006) {
    this.readyState = FakeSocket.CLOSED
    this.onclose?.({ code, reason: '' })
  }
}

describe('APIRealtimeClient', () => {
  const realWebSocket = globalThis.WebSocket
  beforeEach(() => {
    FakeSocket.made = []
    globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(1)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    globalThis.WebSocket = realWebSocket
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('opens no socket until something subscribes', () => {
    const client = new APIRealtimeClient('wss://x/ws')
    expect(FakeSocket.made).toHaveLength(0)
    client.subscribe(['global'], () => {}).catch(() => {})
    expect(FakeSocket.made).toHaveLength(1)
    // One socket for every subscription.
    client.subscribe(['other'], () => {}).catch(() => {})
    expect(FakeSocket.made).toHaveLength(1)
    FakeSocket.made[0].open()
    expect(JSON.parse(FakeSocket.made[0].sent[0]).topics).toEqual(['global', 'other'])
  })

  it('acknowledges all requested topics on the first connection and after reconnecting', async () => {
    const client = new APIRealtimeClient('wss://x/ws')
    const onAcknowledged = vi.fn()
    const handler = vi.fn()
    const topics = ['contract/market', 'contract/market/updated-answers']
    await client.subscribe(topics, handler, onAcknowledged)
    for (const index of [0, 1]) {
      const socket = FakeSocket.made[index]
      socket.open()
      expect(onAcknowledged).toHaveBeenCalledTimes(index)
      const { txid } = JSON.parse(socket.sent[0])
      socket.onmessage?.({ data: JSON.stringify({ type: 'ack', txid }) })
      await vi.advanceTimersByTimeAsync(0)
      expect(onAcknowledged).toHaveBeenCalledTimes(index + 1)
      if (index === 0) {
        socket.closed()
        vi.advanceTimersByTime(5000)
      }
    }
    await client.unsubscribe(topics, handler)
  })

  it('waits longer each time it fails to reconnect, until it connects', () => {
    const client = new APIRealtimeClient('wss://x/ws')
    client.subscribe(['global'], () => {}).catch(() => {})
    const waits: number[] = []
    for (let i = 0; i < 6; i++) {
      const before = FakeSocket.made.length
      FakeSocket.made[before - 1].closed()
      let waited = 0
      while (FakeSocket.made.length === before) {
        vi.advanceTimersByTime(1000)
        waited += 1000
      }
      waits.push(waited)
    }
    expect(waits).toEqual([5000, 10_000, 20_000, 40_000, 60_000, 60_000])

    // Once open, the next wait starts over.
    FakeSocket.made[FakeSocket.made.length - 1].open()
    FakeSocket.made[FakeSocket.made.length - 1].closed()
    const before = FakeSocket.made.length
    vi.advanceTimersByTime(5000)
    expect(FakeSocket.made.length).toBe(before + 1)
  })

  it('ignores a replaced socket closing late', async () => {
    const client = new APIRealtimeClient('wss://x/ws')
    client.subscribe(['global'], () => {}).catch(() => {})
    const first = FakeSocket.made[0]
    first.open()
    // The heartbeat goes unanswered: the socket is dropped and replaced.
    vi.advanceTimersByTime(20_000)
    vi.advanceTimersByTime(5000)
    expect(FakeSocket.made).toHaveLength(2)
    const second = FakeSocket.made[1]
    second.open()
    const pending = client.sendMessage('subscribe', { topics: ['x'] })
    // The first socket's close arrives now: the second's messages stand, and
    // nothing reconnects.
    first.closed()
    expect(client.ws).toBe(second)
    const { txid } = JSON.parse(second.sent[second.sent.length - 1])
    second.onmessage?.({ data: JSON.stringify({ type: 'ack', txid }) })
    await expect(pending).resolves.toBeUndefined()
    vi.advanceTimersByTime(9000)
    expect(FakeSocket.made).toHaveLength(2)
  })

  it('drops a message that is not JSON', () => {
    const client = new APIRealtimeClient('wss://x/ws')
    const handler = vi.fn()
    client.subscribe(['global'], handler).catch(() => {})
    FakeSocket.made[0].open()
    expect(() => FakeSocket.made[0].onmessage?.({ data: '{nope' })).not.toThrow()
    FakeSocket.made[0].onmessage?.({
      data: JSON.stringify({ type: 'broadcast', topic: 'global', data: {} }),
    })
    expect(handler).toHaveBeenCalledTimes(1)
  })
})
