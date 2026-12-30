import { MAX_ANSWER_LENGTH, type Answer } from 'common/answer'
import { coerceBoolean, plainTextSchema } from 'common/api/zod-types'
import { AnyBalanceChangeType } from 'common/balance-change'
import type { Bet, LimitBet } from 'common/bet'
import {
  Comment,
  CommentWithTotalReplies,
  MAX_COMMENT_LENGTH,
  type ContractComment,
} from 'common/comment'
import {
  Contract,
  CREATEABLE_OUTCOME_TYPES,
  MarketContract,
  MAX_DESCRIPTION_LENGTH,
  type OutcomeType,
} from 'common/contract'
import type { Row } from 'common/db/types'
import type { ManalinkClaim, ManalinkInfo } from 'common/manalink'
import type { Review, UserRating } from 'common/review'
import { MANA_MIN_BET, STARTING_BALANCE } from 'common/economy'
import {
  INVITATION_POLICIES,
  INVITE_MODES,
  type CreateInvitationResult,
  type Invitation,
  type InvitationCreateResult,
  type InvitationNomination,
  type InvitationSendResult,
  type InvitationSettings,
} from 'common/invitation'
import {
  Group,
  GroupAboutSchema,
  GroupNameSchema,
  LiteGroup,
  MAX_ID_LENGTH,
  MySearchGroupShape,
  SearchGroupParams,
  SearchGroupShape,
  Topic,
} from 'common/group'
import { MARKET_LINK_RELATIONS, MarketLinks } from 'common/market-links'
import { League, type league_user_info } from 'common/leagues'
import {
  CLUB_LEADERBOARD_KINDS,
  CLUB_LEADERBOARD_PERIODS,
  type ClubLeaderboard,
} from 'common/club-leaderboard'
import { isValidTimezone } from 'common/instance-timezone'
import { type LinkPreview } from 'common/link-preview'
import { LiquidityProvision } from 'common/liquidity-provision'
import type { LiquidityWithdrawalPreview } from 'common/liquidity-withdrawal'
import type { CandidateBet } from 'common/new-bet'
import { PERIODS } from 'common/period'
import {
  DAILY_CHANGES_MAX_LIMIT,
  LivePortfolioMetrics,
  PortfolioMetrics,
} from 'common/portfolio-metrics'
import type { ManaPayTxn, Txn } from 'common/txn'
import { z } from 'zod'
import { PrivateUser, User, type UserRole } from '../user'
import {
  FIRESTORE_DOC_REF_ID_REGEX,
  type FullMarketSearchResult,
  MARKET_LIST_PAGE_SIZE,
  searchFollowedProps,
  searchProps,
} from './market-search-types'
import type { MarketCardPage } from './market-card'
import type { MarketRowData, MarketRowDetails } from './market-row'
import type { MarketPageDetails } from './market-page'
import type { HomeSummary } from '../home'
import { type ClubBadges, isBirthday } from '../club-badges'
import { BET_REACTION_TYPES } from '../reaction'
import type { Welcome } from '../welcome'
import {
  FullMarket,
  coverEmojiSchema,
  coverImageSchema,
  createMarketProps,
  resolveMarketProps,
  updateMarketProps,
  type LiteMarket,
} from './market-types'
import { DisplayUser, FullUser } from './user-types'

import { ContractMetric } from 'common/contract-metric'
import { Notification, UnseenNotification } from 'common/notification'
import { NON_POINTS_BETS_LIMIT } from 'common/bet'
import { notification_preference } from 'common/user-notification-preferences'

import { RanksType } from 'common/achievements'
import { MarketDraft } from 'common/drafts'
import { Reaction } from 'common/reaction'
import type { GroupMember } from 'common/group-member'
import { MarketProbsHistory, PROBS_HISTORY_MIN_STEP_MS } from 'common/market-probs-history'
import { DAY_MS, YEAR_MS } from 'common/util/time'
import {
  type AdminMemberInvitation,
  ANALYTICS_PERIODS,
  type AnalyticsReport,
  type InstanceStats,
  type JobStatus,
} from 'common/api/admin-types'
import { MAX_WATCHED_MARKETS, WATCHED_MARKETS_PAGE_SIZE } from 'common/watched-markets'
import { Dictionary } from 'lodash'

const MAX_EXPIRES_AT = 1_000 * YEAR_MS

// Every endpoint needs a signed-in, active User (createuser: a signed-in
// invitee), and every response is `Cache-Control: private, no-store`
// (backend/api/src/hono/typed-endpoint.ts).
type APIGenericSchema = {
  // GET is for retrieval, POST is to mutate something
  method: 'GET' | 'POST'
  // Only picks the URL: `public` endpoints are at /api/v0/<name>, the others
  // at /api/<name> (pathWithPrefix in common/src/api/utils.ts).
  visibility: 'public' | 'undocumented' | 'private'
  // zod schema for the request body (or for params for GET requests)
  props: z.ZodType
  // The predicate receives the validated props from this endpoint's schema.
  coordinated?: true | ((props: never) => boolean)
  // note this has to be JSON serializable
  returns?: Record<string, any>
}

const placeBetProps = z
  .object({
    contractId: z.string(),
    amount: z.number().gte(MANA_MIN_BET),
    replyToCommentId: z.string().optional(),
    limitProb: z.number().gte(0.01).lte(0.99).optional(),
    expiresMillisAfter: z.number().lt(MAX_EXPIRES_AT).optional(),
    silent: z.boolean().optional(),
    expiresAt: z.number().lt(MAX_EXPIRES_AT).optional(),
    // Used for binary and new multiple choice contracts (cpmm-multi-1).
    outcome: z.enum(['YES', 'NO']).default('YES'),
    //Multi
    answerId: z.string().optional(),
    dryRun: z.boolean().optional(),
    deps: z.array(z.string()).optional(),
    deterministic: z.boolean().optional(),
  })
  .strict()

let _apiTypeCheck: { [x: string]: APIGenericSchema }
export const API = (_apiTypeCheck = {
  'refresh-all-clients': {
    method: 'POST',
    visibility: 'public',
    props: z.object({ message: z.string().optional() }),
  },
  'toggle-system-trading-status': {
    method: 'POST',
    visibility: 'undocumented',
    props: z
      .object({
        token: z.enum(['MANA', 'LOAN']),
      })
      .strict(),
    returns: {} as { status: boolean },
  },
  'get-user-info': {
    method: 'GET',
    visibility: 'undocumented',
    props: z
      .object({
        userId: z.string(),
      })
      .strict(),
    returns: {} as {
      user: FullUser
      /** The email on the User's profile (private user data). */
      email?: string
      oldEmail?: string
      /** The email the User signs in with. */
      signInEmail?: string
      role: UserRole | null
      /** When the User was Deactivated, if they are. */
      deactivatedTime: number | null
      /** The Invitation they joined on; null for Users from before Invitations. */
      invitation: AdminMemberInvitation | null
    },
  },
  'admin-search-users-by-email': {
    method: 'GET',
    visibility: 'undocumented',
    props: z
      .object({
        email: z.string(),
        limit: z.coerce.number().gte(1).lte(100).default(10),
      })
      .strict(),
    returns: [] as Array<{
      user: FullUser
      matchedEmail: string
      matchedOnOldEmail: boolean
    }>,
  },
  comment: {
    method: 'POST',
    visibility: 'public',
    returns: {} as ContractComment,
    props: z
      .object({
        contractId: z.string(),
        content: plainTextSchema(MAX_COMMENT_LENGTH).min(1),
        replyToCommentId: z.string().optional(),
        replyToAnswerId: z.string().optional(),
        replyToBetId: z.string().optional(),
        // Mods and admins only
        isModComment: z.boolean().optional(),
      })
      .strict(),
  },

  'follow-contract': {
    method: 'POST',
    visibility: 'public',
    returns: {} as { success: true },
    props: z
      .object({
        contractId: z.string(),
        follow: z.boolean(),
      })
      .strict(),
  },
  // A whole Market, by id or by slug.
  'get-contract': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as Contract,
    props: z.union([
      z.object({ contractId: z.string() }).strict(),
      z.object({ slug: z.string() }).strict(),
    ]),
  },
  'answer/:answerId': {
    method: 'GET',
    visibility: 'public',
    returns: {} as Answer,
    props: z.object({ answerId: z.string() }).strict(),
  },
  'market/:contractId/answers': {
    method: 'GET',
    visibility: 'public',
    returns: [] as Answer[],
    props: z.object({ contractId: z.string() }).strict(),
  },
  'hide-comment': {
    method: 'POST',
    visibility: 'public',
    returns: {} as { success: boolean },
    props: z
      .object({
        commentPath: z.string(),
        action: z.enum(['hide', 'delete']).optional().default('hide'),
      })
      .strict(),
  },
  'edit-comment': {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { success: boolean; mentions: string[] },
    props: z
      .object({
        contractId: z.string(),
        commentId: z.string(),
        content: plainTextSchema(MAX_COMMENT_LENGTH).min(1),
      })
      .strict(),
  },
  'leave-review': {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { success: boolean },
    props: z
      .object({
        marketId: z.string(),
        review: plainTextSchema(MAX_COMMENT_LENGTH).optional(),
        rating: z.number().gte(0).lte(5).int(),
      })
      .strict(),
  },
  'pin-comment': {
    method: 'POST',
    visibility: 'undocumented',
    props: z.object({ commentPath: z.string() }).strict(),
  },
  comments: {
    method: 'GET',
    visibility: 'public',
    returns: [] as ContractComment[],
    props: z
      .object({
        contractId: z.string().optional(),
        contractSlug: z.string().optional(),
        afterTime: z.coerce.number().optional(),
        limit: z.coerce.number().gte(0).lte(1000).default(1000),
        page: z.coerce.number().gte(0).default(0),
        userId: z.string().optional(),
        order: z.enum(['likes', 'newest', 'oldest']).optional(),
        isPolitics: coerceBoolean.optional(),
      })
      .strict(),
  },
  'user-comments': {
    method: 'GET',
    visibility: 'public',
    returns: [] as Comment[],
    props: z
      .object({
        afterTime: z.coerce.number().optional(),
        limit: z.coerce.number().gte(0).lte(1000).default(1000),
        page: z.coerce.number().gte(0).default(0),
        userId: z.string(),
        term: z.string().optional(),
      })
      .strict(),
  },
  bet: {
    // A dry run only reads.
    coordinated: (props: z.output<typeof placeBetProps>) => !props.dryRun,
    method: 'POST',
    visibility: 'public',
    returns: {} as CandidateBet & { betId: string },
    props: placeBetProps,
  },
  // Onboarding: a signed-in invitee picks a username and becomes a User.
  createuser: {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { user: User; privateUser: PrivateUser },
    props: z
      .object({
        username: z.string().trim().min(1).max(25),
        // Accepted for older clients. Usernames supply all attribution.
        name: z.string().trim().min(1).max(30).optional(),
      })
      .strict(),
  },
  'admin-invitations': {
    method: 'GET',
    visibility: 'undocumented',
    props: z.object({}).strict(),
    returns: [] as Invitation[],
  },
  'admin-create-invitation': {
    method: 'POST',
    visibility: 'undocumented',
    props: z
      .object({
        email: z.string().trim().email(),
        startingMana: z.number().finite().gte(0).default(STARTING_BALANCE),
        role: z.enum(['admin', 'mod']).optional(),
        send: z.boolean().default(true),
      })
      .strict(),
    returns: {} as InvitationCreateResult,
  },
  'admin-revoke-invitation': {
    method: 'POST',
    visibility: 'undocumented',
    props: z.object({ id: z.string() }).strict(),
    returns: {} as Invitation,
  },
  'admin-send-invitation': {
    method: 'POST',
    visibility: 'undocumented',
    props: z.object({ id: z.string() }).strict(),
    returns: {} as InvitationSendResult,
  },
  // Who may invite (the Invitation policy) and the starting Mana of an
  // Invitation an Admin doesn't make. Any User may read them.
  'get-invitation-settings': {
    method: 'GET',
    visibility: 'undocumented',
    props: z.object({}).strict(),
    returns: {} as InvitationSettings,
  },
  'admin-update-invitation-settings': {
    method: 'POST',
    visibility: 'undocumented',
    props: z
      .object({
        policy: z.enum(INVITATION_POLICIES).optional(),
        startingMana: z.number().finite().gte(0).optional(),
      })
      .strict(),
    returns: {} as InvitationSettings,
  },
  // A Mod's or User's invite, as the policy allows: an Invitation with the
  // instance's starting Mana and no role, or a Nomination for the Admins.
  'create-invitation': {
    method: 'POST',
    visibility: 'undocumented',
    props: z
      .object({
        email: z.string().trim().email(),
        expectedMode: z.enum(INVITE_MODES),
      })
      .strict(),
    returns: {} as CreateInvitationResult,
  },
  'my-invitations': {
    method: 'GET',
    visibility: 'undocumented',
    props: z.object({}).strict(),
    returns: {} as {
      settings: InvitationSettings
      invitations: Invitation[]
      nominations: InvitationNomination[]
    },
  },
  'resend-my-invitation': {
    method: 'POST',
    visibility: 'undocumented',
    props: z.object({ id: z.string() }).strict(),
    returns: {} as InvitationSendResult,
  },
  'revoke-my-invitation': {
    method: 'POST',
    visibility: 'undocumented',
    props: z.object({ id: z.string() }).strict(),
    returns: {} as Invitation,
  },
  'withdraw-nomination': {
    method: 'POST',
    visibility: 'undocumented',
    props: z.object({ id: z.string() }).strict(),
    returns: {} as InvitationNomination,
  },
  'admin-nominations': {
    method: 'GET',
    visibility: 'undocumented',
    props: z.object({}).strict(),
    returns: [] as InvitationNomination[],
  },
  // Approving makes the Invitation, in the nominator's name, and sends it.
  'admin-decide-nomination': {
    method: 'POST',
    visibility: 'undocumented',
    props: z.object({ id: z.string(), decision: z.enum(['approved', 'declined']) }).strict(),
    returns: {} as {
      nomination: InvitationNomination
      invitation?: InvitationCreateResult
    },
  },
  // Admin, or Mod, or neither. The last Admin can't give up the role.
  'admin-set-user-role': {
    method: 'POST',
    visibility: 'undocumented',
    props: z
      .object({
        userId: z.string(),
        role: z.enum(['admin', 'mod']).nullable(),
      })
      .strict(),
    returns: {} as { role: 'admin' | 'mod' | null },
  },
  // The scheduled jobs, with their schedules and last runs.
  'admin-jobs': {
    method: 'GET',
    visibility: 'undocumented',
    props: z.object({}).strict(),
    returns: {} as { jobs: JobStatus[] },
  },
  // Starts a scheduled job now, as a Workflow instance.
  'admin-run-job': {
    method: 'POST',
    visibility: 'undocumented',
    props: z.object({ name: z.string() }).strict(),
    returns: {} as { instanceId: string },
  },
  // Activity on the instance, counted from the database.
  'admin-stats': {
    method: 'GET',
    visibility: 'undocumented',
    props: z.object({}).strict(),
    returns: {} as InstanceStats,
  },
  // What Workers Analytics Engine recorded: events, API and page health,
  // jobs, emails and realtime, for the period and optionally one User.
  'admin-analytics': {
    method: 'GET',
    visibility: 'undocumented',
    props: z
      .object({
        period: z.enum(ANALYTICS_PERIODS).default('day'),
        userId: z.string().min(1).max(64).optional(),
      })
      .strict(),
    returns: {} as AnalyticsReport,
  },
  // Revokes every session and API key and blocks sign-in; content stays.
  'admin-deactivate-user': {
    method: 'POST',
    visibility: 'undocumented',
    props: z.object({ userId: z.string() }).strict(),
    returns: {} as { success: true },
  },
  'admin-reactivate-user': {
    method: 'POST',
    visibility: 'undocumented',
    props: z.object({ userId: z.string() }).strict(),
    returns: {} as { success: true },
  },
  // Mana from the bank, shown in the User's balance changes with the message.
  'admin-grant-mana': {
    coordinated: true,
    method: 'POST',
    visibility: 'undocumented',
    props: z
      .object({
        userId: z.string(),
        amount: z.number().positive().lte(1_000_000),
        message: z.string().trim().max(200).optional(),
      })
      .strict(),
    returns: {} as { txnId: string },
  },
  'get-system-trading-status': {
    method: 'GET',
    visibility: 'undocumented',
    props: z.object({}).strict(),
    returns: {} as { MANA: boolean; LOAN: boolean },
  },
  'multi-bet': {
    coordinated: true,
    method: 'POST',
    visibility: 'public',
    returns: [] as (CandidateBet & { betId: string })[],
    props: z
      .object({
        contractId: z.string(),
        amount: z.number().gte(1),
        limitProb: z.number().gte(0).lte(1).optional(),
        expiresAt: z.number().lt(MAX_EXPIRES_AT).optional(),
        answerIds: z.array(z.string()).min(1),
        deterministic: z.boolean().optional(),
      })
      .strict(),
  },
  'multi-sell': {
    coordinated: true,
    method: 'POST',
    visibility: 'public',
    returns: [] as (CandidateBet & { betId: string })[],
    props: z
      .object({
        contractId: z.string(),
        answerIds: z.array(z.string()).min(1),
        deterministic: z.boolean().optional(),
        requireAllAnswers: z.boolean().optional(),
      })
      .strict(),
  },
  leaderboard: {
    method: 'GET',
    visibility: 'public',
    returns: [] as { userId: string; score: number }[],
    props: z
      .object({
        groupId: z.string().optional(),
        limit: z.coerce.number().min(1).max(100).default(50),
        token: z.enum(['MANA']).default('MANA'),
        // Within a topic, profit and Total gain are both the profit from
        // that topic's markets.
        kind: z.enum(['creator', 'profit', 'total-gain', 'loss', 'volume']),
      })
      .strict(),
  },
  'club-leaderboard': {
    method: 'GET',
    visibility: 'undocumented',
    // Every Member, ranked by live Betting profit or Total gain: all time,
    // or since `month` (YYYY-MM, else the current one) began in `timeZone`
    // (the Instance timezone if none). Within a topic, Betting profit on its
    // markets, all time only: Total gain covers all of a Member's Mana.
    returns: {} as ClubLeaderboard,
    props: z
      .object({
        kind: z.enum(CLUB_LEADERBOARD_KINDS).default('profit'),
        period: z.enum(CLUB_LEADERBOARD_PERIODS).default('all-time'),
        month: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'A month is YYYY-MM')
          .optional(),
        timeZone: z.string().refine(isValidTimezone, 'Unknown timezone').optional(),
        topicId: z.string().optional(),
      })
      .strict()
      .refine((p) => !(p.topicId && p.period === 'month'), {
        message: 'A topic ranks all time only',
      })
      .refine((p) => !(p.topicId && p.kind === 'total-gain'), {
        message: 'A topic ranks by Betting profit only',
      })
      .refine((p) => !(p.month && p.period !== 'month'), {
        message: 'A month goes with the month period',
      }),
  },
  'bet/cancel/:betId': {
    coordinated: true,
    method: 'POST',
    visibility: 'public',
    props: z.object({ betId: z.string() }).strict(),
    returns: {} as LimitBet,
  },
  // sell shares
  'market/:contractId/sell': {
    coordinated: true,
    method: 'POST',
    visibility: 'public',
    returns: {} as CandidateBet & { betId: string },
    props: z
      .object({
        contractId: z.string(),
        shares: z.number().positive().optional(), // leave it out to sell all shares
        outcome: z.enum(['YES', 'NO']),
        answerId: z.string().optional(), // Required for multi binary markets
        deterministic: z.boolean().optional(),
        deps: z.array(z.string()).optional(),
        sellForUserId: z.string().optional(), // Admin-only: sell for another user
      })
      .strict(),
  },
  // Apply share identities to collapse mixed YES/NO positions on a sum-to-one
  // multi-choice market into all-YES (with at least one zero) and redeem the
  // minimum across outcomes as cash. Pure accounting — no AMM, no fees.
  'market/:contractId/rebalance': {
    coordinated: true,
    method: 'POST',
    visibility: 'public',
    returns: {} as {
      cashRedeemed: number
      minShares: number
      betCount: number
      loanPaid: number
      interestPaid: number
    },
    props: z
      .object({
        contractId: z.string(),
      })
      .strict(),
  },
  'get-user-limit-orders-with-contracts': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as {
      bets: LimitBet[]
      contracts: MarketContract[]
    },
    props: z
      .object({
        userId: z.string(),
        count: z.coerce.number().lte(5000),
        includeExpired: coerceBoolean.optional().default(false),
        includeCancelled: coerceBoolean.optional().default(false),
        includeFilled: coerceBoolean.optional().default(false),
      })
      .strict(),
  },
  bets: {
    method: 'GET',
    visibility: 'public',
    returns: [] as Bet[],
    props: z
      .object({
        id: z.string().optional(),
        userId: z.string().optional(),
        username: z.string().optional(),
        contractId: z.string().or(z.array(z.string())).optional(),
        contractSlug: z.string().optional(),
        answerId: z.string().optional(),
        // market: z.string().optional(), // deprecated, synonym for `contractSlug`
        limit: z.coerce.number().gte(0).lte(50000).default(NON_POINTS_BETS_LIMIT),
        before: z.string().optional(),
        after: z.string().optional(),
        beforeTime: z.coerce.number().optional(),
        afterTime: z.coerce.number().optional(),
        order: z.enum(['asc', 'desc']).optional(),
        kinds: z.enum(['open-limit']).optional(),
        minAmount: z.coerce.number().positive().optional(),
        // undocumented fields. idk what a good api interface would be
        filterRedemptions: coerceBoolean.optional(),
        includeZeroShareRedemptions: coerceBoolean.optional(),
        excludeApi: coerceBoolean.optional(),
        commentRepliesOnly: coerceBoolean.optional(),
        count: coerceBoolean.optional(),
        points: coerceBoolean.optional(),
      })
      .strict(),
  },
  'bet-points': {
    method: 'GET',
    visibility: 'public',
    returns: [] as Bet[],
    props: z
      .object({
        contractId: z.string(),
        answerId: z.string().optional(),
        limit: z.coerce.number().gte(0).lte(50000).default(5000),
        beforeTime: z.coerce.number(),
        afterTime: z.coerce.number(),
        filterRedemptions: coerceBoolean.optional(),
        includeZeroShareRedemptions: coerceBoolean.optional(),
      })
      .strict(),
  },
  'unique-bet-group-count': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as { count: number },
    props: z
      .object({
        contractId: z.string(),
      })
      .strict(),
  },
  'get-daily-changed-metrics-and-contracts': {
    method: 'GET',
    visibility: 'undocumented',
    props: z
      .object({
        limit: z.coerce.number().int().min(1).max(DAILY_CHANGES_MAX_LIMIT),
        userId: z.string(),
        balance: z.coerce.number(),
      })
      .strict(),
    returns: {} as {
      manaMetrics: ContractMetric[]
      contracts: MarketContract[]
      manaProfit: number
      manaInvestmentValue: number
      balance: number
    },
  },
  // deprecated. use /bets?username= instead
  'user/:username/bets': {
    method: 'GET',
    visibility: 'public',
    returns: [] as Bet[],
    props: z
      .object({
        username: z.string(),
        limit: z.coerce.number().gte(0).lte(1000).default(1000),
      })
      .strict(),
  },
  'group/:slug': {
    method: 'GET',
    visibility: 'public',
    returns: {} as Group,
    props: z.object({ slug: z.string() }),
  },
  'group/:slug/groups': {
    method: 'GET',
    visibility: 'public',
    returns: {} as { above: LiteGroup[]; below: LiteGroup[] },
    props: z.object({ slug: z.string() }).strict(),
  },
  'group/by-id/:id/groups': {
    method: 'GET',
    visibility: 'public',
    returns: {} as { above: LiteGroup[]; below: LiteGroup[] },
    props: z.object({ id: z.string() }).strict(),
  },
  'group/by-id/:id': {
    method: 'GET',
    visibility: 'public',
    returns: {} as Group,
    props: z.object({ id: z.string() }).strict(),
  },
  // deprecated. use /markets?groupId= instead
  'group/by-id/:id/markets': {
    method: 'GET',
    visibility: 'public',
    returns: [] as LiteMarket[],
    props: z
      .object({
        id: z.string(),
        limit: z.coerce.number().gte(0).lte(1000).default(500),
      })
      .strict(),
  },
  'group/:slug/delete': {
    method: 'POST',
    visibility: 'public',
    props: z.object({ slug: z.string() }),
  },
  'group/by-id/:id/delete': {
    method: 'POST',
    visibility: 'public',
    props: z.object({ id: z.string() }),
  },
  'group/:slug/block': {
    method: 'POST',
    visibility: 'public',
    props: z.object({ slug: z.string() }),
  },
  'group/:slug/unblock': {
    method: 'POST',
    visibility: 'public',
    props: z.object({ slug: z.string() }).strict(),
  },
  'group/by-id/:topId/group/:bottomId': {
    method: 'POST',
    visibility: 'public',
    props: z
      .object({
        topId: z.string(),
        bottomId: z.string(),
        remove: z.boolean().optional(),
      })
      .strict(),
    returns: {} as { status: 'success' },
  },
  groups: {
    method: 'GET',
    visibility: 'public',
    returns: [] as Group[],
    props: z
      .object({
        availableToUserId: z.string().optional(),
        beforeTime: z.coerce.number().int().optional(),
        limit: z.coerce.number().gte(0).lte(1000).default(500),
      })
      .strict(),
  },
  'market/:id': {
    method: 'GET',
    visibility: 'public',
    returns: {} as LiteMarket | FullMarket,
    props: z.object({ id: z.string(), lite: coerceBoolean.optional() }),
  },
  'market/:id/prob': {
    method: 'GET',
    visibility: 'public',
    returns: {} as {
      prob?: number
      answerProbs?: { [answerId: string]: number }
    },
    props: z.object({ id: z.string() }).strict(),
  },
  'market-probs': {
    method: 'GET',
    visibility: 'public',
    returns: {} as {
      [contractId: string]: {
        prob?: number
        answerProbs?: { [answerId: string]: number }
      }
    },
    props: z
      .object({
        ids: z.array(z.string()).max(100),
      })
      .strict(),
  },
  // Each market's probability every `step` ms from `start` to now, rebuilt
  // from bets: the election map's rewind. `start` sits on the step grid so
  // viewers share cached responses.
  'market-probs-history': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as MarketProbsHistory,
    props: z
      .object({
        ids: z.array(z.string()).min(1).max(100),
        start: z.coerce.number().int(),
        step: z.coerce.number().int().gte(PROBS_HISTORY_MIN_STEP_MS).lte(DAY_MS),
      })
      .strict()
      .refine((p) => p.start % p.step === 0, {
        message: 'start must be a multiple of step',
      }),
  },
  'markets-by-ids': {
    method: 'GET',
    visibility: 'undocumented',
    returns: [] as Contract[],
    props: z
      .object({
        ids: z.array(z.string()).max(100),
      })
      .strict(),
  },
  'market-cards': {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as MarketCardPage & { memberId: string },
    props: z.discriminatedUnion('mode', [
      z
        .object({
          mode: z.literal('page'),
          cursor: z
            .object({
              beforeTime: z.number().int(),
              beforeId: z.string().min(1),
            })
            .strict()
            .optional(),
        })
        .strict(),
      z
        .object({
          mode: z.literal('ids'),
          ids: z.array(z.string().min(1)).min(1).max(MARKET_LIST_PAGE_SIZE),
        })
        .strict(),
    ]),
  },
  'market-row-snapshots': {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { rows: MarketRowData[]; heldIds: string[]; details: MarketRowDetails[] },
    props: z.object({ ids: z.array(z.string()).min(1).max(MARKET_LIST_PAGE_SIZE) }).strict(),
  },
  // Home's Your line, the Get started checklist and the Market the greeting
  // asks the Member to resolve.
  'home-summary': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as HomeSummary,
    // The Member's timezone, whose day and week the figures cover.
    props: z.object({ timeZone: z.string().max(64) }).strict(),
  },
  // The welcome page's figures: the Member's starting Mana and the busiest
  // open yes-or-no Market (decision Q29).
  welcome: {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as Welcome,
    props: z.object({}).strict(),
  },
  // deprecated. use /market/:id?lite=true instead
  'market/:id/lite': {
    method: 'GET',
    visibility: 'public',
    returns: {} as LiteMarket,
    props: z.object({ id: z.string() }),
  },
  'slug/:slug': {
    method: 'GET',
    visibility: 'public',
    returns: {} as LiteMarket | FullMarket,
    props: z.object({ slug: z.string(), lite: coerceBoolean.optional() }),
  },
  market: {
    coordinated: true,
    method: 'POST',
    visibility: 'public',
    returns: {} as LiteMarket,
    props: createMarketProps,
  },
  'market/:contractId/update': {
    // Every edit, so its broadcast carries the market's revision (ADR 0009).
    coordinated: true,
    method: 'POST',
    visibility: 'public',
    props: updateMarketProps,
    returns: {} as { success: true },
  },
  'market/:contractId/close': {
    coordinated: true,
    method: 'POST',
    visibility: 'public',
    // returns: {} as LiteMarket,
    props: z
      .object({
        contractId: z.string(),
        closeTime: z.number().int().nonnegative().optional(),
      })
      .strict(),
  },
  'market/:contractId/resolve': {
    coordinated: true,
    method: 'POST',
    visibility: 'public',
    // When one answer was resolved: its resolution revision once resolved
    returns: {} as { message: string; resolutionRevision?: number },
    props: resolveMarketProps,
  },
  'market/:contractId/add-liquidity': {
    coordinated: true,
    method: 'POST',
    visibility: 'public',
    returns: {} as LiquidityProvision,
    props: z
      .object({
        contractId: z.string(),
        amount: z.number().gt(0).finite(),
        // Subsidize a SINGLE answer (its own binary CPMM) instead of the whole market. Omit for
        // the whole-market add. The subsidy lands in that answer's subsidyPool and the per-answer
        // drizzle deepens it losslessly (float-p for cpmm-multi-2) — see add-liquidity.ts.
        answerId: z.string().optional(),
      })
      .strict(),
  },
  'market/:contractId/remove-liquidity': {
    coordinated: true,
    method: 'POST',
    visibility: 'public',
    returns: {} as LiquidityProvision,
    props: z
      .object({
        contractId: z.string(),
        amount: z.number().gt(0).finite(),
      })
      .strict(),
  },
  // What a withdrawal of `amount` by the caller would do now, as the
  // withdrawal itself works it out: for the liquidity modal.
  'market/:contractId/liquidity-withdrawal-preview': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as LiquidityWithdrawalPreview,
    props: z
      .object({
        contractId: z.string(),
        amount: z.coerce.number().gt(0).finite(),
      })
      .strict(),
  },
  'market/:contractId/add-bounty': {
    coordinated: true,
    method: 'POST',
    visibility: 'public',
    returns: {} as Txn,
    props: z
      .object({
        contractId: z.string(),
        amount: z.number().gt(0).finite(),
      })
      .strict(),
  },
  'market/:contractId/award-bounty': {
    coordinated: true,
    method: 'POST',
    visibility: 'public',
    returns: {} as Txn,
    props: z
      .object({
        contractId: z.string(),
        commentId: z.string(),
        amount: z.number().gt(0).finite(),
      })
      .strict(),
  },
  'market/:contractId/group': {
    method: 'POST',
    visibility: 'public',
    props: z
      .object({
        contractId: z.string(),
        groupId: z.string(),
        remove: z.boolean().default(false),
      })
      .strict(),
    returns: {} as { success: true },
  },
  'market/:contractId/groups': {
    method: 'GET',
    visibility: 'public',
    props: z.object({ contractId: z.string() }),
    returns: [] as LiteGroup[],
  },
  'market/:contractId/answer': {
    coordinated: true,
    method: 'POST',
    visibility: 'public',
    returns: {} as { newAnswerId: string },
    props: z
      .object({
        contractId: z.string().max(MAX_ANSWER_LENGTH),
        text: z.string().min(1).max(MAX_ANSWER_LENGTH),
      })
      .strict(),
  },
  'market/:contractId/block': {
    method: 'POST',
    visibility: 'public',
    props: z.object({ contractId: z.string().regex(FIRESTORE_DOC_REF_ID_REGEX) }).strict(),
  },
  'market/:contractId/unblock': {
    method: 'POST',
    visibility: 'public',
    props: z.object({ contractId: z.string().regex(FIRESTORE_DOC_REF_ID_REGEX) }).strict(),
  },
  unresolve: {
    coordinated: true,
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { success: true },
    props: z
      .object({
        contractId: z.string().max(MAX_ANSWER_LENGTH),
        answerId: z.string().max(MAX_ANSWER_LENGTH).optional(),
      })
      .strict(),
  },
  leagues: {
    method: 'GET',
    visibility: 'public',
    returns: [] as League[],
    props: z
      .object({
        userId: z.string().optional(),
        cohort: z.string().optional(),
        season: z.coerce.number().optional(),
      })
      .strict(),
  },
  'league-standings': {
    method: 'GET',
    visibility: 'undocumented',
    // A season's league rows with each User's rank in their cohort, most
    // mana earned first; only the User's own row, if userId is given.
    returns: [] as league_user_info[],
    props: z
      .object({
        season: z.coerce.number().int(),
        userId: z.string().optional(),
      })
      .strict(),
  },
  markets: {
    method: 'GET',
    visibility: 'public',
    returns: [] as LiteMarket[],
    props: z
      .object({
        limit: z.coerce.number().gte(0).lte(1000).default(500),
        sort: z
          .enum(['created-time', 'updated-time', 'last-bet-time', 'last-comment-time'])
          .optional(),
        order: z.enum(['asc', 'desc']).optional(),
        before: z.string().optional(),
        userId: z.string().optional(),
        groupId: z.string().optional(),
      })
      .strict(),
  },
  'search-markets': {
    method: 'GET',
    visibility: 'public',
    returns: [] as LiteMarket[],
    props: searchProps,
  },
  'search-markets-full': {
    method: 'GET',
    visibility: 'undocumented',
    returns: [] as FullMarketSearchResult[],
    props: searchProps,
  },
  'recent-markets': {
    method: 'GET',
    visibility: 'undocumented',
    returns: [] as Contract[],
    props: searchProps,
  },
  // Followed topics' Markets, with the caller's Topics they were read from
  // (followedTopicsBasis), from the same read.
  'search-followed-markets': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as { contracts: FullMarketSearchResult[]; followedBasis: string },
    props: searchFollowedProps,
  },
  managram: {
    coordinated: true,
    method: 'POST',
    visibility: 'public',
    props: z
      .object({
        amount: z.number().finite(),
        toIds: z.array(z.string()),
        message: z.string().max(MAX_COMMENT_LENGTH),
        groupId: z.string().max(MAX_ID_LENGTH).optional(),
        token: z.enum(['M$']).default('M$'),
      })
      .strict(),
  },
  manalink: {
    method: 'POST',
    visibility: 'public',
    returns: {} as { slug: string },
    props: z
      .object({
        amount: z.number().positive().finite().safe(),
        expiresTime: z.number().lt(MAX_EXPIRES_AT).optional(),
        maxUses: z.number().optional(),
        message: z.string().optional(),
      })
      .strict(),
  },
  'repay-loan': {
    coordinated: true,
    method: 'POST',
    visibility: 'undocumented',
    props: z.object({
      amount: z.number().positive(),
      contractId: z.string().optional(),
      answerId: z.string().optional(),
    }),
    returns: {} as { repaid: number; remainingLoan: number },
  },
  'get-total-loan-amount': {
    method: 'GET',
    visibility: 'undocumented',
    props: z.object({}),
    returns: {} as { totalOwed: number },
  },
  // deprecated. use /txns instead
  managrams: {
    method: 'GET',
    visibility: 'public',
    returns: [] as ManaPayTxn[],
    props: z
      .object({
        toId: z.string().optional(),
        fromId: z.string().optional(),
        limit: z.coerce.number().gte(0).lte(100).default(100),
        before: z.coerce.number().optional(),
        after: z.coerce.number().optional(),
      })
      .strict(),
  },
  'market/:id/positions': {
    method: 'GET',
    visibility: 'public',
    returns: [] as ContractMetric[],
    props: z
      .object({
        id: z.string(),
        userId: z.string().optional(),
        // Every position of these Users on the market.
        userIds: z.array(z.string()).max(200).optional(),
        answerId: z.string().optional(),
        summaryOnly: z
          .boolean()
          .or(z.enum(['true', 'false']).transform((value) => value === 'true'))
          .optional(),
        top: z.undefined().or(z.coerce.number()),
        bottom: z.undefined().or(z.coerce.number()),
        // Skips this many of both the top and the bottom.
        offset: z.coerce.number().gte(0).default(0),
        order: z.enum(['shares', 'profit']).optional(),
      })
      .strict(),
  },
  'comment-threads': {
    method: 'GET',
    visibility: 'public',
    props: z
      .object({
        contractId: z.string(),
        limit: z.coerce.number().gte(0).lte(100).default(10),
        page: z.coerce.number().gte(0).default(0),
      })
      .strict(),
    returns: {} as {
      replyComments: ContractComment[]
      parentComments: ContractComment[]
    },
  },
  'comment-thread': {
    method: 'GET',
    visibility: 'public',
    props: z
      .object({
        contractId: z.string(),
        commentId: z.string(),
      })
      .strict(),
    returns: {} as {
      parentComment: ContractComment | null
      replyComments: ContractComment[]
      parentComments: ContractComment[]
      nextParentComments: ContractComment[]
      nextReplyComments: ContractComment[]
    },
  },
  me: {
    method: 'GET',
    visibility: 'public',
    props: z.object({}),
    returns: {} as FullUser,
  },
  'me/update': {
    method: 'POST',
    visibility: 'public',
    props: z.object({
      userId: z.string().optional(), // Admin-only: specify user to update
      username: z.string().trim().min(1).optional(),
      avatarUrl: z.string().optional(),
      bio: z.string().optional(),
      website: z.string().optional(),
      twitterHandle: z.string().optional(),
      // MM-DD, or empty to clear it.
      birthday: z
        .string()
        .refine((value) => value === '' || isBirthday(value), 'A birthday is MM-DD')
        .optional(),
      // settings
      optOutBetWarnings: z.boolean().optional(),
      isAdvancedTrader: z.boolean().optional(),
      hideApiTrades: z.boolean().optional(),
      showOrderBook: z.boolean().optional(),
      //internal
      seenStreakModal: z.boolean().optional(),
      shouldShowWelcome: z.boolean().optional(),
      hasSeenContractFollowModal: z.boolean().optional(),
      hasSeenLoanModal: z.boolean().optional(),
    }),
    returns: {} as FullUser,
  },
  'me/delete': {
    method: 'POST',
    visibility: 'public',
    props: z.object({
      username: z.string(), // just so you're sure
    }),
  },
  'me/private': {
    method: 'GET',
    visibility: 'public',
    props: z.object({}),
    returns: {} as PrivateUser,
  },
  'me/private/update': {
    method: 'POST',
    visibility: 'private',
    props: z
      .object({
        email: z.string().email().optional(),
      })
      .strict(),
  },
  'get-user-private-data': {
    method: 'GET',
    visibility: 'public',
    props: z.object({
      userId: z.string(),
    }),
    returns: {} as PrivateUser,
  },
  'user/:username': {
    method: 'GET',
    visibility: 'public',
    returns: {} as FullUser,
    props: z.object({ username: z.string() }).strict(),
  },
  'user/:username/lite': {
    method: 'GET',
    visibility: 'public',
    returns: {} as DisplayUser,
    props: z.object({ username: z.string() }).strict(),
  },
  'user/by-id/:id': {
    method: 'GET',
    visibility: 'public',
    // Do not add a caching strategy here. New users need up-to-date data.
    returns: {} as FullUser,
    props: z.object({ id: z.string() }).strict(),
  },
  'user/by-id/:id/lite': {
    method: 'GET',
    visibility: 'public',
    returns: {} as DisplayUser,
    props: z.object({ id: z.string() }).strict(),
  },
  'users/by-id': {
    method: 'GET',
    visibility: 'public',
    returns: [] as DisplayUser[],
    props: z.object({ ids: z.array(z.string()) }).strict(),
  },
  'users/by-id/balance': {
    method: 'GET',
    visibility: 'undocumented',
    returns: [] as { id: string; balance: number }[],
    props: z.object({ ids: z.array(z.string()) }).strict(),
  },
  'user/by-id/:id/block': {
    method: 'POST',
    visibility: 'public',
    props: z.object({ id: z.string().regex(FIRESTORE_DOC_REF_ID_REGEX) }).strict(),
  },
  'user/by-id/:id/unblock': {
    method: 'POST',
    visibility: 'public',
    props: z.object({ id: z.string().regex(FIRESTORE_DOC_REF_ID_REGEX) }).strict(),
  },
  users: {
    method: 'GET',
    visibility: 'public',
    returns: [] as FullUser[],
    props: z
      .object({
        limit: z.coerce.number().gte(0).lte(1000).default(500),
        order: z.enum(['asc', 'desc']).optional().default('desc'),
        before: z.string().optional(),
      })
      .strict(),
  },
  'search-users': {
    method: 'GET',
    visibility: 'undocumented',
    returns: [] as FullUser[],
    props: z
      .object({
        term: z.string(),
        limit: z.coerce.number().gte(0).lte(1000).default(500),
        page: z.coerce.number().gte(0).default(0),
        // Leaves out Deactivated Members.
        activeOnly: coerceBoolean.optional(),
      })
      .strict(),
  },
  'search-contract-positions': {
    method: 'GET',
    visibility: 'undocumented',
    returns: [] as DisplayUser[],
    props: z
      .object({
        term: z.string(),
        contractId: z.string(),
        limit: z.coerce.number().gte(0).lte(100).default(10),
      })
      .strict(),
  },
  'update-notif-settings': {
    method: 'POST',
    visibility: 'undocumented',
    props: z.object({
      type: z.string() as z.ZodType<notification_preference>,
      medium: z.enum(['email', 'browser']),
      enabled: z.boolean(),
    }),
  },
  react: {
    method: 'POST',
    visibility: 'undocumented',
    props: z
      .object({
        contentId: z.string(),
        contentType: z.enum(['comment', 'contract', 'bet']),
        remove: z.boolean().optional(),
        reactionType: z
          .enum(['like', 'dislike', ...BET_REACTION_TYPES])
          .optional()
          .default('like'),
      })
      .strict(),
    returns: { success: true },
  },
  'fetch-link-preview': {
    method: 'GET',
    visibility: 'private',
    props: z.object({ url: z.string() }).strict(),
    // isImage: the link is an image itself, shown as one (ADR 0008).
    returns: {} as LinkPreview & { isImage?: boolean },
  },
  'get-related-markets-by-group': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as {
      groupContracts: Contract[]
    },
    props: z
      .object({
        contractId: z.string(),
        limit: z.coerce.number().gte(0).lte(100),
        offset: z.coerce.number().gte(0),
      })
      .strict(),
  },
  'set-bot-status': {
    method: 'POST',
    visibility: 'undocumented',
    props: z.object({
      userId: z.string(),
      isBot: z.boolean(),
    }),
    returns: {} as { success: boolean },
  },
  'ban-user': {
    method: 'POST',
    visibility: 'undocumented',
    props: z
      .object({
        userId: z.string(),
        unban: z.boolean().optional(),
        unbanTime: z.number().optional(),
        bans: z
          .object({
            posting: z.boolean().optional(),
            marketControl: z.boolean().optional(),
            trading: z.boolean().optional(),
            purchase: z.boolean().optional(),
            modAlert: z.boolean().optional(), // false to clear active mod alert
          })
          .optional(),
        unbanTimes: z
          .object({
            posting: z.number().optional(),
            marketControl: z.number().optional(),
            trading: z.number().optional(),
            purchase: z.number().optional(),
            modAlert: z.number().optional(), // mod alerts don't auto-expire, but included for type consistency
          })
          .optional(),
        reason: z.string().optional(),
        modAlert: z
          .object({
            message: z.string(),
          })
          .optional(),
        unbanNote: z.string().optional(), // mod notes when removing a ban (not shown to user)
        // Username change restriction - defaults to restricting when any ban is applied
        // Set to true to allow username changes, false to restrict, undefined to use default behavior
        allowUsernameChange: z.boolean().optional(),
        // Remove all active bans at once, creates a single combined history record
        removeAllBans: z.boolean().optional(),
        // Clear a specific mod alert by ID (used when multiple alerts exist)
        clearAlertId: z.number().optional(),
      })
      .strict(),
    returns: {} as { success: boolean },
  },
  'dismiss-mod-alert': {
    method: 'POST',
    visibility: 'undocumented',
    props: z
      .object({
        alertId: z.number().optional(), // Specific alert to dismiss, or all if not provided
      })
      .strict(),
    returns: {} as { success: boolean },
  },
  'super-ban-user': {
    // Cancels the User's Markets.
    coordinated: true,
    method: 'POST',
    visibility: 'undocumented',
    props: z
      .object({
        userId: z.string(),
      })
      .strict(),
    returns: {} as { success: boolean; skippedMarketCleanup: boolean },
  },
  'get-user-bans': {
    method: 'GET',
    visibility: 'undocumented',
    props: z
      .object({
        userId: z.string(),
      })
      .strict(),
    returns: {} as {
      bans: {
        id: number
        user_id: string
        ban_type: string
        reason: string | null
        created_at: number
        created_by: string | null
        end_time: number | null
        ended_by: string | null
        ended_at: number | null
      }[]
    },
  },
  'get-seen-market-ids': {
    method: 'POST',
    visibility: 'undocumented',
    props: z.object({
      contractIds: z.array(z.string()),
      types: z
        .array(z.enum(['page', 'card', 'promoted']))
        .min(1)
        .optional(),
      since: z.number(),
    }),
    returns: [] as string[],
  },
  'search-groups': {
    method: 'GET',
    visibility: 'undocumented',
    // Is there a way to infer return { lite:[] as LiteGroup[] } if type is 'lite'?
    returns: {
      full: [] as Group[],
      lite: [] as LiteGroup[],
    },
    props: SearchGroupParams(SearchGroupShape),
  },
  'search-my-groups': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {
      full: [] as Group[],
      lite: [] as LiteGroup[],
    },
    props: SearchGroupParams(MySearchGroupShape),
  },
  'get-groups-with-top-contracts': {
    method: 'GET',
    visibility: 'undocumented',
    returns: [] as { topic: Topic; contracts: Contract[] }[],
    props: z.object({}),
  },
  'get-balance-changes': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as {
      changes: AnyBalanceChangeType[]
      /**
       * The Balance just after the page's newest change, read with the page:
       * the running balances count back from it. Null with a `before` date or
       * a change type, whose pages don't follow on from the present.
       */
      balance: number | null
    },
    props: z
      .object({
        before: z.coerce.number().optional(),
        after: z.coerce.number().default(0),
        limit: z.coerce.number().gte(0).lte(1000).default(100),
        offset: z.coerce.number().gte(0).default(0),
        userId: z.string(),
        changeType: z.string().optional(),
      })
      .strict(),
  },
  // Events from the browser's track(), batched, for Analytics Engine.
  'track-events': {
    method: 'POST',
    visibility: 'undocumented',
    props: z
      .object({
        events: z
          .array(
            z
              .object({
                name: z.string().min(1).max(100),
                contractId: z.string().max(100).optional(),
                properties: z.record(z.unknown()).optional(),
              })
              .strict()
          )
          .max(50),
      })
      .strict(),
    returns: {} as { success: true },
  },
  // Records a share of a question, for the daily sharing quest.
  'record-contract-interaction': {
    method: 'POST',
    visibility: 'public',
    props: z.object({
      contractId: z.string(),
      kind: z.enum(['page share']),
    }),
    returns: {} as { status: 'success' },
  },
  'record-contract-view': {
    method: 'POST',
    visibility: 'public',
    props: z.object({
      userId: z.string().optional(),
      contractId: z.string(),
      kind: z.enum(['page', 'card', 'promoted']),
    }),
    returns: {} as { status: 'success' },
  },
  'record-comment-view': {
    method: 'POST',
    visibility: 'public',
    props: z.object({
      contractId: z.string(),
      commentId: z.string(),
    }),
    returns: {} as { status: 'success' },
  },
  'get-followed-groups': {
    method: 'GET',
    visibility: 'public',
    props: z.object({
      userId: z.string(),
    }),
    returns: {} as {
      groups: Group[]
    },
  },
  'get-watched-markets': {
    method: 'GET',
    visibility: 'public',
    props: z
      .object({
        userId: z.string(),
        term: z.string().optional(),
        limit: z.coerce.number().gte(0).lte(MAX_WATCHED_MARKETS).default(WATCHED_MARKETS_PAGE_SIZE),
        offset: z.coerce.number().gte(0).default(0),
        includeFollowFingerprint: coerceBoolean.optional(),
      })
      .strict(),
    returns: {} as {
      contracts: Contract[]
      totalCount: number
      followFingerprint?: string
    },
  },
  'get-user-portfolio': {
    method: 'GET',
    visibility: 'public',
    props: z.object({
      userId: z.string(),
    }),
    returns: {} as LivePortfolioMetrics,
  },
  'get-user-portfolio-history': {
    method: 'GET',
    visibility: 'public',
    props: z.object({
      userId: z.string(),
      period: z.enum(PERIODS),
    }),
    returns: {} as PortfolioMetrics[],
  },
  'get-feed': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as {
      contracts: Contract[]
      idsToReason: { [id: string]: string }
    },
    props: z
      .object({
        userId: z.string(),
        limit: z.coerce.number().gt(0).lte(100).default(100),
        offset: z.coerce.number().gte(0).default(0),
        ignoreContractIds: z.array(z.string()).optional(),
      })
      .strict(),
  },
  'get-notifications': {
    method: 'GET',
    visibility: 'undocumented',
    returns: [] as Notification[],
    props: z
      .object({
        after: z.coerce.number().optional(),
        limit: z.coerce.number().gte(0).lte(1000).default(100),
      })
      .strict(),
  },
  'get-unseen-notifications': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as { count: number } | UnseenNotification[],
    props: z
      .object({
        mode: z.literal('count').optional(),
        seenAfter: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).default(0),
        timeZone: z.string().trim().min(1).max(64).default('UTC'),
      })
      .strict(),
  },
  txns: {
    method: 'GET',
    visibility: 'public',
    props: z
      .object({
        token: z.enum(['M$']).optional(),
        offset: z.coerce.number().default(0),
        limit: z.coerce.number().gte(0).lte(100).default(100),
        before: z.coerce.number().optional(),
        after: z.coerce.number().optional(),
        toId: z.string().optional(),
        fromId: z.string().optional(),
        // Either side: what the User paid or received.
        userId: z.string().optional(),
        category: z.string().optional(),
        ignoreCategories: z.array(z.string()).optional(),
      })
      .strict(),
    returns: [] as Txn[],
  },
  'cast-poll-vote': {
    // Counts the vote into the poll as read.
    coordinated: true,
    method: 'POST',
    visibility: 'public',
    returns: {} as { status: string; voteId: string },
    props: z
      .object({
        contractId: z.string(),
        voteId: z.string().optional(),
        voteIds: z.array(z.string()).optional(),
        rankedVoteIds: z.array(z.string()).optional(),
      })
      .strict(),
  },
  'get-next-loan-amount': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as {
      maxGeneralLoan: number
      currentLoan: number
      available: number
      dailyLimit: number
      todayLoans: number
      availableToday: number
      // Free/margin loan breakdown
      currentFreeLoan?: number
      currentMarginLoan?: number
      freeLoanAvailable?: number
      canClaimFreeLoan?: boolean
      // Equity-based calculation fields (equity = portfolioValue - loans)
      equity?: number
      portfolioValue?: number
    },
    props: z.object({
      userId: z.string(),
    }),
  },
  'get-market-loan-max': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as {
      maxLoan: number
      currentLoan: number
      currentFreeLoan: number
      currentMarginLoan: number
      available: number
      equityLimit: number
      totalPositionValue: number
      eligible: boolean
      eligibilityReason?: string
      // Aggregate limits (tier-specific % of equity across all markets)
      aggregateLimit: number
      totalLoanAllMarkets: number
      availableAggregate: number
      // Daily limits (10% of equity per day)
      dailyLimit: number
      todayLoans: number
      availableToday: number
      // Per-answer loan data (for multi-choice markets)
      answerLoans?: Array<{
        answerId: string
        loan: number
        freeLoan: number
        marginLoan: number
        positionValue: number
      }>
    },
    props: z.object({
      contractId: z.string(),
      answerId: z.string().optional(),
    }),
  },
  'get-free-loan-available': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as {
      available: number
      canClaim: boolean
      lastClaimTime: number | null
      // Breakdown by position
      positions: Array<{
        contractId: string
        answerId: string | null
        payout: number
        invested: number
        freeLoanContribution: number
      }>
      // Current totals
      currentFreeLoan: number
      currentMarginLoan: number
      totalLoan: number
      // Limits
      maxLoan: number
      dailyLimit: number
      todayLoans: number
      // Today's claimed free loan
      todaysFreeLoan: number
    },
    props: z.object({ userId: z.string() }),
  },
  'claim-free-loan': {
    coordinated: true,
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as {
      success: boolean
      amount: number
      distributed: Array<{
        contractId: string
        answerId: string | null
        amount: number
      }>
    },
    props: z.object({}),
  },
  'get-user-achievements': {
    method: 'GET',
    visibility: 'public',
    returns: {} as {
      userId: string
      creatorTraders: number
      totalVolumeMana: number
      seasonsPlatinumOrHigher: number
      seasonsDiamondOrHigher: number
      seasonsMasters: number
      numberOfComments: number
      totalLiquidityCreatedMarkets: number
      totalTradesCount: number
      totalMarketsCreated: number
      accountAgeYears: number
      profitableMarketsCount: number
      unprofitableMarketsCount: number
      largestProfitableTradeValue: number
      largestUnprofitableTradeValue: number
      longestBettingStreak: number
      largestLeagueSeasonEarnings: number
      ranks: RanksType
    },
    props: z
      .object({
        userId: z.string(),
      })
      .strict(),
  },
  'get-user-calibration': {
    method: 'GET',
    visibility: 'public',
    returns: {} as {
      calibration: {
        yesPoints: { x: number; y: number }[]
        noPoints: { x: number; y: number }[]
        totalBets: number
        /** The resolved Yes/No markets bet on (CALIBRATION_MIN_MARKETS). */
        markets: number
        /** Mean squared gap between the Chance bet toward and the outcome. */
        brierScore: number | null
      }
      performanceStats: {
        /** Betting profit, live. */
        totalProfit: number
        /** Betting profit over the last 12 months, from the snapshot a year ago. */
        profit365: number
        /** The live figures behind totalProfit: the chart ends at them. */
        live: {
          timestamp: number
          balance: number
          investmentValue: number
          totalDeposits: number
        } | null
      }
    },
    props: z
      .object({
        userId: z.string(),
      })
      .strict(),
  },
  'get-site-activity': {
    method: 'GET',
    visibility: 'public',
    returns: {} as {
      bets: Bet[]
      comments: CommentWithTotalReplies[]
      newContracts: Contract[]
      relatedContracts: Contract[]
      /** Markets resolved most recently first (the 'results' type). */
      resolvedContracts: Contract[]
      /** The text of each answer a resolved market chose, by answer id. */
      answerTexts: { [answerId: string]: string }
      hasMore: boolean
      activityCursor?: string
      activityUpdate?: { keys: string[]; hasMore: boolean }
    },
    props: z
      .object({
        limit: z.coerce.number().int().nonnegative().default(10),
        offset: z.coerce.number().int().nonnegative().default(0),
        withActivityCursor: coerceBoolean.optional(),
        activityAfter: z
          .string()
          .max(101)
          .regex(/^\d+(?::\d+){5}$/)
          .refine((cursor) => cursor.split(':').every((part) => Number.isSafeInteger(Number(part))))
          .optional(),
        blockedUserIds: z.array(z.string()).optional(),
        blockedGroupSlugs: z.array(z.string()).optional(),
        blockedContractIds: z.array(z.string()).optional(),
        topicIds: z.array(z.string()).optional(),
        types: z
          .array(z.enum(['bets', 'comments', 'markets', 'limit-orders', 'results']))
          .optional(),
        minBetAmount: z.coerce.number().optional(),
        onlyFollowedTopics: coerceBoolean.optional(),
        onlyFollowedContracts: coerceBoolean.optional(),
        onlyFollowedUsers: coerceBoolean.optional(),
        userId: z.string().optional(),
      })
      .strict(),
  },
  'get-user-contract-metrics-with-contracts': {
    method: 'GET',
    visibility: 'public',
    returns: {} as {
      metricsByContract: Dictionary<ContractMetric[]>
      // NOTE: this only returns the currently used contract props to save on bandwidth
      contracts: MarketContract[]
    },
    props: z
      .object({
        userId: z.string(),
        limit: z.coerce.number().gte(0).lte(10_000).default(100),
        offset: z.coerce.number().gte(0).optional(),
        perAnswer: coerceBoolean.optional(),
        order: z.enum(['lastBetTime', 'profit']).optional(),
      })
      .strict(),
  },
  'comment-reactions': {
    method: 'GET',
    visibility: 'public',
    returns: [] as Reaction[],
    props: z
      .object({
        contentIds: z.array(z.string()),
        contentType: z.enum(['comment', 'contract', 'bet']),
      })
      .strict(),
  },
  // The crown, the wooden spoon and today's birthdays (common/club-badges).
  'club-badges': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as ClubBadges,
    props: z.object({}).strict(),
  },
  // The Members with the site open right now: a socket to Realtime.
  'club-presence': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as { userIds: string[] },
    props: z.object({}).strict(),
  },
  'mark-all-notifications-new': {
    method: 'POST',
    visibility: 'public',
    props: z.object({}).strict(),
    returns: {} as { success: boolean },
  },
  'get-contract-voters': {
    method: 'GET',
    visibility: 'public',
    props: z
      .object({
        contractId: z.string(),
      })
      .strict(),
    returns: [] as DisplayUser[],
  },
  'get-contract-option-voters': {
    method: 'GET',
    visibility: 'public',
    props: z.object({ contractId: z.string(), optionId: z.string() }),
    returns: [] as DisplayUser[],
  },

  'save-market-draft': {
    method: 'POST',
    visibility: 'public',
    returns: {} as { id: number },
    props: z
      .object({
        data: z.object({
          question: z.string(),
          description: plainTextSchema(MAX_DESCRIPTION_LENGTH).optional(),
          // The creatable types, not a free string: a draft is a market in
          // progress, so it must be a type create-market accepts.
          outcomeType: z.enum(CREATEABLE_OUTCOME_TYPES),
          answers: z.array(z.string()).optional(),
          liquidityTier: z.number().optional(),
          shouldAnswersSumToOne: z.boolean().optional(),
          addAnswersMode: z.enum(['DISABLED', 'ONLY_CREATOR', 'ANYONE']).optional(),
          answerProbs: z.array(z.number()).optional(),
          probability: z.number().optional(),
          min: z.number().optional(),
          max: z.number().optional(),
          minString: z.string().optional(),
          maxString: z.string().optional(),
          unit: z.string().optional(),
          includeSeeResults: z.boolean().optional(),
          pollType: z.enum(['single', 'multi-select', 'ranked-choice']).optional(),
          maxSelections: z.number().optional(),
          closeDate: z.string().optional(),
          closeHoursMinutes: z.string().optional(),
          neverCloses: z.boolean().optional(),
          hasManuallyEditedCloseDate: z.boolean().optional(),
          inheritedCloseTimeFrom: z.string().optional(),
          linkedToContractId: z.string().optional(),
          linkRelation: z.enum(MARKET_LINK_RELATIONS).optional(),
          visibility: z.string(),
          selectedGroups: z.array(z.any()),
          coverEmoji: coverEmojiSchema.optional(),
          coverImageUrl: coverImageSchema.optional(),
          savedAt: z.number(),
        }),
      })
      .strict(),
  },

  'get-market-drafts': {
    method: 'GET',
    visibility: 'public',
    returns: [] as MarketDraft[],
    props: z.object({}).strict(),
  },

  'delete-market-draft': {
    method: 'POST',
    visibility: 'public',
    returns: {} as { success: boolean },
    props: z
      .object({
        id: z.coerce.number(),
      })
      .strict(),
  },
  'get-season-info': {
    method: 'GET',
    visibility: 'public',
    props: z.object({
      season: z.coerce.number().int().positive().optional(),
    }),
    returns: {} as {
      season: number
      /** The Club's first season: its seasons are numbered from it. */
      firstSeason: number
      standingsPublishedAt: number | null
      startTime: number // epoch ms
      endTime: number | null // epoch ms, null if a *mystery* for clients
      status: 'active' | 'processing' | 'complete'
    },
  },
  'mark-notification-read': {
    method: 'POST',
    visibility: 'private',
    returns: {} as { success: boolean },
    props: z
      .object({
        notificationId: z.string(),
      })
      .strict(),
  },
  'mark-notifications-read': {
    method: 'POST',
    visibility: 'private',
    returns: {} as { success: boolean },
    props: z
      .object({
        notificationIds: z.array(z.string()),
      })
      .strict(),
  },
  // Opening a notification marks it seen. Opening the Inbox leaves the rest
  // unread until Mark all read.
  'mark-notifications-seen': {
    method: 'POST',
    visibility: 'private',
    returns: {} as { success: boolean },
    props: z
      .object({
        notificationIds: z.array(z.string()).max(100),
      })
      .strict(),
  },
  'get-user-last-active-time': {
    method: 'GET',
    visibility: 'undocumented',
    props: z
      .object({
        userId: z.string(),
      })
      .strict(),
    returns: {} as { lastActiveTime: number | null },
  },
  'get-predictle-markets': {
    method: 'GET',
    visibility: 'undocumented',
    props: z.object({}).strict(),
    returns: {} as {
      markets: {
        id: string
        question: string
        slug: string
        creatorUsername: string
        prob: number
      }[]
      correctOrder: Record<string, number>
      dateString: string
      puzzleNumber: number
    },
  },
  'save-predictle-result': {
    method: 'POST',
    visibility: 'undocumented',
    props: z
      .object({
        puzzleNumber: z.number(),
        won: z.boolean(),
        // Full game state for cross-device sync
        gameState: z.object({
          orderedMarketIds: z.array(z.string()),
          attempts: z.array(
            z.object({
              marketId: z.string(),
              feedback: z.array(z.enum(['correct', 'incorrect'])),
            })
          ),
        }),
      })
      .strict(),
    returns: {} as { success: boolean },
  },
  'get-predictle-result': {
    method: 'GET',
    visibility: 'undocumented',
    props: z.object({ puzzleNumber: z.coerce.number() }).strict(),
    returns: {} as {
      hasResult: boolean
      result?: {
        won: boolean
        gameState: {
          orderedMarketIds: string[]
          attempts: {
            marketId: string
            feedback: ('correct' | 'incorrect')[]
          }[]
        }
      }
    },
  },
  'get-predictle-percentile': {
    method: 'GET',
    visibility: 'undocumented',
    props: z
      .object({
        puzzleNumber: z.coerce.number(),
        attempts: z.coerce.number(),
      })
      .strict(),
    returns: {} as {
      percentile: number // 0-100, percentage of users you beat
      totalUsers: number
    },
  },
  'get-bettors-from-bet-ids': {
    method: 'GET',
    visibility: 'undocumented',
    props: z
      .object({
        betIds: z.array(z.string()).max(50),
      })
      .strict(),
    returns: {} as Record<string, { id: string; username: string; name: string }>,
  },
  'get-top-markets-yesterday': {
    method: 'GET',
    visibility: 'undocumented',
    props: z.object({}).strict(),
    returns: {} as {
      topByTraders: {
        contract: Contract
        tradersYesterday: number
      }[]
      topByViews: {
        contract: Contract
        viewsYesterday: number
      }[]
    },
  },

  // Link a market to the market it's about (common/market-links), replacing
  // any parent it had. The market's creator or a mod.
  'link-market': {
    method: 'POST',
    visibility: 'undocumented',
    props: z
      .object({
        contractId: z.string().min(1).max(MAX_ID_LENGTH),
        parentContractId: z.string().min(1).max(MAX_ID_LENGTH),
        relation: z.enum(MARKET_LINK_RELATIONS).optional(),
      })
      .strict(),
    returns: {} as { success: true },
  },
  // Remove a market's link: its creator, the parent's creator, or a mod.
  'unlink-market': {
    method: 'POST',
    visibility: 'undocumented',
    props: z
      .object({
        contractId: z.string().min(1).max(MAX_ID_LENGTH),
      })
      .strict(),
    returns: {} as { success: true },
  },
  // What a market is linked to and what's linked to it: a market's info
  // dialog, and the markets under a race on the election map.
  'get-market-links': {
    method: 'GET',
    visibility: 'undocumented',
    props: z
      .object({
        contractId: z.string().min(1).max(MAX_ID_LENGTH),
      })
      .strict(),
    returns: {} as MarketLinks,
  },
  // Formerly Express routes (old-routes.ts), at the same paths.
  completequest: {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { count: number; txn?: Txn; bonusAmount?: number },
    props: z
      .object({
        questType: z.enum(['SHARES'] as const),
      })
      .strict(),
  },
  'create-chart-annotation': {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { success: true; id: number },
    props: z
      .object({
        contractId: z.string().max(MAX_ID_LENGTH),
        eventTime: z
          .number()
          .refine((value) => Number.isFinite(new Date(value).getTime()), 'Invalid annotation date'),

        text: z.string().min(1).max(MAX_ANSWER_LENGTH).optional(),
        commentId: z.string().optional(),
        thumbnailUrl: z.string().optional(),
        externalUrl: z.string().optional(),
        answerId: z.string().max(MAX_ANSWER_LENGTH).optional(),
        probChange: z.number().max(1).min(-1).optional(),
      })
      .strict(),
  },
  creategroup: {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { status: 'success'; group: Group },
    props: z
      .object({
        name: GroupNameSchema,
        memberIds: z.array(z.string().min(1).max(MAX_ID_LENGTH)),
        about: GroupAboutSchema.optional(),
        privacyStatus: z.enum(['public', 'curated']),
      })
      .strict(),
  },
  'delete-chart-annotation': {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { success: true; id: number },
    props: z
      .object({
        id: z.number(),
      })
      .strict(),
  },
  'delete-market': {
    // Checks the Market is resolved N/A, which unresolve changes.
    coordinated: true,
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { status: 'success' },
    props: z
      .object({
        contractId: z.string(),
      })
      .strict(),
  },
  'edit-answer-cpmm': {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { status: 'success' },
    props: z
      .object({
        contractId: z.string().max(MAX_ANSWER_LENGTH),
        answerId: z.string().max(MAX_ANSWER_LENGTH),
        text: z.string().min(1).max(MAX_ANSWER_LENGTH).optional(),
        color: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .optional(),
      })
      .strict(),
  },
  'follow-topic': {
    method: 'POST',
    visibility: 'undocumented',
    // member is the new membership when following.
    returns: {} as { status: 'success'; member?: GroupMember },
    props: z
      .object({
        groupId: z.string(),
        follow: z.boolean().default(true),
      })
      .strict(),
  },
  getuserisgroupmember: {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { isGroupMember: boolean },
    props: z
      .object({
        groupSlug: z.string(),
      })
      .strict(),
  },
  'league-activity': {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as {
      contracts: Contract[]
      bets: Bet[]
      comments: ContractComment[]
    },
    props: z
      .object({
        season: z.number(),
        cohort: z.string(),
      })
      .strict(),
  },
  updategroup: {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { status: 'success' },
    props: z
      .object({
        id: z.string(),
        about: GroupAboutSchema.optional(),
        name: GroupNameSchema.optional(),
        bannerUrl: z.string().optional(),
      })
      .strict(),
  },
  updategroupprivacy: {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { status: 'success'; message: string },
    props: z
      .object({
        groupId: z.string(),
        privacy: z.enum(['public', 'curated']),
      })
      .strict(),
  },
  updatememberrole: {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { status: 'success'; member: GroupMember },
    props: z
      .object({
        groupId: z.string(),
        memberId: z.string(),
        role: z.enum(['admin', 'member', 'moderator']),
      })
      .strict(),
  },
  'cancel-bounty': {
    coordinated: true,
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { status: 'success'; txn: Txn },
    props: z
      .object({
        contractId: z.string(),
      })
      .strict(),
  },
  claimmanalink: {
    coordinated: true,
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { message: string },
    props: z.object({ slug: z.string() }).strict(),
  },
  searchgiphy: {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { status: 'success' | 'failure'; data: unknown },
    props: z
      .object({
        term: z.string().max(100),
        limit: z.number().int().gte(1).lte(50),
      })
      .strict(),
  },
  'follow-user': {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { success: true },
    props: z
      .object({
        userId: z.string().describe('id of the person you want to follow'),
        follow: z.boolean().describe('Whether you want to follow or unfollow'),
      })
      .strict(),
  },
  markallnotifications: {
    method: 'POST',
    visibility: 'undocumented',
    returns: {} as { success: true },
    props: z.object({}).strict(),
  },

  // Reads that replace the web client's direct database queries.

  // Positions on a market
  'market/:id/position-counts': {
    method: 'GET',
    visibility: 'undocumented',
    // total counts unique holders across the whole market. Top-level yes/no
    // and profit/loss come from summary rows, and answers have their own counts.
    returns: {} as PositionCounts & {
      profit: number
      loss: number
      answers: { [answerId: string]: PositionCounts }
    },
    props: z.object({ id: z.string() }).strict(),
  },
  // What the market page shows beyond the Market: whether it has API bets,
  // and once resolved, its first caller and biggest winner.
  'market/:id/page-details': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as MarketPageDetails,
    props: z.object({ id: z.string() }).strict(),
  },
  'market/:id/profit-rank': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as { rank: number },
    props: z.object({ id: z.string(), profit: z.coerce.number() }).strict(),
  },
  'market/:id/versus-positions': {
    method: 'GET',
    visibility: 'undocumented',
    // User ids, largest combined holding first.
    returns: {} as { yes: string[]; no: string[] },
    props: z
      .object({
        id: z.string(),
        mainAnswerId: z.string(),
        otherAnswerId: z.string(),
      })
      .strict(),
  },
  'get-held-market-ids': {
    method: 'GET',
    visibility: 'undocumented',
    // Of contractIds, those where the User holds shares.
    returns: [] as string[],
    props: z
      .object({
        userId: z.string(),
        contractIds: z.array(z.string()).max(500),
      })
      .strict(),
  },

  // Market details
  'market/:id/liquidity': {
    method: 'GET',
    visibility: 'undocumented',
    returns: [] as LiquidityProvision[],
    props: z.object({ id: z.string() }).strict(),
  },
  'market/:id/chart-annotations': {
    method: 'GET',
    visibility: 'undocumented',
    returns: [] as Row<'chart_annotations'>[],
    props: z.object({ id: z.string() }).strict(),
  },
  'market/:id/edits': {
    method: 'GET',
    visibility: 'undocumented',
    // Newest first. Each row holds the market as it was before that edit.
    returns: {} as { count: number; edits?: Row<'contract_edits'>[] },
    props: z.object({ id: z.string(), countOnly: coerceBoolean.optional() }).strict(),
  },
  'get-my-poll-vote': {
    method: 'GET',
    visibility: 'undocumented',
    // The options the caller voted for, best ranked first.
    returns: {} as { optionIds: string[] },
    props: z.object({ contractId: z.string() }).strict(),
  },
  'get-is-following-market': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as { following: boolean },
    props: z.object({ contractId: z.string() }).strict(),
  },
  'get-platform-calibration': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as { calibration: Record<string, any> | null },
    props: z.object({}).strict(),
  },
  'markets-in-topics': {
    method: 'GET',
    visibility: 'undocumented',
    // Public markets tagged with any of topicSlugs and none of ignoreSlugs,
    // most recently updated first; only those in contractIds, if given.
    returns: [] as Contract[],
    props: z
      .object({
        topicSlugs: z.array(z.string()).min(1).max(100),
        ignoreSlugs: z.array(z.string()).max(100).optional(),
        contractIds: z.array(z.string()).max(500).optional(),
        limit: z.coerce.number().gte(1).lte(1000).default(100),
      })
      .strict(),
  },

  // Comments
  'get-comment': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as ContractComment,
    props: z.object({ commentId: z.string() }).strict(),
  },
  'pinned-comments': {
    method: 'GET',
    visibility: 'undocumented',
    returns: [] as ContractComment[],
    props: z.object({ contractId: z.string() }).strict(),
  },
  'comment-count': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as { count: number },
    props: z.object({ contractId: z.string() }).strict(),
  },
  'comment-edits': {
    method: 'GET',
    visibility: 'undocumented',
    // Newest first. Each row holds the comment as it was before that edit.
    returns: [] as Row<'contract_comment_edits'>[],
    props: z.object({ commentId: z.string() }).strict(),
  },

  // Topics
  'get-my-group-roles': {
    method: 'GET',
    visibility: 'undocumented',
    // The Topics the caller follows, with their role in each.
    returns: [] as { groupId: string; role: GroupMember['role'] }[],
    props: z.object({ groupId: z.string().optional() }).strict(),
  },
  'groups-by-slugs': {
    method: 'GET',
    visibility: 'undocumented',
    returns: [] as Group[],
    props: z.object({ slugs: z.array(z.string()).max(100) }).strict(),
  },
  'trending-topics': {
    method: 'GET',
    visibility: 'undocumented',
    // The most important Topics, leaving out the rating ones.
    returns: [] as Group[],
    props: z.object({ limit: z.coerce.number().int().gte(1).lte(100) }).strict(),
  },

  // Users
  'get-user-count': {
    method: 'GET',
    visibility: 'undocumented',
    // Active Users.
    returns: {} as { count: number },
    props: z.object({}).strict(),
  },
  'get-user-ranks': {
    method: 'GET',
    visibility: 'undocumented',
    // Rank by all-time profit and by unique traders on their markets; null
    // when the User has no portfolio yet.
    returns: {} as {
      profitRank: number | null
      totalGainRank: number | null
      /** How many Members the money leaderboards rank. */
      rankedCount: number
      creatorRank: number
    },
    props: z.object({ userId: z.string() }).strict(),
  },
  'get-profile-stats': {
    method: 'GET',
    visibility: 'undocumented',
    // A profile's header, the same for every viewer: live Betting profit and
    // its rank as the leaderboard ranks it (null for a Member it doesn't
    // rank), the listed markets they've created, and how many resolved
    // Yes/No markets their Calibration has to go on.
    returns: {} as {
      bettingProfit: number
      profitRank: number | null
      rankedCount: number
      marketsCreated: number
      calibrationMarkets: number
    },
    props: z.object({ userId: z.string() }).strict(),
  },
  'get-unresolved-markets-count': {
    method: 'GET',
    visibility: 'undocumented',
    // The User's markets that closed and still await resolution.
    returns: {} as { count: number },
    props: z.object({ userId: z.string() }).strict(),
  },
  'get-liked-markets': {
    method: 'GET',
    visibility: 'undocumented',
    // The 1000 most recently liked, and how many in all.
    returns: {} as {
      markets: {
        id: string
        question: string
        slug: string
        outcomeType: OutcomeType
      }[]
      count: number
    },
    props: z.object({ userId: z.string() }).strict(),
  },
  'get-user-follows': {
    method: 'GET',
    visibility: 'undocumented',
    // Who the User follows, and who follows them.
    returns: {} as { following: string[]; followers: string[] },
    props: z.object({ userId: z.string() }).strict(),
  },
  'get-is-following': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as { following: boolean },
    props: z.object({ userId: z.string(), followId: z.string() }).strict(),
  },
  'get-user-rating': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as UserRating,
    props: z.object({ userId: z.string() }).strict(),
  },
  'get-user-reviews': {
    method: 'GET',
    visibility: 'undocumented',
    // Reviews of the User's markets, newest first.
    returns: [] as Review[],
    props: z.object({ userId: z.string() }).strict(),
  },
  'get-my-review': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as { review: Review | null },
    props: z.object({ contractId: z.string() }).strict(),
  },

  // Quests and manalinks
  'get-quest-scores': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as {
      [scoreId: string]: { score: number; idempotencyKey: string | null }
    },
    props: z.object({ userId: z.string(), scoreIds: z.array(z.string()).max(50) }).strict(),
  },
  'get-manalink': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as ManalinkInfo & { numClaims: number; claimedByMe: boolean },
    props: z.object({ slug: z.string() }).strict(),
  },
  'get-my-manalinks': {
    method: 'GET',
    visibility: 'undocumented',
    returns: {} as { manalinks: ManalinkInfo[]; claims: ManalinkClaim[] },
    props: z.object({}).strict(),
  },
} as const)

/** Holders of a market's (or an answer's) shares, and of each outcome. */
type PositionCounts = { total: number; yes: number; no: number }

export type APIPath = keyof typeof API
export type APISchema<N extends APIPath> = (typeof API)[N]

/** The write-coordination policy for an endpoint, evaluated after validation. */
export const getCoordinationPolicy = <N extends APIPath>(name: N) => {
  const entry: APIGenericSchema = API[name]
  return entry.coordinated as true | ((props: ValidatedAPIParams<N>) => boolean) | undefined
}

export type APIParams<N extends APIPath> = z.input<APISchema<N>['props']>
export type ValidatedAPIParams<N extends APIPath> = z.output<APISchema<N>['props']>

export type APIResponse<N extends APIPath> =
  APISchema<N> extends {
    returns: Record<string, any>
  }
    ? APISchema<N>['returns']
    : void

export type APIResponseOptionalContinue<N extends APIPath> =
  | { continue: () => Promise<void>; result: APIResponse<N> }
  | APIResponse<N>
