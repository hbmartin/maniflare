import clsx from 'clsx'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useRouter } from 'next/router'
import type { ReactNode } from 'react'
import toast from 'react-hot-toast'

import { SegmentedControl, SegmentedControlItem } from 'web/components/keyframery/segmented-control'
import { NotificationsIcon } from 'web/components/notifications-icon'
import { useIsIframe } from 'web/hooks/use-is-iframe'
import { useUser } from 'web/hooks/use-user'
import { goToSignIn } from 'web/lib/auth/client'
import { track } from 'web/lib/service/analytics'
import { Avatar } from '../widgets/avatar'
import { TokenNumber } from '../widgets/token-number'
import { NavIcon, ProfileNavIcon, playNavAnimation } from './nav-icons'
import iconStyles from './nav-icons.module.css'
import styles from './bottom-nav-bar.module.css'

const events = {
  '/home': 'navbar: Browse',
  '/notifications': 'navbar: Inbox',
  '/create': 'navbar: New Bet',
}
const iconClassName = clsx(styles.live, 'mx-auto h-[1.35rem] w-[1.35rem]')

export function BottomNavBar({ className }: { className: string }) {
  const pathname = usePathname()
  const router = useRouter()
  const user = useUser()
  const isIframe = useIsIframe()
  if (isIframe) return null

  const loading = user === undefined
  const profileHref = user ? '/' + user.username : null
  const inboxHref = user ? '/notifications' : null
  const createHref = user && !user.isBannedFromPosting ? '/create' : null
  const routes = ['/home', profileHref, inboxHref, createHref]
  const value = pathname === '/browse' ? '/home' : pathname

  function select(href: string | null) {
    if (!href || !routes.includes(href) || href === pathname) return
    void track(navEvent(href))
    void router.push(href).catch((error: unknown) => {
      if (error && typeof error === 'object' && 'cancelled' in error && error.cancelled) return
      toast.error('Could not open this page')
    })
  }

  return (
    <nav
      aria-label="Bottom navigation"
      aria-busy={loading || undefined}
      data-mobile-bottom-nav
      className={clsx(styles.dock, className)}
    >
      <div className={styles.track}>
        <SegmentedControl
          aria-label="Main destinations"
          className={styles.control}
          value={routes.includes(value) ? value : null}
          onValueChange={(href, details) => {
            // Link handles clicks and Enter. The SDK handles arrow keys and Space.
            if (details.reason === 'list-navigation' || details.reason === 'item-press') {
              select(href)
            }
          }}
        >
          <NavSegment href="/home" current={value === '/home'}>
            <NavIcon name="home" className={iconClassName} />
            Home
          </NavSegment>
          {user && profileHref && (
            <NavSegment href={profileHref} current={value === profileHref} label="Profile" prefetch>
              <span className={clsx(iconStyles.profileAvatar, styles.live, 'rounded-full')}>
                <Avatar size="sm" avatarUrl={user.avatarUrl} noLink fallbackIcon={ProfileNavIcon} />
              </span>
              <span className={styles.live}>
                <TokenNumber
                  amount={user.balance}
                  className="text-violet-600 dark:text-violet-300"
                  numberType="short"
                  isInline
                  coinClassName="!top-[0.1rem]"
                />
              </span>
            </NavSegment>
          )}
          {inboxHref && (
            <NavSegment href={inboxHref} current={value === inboxHref}>
              <span className={styles.live}>
                <NotificationsIcon className="mx-auto h-[1.35rem] w-[1.35rem]" />
              </span>
              Inbox
            </NavSegment>
          )}
          {createHref && (
            <NavSegment href={createHref} current={value === createHref}>
              <NavIcon name="plus-circled" className={iconClassName} />
              New Bet
            </NavSegment>
          )}
          {loading && <PendingTab className={styles.item} />}
          {loading && <PendingTab className={styles.item} />}
          {loading && <PendingTab className={styles.item} />}
        </SegmentedControl>
        {user === null && (
          <button
            type="button"
            className={clsx(styles.item, styles.signIn, 'inline-flex items-center justify-center')}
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
      </div>
    </nav>
  )
}

function NavSegment(props: {
  href: string
  current: boolean
  children: ReactNode
  label?: string
  prefetch?: boolean
}) {
  const { href, current, children, label, prefetch } = props
  return (
    <SegmentedControlItem
      value={href}
      className={styles.item}
      aria-current={current ? 'page' : undefined}
      aria-label={label}
      render={(part) => (
        <Link
          {...part}
          data-nav-slot
          type={undefined}
          href={href}
          prefetch={prefetch}
          onClick={(event) => {
            // The SDK cancels its default button press. Let Next handle anchor clicks,
            // including modified clicks and targets, and sync selection from the URL.
            playNavAnimation(event)
            void track(navEvent(href))
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') part.onKeyDown?.(event)
          }}
        />
      )}
    >
      {children}
    </SegmentedControlItem>
  )
}

function navEvent(href: string) {
  return events[href as keyof typeof events] ?? 'navbar: Profile'
}

function PendingTab({ className }: { className: string }) {
  return (
    <span
      data-nav-slot
      aria-hidden
      className={clsx(className, 'flex flex-col items-center justify-center gap-1.5')}
    >
      <span className="bg-ink-200 h-6 w-6 rounded-full" />
      <span className="bg-ink-200 h-2 w-8 rounded" />
    </span>
  )
}
