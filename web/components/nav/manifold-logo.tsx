import Link from 'next/link'
import clsx from 'clsx'

import { isAprilFools } from 'common/util/time'
import { ClubCrest } from 'web/components/club-style/club-crest'
import { instanceWordmark, useInstance } from 'web/lib/instance'
import { InstanceLogoImage } from './instance-logo-image'

function JesterHatLogoSvg({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden>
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

export function ManifoldLogo(props: { className?: string; compact?: boolean }) {
  const { name } = useInstance()

  return (
    <Link
      href="/"
      prefetch={false}
      className={clsx(
        'text-ink-1000 group flex min-h-11 min-w-0 items-center gap-2.5 rounded-lg',
        props.compact && 'shrink gap-1.5 sm:gap-2.5',
        props.className
      )}
    >
      <InstanceLogoImage
        className="h-9 w-9"
        fallback={
          isAprilFools() ? (
            <JesterHatLogoSvg className="h-9 w-9 shrink-0" />
          ) : (
            <ClubCrest
              name={name}
              className="transition-transform group-hover:-rotate-12 motion-reduce:transition-none"
            />
          )
        }
      />
      {/* The wordmark, marked with a marigold highlighter. */}
      <span
        className={clsx(
          'font-display min-w-0 font-extrabold leading-tight tracking-[-0.035em]',
          props.compact
            ? 'truncate text-lg sm:text-[22px]'
            : 'line-clamp-2 text-[22px] break-anywhere'
        )}
      >
        <span className="decoration-highlight-300 underline decoration-[0.3em] underline-offset-[-0.12em] [text-decoration-skip-ink:none]">
          {instanceWordmark(name)}
        </span>
      </span>
    </Link>
  )
}
