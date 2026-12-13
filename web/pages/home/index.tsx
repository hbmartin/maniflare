import { SEO } from 'web/components/SEO'
import { DailyStats } from 'web/components/home/daily-stats'
import { HomeQuestions } from 'web/components/home/home-questions'
import { Page } from 'web/components/layout/page'
import { DowntimeBanner } from 'web/components/nav/banner'
import { useUser } from 'web/hooks/use-user'
import { homePageProps, type HomePageProps } from 'web/lib/api/server-api'
import { BrowsePageContent } from '../browse'

export const getServerSideProps = homePageProps

export default function Home({ auth }: HomePageProps) {
  const user = useUser()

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
      <HomeQuestions>
        <BrowsePageContent />
      </HomeQuestions>
    </Page>
  )
}
