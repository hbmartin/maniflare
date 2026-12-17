import {
  Menu,
  MenuButton,
  MenuHeading,
  MenuItem,
  MenuItems,
  MenuSection,
  MenuSeparator,
} from '@headlessui/react'
import { CheckIcon } from '@heroicons/react/20/solid'
import clsx from 'clsx'
import Link from 'next/link'
import type { ReactNode } from 'react'

import type { User } from 'common/user'
import { MOD_ACTION_TEXT_CLASS, ModActionBadge } from 'web/components/moderation/mod-action'
import { useNavigationShowsInvites } from 'web/hooks/use-show-invites'
import { useTheme } from 'web/hooks/use-theme'
import { signOut } from 'web/lib/auth/client'
import { track, withTracking } from 'web/lib/service/analytics'
import { playNavAnimation } from './nav-icons'
import { AvatarTrigger, avatarTriggerClass, type AvatarMenuLayout } from './avatar-trigger'

const themes = [
  ['auto', 'Auto'],
  ['light', 'Light'],
  ['dark', 'Dark'],
] as const

const itemClass =
  'data-focus:bg-ink-100 flex min-h-11 w-full items-center gap-2 px-4 text-left font-semibold'

export function AvatarMenuPanel(props: { user: User; layout: AvatarMenuLayout }) {
  const { user, layout } = props
  const showInvites = useNavigationShowsInvites()
  const { theme, setTheme } = useTheme()
  const profile = '/' + user.username

  return (
    <Menu>
      <MenuButton
        data-avatar-menu
        className={avatarTriggerClass(layout)}
        onClick={(event) => {
          playNavAnimation(event)
          void track(layout === 'sidebar' ? 'sidebar: avatar menu' : 'header: avatar menu')
        }}
      >
        <AvatarTrigger user={user} layout={layout} />
      </MenuButton>
      <MenuItems
        anchor={
          layout === 'sidebar'
            ? { to: 'top start', gap: 8, padding: 8 }
            : { to: 'bottom end', gap: 4, padding: 8 }
        }
        className="bg-canvas-0 ring-ink-1000/5 z-60 w-64 rounded-xl py-1.5 shadow-lg ring-1 focus:outline-hidden"
      >
        <div className="px-4 pb-2 pt-1">
          <div className="text-ink-1000 truncate font-semibold">{user.name}</div>
          <div className="text-ink-600 truncate text-sm">@{user.username}</div>
        </div>
        <Separator />
        <MenuLink href={profile}>Your profile</MenuLink>
        <MenuLink href={profile + '/performance'}>Performance</MenuLink>
        <MenuLink href="/send-mana">Send mana</MenuLink>
        {showInvites && <MenuLink href="/me/invitations">Invite</MenuLink>}
        <MenuLink href="/settings">Settings</MenuLink>
        <MenuSection className="px-4 pb-2 pt-1">
          <MenuHeading className="text-ink-600 pb-1 text-sm font-semibold">Theme</MenuHeading>
          <div className="bg-canvas-50 flex rounded-lg p-0.5">
            {themes.map(([value, label]) => (
              <MenuItem key={value}>
                <button
                  type="button"
                  aria-current={theme === value || undefined}
                  className={clsx(
                    'data-focus:ring-primary-500 flex min-h-11 flex-1 items-center justify-center gap-1 rounded-md text-sm font-semibold data-focus:ring-2',
                    theme === value ? 'bg-canvas-0 text-ink-1000 shadow-sm' : 'text-ink-700'
                  )}
                  onClick={() => setTheme(value)}
                >
                  {theme === value && <CheckIcon className="h-4 w-4" aria-hidden />}
                  {label}
                </button>
              </MenuItem>
            ))}
          </div>
        </MenuSection>
        <MenuLink href="/how-it-works">How it works</MenuLink>
        {user.role === 'admin' && (
          <MenuLink href="/admin" admin>
            Admin
          </MenuLink>
        )}
        <Separator />
        <MenuItem>
          <button
            type="button"
            className={clsx(itemClass, 'text-ink-900')}
            onClick={withTracking(signOut, 'sign out')}
          >
            Sign out
          </button>
        </MenuItem>
      </MenuItems>
    </Menu>
  )
}

function MenuLink(props: { href: string; admin?: boolean; children: ReactNode }) {
  const { href, admin, children } = props
  return (
    <MenuItem>
      <Link
        href={href}
        prefetch={false}
        className={clsx(itemClass, admin ? MOD_ACTION_TEXT_CLASS : 'text-ink-900')}
      >
        {admin && <ModActionBadge admin />}
        {children}
      </Link>
    </MenuItem>
  )
}

const Separator = () => <MenuSeparator className="bg-ink-200 my-1.5 h-px" />
