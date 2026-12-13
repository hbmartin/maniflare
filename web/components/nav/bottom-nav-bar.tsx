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

export const BOTTOM_NAV_BAR_HEIGHT = 58

const itemClass =
  'block w-full px-1 py-1 text-center sm:hover:bg-ink-200 sm:hover:text-primary-700 focus-visible:bg-ink-200'
const selectedItemClass = 'text-primary-700'
const iconClassName = 'mx-auto my-1 h-[1.6rem] w-[1.6rem]'
const tabClassName = 'min-w-0 flex-1'

export function BottomNavBar() {
  const currentPage = usePathname()
  const user = useUser()
  const isIframe = useIsIframe()
  if (isIframe) return null

  const home = currentPage === '/home' || currentPage === '/browse'
  const inbox = currentPage === '/notifications'
  const creating = currentPage === '/create'
  const profileHref = user && '/' + user.username
  const profile = currentPage === profileHref

  return (
    <nav
      aria-label="Bottom navigation"
      className="border-ink-100/30 dark:border-ink-300 text-ink-700 bg-canvas-0 fixed inset-x-0 bottom-0 z-50 flex select-none items-center justify-between border-t text-xs lg:hidden"
    >
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari drops list semantics from list-style: none lists */}
      <ul role="list" className="m-0 flex w-full list-none items-center justify-between p-0">
        <li className={tabClassName}>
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
        {user && profileHref && (
          <>
            <li className={tabClassName}>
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
                  <div className={clsx('rounded-full', profile && 'ring-2 ring-violet-600')}>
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
            </li>
            <li className={tabClassName}>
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
            </li>
            {!user.isBannedFromPosting && (
              <li className={tabClassName}>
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
              </li>
            )}
          </>
        )}
        {user === null && (
          <li className={tabClassName}>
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
          </li>
        )}
      </ul>
    </nav>
  )
}
