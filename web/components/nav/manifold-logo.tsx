import Link from 'next/link'
import clsx from 'clsx'

import { isAprilFools } from 'common/util/time'
import { LogoIcon } from 'web/components/icons/logo-icon'
import { useUser } from 'web/hooks/use-user'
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

export function ManifoldLogo(props: { className?: string }) {
  const user = useUser()
  const { name } = useInstance()

  return (
    <Link
      href={user ? '/home' : '/'}
      prefetch={false}
      className={clsx(
        'text-primary-700 flex min-h-11 min-w-0 items-center gap-2 rounded-lg',
        props.className
      )}
    >
      <InstanceLogoImage
        className="h-9 w-9"
        fallback={
          isAprilFools() ? (
            <JesterHatLogoSvg className="h-9 w-9 shrink-0" />
          ) : (
            <span className="bg-primary-500 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white">
              <LogoIcon className="h-8 w-8" strokeWidth="1.15" aria-hidden />
            </span>
          )
        }
      />
      <span className="break-anywhere line-clamp-2 text-xl font-bold leading-tight tracking-tight">
        {instanceWordmark(name)}
      </span>
    </Link>
  )
}
