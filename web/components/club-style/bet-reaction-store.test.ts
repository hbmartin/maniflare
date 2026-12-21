import { describe, expect, it } from 'vitest'

import type { BetReactionType } from 'common/reaction'
import { createBetReactionStore, STALE_MS } from './bet-reaction-store'

type Row = { content_id: string; user_id: string; reaction_type: string }

// A store over requests the test answers by hand, in any order.
function harness() {
  const reads: { ids: string[]; resolve: (rows: Row[]) => void; reject: () => void }[] = []
  const writes: {
    args: [string, BetReactionType, boolean]
    resolve: () => void
    reject: () => void
  }[] = []
  let time = 1_000_000
  let flush: (() => void) | undefined
  // Retries the store set: run() does nothing once it's cancelled.
  const retries: { run: () => void; ms: number; cancelled: boolean }[] = []
  const store = createBetReactionStore({
    read: (ids) =>
      new Promise((resolve, reject) => reads.push({ ids, resolve, reject: () => reject() })),
    write: (...args) =>
      new Promise<void>((resolve, reject) =>
        writes.push({ args, resolve: () => resolve(), reject: () => reject() })
      ),
    now: () => time,
    batch: (run) => {
      flush = run
    },
    later: (run, ms) => {
      const retry = { run: () => void (retry.cancelled || run()), ms, cancelled: false }
      retries.push(retry)
      return () => {
        retry.cancelled = true
      }
    },
  })
  return {
    store,
    reads,
    writes,
    retries,
    advance: (ms: number) => (time += ms),
    /** Sends the batched read. */
    flush: () => {
      flush?.()
      flush = undefined
    },
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const row = (bet: string, user: string, type: string): Row => ({
  content_id: bet,
  user_id: user,
  reaction_type: type,
})

describe('reactions on bets', () => {
  it('keep a tap a late first read didn’t know about', async () => {
    const { store, reads, writes, flush } = harness()
    store.request('b1', 'me')
    flush()
    store.toggle('b1', 'fire')
    expect(store.tally('b1')).toEqual({ counts: { fire: 1 }, mine: 'fire' })
    writes[0].resolve()
    await settle()
    // The first read, begun before the write, lands after it: dropped.
    reads[0].resolve([row('b1', 'ann', 'clown')])
    await settle()
    expect(store.tally('b1')?.mine).toBe('fire')
    // The read after the write settled is the one that counts.
    flush()
    expect(reads[1].ids).toEqual(['b1'])
    reads[1].resolve([row('b1', 'ann', 'clown'), row('b1', 'me', 'fire')])
    await settle()
    expect(store.tally('b1')).toEqual({ counts: { clown: 1, fire: 1 }, mine: 'fire' })
  })

  it('send one write at a time, and an earlier failure can’t undo a later choice', async () => {
    const { store, reads, writes, flush } = harness()
    store.request('b1', 'me')
    flush()
    reads[0].resolve([])
    await settle()
    store.toggle('b1', 'fire')
    store.toggle('b1', 'brain')
    // The brain waits for the fire's write.
    expect(writes.map((w) => w.args)).toEqual([['b1', 'fire', false]])
    expect(store.tally('b1')?.mine).toBe('brain')
    writes[0].reject()
    await settle()
    expect(store.tally('b1')?.mine).toBe('brain')
    // The fire may have landed: the bet is read before the brain is sent.
    expect(writes).toHaveLength(1)
    flush()
    reads[1].resolve([row('b1', 'me', 'fire')])
    await settle()
    expect(store.tally('b1')?.mine).toBe('brain')
    expect(writes[1].args).toEqual(['b1', 'brain', false])
    writes[1].resolve()
    await settle()
    // The brain replaced the fire that landed.
    expect(store.tally('b1')).toEqual({ counts: { fire: 0, brain: 1 }, mine: 'brain' })
  })

  it('go back to the server’s after a failed write, and clear with a remove', async () => {
    const { store, reads, writes, flush } = harness()
    store.request('b1', 'me')
    flush()
    reads[0].resolve([row('b1', 'me', 'salute')])
    await settle()
    store.toggle('b1', 'fire')
    writes[0].reject()
    await settle()
    expect(store.tally('b1')?.mine).toBe('salute')
    store.toggle('b1', 'salute')
    expect(store.tally('b1')).toEqual({ counts: { salute: 0 }, mine: undefined })
    // The failed write is checked on first: the server still has the salute.
    flush()
    reads[1].resolve([row('b1', 'me', 'salute')])
    await settle()
    expect(writes[1].args).toEqual(['b1', 'salute', true])
    expect(store.tally('b1')).toEqual({ counts: { salute: 0 }, mine: undefined })
  })

  it('are read again once stale, not before', async () => {
    const { store, reads, flush, advance } = harness()
    store.request('b1', 'me')
    flush()
    reads[0].resolve([])
    await settle()
    advance(STALE_MS - 1)
    store.request('b1', 'me')
    flush()
    expect(reads).toHaveLength(1)
    advance(1)
    store.request('b1', 'me')
    flush()
    expect(reads).toHaveLength(2)
    reads[1].resolve([row('b1', 'bo', 'fire')])
    await settle()
    expect(store.tally('b1')).toEqual({ counts: { fire: 1 } })
  })

  it('drop a read older than one already applied', async () => {
    const { store, reads, flush } = harness()
    store.request('b1', 'me')
    flush()
    // Shown again before the first read lands: a second read starts.
    store.request('b1', 'me')
    flush()
    reads[1].resolve([row('b1', 'bo', 'fire')])
    await settle()
    reads[0].resolve([])
    await settle()
    expect(store.tally('b1')).toEqual({ counts: { fire: 1 } })
  })

  it('remove a reaction whose add landed though its answer was lost', async () => {
    const { store, reads, writes, flush } = harness()
    store.request('b1', 'me')
    flush()
    reads[0].resolve([])
    await settle()
    store.toggle('b1', 'fire')
    store.toggle('b1', 'fire')
    expect(store.tally('b1')?.mine).toBeUndefined()
    // The add commits, but its answer is lost.
    writes[0].reject()
    await settle()
    expect(writes).toHaveLength(1)
    flush()
    reads[1].resolve([row('b1', 'me', 'fire')])
    await settle()
    expect(writes[1].args).toEqual(['b1', 'fire', true])
    writes[1].resolve()
    await settle()
    expect(store.tally('b1')).toEqual({ counts: { fire: 0 }, mine: undefined })
  })

  it('ask about at most 38 bets a request', () => {
    const { store, reads, flush } = harness()
    const ids = Array.from({ length: 550 }, (_, i) => `bet-${i}`)
    for (const id of ids) store.request(id, 'me')
    flush()
    expect(reads).toHaveLength(Math.ceil(550 / 38))
    expect(Math.max(...reads.map((r) => r.ids.length))).toBe(38)
    expect(reads.flatMap((r) => r.ids)).toEqual(ids)
  })

  it('try the check after a lost answer again until it lands, then send what waits', async () => {
    const { store, reads, writes, retries, flush } = harness()
    store.request('b1', 'me')
    flush()
    reads[0].resolve([])
    await settle()
    store.toggle('b1', 'fire')
    store.toggle('b1', 'brain')
    writes[0].reject()
    await settle()
    // The check fails too, twice: it's tried again, waiting longer.
    flush()
    reads[1].reject()
    await settle()
    expect(retries.map((r) => r.ms)).toEqual([2000])
    retries[0].run()
    flush()
    reads[2].reject()
    await settle()
    expect(retries.map((r) => r.ms)).toEqual([2000, 4000])
    expect(writes).toHaveLength(1)
    expect(store.tally('b1')?.mine).toBe('brain')
    // The connection is back: the brain goes out.
    retries[1].run()
    flush()
    reads[3].resolve([])
    await settle()
    expect(writes[1].args).toEqual(['b1', 'brain', false])
  })

  it('check once at a time however often the Member taps, and keep their last choice', async () => {
    const { store, reads, writes, retries, flush } = harness()
    store.request('b1', 'me')
    flush()
    reads[0].resolve([])
    await settle()
    store.toggle('b1', 'fire')
    store.toggle('b1', 'brain')
    writes[0].reject()
    await settle()
    // Tapping while the check is out asks for no other.
    store.toggle('b1', 'clown')
    store.toggle('b1', 'salute')
    flush()
    expect(reads).toHaveLength(2)
    reads[1].reject()
    await settle()
    expect(retries).toHaveLength(1)
    // Nor while it waits to be tried again.
    store.toggle('b1', 'fire')
    flush()
    expect(reads).toHaveLength(2)
    retries[0].run()
    flush()
    expect(reads).toHaveLength(3)
    reads[2].resolve([])
    await settle()
    expect(writes[1].args).toEqual(['b1', 'fire', false])
    expect(retries).toHaveLength(1)
  })

  // A failed write, and its check failing too: a retry waits.
  async function retryWaiting(h: ReturnType<typeof harness>, betId = 'b1') {
    const { store, reads, writes, retries, flush } = h
    const release = store.request(betId, 'me')
    flush()
    reads[reads.length - 1].resolve([])
    await settle()
    store.toggle(betId, 'fire')
    store.toggle(betId, 'brain')
    writes[writes.length - 1].reject()
    await settle()
    flush()
    reads[reads.length - 1].reject()
    await settle()
    expect(retries.filter((r) => !r.cancelled)).toHaveLength(1)
    return release
  }

  it('stop checking once no bet is shown, and check again when it is', async () => {
    const h = harness()
    const { store, reads, writes, retries, flush } = h
    const leave = await retryWaiting(h)
    // The Member leaves before the retry.
    leave()
    retries[0].run()
    flush()
    expect(reads).toHaveLength(2)
    // Back on the page: the bet is checked at once, though read just now.
    store.request('b1', 'me')
    flush()
    expect(reads).toHaveLength(3)
    reads[2].resolve([row('b1', 'me', 'fire')])
    await settle()
    expect(writes[1].args).toEqual(['b1', 'brain', false])
  })

  it('stop checking a bet no row shows, though another bet stays shown', async () => {
    const h = harness()
    const { store, reads, retries, flush } = h
    const other = store.request('b2', 'me')
    const leave = await retryWaiting(h)
    leave()
    expect(retries[0].cancelled).toBe(true)
    retries[0].run()
    flush()
    expect(reads.flatMap((r) => r.ids).filter((id) => id === 'b1')).toHaveLength(2)
    other()
  })

  it('check at once when the bet is shown again before its retry', async () => {
    const h = harness()
    const { store, reads, flush } = h
    const leave = await retryWaiting(h)
    leave()
    // Shown again before the retry was due.
    store.request('b1', 'me')
    flush()
    expect(reads).toHaveLength(3)
    expect(reads[2].ids).toEqual(['b1'])
  })

  it('keep checking while another row still shows the bet', async () => {
    const h = harness()
    const { store, retries } = h
    const second = store.request('b1', 'me')
    const first = await retryWaiting(h)
    first()
    expect(retries[0].cancelled).toBe(false)
    second()
    expect(retries[0].cancelled).toBe(true)
  })
})
