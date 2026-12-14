import { keyBy, sumBy } from 'lodash'

import type { APIResponse } from 'common/api/schema'
import { contractPath, isMultiCpmm, type MarketContract, type StonkContract } from 'common/contract'
import { isSummary } from 'common/contract-metric'
import { getFormattedMappedValue } from 'common/pseudo-numeric'
import { getStonkDisplayShares, STONK_NO, STONK_YES } from 'common/stonk'
import type { ApiCaller } from 'common/util/api'
import { floatingEqual } from 'common/util/math'

export type BetView = 'open' | 'orders' | 'created' | 'settled'
export const betView = (tab: unknown): BetView =>
  tab === 'orders' || tab === 'created' || tab === 'settled' ? tab : 'open'

export type BetRow = Position | Order | Created
export type Position = ReturnType<typeof positions>[number]
export type Order = ReturnType<typeof orders>[number]
type Created = Awaited<ReturnType<typeof created>>[number]

export async function loadBetRows(
  api: ApiCaller,
  userId: string,
  view: BetView
): Promise<BetRow[]> {
  if (view === 'created') return created(api, userId)
  if (view === 'orders') {
    const data = await api('get-user-limit-orders-with-contracts', { userId, count: 5000 })
    return orders(data)
  }
  const data = await api('get-user-contract-metrics-with-contracts', {
    userId,
    perAnswer: true,
    limit: 10000,
  })
  return positions(data).filter((p) => (view === 'open') === (p.status === 'open'))
}

// Keep only the fields the page displays in the server-rendered page data.
function market(contract: MarketContract, answerId?: string | null) {
  const answer = isMultiCpmm(contract) ? contract.answers.find((a) => a.id === answerId) : undefined
  return {
    id: contract.id,
    href: contractPath(contract),
    question: contract.question,
    creator: contract.creatorName,
    username: contract.creatorUsername,
    closeTime: contract.closeTime ?? null,
    answerId: answerId ?? null,
    answer: answer?.text ?? null,
    resolved: Boolean(
      contract.isResolved || contract.resolutionTime || answer?.resolution || answer?.resolutionTime
    ),
    resolutionTime: answer?.resolutionTime ?? contract.resolutionTime ?? null,
    cancelled: contract.resolution === 'CANCEL' || answer?.resolution === 'CANCEL',
    outcomeType: contract.outcomeType,
  }
}

// How a market type names a side: Higher and Lower on a numeric market, Buy
// and Short on a stock.
export function sideLabel(outcomeType: string, side: string) {
  if (outcomeType === 'PSEUDO_NUMERIC') return side === 'YES' ? 'HIGHER' : 'LOWER'
  if (outcomeType === 'STONK') return side === 'YES' ? STONK_YES : STONK_NO
  return side
}

// Stock shares are shown in units of the stock's price.
export function displayShares(outcomeType: string, shares: number) {
  // The price doesn't depend on the market (see getStonkPriceAtProb).
  return outcomeType === 'STONK'
    ? getStonkDisplayShares({ outcomeType } as StonkContract, shares)
    : shares
}

export function positions(data: APIResponse<'get-user-contract-metrics-with-contracts'>) {
  return data.contracts.flatMap((contract) =>
    (data.metricsByContract[contract.id] ?? []).flatMap((metric) => {
      // The API includes an aggregate alongside each answer. Answers can
      // settle independently while the rest of the market is still trading.
      if (isMultiCpmm(contract) && isSummary(metric)) return []
      // hasShares was unreliable on older positions. A zero-share record may
      // represent either a completed sale or an order that never filled.
      const shares = Object.entries(metric.totalShares)
        .filter(([, amount]) => !floatingEqual(amount, 0))
        .map(([side, amount]) => [side, displayShares(contract.outcomeType, amount)] as const)
      if (!shares.length && !metric.totalAmountInvested && !metric.totalAmountSold) return []
      const info = market(contract, metric.answerId)
      const status = info.cancelled
        ? 'cancelled'
        : !shares.length
          ? 'sold'
          : info.resolved
            ? 'resolved'
            : 'open'
      return [
        {
          ...info,
          type: 'position' as const,
          key: contract.id + ':' + (metric.answerId ?? ''),
          time:
            status === 'sold' ? metric.lastBetTime : (info.resolutionTime ?? metric.lastBetTime),
          status,
          shares,
          spent: metric.totalAmountInvested,
          sold: metric.totalAmountSold,
          // A cancelled market returns what went in less what was sold, as
          // getFixedCancelPayouts pays it. Sales above cost make it negative.
          payout: info.cancelled
            ? metric.totalAmountInvested - metric.totalAmountSold
            : metric.payout,
          // The API accounts for redemptions, earlier sales and cancellation.
          profit: metric.profit,
        },
      ]
    })
  )
}

export function orders(data: APIResponse<'get-user-limit-orders-with-contracts'>) {
  const byId = keyBy(data.contracts, 'id')
  return data.bets.flatMap((bet) => {
    const contract = byId[bet.contractId]
    if (!contract || bet.isFilled || bet.isCancelled) return []
    const info = market(contract, bet.answerId)
    const filled = sumBy(bet.fills, 'amount')
    const remaining = bet.orderAmount - filled
    if (info.resolved || remaining <= 0 || floatingEqual(remaining, 0)) return []
    return [
      {
        ...info,
        type: 'order' as const,
        key: bet.id,
        time: bet.createdTime,
        expiresAt: bet.expiresAt ?? null,
        limit: bet.limitProb,
        // A numeric market or stock shows its limit as a value, not a chance.
        limitText: getFormattedMappedValue(contract, bet.limitProb),
        outcome: bet.outcome,
        filled,
        remaining,
      },
    ]
  })
}

async function created(api: ApiCaller, userId: string) {
  const [markets, drafts] = await Promise.all([
    // The public markets index omits even the member's own unlisted markets.
    api('search-markets-full', { creatorId: userId, sort: 'newest', filter: 'all', limit: 1000 }),
    api('get-market-drafts', {}),
  ])
  return [
    ...markets.map((c) => ({
      type: 'market' as const,
      key: c.id,
      id: c.id,
      question: c.question,
      time: c.createdTime,
      closeTime: c.closeTime ?? null,
      href: contractPath(c),
      resolved: !!c.isResolved,
      unlisted: c.visibility === 'unlisted',
      canResolve: c.mechanism !== 'none',
      traders: c.uniqueBettorCount ?? 0,
    })),
    ...drafts.map(({ data, id }) => ({
      type: 'draft' as const,
      key: 'draft-' + id,
      id: null,
      question: data.question || 'Untitled draft',
      time: data.savedAt,
      closeTime: null,
      href: '/create?draft=' + id,
    })),
  ]
}

export const isClosed = (item: BetRow, now: number) =>
  item.closeTime != null && item.closeTime <= now

export function matchesBet(row: BetRow, query: string, now: number) {
  if (
    row.type === 'order' &&
    (isClosed(row, now) || (row.expiresAt != null && row.expiresAt <= now))
  )
    return false
  if (!query) return true
  const terms = [row.question]
  if (row.type === 'order' || row.type === 'position') {
    terms.push(row.answer ?? '', row.creator, '@' + row.username)
    if (row.type === 'order') terms.push(sideLabel(row.outcomeType, row.outcome))
    else terms.push(...row.shares.map(([name]) => sideLabel(row.outcomeType, name)))
  }
  return terms.some((term) => term.toLowerCase().includes(query.trim().toLowerCase()))
}
