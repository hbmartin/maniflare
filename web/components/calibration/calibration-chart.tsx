import clsx from 'clsx'
import { scaleLinear } from 'd3-scale'

import { formatChance } from 'common/util/format'
import { SizedContainer } from 'web/components/sized-container'

type CalibrationPoint = { x: number; y: number }

/**
 * Made-up points for the empty state: a Member with fair Calibration, shown
 * greyed out so it can't be mistaken for anyone's.
 */
export const SAMPLE_CALIBRATION = {
  yesPoints: [
    { x: 0.1, y: 0.14 },
    { x: 0.3, y: 0.35 },
    { x: 0.5, y: 0.56 },
    { x: 0.7, y: 0.74 },
    { x: 0.9, y: 0.93 },
  ],
  noPoints: [
    { x: 0.2, y: 0.15 },
    { x: 0.4, y: 0.33 },
    { x: 0.6, y: 0.55 },
    { x: 0.8, y: 0.76 },
  ],
}

/**
 * Calibration as a square chart: each dot is the bets made toward one
 * Chance (across), against how often those markets resolved YES (up). On the
 * diagonal is perfect Calibration. YES bets are teal and NO bets scarlet, as
 * everywhere else. The Performance page and Club calibration share it.
 */
export function CalibrationChart(props: {
  yesPoints: CalibrationPoint[]
  noPoints?: CalibrationPoint[]
  sample?: boolean
  className?: string
}) {
  const { yesPoints, noPoints = [], sample, className } = props
  return (
    <div
      className={clsx('mx-auto w-full max-w-[480px]', sample && 'opacity-40 grayscale', className)}
    >
      <SizedContainer className="aspect-square w-full">
        {(width, height) => (
          <Chart
            yesPoints={yesPoints}
            noPoints={noPoints}
            width={width}
            height={height}
            sample={sample}
          />
        )}
      </SizedContainer>
      <div className="text-ink-700 mt-2 flex justify-center gap-6 text-sm" aria-hidden={sample}>
        <span className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-full bg-teal-700" aria-hidden />
          YES bets
        </span>
        {noPoints.length > 0 && (
          <span className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-full bg-scarlet-700" aria-hidden />
            NO bets
          </span>
        )}
      </div>
    </div>
  )
}

const TICKS = [0, 0.25, 0.5, 0.75, 1]

function Chart(props: {
  yesPoints: CalibrationPoint[]
  noPoints: CalibrationPoint[]
  width: number
  height: number
  sample?: boolean
}) {
  const { yesPoints, noPoints, width, height, sample } = props
  const margin = { top: 12, right: 12, bottom: 44, left: 52 }
  const x = scaleLinear([0, 1], [margin.left, width - margin.right])
  const y = scaleLinear([0, 1], [height - margin.bottom, margin.top])
  const dots = (points: CalibrationPoint[], side: 'YES' | 'NO') =>
    points.map((p) => (
      <circle
        key={side + p.x}
        cx={x(p.x)}
        cy={y(p.y)}
        r={7}
        className={clsx('stroke-canvas-0', side === 'YES' ? 'fill-teal-700' : 'fill-scarlet-700')}
        strokeWidth={2}
      >
        <title>{`${side} bets toward ${formatChance(p.x)}: ${formatChance(p.y)} resolved YES`}</title>
      </circle>
    ))

  return (
    <svg
      width={width}
      height={height}
      role={sample ? undefined : 'img'}
      aria-hidden={sample}
      aria-label={sample ? undefined : 'Calibration chart'}
      className="text-ink-600 overflow-visible"
    >
      {TICKS.map((t) => (
        <g key={t}>
          <line
            x1={x(0)}
            x2={x(1)}
            y1={y(t)}
            y2={y(t)}
            className="stroke-ink-200"
            strokeWidth={1}
          />
          <line
            x1={x(t)}
            x2={x(t)}
            y1={y(0)}
            y2={y(1)}
            className="stroke-ink-200"
            strokeWidth={1}
          />
          <text x={x(t)} y={y(0) + 18} textAnchor="middle" fontSize={12} fill="currentColor">
            {formatChance(t)}
          </text>
          <text
            x={x(0) - 8}
            y={y(t)}
            textAnchor="end"
            dominantBaseline="middle"
            fontSize={12}
            fill="currentColor"
          >
            {formatChance(t)}
          </text>
        </g>
      ))}
      <line
        x1={x(0)}
        y1={y(0)}
        x2={x(1)}
        y2={y(1)}
        className="stroke-ink-500"
        strokeWidth={1.5}
        strokeDasharray="6 4"
      />
      <text
        x={(x(0) + x(1)) / 2}
        y={height - 6}
        textAnchor="middle"
        fontSize={12}
        fill="currentColor"
      >
        Chance bet toward
      </text>
      <text
        transform={`translate(12 ${(y(0) + y(1)) / 2}) rotate(-90)`}
        textAnchor="middle"
        fontSize={12}
        fill="currentColor"
      >
        Resolved YES
      </text>
      {dots(noPoints, 'NO')}
      {dots(yesPoints, 'YES')}
    </svg>
  )
}
