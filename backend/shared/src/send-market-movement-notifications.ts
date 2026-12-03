import { convertAnswer, convertContract } from 'common/db/convert'
import type { Row } from 'common/db/types'
import { Answer } from 'common/answer'
import { Contract, isMultiCpmm } from 'common/contract'
import { PrivateUser } from 'common/user'
import { getNotificationDestinationsForUser } from 'common/user-notification-preferences'
import { removeUndefinedProps } from 'common/util/object'
import { nanoid } from 'common/util/random'
import { HOUR_MS } from 'common/util/time'
import { orderBy } from 'lodash'
import { bulkInsert } from 'shared/supabase/utils'
import { createMarketMovementNotification } from './create-notification'
import {
  createSupabaseDirectClient,
  SupabaseDirectClient,
} from './supabase/init'
import { contractColumnsToSelect, isProd, log } from './utils'

const pastPeriodHoursAgoStart = 24
const TEST_USER_ID = 'AJwLWoo3xue32XIiAVrL5SyR1WB2'
const _TEST_CONTRACT_IDS = `'Ll8LclSZ8C', 'Z8CqLOzRAq', '6A9gSqIzld', 'D5o5fIGpQnjANdl2DxdU'`
type ProbChange = {
  contract: Contract
  answer?: Answer
  avgBefore: number
  avgAfter: number
  currentProb: number
}
// Currently ignores indie MC contract answer probability movements
export async function sendMarketMovementNotifications(debug = false) {
  const nowPeriodHoursAgoStart = debug ? 0.1 : 2
  const probThreshold = debug ? 0.01 : 0.1
  const pg = createSupabaseDirectClient()
  const now = Date.now()
  const nowStart = now - nowPeriodHoursAgoStart * HOUR_MS
  const nowEnd = now
  // const where = `where c.id = ANY(ARRAY[${_TEST_CONTRACT_IDS}])`
  const where = `
  where c.last_bet_time > $1
  and c.resolution_time is null
  and c.deleted = 0
  and c.created_time < $2`
  const results = await pg.multi(
    `
    select ${contractColumnsToSelect} from contracts c ${where};
    select * from answers a
    where a.contract_id in (select id from contracts c ${where})
    and a.created_time < $2;
    `,
    [nowStart, now - pastPeriodHoursAgoStart * HOUR_MS]
  )
  const allContracts = results[0].map(convertContract)
  const sumToOneContractIds = allContracts
    .filter((c) => isMultiCpmm(c) && c.shouldAnswersSumToOne)
    .map((c) => c.id)
  const answers = results[1].map(convertAnswer)
  for (const contract of allContracts) {
    if ('answers' in contract) {
      contract.answers = answers.filter((a) => a.contractId === contract.id)
    }
  }
  log(`Loaded ${allContracts.length} contracts.`)
  log(`Loaded ${answers.length} answers.`)
  const contractIds = allContracts.map((c) => c.id)

  const pastStart = now - HOUR_MS * pastPeriodHoursAgoStart
  const pastEnd = now - HOUR_MS * nowPeriodHoursAgoStart

  // Get probabilities for both current and historical windows in parallel
  const [currentAvgProbs, pastAvgProbs] = await Promise.all([
    getAverageBetProbs(
      pg,
      nowStart,
      nowEnd,
      contractIds,
      sumToOneContractIds,
      debug
    ),
    getAverageBetProbs(
      pg,
      pastStart,
      pastEnd,
      contractIds,
      sumToOneContractIds,
      debug
    ),
  ])

  const probChanges: ProbChange[] = []

  for (const contract of allContracts) {
    if (contract.mechanism === 'cpmm-1') {
      const { id, prob } = contract
      const pastAvgProb = pastAvgProbs[id]
      // const pastAvgProb = 0.1
      if (!pastAvgProb) continue
      const currentAvgProb = currentAvgProbs[id] ?? prob
      const probChange = Math.abs(currentAvgProb - pastAvgProb)
      if (debug) {
        log(`probChange: ${probChange} for ${contract.slug} ${contract.id}`)
      }
      if (probChange >= probThreshold) {
        probChanges.push({
          contract,
          avgBefore: pastAvgProb,
          avgAfter: currentAvgProb,
          currentProb: prob,
        })
      }
    } else if (isMultiCpmm(contract) && contract.shouldAnswersSumToOne) {
      const { answers: contractAnswers } = contract
      let maxChange = probThreshold
      let maxChangedAnswer = null
      let avgBefore = 0
      let avgAfter = 0
      let currentProb = 0
      for (const answer of contractAnswers) {
        const { prob, resolutionTime, isOther } = answer
        if (resolutionTime || isOther) continue
        const key = contract.id + answer.id
        const pastAvgProb = pastAvgProbs[key]
        if (!pastAvgProb) continue
        const currentAvgProb = currentAvgProbs[key] ?? prob
        const probChange = Math.abs(currentAvgProb - pastAvgProb)
        if (probChange >= maxChange) {
          maxChange = probChange
          maxChangedAnswer = answer
          avgBefore = pastAvgProb
          avgAfter = currentAvgProb
          currentProb = prob
        }
      }

      if (maxChangedAnswer) {
        probChanges.push({
          contract,
          answer: maxChangedAnswer,
          avgBefore,
          avgAfter,
          currentProb,
        })
      }
    }
  }

  const orderedProbChanges = orderBy(
    probChanges,
    (pc) => pc.contract.importanceScore,
    'desc'
  )
  log(`There are ${orderedProbChanges.length} prob changes`)
  const topProbChanges = orderedProbChanges.slice(0, 100)
  for (const pc of topProbChanges) {
    const { contract, answer, avgBefore, avgAfter } = pc
    log(
      `${contract.slug} ${answer?.text ?? ''} has moved ${avgBefore.toFixed(
        2
      )} -> ${avgAfter.toFixed(2)}`
    )
  }

  // Create market movement notifications for interested users
  await createMarketMovementNotifications(
    pg,
    orderedProbChanges,
    nowStart,
    pastStart,
    nowPeriodHoursAgoStart,
    debug,
    probThreshold
  )
}
type UserWithContractId = PrivateUser & {
  name: string
  contractId: string
}

type MovementRecord = Omit<
  Row<'contract_movement_notifications'>,
  'id' | 'created_time'
>

async function createMarketMovementNotifications(
  pg: ReturnType<typeof createSupabaseDirectClient>,
  probChanges: ProbChange[],
  currentPeriodStart: number,
  previousPeriodStart: number,
  nowPeriodHoursAgoStart: number,
  debug: boolean,
  probThreshold: number
) {
  if (probChanges.length === 0) return

  const movementRecords: MovementRecord[] = []
  const contractIds = probChanges.map((pc) => pc.contract.id)
  const allInterestedUsers = (
    await pg.map(
      `
        select pu.data, u.name, cf.contract_id as contract_id
        from private_users pu
         join users u on pu.id = u.id
         join contract_follows cf on cf.follow_id = u.id and cf.contract_id in ($1:list)
        -- Wants market movements by email or browser, and has not opted
        -- out of both.
        where exists (
          select 1 from json_each(pu.data, '$.notificationPreferences.market_movements')
          where value in ('email', 'browser')
        )
        and not (
          exists (select 1 from json_each(pu.data, '$.notificationPreferences.opt_out_all')
            where value = 'email')
          and exists (select 1 from json_each(pu.data, '$.notificationPreferences.opt_out_all')
            where value = 'browser')
        );
      `,
      [contractIds],
      (r) =>
        ({
          ...(r.data as PrivateUser),
          name: r.name as string,
          contractId: r.contract_id as string,
        } as UserWithContractId)
    )
  ).filter((u) => (debug && isProd() ? u.id === TEST_USER_ID : true))
  log(`Found ${allInterestedUsers.length} interested users`)

  // Get existing recent movement notifications for these contracts and users
  // to avoid sending duplicate notifications for similar probability movements
  const userIds = allInterestedUsers.map((user) => user.id)
  const results = await pg.multi(
    `
    SELECT *
    FROM contract_movement_notifications
    WHERE
      contract_id in ($1:list)
      AND user_id in ($2:list)
      AND created_time > $3;

    SELECT
      contract_id,
      user_id
    FROM user_contract_views
    WHERE
      contract_id in ($1:list)
      AND user_id in ($2:list)
      AND last_page_view_ts > $4;

    -- The latest bet by each User on each market.
    SELECT contract_id, user_id, prob_after FROM (
      SELECT contract_id, user_id, prob_after,
        row_number() over (
          partition by contract_id, user_id
          order by created_time desc, rowid desc
        ) as rn
      FROM contract_bets
      WHERE
        contract_id in ($1:list)
        AND user_id in ($2:list)
        AND created_time > $3
    ) WHERE rn = 1;
    `,
    [
      contractIds,
      userIds,
      Date.now() - pastPeriodHoursAgoStart * HOUR_MS,
      Date.now() - nowPeriodHoursAgoStart * HOUR_MS,
    ]
  )

  const recentMovementNotifications = results[0] as MovementRecord[]
  const recentContractPageViews = results[1].map((r) => ({
    contractId: r.contract_id,
    userId: r.user_id,
  }))
  const recentContractBets = results[2].map((r) => ({
    contractId: r.contract_id,
    userId: r.user_id,
    probAfter: r.prob_after,
  }))

  // Collection of notification parameters for bulk processing
  const notificationParams: Array<{
    id: string
    contract: Contract
    privateUser: PrivateUser
    beforeProb: number
    afterProb: number
    beforeTime: Date
    afterTime: Date
    answer?: Answer
  }> = []

  for (const {
    contract,
    answer,
    avgBefore,
    avgAfter,
    currentProb,
  } of probChanges) {
    // Get users who are watching this market or have shares in it
    const usersInterestedInContract = allInterestedUsers
      .filter((u) => u.contractId === contract.id)
      .filter(
        (u) =>
          !recentContractPageViews.find(
            (rpv) => rpv.contractId === contract.id && rpv.userId === u.id
          ) &&
          !recentContractBets.find(
            (rb) =>
              rb.contractId === contract.id &&
              rb.userId === u.id &&
              Math.abs(rb.probAfter - avgAfter) < probThreshold &&
              Math.abs(rb.probAfter - currentProb) < probThreshold
          )
      )

    // Create records and notifications
    for (const user of usersInterestedInContract) {
      // Check user notification preferences
      const { sendToBrowser } = getNotificationDestinationsForUser(
        user,
        'market_movements'
      )

      const sumsToOne = isMultiCpmm(contract) && contract.shouldAnswersSumToOne

      // Check if a similar notification has already been sent recently for the relevant destination
      const existingNotificationsForUserAndContract =
        recentMovementNotifications.filter(
          (notification) =>
            notification.user_id === user.id &&
            notification.contract_id === contract.id &&
            (sumsToOne ? true : notification.answer_id == (answer?.id ?? null))
        )

      const hasSimilarRecentNotification = (destination: 'browser') =>
        existingNotificationsForUserAndContract.some((notification) => {
          if (notification.destination !== destination) return false
          // Only one notification per sumsToOne contract per day per destination
          if (sumsToOne) return true
          const existingDirection = notification.new_val > notification.prev_val
          const newDirection = avgAfter > avgBefore
          return existingDirection === newDirection
        })

      const protoRecord: Omit<
        MovementRecord,
        'notification_id' | 'destination'
      > = {
        contract_id: contract.id,
        answer_id: answer?.id ?? null,
        user_id: user.id,
        new_val: avgAfter,
        new_val_start_time: currentPeriodStart,
        prev_val: avgBefore,
        prev_val_start_time: previousPeriodStart,
      }

      // Handle Browser Notifications
      if (sendToBrowser && !hasSimilarRecentNotification('browser')) {
        const id = nanoid(6)
        const record: MovementRecord = removeUndefinedProps({
          ...protoRecord,
          destination: 'browser',
          notification_id: id,
        })
        movementRecords.push(record)

        notificationParams.push({
          id,
          contract,
          privateUser: user,
          beforeProb: avgBefore,
          afterProb: avgAfter,
          beforeTime: new Date(previousPeriodStart),
          afterTime: new Date(currentPeriodStart),
          answer,
        })
      }
    }
  }

  // Insert movement records in bulk
  if (movementRecords.length > 0) {
    try {
      await bulkInsert(pg, 'contract_movement_notifications', movementRecords)
      log(
        `Added ${movementRecords.length} contract movement notification records for tracking`
      )
    } catch (e) {
      log.error(`Error adding contract movement notification records: ${e}`)
    }
  }

  // Send Browser Notifications
  if (notificationParams.length > 0) {
    try {
      log(`Sending ${notificationParams.length} browser notifications in bulk`)
      const notifications = await createMarketMovementNotification(
        notificationParams
      )
      log(`Created ${notifications.length} browser notifications`)
    } catch (e) {
      log.error(`Error creating browser notifications: ${e}`)
    }
  }
}

/**
 * Gets the time-weighted average probability for markets within a specific time window.
 * Weights probabilities by how long they lasted in the window.
 */
// Each market's (and answer's) probability over [startTime, endTime],
// weighted by how long it held: the last bet before the window holds from
// the window's start, and each bet in the window until the next one or the
// window's end. Redemptions count only on sums-to-one markets.
const getAverageBetProbs = async (
  pg: SupabaseDirectClient,
  startTime: number,
  endTime: number,
  contractIds: string[],
  sumToOneContractIds: string[],
  debug: boolean
) => {
  const contractKeysToProbsMap: Record<string, number | null> = {}
  const bets = `contract_bets
    where contract_id in ($3:list)
      and (coalesce(is_redemption, 0) = 0 or contract_id in ($4:list))`
  await pg.map(
    `
    with relevant as (
      select contract_id, answer_id, prob_after, created_time, 1 as pre_window
      from (
        select contract_id, answer_id, prob_after, created_time,
          row_number() over (
            partition by contract_id, answer_id
            order by created_time desc, rowid desc
          ) as rn
        from ${bets} and created_time < $1
      ) where rn = 1
      union all
      select contract_id, answer_id, prob_after, created_time, 0 as pre_window
      from ${bets} and created_time between $1 and $2
    ),
    timed as (
      select contract_id, answer_id, prob_after, created_time, pre_window,
        lead(created_time, 1, $2) over (
          partition by contract_id, answer_id order by created_time
        ) as next_time
      from relevant
    ),
    durations as (
      select contract_id, answer_id, prob_after,
        min(next_time, $2)
          - (case when pre_window = 1 then $1 else created_time end)
          as duration
      from timed
    )
    select contract_id, answer_id,
      sum(prob_after * duration) / sum(duration) as prob
    from durations
    where duration > 0
    group by contract_id, answer_id
    `,
    [startTime, endTime, contractIds, sumToOneContractIds],
    (r) => {
      const contractKey = r.contract_id + (r.answer_id ?? '')
      if (debug) log(`DEBUG: ${contractKey} weighted avg: ${r.prob}`)
      if (r.prob != null) contractKeysToProbsMap[contractKey] = Number(r.prob)
    }
  )

  return contractKeysToProbsMap
}
