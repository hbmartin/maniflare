import dynamic from 'next/dynamic'

import type { User } from 'common/user'
import { useUser } from 'web/hooks/use-user'
import { AvatarTrigger, avatarTriggerClass, type AvatarMenuLayout } from './avatar-trigger'

// The menu (Headless UI's Menu and its positioning) loads after the page, off
// the code every page shares. Until it has, the trigger shows as it will.
const SidebarMenu = dynamic(() => import('./avatar-menu-panel').then((m) => m.AvatarMenuPanel), {
  ssr: false,
  loading: () => <PendingTrigger layout="sidebar" />,
})
const HeaderMenu = dynamic(() => import('./avatar-menu-panel').then((m) => m.AvatarMenuPanel), {
  ssr: false,
  loading: () => <PendingTrigger layout="header" />,
})

/** The signed-in Member's menu: their pages, Settings and Theme, Sign out. */
export function AvatarMenu(props: { user: User; layout: AvatarMenuLayout; className?: string }) {
  const { user, layout, className } = props
  const Menu = layout === 'sidebar' ? SidebarMenu : HeaderMenu
  return (
    <div className={className}>
      <Menu user={user} layout={layout} />
    </div>
  )
}

function PendingTrigger(props: { layout: AvatarMenuLayout }) {
  const user = useUser()
  if (!user) return null
  return (
    <span className={avatarTriggerClass(props.layout)}>
      <AvatarTrigger user={user} layout={props.layout} />
    </span>
  )
}
