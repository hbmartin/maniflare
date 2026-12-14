import { CreateableOutcomeType } from 'common/contract'
import { getAnte, getUniqueBettorBonusAmount } from 'common/economy'
import { liquidityTiers } from 'common/tier'
import { formatMoney } from 'common/util/format'
import { InfoTip } from 'web/components/widgets/info-tip'
import { inputStyle } from './answer-fields'

export function CostSection(props: {
  balance: number
  outcomeType: CreateableOutcomeType
  liquidityTier: number
  setLiquidityTier: (tier: number) => void
  numAnswers: number | undefined
  isFreeMarket?: boolean
}) {
  const { balance, outcomeType, liquidityTier, setLiquidityTier, numAnswers, isFreeMarket } = props
  const ante = getAnte(outcomeType, numAnswers, liquidityTier)
  const cost = isFreeMarket ? 0 : ante
  const bonus = getUniqueBettorBonusAmount(ante, numAnswers ?? 0)
  const poll = outcomeType === 'POLL'
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <h2 className="text-ink-1000 text-lg font-semibold">
            {poll ? 'Poll cost' : 'Starting funds'}
          </h2>
          {!poll && (
            <InfoTip title="Starting funds">
              You pay this much mana to open the market. More funding makes each bet move the odds
              less. Extra answers can raise the cost.
            </InfoTip>
          )}
        </div>
        {!poll && (
          <select
            id="market-funding"
            className={inputStyle + ' !w-auto max-w-full !pr-9'}
            aria-label="Starting funds"
            value={liquidityTier}
            aria-invalid={cost > balance}
            aria-describedby="cost-summary"
            onChange={(e) => setLiquidityTier(Number(e.target.value))}
          >
            {liquidityTiers.map((tier) => {
              const amount = getAnte(outcomeType, numAnswers, tier)
              const disabled = amount > balance && tier !== liquidityTiers[0]
              return (
                <option key={tier} value={tier} disabled={disabled}>
                  {formatMoney(amount)}
                  {disabled ? ' · Over balance' : tier === liquidityTiers[0] ? ' · Standard' : ''}
                </option>
              )
            })}
          </select>
        )}
        {poll && <strong>{formatMoney(cost)}</strong>}
      </div>
      <p id="cost-summary" className="text-ink-700 text-sm">
        {balance < cost ? (
          <span className="text-scarlet-600 font-semibold">
            You have {formatMoney(balance)} and need {formatMoney(cost - balance)} more to publish.
          </span>
        ) : (
          <>
            {isFreeMarket
              ? 'No charge.'
              : 'Balance ' +
                formatMoney(balance) +
                ' · ' +
                formatMoney(balance - cost) +
                ' left after publishing.'}
          </>
        )}
        {!poll && <> You can earn {formatMoney(bonus)} for each new bettor.</>}
      </p>
    </section>
  )
}
