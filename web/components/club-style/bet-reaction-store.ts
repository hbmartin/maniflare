import { BET_REACTIONS, type BetReactionType } from 'common/reaction'

// Reactions on bets (common/reaction), as the page holds them: each
// Member's one emoji on someone else's bet. The bets shown together are
// read in one request, and read again once a read is STALE_MS old.
//
// A tap shows at once. Each bet's writes go one at a time, each sending the
// Member's latest choice, so an earlier write can't land after a later one.
// Once they settle the bet is read again. A read that began before the last
// write settled, or lands while one is waiting, is dropped: it can't undo
// what the Member just did.

type Tally = { counts: Partial<Record<BetReactionType, number>>; mine?: BetReactionType }
type Row = { content_id: string; user_id: string; reaction_type: string }

/** A bet's reactions are read again once they're this old. */
export const STALE_MS = 30_000
const BATCH_MS = 40

type Entry = {
  /** What the server holds, from a read and the writes since. */
  server?: Tally
  /** The Member's choice not yet written: an emoji, or null for none. */
  desired?: BetReactionType | null
  writing: boolean
  /** When the last write settled, on the store's clock. */
  settledAt: number
  /** When the last read applied began, in ms. */
  readAtMs?: number
}

/** The tally with the Member's emoji changed to `type` (or none). */
const choose = (tally: Tally, type: BetReactionType | null): Tally => {
  const counts = { ...tally.counts }
  if (tally.mine) counts[tally.mine] = Math.max(0, (counts[tally.mine] ?? 1) - 1)
  if (type) counts[type] = (counts[type] ?? 0) + 1
  return { counts, mine: type ?? undefined }
}

export function createBetReactionStore(deps: {
  read: (betIds: string[]) => Promise<Row[]>
  write: (betId: string, type: BetReactionType, remove: boolean) => Promise<unknown>
  now?: () => number
  batch?: (run: () => void) => void
}) {
  const now = deps.now ?? (() => Date.now())
  const batch = deps.batch ?? ((run) => void setTimeout(run, BATCH_MS))
  const entries = new Map<string, Entry>()
  const listeners = new Set<() => void>()
  let queued = new Set<string>()
  let scheduled = false
  let me: string | undefined
  let version = 0
  // Orders reads and writes: a read applies only if it began after the
  // bet's last write settled.
  let clock = 0

  const notify = () => {
    version++
    for (const l of listeners) l()
  }
  const entry = (betId: string) => {
    let e = entries.get(betId)
    if (!e) entries.set(betId, (e = { writing: false, settledAt: 0 }))
    return e
  }

  function flush() {
    scheduled = false
    const ids = [...queued]
    queued = new Set()
    if (!ids.length) return
    const startedAt = ++clock
    const startedMs = now()
    const reader = me
    deps.read(ids).then(
      (rows) => {
        if (reader !== me) return
        const read = new Map<string, Tally>(ids.map((id) => [id, { counts: {} }]))
        for (const row of rows) {
          const type = row.reaction_type as BetReactionType
          const tally = read.get(row.content_id)
          if (!tally || !(type in BET_REACTIONS)) continue
          tally.counts[type] = (tally.counts[type] ?? 0) + 1
          if (row.user_id === me) tally.mine = type
        }
        for (const id of ids) {
          const e = entry(id)
          if (e.writing || e.desired !== undefined || startedAt < e.settledAt) continue
          e.server = read.get(id)
          e.readAtMs = startedMs
        }
        notify()
      },
      () => {}
    )
  }

  function read(betId: string, force: boolean) {
    const e = entries.get(betId)
    if (!force && e?.readAtMs !== undefined && now() - e.readAtMs < STALE_MS) return
    queued.add(betId)
    if (!scheduled) {
      scheduled = true
      batch(flush)
    }
  }

  function pump(betId: string, e: Entry) {
    if (e.writing || e.desired === undefined) return
    const want = e.desired
    const have = e.server?.mine
    if ((have ?? null) === want) {
      e.desired = undefined
      notify()
      return
    }
    e.writing = true
    const settle = (ok: boolean) => {
      if (ok) e.server = choose(e.server ?? { counts: {} }, want)
      e.writing = false
      e.settledAt = ++clock
      // Written, or failed with nothing newer waiting: the server's stands.
      if (e.desired === want) e.desired = undefined
      notify()
      if (e.desired !== undefined) pump(betId, e)
      else read(betId, true)
    }
    const sent = want ? deps.write(betId, want, false) : deps.write(betId, have!, true)
    sent.then(
      () => settle(true),
      () => settle(false)
    )
  }

  function tally(betId: string): Tally | undefined {
    const e = entries.get(betId)
    if (!e || e.desired === undefined) return e?.server
    return choose(e.server ?? { counts: {} }, e.desired)
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /** Changes on every update, for useSyncExternalStore. */
    version: () => version,
    /** What a bet shows: the server's tally with the Member's choice. */
    tally,
    /** Reads a bet's reactions, unless they were read in the last STALE_MS. */
    request(betId: string, userId: string | undefined) {
      if (userId !== me) {
        // Whose emoji is whose changes with the Member.
        me = userId
        entries.clear()
        notify()
      }
      read(betId, false)
    },
    /** Sets the Member's emoji on a bet, or clears it if it's the one they have. */
    toggle(betId: string, type: BetReactionType) {
      const e = entry(betId)
      const shown = tally(betId)?.mine
      e.desired = shown === type ? null : type
      notify()
      pump(betId, e)
    },
  }
}
