import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

import { PageAnalytics, UMAMI_SCRIPT, WEB_ANALYTICS_BEACON } from './page-analytics'

// next/script renders nothing on the server; a plain element shows its props.
vi.mock('next/script', () => ({
  default: (props: Record<string, string>) => <script {...props} />,
}))

const TOKEN = '0123456789abcdef0123456789abcdef'
const UMAMI = 'umami-site'

const render = (pathname: string, asPath = pathname, token: string | null = TOKEN) =>
  renderToStaticMarkup(
    <PageAnalytics
      pathname={pathname}
      asPath={asPath}
      webAnalyticsToken={token ?? undefined}
      umamiWebsiteId={UMAMI}
    />
  )

describe('PageAnalytics', () => {
  it('loads both trackers, following client-side navigations', () => {
    const html = render('/home')
    expect(html).toContain(`src="${WEB_ANALYTICS_BEACON}"`)
    expect(html).toContain(
      `data-cf-beacon="${JSON.stringify({ token: TOKEN, spa: true }).replaceAll('"', '&quot;')}"`
    )
    expect(html).toContain(`src="${UMAMI_SCRIPT}"`)
    expect(html).toContain(`data-website-id="${UMAMI}"`)
  })

  it('stays off pages with a credential in their address, including error pages', () => {
    for (const [pathname, asPath] of [
      ['/sign-in', '/sign-in?next=%2Fhome'],
      ['/onboarding', '/onboarding'],
      ['/sign-in/', '/sign-in/'],
      ['/link/[slug]', '/link/secret-slug'],
      ['/welcome', '/welcome?next=%2Flink%2Fsecret-slug'],
      ['/404', '/link/secret-slug'],
      // The Worker renders the 404 page at /404 for whatever address it stands in for.
      ['/404', '/404'],
      ['/500', '/link/secret-slug'],
    ]) {
      expect(render(pathname, asPath)).toBe('')
    }
  })

  it('loads neither tracker in a document that opened on such a page', () => {
    // The document's first render decides, from the page it opened on.
    expect(render('/home', '/link/secret-slug')).toBe('')
  })

  it('loads only what the Operator set up', () => {
    const html = render('/home', '/home', null)
    expect(html).not.toContain(WEB_ANALYTICS_BEACON)
    expect(html).toContain(UMAMI_SCRIPT)
  })
})
