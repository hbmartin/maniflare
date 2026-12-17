import type { ReactNode } from 'react'

import { formatMoney, formatMoneyChange, formatPercent, formatShares } from 'common/util/format'
import { LearnLink, LearnLinks, LearnSection, LearnSubsection } from './learn-section'
import { MARY, MARY_STEPS, maryFigures, type MaryStep } from './mary-example'

/** Balance, Net worth, Betting profit and Total gain, with Mary's example. */
export function ManaSection() {
  return (
    <LearnSection id="mana">
      <p>
        Mana (Ṁ) is the club’s play money. It can’t be bought or redeemed. You start with what your
        invitation gave you, and gain more from good bets, quests and bonuses, or when another
        member sends you some.
      </p>
      <dl className="flex flex-col gap-3">
        <Term name="Balance">The mana you can bet or send right now.</Term>
        <Term name="Net worth">
          Your balance, plus what your open positions are worth at today’s chances, minus any loans.
        </Term>
        <Term name="Betting profit">
          What you’ve won or lost on bets: your net worth minus all the mana you received any other
          way.
        </Term>
        <Term name="Total gain">
          How much your net worth has grown since you joined, from any source: your net worth minus
          the mana you started with.
        </Term>
      </dl>
      <MaryExample />
      <LearnLinks>
        <LearnLink href="/me/bets">See yours on My bets</LearnLink>
      </LearnLinks>
    </LearnSection>
  )
}

function Term(props: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-ink-1000 font-semibold">{props.name}</dt>
      <dd>{props.children}</dd>
    </div>
  )
}

function MaryExample() {
  const end = maryFigures(MARY_STEPS[MARY_STEPS.length - 1])
  return (
    <LearnSubsection title="An example">
      <ol className="flex flex-col gap-3">
        {MARY_STEPS.map((step) => (
          <li key={step.key} className="border-ink-200 rounded-xl border p-3">
            <p>{stepText(step)}</p>
            <Figures step={step} />
          </li>
        ))}
      </ol>
      <p>
        Mary won {formatMoneyChange(end.bettingProfit)} on her bet: that’s her betting profit. Her
        total gain, {formatMoneyChange(end.totalGain)}, also counts her friend’s{' '}
        {formatMoney(MARY.transfer)}.
      </p>
    </LearnSubsection>
  )
}

function stepText(step: MaryStep) {
  switch (step.key) {
    case 'join':
      return `Mary joins with ${formatMoney(MARY.start)} from her invitation.`
    case 'bet':
      return `She bets ${formatMoney(MARY.bet)} on Yes at ${formatPercent(MARY.buyChance)}. Her bet buys ${formatShares(MARY.shares)} shares and moves the chance to ${formatPercent(MARY.chanceAfterBet)}, so they’re worth ${formatMoney(step.positionValue)} at the new chance. Selling them would move it back down, so they’d fetch about what she paid.`
    case 'rise':
      return `Others bet Yes too, and the chance rises to ${formatPercent(MARY.laterChance)}. Her shares are now worth ${formatMoney(step.positionValue)}.`
    case 'transfer':
      return `A friend sends her ${formatMoney(MARY.transfer)}. Her total gain counts it; her betting profit doesn’t.`
    case 'resolve':
      return `The market resolves Yes. Her ${formatShares(MARY.shares)} shares pay ${formatMoney(MARY.shares)}, into her balance.`
  }
}

function Figures(props: { step: MaryStep }) {
  const { balance, netWorth, bettingProfit, totalGain } = maryFigures(props.step)
  return (
    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
      <Figure name="Balance" value={formatMoney(balance)} />
      <Figure name="Net worth" value={formatMoney(netWorth)} />
      <Figure name="Betting profit" value={formatMoneyChange(bettingProfit)} />
      <Figure name="Total gain" value={formatMoneyChange(totalGain)} />
    </dl>
  )
}

function Figure(props: { name: string; value: string }) {
  return (
    <div>
      <dt className="text-ink-600 text-sm">{props.name}</dt>
      <dd className="text-ink-1000 font-semibold tabular-nums">{props.value}</dd>
    </div>
  )
}
