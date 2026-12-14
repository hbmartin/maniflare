import clsx from 'clsx'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

import { NotificationsIcon } from 'web/components/notifications-icon'
import { useIsIframe } from 'web/hooks/use-is-iframe'
import { useUser } from 'web/hooks/use-user'
import { goToSignIn } from 'web/lib/auth/client'
import { track } from 'web/lib/service/analytics'
import { Col } from '../layout/col'
import { Avatar } from '../widgets/avatar'
import { TokenNumber } from '../widgets/token-number'
import { NavIcon, ProfileNavIcon, playNavAnimation } from './nav-icons'
import iconStyles from './nav-icons.module.css'

const itemClass =
  'block w-full min-w-0 px-1 py-1 text-center sm:hover:bg-ink-200 sm:hover:text-primary-700 focus-visible:bg-ink-200'
const selectedItemClass = 'text-primary-700'
const slotClass = 'flex min-w-0 items-center'
const iconClassName = 'mx-auto my-1 h-[1.6rem] w-[1.6rem]'

export function BottomNavBar({ className }: { className: string }) {
  const currentPage = usePathname()
  const user = useUser()
  const isIframe = useIsIframe()
  if (isIframe) return null

  const home = currentPage === '/home' || currentPage === '/browse'
  const inbox = currentPage === '/notifications'
  const creating = currentPage === '/create'
  const profileHref = user && '/' + user.username
  const profile = currentPage === profileHref
  const loading = user === undefined

  return (
    <nav
      aria-label="Bottom navigation"
      aria-busy={loading || undefined}
      className={clsx(
        'border-ink-100/30 dark:border-ink-300 text-ink-700 bg-canvas-0 fixed inset-x-0 bottom-0 z-50 h-[var(--bottom-nav-height)] select-none border-t text-xs',
        className
      )}
    >
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari drops list semantics from list-style: none lists */}
      <ul role="list" className="m-0 grid h-full w-full list-none grid-cols-4 p-0">
        <li className={slotClass}>
          <Link
            href="/home"
            aria-current={home ? 'page' : undefined}
            className={clsx(itemClass, home && selectedItemClass)}
            onClick={(event) => {
              playNavAnimation(event)
              void track('navbar: Browse')
            }}
          >
            <NavIcon name="home" className={iconClassName} />
            Home
          </Link>
        </li>
        <li className={slotClass} aria-hidden={loading || undefined}>
          {user && profileHref && (
            <Link
              prefetch
              href={profileHref}
              aria-current={profile ? 'page' : undefined}
              aria-label="Profile"
              className={clsx(itemClass, profile && selectedItemClass)}
              onClick={(event) => {
                playNavAnimation(event)
                void track('navbar: Profile')
              }}
            >
              <Col className="mx-auto items-center">
                <div
                  className={clsx(
                    iconStyles.profileAvatar,
                    'rounded-full',
                    profile && 'ring-2 ring-violet-600'
                  )}
                >
                  <Avatar
                    size="sm"
                    avatarUrl={user.avatarUrl}
                    noLink
                    fallbackIcon={ProfileNavIcon}
                  />
                </div>
                <TokenNumber
                  amount={user.balance}
                  className="mt-0.5 text-violet-600 dark:text-violet-400"
                  numberType="short"
                  isInline
                  coinClassName="!top-[0.1rem]"
                />
              </Col>
            </Link>
          )}
          {user === null && (
            <button
              type="button"
              className={itemClass}
              onClick={(event) => {
                playNavAnimation(event)
                void track('navbar: Sign in')
                goToSignIn()
              }}
            >
              <NavIcon name="enter" className={iconClassName} />
              Sign in
            </button>
          )}
          {loading && <PendingTab />}
        </li>
        <li className={slotClass} aria-hidden={!user || undefined}>
          {user && (
            <Link
              href="/notifications"
              aria-current={inbox ? 'page' : undefined}
              className={clsx(itemClass, inbox && selectedItemClass)}
              onClick={(event) => {
                playNavAnimation(event)
                void track('navbar: Inbox')
              }}
            >
              <NotificationsIcon className={iconClassName} />
              Inbox
            </Link>
          )}
          {loading && <PendingTab />}
        </li>
        <li className={slotClass} aria-hidden={!user || user.isBannedFromPosting || undefined}>
          {user && !user.isBannedFromPosting && (
            <Link
              href="/create"
              aria-current={creating ? 'page' : undefined}
              className={clsx(itemClass, creating && selectedItemClass)}
              onClick={(event) => {
                playNavAnimation(event)
                void track('navbar: New Bet')
              }}
            >
              <NavIcon name="plus-circled" className={iconClassName} />
              New Bet
            </Link>
          )}
          {loading && <PendingTab />}
        </li>
      </ul>
    </nav>
  )
}

function PendingTab() {
  return (
    <span className="flex w-full flex-col items-center gap-1.5">
      <span className="bg-ink-200 h-6 w-6 rounded-full" />
      <span className="bg-ink-200 h-2 w-8 rounded" />
    </span>
  )
}
