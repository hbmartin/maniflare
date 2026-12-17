import type { AppContext, AppProps } from 'next/app'
import App from 'next/app'
import dynamic from 'next/dynamic'
import { Source_Sans_3 } from 'next/font/google'
import Head from 'next/head'
import { NuqsAdapter } from 'nuqs/adapters/next/pages'
import { useMemo } from 'react'

import { isAuthPage, isWelcomePage } from 'common/auth/auth-pages'
import { ENV_CONFIG } from 'common/envs/constants'
import { setInstanceTimezoneSource } from 'common/instance-timezone'
import type { User } from 'common/user'
import { PageAnalytics } from 'web/components/analytics/page-analytics'
import { AppErrorBoundary } from 'web/components/app-error-boundary'
import { AuthProvider } from 'web/components/auth-context'
import { GridCardsRenderer } from 'web/components/editor/grid-cards-renderer'
import { AppNavigation } from 'web/components/nav/app-navigation'
import { LoadingIndicator } from 'web/components/widgets/loading-indicator'
import { PlayMoneyNoteSeenContext, playMoneyNoteSeen } from 'web/components/widgets/play-money-note'
import { useHasLoaded } from 'web/hooks/use-has-loaded'
import { ThemeProvider } from 'web/hooks/use-theme'
import { DEFAULT_INSTANCE, InstanceContext, readInstance, type Instance } from 'web/lib/instance'
import { instanceAccentStyles } from 'web/lib/instance-accent'
import {
  DateContext,
  readTimezoneCookie,
  useTimezoneState,
  type SavedTimezone,
} from 'web/lib/member-timezone'
import '../styles/globals.css'
// See https://nextjs.org/docs/basic-features/font-optimization#google-fonts
// and if you add a font, you must add it to tailwind config as well for it to work.

const GridCards = dynamic(() => import('web/components/editor/grid-cards'), {
  loading: () => <LoadingIndicator />,
})

const mainFont = Source_Sans_3({
  weight: 'variable',
  variable: '--font-main',
  subsets: ['latin'],
})

// specially treated props that may be present in the server/static props
type ManifoldPageProps = { auth?: User | null }

type DateProps = { timezone?: SavedTimezone; renderedAt: number }
// The Members who have seen the note that Ṁ is play money, from the cookie.
type ShellProps = { playMoneySeen?: string[] }
const NO_IDS: string[] = []

function MyApp({
  Component,
  pageProps,
  router,
  instance,
  timezone,
  renderedAt,
  playMoneySeen,
}: AppProps<ManifoldPageProps> & { instance: Instance } & DateProps & ShellProps) {
  // Before any page renders a date: the same for every request, so setting
  // it again is harmless.
  setInstanceTimezoneSource(() => instance.timezone)
  const { timeZone, chosen, chooseTimezone } = useTimezoneState(timezone, instance.timezone)
  const dates = useMemo(
    () => ({ timeZone, chosen, renderedAt, chooseTimezone }),
    [timeZone, chosen, renderedAt, chooseTimezone]
  )
  useHasLoaded()

  const page = <Component {...pageProps} />
  const title = instance.name
  const description =
    instance.description ?? `${instance.name}, a prediction market for its members.`

  return (
    <InstanceContext.Provider value={instance}>
      <DateContext.Provider value={dates}>
        <Head>
          <title>{title}</title>
          <link rel="icon" href={instance.faviconUrl ?? ENV_CONFIG.faviconPath} />

          <meta property="og:title" content={title} key="title" />
          <meta name="description" content={description} key="description1" />
          <meta property="og:description" content={description} key="description2" />
          <meta property="og:site_name" content={instance.name} />
          {/* Members only: nothing here is for search engines. */}
          <meta name="robots" content="noindex, nofollow" />
          <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
          {/* set safari overscroll/address bar to canvas-0. TODO: change based on site theme preference */}
          <meta name="theme-color" content="#101e32" media="(prefers-color-scheme: dark)" />
          <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />
          <style key="font-main">
            {`html {
          --font-main: ${mainFont.style.fontFamily};
        }`}
          </style>
          {instance.accentColor && (
            <style key="instance-accent">{instanceAccentStyles(instance.accentColor)}</style>
          )}
        </Head>
        <ThemeProvider>
          <a
            href="#main-content"
            className="focus:bg-primary-500 focus:text-white sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-9999 focus:rounded-sm focus:px-4 focus:py-2"
          >
            Skip to main content
          </a>
          <AppErrorBoundary resetKey={router.asPath}>
            <PlayMoneyNoteSeenContext.Provider value={playMoneySeen ?? NO_IDS}>
              <GridCardsRenderer.Provider value={GridCards}>
                {router.pathname === '/sign-in' ? (
                  page
                ) : (
                  <AuthProvider serverUser={pageProps.auth}>
                    <NuqsAdapter>
                      {isAuthPage(router.pathname) || isWelcomePage(router.pathname) ? (
                        page
                      ) : (
                        <AppNavigation>{page}</AppNavigation>
                      )}
                    </NuqsAdapter>
                  </AuthProvider>
                )}
              </GridCardsRenderer.Provider>
            </PlayMoneyNoteSeenContext.Provider>
          </AppErrorBoundary>
        </ThemeProvider>

        <PageAnalytics
          pathname={router.pathname}
          asPath={router.asPath}
          webAnalyticsToken={instance.webAnalyticsToken}
          umamiWebsiteId={instance.umamiWebsiteId}
        />
      </DateContext.Provider>
    </InstanceContext.Provider>
  )
}

// The branding is read from the Worker's vars on the server; later
// navigations in the browser keep the one the page was rendered with.
// The Member's timezone comes from their cookie (web/lib/member-timezone), and
// dates count from when the page was rendered: the browser hydrates from both.
let browserInstance: Instance | undefined
MyApp.getInitialProps = async (context: AppContext) => {
  const props = await App.getInitialProps(context)
  if (typeof window === 'undefined') {
    const cookies = context.ctx.req?.headers.cookie
    const timezone = readTimezoneCookie(cookies)
    return {
      ...props,
      instance: readInstance(),
      renderedAt: Date.now(),
      playMoneySeen: playMoneyNoteSeen.ids(cookies),
      ...(timezone && { timezone }),
    }
  }
  browserInstance ??=
    (window as { __NEXT_DATA__?: { props?: { instance?: Instance } } }).__NEXT_DATA__?.props
      ?.instance ?? DEFAULT_INSTANCE
  return {
    ...props,
    instance: browserInstance,
    renderedAt: Date.now(),
    playMoneySeen: playMoneyNoteSeen.ids(document.cookie),
  }
}

export default MyApp
