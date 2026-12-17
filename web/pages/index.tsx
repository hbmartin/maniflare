import { MarketsPage } from 'web/components/markets/markets-page'
import { useUser } from 'web/hooks/use-user'
import { homePageProps, type HomePageProps } from 'web/lib/api/server-api'

export const getServerSideProps = homePageProps

export default function Home({ auth, initialMarkets, rowDetails, needsYou }: HomePageProps) {
  const user = useUser()
  if (auth === null || user === null)
    return (
      <main id="main-content" className="mx-auto max-w-lg p-6">
        <p role="status">Redirecting to sign in…</p>
      </main>
    )

  return <MarketsPage initialMarkets={initialMarkets} rowDetails={rowDetails} needsYou={needsYou} />
}
