import clsx from 'clsx'
import Link from 'next/link'
import { useRouter } from 'next/router'
import type { MouseEvent } from 'react'

import { NotificationsIcon } from 'web/components/notifications-icon'
import { useNavigationShowsInvites } from 'web/hooks/use-show-invites'
import { useUser } from 'web/hooks/use-user'
import { goToSignIn } from 'web/lib/auth/client'
import { PlayMoneyNote } from 'web/components/widgets/play-money-note'
import { track } from 'web/lib/service/analytics'
import { AvatarMenu } from './avatar-menu'
import { ManifoldLogo } from './manifold-logo'
import { NavIcon, playNavAnimation, type NavIconName } from './nav-icons'

type Destination = {
  name: string
  icon: NavIconName
  href?: string
  trackingName?: string
}

const markets = { name: 'Markets', icon: 'home', href: '/', trackingName: 'Browse' } as const
const myBets = { name: 'My bets', icon: 'portfolio', href: '/me/bets' } as const
const create = {
  name: 'Create',
  icon: 'plus-circled',
  href: '/create',
  trackingName: 'New Bet',
} as const
const club = { name: 'Club', icon: 'club', href: '/club' } as const
const inbox = { name: 'Inbox', icon: 'bell', href: '/inbox' } as const
const invite = { name: 'Invite', icon: 'invite', href: '/me/invitations' } as const
const signIn = { name: 'Sign in', icon: 'enter' } as const

export function PrimaryNavigation(props: { layout: 'sidebar' | 'bottom'; className: string }) {
  const { layout, className } = props
  const user = useUser()
  const showInvites = useNavigationShowsInvites()
  const router = useRouter()
  const path = router.asPath.split(/[?#]/, 1)[0]
  const desktop = layout === 'sidebar'
  const loading = user === undefined
  const destinations =
    user === null
      ? [markets, signIn]
      : user?.isBannedFromPosting
        ? [markets, myBets, club, inbox]
        : [markets, myBets, create, club, inbox]
  // The sidebar has room for Invite, for a Member who may. It comes last, so
  // nothing moves when the answer arrives. The bottom bar keeps to five, and
  // a phone reaches Invite from the avatar menu.
  const items = desktop && user && showInvites ? [...destinations, invite] : destinations

  const current =
    path === '/' || router.pathname === '/[username]/[contractSlug]'
      ? markets
      : user && path === '/' + user.username && router.query.tab === 'trades'
        ? myBets
        : path.startsWith('/club/')
          ? club
          : items.find((item) => 'href' in item && item.href === path)

  const activate = (event: MouseEvent<HTMLElement>, destination: Destination) => {
    playNavAnimation(event)
    void track(
      (desktop ? 'sidebar: ' : 'navbar: ') + (destination.trackingName ?? destination.name)
    )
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
          : 'border-ink-1000 dark:border-ink-300 bg-canvas-0 fixed inset-x-0 bottom-0 z-50 h-(--bottom-nav-height) select-none border-t-2 pb-[env(safe-area-inset-bottom)]'
      )}
    >
      {desktop && <ManifoldLogo className="mb-7" />}
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari drops list semantics from list-style: none lists */}
      <ul
        role="list"
        className={clsx('m-0 list-none p-0', desktop ? 'space-y-1.5' : 'grid h-full')}
        // A column per item from the start: on a slow connection the browser
        // paints the bar before all of it has arrived, and the items it has
        // would otherwise widen and then narrow.
        style={
          desktop ? undefined : { gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }
        }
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
                  onClick={(event) => activate(event, item)}
                />
              )}
            </li>
          )
        })}
      </ul>
      {desktop && user && (
        <div className="mt-auto pt-4">
          <PlayMoneyNote userId={user.id} />
          <AvatarMenu user={user} layout="sidebar" />
        </div>
      )}
    </nav>
  )
}

function NavigationControl(props: {
  item: Destination
  desktop: boolean
  active: boolean
  onClick: (event: MouseEvent<HTMLElement>) => void
}) {
  const router = useRouter()
  const { item, desktop, active, onClick } = props
  const featured = item === create
  const className = clsx(
    'relative flex w-full items-center motion-safe:transition-colors',
    active ? 'font-bold' : 'font-semibold',
    desktop
      ? 'h-12 gap-3 rounded-xl px-3.5 text-[17px]'
      : 'h-full flex-col justify-center gap-1 text-[13px] leading-none focus-visible:-outline-offset-2',
    featured && desktop
      ? [
          'bg-highlight-400 border-ink-1000 dark:border-ink-300 text-[#1d1913] sticker-press border-2 shadow-[2px_2px_0_rgb(var(--color-ink-1000))]',
          active && 'ring-primary-300 ring-2 ring-offset-4 ring-offset-canvas-0',
        ]
      : active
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
          featured &&
            !desktop &&
            'bg-highlight-400 border-ink-1000 dark:border-ink-300 w-12 text-[#1d1913] rounded-xl border-2 shadow-[2px_2px_0_rgb(var(--color-ink-1000))]'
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
    <button type="button" className={className} onClick={onClick}>
      {content}
    </button>
  )
}
