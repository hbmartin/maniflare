import clsx from 'clsx'
import { ReactNode, useEffect, useState } from 'react'
import { Toaster } from 'react-hot-toast'

import type { UserBan } from 'common/user'
import { useIsMobile } from 'web/hooks/use-is-mobile'
import { useTracking } from 'web/hooks/use-tracking'
import { useUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import { ConfettiOnDemand } from '../confetti-on-demand'
import { Footer } from '../footer'
import { BanBanner } from '../moderation/ban-banner'
import { MobileClubHeader } from '../nav/mobile-club-header'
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
  const [bans, setBans] = useState<UserBan[]>([])

  useEffect(() => {
    if (!user) return
    let current = true
    api('get-user-bans', { userId: user.id })
      .then((res) => {
        if (current) setBans(res.bans as UserBan[])
      })
      .catch(() => {
        // Ignore errors fetching bans
      })
    return () => {
      current = false
    }
  }, [user?.id])

  const [isIOS, setIsIOS] = useState(false)
  useEffect(() => {
    // Only use scroll container on iOS
    const iosCheck = /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as any).MSStream
    setIsIOS(iosCheck)
  }, [])

  return (
    <>
      <ConfettiOnDemand />
      <Col
        data-page-sidebar={!hideSidebar || undefined}
        data-page-aside={!!rightSidebar || undefined}
        data-page-bottom-navigation={!hideBottomBar || undefined}
        className={clsx(
          !hideBottomBar && 'pb-(--bottom-nav-height) lg:pb-0', // bottom bar padding
          'text-ink-1000 mx-auto min-h-dvh w-full',
          rightSidebar
            ? 'max-w-[1176px] lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(260px,29%)]'
            : 'max-w-[840px]',
          isMobile && isIOS && 'page-scroll-container' // Add scrollable container only on iOS
        )}
      >
        <Toaster
          position={isMobile ? 'bottom-center' : 'top-center'}
          containerClassName="bottom-[calc(var(--bottom-nav-height)+8px)]! lg:bottom-4!"
          toastOptions={{
            ariaProps: {
              role: 'status',
              'aria-live': 'polite',
            },
          }}
        />
        {/* Phones reach the avatar menu here, on every page; a signed-out
            visitor's pages bring their own. */}
        {!hideSidebar && user !== null && <MobileClubHeader />}
        <main id="main-content" className={clsx('flex min-w-0 flex-1 flex-col', className)}>
          {banner}
          {user && <BanBanner bans={bans} />}
          {renderContent ? renderContent(null) : children}
        </main>
        {rightSidebar && (
          <aside className="sticky top-0 hidden max-h-dvh self-start overflow-y-auto px-4 lg:block">
            {rightSidebar}
          </aside>
        )}
        {!props.hideFooter && <Footer />}
      </Col>
    </>
  )
}
