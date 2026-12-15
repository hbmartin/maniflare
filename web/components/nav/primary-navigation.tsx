import clsx from 'clsx'
import Link from 'next/link'
import { useRouter } from 'next/router'
import type { MouseEvent } from 'react'

import { NotificationsIcon } from 'web/components/notifications-icon'
import { useUser } from 'web/hooks/use-user'
import { goToSignIn } from 'web/lib/auth/client'
import { track } from 'web/lib/service/analytics'
import { ManifoldLogo } from './manifold-logo'
import { NavIcon, playNavAnimation, type NavIconName } from './nav-icons'
import { ProfileSummary } from './profile-summary'

type Destination = {
  name: string
  icon: NavIconName
  href?: string
  trackingName?: string
}

const markets = { name: 'Markets', icon: 'home', href: '/home', trackingName: 'Browse' } as const
const myBets = { name: 'My bets', icon: 'portfolio', href: '/me/bets' } as const
const create = {
  name: 'Create',
  icon: 'plus-circled',
  href: '/create',
  trackingName: 'New Bet',
} as const
const inbox = { name: 'Inbox', icon: 'bell', href: '/notifications' } as const
const more = { name: 'More', icon: 'hamburger-menu' } as const
const signIn = { name: 'Sign in', icon: 'enter' } as const

export function PrimaryNavigation(props: {
  layout: 'sidebar' | 'bottom'
  className: string
  open: boolean
  setOpen: (open: boolean) => void
}) {
  const { layout, className, open, setOpen } = props
  const user = useUser()
  const router = useRouter()
  const path = router.asPath.split(/[?#]/, 1)[0]
  const desktop = layout === 'sidebar'
  const loading = user === undefined
  const items =
    user === null
      ? [markets, signIn]
      : user?.isBannedFromPosting
        ? [markets, myBets, inbox, more]
        : [markets, myBets, create, inbox, more]

  const current =
    path === '/home' || path === '/browse' || router.pathname === '/[username]/[contractSlug]'
      ? markets
      : user && path === '/' + user.username && router.query.tab === 'trades'
        ? myBets
        : items.find((item) => 'href' in item && item.href === path)

  const activate = (event: MouseEvent<HTMLElement>, destination: Destination) => {
    playNavAnimation(event)
    void track(
      (desktop ? 'sidebar: ' : 'navbar: ') + (destination.trackingName ?? destination.name)
    )
    if (destination === more) setOpen(true)
    if (destination === signIn) goToSignIn()
  }

  return (
    <nav
      aria-label={desktop ? 'Sidebar' : 'Bottom navigation'}
      aria-busy={loading || undefined}
      className={clsx(
        className,
        desktop
          ? 'border-ink-200 h-dvh flex-col overflow-y-auto border-r px-4 py-5'
          : 'border-ink-200 bg-canvas-0 fixed inset-x-0 bottom-0 z-50 h-(--bottom-nav-height) select-none border-t pb-[env(safe-area-inset-bottom)]'
      )}
    >
      {desktop && <ManifoldLogo className="mb-7" />}
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari drops list semantics from list-style: none lists */}
      <ul
        role="list"
        className={clsx(
          'm-0 list-none p-0',
          desktop ? 'space-y-1.5' : 'grid h-full auto-cols-fr grid-flow-col'
        )}
      >
        {items.map((item) => {
          const pending = loading && item !== markets
          return (
            <li key={item.name} className="min-w-0" aria-hidden={pending || undefined}>
              {pending ? (
                <span
                  className={clsx(
                    'flex h-full min-h-12 items-center gap-2',
                    desktop ? 'px-3' : 'flex-col justify-center'
                  )}
                >
                  <span className="bg-ink-100 h-5 w-5 rounded-full" />
                  <span className={clsx('bg-ink-100 h-2 rounded-full', desktop ? 'w-20' : 'w-8')} />
                </span>
              ) : (
                <NavigationControl
                  item={item}
                  desktop={desktop}
                  active={item === current}
                  open={open}
                  onClick={(event) => activate(event, item)}
                />
              )}
            </li>
          )
        })}
      </ul>
      {desktop && user && <ProfileSummary user={user} className="mt-auto" />}
    </nav>
  )
}

function NavigationControl(props: {
  item: Destination
  desktop: boolean
  active: boolean
  open: boolean
  onClick: (event: MouseEvent<HTMLElement>) => void
}) {
  const router = useRouter()
  const { item, desktop, active, open, onClick } = props
  const featured = item === create
  const selected = active || (item === more && open)
  const className = clsx(
    'relative flex w-full items-center motion-safe:transition-colors',
    selected ? 'font-bold' : 'font-semibold',
    desktop
      ? 'h-12 gap-3 rounded-xl px-3.5 text-[17px]'
      : 'h-full flex-col justify-center gap-1 text-[13px] leading-none focus-visible:-outline-offset-2',
    featured && desktop
      ? [
          'bg-primary-500 hover:bg-primary-solid-hover text-white dark:ring-primary-600 dark:ring-1',
          active && 'ring-primary-200 ring-2 ring-offset-2 ring-offset-canvas-0',
        ]
      : selected
        ? [
            'text-primary-700',
            desktop
              ? 'bg-primary-50'
              : 'before:bg-primary-600 before:absolute before:top-0 before:h-[3px] before:w-8 before:rounded-b-full',
          ]
        : 'text-ink-600 hover:bg-ink-50 hover:text-ink-900'
  )
  const content = (
    <>
      <span
        className={clsx(
          'flex h-7 items-center justify-center',
          featured && !desktop && 'bg-primary-500 w-11 rounded-xl text-white'
        )}
      >
        {item === inbox ? (
          <NotificationsIcon className="h-6 w-6" />
        ) : (
          <NavIcon name={item.icon} className="h-6 w-6" />
        )}
      </span>
      {item.name}
    </>
  )

  return item.href ? (
    <Link
      href={item.href}
      prefetch={false}
      onFocus={
        item === inbox
          ? () => {
              void router.prefetch(inbox.href).catch(() => {})
            }
          : undefined
      }
      aria-current={active ? 'page' : undefined}
      className={className}
      onClick={onClick}
    >
      {content}
    </Link>
  ) : (
    <button
      type="button"
      aria-haspopup={item === more ? 'dialog' : undefined}
      aria-expanded={item === more ? open : undefined}
      className={className}
      onClick={onClick}
    >
      {content}
    </button>
  )
}
