import {
  LoginIcon,
  CogIcon,
  UserAddIcon,
  SearchIcon,
  SparklesIcon,
} from '@heroicons/react/outline'
import clsx from 'clsx'
import { usePathname } from 'next/navigation'
import { IoCompassOutline } from 'react-icons/io5'

import { buildArray } from 'common/util/array'
import { CreateQuestionButton } from 'web/components/buttons/create-question-button'
import { NotificationsIcon } from 'web/components/notifications-icon'
import { ThemeSelect } from 'web/components/widgets/theme-select'
import { useUser } from 'web/hooks/use-user'
import { goToSignIn } from 'web/lib/auth/client'
import TrophyIcon from 'web/lib/icons/trophy-icon.svg'
import { SidebarSignUpButton } from '../buttons/sign-up-button'
import { ManifoldLogo } from './manifold-logo'
import { ProfileSummary } from './profile-summary'
import { NavItem, SidebarItem } from './sidebar-item'

export default function Sidebar(props: {
  className?: string
  isMobile?: boolean
  showInvites: boolean
}) {
  const { className, isMobile, showInvites } = props
  const currentPage = usePathname() ?? undefined
  const user = useUser()

  const navOptions = isMobile
    ? getMobileNav(!!user, showInvites)
    : getDesktopNav(!!user, showInvites)

  const createMarketButton = user && !user.isBannedFromPosting && (
    <CreateQuestionButton
      key="create-market-button"
      className={'mt-4 w-full'}
    />
  )

  return (
    <nav
      aria-label="Sidebar"
      className={clsx('flex h-screen flex-col', className)}
    >
      <ManifoldLogo className="pb-3 pt-6" />

      {user && !isMobile && <ProfileSummary user={user} className="mb-3" />}

      <ul className="m-0 mb-4 flex list-none flex-col gap-1 p-0">
        {navOptions.map((item) => (
          <li key={item.name}>
            <SidebarItem item={item} currentPage={currentPage} />
          </li>
        ))}
        {!user && (
          <li>
            <SidebarSignUpButton />
          </li>
        )}
        {createMarketButton && <li>{createMarketButton}</li>}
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

const invitesNavItem: NavItem = {
  name: 'Invites',
  href: '/me/invitations',
  exact: true,
  icon: UserAddIcon,
}

const accountNavItem: NavItem = {
  name: 'Account',
  href: '/me/account',
  exact: true,
  icon: CogIcon,
}

const getDesktopNav = (loggedIn: boolean, showInvites: boolean) => {
  if (loggedIn)
    return buildArray<NavItem>(
      { name: 'Browse', href: '/home', icon: SearchIcon },
      {
        name: 'Notifications',
        href: `/notifications`,
        icon: NotificationsIcon,
      },
      { name: 'Leagues', href: '/leagues', icon: TrophyIcon },
      showInvites && invitesNavItem,
      accountNavItem
    )

  return buildArray<NavItem>(
    { name: 'Browse', href: '/', icon: SearchIcon },
    { name: 'Predictle', href: '/predictle', icon: SparklesIcon }
  )
}

const getMobileNav = (loggedIn: boolean, showInvites: boolean) =>
  buildArray<NavItem>(
    { name: 'Leagues', href: '/leagues', icon: TrophyIcon },
    { name: 'Explore', href: '/explore', icon: IoCompassOutline },
    showInvites && invitesNavItem,
    loggedIn && accountNavItem
  )

const signInNavItem: NavItem = {
  name: 'Sign in',
  icon: LoginIcon,
  onClick: () => goToSignIn(),
}
