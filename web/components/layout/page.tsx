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
import styles from './page.module.css'

/**
 * How wide a page's column is (decision Q28): `normal`, about 720 px, for
 * pages that are read; `wide`, about 960 px, for the market page, the Club
 * and My bets. Both start at the same left edge, beside the sidebar.
 */
type PageWidth = 'normal' | 'wide'

/**
 * Every page's shell: the phone header, the page's one `<main>`, and the
 * footer after it. The document itself scrolls, on phones too (decision
 * Q40), and the header and the bottom navigation stay in view. Something
 * that sticks to the top of the page sticks at `top-(--sticky-top)`, under
 * the phone header.
 */
export function Page(props: {
  trackPageView: string | false
  trackPageProps?: Record<string, any>
  width?: PageWidth
  className?: string
  children?: ReactNode
  hideFooter?: boolean
}) {
  const { trackPageView, trackPageProps, width = 'normal', children, className } = props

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

  // Phones reach the avatar menu from the header, on every page; a
  // signed-out visitor's pages bring their own.
  const header = user !== null
  return (
    <>
      <ConfettiOnDemand />
      <div
        data-page-sidebar
        data-page-bottom-navigation
        data-page-width={width}
        data-phone-header={header || undefined}
        className={clsx(
          styles.page,
          'text-ink-1000 flex min-h-dvh w-full min-w-0 flex-col',
          // Room for the bottom navigation, so it never covers the end of the page.
          'pb-(--bottom-nav-height) lg:pb-0',
          width === 'wide' ? 'max-w-240' : 'max-w-180',
          'mx-auto lg:mx-0'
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
        {header && <MobileClubHeader />}
        <main id="main-content" className={clsx('flex min-w-0 flex-1 flex-col', className)}>
          {user && <BanBanner bans={bans} />}
          {children}
        </main>
        {!props.hideFooter && <Footer />}
      </div>
    </>
  )
}
