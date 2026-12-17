import { SVGProps } from 'react'

/** A droplet, for Liquidity: Heroicons has none. Drawn on Heroicons' 24px outline grid. */
export function LiquidityIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      strokeWidth={1.5}
      stroke="currentColor"
      aria-hidden
      {...props}
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 3.75c-2.9 3.6-6 7.4-6 10.5a6 6 0 0 0 12 0c0-3.1-3.1-6.9-6-10.5Z"
      />
    </svg>
  )
}
