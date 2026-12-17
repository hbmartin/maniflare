import clsx from 'clsx'
import Link from 'next/link'
import type { ReactNode } from 'react'

import type { APIResponse } from 'common/api/schema'
import { CALIBRATION_MIN_MARKETS } from 'common/calibration'
import type { User, UserBan } from 'common/user'
import { formatMoneyChange, formatWithCommas, getMoneyNumber } from 'common/util/format'
import { RestrictedBadge, UserBadge } from 'web/components/user/profile-username'
import { Avatar } from 'web/components/widgets/avatar'
import { DateTime } from 'web/components/widgets/date-time'

export type ProfileStats = APIResponse<'get-profile-stats'>

/**
 * A profile's header, the same for every viewer: the Member's name, photo,
 * when they joined, their rank by Betting profit, the markets they've
 * created, their Betting profit, and a link to their Calibration once
 * there's enough to show. `actions` are the viewer's buttons (Follow, Edit
 * profile).
 */
export function ProfileHeader(props: {
  user: User
  stats: ProfileStats
  bans?: UserBan[]
  followsYou?: boolean
  actions?: ReactNode
  children?: ReactNode
}) {
  const { user, stats, bans, followsYou, actions, children } = props
  const { bettingProfit, profitRank, rankedCount, marketsCreated, calibrationMarkets } = stats
  const profitSign = Math.sign(getMoneyNumber(bettingProfit))
  return (
    <header className="mx-4 flex flex-col gap-3 pt-1">
      <div className="flex flex-wrap items-start gap-3">
        <Avatar
          username={user.username}
          name={user.name}
          userId={user.id}
          avatarUrl={user.avatarUrl}
          size="xl"
          noLink
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1">
            <h1 className="text-ink-1000 text-2xl font-bold leading-tight wrap-anywhere sm:text-3xl">
              {user.name}
            </h1>
            <UserBadge isBot={user.isBot} role={user.role} />
            {user.userDeleted ? (
              <span className="ml-1.5 rounded-full bg-yellow-100 px-2.5 py-0.5 text-xs font-medium text-yellow-800 dark:bg-yellow-700 dark:text-yellow-100">
                Deactivated
              </span>
            ) : (
              <RestrictedBadge user={user} bans={bans} />
            )}
          </div>
          <p className="text-ink-600 flex flex-wrap items-center gap-x-2 text-sm">
            {user.name !== user.username && <span>@{user.username}</span>}
            <span>
              Joined <DateTime time={user.createdTime} format="date" />
            </span>
            {followsYou && <span className="bg-ink-100 rounded-md px-1.5">Follows you</span>}
          </p>
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-2">
        <Stat name="Rank">
          {profitRank ? (
            <Link href="/club/leaderboard" className="hover:underline">
              #{formatWithCommas(profitRank)}
              <span className="text-ink-600 text-base font-normal">
                {' '}
                of {formatWithCommas(rankedCount)}
              </span>
            </Link>
          ) : (
            <span className="text-ink-600 text-base font-normal">Not ranked</span>
          )}
        </Stat>
        <Stat name="Markets created">{formatWithCommas(marketsCreated)}</Stat>
        <Stat name="Betting profit">
          <span
            className={clsx(
              profitSign > 0 && 'text-teal-700',
              profitSign < 0 && 'text-scarlet-700'
            )}
          >
            {formatMoneyChange(bettingProfit)}
          </span>
        </Stat>
      </dl>
      {calibrationMarkets >= CALIBRATION_MIN_MARKETS && (
        <Link
          href={`/${user.username}/performance`}
          className="text-primary-700 inline-flex min-h-11 w-fit items-center font-semibold hover:underline"
        >
          Calibration and performance
        </Link>
      )}
      {children}
    </header>
  )
}

function Stat(props: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-ink-600 text-sm">{props.name}</dt>
      <dd className="text-ink-1000 text-xl font-bold tabular-nums">{props.children}</dd>
    </div>
  )
}
