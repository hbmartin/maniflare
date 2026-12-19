import { type CSSProperties, useContext } from 'react'

import { dateTimeFormat } from 'common/util/intl'
import { DateContext } from 'web/lib/member-timezone'

/**
 * The hour (0–23) and month (1–12) the page was rendered at, in the
 * Member's timezone: the server and the browser agree on both, so what
 * depends on them renders the same on each.
 */
export function useClubClock() {
  const { timeZone, renderedAt } = useContext(DateContext)
  return clubClock(renderedAt, timeZone)
}

export function clubClock(time: number, timeZone: string) {
  const parts = dateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    hourCycle: 'h23',
    month: 'numeric',
  }).formatToParts(new Date(time))
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  return { hour: part('hour') % 24, month: part('month') }
}

/** December dresses the Club up: snow in the header, a hat on the crest. */
export function useIsDecember() {
  return useClubClock().month === 12
}

// Fixed, so the server and the browser draw the same flakes.
const FLAKES = [
  { left: '6%', fall: '7s', delay: '0s', drift: '10px' },
  { left: '17%', fall: '9s', delay: '2.5s', drift: '-8px' },
  { left: '29%', fall: '8s', delay: '1s', drift: '14px' },
  { left: '41%', fall: '10s', delay: '4s', drift: '-12px' },
  { left: '53%', fall: '7.5s', delay: '0.6s', drift: '8px' },
  { left: '64%', fall: '9.5s', delay: '3.2s', drift: '-10px' },
  { left: '76%', fall: '8.5s', delay: '1.8s', drift: '12px' },
  { left: '88%', fall: '7s', delay: '5s', drift: '-6px' },
  { left: '95%', fall: '11s', delay: '2s', drift: '6px' },
]

/**
 * A few flakes drifting down behind the header in December. Decoration
 * only: still (unseen) with reduced motion. Put it in a positioned box.
 */
export function ClubSnow() {
  if (!useIsDecember()) return null
  return (
    <span aria-hidden className="club-snow">
      {FLAKES.map((flake) => (
        <i
          key={flake.left}
          style={
            {
              left: flake.left,
              '--fall': flake.fall,
              '--delay': flake.delay,
              '--drift': flake.drift,
            } as CSSProperties
          }
        />
      ))}
    </span>
  )
}

/** A Santa hat, for the crest in December. */
export function SantaHat(props: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={props.className}>
      <path d="M5 24 C7 12 15 5 24 7 C26 12 27 17 28 22 Z" fill="#d42a2a" />
      <path d="M24 7 C27 8 29 11 29 14" stroke="#d42a2a" strokeWidth="4" fill="none" />
      <circle cx="29" cy="16" r="3.2" fill="#fff" stroke="#11111a" strokeWidth="1.2" />
      <rect
        x="3"
        y="21"
        width="27"
        height="6"
        rx="3"
        fill="#fff"
        stroke="#11111a"
        strokeWidth="1.2"
      />
    </svg>
  )
}
