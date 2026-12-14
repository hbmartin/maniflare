import { usePathname } from 'next/navigation'
import { createContext, useContext, type ReactNode } from 'react'

import { isAuthPage } from 'common/auth/auth-pages'
import { UnseenNotificationsProvider } from 'web/components/notifications-icon'
import { useShowInvites } from 'web/hooks/use-show-invites'
import { BottomNavBar } from './bottom-nav-bar'
import Sidebar from './sidebar'
import styles from './app-navigation.module.css'

const ShowInvitesContext = createContext(false)

export function AppNavigation({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const showInvites = useShowInvites(!isAuthPage(pathname ?? ''))

  return (
    <UnseenNotificationsProvider>
      <ShowInvitesContext.Provider value={showInvites}>
        <div className={styles.frame}>
          <div className={styles.desktopSidebar}>
            <Sidebar className="px-2" showInvites={showInvites} />
          </div>
          <div className={styles.content}>{children}</div>
          <BottomNavBar className={styles.bottomBar} />
        </div>
      </ShowInvitesContext.Provider>
    </UnseenNotificationsProvider>
  )
}

export function useNavigationInvites() {
  return useContext(ShowInvitesContext)
}
