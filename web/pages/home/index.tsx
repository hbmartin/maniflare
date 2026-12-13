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
    <Page
      trackPageView="home"
      className="min-w-0 lg:px-4"
      renderContent={(mobileMenu) => (
        <>
          <SEO title="Home" description="Browse all questions" url="/home" />
          <DowntimeBanner />
          <div className="flex items-start gap-1 pr-2 lg:pr-0">
            <DailyStats className="min-w-0 flex-1 px-3 pb-1 pt-2 lg:px-0" user={user} showBalance />
            <div className="mt-2 lg:hidden">{mobileMenu}</div>
          </div>
          <HomeQuestions>
            <BrowsePageContent />
          </HomeQuestions>
        </>
      )}
    />
  )
}
