import clsx from 'clsx'
import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'

import { buildArray } from 'common/util/array'
import { ThemeSelect } from 'web/components/widgets/theme-select'
import { useUser } from 'web/hooks/use-user'
import { goToSignIn } from 'web/lib/auth/client'
import { CreateBetLink } from './create-bet-link'
import { ManifoldLogo } from './manifold-logo'
import { ProfileSummary } from './profile-summary'
import { NavItem, SidebarItem } from './sidebar-item'

export default function Sidebar(props: {
  className?: string
  isMobile?: boolean
  showInvites: boolean
  headerAction?: ReactNode
}) {
  const { className, isMobile, showInvites, headerAction } = props
  const currentPage = usePathname() ?? undefined
  const user = useUser()

  const navOptions = isMobile ? getMobileNav(!!user, showInvites) : getDesktopNav(user, showInvites)

  return (
    <nav aria-label="Sidebar" className={clsx('flex h-screen flex-col', className)}>
      <div className="flex items-center justify-between">
        <ManifoldLogo className="min-w-0 pb-3 pt-6" />
        {headerAction}
      </div>

      {user && !isMobile && <ProfileSummary user={user} className="mb-3" />}

      <ul className="m-0 mb-4 flex list-none flex-col gap-1 p-0">
        {navOptions.map((item) => (
          <li key={item.name}>
            <SidebarItem item={item} currentPage={currentPage} />
          </li>
        ))}
        {!isMobile && user && !user.isBannedFromPosting && (
          <li className="mt-4">
            <CreateBetLink />
          </li>
        )}
      </ul>
      {!isMobile && user === null && (
        <ul className="m-0 mb-6 mt-auto flex list-none flex-col gap-1 p-0">
          <li className="px-3 py-2">
            <ThemeSelect />
          </li>
          <li>
            <SidebarItem item={signInNavItem} />
          </li>
        </ul>
      )}
    </nav>
  )
}

const homeNavItem: NavItem = {
  name: 'Home',
  trackingEventName: 'Browse',
  href: '/home',
  icon: 'home',
}

const invitesNavItem: NavItem = {
  name: 'Invites',
  href: '/me/invitations',
  exact: true,
  icon: 'envelope-closed',
}

const accountNavItem: NavItem = {
  name: 'Account',
  href: '/me/account',
  exact: true,
  icon: 'gear',
}

const leaguesNavItem: NavItem = { name: 'Leagues', href: '/leagues', icon: 'star' }

const getDesktopNav = (user: ReturnType<typeof useUser>, showInvites: boolean) => {
  if (user)
    return buildArray<NavItem>(
      homeNavItem,
      { name: 'Notifications', href: '/notifications', icon: 'bell' },
      leaguesNavItem,
      showInvites && invitesNavItem,
      accountNavItem
    )

  return buildArray<NavItem>(
    homeNavItem,
    user === null && { name: 'Predictle', href: '/predictle', icon: 'target' }
  )
}

const getMobileNav = (loggedIn: boolean, showInvites: boolean) =>
  buildArray<NavItem>(
    leaguesNavItem,
    { name: 'Explore', href: '/explore', icon: 'globe' },
    showInvites && invitesNavItem,
    loggedIn && accountNavItem
  )

const signInNavItem: NavItem = {
  name: 'Sign in',
  icon: 'enter',
  onClick: () => goToSignIn(),
}
