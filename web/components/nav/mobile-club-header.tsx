import clsx from 'clsx'
import Link from 'next/link'

import { formatMoney } from 'common/util/format'
import { RollingNumber } from 'web/components/motion/rolling-number'
import { useUser } from 'web/hooks/use-user'
import { PlayMoneyNote } from 'web/components/widgets/play-money-note'
import { AvatarMenu } from './avatar-menu'
import { ManifoldLogo } from './manifold-logo'
import styles from './mobile-club-header.module.css'

/** Phones and tablets: the Club's name, the Balance and the avatar menu, kept in view. */
export function MobileClubHeader() {
  const user = useUser()
  return (
    <>
      <header
        className={clsx(
          styles.header,
          'bg-canvas-0/95 border-ink-200 sticky top-0 z-40 flex items-center justify-between gap-3 border-b backdrop-blur-sm lg:hidden'
        )}
      >
        <ManifoldLogo />
        {user && (
          <div className="flex min-w-0 max-w-[60%] shrink-0 items-center gap-1">
            <Link
              href="/me/bets"
              prefetch={false}
              className="text-primary-700 flex h-11 min-w-0 items-center text-sm font-bold tabular-nums"
            >
              <span className="bg-primary-50 truncate rounded-full px-3 py-1.5">
                <span className="sr-only">Balance </span>
                <RollingNumber text={formatMoney(user.balance)} />
              </span>
            </Link>
            <AvatarMenu user={user} layout="header" />
          </div>
        )}
      </header>
      {user && <PlayMoneyNote userId={user.id} layout="header" />}
    </>
  )
}
