import { scaleLinear, scaleTime } from 'd3-scale'
import { curveLinear } from 'd3-shape'
import dayjs from 'dayjs'
import { useLayoutEffect, useMemo } from 'react'
import { SingleValueHistoryChart } from 'web/components/charts/generic-charts'
import { Period } from 'common/period'
import { PortfolioSnapshot } from 'web/lib/supabase/portfolio-history'
import { ZoomParams } from '../charts/helpers'
import { Col } from '../layout/col'
import { GraphValueType, emptyGraphValues } from './portfolio-value-section'
import { findMinMax } from 'web/lib/util/minMax'
import { HistoryPoint } from 'common/chart'
import { PortfolioMetrics } from 'common/portfolio-metrics'

export type PortfolioMode = 'balance' | 'investment' | 'all' | 'profit'
const MANA_COLOR = '#7c3aed'

export const PortfolioTooltip = (props: { date: Date }) => {
  const d = dayjs(props.date)
  return (
    <Col className="text-xs font-semibold sm:text-sm">
      <div>{d.format('MMM/D/YY')}</div>
      <div className="text-2xs text-ink-600 font-normal sm:text-xs">
        {d.format('h:mm A')}
      </div>
    </Col>
  )
}

export const PortfolioGraph = (props: {
  duration?: Period
  portfolioHistory: PortfolioSnapshot[]
  width: number
  height: number
  zoomParams?: ZoomParams
  negativeThreshold?: number
  hideXAxis?: boolean
  firstProfit: number
  updateGraphValues: (newGraphValues: GraphValueType) => void
  portfolioFocus: PortfolioMode
  setPortfolioFocus: (mode: PortfolioMode) => void
}) => {
  const {
    duration,
    firstProfit,
    portfolioHistory,
    width,
    height,
    zoomParams,
    negativeThreshold = 0,
    hideXAxis,
    updateGraphValues,
    portfolioFocus,
    setPortfolioFocus,
  } = props

  const { profitPoints, investmentPoints, balancePoints, networthPoints } =
    usePortfolioPointsFromHistory(portfolioHistory, firstProfit)

  const data =
    portfolioFocus === 'all'
      ? networthPoints
      : portfolioFocus === 'balance'
      ? balancePoints
      : portfolioFocus === 'investment'
      ? investmentPoints
      : profitPoints

  const { minDate, maxDate, minValue, maxValue } = useMemo(() => {
    const { min: xMin, max: xMax } = findMinMax(data.map((d) => d.x))
    const { min: yMin, max: yMax } = findMinMax(data.map((d) => d.y))
    return {
      minDate: xMin ?? 0,
      maxDate: xMax ?? Date.now(),
      minValue: yMin ?? 0,
      maxValue: yMax ?? 0,
    }
  }, [duration, portfolioFocus])

  const tinyDiff = Math.abs(maxValue - minValue) < 20
  const xScale = scaleTime([minDate, maxDate], [0, width])
  const yScale = scaleLinear(
    [tinyDiff ? minValue - 50 : minValue, tinyDiff ? maxValue + 50 : maxValue],
    [height, 0]
  )

  useLayoutEffect(() => {
    zoomParams?.setXScale(xScale)
  }, [duration, portfolioFocus])

  return (
    <SingleValueHistoryChart
      w={width}
      h={height}
      xScale={xScale}
      yScale={yScale}
      zoomParams={zoomParams}
      yKind={'Ṁ'}
      data={data}
      color={MANA_COLOR}
      Tooltip={({ x }: { x: number }) => (
        <PortfolioTooltip date={xScale.invert(x)} />
      )}
      onMouseOver={(p) => {
        if (portfolioFocus == 'all') {
          updateGraphValues({ net: p ? p.y : null })
        } else if (portfolioFocus == 'balance') {
          updateGraphValues({ balance: p ? p.y : null })
        } else if (portfolioFocus == 'investment') {
          updateGraphValues({ invested: p ? p.y : null })
        } else if (portfolioFocus == 'profit') {
          updateGraphValues({ profit: p ? p.y : null })
        }
      }}
      onMouseLeave={() => {
        updateGraphValues(emptyGraphValues)
      }}
      curve={curveLinear}
      negativeThreshold={negativeThreshold}
      hideXAxis={hideXAxis}
      onGraphClick={() => {
        setPortfolioFocus('all')
      }}
      areaClassName="hover:opacity-50 opacity-[0.2] transition-opacity"
      noWatermark
    />
  )
}

function usePortfolioPointsFromHistory(
  portfolioHistory: PortfolioSnapshot[],
  firstProfit: number
) {
  return useMemo(() => {
    const profitPoints: HistoryPoint<Partial<PortfolioMetrics>>[] = []
    const investmentPoints: HistoryPoint<Partial<PortfolioMetrics>>[] = []
    const balancePoints: HistoryPoint<Partial<PortfolioMetrics>>[] = []
    const networthPoints: HistoryPoint<Partial<PortfolioMetrics>>[] = []

    for (const p of portfolioHistory ?? []) {
      profitPoints.push({
        x: p.timestamp,
        y: p.balance + p.investmentValue - p.totalDeposits - firstProfit,
        obj: p,
      })
      investmentPoints.push({ x: p.timestamp, y: p.investmentValue, obj: p })
      balancePoints.push({ x: p.timestamp, y: p.balance, obj: p })
      networthPoints.push({
        x: p.timestamp,
        y: p.balance + p.investmentValue,
        obj: p,
      })
    }
    return { profitPoints, investmentPoints, balancePoints, networthPoints }
  }, [portfolioHistory])
}
