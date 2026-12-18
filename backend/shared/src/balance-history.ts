import { BURN_MANA_USER_ID } from 'common/economy'
import { MINUTE_MS } from 'common/util/time'
import { NOW_MS } from './db/sql'
import { insertSql } from './db/write'
import { JobDeferredError } from './jobs/budget'
import type { JobContext } from './jobs/run-job'
import { createSupabaseDirectClient, type SupabaseDirectClient } from './supabase/init'

const PAGE_SIZE = 150

type Cursor = {
  userId: string
  event?: Pick<BalanceEvent, 'time' | 'source' | 'key'>
  balance: number
}
type BalanceEvent = { time: number; source: number; key: string; delta: number | null }
type State = { cutover_at: number | null; backfill_cursor: string | null; backfill_ready: number }

const readState = (db: SupabaseDirectClient) =>
  db.one<State>(
    `select cutover_at, backfill_cursor, backfill_ready from balance_history_state where id = 1`
  )

export async function needsBalanceHistoryBackfill(db: SupabaseDirectClient) {
  return !(await readState(db)).backfill_ready
}

export async function runBalanceHistoryBackfill(ctx: JobContext) {
  const db = createSupabaseDirectClient()
  await db.none(
    `update balance_history_state
     set cutover_at = ${NOW_MS}, last_time = ${NOW_MS}
     where id = 1 and cutover_at is null`
  )
  const deadline = Math.min(ctx.invocationDeadlineAt ?? Infinity, Date.now() + 4 * MINUTE_MS)
  while (Date.now() + 30_000 < deadline) {
    if (await backfillBalanceHistorySlice(db)) {
      await reseedBalanceHistoryGaps(db)
      return
    }
  }
  throw new JobDeferredError('Balance history backfill will resume from its saved cursor')
}

// The original monthly stand-in used the placement time for older Bets
// without a recorded nonzero fill. Keep that boundary when importing.
export const firstNonzeroFillTimeSql = `coalesce(
  (select min(f.value ->> '$.timestamp') from json_each(b.data, '$.fills') f
   where f.value ->> '$.amount' <> 0), b.created_time)`

/**
 * Import one indexed page of one Member's events. The cursor and the rows
 * it accounts for commit in the same batch. Source rows are fenced at
 * activation even if a later write carries an earlier application timestamp.
 */
export async function backfillBalanceHistorySlice(db: SupabaseDirectClient): Promise<boolean> {
  return await db.tx(async (tx) => {
    const state = await readState(tx)
    if (state.backfill_ready) return true
    if (state.cutover_at == null) throw new Error('Balance history capture has not started')

    const cutover = state.cutover_at
    const cursor = state.backfill_cursor ? (JSON.parse(state.backfill_cursor) as Cursor) : undefined
    const continuing = cursor?.event != null
    const member = await tx.oneOrNone<{
      user_id: string
      balance: number
      first_fill: number | null
    }>(
      `select h.user_id, h.balance,
        (select min(max(b.created_time, ${firstNonzeroFillTimeSql}))
         from contract_bets b
         where b.user_id = h.user_id and b.amount <> 0 and b.created_time < $(cutover)
           and not exists (select 1 from balance_history_fence f where f.source = 3 and f.source_id = b.bet_id))
         as first_fill
       from member_balance_history h
       where h.seed = 1
         and (${continuing ? 'h.user_id = $(user)' : 'h.user_id > $(user)'})
       order by h.user_id limit 1`,
      { user: cursor?.userId ?? '', cutover }
    )

    const commitCursor = async (next: Cursor | null) => {
      tx.assert(
        `select 1 from balance_history_state where id = 1
           and (backfill_ready = 1 or backfill_cursor is not $1)`,
        [state.backfill_cursor]
      )
      await tx.none(
        `update balance_history_state set backfill_cursor = $1, backfill_ready = $2 where id = 1`,
        [next ? JSON.stringify(next) : null, next ? 0 : 1]
      )
    }
    if (!member) {
      await commitCursor(null)
      await tx.none('delete from balance_history_fence where source in (1, 2)')
      return true
    }

    const user = member.user_id
    const limit = Math.min(cutover, member.first_fill ?? cutover)
    const events = await readBalanceEvents(tx, user, limit, cursor?.event)
    let balance = continuing ? cursor.balance : 0
    let uncertain = false
    const rows: { user_id: string; effective_time: number; balance: number | null }[] = []
    if (!continuing) rows.push({ user_id: user, effective_time: 0, balance })
    for (const event of events) {
      if (event.delta == null) {
        rows.push({ user_id: user, effective_time: event.time, balance: null })
        uncertain = true
        break
      }
      balance += event.delta
      rows.push({ user_id: user, effective_time: event.time, balance })
    }

    const previous = events.at(-1)
    const nextEvent = !uncertain && events.length === PAGE_SIZE ? previous : undefined
    if (
      !uncertain &&
      !nextEvent &&
      limit === cutover &&
      Math.round(balance * 1e6) !== Math.round(member.balance * 1e6)
    ) {
      // With no Bet by cutover the reconstructed Balance should reconcile
      // to the seed. Discard the rest of this Member's unverified history.
      await tx.none(
        `delete from member_balance_history where user_id = $1 and effective_time < $2`,
        [user, cutover]
      )
    } else {
      await tx.runStatements(insertSql('member_balance_history', rows))
    }

    await commitCursor({
      userId: user,
      balance,
      event: nextEvent && { time: nextEvent.time, source: nextEvent.source, key: nextEvent.key },
    })
    return false
  })
}

function readBalanceEvents(
  db: SupabaseDirectClient,
  user: string,
  limit: number,
  event?: Cursor['event']
) {
  const pageAfter = (time: string, source: number, key: string) => `
    ${time} >= $(time) and (${time} > $(time)
      or ${source} > $(source) or (${source} = $(source) and ${key} > $(key)))
    and ${time} < $(limit)`
  return db.manyOrNone<BalanceEvent>(
    `select * from (
       select * from (
         select t.created_time as time, 1 as source, t.id as key,
           case when t.category = 'CONTRACT_RESOLUTION_PAYOUT'
             and t.data ->> '$.data.reverted' = 1
             and not exists (
               select 1 from txns undo
               where undo.category = 'CONTRACT_UNDO_RESOLUTION_PAYOUT'
                 and undo.to_id = t.from_id and undo.from_id = t.to_id
                 and undo.data ->> '$.data.revertsTxnId' = t.id
             )
             then null else t.amount end as delta
         from txns t
         where t.to_id = $(user) and t.to_type = 'USER'
           and not (t.to_id = $(burnUser) and t.category = 'MANA_PAYMENT')
           and ${pageAfter('t.created_time', 1, 't.id')}
           and not exists (select 1 from balance_history_fence f where f.source = 1 and f.source_id = t.id)
         order by t.created_time, t.id limit $(pageSize)
       )
       union all
       select * from (
         select t.created_time as time, 2 as source, t.id as key, -t.amount as delta
         from txns t
         where t.from_id = $(user) and t.from_type = 'USER'
           and ${pageAfter('t.created_time', 2, 't.id')}
           and not exists (select 1 from balance_history_fence f where f.source = 1 and f.source_id = t.id)
         order by t.created_time, t.id limit $(pageSize)
       )
       union all
       select * from (
         select l.created_time as time, 3 as source,
           json_array(l.contract_id, l.liquidity_id) as key, -(l.data ->> 'amount') as delta
         from contract_liquidity l
         join contracts c on c.id = l.contract_id
         where l.user_id = $(user) and ${pageAfter('l.created_time', 3, 'json_array(l.contract_id, l.liquidity_id)')}
           and l.created_time > c.created_time
           and l.data ->> 'isAnte' = 1 and l.data ->> 'answerId' is not null
           and l.data ->> 'amount' > 0
           and not exists (select 1 from balance_history_fence f where f.source = 2 and f.source_id = json_array(l.contract_id, l.liquidity_id))
         order by l.created_time, key limit $(pageSize)
       )
     )
     order by time, source, key limit $(pageSize)`,
    {
      user,
      limit,
      pageSize: PAGE_SIZE,
      burnUser: BURN_MANA_USER_ID,
      time: event?.time ?? 0,
      source: event?.source ?? 0,
      key: event?.key ?? '',
    }
  )
}

// A known Balance after a rollback or an untracked write ends its gap.
// This observes today's Balance, leaving the intervening period unavailable.
async function reseedBalanceHistoryGaps(db: SupabaseDirectClient) {
  await db.multi(
    `update balance_history_state set last_time = max(last_time, ${NOW_MS}) where id = 1;
     insert into member_balance_history (user_id, effective_time, balance)
     select u.id, (select last_time from balance_history_state where id = 1), u.balance
     from users u
     join member_balance_history h on h.id = (
       select prior.id from member_balance_history prior where prior.user_id = u.id
       order by prior.effective_time desc, prior.id desc limit 1
     )
     where h.balance is null`
  )
}
