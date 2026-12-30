import { Bet } from 'common/bet'
import { ContractToken, OutcomeType } from 'common/contract'
import { groupBy } from 'lodash'
import { groupPath } from './group'
import type { league_user_info } from './leagues'
import type { notification_preference } from './user-notification-preferences'

export type NotificationGroup = {
  notifications: Notification[]
  groupedById: string
  isSeen: boolean
  latestCreatedTime: number
}

export type Notification = {
  id: string
  userId: string
  reasonText?: string
  reason: NotificationReason
  createdTime: number
  viewTime?: number
  isSeen: boolean

  sourceId: string
  sourceType: notification_source_types
  sourceUpdateType?: notification_source_update_types

  // sourceContractId is used to group notifications on the same contract together
  sourceContractId?: string
  sourceUserId?: string
  sourceUserName: string
  sourceUserUsername: string
  sourceUserAvatarUrl: string
  sourceText: string
  data?: { [key: string]: any }

  sourceContractTitle?: string
  sourceContractCreatorUsername?: string
  sourceContractSlug?: string

  sourceSlug?: string
  sourceTitle?: string

  isSeenOnHref?: string
  markedAsRead?: boolean
}

export type UnseenNotification = Pick<
  Notification,
  | 'id'
  | 'userId'
  | 'createdTime'
  | 'reason'
  | 'sourceType'
  | 'sourceContractId'
  | 'sourceTitle'
  | 'sourceUserId'
> &
  Partial<Pick<Notification, 'sourceUserUsername'>>

export const UNSEEN_NOTIFICATION_BADGE_LIMIT = 30

// Unseen notices with these reasons group by day and reason, not by market,
// as the Inbox shows them: a line a day for each reason, and for new markets
// one per creator. A day's mana bonuses are one line too (isManaBonus); other
// notices group by day and market. get-unseen-notifications groups the same
// way in SQL.
export const DAY_ONLY_GROUP_REASONS: readonly NotificationReason[] = [
  'contract_from_followed_user',
  'market_movements',
  // Transfers have no market; their stored title changed with the glossary
  // ("User payments" became "Transfers"), so they group by reason, not title.
  'mana_payment_received',
]

/**
 * A notice's title, as its group shows it. A Transfer's comes from its
 * reason, so notices stored under an older title read the same.
 */
export function notificationTitle(
  notification: Pick<Notification, 'reason' | 'sourceTitle' | 'sourceContractTitle'>
) {
  if (notification.reason === 'mana_payment_received') return 'Transfers'
  return notification.sourceContractTitle || notification.sourceTitle
}

export function unseenNotificationGroupKey(notification: UnseenNotification, day: string) {
  const { reason, sourceContractId, sourceTitle, sourceUserId, sourceUserUsername } = notification
  if (isManaBonus(notification)) return JSON.stringify([day, 'mana-bonuses'])
  if (DAY_ONLY_GROUP_REASONS.includes(reason)) {
    const creator =
      reason !== 'contract_from_followed_user'
        ? null
        : sourceUserId
          ? `id:${sourceUserId}`
          : sourceUserUsername
            ? `username:${sourceUserUsername}`
            : null
    return JSON.stringify([day, true, reason, creator])
  }
  return JSON.stringify([day, false, sourceContractId ?? null, sourceTitle ?? null])
}

export type NotificationReason = notification_reason_types | notification_preference

export type notification_source_types =
  | 'contract'
  | 'comment'
  | 'bet'
  | 'answer'
  | 'liquidity'
  | 'follow'
  | 'tip'
  | 'admin_message'
  | 'group'
  | 'user'
  | 'bonus' // strictly unique bettor bonuses atm
  | 'betting_streak_expiring'
  | 'betting_streak_freeze_used'
  | 'loan'
  | 'tip_and_like'
  | 'badge'
  | 'comment_like'
  | 'contract_like'
  | 'quest_reward'
  | 'league_change'
  | 'bounty_added'
  | 'mana_payment'
  | 'follow_suggestion'
  | 'market_review'
  | 'bet_reply'
  | 'airdrop'
  | 'invitation'

export type notification_source_update_types =
  | 'created'
  | 'updated'
  | 'resolved'
  | 'deleted'
  | 'closed'
  | 'canceled'
  | 'expired'

/** @deprecated - use a notification_preference (in user-notification-preferences.ts) */
export type notification_reason_types =
  | 'on_new_follow'
  | 'contract_from_followed_user'
  | 'bet_fill'
  | 'limit_order_cancelled'
  | 'loan_income'
  | 'comment_on_your_contract'
  | 'answer_on_your_contract'
  | 'comment_on_contract_you_follow'
  | 'answer_on_contract_you_follow'
  | 'update_on_contract_you_follow'
  | 'resolution_on_contract_you_follow'
  | 'comment_on_contract_with_users_shares_in'
  | 'update_on_contract_with_users_shares_in'
  | 'resolution_on_contract_with_users_shares_in'
  | 'comment_on_contract_with_users_answer'
  | 'update_on_contract_with_users_answer'
  | 'resolution_on_contract_with_users_answer'
  | 'answer_on_contract_with_users_answer'
  | 'comment_on_contract_with_users_comment'
  | 'answer_on_contract_with_users_comment'
  | 'update_on_contract_with_users_comment'
  | 'resolution_on_contract_with_users_comment'
  | 'reply_to_users_answer'
  | 'reply_to_users_comment'
  | 'your_contract_closed'
  | 'subsidized_your_market'
  | 'bounty_awarded'
  | 'bounty_added'
  | 'bounty_canceled'
  | 'mana_payment_received'

type notification_descriptions = {
  [key in notification_preference]: {
    simple: string
    detailed: string
    necessary?: boolean
    verb?: string
  }
}
export const NOTIFICATION_DESCRIPTIONS: notification_descriptions = {
  all_answers_on_my_markets: {
    simple: 'Answers on your markets',
    detailed: 'Answers on markets you created',
    verb: 'answered your market',
  },
  all_comments_on_my_markets: {
    simple: 'Comments on your markets',
    detailed: 'Comments on markets you created',
    verb: 'commented on your market',
  },
  betting_streaks: {
    simple: 'Betting streak endings',
    detailed: 'When the streak of days you have bet in is about to end',
  },
  all_answers_on_watched_markets: {
    simple: 'All new answers',
    detailed: "All new answers on markets you're watching",
  },
  quest_payout: {
    simple: 'Quest bonuses',
    detailed: 'Bonuses paid out for completing quests',
  },
  liquidity_returned: {
    simple: 'Your liquidity was returned',
    detailed: 'When a market creator withdraws liquidity and your share of it is returned to you',
  },
  contract_from_followed_user: {
    simple: 'New markets from members you follow',
    detailed: 'New markets from members you follow',
  },
  limit_order_fills: {
    simple: 'Limit order fills, expirations, and cancellations',
    detailed: 'When your limit order fills, cancels, or expires',
  },
  loan_income: {
    simple: 'Loans on your positions in unresolved markets',
    detailed: 'Automatic loans on the mana in your positions in unresolved markets',
  },

  on_new_follow: {
    simple: 'A Member followed you',
    detailed: 'A Member followed you',
  },
  probability_updates_on_watched_markets: {
    simple: 'Large changes in chance on markets you watch',
    detailed: 'Large changes in chance on markets you watch',
  },
  resolutions_on_watched_markets: {
    simple: 'All market resolutions',
    detailed: "All resolutions of markets you're watching",
  },
  resolutions_on_watched_markets_with_shares_in: {
    simple: "Only resolutions of markets you've bet on",
    detailed: "Only resolutions of markets you're watching and have bet on",
  },
  subsidized_your_market: {
    simple: 'Liquidity added to your market',
    detailed: 'When someone adds liquidity to your market',
  },
  tagged_user: {
    simple: 'A Member mentioned you',
    detailed: 'When another member mentions you',
    verb: 'mentioned you',
  },
  tagged_all_traders: {
    simple: 'A market creator mentioned everyone who bet or voted (@traders)',
    detailed:
      'When a market creator or Mod mentions everyone who bet or voted in a market with @traders',
    verb: 'mentioned everyone who bet or voted',
  },
  league_changed: {
    simple: 'Your league changed',
    detailed: 'When you join, move up, or move down a league',
  },
  unique_bettors_on_your_contract: {
    simple: 'New traders on your markets',
    detailed: 'Bonuses when members bet on your market for the first time',
  },
  your_contract_closed: {
    simple: 'Your market has closed and needs your answer (always on)',
    detailed: 'Your market has closed and needs your answer (always on)',
    necessary: true,
  },
  all_comments_on_watched_markets: {
    simple: 'All new comments',
    detailed: 'All new comments on markets you follow',
  },
  all_comments_on_contracts_with_shares_in_on_watched_markets: {
    simple: "Only on markets you've bet on",
    detailed: "Comments on markets you're watching and have bet on",
  },
  all_replies_to_my_comments_on_watched_markets: {
    simple: 'Only replies to your comments',
    detailed: "Only replies to your comments on markets you're watching",
    verb: 'replied to you',
  },
  all_replies_to_my_answers_on_watched_markets: {
    simple: 'Only replies to your answers',
    detailed: "Only replies to your answers on markets you're watching",
    verb: 'replied to you',
  },
  opt_out_all: {
    simple: 'Turn off all notifications (except when your markets close)',
    detailed: 'Turn off all notifications except when your own markets close',
  },
  user_liked_your_content: {
    simple: 'Likes',
    detailed: 'A Member liked something you wrote',
  },
  bounty_awarded: {
    simple: 'Bounties you receive',
    detailed: 'When the creator awards you a bounty for your comment',
  },
  bounty_added: {
    simple: 'Bounties added to your market',
    detailed: 'When another member adds a bounty to your market',
  },
  bounty_canceled: {
    simple: 'A bounty you follow is canceled',
    detailed: 'When the creator of a bounty cancels it',
  },
  all_votes_on_watched_markets: {
    simple: 'Votes on polls you follow',
    detailed: 'When a member votes on a poll you follow',
  },
  vote_on_your_contract: {
    simple: 'Votes on your polls',
    detailed: 'When a member votes on a poll you created',
  },
  poll_close_on_watched_markets: {
    simple: 'Polls you follow close',
    detailed: 'When a poll you follow closes',
  },
  your_poll_closed: {
    simple: 'Your poll closes',
    detailed: 'When a poll you created closes',
  },
  review_on_your_market: {
    simple: 'Reviews on your markets',
    detailed: 'When a member reviews your market after it resolves',
  },
  review_updated_on_your_market: {
    simple: 'Review updates on your markets',
    detailed: 'When a member updates their review of your market',
  },
  airdrop: {
    simple: 'You received mana from the club',
    detailed: 'The Admins sent mana to members',
  },
  market_movements: {
    simple: 'Market movements',
    detailed: 'When the chance on a market you follow changes by a large amount',
  },
  market_follows: {
    simple: 'Someone followed your market',
    detailed: 'Get notified when someone follows one of your markets',
    verb: 'followed your market',
  },
  invitation_nominated: {
    simple: 'Someone was nominated for an invitation',
    detailed: 'A Member asked the Admins to invite someone (sent to Admins only)',
    verb: 'nominated someone for an invitation',
  },
  invitee_joined: {
    simple: 'Someone you invited joined',
    detailed: 'Someone you invited signed in and picked a username',
    verb: 'joined from your invitation',
  },
  admin: {
    simple: 'Admin notifications',
    detailed: 'Notifications from the Admins',
  },
}

export type StreakFreezeUsedData = {
  streak: number
  freezesRemaining: number
}
export type LeagueChangeData = {
  previousLeague: league_user_info | undefined
  newLeague: { season: number; division: number; cohort: string }
  bonusAmount: number
  missedPrizeReason?: 'silicon_min_mana_not_met'
}

export type BetFillData = {
  betAnswer?: string
  creatorOutcome: string
  probability: number
  limitOrderTotal?: number
  limitOrderRemaining?: number
  limitAt?: string
  mechanism: 'cpmm-1' | 'cpmm-multi-1' | 'cpmm-multi-2'
  outcomeType: OutcomeType
  betAnswerId?: string
  expiresAt?: number
  createdTime?: number
}

export type ContractResolutionData = {
  outcome: string
  userPayout: number
  userInvestment: number
  profitRank?: number
  totalShareholders?: number
  profit?: number
  answerId?: string
  answerText?: string
  token?: ContractToken
}

export function cancellationSettlementText(payout: number, format: (amount: number) => string) {
  if (payout >= 0.005) return `You got ${format(payout)} back.`
  if (payout <= -0.005) return `${format(-payout)} was taken back.`
  return ''
}

export type UniqueBettorData = {
  bet: Bet
  outcomeType: OutcomeType
  answerText?: string
  min?: number
  max?: number
  isLogScale?: boolean
  totalUniqueBettors?: number
  totalAmountBet?: number
  token?: ContractToken
  bonusAmount?: number
}

export type ReviewNotificationData = {
  rating: number
  review: string
}

/** On a mention in a new market's rules. */
export type NewMarketMentionData = {
  // The Member follows its creator, so it's under New markets in the Inbox too.
  isNewFromFollowedUser: true
}

export type CommentNotificationData = {
  isReply: boolean
}

export type BetReplyNotificationData = {
  betAmount: number
  betOutcome: string
  commentText: string
}

export type MarketMovementData = {
  val_start: number
  val_end: number
  val_start_time: string
  val_end_time: string
  answerText?: string
}

export type AirdropData = {
  amount: number
}

function getSourceIdForLinkComponent(sourceId: string, sourceType?: notification_source_types) {
  switch (sourceType) {
    case 'comment':
      return sourceId
    default:
      return ''
  }
}

export function getSourceUrl(notification: Notification) {
  const {
    sourceType,
    sourceId,
    sourceUserUsername,
    sourceContractCreatorUsername,
    sourceContractSlug,
    sourceSlug,
    reason,
  } = notification

  if (reason === 'market_follows' || reason === 'unique_bettors_on_your_contract')
    return `/${sourceContractCreatorUsername}/${sourceContractSlug}`
  if (sourceType === 'follow') return sourceUserUsername ? `/${sourceUserUsername}` : ''
  if (sourceType === 'group' && sourceSlug) return `${groupPath(sourceSlug)}`
  if (sourceContractCreatorUsername && sourceContractSlug && sourceType === 'user')
    return `/${sourceContractCreatorUsername}/${sourceContractSlug}`
  if (sourceType === 'user' && !sourceContractSlug)
    return sourceUserUsername ? `/${sourceUserUsername}` : ''
  if (sourceContractCreatorUsername && sourceContractSlug) {
    const linkComponent = getSourceIdForLinkComponent(sourceId ?? '', sourceType)
    return linkComponent
      ? `/${sourceContractCreatorUsername}/${sourceContractSlug}#${linkComponent}`
      : `/${sourceContractCreatorUsername}/${sourceContractSlug}`
  }
  if (sourceSlug) {
    const slug = sourceSlug.startsWith('/') ? sourceSlug : '/' + sourceSlug
    const linkComponent = getSourceIdForLinkComponent(sourceId ?? '', sourceType)
    return linkComponent ? `${slug}#${linkComponent}` : slug
  }
  return ''
}

/**
 * Mana bonuses: those for new traders on a Member's markets, and quest
 * payouts (the betting streak's among them). The Inbox rolls a day's up
 * into one line.
 */
export function isManaBonus(notification: Pick<Notification, 'sourceType' | 'reason'>) {
  return (
    notification.sourceType === 'bonus' ||
    notification.sourceType === 'quest_reward' ||
    notification.reason === 'quest_payout'
  )
}

export const ReactionNotificationTypes: Partial<notification_source_types>[] = [
  'comment_like',
  'contract_like',
]

export function combineReactionNotifications(notifications: Notification[]) {
  const groupedNotificationsBySourceType = groupBy(notifications, (n) => {
    const title = n.sourceTitle ?? n.sourceContractTitle ?? n.sourceContractId
    return `${n.sourceType}-${title}-${n.sourceText}`
  })

  const newNotifications = Object.values(groupedNotificationsBySourceType).map((notifications) => {
    const mostRecentNotification = notifications[0]

    return {
      ...mostRecentNotification,
      data: {
        ...mostRecentNotification.data,
        relatedNotifications: notifications,
      },
    }
  })

  return newNotifications as Notification[]
}

// Loop through the contracts and combine the notification items into one
export function combineAndSumIncomeNotifications(notifications: Notification[]) {
  const newNotifications: Notification[] = []
  const groupedNotificationsBySourceType = groupBy(notifications, (n) => n.sourceType)
  const titleForNotification = (notification: Notification) => {
    const outcomeType = notification.data?.outcomeType
    return (
      (notification.sourceTitle ?? notification.sourceContractTitle) +
      (outcomeType !== 'NUMBER' ? (notification.data?.answerText ?? '') : '')
    )
  }

  for (const sourceType in groupedNotificationsBySourceType) {
    // Source title splits by contracts, groups, betting streak bonus
    const groupedNotificationsBySourceTitle = groupBy(
      groupedNotificationsBySourceType[sourceType],
      (notification) => titleForNotification(notification)
    )
    for (const sourceTitle in groupedNotificationsBySourceTitle) {
      const notificationsForSourceTitle = groupedNotificationsBySourceTitle[sourceTitle]

      let sum = 0
      notificationsForSourceTitle.forEach((notification) => {
        sum += parseFloat(notification.sourceText ?? '0')
      })

      const { bet: _, ...otherData } = notificationsForSourceTitle[0]?.data ?? {}

      const newNotification = {
        ...notificationsForSourceTitle[0],
        sourceText: sum.toString(),
        sourceUserUsername: notificationsForSourceTitle[0].sourceUserUsername,
        data: {
          relatedNotifications: notificationsForSourceTitle,
          ...otherData,
        },
      }
      newNotifications.push(newNotification)
    }
  }
  return newNotifications
}
