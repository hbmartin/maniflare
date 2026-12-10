import {
  DotsHorizontalIcon,
  LoginIcon,
  LogoutIcon,
  MoonIcon,
  UserAddIcon,
  SearchIcon,
  SparklesIcon,
  SunIcon,
} from '@heroicons/react/outline'
import clsx from 'clsx'
import { AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { usePathname, useRouter } from 'next/navigation'
import { IoCompassOutline } from 'react-icons/io5'

import { buildArray } from 'common/util/array'
import { CreateQuestionButton } from 'web/components/buttons/create-question-button'
import { NotificationsIcon } from 'web/components/notifications-icon'
import { useInviteMode } from 'web/hooks/use-invite-mode'
import { useTheme } from 'web/hooks/use-theme'
import { useUser } from 'web/hooks/use-user'
import { goToSignIn, signOut } from 'web/lib/auth/client'
import TrophyIcon from 'web/lib/icons/trophy-icon.svg'
import { withTracking } from 'web/lib/service/analytics'
import { SidebarSignUpButton } from '../buttons/sign-up-button'
import DropdownMenu from '../widgets/dropdown-menu'
import { ManifoldLogo } from './manifold-logo'
import { ProfileSummary } from './profile-summary'
import { NavItem, SidebarItem } from './sidebar-item'

export default function Sidebar(props: {
  className?: string
  isMobile?: boolean
}) {
  const { className, isMobile } = props
  const router = useRouter()
  const currentPage = usePathname() ?? undefined
  const user = useUser()
  const canInvite = !!useInviteMode()

  const { theme, setTheme } = useTheme()

  const toggleTheme = () => {
    setTheme(theme === 'auto' ? 'dark' : theme === 'dark' ? 'light' : 'auto')
  }

  const navOptions = isMobile ? getMobileNav() : getDesktopNav(!!user)

  const bottomNavOptions = bottomNav(
    !!user,
    theme,
    toggleTheme,
    router,
    isMobile,
    canInvite
  )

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
      <ul
        className={clsx(
          'm-0 mb-6 mt-auto flex list-none flex-col gap-1 p-0',
          isMobile && 'pb-8'
        )}
      >
        {/* On mobile (drawer) the bottom items are flat. On desktop they live
            behind a "More" popover that floats up and overlaps the buttons
            above it, so the menu can grow without crowding short viewports. */}
        {isMobile ? (
          bottomNavOptions.map((item) => (
            <li key={item.name}>
              <SidebarItem item={item} currentPage={currentPage} />
            </li>
          ))
        ) : (
          <li>
            <DropdownMenu
              className="w-full"
              buttonClass="w-full"
              anchor={{ to: 'top start', gap: 8 }}
              menuWidth="w-56"
              buttonContent={(open) => (
                <div
                  className={clsx(
                    'group flex w-full items-center rounded-md px-3 py-2 text-sm font-medium',
                    open
                      ? 'bg-ink-200 text-ink-900'
                      : 'text-ink-600 hover:bg-primary-100 hover:text-ink-700'
                  )}
                >
                  <DotsHorizontalIcon
                    className="text-ink-500 group-hover:text-ink-600 -ml-1 mr-3 h-6 w-6 flex-shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">More</span>
                </div>
              )}
              items={bottomNavOptions.map((item) => ({
                name: item.name,
                buttonContent: item.children ?? item.name,
                icon: item.icon ? <item.icon className="h-5 w-5" /> : undefined,
                isLink: !!item.href,
                linkProps: item.href
                  ? {
                      href: item.href,
                      target: item.href.startsWith('/') ? undefined : '_blank',
                    }
                  : undefined,
                onClick: item.onClick,
              }))}
            />
          </li>
        )}
      </ul>
    </nav>
  )
}

const getDesktopNav = (loggedIn: boolean) => {
  if (loggedIn)
    return buildArray<NavItem>(
      { name: 'Browse', href: '/home', icon: SearchIcon },
      {
        name: 'Notifications',
        href: `/notifications`,
        icon: NotificationsIcon,
      },
      { name: 'Leagues', href: '/leagues', icon: TrophyIcon }
    )

  return buildArray<NavItem>(
    { name: 'Browse', href: '/', icon: SearchIcon },
    { name: 'Predictle', href: '/predictle', icon: SparklesIcon }
  )
}

const getMobileNav = () =>
  buildArray<NavItem>(
    { name: 'Leagues', href: '/leagues', icon: TrophyIcon },
    { name: 'Explore', href: '/explore', icon: IoCompassOutline }
  )

const bottomNav = (
  loggedIn: boolean,
  theme: 'light' | 'dark' | 'auto',
  toggleTheme: () => void,
  router: AppRouterInstance,
  isMobile: boolean | undefined,
  canInvite: boolean
) =>
  buildArray<NavItem>(
    loggedIn &&
      !isMobile && {
        name: 'Explore',
        href: '/explore',
        icon: IoCompassOutline,
      },
    canInvite && {
      name: 'Invite people',
      href: '/invite',
      icon: UserAddIcon,
    },
    {
      name: theme ?? 'auto',
      children:
        theme === 'light' ? (
          'Light'
        ) : theme === 'dark' ? (
          'Dark'
        ) : (
          <>
            <span className="hidden dark:inline">Dark</span>
            <span className="inline dark:hidden">Light</span> (auto)
          </>
        ),
      icon: ({ className, ...props }) => (
        <>
          <MoonIcon
            className={clsx(className, 'hidden dark:block')}
            {...props}
          />
          <SunIcon
            className={clsx(className, 'block dark:hidden')}
            {...props}
          />
        </>
      ),
      onClick: toggleTheme,
    },
    loggedIn && {
      name: 'Sign out',
      icon: LogoutIcon,
      onClick: async () => {
        await withTracking(signOut, 'sign out')()
      },
    },
    !loggedIn && {
      name: 'Sign in',
      icon: LoginIcon,
      onClick: () => goToSignIn(),
    }
  )
