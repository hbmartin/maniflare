import clsx from 'clsx'
import { useContext } from 'react'

import { HistoryPoint, MultiPoints } from 'common/chart'
import { BinaryContract, CPMMMultiContract } from 'common/contract'
import { getChartAnswerIds } from 'common/multi-chart'
import { formatDate, formatDateAndTime, formatFullDateTime } from 'common/util/dates'
import { formatPercent } from 'common/util/format'
import { DAY_MS } from 'common/util/time'
import { DateContext } from 'web/lib/member-timezone'
import { REPEAT_DASH } from './answer-colors'
import { getOptimalTickValues } from '../ticks'
import {
  CHANCE_VIEW_SIZE,
  ChanceChart,
  ChanceLine,
  getAreaPath,
  getBinaryChanceChart,
  getChoiceChanceChart,
  getLonePoint,
  getStepPath,
  getTickOffset,
} from './chance-lines'

// The box a market chart is drawn in. The drawn chart takes the same box, so
// nothing moves when it takes over from the server-rendered lines.
export const CHART_BOX_CLASS = 'relative h-[200px] w-full sm:h-[260px]'
// Before a market's first bet its chart is a level line: half the height.
export const CHART_BOX_EMPTY_CLASS = 'relative h-[100px] w-full sm:h-[130px]'
// The plot inside the box: the room left over goes to the axis labels.
export const CHART_PLOT_CLASS = 'absolute inset-0 pb-4 pr-10'

// A value-axis label, written as the drawn chart writes it (formatPct in
// ../helpers, which comes with d3): a whole percent, 0% and 100% included.
const formatTick = (tick: number) => `${(tick * 100).toFixed(0)}%`

// The chart's lines as plain SVG, scaled by CSS: in the server's HTML, with no
// script, measuring or d3. Fills a CHART_PLOT_CLASS box.
export function StaticChanceLines(props: {
  chart: ChanceChart
  // Fill under the line: the yes/no chart's look.
  area?: boolean
  gridlines?: boolean
  // Mark a line that spans no time with a dot. For a chart that no drawn chart
  // takes over, where a line with no length would otherwise not show.
  lonePoints?: boolean
  className?: string
}) {
  const { chart, area, gridlines, lonePoints, className } = props
  const { lines, frame } = chart
  const { timeZone, renderedAt } = useContext(DateContext)
  const ticks = getOptimalTickValues(frame.lo, frame.hi)
  const chartTime = (time: number) =>
    frame.end - frame.start > DAY_MS
      ? formatDate(time, renderedAt, timeZone)
      : formatDateAndTime(time, renderedAt, timeZone)
  const start = chartTime(frame.start)
  const end = chartTime(frame.end)

  return (
    <div className={clsx(CHART_PLOT_CLASS, className)}>
      <div className="relative h-full w-full">
        <svg
          viewBox={`0 0 ${CHANCE_VIEW_SIZE} ${CHANCE_VIEW_SIZE}`}
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full overflow-visible"
          aria-hidden
          data-chart-lines
        >
          {gridlines &&
            ticks.map((tick) => (
              <line
                key={tick}
                x1={0}
                x2={CHANCE_VIEW_SIZE}
                y1={getTickOffset(tick, frame) * CHANCE_VIEW_SIZE}
                y2={getTickOffset(tick, frame) * CHANCE_VIEW_SIZE}
                className="text-ink-1000"
                stroke="currentColor"
                strokeOpacity={0.1}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          {lines.map((line) => (
            <g key={line.id} className={line.colorClass}>
              {area && (
                <path d={getAreaPath(line.points, frame)} fill={line.color} fillOpacity={0.2} />
              )}
              <path
                d={getStepPath(line.points, frame)}
                fill="none"
                stroke={line.color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeDasharray={line.dashed ? REPEAT_DASH : undefined}
                vectorEffect="non-scaling-stroke"
                data-line={line.id}
                data-chance={formatPercent(line.points.at(-1)?.y ?? 0)}
              />
            </g>
          ))}
        </svg>
        {lonePoints &&
          lines.map((line) => {
            const point = getLonePoint(line.points, frame)
            if (!point) return null
            return (
              <span
                key={line.id}
                aria-hidden
                data-point={line.id}
                className={clsx(
                  'absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full',
                  line.colorClass
                )}
                style={{
                  left: `${point.left * 100}%`,
                  top: `${point.top * 100}%`,
                  backgroundColor: line.color,
                }}
              />
            )
          })}
        {ticks.map((tick) => (
          <span
            key={tick}
            className="text-ink-600 absolute left-full ml-2 -translate-y-1/2 text-xs tabular-nums"
            style={{ top: getTickOffset(tick, frame) * 100 + '%' }}
            aria-hidden
          >
            {formatTick(tick)}
          </span>
        ))}
        <div
          className="text-ink-600 absolute inset-x-0 top-full mt-1 flex justify-between gap-4 text-xs tabular-nums"
          aria-hidden
        >
          <time
            dateTime={new Date(frame.start).toISOString()}
            title={formatFullDateTime(frame.start, timeZone)}
          >
            {start}
          </time>
          {end !== start && (
            <time
              dateTime={new Date(frame.end).toISOString()}
              title={formatFullDateTime(frame.end, timeZone)}
            >
              {end}
            </time>
          )}
        </div>
      </div>
    </div>
  )
}

// The chart in words, for its accessible name: each line's name and chance
// from first to last.
export const getChanceSummary = (lines: ChanceLine[]) =>
  lines
    .map((line) => {
      const first = formatPercent(line.points[0]?.y ?? 0)
      const last = formatPercent(line.points.at(-1)?.y ?? 0)
      return `${line.label} · ${first === last ? last : `${first} to ${last}`}`
    })
    .join('; ')

// Each line's colour, name and chance from first to last.
export function ChanceLegend(props: { lines: ChanceLine[]; className?: string }) {
  const { lines, className } = props
  return (
    <ul className={clsx('text-ink-700 flex flex-wrap gap-x-4 gap-y-1 text-sm', className)}>
      {lines.map((line) => {
        const first = line.points[0]
        const last = line.points.at(-1)
        return (
          <li key={line.id} className="inline-flex min-w-0 items-center gap-1.5">
            {line.dashed ? (
              // A repeated colour: its swatch is a dash, as its line is.
              <span
                aria-hidden
                data-swatch="dashed"
                className={clsx('w-3.5 shrink-0 border-t-2 border-dashed', line.colorClass)}
                style={{ borderColor: line.color }}
              />
            ) : (
              <span
                aria-hidden
                className={clsx('h-2.5 w-2.5 shrink-0 rounded-full', line.colorClass)}
                style={{ backgroundColor: line.color }}
              />
            )}
            <span className="max-w-40 truncate font-semibold" title={line.label}>
              {line.label}
            </span>
            {first && last && (
              <span className="whitespace-nowrap tabular-nums">
                {first.y !== last.y && (
                  <>
                    {formatPercent(first.y)} <span aria-hidden>→</span>
                    <span className="sr-only">to</span>{' '}
                  </>
                )}
                {formatPercent(last.y)}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

// The chart's figures for screen readers: each line's first, lowest, highest
// and last chance.
export function ChanceHistoryTable(props: { lines: ChanceLine[] }) {
  const { lines } = props
  if (!lines.length) return null
  return (
    <table className="sr-only">
      <caption>Chance history</caption>
      <thead>
        <tr>
          <th scope="col">Answer</th>
          <th scope="col">First</th>
          <th scope="col">Low</th>
          <th scope="col">High</th>
          <th scope="col">Last</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((line) => {
          const chances = line.points.map((p) => p.y)
          return (
            <tr key={line.id}>
              <th scope="row">{line.label}</th>
              <td>{formatPercent(chances[0] ?? 0)}</td>
              <td>{formatPercent(Math.min(...chances))}</td>
              <td>{formatPercent(Math.max(...chances))}</td>
              <td>{formatPercent(chances.at(-1) ?? 0)}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

// A market's chart with nothing to interact with: the lines, legend and data
// table, all in the server's HTML. For a resolved market's final chart.
export function StaticMarketChart(props: {
  contract: BinaryContract | CPMMMultiContract
  // The page's points: a yes/no market's line, or the answers' lines.
  points: HistoryPoint[] | MultiPoints
  className?: string
}) {
  const { contract, points, className } = props
  const { renderedAt } = useContext(DateContext)
  const isBinary = contract.outcomeType === 'BINARY'
  const chart = isBinary
    ? getBinaryChanceChart(contract as BinaryContract, points as HistoryPoint[], renderedAt)
    : getChoiceChanceChart(
        contract as CPMMMultiContract,
        points as MultiPoints,
        getChartAnswerIds(contract as CPMMMultiContract),
        renderedAt
      )
  return (
    <figure className={clsx('min-w-0', className)}>
      <figcaption className="mb-4">
        <ChanceLegend lines={chart.lines} />
      </figcaption>
      <div className={CHART_BOX_CLASS} role="img" aria-label={getChanceSummary(chart.lines)}>
        <StaticChanceLines chart={chart} area={isBinary} gridlines={isBinary} />
      </div>
      <ChanceHistoryTable lines={chart.lines} />
    </figure>
  )
}
