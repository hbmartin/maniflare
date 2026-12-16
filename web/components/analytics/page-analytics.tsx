import Script from 'next/script'
import { useState } from 'react'

import { isUntrackedPage } from 'common/auth/auth-pages'

export const WEB_ANALYTICS_BEACON = 'https://static.cloudflareinsights.com/beacon.min.js'
export const UMAMI_SCRIPT = 'https://analytics.umami.is/script.js'

/**
 * The pageview trackers: Cloudflare Web Analytics (pageviews and Core Web
 * Vitals) and Umami, each when the Operator sets it up. Both follow
 * client-side navigations, and once loaded they stay for the life of the
 * document.
 *
 * Neither may see a page with a credential in its address: sign-in, whose
 * link carries its code in the fragment, and a Mana Link, whose slug redeems
 * it (isUntrackedPage). Such a page always renders as its own document
 * (withServerApi answers a client-side navigation to it with a full page
 * load), and a document that opened on one never loads a tracker: its
 * history holds that address. Request-path headers limit its referrers
 * to the site's origin, including on error pages.
 */
export function PageAnalytics(props: {
  pathname: string
  asPath: string
  webAnalyticsToken: string | undefined
  umamiWebsiteId: string | undefined
}) {
  const { pathname, asPath, webAnalyticsToken, umamiWebsiteId } = props
  // Decided once, by the page the document opened on.
  const [trackedDocument] = useState(() => !isUntrackedPage(asPath))

  // The 404 page stands in for any address the Worker found nothing at, a
  // Mana Link's included, so it never loads a tracker.
  if (pathname === '/404' || isUntrackedPage(pathname) || !trackedDocument) return null
  return (
    <>
      {webAnalyticsToken && (
        <Script
          id="cf-web-analytics"
          src={WEB_ANALYTICS_BEACON}
          data-cf-beacon={JSON.stringify({ token: webAnalyticsToken, spa: true })}
        />
      )}
      {umamiWebsiteId && (
        <Script
          id="umami"
          src={UMAMI_SCRIPT}
          data-website-id={umamiWebsiteId}
          // Fragments are left out, whatever page they turn up on.
          data-exclude-hash="true"
        />
      )}
    </>
  )
}
