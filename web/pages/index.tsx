import { MarketsPage } from 'web/components/markets/markets-page'
import { useUser } from 'web/hooks/use-user'
import { homePageProps, type HomePageProps } from 'web/lib/api/server-api'
import type { HomeChoices } from 'web/lib/home-cookies'

export const getServerSideProps = homePageProps

export default function Home(props: HomePageProps) {
  const { auth, initialMarkets, rowDetails, needsYou, summary, latest } = props
  const user = useUser()
  if (auth === null || user === null)
    return (
      <main id="main-content" className="mx-auto max-w-lg p-6">
        <p role="status">Redirecting to sign in…</p>
      </main>
    )

  // The summary is the Member the page rendered for.
  const theirs = !!auth && auth.id === user?.id
  return (
    <MarketsPage
      cardPilot={theirs ? props.cardPilot : undefined}
      initialMarkets={initialMarkets}
      rowDetails={rowDetails}
      needsYou={needsYou}
      summary={theirs ? summary : undefined}
      latest={theirs ? latest : undefined}
      choices={theirs ? homeChoices(props) : undefined}
    />
  )
}

const homeChoices = ({ getStartedDismissed, getStartedFolded, needsYouOpen }: HomeChoices) => ({
  getStartedDismissed,
  getStartedFolded,
  needsYouOpen,
})
