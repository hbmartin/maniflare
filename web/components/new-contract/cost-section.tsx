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
      {poll ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-ink-1000 text-lg font-semibold">Poll cost</h2>
          <strong>{formatMoney(cost)}</strong>
        </div>
      ) : (
        // Liquidity Ṁ100 · more liquidity means steadier chances (Q24)
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h2 className="text-ink-1000 text-lg font-semibold">
            <label htmlFor="market-funding">Liquidity</label>
          </h2>
          <select
            id="market-funding"
            className={inputStyle + ' w-auto! max-w-full pr-9! tabular-nums'}
            value={liquidityTier}
            aria-invalid={cost > balance}
            aria-describedby="liquidity-hint cost-summary"
            onChange={(e) => setLiquidityTier(Number(e.target.value))}
          >
            {liquidityTiers.map((tier) => {
              const amount = getAnte(outcomeType, numAnswers, tier)
              const disabled = amount > balance && tier !== liquidityTiers[0]
              return (
                <option key={tier} value={tier} disabled={disabled}>
                  {formatMoney(amount)}
                  {disabled ? ' · Over balance' : ''}
                </option>
              )
            })}
          </select>
          <span className="inline-flex items-center gap-1">
            <span id="liquidity-hint" className="text-ink-700">
              <span aria-hidden>· </span>more liquidity means steadier chances
            </span>
            <InfoTip title="Liquidity">
              You pay this much mana to open the market. More liquidity makes each bet move the
              chance less. Extra answers can raise the cost.
            </InfoTip>
          </span>
        </div>
      )}
      <p id="cost-summary" className="text-ink-700 text-sm">
        {balance < cost ? (
          <span className="text-error font-semibold">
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
        {!poll && <> You can earn {formatMoney(bonus)} for each new member who bets.</>}
      </p>
    </section>
  )
}
