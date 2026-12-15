import Script from 'next/script'

import { isAuthPage } from 'common/auth/auth-pages'

export const WEB_ANALYTICS_BEACON = 'https://static.cloudflareinsights.com/beacon.min.js'

/**
 * Cloudflare Web Analytics: pageviews and Core Web Vitals, and each
 * client-side navigation. Not on the sign-in pages: a sign-in link's
 * credentials are in the address's fragment there, and the beacon watches
 * navigations. Signing out reloads the page, so a beacon loaded earlier is
 * gone by the time sign-in shows.
 */
export function WebAnalyticsBeacon(props: { token: string | undefined; pathname: string }) {
  const { token, pathname } = props
  if (!token || isAuthPage(pathname)) return null
  return (
    <Script
      id="cf-web-analytics"
      src={WEB_ANALYTICS_BEACON}
      data-cf-beacon={JSON.stringify({ token, spa: true })}
    />
  )
}
