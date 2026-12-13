import { SEO } from 'web/components/SEO'
import { Button } from 'web/components/buttons/button'
import { DailyStats } from 'web/components/home/daily-stats'
import { Page } from 'web/components/layout/page'
import { DowntimeBanner } from 'web/components/nav/banner'
import { useRedirectIfSignedOut } from 'web/hooks/use-redirect-if-signed-out'
import {
  usePrivateUser,
  usePrivateUserLoadFailed,
  useUser,
} from 'web/hooks/use-user'
import { homePageProps, type HomePageProps } from 'web/lib/api/server-api'
import { BrowsePageContent } from '../browse'

export const getServerSideProps = homePageProps

export default function Home({ auth }: HomePageProps) {
  const user = useUser()
  const privateUser = usePrivateUser()
  const profileLoadFailed = usePrivateUserLoadFailed()
  useRedirectIfSignedOut(auth === null)

  if (auth === null || user === null)
    return (
      <main id="main-content" className="mx-auto max-w-lg p-6">
        <p role="status">Redirecting to sign in…</p>
      </main>
    )

  return (
    <Page trackPageView={'home'} className="min-w-0 lg:px-4">
      <SEO title={`Home`} description={`Browse all questions`} url={`/home`} />
      <DowntimeBanner />
      <DailyStats
        className="w-full px-3 pb-1 pt-2 lg:px-0"
        user={user}
        showBalance
      />
      {user && privateUser ? (
        <BrowsePageContent />
      ) : profileLoadFailed ? (
        <div className="flex items-center gap-3 p-3">
          <p role="status">Could not load your questions.</p>
          <Button color="gray-outline" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </div>
      ) : (
        <p role="status" className="text-ink-500 p-3">
          Loading questions…
        </p>
      )}
    </Page>
  )
}
