import { useContext, useId } from 'react'

import { HistoryPoint } from 'common/chart'
import { formatDate, formatDateAndTime } from 'common/util/dates'
import { formatPercent } from 'common/util/format'
import { DAY_MS } from 'common/util/time'
import { DateContext } from 'web/lib/member-timezone'

// The page already carries the market's sampled history. Plot it in the server
// response, without measuring a container, listening for gestures or fetching
// the same window again. The interactive chart is available via Explore.
export function ProbabilityHistory(props: {
  name: string
  points: HistoryPoint[]
  totalBets: number
  isResolved: boolean
}) {
  const { name, totalBets, isResolved } = props
  const gradient = useId()
  const { timeZone, renderedAt } = useContext(DateContext)
  const points = props.points.filter(({ x, y }) => Number.isFinite(x) && y >= 0 && y <= 1)
  const first = points[0]
  const last = points.at(-1)
  if (!first || !last) return <p className="text-ink-600 text-sm">No chance history available.</p>

  const single = points.length === 1
  const range = last.x - first.x
  // Coincident observations share a timestamp. Do not invent elapsed time.
  const x = (time: number) => (range ? Math.round(((time - first.x) / range) * 1000) : 500)
  const y = (prob: number) => Math.round((1 - prob) * 1000)
  const path = points
    .map((point, index) =>
      index ? `H${x(point.x)}V${y(point.y)}` : `M${x(point.x)} ${y(point.y)}`
    )
    .join('')
  const firstChance = formatPercent(first.y)
  const lastChance = formatPercent(last.y)
  // The axis rule, but a lone time would leave out the day: dates past a day,
  // otherwise the date and time.
  const chartTime = (time: number) =>
    range > DAY_MS
      ? formatDate(time, renderedAt, timeZone)
      : formatDateAndTime(time, renderedAt, timeZone)
  const start = chartTime(first.x)
  const end = chartTime(last.x)
  const distinctTimes = start !== end
  const openingOnly = single && totalBets === 0
  const summary = single
    ? `${name} · ${openingOnly ? 'Starting chance' : 'Recorded chance'} ${lastChance}`
    : `${name} · ${firstChance} to ${lastChance}`

  return (
    <figure className="min-w-0">
      <figcaption className="text-ink-700 mb-4 flex flex-wrap items-center justify-between gap-x-3 text-sm">
        <span className="font-semibold wrap-anywhere">{summary}</span>
        {openingOnly && <span>{isResolved ? 'No bets placed' : 'No bets yet'}</span>}
        {!single && isResolved && <span>Before resolution</span>}
      </figcaption>
      <div className="text-primary-600 relative ml-11 mr-2 h-36 sm:h-52">
        {[100, 75, 50, 25, 0].map((tick) => (
          <div
            key={tick}
            className="border-ink-200 absolute inset-x-0 border-t border-dashed"
            style={{ top: 100 - tick + '%' }}
            aria-hidden
          >
            <span className="text-ink-600 absolute right-full mr-2 -translate-y-1/2 text-xs tabular-nums">
              {tick}%
            </span>
          </div>
        ))}
        <svg
          role="img"
          aria-label={`${summary}, ${start}${distinctTimes ? ' to ' + end : ''}`}
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full overflow-visible"
        >
          {single ? (
            <path
              d={`M0 ${y(first.y)}H1000`}
              stroke="currentColor"
              strokeDasharray="4 5"
              vectorEffect="non-scaling-stroke"
              opacity=".5"
            />
          ) : (
            <>
              <defs>
                <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                  <stop stopColor="currentColor" stopOpacity=".22" />
                  <stop offset="1" stopColor="currentColor" stopOpacity=".02" />
                </linearGradient>
              </defs>
              {range > 0 && <path d={path + 'V1000H0Z'} fill={`url(#${gradient})`} />}
              <path
                d={path}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </>
          )}
          <path
            d={`M${x(last.x)} ${y(last.y)}h0`}
            stroke="currentColor"
            strokeWidth="10"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
      <div className="text-ink-600 mt-4 flex justify-between gap-4 text-xs tabular-nums">
        <time dateTime={new Date(first.x).toISOString()} className={distinctTimes ? '' : 'mx-auto'}>
          {start}
        </time>
        {distinctTimes && (
          <time dateTime={new Date(last.x).toISOString()} className="text-right">
            {end}
          </time>
        )}
      </div>
      {!single && (
        <table className="sr-only">
          <caption>{name} chance history</caption>
          <thead>
            <tr>
              <th scope="col">First</th>
              <th scope="col">Low</th>
              <th scope="col">High</th>
              <th scope="col">Last</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>{firstChance}</td>
              <td>{formatPercent(Math.min(...points.map((p) => p.y)))}</td>
              <td>{formatPercent(Math.max(...points.map((p) => p.y)))}</td>
              <td>{lastChance}</td>
            </tr>
          </tbody>
        </table>
      )}
    </figure>
  )
}
