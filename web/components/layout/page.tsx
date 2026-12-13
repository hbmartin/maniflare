import clsx from 'clsx'
import { ReactNode, useEffect, useState } from 'react'
import { Toaster } from 'react-hot-toast'

import type { UserBan } from 'common/user'
import { useIsMobile } from 'web/hooks/use-is-mobile'
import { useShowInvites } from 'web/hooks/use-show-invites'
import { useTracking } from 'web/hooks/use-tracking'
import { useUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import { ConfettiOnDemand } from '../confetti-on-demand'
import { Footer } from '../footer'
import { BanBanner } from '../moderation/ban-banner'
import { BottomNavBar } from '../nav/bottom-nav-bar'
import { MobileMoreMenu } from '../nav/mobile-more-menu'
import Sidebar from '../nav/sidebar'
import { UnseenNotificationsProvider } from '../notifications-icon'
import { Col } from './col'

export function Page(props: {
  trackPageView: string | false
  trackPageProps?: Record<string, any>
  className?: string
  children?: ReactNode
  renderContent?: (mobileMenu: ReactNode) => ReactNode
  hideSidebar?: boolean
  hideBottomBar?: boolean
  hideFooter?: boolean
  banner?: ReactNode
  // Desktop only: a column in the right margin, beside the content, that
  // stays in view while the page scrolls.
  rightSidebar?: ReactNode
  // Skip the Google One Tap sign-in prompt on this page (e.g. a landing page
  // where it would cover the content on a first visit).
}) {
  const {
    trackPageView,
    trackPageProps,
    children,
    renderContent,
    className,
    hideSidebar,
    hideBottomBar,
    banner,
    rightSidebar,
  } = props

  useTracking(trackPageView ? `view ${trackPageView}` : undefined, trackPageProps)
  const isMobile = useIsMobile()
  const user = useUser()
  const showInvites = useShowInvites(!hideSidebar || !hideBottomBar)
  const [bans, setBans] = useState<UserBan[]>([])

  useEffect(() => {
    if (user) {
      api('get-user-bans', { userId: user.id })
        .then((res) => {
          setBans(res.bans as UserBan[])
        })
        .catch(() => {
          // Ignore errors fetching bans
        })
    }
  }, [user?.id])

  const [isIOS, setIsIOS] = useState(false)
  useEffect(() => {
    // Only use scroll container on iOS
    const iosCheck = /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as any).MSStream
    setIsIOS(iosCheck)
  }, [])

  return (
    <UnseenNotificationsProvider>
      <ConfettiOnDemand />
      <Col
        className={clsx(
          !hideBottomBar && 'pb-[58px] lg:pb-0', // bottom bar padding
          'text-ink-1000 mx-auto min-h-screen w-full max-w-[1440px] lg:grid lg:grid-cols-12',
          isMobile && isIOS && 'page-scroll-container' // Add scrollable container only on iOS
        )}
      >
        <Toaster
          position={isMobile ? 'bottom-center' : 'top-center'}
          containerClassName="!bottom-[70px]"
          toastOptions={{
            ariaProps: {
              role: 'status',
              'aria-live': 'polite',
            },
          }}
        />
        {hideSidebar ? (
          <div className="lg:col-span-2 lg:flex" />
        ) : (
          <Sidebar
            className="sticky top-0 hidden self-start px-2 lg:col-span-2 lg:flex"
            showInvites={showInvites}
          />
        )}
        <main
          id="main-content"
          className={clsx('l:px-2 col-span-7 flex flex-1 flex-col', className)}
        >
          {banner}
          {user && <BanBanner bans={bans} />}
          {renderContent
            ? renderContent(user && !hideBottomBar && <MobileMoreMenu showInvites={showInvites} />)
            : children}
          {!props.hideFooter && <Footer />}
        </main>
        {rightSidebar && (
          <aside className="sticky top-0 hidden max-h-screen self-start overflow-y-auto px-4 lg:col-span-3 lg:block">
            {rightSidebar}
          </aside>
        )}
      </Col>
      {!hideBottomBar && <BottomNavBar />}
    </UnseenNotificationsProvider>
  )
}
