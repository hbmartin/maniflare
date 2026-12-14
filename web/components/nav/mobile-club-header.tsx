import clsx from 'clsx'
import Link from 'next/link'

import { formatMoney } from 'common/util/format'
import { useUser } from 'web/hooks/use-user'
import { ManifoldLogo } from './manifold-logo'

export function MobileClubHeader(props: { className?: string }) {
  const user = useUser()
  return (
    <header
      className={clsx(
        'flex h-14 items-center justify-between gap-3 px-4 lg:hidden',
        props.className
      )}
    >
      <ManifoldLogo />
      {user && (
        <Link
          href="/me?tab=summary"
          prefetch={false}
          className="text-primary-700 flex h-11 max-w-[50%] shrink-0 items-center text-sm font-bold tabular-nums"
        >
          <span className="bg-primary-50 truncate rounded-full px-3 py-1.5">
            <span className="sr-only">Balance </span>
            {formatMoney(user.balance)}
          </span>
        </Link>
      )}
    </header>
  )
}
