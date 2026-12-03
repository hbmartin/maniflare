import { convertAnswer } from 'common/db/convert'
import { LP_UNITS_ENABLED } from 'common/contract'
import { shuffle } from 'lodash'

import { drizzleAnswer, drizzleMarket } from 'shared/drizzle-liquidity'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { log } from 'shared/utils'

export const drizzleLiquidity = async () => {
  const pg = createSupabaseDirectClient()

  // Markets with pending liquidity of their own, and markets that keep LP
  // shares (usesLpUnits: here, linked cpmm-multi-2 ones) with pending
  // liquidity in any open answer: on those, this phase deploys every bucket
  // (drizzleUnitsMarket). And open markets with a row of its provider's own
  // pending liquidity, however little: a row's last part takes what is
  // left, so none waits on the threshold (getRowDeployAmount). A JSON null
  // pending pool reads as none.
  const data = await pg.manyOrNone<{ id: string }>(
    `select id from contracts where data ->> '$.subsidyPool' > 1e-7
    union
    select c.id from contracts c
    where c.mechanism = 'cpmm-multi-2'
      and c.data ->> '$.shouldAnswersSumToOne' = 1
      and c.resolution is null and c.resolution_time is null
      and exists (
        select 1 from answers a
        where a.contract_id = c.id and a.subsidy_pool > 1e-7
          and a.resolution is null
      )
      and ($1 or exists (
        select 1 from contract_liquidity l
        where l.contract_id = c.id
          and json_type(l.data, '$.shares') is not null
      ))
    union
    select c.id from contracts c
    where c.resolution is null and c.resolution_time is null
      and exists (
        select 1 from contract_liquidity l
        where l.contract_id = c.id
          and json_type(l.data, '$.shares') is not null
          and l.data ->> '$.pending' > 0
      )`,
    [LP_UNITS_ENABLED]
  )
  const contractIds = shuffle(data.map((doc) => doc.id))
  log('found', contractIds.length, 'markets to drizzle')

  // Markets and answers whose liquidity stays pending on this run because
  // their prices haven't settled (common/src/liquidity-drizzle.ts).
  let waiting = 0
  // Markets that keep LP shares, whose answers this phase drizzles too.
  const unitsMarkets: { [contractId: string]: true } = {}

  // One at a time: each is a command, and Users' trades queue behind them.
  // One market that can't be drizzled (a pool the add rejects, a deleted
  // contract) is logged and skipped, so it stops neither the rest nor the
  // per-answer phase below.
  for (const contractId of contractIds) {
    try {
      const { waits, keepsUnits } = await drizzleMarket({ contractId })
      if (waits) waiting++
      if (keepsUnits) unitsMarkets[contractId] = true
    } catch (e) {
      log.error(`drizzleMarket failed for ${contractId}`, { e })
    }
  }

  // A resolved answer has paid out its pool and its subsidy and never pays out
  // again, so nothing goes into it (see drizzleMarket). The answers of a
  // market that keeps LP shares were drizzled with it above, or wait with
  // it.
  const answers = (
    await pg.map(
      `select * from answers where subsidy_pool > 1e-7 and resolution is null`,
      [],
      convertAnswer
    )
  ).filter((a) => !unitsMarkets[a.contractId])

  log('found', answers.length, 'answers to drizzle')

  // Per-answer subsidies (from a per-answer addLiquidity, or an independent answer's share of a
  // whole-market add while it's outside 1%-99%) drizzle here, once every drizzleMarket above has
  // finished. The coordinator orders drizzleAnswer with the API's writes to the same answer (bets,
  // per-answer adds, resolution). An answer's undrizzled subsidy is paid out when it resolves.
  //
  // An answer that can't be drizzled is logged and skipped, like a market
  // above, once per market: a price check that kept failing would fail for
  // every answer of it, on every run.
  const failedMarkets: { [contractId: string]: true } = {}
  for (const answer of answers) {
    try {
      if (await drizzleAnswer({ answerId: answer.id })) waiting++
    } catch (e) {
      if (failedMarkets[answer.contractId]) continue
      failedMarkets[answer.contractId] = true
      log.error(
        `drizzleAnswer failed for ${answer.id} of ${answer.contractId}`,
        { e }
      )
    }
  }

  if (waiting > 0)
    log('left', waiting, 'markets and answers pending until prices settle')
}
