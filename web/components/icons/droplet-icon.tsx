import { SVGProps } from 'react'

const OUTLINE =
  'M12 2.75c-3.2 4.1-6.25 7.9-6.25 11.5a6.25 6.25 0 0 0 12.5 0c0-3.6-3.05-7.4-6.25-11.5Z'

// Liquidity's droplet, which Heroicons doesn't have: empty, half full (from
// the bottom) or full, drawn in the text's colour.
export function DropletIcon(
  props: SVGProps<SVGSVGElement> & { level?: 'empty' | 'half' | 'full' }
) {
  const { level = 'empty', ...rest } = props
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} {...rest}>
      {level === 'full' && <path d={OUTLINE} fill="currentColor" stroke="none" />}
      {level === 'half' && (
        <path d="M5.75 14.25a6.25 6.25 0 0 0 12.5 0Z" fill="currentColor" stroke="none" />
      )}
      <path d={OUTLINE} strokeLinejoin="round" />
    </svg>
  )
}
