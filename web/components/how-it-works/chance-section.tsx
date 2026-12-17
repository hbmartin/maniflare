import { formatPercent } from 'common/util/format'
import { LearnLink, LearnLinks, LearnSection } from './learn-section'

/** What a chance means, and Calibration. */
export function ChanceSection() {
  const chance = formatPercent(0.7)
  return (
    <LearnSection id="chance">
      <p>
        A market’s chance is the club’s current estimate that something will happen. A chance of{' '}
        {chance} means it should happen about 7 times out of 10.
      </p>
      <p>
        Bets set the chance. If you think something is more likely than its chance says, bet Yes. If
        you think it’s less likely, bet No. Your bet moves the chance toward what you think, and you
        gain mana if you’re right.
      </p>
      <p>
        Calibration is how closely the chances match what happened. Of all the outcomes the club put
        at {chance}, about {chance} should have happened. If only half of them did, the club was too
        sure.
      </p>
      <LearnLinks>
        <LearnLink href="/club/calibration">Club calibration</LearnLink>
        <LearnLink href="/my-calibration">Your performance</LearnLink>
      </LearnLinks>
    </LearnSection>
  )
}
