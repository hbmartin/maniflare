import type { ReactNode } from 'react'

import { UnseenNotificationsProvider } from 'web/components/notifications-icon'
import { useIsIframe } from 'web/hooks/use-is-iframe'
import { ShowInvitesProvider, useShowInvites } from 'web/hooks/use-show-invites'
import { PrimaryNavigation } from './primary-navigation'
import styles from './app-navigation.module.css'

export function AppNavigation({ children }: { children: ReactNode }) {
  const showInvites = useShowInvites(true)
  const isIframe = useIsIframe()

  return (
    <UnseenNotificationsProvider>
      <ShowInvitesProvider value={showInvites}>
        <div className={styles.frame}>
          <PrimaryNavigation layout="sidebar" className={styles.desktopSidebar} />
          <div className={styles.content}>{children}</div>
          {!isIframe && <PrimaryNavigation layout="bottom" className={styles.bottomBar} />}
        </div>
      </ShowInvitesProvider>
    </UnseenNotificationsProvider>
  )
}
