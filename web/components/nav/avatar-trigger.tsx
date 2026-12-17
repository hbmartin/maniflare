import { ChevronUpDownIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'

import type { User } from 'common/user'
import { formatMoney } from 'common/util/format'
import { MemberAvatar } from 'web/components/markets/member-avatar'
import { RollingNumber } from 'web/components/motion/rolling-number'
import iconStyles from './nav-icons.module.css'

export type AvatarMenuLayout = 'sidebar' | 'header'

/**
 * What opens the avatar menu: the Member's name and Balance at the foot of
 * the sidebar, their avatar in the phone header. The same look shows while
 * the menu loads.
 */
export function AvatarTrigger(props: { user: User; layout: AvatarMenuLayout }) {
  const { user, layout } = props
  const avatar = (
    <span className={clsx('flex', iconStyles.profileAvatar)}>
      <MemberAvatar
        name={user.name}
        id={user.id}
        url={user.avatarUrl}
        className={layout === 'sidebar' ? 'h-9 w-9 text-sm' : 'h-8 w-8 text-sm'}
      />
    </span>
  )
  if (layout === 'header')
    return (
      <>
        {avatar}
        <span className="sr-only">{user.name}</span>
      </>
    )
  return (
    <>
      {avatar}
      <span className="min-w-0 flex-1">
        <span className="text-ink-900 block truncate font-semibold">{user.name}</span>
        <span className="text-primary-700 block truncate text-sm font-semibold tabular-nums">
          <span className="sr-only">Balance </span>
          <RollingNumber text={formatMoney(user.balance)} />
        </span>
      </span>
      <ChevronUpDownIcon className="text-ink-500 h-5 w-5 shrink-0" aria-hidden />
    </>
  )
}

export const avatarTriggerClass = (layout: AvatarMenuLayout) =>
  layout === 'sidebar'
    ? 'hover:bg-primary-50 data-open:bg-ink-50 flex w-full items-center gap-2.5 rounded-xl px-2 py-3 text-left'
    : 'hover:bg-ink-100 data-open:bg-ink-100 flex h-11 w-11 shrink-0 items-center justify-center rounded-full'
