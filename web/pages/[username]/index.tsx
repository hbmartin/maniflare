import { CogIcon } from '@heroicons/react/outline'
import clsx from 'clsx'
import Head from 'next/head'
import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useState } from 'react'

import { RanksType } from 'common/achievements'
import { DIVISION_NAMES, getLeaguePath } from 'common/leagues'
import { User } from 'common/user'
import { formatMoney, formatWithCommas } from 'common/util/format'
import { removeUndefinedProps } from 'common/util/object'
import { UserBetsTable } from 'web/components/bet/user-bets-table'
import { FollowButton } from 'web/components/buttons/follow-button'
import { TextButton } from 'web/components/buttons/text-button'
import { UserSettingButton } from 'web/components/buttons/user-settings-button'
import { UserCommentsList } from 'web/components/comments/profile-comments'
import { BackButton } from 'web/components/contract/back-button'
import { FollowList } from 'web/components/follow-list'
import { Col } from 'web/components/layout/col'
import { Modal } from 'web/components/layout/modal'
import { Page } from 'web/components/layout/page'
import { Row } from 'web/components/layout/row'
import { QueryUncontrolledTabs, Tabs } from 'web/components/layout/tabs'
import { MOD_ACTION_TEXT_CLASS, ModActionTag } from 'web/components/moderation/mod-action'
import { BlockedUser } from 'web/components/profile/blocked-user'
import { ProfileHeader, type ProfileStats } from 'web/components/profile/profile-header'
import {
  isMovedProfileTab,
  PROFILE_TABS,
  profileQuery,
  profileTabTarget,
} from 'web/components/profile/profile-tabs'
import { UserContractsList } from 'web/components/profile/user-contracts-list'
import { SEO } from 'web/components/SEO'
import { UserHandles } from 'web/components/user/user-handles'
import { Linkify } from 'web/components/widgets/linkify'
import { linkClass } from 'web/components/widgets/site-link'
import { Title } from 'web/components/widgets/title'
import { UserLink } from 'web/components/widgets/user-link'
import { useAdminOrMod } from 'web/hooks/use-admin'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { useFollowers, useFollows } from 'web/hooks/use-follows'
import { useHeaderIsStuck } from 'web/hooks/use-header-is-stuck'
import { useIsMobile } from 'web/hooks/use-is-mobile'
import { useLeagueInfo } from 'web/hooks/use-leagues'
import { usePrivateUser, useUser, useUserWebsocket } from 'web/hooks/use-user'
import { useUserBans } from 'web/hooks/use-user-bans'
import { api } from 'web/lib/api/api'
import { withServerApi } from 'web/lib/api/server-api'
import TrophyIcon from 'web/lib/icons/trophy-icon.svg'
import Custom404 from 'web/pages/404'

// A profile is public and the same for every viewer. Its ?tab= is read in any
// case; an older name for a tab, or a tab that moved to another page, is
// redirected (profile-tabs.ts).
export const getServerSideProps = withServerApi(async (ctx, api) => {
  const username = String(ctx.params?.username)
  const tab = typeof ctx.query.tab === 'string' ? ctx.query.tab : undefined
  const [user, viewer] = await Promise.all([
    api('user/:username', { username }),
    isMovedProfileTab(tab) ? api('me', {}) : undefined,
  ])
  const target = profileTabTarget(tab, viewer?.id === user.id)
  if ('path' in target) return { redirect: { destination: target.path, permanent: false } }
  if ('tab' in target && tab !== undefined && target.tab !== tab)
    return {
      redirect: {
        destination: '/' + user.username + profileQuery(ctx.query, target.tab),
        permanent: false,
      },
    }
  const [stats, { count, rating, averageRating }] = await Promise.all([
    api('get-profile-stats', { userId: user.id }),
    api('get-user-rating', { userId: user.id }),
  ])
  return {
    props: removeUndefinedProps({
      user,
      stats,
      rating,
      reviewCount: count,
      averageRating: averageRating ?? undefined,
      shouldIgnoreUser: !!user.userDeleted,
    }),
  }
})

type ProfileProps = {
  user: User
  stats: ProfileStats
  rating?: number
  reviewCount?: number
  averageRating?: number
  shouldIgnoreUser: boolean
}

export default function UserPage(props: ProfileProps) {
  const isAdminOrMod = useAdminOrMod()
  const { user } = props
  const privateUser = usePrivateUser()
  const blockedByCurrentUser = privateUser?.blockedUserIds?.includes(user?.id ?? '_') ?? false
  if (!user) return <Custom404 />
  else if (user.userDeleted && !isAdminOrMod) return <DeletedUser />

  return privateUser && blockedByCurrentUser ? (
    <BlockedUser user={user} privateUser={privateUser} />
  ) : (
    <UserProfile {...props} />
  )
}

const DeletedUser = () => {
  return (
    <Page trackPageView={'deleted user profile'}>
      <Head>
        <meta name="robots" content="noindex, nofollow" />
      </Head>
      <div className="flex h-full flex-col items-center justify-center">
        <Title>Deactivated member</Title>
        <p>This member has been deactivated.</p>
      </div>
    </Page>
  )
}

function UserProfile(props: ProfileProps) {
  const { rating, shouldIgnoreUser, reviewCount, averageRating, stats } = props
  const user = useUserWebsocket(props.user.id) ?? props.user
  const isMobile = useIsMobile()
  const currentUser = useUser()
  const isCurrentUser = user.id === currentUser?.id
  const [followsYou, setFollowsYou] = useState(false)
  const { bans: userBans } = useUserBans(user.id)
  const { ref: titleRef, headerStuck } = useHeaderIsStuck()

  useEffect(() => {
    if (currentUser && currentUser.id !== user.id) {
      api('get-is-following', { userId: user.id, followId: currentUser.id })
        .then(({ following }) => setFollowsYou(following))
        .catch(() => setFollowsYou(false))
    }
  }, [currentUser?.id, user?.id])

  const tabs = {
    markets: (
      <UserContractsList
        creator={user}
        rating={rating}
        reviewCount={reviewCount}
        averageRating={averageRating}
      />
    ),
    bets: user.lastBetTime ? (
      <UserBetsTable user={user} />
    ) : (
      <p className="text-ink-600 py-10 text-center">
        {isCurrentUser ? 'You haven’t bet yet.' : `${user.name} hasn’t bet yet.`}
      </p>
    ),
    comments: <UserCommentsList user={user} />,
    achievements: <AchievementsSection userId={user.id} />,
  }

  return (
    <Page key={user.id} trackPageView={'user page'} trackPageProps={{ username: user.username }}>
      <SEO
        title={user.name}
        description={shouldIgnoreUser ? '' : (user.bio ?? '')}
        url={`/${user.username}`}
        shouldIgnore={shouldIgnoreUser}
      />

      <Col className="relative">
        {isMobile && (
          <Row className="bg-canvas-0 sticky top-0 z-10 h-12 w-full justify-between gap-1">
            <BackButton className="px-6" />
            <div
              className={clsx(
                'self-center opacity-0 transition-opacity first:ml-4',
                headerStuck && 'opacity-100'
              )}
              role="button"
              // Only reachable while shown (it fades in once the header sticks).
              tabIndex={headerStuck ? 0 : -1}
              aria-hidden={!headerStuck}
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  window.scrollTo({ top: 0, behavior: 'smooth' })
                }
              }}
            >
              <UserLink user={user} noLink />
            </div>
            <span />
          </Row>
        )}

        <div ref={titleRef} className="lg:mt-4">
          <ProfileHeader
            user={user}
            stats={stats}
            bans={userBans}
            followsYou={followsYou}
            actions={
              isCurrentUser ? (
                <Link
                  href="/settings"
                  className="border-ink-300 text-ink-800 hover:bg-ink-50 inline-flex min-h-11 items-center gap-1.5 rounded-xl border px-3 font-semibold"
                >
                  <CogIcon className="h-5 w-5" aria-hidden />
                  Edit profile
                </Link>
              ) : (
                <>
                  <FollowButton userId={user.id} />
                  <UserSettingButton user={user} />
                </>
              )
            }
          >
            {user.userDeleted && (
              <Row className={clsx('items-center gap-2 text-sm', MOD_ACTION_TEXT_CLASS)}>
                <ModActionTag />
                This member has been deactivated. Only Mods can see this profile.
              </Row>
            )}
            <ProfilePublicStats user={user} />
            {user.bio && (
              <div className="sm:text-md text-sm">
                <Linkify text={user.bio}></Linkify>
              </div>
            )}
            <UserHandles website={user.website} twitterHandle={user.twitterHandle} />
          </ProfileHeader>
        </div>

        <Col className="mx-4 mt-3">
          <QueryUncontrolledTabs
            trackingName={'profile tabs'}
            labelsParentClassName="flex-wrap gap-1 overflow-visible!"
            labelClassName="mr-0! min-h-11 flex-auto items-center justify-center rounded-lg px-2! py-2! font-semibold! text-ink-600 hover:bg-canvas-50 aria-selected:bg-primary-50 aria-selected:text-primary-700 motion-safe:transition-colors"
            tabs={PROFILE_TABS.map((tab) => ({
              title: tab[0].toUpperCase() + tab.slice(1),
              queryString: tab,
              content: <div className="pt-4">{tabs[tab]}</div>,
            }))}
          />
        </Col>
      </Col>
    </Page>
  )
}

type FollowsDialogTab = 'following' | 'followers'

function ProfilePublicStats(props: { user: User }) {
  const { user } = props
  const [followsOpen, setFollowsOpen] = useState(false)
  const [followsTab, setFollowsTab] = useState<FollowsDialogTab>('following')
  const followingIds = useFollows(user.id)
  const followerIds = useFollowers(user.id)
  const openFollowsDialog = (tabName: FollowsDialogTab) => {
    setFollowsOpen(true)
    setFollowsTab(tabName)
  }

  const leagueInfo = useLeagueInfo(user.id)

  return (
    <Row className="text-ink-600 flex-wrap items-center gap-x-2 text-sm">
      <TextButton onClick={() => openFollowsDialog('following')}>
        <span className="font-semibold">{followingIds?.length ?? ''}</span> Following
      </TextButton>
      <TextButton onClick={() => openFollowsDialog('followers')}>
        <span className="font-semibold">{followerIds?.length ?? ''}</span> Followers
      </TextButton>

      {leagueInfo && (
        <Link
          className={linkClass}
          href={getLeaguePath(leagueInfo.season, leagueInfo.division, leagueInfo.cohort, user.id)}
        >
          <TrophyIcon className="mb-1 mr-1 inline h-4 w-4" />
          <span className="font-semibold">
            {DIVISION_NAMES[leagueInfo.division ?? '']}
          </span> Rank{' '}
          {leagueInfo.rank}
        </Link>
      )}

      <FollowsDialog
        user={user}
        defaultTab={followsTab}
        followingIds={followingIds}
        followerIds={followerIds}
        isOpen={followsOpen}
        setIsOpen={setFollowsOpen}
      />
    </Row>
  )
}

function AchievementsSection(props: { userId: string }) {
  const { userId } = props

  const { data, loading, error } = useAPIGetter('get-user-achievements', {
    userId,
  })

  if (loading) return <Row className="text-ink-600 items-center gap-2">Loading achievements…</Row>
  if (error) return <div className="text-error">{error.message}</div>
  if (!data) return null

  // Rank key per achievement id
  const rankKeyById: Record<string, keyof RanksType> = {
    totalVolumeMana: 'volume',
    creatorTraders: 'creatorTraders',
    totalLiquidityCreatedMarkets: 'liquidity',
    profitableMarketsCount: 'profitableMarkets',
    unprofitableMarketsCount: 'unprofitableMarkets',
    largestProfitableTradeValue: 'largestProfitableTrade',
    largestUnprofitableTradeValue: 'largestUnprofitableTrade',
    seasonsPlatinumOrHigher: 'seasonsPlatinumOrHigher',
    seasonsDiamondOrHigher: 'seasonsDiamondOrHigher',
    seasonsMasters: 'seasonsMasters',
    largestLeagueSeasonEarnings: 'largestLeagueSeasonEarnings',
    numberOfComments: 'comments',
    totalTradesCount: 'trades',
    totalMarketsCreated: 'marketsCreated',
    accountAgeYears: 'accountAge',
    longestBettingStreak: 'longestBettingStreak',
  }

  const defs = [
    {
      id: 'totalVolumeMana',
      title: 'Any whales?',
      desc: 'Total betting volume.',
      fmt: () => formatMoney(data.totalVolumeMana),
    },
    {
      id: 'creatorTraders',
      title: 'Fan favorite',
      desc: 'Members who bet on your markets.',
      fmt: () => formatWithCommas(data.creatorTraders),
    },
    {
      id: 'totalLiquidityCreatedMarkets',
      title: 'No slippage here',
      desc: 'Total liquidity across all your created markets.',
      fmt: () => formatMoney(data.totalLiquidityCreatedMarkets),
    },
    {
      id: 'profitableMarketsCount',
      title: 'Market maven',
      desc: 'Number of markets you made a profit on.',
      fmt: () => formatWithCommas(data.profitableMarketsCount),
    },
    {
      id: 'unprofitableMarketsCount',
      title: 'Ineffective altruism',
      desc: 'Number of markets you lost mana on.',
      fmt: () => formatWithCommas(data.unprofitableMarketsCount),
    },
    {
      id: 'largestProfitableTradeValue',
      title: 'Biggest win',
      desc: 'Largest profit made on a single market.',
      fmt: () => formatMoney(data.largestProfitableTradeValue),
    },
    {
      id: 'largestUnprofitableTradeValue',
      title: 'Wealth redistributor',
      desc: 'Largest loss made on a single market.',
      fmt: () => formatMoney(data.largestUnprofitableTradeValue),
    },
    {
      id: 'seasonsPlatinumOrHigher',
      title: 'Positively Platinum',
      desc: 'Seasons finished Platinum or higher.',
      fmt: () => formatWithCommas(data.seasonsPlatinumOrHigher),
    },
    {
      id: 'seasonsDiamondOrHigher',
      title: 'Diamond hands',
      desc: 'Seasons finished Diamond or higher.',
      fmt: () => formatWithCommas(data.seasonsDiamondOrHigher),
    },
    {
      id: 'seasonsMasters',
      title: 'Master mind',
      desc: 'Seasons finished Masters.',
      fmt: () => formatWithCommas(data.seasonsMasters),
    },
    {
      id: 'largestLeagueSeasonEarnings',
      title: 'Sensational season',
      desc: 'Most mana earned in a single season.',
      fmt: () => formatMoney(data.largestLeagueSeasonEarnings),
    },

    {
      id: 'numberOfComments',
      title: 'Chatterbox',
      desc: 'Number of comments you’ve posted.',
      fmt: () => formatWithCommas(data.numberOfComments),
    },
    {
      id: 'totalTradesCount',
      title: 'Always betting',
      desc: 'Total number of bets placed (not counting API bets).',
      fmt: () => formatWithCommas(data.totalTradesCount),
    },
    {
      id: 'totalMarketsCreated',
      title: 'Doing the hard part',
      desc: 'Listed markets you’ve created (not unlisted or deleted).',
      fmt: () => formatWithCommas(data.totalMarketsCreated),
    },
    {
      id: 'accountAgeYears',
      title: 'Age is just a number',
      desc: 'Time since you joined.',
      fmt: () => {
        const yearsFloat = data.accountAgeYears
        const totalMonths = Math.round(yearsFloat * 12)
        const years = Math.floor(totalMonths / 12)
        const months = totalMonths % 12
        const yLabel = years === 1 ? 'year' : 'years'
        const mLabel = months === 1 ? 'month' : 'months'
        return `${years} ${yLabel} ${months} ${mLabel}`
      },
    },
    {
      id: 'longestBettingStreak',
      title: 'Longest daily streak',
      desc: 'Longest run of consecutive days betting.',
      fmt: () => formatWithCommas(data.longestBettingStreak),
    },
  ] as const

  const ACHS = defs.map(({ id, title, desc, fmt }) => {
    const key = rankKeyById[id]
    const raw = data[id] ?? 0
    const rk = key ? (data.ranks?.[key]?.rank ?? null) : null
    const pc = key ? (data.ranks?.[key]?.percentile ?? null) : null
    return {
      id,
      title,
      desc,
      value: fmt(),
      rank: raw === 0 ? null : rk,
      percentile: raw === 0 ? null : pc,
    }
  })

  const bucketOf = (rank: number | null) => {
    if (rank == null) return 'To earn'
    if (rank <= 50) return 'Top 50 members'
    if (rank <= 200) return 'Top 200 members'
    if (rank <= 1000) return 'Top 1000 members'
    if (rank <= 5000) return 'Top 5000 members'
    if (rank <= 20000) return 'Top 20,000 members'
    return 'To earn'
  }

  const bucketOrder = [
    'Top 50 members',
    'Top 200 members',
    'Top 1000 members',
    'Top 5000 members',
    'Top 20,000 members',
    'To earn',
  ] as const
  const byBucket: Record<(typeof bucketOrder)[number], (typeof ACHS)[number][]> = {
    'Top 50 members': [],
    'Top 200 members': [],
    'Top 1000 members': [],
    'Top 5000 members': [],
    'Top 20,000 members': [],
    'To earn': [],
  }

  ACHS.forEach((a) => {
    byBucket[bucketOf(a.rank)].push(a as any)
  })

  return (
    <Col className="gap-6">
      {bucketOrder.map((bucket) => {
        const items = byBucket[bucket]
        if (!items.length) return null
        const sorted = items.slice().sort((a, b) => {
          const ra = a.rank ?? Infinity
          const rb = b.rank ?? Infinity
          if (ra !== rb) return ra - rb
          const pa = a.percentile ?? Infinity
          const pb = b.percentile ?? Infinity
          return pa - pb
        })
        return (
          <Col key={bucket} className="gap-3">
            <div className="text-ink-800 flex items-center gap-2 text-sm font-semibold uppercase tracking-wider">
              {bucket}
              <span className="bg-ink-200 h-px flex-1" />
            </div>

            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {sorted.map((a) => (
                <AchievementBadgeCard
                  key={a.id}
                  title={a.title}
                  description={a.desc}
                  value={a.value}
                  rank={a.rank}
                  percentile={a.percentile}
                  imageSrc={(() => {
                    const IMAGE_BY_ID: Record<string, string> = {
                      accountAgeYears: '/achievement-badges/accountAgeYears.png',
                      creatorTraders: '/achievement-badges/creatorTraders.png',
                      largestProfitableTradeValue:
                        '/achievement-badges/largestProfitableTradeValue.png',
                      largestLeagueSeasonEarnings:
                        '/achievement-badges/largestLeagueSeasonEarnings.png',
                      largestUnprofitableTradeValue:
                        '/achievement-badges/largestUnprofitableTradeValue.png',
                      longestBettingStreak: '/achievement-badges/longestBettingStreak.png',
                      numberOfComments: '/achievement-badges/numberOfComments.png',
                      profitableMarketsCount: '/achievement-badges/profitableMarketsCount.png',
                      seasonsDiamondOrHigher: '/achievement-badges/seasonsDiamondOrHigher.png',
                      seasonsMasters: '/achievement-badges/seasonsMasters.png',
                      seasonsPlatinumOrHigher: '/achievement-badges/seasonsPlatinumOrHigher.png',
                      totalLiquidityCreatedMarkets:
                        '/achievement-badges/totalLiquidityCreatedMarkets.png',
                      totalMarketsCreated: '/achievement-badges/totalMarketsCreated.png',
                      totalTradesCount: '/achievement-badges/totalTradesCount.png',
                      totalVolumeMana: '/achievement-badges/totalVolumeMana.png',
                      unprofitableMarketsCount: '/achievement-badges/unprofitableMarketsCount.png',
                    }
                    return IMAGE_BY_ID[a.id] || '/achievement-badges/totalVolumeMana.png'
                  })()}
                  bucket={bucket}
                />
              ))}
            </div>
          </Col>
        )
      })}
    </Col>
  )
}

function AchievementBadgeCard(props: {
  title: string
  description: string
  value: string
  rank: number | null
  percentile: number | null
  bucket:
    | 'Top 50 members'
    | 'Top 200 members'
    | 'Top 1000 members'
    | 'Top 5000 members'
    | 'Top 20,000 members'
    | 'To earn'
  imageSrc?: string
}) {
  const { title, description, value, rank, percentile, bucket, imageSrc } = props

  const bucketStyle: Record<typeof props.bucket, string> = {
    'Top 50 members': 'from-fuchsia-500 to-indigo-500',
    'Top 200 members': 'from-indigo-500 to-sky-500',
    'Top 1000 members': 'from-sky-500 to-teal-500',
    'Top 5000 members': 'from-emerald-500 to-lime-500',
    'Top 20,000 members': 'from-slate-500 to-zinc-500',
    'To earn': 'from-zinc-400 to-zinc-600',
  }

  return (
    <div
      className="border-ink-200 group relative rounded-xl border p-px transition-shadow hover:shadow-lg"
      aria-label={title}
    >
      {rank != null && rank <= 20000 && (
        <div className="absolute right-0 top-0 z-20">
          <div className="bg-primary-500 text-ink-0 rounded-bl-lg px-2 py-1 text-xs font-semibold shadow-xs">
            #{rank}
          </div>
        </div>
      )}
      {/* gradient ring */}
      <div className={clsx('h-full rounded-xl bg-linear-to-br', bucketStyle[bucket])}>
        <div className="bg-canvas-0 flex h-full flex-col items-center space-y-3 rounded-[11px] px-4 pb-6 pt-6">
          <div
            className={clsx(
              ' ring-ink-300/50 flex h-32 w-32 items-center justify-center overflow-hidden rounded-full ring-1',
              bucket === 'To earn' && 'opacity-40 grayscale'
            )}
          >
            {imageSrc ? (
              <Image
                src={imageSrc}
                alt={title}
                width={128}
                height={128}
                className="h-32 w-32 scale-125 rounded-full object-contain"
              />
            ) : null}
          </div>
          <div className={clsx('pt-4 text-center', bucket === 'To earn' && 'opacity-40')}>
            <div className="text-ink-900  text-lg font-semibold">{title}</div>
            <div className="text-ink-600 mt-1 text-sm leading-snug">{description}</div>
            <div className="text-ink-900 mt-3 text-lg">{value}</div>
          </div>

          {/* side hover tooltip */}
          <div className="pointer-events-none absolute left-full top-4 z-20 hidden pl-3 group-hover:block">
            <div className="bg-canvas-50 text-ink-900 border-ink-200 w-64 rounded-md border p-3 shadow-xl">
              <div className="mt-1 text-lg font-semibold">Rank: {rank ?? 'N/A'}</div>
              <div className="text-ink-600 my-1 text-sm">
                {percentile != null
                  ? `In the top ${(() => {
                      const s = Number(Math.max(percentile, 0.01).toFixed(2)).toString()
                      return s
                    })()}% of all members`
                  : 'N/A'}
              </div>
              <div className="text-ink-600 text-sm">Value: {value}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function FollowsDialog(props: {
  user: User
  followingIds: string[] | undefined
  followerIds: string[] | undefined
  defaultTab: FollowsDialogTab
  isOpen: boolean
  setIsOpen: (isOpen: boolean) => void
}) {
  const { user, followingIds, followerIds, defaultTab, isOpen, setIsOpen } = props

  return (
    <Modal open={isOpen} setOpen={setIsOpen}>
      <Col className="bg-canvas-0 max-h-[90vh] rounded-sm pt-6">
        <div className="px-6 pb-1 text-center text-xl">@{user.username}</div>
        <Tabs
          className="mx-6"
          tabs={[
            {
              title: 'Following',
              content: <FollowList userIds={followingIds} />,
            },
            {
              title: 'Followers',
              content: <FollowList userIds={followerIds} />,
            },
          ]}
          defaultIndex={defaultTab === 'following' ? 0 : 1}
        />
      </Col>
    </Modal>
  )
}
