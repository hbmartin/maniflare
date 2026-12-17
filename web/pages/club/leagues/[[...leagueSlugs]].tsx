import { ClockIcon } from '@heroicons/react/24/outline'
import clsx from 'clsx'
import { groupBy, sortBy } from 'lodash'
import { useRouter } from 'next/router'
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'

import type { APIResponse } from 'common/api/schema'
import { APIError } from 'common/api/utils'
import type { User } from 'common/user'
import {
  BRONZE_PROMOTION_MIN_MANA,
  clubSeasonNumber,
  DIVISION_NAMES,
  getApproximateSeasonDates,
  getDemotionAndPromotionCountBySeason,
  getLeaguePath,
  getSeasonCountdownEnd,
  getSeasonMonth,
  league_user_info,
  parseLeaguePath,
} from 'common/leagues'
import { toLabel } from 'common/util/adjective-animal'
import { formatMoney } from 'common/util/format'
import { DAY_MS } from 'common/util/time'
import { ClubPage } from 'web/components/club/club-page'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { QueryUncontrolledTabs } from 'web/components/layout/tabs'
import { CohortTable } from 'web/components/leagues/cohort-table'
import { LeagueFeed } from 'web/components/leagues/league-feed'
import { PrizesModal } from 'web/components/leagues/prizes-modal'
import { Avatar } from 'web/components/widgets/avatar'
import { Carousel } from 'web/components/widgets/carousel'
import { UserBadge } from 'web/components/user/profile-username'
import { UserHovercard } from 'web/components/user/user-hovercard'
import { DateTime } from 'web/components/widgets/date-time'
import { InfoTooltip } from 'web/components/widgets/info-tooltip'
import { LoadingIndicator } from 'web/components/widgets/loading-indicator'
import { SelectDropdown } from 'web/components/widgets/select-dropdown'
import { useIsMobile } from 'web/hooks/use-is-mobile'
import { useUser } from 'web/hooks/use-user'
import { leagueProjection } from 'web/components/leagues/league-projection'
import { withServerApi } from 'web/lib/api/server-api'
import { getLeagueRows } from 'web/lib/api/leagues'

type SeasonInfo = APIResponse<'get-season-info'>
type LeaguesProps =
  | { unavailable: 'no-season' | 'invalid' | 'failed' }
  | { seasonInfo: SeasonInfo; latestSeason: number }

export const getServerSideProps = withServerApi<LeaguesProps>(async (ctx, api) => {
  const slugs = ctx.params?.leagueSlugs
  const param = Array.isArray(slugs) ? slugs[0] : undefined
  const season = param ? Number(param) : undefined
  const invalid = season !== undefined && (!Number.isSafeInteger(season) || season < 1)
  // Check the session even for a malformed season. An empty instance has
  // no season row, so a 404 here is an expected off-season state.
  const readSeason = async (number?: number) => {
    try {
      return await api('get-season-info', { season: number })
    } catch (error) {
      if (error instanceof APIError && error.code === 404) return null
      throw error
    }
  }
  try {
    const current = await readSeason()
    if (invalid) return { props: { unavailable: 'invalid' } }
    const seasonInfo = season && current?.season !== season ? await readSeason(season) : current
    if (!seasonInfo) return { props: { unavailable: season ? 'invalid' : 'no-season' } }
    return { props: { seasonInfo, latestSeason: current?.season ?? seasonInfo.season } }
  } catch (error) {
    if (error instanceof APIError && (error.code === 401 || error.code === 403)) throw error
    return { props: { unavailable: 'failed' } }
  }
})

export default function Leagues(props: LeaguesProps) {
  if ('unavailable' in props) return <Unavailable reason={props.unavailable} />
  return <Season key={props.seasonInfo.season} {...props} />
}

function Unavailable({ reason }: { reason: 'no-season' | 'invalid' | 'failed' }) {
  const router = useRouter()
  const message = {
    'no-season': 'No active season',
    invalid: 'Season not found',
    failed: 'Couldn’t load leagues',
  }
  return (
    <ClubPage tab="leagues" description="Monthly seasons of the Club's betting.">
      <section className="flex flex-col gap-2">
        <LeagueRules />
        <h2 className="mt-4 text-xl font-semibold">{message[reason]}</h2>
        {reason === 'no-season' && (
          <p className="text-ink-600 mt-1">
            Standings will appear here when a season starts. You can still see the Club’s all-time
            leaderboard.
          </p>
        )}
        <div className="text-primary-700 mt-3 flex flex-wrap items-center gap-x-6 font-semibold">
          {reason === 'failed' && (
            <button
              type="button"
              className="min-h-11 hover:underline"
              onClick={() => router.reload()}
            >
              Try again
            </button>
          )}
          {reason === 'invalid' && (
            <Link href="/club/leagues" className="py-3 hover:underline">
              Current season
            </Link>
          )}
          <Link href="/club/leaderboard" className="py-3 hover:underline">
            All-time leaderboard
          </Link>
        </div>
      </section>
    </ClubPage>
  )
}

/** The rule, in a few lines: what a season is and how a Member moves. */
function LeagueRules() {
  return (
    <div className="flex flex-col gap-1">
      <h2 className="text-ink-1000 text-xl font-semibold">Leagues</h2>
      <p className="text-ink-700 max-w-2xl">
        Each month is a season. Betting puts you in a division for the season, where you’re ranked
        by the mana your bets earn that month. When the season ends, the top finishers win mana and
        move up a division, and the bottom move down. To move up from Bronze, earn at least{' '}
        {formatMoney(BRONZE_PROMOTION_MIN_MANA)}.
      </p>
    </div>
  )
}

function Season({ seasonInfo, latestSeason }: { seasonInfo: SeasonInfo; latestSeason: number }) {
  const user = useUser()
  const isMobile = useIsMobile()
  const season = seasonInfo.season
  // The Club counts its seasons from its first.
  const firstSeason = Math.min(seasonInfo.firstSeason, season)
  const seasons = useMemo(
    () => Array.from({ length: latestSeason - firstSeason + 1 }, (_, i) => firstSeason + i),
    [firstSeason, latestSeason]
  )
  const [rows, setRows] = useState<league_user_info[] | 'failed'>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    getLeagueRows(season)
      .then((data) => {
        if (current) setRows(data)
      })
      .catch(() => {
        if (current) setRows('failed')
      })
    return () => {
      current = false
    }
  }, [season, attempt])

  const seasonRows = Array.isArray(rows) ? rows : []
  const seasonLoaded = seasonRows.length > 0
  const cohorts = groupBy(seasonRows, 'cohort')
  const cohortNames = sortBy(Object.keys(cohorts), (cohort) => cohort.toLowerCase())
  const divisionToCohorts = groupBy(cohortNames, (cohort) => cohorts[cohort][0].division)
  const divisions = sortBy(
    Object.keys(divisionToCohorts).map((division) => +division),
    (division) => division
  ).reverse()
  const divisionIcons: { [key: number]: string } = {
    0: '🤖',
    1: '🥉',
    2: '🥈',
    3: '🥇',
    4: '💿',
    5: '💎',
    6: '🎖️',
  }
  const [prizesModalOpen, setPrizesModalOpen] = useState(false)
  const { query, replace } = useRouter()
  const { leagueSlugs = [] } = query as { leagueSlugs?: string[] }
  const selection = parseLeaguePath(leagueSlugs, { [season]: seasonRows }, seasons, user?.id)
  // A member without a placement has no default group. The highest possible
  // division can also be empty on smaller instances.
  const division = selection.cohort ? selection.division : divisions[0]
  const cohort = selection.cohort ?? divisionToCohorts[division]?.[0]
  const { highlightedUserId } = selection

  const onSetSeason = (newSeason: number) => {
    void replace('/club/leagues/' + newSeason)
  }

  const onSetDivision = (division: number) => {
    const userRow = seasonRows.find((row) => row.user_id === user?.id && row.division === division)
    const cohort = userRow ? userRow.cohort : divisionToCohorts[division][0]

    replace(getLeaguePath(season, division, cohort), undefined, {
      shallow: true,
    })
  }

  const onSetCohort = (cohort: string) => {
    replace(getLeaguePath(season, division, cohort), undefined, {
      shallow: true,
    })
  }

  const seasonStatus = seasonInfo?.status
  const countdownEnd = getSeasonCountdownEnd(season)
  const { approxEnd: seasonEnd } = getApproximateSeasonDates(season)
  const closingPeriod = seasonStatus === 'active' && seasonEnd.getTime() < Date.now() + DAY_MS
  const randomPeriodEnd = new Date(countdownEnd.getTime() + DAY_MS)

  const userRow = seasonRows.find((row) => row.user_id === user?.id)
  const userDivision = userRow?.division
  const userCohort = userRow?.cohort

  const userCohortRows = userRow
    ? seasonRows.filter((r) => r.cohort === userRow.cohort && r.division === userRow.division)
    : []

  const url = cohort
    ? `/club/leagues/${season}/${DIVISION_NAMES[division].toLowerCase()}/${cohort}`
    : `/club/leagues`

  return (
    <ClubPage
      tab="leagues"
      description="See this season’s top-ranking members in each division."
      url={url}
    >
      <Col className="gap-6">
        {/* Header */}
        <Col className="gap-1">
          <LeagueRules />
          <p className="text-ink-500 text-sm">
            Prizes use the last standings published before the season ends.
          </p>
          {seasonInfo?.standingsPublishedAt != null && (
            <p className="text-ink-500 text-sm">
              Standings updated <DateTime time={seasonInfo.standingsPublishedAt} />
            </p>
          )}
        </Col>

        {/* Season Status Bar */}
        <div className="border-ink-200 rounded-lg border px-4 py-3">
          <Row className="flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <SelectDropdown<number>
              aria-label="Select season"
              value={season}
              onChange={onSetSeason}
              options={seasons.map((s) => ({
                value: s,
                label: `Season ${clubSeasonNumber(s, firstSeason)}: ${getSeasonMonth(s)}`,
              }))}
            />
            <Row className="items-center gap-2">
              <ClockIcon className="text-ink-400 h-4 w-4" />
              {closingPeriod ? (
                <span className="text-ink-600 text-sm">
                  Finals — ends{' '}
                  <DateTime
                    time={randomPeriodEnd.getTime()}
                    format="deadline"
                    className="font-medium"
                  />{' '}
                  at the latest
                </span>
              ) : seasonStatus === 'complete' ? (
                <span className="text-ink-600 text-sm">
                  Ended <DateTime time={seasonEnd.getTime()} format="date" />
                </span>
              ) : (
                <span className="text-ink-600 text-sm">
                  Ends{' '}
                  <DateTime
                    time={countdownEnd.getTime()}
                    format="deadline"
                    className="font-medium"
                  />{' '}
                  <InfoTooltip
                    text="Then leaderboards freeze at a random time in the following 24h."
                    size="sm"
                  />
                </span>
              )}
            </Row>
            <button
              onClick={() => setPrizesModalOpen(true)}
              className="text-ink-500 hover:text-ink-700 text-sm"
            >
              🏆 View prizes
            </button>
          </Row>
        </div>

        <PrizesModal open={prizesModalOpen} setOpen={setPrizesModalOpen} />

        {/* User's Current Status */}
        {userRow && user && seasonLoaded && (
          <UserLeagueStatus
            userRow={userRow}
            userData={user}
            active={seasonStatus === 'active'}
            cohortSize={userCohortRows.length}
          />
        )}

        {seasonLoaded && user && !userRow && (
          <p className="bg-canvas-50 text-ink-700 rounded-xl p-4">
            You aren’t in a division this season yet. Bet on any market to join one.
          </p>
        )}

        {/* Division & Cohort Selection */}
        {cohort && seasonLoaded && (
          <Col className="gap-4">
            {/* Division Tabs */}
            <div className="border-ink-200 border-b">
              <Carousel
                fadeEdges={!isMobile}
                showArrowsOnHover={!isMobile}
                labelsParentClassName="-mb-px gap-1"
              >
                {divisions.map((div) => {
                  const isSelected = div === division
                  const isUserDivision = div === userDivision
                  return (
                    <button
                      key={div}
                      onClick={() => onSetDivision(div)}
                      className={clsx(
                        'flex shrink-0 items-center gap-2 border-b-2 px-4 py-2 text-sm font-medium transition-colors',
                        isSelected
                          ? 'border-primary-500 text-primary-600'
                          : 'text-ink-500 hover:text-ink-700 border-transparent'
                      )}
                    >
                      <span>{divisionIcons[div]}</span>
                      <span>{DIVISION_NAMES[div]}</span>
                      {isUserDivision && (
                        <span className="bg-primary-100 text-primary-700 rounded-sm px-1.5 py-0.5 text-xs font-medium">
                          You
                        </span>
                      )}
                    </button>
                  )
                })}
              </Carousel>
            </div>

            {/* A large division is ranked in parts; choose one. */}
            {(divisionToCohorts[division]?.length ?? 0) > 1 && (
              <Row className="items-center gap-3">
                <span className="text-ink-500 text-sm">Standings:</span>
                <SelectDropdown<string>
                  aria-label={`Choose standings within ${DIVISION_NAMES[division]}`}
                  value={cohort}
                  onChange={onSetCohort}
                  options={(divisionToCohorts[division] ?? []).map((c) => ({
                    value: c,
                    label: `${c === userCohort ? '★ ' : ''}${toLabel(c)}`,
                  }))}
                />
              </Row>
            )}
          </Col>
        )}

        {/* Rankings / Activity Tabs */}
        {seasonLoaded && cohort ? (
          <LeaguesInnerPage
            seasonRows={seasonRows}
            season={season}
            division={division}
            cohort={cohort}
            highlightedUserId={highlightedUserId}
          />
        ) : rows === undefined ? (
          <LoadingIndicator />
        ) : rows === 'failed' ? (
          <div role="alert">
            Couldn’t load standings.{' '}
            <button
              type="button"
              className="text-primary-700 min-h-11 font-semibold"
              onClick={() => {
                setRows(undefined)
                setAttempt((n) => n + 1)
              }}
            >
              Try again
            </button>
          </div>
        ) : (
          <div className="text-ink-700">
            <h2 className="text-lg font-semibold">No standings yet</h2>
            <p>Nobody has bet this season yet. The first bet starts the standings.</p>
            <Link
              href="/"
              className="text-primary-700 inline-flex min-h-11 items-center font-semibold"
            >
              Browse open markets
            </Link>
          </div>
        )}
      </Col>
    </ClubPage>
  )
}

// Division styling for the user card
const DIVISION_CARD_STYLES: {
  [key: number]: { border: string; bg: string; text: string; icon: string }
} = {
  0: {
    border: 'border-slate-400 dark:border-slate-800',
    bg: 'bg-slate-50 dark:bg-slate-800/30',
    text: 'text-slate-600 dark:text-slate-300',
    icon: '🤖',
  },
  1: {
    border: 'border-amber-400 dark:border-amber-800',
    bg: 'bg-amber-50 dark:bg-amber-950/20',
    text: 'text-amber-600 dark:text-amber-400',
    icon: '🥉',
  },
  2: {
    border: 'border-slate-400 dark:border-slate-800',
    bg: 'bg-slate-50 dark:bg-slate-800/30',
    text: 'text-slate-600 dark:text-slate-300',
    icon: '🥈',
  },
  3: {
    border: 'border-yellow-500 dark:border-yellow-800',
    bg: 'bg-yellow-50 dark:bg-yellow-950/20',
    text: 'text-yellow-600 dark:text-yellow-400',
    icon: '🥇',
  },
  4: {
    border: 'border-cyan-400 dark:border-cyan-800',
    bg: 'bg-cyan-50 dark:bg-cyan-950/20',
    text: 'text-cyan-600 dark:text-cyan-400',
    icon: '💿',
  },
  5: {
    border: 'border-violet-400 dark:border-violet-800',
    bg: 'bg-violet-50 dark:bg-violet-950/20',
    text: 'text-violet-600 dark:text-violet-400',
    icon: '💎',
  },
  6: {
    border: 'border-rose-400 dark:border-rose-800',
    bg: 'bg-rose-50 dark:bg-rose-950/20',
    text: 'text-rose-600 dark:text-rose-400',
    icon: '🎖️',
  },
}

function UserLeagueStatus(props: {
  userRow: league_user_info
  userData: User
  active: boolean
  cohortSize: number
}) {
  const { userRow, userData, active, cohortSize } = props
  const { division, cohort, rank, mana_earned } = userRow
  const currentDivision = DIVISION_NAMES[division]
  const divisionStyle = DIVISION_CARD_STYLES[division] ?? DIVISION_CARD_STYLES[1]

  return (
    <div
      className={clsx(
        'rounded-lg border-l-4 p-4',
        'bg-canvas-0 border border-l-4',
        divisionStyle.border
      )}
    >
      <Row className="flex-wrap items-center gap-3">
        {/* Division badge */}
        <div
          className={clsx(
            'flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-lg',
            divisionStyle.bg
          )}
        >
          <span className="text-2xl">{divisionStyle.icon}</span>
          <span className={clsx('text-xs font-semibold', divisionStyle.text)}>
            {currentDivision}
          </span>
        </div>

        {/* User info */}
        <Col className="min-w-0 flex-1 gap-1 wrap-anywhere">
          <UserHovercard userId={userData.id}>
            <Row className="items-center gap-2">
              <Avatar
                avatarUrl={userData.avatarUrl ?? ''}
                username={userData.username}
                name={userData.name}
                userId={userData.id}
                size="xs"
                noLink
              />
              <Link
                href={`/${userData.username}`}
                className="text-ink-900 inline-flex min-w-0 items-center gap-1 font-medium hover:underline"
              >
                {userData.name}
                <UserBadge isBot={userData.isBot} />
              </Link>
            </Row>
          </UserHovercard>
          <span className="text-ink-500 text-sm">{toLabel(cohort)}</span>
        </Col>

        {/* Rank and earnings */}
        <Col className="items-end">
          <span className="text-ink-900 text-2xl font-bold">#{rank}</span>
          <span
            className={clsx(
              'text-sm font-medium',
              mana_earned > 0
                ? 'text-teal-600'
                : mana_earned < 0
                  ? 'text-scarlet-500'
                  : 'text-ink-500'
            )}
          >
            {mana_earned > 0 ? '+' : ''}
            {formatMoney(mana_earned)}
          </span>
        </Col>
      </Row>

      {active && (
        <p className="text-ink-700 border-ink-100 mt-3 border-t pt-3 text-sm">
          Rank {rank} · {leagueProjection(userRow, cohortSize)}
        </p>
      )}
    </div>
  )
}

function LeaguesInnerPage(props: {
  seasonRows: league_user_info[]
  season: number
  division: number
  cohort: string
  highlightedUserId: string | undefined
}) {
  const { seasonRows, season, division, cohort, highlightedUserId } = props
  const cohorts = groupBy(seasonRows, 'cohort')
  const { demotion, promotion, doublePromotion } = getDemotionAndPromotionCountBySeason(
    season,
    division,
    cohorts[cohort]?.length ?? 0
  )

  return (
    <QueryUncontrolledTabs
      trackingName="league tabs"
      labelClassName="pb-3! pt-0!"
      key={`${season}-${division}-${cohort}`}
      tabs={[
        {
          title: 'Rankings',
          content: cohorts[cohort] && (
            <CohortTable
              season={season}
              cohort={cohort}
              rows={cohorts[cohort]}
              highlightedUserId={highlightedUserId}
              demotionCount={demotion}
              promotionCount={promotion}
              doublePromotionCount={doublePromotion}
            />
          ),
        },
        {
          title: 'Activity',
          content: <LeagueFeed season={season} cohort={cohort} />,
        },
      ]}
    />
  )
}
