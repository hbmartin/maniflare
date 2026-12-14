import clsx from 'clsx'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { User } from 'common/user'
import { track } from 'web/lib/service/analytics'
import { Avatar } from '../widgets/avatar'
import { TokenNumber } from '../widgets/token-number'
import { playNavAnimation, ProfileNavIcon } from './nav-icons'
import iconStyles from './nav-icons.module.css'

export function ProfileSummary(props: { user: User; className?: string }) {
  const { user, className } = props
  const currentPage = usePathname() ?? ''
  const url = `/${user.username}`
  return (
    <Link
      href={url}
      onClick={(event) => {
        playNavAnimation(event)
        void track('sidebar: profile')
      }}
      className={clsx(
        'text-ink-700 hover:bg-primary-100 hover:text-ink-900 group flex w-full shrink-0 flex-row items-center truncate rounded-md py-3',
        className,
        currentPage === url && 'bg-ink-100 text-primary-700'
      )}
    >
      <div className="w-2 shrink" />
      <div className={iconStyles.profileAvatar}>
        <Avatar
          avatarUrl={user.avatarUrl}
          username={user.username}
          noLink
          size="md"
          fallbackIcon={ProfileNavIcon}
        />
      </div>
      <div className="mr-1 w-2 shrink-[2]" />
      <div className="shrink-0 grow">
        <div className="text-sm">{user.name}</div>
        <div className="flex items-center text-sm">
          <TokenNumber
            amount={user?.balance}
            numberType="animated"
            className="mr-2 text-violet-600 dark:text-violet-400"
          />
        </div>
      </div>
      <div className="w-2 shrink" />
    </Link>
  )
}
