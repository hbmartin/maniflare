import { Bet } from 'common/bet'
import {
  getInitialAnswerProbability,
  getInitialProbability,
} from 'common/calculate'
import {
  binAvg,
  maxMinBin,
  pointsToBase64,
  serializeMultiPoints,
} from 'common/chart'
import {
  Contract,
  ContractParams,
  isMultiCpmm,
  MultiContract,
} from 'common/contract'
import { ContractComment } from 'common/comment'
import { buildArray } from 'common/util/array'
import { removeUndefinedProps } from 'common/util/object'
import { groupBy, mapValues, omit, orderBy, sortBy } from 'lodash'
import {
  ANSWERS_TO_HIDE_GRAPH,
  getDefaultSort,
  getSortedAnswers,
  sortAnswers,
} from './answer'
import { getBetPointsAndLatestBetTime, getTotalBetCount } from './bets'
import { MarketContract } from './contract'
import { type ApiCaller } from './util/api'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const withRetries = async <T>(
  contractSlug: string,
  endpoint: string,
  fetchValue: () => Promise<T>,
  maxRetries = 2
) => {
  let lastError: unknown

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fetchValue()
    } catch (error) {
      lastError = error
      console.error(
        `Error fetching ${endpoint} for contract params (attempt ${
          attempt + 1
        }/${maxRetries + 1}):`,
        contractSlug,
        error
      )
      if (attempt < maxRetries) {
        // Brief backoff to absorb transient upstream hiccups.
        await sleep(200 * (attempt + 1))
      }
    }
  }

  throw lastError
}

export async function getContractParams(
  contract: Contract,
  api: ApiCaller
): Promise<Omit<ContractParams, 'cash'>> {
  const contractSlug = contract.slug
  const isCpmm1 = contract.mechanism === 'cpmm-1'
  const hasMechanism = contract.mechanism !== 'none'
  const isMulti = isMultiCpmm(contract)
  const isNumber = contract.outcomeType === 'NUMBER'
  const numberContractBetCount = async () =>
    withRetries(contractSlug, 'unique-bet-group-count', async () =>
      api('unique-bet-group-count', {
        contractId: contract.id,
      }).then((res) => res.count)
    )
  const includeRedemptions =
    isMultiCpmm(contract) && contract.shouldAnswersSumToOne
  const [
    totalBets,
    lastBetArray,
    betPoints,
    comments,
    pinnedComments,
    totalComments,
    topContractMetrics,
    totalPositions,
    relatedContracts,
    chartAnnotations,
    topics,
  ] = await Promise.all([
    hasMechanism
      ? isNumber
        ? numberContractBetCount()
        : getTotalBetCount(contract.id, api)
      : 0,
    hasMechanism
      ? withRetries(contractSlug, 'bets', () =>
          api('bets', {
            contractId: contract.id,
            limit: 1,
            order: 'desc',
            filterRedemptions: true,
          })
        )
      : ([] as Bet[]),
    hasMechanism && !shouldHideGraph(contract)
      ? getBetPointsAndLatestBetTime(
          contract as MarketContract,
          {
            filterRedemptions: !includeRedemptions,
            includeZeroShareRedemptions: includeRedemptions,
            beforeTime: (contract.lastBetTime ?? contract.createdTime) + 1,
            afterTime: contract.createdTime,
          },
          undefined,
          api
        )
      : { points: [], latestBetTime: undefined },
    getRecentTopLevelCommentsAndReplies(api, contract.id, 25),
    api('pinned-comments', { contractId: contract.id }),
    api('comment-count', { contractId: contract.id }).then((r) => r.count),
    contract.resolution ? getTopContractMetrics(api, contract.id, 10) : [],
    isCpmm1 || isMulti
      ? api('market/:id/position-counts', { id: contract.id }).then(
          (r) => r.total
        )
      : 0,
    withRetries(contractSlug, 'get-related-markets-by-group', () =>
      api('get-related-markets-by-group', {
        contractId: contract.id,
        limit: 10,
        offset: 0,
      })
    ),
    api('market/:id/chart-annotations', { id: contract.id }),
    api('market/:contractId/groups', { contractId: contract.id }),
  ])

  // TODO: getMultiBetPoints breaks NUMBER market time series charts and I think MULTI_NUMERIC as well when they get enough bets
  const allBetPoints = betPoints.points
  const multiPoints = isMulti ? getMultiBetPoints(allBetPoints, contract) : {}
  const multiPointsString = mapValues(multiPoints, (v) => pointsToBase64(v))

  const points = isMulti ? [] : binAvg(allBetPoints)
  const pointsString = pointsToBase64(points.map((p) => [p.x, p.y] as const))

  // Counted before the truncation below. The page loads the rest with the live
  // contract, and until then knows from the count that it doesn't hold them all
  const totalAnswers =
    'answers' in contract ? contract.answers.length : undefined
  if (contract.outcomeType === 'MULTIPLE_CHOICE' && isMultiCpmm(contract)) {
    contract.answers = sortAnswers(contract, contract.answers)
      .slice(0, 20)
      .map((a) => omit(a, ['textFts', 'fsUpdatedTime']) as any)
  }

  const lastBet: Bet | undefined = lastBetArray[0]
  const lastBetTime = lastBet?.createdTime
  return removeUndefinedProps({
    outcomeType: contract.outcomeType,
    contract,
    lastBetTime,
    pointsString,
    multiPointsString,
    // What the points are known to hold: the response they were made from can
    // be older than the contract above.
    pointsLatestBetTime: betPoints.latestBetTime,
    comments,
    totalComments,
    totalPositions,
    totalBets,
    totalAnswers,
    topContractMetrics,
    relatedContracts: relatedContracts.groupContracts,
    chartAnnotations,
    pinnedComments,
    topics: orderBy(
      topics,
      (t) => t.importanceScore + (t.privacyStatus === 'public' ? 1 : 0),
      'desc'
    ).map(removeUndefinedProps),
  })
}

// The newest top-level comments with their replies, newest first: just
// enough threads to reach about `approximateTotalComments` comments.
async function getRecentTopLevelCommentsAndReplies(
  api: ApiCaller,
  contractId: string,
  approximateTotalComments: number
) {
  const { parentComments, replyComments } = await api('comment-threads', {
    contractId,
    limit: approximateTotalComments,
    page: 0,
  })
  const repliesByParent = groupBy(
    orderBy(replyComments, 'createdTime', 'desc'),
    'replyToCommentId'
  )
  const comments: ContractComment[] = []
  for (const parent of orderBy(parentComments, 'createdTime', 'desc')) {
    comments.push(parent, ...(repliesByParent[parent.id] ?? []))
    if (comments.length >= approximateTotalComments) break
  }
  return comments
}

// The summary positions with the most profit, losses after gains.
async function getTopContractMetrics(
  api: ApiCaller,
  contractId: string,
  limit: number
) {
  const metrics = await api('market/:id/positions', {
    id: contractId,
    summaryOnly: true,
    top: limit,
    bottom: limit,
  })
  return orderBy(metrics, (m) => m.profit, 'desc').slice(0, limit)
}

export const getSingleBetPoints = (
  betPoints: { x: number; y: number }[],
  contract: Contract
) => {
  const points = buildArray<{ x: number; y: number }>(
    contract.mechanism === 'cpmm-1' && {
      x: contract.createdTime,
      y: getInitialProbability(contract),
    },
    maxMinBin(betPoints, 500)
  )
  return points.map((p) => [p.x, p.y] as const)
}

export const getMultiBetPoints = (
  betPoints: { x: number; y: number; answerId: string | undefined }[],
  contract: MultiContract
) => {
  const { answers } = contract

  const rawPointsByAns = groupBy(betPoints, 'answerId')

  const pointsByAns = {} as { [answerId: string]: { x: number; y: number }[] }
  answers.forEach((ans) => {
    const points = sortBy(rawPointsByAns[ans.id] ?? [], 'x')
    pointsByAns[ans.id] = maxMinBin(points, 500)
  })

  return serializeMultiPoints(pointsByAns)
}

export const getAnswerProbAtEveryBetTime = (
  pointsByAnswerId: { [answerId: string]: { x: number; y: number }[] },
  contract: MultiContract
) => {
  const { answers, createdTime } = contract
  const allUniqueProbChangeTimes = new Set<number>([
    ...Object.values(pointsByAnswerId).flatMap((a) => a.map((p) => p.x)),
    createdTime,
  ])

  const sortedTimestamps = Array.from(allUniqueProbChangeTimes).sort(
    (a, b) => a - b
  )

  const answerInfo = answers.map((ans) => {
    const startingProb = getInitialAnswerProbability(contract, ans) ?? 0
    const probByTime = new Map<number, number>([
      [createdTime, startingProb],
      ...(pointsByAnswerId[ans.id] ?? []).map(
        (p) => [p.x, p.y] as [number, number]
      ),
    ])
    return { id: ans.id, startingProb, probByTime }
  })

  const currentProb: { [id: string]: number } = {}
  const pointsByAns: { [id: string]: { x: number; y: number }[] } = {}
  for (const ans of answerInfo) {
    currentProb[ans.id] = ans.startingProb
    pointsByAns[ans.id] = []
  }

  for (const t of sortedTimestamps) {
    for (const ans of answerInfo) {
      if (ans.probByTime.has(t)) {
        currentProb[ans.id] = ans.probByTime.get(t)!
      }
    }

    if (contract.shouldAnswersSumToOne) {
      let realSum = 0
      let staleSum = 0
      for (const ans of answerInfo) {
        if (ans.probByTime.has(t)) realSum += currentProb[ans.id]
        else staleSum += currentProb[ans.id]
      }
      if (staleSum > 0 && realSum < 1) {
        const scale = (1 - realSum) / staleSum
        for (const ans of answerInfo) {
          if (!ans.probByTime.has(t)) currentProb[ans.id] *= scale
        }
      } else {
        const total = realSum + staleSum
        if (total > 0) {
          for (const id in currentProb) currentProb[id] /= total
        }
      }
    }

    for (const ans of answerInfo) {
      pointsByAns[ans.id].push({ x: t, y: currentProb[ans.id] })
    }
  }

  return pointsByAns
}

export const shouldHideGraph = (contract: Contract) => {
  if (!isMultiCpmm(contract)) return false
  if (
    contract.outcomeType == 'NUMBER' ||
    contract.outcomeType == 'MULTI_NUMERIC' ||
    contract.outcomeType == 'DATE'
  )
    return false
  const defaultSort = getDefaultSort(contract)
  const sortedAnswers = sortAnswers(contract, contract.answers, defaultSort)
  const initialAnswers = getSortedAnswers(contract, sortedAnswers, defaultSort)

  return initialAnswers.length > ANSWERS_TO_HIDE_GRAPH
}
