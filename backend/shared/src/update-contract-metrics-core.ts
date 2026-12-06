import { convertAnswer, convertContract } from 'common/db/convert'
import { LimitBet } from 'common/bet'
import { computeElasticity } from 'common/calculate-metrics'
import { Contract, CPMM, isMultiCpmm } from 'common/contract'
import { hasChanges } from 'common/util/object'
import { DAY_MS, MONTH_MS, WEEK_MS } from 'common/util/time'
import { chunk, groupBy, mapValues, uniq } from 'lodash'
import {
  createSupabaseDirectClient,
  SupabaseDirectClient,
} from 'shared/supabase/init'
import { contractColumnsToSelect, log } from 'shared/utils'
import { computeProbChanges, MonthSource, ProbChanges } from './prob-changes'
import { bulkUpdateAnswers } from './supabase/answers'
import { bulkUpdateData } from './supabase/utils'

// Day and week changes are recomputed from bet history on every run. The month
// change is recomputed only by the daily full run (wholeMonth), which is the
// one run that looks month-ago probabilities up. Every other run leaves each
// stored month change exactly as it is, so between full runs the month change
// is as of the last one.
export async function updateContractMetricsCore(wholeMonth: boolean = false) {
  const pg = createSupabaseDirectClient()
  log('Loading contract data...')
  const since = Date.now() - (wholeMonth ? 32 : 8) * DAY_MS
  const where = `
  where (c.resolution_time is null and c.last_bet_time > $1)
  or c.resolution_time > $1`
  const results = await pg.multi(
    `
    select ${contractColumnsToSelect} from contracts c
    ${where};
    select * from answers a
    where a.contract_id in (
      select id from contracts c
      ${where}
    );
    `,
    [since]
  )
  const allContracts = results[0].map(convertContract)
  const sumToOneContractIds = allContracts
    .filter((c) => isMultiCpmm(c) && c.shouldAnswersSumToOne)
    .map((c) => c.id)
  const answers = results[1].map(convertAnswer)
  const answersByContractId = groupBy(answers, (a) => a.contractId)
  log(`Loaded ${allContracts.length} contracts.`)
  log(`Loaded ${answers.length} answers.`)
  const chunks = chunk(allContracts, 1000)
  let i = 0
  for (const contracts of chunks) {
    const contractIds = contracts.map((c) => c.id)
    const now = Date.now()
    const dayAgo = now - DAY_MS
    const weekAgo = now - WEEK_MS
    const monthAgo = now - MONTH_MS

    log('Loading current contract probabilities...')
    const currentContractProbs = await getCurrentProbs(pg, contractIds)
    const currentAnswerProbs = Object.fromEntries(
      answers.map((a) => [
        a.id,
        {
          resTime: a?.resolutionTime ?? null,
          resProb:
            a?.resolution === 'YES' ? 1 : a?.resolution === 'NO' ? 0 : null,
          poolProb: a.prob ?? 0.5,
        },
      ])
    )

    log('Loading historic contract probabilities...')
    const [dayAgoProbs, weekAgoProbs, monthAgoProbs] = await Promise.all([
      getBetProbsAt(pg, dayAgo, contractIds, sumToOneContractIds),
      getBetProbsAt(pg, weekAgo, contractIds, sumToOneContractIds),
      wholeMonth
        ? getBetProbsAt(pg, monthAgo, contractIds, sumToOneContractIds)
        : Promise.resolve({} as { [key: string]: number }),
    ])
    // Where one market's or answer's month change comes from on this run.
    const monthSource = (
      key: string,
      storedMonthChange: number | undefined
    ): MonthSource =>
      wholeMonth
        ? { kind: 'loaded', monthAgoProb: monthAgoProbs[key] }
        : { kind: 'kept', storedMonthChange }

    log('Loading volume...')
    const volumeAndCount = await getVolumeAndCountSince(pg, dayAgo, contractIds)

    log('Loading unfilled limits...')
    const limits = await getUnfilledLimitOrders(pg, contractIds)

    log('Computing metric updates...')

    const contractUpdates: ({ id: string } & Partial<Contract>)[] = []

    const answerUpdates: { id: string; probChanges: ProbChanges }[] = []

    for (const contract of contracts) {
      let cpmmFields: Partial<CPMM> = {}
      if (contract.mechanism === 'cpmm-1') {
        const { id } = contract
        const { poolProb, resProb, resTime } = currentContractProbs[id]
        const prob = resProb ?? poolProb
        cpmmFields = {
          prob,
          probChanges: computeProbChanges({
            now,
            prob,
            poolProb,
            resolutionTime: resTime,
            dayAgoProb: dayAgoProbs[id],
            weekAgoProb: weekAgoProbs[id],
            month: monthSource(id, contract.probChanges?.month),
          }),
        }
      } else if (isMultiCpmm(contract)) {
        for (const answer of answersByContractId[contract.id] ?? []) {
          const { poolProb, resProb, resTime } =
            contract.shouldAnswersSumToOne && contract.resolutions
              ? {
                  poolProb: currentAnswerProbs[answer.id].poolProb,
                  resProb: (contract.resolutions[answer.id] ?? 0) / 100,
                  resTime: contract.resolutionTime,
                }
              : currentAnswerProbs[answer.id]
          const prob = resProb ?? poolProb
          const key = contract.id + answer.id

          const answerCpmmFields = {
            probChanges: computeProbChanges({
              now,
              prob,
              poolProb,
              resolutionTime: resTime,
              dayAgoProb: dayAgoProbs[key],
              weekAgoProb: weekAgoProbs[key],
              month: monthSource(key, answer.probChanges?.month),
            }),
          }
          if (hasChanges(answer, answerCpmmFields)) {
            answerUpdates.push({
              id: answer.id,
              probChanges: answerCpmmFields.probChanges,
            })
          }
        }
      }
      const elasticity = computeElasticity(limits[contract.id] ?? [], contract)
      const update: Partial<Contract> = {
        volume24Hours: volumeAndCount[contract.id]?.volume ?? 0,
        uniqueBettorCountDay: volumeAndCount[contract.id]?.countDay ?? 0,
        elasticity,
        ...cpmmFields,
      }

      if (hasChanges(contract, update)) {
        contractUpdates.push({ id: contract.id, ...update })
      }
    }

    await bulkUpdateData(pg, 'contracts', contractUpdates)

    i += contracts.length
    log(`Finished ${i}/${allContracts.length} contracts.`)

    log('Writing answer updates...')
    await bulkUpdateAnswers(pg, answerUpdates)

    log('Done.')
  }
}

const getUnfilledLimitOrders = async (
  pg: SupabaseDirectClient,
  contractIds: string[]
) => {
  const unfilledBets = await pg.manyOrNone(
    `select contract_id, data
    from contract_bets
    where data ->> '$.limitProb' > 0
    and contract_bets.is_filled = false
    and contract_bets.is_cancelled = false
    and contract_id in ($1:list)`,
    [contractIds]
  )
  return mapValues(
    groupBy(unfilledBets, (r) => r.contract_id as string),
    (rows) => rows.map((r) => r.data as LimitBet)
  )
}
const getVolumeAndCountSince = async (
  pg: SupabaseDirectClient,
  since: number,
  contractIds: string[]
) => {
  return Object.fromEntries(
    await pg.map(
      `with user_trades as (
         select contract_id, user_id, created_time,
                abs(amount) as volume
         from contract_bets
         where created_time >= $1
           and coalesce(is_redemption, 0) = 0
           and contract_id in ($2:list)
       )
       select contract_id, sum(volume) as volume,
              count(distinct case
                when created_time > $3 then user_id
              end) as count_day
       from user_trades
       group by contract_id`,
      [since, contractIds, Date.now() - DAY_MS],
      (r) => [
        r.contract_id as string,
        {
          volume: Number(r.volume),
          countDay: Number(r.count_day),
        },
      ]
    )
  )
}

// The market's probability from its pool, as getCpmmProbability, and 1 for
// an empty pool.
const poolProb = (yes: number, no: number, p: number) => {
  const yesWeight = (1 - p) * yes + p * no
  return yesWeight === 0 ? 1 : (p * no) / yesWeight
}

const getCurrentProbs = async (
  pg: SupabaseDirectClient,
  contractIds: string[]
) => {
  return Object.fromEntries(
    await pg.map(
      `select
         id, resolution_time as res_time,
         data ->> '$.pool.YES' as pool_yes, data ->> '$.pool.NO' as pool_no,
         data ->> '$.p' as p,
         case when resolution = 'YES' then 1
              when resolution = 'NO' then 0
              when resolution = 'MKT' then resolution_probability
              else null end as res_prob
      from contracts
      where mechanism = 'cpmm-1'
      and id in ($1:list)
      `,
      [contractIds],
      (r) => [
        r.id as string,
        {
          resTime: r.res_time ?? null,
          resProb: r.res_prob ?? null,
          poolProb: poolProb(r.pool_yes, r.pool_no, r.p),
        },
      ]
    )
  )
}

// The probability at `when`: the first bet's prob_before at or after it, or
// else the last bet's prob_after before it. Each lookup is a correlated
// subquery with LIMIT 1, one index seek per (market, answer). Redemptions are
// skipped, except on sums-to-one markets.
const getBetProbsAt = async (
  pg: SupabaseDirectClient,
  when: number,
  contractIds: string[],
  sumToOneContractIds: string[]
) => {
  if (contractIds.length === 0) return {}

  const sumToOneSet = new Set(sumToOneContractIds)

  // Get answer pairs for multi-answer contracts
  const answerRows = await pg.manyOrNone<{
    contract_id: string
    answer_id: string
  }>(
    'SELECT contract_id, id as answer_id FROM answers WHERE contract_id in ($1:list)',
    [contractIds]
  )

  const multiContractIds = new Set(answerRows.map((r) => r.contract_id))
  const binaryIds = contractIds.filter((id) => !multiContractIds.has(id))
  const nonS2OMultiIds = uniq(
    answerRows
      .filter((r) => !sumToOneSet.has(r.contract_id))
      .map((r) => r.contract_id)
  )
  const s2OMultiIds = sumToOneContractIds.filter((id) =>
    multiContractIds.has(id)
  )

  const probAt = (
    contractColumn: string,
    answerMatch: string,
    withRedemptions: boolean
  ) => {
    const bets = `contract_bets where contract_id = ${contractColumn}
      and ${answerMatch}
      ${withRedemptions ? '' : 'and coalesce(is_redemption, 0) = 0'}`
    return `coalesce(
      (select prob_before from ${bets} and created_time >= $1
        order by created_time, rowid limit 1),
      (select prob_after from ${bets} and created_time < $1
        order by created_time desc, rowid desc limit 1)
    )`
  }
  const answerProbs = (ids: string[], withRedemptions: boolean) =>
    pg.map(
      `select * from (
        select a.contract_id, a.id as answer_id,
          ${probAt(
            'a.contract_id',
            'answer_id = a.id',
            withRedemptions
          )} as prob
        from answers a where a.contract_id in ($2:list)
      ) where prob is not null`,
      [when, ids],
      (r) => [r.contract_id + r.answer_id, Number(r.prob)] as [string, number]
    )

  const promises: Promise<[string, number][]>[] = []
  if (nonS2OMultiIds.length > 0)
    promises.push(answerProbs(nonS2OMultiIds, false))
  if (s2OMultiIds.length > 0) promises.push(answerProbs(s2OMultiIds, true))
  if (binaryIds.length > 0) {
    promises.push(
      pg.map(
        `select * from (
          select c.id as contract_id,
            ${probAt('c.id', 'answer_id is null', false)} as prob
          from contracts c where c.id in ($2:list)
        ) where prob is not null`,
        [when, binaryIds],
        (r) => [r.contract_id as string, Number(r.prob)] as [string, number]
      )
    )
  }

  const allResults = await Promise.all(promises)
  return Object.fromEntries(allResults.flat())
}
