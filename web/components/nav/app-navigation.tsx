import { useState, type ReactNode } from 'react'

import { UnseenNotificationsProvider } from 'web/components/notifications-icon'
import { useIsIframe } from 'web/hooks/use-is-iframe'
import { useShowInvites } from 'web/hooks/use-show-invites'
import { useUser } from 'web/hooks/use-user'
import { MoreMenu } from './more-menu'
import { PrimaryNavigation } from './primary-navigation'
import styles from './app-navigation.module.css'

export function AppNavigation({ children }: { children: ReactNode }) {
  const user = useUser()
  const showInvites = useShowInvites(true)
  const isIframe = useIsIframe()
  const [open, setOpen] = useState(false)

  return (
    <UnseenNotificationsProvider>
      <div className={styles.frame}>
        <PrimaryNavigation
          layout="sidebar"
          className={styles.desktopSidebar}
          open={open}
          setOpen={setOpen}
        />
        <div className={styles.content}>{children}</div>
        {!isIframe && (
          <PrimaryNavigation
            layout="bottom"
            className={styles.bottomBar}
            open={open}
            setOpen={setOpen}
          />
        )}
        {user && open && (
          <MoreMenu user={user} showInvites={showInvites} onClose={() => setOpen(false)} />
        )}
      </div>
    </UnseenNotificationsProvider>
  )
}
