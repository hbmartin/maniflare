import { CheckCircleIcon } from '@heroicons/react/24/outline'
import Link from 'next/link'
import { type ReactNode, useEffect, useRef, useState } from 'react'

import { contractPath } from 'common/contract'
import { formatChance, formatMoney } from 'common/util/format'
import { WELCOME_BET_AMOUNTS, type WelcomeMarket } from 'common/welcome'
import { Button } from 'web/components/buttons/button'
import { ChoicesToggleGroup } from 'web/components/widgets/choices-toggle-group'
import { api } from 'web/lib/api/api'
import { track } from 'web/lib/service/analytics'

type Outcome = 'YES' | 'NO'
type Placed = { amount: number; outcome: Outcome; probAfter: number }

const FIRST_AMOUNT = WELCOME_BET_AMOUNTS[0]
const AMOUNT_CHOICES = Object.fromEntries(
  WELCOME_BET_AMOUNTS.map((amount) => [formatMoney(amount), amount])
)

/**
 * The welcome page's first bet (decision Q29): YES or NO on the example
 * Market, Ṁ10 to begin with, placed as any bet is. Then it says what was
 * bet, in words, with the way on. `onBet` runs once the bet is placed.
 */
export function FirstBetCard(props: {
  market: WelcomeMarket
  balance: number
  onBet: () => void
  done: { label: string; onClick: () => void; loading: boolean }
}) {
  const { market, balance, onBet, done } = props
  const [amount, setAmount] = useState<number>(FIRST_AMOUNT)
  const [placing, setPlacing] = useState<Outcome>()
  const [error, setError] = useState<string>()
  const [placed, setPlaced] = useState<Placed>()

  const bet = async (outcome: Outcome) => {
    if (placing) return
    setPlacing(outcome)
    setError(undefined)
    try {
      const result = await api('bet', { contractId: market.id, amount, outcome })
      void track('bet', {
        location: 'welcome',
        contractId: market.id,
        slug: market.slug,
        amount,
        outcome,
      })
      setPlaced({ amount: result.amount, outcome, probAfter: result.probAfter })
      onBet()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Your bet didn’t go through. Try again.')
      setPlacing(undefined)
    }
  }

  if (placed) return <BetPlaced placed={placed} marketHref={contractPath(market)} done={done} />

  if (balance < FIRST_AMOUNT)
    return (
      <Card>
        <p>
          A first bet takes {formatMoney(FIRST_AMOUNT)} or more. When you have mana, you can bet on
          any market under Markets.
        </p>
        <DoneButton done={done} />
      </Card>
    )

  const chance = formatChance(market.prob)
  return (
    <Card>
      <p>Try a small bet on the same market: pick an amount, then YES or NO.</p>
      <div className="flex flex-col gap-1.5">
        <span aria-hidden className="text-ink-700 text-sm font-semibold">
          Amount
        </span>
        <ChoicesToggleGroup
          currentChoice={amount}
          choicesMap={AMOUNT_CHOICES}
          disabledOptions={WELCOME_BET_AMOUNTS.filter((a) => a > balance)}
          setChoice={(value) => setAmount(Number(value))}
          disabled={!!placing}
          ariaLabel="Amount"
          className="self-start"
        />
      </div>
      <div className="flex flex-wrap gap-3">
        <Button
          color="green"
          size="xl"
          className="min-w-32"
          loading={placing === 'YES'}
          disabled={!!placing}
          onClick={() => bet('YES')}
        >
          Bet YES
        </Button>
        <Button
          color="red"
          size="xl"
          className="min-w-32"
          loading={placing === 'NO'}
          disabled={!!placing}
          onClick={() => bet('NO')}
        >
          Bet NO
        </Button>
      </div>
      <p className="text-ink-600 text-sm">
        Bet YES if you think it’s more likely than {chance}, and NO if less. You can sell it later
        from the market’s page.
      </p>
      {error && (
        <p className="text-error text-sm" role="alert">
          {error}
        </p>
      )}
    </Card>
  )
}

function BetPlaced(props: {
  placed: Placed
  marketHref: string
  done: { label: string; onClick: () => void; loading: boolean }
}) {
  const { placed, marketHref, done } = props
  const heading = useRef<HTMLParagraphElement>(null)
  // The buttons that had focus are gone: the confirmation takes it.
  useEffect(() => heading.current?.focus(), [])
  return (
    <Card>
      <div className="flex items-start gap-2.5">
        <CheckCircleIcon aria-hidden className="text-primary-600 mt-0.5 h-6 w-6 shrink-0" />
        <p
          ref={heading}
          tabIndex={-1}
          className="text-ink-1000 text-lg font-semibold outline-hidden"
        >
          You bet {formatMoney(placed.amount)} on {placed.outcome}. The chance is now{' '}
          {formatChance(placed.probAfter)}.
        </p>
      </div>
      <p>
        It’s your first position: follow it in{' '}
        <Link href="/me/bets" prefetch={false} className="text-primary-700 hover:underline">
          My bets
        </Link>
        , or on{' '}
        <Link href={marketHref} prefetch={false} className="text-primary-700 hover:underline">
          the market’s page
        </Link>
        .
      </p>
      <DoneButton done={done} />
    </Card>
  )
}

function DoneButton(props: { done: { label: string; onClick: () => void; loading: boolean } }) {
  const { label, onClick, loading } = props.done
  return (
    <Button size="lg" className="self-start" loading={loading} onClick={onClick}>
      {label}
    </Button>
  )
}

function Card(props: { children: ReactNode }) {
  return (
    <div className="bg-canvas-0 border-ink-200 flex flex-col gap-4 rounded-2xl border p-4 sm:p-5">
      {props.children}
    </div>
  )
}
