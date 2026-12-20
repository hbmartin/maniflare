import { describe, it, expect, beforeEach, vi } from 'vitest'

import { MAX_TOPICS_PER_SOCKET } from 'common/api/websockets'
import { emptySqlite, sqliteAvailable, type SqliteDb } from 'shared/test/d1'
import {
  CLOSE_DEACTIVATED,
  CLOSE_STALE,
  ONLINE_MS,
  RealtimeHub,
  STALE_MS,
  socketTags,
  type RealtimeMeasure,
  type RealtimeSocket,
} from './hub'

// The hub over node:sqlite, with sockets as plain objects: what each was
// sent, and how it was closed.

type FakeSocket = RealtimeSocket & {
  tags: string[]
  sent: any[]
  closed?: { code?: number; reason?: string }
  pingedAt?: number
}

const describeSqlite = sqliteAvailable ? describe : describe.skip

describeSqlite('RealtimeHub', () => {
  let sockets: FakeSocket[]
  let hub: RealtimeHub
  let hubDb: SqliteDb
  let measure: ReturnType<typeof vi.fn<RealtimeMeasure>>

  const hubOver = (db: SqliteDb) =>
    new RealtimeHub({
      sql: {
        exec: (query, ...bindings) => {
          const rows = db.prepare(query).all(...bindings)
          return { toArray: () => rows }
        },
      },
      getWebSockets: (tag) => sockets.filter((s) => !s.closed && (!tag || s.tags.includes(tag))),
      lastPing: (ws) => (ws as FakeSocket).pingedAt ?? null,
      measure,
    })

  beforeEach(() => {
    measure = vi.fn<RealtimeMeasure>()
    sockets = []
    hubDb = emptySqlite()
    hub = hubOver(hubDb)
  })

  const connect = (sid: string, uid: string, now = Date.now(), authGeneration = 0) => {
    let attachment: unknown = hub.attachment(sid, uid, authGeneration, now)
    const socket: FakeSocket = {
      tags: socketTags(sid, uid),
      sent: [],
      send(message) {
        this.sent.push(JSON.parse(message))
      },
      close(code, reason) {
        this.closed = { code, reason }
      },
      serializeAttachment: (value) => {
        attachment = value
      },
      deserializeAttachment: () => attachment,
    }
    sockets.push(socket)
    return socket
  }
  let txid = 0
  const send = (ws: FakeSocket, message: object, now?: number) =>
    JSON.parse(hub.receive(ws, JSON.stringify({ txid: ++txid, ...message }), now))
  const subscribe = (ws: FakeSocket, topics: string[]) => send(ws, { type: 'subscribe', topics })
  const broadcasts = (ws: FakeSocket) => ws.sent.filter((m) => m.type === 'broadcast')

  it('measures subscribes, broadcasts, closes and sweeps', () => {
    const ann = connect('s1', 'ann')
    const bo = connect('s2', 'bo')
    subscribe(ann, ['global', 'private-user/ann'])
    subscribe(bo, ['global', 'private-user/ann'])
    hub.broadcast([{ topics: ['global'], data: {} }])
    hub.closed(bo)
    hub.sweep()
    expect(measure.mock.calls).toEqual([
      ['subscribe', 'ok', { count: 2, userId: 'ann' }],
      ['subscribe', 'refused', { count: 1, userId: 'bo' }],
      ['broadcast', 'sent', { count: 2 }],
      ['close', 'closed', { userId: 'bo' }],
      ['sweep', 'open', { count: 2 }],
    ])
  })

  it('acks every message by its txid, and says what was wrong with a bad one', () => {
    const ws = connect('s1', 'ann')
    expect(send(ws, { type: 'ping' })).toEqual({
      type: 'ack',
      txid,
      success: true,
    })
    expect(send(ws, { type: 'identify', uid: 'someone-else' })).toMatchObject({
      success: true,
    })
    expect(JSON.parse(hub.receive(ws, 'not json'))).toMatchObject({
      type: 'ack',
      success: false,
      error: expect.stringMatching(/JSON/),
    })
    expect(send(ws, { type: 'subscribe' })).toMatchObject({
      success: false,
      error: expect.stringMatching(/topics/),
    })
    expect(send(ws, { type: 'shout' })).toMatchObject({
      success: false,
      error: 'Unknown message type: shout',
    })
  })

  it('sends each topic it follows, once per topic, to the sockets following it', () => {
    const ann = connect('s1', 'ann')
    const bob = connect('s2', 'bob')
    subscribe(ann, ['contract/c/new-bet', 'global'])
    subscribe(bob, ['global'])
    const sent = hub.broadcast([
      { topics: ['contract/c/new-bet', 'global'], data: { bets: [1] } },
      { topics: ['contract/d/new-bet'], data: { bets: [2] } },
    ])
    expect(sent).toBe(3)
    expect(broadcasts(ann)).toEqual([
      { type: 'broadcast', topic: 'contract/c/new-bet', data: { bets: [1] } },
      { type: 'broadcast', topic: 'global', data: { bets: [1] } },
    ])
    expect(broadcasts(bob)).toEqual([{ type: 'broadcast', topic: 'global', data: { bets: [1] } }])
  })

  it('stops sending a topic once unsubscribed, and keeps the others', () => {
    const ann = connect('s1', 'ann')
    subscribe(ann, ['a', 'b'])
    expect(send(ann, { type: 'unsubscribe', topics: ['a'] })).toMatchObject({
      success: true,
    })
    hub.broadcast([{ topics: ['a', 'b'], data: {} }])
    expect(broadcasts(ann).map((m) => m.topic)).toEqual(['b'])
  })

  it("follows a User's own private topics, refuses another's, and still follows the rest of the message", () => {
    const ann = connect('s1', 'ann')
    const own = ['private-user/ann', 'user-notifications/ann', 'user-notification-status/ann']
    expect(subscribe(ann, own)).toMatchObject({ success: true })
    const refused = subscribe(ann, [
      'private-user/bob',
      'user-notifications/bob',
      'user-notification-status/bob',
      'user/bob',
    ])
    expect(refused).toMatchObject({ success: false })
    for (const topic of [
      'private-user/bob',
      'user-notifications/bob',
      'user-notification-status/bob',
    ])
      expect(refused.error).toContain(topic)
    hub.broadcast([
      {
        topics: [
          'private-user/bob',
          'user-notifications/bob',
          'user-notification-status/bob',
          'user/bob',
          'private-user/ann',
        ],
        data: {},
      },
    ])
    expect(broadcasts(ann).map((m) => m.topic)).toEqual(['user/bob', 'private-user/ann'])
  })

  it('refuses a topic past the limit per socket, and an empty or overlong one', () => {
    const ann = connect('s1', 'ann')
    const many = Array.from({ length: MAX_TOPICS_PER_SOCKET }, (_, i) => `t${i}`)
    expect(subscribe(ann, many)).toMatchObject({ success: true })
    expect(subscribe(ann, ['one-more'])).toMatchObject({
      success: false,
      error: expect.stringMatching(/at most/),
    })
    const bob = connect('s2', 'bob')
    expect(subscribe(bob, ['', 'x'.repeat(201)])).toMatchObject({
      success: false,
    })
  })

  it('forgets a closed socket’s topics, and those of a socket gone without a close', () => {
    const ann = connect('s1', 'ann')
    const bob = connect('s2', 'bob')
    subscribe(ann, ['global'])
    subscribe(bob, ['global'])
    hub.closed(ann)
    // Bob's socket vanished with no close event, as when the object restarts.
    sockets = sockets.filter((s) => s !== bob)
    expect(hub.broadcast([{ topics: ['global'], data: {} }])).toBe(0)
    // Nothing left to look up next time.
    const looked = vi.fn(() => [] as RealtimeSocket[])
    ;(hub as any).state.getWebSockets = looked
    hub.broadcast([{ topics: ['global'], data: {} }])
    expect(looked).not.toHaveBeenCalled()
  })

  it('keeps who’s online for a while, and drops a Deactivated Member at once', () => {
    const now = Date.now()
    connect('s1', 'ann', now)
    connect('s2', 'ann', now)
    connect('s3', 'bob', now)
    expect(hub.onlineMembers(now)).toEqual(['ann', 'bob'])
    const looked = vi.spyOn(sockets[0], 'deserializeAttachment')
    connect('s4', 'cy', now)
    expect(hub.onlineMembers(now + ONLINE_MS - 1)).toEqual(['ann', 'bob'])
    expect(looked).not.toHaveBeenCalled()
    expect(hub.onlineMembers(now + ONLINE_MS)).toEqual(['ann', 'bob', 'cy'])
    hub.disconnectUser('bob', 1)
    expect(hub.onlineMembers(now + ONLINE_MS)).toEqual(['ann', 'cy'])
  })

  it("closes a Deactivated User's sockets, and only theirs", () => {
    const first = connect('s1', 'ann')
    const second = connect('s2', 'ann')
    const bob = connect('s3', 'bob')
    subscribe(first, ['global'])
    hub.disconnectUser('ann', 1)
    expect(first.closed?.code).toBe(CLOSE_DEACTIVATED)
    expect(second.closed?.code).toBe(CLOSE_DEACTIVATED)
    expect(bob.closed).toBeUndefined()
  })

  it('preserves the current generation across repeated cleanup and sweeps', () => {
    hub.disconnectUser('ann', 2)
    expect(hub.admits('ann', 1)).toBe(false)
    expect(hub.admits('ann', 2)).toBe(true)
    expect(hub.admits('bob', 0)).toBe(true)

    const fresh = connect('fresh', 'ann', Date.now(), 2)
    hub.disconnectUser('ann', 1)
    hub.disconnectUser('ann', 2)
    expect(fresh.closed).toBeUndefined()

    hub.sweep(Date.now() + 24 * 60 * STALE_MS)
    expect(hub.admits('ann', 1)).toBe(false)
    expect(hub.admits('ann', 2)).toBe(true)
  })

  it('replaces timestamp revocations and disconnects legacy sockets for the deactivated User', () => {
    const db = emptySqlite()
    const now = Date.now()
    db.exec(`create table revocations (
      uid text primary key,
      cutoff integer not null,
      recorded_at integer not null
    ) without rowid;
    insert into revocations values ('ann', ${now}, ${now});
    create table subscriptions (
      topic text not null,
      sid text not null,
      primary key (topic, sid)
    ) without rowid;
    insert into subscriptions values ('global', 'legacy-ann'), ('global', 'legacy-bob')`)
    const connectLegacy = (sid: string, uid: string) => {
      const socket = connect(sid, uid, now)
      socket.serializeAttachment({ sid, uid, seen: now, authorizedAt: now })
      return socket
    }
    const legacy = connectLegacy('legacy-ann', 'ann')
    const otherLegacy = connectLegacy('legacy-bob', 'bob')
    hubDb = db
    hub = hubOver(hubDb)

    expect(hub.admits('ann', 0)).toBe(true)
    const old = connect('old', 'ann', now, 1)
    const fresh = connect('fresh', 'ann', now, 2)
    hub.disconnectUser('ann', 2)
    expect(legacy.closed?.code).toBe(CLOSE_DEACTIVATED)
    expect(otherLegacy.closed).toBeUndefined()
    expect(db.prepare('select sid from subscriptions order by sid').all()).toEqual([
      { sid: 'legacy-bob' },
    ])
    expect(old.closed?.code).toBe(CLOSE_DEACTIVATED)
    expect(fresh.closed).toBeUndefined()
    expect(hub.admits('ann', 1)).toBe(false)
    expect(hub.admits('ann', 2)).toBe(true)
  })

  it('closes sockets with neither a message nor a ping for a minute, and keeps the rest', () => {
    const now = 10 * STALE_MS
    const quiet = connect('s1', 'ann', now - STALE_MS - 1)
    const talking = connect('s2', 'bob', now - STALE_MS - 1)
    send(talking, { type: 'ping' }, now - 1000)
    const pinging = connect('s3', 'cat', now - STALE_MS - 1)
    pinging.pingedAt = now - 1000
    send(quiet, { type: 'subscribe', topics: ['global'] }, now - STALE_MS - 1)
    expect(hub.sweep(now)).toBe(2)
    expect(quiet.closed?.code).toBe(CLOSE_STALE)
    expect(talking.closed).toBeUndefined()
    expect(pinging.closed).toBeUndefined()
    // The closed socket's topics are forgotten.
    expect(hub.broadcast([{ topics: ['global'], data: {} }])).toBe(0)
  })

  it('closes every socket accepted before generations were recorded, however recent', () => {
    const now = Date.now()
    const oldest = connect('oldest', 'ann', now)
    oldest.serializeAttachment({ sid: 'oldest', uid: 'ann', seen: now })
    const older = connect('older', 'bob', now)
    older.serializeAttachment({
      sid: 'older',
      uid: 'bob',
      seen: now,
      authorizedAt: now,
    })
    const current = connect('current', 'cat', now, 0)
    for (const ws of [oldest, older, current]) subscribe(ws, ['global'])
    const subscriptions = hubDb.prepare('select topic, sid from subscriptions order by topic, sid')
    expect(subscriptions.all()).toEqual([
      { topic: 'global', sid: 'current' },
      { topic: 'global', sid: 'older' },
      { topic: 'global', sid: 'oldest' },
    ])

    expect(hub.sweep(now)).toBe(1)
    expect(subscriptions.all()).toEqual([{ topic: 'global', sid: 'current' }])
    expect(oldest.closed?.code).toBe(CLOSE_STALE)
    expect(older.closed?.code).toBe(CLOSE_STALE)
    expect(current.closed).toBeUndefined()
    expect(hub.broadcast([{ topics: ['global'], data: {} }])).toBe(1)
  })
})
