import { ClubActivity } from 'web/components/club/club-activity'
import { ClubPage } from 'web/components/club/club-page'

export default function ClubActivityPage() {
  return (
    <ClubPage
      tab="activity"
      description="What the Club is doing: bets, comments, new markets and results."
    >
      <ClubActivity />
    </ClubPage>
  )
}
