import { SEO } from 'web/components/SEO'
import { DailyStats } from 'web/components/home/daily-stats'
import { Page } from 'web/components/layout/page'
import { DowntimeBanner } from 'web/components/nav/banner'
import { useRedirectIfSignedOut } from 'web/hooks/use-redirect-if-signed-out'
import { useUser } from 'web/hooks/use-user'
import { BrowsePageContent } from '../browse'

export default function Home() {
  const user = useUser()
  useRedirectIfSignedOut()

  return (
    <Page trackPageView={'home'} className="min-w-0 lg:px-4">
      <SEO title={`Home`} description={`Browse all questions`} url={`/home`} />
      <DowntimeBanner />
      <DailyStats
        className="w-full px-3 pb-1 pt-2 lg:px-0"
        user={user}
        showBalance
      />
      <BrowsePageContent />
    </Page>
  )
}
