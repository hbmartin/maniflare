import clsx from 'clsx'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import type { ReactNode } from 'react'

import type { APIResponse } from 'common/api/schema'
import { CALIBRATION_MIN_MARKETS } from 'common/calibration'
import type { User } from 'common/user'
import { formatMoneyChange, formatWithCommas, getMoneyNumber } from 'common/util/format'
import { CalibrationChart, SAMPLE_CALIBRATION } from 'web/components/calibration/calibration-chart'
import { Page } from 'web/components/layout/page'
import { SEO } from 'web/components/SEO'
import { Avatar } from 'web/components/widgets/avatar'
import { InfoTip } from 'web/components/widgets/info-tip'
import { Title } from 'web/components/widgets/title'
import { withServerApi } from 'web/lib/api/server-api'

// The chart code isn't needed for the first paint; the placeholder keeps its
// room (chart plus range picker).
const PortfolioChart = dynamic(() => import('web/components/portfolio/portfolio-chart'), {
  ssr: false,
  loading: () => <div className="h-[11.25rem] sm:h-[13.75rem]" aria-hidden />,
})

type Performance = APIResponse<'get-user-calibration'>
type Props = { user: User; performance: Performance | null }

export const getServerSideProps = withServerApi<Props>(async (ctx, api) => {
  const user = await api('user/:username', { username: String(ctx.params?.username) })
  if (user.userDeleted) return { props: { user, performance: null } }
  const performance = await api('get-user-calibration', { userId: user.id })
  return { props: { user, performance } }
})

export default function PerformancePage(props: Props) {
  const { user, performance } = props
  if (!performance) return <DeletedUser />
  const { performanceStats, calibration } = performance

  return (
    <Page
      trackPageView={'user performance page'}
      trackPageProps={{ username: user.username }}
      className="px-4 pb-10 pt-4 sm:px-6 lg:pt-8"
    >
      <SEO
        title={`${user.name} · Performance`}
        description="Betting profit and calibration"
        url={`/${user.username}/performance`}
      />
      <div className="flex max-w-3xl flex-col gap-8">
        <header className="flex flex-col gap-2">
          <Link
            href={`/${user.username}`}
            className="text-ink-700 flex w-fit items-center gap-2 font-semibold hover:underline"
          >
            <Avatar
              username={user.username}
              name={user.name}
              userId={user.id}
              avatarUrl={user.avatarUrl}
              size="sm"
              noLink
            />
            {user.name}
          </Link>
          <h1 className="text-[28px] font-bold leading-tight tracking-tight sm:text-4xl">
            Performance
          </h1>
        </header>

        <section aria-labelledby="betting-profit" className="flex flex-col gap-3">
          <h2 id="betting-profit" className="text-ink-1000 text-xl font-bold">
            Betting profit
          </h2>
          <dl className="grid grid-cols-2 gap-3">
            <Tile name="All time" amount={performanceStats.totalProfit}>
              What {user.name}’s bets have won or lost: net worth minus all mana received any other
              way.
            </Tile>
            <Tile name="Last 12 months" amount={performanceStats.profit365}>
              Betting profit since the net worth snapshot a year ago, or since joining.
            </Tile>
          </dl>
          <PortfolioChart
            userId={user.id}
            mode="bettingProfit"
            label={`${user.name}’s betting profit over time`}
          />
        </section>

        <section aria-labelledby="calibration" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="calibration" className="text-ink-1000 text-xl font-bold">
              Calibration
            </h2>
            <Link
              href="/club/calibration"
              className="text-primary-700 inline-flex min-h-11 items-center font-semibold hover:underline"
            >
              Club calibration
            </Link>
          </div>
          <p className="text-ink-700">
            How closely the chances {user.name} bet toward match what happened: of the outcomes bet
            toward 70%, about 70% should happen. The closer the dots are to the diagonal, the
            better.
          </p>
          {calibration.markets >= CALIBRATION_MIN_MARKETS ? (
            <>
              <CalibrationChart yesPoints={calibration.yesPoints} noPoints={calibration.noPoints} />
              {calibration.brierScore != null && <BrierScore score={calibration.brierScore} />}
            </>
          ) : (
            <CalibrationEmpty markets={calibration.markets} name={user.name} />
          )}
        </section>
      </div>
    </Page>
  )
}

function Tile(props: { name: string; amount: number; children: ReactNode }) {
  const { name, amount, children } = props
  const sign = Math.sign(getMoneyNumber(amount))
  return (
    <div className="bg-canvas-50 rounded-xl px-4 py-3">
      <dt className="text-ink-700 flex items-center text-sm font-semibold">
        {name}
        <InfoTip title={'Betting profit, ' + name.toLowerCase()}>{children}</InfoTip>
      </dt>
      <dd
        className={clsx(
          'text-2xl font-bold tabular-nums sm:text-3xl',
          sign > 0 ? 'text-teal-700' : sign < 0 ? 'text-scarlet-700' : 'text-ink-1000'
        )}
      >
        {formatMoneyChange(amount)}
      </dd>
    </div>
  )
}

function BrierScore(props: { score: number }) {
  return (
    <p className="text-ink-700 text-sm">
      <span className="text-ink-1000 font-semibold">Brier score {props.score.toFixed(2)}</span> ·
      the average squared gap between each chance bet toward and what happened (1 for YES, 0 for
      NO). 0 is perfect; always betting toward 50% scores 0.25.
    </p>
  )
}

function CalibrationEmpty(props: { markets: number; name: string }) {
  const { markets, name } = props
  const needed = CALIBRATION_MIN_MARKETS - markets
  return (
    <div className="flex flex-col gap-3">
      <p className="text-ink-1000 font-semibold">
        Calibration shows once {name} has bet on {formatWithCommas(CALIBRATION_MIN_MARKETS)} markets
        that resolved YES or NO. {formatWithCommas(needed)} more to go.
      </p>
      <p className="text-ink-600 text-sm">A sample of what it will look like:</p>
      <CalibrationChart
        yesPoints={SAMPLE_CALIBRATION.yesPoints}
        noPoints={SAMPLE_CALIBRATION.noPoints}
        sample
      />
    </div>
  )
}

function DeletedUser() {
  return (
    <Page trackPageView={'deleted user calibration'}>
      <div className="flex h-full flex-col items-center justify-center">
        <Title>Deactivated member</Title>
        <p>This member has been deactivated.</p>
      </div>
    </Page>
  )
}
