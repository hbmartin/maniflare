import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

import { WEB_ANALYTICS_BEACON, WebAnalyticsBeacon } from './web-analytics-beacon'

// next/script renders nothing on the server; a plain script shows its props.
vi.mock('next/script', () => ({
  default: (props: Record<string, string>) => <script {...props} />,
}))

const TOKEN = '0123456789abcdef0123456789abcdef'

describe('WebAnalyticsBeacon', () => {
  it('loads the beacon with the token, following client-side navigations', () => {
    const html = renderToStaticMarkup(<WebAnalyticsBeacon token={TOKEN} pathname="/home" />)
    expect(html).toContain(`src="${WEB_ANALYTICS_BEACON}"`)
    expect(html).toContain(
      `data-cf-beacon="${JSON.stringify({ token: TOKEN, spa: true }).replaceAll('"', '&quot;')}"`
    )
  })

  it('stays off the sign-in pages, and without a token', () => {
    for (const pathname of ['/sign-in', '/onboarding', '/sign-in/']) {
      expect(renderToStaticMarkup(<WebAnalyticsBeacon token={TOKEN} pathname={pathname} />)).toBe(
        ''
      )
    }
    expect(renderToStaticMarkup(<WebAnalyticsBeacon token={undefined} pathname="/home" />)).toBe('')
  })
})
