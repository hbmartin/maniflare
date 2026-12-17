import Link from 'next/link'
import clsx from 'clsx'

import { Row } from '../layout/row'
import { Avatar } from './avatar'

import { linkClass } from './site-link'

import { UserHovercard } from '../user/user-hovercard'
import { useDisplayUserById } from 'web/hooks/use-users'
import { type UserRole } from 'common/user'
import { isFresh, UserBadge } from 'web/components/user/profile-username'

function shortenName(name: string, maxLength: number = 10) {
  const firstName = name.split(' ')[0]
  const shortName =
    firstName.length >= 3 && name.length > maxLength
      ? firstName.length < maxLength
        ? firstName
        : firstName.substring(0, maxLength - 3) + '...'
      : name.length > maxLength
        ? name.substring(0, maxLength - 3) + '...'
        : name
  return shortName
}

export function UserAvatarAndBadge(props: {
  user: { id: string; name?: string; username?: string; avatarUrl?: string }
  noLink?: boolean
  className?: string
  short?: boolean
}) {
  const { noLink, className, short } = props
  const user = useDisplayUserById(props.user.id) ?? props.user
  const { username, avatarUrl } = user
  return (
    <UserHovercard userId={user.id}>
      <Row className={clsx('items-center gap-2', className)}>
        <Avatar avatarUrl={avatarUrl} username={username} size={'sm'} noLink={noLink} />
        <UserLink short={short} user={user} noLink={noLink} />
      </Row>
    </UserHovercard>
  )
}

export function UserLink(props: {
  user?:
    | {
        id: string
        name?: string
        username?: string
        createdTime?: number
        isBot?: boolean
        role?: UserRole
      }
    | undefined
    | null
  className?: string
  short?: boolean
  maxLength?: number
  noLink?: boolean
  hideBadge?: boolean
  marketCreator?: boolean
}) {
  const { user, className, short, maxLength, noLink, hideBadge, marketCreator } = props

  if (user?.name === 'Unknown user' && !user.username)
    return <span className={className}>Unknown member</span>

  if (!user?.username) {
    // skeleton
    return (
      <div className="bg-ink-100 dark:bg-ink-800 text-ink-200 dark:text-ink-400 h-5 w-20 animate-pulse rounded-full" />
    )
  }

  const { username, createdTime, isBot } = user
  const fresh = createdTime ? isFresh(createdTime) : false
  const shortName = short ? shortenName(username, maxLength) : username
  const children = (
    <span className="inline-flex flex-row flex-nowrap items-center gap-1">
      <span className="max-w-[200px] truncate">{shortName}</span>
      {!hideBadge && (
        <UserBadge isBot={isBot} role={user.role} fresh={fresh} marketCreator={marketCreator} />
      )}
    </span>
  )
  if (noLink) {
    return (
      <div className={clsx('inline-flex flex-row flex-nowrap items-center gap-1', className)}>
        {children}
      </div>
    )
  }
  return (
    <Link
      href={`/${username}`}
      className={clsx(linkClass, 'inline-flex flex-row flex-nowrap items-center gap-1', className)}
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </Link>
  )
}
