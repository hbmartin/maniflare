import { SEO } from 'web/components/SEO'
import { AdvancedSection } from 'web/components/how-it-works/advanced-section'
import { BettingSection } from 'web/components/how-it-works/betting-section'
import { ChanceSection } from 'web/components/how-it-works/chance-section'
import { ClosingSection } from 'web/components/how-it-works/closing-section'
import { Contents } from 'web/components/how-it-works/contents'
import { ManaSection } from 'web/components/how-it-works/mana-section'
import { MarketsSection } from 'web/components/how-it-works/markets-section'
import { RewardsSection } from 'web/components/how-it-works/rewards-section'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { useInstance } from 'web/lib/instance'

// How the Club works, section by section (decision Q30). Mostly text, all of
// it rendered with the page; only the Bet simulator in Betting is interactive.
// Each section has an anchor (/how-it-works#chance) other pages link to.
export default function HowItWorksPage() {
  const { name } = useInstance()
  return (
    <Page trackPageView="how it works">
      <SEO
        title="How it works"
        description="How markets, chances and mana work, with a bet simulator to practice on."
        url="/how-it-works"
      />
      <div className="px-4 pb-10 lg:px-8">
        <PageHeader title="How it works" />
        <p className="text-ink-800">
          {name} is a prediction market for its members. You bet play money, called mana, on what
          will happen, and each market’s chance shows what the club expects.
        </p>
        <Contents />
        <div className="mt-4">
          <MarketsSection />
          <ChanceSection />
          <BettingSection />
          <ClosingSection />
          <ManaSection />
          <RewardsSection />
          <AdvancedSection />
        </div>
      </div>
    </Page>
  )
}
