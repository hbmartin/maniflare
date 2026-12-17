import type { ClubLeaderboard } from 'common/club-leaderboard'
import { ClubLeaderboardView } from 'web/components/club/club-leaderboard'
import { ClubPage } from 'web/components/club/club-page'
import { withServerApi } from 'web/lib/api/server-api'

export const getServerSideProps = withServerApi(async (_ctx, api) => {
  const initial = await api('club-leaderboard', { kind: 'profit', period: 'all-time' })
  return { props: { initial } }
})

export default function ClubLeaderboardPage(props: { initial: ClubLeaderboard }) {
  return (
    <ClubPage tab="leaderboard" description="Every member, ranked by betting profit or total gain.">
      <ClubLeaderboardView initial={props.initial} />
    </ClubPage>
  )
}
