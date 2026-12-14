import clsx from 'clsx'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

import type { User } from 'common/user'
import { formatMoney } from 'common/util/format'
import { MemberAvatar } from 'web/components/markets/member-avatar'
import { track } from 'web/lib/service/analytics'
import { playNavAnimation } from './nav-icons'
import iconStyles from './nav-icons.module.css'

export function ProfileSummary(props: { user: User; className?: string; showUsername?: boolean }) {
  const { user, className, showUsername } = props
  const currentPage = usePathname()
  const url = '/' + user.username
  return (
    <Link
      href={url}
      prefetch={false}
      onClick={(event) => {
        playNavAnimation(event)
        void track('sidebar: profile')
      }}
      className={clsx(
        'hover:bg-primary-50 flex w-full shrink-0 items-center gap-2.5 rounded-xl px-2 py-3',
        currentPage === url && 'bg-ink-50',
        className
      )}
    >
      <span className={clsx('flex', iconStyles.profileAvatar)}>
        <MemberAvatar name={user.name} url={user.avatarUrl} className="h-9 w-9 text-sm" />
      </span>
      <span className="min-w-0">
        <span className="text-ink-900 block truncate font-semibold">{user.name}</span>
        {showUsername ? (
          <span className="text-ink-600 block truncate text-sm">@{user.username}</span>
        ) : (
          <span className="text-primary-700 block truncate text-sm font-semibold tabular-nums">
            <span className="sr-only">Balance </span>
            {formatMoney(user.balance)}
          </span>
        )}
      </span>
    </Link>
  )
}
