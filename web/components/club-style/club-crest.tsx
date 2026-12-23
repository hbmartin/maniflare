import clsx from 'clsx'

import { SantaHat, useIsDecember } from './club-season'

// A seal with 14 scallops, drawn once: the crest's outline.
const SEAL = (() => {
  const points = 28
  const path = Array.from({ length: points }, (_, i) => {
    const angle = (i / points) * Math.PI * 2 - Math.PI / 2
    const radius = i % 2 ? 16.4 : 19
    return `${(20 + radius * Math.cos(angle)).toFixed(2)} ${(20 + radius * Math.sin(angle)).toFixed(2)}`
  })
  return `M${path.join(' L')} Z`
})()

/**
 * The Club's crest: a seal in the Club's colour with its initial in
 * marigold, when the Operator hasn't uploaded a logo. In December it wears
 * a Santa hat. All of it scales with the size `className` gives it.
 */
export function ClubCrest(props: { name: string; className?: string }) {
  const { name, className } = props
  const december = useIsDecember()
  const initial = [...name.trim()][0]?.toUpperCase() ?? '?'
  return (
    <span
      aria-hidden
      className={clsx(
        '@container relative inline-grid h-10 w-10 shrink-0 place-items-center',
        className
      )}
    >
      <svg viewBox="0 0 40 40" className="absolute inset-0 h-full w-full">
        <path
          d={SEAL}
          strokeLinejoin="round"
          strokeWidth="2"
          className="fill-primary-700 dark:fill-primary-500 stroke-ink-1000 dark:stroke-ink-300"
        />
        <circle
          cx="20"
          cy="20"
          r="12.2"
          fill="none"
          strokeWidth="1.4"
          strokeDasharray="2 2.4"
          className="stroke-highlight-300"
        />
      </svg>
      <span className="font-display text-highlight-300 relative text-[47.5cqw] font-extrabold leading-none">
        {initial}
      </span>
      {december && (
        <SantaHat className="absolute -right-1/5 top-[-35%] h-[70%] w-[70%] rotate-[22deg]" />
      )}
    </span>
  )
}
