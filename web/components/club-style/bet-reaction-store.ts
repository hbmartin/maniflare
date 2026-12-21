import { BET_REACTIONS, type BetReactionType } from 'common/reaction'

// Reactions on bets (common/reaction), as the page holds them: each
// Member's one emoji on someone else's bet. The bets shown together are
// read in one request, and read again once a read is STALE_MS old.
//
// A tap shows at once. Each bet's writes go one at a time, each sending the
// Member's latest choice, so an earlier write can't land after a later one.
// Once they settle the bet is read again. A read that began before the last
// write settled, or lands while one is waiting, is dropped: it can't undo
// what the Member just did. Nor can a read older than one already applied.
// A failed write may still have landed, so the bet is checked (read) before
// anything more is sent: one check at a time, read again after a failure,
// waiting longer each time, while the bet is shown (`show`, until its last
// row calls what it returns). The Member's latest choice waits for it, and
// showing the bet again checks at once.

type Tally = { counts: Partial<Record<BetReactionType, number>>; mine?: BetReactionType }
type Row = { content_id: string; user_id: string; reaction_type: string }

/** A bet's reactions are read again once they're this old. */
export const STALE_MS = 30_000
const BATCH_MS = 40
// Bets a request asks about at most, as use-batched-getter does: the ids
// ride in the URL, which a Worker caps at 16 KB.
const MAX_IDS = 38
// After a failed write, a read that fails is tried again this long after,
// doubling up to RETRY_MAX_MS.
const RETRY_MS = 2000
const RETRY_MAX_MS = 30_000

type Entry = {
  /** What the server holds, from a read and the writes since. */
  server?: Tally
  /** The Member's choice not yet written: an emoji, or null for none. */
  desired?: BetReactionType | null
  writing: boolean
  /** When the last write settled, on the store's clock. */
  settledAt: number
  /** When the last read applied began, on the store's clock. */
  readFrom: number
  /** A write failed, and may have landed anyway: read before sending more. */
  unsure: boolean
  /** Checks failed in a row while unsure. */
  retries: number
  /** The clock when a check was asked for, while it's out; 0 for none. */
  checking: number
  /** A failed check will be tried again: cancels that. */
  retry?: () => void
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
  /** Runs `run` in `ms`; what it returns cancels that. */
  later?: (run: () => void, ms: number) => () => void
}) {
  const now = deps.now ?? (() => Date.now())
  const batch = deps.batch ?? ((run) => void setTimeout(run, BATCH_MS))
  const later =
    deps.later ??
    ((run, ms) => {
      const timer = setTimeout(run, ms)
      return () => clearTimeout(timer)
    })
  const entries = new Map<string, Entry>()
  // How many rows show each bet.
  const shown = new Map<string, number>()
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
    if (!e) {
      e = {
        writing: false,
        settledAt: 0,
        readFrom: 0,
        unsure: false,
        retries: 0,
        checking: 0,
      }
      entries.set(betId, e)
    }
    return e
  }

  function flush() {
    scheduled = false
    const ids = [...queued]
    queued = new Set()
    for (let i = 0; i < ids.length; i += MAX_IDS) readBets(ids.slice(i, i + MAX_IDS))
  }

  function readBets(ids: string[]) {
    const startedAt = ++clock
    const startedMs = now()
    const reader = me
    // The check asked for before this read began is this read, whatever it brings.
    const settled = () => {
      for (const id of ids) {
        const e = entries.get(id)
        if (e?.checking && e.checking < startedAt) e.checking = 0
      }
    }
    deps.read(ids).then(
      (rows) => {
        if (reader !== me) return
        settled()
        const read = new Map<string, Tally>(ids.map((id) => [id, { counts: {} }]))
        for (const row of rows) {
          const type = row.reaction_type as BetReactionType
          const tally = read.get(row.content_id)
          if (!tally || !(type in BET_REACTIONS)) continue
          tally.counts[type] = (tally.counts[type] ?? 0) + 1
          if (row.user_id === me) tally.mine = type
        }
        const reconciled: [string, Entry][] = []
        for (const id of ids) {
          const e = entry(id)
          if (e.writing || startedAt < e.settledAt || startedAt < e.readFrom) continue
          // A choice waiting stands over a read, unless the read is what it
          // waits for: what a failed write left on the server.
          if (e.desired !== undefined && !e.unsure) continue
          e.server = read.get(id)
          e.readAtMs = startedMs
          e.readFrom = startedAt
          if (e.unsure) {
            e.unsure = false
            e.retries = 0
            reconciled.push([id, e])
          }
        }
        notify()
        for (const [id, e] of reconciled) pump(id, e)
      },
      () => {
        if (reader !== me) return
        settled()
        // What a failed write left is still unknown: check again, so a choice
        // waiting on it goes out once the connection is back. One retry at a
        // time, and none once the bet isn't shown: showing it checks again.
        for (const id of ids) {
          const e = entries.get(id)
          if (!e?.unsure || e.checking || e.retry || !shown.get(id)) continue
          const wait = Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** e.retries++)
          e.retry = later(() => {
            e.retry = undefined
            if (entries.get(id) === e && e.unsure && shown.get(id)) check(id, e)
          }, wait)
        }
      }
    )
  }

  // Reads the bet to learn what a failed write left, unless a check is
  // already out or waiting to be tried again.
  function check(betId: string, e: Entry) {
    if (e.checking || e.retry) return
    e.checking = ++clock
    read(betId, true)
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
    // What's on the server is unknown: find out before deciding what to send.
    if (e.unsure) return check(betId, e)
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
      // Its answer was lost, not necessarily the write.
      else e.unsure = true
      e.writing = false
      e.settledAt = ++clock
      // Written, or failed with nothing newer waiting: the server's stands.
      if (e.desired === want) e.desired = undefined
      notify()
      if (e.desired !== undefined) pump(betId, e)
      else if (e.unsure) check(betId, e)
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

  // Reads the bet if it was last read a while ago, or if a failed write left
  // it unknown and no check is out or waiting.
  function refresh(betId: string) {
    const e = entries.get(betId)
    if (e?.unsure) check(betId, e)
    else read(betId, false)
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
    refresh,
    /**
     * A row shows the bet: reads its reactions as `refresh` does. Call what
     * it returns once the row no longer shows it.
     */
    show(betId: string, userId: string | undefined) {
      if (userId !== me) {
        // Whose emoji is whose changes with the Member.
        me = userId
        for (const e of entries.values()) e.retry?.()
        entries.clear()
        notify()
      }
      shown.set(betId, (shown.get(betId) ?? 0) + 1)
      refresh(betId)
      let shows = true
      return () => {
        if (!shows) return
        shows = false
        const rows = (shown.get(betId) ?? 1) - 1
        if (rows) return void shown.set(betId, rows)
        shown.delete(betId)
        // No row shows it: no more retries, and showing it checks at once.
        const left = entries.get(betId)
        left?.retry?.()
        if (left) left.retry = undefined
      }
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
