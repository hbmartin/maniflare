import clsx from 'clsx'

import { isAprilFools } from 'common/util/time'
import { ClubCrest } from 'web/components/club-style/club-crest'
import { instanceWordmark, useInstance } from 'web/lib/instance'
import { InstanceLogoImage } from './instance-logo-image'

/**
 * The instance's logo. Without one, the Club's crest, or a jester hat on
 * April Fools.
 */
export function InstanceMark(props: { className?: string; crestClassName?: string }) {
  const { className, crestClassName = className } = props
  const { name } = useInstance()
  return (
    <InstanceLogoImage
      className={className}
      fallback={
        isAprilFools() ? (
          <JesterHatLogoSvg className={className} />
        ) : (
          <ClubCrest name={name} className={crestClassName} />
        )
      }
    />
  )
}

/** The instance's name, marked with a marigold highlighter. */
export function InstanceWordmark() {
  const { name } = useInstance()
  return (
    <span className="decoration-highlight-300 underline decoration-[0.3em] underline-offset-[-0.12em] [text-decoration-skip-ink:none]">
      {instanceWordmark(name)}
    </span>
  )
}

function JesterHatLogoSvg({ className }: { className?: string }) {
  return (
    <svg className={clsx('shrink-0', className)} viewBox="0 0 24 24" aria-hidden>
      {/* Right Flap (Green) */}
      <path d="M12 23L15 13L22 6L12 23Z" fill="#16A34A" />
      <path d="M12 23L22 6L19 16L12 23Z" fill="#14532D" />
      {/* Left Flap (Purple) */}
      <path d="M12 23L9 13L5 7L12 23Z" fill="#6366F1" />
      <path d="M12 23L5 7L5 16L12 23Z" fill="#4F46E5" />
      <path d="M5 7L5 10L2 6L5 7Z" fill="#818CF8" />
      {/* Center Flap (Red) */}
      <path d="M12 23L9 13L12 2L12 23Z" fill="#991B1B" />
      <path d="M12 23L15 13L12 2L12 23Z" fill="#DC2626" />
      {/* Gold Bells */}
      <circle cx="2" cy="6" r="1.5" fill="#FBBF24" />
      <circle cx="22" cy="6" r="1.5" fill="#FBBF24" />
      <circle cx="12" cy="2" r="1.5" fill="#FBBF24" />
    </svg>
  )
}
