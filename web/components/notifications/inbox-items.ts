import { sortBy, sumBy, uniq } from 'lodash'

import {
  combineAndSumIncomeNotifications,
  isManaBonus,
  type Notification,
} from 'common/notification'
import { formatDate } from 'common/util/dates'
import { formatMoney } from 'common/util/format'

/** The Inbox's tabs, as their ?tab values. */
export const INBOX_TABS = ['all', 'mentions', 'new-markets'] as const
export type InboxTab = (typeof INBOX_TABS)[number] | 'settings'

// The values the tabs had before they were renamed: links in old emails and
// bookmarks still open the same list.
const OLD_TABS: Partial<Record<string, InboxTab>> = { general: 'all', following: 'new-markets' }

/** The tab a ?tab value opens, in any case; All for one it doesn't know. */
export function inboxTabFor(value: string | null | undefined): InboxTab {
  const tab = (value ?? '').toLowerCase()
  if (tab === 'settings') return 'settings'
  return OLD_TABS[tab] ?? INBOX_TABS.find((known) => known === tab) ?? 'all'
}

/** A day's mana bonuses, when there's more than one: they show as one line. */
export function isBonusRollup(notifications: Notification[]) {
  return notifications.length > 1 && notifications.every(isManaBonus)
}

/** The rollup's line: "Ṁ75 in bonuses today", or "… on Dec 14" for another day. */
export function bonusRollupText(notifications: Notification[], now: number, timeZone: string) {
  const total = sumBy(notifications, (n) => Number(n.sourceText) || 0)
  const time = Math.max(...notifications.map((n) => n.createdTime))
  const day = formatDate(time, now, timeZone)
  const when = day === formatDate(now, now, timeZone) ? 'today' : 'on ' + day
  return `${formatMoney(total)} in bonuses ${when}`
}

/**
 * The rollup's lines, newest first: one per market's new-trader bonuses
 * (summed, as a market's group shows them) and one per quest payout.
 */
export function bonusRollupItems(notifications: Notification[]) {
  const newTraders = notifications.filter((n) => n.sourceType === 'bonus')
  const others = notifications.filter((n) => n.sourceType !== 'bonus')
  return sortBy([...combineAndSumIncomeNotifications(newTraders), ...others], (n) => -n.createdTime)
}

/**
 * The one market an Inbox item is about, if it is about one. A member's new
 * markets and the day's Chance moves name each market they list.
 */
function marketOf(notifications: Notification[]) {
  if (isBonusRollup(notifications)) return undefined
  const markets = uniq(
    notifications.map((n) =>
      n.reason === 'contract_from_followed_user' || n.reason === 'market_movements'
        ? undefined
        : n.sourceContractId
    )
  )
  return markets.length === 1 ? markets[0] : undefined
}

/**
 * For each item of a list, whether it's about the same market as the item
 * before it, which names the market already.
 */
export function repeatsPreviousMarket(items: Notification[][]) {
  const markets = items.map(marketOf)
  return markets.map((market, i) => !!market && i > 0 && markets[i - 1] === market)
}
