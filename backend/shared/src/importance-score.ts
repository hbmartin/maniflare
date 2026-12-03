import {
  BountiedQuestionContract,
  Contract,
  isMarketRanked,
} from 'common/contract'
import { floatingEqual, logit } from 'common/util/math'
import {
  DAY_MS,
  HOUR_MS,
  MINUTE_MS,
  MONTH_MS,
  WEEK_MS,
  YEAR_MS,
} from 'common/util/time'
import { clamp, sortBy } from 'lodash'
import {
  SupabaseDirectClient,
  SupabaseDirectClientTimeout,
} from 'shared/supabase/init'
import { getRecentContractLikes } from 'shared/supabase/likes'
import { log, prefixedContractColumnsToSelect } from 'shared/utils'

import { convertContract } from 'common/supabase/contracts'
import { bulkUpdate } from 'shared/supabase/utils'

export const IMPORTANCE_MINUTE_INTERVAL = 2
export const MIN_IMPORTANCE_SCORE = 0.1

// The batch score write races with other multi-row contracts writers (metrics
// updates) and deadlocks a few times a day (40P01).
// Take the row locks in id order up front so two id-ordered writers can never
// cycle; the plain bulkUpdate acquires them in join order instead.
const updateContractScores = async (
  pg: SupabaseDirectClientTimeout,
  updates: {
    id: string
    importance_score: number
    freshness_score: number
    daily_score: number
  }[]
) => {
  if (!updates.length) return
  await pg.tx(async (tx) => {
    // .any, NOT .none: the lock select returns one row per contract, and
    // pg-promise's none() rejects on any returned row ("No return data was
    // expected"), which aborted the transaction before the score write.
    await tx.any(
      `select 1 from contracts where id in ($1:csv) order by id for update`,
      [updates.map((u) => u.id)]
    )
    await bulkUpdate(tx, 'contracts', ['id'], updates)
  })
}

const isDeadlock = (error: unknown) =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: unknown }).code === '40P01'

export async function calculateImportanceScore(
  pg: SupabaseDirectClientTimeout,
  readOnly = false,
  rescoreAll = false
) {
  const now = Date.now()
  log('Calculating importance scores')
  const hourAgo = now - HOUR_MS
  const dayAgo = now - DAY_MS
  const weekAgo = now - 7 * DAY_MS
  const select = (whereClause: string) => `
    select ${prefixedContractColumnsToSelect},
           case when count(a.prob) > 0 then json_agg(a.prob) end as answer_probs
    from contracts c
    left join answers a on c.id = a.contract_id
    ${whereClause}
    group by c.id
       `
  const convertRow = (row: any) => {
    const { answer_probs, ...rest } = row
    const contractData = {
      answers: answer_probs?.map((p: number) => ({ prob: p as number })) ?? [],
      ...rest,
    }
    return convertContract(contractData)
  }
  const activeContracts = await pg.map(
    select(
      'where last_bet_time > millis_to_ts($1) or last_comment_time > millis_to_ts($1)'
    ),
    [now - IMPORTANCE_MINUTE_INTERVAL * MINUTE_MS],
    convertRow
  )
  // We have to downgrade previously active contracts to allow the new ones to bubble up
  const previouslyActiveContracts = await pg.map(
    select(
      'where importance_score > $1 or freshness_score > $1 or c.resolution_time is null'
    ),
    [MIN_IMPORTANCE_SCORE],
    convertRow
  )

  const activeContractIds = activeContracts.map((c) => c.id)
  const previouslyActiveContractsFiltered = (
    previouslyActiveContracts ?? []
  ).filter((c) => !activeContractIds.includes(c.id))

  const contracts = activeContracts.concat(previouslyActiveContractsFiltered)
  const contractIds = contracts.map((c) => c.id)

  log(
    `Found ${contracts.length} contracts to score`,
    'including',
    previouslyActiveContracts.length,
    'previously active contracts'
  )

  const todayDiscussion = await getTodayDiscussion(pg)
  const todayLikesByContract = await getRecentContractLikes(pg, dayAgo)
  const thisWeekLikesByContract = await getRecentContractLikes(pg, weekAgo)

  const todayTradersByContract = {
    ...(await getContractTraders(pg, dayAgo, contractIds)),
    ...(await getContractVoters(pg, dayAgo, contractIds)),
  }

  const hourAgoTradersByContract = {
    ...(await getContractTraders(pg, hourAgo, contractIds)),
    ...(await getContractVoters(pg, hourAgo, contractIds)),
  }

  const thisWeekTradersByContract = {
    ...(await getContractTraders(pg, weekAgo, contractIds)),
    ...(await getContractVoters(pg, weekAgo, contractIds)),
  }

  const contractsWithUpdates: Contract[] = []
  const marketComponents: Record<string, any>[] = []

  for (const contract of contracts) {
    const {
      importanceScore,
      freshnessScore,
      dailyScore,
      rawMarketImportanceBreakdown,
    } = computeContractScores(
      now,
      contract,
      todayDiscussion[contract.id] ?? 0,
      todayLikesByContract[contract.id] ?? 0,
      thisWeekLikesByContract[contract.id] ?? 0,
      todayTradersByContract[contract.id] ?? 0,
      hourAgoTradersByContract[contract.id] ?? 0,
      thisWeekTradersByContract[contract.id] ?? 0
    )

    if (isNaN(dailyScore)) {
      log.error('NaN daily score for contract ' + contract.id)
    }
    if (isNaN(freshnessScore)) {
      log.error('NaN freshness score for contract ' + contract.id)
    }
    if (isNaN(importanceScore)) {
      log.error('NaN importance score for contract ' + contract.id)
    }

    const epsilon = 0.01
    // NOTE: These scores aren't updated in firestore, so are never accurate in the data blob
    if (
      rescoreAll ||
      !floatingEqual(importanceScore, contract.importanceScore, epsilon) ||
      !floatingEqual(freshnessScore, contract.freshnessScore, epsilon) ||
      !floatingEqual(dailyScore, contract.dailyScore, epsilon)
    ) {
      contract.importanceScore = importanceScore
      contract.freshnessScore = freshnessScore
      contract.dailyScore = dailyScore
      contractsWithUpdates.push(contract)
      marketComponents.push(rawMarketImportanceBreakdown)
    }
  }

  // sort in descending order by score
  contractsWithUpdates.sort((a, b) => b.importanceScore - a.importanceScore)

  log('Found', contractsWithUpdates.length, 'contracts to update')

  if (
    contractsWithUpdates.filter(
      (c) => c.importanceScore < 0 || c.importanceScore > 1
    ).length !== 0
  )
    log('WARNING: some scores are out of bounds')

  if (rescoreAll) {
    log('')
    log('Top 30 contracts by score')

    const topContracts = contractsWithUpdates.slice(0, 40).map((contract) => {
      const breakdown =
        marketComponents.find((mc) => mc.contractId === contract.id) || {}
      return {
        Question: contract.question.slice(0, 60),
        Total: contract.importanceScore.toFixed(2),
        '24h vol': breakdown.volume24HoursComponent?.toFixed(2) || '',
        'Trader hourly': breakdown.traderHourComponent?.toFixed(2) || '',
        Today: breakdown.todayScoreComponent?.toFixed(2) || '',
        'Poll Newness': breakdown.newness?.toFixed(2) || '',
        Closing: breakdown.closingSoonnnessComponent?.toFixed(2) || '',
        Comments: breakdown.commentScore?.toFixed(2) || '',
        Week: breakdown.thisWeekScoreComponent?.toFixed(2) || '',
        Ranked: breakdown.rankedScore?.toFixed(2) || '',
        'Total Traders': contract.uniqueBettorCount || '',
        Resolved: contract.isResolved ? 'Yes' : 'No',
      }
    })

    console.table(topContracts)
    log('')
    log('Bottom 5 contracts by score')
    contractsWithUpdates
      .slice()
      .reverse()
      .slice(0, 5)
      .forEach((contract) => {
        log(contract.importanceScore, contract.question)
      })

    // Sort in descending order by freshness
    const freshest = sortBy(
      contractsWithUpdates,
      (c) => -1 * (c.freshnessScore ?? 0)
    )
    log('')
    log('Top 30 contracts by freshness')

    const freshestContracts = freshest.slice(0, 40).map((contract) => {
      const breakdown =
        marketComponents.find((mc) => mc.contractId === contract.id) || {}
      return {
        Question: contract.question.slice(0, 60),
        'Fresh Score': contract.freshnessScore.toFixed(2),
        '24h volume': breakdown.freshVolume24h?.toFixed(2) || '',
        Today: breakdown.freshTodayScore?.toFixed(2) || '',
        'Last Updated': breakdown.freshLastUpdated?.toFixed(2) || '',
        Ranked: breakdown.rankedScore?.toFixed(2) || '',
      }
    })

    console.table(freshestContracts)
    log('')
    log('Bottom 5 contracts by freshness')
    freshest
      .slice()
      .reverse()
      .slice(0, 5)
      .forEach((contract) => {
        log(contract.freshnessScore, contract.question)
      })
  }

  if (!readOnly) {
    const updates = sortBy(
      contractsWithUpdates
        .filter(
          (c) =>
            Number.isFinite(c.importanceScore) &&
            Number.isFinite(c.freshnessScore) &&
            Number.isFinite(c.dailyScore)
        )
        .map((contract) => ({
          id: contract.id,
          importance_score: contract.importanceScore,
          freshness_score: contract.freshnessScore,
          daily_score: contract.dailyScore,
        })),
      'id'
    )
    log('Updating', updates.length, 'contracts')
    try {
      await updateContractScores(pg, updates)
    } catch (error) {
      if (!isDeadlock(error)) throw error
      // A writer with a different lock order beat us; back off with jitter so
      // we don't re-collide in lockstep, and let a second loss crash the job
      // (that is a real signal, not a race).
      log.warn('contract score update lost a deadlock race, retrying once')
      await new Promise((resolve) =>
        setTimeout(resolve, 250 + Math.random() * 500)
      )
      await updateContractScores(pg, updates)
    }
  }
}

// One independent person's discussion signal per market per day. Repeated
// comments cannot stack.
export const getTodayDiscussion = async (pg: SupabaseDirectClient) => {
  const counts = await pg.manyOrNone<{ contract_id: string; n: number }>(`
    with activity as (
      select cc.contract_id,cc.user_id from contract_comments cc
      where cc.created_time>=now()-interval '1 day'
        and not coalesce((cc.data->>'deleted')::boolean,false)
        and not coalesce((cc.data->>'hidden')::boolean,false)
    )
    select a.contract_id,count(distinct a.user_id)::int as n from activity a
    join contracts c on c.id=a.contract_id join users u on u.id=a.user_id
    where a.user_id<>c.creator_id and not u.is_bot and c.visibility='public'
      and not coalesce((c.data->>'deleted')::boolean,false)
    group by a.contract_id`)
  return Object.fromEntries(counts.map((c) => [c.contract_id, Number(c.n)]))
}

export const mergeCounts = (...sources: [string, number][][]) => {
  const totals: Record<string, number> = {}
  for (const [id, n] of sources.flat())
    if (Number.isFinite(n)) totals[id] = (totals[id] ?? 0) + n
  return totals
}

export const getContractTraders = async (
  pg: SupabaseDirectClient,
  since: number,
  inContractIds: string[]
) => {
  return Object.fromEntries(
    await pg.map(
      `with user_trades as (
         select contract_id, user_id
         from contract_bets
         where created_time >= millis_to_ts($1)
           and contract_id = any($2)
       )
       select ut.contract_id, count(distinct ut.user_id)::int as n
       from user_trades ut
       join users u on ut.user_id = u.id
       where u.is_bot = false
       group by ut.contract_id`,
      [since, inContractIds],
      (r) => [r.contract_id as string, r.n as number]
    )
  )
}

export const getContractVoters = async (
  pg: SupabaseDirectClient,
  since: number,
  inContractIds: string[]
) => {
  return Object.fromEntries(
    await pg.map(
      `select cb.contract_id, count(distinct cb.user_id)::int as n
       from votes cb
                join users u on cb.user_id = u.id
       where cb.created_time >= millis_to_ts($1)
         and u.is_bot = false
          and cb.contract_id = ANY(ARRAY[$2])
       group by cb.contract_id`,
      [since, inContractIds],
      (r) => [r.contract_id as string, r.n as number]
    )
  )
}

export const computeContractScores = (
  now: number,
  contract: Contract,
  commentsToday: number,
  likesToday: number,
  likesWeek: number,
  tradersToday: number,
  traderHour: number,
  tradersWeek: number
) => {
  const todayScore = likesToday + tradersToday
  const thisWeekScore = likesWeek + tradersWeek
  const wasCreatedToday = contract.createdTime > now - DAY_MS
  const homePageScoreAdjustment = getActiveHomePageScoreAdjustment(
    contract,
    now
  )

  const { createdTime, closeTime, isResolved, outcomeType, resolutionTime } =
    contract
  const commentScore = commentsToday
    ? normalize(Math.log10(1 + commentsToday), Math.log10(50))
    : 0

  const newness =
    !isResolved && wasCreatedToday
      ? normalize(24 - (now - createdTime) / (1000 * 60 * 60), 24)
      : 0

  const closingSoonnness =
    !wasCreatedToday &&
    !isResolved &&
    closeTime &&
    closeTime > now &&
    outcomeType !== 'STONK'
      ? closeTime <= now + DAY_MS
        ? 1
        : closeTime <= now + WEEK_MS
        ? 0.8
        : closeTime <= now + MONTH_MS
        ? 0.5
        : closeTime <= now + MONTH_MS * 3
        ? 0.25
        : closeTime <= now + YEAR_MS
        ? 0.1
        : 0
      : 0

  let dailyScore = 0
  let logOddsChange = 0

  if (contract.mechanism === 'cpmm-1' && !wasCreatedToday) {
    const { prob, probChanges } = contract
    const yesterdayProb = clamp(prob - probChanges.day, 0.01, 0.99)
    const todayProb = clamp(prob, 0.01, 0.99)
    logOddsChange = Math.abs(logit(yesterdayProb) - logit(todayProb))
    dailyScore = Math.log(thisWeekScore + 1) * logOddsChange
  }

  if (isResolved && resolutionTime) {
    const timeSinceResolution = now - resolutionTime
    const daysSinceResolution = timeSinceResolution / DAY_MS

    if (daysSinceResolution > 7) {
      // For markets resolved over a week ago, importance is based purely on trader count
      // Use the total unique bettor count from the contract
      const traderScore = clamp(
        normalize(
          Math.log10(contract.uniqueBettorCount + 1),
          Math.log10(20_000)
        ),
        0,
        1
      )
      const importanceScore = applyHomePageScoreAdjustment(
        traderScore * MIN_IMPORTANCE_SCORE,
        homePageScoreAdjustment
      )
      const freshnessScore = applyHomePageScoreAdjustment(
        0,
        homePageScoreAdjustment
      )

      return {
        todayScore,
        thisWeekScore,
        freshnessScore,
        dailyScore: 0,
        importanceScore,
        logOddsChange: 0,
        rawMarketImportanceBreakdown: {
          contractId: contract.id,
          resolvedTraderBonus: traderScore,
          homePageScoreAdjustment,
        },
      }
    }
  }

  const volume24HoursComponent =
    3 * normalize(Math.log10(contract.volume24Hours + 1), 5)
  const traderHourComponent = 3 * normalize(traderHour, 25)
  const todayScoreComponent = 2 * normalize(todayScore, 100)
  const closingSoonnnessComponent = closingSoonnness
  const commentScoreComponent = commentScore * 2
  const thisWeekScoreComponent = normalize(thisWeekScore, 1000)
  const rankedScore = isMarketRanked(contract) ? 0 : -1
  const computedRawMarketImportance =
    volume24HoursComponent +
    traderHourComponent +
    todayScoreComponent +
    closingSoonnnessComponent +
    commentScoreComponent +
    thisWeekScoreComponent +
    rankedScore

  const newnessComponent = newness
  const rawPollImportance =
    2 * normalize(traderHour, 20) +
    2 * normalize(todayScore, 100) +
    newnessComponent +
    commentScore +
    normalize(thisWeekScore, 200)

  const importanceScore =
    outcomeType === 'BOUNTIED_QUESTION'
      ? bountiedImportanceScore(contract, newness, commentScore)
      : outcomeType === 'POLL'
      ? normalize(rawPollImportance, 5)
      : normalize(computedRawMarketImportance, 5)

  // Calculate freshness components
  const todayRatio = todayScore / (thisWeekScore - todayScore + 1)
  const hourRatio = traderHour / (thisWeekScore - traderHour + 1)
  const freshnessFactor = clamp((todayRatio + 5 * hourRatio) / 5, 0.05, 1) // Reduced multiplier for hourRatio

  const freshVolume24h =
    (contract.volume24Hours / (contract.volume + 1)) *
    normalize(Math.log10(contract.volume24Hours + 1), 5)
  const freshTodayScore = normalize(todayScore, 10)
  const freshLastUpdated =
    normalize(0.05 - (now - contract.lastUpdatedTime) / DAY_MS, 0.05) / 2

  const rawMarketFreshness =
    freshVolume24h + freshTodayScore + freshLastUpdated + rankedScore

  const rawMarketImportanceBreakdown = {
    contractId: contract.id,
    volume24HoursComponent,
    traderHourComponent,
    todayScoreComponent,
    closingSoonnnessComponent,
    commentScore: commentScoreComponent,
    thisWeekScoreComponent,
    rankedScore,
    // Freshness components
    freshVolume24h,
    freshTodayScore,
    freshLastUpdated,
    // Poll components
    newness: newnessComponent,
    homePageScoreAdjustment,
  }

  const baseFreshnessScore =
    outcomeType === 'POLL' || outcomeType === 'BOUNTIED_QUESTION'
      ? freshnessFactor * importanceScore
      : normalize(rawMarketFreshness, 3)
  const freshnessScore = applyHomePageScoreAdjustment(
    baseFreshnessScore,
    homePageScoreAdjustment
  )
  const adjustedImportanceScore = applyHomePageScoreAdjustment(
    importanceScore,
    homePageScoreAdjustment
  )

  return {
    todayScore,
    thisWeekScore,
    freshnessScore,
    dailyScore,
    importanceScore: adjustedImportanceScore,
    logOddsChange,
    rawMarketImportanceBreakdown,
  }
}

const getActiveHomePageScoreAdjustment = (contract: Contract, now: number) => {
  const { homePageScoreAdjustment, homePageScoreAdjustmentExpiresAt } = contract
  if (homePageScoreAdjustment === undefined) return 0
  if (
    homePageScoreAdjustmentExpiresAt !== undefined &&
    homePageScoreAdjustmentExpiresAt <= now
  ) {
    return 0
  }
  return homePageScoreAdjustment
}

const applyHomePageScoreAdjustment = (score: number, adjustment: number) => {
  return clamp(score + adjustment, 0, 1)
}

const bountiedImportanceScore = (
  contract: BountiedQuestionContract,
  newness: number,
  commentScore: number
) => {
  const { totalBounty, bountyLeft } = contract

  const bountyScore = normalize(Math.log10(totalBounty + 1), 5)
  const bountyLeftScore = normalize(Math.log10(bountyLeft + 1), 5)

  const rawImportance =
    3 * commentScore + newness + bountyScore + bountyLeftScore

  return 0.1 * normalize(rawImportance, 6)
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))

const normalize = (x: number, max: number) => sigmoid((6 * x) / max - 3)
