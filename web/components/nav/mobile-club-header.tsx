import clsx from 'clsx'
import Link from 'next/link'

import { formatMoney } from 'common/util/format'
import { ClubSnow } from 'web/components/club-style/club-season'
import { RollingNumber } from 'web/components/motion/rolling-number'
import { useUser } from 'web/hooks/use-user'
import { AvatarMenu } from './avatar-menu'
import { ManifoldLogo } from './manifold-logo'
import styles from './mobile-club-header.module.css'

/** Phones and tablets: the Club's name, the Balance and the avatar menu, kept in view. */
export function MobileClubHeader() {
  const user = useUser()
  return (
    <header
      className={clsx(
        styles.header,
        'bg-canvas-50/95 border-ink-1000 dark:border-ink-300 sticky top-0 z-40 flex items-center justify-between gap-2 sm:gap-3 border-b-2 backdrop-blur-sm lg:hidden'
      )}
    >
      <ClubSnow />
      <ManifoldLogo compact />
      {user && (
        <div className="flex min-w-0 max-w-[55%] shrink-0 items-center gap-1">
          <Link
            href="/me/bets"
            prefetch={false}
            className="font-display flex h-11 min-w-0 items-center text-sm font-extrabold tabular-nums text-[#15161f]"
          >
            <span className="bg-highlight-300 border-ink-1000 truncate rounded-full border-2 px-2 py-1 sm:px-3 shadow-[2px_2px_0_rgb(var(--color-ink-1000))]">
              <span className="sr-only">Balance </span>
              <RollingNumber text={formatMoney(user.balance)} />
            </span>
          </Link>
          <AvatarMenu user={user} layout="header" />
        </div>
      )}
    </header>
  )
}
