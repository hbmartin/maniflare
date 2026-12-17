import { SVGProps } from 'react'

// A pinned comment's push pin, which Heroicons doesn't have.
export function PushPinIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M15.5 3.5 20.5 8.5M17.75 6.25 13 11l1 5-1.5 1.5-7-7L7 9l5 1 4.75-4.75M9 15l-5 5" />
    </svg>
  )
}
