import { scaleLinear, scaleTime } from 'd3-scale'
import { curveLinear } from 'd3-shape'
import { sortBy } from 'lodash'
import { useMemo, useState } from 'react'

import type { HistoryPoint } from 'common/chart'
import type { Period } from 'common/period'
import type { PortfolioMetrics } from 'common/portfolio-metrics'
import { formatDateAndTime } from 'common/util/dates'
import { formatMoney, formatMoneyChange } from 'common/util/format'
import { SingleValueHistoryChart } from 'web/components/charts/generic-charts'
import { Y_AXIS_MARGIN } from 'web/components/charts/helpers'
import { TimeRangePicker } from 'web/components/charts/time-range-picker'
import { SizedContainer } from 'web/components/sized-container'
import { usePortfolioHistory } from 'web/hooks/use-portfolio-history'
import { useMemberTimezone } from 'web/lib/member-timezone'

/** What the chart plots: Net worth, or Betting profit (GLOSSARY.md). */
type PortfolioChartMode = 'netWorth' | 'bettingProfit'

type Snapshot = Pick<
  PortfolioMetrics,
  'timestamp' | 'balance' | 'investmentValue' | 'totalDeposits'
>

/**
 * The points a Member's snapshots plot, oldest first, ending at the live
 * figure when it's newer than the last snapshot. Net worth is the Balance
 * plus the Positions' value less Loans; Betting profit is that less all Mana
 * received any other way.
 */
export function chartPoints(
  history: Snapshot[],
  live: Snapshot | undefined,
  mode: PortfolioChartMode
): HistoryPoint[] {
  const snapshots = sortBy(history, (p) => p.timestamp)
  const last = snapshots[snapshots.length - 1]
  if (live && (!last || live.timestamp > last.timestamp)) snapshots.push(live)
  return snapshots.map((p) => {
    const netWorth = p.balance + p.investmentValue
    return { x: p.timestamp, y: mode === 'netWorth' ? netWorth : netWorth - p.totalDeposits }
  })
}

/**
 * A Member's Net worth or Betting profit over time, from their portfolio
 * snapshots, with a range picker. My bets and Performance share it; it loads
 * after the page, since its chart code isn't needed for the first paint.
 */
export default function PortfolioChart(props: {
  userId: string
  mode: PortfolioChartMode
  live?: Snapshot
  label: string
}) {
  const { userId, mode, live, label } = props
  const [period, setPeriod] = useState<Period>('allTime')
  const history = usePortfolioHistory(userId, period)
  const points = useMemo(
    () => (history ? chartPoints(history, live, mode) : undefined),
    [history, live, mode]
  )

  return (
    <figure className="m-0">
      <figcaption className="sr-only">{label}</figcaption>
      <SizedContainer
        className="text-primary-600 h-32 w-full sm:h-40"
        style={{ paddingRight: Y_AXIS_MARGIN }}
      >
        {(width, height) =>
          points && points.length > 1 ? (
            <Graph points={points} mode={mode} width={width} height={height} />
          ) : (
            <p className="text-ink-600 grid h-full place-items-center text-sm">
              {points ? 'The chart starts after your first day.' : 'Loading the chart…'}
            </p>
          )
        }
      </SizedContainer>
      <TimeRangePicker
        currentTimePeriod={period}
        setCurrentTimePeriod={setPeriod}
        ignoreLabels={['1H', '6H']}
        className="bg-canvas-0 mt-1 border-0"
        toggleClassName="grow justify-center min-h-11"
      />
    </figure>
  )
}

function Graph(props: {
  points: HistoryPoint[]
  mode: PortfolioChartMode
  width: number
  height: number
}) {
  const { points, mode, width, height } = props
  const timeZone = useMemberTimezone()
  const { xScale, yScale } = useMemo(() => {
    const ys = points.map((p) => p.y)
    let low = Math.min(...ys)
    let high = Math.max(...ys)
    // A flat line sits in the middle rather than on an edge.
    if (high - low < 20) {
      low -= 50
      high += 50
    }
    return {
      xScale: scaleTime([points[0].x, points[points.length - 1].x], [0, width]),
      yScale: scaleLinear([low, high], [height, 0]),
    }
  }, [points, width, height])

  return (
    <SingleValueHistoryChart
      w={width}
      h={height}
      xScale={xScale}
      yScale={yScale}
      yKind="Ṁ"
      data={points}
      // Teal above zero and rose below, for Betting profit; the accent for Net worth.
      color={mode === 'bettingProfit' ? ['#0f766e', '#be123c'] : 'currentColor'}
      negativeThreshold={0}
      curve={curveLinear}
      Tooltip={({ nearest }) => (
        <div className="text-sm">
          <div className="font-semibold tabular-nums">
            {mode === 'bettingProfit' ? formatMoneyChange(nearest.y) : formatMoney(nearest.y)}
          </div>
          <div className="text-ink-600">{formatDateAndTime(nearest.x, Date.now(), timeZone)}</div>
        </div>
      )}
      areaClassName="opacity-20"
      noWatermark
    />
  )
}
