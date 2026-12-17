import { useRef, useState } from 'react'

import { formatMoneyPrecise, formatPercent } from 'common/util/format'
import { SEO } from 'web/components/SEO'
import { Button } from 'web/components/buttons/button'
import { ExplainerPanel } from 'web/components/explainer-panel'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { SectionHeading } from 'web/components/layout/section-heading'
import { InfoTip } from 'web/components/widgets/info-tip'
import { initialScenario, simulateBet } from 'web/lib/bet-simulator'

// How the Club works. The explainer and the bet simulator for now; the full
// page, section by section, comes with the welcome (review Q30).
export default function HowItWorksPage() {
  return (
    <Page trackPageView="how it works">
      <SEO
        title="How it works"
        description="How markets, chances and mana work, with a bet simulator to practice on."
        url="/how-it-works"
      />
      <div className="w-full max-w-2xl px-4 lg:px-8">
        <PageHeader title="How it works" />
        <ExplainerPanel className="mt-1 max-w-none" />
      </div>
      <BetSimulator />
    </Page>
  )
}

function BetSimulator() {
  const [fields, setFields] = useState(initialScenario)
  const [side, setSide] = useState<'YES' | 'NO'>('YES')
  const [status, setStatus] = useState('')
  const [editing, setEditing] = useState<keyof typeof fields>()
  const advanced = useRef<HTMLDetailsElement>(null)
  const result = simulateBet(fields, side)
  const issue = 'message' in result ? result : undefined

  function field(name: keyof typeof fields, label: string) {
    const error = issue?.field === name && editing !== name
    return (
      <div className="min-w-0">
        <label className="text-ink-800 mb-1 block font-semibold" htmlFor={name}>
          {label}
        </label>
        <input
          id={name}
          name={name}
          type="number"
          inputMode="decimal"
          min={0}
          max={name === 'weight' ? 1 : undefined}
          step="any"
          required
          value={fields[name]}
          aria-invalid={error}
          aria-describedby={error ? 'scenario-error' : undefined}
          className="border-ink-400 bg-canvas-0 text-ink-900 focus:border-primary-500 focus:ring-primary-500 min-h-12 w-full min-w-0 rounded-xl border px-3 text-base tabular-nums focus:ring-2 aria-invalid:border-red-600"
          onBlur={() => setEditing(undefined)}
          onChange={(event) => {
            setEditing(name)
            setFields({ ...fields, [name]: event.target.value })
            setStatus('')
          }}
        />
      </div>
    )
  }

  return (
    <section
      id="simulator"
      aria-labelledby="simulator-title"
      className="w-full max-w-2xl scroll-mt-[calc(var(--sticky-top)+1rem)] px-4 py-5 lg:px-8"
    >
      <SectionHeading id="simulator-title">Bet simulator</SectionHeading>
      <p className="text-ink-700 mt-1">Try a bet and see how the chances change. No mana moves.</p>
      <form
        className="border-ink-200 bg-canvas-0 mt-5 flex min-w-0 flex-col gap-5 rounded-2xl border p-4 sm:p-6"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          setEditing(undefined)
          if ('message' in result) {
            if (result.field !== 'amount' && advanced.current) advanced.current.open = true
            const input = event.currentTarget.elements.namedItem(result.field)
            if (input instanceof HTMLInputElement) input.focus()
            return
          }
          setFields(result.next)
          setStatus(
            result.shares === 0
              ? 'Liquidity added. Previewing a bet of ' + initialScenario.amount + ' mana.'
              : 'Applied. The next preview starts at ' + formatPercent(result.after) + '.'
          )
        }}
        onReset={(event) => {
          event.preventDefault()
          setFields(initialScenario)
          setSide('YES')
          setStatus('Reset to the starting example.')
        }}
      >
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <fieldset className="min-w-0">
            <legend className="text-ink-800 mb-1 font-semibold">Your prediction</legend>
            <div className="grid grid-cols-2 gap-2">
              {(['YES', 'NO'] as const).map((outcome) => (
                <label
                  key={outcome}
                  className="border-ink-300 text-ink-800 has-checked:border-primary-500 has-checked:bg-primary-50 has-checked:text-primary-700 flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border font-semibold"
                >
                  <input
                    type="radio"
                    name="side"
                    value={outcome}
                    checked={side === outcome}
                    className="accent-primary-500"
                    onChange={() => {
                      setSide(outcome)
                      setStatus('')
                    }}
                  />
                  {outcome === 'YES' ? 'Yes' : 'No'}
                </label>
              ))}
            </div>
          </fieldset>
          {field('amount', 'Bet amount')}
        </div>
        <details ref={advanced} className="border-ink-200 border-y">
          <summary className="text-primary-700 cursor-pointer py-3 font-semibold">Advanced</summary>
          <div className="grid gap-3 pb-4 sm:grid-cols-2">
            <p className="text-ink-700 text-sm sm:col-span-2">
              The pools hold shares for each side. The weight controls how those pools set the
              chance. A weight of 0.5 gives both sides equal influence.
            </p>
            {field('yes', 'Yes pool')}
            {field('no', 'No pool')}
            {field('weight', 'Weight (p)')}
            {field('liquidity', 'Extra liquidity')}
            <p className="text-ink-700 text-sm sm:col-span-2">
              Extra liquidity goes into both pools before the bet. Set the bet amount to zero to add
              liquidity alone.
            </p>
            <a
              href="https://manifoldmarkets.notion.site/Maniswap-ce406e1e897d417cbd491071ea8a0c39"
              target="_blank"
              rel="noreferrer"
              className="text-primary-700 underline"
            >
              Read the Maniswap whitepaper
            </a>
          </div>
        </details>
        {'message' in result ? (
          <p className="bg-canvas-50 text-ink-800 rounded-xl p-4" id="scenario-error">
            {result.message}
          </p>
        ) : (
          <section className="bg-primary-50 text-ink-900 min-w-0 rounded-xl p-4 wrap-anywhere">
            <div className="flex items-center gap-1">
              <h3 className="font-semibold">Chance of Yes</h3>
              <InfoTip title="Market impact">
                A Yes bet increases this chance. A No bet lowers it. More liquidity makes each bet
                move the chance less.
              </InfoTip>
            </div>
            <div className="text-primary-700 mt-1 text-3xl font-bold tabular-nums">
              {formatPercent(result.before)} <span aria-hidden>→</span>
              <span className="sr-only">to</span> {formatPercent(result.after)}
            </div>
            <div className="bg-primary-100 my-3 h-2 rounded-full" aria-hidden>
              <div
                className="bg-primary-500 h-full rounded-full motion-safe:transition-[width]"
                style={{ width: result.after * 100 + '%' }}
              />
            </div>
            {result.shares > 0 ? (
              <dl className="grid grid-cols-2 gap-3">
                <div>
                  <dt>{side} shares</dt>
                  <dd className="text-lg font-bold tabular-nums">{result.shares.toFixed(1)}</dd>
                </div>
                <div>
                  <dt>Profit if correct</dt>
                  <dd className="text-lg font-bold tabular-nums">
                    {formatMoneyPrecise(result.profit)}
                  </dd>
                </div>
              </dl>
            ) : (
              <p>Liquidity only. No shares purchased.</p>
            )}
            <p className="text-ink-600 mt-2 text-sm">
              This example excludes fees and other members’ limit orders.
            </p>
          </section>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="lg" className="min-h-12 flex-1 font-semibold">
            Apply to simulation
          </Button>
          <Button type="reset" size="lg" color="gray-white" className="min-h-12">
            Reset
          </Button>
        </div>
        <p role="status" className="text-ink-700 text-sm empty:sr-only">
          {status || (issue && !editing && <span className="sr-only">{issue.message}</span>)}
        </p>
      </form>
    </section>
  )
}
