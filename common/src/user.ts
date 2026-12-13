import { ENV_CONFIG } from './envs/constants'
import { notification_preferences } from './user-notification-preferences'

// New normalized user_bans table schema
// modAlert is stored in user_bans for audit history but doesn't block any actions
export type BanType = 'posting' | 'marketControl' | 'trading' | 'modAlert'

export type UserBan = {
  id: number
  user_id: string
  ban_type: BanType
  reason: string | null
  created_at: number // epoch ms
  created_by: string | null // mod user ID
  // Scheduled expiry for temp bans, epoch ms (null = permanent)
  end_time: number | null
  // Mod user ID, the user themself (modAlert dismissal), or 'system' (auto-expired temp ban)
  ended_by: string | null
  // When the ban was lifted, epoch ms, by a mod or by auto-expiry (null =
  // still active)
  ended_at: number | null
}

// Helper type for active bans (not ended)
export type ActiveBan = UserBan & {
  ended_at: null
  ended_by: null
}

/** A User's role on this instance; most Users have none. */
export type UserRole = 'admin' | 'mod'

/** Whether the User is an Admin or a Mod. */
export const isAdminOrMod = (user: { role?: UserRole } | null | undefined) =>
  user?.role === 'admin' || user?.role === 'mod'

export type User = {
  id: string
  createdTime: number

  /** @deprecated Use username. */
  name: string
  username: string
  avatarUrl: string
  /** An Admin or Mod of this instance; absent for everyone else. */
  role?: UserRole

  // For their user page
  bio?: string
  website?: string
  twitterHandle?: string

  balance: number // M$
  totalDeposits: number
  creatorTraders: {
    daily: number
    weekly: number
    monthly: number
    allTime: number
  }

  /**  @deprecated */
  cashBalance: number // prize points
  /**  @deprecated */
  spiceBalance: number
  /** @deprecated */
  totalCashDeposits: number
  /**@deprecated 2023-01-015 */
  fractionResolvedCorrectly?: number
  /** @deprecated */
  followerCountCached?: number
  /** @deprecated */
  homeSections?: string[]
  /** @deprecated */
  freeQuestionsCreated?: number
  shouldShowWelcome?: boolean
  lastBetTime?: number
  currentBettingStreak?: number
  streakForgiveness: number
  lastStreakFreezeTime?: number // timestamp when a streak freeze was last used
  hasSeenLoanModal?: boolean
  hasSeenContractFollowModal?: boolean
  seenStreakModal?: boolean
  /** @deprecated Use user_bans table instead */
  isBannedFromPosting?: boolean
  /** @deprecated Use user_bans table instead */
  unbanTime?: number

  // USERNAME CHANGE RESTRICTION
  // When false, user cannot change their @username
  // Automatically set to false when any ban is applied (unless mod opts out)
  // Must be manually re-enabled by a mod
  canChangeUsername?: boolean // undefined = allowed, false = restricted

  userDeleted?: boolean
  optOutBetWarnings?: boolean
  // Last state of the "Hide API trades" toggle on trade lists, saved so it
  // sticks across markets and devices (see useHideApiTrades).
  hideApiTrades?: boolean
  // Whether trade tickets open with the order book expanded, saved so it
  // sticks across markets and devices (see useShowOrderBook).
  showOrderBook?: boolean
  isBot?: boolean
  isAdvancedTrader?: boolean

  // Set by super-ban: the user earns reduced quest rewards and no league
  // prizes or free loans.
  bonusEligibility?: 'ineligible'
}

export type PrivateUser = {
  id: string // same as User.id
  email?: string
  old_e_mail?: string // saved from deleted users
  notificationPreferences: notification_preferences
  blockedUserIds: string[]
  blockedByUserIds: string[]
  blockedContractIds: string[]
  blockedGroupSlugs: string[]
}

// TODO: remove. Hardcoding the strings would be better.
// Different views require different language.
export const BETTOR = ENV_CONFIG.bettor
export const BETTORS = ENV_CONFIG.bettor + 's'
export const SINGULAR_BET = ENV_CONFIG.nounBet // prediction (noun)
export const PLURAL_BETS = ENV_CONFIG.nounBet + 's' // predictions (noun)
// export const PRESENT_BET = ENV_CONFIG.presentBet ?? 'trade' // predict (verb)
export const PAST_BET = ENV_CONFIG.verbPastBet // predicted (verb)

export type UserAndPrivateUser = { user: User; privateUser: PrivateUser }
export const MANIFOLD_USER_USERNAME = 'Manifold'
export const MANIFOLD_USER_NAME = 'Manifold'
export const MANIFOLD_AVATAR_URL = '/logo.png'
export const DEFAULT_AVATAR_URL = '/images/default-avatar.png'

export function getCurrentUtcTime(): Date {
  const currentDate = new Date()
  const utcDate = currentDate.toISOString()
  return new Date(utcDate)
}

// Explicitly blocked from full bonus access (super-banned).
export const isBonusBlocked = (user: Pick<User, 'bonusEligibility'>) =>
  user.bonusEligibility === 'ineligible'

// Full bonus/perk access: every account that hasn't been bonus-blocked.
export const hasFullBonusAccess = (user: Pick<User, 'bonusEligibility'>) =>
  !isBonusBlocked(user)
