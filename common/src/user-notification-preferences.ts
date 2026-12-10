import { filterDefined } from './util/array'
import { notification_reason_types, NotificationReason } from './notification'
import { instanceUrl } from './instance-origin'
import { PrivateUser } from './user'

export type notification_destination_types = 'email' | 'browser'
export type notification_preference = keyof notification_preferences
export type notification_preferences = {
  // Watched Markets
  all_comments_on_watched_markets: notification_destination_types[]
  all_answers_on_watched_markets: notification_destination_types[]
  poll_close_on_watched_markets: notification_destination_types[]

  // Comments
  all_replies_to_my_comments_on_watched_markets: notification_destination_types[]
  all_replies_to_my_answers_on_watched_markets: notification_destination_types[]
  all_comments_on_contracts_with_shares_in_on_watched_markets: notification_destination_types[]

  // On users' markets
  your_contract_closed: notification_destination_types[]
  all_comments_on_my_markets: notification_destination_types[]
  all_answers_on_my_markets: notification_destination_types[]
  subsidized_your_market: notification_destination_types[]
  vote_on_your_contract: notification_destination_types[]
  your_poll_closed: notification_destination_types[]
  review_on_your_market: notification_destination_types[]
  review_updated_on_your_market: notification_destination_types[]
  market_follows: notification_destination_types[]

  // Market updates
  resolutions_on_watched_markets: notification_destination_types[]
  resolutions_on_watched_markets_with_shares_in: notification_destination_types[]
  all_votes_on_watched_markets: notification_destination_types[]
  probability_updates_on_watched_markets: notification_destination_types[]
  bounty_awarded: notification_destination_types[]
  bounty_added: notification_destination_types[]
  bounty_canceled: notification_destination_types[]
  market_movements: notification_destination_types[]

  // Balance Changes
  loan_income: notification_destination_types[]
  betting_streaks: notification_destination_types[]
  unique_bettors_on_your_contract: notification_destination_types[]
  limit_order_fills: notification_destination_types[]
  quest_payout: notification_destination_types[]
  liquidity_returned: notification_destination_types[]
  airdrop: notification_destination_types[]

  // Leagues
  league_changed: notification_destination_types[]

  // User-related
  tagged_user: notification_destination_types[]
  tagged_all_traders: notification_destination_types[]
  user_liked_your_content: notification_destination_types[]
  on_new_follow: notification_destination_types[]
  contract_from_followed_user: notification_destination_types[]

  // Membership
  invitation_nominated: notification_destination_types[] // Admins only
  invitee_joined: notification_destination_types[]

  // General
  opt_out_all: notification_destination_types[]
  admin: notification_destination_types[] // Atm this preference isn't checked, it's always assumed true
}

export const getDefaultNotificationPreferences = (isDev?: boolean) => {
  const constructPref = (browserIf: boolean, emailIf: boolean) => {
    const browser = browserIf ? 'browser' : undefined
    const email = isDev ? undefined : emailIf ? 'email' : undefined
    return filterDefined([browser, email]) as notification_destination_types[]
  }
  const defaults: notification_preferences = {
    // Watched Markets
    all_comments_on_watched_markets: constructPref(false, false),
    // Answers
    all_answers_on_watched_markets: constructPref(false, false),
    // Comments
    all_replies_to_my_comments_on_watched_markets: constructPref(true, true),
    all_replies_to_my_answers_on_watched_markets: constructPref(true, true),
    all_comments_on_contracts_with_shares_in_on_watched_markets: constructPref(
      false,
      false
    ),

    // On users' markets
    your_contract_closed: constructPref(true, true), // High priority
    all_comments_on_my_markets: constructPref(true, true),
    all_answers_on_my_markets: constructPref(true, true),
    subsidized_your_market: constructPref(true, true),
    vote_on_your_contract: constructPref(true, true),
    your_poll_closed: constructPref(true, true),
    review_on_your_market: constructPref(true, false),
    review_updated_on_your_market: constructPref(true, false),
    market_follows: constructPref(true, false),
    // Market updates
    resolutions_on_watched_markets: constructPref(true, true),
    all_votes_on_watched_markets: constructPref(false, false),
    resolutions_on_watched_markets_with_shares_in: constructPref(true, true),
    bounty_awarded: constructPref(true, false),
    bounty_added: constructPref(true, false),
    bounty_canceled: constructPref(true, false),
    poll_close_on_watched_markets: constructPref(true, false),
    market_movements: constructPref(true, true),

    // Balance Changes
    loan_income: constructPref(true, false),
    betting_streaks: constructPref(true, false),
    unique_bettors_on_your_contract: constructPref(true, true),
    limit_order_fills: constructPref(true, false),
    quest_payout: constructPref(true, false),
    liquidity_returned: constructPref(true, false),
    airdrop: constructPref(true, false),

    // Leagues
    league_changed: constructPref(true, false),

    // User-related
    tagged_user: constructPref(true, true),
    tagged_all_traders: constructPref(true, false),
    on_new_follow: constructPref(true, true),
    contract_from_followed_user: constructPref(true, false),
    user_liked_your_content: constructPref(true, false),

    // Membership
    invitation_nominated: constructPref(true, false),
    invitee_joined: constructPref(true, false),

    // General
    probability_updates_on_watched_markets: constructPref(true, false),
    admin: constructPref(true, true),
    opt_out_all: [],
  }
  return defaults
}

// Adding a new key:value here is optional, you can just use a key of notification_subscription_types
// You might want to add a key:value here if there will be multiple notification reasons that map to the same
// subscription type, i.e. 'comment_on_contract_you_follow' and 'comment_on_contract_with_users_answer' both map to
// 'all_comments_on_watched_markets' subscription type
// TODO: perhaps better would be to map notification_subscription_types to arrays of notification_reason_types
export const notificationReasonToSubscriptionType: Partial<
  Record<notification_reason_types, notification_preference>
> = {
  bet_fill: 'limit_order_fills',
  comment_on_your_contract: 'all_comments_on_my_markets',
  answer_on_your_contract: 'all_answers_on_my_markets',
  comment_on_contract_you_follow: 'all_comments_on_watched_markets',
  resolution_on_contract_you_follow: 'resolutions_on_watched_markets',
  comment_on_contract_with_users_shares_in:
    'all_comments_on_contracts_with_shares_in_on_watched_markets',
  resolution_on_contract_with_users_shares_in:
    'resolutions_on_watched_markets_with_shares_in',
  comment_on_contract_with_users_answer: 'all_comments_on_watched_markets',
  resolution_on_contract_with_users_answer: 'resolutions_on_watched_markets',
  comment_on_contract_with_users_comment: 'all_comments_on_watched_markets',
  resolution_on_contract_with_users_comment: 'resolutions_on_watched_markets',
  reply_to_users_answer: 'all_replies_to_my_answers_on_watched_markets',
  reply_to_users_comment: 'all_replies_to_my_comments_on_watched_markets',
}

// Preferences split out of an older one. Users who haven't set the newer
// preference keep whatever they chose for the one it was split from.
const inheritedPreferences: Partial<
  Record<notification_preference, notification_preference>
> = {
  tagged_all_traders: 'tagged_user',
}

export const getSavedNotificationDestinations = (
  notificationSettings: Partial<notification_preferences>,
  preference: notification_preference
): notification_destination_types[] => {
  const inheritFrom = inheritedPreferences[preference]
  return (
    notificationSettings[preference] ??
    (inheritFrom ? notificationSettings[inheritFrom] : undefined) ??
    getDefaultNotificationPreferences()[preference] ??
    []
  )
}

export function getNotificationPreference(reason: NotificationReason) {
  return (notificationReasonToSubscriptionType[
    reason as notification_reason_types
  ] ?? reason) as notification_preference
}

export const getNotificationDestinationsForUser = (
  privateUser: PrivateUser,
  // TODO: accept reasons array from most to least important and work backwards
  reason: NotificationReason
) => {
  const notificationSettings = privateUser.notificationPreferences
  try {
    const notificationPreference = getNotificationPreference(reason)
    // Get default destinations if user has no settings for this preference
    // TODO: write the default notif preferences to the user's settings when missing
    const destinations = getSavedNotificationDestinations(
      notificationSettings,
      notificationPreference
    )
    const optOutOfAllSettings = notificationSettings.opt_out_all
    // Your market closure notifications are high priority, opt-out doesn't affect their delivery
    const optedOutOfEmail =
      optOutOfAllSettings.includes('email') &&
      notificationPreference !== 'your_contract_closed'
    const optedOutOfBrowser =
      optOutOfAllSettings.includes('browser') &&
      notificationPreference !== 'your_contract_closed'
    return {
      sendToEmail: destinations.includes('email') && !optedOutOfEmail,
      sendToBrowser: destinations.includes('browser') && !optedOutOfBrowser,
      urlToManageThisNotification: instanceUrl(
        `/notifications?tab=settings&section=${notificationPreference}`
      ),
      notificationPreference,
    }
  } catch {
    // Fail safely
    console.log(
      `couldn't get notification destinations for type ${reason} for user ${privateUser.id}`
    )
    return {
      sendToEmail: false,
      sendToBrowser: false,
      urlToManageThisNotification: '',
    }
  }
}

export const userOptedOutOfBrowserNotifications = (
  privateUser: PrivateUser
) => {
  const { notificationPreferences } = privateUser
  const optOutOfAllSettings = notificationPreferences.opt_out_all
  return optOutOfAllSettings.includes('browser')
}

export const userIsBlocked = (
  privateUserReceiver: PrivateUser,
  userSenderId: string
) => {
  return (
    privateUserReceiver.blockedUserIds.includes(userSenderId) ||
    privateUserReceiver.blockedByUserIds.includes(userSenderId)
  )
}
